<?php

namespace App\Modules\Member\Services;

use App\Models\User;
use App\Modules\Cash\Models\Shift;
use App\Modules\Cash\Services\RecordCashMovementService;
use App\Modules\Core\Models\Outlet;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberWallet;
use App\Modules\Member\Models\WalletTransaction;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class TopUpMemberWalletService
{
    protected RecordCashMovementService $recordCashMovementService;

    public function __construct(RecordCashMovementService $recordCashMovementService)
    {
        $this->recordCashMovementService = $recordCashMovementService;
    }

    public function execute(int $memberId, array $data, int $userId, int $tenantId): WalletTransaction
    {
        $amount = (int) ($data['amount'] ?? 0);
        if ($amount <= 0) {
            throw new HttpException(422, 'Nominal top-up harus lebih dari Rp 0.');
        }

        return DB::transaction(function () use ($memberId, $data, $amount, $userId, $tenantId) {
            /** @var Member|null $member */
            $member = Member::where('tenant_id', $tenantId)
                ->where('id', $memberId)
                ->first();

            if (!$member) {
                throw new HttpException(404, 'Member tidak ditemukan.');
            }

            if ($member->status !== 'active') {
                throw new HttpException(422, 'Member sedang tidak aktif sehingga tidak dapat melakukan top-up.');
            }

            /** @var PaymentMethod|null $method */
            $method = PaymentMethod::where('tenant_id', $tenantId)
                ->where('id', $data['payment_method_id'])
                ->first();

            if (!$method || !$method->is_active) {
                throw new HttpException(422, 'Metode pembayaran tidak valid atau sedang nonaktif.');
            }

            if (in_array($method->type, ['member_balance', 'member_credit'], true)) {
                throw new HttpException(422, 'Top-up saldo tidak dapat dibayar menggunakan Saldo Member atau Kasbon.');
            }

            $outletId = !empty($data['outlet_id']) ? (int) $data['outlet_id'] : null;
            if ($outletId) {
                $outletExists = Outlet::where('tenant_id', $tenantId)->where('id', $outletId)->exists();
                if (!$outletExists) {
                    throw new HttpException(422, 'Outlet tidak ditemukan.');
                }
            }

            // Pastikan baris member_wallets ada lalu kunci dengan FOR UPDATE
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

            // Jika bayar tunai, catat kas masuk ke shift aktif (topup_cash)
            if ($method->type === 'cash') {
                if (!$outletId) {
                    throw new HttpException(422, 'Outlet wajib dipilih untuk top-up tunai.');
                }

                /** @var Shift|null $shift */
                $shift = Shift::where('outlet_id', $outletId)
                    ->where('status', 'open')
                    ->orderByRaw('CASE WHEN user_id = ? THEN 0 ELSE 1 END', [$userId])
                    ->lockForUpdate()
                    ->first();

                if (!$shift) {
                    throw new HttpException(422, 'Shift kasir belum dibuka di outlet ini. Buka shift terlebih dahulu untuk menerima top-up tunai.');
                }

                $this->recordCashMovementService->execute(
                    $shift->id,
                    'topup_cash',
                    $amount,
                    "Top-Up Saldo Member {$member->name} ({$member->member_no})",
                    $userId,
                    null,
                    'wallet_topup'
                );
            }

            $newBalance = (int) $wallet->balance + $amount;
            $wallet->update(['balance' => $newBalance]);

            $tx = WalletTransaction::create([
                'tenant_id' => $tenantId,
                'outlet_id' => $outletId,
                'member_id' => $member->id,
                'type' => 'topup',
                'amount' => $amount,
                'balance_after' => $newBalance,
                'payment_method_id' => $method->id,
                'reference' => !empty($data['reference']) ? trim((string) $data['reference']) : null,
                'note' => !empty($data['note']) ? trim((string) $data['note']) : 'Top-Up Saldo Member',
                'created_by' => $userId,
                'created_at' => now(),
            ]);

            activity('member')
                ->causedBy(User::find($userId))
                ->performedOn($member)
                ->withProperties([
                    'member_no' => $member->member_no,
                    'amount' => $amount,
                    'balance_after' => $newBalance,
                    'method' => $method->name,
                ])
                ->log("Top-up saldo member {$member->name} sebesar Rp " . number_format($amount, 0, ',', '.'));

            return $tx->load(['paymentMethod', 'creator']);
        });
    }
}