<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class PosSaleFlowTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(50);
    }

    public function test_split_payment_computes_change_stock_and_shift_cash_accurately(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 200000);
        Sanctum::actingAs($this->kasir);

        // 2 x 25.000 = 50.000; Bayar QRIS 30.000 + Tunai 50.000 => Kembalian 30.000
        // Kas tunai bersih masuk laci = 50.000 - 30.000 = 20.000; Non-tunai = 30.000
        $response = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                [
                    'payment_method_id' => $this->qrisMethod->id,
                    'amount' => 30000,
                    'reference' => 'QRIS-REF-001',
                ],
                [
                    'payment_method_id' => $this->cashMethod->id,
                    'amount' => 50000,
                ],
            ],
        ]);

        $response->assertCreated()
            ->assertJsonPath('data.grand_total', 50000)
            ->assertJsonPath('data.paid_total', 80000)
            ->assertJsonPath('data.change_total', 30000);

        $stockQty = (float) DB::table('stock_levels')
            ->where('outlet_id', $this->outlet->id)
            ->where('variant_id', $this->variant->id)
            ->value('qty');
        $this->assertEquals(48.0, $stockQty);

        $shift = DB::table('shifts')->where('id', $shiftId)->first();
        $this->assertEquals(30000, (int) $shift->total_non_cash_sales);

        $netCashMovement = (int) DB::table('cash_movements')
            ->where('shift_id', $shiftId)
            ->sum('amount');
        $this->assertEquals(20000, $netCashMovement);
    }

    public function test_non_cash_overpayment_and_underpayment_are_rejected(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 1. Non-tunai melebihi tagihan (QRIS 60.000 untuk tagihan 50.000)
        $overNonCash = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->qrisMethod->id, 'amount' => 60000],
            ],
        ]);
        $overNonCash->assertStatus(422);

        // 2. Total bayar kurang dari tagihan (Tunai 40.000 untuk tagihan 50.000)
        $underPaid = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 40000],
            ],
        ]);
        $underPaid->assertStatus(422);

        // Stok tetap utuh 50
        $stockQty = (float) DB::table('stock_levels')
            ->where('outlet_id', $this->outlet->id)
            ->where('variant_id', $this->variant->id)
            ->value('qty');
        $this->assertEquals(50.0, $stockQty);
    }

    public function test_sale_uuid_idempotency_prevents_duplicate_receipt_and_double_stock_deduction(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        $uuid = (string) Str::uuid();
        $payload = [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => $uuid,
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(3, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 75000],
            ],
        ];

        $first = $this->postJson('/api/v1/sales', $payload)->assertCreated();
        $second = $this->postJson('/api/v1/sales', $payload)->assertCreated();

        $this->assertEquals($first->json('data.id'), $second->json('data.id'));
        $this->assertEquals(1, DB::table('sales')->where('uuid', $uuid)->count());

        // Stok hanya berkurang sekali (50 - 3 = 47)
        $stockQty = (float) DB::table('stock_levels')
            ->where('outlet_id', $this->outlet->id)
            ->where('variant_id', $this->variant->id)
            ->value('qty');
        $this->assertEquals(47.0, $stockQty);
    }

    public function test_member_discount_and_hold_bill_payment_flow(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 1. Lookup member lewat card_code (simulasi scan QR kartu member)
        $this->getJson('/api/v1/members/lookup?code=card-mbr-test-01')
            ->assertOk()
            ->assertJsonPath('data.id', $this->member->id);

        // 2. Simpan sebagai Hold Bill dengan member (diskon 10%: 100.000 -> 90.000)
        $holdRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'member_id' => $this->member->id,
            'uuid' => (string) Str::uuid(),
            'status' => 'hold',
            'items' => [$this->buildSaleItemPayload(4, 25000)],
        ]);

        $holdRes->assertCreated()
            ->assertJsonPath('data.status', 'hold')
            ->assertJsonPath('data.discount_total', 10000)
            ->assertJsonPath('data.grand_total', 90000);

        $saleId = (int) $holdRes->json('data.id');

        // Saat hold, stok belum terpotong
        $this->assertEquals(
            50.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );

        // 3. Lunasi Hold Bill dengan Split Payment (QRIS 40.000 + Tunai 50.000)
        $payRes = $this->postJson("/api/v1/sales/{$saleId}/pay", [
            'payments' => [
                ['payment_method_id' => $this->qrisMethod->id, 'amount' => 40000],
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 50000],
            ],
        ]);

        $payRes->assertOk()
            ->assertJsonPath('data.status', 'completed')
            ->assertJsonPath('data.paid_total', 90000)
            ->assertJsonPath('data.change_total', 0);

        // Baru terpotong 4 pcs -> sisa 46
        $this->assertEquals(
            46.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );
    }
}