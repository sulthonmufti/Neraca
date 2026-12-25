<?php

namespace App\Modules\Inventory\Services;

use App\Models\User;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Inventory\Models\GoodsReceipt;
use App\Modules\Inventory\Models\GoodsReceiptCounter;
use App\Modules\Inventory\Models\GoodsReceiptItem;
use App\Modules\Inventory\Models\PurchaseOrder;
use App\Modules\Inventory\Models\PurchaseOrderItem;
use App\Modules\Inventory\Models\StockLevel;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class CreateGoodsReceiptService
{
    protected RecordStockMovementService $recordStockMovementService;

    public function __construct(RecordStockMovementService $recordStockMovementService)
    {
        $this->recordStockMovementService = $recordStockMovementService;
    }

    public function execute(array $data, int $userId, int $tenantId): GoodsReceipt
    {
        return DB::transaction(function () use ($data, $userId, $tenantId) {
            $outletId = (int) $data['outlet_id'];
            $today = Carbon::now('Asia/Jakarta')->toDateString();
            $supplierId = !empty($data['supplier_id']) ? (int) $data['supplier_id'] : null;

            // 1. Validasi & Kunci Purchase Order jika penerimaan berasal dari PO
            /** @var PurchaseOrder|null $purchaseOrder */
            $purchaseOrder = null;
            $poItemsById = collect();

            if (!empty($data['purchase_order_id'])) {
                $purchaseOrder = PurchaseOrder::where('tenant_id', $tenantId)
                    ->where('id', (int) $data['purchase_order_id'])
                    ->lockForUpdate()
                    ->first();

                if (!$purchaseOrder) {
                    throw new HttpException(404, 'Purchase Order tidak ditemukan.');
                }

                if ((int) $purchaseOrder->outlet_id !== $outletId) {
                    throw new HttpException(422, 'Purchase Order tidak sesuai dengan outlet yang dipilih.');
                }

                if (!in_array($purchaseOrder->status, ['ordered', 'partial'], true)) {
                    throw new HttpException(
                        422,
                        "Purchase Order #{$purchaseOrder->po_no} berstatus '{$purchaseOrder->status}' sehingga tidak dapat diterima."
                    );
                }

                if ($supplierId && $supplierId !== (int) $purchaseOrder->supplier_id) {
                    throw new HttpException(422, 'Supplier penerimaan barang harus sama dengan supplier pada PO.');
                }

                $supplierId = (int) $purchaseOrder->supplier_id;

                $poItemsById = PurchaseOrderItem::where('purchase_order_id', $purchaseOrder->id)
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->get()
                    ->keyBy('id');
            }

            // 2. Generate Nomor Dokumen GRN Atomik per Outlet
            DB::table('goods_receipt_counters')->insertOrIgnore([
                'outlet_id' => $outletId,
                'counter_date' => $today,
                'last_number' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            /** @var GoodsReceiptCounter $counter */
            $counter = GoodsReceiptCounter::where('outlet_id', $outletId)
                ->where('counter_date', $today)
                ->lockForUpdate()
                ->first();

            $counter->increment('last_number');
            $receiptNo = sprintf('GRN-%s-%05d', str_replace('-', '', $today), $counter->last_number);

            // 3. Kunci varian urut menaik untuk cegah deadlock
            $sortedItems = collect($data['items'])->sortBy('variant_id')->values();
            $variantIds = $sortedItems->pluck('variant_id')->unique();

            $variants = ProductVariant::with('product')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $variantIds)
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            $variantUnits = DB::table('variant_units')
                ->whereIn('variant_id', $variantIds)
                ->get()
                ->keyBy(fn ($u) => $u->variant_id . '_' . $u->unit_id);

            $totalCost = 0;
            $preparedItems = [];
            $incomingQtyByPoItem = [];

            foreach ($sortedItems as $item) {
                $variantId = (int) $item['variant_id'];
                $unitId = (int) $item['unit_id'];
                $qty = (float) $item['qty'];
                $unitCost = (int) $item['unit_cost'];

                /** @var ProductVariant|null $variant */
                $variant = $variants->get($variantId);
                if (!$variant) {
                    throw new HttpException(422, "Varian produk ID {$variantId} tidak ditemukan.");
                }

                // Cocokkan item terhadap PO jika penerimaan memakai PO
                /** @var PurchaseOrderItem|null $matchedPoItem */
                $matchedPoItem = null;
                if ($purchaseOrder) {
                    if (!empty($item['purchase_order_item_id'])) {
                        $matchedPoItem = $poItemsById->get((int) $item['purchase_order_item_id']);
                    } else {
                        $matchedPoItem = $poItemsById->first(
                            fn (PurchaseOrderItem $pi) =>
                                (int) $pi->variant_id === $variantId && (int) $pi->unit_id === $unitId
                        );
                    }

                    if (!$matchedPoItem) {
                        throw new HttpException(
                            422,
                            "Item '{$variant->name}' tidak terdaftar pada PO #{$purchaseOrder->po_no}."
                        );
                    }

                    if ((int) $matchedPoItem->variant_id !== $variantId || (int) $matchedPoItem->unit_id !== $unitId) {
                        throw new HttpException(
                            422,
                            "Varian atau satuan item tidak sesuai dengan baris PO #{$purchaseOrder->po_no}."
                        );
                    }

                    $alreadyQueued = $incomingQtyByPoItem[$matchedPoItem->id] ?? 0.0;
                    $remainingPoQty = (float) $matchedPoItem->qty_ordered - (float) $matchedPoItem->qty_received - $alreadyQueued;

                    if ($qty > $remainingPoQty + 0.0001) {
                        throw new HttpException(
                            422,
                            "Qty terima '{$variant->name}' ({$qty}) melebihi sisa pesanan PO (" . round(max(0, $remainingPoQty), 3) . ').'
                        );
                    }

                    $incomingQtyByPoItem[$matchedPoItem->id] = $alreadyQueued + $qty;
                }

                // Cek faktor konversi satuan
                $factor = 1.0;
                if ($unitId !== (int) $variant->base_unit_id) {
                    $unitKey = $variantId . '_' . $unitId;
                    if (!$variantUnits->has($unitKey)) {
                        throw new HttpException(
                            422,
                            "Satuan unit ID {$unitId} belum terdaftar pada konversi satuan untuk '{$variant->name}'."
                        );
                    }
                    $factor = (float) $variantUnits->get($unitKey)->factor;
                }

                $baseQty = $qty * $factor;
                $lineTotal = (int) round($qty * $unitCost);
                $baseUnitCost = $factor > 0 ? (int) round($unitCost / $factor) : $unitCost;

                $totalCost += $lineTotal;

                $preparedItems[] = [
                    'variant' => $variant,
                    'variant_id' => $variantId,
                    'unit_id' => $unitId,
                    'purchase_order_item_id' => $matchedPoItem?->id,
                    'qty' => $qty,
                    'conversion_factor' => $factor,
                    'base_qty' => $baseQty,
                    'unit_cost' => $unitCost,
                    'base_unit_cost' => $baseUnitCost,
                    'line_total' => $lineTotal,
                    'batch_no' => $item['batch_no'] ?? null,
                    'expired_date' => $item['expired_date'] ?? null,
                ];
            }

            // 4. Simpan Header Goods Receipt
            $goodsReceipt = GoodsReceipt::create([
                'tenant_id' => $tenantId,
                'outlet_id' => $outletId,
                'supplier_id' => $supplierId,
                'purchase_order_id' => $purchaseOrder?->id,
                'receipt_no' => $receiptNo,
                'supplier_invoice_no' => $data['supplier_invoice_no'] ?? null,
                'status' => 'completed',
                'total_cost' => $totalCost,
                'note' => $data['note'] ?? null,
                'received_at' => !empty($data['received_at'])
                    ? Carbon::parse($data['received_at'])->utc()->toIso8601String()
                    : now()->utc()->toIso8601String(),
                'user_id' => $userId,
            ]);

            // 5. Simpan Detail Item, Update HPP Moving Average, & Catat Ledger Stok
            $costChanges = [];

            foreach ($preparedItems as $row) {
                GoodsReceiptItem::create([
                    'goods_receipt_id' => $goodsReceipt->id,
                    'purchase_order_item_id' => $row['purchase_order_item_id'],
                    'variant_id' => $row['variant_id'],
                    'unit_id' => $row['unit_id'],
                    'qty' => $row['qty'],
                    'conversion_factor' => $row['conversion_factor'],
                    'base_qty' => $row['base_qty'],
                    'unit_cost' => $row['unit_cost'],
                    'base_unit_cost' => $row['base_unit_cost'],
                    'line_total' => $row['line_total'],
                    'batch_no' => $row['batch_no'],
                    'expired_date' => $row['expired_date'],
                ]);

                /** @var ProductVariant $variant */
                $variant = $row['variant'];

                // Hitung Moving Average Cost sebelum stok ditambah
                $currentStockRow = StockLevel::where('outlet_id', $outletId)
                    ->where('variant_id', $variant->id)
                    ->lockForUpdate()
                    ->first();

                $oldQty = $currentStockRow ? max(0.0, (float) $currentStockRow->qty) : 0.0;
                $oldCost = (int) ($variant->cost_price ?? 0);
                $incomingBaseQty = (float) $row['base_qty'];
                $incomingBaseCost = (int) $row['base_unit_cost'];
                $newCost = $oldCost;

                if ($oldQty + $incomingBaseQty > 0) {
                    $newMovingAvgCost = (int) round(
                        (($oldQty * $oldCost) + ($incomingBaseQty * $incomingBaseCost)) / ($oldQty + $incomingBaseQty)
                    );
                    $newCost = $newMovingAvgCost;
                    $variant->update(['cost_price' => $newMovingAvgCost]);
                }

                if ($newCost !== $oldCost) {
                    $diff = $newCost - $oldCost;
                    $costChanges[] = [
                        'variant' => $variant,
                        'variant_id' => $variant->id,
                        'sku' => $variant->sku,
                        'name' => $variant->product ? "{$variant->product->name} ({$variant->name})" : $variant->name,
                        'old_cost' => $oldCost,
                        'incoming_base_qty' => $incomingBaseQty,
                        'incoming_base_unit_cost' => $incomingBaseCost,
                        'new_cost' => $newCost,
                        'diff' => $diff,
                        'diff_percent' => $oldCost > 0 ? round(($diff / $oldCost) * 100, 2) : null,
                    ];
                }

                // Catat ke Ledger Stok jika produk melacak stok (track_stock = true)
                if ($variant->product && $variant->product->track_stock) {
                    $poSuffix = $purchaseOrder ? " (PO #{$purchaseOrder->po_no})" : '';
                    $this->recordStockMovementService->execute(
                        $outletId,
                        $variant->id,
                        'receipt',
                        $incomingBaseQty,
                        $incomingBaseCost,
                        $userId,
                        'goods_receipts',
                        $goodsReceipt->id,
                        "Penerimaan Barang #{$goodsReceipt->receipt_no}{$poSuffix}"
                    );
                }
            }

            // 6. Perbarui qty_received & status PO (partial / received)
            if ($purchaseOrder) {
                foreach ($incomingQtyByPoItem as $poItemId => $receivedQty) {
                    /** @var PurchaseOrderItem $poItem */
                    $poItem = $poItemsById->get($poItemId);
                    $poItem->update([
                        'qty_received' => (float) $poItem->qty_received + $receivedQty,
                    ]);
                }

                $allFullyReceived = $poItemsById->every(
                    fn (PurchaseOrderItem $pi) => (float) $pi->qty_received >= (float) $pi->qty_ordered - 0.0001
                );

                $purchaseOrder->update([
                    'status' => $allFullyReceived ? 'received' : 'partial',
                ]);
            }

            $actor = User::find($userId);

            // Strip objek model sebelum dimasukkan ke JSON properties
            $costChangesSummary = array_map(
                fn (array $c) => collect($c)->except('variant')->all(),
                $costChanges
            );

            activity('inventory')
                ->causedBy($actor)
                ->performedOn($goodsReceipt)
                ->withProperties([
                    'receipt_no' => $goodsReceipt->receipt_no,
                    'po_no' => $purchaseOrder?->po_no,
                    'total_cost' => $totalCost,
                    'cost_changes_count' => count($costChangesSummary),
                    'cost_changes' => $costChangesSummary,
                ])
                ->log("Penerimaan barang #{$goodsReceipt->receipt_no}" . ($purchaseOrder ? " dari PO #{$purchaseOrder->po_no}" : ''));

            foreach ($costChanges as $change) {
                $props = collect($change)->except('variant')->merge([
                    'receipt_no' => $goodsReceipt->receipt_no,
                    'po_no' => $purchaseOrder?->po_no,
                ])->all();

                $oldFormatted = number_format($change['old_cost'], 0, ',', '.');
                $newFormatted = number_format($change['new_cost'], 0, ',', '.');

                activity('inventory')
                    ->causedBy($actor)
                    ->performedOn($change['variant'])
                    ->withProperties($props)
                    ->log("Perubahan HPP {$change['name']} ({$change['sku']}): Rp {$oldFormatted} → Rp {$newFormatted} (GRN #{$goodsReceipt->receipt_no})");
            }

            return $goodsReceipt->load(['supplier', 'purchaseOrder:id,po_no,status', 'items.variant.product', 'items.unit', 'user:id,name']);
        });
    }
}