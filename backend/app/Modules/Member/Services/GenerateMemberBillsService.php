<?php

namespace App\Modules\Member\Services;

use App\Models\User;
use App\Modules\Member\Models\CreditTransaction;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberBill;
use App\Modules\Member\Models\MemberWallet;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class GenerateMemberBillsService
{
    public function execute(array $data, int $userId, int $tenantId): array
    {
        $periodStart = Carbon::parse($data['period_start'], 'Asia/Jakarta')->toDateString();
        $periodEnd = Carbon::parse($data['period_end'], 'Asia/Jakarta')->toDateString();
        $periodEndUtc = Carbon::parse($periodEnd, 'Asia/Jakarta')->endOfDay()->utc();
        $dueDate = !empty($data['due_date'])
            ? Carbon::parse($data['due_date'], 'Asia/Jakarta')->toDateString()
            : Carbon::parse($periodEnd, 'Asia/Jakarta')->addDays(14)->toDateString();
        $departmentId = !empty($data['department_id']) ? (int) $data['department_id'] : null;
        $memberId = !empty($data['member_id']) ? (int) $data['member_id'] : null;
        $note = !empty($data['note']) ? trim((string) $data['note']) : null;

        return DB::transaction(function () use (
            $periodStart,
            $periodEnd,
            $periodEndUtc,
            $dueDate,
            $departmentId,
            $memberId,
            $note,
            $userId,
            $tenantId
        ) {
            $members = Member::where('tenant_id', $tenantId)
                ->when($departmentId, fn ($q) => $q->where('department_id', $departmentId))
                ->when($memberId, fn ($q) => $q->where('id', $memberId))
                ->orderBy('id')
                ->get();

            $prefix = 'BILL-' . Carbon::parse($periodEnd)->format('Ym') . '-';
            $lastBillNo = MemberBill::where('tenant_id', $tenantId)
                ->where('bill_no', 'like', "{$prefix}%")
                ->orderByDesc('bill_no')
                ->value('bill_no');
            $nextSeq = $lastBillNo ? ((int) substr($lastBillNo, strlen($prefix))) + 1 : 1;

            $createdBills = [];
            $totalAmount = 0;

            foreach ($members as $member) {
                /** @var MemberWallet|null $wallet */
                $wallet = MemberWallet::where('member_id', $member->id)
                    ->lockForUpdate()
                    ->first();

                if (!$wallet || (int) $wallet->credit_used <= 0) {
                    continue;
                }

                $alreadyBilledUnpaid = (int) MemberBill::where('tenant_id', $tenantId)
                    ->where('member_id', $member->id)
                    ->whereIn('status', ['unpaid', 'partial'])
                    ->selectRaw('COALESCE(SUM(total - paid), 0) as owed')
                    ->value('owed');

                $unbilledDebt = max(0, (int) $wallet->credit_used - $alreadyBilledUnpaid);
                if ($unbilledDebt <= 0) {
                    continue;
                }

                $unbilledTxs = CreditTransaction::where('tenant_id', $tenantId)
                    ->where('member_id', $member->id)
                    ->whereNull('bill_id')
                    ->where('created_at', '<=', $periodEndUtc)
                    ->orderBy('id')
                    ->get();

                if ($unbilledTxs->isEmpty()) {
                    continue;
                }

                $periodNet = (int) $unbilledTxs->sum('amount');
                $billAmount = min($periodNet, $unbilledDebt);
                if ($billAmount <= 0) {
                    continue;
                }

                $billNo = $prefix . sprintf('%04d', $nextSeq++);

                $bill = MemberBill::create([
                    'tenant_id' => $tenantId,
                    'bill_no' => $billNo,
                    'member_id' => $member->id,
                    'period_start' => $periodStart,
                    'period_end' => $periodEnd,
                    'total' => $billAmount,
                    'paid' => 0,
                    'status' => 'unpaid',
                    'due_date' => $dueDate,
                    'note' => $note,
                    'created_by' => $userId,
                ]);

                CreditTransaction::whereIn('id', $unbilledTxs->pluck('id'))
                    ->update(['bill_id' => $bill->id]);

                $createdBills[] = $bill->load(['member.department']);
                $totalAmount += $billAmount;
            }

            if (count($createdBills) > 0) {
                activity('member')
                    ->causedBy(User::find($userId))
                    ->withProperties([
                        'period_start' => $periodStart,
                        'period_end' => $periodEnd,
                        'bills_created' => count($createdBills),
                        'total' => $totalAmount,
                    ])
                    ->log('Generate ' . count($createdBills) . " tagihan kasbon periode {$periodStart} s/d {$periodEnd}");
            }

            return [
                'bills_created' => count($createdBills),
                'total_amount' => $totalAmount,
                'bills' => $createdBills,
            ];
        });
    }
}