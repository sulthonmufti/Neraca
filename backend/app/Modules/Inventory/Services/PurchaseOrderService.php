<?php

namespace App\Modules\Inventory\Services;

use App\Models\User;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Inventory\Models\PurchaseOrder;
use App\Modules\Inventory\Models\PurchaseOrderCounter;
use App\Modules\Inventory\Models\PurchaseOrderItem;
use App\Modules\Inventory\Models\Supplier;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class PurchaseOrderService
{
    public function create(array $data, int $userId, int $tenantId): PurchaseOrder
    {
        return DB::transaction(function () use ($data, $userId, $tenantId) {
            $outletId = (int) $data['outlet_id'];
            $supplierId = (int) $data['supplier_id'];

            $supplier = Supplier::where('tenant_id', $tenantId)
                ->where('id', $supplierId)
                ->first();

            if (!$supplier || !$supplier->is_active) {
                throw new HttpException(422, 'Supplier tidak ditemukan atau sedang nonaktif.');
            }

            $today = Carbon::now('Asia/Jakarta')->toDateString();

            DB::table('purchase_order_counters')->insertOrIgnore([
                'outlet_id' => $outletId,
                'counter_date' => $today,
                'last_number' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            /** @var PurchaseOrderCounter $counter */
            $counter = PurchaseOrderCounter::where('outlet_id', $outletId)
                ->where('counter_date', $today)
                ->lockForUpdate()
                ->first();

            $counter->increment('last_number');
            $poNo = sprintf('PO-%s-%04d', str_replace('-', '', $today), $counter->last_number);

            [$preparedItems, $totalCost] = $this->prepareItems($data['items'], $tenantId);

            $status = ($data['status'] ?? 'draft') === 'ordered' ? 'ordered' : 'draft';
            $orderDate = !empty($data['order_date'])
                ? Carbon::parse($data['order_date'], 'Asia/Jakarta')->toDateString()
                : $today;

            $po = PurchaseOrder::create([
                'tenant_id' => $tenantId,
                'outlet_id' => $outletId,
                'supplier_id' => $supplier->id,
                'po_no' => $poNo,
                'status' => $status,
                'order_date' => $orderDate,
                'expected_date' => !empty($data['expected_date'])
                    ? Carbon::parse($data['expected_date'], 'Asia/Jakarta')->toDateString()
                    : null,
                'total_cost' => $totalCost,
                'note' => !empty($data['note']) ? trim((string) $data['note']) : null,
                'ordered_at' => $status === 'ordered' ? now() : null,
                'user_id' => $userId,
            ]);

            foreach ($preparedItems as $row) {
                PurchaseOrderItem::create([
                    'purchase_order_id' => $po->id,
                    'variant_id' => $row['variant_id'],
                    'unit_id' => $row['unit_id'],
                    'qty_ordered' => $row['qty_ordered'],
                    'qty_received' => 0,
                    'conversion_factor' => $row['conversion_factor'],
                    'unit_cost' => $row['unit_cost'],
                    'line_total' => $row['line_total'],
                ]);
            }

            activity('inventory')
                ->causedBy(User::find($userId))
                ->performedOn($po)
                ->withProperties([
                    'po_no' => $po->po_no,
                    'supplier' => $supplier->name,
                    'status' => $po->status,
                    'total_cost' => $totalCost,
                ])
                ->log("Membuat Purchase Order {$po->po_no} ({$po->status})");

            return $po->load(['supplier', 'user:id,name', 'items.variant.product', 'items.unit']);
        });
    }

    public function updateDraft(int $poId, array $data, int $userId, int $tenantId): PurchaseOrder
    {
        return DB::transaction(function () use ($poId, $data, $userId, $tenantId) {
            /** @var PurchaseOrder|null $po */
            $po = PurchaseOrder::where('tenant_id', $tenantId)
                ->where('id', $poId)
                ->lockForUpdate()
                ->first();

            if (!$po) {
                throw new HttpException(404, 'Purchase Order tidak ditemukan.');
            }

            if ($po->status !== 'draft') {
                throw new HttpException(422, 'Hanya Purchase Order berstatus draft yang dapat diubah.');
            }

            $supplierId = !empty($data['supplier_id']) ? (int) $data['supplier_id'] : (int) $po->supplier_id;
            $supplier = Supplier::where('tenant_id', $tenantId)
                ->where('id', $supplierId)
                ->first();

            if (!$supplier || !$supplier->is_active) {
                throw new HttpException(422, 'Supplier tidak ditemukan atau sedang nonaktif.');
            }

            [$preparedItems, $totalCost] = $this->prepareItems($data['items'], $tenantId);

            $po->items()->delete();
            foreach ($preparedItems as $row) {
                PurchaseOrderItem::create([
                    'purchase_order_id' => $po->id,
                    'variant_id' => $row['variant_id'],
                    'unit_id' => $row['unit_id'],
                    'qty_ordered' => $row['qty_ordered'],
                    'qty_received' => 0,
                    'conversion_factor' => $row['conversion_factor'],
                    'unit_cost' => $row['unit_cost'],
                    'line_total' => $row['line_total'],
                ]);
            }

            $po->update([
                'supplier_id' => $supplier->id,
                'order_date' => !empty($data['order_date'])
                    ? Carbon::parse($data['order_date'], 'Asia/Jakarta')->toDateString()
                    : $po->order_date,
                'expected_date' => array_key_exists('expected_date', $data)
                    ? (!empty($data['expected_date']) ? Carbon::parse($data['expected_date'], 'Asia/Jakarta')->toDateString() : null)
                    : $po->expected_date,
                'total_cost' => $totalCost,
                'note' => array_key_exists('note', $data)
                    ? (!empty($data['note']) ? trim((string) $data['note']) : null)
                    : $po->note,
            ]);

            activity('inventory')
                ->causedBy(User::find($userId))
                ->performedOn($po)
                ->withProperties(['po_no' => $po->po_no, 'total_cost' => $totalCost])
                ->log("Memperbarui draft Purchase Order {$po->po_no}");

            return $po->fresh(['supplier', 'user:id,name', 'items.variant.product', 'items.unit']);
        });
    }

    public function markOrdered(int $poId, int $userId, int $tenantId): PurchaseOrder
    {
        return DB::transaction(function () use ($poId, $userId, $tenantId) {
            /** @var PurchaseOrder|null $po */
            $po = PurchaseOrder::where('tenant_id', $tenantId)
                ->where('id', $poId)
                ->lockForUpdate()
                ->first();

            if (!$po) {
                throw new HttpException(404, 'Purchase Order tidak ditemukan.');
            }

            if ($po->status !== 'draft') {
                throw new HttpException(422, 'Hanya PO berstatus draft yang dapat dikirim (ordered).');
            }

            $po->update([
                'status' => 'ordered',
                'ordered_at' => now(),
            ]);

            activity('inventory')
                ->causedBy(User::find($userId))
                ->performedOn($po)
                ->withProperties(['po_no' => $po->po_no])
                ->log("Mengirim Purchase Order {$po->po_no} ke supplier");

            return $po->fresh(['supplier', 'user:id,name', 'items.variant.product', 'items.unit']);
        });
    }

    public function cancel(int $poId, ?string $reason, int $userId, int $tenantId): PurchaseOrder
    {
        return DB::transaction(function () use ($poId, $reason, $userId, $tenantId) {
            /** @var PurchaseOrder|null $po */
            $po = PurchaseOrder::with('items')
                ->where('tenant_id', $tenantId)
                ->where('id', $poId)
                ->lockForUpdate()
                ->first();

            if (!$po) {
                throw new HttpException(404, 'Purchase Order tidak ditemukan.');
            }

            if (!in_array($po->status, ['draft', 'ordered'], true)) {
                throw new HttpException(
                    422,
                    'PO yang sudah mulai diterima atau selesai tidak dapat dibatalkan.'
                );
            }

            $alreadyReceived = $po->items->sum(fn ($it) => (float) $it->qty_received);
            if ($alreadyReceived > 0) {
                throw new HttpException(422, 'PO ini sudah memiliki barang diterima sehingga tidak dapat dibatalkan.');
            }

            $po->update([
                'status' => 'cancelled',
                'cancelled_at' => now(),
                'cancel_reason' => $reason ? trim($reason) : 'Dibatalkan pengguna',
            ]);

            activity('inventory')
                ->causedBy(User::find($userId))
                ->performedOn($po)
                ->withProperties(['po_no' => $po->po_no, 'reason' => $po->cancel_reason])
                ->log("Membatalkan Purchase Order {$po->po_no}");

            return $po->fresh(['supplier', 'user:id,name', 'items.variant.product', 'items.unit']);
        });
    }

    protected function prepareItems(array $items, int $tenantId): array
    {
        $variantIds = collect($items)->pluck('variant_id')->unique()->values();
        $variants = ProductVariant::with('product')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $variantIds)
            ->get()
            ->keyBy('id');

        $variantUnits = DB::table('variant_units')
            ->whereIn('variant_id', $variantIds)
            ->get()
            ->keyBy(fn ($u) => $u->variant_id . '_' . $u->unit_id);

        $prepared = [];
        $totalCost = 0;

        foreach ($items as $item) {
            $variantId = (int) $item['variant_id'];
            $unitId = (int) $item['unit_id'];
            $qtyOrdered = (float) $item['qty_ordered'];
            $unitCost = (int) $item['unit_cost'];

            /** @var ProductVariant|null $variant */
            $variant = $variants->get($variantId);
            if (!$variant) {
                throw new HttpException(422, "Varian produk ID {$variantId} tidak ditemukan.");
            }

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

            $lineTotal = (int) round($qtyOrdered * $unitCost);
            $totalCost += $lineTotal;

            $prepared[] = [
                'variant_id' => $variantId,
                'unit_id' => $unitId,
                'qty_ordered' => $qtyOrdered,
                'conversion_factor' => $factor,
                'unit_cost' => $unitCost,
                'line_total' => $lineTotal,
            ];
        }

        return [$prepared, $totalCost];
    }
}