<?php

namespace App\Modules\Sales\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Modules\Sales\Models\Sale;
use App\Modules\Sales\Services\CreateSaleService;
use App\Modules\Sales\Services\PayHoldSaleService;
use App\Modules\Sales\Services\ReturnSaleService;
use App\Modules\Sales\Services\VoidSaleService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use App\Modules\Member\Models\Member;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Carbon\Carbon;
use Illuminate\Database\QueryException;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use App\Modules\Cash\Models\CashMovement;
use App\Modules\Cafe\Services\ModifierValidationService;
use App\Modules\Catalog\Models\ProductVariant;

class SaleController extends Controller
{
    protected CreateSaleService $createSaleService;
    protected VoidSaleService $voidSaleService;
    protected ReturnSaleService $returnSaleService;
    protected PayHoldSaleService $payHoldSaleService;
    protected ModifierValidationService $modifierValidationService;

    public function __construct(
        CreateSaleService $createSaleService,
        VoidSaleService $voidSaleService,
        ReturnSaleService $returnSaleService,
        PayHoldSaleService $payHoldSaleService,
        ModifierValidationService $modifierValidationService
    ) {
        $this->createSaleService = $createSaleService;
        $this->voidSaleService = $voidSaleService;
        $this->returnSaleService = $returnSaleService;
        $this->payHoldSaleService = $payHoldSaleService;
        $this->modifierValidationService = $modifierValidationService;
    }

    protected function buildHistoryQuery(Request $request)
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id');
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');
        $status = $request->query('status');
        $search = trim((string) $request->query('search', ''));

        $start = $startDate
            ? Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay()
            : Carbon::now('Asia/Jakarta')->startOfDay();

        $end = $endDate
            ? Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay()
            : Carbon::now('Asia/Jakarta')->endOfDay();

        $allowedSorts = [
            'sold_at' => 'sales.sold_at',
            'receipt_no' => 'sales.receipt_no',
            'grand_total' => 'sales.grand_total',
            'status' => 'sales.status',
            'cashier_name' => 'users.name',
        ];
        $sortBy = $allowedSorts[$request->query('sort_by')] ?? 'sales.sold_at';
        $sortDir = strtolower((string) $request->query('sort_dir', 'desc')) === 'asc' ? 'asc' : 'desc';

        return Sale::query()
            ->select('sales.*', 'users.name as cashier_name', 'members.name as member_name')
            ->leftJoin('users', 'users.id', '=', 'sales.cashier_id')
            ->leftJoin('members', 'members.id', '=', 'sales.member_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereIn('sales.status', ['completed', 'voided'])
            ->whereBetween('sales.sold_at', [$start, $end])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->when($status, fn ($q) => $q->where('sales.status', $status))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($sub) use ($search) {
                    $sub->where('sales.receipt_no', 'ilike', "%{$search}%")
                        ->orWhere('users.name', 'ilike', "%{$search}%")
                        ->orWhere('members.name', 'ilike', "%{$search}%")
                        ->orWhereHas('items', function ($itemQ) use ($search) {
                            $itemQ->where('name_snapshot', 'ilike', "%{$search}%")
                                ->orWhere('sku_snapshot', 'ilike', "%{$search}%");
                        });
                });
            })
            ->orderBy($sortBy, $sortDir)
            ->orderByDesc('sales.id');
    }

    public function index(Request $request): JsonResponse
    {
        $perPage = (int) $request->query('per_page', 10);
        $perPage = max(1, min($perPage, 100));

        $relations = [
            'items',
            'payments.paymentMethod',
            'member' => fn ($q) => $q->withTrashed(),
        ];
        if (method_exists(Sale::class, 'outlet')) {
            $relations[] = 'outlet';
        }

        $paginator = $this->buildHistoryQuery($request)
            ->with($relations)
            ->paginate($perPage);

        $items = collect($paginator->items());
        $saleIds = $items->pluck('id')->all();

        $cashMovementsBySale = CashMovement::whereIn('sale_id', $saleIds)
            ->orderBy('id')
            ->get(['id', 'shift_id', 'sale_id', 'type', 'amount', 'reason', 'created_at'])
            ->groupBy('sale_id');

        // Ringkasan retur per transaksi
        $returnsSummaryBySale = !empty($saleIds)
            ? DB::table('sale_returns')
                ->whereIn('sale_id', $saleIds)
                ->selectRaw('sale_id, COUNT(id) as returns_count, COALESCE(SUM(refund_total), 0) as refunded_total')
                ->groupBy('sale_id')
                ->get()
                ->keyBy('sale_id')
            : collect();

        // Total qty yang sudah diretur per item
        $saleItemIds = $items->flatMap(fn ($s) => $s->items->pluck('id'))->all();
        $returnedQtyByItem = !empty($saleItemIds)
            ? DB::table('sale_return_items')
                ->whereIn('sale_item_id', $saleItemIds)
                ->selectRaw('sale_item_id, COALESCE(SUM(qty), 0) as returned_qty')
                ->groupBy('sale_item_id')
                ->pluck('returned_qty', 'sale_item_id')
            : collect();

        $items->each(function ($sale) use ($cashMovementsBySale, $returnsSummaryBySale, $returnedQtyByItem) {
            $sale->setAttribute(
                'cash_movements',
                $cashMovementsBySale->get($sale->id, collect())->values()
            );

            $totalReturnedQty = 0.0;
            $totalRemainingQty = 0.0;

            $sale->items->each(function ($item) use ($returnedQtyByItem, &$totalReturnedQty, &$totalRemainingQty) {
                $origQty = (float) $item->qty;
                $retQty = (float) ($returnedQtyByItem->get($item->id) ?? 0);
                $remQty = max(0.0, $origQty - $retQty);

                $item->setAttribute('returned_qty', $retQty);
                $item->setAttribute('remaining_qty', $remQty);

                $totalReturnedQty += $retQty;
                $totalRemainingQty += $remQty;
            });

            $retSummary = $returnsSummaryBySale->get($sale->id);
            $returnsCount = (int) ($retSummary->returns_count ?? 0);
            $refundedTotal = (int) ($retSummary->refunded_total ?? 0);

            $returnStatus = 'none';
            if ($returnsCount > 0 || $totalReturnedQty > 0) {
                $returnStatus = $totalRemainingQty <= 0.0001 ? 'full' : 'partial';
            }

            $sale->setAttribute('returns_count', $returnsCount);
            $sale->setAttribute('refunded_total', $refundedTotal);
            $sale->setAttribute('return_status', $returnStatus);
            $sale->setAttribute('can_return', $sale->status === 'completed' && $totalRemainingQty > 0.0001);
        });

        return response()->json([
            'success' => true,
            'data' => $items->values()->all(),
            'meta' => [
                'current_page' => $paginator->currentPage(),
                'last_page' => $paginator->lastPage(),
                'per_page' => $paginator->perPage(),
                'total' => $paginator->total(),
                'from' => $paginator->firstItem() ?? 0,
                'to' => $paginator->lastItem() ?? 0,
            ],
        ]);
    }

    public function exportCsv(Request $request): StreamedResponse
    {
        $startDate = $request->query('start_date', Carbon::now('Asia/Jakarta')->toDateString());
        $endDate = $request->query('end_date', Carbon::now('Asia/Jakarta')->toDateString());
        $filename = "riwayat_transaksi_{$startDate}_sd_{$endDate}.csv";

        $query = $this->buildHistoryQuery($request);

        return response()->streamDownload(function () use ($query) {
            $handle = fopen('php://output', 'w');
            // UTF-8 BOM agar terbuka rapi di Microsoft Excel
            fwrite($handle, "\xEF\xBB\xBF");

            fputcsv($handle, [
                'No. Struk',
                'Waktu (WIB)',
                'Kasir',
                'Member',
                'Status',
                'Subtotal',
                'Diskon',
                'Pajak',
                'Total',
            ]);

            foreach ($query->cursor() as $sale) {
                fputcsv($handle, [
                    $sale->receipt_no,
                    Carbon::parse($sale->sold_at)->timezone('Asia/Jakarta')->format('d/m/Y H:i'),
                    $sale->cashier_name ?? 'Kasir',
                    $sale->member_name ?? 'Umum',
                    $sale->status,
                    (int) $sale->subtotal,
                    (int) $sale->discount_total,
                    (int) $sale->tax_total,
                    (int) $sale->grand_total,
                ]);
            }

            fclose($handle);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $isHold = $request->input('status') === 'hold';

        $payload = $request->all();
        $idempotencyHeader = trim((string) $request->header('Idempotency-Key', ''));
        if (empty($payload['uuid']) && $idempotencyHeader !== '') {
            $payload['uuid'] = $idempotencyHeader;
        }

        $rules = [
            'outlet_id' => 'required|exists:outlets,id',
            'uuid' => 'nullable|uuid',
            'sold_at' => 'nullable|date',
            'items' => 'required|array|min:1',
            'items.*.variant_id' => 'required|exists:product_variants,id',
            'items.*.unit_id' => 'required|exists:units,id',
            'items.*.name_snapshot' => 'required|string',
            'items.*.sku_snapshot' => 'required|string',
            'items.*.qty' => 'required|numeric|min:0.001',
            'items.*.unit_price' => 'required|integer|min:0',
            'items.*.modifiers' => 'nullable|array',
            'items.*.modifier_option_ids' => 'nullable|array',
            'items.*.modifier_option_ids.*' => 'integer|min:1',
            'items.*.note' => 'nullable|string|max:255',
        ];

        // Jika bukan hold, payments wajib diisi
        if (!$isHold) {
            $rules['payments'] = 'required|array|min:1';
            $rules['payments.*.payment_method_id'] = 'required|exists:payment_methods,id';
            $rules['payments.*.amount'] = 'required|integer|min:0';
        }

        $validator = Validator::make($payload, $rules);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi transaksi gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $sale = $this->createSaleService->execute(
                $payload,
                $user->id,
                $user->tenant_id
            );

            return response()->json([
                'success' => true,
                'message' => $isHold ? 'Transaksi berhasil disimpan (hold)' : 'Transaksi berhasil diproses',
                'data' => $sale,
            ], 201);

        } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => 'Terjadi kesalahan saat memproses transaksi',
                'error' => $e->getMessage(),
            ], 500);
        }
    }

    public function listHold(Request $request): JsonResponse
    {
        $outletId = $request->query('outlet_id');
        $sales = Sale::with(['items', 'member.memberType'])
            ->where('status', 'hold')
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $sales,
        ]);
    }
    public function updateHold(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'member_id' => 'nullable|integer|exists:members,id',
            'note' => 'nullable|string|max:500',
            'items' => 'required|array|min:1',
            'items.*.variant_id' => 'required|exists:product_variants,id',
            'items.*.unit_id' => 'required|exists:units,id',
            'items.*.name_snapshot' => 'required|string',
            'items.*.sku_snapshot' => 'required|string',
            'items.*.qty' => 'required|numeric|min:0.001',
            'items.*.unit_price' => 'required|integer|min:0',
            'items.*.modifiers' => 'nullable|array',
            'items.*.modifier_option_ids' => 'nullable|array',
            'items.*.modifier_option_ids.*' => 'integer|min:1',
            'items.*.note' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembaruan hold bill gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();

            $sale = DB::transaction(function () use ($request, $id, $user) {
                $sale = Sale::where('id', $id)
                    ->where('tenant_id', $user->tenant_id)
                    ->lockForUpdate()
                    ->firstOrFail();

                if ($sale->status !== 'hold') {
                    throw new \Exception('Hanya transaksi berstatus hold yang dapat diubah.');
                }

                $cafeEnabled = $this->modifierValidationService->isCafeEnabled((int) $sale->outlet_id);
                $requestedItems = $request->input('items');
                $itemVariantIds = collect($requestedItems)->pluck('variant_id')->unique()->values()->all();
                $itemVariants = ProductVariant::whereIn('id', $itemVariantIds)->get()->keyBy('id');

                $subtotal = 0;
                $itemsData = [];

                foreach ($requestedItems as $item) {
                    /** @var ProductVariant|null $variant */
                    $variant = $itemVariants->get($item['variant_id']);
                    $resolvedMods = $variant
                        ? $this->modifierValidationService->resolveAndValidateForItem(
                            $user->tenant_id,
                            (int) $variant->product_id,
                            $item,
                            $cafeEnabled
                        )
                        : ['modifiers' => [], 'modifier_total' => 0, 'has_resolved_modifiers' => false];

                    $unitPrice = ($resolvedMods['has_resolved_modifiers'] && $variant)
                        ? max(0, (int) $variant->sell_price + (int) $resolvedMods['modifier_total'])
                        : (int) $item['unit_price'];

                    $lineTotal = ($item['qty'] * $unitPrice) - ($item['discount_amount'] ?? 0);
                    $subtotal += $lineTotal;

                    $modifiersSnapshot = $resolvedMods['has_resolved_modifiers']
                        ? json_encode($resolvedMods['modifiers'])
                        : (!empty($item['modifiers']) ? json_encode($item['modifiers']) : null);

                    $itemsData[] = [
                        'sale_id' => $sale->id,
                        'variant_id' => $item['variant_id'],
                        'unit_id' => $item['unit_id'],
                        'name_snapshot' => $item['name_snapshot'],
                        'sku_snapshot' => $item['sku_snapshot'],
                        'qty' => $item['qty'],
                        'unit_price' => $unitPrice,
                        'cost_snapshot' => $item['cost_snapshot'] ?? 0,
                        'discount_amount' => $item['discount_amount'] ?? 0,
                        'tax_amount' => $item['tax_amount'] ?? 0,
                        'line_total' => $lineTotal,
                        'modifiers' => $modifiersSnapshot,
                        'note' => isset($item['note']) && trim((string) $item['note']) !== '' ? trim((string) $item['note']) : null,
                        'kitchen_status' => 'pending',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                }

                // Hitung ulang diskon member jika ada
                $memberId = $request->input('member_id');
                $discountTotal = 0;

                if ($memberId) {
                    $member = Member::with('memberType')
                        ->where('id', $memberId)
                        ->where('tenant_id', $user->tenant_id)
                        ->first();

                    if ($member && $member->status === 'active' && $member->memberType) {
                        $discountPercent = (float) $member->memberType->discount_percent;
                        if ($discountPercent > 0) {
                            $discountTotal = (int) round($subtotal * ($discountPercent / 100));
                        }
                    }
                }

                $grandTotal = max(0, $subtotal - $discountTotal);

                // Ganti daftar item lama dengan item baru
                DB::table('sale_items')->where('sale_id', $sale->id)->delete();
                DB::table('sale_items')->insert($itemsData);

                /** @var Sale $sale */
                $sale->update([
                    'member_id' => $memberId,
                    'subtotal' => $subtotal,
                    'discount_total' => $discountTotal,
                    'grand_total' => $grandTotal,
                    'note' => $request->input('note', $sale->note),
                ]);

                /** @var Sale $sale */
                return $sale->load(['items', 'member.memberType']);
            });

            return response()->json([
                'success' => true,
                'message' => 'Hold bill berhasil diperbarui',
                'data' => $sale,
            ]);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    public function cancelHold(Request $request, int $id): JsonResponse
    {
        try {
            $user = $request->user();

            $sale = DB::transaction(function () use ($request, $id, $user) {
                $sale = Sale::where('id', $id)
                    ->where('tenant_id', $user->tenant_id)
                    ->lockForUpdate()
                    ->firstOrFail();

                if ($sale->status !== 'hold') {
                    throw new \Exception('Hanya transaksi berstatus hold yang dapat dibatalkan.');
                }

                /** @var Sale $sale */
                $sale->update([
                    'status' => 'voided',
                    'voided_at' => now(),
                    'void_reason' => $request->input('void_reason', 'Hold bill dibatalkan pelanggan'),
                    'voided_by' => $user->id,
                ]);

                $ref = $sale->receipt_no ?: "HOLD-{$sale->id}";

                activity('sales')
                    ->causedBy($user)
                    ->performedOn($sale)
                    ->withProperties([
                        'receipt_no' => $ref,
                        'grand_total' => (int) $sale->grand_total,
                        'void_reason' => $sale->void_reason,
                    ])
                    ->log("Membatalkan hold bill #{$ref}");

                return $sale;
            });

            return response()->json([
                'success' => true,
                'message' => 'Hold bill berhasil dibatalkan',
                'data' => $sale,
            ]);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    public function payHold(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'payments' => 'required|array|min:1',
            'payments.*.payment_method_id' => 'required|exists:payment_methods,id',
            'payments.*.amount' => 'required|integer|min:0',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembayaran gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $sale = $this->payHoldSaleService->execute($id, $request->all(), $user->id);

            return response()->json([
                'success' => true,
                'message' => 'Pembayaran hold bill berhasil diproses',
                'data' => $sale,
            ], 200);
        } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    protected function verifyManagerPin(int $tenantId, string $pin, string $requiredPermission): ?User
    {
        $candidates = User::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->whereNotNull('pin_hash')
            ->get();

        foreach ($candidates as $candidate) {
            if (
                Hash::check($pin, $candidate->pin_hash)
                && ($candidate->hasRole('admin') || $candidate->can($requiredPermission))
            ) {
                return $candidate;
            }
        }

        return null;
    }

    public function voidSale(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'void_reason' => 'required|string|max:255',
            'manager_pin' => 'required|digits:6',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembatalan transaksi gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $user = $request->user();
        $approver = $this->verifyManagerPin($user->tenant_id, $request->input('manager_pin'), 'sale.void');

        if (!$approver) {
            return response()->json([
                'success' => false,
                'message' => 'PIN Manajer/Supervisor salah atau tidak memiliki izin pembatalan (void).',
            ], 403);
        }

        try {
            $payload = array_merge($request->all(), ['approved_by' => $approver->id]);
            $sale = $this->voidSaleService->execute($id, $payload, $user->id);

            return response()->json([
                'success' => true,
                'message' => "Transaksi berhasil dibatalkan (disetujui oleh {$approver->name})",
                'data' => $sale,
            ], 200);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    public function returnSale(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'reason' => 'required|string|max:255',
            'refund_method_id' => 'required|exists:payment_methods,id',
            'manager_pin' => 'required|digits:6',
            'items' => 'required|array|min:1',
            'items.*.sale_item_id' => 'required|exists:sale_items,id',
            'items.*.qty' => 'required|numeric|min:0.001',
            'items.*.amount' => 'nullable|integer|min:0',
            'items.*.restock' => 'nullable|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi retur transaksi gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $user = $request->user();
        $approver = $this->verifyManagerPin($user->tenant_id, $request->input('manager_pin'), 'sale.return');

        if (!$approver) {
            return response()->json([
                'success' => false,
                'message' => 'PIN Manajer/Supervisor salah atau tidak memiliki izin retur.',
            ], 403);
        }

        try {
            $payload = array_merge($request->all(), ['approved_by' => $approver->id]);
            $saleReturn = $this->returnSaleService->execute($id, $payload, $user->id);

            return response()->json([
                'success' => true,
                'message' => "Retur transaksi berhasil diproses (disetujui oleh {$approver->name})",
                'data' => $saleReturn,
            ], 201);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    public function syncOffline(Request $request): JsonResponse
    {
        $batchValidator = Validator::make($request->all(), [
            'sales' => 'required|array|min:1|max:100',
        ]);

        if ($batchValidator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Format batch sinkronisasi tidak valid (1 sampai 100 transaksi per permintaan).',
                'errors' => $batchValidator->errors(),
            ], 422);
        }

        $user = $request->user();
        $salesInput = $request->input('sales', []);

        $results = [];
        $summary = [
            'total' => count($salesInput),
            'synced' => 0,
            'already_synced' => 0,
            'conflict' => 0,
            'failed' => 0,
        ];

        $itemRules = [
            'uuid' => 'required|uuid',
            'outlet_id' => 'required|integer|exists:outlets,id',
            'shift_id' => 'nullable|integer|exists:shifts,id',
            'member_id' => 'nullable|integer|exists:members,id',
            'sold_at' => 'nullable|date',
            'note' => 'nullable|string|max:500',
            'items' => 'required|array|min:1',
            'items.*.variant_id' => 'required|integer|exists:product_variants,id',
            'items.*.unit_id' => 'required|integer|exists:units,id',
            'items.*.name_snapshot' => 'required|string',
            'items.*.sku_snapshot' => 'required|string',
            'items.*.qty' => 'required|numeric|min:0.001',
            'items.*.unit_price' => 'required|integer|min:0',
            'items.*.modifiers' => 'nullable|array',
            'items.*.modifier_option_ids' => 'nullable|array',
            'items.*.modifier_option_ids.*' => 'integer|min:1',
            'items.*.note' => 'nullable|string|max:255',
            'payments' => 'required|array|min:1',
            'payments.*.payment_method_id' => 'required|integer|exists:payment_methods,id',
            'payments.*.amount' => 'required|integer|min:0',
        ];

        $relations = ['items', 'payments.paymentMethod', 'cashier', 'member.memberType', 'member.wallet'];

        foreach ($salesInput as $rawSale) {
            $rawUuid = is_array($rawSale) ? (string) ($rawSale['uuid'] ?? '') : '';

            $itemValidator = Validator::make(is_array($rawSale) ? $rawSale : [], $itemRules);
            if ($itemValidator->fails()) {
                $summary['failed']++;
                $results[] = [
                    'uuid' => $rawUuid,
                    'status' => 'failed',
                    'conflict_type' => 'validation',
                    'message' => $itemValidator->errors()->first(),
                ];
                continue;
            }

            $uuid = $rawSale['uuid'];

            // 1. Cek idempotensi (scoped ke tenant) sebelum menjalankan CreateSaleService
            $existing = Sale::with($relations)
                ->where('tenant_id', $user->tenant_id)
                ->where('uuid', $uuid)
                ->first();

            if ($existing) {
                $summary['already_synced']++;
                $results[] = [
                    'uuid' => $uuid,
                    'status' => 'already_synced',
                    'receipt_no' => $existing->receipt_no,
                    'sale' => $existing,
                    'message' => 'Transaksi sudah pernah tersinkron sebelumnya.',
                ];
                continue;
            }

            $rawSale['status'] = 'completed';

            try {
                $sale = $this->createSaleService->execute(
                    $rawSale,
                    $user->id,
                    $user->tenant_id
                );

                $summary['synced']++;
                $results[] = [
                    'uuid' => $uuid,
                    'status' => 'synced',
                    'receipt_no' => $sale->receipt_no,
                    'sale' => $sale,
                    'message' => 'Berhasil disinkronkan.',
                ];
            } catch (HttpExceptionInterface $e) {
                $msg = $e->getMessage();
                $lower = mb_strtolower($msg);
                $conflictType = 'business';
                if (str_contains($lower, 'shift')) {
                    $conflictType = 'shift_closed';
                } elseif (str_contains($lower, 'stok')) {
                    $conflictType = 'stock';
                } elseif (str_contains($lower, 'saldo')) {
                    $conflictType = 'wallet_balance';
                } elseif (str_contains($lower, 'plafon') || str_contains($lower, 'kasbon')) {
                    $conflictType = 'credit_limit';
                } elseif (str_contains($lower, 'modifier')) {
                    $conflictType = 'modifier';
                }

                $summary['conflict']++;
                $results[] = [
                    'uuid' => $uuid,
                    'status' => 'conflict',
                    'conflict_type' => $conflictType,
                    'http_status' => $e->getStatusCode(),
                    'message' => $msg,
                ];
            } catch (QueryException $e) {
                // Tangani race condition unik pada sales.uuid (PostgreSQL SQLSTATE 23505)
                if ((string) $e->getCode() === '23505' || str_contains($e->getMessage(), 'sales_uuid_unique')) {
                    $raceExisting = Sale::with($relations)
                        ->where('tenant_id', $user->tenant_id)
                        ->where('uuid', $uuid)
                        ->first();

                    if ($raceExisting) {
                        $summary['already_synced']++;
                        $results[] = [
                            'uuid' => $uuid,
                            'status' => 'already_synced',
                            'receipt_no' => $raceExisting->receipt_no,
                            'sale' => $raceExisting,
                            'message' => 'Transaksi sudah pernah tersinkron sebelumnya.',
                        ];
                        continue;
                    }
                }

                $summary['failed']++;
                $results[] = [
                    'uuid' => $uuid,
                    'status' => 'failed',
                    'conflict_type' => 'database',
                    'message' => 'Gagal menyimpan transaksi ke database.',
                ];
            } catch (\Throwable $e) {
                $summary['failed']++;
                $results[] = [
                    'uuid' => $uuid,
                    'status' => 'failed',
                    'conflict_type' => 'server',
                    'message' => $e->getMessage(),
                ];
            }
        }

        if ($summary['synced'] > 0 || $summary['conflict'] > 0 || $summary['failed'] > 0) {
            activity('sales')
                ->causedBy($user)
                ->withProperties($summary)
                ->log("Sinkronisasi offline: {$summary['synced']} baru, {$summary['already_synced']} duplikat, {$summary['conflict']} konflik, {$summary['failed']} gagal");
        }

        return response()->json([
            'success' => true,
            'message' => 'Sinkronisasi transaksi offline selesai diproses.',
            'data' => [
                'summary' => $summary,
                'results' => $results,
            ],
        ]);
    }
}