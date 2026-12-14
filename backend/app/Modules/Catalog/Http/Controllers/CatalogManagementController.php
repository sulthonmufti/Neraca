<?php

namespace App\Modules\Catalog\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Catalog\Models\Category;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Catalog\Models\Unit;
use App\Modules\Catalog\Models\VariantBarcode;
use App\Modules\Core\Models\Outlet;
use App\Modules\Inventory\Services\RecordStockMovementService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class CatalogManagementController extends Controller
{
    // =========================================================================
    // KATEGORI (CATEGORIES)
    // =========================================================================

    public function listCategories(): JsonResponse
    {
        $categories = Category::orderBy('sort_order')
            ->orderBy('name')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $categories,
        ]);
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:255',
            'sort_order' => 'nullable|integer|min:0',
            'is_active' => 'nullable|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi kategori gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $category = Category::create([
            'name' => $request->input('name'),
            'sort_order' => $request->input('sort_order', 0),
            'is_active' => $request->input('is_active', true),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Kategori berhasil ditambahkan',
            'data' => $category,
        ], 201);
    }

    public function updateCategory(Request $request, int $id): JsonResponse
    {
        $category = Category::findOrFail($id);

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:255',
            'sort_order' => 'nullable|integer|min:0',
            'is_active' => 'nullable|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi kategori gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $category->update([
            'name' => $request->input('name'),
            'sort_order' => $request->input('sort_order', $category->sort_order),
            'is_active' => $request->input('is_active', $category->is_active),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Kategori berhasil diperbarui',
            'data' => $category,
        ]);
    }

    public function destroyCategory(int $id): JsonResponse
    {
        $category = Category::findOrFail($id);

        // Hanya tolak jika masih dipakai oleh produk AKTIF
        if (Product::where('category_id', $category->id)->exists()) {
            return response()->json([
                'success' => false,
                'message' => 'Kategori tidak dapat dihapus karena masih digunakan oleh produk aktif.',
            ], 400);
        }

        DB::transaction(function () use ($category) {
            // Lepaskan relasi dari produk yang sudah terhapus (soft-deleted)
            Product::onlyTrashed()
                ->where('category_id', $category->id)
                ->update(['category_id' => null]);

            $category->delete();
        });

        return response()->json([
            'success' => true,
            'message' => 'Kategori berhasil dihapus',
        ]);
    }

    // =========================================================================
    // SATUAN (UNITS)
    // =========================================================================

    public function listUnits(): JsonResponse
    {
        $units = Unit::orderBy('name')->get();

        return response()->json([
            'success' => true,
            'data' => $units,
        ]);
    }

    public function storeUnit(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'code' => [
                'required',
                'string',
                'max:30',
                Rule::unique('units', 'code')->where('tenant_id', $tenantId),
            ],
            'name' => 'required|string|max:100',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi satuan gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $unit = Unit::create([
            'code' => strtolower(trim($request->input('code'))),
            'name' => $request->input('name'),
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Satuan berhasil ditambahkan',
            'data' => $unit,
        ], 201);
    }

    public function destroyUnit(int $id): JsonResponse
    {
        $unit = Unit::findOrFail($id);

        if (ProductVariant::withTrashed()->where('base_unit_id', $unit->id)->exists()) {
            return response()->json([
                'success' => false,
                'message' => 'Satuan tidak dapat dihapus karena masih digunakan oleh produk (termasuk riwayat produk terhapus).',
            ], 400);
        }

        $unit->delete();

        return response()->json([
            'success' => true,
            'message' => 'Satuan berhasil dihapus',
        ]);
    }

    // =========================================================================
    // PRODUK & VARIAN (PRODUCTS + VARIANTS + BARCODES)
    // =========================================================================

    public function listProducts(Request $request): JsonResponse
    {
        $search = trim((string) $request->query('search', ''));
        $categoryId = $request->query('category_id');

        $products = Product::with(['category', 'variants.baseUnit', 'variants.barcodes'])
            ->when($categoryId, fn($q) => $q->where('category_id', $categoryId))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($sub) use ($search) {
                    $sub->where('name', 'ilike', "%{$search}%")
                        ->orWhereHas('variants', function ($vq) use ($search) {
                            $vq->where('sku', 'ilike', "%{$search}%")
                                ->orWhereHas('barcodes', fn($bq) => $bq->where('barcode', 'ilike', "%{$search}%"));
                        });
                });
            })
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $products,
        ]);
    }

    public function storeProduct(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:255',
            'category_id' => 'nullable|integer|exists:categories,id',
            'kind' => 'required|in:goods,service,menu,ingredient',
            'track_stock' => 'required|boolean',
            'description' => 'nullable|string',
            'is_active' => 'nullable|boolean',
            'variants' => 'required|array|min:1',
            'variants.*.sku' => [
                'required',
                'string',
                'max:100',
                Rule::unique('product_variants', 'sku')->where('tenant_id', $tenantId),
            ],
            'variants.*.name' => 'required|string|max:255',
            'variants.*.base_unit_id' => 'required|integer|exists:units,id',
            'variants.*.cost_price' => 'required|integer|min:0',
            'variants.*.sell_price' => 'required|integer|min:0',
            'variants.*.barcode' => [
                'nullable',
                'string',
                'max:100',
                Rule::unique('variant_barcodes', 'barcode')->where('tenant_id', $tenantId),
            ],
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi produk gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $product = DB::transaction(function () use ($request) {
            $product = Product::create([
                'category_id' => $request->input('category_id'),
                'name' => $request->input('name'),
                'kind' => $request->input('kind'),
                'track_stock' => $request->boolean('track_stock'),
                'description' => $request->input('description'),
                'is_active' => $request->input('is_active', true),
            ]);

            foreach ($request->input('variants') as $v) {
                $variant = ProductVariant::create([
                    'product_id' => $product->id,
                    'sku' => trim($v['sku']),
                    'name' => trim($v['name']),
                    'base_unit_id' => $v['base_unit_id'],
                    'cost_price' => (int) $v['cost_price'],
                    'sell_price' => (int) $v['sell_price'],
                    'is_active' => true,
                ]);

                if (!empty($v['barcode'])) {
                    VariantBarcode::create([
                        'variant_id' => $variant->id,
                        'unit_id' => $variant->base_unit_id,
                        'barcode' => trim($v['barcode']),
                    ]);
                }
            }

            return $product->load(['category', 'variants.baseUnit', 'variants.barcodes']);
        });

        return response()->json([
            'success' => true,
            'message' => 'Produk berhasil ditambahkan',
            'data' => $product,
        ], 201);
    }

    public function updateProduct(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $product = Product::with('variants.barcodes')->findOrFail($id);

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:255',
            'category_id' => 'nullable|integer|exists:categories,id',
            'kind' => 'required|in:goods,service,menu,ingredient',
            'track_stock' => 'required|boolean',
            'description' => 'nullable|string',
            'is_active' => 'nullable|boolean',
            'variants' => 'required|array|min:1',
            'variants.*.id' => 'nullable|integer',
            'variants.*.sku' => 'required|string|max:100',
            'variants.*.name' => 'required|string|max:255',
            'variants.*.base_unit_id' => 'required|integer|exists:units,id',
            'variants.*.cost_price' => 'required|integer|min:0',
            'variants.*.sell_price' => 'required|integer|min:0',
            'variants.*.barcode' => 'nullable|string|max:100',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembaruan produk gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $updated = DB::transaction(function () use ($request, $product, $tenantId) {
                $product->update([
                    'category_id' => $request->input('category_id'),
                    'name' => $request->input('name'),
                    'kind' => $request->input('kind'),
                    'track_stock' => $request->boolean('track_stock'),
                    'description' => $request->input('description'),
                    'is_active' => $request->input('is_active', $product->is_active),
                ]);

                $keptVariantIds = [];

                foreach ($request->input('variants') as $v) {
                    $variantId = $v['id'] ?? null;
                    $sku = trim($v['sku']);

                    // Cek duplikasi SKU pada tenant yang sama
                    $skuExists = ProductVariant::where('tenant_id', $tenantId)
                        ->where('sku', $sku)
                        ->when($variantId, fn($q) => $q->where('id', '!=', $variantId))
                        ->exists();

                    if ($skuExists) {
                        throw new \Exception("SKU '{$sku}' sudah digunakan oleh produk lain.");
                    }

                    if ($variantId) {
                        /** @var ProductVariant $variant */
                        $variant = ProductVariant::where('product_id', $product->id)
                            ->where('id', $variantId)
                            ->firstOrFail();

                        $variant->update([
                            'sku' => $sku,
                            'name' => trim($v['name']),
                            'base_unit_id' => $v['base_unit_id'],
                            'cost_price' => (int) $v['cost_price'],
                            'sell_price' => (int) $v['sell_price'],
                        ]);
                    } else {
                        $variant = ProductVariant::create([
                            'product_id' => $product->id,
                            'sku' => $sku,
                            'name' => trim($v['name']),
                            'base_unit_id' => $v['base_unit_id'],
                            'cost_price' => (int) $v['cost_price'],
                            'sell_price' => (int) $v['sell_price'],
                            'is_active' => true,
                        ]);
                    }

                    $keptVariantIds[] = $variant->id;

                    // Sinkronisasi barcode utama (jika diisi)
                    $barcode = isset($v['barcode']) ? trim((string) $v['barcode']) : '';
                    if ($barcode !== '') {
                        $barcodeTaken = VariantBarcode::where('tenant_id', $tenantId)
                            ->where('barcode', $barcode)
                            ->where('variant_id', '!=', $variant->id)
                            ->exists();

                        if ($barcodeTaken) {
                            throw new \Exception("Barcode '{$barcode}' sudah digunakan oleh produk lain.");
                        }

                        /** @var VariantBarcode|null $firstBarcode */
                        $firstBarcode = $variant->barcodes()->first();
                        if ($firstBarcode) {
                            $firstBarcode->update([
                                'unit_id' => $variant->base_unit_id,
                                'barcode' => $barcode,
                            ]);
                        } else {
                            VariantBarcode::create([
                                'variant_id' => $variant->id,
                                'unit_id' => $variant->base_unit_id,
                                'barcode' => $barcode,
                            ]);
                        }
                    }
                }

                // soft-delete varian lama yang dihapus dari form
                $product->variants()->whereNotIn('id', $keptVariantIds)->delete();

                return $product->fresh(['category', 'variants.baseUnit', 'variants.barcodes']);
            });

            return response()->json([
                'success' => true,
                'message' => 'Produk berhasil diperbarui',
                'data' => $updated,
            ]);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 422);
        }
    }

    public function destroyProduct(int $id): JsonResponse
    {
        $product = Product::with('variants')->findOrFail($id);

        DB::transaction(function () use ($product) {
            foreach ($product->variants as $variant) {
                $variant->delete();
            }
            $product->delete();
        });

        return response()->json([
            'success' => true,
            'message' => 'Produk berhasil dihapus',
        ]);
    }

    // =========================================================================
    // IMPOR PRODUK (BULK IMPORT)
    // =========================================================================

    public function importProducts(Request $request, RecordStockMovementService $stockService): JsonResponse
    {
        $user = $request->user();
        $tenantId = $user->tenant_id;

        $validator = Validator::make($request->all(), [
            'outlet_id' => 'nullable|integer',
            'duplicate_mode' => 'nullable|in:skip,update',
            'rows' => 'required|array|min:1|max:500',
            'rows.*.row_number' => 'nullable|integer|min:1',
            'rows.*.product_name' => 'nullable|string|max:255',
            'rows.*.category_name' => 'nullable|string|max:255',
            'rows.*.kind' => 'nullable|string|max:50',
            'rows.*.variant_name' => 'nullable|string|max:255',
            'rows.*.sku' => 'nullable|string|max:100',
            'rows.*.barcode' => 'nullable|string|max:100',
            'rows.*.unit_code' => 'nullable|string|max:30',
            'rows.*.cost_price' => 'nullable|numeric',
            'rows.*.sell_price' => 'nullable|numeric',
            'rows.*.track_stock' => 'nullable|boolean',
            'rows.*.initial_stock' => 'nullable|numeric',
            'rows.*.reorder_point' => 'nullable|numeric',
            'rows.*.description' => 'nullable|string',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Format data impor tidak valid (maksimal 500 baris per unggahan).',
                'errors' => $validator->errors(),
            ], 422);
        }

        $duplicateMode = $request->input('duplicate_mode', 'skip');
        $requestedOutletId = $request->input('outlet_id') ? (int) $request->input('outlet_id') : null;
        $outlet = $requestedOutletId
            ? Outlet::where('tenant_id', $tenantId)->find($requestedOutletId)
            : ($user->outlets()->wherePivot('is_default', true)->first() ?? $user->outlets()->first());
        $outletId = $outlet?->id;

        // Cache kategori, satuan, dan produk aktif di memori agar query tetap cepat
        $categoryCache = Category::all()->keyBy(fn($c) => mb_strtolower(trim($c->name)));
        $unitCache = Unit::all()->keyBy(fn($u) => mb_strtolower(trim($u->code)));
        $productCache = Product::all()->keyBy(fn($p) => mb_strtolower(trim($p->name)));

        $defaultUnitNames = [
            'pcs' => 'Pieces',
            'btl' => 'Botol',
            'cup' => 'Cup',
            'porsi' => 'Porsi',
            'pack' => 'Pack',
            'dus' => 'Dus',
            'box' => 'Box',
            'kg' => 'Kilogram',
            'gr' => 'Gram',
            'ltr' => 'Liter',
        ];

        $normalizeKind = function (?string $raw): string {
            $val = mb_strtolower(trim((string) $raw));
            return match ($val) {
                '', 'goods', 'barang', 'barang toko' => 'goods',
                'menu', 'menu kafe', 'menu kafe/resto', 'makanan', 'minuman' => 'menu',
                'service', 'jasa', 'layanan' => 'service',
                'ingredient', 'bahan', 'bahan baku' => 'ingredient',
                default => '',
            };
        };

        $createdCount = 0;
        $updatedCount = 0;
        $skippedCount = 0;
        $errors = [];
        $seenSkus = [];

        foreach ($request->input('rows') as $index => $row) {
            $rowNumber = (int) ($row['row_number'] ?? ($index + 2));
            $productName = trim((string) ($row['product_name'] ?? ''));
            $sku = trim((string) ($row['sku'] ?? ''));
            $variantName = trim((string) ($row['variant_name'] ?? '')) ?: 'Default';
            $categoryName = trim((string) ($row['category_name'] ?? ''));
            $barcode = trim((string) ($row['barcode'] ?? ''));
            $unitCode = mb_strtolower(trim((string) ($row['unit_code'] ?? ''))) ?: 'pcs';
            $kind = $normalizeKind($row['kind'] ?? null);
            $costPrice = isset($row['cost_price']) && $row['cost_price'] !== '' ? (int) round((float) $row['cost_price']) : 0;
            $sellPriceRaw = $row['sell_price'] ?? null;
            $sellPrice = ($sellPriceRaw !== null && $sellPriceRaw !== '') ? (int) round((float) $sellPriceRaw) : -1;
            $trackStock = array_key_exists('track_stock', $row) && $row['track_stock'] !== null
                ? (bool) $row['track_stock']
                : true;
            $initialStock = isset($row['initial_stock']) && $row['initial_stock'] !== ''
                ? (float) $row['initial_stock']
                : 0.0;
            $reorderPoint = isset($row['reorder_point']) && $row['reorder_point'] !== ''
                ? max(0.0, (float) $row['reorder_point'])
                : 0.0;
            $description = isset($row['description']) ? trim((string) $row['description']) : null;

            // Validasi dasar per baris
            if ($productName === '') {
                $errors[] = ['row_number' => $rowNumber, 'sku' => $sku, 'product_name' => '-', 'message' => 'Nama produk wajib diisi.'];
                continue;
            }
            if ($sku === '') {
                $errors[] = ['row_number' => $rowNumber, 'sku' => '-', 'product_name' => $productName, 'message' => 'SKU wajib diisi.'];
                continue;
            }
            if ($kind === '') {
                $errors[] = ['row_number' => $rowNumber, 'sku' => $sku, 'product_name' => $productName, 'message' => "Jenis produk '{$row['kind']}' tidak dikenali (gunakan: goods, menu, service, atau ingredient)."];
                continue;
            }
            if ($costPrice < 0) {
                $errors[] = ['row_number' => $rowNumber, 'sku' => $sku, 'product_name' => $productName, 'message' => 'Harga modal tidak boleh negatif.'];
                continue;
            }
            if ($sellPrice < 0) {
                $errors[] = ['row_number' => $rowNumber, 'sku' => $sku, 'product_name' => $productName, 'message' => 'Harga jual wajib diisi dan minimal Rp 0.'];
                continue;
            }
            if ($initialStock < 0) {
                $errors[] = ['row_number' => $rowNumber, 'sku' => $sku, 'product_name' => $productName, 'message' => 'Stok awal tidak boleh negatif.'];
                continue;
            }

            $skuKey = mb_strtolower($sku);
            if (isset($seenSkus[$skuKey])) {
                $errors[] = ['row_number' => $rowNumber, 'sku' => $sku, 'product_name' => $productName, 'message' => "SKU duplikat di dalam file (sudah muncul di baris {$seenSkus[$skuKey]})."];
                continue;
            }
            $seenSkus[$skuKey] = $rowNumber;

            try {
                $result = DB::transaction(function () use (
                    $tenantId,
                    $outletId,
                    $user,
                    $duplicateMode,
                    $productName,
                    $sku,
                    $variantName,
                    $categoryName,
                    $barcode,
                    $unitCode,
                    $kind,
                    $costPrice,
                    $sellPrice,
                    $trackStock,
                    $initialStock,
                    $reorderPoint,
                    $description,
                    $defaultUnitNames,
                    $stockService,
                    &$categoryCache,
                    &$unitCache,
                    &$productCache
                ) {
                    // Cek apakah SKU sudah ada (termasuk yang pernah dihapus/soft-delete)
                    /** @var ProductVariant|null $existingVariant */
                    $existingVariant = ProductVariant::withTrashed()
                        ->where('tenant_id', $tenantId)
                        ->where('sku', $sku)
                        ->first();

                    if ($existingVariant && $existingVariant->trashed()) {
                        throw new \Exception("SKU '{$sku}' pernah dipakai oleh produk yang sudah dihapus.");
                    }

                    if ($existingVariant && $duplicateMode === 'skip') {
                        return 'skipped';
                    }

                    // 1. Cari atau buat Kategori otomatis
                    $categoryId = null;
                    if ($categoryName !== '') {
                        $catKey = mb_strtolower($categoryName);
                        if (!$categoryCache->has($catKey)) {
                            $newCat = Category::create([
                                'name' => $categoryName,
                                'sort_order' => 0,
                                'is_active' => true,
                            ]);
                            $categoryCache->put($catKey, $newCat);
                        }
                        $categoryId = $categoryCache->get($catKey)->id;
                    }

                    // 2. Cari atau buat Satuan otomatis
                    if (!$unitCache->has($unitCode)) {
                        $newUnit = Unit::create([
                            'code' => $unitCode,
                            'name' => $defaultUnitNames[$unitCode] ?? strtoupper($unitCode),
                        ]);
                        $unitCache->put($unitCode, $newUnit);
                    }
                    $unitId = $unitCache->get($unitCode)->id;

                    // 3. Cek konflik Barcode sebelum menulis
                    if ($barcode !== '') {
                        $barcodeTaken = VariantBarcode::where('tenant_id', $tenantId)
                            ->where('barcode', $barcode)
                            ->when($existingVariant, fn($q) => $q->where('variant_id', '!=', $existingVariant->id))
                            ->exists();

                        if ($barcodeTaken) {
                            throw new \Exception("Barcode '{$barcode}' sudah digunakan oleh produk lain.");
                        }
                    }

                    $isNewVariant = !$existingVariant;

                    if ($existingVariant) {
                        // Mode UPDATE: perbarui produk induk & varian (stok berjalan tidak ditimpa)
                        /** @var Product|null $parentProduct */
                        $parentProduct = Product::find($existingVariant->product_id);
                        if ($parentProduct) {
                            $parentProduct->update([
                                'name' => $productName,
                                'category_id' => $categoryId ?? $parentProduct->category_id,
                                'kind' => $kind,
                                'track_stock' => $trackStock,
                                'description' => $description !== null && $description !== '' ? $description : $parentProduct->description,
                            ]);
                            $productCache->put(mb_strtolower($parentProduct->name), $parentProduct);
                        }

                        $existingVariant->update([
                            'name' => $variantName,
                            'base_unit_id' => $unitId,
                            'cost_price' => $costPrice,
                            'sell_price' => $sellPrice,
                        ]);

                        $variant = $existingVariant;
                    } else {
                        // Mode CREATE: gabungkan ke produk induk jika nama produk sama
                        $prodKey = mb_strtolower($productName);
                        if ($productCache->has($prodKey)) {
                            $product = $productCache->get($prodKey);
                        } else {
                            $product = Product::create([
                                'category_id' => $categoryId,
                                'name' => $productName,
                                'kind' => $kind,
                                'track_stock' => $trackStock,
                                'description' => $description ?: null,
                                'is_active' => true,
                            ]);
                            $productCache->put($prodKey, $product);
                        }

                        $variant = ProductVariant::create([
                            'product_id' => $product->id,
                            'sku' => $sku,
                            'name' => $variantName,
                            'base_unit_id' => $unitId,
                            'cost_price' => $costPrice,
                            'sell_price' => $sellPrice,
                            'is_active' => true,
                        ]);
                    }

                    // 4. Sinkronisasi Barcode (jika diisi)
                    if ($barcode !== '') {
                        /** @var VariantBarcode|null $firstBarcode */
                        $firstBarcode = $variant->barcodes()->first();
                        if ($firstBarcode) {
                            $firstBarcode->update([
                                'unit_id' => $variant->base_unit_id,
                                'barcode' => $barcode,
                            ]);
                        } else {
                            VariantBarcode::create([
                                'variant_id' => $variant->id,
                                'unit_id' => $variant->base_unit_id,
                                'barcode' => $barcode,
                            ]);
                        }
                    }

                    // 5. Inisialisasi Stok Awal (khusus varian baru) & Reorder Point di outlet aktif
                    if ($trackStock && $outletId) {
                        if ($isNewVariant && $initialStock > 0) {
                            $stockService->execute(
                                $outletId,
                                (int) $variant->id,
                                'adjustment',
                                $initialStock,
                                $costPrice,
                                $user->id,
                                'product_import',
                                $variant->id,
                                "Stok awal impor produk ({$sku})"
                            );
                        }

                        DB::table('stock_levels')->upsert(
                            [
                                [
                                    'outlet_id' => $outletId,
                                    'variant_id' => $variant->id,
                                    'qty' => 0,
                                    'reorder_point' => $reorderPoint,
                                    'created_at' => now(),
                                    'updated_at' => now(),
                                ],
                            ],
                            ['outlet_id', 'variant_id'],
                            ['reorder_point', 'updated_at']
                        );
                    }

                    return $isNewVariant ? 'created' : 'updated';
                });

                if ($result === 'created') {
                    $createdCount++;
                } elseif ($result === 'updated') {
                    $updatedCount++;
                } else {
                    $skippedCount++;
                }
            } catch (\Exception $e) {
                $errors[] = [
                    'row_number' => $rowNumber,
                    'sku' => $sku,
                    'product_name' => $productName,
                    'message' => $e->getMessage(),
                ];
            }
        }

        activity('catalog')
            ->causedBy($user)
            ->withProperties([
                'created' => $createdCount,
                'updated' => $updatedCount,
                'skipped' => $skippedCount,
                'failed' => count($errors),
            ])
            ->log("Impor katalog produk ({$createdCount} baru, {$updatedCount} diperbarui, {$skippedCount} dilewati, " . count($errors) . ' gagal)');

        return response()->json([
            'success' => true,
            'message' => 'Proses impor produk selesai.',
            'data' => [
                'total_rows' => count($request->input('rows')),
                'created' => $createdCount,
                'updated' => $updatedCount,
                'skipped' => $skippedCount,
                'failed' => count($errors),
                'errors' => $errors,
            ],
        ]);
    }
}
