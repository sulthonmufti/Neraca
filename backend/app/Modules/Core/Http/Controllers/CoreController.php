<?php

namespace App\Modules\Core\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Modules\Core\Models\Outlet;
use App\Modules\Core\Models\OutletModule;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Core\Models\Tax;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Spatie\Permission\Models\Role;
use Spatie\Activitylog\Models\Activity;

class CoreController extends Controller
{
    public function bootstrap(Request $request): JsonResponse
    {
        $user = $request->user();
        $tenantId = $user->tenant_id;
        $requestedOutletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;

        $outlet = $requestedOutletId
            ? Outlet::where('tenant_id', $tenantId)->find($requestedOutletId)
            : ($user->outlets()->wherePivot('is_default', true)->first() ?? $user->outlets()->first());

        $modules = $outlet
            ? OutletModule::where('outlet_id', $outlet->id)
            ->pluck('is_enabled', 'module_key')
            ->toArray()
            : [];

        return response()->json([
            'success' => true,
            'data' => [
                'user' => [
                    'id' => $user->id,
                    'name' => $user->name,
                    'email' => $user->email,
                    'tenant_id' => $user->tenant_id,
                    'outlet_id' => $outlet?->id ?? 1,
                    'roles' => $user->getRoleNames()->values()->all(),
                    'permissions' => $user->getAllPermissions()->pluck('name')->values()->all(),
                ],
                'outlet' => $outlet,
                'modules' => $modules,
            ],
        ]);
    }

    // 1. OUTLET & HEADER/FOOTER STRUK
    public function listOutlets(Request $request): JsonResponse
    {
        $outlets = Outlet::where('tenant_id', $request->user()->tenant_id)
            ->orderBy('id')
            ->get();

        return response()->json(['success' => true, 'data' => $outlets]);
    }

    public function updateOutlet(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outlet = Outlet::where('tenant_id', $tenantId)->findOrFail($id);

        $validated = $request->validate([
            'name' => 'required|string|max:150',
            'address' => 'nullable|string|max:500',
            'phone' => 'nullable|string|max:30',
            'npwp' => 'nullable|string|max:50',
            'receipt_header' => 'nullable|string|max:500',
            'receipt_footer' => 'nullable|string|max:500',
            'is_active' => 'sometimes|boolean',
        ]);

        $outlet->update($validated);

        return response()->json([
            'success' => true,
            'message' => 'Profil outlet & pengaturan struk berhasil diperbarui.',
            'data' => $outlet,
        ]);
    }

    // 2. SAKLAR MODUL OUTLET (cafe, canteen, koperasi)
    public function listOutletModules(Request $request, int $outletId): JsonResponse
    {
        $outlet = Outlet::where('tenant_id', $request->user()->tenant_id)->findOrFail($outletId);
        $existing = OutletModule::where('outlet_id', $outlet->id)->get()->keyBy('module_key');

        $definitions = [
            [
                'module_key' => 'cafe',
                'label' => 'Modul Kafe',
                'description' => 'Denah meja, modifier menu, resep bahan baku, dan Kitchen Order Ticket (KOT).',
            ],
            [
                'module_key' => 'canteen',
                'label' => 'Modul Kantin',
                'description' => 'Menu harian dengan batas porsi, pre-order jam makan, dan nomor antrean.',
            ],
            [
                'module_key' => 'koperasi',
                'label' => 'Modul Koperasi',
                'description' => 'Simpanan anggota, harga khusus anggota, dan perhitungan pembagian SHU.',
            ],
        ];

        $data = collect($definitions)->map(function ($def) use ($existing) {
            $row = $existing->get($def['module_key']);
            return array_merge($def, [
                'is_enabled' => (bool) ($row?->is_enabled ?? false),
            ]);
        });

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function updateOutletModule(Request $request, int $outletId): JsonResponse
    {
        $outlet = Outlet::where('tenant_id', $request->user()->tenant_id)->findOrFail($outletId);

        $validated = $request->validate([
            'module_key' => 'required|in:cafe,canteen,koperasi',
            'is_enabled' => 'required|boolean',
        ]);

        $module = OutletModule::updateOrCreate(
            ['outlet_id' => $outlet->id, 'module_key' => $validated['module_key']],
            ['is_enabled' => $validated['is_enabled']]
        );

        return response()->json([
            'success' => true,
            'message' => 'Status modul berhasil diperbarui.',
            'data' => $module,
        ]);
    }

    // 3. MANAJEMEN PENGGUNA, ROLE & PIN KASIR
    public function listRoles(): JsonResponse
    {
        $roles = Role::where('guard_name', 'web')
            ->with('permissions:id,name')
            ->orderBy('id')
            ->get()
            ->map(fn($r) => [
                'id' => $r->id,
                'name' => $r->name,
                'permissions' => $r->permissions->pluck('name')->values()->all(),
            ]);

        return response()->json(['success' => true, 'data' => $roles]);
    }

    public function listUsers(Request $request): JsonResponse
    {
        $users = User::with(['roles', 'outlets'])
            ->where('tenant_id', $request->user()->tenant_id)
            ->orderBy('id')
            ->get()
            ->map(fn($u) => [
                'id' => $u->id,
                'name' => $u->name,
                'email' => $u->email,
                'is_active' => (bool) $u->is_active,
                'has_pin' => !empty($u->pin_hash),
                'role' => $u->getRoleNames()->first() ?? 'kasir',
                'outlet_ids' => $u->outlets->pluck('id')->values()->all(),
                'last_login_at' => $u->last_login_at,
            ]);

        return response()->json(['success' => true, 'data' => $users]);
    }

    public function storeUser(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validated = $request->validate([
            'name' => 'required|string|max:150',
            'email' => 'required|email|max:150|unique:users,email',
            'password' => 'required|string|min:6',
            'pin' => 'nullable|digits:6',
            'role' => 'required|in:admin,manager,supervisor,kasir',
            'outlet_id' => [
                'nullable',
                Rule::exists('outlets', 'id')->where('tenant_id', $tenantId),
            ],
            'is_active' => 'sometimes|boolean',
        ]);

        $user = User::create([
            'tenant_id' => $tenantId,
            'name' => $validated['name'],
            'email' => $validated['email'],
            'password' => $validated['password'],
            'pin_hash' => !empty($validated['pin']) ? Hash::make($validated['pin']) : null,
            'is_active' => $validated['is_active'] ?? true,
        ]);

        $role = Role::where('name', $validated['role'])->where('guard_name', 'web')->first();
        if ($role) {
            $user->syncRoles([$role]);
        }

        $outletId = $validated['outlet_id']
            ?? Outlet::where('tenant_id', $tenantId)->value('id');
        if ($outletId) {
            $user->outlets()->sync([$outletId => ['is_default' => true]]);
        }

        return response()->json([
            'success' => true,
            'message' => 'Pengguna baru berhasil ditambahkan.',
            'data' => $user,
        ], 201);
    }

    public function updateUser(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $user = User::where('tenant_id', $tenantId)->findOrFail($id);

        $validated = $request->validate([
            'name' => 'sometimes|required|string|max:150',
            'email' => [
                'sometimes',
                'required',
                'email',
                'max:150',
                Rule::unique('users', 'email')->ignore($user->id),
            ],
            'password' => 'nullable|string|min:6',
            'pin' => 'nullable|digits:6',
            'role' => 'sometimes|required|in:admin,manager,supervisor,kasir',
            'is_active' => 'sometimes|boolean',
        ]);

        // Cegah admin menonaktifkan dirinya sendiri
        if (
            array_key_exists('is_active', $validated)
            && !$validated['is_active']
            && $user->id === $request->user()->id
        ) {
            return response()->json([
                'success' => false,
                'message' => 'Anda tidak dapat menonaktifkan akun yang sedang dipakai login.',
            ], 422);
        }

        $updateData = collect($validated)->only(['name', 'email', 'is_active'])->toArray();

        if (!empty($validated['password'])) {
            $updateData['password'] = $validated['password'];
        }
        if (!empty($validated['pin'])) {
            $updateData['pin_hash'] = Hash::make($validated['pin']);
        }

        $user->update($updateData);

        $changes = [];
        if (!empty($validated['role'])) {
            $oldRole = $user->getRoleNames()->first();
            $role = Role::where('name', $validated['role'])->where('guard_name', 'web')->first();
            if ($role && $oldRole !== $role->name) {
                $user->syncRoles([$role]);
                $changes['role'] = "{$oldRole} → {$role->name}";
            }
        }
        if (!empty($validated['pin'])) {
            $changes['pin'] = 'PIN diperbarui';
        }
        if (!empty($validated['password'])) {
            $changes['password'] = 'Password diperbarui';
        }

        if (!empty($changes)) {
            activity('users')
                ->causedBy($request->user())
                ->performedOn($user)
                ->withProperties(['changes' => $changes])
                ->log("Mengubah akses/keamanan pengguna \"{$user->name}\"");
        }

        return response()->json([
            'success' => true,
            'message' => 'Data pengguna berhasil diperbarui.',
            'data' => $user,
        ]);
    }

    public function destroyUser(Request $request, int $id): JsonResponse
    {
        $user = User::where('tenant_id', $request->user()->tenant_id)->findOrFail($id);

        if ($user->id === $request->user()->id) {
            return response()->json([
                'success' => false,
                'message' => 'Anda tidak dapat menghapus akun sendiri.',
            ], 422);
        }

        $user->update(['is_active' => false]);
        $user->delete();

        return response()->json([
            'success' => true,
            'message' => 'Pengguna berhasil dihapus.',
        ]);
    }

    // 4. PAJAK & SERVICE CHARGE (taxes)
    public function listTaxes(Request $request): JsonResponse
    {
        $taxes = Tax::where('tenant_id', $request->user()->tenant_id)
            ->orderBy('id')
            ->get();

        return response()->json(['success' => true, 'data' => $taxes]);
    }

    public function storeTax(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'name' => 'required|string|max:100',
            'kind' => 'required|in:tax,service',
            'rate_percent' => 'required|numeric|min:0|max:100',
            'is_inclusive' => 'sometimes|boolean',
            'is_active' => 'sometimes|boolean',
        ]);

        $tax = Tax::create(array_merge($validated, [
            'tenant_id' => $request->user()->tenant_id,
            'is_inclusive' => $validated['is_inclusive'] ?? false,
            'is_active' => $validated['is_active'] ?? true,
        ]));

        return response()->json([
            'success' => true,
            'message' => 'Pajak / biaya layanan berhasil ditambahkan.',
            'data' => $tax,
        ], 201);
    }

    public function updateTax(Request $request, int $id): JsonResponse
    {
        $tax = Tax::where('tenant_id', $request->user()->tenant_id)->findOrFail($id);

        $validated = $request->validate([
            'name' => 'sometimes|required|string|max:100',
            'kind' => 'sometimes|required|in:tax,service',
            'rate_percent' => 'sometimes|required|numeric|min:0|max:100',
            'is_inclusive' => 'sometimes|boolean',
            'is_active' => 'sometimes|boolean',
        ]);

        $tax->update($validated);

        return response()->json([
            'success' => true,
            'message' => 'Pajak / biaya layanan berhasil diperbarui.',
            'data' => $tax,
        ]);
    }

    public function destroyTax(Request $request, int $id): JsonResponse
    {
        $tax = Tax::where('tenant_id', $request->user()->tenant_id)->findOrFail($id);
        $tax->delete();

        return response()->json([
            'success' => true,
            'message' => 'Pajak / biaya layanan berhasil dihapus.',
        ]);
    }

    // 5. METODE PEMBAYARAN (payment_methods)
    public function listPaymentMethods(Request $request): JsonResponse
    {
        $methods = PaymentMethod::where('tenant_id', $request->user()->tenant_id)
            ->orderBy('sort_order')
            ->orderBy('id')
            ->get();

        return response()->json(['success' => true, 'data' => $methods]);
    }

    public function storePaymentMethod(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validated = $request->validate([
            'code' => [
                'required',
                'string',
                'max:50',
                Rule::unique('payment_methods', 'code')->where('tenant_id', $tenantId),
            ],
            'name' => 'required|string|max:100',
            'type' => 'required|in:cash,qris,transfer,card,member_balance,member_credit',
            'sort_order' => 'sometimes|integer|min:0',
            'is_active' => 'sometimes|boolean',
        ]);

        $method = PaymentMethod::create([
            'tenant_id' => $tenantId,
            'code' => strtoupper(trim($validated['code'])),
            'name' => trim($validated['name']),
            'type' => $validated['type'],
            'sort_order' => $validated['sort_order'] ?? 10,
            'is_active' => $validated['is_active'] ?? true,
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Metode pembayaran berhasil ditambahkan.',
            'data' => $method,
        ], 201);
    }

    public function updatePaymentMethod(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $method = PaymentMethod::where('tenant_id', $tenantId)->findOrFail($id);

        $validated = $request->validate([
            'name' => 'sometimes|required|string|max:100',
            'type' => 'sometimes|required|in:cash,qris,transfer,card,member_balance,member_credit',
            'sort_order' => 'sometimes|integer|min:0',
            'is_active' => 'sometimes|boolean',
        ]);

        $method->update($validated);

        return response()->json([
            'success' => true,
            'message' => 'Metode pembayaran berhasil diperbarui.',
            'data' => $method,
        ]);
    }
    public function listAuditLogs(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $search = trim((string) $request->query('search', ''));
        $logName = trim((string) $request->query('log_name', ''));

        $tenantUserIds = User::withTrashed()
            ->where('tenant_id', $tenantId)
            ->pluck('id');

        $rawLogs = Activity::query()
            ->with('causer:id,name,email')
            ->whereIn('causer_id', $tenantUserIds)
            ->when($logName !== '', fn($q) => $q->where('log_name', $logName))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($sub) use ($search) {
                    $sub->where('description', 'ilike', "%{$search}%")
                        ->orWhere('log_name', 'ilike', "%{$search}%");
                });
            })
            ->orderByDesc('created_at')
            ->limit(100)
            ->get();

        $approverIds = $rawLogs
            ->map(fn($log) => $log->properties['approved_by'] ?? null)
            ->filter()
            ->unique()
            ->values();

        $approverNames = $approverIds->isNotEmpty()
            ? User::withTrashed()->whereIn('id', $approverIds)->pluck('name', 'id')
            : collect();

        $logs = $rawLogs->map(function ($log) use ($approverNames) {
            $props = $log->properties ? $log->properties->toArray() : [];
            if (!empty($props['approved_by'])) {
                $props['approver_name'] = $approverNames->get($props['approved_by']) ?? ('User #' . $props['approved_by']);
            }

            return [
                'id' => $log->id,
                'log_name' => $log->log_name,
                'description' => $log->description,
                'causer_name' => $log->causer?->name ?? 'Sistem',
                'properties' => $props,
                'created_at' => $log->created_at,
            ];
        });

        return response()->json([
            'success' => true,
            'data' => $logs,
        ]);
    }

    public function notifications(Request $request): JsonResponse
    {
        $user = $request->user();
        $tenantId = $user->tenant_id;
        $requestedOutletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;

        $outlet = $requestedOutletId
            ? Outlet::where('tenant_id', $tenantId)->find($requestedOutletId)
            : ($user->outlets()->wherePivot('is_default', true)->first() ?? $user->outlets()->first());

        if (!$outlet) {
            return response()->json(['success' => true, 'data' => []]);
        }

        $can = fn (string $perm): bool =>
            $user->hasRole('admin', 'web') || $user->checkPermissionTo($perm, 'web');

        $notifications = [];
        $now = Carbon::now('Asia/Jakarta');
        $since7d = $now->copy()->subDays(7);

        // 1. Inventori: Stok Habis/Menipis, Barang Masuk, & Stok Opname (inventory.manage)
        if ($can('inventory.manage')) {
            // 1a. Stok Habis & Menipis
            $lowStocks = DB::table('stock_levels')
                ->join('product_variants', 'product_variants.id', '=', 'stock_levels.variant_id')
                ->join('products', 'products.id', '=', 'product_variants.product_id')
                ->where('stock_levels.outlet_id', $outlet->id)
                ->where('products.tenant_id', $tenantId)
                ->where('products.track_stock', true)
                ->where('products.is_active', true)
                ->whereNull('products.deleted_at')
                ->whereNull('product_variants.deleted_at')
                ->whereColumn('stock_levels.qty', '<=', 'stock_levels.reorder_point')
                ->orderBy('stock_levels.qty')
                ->limit(15)
                ->get([
                    'stock_levels.variant_id',
                    'stock_levels.qty',
                    'stock_levels.reorder_point',
                    'stock_levels.updated_at',
                    'product_variants.sku',
                    'product_variants.name as variant_name',
                    'products.name as product_name',
                ]);

            foreach ($lowStocks as $row) {
                $qty = (float) $row->qty;
                $reorder = (float) $row->reorder_point;
                $isEmpty = $qty <= 0;
                $label = trim($row->product_name . ($row->variant_name && $row->variant_name !== 'Default' ? " ({$row->variant_name})" : ''));

                $notifications[] = [
                    'id' => ($isEmpty ? 'stock_empty' : 'stock_low') . ":{$row->variant_id}:{$qty}",
                    'type' => $isEmpty ? 'stock_empty' : 'stock_low',
                    'severity' => $isEmpty ? 'danger' : 'warning',
                    'title' => $isEmpty ? "Stok Habis: {$label}" : "Stok Menipis: {$label}",
                    'message' => $isEmpty
                        ? "SKU {$row->sku} habis (0). Segera lakukan barang masuk / restock."
                        : "SKU {$row->sku} tersisa {$qty} (batas min: {$reorder}).",
                    'action_url' => $isEmpty ? '/inventory?tab=stocks&filter=empty' : '/inventory?tab=stocks&filter=low',
                    'created_at' => $row->updated_at ?? $now->toIso8601String(),
                ];
            }

            // 1b. Barang Masuk / Goods Receipts (7 Hari Terakhir)
            $recentReceipts = DB::table('goods_receipts')
                ->leftJoin('suppliers', 'suppliers.id', '=', 'goods_receipts.supplier_id')
                ->leftJoin('users', 'users.id', '=', 'goods_receipts.user_id')
                ->where('goods_receipts.tenant_id', $tenantId)
                ->where('goods_receipts.outlet_id', $outlet->id)
                ->where('goods_receipts.status', 'completed')
                ->where('goods_receipts.received_at', '>=', $since7d)
                ->orderByDesc('goods_receipts.received_at')
                ->limit(6)
                ->get([
                    'goods_receipts.id',
                    'goods_receipts.receipt_no',
                    'goods_receipts.supplier_invoice_no',
                    'goods_receipts.total_cost',
                    'goods_receipts.received_at',
                    'suppliers.name as supplier_name',
                    'users.name as user_name',
                ]);

            $grIds = $recentReceipts->pluck('id')->all();
            $grItemCounts = !empty($grIds)
                ? DB::table('goods_receipt_items')
                    ->whereIn('goods_receipt_id', $grIds)
                    ->selectRaw('goods_receipt_id, COUNT(id) as items_count')
                    ->groupBy('goods_receipt_id')
                    ->pluck('items_count', 'goods_receipt_id')
                : collect();

            foreach ($recentReceipts as $gr) {
                $ref = $gr->supplier_invoice_no ?: $gr->receipt_no;
                $supplier = $gr->supplier_name ?: 'Tanpa Supplier';
                $itemsCount = (int) ($grItemCounts->get($gr->id) ?? 0);
                $nominal = 'Rp ' . number_format((int) $gr->total_cost, 0, ',', '.');

                $notifications[] = [
                    'id' => "goods_receipt:{$gr->id}",
                    'type' => 'goods_receipt',
                    'severity' => 'info',
                    'title' => "Barang Masuk #{$ref}",
                    'message' => "{$supplier} · {$itemsCount} item ({$nominal})" . ($gr->user_name ? " oleh {$gr->user_name}" : ''),
                    'action_url' => '/inventory?tab=receipts',
                    'created_at' => $gr->received_at,
                ];
            }

            // 1c. Stok Opname (7 Hari Terakhir)
            $recentOpnames = DB::table('stock_opnames')
                ->leftJoin('users', 'users.id', '=', 'stock_opnames.user_id')
                ->where('stock_opnames.tenant_id', $tenantId)
                ->where('stock_opnames.outlet_id', $outlet->id)
                ->where('stock_opnames.status', 'completed')
                ->where('stock_opnames.opname_at', '>=', $since7d)
                ->orderByDesc('stock_opnames.opname_at')
                ->limit(6)
                ->get([
                    'stock_opnames.id',
                    'stock_opnames.opname_no',
                    'stock_opnames.note',
                    'stock_opnames.opname_at',
                    'users.name as user_name',
                ]);

            $opIds = $recentOpnames->pluck('id')->all();
            $opAggs = !empty($opIds)
                ? DB::table('stock_opname_items')
                    ->whereIn('stock_opname_id', $opIds)
                    ->selectRaw('stock_opname_id, COUNT(id) as items_count, SUM(diff_qty) as net_diff, COUNT(CASE WHEN diff_qty != 0 THEN 1 END) as diff_items_count')
                    ->groupBy('stock_opname_id')
                    ->get()
                    ->keyBy('stock_opname_id')
                : collect();

            foreach ($recentOpnames as $op) {
                $agg = $opAggs->get($op->id);
                $itemsCount = (int) ($agg->items_count ?? 0);
                $diffItemsCount = (int) ($agg->diff_items_count ?? 0);
                $netDiff = (float) ($agg->net_diff ?? 0);
                $diffLabel = $netDiff > 0 ? "+{$netDiff}" : (string) $netDiff;

                $notifications[] = [
                    'id' => "stock_opname:{$op->id}",
                    'type' => 'stock_opname',
                    'severity' => $diffItemsCount > 0 ? 'warning' : 'info',
                    'title' => "Stok Opname #{$op->opname_no}",
                    'message' => "{$itemsCount} item dicek" . ($diffItemsCount > 0 ? " · Selisih bersih: {$diffLabel}" : ' · Semua cocok') . ($op->user_name ? " oleh {$op->user_name}" : ''),
                    'action_url' => '/inventory?tab=opnames',
                    'created_at' => $op->opname_at,
                ];
            }

            // 1d. Purchase Order Terlambat (expected_date < hari ini pada status ordered/partial)
            $today = $now->toDateString();
            $overduePos = DB::table('purchase_orders')
                ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
                ->where('purchase_orders.tenant_id', $tenantId)
                ->where('purchase_orders.outlet_id', $outlet->id)
                ->whereIn('purchase_orders.status', ['ordered', 'partial'])
                ->whereNotNull('purchase_orders.expected_date')
                ->whereDate('purchase_orders.expected_date', '<', $today)
                ->orderBy('purchase_orders.expected_date')
                ->limit(10)
                ->get([
                    'purchase_orders.id',
                    'purchase_orders.po_no',
                    'purchase_orders.status',
                    'purchase_orders.expected_date',
                    'purchase_orders.total_cost',
                    'suppliers.name as supplier_name',
                ]);

            foreach ($overduePos as $po) {
                $expected = Carbon::parse($po->expected_date, 'Asia/Jakarta')->startOfDay();
                $daysLate = max(1, (int) $expected->diffInDays($now->copy()->startOfDay()));
                $nominal = 'Rp ' . number_format((int) $po->total_cost, 0, ',', '.');
                $statusLabel = $po->status === 'partial' ? 'Terima Sebagian' : 'Dipesan';

                $notifications[] = [
                    'id' => "po_overdue:{$po->id}:{$today}",
                    'type' => 'po_overdue',
                    'severity' => 'danger',
                    'title' => "PO Terlambat: {$po->po_no}",
                    'message' => ($po->supplier_name ?: 'Supplier')
                        . " · Terlambat {$daysLate} hari (est. tiba {$po->expected_date}, status: {$statusLabel}, {$nominal}).",
                    'action_url' => '/inventory?tab=po',
                    'created_at' => $expected->toIso8601String(),
                ];
            }

            // 1e. Purchase Order Draft Menunggu Dikirim
            $draftPoSummary = DB::table('purchase_orders')
                ->where('tenant_id', $tenantId)
                ->where('outlet_id', $outlet->id)
                ->where('status', 'draft')
                ->selectRaw('COUNT(id) as total_draft, MAX(id) as latest_id, MAX(created_at) as latest_at')
                ->first();

            $draftPoCount = (int) ($draftPoSummary->total_draft ?? 0);
            if ($draftPoCount > 0) {
                $notifications[] = [
                    'id' => "po_draft:{$draftPoCount}:{$draftPoSummary->latest_id}",
                    'type' => 'po_draft',
                    'severity' => 'info',
                    'title' => "{$draftPoCount} Draft PO Menunggu Dikirim",
                    'message' => 'Ada Purchase Order berstatus draft yang belum dikirim ke supplier.',
                    'action_url' => '/inventory?tab=po',
                    'created_at' => $draftPoSummary->latest_at ?? $now->toIso8601String(),
                ];
            }

            // 1f. Perubahan Harga Modal / HPP (7 Hari Terakhir)
            $invTenantUserIds = User::withTrashed()
                ->where('tenant_id', $tenantId)
                ->pluck('id');

            $recentHppLogs = Activity::query()
                ->with('causer:id,name')
                ->where('log_name', 'inventory')
                ->whereIn('causer_id', $invTenantUserIds)
                ->where('description', 'like', 'Perubahan HPP%')
                ->where('created_at', '>=', $since7d)
                ->orderByDesc('created_at')
                ->limit(6)
                ->get();

            foreach ($recentHppLogs as $log) {
                $props = $log->properties ? $log->properties->toArray() : [];
                $oldCost = (int) ($props['old_cost'] ?? 0);
                $newCost = (int) ($props['new_cost'] ?? 0);
                $diff = (int) ($props['diff'] ?? ($newCost - $oldCost));
                $isIncrease = $diff > 0;
                $pctText = isset($props['diff_percent']) && $props['diff_percent'] !== null
                    ? ' (' . ($diff > 0 ? '+' : '') . $props['diff_percent'] . '%)'
                    : '';
                $oldFmt = 'Rp ' . number_format($oldCost, 0, ',', '.');
                $newFmt = 'Rp ' . number_format($newCost, 0, ',', '.');
                $grnRef = $props['receipt_no'] ?? '-';
                $itemName = $props['name'] ?? ($props['sku'] ?? 'Produk');

                $notifications[] = [
                    'id' => "hpp_change:{$log->id}",
                    'type' => 'hpp_change',
                    'severity' => $isIncrease ? 'warning' : 'info',
                    'title' => ($isIncrease ? 'HPP Naik: ' : 'HPP Turun: ') . $itemName,
                    'message' => "{$oldFmt} → {$newFmt}{$pctText} · GRN #{$grnRef}"
                        . ($log->causer?->name ? " oleh {$log->causer->name}" : ''),
                    'action_url' => '/inventory?tab=stocks',
                    'created_at' => $log->created_at?->toIso8601String() ?? $now->toIso8601String(),
                ];
            }
        }

        // 2. Laporan & Pengawasan: Void, Retur, Selisih Shift, & Kas Manual (report.view)
        if ($can('report.view')) {
            // 2a. Transaksi Void (7 Hari Terakhir)
            $recentVoids = DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->where('outlet_id', $outlet->id)
                ->where('status', 'voided')
                ->whereNotNull('voided_at')
                ->where('voided_at', '>=', $since7d)
                ->orderByDesc('voided_at')
                ->limit(8)
                ->get(['id', 'receipt_no', 'grand_total', 'void_reason', 'voided_at']);

            foreach ($recentVoids as $v) {
                $ref = $v->receipt_no ?: "HOLD-{$v->id}";
                $nominal = 'Rp ' . number_format((int) $v->grand_total, 0, ',', '.');
                $notifications[] = [
                    'id' => "sale_void:{$v->id}",
                    'type' => 'sale_void',
                    'severity' => 'danger',
                    'title' => "Transaksi Void #{$ref}",
                    'message' => "Senilai {$nominal}" . ($v->void_reason ? " · Alasan: {$v->void_reason}" : ''),
                    'action_url' => '/reports?tab=transactions&range=7d',
                    'created_at' => $v->voided_at,
                ];
            }

            // 2b. Retur Barang (7 Hari Terakhir)
            $recentReturns = DB::table('sale_returns')
                ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->where('sales.outlet_id', $outlet->id)
                ->where('sale_returns.created_at', '>=', $since7d)
                ->orderByDesc('sale_returns.created_at')
                ->limit(8)
                ->get([
                    'sale_returns.id',
                    'sale_returns.return_no',
                    'sale_returns.refund_total',
                    'sale_returns.reason',
                    'sale_returns.created_at',
                    'sales.receipt_no',
                ]);

            foreach ($recentReturns as $r) {
                $nominal = 'Rp ' . number_format((int) $r->refund_total, 0, ',', '.');
                $notifications[] = [
                    'id' => "sale_return:{$r->id}",
                    'type' => 'sale_return',
                    'severity' => 'warning',
                    'title' => "Retur #{$r->return_no} (Struk #{$r->receipt_no})",
                    'message' => "Refund {$nominal}" . ($r->reason ? " · {$r->reason}" : ''),
                    'action_url' => '/reports?tab=transactions&range=7d',
                    'created_at' => $r->created_at,
                ];
            }

            // 2c. Selisih Kas Tutup Shift (7 Hari Terakhir)
            $diffShifts = DB::table('shifts')
                ->where('tenant_id', $tenantId)
                ->where('outlet_id', $outlet->id)
                ->whereIn('status', ['closed', 'reconciled'])
                ->where('diff_cash', '!=', 0)
                ->whereNotNull('closed_at')
                ->where('closed_at', '>=', $since7d)
                ->orderByDesc('closed_at')
                ->limit(5)
                ->get(['id', 'diff_cash', 'closed_at']);

            foreach ($diffShifts as $sh) {
                $diff = (int) $sh->diff_cash;
                $sign = $diff > 0 ? '+' : '-';
                $nominal = $sign . 'Rp ' . number_format(abs($diff), 0, ',', '.');
                $notifications[] = [
                    'id' => "shift_diff:{$sh->id}",
                    'type' => 'shift_diff',
                    'severity' => $diff < 0 ? 'danger' : 'warning',
                    'title' => "Selisih Kas Tutup Shift #{$sh->id}",
                    'message' => "Terdapat selisih kas fisik sebesar {$nominal}. Periksa riwayat shift.",
                    'action_url' => '/reports?tab=shifts&range=7d',
                    'created_at' => $sh->closed_at,
                ];
            }

            // 2d. Kas Masuk / Keluar Manual (7 Hari Terakhir)
            $manualCash = DB::table('cash_movements')
                ->join('shifts', 'shifts.id', '=', 'cash_movements.shift_id')
                ->leftJoin('users', 'users.id', '=', 'cash_movements.user_id')
                ->where('shifts.tenant_id', $tenantId)
                ->where('shifts.outlet_id', $outlet->id)
                ->whereIn('cash_movements.type', ['cash_in', 'cash_out'])
                ->where('cash_movements.created_at', '>=', $since7d)
                ->orderByDesc('cash_movements.created_at')
                ->limit(6)
                ->get([
                    'cash_movements.id',
                    'cash_movements.shift_id',
                    'cash_movements.type',
                    'cash_movements.amount',
                    'cash_movements.reason',
                    'cash_movements.created_at',
                    'users.name as user_name',
                ]);

            foreach ($manualCash as $cm) {
                $isIn = $cm->type === 'cash_in';
                $nominal = 'Rp ' . number_format(abs((int) $cm->amount), 0, ',', '.');
                $notifications[] = [
                    'id' => "cash_manual:{$cm->id}",
                    'type' => $isIn ? 'cash_in' : 'cash_out',
                    'severity' => $isIn ? 'info' : 'warning',
                    'title' => ($isIn ? "Kas Masuk: +{$nominal}" : "Kas Keluar: -{$nominal}") . " (Shift #{$cm->shift_id})",
                    'message' => ($cm->reason ?: 'Mutasi kas manual') . ($cm->user_name ? " · oleh {$cm->user_name}" : ''),
                    'action_url' => '/reports?tab=cash_movements&range=7d',
                    'created_at' => $cm->created_at,
                ];
            }
        }

        // 3. Shift Terbuka Lebih dari 12 Jam (shift.open)
        if ($can('shift.open')) {
            $longOpenShifts = DB::table('shifts')
                ->where('tenant_id', $tenantId)
                ->where('outlet_id', $outlet->id)
                ->where('status', 'open')
                ->where('opened_at', '<=', $now->copy()->subHours(12))
                ->get(['id', 'opened_at']);

            foreach ($longOpenShifts as $sh) {
                $hours = (int) Carbon::parse($sh->opened_at)->diffInHours($now);
                $notifications[] = [
                    'id' => "shift_open:{$sh->id}",
                    'type' => 'shift_open',
                    'severity' => 'warning',
                    'title' => "Shift #{$sh->id} Belum Ditutup",
                    'message' => "Shift sudah terbuka selama {$hours} jam. Pastikan tutup shift saat pergantian kasir.",
                    'action_url' => '/shift',
                    'created_at' => $sh->opened_at,
                ];
            }
        }

        // 4. Hold Bill Aktif Belum Dibayar (sale.create)
        if ($can('sale.create')) {
            $holdSummary = DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->where('outlet_id', $outlet->id)
                ->where('status', 'hold')
                ->selectRaw('COUNT(id) as total_hold, MAX(id) as latest_id, MAX(created_at) as latest_at')
                ->first();

            $holdCount = (int) ($holdSummary->total_hold ?? 0);
            if ($holdCount > 0) {
                $notifications[] = [
                    'id' => "hold_pending:{$holdCount}:{$holdSummary->latest_id}",
                    'type' => 'hold_pending',
                    'severity' => 'info',
                    'title' => "{$holdCount} Hold Bill Menunggu Pembayaran",
                    'message' => 'Ada transaksi tertahan di kasir yang belum diselesaikan.',
                    'action_url' => '/pos',
                    'created_at' => $holdSummary->latest_at ?? $now->toIso8601String(),
                ];
            }
        }

        // 5. Impor Katalog Produk 7 Hari Terakhir (catalog.manage)
        if ($can('catalog.manage')) {
            $tenantUserIds = User::withTrashed()
                ->where('tenant_id', $tenantId)
                ->pluck('id');

            $recentImports = Activity::query()
                ->with('causer:id,name')
                ->where('log_name', 'catalog')
                ->whereIn('causer_id', $tenantUserIds)
                ->where('created_at', '>=', $since7d)
                ->orderByDesc('created_at')
                ->limit(6)
                ->get();

            foreach ($recentImports as $log) {
                $props = $log->properties ? $log->properties->toArray() : [];
                $created = (int) ($props['created'] ?? 0);
                $updated = (int) ($props['updated'] ?? 0);
                $skipped = (int) ($props['skipped'] ?? 0);
                $failed = (int) ($props['failed'] ?? 0);
                $causerName = $log->causer?->name ?? 'Admin';

                $parts = [];
                if ($created > 0) {
                    $parts[] = "{$created} baru";
                }
                if ($updated > 0) {
                    $parts[] = "{$updated} diperbarui";
                }
                if ($skipped > 0) {
                    $parts[] = "{$skipped} dilewati";
                }
                if ($failed > 0) {
                    $parts[] = "{$failed} gagal";
                }

                $notifications[] = [
                    'id' => "catalog_import:{$log->id}",
                    'type' => 'catalog_import',
                    'severity' => $failed > 0 ? 'warning' : 'info',
                    'title' => 'Impor Produk Selesai',
                    'message' => (count($parts) > 0 ? implode(', ', $parts) : $log->description) . " · oleh {$causerName}",
                    'action_url' => '/catalog', // sesuaikan jika path route halaman Produk Anda '/products'
                    'created_at' => $log->created_at?->toIso8601String() ?? $now->toIso8601String(),
                ];
            }
        }

        // Urutkan terbaru di atas
        usort($notifications, function ($a, $b) {
            return strtotime((string) $b['created_at']) <=> strtotime((string) $a['created_at']);
        });

        return response()->json([
            'success' => true,
            'data' => array_slice($notifications, 0, 50),
        ]);
    }
}