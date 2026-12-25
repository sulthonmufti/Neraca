<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Inventory\Models\GoodsReceipt;
use App\Modules\Inventory\Models\PurchaseOrder;
use App\Modules\Inventory\Models\Supplier;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class SupplierController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $suppliers = Supplier::where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $suppliers,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'code' => [
                'required',
                'string',
                'max:30',
                Rule::unique('suppliers', 'code')->where('tenant_id', $tenantId),
            ],
            'name' => 'required|string|max:150',
            'contact_person' => 'nullable|string|max:100',
            'phone' => 'nullable|string|max:30',
            'email' => 'nullable|email|max:100',
            'address' => 'nullable|string',
            'term_days' => 'nullable|integer|min:0|max:365',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi supplier gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $supplier = Supplier::create([
            'tenant_id' => $tenantId,
            'code' => $request->input('code'),
            'name' => $request->input('name'),
            'contact_person' => $request->input('contact_person'),
            'phone' => $request->input('phone'),
            'email' => $request->input('email'),
            'address' => $request->input('address'),
            'term_days' => (int) ($request->input('term_days') ?? 0),
            'is_active' => true,
        ]);

        activity('inventory')
            ->causedBy($request->user())
            ->performedOn($supplier)
            ->withProperties([
                'code' => $supplier->code,
                'name' => $supplier->name,
                'term_days' => (int) $supplier->term_days,
                'is_active' => (bool) $supplier->is_active,
            ])
            ->log("Menambahkan supplier {$supplier->name} ({$supplier->code})");

        return response()->json([
            'success' => true,
            'message' => 'Supplier berhasil ditambahkan',
            'data' => $supplier,
        ], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $supplier = Supplier::where('tenant_id', $tenantId)->findOrFail($id);

        $validator = Validator::make($request->all(), [
            'code' => [
                'sometimes',
                'required',
                'string',
                'max:30',
                Rule::unique('suppliers', 'code')
                    ->where('tenant_id', $tenantId)
                    ->ignore($supplier->id),
            ],
            'name' => 'sometimes|required|string|max:150',
            'contact_person' => 'sometimes|nullable|string|max:100',
            'phone' => 'sometimes|nullable|string|max:30',
            'email' => 'sometimes|nullable|email|max:100',
            'address' => 'sometimes|nullable|string',
            'term_days' => 'sometimes|nullable|integer|min:0|max:365',
            'is_active' => 'sometimes|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembaruan supplier gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $data = $validator->validated();
        if (array_key_exists('term_days', $data) && $data['term_days'] === null) {
            $data['term_days'] = 0;
        }

        $trackedFields = ['code', 'name', 'contact_person', 'phone', 'email', 'address', 'term_days', 'is_active'];
        $before = $supplier->only($trackedFields);

        $supplier->update($data);
        $changedKeys = array_values(array_intersect(array_keys($supplier->getChanges()), $trackedFields));

        if (!empty($changedKeys)) {
            $supplier->refresh();
            $changes = [];
            foreach ($changedKeys as $field) {
                $changes[$field] = [
                    'old' => $before[$field] ?? null,
                    'new' => $supplier->{$field} ?? null,
                ];
            }

            $isStatusOnly = $changedKeys === ['is_active'];
            $actionLabel = $isStatusOnly
                ? ($supplier->is_active ? 'Mengaktifkan' : 'Menonaktifkan')
                : 'Memperbarui';

            activity('inventory')
                ->causedBy($request->user())
                ->performedOn($supplier)
                ->withProperties([
                    'code' => $supplier->code,
                    'name' => $supplier->name,
                    'changes' => $changes,
                ])
                ->log("{$actionLabel} supplier {$supplier->name} ({$supplier->code})");
        }

        return response()->json([
            'success' => true,
            'message' => 'Data supplier berhasil diperbarui',
            'data' => $supplier->fresh(),
        ]);
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $supplier = Supplier::where('tenant_id', $tenantId)->findOrFail($id);

        $usedInPo = PurchaseOrder::where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier->id)
            ->exists();

        $usedInGr = GoodsReceipt::where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier->id)
            ->exists();

        if ($usedInPo || $usedInGr) {
            return response()->json([
                'success' => false,
                'message' => 'Supplier tidak dapat dihapus karena sudah dipakai pada Purchase Order atau Penerimaan Barang. Silakan nonaktifkan saja.',
            ], 422);
        }

        $snapshot = [
            'code' => $supplier->code,
            'name' => $supplier->name,
            'term_days' => (int) $supplier->term_days,
        ];

        $supplier->delete();

        activity('inventory')
            ->causedBy($request->user())
            ->performedOn($supplier)
            ->withProperties($snapshot)
            ->log("Menghapus supplier {$snapshot['name']} ({$snapshot['code']})");

        return response()->json([
            'success' => true,
            'message' => 'Supplier berhasil dihapus',
        ]);
    }
}