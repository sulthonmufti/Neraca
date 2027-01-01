<?php

namespace App\Modules\Cafe\Services;

use App\Modules\Cafe\Models\ModifierOptionIngredient;
use App\Modules\Cafe\Models\ProductRecipe;
use App\Modules\Catalog\Models\ProductVariant;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class RecipeService
{
    /**
     * Ambil faktor konversi unit -> base_unit untuk sekumpulan ingredient_variant_id.
     *
     * @param  array<int>  $variantIds
     * @return Collection<string, float>
     */
    public function loadUnitFactors(array $variantIds): Collection
    {
        if (empty($variantIds)) {
            return collect();
        }

        return DB::table('variant_units')
            ->whereIn('variant_id', $variantIds)
            ->get(['variant_id', 'unit_id', 'factor'])
            ->mapWithKeys(fn ($row) => [$row->variant_id . '_' . $row->unit_id => (float) $row->factor]);
    }

    public function resolveFactor(int $variantId, int $unitId, int $baseUnitId, Collection $factors): float
    {
        if ($unitId === $baseUnitId) {
            return 1.0;
        }
        $key = $variantId . '_' . $unitId;

        return (float) ($factors->get($key) ?? 1.0);
    }

    /**
     * Hitung daftar pemakaian bahan baku (dalam satuan dasar), HPP per 1 porsi,
     * serta sisa stok & kapasitas porsi per bahan (jika $stockLevels dikirim).
     *
     * @param  Collection<int, float|string>|null  $stockLevels
     * @return array{unit_cost: int, ingredients: array<int, array<string, mixed>>}
     */
    public function calculateRecipeBreakdown(ProductRecipe $recipe, ?Collection $stockLevels = null): array
    {
        $recipe->loadMissing(['items.ingredientVariant.product', 'items.unit']);
        $yieldQty = max(0.001, (float) $recipe->yield_qty);

        $ingVariantIds = $recipe->items->pluck('ingredient_variant_id')->unique()->values()->all();
        $factors = $this->loadUnitFactors($ingVariantIds);

        $baseUnitIds = $recipe->items
            ->map(fn ($it) => $it->ingredientVariant?->base_unit_id)
            ->filter()
            ->unique()
            ->values()
            ->all();

        $baseUnitCodes = !empty($baseUnitIds)
            ? DB::table('units')->whereIn('id', $baseUnitIds)->pluck('code', 'id')
            : collect();

        $totalBatchCost = 0.0;
        $ingredients = [];

        foreach ($recipe->items as $item) {
            $ingVariant = $item->ingredientVariant;
            if (!$ingVariant) {
                continue;
            }

            $qty = (float) $item->qty;
            $waste = max(0.0, (float) $item->waste_percent);
            $factor = $this->resolveFactor(
                (int) $ingVariant->id,
                (int) $item->unit_id,
                (int) $ingVariant->base_unit_id,
                $factors
            );

            $effectiveBasePerBatch = $qty * (1.0 + ($waste / 100.0)) * $factor;
            $baseQtyPerPortion = $effectiveBasePerBatch / $yieldQty;
            $ingUnitCost = (int) $ingVariant->cost_price;
            $lineCostPerPortion = $baseQtyPerPortion * $ingUnitCost;

            $totalBatchCost += $lineCostPerPortion;

            $trackStock = (bool) ($ingVariant->product?->track_stock ?? false);
            $currentStock = null;
            $maxPortions = null;

            if ($stockLevels !== null && $trackStock) {
                $currentStock = round(max(0.0, (float) ($stockLevels->get($ingVariant->id) ?? 0)), 3);
                $maxPortions = $baseQtyPerPortion > 0
                    ? (int) floor(($currentStock + 1e-9) / $baseQtyPerPortion)
                    : null;
            }

            $ingredients[] = [
                'id' => (int) $item->id,
                'ingredient_variant_id' => (int) $ingVariant->id,
                'sku' => $ingVariant->sku,
                'name' => $this->formatVariantName($ingVariant),
                'unit_id' => (int) $item->unit_id,
                'unit_code' => $item->unit?->code ?? 'pcs',
                'base_unit_id' => (int) $ingVariant->base_unit_id,
                'base_unit_code' => $baseUnitCodes->get($ingVariant->base_unit_id) ?? ($item->unit?->code ?? 'pcs'),
                'track_stock' => $trackStock,
                'current_stock' => $currentStock,
                'max_portions' => $maxPortions,
                'qty' => $qty,
                'waste_percent' => $waste,
                'factor' => $factor,
                'base_qty_per_portion' => round($baseQtyPerPortion, 4),
                'ingredient_cost_price' => $ingUnitCost,
                'cost_per_portion' => (int) round($lineCostPerPortion),
                'note' => $item->note,
            ];
        }

        return [
            'unit_cost' => (int) round($totalBatchCost),
            'ingredients' => $ingredients,
        ];
    }

    /**
     * Hitung HPP & pemakaian bahan baku untuk 1 baris item penjualan (resep dasar + bahan baku modifier).
     *
     * @param  array<int>  $modifierOptionIds
     * @return array{has_recipe: bool, has_bom: bool, unit_cost: int, usages: array<int, array{ingredient_variant_id: int, base_qty: float, unit_cost: int}>}
     */
    public function resolveItemBom(
        int $tenantId,
        int $variantId,
        float $soldQty,
        array $modifierOptionIds = []
    ): array {
        $recipe = ProductRecipe::where('tenant_id', $tenantId)
            ->where('variant_id', $variantId)
            ->where('is_active', true)
            ->with('items')
            ->first();

        $cleanOptIds = array_values(array_unique(array_filter(
            array_map('intval', $modifierOptionIds),
            fn (int $id) => $id > 0
        )));

        $modIngredients = !empty($cleanOptIds)
            ? ModifierOptionIngredient::whereIn('modifier_option_id', $cleanOptIds)->get()
            : collect();

        $hasRecipe = $recipe !== null && $recipe->items->isNotEmpty();
        $hasModIngredients = $modIngredients->isNotEmpty();

        if (!$hasRecipe && !$hasModIngredients) {
            return [
                'has_recipe' => false,
                'has_bom' => false,
                'unit_cost' => 0,
                'usages' => [],
            ];
        }

        $ingIds = collect()
            ->concat($hasRecipe ? $recipe->items->pluck('ingredient_variant_id') : [])
            ->concat($modIngredients->pluck('ingredient_variant_id'))
            ->unique()
            ->values()
            ->all();

        $ingVariants = ProductVariant::with('product')
            ->whereIn('id', $ingIds)
            ->get()
            ->keyBy('id');

        $factors = $this->loadUnitFactors($ingIds);

        $perUnitByIngredient = [];
        $unitCostFloat = 0.0;

        if ($hasRecipe) {
            $yieldQty = max(0.001, (float) $recipe->yield_qty);
            foreach ($recipe->items as $item) {
                $ing = $ingVariants->get($item->ingredient_variant_id);
                if (!$ing) {
                    continue;
                }
                $factor = $this->resolveFactor(
                    (int) $ing->id,
                    (int) $item->unit_id,
                    (int) $ing->base_unit_id,
                    $factors
                );
                $baseQtyPerPortion = ((float) $item->qty * (1.0 + max(0.0, (float) $item->waste_percent) / 100.0) * $factor) / $yieldQty;
                $unitCostFloat += $baseQtyPerPortion * (int) $ing->cost_price;

                if ($ing->product && $ing->product->track_stock) {
                    $perUnitByIngredient[(int) $ing->id] = ($perUnitByIngredient[(int) $ing->id] ?? 0.0) + $baseQtyPerPortion;
                }
            }
        }

        foreach ($modIngredients as $mi) {
            $ing = $ingVariants->get($mi->ingredient_variant_id);
            if (!$ing) {
                continue;
            }
            $factor = $this->resolveFactor(
                (int) $ing->id,
                (int) $mi->unit_id,
                (int) $ing->base_unit_id,
                $factors
            );
            $baseQtyPerPortion = (float) $mi->qty * (1.0 + max(0.0, (float) $mi->waste_percent) / 100.0) * $factor;
            $unitCostFloat += $baseQtyPerPortion * (int) $ing->cost_price;

            if ($ing->product && $ing->product->track_stock) {
                $perUnitByIngredient[(int) $ing->id] = ($perUnitByIngredient[(int) $ing->id] ?? 0.0) + $baseQtyPerPortion;
            }
        }

        $usages = [];
        ksort($perUnitByIngredient);
        foreach ($perUnitByIngredient as $ingId => $baseQtyPerPortion) {
            $totalQty = round($baseQtyPerPortion * $soldQty, 3);
            if ($totalQty <= 0) {
                continue;
            }
            $ing = $ingVariants->get($ingId);
            $usages[] = [
                'ingredient_variant_id' => (int) $ingId,
                'base_qty' => $totalQty,
                'unit_cost' => (int) ($ing?->cost_price ?? 0),
            ];
        }

        return [
            'has_recipe' => $hasRecipe,
            'has_bom' => true,
            'unit_cost' => (int) round($unitCostFloat),
            'usages' => $usages,
        ];
    }

    /**
     * Ekstrak daftar modifier_option_id dari item penjualan (array payload maupun kolom SaleItem->modifiers).
     *
     * @return array<int>
     */
    public function extractModifierOptionIds(mixed $itemOrModifiers): array
    {
        $ids = [];

        if (is_array($itemOrModifiers) && array_key_exists('modifier_option_ids', $itemOrModifiers) && is_array($itemOrModifiers['modifier_option_ids'])) {
            $ids = $itemOrModifiers['modifier_option_ids'];
        } else {
            $mods = is_array($itemOrModifiers) && array_key_exists('modifiers', $itemOrModifiers)
                ? $itemOrModifiers['modifiers']
                : $itemOrModifiers;

            if (is_string($mods)) {
                $mods = json_decode($mods, true);
            }

            if (is_array($mods)) {
                foreach ($mods as $m) {
                    if (is_array($m) && isset($m['option_id'])) {
                        $ids[] = $m['option_id'];
                    }
                }
            }
        }

        return array_values(array_unique(array_filter(
            array_map('intval', $ids),
            fn (int $id) => $id > 0
        )));
    }

    /**
     * Hitung estimasi porsi tersedia, HPP resep, & bahan penahan (bottleneck) untuk daftar varian menu pada 1 outlet.
     *
     * @param  array<int>  $variantIds
     * @param  Collection<int, float|string>  $stockLevels
     * @return Collection<int, array{has_recipe: bool, recipe_cost: int, available_portions: int|null, bottleneck_ingredient: array<string, mixed>|null}>
     */
    public function getCatalogRecipeAvailability(int $tenantId, array $variantIds, Collection $stockLevels): Collection
    {
        if (empty($variantIds)) {
            return collect();
        }

        $recipes = ProductRecipe::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->whereIn('variant_id', $variantIds)
            ->with('items')
            ->get()
            ->keyBy('variant_id');

        if ($recipes->isEmpty()) {
            return collect();
        }

        $ingIds = $recipes->flatMap(fn ($r) => $r->items->pluck('ingredient_variant_id'))->unique()->values()->all();
        $ingVariants = ProductVariant::with('product')
            ->whereIn('id', $ingIds)
            ->get()
            ->keyBy('id');
        $factors = $this->loadUnitFactors($ingIds);

        $baseUnitIds = $ingVariants->pluck('base_unit_id')->filter()->unique()->values()->all();
        $baseUnitCodes = !empty($baseUnitIds)
            ? DB::table('units')->whereIn('id', $baseUnitIds)->pluck('code', 'id')
            : collect();

        $result = [];
        foreach ($recipes as $variantId => $recipe) {
            if ($recipe->items->isEmpty()) {
                continue;
            }

            $yieldQty = max(0.001, (float) $recipe->yield_qty);
            $costSum = 0.0;
            $requiredByIng = [];

            foreach ($recipe->items as $item) {
                $ing = $ingVariants->get($item->ingredient_variant_id);
                if (!$ing) {
                    continue;
                }
                $factor = $this->resolveFactor(
                    (int) $ing->id,
                    (int) $item->unit_id,
                    (int) $ing->base_unit_id,
                    $factors
                );
                $baseQtyPerPortion = ((float) $item->qty * (1.0 + max(0.0, (float) $item->waste_percent) / 100.0) * $factor) / $yieldQty;
                $costSum += $baseQtyPerPortion * (int) $ing->cost_price;

                if ($ing->product && $ing->product->track_stock && $baseQtyPerPortion > 0) {
                    $requiredByIng[(int) $ing->id] = ($requiredByIng[(int) $ing->id] ?? 0.0) + $baseQtyPerPortion;
                }
            }

            $minPortions = null;
            $bottleneck = null;

            foreach ($requiredByIng as $ingId => $reqQty) {
                $availableStock = max(0.0, (float) ($stockLevels->get($ingId) ?? 0));
                $portions = (int) floor(($availableStock + 1e-9) / $reqQty);

                if ($minPortions === null || $portions < $minPortions) {
                    $minPortions = $portions;
                    $ing = $ingVariants->get($ingId);
                    $bottleneck = [
                        'variant_id' => (int) $ingId,
                        'sku' => $ing?->sku ?? '-',
                        'name' => $ing ? $this->formatVariantName($ing) : "Bahan #{$ingId}",
                        'stock_qty' => round($availableStock, 3),
                        'unit_code' => $baseUnitCodes->get($ing?->base_unit_id) ?? 'pcs',
                        'required_per_portion' => round($reqQty, 4),
                        'max_portions' => $portions,
                    ];
                }
            }

            $result[(int) $variantId] = [
                'has_recipe' => true,
                'recipe_cost' => (int) round($costSum),
                'available_portions' => $minPortions,
                'bottleneck_ingredient' => $bottleneck,
            ];
        }

        return collect($result);
    }

    /**
     * Sinkronkan cost_price varian menu dari HPP resep aktif.
     */
    public function syncVariantCostFromRecipe(ProductRecipe $recipe): int
    {
        $breakdown = $this->calculateRecipeBreakdown($recipe);
        $newCost = $breakdown['unit_cost'];

        ProductVariant::where('id', $recipe->variant_id)
            ->update(['cost_price' => $newCost]);

        return $newCost;
    }

    protected function formatVariantName(ProductVariant $variant): string
    {
        $prodName = $variant->product?->name ?? 'Produk';
        if ($variant->name && strtolower($variant->name) !== 'default') {
            return "{$prodName} ({$variant->name})";
        }

        return $prodName;
    }
}