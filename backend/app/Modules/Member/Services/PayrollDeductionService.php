<?php

namespace App\Modules\Member\Services;

use App\Models\User;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberBill;
use App\Modules\Member\Models\MemberWallet;
use App\Modules\Member\Models\PayrollDeduction;
use App\Modules\Member\Models\PayrollDeductionItem;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class PayrollDeductionService
{
    protected PayMemberCreditService $payMemberCreditService;

    public function __construct(PayMemberCreditService $payMemberCreditService)
    {
        $this->payMemberCreditService = $payMemberCreditService;
    }

    public function createBatch(array $data, int $userId, int $tenantId): array
    {
        $period = trim((string) $data['period']); // YYYY-MM
        $departmentId = !empty($data['department_id']) ? (int) $data['department_id'] : null;
        $includeUnbilled = array_key_exists('include_unbilled', $data)
            ? (bool) $data['include_unbilled']
            : true;
        $note = !empty($data['note']) ? trim((string) $data['note']) : null;
        $periodEnd = Carbon::createFromFormat('Y-m', $period, 'Asia/Jakarta')->endOfMonth()->toDateString();

        return DB::transaction(function () use (
            $period,
            $periodEnd,
            $departmentId,
            $includeUnbilled,
            $note,
            $userId,
            $tenantId
        ) {
            // Member yang sudah masuk batch aktif (pending) untuk periode yang sama dilewati
            $alreadyQueuedMemberIds = PayrollDeductionItem::query()
                ->where('status', 'pending')
                ->whereHas('batch', function ($q) use ($tenantId, $period) {
                    $q->where('tenant_id', $tenantId)
                        ->where('period', $period)
                        ->whereIn('status', ['draft', 'exported']);
                })
                ->pluck('member_id')
                ->all();

            $members = Member::with(['department', 'wallet'])
                ->where('tenant_id', $tenantId)
                ->when($departmentId, fn ($q) => $q->where('department_id', $departmentId))
                ->orderBy('name')
                ->get();

            $eligibleRows = [];
            $skippedMembers = [];
            $batchTotal = 0;

            foreach ($members as $member) {
                $wallet = $member->wallet;
                $creditUsed = (int) ($wallet?->credit_used ?? 0);

                $openBills = MemberBill::where('tenant_id', $tenantId)
                    ->where('member_id', $member->id)
                    ->whereIn('status', ['unpaid', 'partial'])
                    ->where('period_end', '<=', $periodEnd)
                    ->get();

                $billedOwed = (int) $openBills->sum(fn ($b) => max(0, (int) $b->total - (int) $b->paid));
                $amount = $includeUnbilled ? $creditUsed : min($billedOwed, $creditUsed);

                if ($amount <= 0) {
                    continue;
                }

                if (in_array($member->id, $alreadyQueuedMemberIds, true)) {
                    $skippedMembers[] = $member->name;
                    continue;
                }

                $eligibleRows[] = [
                    'member_id' => $member->id,
                    'member_bill_id' => (!$includeUnbilled && $openBills->count() === 1) ? $openBills->first()->id : null,
                    'employee_no_snapshot' => $member->employee_no,
                    'member_name_snapshot' => $member->name,
                    'department_name_snapshot' => $member->department?->name,
                    'amount' => $amount,
                    'status' => 'pending',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                $batchTotal += $amount;
            }

            if (empty($eligibleRows)) {
                $hint = count($skippedMembers) > 0
                    ? ' Semua member yang memiliki kasbon sudah masuk di batch periode ini.'
                    : '';
                throw new HttpException(422, 'Tidak ada member dengan tagihan/kasbon aktif untuk dibuat batch potong gaji.' . $hint);
            }

            $prefix = 'PRL-' . str_replace('-', '', $period) . '-';
            $lastBatchNo = PayrollDeduction::where('tenant_id', $tenantId)
                ->where('batch_no', 'like', "{$prefix}%")
                ->orderByDesc('batch_no')
                ->value('batch_no');
            $nextSeq = $lastBatchNo ? ((int) substr($lastBatchNo, strlen($prefix))) + 1 : 1;
            $batchNo = $prefix . sprintf('%03d', $nextSeq);

            $batch = PayrollDeduction::create([
                'tenant_id' => $tenantId,
                'batch_no' => $batchNo,
                'period' => $period,
                'status' => 'draft',
                'total' => $batchTotal,
                'note' => $note,
                'created_by' => $userId,
            ]);

            foreach ($eligibleRows as &$row) {
                $row['payroll_deduction_id'] = $batch->id;
            }
            DB::table('payroll_deduction_items')->insert($eligibleRows);

            activity('member')
                ->causedBy(User::find($userId))
                ->performedOn($batch)
                ->withProperties([
                    'batch_no' => $batchNo,
                    'period' => $period,
                    'members_count' => count($eligibleRows),
                    'total' => $batchTotal,
                ])
                ->log("Buat batch potong gaji {$batchNo} ({$period}) sebesar Rp " . number_format($batchTotal, 0, ',', '.'));

            return [
                'batch' => $batch->load(['items.member:id,member_no,name,employee_no', 'creator:id,name']),
                'skipped_members' => $skippedMembers,
            ];
        });
    }

    public function payBatch(int $batchId, array $data, int $userId, int $tenantId): array
    {
        return DB::transaction(function () use ($batchId, $data, $userId, $tenantId) {
            /** @var PayrollDeduction|null $batch */
            $batch = PayrollDeduction::where('tenant_id', $tenantId)
                ->where('id', $batchId)
                ->lockForUpdate()
                ->first();

            if (!$batch) {
                throw new HttpException(404, 'Batch potong gaji tidak ditemukan.');
            }

            if ($batch->status === 'paid') {
                throw new HttpException(422, 'Batch potong gaji ini sudah ditandai lunas.');
            }

            /** @var PaymentMethod|null $method */
            $method = PaymentMethod::where('tenant_id', $tenantId)
                ->where('id', $data['payment_method_id'])
                ->first();

            if (!$method || !$method->is_active || in_array($method->type, ['member_balance', 'member_credit'], true)) {
                throw new HttpException(422, 'Metode pembayaran pelunasan batch tidak valid.');
            }

            $pendingItems = PayrollDeductionItem::where('payroll_deduction_id', $batch->id)
                ->where('status', 'pending')
                ->orderBy('member_id')
                ->lockForUpdate()
                ->get();

            $paidMembers = 0;
            $totalPaidNow = 0;

            foreach ($pendingItems as $item) {
                /** @var MemberWallet|null $wallet */
                $wallet = MemberWallet::where('member_id', $item->member_id)
                    ->lockForUpdate()
                    ->first();

                $availableDebt = (int) ($wallet?->credit_used ?? 0);
                $payable = min((int) $item->amount, $availableDebt);

                if ($payable > 0) {
                    $this->payMemberCreditService->execute(
                        (int) $item->member_id,
                        [
                            'outlet_id' => $data['outlet_id'] ?? null,
                            'payment_method_id' => $method->id,
                            'amount' => $payable,
                            'bill_id' => $item->member_bill_id,
                            'reference' => !empty($data['reference']) ? $data['reference'] : $batch->batch_no,
                            'note' => "Potong gaji periode {$batch->period} ({$batch->batch_no})",
                        ],
                        $userId,
                        $tenantId
                    );
                    $paidMembers++;
                    $totalPaidNow += $payable;
                }

                $item->update([
                    'status' => 'paid',
                    'paid_at' => now(),
                ]);
            }

            $batch->update([
                'status' => 'paid',
                'paid_at' => now(),
            ]);

            activity('member')
                ->causedBy(User::find($userId))
                ->performedOn($batch)
                ->withProperties([
                    'batch_no' => $batch->batch_no,
                    'paid_members' => $paidMembers,
                    'total_paid_now' => $totalPaidNow,
                    'method' => $method->name,
                ])
                ->log("Pelunasan batch potong gaji {$batch->batch_no} sebesar Rp " . number_format($totalPaidNow, 0, ',', '.'));

            return [
                'batch' => $batch->fresh(['items.member:id,member_no,name,employee_no', 'creator:id,name']),
                'paid_members' => $paidMembers,
                'total_paid_now' => $totalPaidNow,
            ];
        });
    }
}