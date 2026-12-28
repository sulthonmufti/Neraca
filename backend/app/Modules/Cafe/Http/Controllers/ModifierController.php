<?php

namespace App\Modules\Cafe\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Cafe\Models\ModifierGroup;
use App\Modules\Cafe\Models\ModifierOption;
use App\Modules\Catalog\Models\Product;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class ModifierController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $groups = ModifierGroup::where('tenant_id', $tenantId)
            ->with(['options', 'products:id,name'])
            ->orderBy('sort_order')
            ->orderBy('id')
            ->get()
            ->map(fn (ModifierGroup $g) => [
                'id' => $g->id,
                'name' => $g->name,
                'selection_type' => $g->selection_type,
                'is_required' => (bool) $g->is_required,
                'min_select' => (int) $g->min_select,
                'max_select' => (int) $g->max_select,
                'sort_order' => (int) $g->sort_order,
                'is_active' => (bool) $g->is_active,
                'product_ids' => $g->products->pluck('id')->map(fn ($id) => (int) $id)->values()->all(),
                'products_count' => $g->products->count(),
                'options' => $g->options->map(fn (ModifierOption $o) => [
                    'id' => $o->id,
                    'name' => $o->name,
                    'price_delta' => (int) $o->price_delta,
                    'is_default' => (bool) $o->is_default,
                    'sort_order' => (int) $o->sort_order,
                    'is_active' => (bool) $o->is_active,
                ])->values()->all(),
            ]);

        return response()->json(['success' => true, 'data' => $groups]);
    }

    public function products(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $products = DB::table('products')
            ->leftJoin('categories', 'categories.id', '=', 'products.category_id')
            ->where('products.tenant_id', $tenantId)
            ->where('products.is_active', true)
            ->whereNull('products.deleted_at')
            ->orderBy('products.name')
            ->get([
                'products.id',
                'products.name',
                'categories.name as category_name',
            ]);

        $pivots = DB::table('product_modifier_groups')
            ->whereIn('product_id', $products->pluck('id'))
            ->get(['product_id', 'modifier_group_id'])
            ->groupBy('product_id');

        $data = $products->map(fn ($p) => [
            'id' => (int) $p->id,
            'name' => $p->name,
            'category_name' => $p->category_name ?? 'Tanpa Kategori',
            'modifier_group_ids' => ($pivots->get($p->id) ?? collect())
                ->pluck('modifier_group_id')
                ->map(fn ($id) => (int) $id)
                ->values()
                ->all(),
        ]);

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:100',
            'selection_type' => 'required|in:single,multiple',
            'is_required' => 'sometimes|boolean',
            'min_select' => 'nullable|integer|min:0|max:50',
            'max_select' => 'nullable|integer|min:1|max:50',
            'sort_order' => 'nullable|integer|min:0',
            'is_active' => 'sometimes|boolean',
            'options' => 'required|array|min:1',
            'options.*.name' => 'required|string|max:100',
            'options.*.price_delta' => 'nullable|integer',
            'options.*.is_default' => 'sometimes|boolean',
            'options.*.sort_order' => 'nullable|integer|min:0',
            'options.*.is_active' => 'sometimes|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi grup modifier gagal.',
                'errors' => $validator->errors(),
            ], 422);
        }

        $validated = $validator->validated();
        [$minSelect, $maxSelect] = $this->normalizeBounds($validated);

        $group = DB::transaction(function () use ($tenantId, $validated, $minSelect, $maxSelect) {
            $group = ModifierGroup::create([
                'tenant_id' => $tenantId,
                'name' => trim($validated['name']),
                'selection_type' => $validated['selection_type'],
                'is_required' => (bool) ($validated['is_required'] ?? false),
                'min_select' => $minSelect,
                'max_select' => $maxSelect,
                'sort_order' => (int) ($validated['sort_order'] ?? 0),
                'is_active' => (bool) ($validated['is_active'] ?? true),
            ]);

            foreach ($validated['options'] as $idx => $opt) {
                ModifierOption::create([
                    'modifier_group_id' => $group->id,
                    'name' => trim($opt['name']),
                    'price_delta' => (int) ($opt['price_delta'] ?? 0),
                    'is_default' => (bool) ($opt['is_default'] ?? false),
                    'sort_order' => (int) ($opt['sort_order'] ?? $idx),
                    'is_active' => (bool) ($opt['is_active'] ?? true),
                ]);
            }

            return $group->load('options');
        });

        activity('cafe')
            ->causedBy($request->user())
            ->performedOn($group)
            ->withProperties(['name' => $group->name, 'options_count' => $group->options->count()])
            ->log("Menambahkan grup modifier \"{$group->name}\"");

        return response()->json([
            'success' => true,
            'message' => 'Grup modifier berhasil dibuat.',
            'data' => $group,
        ], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $group = ModifierGroup::where('tenant_id', $tenantId)->findOrFail($id);

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:100',
            'selection_type' => 'required|in:single,multiple',
            'is_required' => 'sometimes|boolean',
            'min_select' => 'nullable|integer|min:0|max:50',
            'max_select' => 'nullable|integer|min:1|max:50',
            'sort_order' => 'nullable|integer|min:0',
            'is_active' => 'sometimes|boolean',
            'options' => 'required|array|min:1',
            'options.*.id' => 'nullable|integer',
            'options.*.name' => 'required|string|max:100',
            'options.*.price_delta' => 'nullable|integer',
            'options.*.is_default' => 'sometimes|boolean',
            'options.*.sort_order' => 'nullable|integer|min:0',
            'options.*.is_active' => 'sometimes|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembaruan grup modifier gagal.',
                'errors' => $validator->errors(),
            ], 422);
        }

        $validated = $validator->validated();
        [$minSelect, $maxSelect] = $this->normalizeBounds($validated);

        $updated = DB::transaction(function () use ($group, $validated, $minSelect, $maxSelect) {
            $group->update([
                'name' => trim($validated['name']),
                'selection_type' => $validated['selection_type'],
                'is_required' => (bool) ($validated['is_required'] ?? false),
                'min_select' => $minSelect,
                'max_select' => $maxSelect,
                'sort_order' => (int) ($validated['sort_order'] ?? 0),
                'is_active' => (bool) ($validated['is_active'] ?? true),
            ]);

            $keptIds = [];
            foreach ($validated['options'] as $idx => $opt) {
                $optId = isset($opt['id']) ? (int) $opt['id'] : null;
                $payload = [
                    'name' => trim($opt['name']),
                    'price_delta' => (int) ($opt['price_delta'] ?? 0),
                    'is_default' => (bool) ($opt['is_default'] ?? false),
                    'sort_order' => (int) ($opt['sort_order'] ?? $idx),
                    'is_active' => (bool) ($opt['is_active'] ?? true),
                ];

                if ($optId) {
                    $existing = ModifierOption::where('modifier_group_id', $group->id)
                        ->where('id', $optId)
                        ->first();
                    if ($existing) {
                        $existing->update($payload);
                        $keptIds[] = $existing->id;
                        continue;
                    }
                }

                $created = ModifierOption::create(array_merge($payload, [
                    'modifier_group_id' => $group->id,
                ]));
                $keptIds[] = $created->id;
            }

            ModifierOption::where('modifier_group_id', $group->id)
                ->when(!empty($keptIds), fn ($q) => $q->whereNotIn('id', $keptIds))
                ->delete();

            return $group->fresh('options');
        });

        activity('cafe')
            ->causedBy($request->user())
            ->performedOn($group)
            ->withProperties(['name' => $updated->name, 'options_count' => $updated->options->count()])
            ->log("Memperbarui grup modifier \"{$updated->name}\"");

        return response()->json([
            'success' => true,
            'message' => 'Grup modifier berhasil diperbarui.',
            'data' => $updated,
        ]);
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $group = ModifierGroup::where('tenant_id', $tenantId)->findOrFail($id);
        $name = $group->name;
        $group->delete();

        activity('cafe')
            ->causedBy($request->user())
            ->performedOn($group)
            ->withProperties(['name' => $name])
            ->log("Menghapus grup modifier \"{$name}\"");

        return response()->json([
            'success' => true,
            'message' => 'Grup modifier berhasil dihapus.',
        ]);
    }

    public function assignProducts(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $group = ModifierGroup::where('tenant_id', $tenantId)->findOrFail($id);

        $validated = $request->validate([
            'product_ids' => 'present|array',
            'product_ids.*' => [
                'integer',
                Rule::exists('products', 'id')->where('tenant_id', $tenantId),
            ],
        ]);

        $productIds = array_values(array_unique(array_map('intval', $validated['product_ids'])));
        $syncPayload = [];
        foreach ($productIds as $pid) {
            $syncPayload[$pid] = ['sort_order' => (int) $group->sort_order];
        }

        $group->products()->sync($syncPayload);

        return response()->json([
            'success' => true,
            'message' => 'Produk berhasil dikaitkan ke grup modifier.',
            'data' => [
                'modifier_group_id' => $group->id,
                'product_ids' => $productIds,
            ],
        ]);
    }

    /**
     * @return array{0: int, 1: int}
     */
    protected function normalizeBounds(array $validated): array
    {
        $isRequired = (bool) ($validated['is_required'] ?? false);
        $selectionType = $validated['selection_type'];

        if ($selectionType === 'single') {
            return [$isRequired ? 1 : 0, 1];
        }

        $min = (int) ($validated['min_select'] ?? 0);
        if ($isRequired && $min < 1) {
            $min = 1;
        }
        $max = max($min, (int) ($validated['max_select'] ?? max(1, $min)));

        return [$min, $max];
    }
}