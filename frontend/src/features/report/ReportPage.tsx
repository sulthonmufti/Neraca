import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Calendar,
  CreditCard,
  Loader2,
  Package,
  Receipt,
  TrendingUp,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

interface SummaryResponse {
  period: {
    start_date: string;
    end_date: string;
    outlet_id: number | null;
  };
  summary: {
    transactions_count: number;
    voided_count: number;
    gross_sales: number;
    discount_total: number;
    returns_total: number;
    net_sales: number;
    tax_total: number;
    service_total: number;
    rounding_total: number;
    grand_total_collected: number;
    cogs_total: number;
    gross_profit: number;
  };
  daily_breakdown: {
    sale_date: string;
    transactions_count: number;
    gross_sales: number;
    discount_total: number;
    tax_total: number;
    grand_total: number;
  }[];
}

interface ProductReportRow {
  variant_id: number;
  sku: string;
  product_name: string;
  transactions_count: number;
  total_qty_sold: number;
  total_revenue: number;
  total_cogs: number;
  gross_profit: number;
}

interface PaymentReportRow {
  payment_method_id: number;
  code: string;
  name: string;
  type: string;
  transactions_count: number;
  total_received: number;
  net_amount: number;
}

interface CashierReportRow {
  cashier_id: number;
  cashier_name: string;
  cashier_email: string;
  transactions_count: number;
  gross_sales: number;
  discount_total: number;
  grand_total: number;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const toDateInput = (d: Date) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

type SortConfig = { key: string; dir: 'asc' | 'desc' } | null;

function sortRows<T extends Record<string, any>>(rows: T[], config: SortConfig): T[] {
  if (!config) return rows;
  const { key, dir } = config;

  return [...rows].sort((a, b) => {
    const valA = a[key] ?? '';
    const valB = b[key] ?? '';

    const numA = Number(valA);
    const numB = Number(valB);
    const isNumeric = valA !== '' && valB !== '' && !Number.isNaN(numA) && !Number.isNaN(numB);

    const cmp = isNumeric
      ? numA - numB
      : String(valA).localeCompare(String(valB), 'id-ID', { numeric: true });

    return dir === 'asc' ? cmp : -cmp;
  });
}

function SortableTh({
  label,
  sortKey,
  sortConfig,
  onSort,
  align = 'left',
}: {
  label: string;
  sortKey: string;
  sortConfig: SortConfig;
  onSort: (key: string) => void;
  align?: 'left' | 'right';
}) {
  const isActive = sortConfig?.key === sortKey;

  return (
    <th
      onClick={() => onSort(sortKey)}
      className={`py-3 px-3 cursor-pointer select-none hover:text-[#1c1c1e] transition ${
        align === 'right' ? 'text-right' : 'text-left'
      }`}
    >
      <div
        className={`inline-flex items-center gap-1 ${
          align === 'right' ? 'justify-end' : 'justify-start'
        }`}
      >
        <span>{label}</span>
        {isActive ? (
          sortConfig.dir === 'asc' ? (
            <ArrowUp className="w-3 h-3 text-[#7c6fd6]" />
          ) : (
            <ArrowDown className="w-3 h-3 text-[#7c6fd6]" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-35" />
        )}
      </div>
    </th>
  );
}

export function ReportPage() {
  const outletId = useAuthStore((s) => s.outletId);
  const today = toDateInput(new Date());

  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [activeTab, setActiveTab] = useState<'daily' | 'product' | 'payment' | 'cashier'>('daily');
  const [sortConfig, setSortConfig] = useState<SortConfig>(null);

  const handleTabChange = (tab: 'daily' | 'product' | 'payment' | 'cashier') => {
    setActiveTab(tab);
    setSortConfig(null); // reset urutan saat pindah tab
  };

  const handleSort = (key: string) => {
    setSortConfig((prev) => {
      if (prev?.key === key) {
        return { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      }
      return { key, dir: 'desc' }; // klik pertama langsung urut terbesar/terbanyak
    });
  };

  const setPresetRange = (daysBack: number | 'month') => {
    const now = new Date();
    const end = toDateInput(now);
    if (daysBack === 'month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(toDateInput(start));
      setEndDate(end);
    } else {
      const start = new Date(now);
      start.setDate(now.getDate() - daysBack);
      setStartDate(toDateInput(start));
      setEndDate(end);
    }
  };

  const queryParams = {
    outlet_id: outletId,
    start_date: startDate,
    end_date: endDate,
  };

  // 1. Queries
  const { data: summaryData, isLoading: loadingSummary } = useQuery<SummaryResponse>({
    queryKey: ['report-summary', queryParams],
    queryFn: async () => {
      const res = await api.get('/reports/sales/summary', { params: queryParams });
      return res.data?.data;
    },
  });

  const { data: productRows = [], isLoading: loadingProduct } = useQuery<ProductReportRow[]>({
    queryKey: ['report-by-product', queryParams],
    enabled: activeTab === 'product',
    queryFn: async () => {
      const res = await api.get('/reports/sales/by-product', { params: queryParams });
      return res.data?.data ?? [];
    },
  });

  const { data: paymentRows = [], isLoading: loadingPayment } = useQuery<PaymentReportRow[]>({
    queryKey: ['report-by-payment', queryParams],
    enabled: activeTab === 'payment',
    queryFn: async () => {
      const res = await api.get('/reports/sales/by-payment-method', { params: queryParams });
      return res.data?.data ?? [];
    },
  });

  const { data: cashierRows = [], isLoading: loadingCashier } = useQuery<CashierReportRow[]>({
    queryKey: ['report-by-cashier', queryParams],
    enabled: activeTab === 'cashier',
    queryFn: async () => {
      const res = await api.get('/reports/sales/by-cashier', { params: queryParams });
      return res.data?.data ?? [];
    },
  });

  const summary = summaryData?.summary;
  const dailyRows = summaryData?.daily_breakdown ?? [];
  const sortedDaily = useMemo(() => sortRows(dailyRows, sortConfig), [dailyRows, sortConfig]);
  const sortedProducts = useMemo(() => sortRows(productRows, sortConfig), [productRows, sortConfig]);
  const sortedPayments = useMemo(() => sortRows(paymentRows, sortConfig), [paymentRows, sortConfig]);
  const sortedCashiers = useMemo(() => sortRows(cashierRows, sortConfig), [cashierRows, sortConfig]);
  const marginPercent =
    summary && summary.net_sales > 0
      ? ((summary.gross_profit / summary.net_sales) * 100).toFixed(1)
      : '0.0';

  return (
    <div className="space-y-5 pb-8">
      {/* Header & Filter Tanggal */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#1c1c1e]">Laporan Penjualan</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Pantau omzet, estimasi laba kotor (HPP), performa produk, metode bayar, dan kasir.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pindahkan pemilih tanggal ke KIRI agar popup kalender punya ruang ke kanan */}
          <div className="flex items-center gap-2 bg-[#F5F6FA] px-3 h-10 rounded-xl text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="bg-transparent text-[#1c1c1e] font-medium focus:outline-none"
            />
            <span className="text-slate-400">—</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="bg-transparent text-[#1c1c1e] font-medium focus:outline-none"
            />
          </div>

          {/* Tombol cepat diletakkan di KANAN */}
          <div className="flex items-center gap-1 bg-[#F5F6FA] p-1 rounded-xl text-xs">
            <button
              type="button"
              onClick={() => setPresetRange(0)}
              className="px-2.5 h-8 rounded-lg hover:bg-white text-slate-600 font-medium cursor-pointer"
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => setPresetRange(6)}
              className="px-2.5 h-8 rounded-lg hover:bg-white text-slate-600 font-medium cursor-pointer"
            >
              7 Hari
            </button>
            <button
              type="button"
              onClick={() => setPresetRange('month')}
              className="px-2.5 h-8 rounded-lg hover:bg-white text-slate-600 font-medium cursor-pointer"
            >
              Bulan Ini
            </button>
          </div>
        </div>
      </div>

      {/* 4 Kartu KPI Ringkasan */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Penjualan Bersih</span>
            <div className="w-9 h-9 rounded-xl bg-[#7c6fd6]/10 text-[#7c6fd6] flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-[#1c1c1e] mt-2">
            {formatRp(Number(summary?.net_sales ?? 0))}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Total diterima: {formatRp(Number(summary?.grand_total_collected ?? 0))}
          </div>
        </div>

        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Estimasi Laba Kotor</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-emerald-700 mt-2">
            {formatRp(Number(summary?.gross_profit ?? 0))}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            HPP: {formatRp(Number(summary?.cogs_total ?? 0))} · Margin {marginPercent}%
          </div>
        </div>

        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Transaksi Selesai</span>
            <div className="w-9 h-9 rounded-xl bg-[#F5F6FA] text-[#1c1c1e] flex items-center justify-center">
              <Receipt className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-[#1c1c1e] mt-2">
            {Number(summary?.transactions_count ?? 0)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Void / dibatalkan: {Number(summary?.voided_count ?? 0)} transaksi
          </div>
        </div>

        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Diskon & Retur</span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <BarChart3 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-rose-600 mt-2">
            {formatRp(Number(summary?.discount_total ?? 0) + Number(summary?.returns_total ?? 0))}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Diskon: {formatRp(Number(summary?.discount_total ?? 0))} · Retur:{' '}
            {formatRp(Number(summary?.returns_total ?? 0))}
          </div>
        </div>
      </div>

      {/* Navigasi Tab Laporan */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-4">
        <div className="flex flex-wrap items-center gap-1.5 bg-[#F5F6FA] p-1.5 rounded-2xl w-fit">
          <button
            type="button"
            onClick={() => handleTabChange('daily')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'daily' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            Harian
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('product')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'product' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Per Produk
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('payment')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'payment' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            Metode Bayar
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('cashier')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'cashier' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            Per Kasir
          </button>
        </div>

        {/* TAB 1: HARIAN */}
        {activeTab === 'daily' && (
          <div className="overflow-x-auto">
            {loadingSummary ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat laporan harian...
              </div>
            ) : dailyRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada transaksi selesai pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <SortableTh label="Tanggal" sortKey="sale_date" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Transaksi" sortKey="transactions_count" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Penjualan Kotor" sortKey="gross_sales" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Diskon" sortKey="discount_total" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Pajak" sortKey="tax_total" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Total Diterima" sortKey="grand_total" sortConfig={sortConfig} onSort={handleSort} align="right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {sortedDaily.map((row) => (
                    <tr key={row.sale_date} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{row.sale_date}</td>
                      <td className="py-3 px-3 text-right text-slate-600">
                        {Number(row.transactions_count)}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600">
                        {formatRp(Number(row.gross_sales))}
                      </td>
                      <td className="py-3 px-3 text-right text-rose-500">
                        -{formatRp(Number(row.discount_total))}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-500">
                        {formatRp(Number(row.tax_total))}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">
                        {formatRp(Number(row.grand_total))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 2: PER PRODUK */}
        {activeTab === 'product' && (
          <div className="overflow-x-auto">
            {loadingProduct ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat laporan produk...
              </div>
            ) : productRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada produk terjual pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <SortableTh label="Produk / SKU" sortKey="product_name" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Qty Terjual" sortKey="total_qty_sold" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Omzet" sortKey="total_revenue" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="HPP (Modal)" sortKey="total_cogs" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Laba Kotor" sortKey="gross_profit" sortConfig={sortConfig} onSort={handleSort} align="right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {sortedProducts.map((row) => (
                    <tr key={`${row.variant_id}-${row.sku}-${row.product_name}`} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#1c1c1e]">{row.product_name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{row.sku}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-[#1c1c1e]">
                        {Number(row.total_qty_sold)}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-[#7c6fd6]">
                        {formatRp(Number(row.total_revenue))}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-500">
                        {formatRp(Number(row.total_cogs))}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-700">
                        {formatRp(Number(row.gross_profit))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 3: PER METODE PEMBAYARAN */}
        {activeTab === 'payment' && (
          <div className="overflow-x-auto">
            {loadingPayment ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat metode pembayaran...
              </div>
            ) : paymentRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada pembayaran pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <SortableTh label="Metode Pembayaran" sortKey="name" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Tipe" sortKey="type" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Transaksi" sortKey="transactions_count" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Uang Diterima" sortKey="total_received" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Nilai Bersih" sortKey="net_amount" sortConfig={sortConfig} onSort={handleSort} align="right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {sortedPayments.map((row) => (
                    <tr key={row.payment_method_id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{row.name}</td>
                      <td className="py-3 px-3 uppercase text-[11px] font-mono text-slate-400">
                        {row.type}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600">
                        {Number(row.transactions_count)}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-500">
                        {formatRp(Number(row.total_received))}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">
                        {formatRp(Number(row.net_amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 4: PER KASIR */}
        {activeTab === 'cashier' && (
          <div className="overflow-x-auto">
            {loadingCashier ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat laporan kasir...
              </div>
            ) : cashierRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada transaksi kasir pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <SortableTh label="Kasir" sortKey="cashier_name" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Transaksi" sortKey="transactions_count" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Penjualan Kotor" sortKey="gross_sales" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Diskon" sortKey="discount_total" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Total Penjualan" sortKey="grand_total" sortConfig={sortConfig} onSort={handleSort} align="right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {sortedCashiers.map((row) => (
                    <tr key={row.cashier_id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#1c1c1e]">{row.cashier_name}</div>
                        <div className="text-[11px] text-slate-400">{row.cashier_email}</div>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600">
                        {Number(row.transactions_count)}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600">
                        {formatRp(Number(row.gross_sales))}
                      </td>
                      <td className="py-3 px-3 text-right text-rose-500">
                        -{formatRp(Number(row.discount_total))}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">
                        {formatRp(Number(row.grand_total))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}