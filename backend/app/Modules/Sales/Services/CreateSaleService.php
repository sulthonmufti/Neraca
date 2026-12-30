<?php

namespace App\Modules\Sales\Services;

use App\Modules\Cafe\Services\ModifierValidationService;
use App\Modules\Cafe\Services\RecipeService;
use App\Modules\Cash\Models\Shift;
use App\Modules\Cash\Services\RecordCashMovementService;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Inventory\Services\RecordStockMovementService;
use App\Modules\Member\Models\CreditTransaction;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberWallet;
use App\Modules\Member\Models\WalletTransaction;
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
    protected ModifierValidationService $modifierValidationService;
    protected RecipeService $recipeService;

    public function __construct(
        RecordCashMovementService $recordCashMovementService,
        RecordStockMovementService $recordStockMovementService,
        ModifierValidationService $modifierValidationService,
        RecipeService $recipeService
    ) {
        $this->recordCashMovementService = $recordCashMovementService;
        $this->recordStockMovementService = $recordStockMovementService;
        $this->modifierValidationService = $modifierValidationService;
        $this->recipeService = $recipeService;
    }

    public function execute(array $data, int $cashierId, int $tenantId): Sale
    {
        // Idempotency Check: Jika UUID sudah ada, kembalikan transaksi sebelumnya
        $clientUuid = $data['uuid'] ?? (string) Str::uuid();
        $existingSale = Sale::with(['items', 'payments.paymentMethod', 'cashier', 'member.memberType', 'member.wallet'])
            ->where('uuid', $clientUuid)
            ->first();

        if ($existingSale) {
            return $existingSale;
        }

        return DB::transaction(function () use ($data, $clientUuid, $cashierId, $tenantId) {
            $outletId = $data['outlet_id'];
            $isHold = ($data['status'] ?? 'completed') === 'hold';
            $today = Carbon::now('Asia/Jakarta')->toDateString();

            // Cari Shift Aktif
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

            // Generate Nomor Struk Atomik Harian per Outlet
            /** @var ReceiptCounter $counter */
            $counter = ReceiptCounter::lockForUpdate()->firstOrCreate(
                ['outlet_id' => $outletId, 'counter_date' => $today],
                ['last_number' => 0]
            );
            $counter->increment('last_number');
            $receiptNo = sprintf('INV-%s-%05d', str_replace('-', '', $today), $counter->last_number);

            // Cek status modul kafe & preload varian untuk validasi modifier
            $cafeEnabled = $this->modifierValidationService->isCafeEnabled((int) $outletId);
            $itemVariantIds = collect($data['items'])->pluck('variant_id')->unique()->values()->all();
            $itemVariants = ProductVariant::whereIn('id', $itemVariantIds)->get()->keyBy('id');

            // Hitung Total dari Items
            $subtotal = 0;
            $itemsData = [];

            foreach ($data['items'] as $item) {
                /** @var ProductVariant|null $variant */
                $variant = $itemVariants->get($item['variant_id']);
                $resolvedMods = $variant
                    ? $this->modifierValidationService->resolveAndValidateForItem(
                        $tenantId,
                        (int) $variant->product_id,
                        $item,
                        $cafeEnabled
                    )
                    : ['modifiers' => [], 'modifier_total' => 0, 'has_resolved_modifiers' => false];

                $unitPrice = ($resolvedMods['has_resolved_modifiers'] && $variant)
                    ? max(0, (int) $variant->sell_price + (int) $resolvedMods['modifier_total'])
                    : (int) $item['unit_price'];

                $lineTotal = ($item['qty'] * $unitPrice) - ($item['discount_amount'] ?? 0);
                $subtotal += $lineTotal;

                $modifiersSnapshot = $resolvedMods['has_resolved_modifiers']
                    ? json_encode($resolvedMods['modifiers'])
                    : (!empty($item['modifiers']) ? json_encode($item['modifiers']) : null);

                $costSnapshot = (int) ($item['cost_snapshot'] ?? 0);
                if ($cafeEnabled && $variant) {
                    $modOptIds = $resolvedMods['has_resolved_modifiers']
                        ? array_column($resolvedMods['modifiers'], 'option_id')
                        : $this->recipeService->extractModifierOptionIds($item);
                    $bom = $this->recipeService->resolveItemBom(
                        $tenantId,
                        (int) $variant->id,
                        (float) $item['qty'],
                        $modOptIds
                    );
                    if ($bom['has_bom']) {
                        $costSnapshot = $bom['unit_cost'];
                    }
                }

                $itemsData[] = [
                    'variant_id' => $item['variant_id'],
                    'unit_id' => $item['unit_id'],
                    'name_snapshot' => $item['name_snapshot'],
                    'sku_snapshot' => $item['sku_snapshot'],
                    'qty' => $item['qty'],
                    'unit_price' => $unitPrice,
                    'cost_snapshot' => $costSnapshot,
                    'discount_amount' => $item['discount_amount'] ?? 0,
                    'tax_amount' => $item['tax_amount'] ?? 0,
                    'line_total' => $lineTotal,
                    'modifiers' => $modifiersSnapshot,
                    'note' => isset($item['note']) && trim((string) $item['note']) !== '' ? trim((string) $item['note']) : null,
                    'kitchen_status' => 'pending',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
            }

            // Cek Member & Hitung Diskon Otomatis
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
                    $grandTotal,
                    $memberId ? (int) $memberId : null
                );
                $paidTotal = $paymentSummary['paid_total'];
                $changeTotal = $paymentSummary['change_total'];
            }

            // Simpan Header Transaksi (Sales)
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
                'sold_at' => !empty($data['sold_at'])
                    ? Carbon::parse($data['sold_at'])->utc()->toIso8601String()
                    : now()->utc()->toIso8601String(),
            ]);

            // Simpan Sale Items
            foreach ($itemsData as &$itemRecord) {
                $itemRecord['sale_id'] = $sale->id;
            }
            DB::table('sale_items')->insert($itemsData);

            // Jika status HOLD: jangan potong stok, saldo member, maupun kas
            if ($isHold) {
                return $sale->load(['items', 'cashier', 'member.memberType', 'member.wallet']);
            }

            // Jika COMPLETED: potong stok & catat ledger inventory
            $this->deductStock($data['items'], $outletId, $sale, $cashierId);

            // Simpan pembayaran, potong saldo member (jika ada), & catat aliran kas shift
            $this->processPayments($data['payments'] ?? [], $sale, $shift, $cashierId, $changeTotal);

            return $sale->load(['items', 'payments.paymentMethod', 'cashier', 'member.memberType', 'member.wallet']);
        });
    }

    /**
     * Validasi pembayaran tunggal maupun split payment agar kas tunai, non-tunai, saldo, & kasbon selalu klop
     *
     * @return array{paid_total: int, cash_total: int, non_cash_total: int, wallet_total: int, credit_total: int, change_total: int}
     */
    public function validateAndSummarizePayments(array $payments, int $grandTotal, ?int $memberId = null): array
    {
        if (empty($payments)) {
            throw new HttpException(422, 'Minimal satu metode pembayaran wajib diisi.');
        }

        $paymentMethodIds = collect($payments)->pluck('payment_method_id')->unique();
        $paymentMethods = PaymentMethod::whereIn('id', $paymentMethodIds)->get()->keyBy('id');

        $paidTotal = 0;
        $cashTotal = 0;
        $nonCashTotal = 0;
        $walletTotal = 0;
        $creditTotal = 0;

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

            if ($method->type === 'member_balance') {
                if (!$memberId) {
                    throw new HttpException(422, 'Pilih member terlebih dahulu untuk membayar menggunakan Saldo Member.');
                }
                $walletTotal += $amount;
            }

            if ($method->type === 'member_credit') {
                if (!$memberId) {
                    throw new HttpException(422, 'Pilih member terlebih dahulu untuk membayar menggunakan Kasbon / Potong Gaji.');
                }
                $creditTotal += $amount;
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
            'wallet_total' => $walletTotal,
            'credit_total' => $creditTotal,
            'change_total' => max(0, $paidTotal - $grandTotal),
        ];
    }

    /**
     * Memotong stok barang di gudang/toko
     */
    public function deductStock(array $items, int $outletId, Sale $sale, int $userId): void
    {
        $cafeEnabled = $this->modifierValidationService->isCafeEnabled($outletId);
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

        $ingredientDeductions = []; // [ingredient_variant_id => ['qty' => float, 'unit_cost' => int]]

        foreach ($sortedItems as $item) {
            $variant = $variants->get($item['variant_id']);
            if (!$variant) {
                continue;
            }

            $bom = ['has_recipe' => false, 'has_bom' => false, 'usages' => []];
            if ($cafeEnabled) {
                $modOptIds = $this->recipeService->extractModifierOptionIds($item);
                $bom = $this->recipeService->resolveItemBom(
                    (int) $sale->tenant_id,
                    (int) $variant->id,
                    (float) $item['qty'],
                    $modOptIds
                );

                foreach ($bom['usages'] as $usage) {
                    $ingId = $usage['ingredient_variant_id'];
                    if (!isset($ingredientDeductions[$ingId])) {
                        $ingredientDeductions[$ingId] = [
                            'qty' => 0.0,
                            'unit_cost' => $usage['unit_cost'],
                        ];
                    }
                    $ingredientDeductions[$ingId]['qty'] += $usage['base_qty'];
                }
            }

            // Jika varian memiliki resep aktif, stok bahan baku yang dipotong (bukan stok produk jadi)
            if ($bom['has_recipe']) {
                continue;
            }

            if ($variant->product && $variant->product->track_stock) {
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

        // Potong bahan baku teragregasi secara terurut untuk mencegah deadlock
        if (!empty($ingredientDeductions)) {
            ksort($ingredientDeductions);
            foreach ($ingredientDeductions as $ingVariantId => $info) {
                $qtyToDeduct = round((float) $info['qty'], 3);
                if ($qtyToDeduct <= 0) {
                    continue;
                }

                $this->recordStockMovementService->execute(
                    $outletId,
                    (int) $ingVariantId,
                    'recipe_usage',
                    -1 * $qtyToDeduct,
                    (int) $info['unit_cost'],
                    $userId,
                    'sales',
                    $sale->id,
                    "Pemakaian Resep #{$sale->receipt_no}"
                );
            }
        }
    }

    /**
     * Memproses pembayaran, saldo member, kasbon member, dan kas laci shift
     */
    public function processPayments(array $payments, Sale $sale, ?Shift $shift, int $userId, int $changeTotal): void
    {
        $paymentMethodIds = collect($payments)->pluck('payment_method_id')->unique();
        $paymentMethods = PaymentMethod::whereIn('id', $paymentMethodIds)->get()->keyBy('id');

        $cashReceived = 0;
        $nonCashTotal = 0;
        $walletAmount = 0;
        $walletMethodId = null;
        $creditAmount = 0;
        $creditMethodId = null;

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
                $cashReceived += (int) $payment['amount'];
            } else {
                $nonCashTotal += (int) $payment['amount'];
                if ($method && $method->type === 'member_balance') {
                    $walletAmount += (int) $payment['amount'];
                    $walletMethodId = $method->id;
                } elseif ($method && $method->type === 'member_credit') {
                    $creditAmount += (int) $payment['amount'];
                    $creditMethodId = $method->id;
                }
            }
        }

        // Kunci wallet sekali jika ada pembayaran saldo maupun kasbon
        if ($walletAmount > 0 || $creditAmount > 0) {
            if (!$sale->member_id) {
                throw new HttpException(422, 'Member wajib dipilih untuk pembayaran menggunakan Saldo Member atau Kasbon.');
            }

            DB::table('member_wallets')->insertOrIgnore([
                'member_id' => $sale->member_id,
                'balance' => 0,
                'credit_used' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            /** @var MemberWallet $wallet */
            $wallet = MemberWallet::where('member_id', $sale->member_id)
                ->lockForUpdate()
                ->firstOrFail();

            if ($walletAmount > 0) {
                if ((int) $wallet->balance < $walletAmount) {
                    $available = (int) $wallet->balance;
                    throw new HttpException(
                        422,
                        'Saldo member tidak mencukupi (tersedia: Rp ' . number_format($available, 0, ',', '.') . ').'
                    );
                }

                $newBalance = (int) $wallet->balance - $walletAmount;
                $wallet->update(['balance' => $newBalance]);

                WalletTransaction::create([
                    'tenant_id' => $sale->tenant_id,
                    'outlet_id' => $sale->outlet_id,
                    'member_id' => $sale->member_id,
                    'type' => 'payment',
                    'amount' => -1 * $walletAmount,
                    'balance_after' => $newBalance,
                    'sale_id' => $sale->id,
                    'payment_method_id' => $walletMethodId,
                    'reference' => $sale->receipt_no,
                    'note' => "Pembayaran transaksi #{$sale->receipt_no}",
                    'created_by' => $userId,
                    'created_at' => now(),
                ]);
            }

            if ($creditAmount > 0) {
                /** @var Member|null $member */
                $member = Member::where('id', $sale->member_id)->first();
                $creditLimit = (int) ($member?->credit_limit ?? 0);
                $currentUsed = (int) $wallet->credit_used;
                $remainingLimit = max(0, $creditLimit - $currentUsed);

                if ($creditLimit <= 0) {
                    throw new HttpException(422, 'Member ini belum memiliki plafon kasbon (limit Rp 0).');
                }

                if ($currentUsed + $creditAmount > $creditLimit) {
                    throw new HttpException(
                        422,
                        'Plafon kasbon tidak mencukupi (sisa limit: Rp ' . number_format($remainingLimit, 0, ',', '.') . ').'
                    );
                }

                $newCreditUsed = $currentUsed + $creditAmount;
                $wallet->update(['credit_used' => $newCreditUsed]);

                CreditTransaction::create([
                    'tenant_id' => $sale->tenant_id,
                    'outlet_id' => $sale->outlet_id,
                    'member_id' => $sale->member_id,
                    'type' => 'charge',
                    'amount' => $creditAmount,
                    'balance_after' => $newCreditUsed,
                    'sale_id' => $sale->id,
                    'payment_method_id' => $creditMethodId,
                    'reference' => $sale->receipt_no,
                    'note' => "Kasbon transaksi #{$sale->receipt_no}",
                    'created_by' => $userId,
                    'created_at' => now(),
                ]);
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