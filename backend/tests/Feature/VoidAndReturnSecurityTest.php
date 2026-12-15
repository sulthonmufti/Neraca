<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class VoidAndReturnSecurityTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(40);
    }

    public function test_void_rejects_cashier_pin_and_succeeds_with_supervisor_pin(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 50000],
            ],
        ])->assertCreated();

        $saleId = (int) $saleRes->json('data.id');

        // 1. Ditolak jika menggunakan PIN kasir sendiri (123456)
        $this->postJson("/api/v1/sales/{$saleId}/void", [
            'void_reason' => 'Salah input',
            'manager_pin' => '123456',
        ])->assertStatus(403);

        // 2. Berhasil jika diotorisasi PIN supervisor (333333)
        $this->postJson("/api/v1/sales/{$saleId}/void", [
            'void_reason' => 'Pelanggan batal',
            'manager_pin' => '333333',
        ])->assertOk();

        $this->assertDatabaseHas('sales', [
            'id' => $saleId,
            'status' => 'voided',
        ]);

        // Stok kembali utuh menjadi 40
        $this->assertEquals(
            40.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );
    }

    public function test_partial_and_full_return_updates_stock_and_sale_listing_status(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 50000],
            ],
        ])->assertCreated();

        $saleId = (int) $saleRes->json('data.id');
        $saleItemId = (int) $saleRes->json('data.items.0.id');

        // 1. Retur parsial 1 pcs (stok 38 -> 39) dengan PIN Manager (222222)
        $partialRes = $this->postJson("/api/v1/sales/{$saleId}/returns", [
            'reason' => '1 pcs rusak',
            'manager_pin' => '222222',
            'refund_method_id' => $this->cashMethod->id,
            'items' => [
                ['sale_item_id' => $saleItemId, 'qty' => 1, 'restock' => true],
            ],
        ]);
        $partialRes->assertSuccessful();

        $this->assertEquals(
            39.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );

        // Cek status di GET /api/v1/sales => return_status = 'partial', can_return = true
        $listAfterPartial = $this->getJson("/api/v1/sales?outlet_id={$this->outlet->id}")
            ->assertOk();
        $foundPartial = collect($listAfterPartial->json('data'))->firstWhere('id', $saleId);
        $this->assertEquals('partial', $foundPartial['return_status']);
        $this->assertTrue($foundPartial['can_return']);

        // 2. Retur sisa 1 pcs lagi => return_status = 'full', can_return = false
        $this->postJson("/api/v1/sales/{$saleId}/returns", [
            'reason' => 'Sisa dikembalikan',
            'manager_pin' => '111111',
            'refund_method_id' => $this->cashMethod->id,
            'items' => [
                ['sale_item_id' => $saleItemId, 'qty' => 1, 'restock' => true],
            ],
        ])->assertSuccessful();

        $listAfterFull = $this->getJson("/api/v1/sales?outlet_id={$this->outlet->id}")
            ->assertOk();
        $foundFull = collect($listAfterFull->json('data'))->firstWhere('id', $saleId);
        $this->assertEquals('full', $foundFull['return_status']);
        $this->assertFalse($foundFull['can_return']);
    }
}