<?php

namespace App\Modules\Cafe\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Cafe\Models\ModifierOption;
use App\Modules\Cafe\Models\ModifierOptionIngredient;
use App\Modules\Cafe\Models\ProductRecipe;
use App\Modules\Cafe\Models\RecipeItem;
use App\Modules\Cafe\Services\RecipeService;
use App\Modules\Catalog\Models\ProductVariant;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class RecipeController extends Controller
{
    public function __construct(
        protected RecipeService $recipeService
    ) {}

    public function index(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;

        $recipes = ProductRecipe::where('tenant_id', $tenantId)
            ->with(['variant.product', 'items.ingredientVariant.product', 'items.unit'])
            ->orderByDesc('id')
            ->get();

        $stockLevels = $outletId
            ? DB::table('stock_levels')->where('outlet_id', $outletId)->pluck('qty', 'variant_id')
            : collect();

        $availability = $outletId
            ? $this->recipeService->getCatalogRecipeAvailability(
                $tenantId,
                $recipes->pluck('variant_id')->map(fn ($id) => (int) $id)->all(),
                $stockLevels
            )
            : collect();

        $data = $recipes->map(function (ProductRecipe $recipe) use ($availability, $outletId, $stockLevels) {
            $breakdown = $this->recipeService->calculateRecipeBreakdown(
                $recipe,
                $outletId ? $stockLevels : null
            );
            $variant = $recipe->variant;
            $prodName = $variant?->product?->name ?? 'Menu';
            $displayName = ($variant?->name && strtolower($variant->name) !== 'default')
                ? "{$prodName} ({$variant->name})"
                : $prodName;

            $sellPrice = (int) ($variant?->sell_price ?? 0);
            $calculatedCost = $breakdown['unit_cost'];
            $marginPct = $sellPrice > 0 ? round((($sellPrice - $calculatedCost) / $sellPrice) * 100, 1) : 0.0;
            $avail = $availability->get((int) $recipe->variant_id);

            return [
                'id' => (int) $recipe->id,
                'variant_id' => (int) $recipe->variant_id,
                'sku' => $variant?->sku ?? '-',
                'menu_name' => $displayName,
                'sell_price' => $sellPrice,
                'current_cost_price' => (int) ($variant?->cost_price ?? 0),
                'calculated_cost' => $calculatedCost,
                'margin_pct' => $marginPct,
                'yield_qty' => (float) $recipe->yield_qty,
                'note' => $recipe->note,
                'is_active' => (bool) $recipe->is_active,
                'available_portions' => $avail['available_portions'] ?? null,
                'bottleneck_ingredient' => $avail['bottleneck_ingredient'] ?? null,
                'items' => $breakdown['ingredients'],
            ];
        })->values();

        return response()->json(['success' => true, 'data' => $data]);
    }

    /**
     * Daftar varian menu, varian bahan baku (+ satuan konversi), dan opsi modifier untuk form resep.
     */
    public function formOptions(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $units = DB::table('units')
            ->where('tenant_id', $tenantId)
            ->orderBy('code')
            ->get(['id', 'code', 'name'])
            ->keyBy('id');

        $variantsRaw = DB::table('product_variants')
            ->join('products', 'products.id', '=', 'product_variants.product_id')
            ->where('products.tenant_id', $tenantId)
            ->where('products.is_active', true)
            ->where('product_variants.is_active', true)
            ->whereNull('products.deleted_at')
            ->whereNull('product_variants.deleted_at')
            ->orderBy('products.name')
            ->get([
                'product_variants.id',
                'product_variants.sku',
                'product_variants.name as variant_name',
                'product_variants.base_unit_id',
                'product_variants.cost_price',
                'product_variants.sell_price',
                'products.name as product_name',
                'products.kind',
                'products.track_stock',
            ]);

        $variantUnitsByVariant = DB::table('variant_units')
            ->whereIn('variant_id', $variantsRaw->pluck('id'))
            ->get(['variant_id', 'unit_id', 'factor'])
            ->groupBy('variant_id');

        $existingRecipeVariantIds = ProductRecipe::where('tenant_id', $tenantId)
            ->pluck('variant_id')
            ->map(fn ($id) => (int) $id)
            ->all();

        $menus = [];
        $ingredients = [];

        foreach ($variantsRaw as $v) {
            $displayName = ($v->variant_name && strtolower($v->variant_name) !== 'default')
                ? "{$v->product_name} ({$v->variant_name})"
                : $v->product_name;

            $baseUnit = $units->get($v->base_unit_id);
            $allowedUnits = [[
                'id' => (int) $v->base_unit_id,
                'code' => $baseUnit?->code ?? 'pcs',
                'name' => $baseUnit?->name ?? 'Pcs',
                'factor' => 1.0,
            ]];

            foreach ($variantUnitsByVariant->get($v->id, collect()) as $vu) {
                if ((int) $vu->unit_id === (int) $v->base_unit_id) {
                    continue;
                }
                $u = $units->get($vu->unit_id);
                if ($u) {
                    $allowedUnits[] = [
                        'id' => (int) $u->id,
                        'code' => $u->code,
                        'name' => $u->name,
                        'factor' => (float) $vu->factor,
                    ];
                }
            }

            if ($v->kind !== 'ingredient') {
                $menus[] = [
                    'variant_id' => (int) $v->id,
                    'sku' => $v->sku,
                    'name' => $displayName,
                    'kind' => $v->kind,
                    'sell_price' => (int) $v->sell_price,
                    'cost_price' => (int) $v->cost_price,
                    'has_recipe' => in_array((int) $v->id, $existingRecipeVariantIds, true),
                ];
            }

            $ingredients[] = [
                'variant_id' => (int) $v->id,
                'sku' => $v->sku,
                'name' => $displayName,
                'kind' => $v->kind,
                'track_stock' => (bool) $v->track_stock,
                'base_unit_id' => (int) $v->base_unit_id,
                'base_unit_code' => $baseUnit?->code ?? 'pcs',
                'cost_price' => (int) $v->cost_price,
                'units' => $allowedUnits,
            ];
        }

        // Opsi modifier + bahan bakunya
        $modifierOptions = DB::table('modifier_options')
            ->join('modifier_groups', 'modifier_groups.id', '=', 'modifier_options.modifier_group_id')
            ->where('modifier_groups.tenant_id', $tenantId)
            ->orderBy('modifier_groups.sort_order')
            ->orderBy('modifier_options.sort_order')
            ->get([
                'modifier_options.id',
                'modifier_options.name as option_name',
                'modifier_options.price_delta',
                'modifier_groups.name as group_name',
            ]);

        $modIngs = ModifierOptionIngredient::whereIn('modifier_option_id', $modifierOptions->pluck('id'))
            ->with(['ingredientVariant.product', 'unit'])
            ->get()
            ->groupBy('modifier_option_id');

        $modOptionsData = $modifierOptions->map(fn ($o) => [
            'id' => (int) $o->id,
            'group_name' => $o->group_name,
            'option_name' => $o->option_name,
            'price_delta' => (int) $o->price_delta,
            'ingredients' => ($modIngs->get($o->id) ?? collect())->map(fn (ModifierOptionIngredient $mi) => [
                'id' => (int) $mi->id,
                'ingredient_variant_id' => (int) $mi->ingredient_variant_id,
                'ingredient_name' => $mi->ingredientVariant?->product?->name ?? 'Bahan',
                'unit_id' => (int) $mi->unit_id,
                'unit_code' => $mi->unit?->code ?? 'pcs',
                'qty' => (float) $mi->qty,
                'waste_percent' => (float) $mi->waste_percent,
            ])->values()->all(),
        ])->values();

        return response()->json([
            'success' => true,
            'data' => [
                'menus' => $menus,
                'ingredients' => $ingredients,
                'modifier_options' => $modOptionsData,
            ],
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'variant_id' => [
                'required',
                'integer',
                Rule::exists('product_variants', 'id')->where('tenant_id', $tenantId),
            ],
            'yield_qty' => 'nullable|numeric|min:0.001',
            'note' => 'nullable|string|max:500',
            'is_active' => 'sometimes|boolean',
            'sync_cost_price' => 'sometimes|boolean',
            'items' => 'required|array|min:1',
            'items.*.ingredient_variant_id' => [
                'required',
                'integer',
                Rule::exists('product_variants', 'id')->where('tenant_id', $tenantId),
            ],
            'items.*.unit_id' => [
                'required',
                'integer',
                Rule::exists('units', 'id')->where('tenant_id', $tenantId),
            ],
            'items.*.qty' => 'required|numeric|min:0.001',
            'items.*.waste_percent' => 'nullable|numeric|min:0|max:95',
            'items.*.note' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi resep gagal.',
                'errors' => $validator->errors(),
            ], 422);
        }

        $validated = $validator->validated();
        $variantId = (int) $validated['variant_id'];

        foreach ($validated['items'] as $it) {
            if ((int) $it['ingredient_variant_id'] === $variantId) {
                return response()->json([
                    'success' => false,
                    'message' => 'Varian menu tidak boleh menjadi bahan baku bagi dirinya sendiri.',
                ], 422);
            }
        }

        $syncCost = (bool) ($validated['sync_cost_price'] ?? true);

        [$recipe, $calculatedCost] = DB::transaction(function () use ($tenantId, $variantId, $validated, $syncCost) {
            /** @var ProductRecipe $recipe */
            $recipe = ProductRecipe::updateOrCreate(
                ['tenant_id' => $tenantId, 'variant_id' => $variantId],
                [
                    'yield_qty' => (float) ($validated['yield_qty'] ?? 1),
                    'note' => $validated['note'] ?? null,
                    'is_active' => (bool) ($validated['is_active'] ?? true),
                ]
            );

            RecipeItem::where('recipe_id', $recipe->id)->delete();
            foreach ($validated['items'] as $it) {
                RecipeItem::create([
                    'recipe_id' => $recipe->id,
                    'ingredient_variant_id' => (int) $it['ingredient_variant_id'],
                    'unit_id' => (int) $it['unit_id'],
                    'qty' => (float) $it['qty'],
                    'waste_percent' => (float) ($it['waste_percent'] ?? 0),
                    'note' => isset($it['note']) && trim((string) $it['note']) !== '' ? trim((string) $it['note']) : null,
                ]);
            }

            $recipe->load(['items.ingredientVariant.product', 'items.unit']);
            $calculatedCost = $syncCost
                ? $this->recipeService->syncVariantCostFromRecipe($recipe)
                : $this->recipeService->calculateRecipeBreakdown($recipe)['unit_cost'];

            return [$recipe, $calculatedCost];
        });

        $menuVariant = ProductVariant::with('product')->find($variantId);
        $menuLabel = $menuVariant?->product?->name ?? "Varian #{$variantId}";

        activity('cafe')
            ->causedBy($request->user())
            ->performedOn($recipe)
            ->withProperties([
                'variant_id' => $variantId,
                'calculated_cost' => $calculatedCost,
                'ingredients_count' => $recipe->items->count(),
            ])
            ->log("Menyimpan resep bahan baku \"{$menuLabel}\"");

        return response()->json([
            'success' => true,
            'message' => 'Resep bahan baku berhasil disimpan.',
            'data' => [
                'id' => $recipe->id,
                'variant_id' => $recipe->variant_id,
                'calculated_cost' => $calculatedCost,
                'items_count' => $recipe->items->count(),
            ],
        ], 201);
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $recipe = ProductRecipe::where('tenant_id', $tenantId)->findOrFail($id);
        $variantId = $recipe->variant_id;
        $recipe->delete();

        activity('cafe')
            ->causedBy($request->user())
            ->withProperties(['variant_id' => $variantId])
            ->log("Menghapus resep varian #{$variantId}");

        return response()->json([
            'success' => true,
            'message' => 'Resep berhasil dihapus.',
        ]);
    }

    public function syncCost(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $recipe = ProductRecipe::where('tenant_id', $tenantId)->findOrFail($id);
        $newCost = $this->recipeService->syncVariantCostFromRecipe($recipe);

        return response()->json([
            'success' => true,
            'message' => 'HPP varian berhasil disinkronkan dari resep.',
            'data' => [
                'recipe_id' => $recipe->id,
                'variant_id' => $recipe->variant_id,
                'cost_price' => $newCost,
            ],
        ]);
    }

    public function syncAllCosts(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $recipes = ProductRecipe::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->get();

        $updatedCount = 0;
        DB::transaction(function () use ($recipes, &$updatedCount) {
            foreach ($recipes as $recipe) {
                $this->recipeService->syncVariantCostFromRecipe($recipe);
                $updatedCount++;
            }
        });

        return response()->json([
            'success' => true,
            'message' => "HPP {$updatedCount} resep aktif berhasil diperbarui.",
            'data' => ['updated_count' => $updatedCount],
        ]);
    }

    public function syncModifierIngredients(Request $request, int $optionId): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $option = ModifierOption::whereHas('group', fn ($q) => $q->where('tenant_id', $tenantId))
            ->findOrFail($optionId);

        $validated = $request->validate([
            'ingredients' => 'present|array',
            'ingredients.*.ingredient_variant_id' => [
                'required',
                'integer',
                Rule::exists('product_variants', 'id')->where('tenant_id', $tenantId),
            ],
            'ingredients.*.unit_id' => [
                'required',
                'integer',
                Rule::exists('units', 'id')->where('tenant_id', $tenantId),
            ],
            'ingredients.*.qty' => 'required|numeric|min:0.001',
            'ingredients.*.waste_percent' => 'nullable|numeric|min:0|max:95',
        ]);

        DB::transaction(function () use ($option, $validated) {
            ModifierOptionIngredient::where('modifier_option_id', $option->id)->delete();
            foreach ($validated['ingredients'] as $row) {
                ModifierOptionIngredient::create([
                    'modifier_option_id' => $option->id,
                    'ingredient_variant_id' => (int) $row['ingredient_variant_id'],
                    'unit_id' => (int) $row['unit_id'],
                    'qty' => (float) $row['qty'],
                    'waste_percent' => (float) ($row['waste_percent'] ?? 0),
                ]);
            }
        });

        return response()->json([
            'success' => true,
            'message' => 'Bahan baku opsi modifier berhasil diperbarui.',
        ]);
    }
}