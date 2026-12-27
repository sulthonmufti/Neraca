<?php

namespace App\Modules\Reporting\Services;

use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class AdvancedReportService
{
    /**
     * Normalisasi batas tanggal Asia/Jakarta ke string ISO-8601 UTC agar aman pada kolom timestamptz PostgreSQL.
     *
     * @return array{0: Carbon, 1: Carbon, 2: string, 3: string}
     */
    protected function parseDateRange(?string $startDate, ?string $endDate): array
    {
        $start = $startDate
            ? Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay()
            : Carbon::now('Asia/Jakarta')->startOfDay();

        $end = $endDate
            ? Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay()
            : Carbon::now('Asia/Jakarta')->endOfDay();

        if ($end->lt($start)) {
            [$start,$end] = [$end->copy()->startOfDay(),$start->copy()->endOfDay()];
        }

        return [
            $start,$end,
            $start->copy()->utc()->toIso8601String(),$end->copy()->utc()->toIso8601String(),
        ];
    }

    protected function getTenantDepartments(int $tenantId): array
    {
        return DB::table('departments')
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get(['id', 'code', 'name'])
            ->map(fn ($d) => [
                'id' => (int) $d->id,
                'code' => $d->code,
                'name' => $d->name,
            ])
            ->values()
            ->all();
    }

    /**
     * 1. Laporan Laba Kotor (Gross Profit & Margin)
     *    - Net Sales = Gross Sales (subtotal) - Header Discount - Returns Refund
     *    - Net COGS  = Gross COGS (sale_items) - Restocked Returns COGS (restock = true)
     */
    public function getGrossProfit(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate): array
    {
        [$start, $end, $startUtc, $endUtc] = $this->parseDateRange($startDate, $endDate);

        // Header sales completed
        $salesSummary = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->selectRaw('
                COUNT(id) as transactions_count,
                COALESCE(SUM(subtotal), 0) as gross_sales,
                COALESCE(SUM(discount_total), 0) as discount_total,
                COALESCE(SUM(tax_total), 0) as tax_total,
                COALESCE(SUM(service_total), 0) as service_total,
                COALESCE(SUM(grand_total), 0) as grand_total
            ')
            ->first();

        // COGS dari sale_items (terpisah agar bebas fan-out)
        $cogsSummary = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                COALESCE(SUM(ROUND(sale_items.qty * sale_items.cost_snapshot)), 0) as gross_cogs,
                COALESCE(SUM(sale_items.discount_amount), 0) as item_discount_total,
                COUNT(CASE WHEN sale_items.cost_snapshot <= 0 THEN 1 END) as missing_cost_items_count,
                COALESCE(SUM(CASE WHEN sale_items.cost_snapshot <= 0 THEN sale_items.qty ELSE 0 END), 0) as missing_cost_qty
            ')
            ->first();

        // Retur header (refund_total) dalam periode
        $returnsTotal = (int) DB::table('sale_returns')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sale_returns.created_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->sum('sale_returns.refund_total');

        // Retur item: pisahkan COGS restock vs non-restock
        $returnCogsSummary = DB::table('sale_return_items')
            ->join('sale_returns', 'sale_returns.id', '=', 'sale_return_items.return_id')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->join('sale_items', 'sale_items.id', '=', 'sale_return_items.sale_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sale_returns.created_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                COALESCE(SUM(CASE WHEN sale_return_items.restock THEN ROUND(sale_return_items.qty * sale_items.cost_snapshot) ELSE 0 END), 0) as restocked_cogs,
                COALESCE(SUM(CASE WHEN NOT sale_return_items.restock THEN ROUND(sale_return_items.qty * sale_items.cost_snapshot) ELSE 0 END), 0) as non_restocked_cogs
            ')
            ->first();

        $grossSales = (int) ($salesSummary->gross_sales ?? 0);
        $discountTotal = (int) ($salesSummary->discount_total ?? 0);
        $netSales = $grossSales - $discountTotal - $returnsTotal;

        $grossCogs = (int) ($cogsSummary->gross_cogs ?? 0);
        $restockedCogs = (int) ($returnCogsSummary->restocked_cogs ?? 0);
        $nonRestockedCogs = (int) ($returnCogsSummary->non_restocked_cogs ?? 0);
        $netCogs = $grossCogs - $restockedCogs;

        $grossProfit = $netSales - $netCogs;
        $grossMarginPct = $netSales > 0 ? round(($grossProfit / $netSales) * 100, 2) : 0.0;

        // Rincian Harian (3 query terpisah lalu digabung)
        $dailySales = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->selectRaw("
                DATE(sold_at AT TIME ZONE 'Asia/Jakarta') as sale_date,
                COUNT(id) as transactions_count,
                COALESCE(SUM(subtotal), 0) as gross_sales,
                COALESCE(SUM(discount_total), 0) as discount_total
            ")
            ->groupByRaw("DATE(sold_at AT TIME ZONE 'Asia/Jakarta')")
            ->get()
            ->keyBy('sale_date');

        $dailyCogs = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw("
                DATE(sales.sold_at AT TIME ZONE 'Asia/Jakarta') as sale_date,
                COALESCE(SUM(ROUND(sale_items.qty * sale_items.cost_snapshot)), 0) as gross_cogs
            ")
            ->groupByRaw("DATE(sales.sold_at AT TIME ZONE 'Asia/Jakarta')")
            ->get()
            ->keyBy('sale_date');

        $dailyReturns = DB::table('sale_returns')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sale_returns.created_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw("
                DATE(sale_returns.created_at AT TIME ZONE 'Asia/Jakarta') as sale_date,
                COALESCE(SUM(sale_returns.refund_total), 0) as returns_total
            ")
            ->groupByRaw("DATE(sale_returns.created_at AT TIME ZONE 'Asia/Jakarta')")
            ->get()
            ->keyBy('sale_date');

        $dailyReturnCogs = DB::table('sale_return_items')
            ->join('sale_returns', 'sale_returns.id', '=', 'sale_return_items.return_id')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->join('sale_items', 'sale_items.id', '=', 'sale_return_items.sale_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sale_return_items.restock', true)
            ->whereBetween('sale_returns.created_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw("
                DATE(sale_returns.created_at AT TIME ZONE 'Asia/Jakarta') as sale_date,
                COALESCE(SUM(ROUND(sale_return_items.qty * sale_items.cost_snapshot)), 0) as restocked_cogs
            ")
            ->groupByRaw("DATE(sale_returns.created_at AT TIME ZONE 'Asia/Jakarta')")
            ->get()
            ->keyBy('sale_date');

        $allDates = collect()
            ->concat($dailySales->keys())
            ->concat($dailyReturns->keys())
            ->unique()
            ->sortDesc()
            ->values();

        $dailyBreakdown = $allDates->map(function ($date) use ($dailySales, $dailyCogs, $dailyReturns, $dailyReturnCogs) {
            $ds = $dailySales->get($date);
            $dc = $dailyCogs->get($date);
            $dr = $dailyReturns->get($date);
            $drc = $dailyReturnCogs->get($date);

            $dGross = (int) ($ds->gross_sales ?? 0);
            $dDisc = (int) ($ds->discount_total ?? 0);
            $dRet = (int) ($dr->returns_total ?? 0);
            $dNet = $dGross - $dDisc - $dRet;
            $dGrossCogs = (int) ($dc->gross_cogs ?? 0);
            $dRestockedCogs = (int) ($drc->restocked_cogs ?? 0);
            $dNetCogs = $dGrossCogs - $dRestockedCogs;
            $dProfit = $dNet - $dNetCogs;

            return [
                'date' => $date,
                'transactions_count' => (int) ($ds->transactions_count ?? 0),
                'gross_sales' => $dGross,
                'discount_total' => $dDisc,
                'returns_total' => $dRet,
                'net_sales' => $dNet,
                'gross_cogs' => $dGrossCogs,
                'restocked_cogs' => $dRestockedCogs,
                'net_cogs' => $dNetCogs,
                'gross_profit' => $dProfit,
                'gross_margin_pct' => $dNet > 0 ? round(($dProfit / $dNet) * 100, 2) : 0.0,
            ];
        })->all();

        // Rincian per Varian Produk (penjualan & retur digabung terpisah)
        $prodSales = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                sale_items.variant_id,
                MAX(sale_items.sku_snapshot) as sku,
                MAX(sale_items.name_snapshot) as product_name,
                COALESCE(SUM(sale_items.qty), 0) as qty_sold,
                COALESCE(SUM(ROUND(sale_items.qty * sale_items.unit_price)), 0) as gross_revenue,
                COALESCE(SUM(sale_items.discount_amount), 0) as item_discount,
                COALESCE(SUM(sale_items.line_total), 0) as line_revenue,
                COALESCE(SUM(ROUND(sale_items.qty * sale_items.cost_snapshot)), 0) as gross_cogs,
                COUNT(CASE WHEN sale_items.cost_snapshot <= 0 THEN 1 END) as missing_cost_count
            ')
            ->groupBy('sale_items.variant_id')
            ->get()
            ->keyBy('variant_id');

        $prodReturns = DB::table('sale_return_items')
            ->join('sale_returns', 'sale_returns.id', '=', 'sale_return_items.return_id')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->join('sale_items', 'sale_items.id', '=', 'sale_return_items.sale_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sale_returns.created_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                sale_items.variant_id,
                MAX(sale_items.sku_snapshot) as sku,
                MAX(sale_items.name_snapshot) as product_name,
                COALESCE(SUM(sale_return_items.qty), 0) as qty_returned,
                COALESCE(SUM(sale_return_items.amount), 0) as return_amount,
                COALESCE(SUM(CASE WHEN sale_return_items.restock THEN ROUND(sale_return_items.qty * sale_items.cost_snapshot) ELSE 0 END), 0) as restocked_cogs
            ')
            ->groupBy('sale_items.variant_id')
            ->get()
            ->keyBy('variant_id');

        $allVariantIds = collect()
            ->concat($prodSales->keys())
            ->concat($prodReturns->keys())
            ->unique()
            ->values();

        $byProduct = $allVariantIds->map(function ($variantId) use ($prodSales, $prodReturns) {
            $ps = $prodSales->get($variantId);
            $pr = $prodReturns->get($variantId);

            $lineRevenue = (int) ($ps->line_revenue ?? 0);
            $returnAmount = (int) ($pr->return_amount ?? 0);
            $netRevenue = $lineRevenue - $returnAmount;
            $grossCogs = (int) ($ps->gross_cogs ?? 0);
            $restockedCogs = (int) ($pr->restocked_cogs ?? 0);
            $netCogs = $grossCogs - $restockedCogs;
            $profit = $netRevenue - $netCogs;

            return [
                'variant_id' => (int) $variantId,
                'sku' => $ps->sku ?? ($pr->sku ?? '-'),
                'product_name' => $ps->product_name ?? ($pr->product_name ?? 'Produk'),
                'qty_sold' => (float) ($ps->qty_sold ?? 0),
                'qty_returned' => (float) ($pr->qty_returned ?? 0),
                'gross_revenue' => (int) ($ps->gross_revenue ?? 0),
                'item_discount' => (int) ($ps->item_discount ?? 0),
                'return_amount' => $returnAmount,
                'net_revenue' => $netRevenue,
                'gross_cogs' => $grossCogs,
                'restocked_cogs' => $restockedCogs,
                'net_cogs' => $netCogs,
                'gross_profit' => $profit,
                'gross_margin_pct' => $netRevenue > 0 ? round(($profit / $netRevenue) * 100, 2) : 0.0,
                'missing_cost_count' => (int) ($ps->missing_cost_count ?? 0),
            ];
        })->sortByDesc('gross_profit')->values()->all();

        return [
            'period' => [
                'start_date' => $start->toDateString(),
                'end_date' => $end->toDateString(),
                'outlet_id' => $outletId,
            ],
            'summary' => [
                'transactions_count' => (int) ($salesSummary->transactions_count ?? 0),
                'gross_sales' => $grossSales,
                'discount_total' => $discountTotal,
                'item_discount_total' => (int) ($cogsSummary->item_discount_total ?? 0),
                'returns_total' => $returnsTotal,
                'net_sales' => $netSales,
                'tax_total' => (int) ($salesSummary->tax_total ?? 0),
                'service_total' => (int) ($salesSummary->service_total ?? 0),
                'grand_total_collected' => (int) ($salesSummary->grand_total ?? 0),
                'gross_cogs' => $grossCogs,
                'restocked_cogs' => $restockedCogs,
                'non_restocked_cogs' => $nonRestockedCogs,
                'net_cogs' => $netCogs,
                'gross_profit' => $grossProfit,
                'gross_margin_pct' => $grossMarginPct,
                'missing_cost_items_count' => (int) ($cogsSummary->missing_cost_items_count ?? 0),
                'missing_cost_qty' => (float) ($cogsSummary->missing_cost_qty ?? 0),
            ],
            'daily_breakdown' => $dailyBreakdown,
            'by_product' => $byProduct,
        ];
    }

    /**
     * 2. Laporan Diskon (Header Discount / Diskon Member / sale_discounts + Item Discount)
     */
    public function getDiscounts(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate): array
    {
        [$start, $end, $startUtc, $endUtc] = $this->parseDateRange($startDate, $endDate);

        $totals = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->selectRaw('
                COUNT(id) as total_sales_count,
                COUNT(CASE WHEN discount_total > 0 THEN 1 END) as discounted_sales_count,
                COALESCE(SUM(subtotal), 0) as gross_sales,
                COALESCE(SUM(discount_total), 0) as header_discount_total
            ')
            ->first();

        $itemDiscountsBySale = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->where('sale_items.discount_amount', '>', 0)
            ->whereBetween('sales.sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('sale_items.sale_id, COALESCE(SUM(sale_items.discount_amount), 0) as item_discount')
            ->groupBy('sale_items.sale_id')
            ->pluck('item_discount', 'sale_id');

        $itemDiscountTotal = (int) $itemDiscountsBySale->sum();

        // Baris sale_discounts (jika modul promo/diskon manual mencatat ke tabel ini)
        $loggedDiscounts = DB::table('sale_discounts')
            ->join('sales', 'sales.id', '=', 'sale_discounts.sale_id')
            ->leftJoin('users as approvers', 'approvers.id', '=', 'sale_discounts.approved_by')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->get([
                'sale_discounts.id',
                'sale_discounts.sale_id',
                'sale_discounts.sale_item_id',
                'sale_discounts.promotion_id',
                'sale_discounts.kind',
                'sale_discounts.value',
                'sale_discounts.amount',
                'sale_discounts.reason',
                'approvers.name as approver_name',
            ]);

        $loggedHeaderBySale = $loggedDiscounts
            ->whereNull('sale_item_id')
            ->groupBy('sale_id')
            ->map(fn ($rows) => (int) $rows->sum('amount'));

        // Daftar transaksi yang memiliki diskon (header atau item)
        $discountedSaleIdsFromItems = $itemDiscountsBySale->keys()->all();
        $discountedSales = DB::table('sales')
            ->leftJoin('users as cashiers', 'cashiers.id', '=', 'sales.cashier_id')
            ->leftJoin('members', 'members.id', '=', 'sales.member_id')
            ->leftJoin('member_types', 'member_types.id', '=', 'members.member_type_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->where(function ($q) use ($discountedSaleIdsFromItems) {
                $q->where('sales.discount_total', '>', 0);
                if (!empty($discountedSaleIdsFromItems)) {
                    $q->orWhereIn('sales.id', $discountedSaleIdsFromItems);
                }
            })
            ->orderByDesc('sales.sold_at')
            ->get([
                'sales.id',
                'sales.receipt_no',
                'sales.sold_at',
                'sales.subtotal',
                'sales.discount_total',
                'sales.grand_total',
                'sales.member_id',
                'cashiers.name as cashier_name',
                'members.name as member_name',
                'member_types.name as member_type_name',
                'member_types.discount_percent as member_discount_percent',
            ]);

        $sourceBuckets = [];
        $pushBucket = function (string $key, string $label, int $amount) use (&$sourceBuckets) {
            if ($amount <= 0) {
                return;
            }
            if (!isset($sourceBuckets[$key])) {
                $sourceBuckets[$key] = [
                    'source_key' => $key,
                    'label' => $label,
                    'count' => 0,
                    'total_amount' => 0,
                ];
            }
            $sourceBuckets[$key]['count']++;
            $sourceBuckets[$key]['total_amount'] += $amount;
        };

        // Hitung sumber dari baris sale_discounts header
        foreach ($loggedDiscounts->whereNull('sale_item_id') as $ld) {
            if ($ld->promotion_id) {
                $key = "promo:{$ld->promotion_id}";
                $label = $ld->reason ?: "Promosi #{$ld->promotion_id}";
            } elseif (!empty($ld->reason)) {
                $key = 'manual:' . mb_strtolower(trim($ld->reason));
                $label = trim($ld->reason);
            } else {
                $key = "manual_kind:{$ld->kind}";
                $label = $ld->kind === 'percent' ? 'Diskon Persen (Manual)' : 'Diskon Nominal (Manual)';
            }
            $pushBucket($key, $label, (int) $ld->amount);
        }

        $transactions = [];
        foreach ($discountedSales as $s) {
            $headerDisc = (int) $s->discount_total;
            $itemDisc = (int) ($itemDiscountsBySale->get($s->id) ?? 0);
            $loggedHeader = (int) ($loggedHeaderBySale->get($s->id) ?? 0);
            $remainder = max(0, $headerDisc - $loggedHeader);

            $sourceLabels = [];
            foreach ($loggedDiscounts->where('sale_id', $s->id)->whereNull('sale_item_id') as $ld) {
                $sourceLabels[] = $ld->reason ?: ($ld->promotion_id ? "Promo #{$ld->promotion_id}" : 'Diskon Manual');
            }

            if ($remainder > 0) {
                if ($s->member_id) {
                    $typeLabel = $s->member_type_name ? "Diskon Member ({$s->member_type_name})" : 'Diskon Member';
                    $key = 'member:' . ($s->member_type_name ? mb_strtolower($s->member_type_name) : 'default');
                    $pushBucket($key, $typeLabel, $remainder);
                    $sourceLabels[] = $typeLabel;
                } else {
                    $pushBucket('other_header', 'Diskon Transaksi Lainnya', $remainder);
                    $sourceLabels[] = 'Diskon Transaksi Lainnya';
                }
            }

            if ($itemDisc > 0) {
                $pushBucket('item_discount', 'Diskon Per Item', $itemDisc);
                $sourceLabels[] = 'Diskon Per Item';
            }

            $transactions[] = [
                'sale_id' => (int) $s->id,
                'receipt_no' => $s->receipt_no,
                'sold_at' => $s->sold_at,
                'cashier_name' => $s->cashier_name ?? 'Kasir',
                'member_name' => $s->member_name,
                'subtotal' => (int) $s->subtotal,
                'header_discount' => $headerDisc,
                'item_discount' => $itemDisc,
                'total_discount' => $headerDisc + $itemDisc,
                'grand_total' => (int) $s->grand_total,
                'sources' => array_values(array_unique($sourceLabels)),
            ];
        }

        $headerDiscountTotal = (int) ($totals->header_discount_total ?? 0);
        $combinedDiscountTotal = $headerDiscountTotal + $itemDiscountTotal;
        $grossSales = (int) ($totals->gross_sales ?? 0);
        $discountedCount = count($transactions);
        $totalSalesCount = (int) ($totals->total_sales_count ?? 0);

        $bySource = collect(array_values($sourceBuckets))
            ->map(function ($row) use ($combinedDiscountTotal) {
                $row['share_pct'] = $combinedDiscountTotal > 0
                    ? round(($row['total_amount'] / $combinedDiscountTotal) * 100, 2)
                    : 0.0;
                return $row;
            })
            ->sortByDesc('total_amount')
            ->values()
            ->all();

        return [
            'period' => [
                'start_date' => $start->toDateString(),
                'end_date' => $end->toDateString(),
                'outlet_id' => $outletId,
            ],
            'summary' => [
                'total_sales_count' => $totalSalesCount,
                'discounted_sales_count' => $discountedCount,
                'gross_sales' => $grossSales,
                'header_discount_total' => $headerDiscountTotal,
                'item_discount_total' => $itemDiscountTotal,
                'combined_discount_total' => $combinedDiscountTotal,
                'discount_rate_pct' => $grossSales > 0 ? round(($headerDiscountTotal / $grossSales) * 100, 2) : 0.0,
                'avg_discount_per_tx' => $discountedCount > 0 ? (int) round($combinedDiscountTotal / $discountedCount) : 0,
            ],
            'by_source' => $bySource,
            'transactions' => array_slice($transactions, 0, 200),
        ];
    }

    /**
     * 3. Laporan Retur Penjualan (Restock vs Non-Restock, Metode Refund, Alasan, Produk)
     */
    public function getReturns(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate): array
    {
        [$start, $end, $startUtc, $endUtc] = $this->parseDateRange($startDate, $endDate);

        $grossSales = (int) DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->sum('subtotal');

        $returnHeaders = DB::table('sale_returns')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->join('payment_methods', 'payment_methods.id', '=', 'sale_returns.refund_method_id')
            ->leftJoin('users as processors', 'processors.id', '=', 'sale_returns.user_id')
            ->leftJoin('users as approvers', 'approvers.id', '=', 'sale_returns.approved_by')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sale_returns.created_at', [$startUtc, $endUtc])
            ->when($outletId, fn ($q) => $q->where('sales.outlet_id', $outletId))
            ->orderByDesc('sale_returns.created_at')
            ->get([
                'sale_returns.id',
                'sale_returns.sale_id',
                'sale_returns.return_no',
                'sale_returns.reason',
                'sale_returns.refund_total',
                'sale_returns.created_at',
                'sales.receipt_no',
                'payment_methods.id as refund_method_id',
                'payment_methods.name as refund_method_name',
                'payment_methods.type as refund_method_type',
                'processors.name as processor_name',
                'approvers.name as approver_name',
            ]);

        $returnIds = $returnHeaders->pluck('id')->all();

        $returnItemsRaw = !empty($returnIds)
            ? DB::table('sale_return_items')
                ->join('sale_items', 'sale_items.id', '=', 'sale_return_items.sale_item_id')
                ->whereIn('sale_return_items.return_id', $returnIds)
                ->get([
                    'sale_return_items.return_id',
                    'sale_return_items.sale_item_id',
                    'sale_return_items.qty',
                    'sale_return_items.amount',
                    'sale_return_items.restock',
                    'sale_items.variant_id',
                    'sale_items.sku_snapshot as sku',
                    'sale_items.name_snapshot as name',
                    'sale_items.cost_snapshot',
                ])
            : collect();

        $itemsByReturn = $returnItemsRaw->groupBy('return_id');

        $totalQtyReturned = 0.0;
        $restockQty = 0.0;
        $nonRestockQty = 0.0;
        $restockAmount = 0;
        $nonRestockAmount = 0;
        $restockCogsReversed = 0;
        $nonRestockCogsLoss = 0;
        $productMap = [];

        foreach ($returnItemsRaw as $ri) {
            $qty = (float) $ri->qty;
            $amt = (int) $ri->amount;
            $cogs = (int) round($qty * (int) $ri->cost_snapshot);
            $isRestock = (bool) $ri->restock;

            $totalQtyReturned += $qty;
            if ($isRestock) {
                $restockQty += $qty;
                $restockAmount += $amt;
                $restockCogsReversed += $cogs;
            } else {
                $nonRestockQty += $qty;
                $nonRestockAmount += $amt;
                $nonRestockCogsLoss += $cogs;
            }

            $vid = (int) $ri->variant_id;
            if (!isset($productMap[$vid])) {
                $productMap[$vid] = [
                    'variant_id' => $vid,
                    'sku' => $ri->sku,
                    'product_name' => $ri->name,
                    'qty_returned' => 0.0,
                    'restock_qty' => 0.0,
                    'non_restock_qty' => 0.0,
                    'total_amount' => 0,
                ];
            }
            $productMap[$vid]['qty_returned'] += $qty;
            $productMap[$vid]['total_amount'] += $amt;
            if ($isRestock) {
                $productMap[$vid]['restock_qty'] += $qty;
            } else {
                $productMap[$vid]['non_restock_qty'] += $qty;
            }
        }

        $totalRefund = (int) $returnHeaders->sum('refund_total');

        $byRefundMethod = $returnHeaders
            ->groupBy('refund_method_id')
            ->map(fn ($rows) => [
                'payment_method_id' => (int) $rows->first()->refund_method_id,
                'name' => $rows->first()->refund_method_name,
                'type' => $rows->first()->refund_method_type,
                'returns_count' => $rows->count(),
                'total_refund' => (int) $rows->sum('refund_total'),
            ])
            ->sortByDesc('total_refund')
            ->values()
            ->all();

        $byReason = $returnHeaders
            ->groupBy(fn ($r) => mb_strtolower(trim((string) $r->reason)) ?: 'tanpa alasan')
            ->map(fn ($rows) => [
                'reason' => trim((string) $rows->first()->reason) ?: 'Tanpa alasan',
                'returns_count' => $rows->count(),
                'total_refund' => (int) $rows->sum('refund_total'),
            ])
            ->sortByDesc('total_refund')
            ->values()
            ->all();

        $records = $returnHeaders->map(function ($r) use ($itemsByReturn) {
            $its = ($itemsByReturn->get($r->id) ?? collect())->map(fn ($it) => [
                'name' => $it->name,
                'sku' => $it->sku,
                'qty' => (float) $it->qty,
                'amount' => (int) $it->amount,
                'restock' => (bool) $it->restock,
            ])->values()->all();

            return [
                'id' => (int) $r->id,
                'return_no' => $r->return_no,
                'receipt_no' => $r->receipt_no,
                'reason' => $r->reason,
                'refund_method_name' => $r->refund_method_name,
                'refund_method_type' => $r->refund_method_type,
                'refund_total' => (int) $r->refund_total,
                'processor_name' => $r->processor_name ?? 'Kasir',
                'approver_name' => $r->approver_name,
                'created_at' => $r->created_at,
                'items' => $its,
            ];
        })->values()->all();

        return [
            'period' => [
                'start_date' => $start->toDateString(),
                'end_date' => $end->toDateString(),
                'outlet_id' => $outletId,
            ],
            'summary' => [
                'returns_count' => $returnHeaders->count(),
                'affected_sales_count' => $returnHeaders->pluck('sale_id')->unique()->count(),
                'total_qty_returned' => $totalQtyReturned,
                'total_refund' => $totalRefund,
                'restock_qty' => $restockQty,
                'non_restock_qty' => $nonRestockQty,
                'restock_amount' => $restockAmount,
                'non_restock_amount' => $nonRestockAmount,
                'restock_cogs_reversed' => $restockCogsReversed,
                'non_restock_cogs_loss' => $nonRestockCogsLoss,
                'gross_sales_in_period' => $grossSales,
                'return_rate_pct' => $grossSales > 0 ? round(($totalRefund / $grossSales) * 100, 2) : 0.0,
            ],
            'by_refund_method' => $byRefundMethod,
            'by_reason' => $byReason,
            'by_product' => collect(array_values($productMap))->sortByDesc('total_amount')->values()->all(),
            'records' => $records,
        ];
    }

    /**
     * 4. Laporan Piutang Member (Kasbon, Aging Tagihan, Belum Ditagihkan, Mutasi Periode, & Rekonsiliasi Ledger)
     *    Catatan: saldo piutang bersifat lintas outlet (per tenant).
     */
    public function getMemberReceivables(
        int $tenantId,
        ?string $startDate,
        ?string $endDate,
        ?int $departmentId = null,
        ?string $search = null
    ): array {
        [$start, $end, $startUtc, $endUtc] = $this->parseDateRange($startDate, $endDate);
        $today = Carbon::now('Asia/Jakarta')->startOfDay();
        $cleanSearch = trim((string) $search);

        // Semua member tenant (filter departemen & search jika diisi)
        $membersRaw = DB::table('members')
            ->leftJoin('member_wallets', 'member_wallets.member_id', '=', 'members.id')
            ->leftJoin('member_types', 'member_types.id', '=', 'members.member_type_id')
            ->leftJoin('departments', 'departments.id', '=', 'members.department_id')
            ->where('members.tenant_id', $tenantId)
            ->whereNull('members.deleted_at')
            ->when($departmentId, fn ($q) => $q->where('members.department_id', $departmentId))
            ->when($cleanSearch !== '', function ($q) use ($cleanSearch) {
                $q->where(function ($sub) use ($cleanSearch) {
                    $sub->where('members.name', 'ilike', "%{$cleanSearch}%")
                        ->orWhere('members.member_no', 'ilike', "%{$cleanSearch}%")
                        ->orWhere('members.employee_no', 'ilike', "%{$cleanSearch}%");
                });
            })
            ->get([
                'members.id',
                'members.member_no',
                'members.employee_no',
                'members.name',
                'members.status',
                'members.credit_limit',
                'members.department_id',
                'member_types.name as member_type_name',
                'departments.name as department_name',
                DB::raw('COALESCE(member_wallets.credit_used, 0) as credit_used'),
            ]);

        $memberIds = $membersRaw->pluck('id')->all();

        // Jumlah ledger credit_transactions all-time per member untuk rekonsiliasi
        $ledgerByMember = !empty($memberIds)
            ? DB::table('credit_transactions')
                ->where('tenant_id', $tenantId)
                ->whereIn('member_id', $memberIds)
                ->selectRaw('member_id, COALESCE(SUM(amount), 0) as ledger_total, MAX(created_at) as last_tx_at')
                ->groupBy('member_id')
                ->get()
                ->keyBy('member_id')
            : collect();

        // Mutasi periode berjalan per member
        $periodTxs = !empty($memberIds)
            ? DB::table('credit_transactions')
                ->leftJoin('payment_methods', 'payment_methods.id', '=', 'credit_transactions.payment_method_id')
                ->where('credit_transactions.tenant_id', $tenantId)
                ->whereIn('credit_transactions.member_id', $memberIds)
                ->whereBetween('credit_transactions.created_at', [$startUtc, $endUtc])
                ->get([
                    'credit_transactions.member_id',
                    'credit_transactions.type',
                    'credit_transactions.amount',
                    'payment_methods.id as payment_method_id',
                    'payment_methods.name as payment_method_name',
                    'payment_methods.type as payment_method_type',
                ])
            : collect();

        $periodByMember = $periodTxs->groupBy('member_id');

        // Tagihan aktif (unpaid / partial) untuk perhitungan aging
        $openBills = !empty($memberIds)
            ? DB::table('member_bills')
                ->where('tenant_id', $tenantId)
                ->whereIn('member_id', $memberIds)
                ->whereIn('status', ['unpaid', 'partial'])
                ->get(['id', 'member_id', 'bill_no', 'total', 'paid', 'due_date'])
            : collect();

        $openBillsByMember = $openBills->groupBy('member_id');

        $agingTotals = [
            'current' => 0,
            'd1_30' => 0,
            'd31_60' => 0,
            'd61_90' => 0,
            'd90_plus' => 0,
            'unbilled' => 0,
        ];

        $totalCreditUsed = 0;
        $totalCreditLimit = 0;
        $totalBilledOutstanding = 0;
        $totalUnbilled = 0;
        $overdueTotal = 0;
        $overdueBillsCount = 0;
        $ledgerGrandTotal = 0;
        $mismatchCount = 0;
        $membersWithDebtCount = 0;

        $deptMap = [];
        $memberRows = [];

        foreach ($membersRaw as $m) {
            $creditUsed = (int) $m->credit_used;
            $creditLimit = (int) $m->credit_limit;
            $ledgerInfo = $ledgerByMember->get($m->id);
            $ledgerCredit = (int) ($ledgerInfo->ledger_total ?? 0);
            $diff = $creditUsed - $ledgerCredit;

            $totalCreditUsed += $creditUsed;
            $totalCreditLimit += $creditLimit;
            $ledgerGrandTotal += $ledgerCredit;
            if ($diff !== 0) {
                $mismatchCount++;
            }
            if ($creditUsed > 0) {
                $membersWithDebtCount++;
            }

            $mBills = $openBillsByMember->get($m->id) ?? collect();
            $mAging = [
                'current' => 0,
                'd1_30' => 0,
                'd31_60' => 0,
                'd61_90' => 0,
                'd90_plus' => 0,
            ];
            $mBilledOwed = 0;
            $mOverdue = 0;

            foreach ($mBills as $bill) {
                $owed = max(0, (int) $bill->total - (int) $bill->paid);
                if ($owed <= 0) {
                    continue;
                }
                $mBilledOwed += $owed;

                if (!$bill->due_date) {
                    $mAging['current'] += $owed;
                } else {
                    $due = Carbon::parse($bill->due_date, 'Asia/Jakarta')->startOfDay();
                    $daysOverdue = $today->gt($due) ? (int) $due->diffInDays($today) : 0;
                    if ($daysOverdue <= 0) {
                        $mAging['current'] += $owed;
                    } elseif ($daysOverdue <= 30) {
                        $mAging['d1_30'] += $owed;
                        $mOverdue += $owed;
                        $overdueBillsCount++;
                    } elseif ($daysOverdue <= 60) {
                        $mAging['d31_60'] += $owed;
                        $mOverdue += $owed;
                        $overdueBillsCount++;
                    } elseif ($daysOverdue <= 90) {
                        $mAging['d61_90'] += $owed;
                        $mOverdue += $owed;
                        $overdueBillsCount++;
                    } else {
                        $mAging['d90_plus'] += $owed;
                        $mOverdue += $owed;
                        $overdueBillsCount++;
                    }
                }
            }

            $mUnbilled = max(0, $creditUsed - $mBilledOwed);
            $totalBilledOutstanding += $mBilledOwed;
            $totalUnbilled += $mUnbilled;
            $overdueTotal += $mOverdue;

            $agingTotals['current'] += $mAging['current'];
            $agingTotals['d1_30'] += $mAging['d1_30'];
            $agingTotals['d31_60'] += $mAging['d31_60'];
            $agingTotals['d61_90'] += $mAging['d61_90'];
            $agingTotals['d90_plus'] += $mAging['d90_plus'];
            $agingTotals['unbilled'] += $mUnbilled;

            $deptName = $m->department_name ?: 'Umum / Tanpa Departemen';
            if ($creditUsed > 0 || $mBilledOwed > 0) {
                if (!isset($deptMap[$deptName])) {
                    $deptMap[$deptName] = [
                        'department_name' => $deptName,
                        'members_count' => 0,
                        'credit_used' => 0,
                        'billed_outstanding' => 0,
                        'unbilled' => 0,
                        'overdue_total' => 0,
                    ];
                }
                $deptMap[$deptName]['members_count']++;
                $deptMap[$deptName]['credit_used'] += $creditUsed;
                $deptMap[$deptName]['billed_outstanding'] += $mBilledOwed;
                $deptMap[$deptName]['unbilled'] += $mUnbilled;
                $deptMap[$deptName]['overdue_total'] += $mOverdue;
            }

            $mPeriodTxs = $periodByMember->get($m->id) ?? collect();
            $mHasPeriodTx = $mPeriodTxs->isNotEmpty();

            if ($creditUsed > 0 || $mBilledOwed > 0 || $mHasPeriodTx || $diff !== 0) {
                $memberRows[] = [
                    'member_id' => (int) $m->id,
                    'member_no' => $m->member_no,
                    'employee_no' => $m->employee_no,
                    'name' => $m->name,
                    'member_type_name' => $m->member_type_name ?? '-',
                    'department_name' => $deptName,
                    'status' => $m->status,
                    'credit_limit' => $creditLimit,
                    'credit_used' => $creditUsed,
                    'credit_available' => max(0, $creditLimit - $creditUsed),
                    'billed_outstanding' => $mBilledOwed,
                    'unbilled' => $mUnbilled,
                    'overdue_total' => $mOverdue,
                    'aging' => $mAging,
                    'ledger_credit_used' => $ledgerCredit,
                    'diff' => $diff,
                    'period_charge' => (int) $mPeriodTxs->where('type', 'charge')->sum('amount'),
                    'period_payment' => (int) abs((int) $mPeriodTxs->where('type', 'payment')->sum('amount')),
                    'last_tx_at' => $ledgerInfo?->last_tx_at,
                ];
            }
        }

        // Ringkasan mutasi kasbon pada periode
        $periodSummary = [
            'charges' => (int) $periodTxs->where('type', 'charge')->sum('amount'),
            'payments' => (int) abs((int) $periodTxs->where('type', 'payment')->sum('amount')),
            'refunds' => (int) abs((int) $periodTxs->where('type', 'refund')->sum('amount')),
            'reversals' => (int) abs((int) $periodTxs->where('type', 'reversal')->sum('amount')),
            'adjustments' => (int) $periodTxs->where('type', 'adjustment')->sum('amount'),
            'net_change' => (int) $periodTxs->sum('amount'),
        ];

        $paymentBreakdown = $periodTxs
            ->where('type', 'payment')
            ->groupBy(fn ($tx) => $tx->payment_method_id ?: 'unknown')
            ->map(fn ($rows) => [
                'name' => $rows->first()->payment_method_name ?? 'Lainnya',
                'type' => $rows->first()->payment_method_type ?? 'other',
                'count' => $rows->count(),
                'total_amount' => (int) abs((int) $rows->sum('amount')),
            ])
            ->sortByDesc('total_amount')
            ->values()
            ->all();

        usort($memberRows, fn ($a, $b) => $b['credit_used'] <=> $a['credit_used']);

        return [
            'period' => [
                'start_date' => $start->toDateString(),
                'end_date' => $end->toDateString(),
                'as_of_date' => $today->toDateString(),
                'scope' => 'tenant',
            ],
            'summary' => [
                'total_credit_used' => $totalCreditUsed,
                'total_credit_limit' => $totalCreditLimit,
                'utilization_pct' => $totalCreditLimit > 0 ? round(($totalCreditUsed / $totalCreditLimit) * 100, 2) : 0.0,
                'members_with_debt_count' => $membersWithDebtCount,
                'total_billed_outstanding' => $totalBilledOutstanding,
                'total_unbilled' => $totalUnbilled,
                'overdue_total' => $overdueTotal,
                'overdue_bills_count' => $overdueBillsCount,
                'ledger_total' => $ledgerGrandTotal,
                'cache_vs_ledger_diff' => $totalCreditUsed - $ledgerGrandTotal,
                'mismatch_count' => $mismatchCount,
            ],
            'aging_totals' => $agingTotals,
            'period_summary' => $periodSummary,
            'payment_breakdown' => $paymentBreakdown,
            'by_department' => collect(array_values($deptMap))->sortByDesc('credit_used')->values()->all(),
            'members' => $memberRows,
            'departments' => $this->getTenantDepartments($tenantId),
        ];
    }

    /**
     * 5. Laporan Saldo Member (Liabilitas Deposit, Arus Periode, & Rekonsiliasi Ledger)
     *    Catatan: saldo deposit bersifat lintas outlet (per tenant).
     */
    public function getMemberWallets(
        int $tenantId,
        ?string $startDate,
        ?string $endDate,
        ?int $departmentId = null,
        ?string $search = null
    ): array {
        [$start, $end, $startUtc, $endUtc] = $this->parseDateRange($startDate, $endDate);
        $cleanSearch = trim((string) $search);

        $membersRaw = DB::table('members')
            ->leftJoin('member_wallets', 'member_wallets.member_id', '=', 'members.id')
            ->leftJoin('member_types', 'member_types.id', '=', 'members.member_type_id')
            ->leftJoin('departments', 'departments.id', '=', 'members.department_id')
            ->where('members.tenant_id', $tenantId)
            ->whereNull('members.deleted_at')
            ->when($departmentId, fn ($q) => $q->where('members.department_id', $departmentId))
            ->when($cleanSearch !== '', function ($q) use ($cleanSearch) {
                $q->where(function ($sub) use ($cleanSearch) {
                    $sub->where('members.name', 'ilike', "%{$cleanSearch}%")
                        ->orWhere('members.member_no', 'ilike', "%{$cleanSearch}%")
                        ->orWhere('members.employee_no', 'ilike', "%{$cleanSearch}%");
                });
            })
            ->get([
                'members.id',
                'members.member_no',
                'members.employee_no',
                'members.name',
                'members.status',
                'members.department_id',
                'member_types.name as member_type_name',
                'departments.name as department_name',
                DB::raw('COALESCE(member_wallets.balance, 0) as balance'),
            ]);

        $memberIds = $membersRaw->pluck('id')->all();

        // Posisi ledger all-time per member
        $ledgerByMember = !empty($memberIds)
            ? DB::table('wallet_transactions')
                ->where('tenant_id', $tenantId)
                ->whereIn('member_id', $memberIds)
                ->selectRaw('member_id, COALESCE(SUM(amount), 0) as ledger_balance, MAX(created_at) as last_tx_at')
                ->groupBy('member_id')
                ->get()
                ->keyBy('member_id')
            : collect();

        // Saldo awal periode (sebelum startUtc)
        $openingBalance = !empty($memberIds)
            ? (int) DB::table('wallet_transactions')
                ->where('tenant_id', $tenantId)
                ->whereIn('member_id', $memberIds)
                ->where('created_at', '<', $startUtc)
                ->sum('amount')
            : 0;

        // Mutasi periode berjalan
        $periodTxs = !empty($memberIds)
            ? DB::table('wallet_transactions')
                ->leftJoin('payment_methods', 'payment_methods.id', '=', 'wallet_transactions.payment_method_id')
                ->where('wallet_transactions.tenant_id', $tenantId)
                ->whereIn('wallet_transactions.member_id', $memberIds)
                ->whereBetween('wallet_transactions.created_at', [$startUtc, $endUtc])
                ->get([
                    'wallet_transactions.member_id',
                    'wallet_transactions.type',
                    'wallet_transactions.amount',
                    'payment_methods.id as payment_method_id',
                    'payment_methods.name as payment_method_name',
                    'payment_methods.type as payment_method_type',
                ])
            : collect();

        $periodByMember = $periodTxs->groupBy('member_id');

        $topupRows = $periodTxs->where('type', 'topup');
        $topupTotal = (int) $topupRows->sum('amount');
        $topupCash = (int) $topupRows->where('payment_method_type', 'cash')->sum('amount');
        $topupNonCash = $topupTotal - $topupCash;

        $posPaymentTotal = (int) abs((int) $periodTxs->where('type', 'payment')->sum('amount'));
        $creditPaymentTotal = (int) abs((int) $periodTxs->where('type', 'credit_payment')->sum('amount'));
        $refundTotal = (int) $periodTxs->where('type', 'refund')->sum('amount');
        $reversalTotal = (int) $periodTxs->where('type', 'reversal')->sum('amount');
        $adjustmentNet = (int) $periodTxs->where('type', 'adjustment')->sum('amount');
        $periodNetChange = (int) $periodTxs->sum('amount');
        $closingBalanceLedger = $openingBalance + $periodNetChange;

        $topupByMethod = $topupRows
            ->groupBy(fn ($tx) => $tx->payment_method_id ?: 'unknown')
            ->map(fn ($rows) => [
                'name' => $rows->first()->payment_method_name ?? 'Lainnya',
                'type' => $rows->first()->payment_method_type ?? 'other',
                'count' => $rows->count(),
                'total_amount' => (int) $rows->sum('amount'),
            ])
            ->sortByDesc('total_amount')
            ->values()
            ->all();

        $totalLiability = 0;
        $ledgerTotal = 0;
        $mismatchCount = 0;
        $membersWithBalanceCount = 0;
        $deptMap = [];
        $memberRows = [];

        foreach ($membersRaw as $m) {
            $balance = (int) $m->balance;
            $ledgerInfo = $ledgerByMember->get($m->id);
            $ledgerBalance = (int) ($ledgerInfo->ledger_balance ?? 0);
            $diff = $balance - $ledgerBalance;

            $totalLiability += $balance;
            $ledgerTotal += $ledgerBalance;
            if ($diff !== 0) {
                $mismatchCount++;
            }
            if ($balance > 0) {
                $membersWithBalanceCount++;
            }

            $mPeriodTxs = $periodByMember->get($m->id) ?? collect();
            $mTopup = (int) $mPeriodTxs->where('type', 'topup')->sum('amount');
            $mPosPay = (int) abs((int) $mPeriodTxs->where('type', 'payment')->sum('amount'));
            $mCreditPay = (int) abs((int) $mPeriodTxs->where('type', 'credit_payment')->sum('amount'));
            $mRefund = (int) $mPeriodTxs->where('type', 'refund')->sum('amount');
            $mReversal = (int) $mPeriodTxs->where('type', 'reversal')->sum('amount');

            $deptName = $m->department_name ?: 'Umum / Tanpa Departemen';
            if ($balance > 0 || $mTopup > 0 || $mPosPay > 0 || $mCreditPay > 0) {
                if (!isset($deptMap[$deptName])) {
                    $deptMap[$deptName] = [
                        'department_name' => $deptName,
                        'members_count' => 0,
                        'balance' => 0,
                        'period_topup' => 0,
                        'period_spent' => 0,
                    ];
                }
                $deptMap[$deptName]['members_count']++;
                $deptMap[$deptName]['balance'] += $balance;
                $deptMap[$deptName]['period_topup'] += $mTopup;
                $deptMap[$deptName]['period_spent'] += ($mPosPay + $mCreditPay);
            }

            if ($balance > 0 || $mPeriodTxs->isNotEmpty() || $diff !== 0) {
                $memberRows[] = [
                    'member_id' => (int) $m->id,
                    'member_no' => $m->member_no,
                    'employee_no' => $m->employee_no,
                    'name' => $m->name,
                    'member_type_name' => $m->member_type_name ?? '-',
                    'department_name' => $deptName,
                    'status' => $m->status,
                    'balance' => $balance,
                    'ledger_balance' => $ledgerBalance,
                    'diff' => $diff,
                    'period_topup' => $mTopup,
                    'period_payment' => $mPosPay,
                    'period_credit_payment' => $mCreditPay,
                    'period_refund' => $mRefund,
                    'period_reversal' => $mReversal,
                    'last_tx_at' => $ledgerInfo?->last_tx_at,
                ];
            }
        }

        usort($memberRows, fn ($a, $b) => $b['balance'] <=> $a['balance']);

        return [
            'period' => [
                'start_date' => $start->toDateString(),
                'end_date' => $end->toDateString(),
                'scope' => 'tenant',
            ],
            'summary' => [
                'total_liability_balance' => $totalLiability,
                'members_with_balance_count' => $membersWithBalanceCount,
                'total_members_count' => $membersRaw->count(),
                'opening_balance' => $openingBalance,
                'topup_total' => $topupTotal,
                'topup_cash' => $topupCash,
                'topup_non_cash' => $topupNonCash,
                'pos_payment_total' => $posPaymentTotal,
                'credit_payment_total' => $creditPaymentTotal,
                'refund_total' => $refundTotal,
                'reversal_total' => $reversalTotal,
                'adjustment_net' => $adjustmentNet,
                'period_net_change' => $periodNetChange,
                'closing_balance_ledger' => $closingBalanceLedger,
                'ledger_balance_total' => $ledgerTotal,
                'cache_vs_ledger_diff' => $totalLiability - $ledgerTotal,
                'mismatch_count' => $mismatchCount,
            ],
            'topup_by_method' => $topupByMethod,
            'by_department' => collect(array_values($deptMap))->sortByDesc('balance')->values()->all(),
            'members' => $memberRows,
            'departments' => $this->getTenantDepartments($tenantId),
        ];
    }
}