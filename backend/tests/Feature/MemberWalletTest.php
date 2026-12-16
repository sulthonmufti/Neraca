<?php

namespace Tests\Feature;

use App\Modules\Core\Models\PaymentMethod;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class MemberWalletTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected PaymentMethod $walletMethod;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(40);
        $this->walletMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_BAL')
            ->firstOrFail();
    }

    public function test_topup_and_split_payment_with_member_balance_updates_ledger_and_shift_cash(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 1. Top-Up Tunai Rp 100.000 => Saldo jadi 100.000 & kas laci bertambah +100.000
        $this->postJson("/api/v1/members/{$this->member->id}/topup", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $this->cashMethod->id,
            'amount' => 100000,
            'note' => 'Top-up awal',
        ])->assertCreated()
            ->assertJsonPath('data.member.wallet.balance', 100000);

        $this->assertEquals(
            100000,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );

        // 2. Belanja 6 x 25.000 = 150.000; Diskon member 10% = 15.000 => Grand Total = 135.000
        // Bayar Split: Saldo Member Rp 100.000 + Tunai Rp 35.000
        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(6, 25000)],
            'payments' => [
                ['payment_method_id' => $this->walletMethod->id, 'amount' => 100000],
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 35000],
            ],
        ]);

        $saleRes->assertCreated()
            ->assertJsonPath('data.grand_total', 135000);

        // Saldo member habis (0), kas tunai shift bertambah 35.000 (total 135.000), non-tunai +100.000
        $this->assertEquals(
            0,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('balance')
        );
        $this->assertEquals(
            135000,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );
        $this->assertEquals(
            100000,
            (int) DB::table('shifts')->where('id', $shiftId)->value('total_non_cash_sales')
        );

        // 3. Void transaksi => Saldo Member Rp 100.000 otomatis kembali via reversal
        $saleId = (int) $saleRes->json('data.id');
        $this->postJson("/api/v1/sales/{$saleId}/void", [
            'void_reason' => 'Batal transaksi saldo',
            'manager_pin' => '111111',
        ])->assertOk();

        $this->assertEquals(
            100000,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('balance')
        );
        $this->assertEquals(
            100000,
            (int) DB::table('wallet_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
    }

    public function test_wallet_payment_rejects_insufficient_balance_or_missing_member(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 1. Tanpa member
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(1, 25000)],
            'payments' => [
                ['payment_method_id' => $this->walletMethod->id, 'amount' => 25000],
            ],
        ])->assertStatus(422);

        // 2. Member dipilih, tapi saldo 0
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(1, 25000)],
            'payments' => [
                ['payment_method_id' => $this->walletMethod->id, 'amount' => 22500],
            ],
        ])->assertStatus(422);
    }
}