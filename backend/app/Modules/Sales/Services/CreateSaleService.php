<?php

namespace App\Modules\Sales\Services;

use App\Modules\Cash\Models\Shift;
use App\Modules\Cash\Services\RecordCashMovementService;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Inventory\Services\RecordStockMovementService;
use App\Modules\Member\Models\Member;
use App\Modules\Sales\Models\ReceiptCounter;
use App\Modules\Sales\Models\Sale;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\HttpException;

class CreateSaleService
{
    protected RecordCashMovementService $recordCashMovementService;
    protected RecordStockMovementService $recordStockMovementService;

    public function __construct(
        RecordCashMovementService $recordCashMovementService,
        RecordStockMovementService $recordStockMovementService
    ) {
        $this->recordCashMovementService = $recordCashMovementService;
        $this->recordStockMovementService = $recordStockMovementService;
    }

    public function execute(array $data, int $cashierId, int $tenantId): Sale
    {
        //Idempotency Check: Jika UUID sudah ada, kembalikan transaksi sebelumnya
        $clientUuid = $data['uuid'] ?? (string) Str::uuid();
        $existingSale = Sale::with(['items', 'payments', 'cashier', 'member.memberType'])
            ->where('uuid', $clientUuid)
            ->first();

        if ($existingSale) {
            return $existingSale;
        }

        return DB::transaction(function () use ($data, $clientUuid, $cashierId, $tenantId) {
            $outletId = $data['outlet_id'];
            $isHold = ($data['status'] ?? 'completed') === 'hold';
            $today = Carbon::now('Asia/Jakarta')->toDateString();

            //Cari Shift Aktif
            /** @var Shift|null $shift */
            $shift = null;
            if (!empty($data['shift_id'])) {
                $shift = Shift::where('id', $data['shift_id'])
                    ->where('outlet_id', $outletId)
                    ->where('status', 'open')
                    ->lockForUpdate()
                    ->first();

                if (!$shift) {
                    throw new HttpException(422, 'Shift yang dipilih tidak ditemukan atau sudah ditutup.');
                }
            } else {
                $shift = Shift::where('outlet_id', $outletId)
                    ->where('user_id', $cashierId)
                    ->where('status', 'open')
                    ->lockForUpdate()
                    ->first();
            }

            //Generate Nomor Struk Atomik Harian per Outlet
            /** @var ReceiptCounter $counter */
            $counter = ReceiptCounter::lockForUpdate()->firstOrCreate(
                ['outlet_id' => $outletId, 'counter_date' => $today],
                ['last_number' => 0]
            );
            $counter->increment('last_number');
            $receiptNo = sprintf('INV-%s-%05d', str_replace('-', '', $today), $counter->last_number);

            //Hitung Total dari Items
            $subtotal = 0;
            $itemsData = [];

            foreach ($data['items'] as $item) {
                $lineTotal = ($item['qty'] * $item['unit_price']) - ($item['discount_amount'] ?? 0);
                $subtotal += $lineTotal;

                $itemsData[] = [
                    'variant_id' => $item['variant_id'],
                    'unit_id' => $item['unit_id'],
                    'name_snapshot' => $item['name_snapshot'],
                    'sku_snapshot' => $item['sku_snapshot'],
                    'qty' => $item['qty'],
                    'unit_price' => $item['unit_price'],
                    'cost_snapshot' => $item['cost_snapshot'] ?? 0,
                    'discount_amount' => $item['discount_amount'] ?? 0,
                    'tax_amount' => $item['tax_amount'] ?? 0,
                    'line_total' => $lineTotal,
                    'modifiers' => json_encode($item['modifiers'] ?? null),
                    'note' => $item['note'] ?? null,
                    'kitchen_status' => 'pending',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
            }

            // --- TAMBAHAN MODUL MEMBER: Cek Member & Hitung Diskon Otomatis ---
            $memberId = $data['member_id'] ?? null;
            $memberDiscountAmount = 0;

            if ($memberId) {
                /** @var Member|null $member */
                $member = Member::with('memberType')
                    ->where('id', $memberId)
                    ->where('tenant_id', $tenantId)
                    ->first();

                if (!$member || $member->status !== 'active') {
                    throw new HttpException(422, 'Member tidak ditemukan atau sedang tidak aktif.');
                }

                if ($member->memberType && (float) $member->memberType->discount_percent > 0) {
                    $memberDiscountAmount = (int) round(
                        $subtotal * ((float) $member->memberType->discount_percent / 100)
                    );
                }
            }
            // -----------------------------------------------------------------

            $discountTotal = $data['discount_total'] ?? $memberDiscountAmount;
            $taxTotal = $data['tax_total'] ?? 0;
            $serviceTotal = $data['service_total'] ?? 0;
            $rounding = $data['rounding'] ?? 0;
            $grandTotal = max(0, ($subtotal - $discountTotal) + $taxTotal + $serviceTotal + $rounding);

            $paidTotal = 0;
            $changeTotal = 0;
            if (!$isHold) {
                $paymentSummary = $this->validateAndSummarizePayments(
                    $data['payments'] ?? [],
                    $grandTotal
                );
                $paidTotal = $paymentSummary['paid_total'];
                $changeTotal = $paymentSummary['change_total'];
            }

            //Simpan Header Transaksi (Sales) dengan member_id
            $sale = Sale::create([
                'uuid' => $clientUuid,
                'tenant_id' => $tenantId,
                'outlet_id' => $outletId,
                'shift_id' => $shift?->id,
                'receipt_no' => $receiptNo,
                'cashier_id' => $cashierId,
                'member_id' => $memberId,
                'order_type' => $data['order_type'] ?? 'dine_in',
                'table_id' => $data['table_id'] ?? null,
                'status' => $isHold ? 'hold' : 'completed',
                'subtotal' => $subtotal,
                'discount_total' => $discountTotal,
                'tax_total' => $taxTotal,
                'service_total' => $serviceTotal,
                'rounding' => $rounding,
                'grand_total' => $grandTotal,
                'paid_total' => $paidTotal,
                'change_total' => $changeTotal,
                'note' => $data['note'] ?? null,
                'sold_at' => $data['sold_at'] ?? now(),
            ]);

            // 6. Simpan Sale Items
            foreach ($itemsData as &$itemRecord) {
                $itemRecord['sale_id'] = $sale->id;
            }
            DB::table('sale_items')->insert($itemsData);

            // JIKA STATUS HOLD: Jangan potong stok dan jangan catat pembayaran/kas
            if ($isHold) {
                return $sale->load(['items', 'cashier', 'member.memberType']);
            }

            //Jika COMPLETED: Potong Stok & Catat Ledger Inventory
            $this->deductStock($data['items'], $outletId, $sale, $cashierId);

            //Simpan Payments & Catat Aliran Kas Shift
            $this->processPayments($data['payments'] ?? [], $sale, $shift, $cashierId, $changeTotal);

            return $sale->load(['items', 'payments.paymentMethod', 'cashier', 'member.memberType']);
        });
    }

    /**
     * Validasi pembayaran tunggal maupun split payment agar kas tunai & non-tunai selalu klop
     *
     * @return array{paid_total: int, cash_total: int, non_cash_total: int, change_total: int}
     */
    public function validateAndSummarizePayments(array $payments, int $grandTotal): array
    {
        if (empty($payments)) {
            throw new HttpException(422, 'Minimal satu metode pembayaran wajib diisi.');
        }

        $paymentMethodIds = collect($payments)->pluck('payment_method_id')->unique();
        $paymentMethods = PaymentMethod::whereIn('id', $paymentMethodIds)->get()->keyBy('id');

        $paidTotal = 0;
        $cashTotal = 0;
        $nonCashTotal = 0;

        foreach ($payments as $payment) {
            $amount = (int) ($payment['amount'] ?? 0);
            if ($amount < 0) {
                throw new HttpException(422, 'Nominal pembayaran tidak boleh negatif.');
            }
            if ($grandTotal > 0 && $amount === 0) {
                throw new HttpException(422, 'Nominal setiap metode pembayaran harus lebih dari Rp 0.');
            }

            $method = $paymentMethods->get($payment['payment_method_id']);
            if (!$method || !$method->is_active) {
                throw new HttpException(422, 'Metode pembayaran tidak ditemukan atau sedang nonaktif.');
            }

            $paidTotal += $amount;
            if ($method->type === 'cash') {
                $cashTotal += $amount;
            } else {
                $nonCashTotal += $amount;
            }
        }

        if ($paidTotal < $grandTotal) {
            throw new HttpException(
                422,
                "Jumlah pembayaran ({$paidTotal}) kurang dari total tagihan ({$grandTotal})."
            );
        }

        if ($nonCashTotal > $grandTotal) {
            throw new HttpException(
                422,
                'Total pembayaran non-tunai tidak boleh melebihi total tagihan.'
            );
        }

        return [
            'paid_total' => $paidTotal,
            'cash_total' => $cashTotal,
            'non_cash_total' => $nonCashTotal,
            'change_total' => max(0, $paidTotal - $grandTotal),
        ];
    }

    /**
     * Memotong stok barang di gudang/toko
     */
    public function deductStock(array $items, int $outletId, Sale $sale, int $userId): void
    {
        $sortedItems = collect($items)->sortBy('variant_id')->values();
        $variantIds = $sortedItems->pluck('variant_id')->unique();

        $variants = ProductVariant::with('product')
            ->whereIn('id', $variantIds)
            ->get()
            ->keyBy('id');

        $variantUnits = DB::table('variant_units')
            ->whereIn('variant_id', $variantIds)
            ->get()
            ->keyBy(fn ($row) => $row->variant_id . '_' . $row->unit_id);

        foreach ($sortedItems as $item) {
            $variant = $variants->get($item['variant_id']);

            if ($variant && $variant->product && $variant->product->track_stock) {
                $factor = 1.0;
                if ((int) $item['unit_id'] !== (int) $variant->base_unit_id) {
                    $unitKey = $item['variant_id'] . '_' . $item['unit_id'];
                    if ($variantUnits->has($unitKey)) {
                        $factor = (float) $variantUnits->get($unitKey)->factor;
                    }
                }

                $baseQtyToDeduct = -1 * ((float) $item['qty'] * $factor);
                $unitCost = (int) ($item['cost_snapshot'] ?? $variant->cost_price ?? 0);

                $this->recordStockMovementService->execute(
                    $outletId,
                    (int) $item['variant_id'],
                    'sale',
                    $baseQtyToDeduct,
                    $unitCost,
                    $userId,
                    'sales',
                    $sale->id,
                    "Penjualan #{$sale->receipt_no}"
                );
            }
        }
    }

    /**
     * Memproses pembayaran dan kas laci shift
     */
    public function processPayments(array $payments, Sale $sale, ?Shift $shift, int $userId, int $changeTotal): void
    {
        $paymentMethodIds = collect($payments)->pluck('payment_method_id')->unique();
        $paymentMethods = PaymentMethod::whereIn('id', $paymentMethodIds)->get()->keyBy('id');

        $cashReceived = 0;
        $nonCashTotal = 0;

        foreach ($payments as $payment) {
            $sale->payments()->create([
                'payment_method_id' => $payment['payment_method_id'],
                'amount' => $payment['amount'],
                'reference' => $payment['reference'] ?? null,
                'status' => 'paid',
                'paid_at' => now(),
                'gateway_payload' => $payment['gateway_payload'] ?? null,
            ]);

            $method = $paymentMethods->get($payment['payment_method_id']);
            if ($method && $method->type === 'cash') {
                $cashReceived += $payment['amount'];
            } else {
                $nonCashTotal += $payment['amount'];
            }
        }

        if ($shift) {
            $netCash = max(0, $cashReceived - $changeTotal);

            if ($netCash > 0) {
                $this->recordCashMovementService->execute(
                    $shift->id,
                    'sale_cash',
                    $netCash,
                    "Penjualan Tunai #{$sale->receipt_no}",
                    $userId,
                    $sale->id,
                    'sale'
                );
            }

            if ($nonCashTotal > 0) {
                $shift->increment('total_non_cash_sales', $nonCashTotal);
            }
        }
    }
}