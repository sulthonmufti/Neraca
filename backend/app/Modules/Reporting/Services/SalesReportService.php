<?php

namespace App\Modules\Reporting\Services;

use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class SalesReportService
{
    protected function parseDateRange(?string $startDate, ?string $endDate): array
    {
        $start = $startDate
            ? Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay()
            : Carbon::now('Asia/Jakarta')->startOfDay();

        $end = $endDate
            ? Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay()
            : Carbon::now('Asia/Jakarta')->endOfDay();

        return [$start, $end];
    }

    //Ringkasan Laporan Penjualan & Harian (Summary + Daily Breakdown)
    public function getSummary(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate): array
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        //Agregat Header Sales (Completed)
        $salesQuery = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId));

        $salesStats = (clone $salesQuery)
            ->selectRaw('
                COUNT(id) as transactions_count,
                COALESCE(SUM(subtotal), 0) as gross_sales,
                COALESCE(SUM(discount_total), 0) as discount_total,
                COALESCE(SUM(tax_total), 0) as tax_total,
                COALESCE(SUM(service_total), 0) as service_total,
                COALESCE(SUM(rounding), 0) as rounding_total,
                COALESCE(SUM(grand_total), 0) as grand_total
            ')
            ->first();

        //Hitung Total HPP (COGS) dari snapshot saat transaksi
        $cogsTotal = (int) DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('COALESCE(SUM(ROUND(sale_items.qty * sale_items.cost_snapshot)), 0) as total_cogs')
            ->value('total_cogs');

        //Hitung Total Retur pada periode tersebut
        $returnsTotal = (int) DB::table('sale_returns')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sale_returns.created_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->sum('sale_returns.refund_total');

        //Hitung jumlah transaksi yang di-void pada periode tersebut
        $voidedCount = (int) DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'voided')
            ->whereBetween('sold_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->count();

        $grossSales = (int) ($salesStats->gross_sales ?? 0);
        $discountTotal = (int) ($salesStats->discount_total ?? 0);
        $netSales = $grossSales - $discountTotal - $returnsTotal;
        $grossProfit = $netSales - $cogsTotal;

        //Rincian Per Hari (Daily Breakdown)
        $dailyBreakdown = (clone $salesQuery)
            ->selectRaw("
                DATE(sold_at AT TIME ZONE 'Asia/Jakarta') as sale_date,
                COUNT(id) as transactions_count,
                COALESCE(SUM(subtotal), 0) as gross_sales,
                COALESCE(SUM(discount_total), 0) as discount_total,
                COALESCE(SUM(tax_total), 0) as tax_total,
                COALESCE(SUM(grand_total), 0) as grand_total
            ")
            ->groupByRaw("DATE(sold_at AT TIME ZONE 'Asia/Jakarta')")
            ->orderByDesc('sale_date')
            ->get();

        return [
            'period' => [
                'start_date' => $start->toDateString(),
                'end_date' => $end->toDateString(),
                'outlet_id' => $outletId,
            ],
            'summary' => [
                'transactions_count' => (int) ($salesStats->transactions_count ?? 0),
                'voided_count' => $voidedCount,
                'gross_sales' => $grossSales,
                'discount_total' => $discountTotal,
                'returns_total' => $returnsTotal,
                'net_sales' => $netSales,
                'tax_total' => (int) ($salesStats->tax_total ?? 0),
                'service_total' => (int) ($salesStats->service_total ?? 0),
                'rounding_total' => (int) ($salesStats->rounding_total ?? 0),
                'grand_total_collected' => (int) ($salesStats->grand_total ?? 0),
                'cogs_total' => $cogsTotal,
                'gross_profit' => $grossProfit,
            ],
            'daily_breakdown' => $dailyBreakdown,
        ];
    }

    //Laporan Penjualan per Produk / Varian
    public function getByProduct(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate)
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        return DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                sale_items.variant_id,
                sale_items.sku_snapshot as sku,
                sale_items.name_snapshot as product_name,
                COUNT(DISTINCT sales.id) as transactions_count,
                SUM(sale_items.qty) as total_qty_sold,
                SUM(sale_items.line_total) as total_revenue,
                SUM(ROUND(sale_items.qty * sale_items.cost_snapshot)) as total_cogs,
                SUM(sale_items.line_total - ROUND(sale_items.qty * sale_items.cost_snapshot)) as gross_profit
            ')
            ->groupBy('sale_items.variant_id', 'sale_items.sku_snapshot', 'sale_items.name_snapshot')
            ->orderByDesc('total_revenue')
            ->get();
    }

    //Laporan Penjualan per Metode Pembayaran
    public function getByPaymentMethod(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate)
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        return DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->join('payment_methods', 'payment_methods.id', '=', 'sale_payments.payment_method_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->where('sale_payments.status', 'paid')
            ->whereBetween('sales.sold_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                payment_methods.id as payment_method_id,
                payment_methods.code,
                payment_methods.name,
                payment_methods.type,
                COUNT(DISTINCT sales.id) as transactions_count,
                SUM(sale_payments.amount) as total_received,
                SUM(CASE WHEN payment_methods.type = \'cash\' THEN (sale_payments.amount - sales.change_total) ELSE sale_payments.amount END) as net_amount
            ')
            ->groupBy('payment_methods.id', 'payment_methods.code', 'payment_methods.name', 'payment_methods.type')
            ->orderByDesc('net_amount')
            ->get();
    }

    //Laporan Penjualan per Kasir
    public function getByCashier(int $tenantId, ?int $outletId, ?string $startDate, ?string $endDate)
    {
        [$start, $end] = $this->parseDateRange($startDate, $endDate);

        return DB::table('sales')
            ->join('users', 'users.id', '=', 'sales.cashier_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$start, $end])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                users.id as cashier_id,
                users.name as cashier_name,
                users.email as cashier_email,
                COUNT(sales.id) as transactions_count,
                SUM(sales.subtotal) as gross_sales,
                SUM(sales.discount_total) as discount_total,
                SUM(sales.grand_total) as grand_total
            ')
            ->groupBy('users.id', 'users.name', 'users.email')
            ->orderByDesc('grand_total')
            ->get();
    }

    public function getMonthlyTargetSetting(int $tenantId, ?int $outletId): array
    {
        $row = DB::table('settings')
            ->where('tenant_id', $tenantId)
            ->where('key', 'monthly_sales_target')
            ->where(function ($q) use ($outletId) {
                if ($outletId) {
                    $q->where('outlet_id', $outletId)->orWhereNull('outlet_id');
                } else {
                    $q->whereNull('outlet_id');
                }
            })
            ->orderByRaw('CASE WHEN outlet_id IS NOT NULL THEN 0 ELSE 1 END')
            ->first();

        if (!$row) {
            return ['mode' => 'auto', 'amount' => null];
        }

        $val = json_decode($row->value, true);
        if (!is_array($val)) {
            return ['mode' => 'auto', 'amount' => null];
        }

        $mode = ($val['mode'] ?? 'auto') === 'manual' ? 'manual' : 'auto';
        $amount = isset($val['amount']) && (int) $val['amount'] > 0 ? (int) $val['amount'] : null;

        if ($mode === 'manual' && !$amount) {
            $mode = 'auto';
        }

        return ['mode' => $mode, 'amount' => $amount];
    }

    public function setMonthlyTargetSetting(int $tenantId, ?int $outletId, string $mode, ?int $amount): array
    {
        $cleanMode = ($mode === 'manual' && $amount && $amount > 0) ? 'manual' : 'auto';
        $payload = json_encode([
            'mode' => $cleanMode,
            'amount' => $cleanMode === 'manual' ? (int) $amount : null,
        ]);

        $existing = DB::table('settings')
            ->where('tenant_id', $tenantId)
            ->where('key', 'monthly_sales_target')
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId), fn($q) => $q->whereNull('outlet_id'))
            ->first();

        $now = Carbon::now('Asia/Jakarta');

        if ($existing) {
            DB::table('settings')
                ->where('id', $existing->id)
                ->update([
                    'value' => $payload,
                    'updated_at' => $now,
                ]);
        } else {
            DB::table('settings')->insert([
                'tenant_id' => $tenantId,
                'outlet_id' => $outletId,
                'key' => 'monthly_sales_target',
                'value' => $payload,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        return [
            'mode' => $cleanMode,
            'amount' => $cleanMode === 'manual' ? (int) $amount : null,
        ];
    }

    // Ringkasan Lengkap untuk Halaman Dashboard (OverviewPage)
    public function getOverview(int $tenantId, ?int $outletId, ?int $year = null): array
    {
        $now = Carbon::now('Asia/Jakarta');
        $targetYear = $year ?: $now->year;

        $yearStart = Carbon::create($targetYear, 1, 1, 0, 0, 0, 'Asia/Jakarta')->startOfDay();
        $yearEnd = Carbon::create($targetYear, 12, 31, 23, 59, 59, 'Asia/Jakarta')->endOfDay();

        $thisMonthStart = $now->copy()->startOfMonth();
        $thisMonthEnd = $now->copy()->endOfMonth();
        $lastMonthStart = $now->copy()->subMonthNoOverflow()->startOfMonth();
        $lastMonthEnd = $now->copy()->subMonthNoOverflow()->endOfMonth();

        // 1. Sales Analytics (12 Bulan pada Tahun Terpilih) + Target Hybrid
        $monthlyRaw = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$yearStart, $yearEnd])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw("
                EXTRACT(MONTH FROM (sold_at AT TIME ZONE 'Asia/Jakarta'))::int as month_num,
                COUNT(id) as transactions_count,
                COALESCE(SUM(grand_total), 0) as revenue
            ")
            ->groupByRaw("EXTRACT(MONTH FROM (sold_at AT TIME ZONE 'Asia/Jakarta'))")
            ->get()
            ->keyBy('month_num');

        // Hitung Benchmark Historis (Rata-rata omzet per bulan yang ada transaksi + 10%)
        $historicalMonths = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw("
                TO_CHAR(sold_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') as ym,
                COALESCE(SUM(grand_total), 0) as month_rev
            ")
            ->groupByRaw("TO_CHAR(sold_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')")
            ->get();

        $avgHistorical = (int) round($historicalMonths->avg('month_rev') ?? 0);
        // Bulatkan ke kelipatan Rp 50.000 terdekat, fallback Rp 10.000.000 jika belum ada histori
        $benchmarkTarget = $avgHistorical > 0
            ? (int) (ceil(($avgHistorical * 1.1) / 50000) * 50000)
            : 10000000;

        $targetSetting = $this->getMonthlyTargetSetting($tenantId, $outletId);
        $targetMode = $targetSetting['mode'];
        $effectiveTarget = ($targetMode === 'manual' && $targetSetting['amount'])
            ? (int) $targetSetting['amount']
            : $benchmarkTarget;

        $monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        $maxMonthlyRev = (int) ($monthlyRaw->max('revenue') ?? 0);
        $chartScaleMax = max($maxMonthlyRev, $effectiveTarget, 1);

        $monthlyAnalytics = [];
        foreach ($monthNames as $idx => $label) {
            $mNum = $idx + 1;
            $row = $monthlyRaw->get($mNum);
            $rev = (int) ($row->revenue ?? 0);
            $txCount = (int) ($row->transactions_count ?? 0);

            $achievementPct = $effectiveTarget > 0
                ? (int) round(($rev / $effectiveTarget) * 100)
                : 0;

            // Tinggi bar proporsional terhadap skala tertinggi (Omzet vs Target)
            $solidHeight = $rev > 0
                ? max(10, min(88, (int) round(($rev / $chartScaleMax) * 82)))
                : 4;
            $targetHeight = max(20, min(88, (int) round(($effectiveTarget / $chartScaleMax) * 82)));

            // Striped (bar atas) menunjukkan sisa jarak ke target; jika melampaui target tetap tampil tipis sebagai aksen visual
            $stripedHeight = $targetHeight > $solidHeight
                ? max(8, $targetHeight - $solidHeight)
                : 8;

            $monthlyAnalytics[] = [
                'month_num' => $mNum,
                'month' => $label,
                'revenue' => $rev,
                'target' => $effectiveTarget,
                'achievement_pct' => $achievementPct,
                'transactions_count' => $txCount,
                'solid' => $solidHeight,
                'striped' => $stripedHeight,
                'active' => ($targetYear === $now->year && $mNum === $now->month),
            ];
        }

        // 2. Metode Bayar (Bulan Ini, fallback Tahun Ini jika bulan ini belum ada transaksi)
        $paymentRows = $this->getByPaymentMethod(
            $tenantId,
            $outletId,
            $thisMonthStart->toDateString(),
            $thisMonthEnd->toDateString()
        );

        if ($paymentRows->isEmpty()) {
            $paymentRows = $this->getByPaymentMethod(
                $tenantId,
                $outletId,
                $yearStart->toDateString(),
                $yearEnd->toDateString()
            );
        }

        $totalPaymentNet = (int) $paymentRows->sum('net_amount');
        $paymentShare = $paymentRows->map(function ($row) use ($totalPaymentNet) {
            $net = (int) $row->net_amount;
            return [
                'payment_method_id' => $row->payment_method_id,
                'code' => $row->code,
                'name' => $row->name,
                'type' => $row->type,
                'transactions_count' => (int) $row->transactions_count,
                'net_amount' => $net,
                'percentage' => $totalPaymentNet > 0 ? (int) round(($net / $totalPaymentNet) * 100) : 0,
            ];
        })->values();

        // 3. Aktivitas Terakhir (Gabungan Transaksi Sales & Retur Terbaru)
        $recentSales = DB::table('sales')
            ->leftJoin('users', 'users.id', '=', 'sales.cashier_id')
            ->leftJoin('members', 'members.id', '=', 'sales.member_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereIn('sales.status', ['completed', 'voided'])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->orderByDesc('sales.sold_at')
            ->limit(5)
            ->get([
                'sales.id',
                'sales.receipt_no',
                'sales.status',
                'sales.grand_total',
                'sales.sold_at',
                'users.name as cashier_name',
                'members.name as member_name',
            ])
            ->map(function ($s) {
                $actor = $s->member_name ?: ($s->cashier_name ?: 'Kasir Utama');
                return [
                    'name' => $actor,
                    'status' => $s->status === 'voided' ? 'Void' : 'Paid',
                    'code' => '#' . $s->receipt_no,
                    'amount' => (int) $s->grand_total,
                    'initials' => $this->makeInitials($actor),
                    'timestamp' => Carbon::parse($s->sold_at)->timestamp,
                ];
            });

        $recentReturns = DB::table('sale_returns')
            ->join('sales', 'sales.id', '=', 'sale_returns.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->orderByDesc('sale_returns.created_at')
            ->limit(5)
            ->get([
                'sale_returns.id',
                'sale_returns.return_no',
                'sale_returns.refund_total',
                'sale_returns.created_at',
            ])
            ->map(function ($r) {
                return [
                    'name' => 'Retur Barang',
                    'status' => 'Refund',
                    'code' => '#' . $r->return_no,
                    'amount' => (int) $r->refund_total,
                    'initials' => 'RB',
                    'timestamp' => Carbon::parse($r->created_at)->timestamp,
                ];
            });

        $lastActivities = $recentSales
            ->concat($recentReturns)
            ->sortByDesc('timestamp')
            ->take(4)
            ->values();

        // 4. Penjualan Produk Terlaris (Top 5) + Stok & Harga Saat Ini
        $topProductsRaw = DB::table('sale_items')
            ->join('sales', 'sales.id', '=', 'sale_items.sale_id')
            ->leftJoin('product_variants', 'product_variants.id', '=', 'sale_items.variant_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', 'completed')
            ->whereBetween('sales.sold_at', [$yearStart, $yearEnd])
            ->when($outletId, fn($q) => $q->where('sales.outlet_id', $outletId))
            ->selectRaw('
                sale_items.variant_id,
                sale_items.name_snapshot as name,
                COALESCE(MAX(product_variants.sell_price), MAX(sale_items.unit_price), 0) as price,
                SUM(sale_items.qty) as sold,
                SUM(sale_items.discount_amount) as discount_amount,
                SUM(ROUND(sale_items.qty * sale_items.unit_price)) as gross_amount
            ')
            ->groupBy('sale_items.variant_id', 'sale_items.name_snapshot')
            ->orderByDesc('sold')
            ->limit(5)
            ->get();

        $variantIds = $topProductsRaw->pluck('variant_id')->filter()->unique()->all();
        $stocksByVariant = DB::table('stock_levels')
            ->whereIn('variant_id', $variantIds)
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw('variant_id, COALESCE(SUM(qty), 0) as total_stock')
            ->groupBy('variant_id')
            ->pluck('total_stock', 'variant_id');

        $topProducts = $topProductsRaw->map(function ($p) use ($stocksByVariant) {
            $gross = (int) $p->gross_amount;
            $disc = (int) $p->discount_amount;
            $discPct = $gross > 0 ? round(($disc / $gross) * 100, 1) : 0;

            return [
                'variant_id' => $p->variant_id,
                'name' => $p->name,
                'stock' => (float) ($stocksByVariant[$p->variant_id] ?? 0),
                'price' => (int) $p->price,
                'discount_percent' => $discPct,
                'sold' => (float) $p->sold,
            ];
        })->values();

        // 5. KPI Bulan Ini vs Bulan Lalu (Omzet, Transaksi, Member)
        $thisMonthStats = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$thisMonthStart, $thisMonthEnd])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw('
                COUNT(id) as tx_count,
                COALESCE(SUM(grand_total), 0) as revenue,
                COUNT(CASE WHEN member_id IS NOT NULL THEN 1 END) as member_tx_count,
                COUNT(CASE WHEN member_id IS NULL THEN 1 END) as general_tx_count,
                COALESCE(SUM(CASE WHEN member_id IS NOT NULL THEN grand_total ELSE 0 END), 0) as member_revenue,
                COALESCE(SUM(CASE WHEN member_id IS NULL THEN grand_total ELSE 0 END), 0) as general_revenue
            ')
            ->first();

        $lastMonthStats = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$lastMonthStart, $lastMonthEnd])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw('
                COUNT(id) as tx_count,
                COALESCE(SUM(grand_total), 0) as revenue,
                COUNT(CASE WHEN member_id IS NOT NULL THEN 1 END) as member_tx_count
            ')
            ->first();

        $thisMonthRev = (int) ($thisMonthStats->revenue ?? 0);
        $lastMonthRev = (int) ($lastMonthStats->revenue ?? 0);
        $thisMonthTx = (int) ($thisMonthStats->tx_count ?? 0);
        $lastMonthTx = (int) ($lastMonthStats->tx_count ?? 0);

        $revGrowthPct = $lastMonthRev > 0
            ? (int) round((($thisMonthRev - $lastMonthRev) / $lastMonthRev) * 100)
            : ($thisMonthRev > 0 ? 100 : 0);

        $txGrowthPct = $lastMonthTx > 0
            ? (int) round((($thisMonthTx - $lastMonthTx) / $lastMonthTx) * 100)
            : ($thisMonthTx > 0 ? 100 : 0);

        $totalMembers = (int) DB::table('members')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->count();

        $membersBeforeThisMonth = (int) DB::table('members')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->where('created_at', '<', $thisMonthStart)
            ->count();

        $memberGrowthPct = $membersBeforeThisMonth > 0
            ? (int) round((($totalMembers - $membersBeforeThisMonth) / $membersBeforeThisMonth) * 100)
            : ($totalMembers > 0 ? 100 : 0);

        $memberTxCount = (int) ($thisMonthStats->member_tx_count ?? 0);
        $generalTxCount = (int) ($thisMonthStats->general_tx_count ?? 0);
        $memberRev = (int) ($thisMonthStats->member_revenue ?? 0);
        $generalRev = (int) ($thisMonthStats->general_revenue ?? 0);

        // Data rasio sepanjang tahun terpilih (untuk opsi switch di menu titik tiga)
        $yearRatio = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$yearStart, $yearEnd])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw('
                COUNT(CASE WHEN member_id IS NOT NULL THEN 1 END) as member_tx_count,
                COUNT(CASE WHEN member_id IS NULL THEN 1 END) as general_tx_count,
                COALESCE(SUM(CASE WHEN member_id IS NOT NULL THEN grand_total ELSE 0 END), 0) as member_revenue,
                COALESCE(SUM(CASE WHEN member_id IS NULL THEN grand_total ELSE 0 END), 0) as general_revenue
            ')
            ->first();

        $yearMemberTx = (int) ($yearRatio->member_tx_count ?? 0);
        $yearGeneralTx = (int) ($yearRatio->general_tx_count ?? 0);
        $yearMemberRev = (int) ($yearRatio->member_revenue ?? 0);
        $yearGeneralRev = (int) ($yearRatio->general_revenue ?? 0);

        if ($thisMonthTx === 0) {
            $memberTxCount = $yearMemberTx;
            $generalTxCount = $yearGeneralTx;
            $memberRev = $yearMemberRev;
            $generalRev = $yearGeneralRev;
        }

        $totalRatioTx = $memberTxCount + $generalTxCount;
        $memberSharePct = $totalRatioTx > 0 ? (int) round(($memberTxCount / $totalRatioTx) * 100) : 0;
        $generalSharePct = $totalRatioTx > 0 ? (100 - $memberSharePct) : 100;

        $totalYearRatioTx = $yearMemberTx + $yearGeneralTx;
        $yearMemberSharePct = $totalYearRatioTx > 0 ? (int) round(($yearMemberTx / $totalYearRatioTx) * 100) : 0;
        $yearGeneralSharePct = $totalYearRatioTx > 0 ? (100 - $yearMemberSharePct) : 100;

        // Mini Bar 7 Hari Terakhir (Omzet + Jumlah Transaksi per hari)
        $sevenDaysStart = $now->copy()->subDays(6)->startOfDay();
        $sevenDaysRaw = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'completed')
            ->whereBetween('sold_at', [$sevenDaysStart, $now->copy()->endOfDay()])
            ->when($outletId, fn($q) => $q->where('outlet_id', $outletId))
            ->selectRaw("
                DATE(sold_at AT TIME ZONE 'Asia/Jakarta') as sale_date,
                COUNT(id) as tx_count,
                COALESCE(SUM(grand_total), 0) as revenue
            ")
            ->groupByRaw("DATE(sold_at AT TIME ZONE 'Asia/Jakarta')")
            ->get()
            ->keyBy('sale_date');

        $max7DayRev = (int) ($sevenDaysRaw->max('revenue') ?? 0);
        $last7Days = [];
        for ($i = 6; $i >= 0; $i--) {
            $d = $now->copy()->subDays($i);
            $dStr = $d->toDateString();
            $dayRow = $sevenDaysRaw->get($dStr);
            $rev = (int) ($dayRow->revenue ?? 0);
            $txCnt = (int) ($dayRow->tx_count ?? 0);
            $height = $max7DayRev > 0
                ? ($rev > 0 ? max(22, (int) round(($rev / $max7DayRev) * 100)) : 12)
                : 25;

            $last7Days[] = [
                'date' => $dStr,
                'label' => $d->format('d M'),
                'revenue' => $rev,
                'transactions_count' => $txCnt,
                'height' => $height,
                'is_peak' => ($max7DayRev > 0 && $rev === $max7DayRev),
            ];
        }

        $shortMonth = $monthNames[$now->month - 1];
        $dateTicks = [
            "1 {$shortMonth}",
            "8 {$shortMonth}",
            "16 {$shortMonth}",
            "25 {$shortMonth}",
        ];

        return [
            'year' => $targetYear,
            'target_config' => [
                'mode' => $targetMode,
                'effective_target' => $effectiveTarget,
                'manual_target' => $targetSetting['amount'],
                'benchmark_target' => $benchmarkTarget,
            ],
            'monthly_analytics' => $monthlyAnalytics,
            'payment_share' => $paymentShare,
            'last_activities' => $lastActivities,
            'top_products' => $topProducts,
            'cards' => [
                'members' => [
                    'total_members' => $totalMembers,
                    'growth_pct' => $memberGrowthPct,
                    'last_month_member_tx' => (int) ($lastMonthStats->member_tx_count ?? 0),
                    'this_month_member_tx' => $memberTxCount,
                    'this_month_general_tx' => $generalTxCount,
                    'this_month_member_rev' => $memberRev,
                    'this_month_general_rev' => $generalRev,
                    'member_share_pct' => $memberSharePct,
                    'general_share_pct' => $generalSharePct,
                    'year_member_tx' => $yearMemberTx,
                    'year_general_tx' => $yearGeneralTx,
                    'year_member_rev' => $yearMemberRev,
                    'year_general_rev' => $yearGeneralRev,
                    'year_member_share_pct' => $yearMemberSharePct,
                    'year_general_share_pct' => $yearGeneralSharePct,
                ],
                'revenue' => [
                    'this_month' => $thisMonthRev,
                    'last_month' => $lastMonthRev,
                    'growth_pct' => $revGrowthPct,
                    'last_7_days' => $last7Days,
                ],
                'transactions' => [
                    'this_month' => $thisMonthTx,
                    'last_month' => $lastMonthTx,
                    'growth_pct' => $txGrowthPct,
                    'date_ticks' => $dateTicks,
                ],
            ],
        ];
    }

    protected function makeInitials(string $name): string
    {
        $words = preg_split('/\s+/', trim($name)) ?: [];
        if (count($words) >= 2) {
            return strtoupper(substr($words[0], 0, 1) . substr($words[1], 0, 1));
        }
        return strtoupper(substr($name, 0, 2) ?: 'KP');
    }
}
