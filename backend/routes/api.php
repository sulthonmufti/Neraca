<?php

use Illuminate\Support\Facades\Route;
use App\Modules\Core\Http\Controllers\AuthController;
use App\Modules\Sales\Http\Controllers\SaleController;
use App\Modules\Cash\Http\Controllers\CashController;
use App\Modules\Inventory\Http\Controllers\GoodsReceiptController;
use App\Modules\Inventory\Http\Controllers\SupplierController;
use App\Modules\Inventory\Http\Controllers\StockLevelController;
use App\Modules\Inventory\Http\Controllers\StockOpnameController;
use App\Modules\Member\Http\Controllers\MemberController;
use App\Modules\Reporting\Http\Controllers\ReportController;
use App\Modules\Catalog\Http\Controllers\PosCatalogController;
use App\Modules\Catalog\Http\Controllers\CatalogManagementController;
use App\Modules\Core\Http\Controllers\CoreController;
use App\Modules\Member\Http\Controllers\MemberCreditController;
use App\Modules\Inventory\Http\Controllers\PurchaseOrderController;
use App\Modules\Cafe\Http\Controllers\ModifierController;
use App\Modules\Cafe\Http\Controllers\RecipeController;

// Route Publik (Tanpa Token)
Route::prefix('v1')->group(function () {
    Route::post('/auth/login', [AuthController::class, 'login']);
});

// Route Terproteksi (Wajib Bearer Token Sanctum)
Route::middleware(['auth:sanctum'])->prefix('v1')->group(function () {
    // Autentikasi & Bootstrap Umum
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/bootstrap', [CoreController::class, 'bootstrap']);
    Route::get('/core/notifications', [CoreController::class, 'notifications']);

    // Endpoint Transaksi Penjualan (Sales)
    Route::get('/sales', [SaleController::class, 'index']);
    Route::get('/sales/export', [SaleController::class, 'exportCsv']);
    Route::post('/sales', [SaleController::class, 'store']);
    Route::post('/sales/sync', [SaleController::class, 'syncOffline']);
    Route::post('/sales/{id}/void', [SaleController::class, 'voidSale']);
    Route::post('/sales/{id}/returns', [SaleController::class, 'returnSale']);
    Route::get('/sales/hold', [SaleController::class, 'listHold']);
    Route::put('/sales/{id}/hold', [SaleController::class, 'updateHold']);
    Route::post('/sales/{id}/cancel-hold', [SaleController::class, 'cancelHold']);
    Route::post('/sales/{id}/pay', [SaleController::class, 'payHold']);

    // Endpoint Shift & Mutasi Kas (Cash)
    Route::get('/shifts', [CashController::class, 'listShifts']);
    Route::get('/cash-movements', [CashController::class, 'listMovements']);
    Route::get('/shifts/current', [CashController::class, 'currentShift']);
    Route::post('/shifts/open', [CashController::class, 'openShift']);
    Route::post('/shifts/{id}/movements', [CashController::class, 'storeMovement']);
    Route::post('/shifts/{id}/close', [CashController::class, 'closeShift']);

    // Endpoint Pendukung Layar Kasir (POS)
    Route::get('/pos/catalog', [PosCatalogController::class, 'catalog']);
    Route::get('/payment-methods', [PosCatalogController::class, 'paymentMethods']);
    Route::get('/members/lookup', [MemberController::class, 'lookupByCode']);
    Route::get('/members/pos-cache', [MemberController::class, 'posCache']);

    // Core & Pengaturan (Khusus settings.manage)
    Route::middleware(['permission:settings.manage'])->group(function () {
        Route::get('/core/outlets', [CoreController::class, 'listOutlets']);
        Route::put('/core/outlets/{id}', [CoreController::class, 'updateOutlet']);
        Route::get('/core/outlets/{outletId}/modules', [CoreController::class, 'listOutletModules']);
        Route::put('/core/outlets/{outletId}/modules', [CoreController::class, 'updateOutletModule']);

        Route::get('/core/roles', [CoreController::class, 'listRoles']);
        Route::get('/core/users', [CoreController::class, 'listUsers']);
        Route::post('/core/users', [CoreController::class, 'storeUser']);
        Route::put('/core/users/{id}', [CoreController::class, 'updateUser']);
        Route::delete('/core/users/{id}', [CoreController::class, 'destroyUser']);

        Route::get('/core/taxes', [CoreController::class, 'listTaxes']);
        Route::post('/core/taxes', [CoreController::class, 'storeTax']);
        Route::put('/core/taxes/{id}', [CoreController::class, 'updateTax']);
        Route::delete('/core/taxes/{id}', [CoreController::class, 'destroyTax']);

        Route::get('/core/payment-methods', [CoreController::class, 'listPaymentMethods']);
        Route::post('/core/payment-methods', [CoreController::class, 'storePaymentMethod']);
        Route::put('/core/payment-methods/{id}', [CoreController::class, 'updatePaymentMethod']);

        Route::get('/core/audit-logs', [CoreController::class, 'listAuditLogs']);
    });

    // Katalog CRUD & Impor Massal (Khusus catalog.manage)
    Route::middleware(['permission:catalog.manage'])->group(function () {
        Route::get('/catalog/categories', [CatalogManagementController::class, 'listCategories']);
        Route::post('/catalog/categories', [CatalogManagementController::class, 'storeCategory']);
        Route::put('/catalog/categories/{id}', [CatalogManagementController::class, 'updateCategory']);
        Route::delete('/catalog/categories/{id}', [CatalogManagementController::class, 'destroyCategory']);
        Route::get('/catalog/units', [CatalogManagementController::class, 'listUnits']);
        Route::post('/catalog/units', [CatalogManagementController::class, 'storeUnit']);
        Route::delete('/catalog/units/{id}', [CatalogManagementController::class, 'destroyUnit']);
        Route::get('/catalog/products', [CatalogManagementController::class, 'listProducts']);
        Route::post('/catalog/products', [CatalogManagementController::class, 'storeProduct']);
        Route::put('/catalog/products/{id}', [CatalogManagementController::class, 'updateProduct']);
        Route::delete('/catalog/products/{id}', [CatalogManagementController::class, 'destroyProduct']);
        Route::post('/catalog/products/import', [CatalogManagementController::class, 'importProducts']);

        Route::get('/cafe/modifier-groups', [ModifierController::class, 'index']);
        Route::post('/cafe/modifier-groups', [ModifierController::class, 'store']);
        Route::put('/cafe/modifier-groups/{id}', [ModifierController::class, 'update']);
        Route::delete('/cafe/modifier-groups/{id}', [ModifierController::class, 'destroy']);
        Route::put('/cafe/modifier-groups/{id}/products', [ModifierController::class, 'assignProducts']);
        Route::get('/cafe/modifier-products', [ModifierController::class, 'products']);

        Route::get('/cafe/recipes', [RecipeController::class, 'index']);
        Route::get('/cafe/recipes/form-options', [RecipeController::class, 'formOptions']);
        Route::post('/cafe/recipes', [RecipeController::class, 'store']);
        Route::delete('/cafe/recipes/{id}', [RecipeController::class, 'destroy']);
        Route::post('/cafe/recipes/{id}/sync-cost', [RecipeController::class, 'syncCost']);
        Route::post('/cafe/recipes/sync-all-costs', [RecipeController::class, 'syncAllCosts']);
        Route::put('/cafe/modifier-options/{optionId}/ingredients', [RecipeController::class, 'syncModifierIngredients']);
    });

    // Inventory (Khusus inventory.manage)
    Route::middleware(['permission:inventory.manage'])->group(function () {
        Route::get('/suppliers', [SupplierController::class, 'index']);
        Route::post('/suppliers', [SupplierController::class, 'store']);
        Route::get('/inventory/goods-receipts', [GoodsReceiptController::class, 'index']);
        Route::post('/inventory/goods-receipts', [GoodsReceiptController::class, 'store']);
        Route::get('/inventory/stock-opnames', [StockOpnameController::class, 'index']);
        Route::post('/inventory/stock-opnames', [StockOpnameController::class, 'store']);
        Route::get('/inventory/stocks', [StockLevelController::class, 'index']);
        Route::put('/inventory/stocks/reorder-point', [StockLevelController::class, 'updateReorderPoint']);

        Route::put('/suppliers/{id}', [SupplierController::class, 'update']);
        Route::delete('/suppliers/{id}', [SupplierController::class, 'destroy']);

        Route::get('/inventory/purchase-orders', [PurchaseOrderController::class, 'index']);
        Route::post('/inventory/purchase-orders', [PurchaseOrderController::class, 'store']);
        Route::get('/inventory/purchase-orders/{id}', [PurchaseOrderController::class, 'show']);
        Route::put('/inventory/purchase-orders/{id}', [PurchaseOrderController::class, 'update']);
        Route::post('/inventory/purchase-orders/{id}/order', [PurchaseOrderController::class, 'order']);
        Route::post('/inventory/purchase-orders/{id}/cancel', [PurchaseOrderController::class, 'cancel']);
    });

    // Member Management (Khusus member.manage)
    Route::middleware(['permission:member.manage'])->group(function () {
        Route::get('/member/departments', [MemberController::class, 'listDepartments']);
        Route::post('/member/departments', [MemberController::class, 'storeDepartment']);
        Route::put('/member/departments/{id}', [MemberController::class, 'updateDepartment']);
        Route::delete('/member/departments/{id}', [MemberController::class, 'destroyDepartment']);
        Route::get('/member/types', [MemberController::class, 'listMemberTypes']);
        Route::post('/member/types', [MemberController::class, 'storeMemberType']);
        Route::put('/member/types/{id}', [MemberController::class, 'updateMemberType']);
        Route::delete('/member/types/{id}', [MemberController::class, 'destroyMemberType']);
        Route::get('/members', [MemberController::class, 'index']);
        Route::post('/members', [MemberController::class, 'store']);
        Route::put('/members/{id}', [MemberController::class, 'update']);
        Route::delete('/members/{id}', [MemberController::class, 'destroy']);

        Route::get('/member/bills', [MemberCreditController::class, 'listBills']);
        Route::post('/member/bills/generate', [MemberCreditController::class, 'generateBills']);
        Route::get('/member/payroll-deductions', [MemberCreditController::class, 'listPayrollBatches']);
        Route::post('/member/payroll-deductions', [MemberCreditController::class, 'createPayrollBatch']);
        Route::get('/member/payroll-deductions/{id}', [MemberCreditController::class, 'showPayrollBatch']);
        Route::post('/member/payroll-deductions/{id}/export', [MemberCreditController::class, 'markPayrollExported']);
        Route::post('/member/payroll-deductions/{id}/pay', [MemberCreditController::class, 'payPayrollBatch']);
        Route::delete('/member/payroll-deductions/{id}', [MemberCreditController::class, 'destroyPayrollBatch']);
    });

    // Laporan (Khusus report.view)
    Route::middleware(['permission:report.view'])->group(function () {
        Route::get('/reports/overview', [ReportController::class, 'overview']);
        Route::put('/reports/overview/target', [ReportController::class, 'updateTarget']);
        Route::get('/reports/sales/summary', [ReportController::class, 'summary']);
        Route::get('/reports/sales/by-product', [ReportController::class, 'byProduct']);
        Route::get('/reports/sales/by-payment-method', [ReportController::class, 'byPaymentMethod']);
        Route::get('/reports/sales/by-cashier', [ReportController::class, 'byCashier']);

        Route::get('/reports/sales/gross-profit', [ReportController::class, 'grossProfit']);
        Route::get('/reports/sales/discounts', [ReportController::class, 'discounts']);
        Route::get('/reports/sales/returns', [ReportController::class, 'returns']);
        Route::get('/reports/members/receivables', [ReportController::class, 'memberReceivables']);
        Route::get('/reports/members/wallets', [ReportController::class, 'memberWallets']);
    });

    // Saldo Prabayar Member (Top-Up & Riwayat Mutasi)
    Route::middleware(['permission:member.manage|sale.create'])->group(function () {
        Route::post('/members/{id}/topup', [MemberController::class, 'topup']);
        Route::get('/members/{id}/wallet-transactions', [MemberController::class, 'walletTransactions']);
        Route::post('/members/{id}/credit-payments', [MemberCreditController::class, 'payCredit']);
        Route::get('/members/{id}/credit-transactions', [MemberCreditController::class, 'creditTransactions']);
    });
});