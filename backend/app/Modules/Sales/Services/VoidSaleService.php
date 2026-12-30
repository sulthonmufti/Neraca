<?php

namespace App\Modules\Sales\Services;

use App\Modules\Cash\Models\Shift;
use App\Modules\Cash\Services\RecordCashMovementService;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Inventory\Services\RecordStockMovementService;
use App\Modules\Member\Models\CreditTransaction;
use App\Modules\Member\Models\MemberWallet;
use App\Modules\Member\Models\WalletTransaction;
use App\Modules\Sales\Models\Sale;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;
use App\Models\User;

class VoidSaleService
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

    public function execute(int $saleId, array $data, int $userId): Sale
    {
        return DB::transaction(function () use ($saleId, $data, $userId) {
            /** @var Sale|null $sale */
            $sale = Sale::with(['items', 'payments', 'shift'])
                ->where('id', $saleId)
                ->lockForUpdate()
                ->first();

            if (!$sale) {
                throw new HttpException(404, 'Transaksi penjualan tidak ditemukan.');
            }

            if ($sale->status === 'voided') {
                throw new HttpException(422, 'Transaksi ini sudah pernah dibatalkan (void).');
            }

            //Perbarui status transaksi menjadi voided
            $sale->update([
                'status' => 'voided',
                'voided_at' => now(),
                'void_reason' => $data['void_reason'],
                'voided_by' => $userId,
                'approved_by' => $data['approved_by'] ?? $userId,
            ]);

            //Kembalikan Stok (Inventory Ledger tipe 'sale_void')
            $sortedItems = collect($sale->items)->sortBy('variant_id')->values();
            $variantIds = $sortedItems->pluck('variant_id')->unique();

            $variants = ProductVariant::with('product')
                ->whereIn('id', $variantIds)
                ->get()
                ->keyBy('id');

            $variantUnits = DB::table('variant_units')
                ->whereIn('variant_id', $variantIds)
                ->get()
                ->keyBy(fn ($row) => $row->variant_id . '_' . $row->unit_id);

            // Ledger pemakaian bahan baku resep & modifier saat penjualan
            $recipeUsages = DB::table('stock_movements')
                ->where('outlet_id', $sale->outlet_id)
                ->where('ref_type', 'sales')
                ->where('ref_id', $sale->id)
                ->where('type', 'recipe_usage')
                ->orderBy('variant_id')
                ->get(['variant_id', 'qty_change', 'unit_cost']);

            // Varian yang stok produk jadinya benar-benar dipotong langsung saat penjualan
            $directSoldVariantIds = DB::table('stock_movements')
                ->where('outlet_id', $sale->outlet_id)
                ->where('ref_type', 'sales')
                ->where('ref_id', $sale->id)
                ->where('type', 'sale')
                ->pluck('variant_id')
                ->map(fn ($id) => (int) $id)
                ->all();

            foreach ($sortedItems as $item) {
                $variant = $variants->get($item->variant_id);

                if (
                    $variant && $variant->product && $variant->product->track_stock
                    && ($recipeUsages->isEmpty() || in_array((int) $item->variant_id, $directSoldVariantIds, true))
                ) {
                    $factor = 1.0;
                    if ((int) $item->unit_id !== (int) $variant->base_unit_id) {
                        $unitKey = $item->variant_id . '_' . $item->unit_id;
                        if ($variantUnits->has($unitKey)) {
                            $factor = (float) $variantUnits->get($unitKey)->factor;
                        }
                    }

                    $qtyToRestore = (float) $item->qty * $factor; // Positif untuk mengembalikan stok
                    $unitCost = (int) ($item->cost_snapshot ?? $variant->cost_price ?? 0);

                    $this->recordStockMovementService->execute(
                        $sale->outlet_id,
                        (int) $item->variant_id,
                        'sale_void',
                        $qtyToRestore,
                        $unitCost,
                        $userId,
                        'sales',
                        $sale->id,
                        "Void Transaksi #{$sale->receipt_no}"
                    );
                }
            }

            // Kembalikan pemakaian bahan baku resep & modifier persis sesuai ledger saat penjualan
            foreach ($recipeUsages as $usage) {
                $qtyToRestore = abs((float) $usage->qty_change);
                if ($qtyToRestore <= 0) {
                    continue;
                }

                $this->recordStockMovementService->execute(
                    $sale->outlet_id,
                    (int) $usage->variant_id,
                    'recipe_void',
                    $qtyToRestore,
                    (int) $usage->unit_cost,
                    $userId,
                    'sales',
                    $sale->id,
                    "Void Pemakaian Resep #{$sale->receipt_no}"
                );
            }

            //Balikkan Aliran Kas Laci (Cash Ledger tipe 'refund_cash') jika shift masih open
            if ($sale->shift_id) {
                /** @var Shift|null $shift */
                $shift = Shift::where('id', $sale->shift_id)->lockForUpdate()->first();

                if ($shift && $shift->status === 'open') {
                    $paymentMethodIds = $sale->payments->pluck('payment_method_id')->unique();
                    $paymentMethods = PaymentMethod::whereIn('id', $paymentMethodIds)->get()->keyBy('id');

                    $cashPaid = 0;
                    $nonCashTotal = 0;

                    foreach ($sale->payments as $payment) {
                        $method = $paymentMethods->get($payment->payment_method_id);
                        if ($method && $method->type === 'cash') {
                            $cashPaid += $payment->amount;
                        } else {
                            $nonCashTotal += $payment->amount;
                        }
                    }

                    // Uang tunai bersih yang masuk saat transaksi dulu
                    $netCash = max(0, $cashPaid - $sale->change_total);

                    if ($netCash > 0) {
                        $this->recordCashMovementService->execute(
                            $shift->id,
                            'refund_cash',
                            $netCash,
                            "Void Transaksi #{$sale->receipt_no}",
                            $userId,
                            $sale->id,
                            'void'
                        );
                    }

                    if ($nonCashTotal > 0) {
                        $shift->decrement('total_non_cash_sales', $nonCashTotal);
                    }
                }
            }

            // Kembalikan Saldo Member (Wallet Ledger tipe 'reversal') jika dibayar memakai Saldo Member
            if ($sale->member_id) {
                $allMethodIds = $sale->payments->pluck('payment_method_id')->unique();
                $allMethods = PaymentMethod::whereIn('id', $allMethodIds)->get()->keyBy('id');

                $walletRefundTotal = 0;
                $walletMethodId = null;

                foreach ($sale->payments as $payment) {
                    $m = $allMethods->get($payment->payment_method_id);
                    if ($m && $m->type === 'member_balance') {
                        $walletRefundTotal += (int) $payment->amount;
                        $walletMethodId = $m->id;
                    }
                }

                if ($walletRefundTotal > 0) {
                    /** @var MemberWallet|null $wallet */
                    $wallet = MemberWallet::where('member_id', $sale->member_id)
                        ->lockForUpdate()
                        ->first();

                    if ($wallet) {
                        $newBalance = (int) $wallet->balance + $walletRefundTotal;
                        $wallet->update(['balance' => $newBalance]);

                        WalletTransaction::create([
                            'tenant_id' => $sale->tenant_id,
                            'outlet_id' => $sale->outlet_id,
                            'member_id' => $sale->member_id,
                            'type' => 'reversal',
                            'amount' => $walletRefundTotal,
                            'balance_after' => $newBalance,
                            'sale_id' => $sale->id,
                            'payment_method_id' => $walletMethodId,
                            'reference' => $sale->receipt_no,
                            'note' => "Pembatalan (Void) transaksi #{$sale->receipt_no}",
                            'created_by' => $userId,
                            'created_at' => now(),
                        ]);
                    }
                }

                // Kembalikan Plafon Kasbon Member (Credit Ledger tipe 'reversal') jika dibayar memakai Kasbon
                $creditRefundTotal = 0;
                $creditMethodId = null;

                foreach ($sale->payments as $payment) {
                    $m = $allMethods->get($payment->payment_method_id);
                    if ($m && $m->type === 'member_credit') {
                        $creditRefundTotal += (int) $payment->amount;
                        $creditMethodId = $m->id;
                    }
                }

                if ($creditRefundTotal > 0) {
                    /** @var MemberWallet|null $wallet */
                    $wallet = MemberWallet::where('member_id', $sale->member_id)
                        ->lockForUpdate()
                        ->first();

                    if (!$wallet || (int) $wallet->credit_used < $creditRefundTotal) {
                        throw new HttpException(
                            422,
                            'Sebagian atau seluruh kasbon transaksi ini sudah dilunasi sehingga tidak dapat dibatalkan (void) otomatis. Gunakan fitur retur atau penyesuaian manual.'
                        );
                    }

                    $newCreditUsed = (int) $wallet->credit_used - $creditRefundTotal;
                    $wallet->update(['credit_used' => $newCreditUsed]);

                    CreditTransaction::create([
                        'tenant_id' => $sale->tenant_id,
                        'outlet_id' => $sale->outlet_id,
                        'member_id' => $sale->member_id,
                        'type' => 'reversal',
                        'amount' => -1 * $creditRefundTotal,
                        'balance_after' => $newCreditUsed,
                        'sale_id' => $sale->id,
                        'payment_method_id' => $creditMethodId,
                        'reference' => $sale->receipt_no,
                        'note' => "Pembatalan (Void) transaksi #{$sale->receipt_no}",
                        'created_by' => $userId,
                        'created_at' => now(),
                    ]);
                }
            }

            activity('sales')
                ->causedBy(User::find($userId))
                ->performedOn($sale)
                ->withProperties([
                    'receipt_no' => $sale->receipt_no,
                    'grand_total' => (int) $sale->grand_total,
                    'void_reason' => $data['void_reason'],
                    'approved_by' => $data['approved_by'] ?? $userId,
                ])
                ->log("Void transaksi #{$sale->receipt_no}");

            return $sale->fresh(['items', 'payments']);
        });
    }
}