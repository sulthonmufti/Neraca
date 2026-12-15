<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class PermissionAndCatalogImportTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(20);
    }

    public function test_role_permissions_protect_sensitive_endpoints(): void
    {
        // Kasir ditolak (403) pada endpoint settings, catalog, inventory, member CRUD, & reports
        Sanctum::actingAs($this->kasir);
        $this->getJson('/api/v1/core/users')->assertForbidden();
        $this->getJson('/api/v1/catalog/products')->assertForbidden();
        $this->postJson('/api/v1/catalog/products/import', ['rows' => []])->assertForbidden();
        $this->getJson('/api/v1/inventory/stocks')->assertForbidden();
        $this->getJson('/api/v1/members')->assertForbidden();
        $this->getJson('/api/v1/reports/overview')->assertForbidden();

        // Kasir tetap boleh akses POS catalog & lookup member
        $this->getJson("/api/v1/pos/catalog?outlet_id={$this->outlet->id}")->assertOk();
        $this->getJson('/api/v1/members/lookup?code=CARD-MBR-TEST-01')->assertOk();

        // Manager boleh akses catalog, inventory, member, reports, tapi ditolak settings
        Sanctum::actingAs($this->manager);
        $this->getJson('/api/v1/catalog/products')->assertOk();
        $this->getJson('/api/v1/inventory/stocks')->assertOk();
        $this->getJson('/api/v1/members')->assertOk();
        $this->getJson('/api/v1/core/users')->assertForbidden();

        // Admin boleh akses settings
        Sanctum::actingAs($this->admin);
        $this->getJson('/api/v1/core/users')->assertOk();
    }

    public function test_bulk_catalog_import_handles_multi_variant_duplicate_modes_and_row_errors(): void
    {
        Sanctum::actingAs($this->admin);

        // 1. Impor awal: 2 varian untuk produk sama + 1 baris gagal (SKU kosong)
        $firstImport = $this->postJson('/api/v1/catalog/products/import', [
            'outlet_id' => $this->outlet->id,
            'duplicate_mode' => 'skip',
            'rows' => [
                [
                    'row_number' => 2,
                    'product_name' => 'Matcha Latte',
                    'category_name' => 'Signature',
                    'kind' => 'goods',
                    'variant_name' => 'Regular',
                    'sku' => 'MAT-REG',
                    'barcode' => '8990001112221',
                    'unit_code' => 'cup',
                    'cost_price' => 10000,
                    'sell_price' => 22000,
                    'track_stock' => true,
                    'initial_stock' => 25,
                    'reorder_point' => 5,
                ],
                [
                    'row_number' => 3,
                    'product_name' => 'Matcha Latte',
                    'category_name' => 'Signature',
                    'kind' => 'goods',
                    'variant_name' => 'Large',
                    'sku' => 'MAT-LRG',
                    'barcode' => '8990001112222',
                    'unit_code' => 'cup',
                    'cost_price' => 13000,
                    'sell_price' => 28000,
                    'track_stock' => true,
                    'initial_stock' => 15,
                    'reorder_point' => 5,
                ],
                [
                    'row_number' => 4,
                    'product_name' => 'Produk Tanpa SKU',
                    'sku' => '',
                    'sell_price' => 15000,
                ],
            ],
        ]);

        $firstImport->assertOk()
            ->assertJsonPath('data.created', 2)
            ->assertJsonPath('data.failed', 1);

        // Pastikan Matcha Latte hanya dibuat 1 produk induk dengan 2 varian
        $this->assertEquals(1, DB::table('products')->where('name', 'Matcha Latte')->count());
        $variantReg = DB::table('product_variants')->where('sku', 'MAT-REG')->first();
        $this->assertNotNull($variantReg);
        $this->assertEquals(
            25.0,
            (float) DB::table('stock_levels')
                ->where('outlet_id', $this->outlet->id)
                ->where('variant_id', $variantReg->id)
                ->value('qty')
        );

        // 2. Unggah ulang dengan mode SKIP => 1 skipped
        $this->postJson('/api/v1/catalog/products/import', [
            'outlet_id' => $this->outlet->id,
            'duplicate_mode' => 'skip',
            'rows' => [
                [
                    'row_number' => 2,
                    'product_name' => 'Matcha Latte',
                    'sku' => 'MAT-REG',
                    'sell_price' => 30000,
                ],
            ],
        ])->assertOk()->assertJsonPath('data.skipped', 1);

        // 3. Unggah ulang dengan mode UPDATE => harga diperbarui, stok 25 TIDAK tertimpa
        $this->postJson('/api/v1/catalog/products/import', [
            'outlet_id' => $this->outlet->id,
            'duplicate_mode' => 'update',
            'rows' => [
                [
                    'row_number' => 2,
                    'product_name' => 'Matcha Latte',
                    'category_name' => 'Signature',
                    'kind' => 'goods',
                    'variant_name' => 'Regular',
                    'sku' => 'MAT-REG',
                    'unit_code' => 'cup',
                    'cost_price' => 11000,
                    'sell_price' => 24000,
                    'track_stock' => true,
                    'initial_stock' => 999,
                    'reorder_point' => 8,
                ],
            ],
        ])->assertOk()->assertJsonPath('data.updated', 1);

        $this->assertEquals(
            24000,
            (int) DB::table('product_variants')->where('sku', 'MAT-REG')->value('sell_price')
        );
        $this->assertEquals(
            25.0,
            (float) DB::table('stock_levels')
                ->where('outlet_id', $this->outlet->id)
                ->where('variant_id', $variantReg->id)
                ->value('qty')
        );
    }
}