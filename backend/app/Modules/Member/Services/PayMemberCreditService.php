<?php

namespace App\Modules\Member\Services;

use App\Models\User;
use App\Modules\Cash\Models\Shift;
use App\Modules\Cash\Services\RecordCashMovementService;
use App\Modules\Core\Models\Outlet;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Member\Models\CreditTransaction;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberBill;
use App\Modules\Member\Models\MemberWallet;
use App\Modules\Member\Models\WalletTransaction;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class PayMemberCreditService
{
    protected RecordCashMovementService $recordCashMovementService;

    public function __construct(RecordCashMovementService $recordCashMovementService)
    {
        $this->recordCashMovementService = $recordCashMovementService;
    }

    public function execute(int $memberId, array $data, int $userId, int $tenantId): CreditTransaction
    {
        $amount = (int) ($data['amount'] ?? 0);
        if ($amount <= 0) {
            throw new HttpException(422, 'Nominal pelunasan kasbon harus lebih dari Rp 0.');
        }

        return DB::transaction(function () use ($memberId, $data, $amount, $userId, $tenantId) {
            /** @var Member|null $member */
            $member = Member::where('tenant_id', $tenantId)
                ->where('id', $memberId)
                ->first();

            if (!$member) {
                throw new HttpException(404, 'Member tidak ditemukan.');
            }

            /** @var PaymentMethod|null $method */
            $method = PaymentMethod::where('tenant_id', $tenantId)
                ->where('id', $data['payment_method_id'])
                ->first();

            if (!$method || !$method->is_active) {
                throw new HttpException(422, 'Metode pembayaran tidak valid atau sedang nonaktif.');
            }

            if ($method->type === 'member_credit') {
                throw new HttpException(422, 'Pelunasan kasbon tidak dapat dibayar menggunakan Kasbon lagi.');
            }

            $outletId = !empty($data['outlet_id']) ? (int) $data['outlet_id'] : null;
            if ($outletId) {
                $outletExists = Outlet::where('tenant_id', $tenantId)->where('id', $outletId)->exists();
                if (!$outletExists) {
                    throw new HttpException(422, 'Outlet tidak ditemukan.');
                }
            }

            // Pastikan baris member_wallets tersedia lalu kunci FOR UPDATE
            DB::table('member_wallets')->insertOrIgnore([
                'member_id' => $member->id,
                'balance' => 0,
                'credit_used' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            /** @var MemberWallet $wallet */
            $wallet = MemberWallet::where('member_id', $member->id)
                ->lockForUpdate()
                ->firstOrFail();

            $currentDebt = (int) $wallet->credit_used;
            if ($currentDebt <= 0) {
                throw new HttpException(422, 'Member ini tidak memiliki kasbon aktif.');
            }

            if ($amount > $currentDebt) {
                throw new HttpException(
                    422,
                    'Nominal pelunasan melebihi total kasbon aktif (Rp ' . number_format($currentDebt, 0, ',', '.') . ').'
                );
            }

            $isWalletPayment = $method->type === 'member_balance';
            $currentBalance = (int) $wallet->balance;
            if ($isWalletPayment && $currentBalance < $amount) {
                throw new HttpException(
                    422,
                    'Saldo member tidak mencukupi (tersedia: Rp ' . number_format($currentBalance, 0, ',', '.') . ').'
                );
            }

            // Validasi jika pelunasan diarahkan ke tagihan spesifik
            $billId = !empty($data['bill_id']) ? (int) $data['bill_id'] : null;
            /** @var MemberBill|null $targetBill */
            $targetBill = null;

            if ($billId) {
                $targetBill = MemberBill::where('tenant_id', $tenantId)
                    ->where('member_id', $member->id)
                    ->where('id', $billId)
                    ->lockForUpdate()
                    ->first();

                if (!$targetBill) {
                    throw new HttpException(404, 'Tagihan kasbon tidak ditemukan.');
                }

                $billRemaining = max(0, (int) $targetBill->total - (int) $targetBill->paid);
                if ($billRemaining <= 0) {
                    throw new HttpException(422, 'Tagihan ini sudah lunas.');
                }

                if ($amount > $billRemaining) {
                    throw new HttpException(
                        422,
                        'Nominal melebihi sisa tagihan #' . $targetBill->bill_no . ' (Rp ' . number_format($billRemaining, 0, ',', '.') . ').'
                    );
                }
            }

            // Jika tunai, wajib shift aktif dan catat sebagai cash_in kategori credit_payment
            if ($method->type === 'cash') {
                if (!$outletId) {
                    throw new HttpException(422, 'Outlet wajib dipilih untuk pelunasan kasbon tunai.');
                }

                /** @var Shift|null $shift */
                $shift = Shift::where('outlet_id', $outletId)
                    ->where('status', 'open')
                    ->orderByRaw('CASE WHEN user_id = ? THEN 0 ELSE 1 END', [$userId])
                    ->lockForUpdate()
                    ->first();

                if (!$shift) {
                    throw new HttpException(422, 'Shift kasir belum dibuka di outlet ini. Buka shift terlebih dahulu untuk menerima pelunasan tunai.');
                }

                $this->recordCashMovementService->execute(
                    $shift->id,
                    'cash_in',
                    $amount,
                    "Pelunasan Kasbon Member {$member->name} ({$member->member_no})",
                    $userId,
                    null,
                    'credit_payment'
                );
            }

            $newCreditUsed = $currentDebt - $amount;
            $newBalance = $isWalletPayment ? ($currentBalance - $amount) : $currentBalance;

            $wallet->update([
                'balance' => $newBalance,
                'credit_used' => $newCreditUsed,
            ]);

            // Alokasikan pembayaran ke tagihan spesifik atau FIFO ke tagihan tertua yang belum lunas
            if ($targetBill) {
                $newPaid = (int) $targetBill->paid + $amount;
                $targetBill->update([
                    'paid' => $newPaid,
                    'status' => $newPaid >= (int) $targetBill->total ? 'paid' : 'partial',
                ]);
            } else {
                $remainingToAllocate = $amount;
                $openBills = MemberBill::where('tenant_id', $tenantId)
                    ->where('member_id', $member->id)
                    ->whereIn('status', ['unpaid', 'partial'])
                    ->orderByRaw('due_date ASC NULLS LAST')
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->get();

                foreach ($openBills as $bill) {
                    if ($remainingToAllocate <= 0) {
                        break;
                    }
                    $owed = max(0, (int) $bill->total - (int) $bill->paid);
                    if ($owed <= 0) {
                        continue;
                    }
                    $alloc = min($owed, $remainingToAllocate);
                    $newPaid = (int) $bill->paid + $alloc;
                    $bill->update([
                        'paid' => $newPaid,
                        'status' => $newPaid >= (int) $bill->total ? 'paid' : 'partial',
                    ]);
                    $remainingToAllocate -= $alloc;
                }
            }

            $reference = !empty($data['reference']) ? trim((string) $data['reference']) : null;

            // Tulis ledger pengurangan Saldo Member (tidak mencatat cash_movements karena kas sudah masuk saat top-up)
            if ($isWalletPayment) {
                WalletTransaction::create([
                    'tenant_id' => $tenantId,
                    'outlet_id' => $outletId,
                    'member_id' => $member->id,
                    'type' => 'credit_payment',
                    'amount' => -1 * $amount,
                    'balance_after' => $newBalance,
                    'payment_method_id' => $method->id,
                    'reference' => $reference ?? $targetBill?->bill_no,
                    'note' => !empty($data['note'])
                        ? trim((string) $data['note'])
                        : ($targetBill
                            ? "Pelunasan tagihan #{$targetBill->bill_no} via Saldo Member"
                            : 'Pelunasan kasbon via Saldo Member'),
                    'created_by' => $userId,
                    'created_at' => now(),
                ]);
            }

            $tx = CreditTransaction::create([
                'tenant_id' => $tenantId,
                'outlet_id' => $outletId,
                'member_id' => $member->id,
                'type' => 'payment',
                'amount' => -1 * $amount,
                'balance_after' => $newCreditUsed,
                'bill_id' => $targetBill?->id,
                'payment_method_id' => $method->id,
                'reference' => $reference,
                'note' => !empty($data['note'])
                    ? trim((string) $data['note'])
                    : ($targetBill
                        ? "Pelunasan tagihan #{$targetBill->bill_no}"
                        : ($isWalletPayment ? 'Pelunasan kasbon dari Saldo Member' : 'Pelunasan kasbon member')),
                'created_by' => $userId,
                'created_at' => now(),
            ]);

            $logProps = [
                'member_no' => $member->member_no,
                'bill_no' => $targetBill?->bill_no,
                'amount' => $amount,
                'credit_used_after' => $newCreditUsed,
                'method' => $method->name,
            ];
            if ($isWalletPayment) {
                $logProps['wallet_balance_after'] = $newBalance;
            }

            activity('member')
                ->causedBy(User::find($userId))
                ->performedOn($member)
                ->withProperties($logProps)
                ->log("Pelunasan kasbon {$member->name} sebesar Rp " . number_format($amount, 0, ',', '.'));

            return $tx->load(['paymentMethod', 'creator', 'bill']);
        });
    }
}