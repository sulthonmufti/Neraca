<?php

namespace Tests\Feature;

use App\Modules\Core\Models\PaymentMethod;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class MemberCreditTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected PaymentMethod $creditMethod;
    protected PaymentMethod $transferMethod;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(50);

        $this->creditMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_CRD')
            ->firstOrFail();

        $this->transferMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'TRANSFER')
            ->firstOrFail();
    }

    public function test_split_payment_with_credit_updates_ledger_and_void_reverses_debt(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 4 x 25.000 = 100.000; Diskon member 10% = 10.000 => Grand Total = 90.000
        // Bayar Split: Kasbon 60.000 + Tunai 30.000
        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(4, 25000)],
            'payments' => [
                ['payment_method_id' => $this->creditMethod->id, 'amount' => 60000],
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 30000],
            ],
        ]);

        $saleRes->assertCreated()
            ->assertJsonPath('data.grand_total', 90000);

        $this->assertEquals(
            60000,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('credit_used')
        );
        $this->assertEquals(
            60000,
            (int) DB::table('credit_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
        $this->assertEquals(
            60000,
            (int) DB::table('shifts')->where('id', $shiftId)->value('total_non_cash_sales')
        );
        $this->assertEquals(
            30000,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );

        // Void transaksi => hutang kasbon kembali 0 via reversal
        $saleId = (int) $saleRes->json('data.id');
        $this->postJson("/api/v1/sales/{$saleId}/void", [
            'void_reason' => 'Batal transaksi kasbon',
            'manager_pin' => '111111',
        ])->assertOk();

        $this->assertEquals(
            0,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('credit_used')
        );
        $this->assertEquals(
            0,
            (int) DB::table('credit_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
    }

    public function test_credit_payment_rejects_missing_member_or_exceeding_limit(): void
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
                ['payment_method_id' => $this->creditMethod->id, 'amount' => 25000],
            ],
        ])->assertStatus(422);

        // 2. Limit member = 500.000; coba belanja kasbon 540.000 (24 x 25.000 = 600k - 10% = 540k)
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(24, 25000)],
            'payments' => [
                ['payment_method_id' => $this->creditMethod->id, 'amount' => 540000],
            ],
        ])->assertStatus(422);

        $this->assertEquals(
            0,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('credit_used')
        );
    }

    public function test_partial_return_to_credit_reduces_debt_and_matches_ledger(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 4 x 25.000 = 100.000 (tanpa diskon manual -> diskon member 10% = 10.000, total 90.000)
        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(4, 25000)],
            'payments' => [
                ['payment_method_id' => $this->creditMethod->id, 'amount' => 90000],
            ],
        ])->assertCreated();

        $saleId = (int) $saleRes->json('data.id');
        $saleItemId = (int) $saleRes->json('data.items.0.id');

        // Retur 1 pcs (line_total proporsional 25.000) memotong kasbon
        $this->postJson("/api/v1/sales/{$saleId}/returns", [
            'reason' => 'Retur 1 item',
            'manager_pin' => '222222',
            'refund_method_id' => $this->creditMethod->id,
            'items' => [
                ['sale_item_id' => $saleItemId, 'qty' => 1, 'restock' => true],
            ],
        ])->assertSuccessful();

        $this->assertEquals(
            65000,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('credit_used')
        );
        $this->assertEquals(
            65000,
            (int) DB::table('credit_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
    }

    public function test_billing_repayment_and_payroll_deduction_workflow(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // Belanja kasbon 90.000 (4 x 25k - 10% diskon member)
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(4, 25000)],
            'payments' => [
                ['payment_method_id' => $this->creditMethod->id, 'amount' => 90000],
            ],
        ])->assertCreated();

        // Kasir ditolak akses menu manajemen tagihan & potong gaji
        $this->getJson('/api/v1/member/bills')->assertForbidden();
        $this->getJson('/api/v1/member/payroll-deductions')->assertForbidden();

        // Admin generate tagihan periodik
        Sanctum::actingAs($this->admin);
        $today = now('Asia/Jakarta')->toDateString();
        $period = now('Asia/Jakarta')->format('Y-m');

        $genRes = $this->postJson('/api/v1/member/bills/generate', [
            'period_start' => now('Asia/Jakarta')->startOfMonth()->toDateString(),
            'period_end' => $today,
            'due_date' => now('Asia/Jakarta')->addDays(14)->toDateString(),
        ]);
        $genRes->assertOk()->assertJsonPath('data.bills_created', 1);

        $billId = (int) $genRes->json('data.bills.0.id');

        // Pelunasan sebagian via Tunai Rp 40.000 -> masuk cash_in shift aktif & status bill jadi partial
        $this->postJson("/api/v1/members/{$this->member->id}/credit-payments", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $this->cashMethod->id,
            'amount' => 40000,
            'bill_id' => $billId,
        ])->assertCreated()
            ->assertJsonPath('data.member.wallet.credit_used', 50000);

        $this->assertDatabaseHas('member_bills', [
            'id' => $billId,
            'paid' => 40000,
            'status' => 'partial',
        ]);
        $this->assertEquals(
            40000,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );

        // Buat batch potong gaji untuk sisa Rp 50.000
        $batchRes = $this->postJson('/api/v1/member/payroll-deductions', [
            'period' => $period,
            'include_unbilled' => true,
        ]);
        $batchRes->assertCreated()
            ->assertJsonPath('data.batch.total', 50000);

        $batchId = (int) $batchRes->json('data.batch.id');

        // Duplikasi batch pada periode yang sama tidak boleh memasukkan member yang sama lagi
        $this->postJson('/api/v1/member/payroll-deductions', [
            'period' => $period,
            'include_unbilled' => true,
        ])->assertStatus(422);

        // Tandai diekspor lalu lunasi batch via Transfer Bank (kas laci tetap 40.000)
        $this->postJson("/api/v1/member/payroll-deductions/{$batchId}/export")
            ->assertOk()
            ->assertJsonPath('data.status', 'exported');

        $this->postJson("/api/v1/member/payroll-deductions/{$batchId}/pay", [
            'payment_method_id' => $this->transferMethod->id,
            'reference' => 'TRF-PAYROLL-001',
        ])->assertOk()
            ->assertJsonPath('data.batch.status', 'paid')
            ->assertJsonPath('data.total_paid_now', 50000);

        $this->assertEquals(
            0,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('credit_used')
        );
        $this->assertEquals(
            0,
            (int) DB::table('credit_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
        $this->assertDatabaseHas('member_bills', [
            'id' => $billId,
            'paid' => 90000,
            'status' => 'paid',
        ]);
        $this->assertEquals(
            40000,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );
    }
    public function test_credit_repayment_with_member_balance_updates_both_ledgers_without_cash_movement(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        $walletMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_BAL')
            ->firstOrFail();

        Sanctum::actingAs($this->kasir);

        // 1. Top-up saldo via QRIS Rp 60.000 (kas laci tidak berubah)
        $this->postJson("/api/v1/members/{$this->member->id}/topup", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $this->qrisMethod->id,
            'amount' => 60000,
        ])->assertCreated();

        // 2. Belanja kasbon 4 x 25.000 - 10% = 90.000
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(4, 25000)],
            'payments' => [
                ['payment_method_id' => $this->creditMethod->id, 'amount' => 90000],
            ],
        ])->assertCreated();

        // 3. Lunasi kasbon Rp 60.000 memakai Saldo Member
        $this->postJson("/api/v1/members/{$this->member->id}/credit-payments", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $walletMethod->id,
            'amount' => 60000,
        ])->assertCreated()
            ->assertJsonPath('data.member.wallet.balance', 0)
            ->assertJsonPath('data.member.wallet.credit_used', 30000);

        // 4. Ditolak jika saldo sudah habis
        $this->postJson("/api/v1/members/{$this->member->id}/credit-payments", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $walletMethod->id,
            'amount' => 30000,
        ])->assertStatus(422);

        // 5. Pastikan kedua ledger cocok & kas laci tetap 0
        $this->assertEquals(
            0,
            (int) DB::table('wallet_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
        $this->assertEquals(
            30000,
            (int) DB::table('credit_transactions')->where('member_id', $this->member->id)->sum('amount')
        );
        $this->assertDatabaseHas('wallet_transactions', [
            'member_id' => $this->member->id,
            'type' => 'credit_payment',
            'amount' => -60000,
        ]);
        $this->assertEquals(
            0,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );
    }
}