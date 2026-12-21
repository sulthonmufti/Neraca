<?php

namespace Tests\Feature;

use App\Modules\Core\Models\PaymentMethod;
use Carbon\Carbon;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Feature\Concerns\CreatesPosFixture;
use Tests\TestCase;

class OfflineSyncTest extends TestCase
{
    use RefreshDatabase;
    use CreatesPosFixture;

    protected PaymentMethod $walletMethod;
    protected PaymentMethod $creditMethod;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setUpPosFixture(5);

        $this->walletMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_BAL')
            ->firstOrFail();

        $this->creditMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'MEMBER_CRD')
            ->firstOrFail();
    }

    public function test_offline_sync_preserves_device_sold_at_and_handles_duplicate_uuid_idempotently(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        $uuid = (string) Str::uuid();
        $deviceSoldAt = Carbon::now('Asia/Jakarta')->subHours(2)->startOfMinute()->toIso8601String();

        $salePayload = [
            'uuid' => $uuid,
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'sold_at' => $deviceSoldAt,
            'items' => [$this->buildSaleItemPayload(2, 25000)],
            'payments' => [
                ['payment_method_id' => $this->cashMethod->id, 'amount' => 50000],
            ],
        ];

        // 1. Kirim batch berisi UUID yang sama 2 kali (simulasi duplikasi dalam 1 antrean)
        $res = $this->postJson('/api/v1/sales/sync', [
            'sales' => [$salePayload, $salePayload],
        ]);

        $res->assertOk()
            ->assertJsonPath('data.summary.total', 2)
            ->assertJsonPath('data.summary.synced', 1)
            ->assertJsonPath('data.summary.already_synced', 1)
            ->assertJsonPath('data.summary.conflict', 0)
            ->assertJsonPath('data.results.0.status', 'synced')
            ->assertJsonPath('data.results.1.status', 'already_synced');

        $this->assertEquals(1, DB::table('sales')->where('uuid', $uuid)->count());

        $savedSoldAt = Carbon::parse(DB::table('sales')->where('uuid', $uuid)->value('sold_at'));
        $this->assertEquals(Carbon::parse($deviceSoldAt)->timestamp, $savedSoldAt->timestamp);

        // Stok hanya berkurang 1 kali (5 - 2 = 3)
        $this->assertEquals(
            3.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );

        // 2. Retry ulang batch yang sama -> tetap already_synced & kas laci tidak ganda
        $retry = $this->postJson('/api/v1/sales/sync', ['sales' => [$salePayload]]);
        $retry->assertOk()
            ->assertJsonPath('data.summary.synced', 0)
            ->assertJsonPath('data.summary.already_synced', 1);

        $this->assertEquals(
            50000,
            (int) DB::table('cash_movements')->where('shift_id', $shiftId)->sum('amount')
        );
    }

    public function test_offline_sync_isolates_stock_wallet_credit_and_closed_shift_conflicts(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // Siapkan saldo member Rp 30.000 & plafon kasbon Rp 20.000
        $this->postJson("/api/v1/members/{$this->member->id}/topup", [
            'outlet_id' => $this->outlet->id,
            'payment_method_id' => $this->qrisMethod->id,
            'amount' => 30000,
        ])->assertCreated();

        $this->member->update(['credit_limit' => 20000]);

        $batchRes = $this->postJson('/api/v1/sales/sync', [
            'sales' => [
                // A: valid tunai qty 2 (stok 5 -> 3)
                [
                    'uuid' => (string) Str::uuid(),
                    'outlet_id' => $this->outlet->id,
                    'shift_id' => $shiftId,
                    'items' => [$this->buildSaleItemPayload(2, 25000)],
                    'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 50000]],
                ],
                // B: konflik stok qty 10 (> 3)
                [
                    'uuid' => (string) Str::uuid(),
                    'outlet_id' => $this->outlet->id,
                    'shift_id' => $shiftId,
                    'items' => [$this->buildSaleItemPayload(10, 25000)],
                    'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 250000]],
                ],
                // C: konflik saldo member qty 2 (45.000 setelah diskon > saldo 30.000)
                [
                    'uuid' => (string) Str::uuid(),
                    'outlet_id' => $this->outlet->id,
                    'shift_id' => $shiftId,
                    'member_id' => $this->member->id,
                    'items' => [$this->buildSaleItemPayload(2, 25000)],
                    'payments' => [['payment_method_id' => $this->walletMethod->id, 'amount' => 45000]],
                ],
                // D: konflik plafon kasbon qty 1 (22.500 setelah diskon > limit 20.000)
                [
                    'uuid' => (string) Str::uuid(),
                    'outlet_id' => $this->outlet->id,
                    'shift_id' => $shiftId,
                    'member_id' => $this->member->id,
                    'items' => [$this->buildSaleItemPayload(1, 25000)],
                    'payments' => [['payment_method_id' => $this->creditMethod->id, 'amount' => 22500]],
                ],
            ],
        ]);

        $batchRes->assertOk()
            ->assertJsonPath('data.summary.synced', 1)
            ->assertJsonPath('data.summary.conflict', 3)
            ->assertJsonPath('data.results.0.status', 'synced')
            ->assertJsonPath('data.results.1.conflict_type', 'stock')
            ->assertJsonPath('data.results.2.conflict_type', 'wallet_balance')
            ->assertJsonPath('data.results.3.conflict_type', 'credit_limit');

        // Hanya transaksi A yang tersimpan; stok sisa 3, saldo tetap 30.000, kasbon tetap 0
        $this->assertEquals(
            3.0,
            (float) DB::table('stock_levels')->where('variant_id', $this->variant->id)->value('qty')
        );
        $this->assertEquals(
            30000,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('balance')
        );
        $this->assertEquals(
            0,
            (int) DB::table('member_wallets')->where('member_id', $this->member->id)->value('credit_used')
        );

        // Tutup shift, lalu kirim transaksi E ke shift yang sudah ditutup
        $this->postJson("/api/v1/shifts/{$shiftId}/close", ['counted_cash' => 150000])->assertOk();

        $closedShiftRes = $this->postJson('/api/v1/sales/sync', [
            'sales' => [
                [
                    'uuid' => (string) Str::uuid(),
                    'outlet_id' => $this->outlet->id,
                    'shift_id' => $shiftId,
                    'items' => [$this->buildSaleItemPayload(1, 25000)],
                    'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 25000]],
                ],
            ],
        ]);

        $closedShiftRes->assertOk()
            ->assertJsonPath('data.summary.conflict', 1)
            ->assertJsonPath('data.results.0.conflict_type', 'shift_closed');
    }

    public function test_idempotency_key_header_and_pos_members_cache_work_for_kasir(): void
    {
        $shiftId = $this->openShiftFor($this->kasir, 100000);
        Sanctum::actingAs($this->kasir);

        // 1. Kasir dapat mengunduh snapshot ringan member untuk lookup offline
        $this->getJson('/api/v1/members/pos-cache')
            ->assertOk()
            ->assertJsonPath('data.0.member_no', $this->member->member_no)
            ->assertJsonPath('data.0.credit_limit', 500000);

        // 2. Header Idempotency-Key mencegah duplikasi tanpa mengirim uuid di body
        $idemKey = (string) Str::uuid();
        $body = [
            'outlet_id' => $this->outlet->id,
            'shift_id' => $shiftId,
            'status' => 'completed',
            'items' => [$this->buildSaleItemPayload(1, 25000)],
            'payments' => [['payment_method_id' => $this->cashMethod->id, 'amount' => 25000]],
        ];

        $first = $this->withHeaders(['Idempotency-Key' => $idemKey])
            ->postJson('/api/v1/sales', $body)
            ->assertCreated();
        $second = $this->withHeaders(['Idempotency-Key' => $idemKey])
            ->postJson('/api/v1/sales', $body)
            ->assertCreated();

        $this->assertEquals($first->json('data.id'), $second->json('data.id'));
        $this->assertEquals(1, DB::table('sales')->where('uuid', $idemKey)->count());
    }
}