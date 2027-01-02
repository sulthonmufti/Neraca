<?php

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Catalog\Models\Unit;
use App\Modules\Core\Models\OutletModule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class CafeRecipeTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected Unit $grUnit;
    protected Unit $kgUnit;
    protected Unit $mlUnit;
    protected ProductVariant $coffeeBeanVariant;
    protected ProductVariant $milkVariant;
    protected ProductVariant $menuVariant;
    protected Product $menuProduct;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(20);

        OutletModule::updateOrCreate(
            ['outlet_id' => $this->outlet->id, 'module_key' => 'cafe'],
            ['is_enabled' => true]
        );

        $this->grUnit = Unit::create(['tenant_id' => $this->tenant->id, 'code' => 'gr', 'name' => 'Gram']);
        $this->kgUnit = Unit::create(['tenant_id' => $this->tenant->id, 'code' => 'kg', 'name' => 'Kilogram']);
        $this->mlUnit = Unit::create(['tenant_id' => $this->tenant->id, 'code' => 'ml', 'name' => 'Mililiter']);

        // Bahan 1: Biji Kopi (base unit = kg, Rp 200.000/kg; konversi 1 gr = 0.001 kg)
        $coffeeProd = Product::create([
            'tenant_id' => $this->tenant->id,
            'name' => 'Biji Kopi Arabika',
            'kind' => 'ingredient',
            'track_stock' => true,
            'is_active' => true,
        ]);
        $this->coffeeBeanVariant = ProductVariant::create([
            'tenant_id' => $this->tenant->id,
            'product_id' => $coffeeProd->id,
            'sku' => 'ING-COFFEE',
            'name' => 'Default',
            'base_unit_id' => $this->kgUnit->id,
            'cost_price' => 200000,
            'sell_price' => 0,
            'is_active' => true,
        ]);
        DB::table('variant_units')->insert([
            'variant_id' => $this->coffeeBeanVariant->id,
            'unit_id' => $this->grUnit->id,
            'factor' => 0.001,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Bahan 2: Susu Segar (base unit = ml, Rp 20/ml)
        $milkProd = Product::create([
            'tenant_id' => $this->tenant->id,
            'name' => 'Susu Full Cream',
            'kind' => 'ingredient',
            'track_stock' => true,
            'is_active' => true,
        ]);
        $this->milkVariant = ProductVariant::create([
            'tenant_id' => $this->tenant->id,
            'product_id' => $milkProd->id,
            'sku' => 'ING-MILK',
            'name' => 'Default',
            'base_unit_id' => $this->mlUnit->id,
            'cost_price' => 20,
            'sell_price' => 0,
            'is_active' => true,
        ]);

        // Stok awal bahan baku: 1.000 kg kopi & 500 ml susu
        DB::table('stock_levels')->insert([
            [
                'outlet_id' => $this->outlet->id,
                'variant_id' => $this->coffeeBeanVariant->id,
                'qty' => 1.000,
                'reorder_point' => 0.100,
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'outlet_id' => $this->outlet->id,
                'variant_id' => $this->milkVariant->id,
                'qty' => 500,
                'reorder_point' => 100,
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        // Menu Kafe: Cafe Latte (track_stock = false)
        $this->menuProduct = Product::create([
            'tenant_id' => $this->tenant->id,
            'name' => 'Cafe Latte',
            'kind' => 'menu',
            'track_stock' => false,
            'is_active' => true,
        ]);
        $this->menuVariant = ProductVariant::create([
            'tenant_id' => $this->tenant->id,
            'product_id' => $this->menuProduct->id,
            'sku' => 'MENU-LATTE',
            'name' => 'Default',
            'base_unit_id' => $this->variant->base_unit_id,
            'cost_price' => 0,
            'sell_price' => 28000,
            'is_active' => true,
        ]);
    }

    public function test_recipe_hpp_conversion_waste_availability_and_sale_deduction_with_modifier(): void
    {
        // Kasir tidak boleh mengelola resep
        Sanctum::actingAs($this->kasir);
        $this->getJson('/api/v1/cafe/recipes')->assertForbidden();

        Sanctum::actingAs($this->admin);

        // Resep Latte: 20 gr kopi (+10% susut -> 22 gr = 0.022 kg -> Rp 4.400) + 150 ml susu (Rp 3.000) = Rp 7.400
        $this->postJson('/api/v1/cafe/recipes', [
            'variant_id' => $this->menuVariant->id,
            'yield_qty' => 1,
            'sync_cost_price' => true,
            'items' => [
                [
                    'ingredient_variant_id' => $this->coffeeBeanVariant->id,
                    'unit_id' => $this->grUnit->id,
                    'qty' => 20,
                    'waste_percent' => 10,
                ],
                [
                    'ingredient_variant_id' => $this->milkVariant->id,
                    'unit_id' => $this->mlUnit->id,
                    'qty' => 150,
                    'waste_percent' => 0,
                ],
            ],
        ])->assertCreated()
            ->assertJsonPath('data.calculated_cost', 7400);

        $this->assertEquals(7400, (int) $this->menuVariant->fresh()->cost_price);

        // Tambah modifier "Extra Shot" (+Rp 5.000) yang memakai 10 gr kopi (0.010 kg -> Rp 2.000)
        $modRes = $this->postJson('/api/v1/cafe/modifier-groups', [
            'name' => 'Shot',
            'selection_type' => 'single',
            'is_required' => false,
            'options' => [
                ['name' => 'Extra Shot', 'price_delta' => 5000],
            ],
        ])->assertCreated();
        $groupId = (int) $modRes->json('data.id');
        $extraShotId = (int) $modRes->json('data.options.0.id');

        $this->putJson("/api/v1/cafe/modifier-groups/{$groupId}/products", [
            'product_ids' => [$this->menuProduct->id],
        ])->assertOk();

        $this->putJson("/api/v1/cafe/modifier-options/{$extraShotId}/ingredients", [
            'ingredients' => [
                [
                    'ingredient_variant_id' => $this->coffeeBeanVariant->id,
                    'unit_id' => $this->grUnit->id,
                    'qty' => 10,
                    'waste_percent' => 0,
                ],
            ],
        ])->assertOk();

        // Cek /pos/catalog: bahan baku (ingredient) tidak tampil, Latte tampil dengan available_portions = floor(500/150) = 3
        $catalogItems = collect(
            $this->getJson("/api/v1/pos/catalog?outlet_id={$this->outlet->id}")
                ->assertOk()
                ->json('data.items')
        );
        $this->assertFalse($catalogItems->contains('sku', 'ING-COFFEE'));
        $latteCatalog = $catalogItems->firstWhere('variant_id', $this->menuVariant->id);
        $this->assertTrue($latteCatalog['has_recipe']);
        $this->assertEquals(3, $latteCatalog['available_portions']);

        $this->assertEquals($this->milkVariant->id, $latteCatalog['bottleneck_ingredient']['variant_id']);
        $this->assertEquals('ml', $latteCatalog['bottleneck_ingredient']['unit_code']);
        $this->assertEquals(500.0, (float) $latteCatalog['bottleneck_ingredient']['stock_qty']);

        $recipeList = $this->getJson("/api/v1/cafe/recipes?outlet_id={$this->outlet->id}")
            ->assertOk()
            ->json('data');
        $this->assertEquals($this->milkVariant->id, $recipeList[0]['bottleneck_ingredient']['variant_id']);
        $this->assertEquals(500.0, (float) $recipeList[0]['items'][1]['current_stock']);
        $this->assertEquals(3, (int) $recipeList[0]['items'][1]['max_portions']);

        // Daftar stok: bahan baku (track_stock = true) tampil, menu kafe (MENU-LATTE) tidak
        $stockList = collect(
            $this->getJson("/api/v1/inventory/stocks?outlet_id={$this->outlet->id}")
                ->assertOk()
                ->json('data')
        );
        $this->assertFalse($stockList->contains('variant_id', $this->menuVariant->id));
        $this->assertTrue($stockList->contains('variant_id', $this->milkVariant->id));

        // Jual 2 gelas Latte + Extra Shot:
        // Harga = 2 x (28.000 + 5.000) = 66.000; HPP per gelas = 7.400 + 2.000 = 9.400
        // Kopi terpotong = 2 x (0.022 + 0.010) = 0.064 kg -> sisa 0.936 kg
        // Susu terpotong = 2 x 150 = 300 ml -> sisa 200 ml
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [
                [
                    'variant_id' => $this->menuVariant->id,
                    'unit_id' => $this->menuVariant->base_unit_id,
                    'name_snapshot' => 'Cafe Latte',
                    'sku_snapshot' => 'MENU-LATTE',
                    'qty' => 2,
                    'unit_price' => 33000,
                    'modifier_option_ids' => [$extraShotId],
                ],
            ],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 66000]],
        ])->assertCreated();

        $saleId = (int) $saleRes->json('data.id');
        $saleItemId = (int) $saleRes->json('data.items.0.id');

        $this->assertEquals(9400, (int) $saleRes->json('data.items.0.cost_snapshot'));
        $this->assertEqualsWithDelta(
            0.936,
            (float) DB::table('stock_levels')->where('variant_id', $this->coffeeBeanVariant->id)->value('qty'),
            0.0005
        );
        $this->assertEqualsWithDelta(
            200.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->milkVariant->id)->value('qty'),
            0.001
        );

        // Retur 1 gelas dengan restock = true -> kopi +0.032 kg (0.968), susu +150 ml (350)
        $this->postJson("/api/v1/sales/{$saleId}/returns", [
            'reason' => 'Batal sebelum diminum',
            'manager_pin' => '222222',
            'refund_method_id' => $this->cashMethod->id,
            'items' => [
                ['sale_item_id' => $saleItemId, 'qty' => 1, 'restock' => true],
            ],
        ])->assertCreated();

        $this->assertEqualsWithDelta(
            0.968,
            (float) DB::table('stock_levels')->where('variant_id', $this->coffeeBeanVariant->id)->value('qty'),
            0.0005
        );
        $this->assertEqualsWithDelta(
            350.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->milkVariant->id)->value('qty'),
            0.001
        );

        // Transaksi baru 3 gelas (butuh 450 ml susu, sisa 350 ml) -> ditolak 422
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [
                [
                    'variant_id' => $this->menuVariant->id,
                    'unit_id' => $this->menuVariant->base_unit_id,
                    'name_snapshot' => 'Cafe Latte',
                    'sku_snapshot' => 'MENU-LATTE',
                    'qty' => 3,
                    'unit_price' => 28000,
                ],
            ],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 84000]],
        ])->assertStatus(422);
    }

    public function test_void_sale_restores_exact_recipe_ingredients(): void
    {
        Sanctum::actingAs($this->admin);
        $this->postJson('/api/v1/cafe/recipes', [
            'variant_id' => $this->menuVariant->id,
            'yield_qty' => 1,
            'items' => [
                [
                    'ingredient_variant_id' => $this->milkVariant->id,
                    'unit_id' => $this->mlUnit->id,
                    'qty' => 200,
                    'waste_percent' => 0,
                ],
            ],
        ])->assertCreated();

        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        $sale = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [
                [
                    'variant_id' => $this->menuVariant->id,
                    'unit_id' => $this->menuVariant->base_unit_id,
                    'name_snapshot' => 'Cafe Latte',
                    'sku_snapshot' => 'MENU-LATTE',
                    'qty' => 1,
                    'unit_price' => 28000,
                ],
            ],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 28000]],
        ])->assertCreated();

        $this->assertEquals(300.0, (float) DB::table('stock_levels')->where('variant_id', $this->milkVariant->id)->value('qty'));

        // Void transaksi -> susu kembali penuh ke 500 ml
        $this->postJson('/api/v1/sales/' . $sale->json('data.id') . '/void', [
            'void_reason' => 'Salah input menu',
            'manager_pin' => '111111',
        ])->assertOk();

        $this->assertEquals(500.0, (float) DB::table('stock_levels')->where('variant_id', $this->milkVariant->id)->value('qty'));
    }
}