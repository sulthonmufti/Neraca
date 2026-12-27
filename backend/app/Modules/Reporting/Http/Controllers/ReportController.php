<?php

namespace App\Modules\Reporting\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Reporting\Services\AdvancedReportService;
use App\Modules\Reporting\Services\SalesReportService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class ReportController extends Controller
{
    protected SalesReportService $salesReportService;
    protected AdvancedReportService $advancedReportService;

    public function __construct(
        SalesReportService $salesReportService,
        AdvancedReportService $advancedReportService
    ) {
        $this->salesReportService = $salesReportService;
        $this->advancedReportService = $advancedReportService;
    }

    public function summary(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');

        $data = $this->salesReportService->getSummary($tenantId, $outletId, $startDate, $endDate);

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    public function byProduct(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');

        $data = $this->salesReportService->getByProduct($tenantId, $outletId, $startDate, $endDate);

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    public function byPaymentMethod(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');

        $data = $this->salesReportService->getByPaymentMethod($tenantId, $outletId, $startDate, $endDate);

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    public function byCashier(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');

        $data = $this->salesReportService->getByCashier($tenantId, $outletId, $startDate, $endDate);

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    public function overview(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $year = $request->query('year') ? (int) $request->query('year') : null;

        $data = $this->salesReportService->getOverview($tenantId, $outletId, $year);

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }

    public function updateTarget(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'outlet_id' => 'nullable|integer',
            'mode' => 'required|in:auto,manual',
            'amount' => 'nullable|integer|min:0',
        ]);

        $tenantId = $request->user()->tenant_id;
        $outletId = isset($validated['outlet_id']) ? (int) $validated['outlet_id'] : null;

        $data = $this->salesReportService->setMonthlyTargetSetting(
            $tenantId,
            $outletId,
            $validated['mode'],
            $validated['amount'] ?? null
        );

        return response()->json([
            'success' => true,
            'message' => 'Target penjualan bulanan berhasil diperbarui',
            'data' => $data,
        ]);
    }

    public function grossProfit(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $data = $this->advancedReportService->getGrossProfit(
            $tenantId,
            $outletId,
            $request->query('start_date'),
            $request->query('end_date')
        );

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function discounts(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $data = $this->advancedReportService->getDiscounts(
            $tenantId,
            $outletId,
            $request->query('start_date'),
            $request->query('end_date')
        );

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function returns(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $outletId = $request->query('outlet_id') ? (int) $request->query('outlet_id') : null;
        $data = $this->advancedReportService->getReturns(
            $tenantId,
            $outletId,
            $request->query('start_date'),
            $request->query('end_date')
        );

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function memberReceivables(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $departmentId = $request->query('department_id') ? (int) $request->query('department_id') : null;
        $search = $request->query('search');

        $data = $this->advancedReportService->getMemberReceivables(
            $tenantId,
            $request->query('start_date'),
            $request->query('end_date'),
            $departmentId,
            $search
        );

        return response()->json(['success' => true, 'data' => $data]);
    }

    public function memberWallets(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $departmentId = $request->query('department_id') ? (int) $request->query('department_id') : null;
        $search = $request->query('search');

        $data = $this->advancedReportService->getMemberWallets(
            $tenantId,
            $request->query('start_date'),
            $request->query('end_date'),
            $departmentId,
            $search
        );

        return response()->json(['success' => true, 'data' => $data]);
    }
}