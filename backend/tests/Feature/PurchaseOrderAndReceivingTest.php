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

    public function test_activity_logs_record_supplier_changes_and_hpp_updates(): void
    {
        Sanctum::actingAs($this->admin);

        // 1. Tambah Supplier -> tercatat di activity_log
        $supRes = $this->postJson('/api/v1/suppliers', [
            'code' => 'SUP-LOG-01',
            'name' => 'Supplier Audit',
            'term_days' => 7,
        ])->assertCreated();
        $supId = (int) $supRes->json('data.id');

        $this->assertDatabaseHas('activity_log', [
            'log_name' => 'inventory',
            'description' => 'Menambahkan supplier Supplier Audit (SUP-LOG-01)',
        ]);

        // 2. Edit Supplier -> mencatat nilai lama & baru
        $this->putJson("/api/v1/suppliers/{$supId}", [
            'name' => 'Supplier Audit Baru',
            'term_days' => 21,
        ])->assertOk();

        $updateLog = DB::table('activity_log')
            ->where('log_name', 'inventory')
            ->where('subject_id', $supId)
            ->where('description', 'like', 'Memperbarui supplier%')
            ->orderByDesc('id')
            ->first();

        $this->assertNotNull($updateLog);
        $updateProps = json_decode($updateLog->properties, true);
        $this->assertEquals(7, $updateProps['changes']['term_days']['old']);
        $this->assertEquals(21, $updateProps['changes']['term_days']['new']);

        // 3. Hapus Supplier yang belum dipakai -> tercatat di activity_log
        $this->deleteJson("/api/v1/suppliers/{$supId}")->assertOk();

        $this->assertDatabaseHas('activity_log', [
            'log_name' => 'inventory',
            'description' => 'Menghapus supplier Supplier Audit Baru (SUP-LOG-01)',
        ]);

        // 4. Penerimaan barang yang mengubah HPP: (10*10.000 + 10*14.000) / 20 = 12.000
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 10,
                    'unit_cost' => 14000,
                ],
            ],
        ])->assertCreated();

        $hppLog = DB::table('activity_log')
            ->where('log_name', 'inventory')
            ->where('subject_id', $this->variant->id)
            ->where('description', 'like', 'Perubahan HPP%')
            ->orderByDesc('id')
            ->first();

        $this->assertNotNull($hppLog);
        $hppProps = json_decode($hppLog->properties, true);
        $this->assertEquals(10000, $hppProps['old_cost']);
        $this->assertEquals(14000, $hppProps['incoming_base_unit_cost']);
        $this->assertEquals(12000, $hppProps['new_cost']);

        $hppLogCountBefore = DB::table('activity_log')
            ->where('log_name', 'inventory')
            ->where('description', 'like', 'Perubahan HPP%')
            ->count();

        // 5. Terima barang dengan harga sama persis (12.000) -> tidak menambah log perubahan HPP
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 5,
                    'unit_cost' => 12000,
                ],
            ],
        ])->assertCreated();

        $hppLogCountAfter = DB::table('activity_log')
            ->where('log_name', 'inventory')
            ->where('description', 'like', 'Perubahan HPP%')
            ->count();

        $this->assertEquals($hppLogCountBefore, $hppLogCountAfter);
    }

    public function test_notifications_show_overdue_po_draft_po_and_hpp_changes_for_admin_only(): void
    {
        Sanctum::actingAs($this->admin);

        $supRes = $this->postJson('/api/v1/suppliers', [
            'code' => 'SUP-NOTIF',
            'name' => 'Supplier Notif',
            'term_days' => 14,
        ])->assertCreated();
        $supId = (int) $supRes->json('data.id');

        // 1. PO overdue (status ordered, expected_date 2 hari lalu)
        $overdueRes = $this->postJson('/api/v1/inventory/purchase-orders', [
            'outlet_id' => $this->outlet->id,
            'supplier_id' => $supId,
            'status' => 'ordered',
            'order_date' => now('Asia/Jakarta')->subDays(5)->toDateString(),
            'expected_date' => now('Asia/Jakarta')->subDays(2)->toDateString(),
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty_ordered' => 6,
                    'unit_cost' => 15000,
                ],
            ],
        ])->assertCreated();
        $overduePoNo = $overdueRes->json('data.po_no');

        // 2. PO draft (menunggu dikirim; tidak boleh masuk po_overdue)
        $this->postJson('/api/v1/inventory/purchase-orders', [
            'outlet_id' => $this->outlet->id,
            'supplier_id' => $supId,
            'status' => 'draft',
            'expected_date' => now('Asia/Jakarta')->subDay()->toDateString(),
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty_ordered' => 3,
                    'unit_cost' => 12000,
                ],
            ],
        ])->assertCreated();

        // 3. Penerimaan barang yang menaikkan HPP: (10*10.000 + 10*14.000) / 20 = 12.000
        $this->postJson('/api/v1/inventory/goods-receipts', [
            'outlet_id' => $this->outlet->id,
            'supplier_id' => $supId,
            'items' => [
                [
                    'variant_id' => $this->variant->id,
                    'unit_id' => $this->variant->base_unit_id,
                    'qty' => 10,
                    'unit_cost' => 14000,
                ],
            ],
        ])->assertCreated();

        // 4. Cek notifikasi untuk admin
        $adminNotifs = $this->getJson("/api/v1/core/notifications?outlet_id={$this->outlet->id}")
            ->assertOk()
            ->json('data');

        $overdueNotifs = collect($adminNotifs)->where('type', 'po_overdue');
        $this->assertCount(1, $overdueNotifs);
        $this->assertStringContainsString($overduePoNo, $overdueNotifs->first()['title']);

        $draftNotifs = collect($adminNotifs)->where('type', 'po_draft');
        $this->assertCount(1, $draftNotifs);

        $hppNotifs = collect($adminNotifs)->where('type', 'hpp_change');
        $this->assertCount(1, $hppNotifs);
        $this->assertStringContainsString('HPP Naik', $hppNotifs->first()['title']);

        // 5. Cek Audit Log terfilter log_name=inventory
        $auditLogs = $this->getJson('/api/v1/core/audit-logs?log_name=inventory')
            ->assertOk()
            ->json('data');

        $this->assertTrue(collect($auditLogs)->every(fn ($row) => $row['log_name'] === 'inventory'));
        $this->assertTrue(collect($auditLogs)->contains(fn ($row) => str_contains($row['description'], 'Perubahan HPP')));

        // 6. Kasir tidak menerima notifikasi inventory/PO/HPP
        Sanctum::actingAs($this->kasir);
        $kasirNotifs = $this->getJson("/api/v1/core/notifications?outlet_id={$this->outlet->id}")
            ->assertOk()
            ->json('data');

        $this->assertCount(0, collect($kasirNotifs)->whereIn('type', ['po_overdue', 'po_draft', 'hpp_change']));
    }
}