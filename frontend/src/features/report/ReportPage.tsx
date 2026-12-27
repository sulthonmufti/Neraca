import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  Ban,
  BarChart3,
  Calendar,
  Clock,
  CreditCard,
  Download,
  History,
  Loader2,
  Package,
  Percent,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { SalesAdvancedReports } from './SalesAdvancedReports';
import { MemberFinanceReports } from './MemberFinanceReports';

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

interface SaleItem {
  id: number;
  variant_id: number;
  name_snapshot: string;
  sku_snapshot: string;
  qty: number;
  returned_qty?: number;
  remaining_qty?: number;
  unit_price: number;
  line_total: number;
}

interface SalePayment {
  id: number;
  payment_method_id: number;
  amount: number;
  payment_method?: { id: number; name: string; type: string };
}

interface SaleCashMovement {
  id: number;
  shift_id: number;
  sale_id: number | null;
  type: 'sale_cash' | 'refund_cash' | 'cash_in' | 'cash_out' | 'topup_cash' | string;
  amount: number;
  reason: string | null;
  created_at: string;
}

interface SaleRecord {
  id: number;
  receipt_no: string;
  status: 'completed' | 'voided';
  subtotal: number;
  discount_total: number;
  tax_total: number;
  grand_total: number;
  paid_total: number;
  change_total: number;
  sold_at: string;
  void_reason?: string | null;
  returns_count?: number;
  refunded_total?: number;
  return_status?: 'none' | 'partial' | 'full';
  can_return?: boolean;
  cashier_name?: string;
  member?: { id: number; name: string; member_no: string } | null;
  outlet?: {
    id: number;
    name: string;
    address?: string | null;
    phone?: string | null;
    receipt_header?: string | null;
    receipt_footer?: string | null;
  } | null;
  shift_id?: number | null;
  cash_movements?: SaleCashMovement[];
  items: SaleItem[];
  payments: SalePayment[];
}

interface SalesPaginatedResponse {
  data: SaleRecord[];
  meta: {
    current_page: number;
    last_page: number;
    per_page: number;
    total: number;
    from: number;
    to: number;
  };
}

interface ShiftRecord {
  id: number;
  status: 'open' | 'closed';
  opened_by_name: string;
  closed_by_name: string;
  opened_at: string;
  closed_at: string | null;
  opening_cash: number;
  expected_cash: number;
  counted_cash: number | null;
  diff_cash: number | null;
  note: string | null;
  movements_count: number;
}

interface CashMovementReportRow {
  id: number;
  shift_id: number;
  sale_id: number | null;
  type: string;
  amount: number;
  reason: string | null;
  created_at: string;
  user_name: string | null;
  receipt_no: string | null;
}

interface CashMovementsResponse {
  data: CashMovementReportRow[];
  summary: {
    total_in: number;
    total_out: number;
    net_cash: number;
  };
}

interface PaymentMethodOption {
  id: number;
  name: string;
  type: string;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const cashMovementLabel = (type: string) => {
  switch (type) {
    case 'sale_cash':
      return 'Kas Penjualan';
    case 'refund_cash':
      return 'Refund Kas';
    case 'cash_in':
      return 'Kas Masuk';
    case 'cash_out':
      return 'Kas Keluar';
    case 'topup_cash':
      return 'Topup Tunai';
    default:
      return type;
  }
};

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

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function printThermalReceipt(sale: SaleRecord, outletName: string) {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = '80mm';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const totalQty = sale.items.reduce((sum, item) => sum + Number(item.qty), 0);

  const itemsHtml = sale.items
    .map(
      (it) => `
      <div style="margin-bottom:6px;">
        <div style="font-weight:600;color:#1c1c1e;">${it.name_snapshot}</div>
        <div style="display:flex;justify-content:space-between;color:#475569;">
          <span>${Number(it.qty)} x ${formatRp(Number(it.unit_price))}</span>
          <span style="font-weight:500;color:#1c1c1e;">${formatRp(Number(it.line_total))}</span>
        </div>
      </div>
    `
    )
    .join('');

  const paymentsHtml = sale.payments
    .map(
      (p) => `
      <div style="display:flex;justify-content:space-between;">
        <span>Bayar (${p.payment_method?.name ?? 'Bayar'})</span>
        <span>${formatRp(Number(p.amount))}</span>
      </div>
    `
    )
    .join('');

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Struk ${sale.receipt_no}</title>
        <style>
          * { box-sizing: border-box; }
          html, body {
            width: 80mm;
            margin: 0;
            padding: 0;
            background: #ffffff;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Courier New", monospace;
            font-size: 11px;
            line-height: 1.5;
            color: #1c1c1e;
          }
          #receipt-print-area {
            width: 80mm;
            padding: 4mm 5mm;
            background: #ffffff;
          }
          .dashed { border-bottom: 1px dashed #94a3b8; }
          .row { display: flex; justify-content: space-between; }
          .center { text-align: center; }
        </style>
      </head>
      <body>
        <div id="receipt-print-area">
          <div class="center dashed" style="padding-bottom:10px;">
            <div style="font-weight:700;font-size:14px;text-transform:uppercase;letter-spacing:0.05em;">
              ${outletName}
            </div>
            ${sale.outlet?.address ? `<div style="font-size:10px;color:#64748b;margin-top:2px;">${sale.outlet.address}</div>` : ''}
            ${sale.outlet?.phone ? `<div style="font-size:10px;color:#64748b;">Telp: ${sale.outlet.phone}</div>` : ''}
            ${sale.outlet?.receipt_header ? `<div style="font-size:10px;color:#475569;margin-top:4px;white-space:pre-line;">${sale.outlet.receipt_header}</div>` : ''}
            <div style="font-size:10px;font-weight:600;color:#475569;margin-top:4px;">CETAK ULANG STRUK</div>
          </div>

          <div class="dashed" style="padding:8px 0;font-size:10px;">
            <div class="row"><span style="color:#64748b;">No. Struk</span><span style="font-weight:600;">${sale.receipt_no}</span></div>
            <div class="row">
              <span style="color:#64748b;">Tanggal</span>
              <span>${new Date(sale.sold_at).toLocaleString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
            </div>
            <div class="row"><span style="color:#64748b;">Kasir</span><span>${sale.cashier_name ?? 'Kasir'}</span></div>
            ${sale.member ? `<div class="row"><span style="color:#64748b;">Member</span><span>${sale.member.name}</span></div>` : ''}
            ${sale.status === 'voided' ? `<div style="font-weight:700;margin-top:4px;">STATUS: VOID / DIBATALKAN</div>` : ''}
          </div>

          <div class="dashed" style="padding:8px 0;">
            ${itemsHtml}
          </div>

          <div class="dashed" style="padding:8px 0;">
            <div class="row" style="color:#475569;"><span>Subtotal (${totalQty} item)</span><span>${formatRp(Number(sale.subtotal))}</span></div>
            ${Number(sale.discount_total) > 0 ? `<div class="row"><span>Diskon</span><span>-${formatRp(Number(sale.discount_total))}</span></div>` : ''}
            ${Number(sale.tax_total) > 0 ? `<div class="row"><span>Pajak</span><span>${formatRp(Number(sale.tax_total))}</span></div>` : ''}
            <div class="row" style="font-weight:700;font-size:12px;padding-top:6px;margin-top:4px;border-top:1px dashed #cbd5e1;">
              <span>TOTAL</span>
              <span>${formatRp(Number(sale.grand_total))}</span>
            </div>
            <div style="padding-top:4px;">
              ${paymentsHtml}
              <div class="row" style="font-weight:700;"><span>Kembalian</span><span>${formatRp(Number(sale.change_total))}</span></div>
            </div>
          </div>

          <div class="center" style="padding-top:10px;">
            <div style="font-weight:600;font-size:11px;white-space:pre-line;">
              ${sale.outlet?.receipt_footer || 'Terima kasih atas kunjungan Anda!'}
            </div>
            <div style="font-size:9px;color:#94a3b8;padding-top:6px;">
              --- Powered by Neraca POS ---
            </div>
          </div>
        </div>
      </body>
    </html>
  `;

  const doc = iframe.contentWindow?.document;
  if (!doc) return;

  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    const printEl = doc.getElementById('receipt-print-area');
    const heightMm = Math.max(90, Math.ceil((printEl?.scrollHeight || 300) * 0.264583) + 16);

    const pageStyle = doc.createElement('style');
    pageStyle.textContent = `@page { size: 80mm ${heightMm}mm; margin: 0; }`;
    doc.head.appendChild(pageStyle);

    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => document.body.removeChild(iframe), 1000);
  }, 200);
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

function paginateRows<T>(rows: T[], page: number, pageSize: number) {
  const totalItems = rows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pagedRows = rows.slice(startIdx, startIdx + pageSize);

  return {
    pagedRows,
    totalItems,
    totalPages,
    currentPage: safePage,
    startItem: totalItems === 0 ? 0 : startIdx + 1,
    endItem: Math.min(startIdx + pageSize, totalItems),
  };
}

function TablePagination({
  currentPage,
  totalPages,
  totalItems,
  startItem,
  endItem,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: {
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startItem: number;
  endItem: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}) {
  if (totalItems === 0) return null;

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 mt-2 border-t border-slate-100 text-xs text-slate-500">
      <div className="flex items-center gap-3">
        <span>
          Menampilkan <b className="text-[#1c1c1e]">{startItem}–{endItem}</b> dari{' '}
          <b className="text-[#1c1c1e]">{totalItems}</b> data
        </span>
        <select
          value={pageSize}
          onChange={(e) => onPageSizeChange(Number(e.target.value))}
          className="h-8 px-2 rounded-lg bg-[#F5F6FA] text-[#1c1c1e] font-medium focus:outline-none cursor-pointer"
        >
          <option value={10}>10 / hal</option>
          <option value={25}>25 / hal</option>
          <option value={50}>50 / hal</option>
        </select>
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(currentPage - 1)}
          className="px-3 h-8 rounded-lg bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          Sebelumnya
        </button>
        <span className="px-2.5 text-slate-600 font-medium">
          Hal {currentPage} / {totalPages}
        </span>
        <button
          type="button"
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(currentPage + 1)}
          className="px-3 h-8 rounded-lg bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          Berikutnya
        </button>
      </div>
    </div>
  );
}

type ReportTab =
  | 'daily'
  | 'product'
  | 'payment'
  | 'cashier'
  | 'transactions'
  | 'shifts'
  | 'cash_movements'
  | 'gross_profit'
  | 'discounts'
  | 'returns'
  | 'receivables'
  | 'wallets';

export function ReportPage() {
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);
  const user = useAuthStore((s) => s.user);
  const today = toDateInput(new Date());

  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [activeTab, setActiveTab] = useState<ReportTab>('daily');
  const [searchParams] = useSearchParams();

  useEffect(() => {
    const tab = searchParams.get('tab') as ReportTab | null;
    const range = searchParams.get('range');
    const validTabs: ReportTab[] = [
      'daily',
      'product',
      'payment',
      'cashier',
      'transactions',
      'shifts',
      'cash_movements',
      'gross_profit',
      'discounts',
      'returns',
      'receivables',
      'wallets',
    ];
    if (tab && validTabs.includes(tab)) {
      setActiveTab(tab);
      setCurrentPage(1);
    }
    if (range === '7d') {
      const now = new Date();
      const start = new Date(now);
      start.setDate(now.getDate() - 7);
      setStartDate(toDateInput(start));
      setEndDate(toDateInput(now));
      setCurrentPage(1);
    }
  }, [searchParams]);
  const [sortConfig, setSortConfig] = useState<SortConfig>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [txSearch, setTxSearch] = useState('');
  const [debouncedTxSearch, setDebouncedTxSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTxSearch(txSearch.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [txSearch]);

  const [cashTypeFilter, setCashTypeFilter] = useState<'manual' | 'cash_in' | 'cash_out' | 'all'>('manual');
  const [cashSearch, setCashSearch] = useState('');
  const [debouncedCashSearch, setDebouncedCashSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedCashSearch(cashSearch.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [cashSearch]);

  const [exportingCsv, setExportingCsv] = useState(false);

  // Modal Void
  const [voidTarget, setVoidTarget] = useState<SaleRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidManagerPin, setVoidManagerPin] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  // Modal Retur
  const [returnTarget, setReturnTarget] = useState<SaleRecord | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnManagerPin, setReturnManagerPin] = useState('');
  const [refundMethodId, setRefundMethodId] = useState('');
  const [returnItems, setReturnItems] = useState<
    { sale_item_id: number; name: string; max_qty: number; qty: number; unit_price: number; restock: boolean }[]
  >([]);

  const handleTabChange = (tab: ReportTab) => {
    setActiveTab(tab);
    setSortConfig(null);
    setCurrentPage(1);
  };

  const handleSort = (key: string) => {
    setCurrentPage(1);
    setSortConfig((prev) => {
      if (prev?.key === key) {
        return { key, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      }
      return { key, dir: 'desc' };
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
    setCurrentPage(1);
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

  const { data: salesResponse, isLoading: loadingSales } = useQuery<SalesPaginatedResponse>({
    queryKey: [
      'report-sales-history',
      queryParams,
      debouncedTxSearch,
      currentPage,
      pageSize,
      sortConfig?.key,
      sortConfig?.dir,
    ],
    enabled: activeTab === 'transactions',
    queryFn: async () => {
      const res = await api.get('/sales', {
        params: {
          ...queryParams,
          search: debouncedTxSearch || undefined,
          page: currentPage,
          per_page: pageSize,
          sort_by: sortConfig?.key || undefined,
          sort_dir: sortConfig?.dir || undefined,
        },
      });
      return {
        data: res.data?.data ?? [],
        meta: res.data?.meta ?? {
          current_page: 1,
          last_page: 1,
          per_page: pageSize,
          total: 0,
          from: 0,
          to: 0,
        },
      };
    },
  });

  const salesRows = salesResponse?.data ?? [];

  const { data: shiftRows = [], isLoading: loadingShifts } = useQuery<ShiftRecord[]>({
    queryKey: ['report-shifts-history', queryParams],
    enabled: activeTab === 'shifts',
    queryFn: async () => {
      const res = await api.get('/shifts', { params: queryParams });
      return res.data?.data ?? [];
    },
  });

  const { data: cashMovementsRes, isLoading: loadingCashMovements } = useQuery<CashMovementsResponse>({
    queryKey: ['report-cash-movements', queryParams, cashTypeFilter, debouncedCashSearch],
    enabled: activeTab === 'cash_movements',
    queryFn: async () => {
      const res = await api.get('/cash-movements', {
        params: {
          ...queryParams,
          type: cashTypeFilter,
          search: debouncedCashSearch || undefined,
        },
      });
      return {
        data: res.data?.data ?? [],
        summary: res.data?.summary ?? { total_in: 0, total_out: 0, net_cash: 0 },
      };
    },
  });

  const cashMovementRows = cashMovementsRes?.data ?? [];
  const cashMovementSummary = cashMovementsRes?.summary ?? { total_in: 0, total_out: 0, net_cash: 0 };

  const { data: paymentMethods = [] } = useQuery<PaymentMethodOption[]>({
    queryKey: ['payment-methods'],
    queryFn: async () => {
      const res = await api.get('/payment-methods');
      return res.data?.data ?? [];
    },
  });

  // 2. Mutations: Void & Retur
  const voidMutation = useMutation({
    mutationFn: async () => {
      if (!voidTarget) return;
      await api.post(`/sales/${voidTarget.id}/void`, {
        void_reason: voidReason.trim(),
        manager_pin: voidManagerPin.trim(),
      });
    },
    onSuccess: () => {
      setVoidTarget(null);
      setVoidReason('');
      setVoidManagerPin('');
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['report-sales-history'] });
      queryClient.invalidateQueries({ queryKey: ['report-summary'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
    },
    onError: (err: any) => {
      setActionError(err.response?.data?.message || 'Gagal membatalkan transaksi.');
    },
  });

  const returnMutation = useMutation({
    mutationFn: async () => {
      if (!returnTarget) return;
      const selected = returnItems.filter((i) => i.qty > 0);
      if (selected.length === 0) throw new Error('Pilih minimal 1 item untuk diretur.');

      await api.post(`/sales/${returnTarget.id}/returns`, {
        reason: returnReason.trim(),
        refund_method_id: Number(refundMethodId),
        manager_pin: returnManagerPin.trim(),
        items: selected.map((i) => ({
          sale_item_id: i.sale_item_id,
          qty: i.qty,
          amount: Math.round(i.qty * i.unit_price),
          restock: i.restock,
        })),
      });
    },
    onSuccess: () => {
      setReturnTarget(null);
      setReturnReason('');
      setReturnManagerPin('');
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['report-sales-history'] });
      queryClient.invalidateQueries({ queryKey: ['report-summary'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
    },
    onError: (err: any) => {
      setActionError(err.response?.data?.message || err.message || 'Gagal memproses retur.');
    },
  });

  const openReturnModal = (sale: SaleRecord) => {
    setActionError(null);
    setReturnTarget(sale);
    setReturnReason('');
    setReturnManagerPin('');
    setRefundMethodId(paymentMethods[0]?.id ? String(paymentMethods[0].id) : '');
    setReturnItems(
      sale.items
        .map((it) => {
          const origQty = Number(it.qty);
          const returnedQty = Number(it.returned_qty ?? 0);
          const remainingQty =
            it.remaining_qty !== undefined
              ? Number(it.remaining_qty)
              : Math.max(0, origQty - returnedQty);
          return {
            sale_item_id: it.id,
            name: it.name_snapshot,
            max_qty: remainingQty,
            qty: 0,
            unit_price: Number(it.unit_price),
            restock: true,
          };
        })
        .filter((it) => it.max_qty > 0)
    );
  };

  const summary = summaryData?.summary;
  const dailyRows = summaryData?.daily_breakdown ?? [];
  const sortedDaily = useMemo(() => sortRows(dailyRows, sortConfig), [dailyRows, sortConfig]);
  const sortedProducts = useMemo(() => sortRows(productRows, sortConfig), [productRows, sortConfig]);
  const sortedPayments = useMemo(() => sortRows(paymentRows, sortConfig), [paymentRows, sortConfig]);
  const sortedCashiers = useMemo(() => sortRows(cashierRows, sortConfig), [cashierRows, sortConfig]);
  const sortedShifts = useMemo(() => sortRows(shiftRows, sortConfig), [shiftRows, sortConfig]);
  const sortedCashMovements = useMemo(
    () => sortRows(cashMovementRows, sortConfig),
    [cashMovementRows, sortConfig]
  );

  const dailyPage = useMemo(() => paginateRows(sortedDaily, currentPage, pageSize), [sortedDaily, currentPage, pageSize]);
  const productPage = useMemo(() => paginateRows(sortedProducts, currentPage, pageSize), [sortedProducts, currentPage, pageSize]);
  const paymentPage = useMemo(() => paginateRows(sortedPayments, currentPage, pageSize), [sortedPayments, currentPage, pageSize]);
  const cashierPage = useMemo(() => paginateRows(sortedCashiers, currentPage, pageSize), [sortedCashiers, currentPage, pageSize]);
  const salesPage = {
    pagedRows: salesRows,
    currentPage: salesResponse?.meta.current_page ?? currentPage,
    totalPages: salesResponse?.meta.last_page ?? 1,
    totalItems: salesResponse?.meta.total ?? 0,
    startItem: salesResponse?.meta.from ?? 0,
    endItem: salesResponse?.meta.to ?? 0,
  };
  const shiftPage = useMemo(() => paginateRows(sortedShifts, currentPage, pageSize), [sortedShifts, currentPage, pageSize]);

  const cashMovementPage = useMemo(
    () => paginateRows(sortedCashMovements, currentPage, pageSize),
    [sortedCashMovements, currentPage, pageSize]
  );

  const activePagination =
    activeTab === 'daily'
      ? dailyPage
      : activeTab === 'product'
      ? productPage
      : activeTab === 'payment'
      ? paymentPage
      : activeTab === 'cashier'
      ? cashierPage
      : activeTab === 'transactions'
      ? salesPage
      : activeTab === 'shifts'
      ? shiftPage
      : cashMovementPage;

  const marginPercent =
    summary && summary.net_sales > 0
      ? ((summary.gross_profit / summary.net_sales) * 100).toFixed(1)
      : '0.0';

  const isAdvancedTab =
    activeTab === 'gross_profit' ||
    activeTab === 'discounts' ||
    activeTab === 'returns' ||
    activeTab === 'receivables' ||
    activeTab === 'wallets';

  // Export CSV sesuai tab aktif
  const handleExportCsv = async () => {
    const suffix = `${startDate}_sd_${endDate}.csv`;
    if (activeTab === 'transactions') {
      try {
        setExportingCsv(true);
        const res = await api.get('/sales/export', {
          params: {
            ...queryParams,
            search: debouncedTxSearch || undefined,
            sort_by: sortConfig?.key || undefined,
            sort_dir: sortConfig?.dir || undefined,
          },
          responseType: 'blob',
        });
        const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv;charset=utf-8;' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `riwayat_transaksi_${suffix}`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } finally {
        setExportingCsv(false);
      }
      return;
    }

    if (activeTab === 'daily') {
      downloadCsv(
        `laporan_harian_${suffix}`,
        ['Tanggal', 'Transaksi', 'Penjualan Kotor', 'Diskon', 'Pajak', 'Total Diterima'],
        sortedDaily.map((r) => [
          r.sale_date,
          r.transactions_count,
          r.gross_sales,
          r.discount_total,
          r.tax_total,
          r.grand_total,
        ])
      );
    } else if (activeTab === 'product') {
      downloadCsv(
        `laporan_produk_${suffix}`,
        ['SKU', 'Nama Produk', 'Qty Terjual', 'Omzet', 'HPP', 'Laba Kotor'],
        sortedProducts.map((r) => [
          r.sku,
          r.product_name,
          r.total_qty_sold,
          r.total_revenue,
          r.total_cogs,
          r.gross_profit,
        ])
      );
    } else if (activeTab === 'payment') {
      downloadCsv(
        `laporan_pembayaran_${suffix}`,
        ['Metode Pembayaran', 'Tipe', 'Transaksi', 'Uang Diterima', 'Nilai Bersih'],
        sortedPayments.map((r) => [
          r.name,
          r.type,
          r.transactions_count,
          r.total_received,
          r.net_amount,
        ])
      );
    } else if (activeTab === 'cashier') {
      downloadCsv(
        `laporan_kasir_${suffix}`,
        ['Nama Kasir', 'Email', 'Transaksi', 'Penjualan Kotor', 'Diskon', 'Total Penjualan'],
        sortedCashiers.map((r) => [
          r.cashier_name,
          r.cashier_email,
          r.transactions_count,
          r.gross_sales,
          r.discount_total,
          r.grand_total,
        ])
      );
    } else if (activeTab === 'shifts') {
      downloadCsv(
        `riwayat_shift_${suffix}`,
        ['ID Shift', 'Buka', 'Tutup', 'Kasir Buka', 'Kas Awal', 'Ekspektasi', 'Kas Fisik', 'Selisih', 'Status'],
        sortedShifts.map((sh) => [
          sh.id,
          new Date(sh.opened_at).toLocaleString('id-ID'),
          sh.closed_at ? new Date(sh.closed_at).toLocaleString('id-ID') : '-',
          sh.opened_by_name,
          sh.opening_cash,
          sh.expected_cash,
          sh.counted_cash ?? 0,
          sh.diff_cash ?? 0,
          sh.status,
        ])
      );
    } else if (activeTab === 'cash_movements') {
      downloadCsv(
        `mutasi_kas_${suffix}`,
        ['Waktu', 'Shift', 'Petugas', 'Tipe', 'Keterangan', 'No. Struk', 'Nominal'],
        sortedCashMovements.map((m) => [
          new Date(m.created_at).toLocaleString('id-ID'),
          `Shift #${m.shift_id}`,
          m.user_name ?? 'Kasir',
          cashMovementLabel(m.type),
          m.reason ?? '-',
          m.receipt_no ?? '-',
          Number(m.amount),
        ])
      );
    }
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Header & Filter Tanggal */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#1c1c1e]">Laporan & Riwayat Transaksi</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Pantau omzet, laba kotor, riwayat struk (void/retur), rekap shift, dan ekspor Excel/CSV.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 bg-[#F5F6FA] px-3 h-10 rounded-xl text-xs">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setCurrentPage(1);
              }}
              className="bg-transparent text-[#1c1c1e] font-medium focus:outline-none"
            />
            <span className="text-slate-400">—</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setCurrentPage(1);
              }}
              className="bg-transparent text-[#1c1c1e] font-medium focus:outline-none"
            />
          </div>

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

          {!isAdvancedTab && (
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={exportingCsv}
              className="h-10 px-4 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {exportingCsv ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {exportingCsv ? 'Mengunduh...' : 'Export CSV'}
            </button>
          )}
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

      {/* Navigasi 6 Tab Laporan */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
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
            <button
              type="button"
              onClick={() => handleTabChange('transactions')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'transactions' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Riwayat Transaksi
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('shifts')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'shifts' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Riwayat Shift
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('cash_movements')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'cash_movements' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Kas Masuk / Keluar
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('gross_profit')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'gross_profit' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              Laba Kotor
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('discounts')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'discounts' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <Percent className="w-3.5 h-3.5" />
              Diskon
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('returns')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'returns' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Retur
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('receivables')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'receivables' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              Piutang Member
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('wallets')}
              className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'wallets' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              Saldo Member
            </button>
          </div>

          {activeTab === 'transactions' && (
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={txSearch}
                onChange={(e) => {
                  setTxSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari no. struk, kasir, member, produk..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
            </div>
          )}

          {activeTab === 'cash_movements' && (
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={cashSearch}
                onChange={(e) => {
                  setCashSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari keterangan atau nama kasir..."
                className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
            </div>
          )}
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
                  {dailyPage.pagedRows.map((row) => (
                    <tr key={row.sale_date} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{row.sale_date}</td>
                      <td className="py-3 px-3 text-right text-slate-600">{Number(row.transactions_count)}</td>
                      <td className="py-3 px-3 text-right text-slate-600">{formatRp(Number(row.gross_sales))}</td>
                      <td className="py-3 px-3 text-right text-rose-500">-{formatRp(Number(row.discount_total))}</td>
                      <td className="py-3 px-3 text-right text-slate-500">{formatRp(Number(row.tax_total))}</td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">{formatRp(Number(row.grand_total))}</td>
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
                  {productPage.pagedRows.map((row) => (
                    <tr key={`${row.variant_id}-${row.sku}-${row.product_name}`} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#1c1c1e]">{row.product_name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{row.sku}</div>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-[#1c1c1e]">{Number(row.total_qty_sold)}</td>
                      <td className="py-3 px-3 text-right font-semibold text-[#7c6fd6]">{formatRp(Number(row.total_revenue))}</td>
                      <td className="py-3 px-3 text-right text-slate-500">{formatRp(Number(row.total_cogs))}</td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-700">{formatRp(Number(row.gross_profit))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 3: METODE PEMBAYARAN */}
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
                  {paymentPage.pagedRows.map((row) => (
                    <tr key={row.payment_method_id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{row.name}</td>
                      <td className="py-3 px-3 uppercase text-[11px] font-mono text-slate-400">{row.type}</td>
                      <td className="py-3 px-3 text-right text-slate-600">{Number(row.transactions_count)}</td>
                      <td className="py-3 px-3 text-right text-slate-500">{formatRp(Number(row.total_received))}</td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">{formatRp(Number(row.net_amount))}</td>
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
                  {cashierPage.pagedRows.map((row) => (
                    <tr key={row.cashier_id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#1c1c1e]">{row.cashier_name}</div>
                        <div className="text-[11px] text-slate-400">{row.cashier_email}</div>
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600">{Number(row.transactions_count)}</td>
                      <td className="py-3 px-3 text-right text-slate-600">{formatRp(Number(row.gross_sales))}</td>
                      <td className="py-3 px-3 text-right text-rose-500">-{formatRp(Number(row.discount_total))}</td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">{formatRp(Number(row.grand_total))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 5: RIWAYAT TRANSAKSI (CETAK ULANG, VOID, RETUR) */}
        {activeTab === 'transactions' && (
          <div className="overflow-x-auto">
            {loadingSales ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat riwayat transaksi...
              </div>
            ) : salesRows.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada transaksi pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <SortableTh label="No. Struk & Waktu" sortKey="sold_at" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Kasir & Member" sortKey="cashier_name" sortConfig={sortConfig} onSort={handleSort} />
                    <th className="py-3 px-3">Item & Pembayaran</th>
                    <th className="py-3 px-3">Mutasi Kas</th>
                    <SortableTh label="Total" sortKey="grand_total" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Status" sortKey="status" sortConfig={sortConfig} onSort={handleSort} />
                    <th className="py-3 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {salesPage.pagedRows.map((s) => (
                    <tr key={s.id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#1c1c1e]">{s.receipt_no}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(s.sold_at).toLocaleString('id-ID', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-[#1c1c1e]">{s.cashier_name ?? 'Kasir'}</div>
                        <div className="text-[11px] text-slate-400">{s.member?.name ?? 'Pelanggan Umum'}</div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-slate-700">
                          {s.items.map((it) => `${it.name_snapshot} (${Number(it.qty)})`).join(', ')}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {s.payments.map((p) => p.payment_method?.name ?? 'Bayar').join(' + ')}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {s.cash_movements && s.cash_movements.length > 0 ? (
                          <div className="space-y-1">
                            {s.cash_movements.map((cm) => {
                              const amt = Number(cm.amount);
                              return (
                                <div key={cm.id} className="leading-tight">
                                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                                    <span
                                      className={`font-semibold ${
                                        amt >= 0 ? 'text-emerald-700' : 'text-rose-600'
                                      }`}
                                    >
                                      {amt >= 0 ? `+${formatRp(amt)}` : formatRp(amt)}
                                    </span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#F5F6FA] text-slate-600">
                                      {cashMovementLabel(cm.type)}
                                    </span>
                                  </div>
                                  <div
                                    className="text-[11px] text-slate-400 max-w-[220px] truncate"
                                    title={cm.reason || ''}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => handleTabChange('shifts')}
                                      className="text-[#7c6fd6] hover:underline font-medium cursor-pointer"
                                    >
                                      Shift #{cm.shift_id}
                                    </button>
                                    {cm.reason ? ` · ${cm.reason}` : ''}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="text-[11px] text-slate-400 leading-tight">
                            <div>Non-tunai</div>
                            {s.shift_id && (
                              <button
                                type="button"
                                onClick={() => handleTabChange('shifts')}
                                className="text-[#7c6fd6] hover:underline font-medium cursor-pointer"
                              >
                                Shift #{s.shift_id}
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6] whitespace-nowrap">
                        {formatRp(Number(s.grand_total))}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {s.status === 'voided' ? (
                          <span
                            className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[11px] font-medium"
                            title={s.void_reason ?? ''}
                          >
                            Void
                          </span>
                        ) : s.return_status === 'full' ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                            Retur Penuh
                          </span>
                        ) : s.return_status === 'partial' ? (
                          <div>
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[11px] font-medium">
                              Retur Sebagian
                            </span>
                            <div className="text-[10px] text-amber-700 mt-0.5">
                              -{formatRp(Number(s.refunded_total ?? 0))}
                            </div>
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                            Selesai
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              printThermalReceipt(
                                s,
                                s.outlet?.name ||
                                  (user as { tenant?: { name?: string }; tenant_name?: string } | null)
                                    ?.tenant?.name ||
                                  'POS NERACA'
                              )
                            }
                            className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                            title="Cetak Ulang Struk 80mm"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {s.status === 'completed' && (
                            <>
                              {s.can_return !== false && (
                                <button
                                  type="button"
                                  onClick={() => openReturnModal(s)}
                                  className="w-8 h-8 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 flex items-center justify-center cursor-pointer"
                                  title="Retur Barang"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {(s.returns_count ?? 0) === 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActionError(null);
                                    setVoidTarget(s);
                                    setVoidReason('');
                                    setVoidManagerPin('');
                                  }}
                                  className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                                  title="Void / Batalkan Transaksi"
                                >
                                  <Ban className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 6: RIWAYAT SHIFT */}
        {activeTab === 'shifts' && (
          <div className="overflow-x-auto">
            {loadingShifts ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat riwayat shift...
              </div>
            ) : sortedShifts.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada riwayat shift pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <SortableTh label="Waktu Buka / Tutup" sortKey="opened_at" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Kasir" sortKey="opened_by_name" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableTh label="Kas Awal" sortKey="opening_cash" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Ekspektasi" sortKey="expected_cash" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Kas Fisik" sortKey="counted_cash" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Selisih" sortKey="diff_cash" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    <SortableTh label="Status" sortKey="status" sortConfig={sortConfig} onSort={handleSort} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {shiftPage.pagedRows.map((sh) => {
                    const diff = sh.diff_cash ?? 0;
                    return (
                      <tr key={sh.id} className="hover:bg-[#F5F6FA]/60">
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-semibold text-[#1c1c1e]">
                            {new Date(sh.opened_at).toLocaleString('id-ID', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Tutup:{' '}
                            {sh.closed_at
                              ? new Date(sh.closed_at).toLocaleString('id-ID', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })
                              : 'Masih buka'}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-[#1c1c1e]">{sh.opened_by_name}</div>
                          <div className="text-[11px] text-slate-400">{sh.movements_count} mutasi kas</div>
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600">{formatRp(sh.opening_cash)}</td>
                        <td className="py-3 px-3 text-right font-medium text-[#1c1c1e]">{formatRp(sh.expected_cash)}</td>
                        <td className="py-3 px-3 text-right font-semibold text-[#7c6fd6]">
                          {sh.counted_cash !== null ? formatRp(sh.counted_cash) : '-'}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-bold ${
                            diff < 0 ? 'text-rose-600' : diff > 0 ? 'text-emerald-700' : 'text-slate-500'
                          }`}
                        >
                          {sh.diff_cash !== null ? formatRp(diff) : '-'}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                              sh.status === 'open'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {sh.status === 'open' ? 'Aktif' : 'Tutup'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* TAB 7: KAS MASUK / KELUAR (MUTASI KAS) */}
        {activeTab === 'cash_movements' && (
          <div className="space-y-4">
            {/* Bar Filter Tipe + Ringkasan Kas Masuk/Keluar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { key: 'manual', label: 'Masuk & Keluar (Manual)' },
                    { key: 'cash_in', label: 'Kas Masuk' },
                    { key: 'cash_out', label: 'Kas Keluar' },
                    { key: 'all', label: 'Semua Mutasi' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setCashTypeFilter(opt.key);
                      setCurrentPage(1);
                    }}
                    className={`px-3 h-8 rounded-lg font-medium transition cursor-pointer ${
                      cashTypeFilter === opt.key
                        ? 'bg-[#7c6fd6] text-white'
                        : 'bg-[#F5F6FA] text-slate-600 hover:bg-slate-200/70'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 font-semibold">
                  Masuk: +{formatRp(cashMovementSummary.total_in)}
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-600 font-semibold">
                  Keluar: -{formatRp(cashMovementSummary.total_out)}
                </div>
                <div className="px-3 py-1.5 rounded-xl bg-[#F5F6FA] text-[#1c1c1e] font-semibold">
                  Bersih:{' '}
                  {cashMovementSummary.net_cash >= 0
                    ? `+${formatRp(cashMovementSummary.net_cash)}`
                    : formatRp(cashMovementSummary.net_cash)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              {loadingCashMovements ? (
                <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Memuat catatan kas masuk/keluar...
                </div>
              ) : cashMovementRows.length === 0 ? (
                <div className="text-center py-12 text-slate-400 text-sm">
                  Belum ada catatan mutasi kas pada periode ini.
                </div>
              ) : (
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                      <SortableTh label="Waktu" sortKey="created_at" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableTh label="Shift & Petugas" sortKey="user_name" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableTh label="Tipe" sortKey="type" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableTh label="Keterangan" sortKey="reason" sortConfig={sortConfig} onSort={handleSort} />
                      <SortableTh label="Nominal" sortKey="amount" sortConfig={sortConfig} onSort={handleSort} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {cashMovementPage.pagedRows.map((m) => {
                      const amt = Number(m.amount);
                      const isPositive = amt >= 0;
                      return (
                        <tr key={m.id} className="hover:bg-[#F5F6FA]/60">
                          <td className="py-3 px-3 whitespace-nowrap text-slate-600">
                            {new Date(m.created_at).toLocaleString('id-ID', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="font-semibold text-[#1c1c1e]">Shift #{m.shift_id}</div>
                            <div className="text-[11px] text-slate-400">{m.user_name ?? 'Kasir'}</div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                m.type === 'cash_in' || m.type === 'sale_cash'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-rose-50 text-rose-600'
                              }`}
                            >
                              {cashMovementLabel(m.type)}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-medium text-[#1c1c1e]">{m.reason || '-'}</div>
                            {m.receipt_no && (
                              <div className="text-[11px] font-mono text-slate-400">
                                Struk: {m.receipt_no}
                              </div>
                            )}
                          </td>
                          <td
                            className={`py-3 px-3 text-right font-bold whitespace-nowrap ${
                              isPositive ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {isPositive ? `+${formatRp(amt)}` : formatRp(amt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {(activeTab === 'gross_profit' || activeTab === 'discounts' || activeTab === 'returns') && (
          <SalesAdvancedReports
            tab={activeTab}
            outletId={outletId}
            startDate={startDate}
            endDate={endDate}
          />
        )}

        {(activeTab === 'receivables' || activeTab === 'wallets') && (
          <MemberFinanceReports
            tab={activeTab}
            startDate={startDate}
            endDate={endDate}
          />
        )}

        {!isAdvancedTab && (
          <TablePagination
            currentPage={activePagination.currentPage}
            totalPages={activePagination.totalPages}
            totalItems={activePagination.totalItems}
            startItem={activePagination.startItem}
            endItem={activePagination.endItem}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        )}
      </div>

      {/* MODAL VOID TRANSAKSI */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-[#1c1c1e]">Void Transaksi</h3>
              <button
                type="button"
                onClick={() => setVoidTarget(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Batalkan struk <b className="font-mono text-[#1c1c1e]">{voidTarget.receipt_no}</b>{' '}
              senilai <b>{formatRp(Number(voidTarget.grand_total))}</b>? Stok dan kas akan
              dikembalikan otomatis.
            </p>
            {actionError && (
              <div className="mb-3 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {actionError}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                voidMutation.mutate();
              }}
              className="space-y-3"
            >
              <input
                type="text"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Alasan pembatalan (wajib)..."
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-rose-400"
              />
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  PIN Manajer / Supervisor (6 Digit) *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  value={voidManagerPin}
                  onChange={(e) => setVoidManagerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Masukkan 6 digit PIN otorisasi..."
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-rose-400"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={voidMutation.isPending}
                  className="px-5 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer"
                >
                  {voidMutation.isPending ? 'Memproses...' : 'Konfirmasi Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL RETUR BARANG */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-[28px] w-full max-w-lg p-6 shadow-xl my-8">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                Retur Transaksi ({returnTarget.receipt_no})
              </h3>
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {actionError && (
              <div className="mb-3 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {actionError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                returnMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {returnItems.map((it, idx) => (
                  <div
                    key={it.sale_item_id}
                    className="flex items-center justify-between gap-3 bg-[#F5F6FA] p-3 rounded-2xl text-xs"
                  >
                    <div className="flex-1">
                      <div className="font-semibold text-[#1c1c1e]">{it.name}</div>
                      <div className="text-[11px] text-slate-400">
                        Maks: {it.max_qty} · {formatRp(it.unit_price)}
                      </div>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={it.max_qty}
                      step="any"
                      value={it.qty}
                      onChange={(e) =>
                        setReturnItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, qty: Number(e.target.value) || 0 } : row
                          )
                        )
                      }
                      className="w-20 h-9 px-2.5 rounded-xl bg-white text-center font-semibold"
                    />
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={it.restock}
                        onChange={(e) =>
                          setReturnItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, restock: e.target.checked } : row
                            )
                          )
                        }
                        className="rounded accent-[#1c1c1e]"
                      />
                      Restock
                    </label>
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Metode Pengembalian Dana (Refund) *
                </label>
                <select
                  required
                  value={refundMethodId}
                  onChange={(e) => setRefundMethodId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm"
                >
                  {paymentMethods.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Alasan Retur *
                </label>
                <input
                  type="text"
                  required
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Contoh: Barang rusak / salah beli"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  PIN Manajer / Supervisor (6 Digit) *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  value={returnManagerPin}
                  onChange={(e) => setReturnManagerPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Masukkan 6 digit PIN otorisasi..."
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono tracking-widest"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReturnTarget(null)}
                  className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={returnMutation.isPending}
                  className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium cursor-pointer"
                >
                  {returnMutation.isPending ? 'Memproses...' : 'Proses Retur'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}