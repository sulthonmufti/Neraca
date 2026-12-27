<?php

namespace Tests\Feature;

use App\Modules\Core\Models\PaymentMethod;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class AdvancedReportTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected PaymentMethod $creditMethod;
    protected PaymentMethod $walletMethod;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(30);
        $this->variant->update(['cost_price' => 10000]);

        $this->creditMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_CRD')
            ->firstOrFail();

        $this->walletMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_BAL')
            ->firstOrFail();
    }

    protected function seedSalesAndReturns(): string
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        $today = now('Asia/Jakarta')->toDateString();

        Sanctum::actingAs($this->kasir);

        // Sale 1 (Member diskon 10%, kasbon penuh): 4 x 25.000 = 100.000 - 10.000 = 90.000; COGS = 40.000
        $sale1 = $this->postJson('/api/v1/sales', [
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

        $sale1Id = (int) $sale1->json('data.id');
        $sale1ItemId = (int) $sale1->json('data.items.0.id');

        // Retur 1 pcs RESTOCK dari Sale 1 (refund 25.000 memotong kasbon; HPP 10.000 dibalik)
        $this->postJson("/api/v1/sales/{$sale1Id}/returns", [
            'reason' => 'Salah ukuran',
            'manager_pin' => '222222',
            'refund_method_id' => $this->creditMethod->id,
            'items' => [
                ['sale_item_id' => $sale1ItemId, 'qty' => 1, 'restock' => true],
            ],
        ])->assertSuccessful();

        // Sale 2 (Umum, tunai): 2 x 25.000 = 50.000; COGS = 20.000
        $sale2 = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 50000],
            ],
        ])->assertCreated();

        $sale2Id = (int) $sale2->json('data.id');
        $sale2ItemId = (int) $sale2->json('data.items.0.id');

        // Retur 1 pcs NON-RESTOCK (rusak) dari Sale 2 (refund 25.000 tunai; HPP 10.000 tetap beban)
        $this->postJson("/api/v1/sales/{$sale2Id}/returns", [
            'reason' => 'Kemasan rusak',
            'manager_pin' => '222222',
            'refund_method_id' => $this->cashMethod->id,
            'items' => [
                ['sale_item_id' => $sale2ItemId, 'qty' => 1, 'restock' => false],
            ],
        ])->assertSuccessful();

        // Sale 3 di-VOID (harus dikecualikan dari semua laporan penjualan)
        $sale3 = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 50000],
            ],
        ])->assertCreated();

        $this->postJson('/api/v1/sales/' . $sale3->json('data.id') . '/void', [
            'void_reason' => 'Salah input',
            'manager_pin' => '111111',
        ])->assertOk();

        return $today;
    }

    public function test_gross_profit_discounts_and_returns_reports_calculate_accurately(): void
    {
        $today = $this->seedSalesAndReturns();
        Sanctum::actingAs($this->admin);

        $qs = "outlet_id={$this->outlet->id}&start_date={$today}&end_date={$today}";

        // 1. Gross Profit: Gross 150k - Disc 10k - Return 50k = Net 90k; COGS 60k - Restock 10k = 50k; Profit = 40k
        $gp = $this->getJson("/api/v1/reports/sales/gross-profit?{$qs}")
            ->assertOk()
            ->json('data');

        $this->assertEquals(150000, $gp['summary']['gross_sales']);
        $this->assertEquals(10000, $gp['summary']['discount_total']);
        $this->assertEquals(50000, $gp['summary']['returns_total']);
        $this->assertEquals(90000, $gp['summary']['net_sales']);
        $this->assertEquals(60000, $gp['summary']['gross_cogs']);
        $this->assertEquals(10000, $gp['summary']['restocked_cogs']);
        $this->assertEquals(10000, $gp['summary']['non_restocked_cogs']);
        $this->assertEquals(50000, $gp['summary']['net_cogs']);
        $this->assertEquals(40000, $gp['summary']['gross_profit']);
        $this->assertEquals(44.44, $gp['summary']['gross_margin_pct']);

        // 2. Discounts Report: Diskon Member 10.000 terbaca meski sale_discounts kosong
        $disc = $this->getJson("/api/v1/reports/sales/discounts?{$qs}")
            ->assertOk()
            ->json('data');

        $this->assertEquals(10000, $disc['summary']['header_discount_total']);
        $this->assertEquals(1, $disc['summary']['discounted_sales_count']);
        $this->assertEquals(2, $disc['summary']['total_sales_count']);
        $this->assertEquals(6.67, $disc['summary']['discount_rate_pct']);
        $this->assertCount(1, $disc['transactions']);
        $this->assertStringContainsString('Diskon Member', $disc['by_source'][0]['label']);

        // 3. Returns Report: 2 retur (1 restock + 1 rusak)
        $ret = $this->getJson("/api/v1/reports/sales/returns?{$qs}")
            ->assertOk()
            ->json('data');

        $this->assertEquals(2, $ret['summary']['returns_count']);
        $this->assertEquals(2.0, (float) $ret['summary']['total_qty_returned']);
        $this->assertEquals(50000, $ret['summary']['total_refund']);
        $this->assertEquals(1.0, (float) $ret['summary']['restock_qty']);
        $this->assertEquals(1.0, (float) $ret['summary']['non_restock_qty']);
        $this->assertEquals(10000, $ret['summary']['restock_cogs_reversed']);
        $this->assertEquals(10000, $ret['summary']['non_restock_cogs_loss']);
        $this->assertEquals(33.33, $ret['summary']['return_rate_pct']);
        $this->assertCount(2, $ret['by_refund_method']);
    }

    public function test_member_receivables_aging_and_wallets_reconcile_with_ledgers(): void
    {
        $today = $this->seedSalesAndReturns();
        Sanctum::actingAs($this->admin);

        // Sisa kasbon member setelah Sale 1 (90k) - Retur Restock (25k) = 65.000
        $gen = $this->postJson('/api/v1/member/bills/generate', [
            'period_start' => now('Asia/Jakarta')->startOfMonth()->toDateString(),
            'period_end' => $today,
            'due_date' => $today,
        ])->assertOk();

        $billId = (int) $gen->json('data.bills.0.id');

        // Simulasikan tagihan sudah melewati jatuh tempo 10 hari
        DB::table('member_bills')->where('id', $billId)->update([
            'due_date' => now('Asia/Jakarta')->subDays(10)->toDateString(),
        ]);

        // Top-up saldo via QRIS Rp 50.000 lalu bayar kasbon Rp 20.000 memakai Saldo Member
        $this->postJson("/api/v1/members/{$this->member->id}/topup", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $this->qrisMethod->id,
            'amount' => 50000,
        ])->assertCreated();

        $this->postJson("/api/v1/members/{$this->member->id}/credit-payments", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $this->walletMethod->id,
            'amount' => 20000,
            'bill_id' => $billId,
        ])->assertCreated();

        $qs = "start_date={$today}&end_date={$today}";

        // Cek Laporan Piutang Member
        $rec = $this->getJson("/api/v1/reports/members/receivables?{$qs}")
            ->assertOk()
            ->json('data');

        $this->assertEquals(45000, $rec['summary']['total_credit_used']);
        $this->assertEquals(45000, $rec['summary']['total_billed_outstanding']);
        $this->assertEquals(0, $rec['summary']['total_unbilled']);
        $this->assertEquals(45000, $rec['summary']['overdue_total']);
        $this->assertEquals(45000, $rec['aging_totals']['d1_30']);
        $this->assertEquals(0, $rec['summary']['cache_vs_ledger_diff']);
        $this->assertEquals(0, $rec['summary']['mismatch_count']);
        $this->assertEquals(20000, $rec['period_summary']['payments']);

        // Cek Laporan Saldo Member
        $wal = $this->getJson("/api/v1/reports/members/wallets?{$qs}")
            ->assertOk()
            ->json('data');

        $this->assertEquals(30000, $wal['summary']['total_liability_balance']);
        $this->assertEquals(50000, $wal['summary']['topup_total']);
        $this->assertEquals(0, $wal['summary']['topup_cash']);
        $this->assertEquals(50000, $wal['summary']['topup_non_cash']);
        $this->assertEquals(20000, $wal['summary']['credit_payment_total']);
        $this->assertEquals(30000, $wal['summary']['closing_balance_ledger']);
        $this->assertEquals(0, $wal['summary']['cache_vs_ledger_diff']);
        $this->assertEquals(0, $wal['summary']['mismatch_count']);
    }

    public function test_kasir_cannot_access_advanced_reports(): void
    {
        Sanctum::actingAs($this->kasir);

        $this->getJson('/api/v1/reports/sales/gross-profit')->assertForbidden();
        $this->getJson('/api/v1/reports/sales/discounts')->assertForbidden();
        $this->getJson('/api/v1/reports/sales/returns')->assertForbidden();
        $this->getJson('/api/v1/reports/members/receivables')->assertForbidden();
        $this->getJson('/api/v1/reports/members/wallets')->assertForbidden();
    }
}