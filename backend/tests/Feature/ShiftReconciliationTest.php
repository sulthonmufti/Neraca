<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class ShiftReconciliationTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(30);
    }

    public function test_shift_expected_cash_and_closing_diff_reconciliation(): void
    {
        // Modal awal: 200.000
        $shiftId = $this->openShiftFor($this->kasir, 200000);
        Sanctum::actingAs($this->kasir);

        // Kas masuk manual: +50.000
        $this->postJson("/api/v1/shifts/{$shiftId}/movements", [
            'type' => 'cash_in',
            'amount' => 50000,
            'category' => 'topup',
            'reason' => 'Tambah uang kembalian',
        ])->assertCreated();

        // Kas keluar manual: -20.000
        $this->postJson("/api/v1/shifts/{$shiftId}/movements", [
            'type' => 'cash_out',
            'amount' => 20000,
            'category' => 'expense',
            'reason' => 'Beli es batu',
        ])->assertCreated();

        // Penjualan tunai 75.000 (bayar 100.000, kembalian 25.000 => kas masuk bersih +75.000)
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(3, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 100000],
            ],
        ])->assertCreated();

        // Penjualan non-tunai QRIS 25.000 (tidak menambah kas fisik laci)
        $this->postJson('/api/v1/sales', [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'uuid' => (string) Str::uuid(),
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(1, 25000)],
            'payments' => [
                ['payment_method_id' => $this->qrisMethod->id, 'amount' => 25000],
            ],
        ])->assertCreated();

        // Expected cash = 200.000 + 50.000 - 20.000 + 75.000 = 305.000
        $this->getJson("/api/v1/shifts/current?outlet_id={$this->outlet->id}")
            ->assertOk()
            ->assertJsonPath('data.expected_cash', 305000);

        // Tutup shift dengan hitung fisik 300.000 => selisih -5.000
        $closeRes = $this->postJson("/api/v1/shifts/{$shiftId}/close", [
            'counted_cash' => 300000,
            'close_note' => 'Kurang Rp 5.000',
        ]);

        $closeRes->assertOk()
            ->assertJsonPath('data.status', 'closed')
            ->assertJsonPath('data.expected_cash', 305000)
            ->assertJsonPath('data.counted_cash', 300000)
            ->assertJsonPath('data.diff_cash', -5000);
    }
}