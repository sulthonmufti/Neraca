<?php

namespace App\Modules\Catalog\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Cafe\Services\ModifierValidationService;
use App\Modules\Cafe\Services\RecipeService;
use App\Modules\Catalog\Models\Category;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Catalog\Models\Unit;
use App\Modules\Catalog\Models\VariantBarcode;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Core\Models\Tax;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PosCatalogController extends Controller
{
    public function __construct(
        protected ModifierValidationService $modifierValidationService,
        protected RecipeService $recipeService
    ) {}

    public function catalog(Request $request): JsonResponse
    {
        $user = $request->user();
        $tenantId = $user->tenant_id;
        $outletId = (int) $request->query('outlet_id', 1);

        $tenant = DB::table('tenants')
            ->where('id', $tenantId)
            ->first(['id', 'name', 'code']);

        $outlet = DB::table('outlets')
            ->where('id', $outletId)
            ->where('tenant_id', $tenantId)
            ->first(['id', 'code', 'name', 'address', 'phone', 'receipt_header', 'receipt_footer']);

        $cafeEnabled = $this->modifierValidationService->isCafeEnabled($outletId);

        $categories = Category::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->get(['id', 'name', 'sort_order']);

        $products = Product::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->where('kind', '!=', 'ingredient')
            ->get()
            ->keyBy('id');

        $modifiersByProduct = $cafeEnabled
            ? $this->modifierValidationService->getGroupsByProductIds(
                $tenantId,
                $products->keys()->map(fn ($id) => (int) $id)->all()
            )
            : collect();

        $units = Unit::where('tenant_id', $tenantId)
            ->get()
            ->keyBy('id');

        $taxes = Tax::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->get()
            ->keyBy('id');

        $stockLevels = DB::table('stock_levels')
            ->where('outlet_id', $outletId)
            ->pluck('qty', 'variant_id');

        $barcodesByVariant = VariantBarcode::where('tenant_id', $tenantId)
            ->get()
            ->groupBy('variant_id');

        $rawVariants = ProductVariant::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->whereIn('product_id', $products->keys())
            ->get();

        $recipeAvailability = $cafeEnabled
            ? $this->recipeService->getCatalogRecipeAvailability(
                $tenantId,
                $rawVariants->pluck('id')->map(fn ($id) => (int) $id)->all(),
                $stockLevels
            )
            : collect();

        $variants = $rawVariants
            ->map(function ($variant) use ($products, $units, $taxes, $stockLevels, $barcodesByVariant, $modifiersByProduct, $recipeAvailability) {
                $product = $products->get($variant->product_id);
                $unit = $units->get($variant->base_unit_id);
                $tax = $product?->tax_id ? $taxes->get($product->tax_id) : null;
                $barcodes = $barcodesByVariant->get($variant->id, collect())
                    ->pluck('barcode')
                    ->values()
                    ->all();

                $recipeInfo = $recipeAvailability->get((int) $variant->id);

                $displayName = $variant->name && strtolower($variant->name) !== 'default'
                    ? "{$product->name} ({$variant->name})"
                    : $product->name;

                return [
                    'variant_id' => $variant->id,
                    'product_id' => $product->id,
                    'name' => $displayName,
                    'product_name' => $product->name,
                    'variant_name' => $variant->name,
                    'sku' => $variant->sku,
                    'category_id' => $product->category_id,
                    'base_unit_id' => $variant->base_unit_id,
                    'unit_code' => $unit?->code ?? 'pcs',
                    'sell_price' => (int) $variant->sell_price,
                    'track_stock' => (bool) $product->track_stock,
                    'stock_qty' => (float) ($stockLevels->get($variant->id, 0)),
                    'tax_rate' => $tax ? (float) $tax->rate_percent : 0,
                    'tax_inclusive' => $tax ? (bool) $tax->is_inclusive : false,
                    'barcodes' => $barcodes,
                    'modifier_groups' => $modifiersByProduct->get((int) $product->id, []),
                    'has_recipe' => (bool) ($recipeInfo['has_recipe'] ?? false),
                    'recipe_cost' => isset($recipeInfo['recipe_cost']) ? (int) $recipeInfo['recipe_cost'] : null,
                    'available_portions' => $recipeInfo['available_portions'] ?? null,
                    'bottleneck_ingredient' => $recipeInfo['bottleneck_ingredient'] ?? null,
                ];
            })
            ->values();

        return response()->json([
            'success' => true,
            'data' => [
                'cafe_enabled' => $cafeEnabled,
                'outlet' => [
                    'tenant_name' => $tenant->name ?? 'NERACA POS',
                    'name' => $outlet->name ?? 'Outlet',
                    'address' => $outlet->address ?? null,
                    'phone' => $outlet->phone ?? null,
                    'receipt_header' => $outlet->receipt_header ?? null,
                    'receipt_footer' => $outlet->receipt_footer ?? null,
                ],
                'categories' => $categories,
                'items' => $variants,
            ],
        ]);
    }

    public function paymentMethods(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $methods = PaymentMethod::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->get(['id', 'name', 'code', 'type', 'sort_order']);

        return response()->json([
            'success' => true,
            'data' => $methods,
        ]);
    }
}