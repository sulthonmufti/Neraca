<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Inventory\Models\PurchaseOrder;
use App\Modules\Inventory\Services\PurchaseOrderService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class PurchaseOrderController extends Controller
{
    protected PurchaseOrderService $purchaseOrderService;

    public function __construct(PurchaseOrderService $purchaseOrderService)
    {
        $this->purchaseOrderService = $purchaseOrderService;
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id');
        $status = $request->query('status');
        $supplierId = $request->query('supplier_id');
        $search = trim((string) $request->query('search', ''));

        $orders = PurchaseOrder::with([
            'supplier',
            'user:id,name',
            'items.variant.product',
            'items.unit:id,code,name',
            'goodsReceipts:id,purchase_order_id,receipt_no,total_cost,received_at',
        ])
            ->where('tenant_id', $tenantId)
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->when($status && $status !== 'all', fn ($q) => $q->where('status', $status))
            ->when($supplierId, fn ($q) => $q->where('supplier_id', $supplierId))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($sub) use ($search) {
                    $sub->where('po_no', 'ilike', "%{$search}%")
                        ->orWhereHas('supplier', fn ($sq) => $sq->where('name', 'ilike', "%{$search}%"));
                });
            })
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $orders,
        ]);
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $po = PurchaseOrder::with([
            'supplier',
            'user:id,name',
            'items.variant.product',
            'items.unit:id,code,name',
            'goodsReceipts.items',
        ])
            ->where('tenant_id', $tenantId)
            ->findOrFail($id);

        return response()->json([
            'success' => true,
            'data' => $po,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'outlet_id' => 'required|integer|exists:outlets,id',
            'supplier_id' => 'required|integer|exists:suppliers,id',
            'status' => 'nullable|in:draft,ordered',
            'order_date' => 'nullable|date_format:Y-m-d',
            'expected_date' => 'nullable|date_format:Y-m-d',
            'note' => 'nullable|string|max:500',
            'items' => 'required|array|min:1',
            'items.*.variant_id' => 'required|integer|exists:product_variants,id',
            'items.*.unit_id' => 'required|integer|exists:units,id',
            'items.*.qty_ordered' => 'required|numeric|min:0.001',
            'items.*.unit_cost' => 'required|integer|min:0',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi Purchase Order gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $po = $this->purchaseOrderService->create($validator->validated(), $user->id, $user->tenant_id);

            return response()->json([
                'success' => true,
                'message' => 'Purchase Order berhasil dibuat',
                'data' => $po,
            ], 201);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'supplier_id' => 'sometimes|required|integer|exists:suppliers,id',
            'order_date' => 'sometimes|nullable|date_format:Y-m-d',
            'expected_date' => 'sometimes|nullable|date_format:Y-m-d',
            'note' => 'sometimes|nullable|string|max:500',
            'items' => 'required|array|min:1',
            'items.*.variant_id' => 'required|integer|exists:product_variants,id',
            'items.*.unit_id' => 'required|integer|exists:units,id',
            'items.*.qty_ordered' => 'required|numeric|min:0.001',
            'items.*.unit_cost' => 'required|integer|min:0',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembaruan Purchase Order gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $po = $this->purchaseOrderService->updateDraft($id, $validator->validated(), $user->id, $user->tenant_id);

            return response()->json([
                'success' => true,
                'message' => 'Draft Purchase Order berhasil diperbarui',
                'data' => $po,
            ]);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function order(Request $request, int $id): JsonResponse
    {
        try {
            $user = $request->user();
            $po = $this->purchaseOrderService->markOrdered($id, $user->id, $user->tenant_id);

            return response()->json([
                'success' => true,
                'message' => 'Purchase Order berhasil dikirim (status: ordered)',
                'data' => $po,
            ]);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function cancel(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'cancel_reason' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $po = $this->purchaseOrderService->cancel(
                $id,
                $request->input('cancel_reason'),
                $user->id,
                $user->tenant_id
            );

            return response()->json([
                'success' => true,
                'message' => 'Purchase Order berhasil dibatalkan',
                'data' => $po,
            ]);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }
}