<?php

namespace Tests\Feature;

use App\Modules\Core\Models\OutletModule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class CafeModifierTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(20);
        $this->variant->update(['sell_price' => 20000]);
    }

    public function test_modifier_crud_catalog_toggle_and_kasir_guard(): void
    {
        // Kasir tidak boleh mengelola modifier
        Sanctum::actingAs($this->kasir);
        $this->postJson('/api/v1/cafe/modifier-groups', [
            'name' => 'Gula',
            'selection_type' => 'single',
            'options' => [['name' => 'Normal', 'price_delta' => 0]],
        ])->assertForbidden();

        // Admin membuat grup modifier & kaitkan ke produk
        Sanctum::actingAs($this->admin);
        $res = $this->postJson('/api/v1/cafe/modifier-groups', [
            'name' => 'Level Gula',
            'selection_type' => 'single',
            'is_required' => true,
            'options' => [
                ['name' => 'Normal Sugar', 'price_delta' => 0, 'is_default' => true],
                ['name' => 'Less Sugar', 'price_delta' => 0],
            ],
        ])->assertCreated();

        $groupId = (int) $res->json('data.id');
        $this->putJson("/api/v1/cafe/modifier-groups/{$groupId}/products", [
            'product_ids' => [$this->product->id],
        ])->assertOk();

        // Saat modul cafe nonaktif -> tidak dikirim ke katalog POS
        OutletModule::updateOrCreate(
            ['outlet_id' => $this->outlet->id, 'module_key' => 'cafe'],
            ['is_enabled' => false]
        );
        $catOff = $this->getJson("/api/v1/pos/catalog?outlet_id={$this->outlet->id}")
            ->assertOk()
            ->json('data');
        $this->assertFalse($catOff['cafe_enabled']);
        $this->assertEmpty($catOff['items'][0]['modifier_groups']);

        // Saat modul cafe aktif -> grup & opsi ikut tampil di katalog POS
        OutletModule::updateOrCreate(
            ['outlet_id' => $this->outlet->id, 'module_key' => 'cafe'],
            ['is_enabled' => true]
        );
        $catOn = $this->getJson("/api/v1/pos/catalog?outlet_id={$this->outlet->id}")
            ->assertOk()
            ->json('data');
        $this->assertTrue($catOn['cafe_enabled']);
        $this->assertCount(1, $catOn['items'][0]['modifier_groups']);
        $this->assertCount(2, $catOn['items'][0]['modifier_groups'][0]['options']);
    }

    public function test_sale_validates_modifiers_and_computes_price_delta_from_database(): void
    {
        OutletModule::updateOrCreate(
            ['outlet_id' => $this->outlet->id, 'module_key' => 'cafe'],
            ['is_enabled' => true]
        );

        Sanctum::actingAs($this->admin);
        $sugarRes = $this->postJson('/api/v1/cafe/modifier-groups', [
            'name' => 'Level Gula',
            'selection_type' => 'single',
            'is_required' => true,
            'options' => [
                ['name' => 'Normal', 'price_delta' => 0, 'is_default' => true],
                ['name' => 'Less Sugar', 'price_delta' => 0],
            ],
        ])->assertCreated();
        $sugarGroupId = (int) $sugarRes->json('data.id');
        $normalId = (int) $sugarRes->json('data.options.0.id');
        $lessSugarId = (int) $sugarRes->json('data.options.1.id');

        $toppingRes = $this->postJson('/api/v1/cafe/modifier-groups', [
            'name' => 'Topping',
            'selection_type' => 'multiple',
            'is_required' => false,
            'min_select' => 0,
            'max_select' => 2,
            'options' => [
                ['name' => 'Oat Milk', 'price_delta' => 7000],
                ['name' => 'Extra Shot', 'price_delta' => 5000],
            ],
        ])->assertCreated();
        $toppingGroupId = (int) $toppingRes->json('data.id');
        $oatMilkId = (int) $toppingRes->json('data.options.0.id');
        $extraShotId = (int) $toppingRes->json('data.options.1.id');

        // Grup lain yang tidak dikaitkan ke produk
        $foreignRes = $this->postJson('/api/v1/cafe/modifier-groups', [
            'name' => 'Saus Steak',
            'selection_type' => 'single',
            'options' => [['name' => 'Blackpepper', 'price_delta' => 3000]],
        ])->assertCreated();
        $foreignOptId = (int) $foreignRes->json('data.options.0.id');

        $this->putJson("/api/v1/cafe/modifier-groups/{$sugarGroupId}/products", [
            'product_ids' => [$this->product->id],
        ])->assertOk();
        $this->putJson("/api/v1/cafe/modifier-groups/{$toppingGroupId}/products", [
            'product_ids' => [$this->product->id],
        ])->assertOk();

        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 1. Wajib memilih Level Gula -> ditolak 422
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(1, 20000)],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 20000]],
        ])->assertStatus(422);

        // 2. Pilih 2 opsi di grup single -> ditolak 422
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [
                array_merge($this->buildSaleItemPayload(1, 20000), [
                    'modifier_option_ids' => [$normalId, $lessSugarId],
                ]),
            ],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 20000]],
        ])->assertStatus(422);

        // 3. Opsi dari grup yang tidak dikaitkan ke produk -> ditolak 422
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [
                array_merge($this->buildSaleItemPayload(1, 23000), [
                    'modifier_option_ids' => [$normalId, $foreignOptId],
                ]),
            ],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 23000]],
        ])->assertStatus(422);

        // 4. Transaksi valid: 2 x (20.000 + Oat Milk 7.000 + Extra Shot 5.000) = 64.000
        // Sekaligus uji proteksi manipulasi harga: klien kirim unit_price 1.000, server tetap hitung 32.000
        $saleRes = $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [
                array_merge($this->buildSaleItemPayload(2, 1000), [
                    'modifier_option_ids' => [$lessSugarId, $oatMilkId, $extraShotId],
                    'note' => 'Es sedikit',
                ]),
            ],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 64000]],
        ])->assertCreated();

        $this->assertEquals(32000, (int) $saleRes->json('data.items.0.unit_price'));
        $this->assertEquals(64000, (int) $saleRes->json('data.subtotal'));
        $this->assertEquals(64000, (int) $saleRes->json('data.grand_total'));
        $this->assertEquals('Es sedikit', $saleRes->json('data.items.0.note'));

        $storedMods = $saleRes->json('data.items.0.modifiers');
        $storedMods = is_string($storedMods) ? json_decode($storedMods, true) : $storedMods;
        $this->assertCount(3, $storedMods);
    }
}