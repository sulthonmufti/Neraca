<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class PurchaseOrderAndReceivingTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(10);
        // Set harga modal awal yang pasti = Rp 10.000 pada stok awal 10 pcs
        $this->variant->update(['cost_price' => 10000]);
    }

    public function test_full_po_partial_and_final_receiving_updates_stock_and_moving_average_cost(): void
    {
        Sanctum::actingAs($this->admin);

        // 1. Tambah Supplier dengan tempo 14 hari
        $supRes = $this->postJson('/api/v1/suppliers', [
            'code' => 'SUP-PO-01',
            'name' => 'PT Sumber Pangan',
            'phone' => '08123456789',
            'term_days' => 14,
        ])->assertCreated()
            ->assertJsonPath('data.term_days', 14);

        $supplierId = (int) $supRes->json('data.id');

        // 2. Buat PO berstatus draft (10 pcs @ Rp 16.000 = Rp 160.000)
        $poRes = $this->postJson('/api/v1/inventory/purchase-orders', [
            'outlet_id' => $this->outlet->id,
            'supplier_id' => $supplierId,
            'status' => 'draft',
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty_ordered' => 10,
                    'unit_cost' => 16000,
                ],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.total_cost', 160000);

        $poId = (int) $poRes->json('data.id');
        $poItemId = (int) $poRes->json('data.items.0.id');

        // 3. Penerimaan ditolak saat PO masih draft
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'purchase_order_id' => $poId,
            'items' => [
                [
                    'purchase_order_item_id' => $poItemId,
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 5,
                    'unit_cost' => 16000,
                ],
            ],
        ])->assertStatus(422);

        // 4. Kirim PO (draft -> ordered)
        $this->postJson("/api/v1/inventory/purchase-orders/{$poId}/order")
            ->assertOk()
            ->assertJsonPath('data.status', 'ordered');

        // 5. Terima parsial 5 pcs @ Rp 16.000
        // Moving Average: (10 * 10.000 + 5 * 16.000) / 15 = 180.000 / 15 = 12.000
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'purchase_order_id' => $poId,
            'supplier_invoice_no' => 'FAK-001',
            'items' => [
                [
                    'purchase_order_item_id' => $poItemId,
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 5,
                    'unit_cost' => 16000,
                ],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.purchase_order.status', 'partial');

        $this->assertEquals(
            15.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );
        $this->assertEquals(
            12000,
            (int) DB::table('product_variants')->where('id', $this->variant->id)->value('cost_price')
        );
        $this->assertDatabaseHas('purchase_orders', ['id' => $poId, 'status' => 'partial']);

        // 6. Tolak over-receive (sisa 5 pcs, coba terima 6 pcs)
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'purchase_order_id' => $poId,
            'items' => [
                [
                    'purchase_order_item_id' => $poItemId,
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 6,
                    'unit_cost' => 18000,
                ],
            ],
        ])->assertStatus(422);

        // 7. Terima sisa 5 pcs @ Rp 18.000 (harga faktur naik)
        // Moving Average: (15 * 12.000 + 5 * 18.000) / 20 = 270.000 / 20 = 13.500
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'purchase_order_id' => $poId,
            'supplier_invoice_no' => 'FAK-002',
            'items' => [
                [
                    'purchase_order_item_id' => $poItemId,
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 5,
                    'unit_cost' => 18000,
                ],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.purchase_order.status', 'received');

        $this->assertEquals(
            20.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );
        $this->assertEquals(
            13500,
            (int) DB::table('product_variants')->where('id', $this->variant->id)->value('cost_price')
        );
        $this->assertDatabaseHas('purchase_orders', ['id' => $poId, 'status' => 'received']);

        // 8. PO yang sudah diterima tidak bisa dibatalkan, & supplier terpakai tidak bisa dihapus
        $this->postJson("/api/v1/inventory/purchase-orders/{$poId}/cancel")->assertStatus(422);
        $this->deleteJson("/api/v1/suppliers/{$supplierId}")->assertStatus(422);
    }

    public function test_po_cancellation_supplier_crud_and_kasir_permission_guard(): void
    {
        // Kasir ditolak mengakses PO & Supplier
        Sanctum::actingAs($this->kasir);
        $this->getJson('/api/v1/inventory/purchase-orders')->assertForbidden();
        $this->postJson('/api/v1/suppliers', ['code' => 'SUP-X', 'name' => 'No Access'])->assertForbidden();

        // Admin kelola supplier & batalkan PO
        Sanctum::actingAs($this->admin);
        $supA = $this->postJson('/api/v1/suppliers', [
            'code' => 'SUP-A',
            'name' => 'Supplier A',
            'term_days' => 7,
        ])->assertCreated();
        $supAId = (int) $supA->json('data.id');

        $this->putJson("/api/v1/suppliers/{$supAId}", [
            'name' => 'Supplier A Updated',
            'term_days' => 30,
        ])->assertOk()
            ->assertJsonPath('data.term_days', 30);

        $po = $this->postJson('/api/v1/inventory/purchase-orders', [
            'outlet_id' => $this->outlet->id,
            'supplier_id' => $supAId,
            'status' => 'ordered',
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty_ordered' => 4,
                    'unit_cost' => 12000,
                ],
            ],
        ])->assertCreated();
        $poId = (int) $po->json('data.id');

        $this->postJson("/api/v1/inventory/purchase-orders/{$poId}/cancel", [
            'cancel_reason' => 'Stok supplier kosong',
        ])->assertOk()
            ->assertJsonPath('data.status', 'cancelled');

        // PO yang sudah dibatalkan tidak bisa diterima
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'purchase_order_id' => $poId,
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 2,
                    'unit_cost' => 12000,
                ],
            ],
        ])->assertStatus(422);

        // Supplier yang belum dipakai bisa dihapus
        $supUnused = $this->postJson('/api/v1/suppliers', [
            'code' => 'SUP-UNUSED',
            'name' => 'Supplier Baru',
        ])->assertCreated();

        $this->deleteJson('/api/v1/suppliers/' . $supUnused->json('data.id'))->assertOk();
    }
}