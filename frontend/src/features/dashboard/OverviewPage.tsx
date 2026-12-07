import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  Calendar,
  Download,
  Eye,
  Loader2,
  MoreVertical,
  SlidersHorizontal,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

interface MonthlyAnalyticsRow {
  month_num: number;
  month: string;
  revenue: number;
  target: number;
  achievement_pct: number;
  transactions_count: number;
  solid: number;
  striped: number;
  active: boolean;
}

interface PaymentShareRow {
  payment_method_id: number;
  code: string;
  name: string;
  type: string;
  transactions_count: number;
  net_amount: number;
  percentage: number;
}

interface LastActivityRow {
  name: string;
  status: 'Paid' | 'Refund' | 'Void' | string;
  code: string;
  amount: number;
  initials: string;
  timestamp: number;
}

interface TopProductRow {
  variant_id: number;
  name: string;
  stock: number;
  price: number;
  discount_percent: number;
  sold: number;
}

interface OverviewResponse {
  year: number;
  target_config: {
    mode: 'auto' | 'manual';
    effective_target: number;
    manual_target: number | null;
    benchmark_target: number;
  };
  monthly_analytics: MonthlyAnalyticsRow[];
  payment_share: PaymentShareRow[];
  last_activities: LastActivityRow[];
  top_products: TopProductRow[];
  cards: {
    members: {
      total_members: number;
      growth_pct: number;
      last_month_member_tx: number;
      this_month_member_tx: number;
      this_month_general_tx?: number;
      this_month_member_rev?: number;
      this_month_general_rev?: number;
      member_share_pct: number;
      general_share_pct: number;
      year_member_tx?: number;
      year_general_tx?: number;
      year_member_rev?: number;
      year_general_rev?: number;
      year_member_share_pct?: number;
      year_general_share_pct?: number;
    };
    revenue: {
      this_month: number;
      last_month: number;
      growth_pct: number;
      last_7_days: {
        date: string;
        label: string;
        revenue: number;
        transactions_count?: number;
        height: number;
        is_peak: boolean;
      }[];
    };
    transactions: {
      this_month: number;
      last_month: number;
      growth_pct: number;
      date_ticks: string[];
    };
  };
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const formatCompactRp = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000_000) {
    return `Rp ${(n / 1_000_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} M`;
  }
  if (abs >= 1_000_000) {
    return `Rp ${(n / 1_000_000).toLocaleString('id-ID', { maximumFractionDigits: 1 })} jt`;
  }
  if (abs >= 1_000) {
    return `Rp ${(n / 1_000).toLocaleString('id-ID', { maximumFractionDigits: 0 })} rb`;
  }
  return formatRp(n);
};

const DONUT_COLORS = ['#1c1c1e', '#8b7fd0', '#b9aef0', '#e2dcf8'];

// Animasi masuk: tinggi batang "tumbuh" 700ms (deselerasi halus), warna tetap responsif saat hover
const barTransition = (delayMs = 0) =>
  `height 700ms cubic-bezier(0.16, 1, 0.3, 1) ${delayMs}ms, background-color 200ms ease-out`;
const stagger = (delayMs: number) => ({ animationDelay: `${delayMs}ms` });

type CardMenuKey = 'payment' | 'members' | 'revenue' | 'transactions' | null;

export function OverviewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);
  const currentYear = new Date().getFullYear();

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);

  // Flag agar batang grafik selalu tumbuh dari 0 saat halaman dibuka (termasuk saat data dari cache)
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState<number | null>(null);

  // State Dropdown Titik Tiga (MoreVertical)
  const [openMenu, setOpenMenu] = useState<CardMenuKey>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // State Interaksi Kartu Metode Bayar
  const [hoveredPaymentIdx, setHoveredPaymentIdx] = useState<number | null>(null);
  const [donutSweep, setDonutSweep] = useState(0); // 0..100, progres animasi donut

  // State Interaksi Kartu Total Member
  const [memberScope, setMemberScope] = useState<'month' | 'year'>('month');
  const [selectedSegment, setSelectedSegment] = useState<'member' | 'general' | null>(null);

  // State Interaksi Kartu Total Omzet (7 Hari Terakhir & Format Angka)
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const [pinnedDayIdx, setPinnedDayIdx] = useState<number | null>(null);
  const [showExactRevenue, setShowExactRevenue] = useState(false);

  // Modal Atur Target
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const [targetModeInput, setTargetModeInput] = useState<'auto' | 'manual'>('auto');
  const [targetAmountInput, setTargetAmountInput] = useState<string>('');

  // Tutup dropdown titik tiga saat klik di luar
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const { data, isLoading } = useQuery<OverviewResponse>({
    queryKey: ['dashboard-overview', outletId, selectedYear],
    queryFn: async () => {
      const res = await api.get('/reports/overview', {
        params: {
          outlet_id: outletId || undefined,
          year: selectedYear,
        },
      });
      return res.data?.data;
    },
  });

  const saveTargetMutation = useMutation({
    mutationFn: async () => {
      await api.put('/reports/overview/target', {
        outlet_id: outletId || null,
        mode: targetModeInput,
        amount: targetModeInput === 'manual' ? Number(targetAmountInput) || 0 : null,
      });
    },
    onSuccess: () => {
      setTargetModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ['dashboard-overview'] });
    },
  });

  const targetConfig = data?.target_config ?? {
    mode: 'auto',
    effective_target: 10000000,
    manual_target: null,
    benchmark_target: 10000000,
  };

  const openTargetModal = () => {
    setTargetModeInput(targetConfig.mode);
    setTargetAmountInput(
      String(targetConfig.manual_target ?? targetConfig.effective_target ?? 10000000)
    );
    setTargetModalOpen(true);
  };

  const monthlyBars: MonthlyAnalyticsRow[] =
    data?.monthly_analytics ??
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map(
      (m, i) => ({
        month_num: i + 1,
        month: m,
        revenue: 0,
        target: targetConfig.effective_target,
        achievement_pct: 0,
        transactions_count: 0,
        solid: 6,
        striped: 24,
        active: false,
      })
    );

  const focusedBar =
    monthlyBars.find((b) => b.month_num === hoveredMonth) ??
    monthlyBars.find((b) => b.month_num === pinnedMonth) ??
    monthlyBars.find((b) => b.active) ??
    monthlyBars[monthlyBars.length - 1];

  const paymentShare = data?.payment_share ?? [];
  const activePayment =
    (hoveredPaymentIdx !== null ? paymentShare[hoveredPaymentIdx] : null) ?? paymentShare[0];

  // Animasi donut: conic-gradient tidak bisa di-transisi CSS, jadi sapuannya digerakkan lewat JS
  const paymentSignature = paymentShare
    .map((p) => `${p.payment_method_id}:${p.percentage}`)
    .join('|');

  useEffect(() => {
    if (!paymentSignature) {
      setDonutSweep(0);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDonutSweep(100);
      return;
    }

    const DELAY_MS = 250; // menunggu kartu selesai fade-in
    const DURATION_MS = 900;
    let raf = 0;
    let startTs: number | null = null;
    setDonutSweep(0);

    const tick = (ts: number) => {
      if (startTs === null) startTs = ts;
      const t = Math.min(1, Math.max(0, (ts - startTs - DELAY_MS) / DURATION_MS));
      setDonutSweep(100 * (1 - Math.pow(1 - t, 3))); // ease-out cubic
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paymentSignature]);

  const donutGradient = (() => {
    if (paymentShare.length === 0) {
      return 'conic-gradient(#e2e8f0 0% 100%)';
    }
    const visible = paymentShare.slice(0, 4);
    const stops: string[] = [];
    let acc = 0;
    visible.forEach((p, idx) => {
      const start = acc;
      const pct = idx === visible.length - 1 ? 100 - start : p.percentage;
      acc += pct;
      const from = Math.min(start, donutSweep);
      const to = Math.min(acc, donutSweep);
      if (to > from) {
        stops.push(`${DONUT_COLORS[idx % DONUT_COLORS.length]} ${from}% ${to}%`);
      }
    });
    if (donutSweep < 100) {
      stops.push(`#e2e8f0 ${donutSweep}% 100%`);
    }
    return `conic-gradient(${stops.join(', ')})`;
  })();

  const lastActivities = data?.last_activities ?? [];
  const topProducts = data?.top_products ?? [];

  const membersCard = data?.cards.members ?? {
    total_members: 0,
    growth_pct: 0,
    last_month_member_tx: 0,
    this_month_member_tx: 0,
    this_month_general_tx: 0,
    this_month_member_rev: 0,
    this_month_general_rev: 0,
    member_share_pct: 0,
    general_share_pct: 100,
    year_member_tx: 0,
    year_general_tx: 0,
    year_member_rev: 0,
    year_general_rev: 0,
    year_member_share_pct: 0,
    year_general_share_pct: 100,
  };

  // Hitung nilai aktif untuk Kartu Member sesuai scope (Bulan Ini vs Tahun Ini)
  const activeMemberSharePct =
    memberScope === 'year'
      ? (membersCard.year_member_share_pct ?? membersCard.member_share_pct)
      : membersCard.member_share_pct;
  const activeGeneralSharePct =
    memberScope === 'year'
      ? (membersCard.year_general_share_pct ?? membersCard.general_share_pct)
      : membersCard.general_share_pct;
  const activeMemberTx =
    memberScope === 'year'
      ? (membersCard.year_member_tx ?? membersCard.this_month_member_tx)
      : membersCard.this_month_member_tx;
  const activeGeneralTx =
    memberScope === 'year'
      ? (membersCard.year_general_tx ?? (membersCard.this_month_general_tx ?? 0))
      : (membersCard.this_month_general_tx ?? 0);
  const activeMemberRev =
    memberScope === 'year'
      ? (membersCard.year_member_rev ?? (membersCard.this_month_member_rev ?? 0))
      : (membersCard.this_month_member_rev ?? 0);
  const activeGeneralRev =
    memberScope === 'year'
      ? (membersCard.year_general_rev ?? (membersCard.this_month_general_rev ?? 0))
      : (membersCard.this_month_general_rev ?? 0);

  const memberBarWidth = Math.min(82, Math.max(22, activeMemberSharePct));
  const generalBarWidth = 100 - memberBarWidth;

  const revenueCard = data?.cards.revenue ?? {
    this_month: 0,
    last_month: 0,
    growth_pct: 0,
    last_7_days: [],
  };

  const sevenDaysBars =
    revenueCard.last_7_days.length > 0
      ? revenueCard.last_7_days
      : [65, 50, 35, 35, 60, 45, 30].map((h, idx) => ({
          date: String(idx),
          label: `Hari ${idx + 1}`,
          revenue: 0,
          transactions_count: 0,
          height: h,
          is_peak: idx === 4,
        }));

  const focusedDayIdx = hoveredDayIdx ?? pinnedDayIdx;
  const focusedDay = focusedDayIdx !== null ? sevenDaysBars[focusedDayIdx] : null;

  const txCard = data?.cards.transactions ?? {
    this_month: 0,
    last_month: 0,
    growth_pct: 0,
    date_ticks: ['1', '8', '16', '25'],
  };

  const handleExportStats = () => {
    const lines: string[] = [];
    const escape = (val: string | number) => {
      const s = String(val ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    lines.push(`RINGKASAN DASHBOARD NERACA POS (${selectedYear})`);
    lines.push(['Metrik', 'Bulan Ini', 'Bulan Lalu', 'Pertumbuhan (%)'].map(escape).join(','));
    lines.push(
      ['Total Omzet', revenueCard.this_month, revenueCard.last_month, `${revenueCard.growth_pct}%`]
        .map(escape)
        .join(',')
    );
    lines.push(
      ['Total Transaksi', txCard.this_month, txCard.last_month, `${txCard.growth_pct}%`]
        .map(escape)
        .join(',')
    );
    lines.push(
      [
        'Total Member Aktif',
        membersCard.total_members,
        `${membersCard.last_month_member_tx} transaksi bulan lalu`,
        `${membersCard.growth_pct}%`,
      ]
        .map(escape)
        .join(',')
    );

    lines.push('');
    lines.push('ANALITIK PENJUALAN BULANAN');
    lines.push(
      ['Bulan', 'Transaksi', 'Omzet (Rp)', 'Target (Rp)', 'Pencapaian (%)'].map(escape).join(',')
    );
    monthlyBars.forEach((b) => {
      lines.push(
        [b.month, b.transactions_count, b.revenue, b.target, `${b.achievement_pct}%`]
          .map(escape)
          .join(',')
      );
    });

    lines.push('');
    lines.push('PENJUALAN PRODUK TERLARIS');
    lines.push(
      ['Produk', 'Stok Saat Ini', 'Harga', 'Diskon (%)', 'Qty Terjual'].map(escape).join(',')
    );
    topProducts.forEach((p) => {
      lines.push(
        [p.name, p.stock, p.price, `${p.discount_percent}%`, p.sold].map(escape).join(',')
      );
    });

    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `statistik_overview_${selectedYear}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div ref={menuContainerRef} className="grid grid-cols-1 xl:grid-cols-12 gap-5 pb-6">
      {/* Left Column (8 cols) */}
      <div className="xl:col-span-8 flex flex-col gap-5">
        {/* Sales Analytics Card */}
        <section
          style={stagger(0)}
          className="bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] animate-fade-in-up"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-[#1c1c1e]">Sales Analytics</h2>
                {isLoading && <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin" />}
              </div>
              <div className="flex flex-wrap items-center gap-4 mt-1 text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#7c6fd6]" />
                  Penjualan
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#ede9fe]" />
                  Target:{' '}
                  <b className="text-slate-600">
                    {formatCompactRp(targetConfig.effective_target)}/bln
                  </b>{' '}
                  <span className="text-[11px] text-slate-400">
                    ({targetConfig.mode === 'manual' ? 'Manual' : 'Auto Benchmark'})
                  </span>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={openTargetModal}
                className="px-3.5 py-2 rounded-full bg-[#F5F6FA] hover:bg-slate-200/70 text-xs font-medium text-[#1c1c1e] flex items-center gap-1.5 transition cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#7c6fd6]" />
                Atur Target
              </button>

              <select
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(Number(e.target.value));
                  setPinnedMonth(null);
                }}
                className="px-4 py-2 rounded-full border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 focus:outline-none cursor-pointer bg-white"
              >
                <option value={currentYear}>Tahun ini ({currentYear})</option>
                <option value={currentYear - 1}>Tahun lalu ({currentYear - 1})</option>
              </select>
            </div>
          </div>

          {focusedBar && (
            <div className="mb-3 px-4 py-2.5 rounded-2xl bg-[#F5F6FA] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-[#1c1c1e] text-white font-semibold">
                  {focusedBar.month} {selectedYear}
                </span>
                <span className="text-slate-500">
                  Omzet: <b className="text-[#1c1c1e]">{formatRp(focusedBar.revenue)}</b>
                </span>
                <span className="text-slate-300">•</span>
                <span className="text-slate-500">
                  Transaksi: <b className="text-[#1c1c1e]">{focusedBar.transactions_count}</b>
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`font-semibold ${
                    focusedBar.achievement_pct >= 100
                      ? 'text-emerald-600'
                      : focusedBar.achievement_pct >= 50
                      ? 'text-[#7c6fd6]'
                      : 'text-slate-500'
                  }`}
                >
                  {focusedBar.achievement_pct}% dari target ({formatCompactRp(focusedBar.target)})
                </span>
                {pinnedMonth === focusedBar.month_num && (
                  <button
                    type="button"
                    onClick={() => setPinnedMonth(null)}
                    className="text-[11px] text-slate-400 hover:text-[#1c1c1e] underline cursor-pointer"
                  >
                    Lepas Pin
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="h-48 flex items-end justify-between gap-2 sm:gap-3 pt-6 relative">
            {monthlyBars.map((bar, index) => {
              const isHovered = hoveredMonth === bar.month_num;
              const isPinned = pinnedMonth === bar.month_num;
              const isHighlighted = isHovered || isPinned || (pinnedMonth === null && bar.active);

              return (
                <div
                  key={bar.month}
                  onMouseEnter={() => setHoveredMonth(bar.month_num)}
                  onMouseLeave={() => setHoveredMonth(null)}
                  onClick={() =>
                    setPinnedMonth((prev) => (prev === bar.month_num ? null : bar.month_num))
                  }
                  style={stagger(100 + index * 50)}
                  className="relative flex-1 flex flex-col items-center gap-2 group cursor-pointer select-none animate-fade-in-up"
                >
                  {isHovered && (
                    <div className="absolute -top-14 left-1/2 -translate-x-1/2 z-20 bg-[#1c1c1e] text-white text-[10px] rounded-xl px-2.5 py-1.5 shadow-lg whitespace-nowrap pointer-events-none">
                      <div className="font-semibold">
                        {bar.month} {selectedYear} · {bar.achievement_pct}%
                      </div>
                      <div className="text-slate-300">{formatRp(bar.revenue)}</div>
                    </div>
                  )}

                  <div className="w-full max-w-[28px] h-36 flex flex-col justify-end gap-1">
                    <div
                      style={{
                        height: `${mounted ? bar.striped : 0}%`,
                        transition: barTransition(100 + index * 50),
                      }}
                      className={`w-full rounded-t-lg rounded-b-sm ${
                        isHighlighted ? 'bg-[#dcd6f7]' : 'bg-[#ede9fe]'
                      }`}
                    />
                    <div
                      style={{
                        height: `${mounted ? bar.solid : 0}%`,
                        transition: barTransition(100 + index * 50),
                      }}
                      className={`w-full rounded-lg ${
                        isPinned
                          ? 'bg-[#1c1c1e]'
                          : isHighlighted
                          ? 'bg-[#7c6fd6]'
                          : 'bg-[#d4cdf7] group-hover:bg-[#7c6fd6]'
                      }`}
                    />
                  </div>
                  <span
                    className={`text-[11px] ${
                      isHighlighted ? 'font-semibold text-[#1c1c1e]' : 'text-slate-400'
                    }`}
                  >
                    {bar.month}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Middle Row: Donut + Last Activity */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          {/* Payment Share */}
          <section
            style={stagger(100)}
            className="md:col-span-5 bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col justify-between relative animate-fade-in-up"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#1c1c1e]">Metode Bayar</h2>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu((prev) => (prev === 'payment' ? null : 'payment'))}
                  className="w-7 h-7 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-[#1c1c1e] transition cursor-pointer"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>
                {openMenu === 'payment' && (
                  <div className="absolute right-0 top-8 z-30 w-52 bg-white text-[#1c1c1e] rounded-2xl shadow-xl border border-slate-100 py-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenu(null);
                        navigate('/reports');
                      }}
                      className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center justify-between cursor-pointer"
                    >
                      <span>Buka Laporan Pembayaran</span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-center my-2">
              <div
                style={{ background: donutGradient }}
                className="w-36 h-36 rounded-full p-[14px] flex items-center justify-center"
              >
                <div className="w-full h-full rounded-full bg-white flex flex-col items-center justify-center text-center px-2">
                  <span className="text-xl font-bold text-[#1c1c1e]">
                    {activePayment ? `${activePayment.percentage}%` : '0%'}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 truncate max-w-full">
                    {activePayment ? activePayment.name : 'Belum ada'}
                  </span>
                  {activePayment && (
                    <span className="text-[10px] text-[#7c6fd6] font-semibold mt-0.5">
                      {formatCompactRp(activePayment.net_amount)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-xs text-slate-500 mt-3">
              {paymentShare.length === 0 ? (
                <span className="text-slate-400">Belum ada transaksi</span>
              ) : (
                paymentShare.slice(0, 4).map((pm, idx) => (
                  <button
                    key={pm.payment_method_id}
                    type="button"
                    style={stagger(350 + idx * 80)}
                    onMouseEnter={() => setHoveredPaymentIdx(idx)}
                    onMouseLeave={() => setHoveredPaymentIdx(null)}
                    onClick={() =>
                      setHoveredPaymentIdx((prev) => (prev === idx ? null : idx))
                    }
                    className={`animate-fade-in-up flex items-center gap-1.5 px-2 py-0.5 rounded-full transition cursor-pointer ${
                      hoveredPaymentIdx === idx
                        ? 'bg-[#F5F6FA] text-[#1c1c1e] font-semibold'
                        : 'hover:text-[#1c1c1e]'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                      className="w-2 h-2 rounded-full"
                    />
                    {pm.name}
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Last Activity */}
          <section
            style={stagger(200)}
            className="md:col-span-7 bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] animate-fade-in-up"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#1c1c1e]">Aktivitas Terakhir</h2>
              <Link
                to="/reports"
                title="Lihat semua riwayat transaksi"
                className="text-slate-400 hover:text-[#1c1c1e] transition"
              >
                <ArrowUpRight className="w-4 h-4" />
              </Link>
            </div>

            {lastActivities.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Belum ada aktivitas transaksi terbaru.
              </div>
            ) : (
              <div className="space-y-3.5">
                {lastActivities.map((act, idx) => (
                  <div
                    key={`${act.code}-${idx}`}
                    className="flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-[#F5F6FA] text-xs font-semibold text-[#1c1c1e] flex items-center justify-center shrink-0">
                        {act.initials}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#1c1c1e] truncate">{act.name}</div>
                        <div
                          className={`text-xs ${
                            act.status === 'Refund' || act.status === 'Void'
                              ? 'text-rose-500'
                              : 'text-emerald-600'
                          }`}
                        >
                          {act.status}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs text-slate-400 font-mono hidden sm:inline">
                      {act.code}
                    </span>
                    <span className="text-sm font-semibold text-[#1c1c1e] whitespace-nowrap">
                      {formatRp(Number(act.amount))}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Product Sales Table */}
        <section
          style={stagger(300)}
          className="bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] animate-fade-in-up"
        >
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[#1c1c1e]">Penjualan Produk</h2>
            <Link
              to="/reports"
              title="Lihat laporan per produk"
              className="text-slate-400 hover:text-[#1c1c1e] transition"
            >
              <ArrowUpRight className="w-4 h-4" />
            </Link>
          </div>

          <div className="overflow-x-auto">
            {topProducts.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                Belum ada penjualan produk pada periode ini.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs text-slate-400 border-b border-slate-100">
                    <th className="pb-3 font-medium">Produk</th>
                    <th className="pb-3 font-medium">Stok</th>
                    <th className="pb-3 font-medium">Harga</th>
                    <th className="pb-3 font-medium">Diskon</th>
                    <th className="pb-3 font-medium text-right">Terjual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topProducts.map((p) => (
                    <tr key={`${p.variant_id}-${p.name}`}>
                      <td className="py-3.5 font-medium text-[#1c1c1e]">{p.name}</td>
                      <td className="py-3.5 text-slate-600">{Number(p.stock)}</td>
                      <td className="py-3.5 text-slate-600">{formatRp(Number(p.price))}</td>
                      <td className="py-3.5 text-emerald-600 font-medium">
                        {Number(p.discount_percent)}%
                      </td>
                      <td className="py-3.5 text-right font-semibold text-[#1c1c1e]">
                        {Number(p.sold)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>

      {/* Right Column (4 cols) */}
      <div className="xl:col-span-4 flex flex-col gap-5">
        {/* Dark Card: Total Customers / Members */}
        <section
          style={stagger(100)}
          className="bg-[#1c1c1e] text-white rounded-[24px] p-6 shadow-[0_10px_30px_rgba(20,20,40,0.12)] relative animate-fade-in-up"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-sm text-slate-300">Total Member</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-slate-300">
                {memberScope === 'month' ? 'Rasio Bulan Ini' : `Rasio ${selectedYear}`}
              </span>
            </div>

            {/* Dropdown Titik Tiga: Total Member */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((prev) => (prev === 'members' ? null : 'members'))}
                className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-white transition cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {openMenu === 'members' && (
                <div className="absolute right-0 top-8 z-30 w-56 bg-white text-[#1c1c1e] rounded-2xl shadow-xl border border-slate-100 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setMemberScope((prev) => (prev === 'month' ? 'year' : 'month'));
                      setOpenMenu(null);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center gap-2 cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5 text-[#7c6fd6]" />
                    <span>
                      Tampilkan Rasio{' '}
                      {memberScope === 'month' ? `Tahun ${selectedYear}` : 'Bulan Ini'}
                    </span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      navigate('/members');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center justify-between cursor-pointer font-medium"
                  >
                    <span className="flex items-center gap-2">
                      <Users className="w-3.5 h-3.5 text-slate-500" />
                      Kelola Data Member
                    </span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-baseline gap-2.5 mt-3">
            <span className="text-3xl font-semibold">
              {membersCard.total_members.toLocaleString('id-ID')}
            </span>
            <span
              className={`inline-flex items-center gap-1 text-xs font-medium ${
                membersCard.growth_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {membersCard.growth_pct >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              {Math.abs(membersCard.growth_pct)}%
            </span>
          </div>

          {/* Sub-teks dinamis saat segmen Member / Umum di-hover atau diklik */}
          <p className="text-xs text-slate-400 mt-1 min-h-[18px]">
            {selectedSegment === 'member' ? (
              <span className="text-emerald-300 font-medium">
                Member: {activeMemberTx} transaksi · {formatRp(activeMemberRev)}
              </span>
            ) : selectedSegment === 'general' ? (
              <span className="text-white font-medium">
                Pelanggan Umum: {activeGeneralTx} transaksi · {formatRp(activeGeneralRev)}
              </span>
            ) : (
              `${membersCard.this_month_member_tx} transaksi bulan ini (${membersCard.last_month_member_tx} bulan lalu)`
            )}
          </p>

          {/* Bar Rasio Interaktif */}
          <div className="mt-5 flex items-center gap-2">
            <button
              type="button"
              onMouseEnter={() => setSelectedSegment('member')}
              onMouseLeave={() => setSelectedSegment(null)}
              onClick={() =>
                setSelectedSegment((prev) => (prev === 'member' ? null : 'member'))
              }
              style={{ width: `${memberBarWidth}%` }}
              className={`h-9 rounded-xl flex items-center px-3 text-xs font-medium transition-all cursor-pointer ${
                selectedSegment === 'member'
                  ? 'bg-[#7c6fd6] text-white ring-2 ring-white/40'
                  : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              {activeMemberSharePct}%
            </button>
            <button
              type="button"
              onMouseEnter={() => setSelectedSegment('general')}
              onMouseLeave={() => setSelectedSegment(null)}
              onClick={() =>
                setSelectedSegment((prev) => (prev === 'general' ? null : 'general'))
              }
              style={{ width: `${generalBarWidth}%` }}
              className={`h-9 rounded-xl flex items-center justify-end px-3 text-xs font-semibold transition-all cursor-pointer ${
                selectedSegment === 'general'
                  ? 'bg-white text-[#1c1c1e] ring-2 ring-[#7c6fd6]'
                  : 'bg-white/95 hover:bg-white text-[#1c1c1e]'
              }`}
            >
              {activeGeneralSharePct}%
            </button>
          </div>

          {/* Label bawah bersih tanpa angka trx */}
          <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2.5">
            <button
              type="button"
              onMouseEnter={() => setSelectedSegment('member')}
              onMouseLeave={() => setSelectedSegment(null)}
              onClick={() =>
                setSelectedSegment((prev) => (prev === 'member' ? null : 'member'))
              }
              className={`cursor-pointer hover:text-white ${
                selectedSegment === 'member' ? 'text-white font-semibold' : ''
              }`}
            >
              • Member
            </button>
            <button
              type="button"
              onMouseEnter={() => setSelectedSegment('general')}
              onMouseLeave={() => setSelectedSegment(null)}
              onClick={() =>
                setSelectedSegment((prev) => (prev === 'general' ? null : 'general'))
              }
              className={`cursor-pointer hover:text-white ${
                selectedSegment === 'general' ? 'text-white font-semibold' : ''
              }`}
            >
              • Umum
            </button>
          </div>
        </section>

        {/* Lavender Gradient Card: Total Revenue */}
        <section
          style={stagger(200)}
          className="rounded-[24px] p-6 bg-gradient-to-br from-[#7c83db] via-[#9b93e0] to-[#d9c2cb] text-white shadow-[0_4px_24px_rgba(20,20,40,0.05)] relative animate-fade-in-up"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm text-white/90">Total Omzet (Bulan Ini)</span>

            {/* Dropdown Titik Tiga: Total Omzet */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((prev) => (prev === 'revenue' ? null : 'revenue'))}
                className="w-7 h-7 rounded-full hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white transition cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {openMenu === 'revenue' && (
                <div className="absolute right-0 top-8 z-30 w-56 bg-white text-[#1c1c1e] rounded-2xl shadow-xl border border-slate-100 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setShowExactRevenue((prev) => !prev);
                      setOpenMenu(null);
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center gap-2 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#7c6fd6]" />
                    <span>
                      {showExactRevenue
                        ? 'Tampilkan Format Ringkas (jt)'
                        : 'Tampilkan Nominal Penuh (Rp)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      openTargetModal();
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center gap-2 cursor-pointer"
                  >
                    <Target className="w-3.5 h-3.5 text-[#7c6fd6]" />
                    <span>Atur Target Omzet Bulanan</span>
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      navigate('/reports');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center justify-between cursor-pointer font-medium"
                  >
                    <span>Buka Detail Laporan Omzet</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-baseline gap-2 mt-3">
            <button
              type="button"
              onClick={() => setShowExactRevenue((prev) => !prev)}
              title="Klik untuk mengganti format ringkas / penuh"
              className={`${
                showExactRevenue ? 'text-2xl' : 'text-3xl'
              } font-semibold text-left cursor-pointer hover:opacity-90 transition`}
            >
              {showExactRevenue
                ? formatRp(revenueCard.this_month)
                : formatCompactRp(revenueCard.this_month)}
            </button>
            <span className="text-xs font-medium text-white/90">
              {revenueCard.growth_pct >= 0
                ? `+${revenueCard.growth_pct}%`
                : `${revenueCard.growth_pct}%`}
            </span>
          </div>

          {/* Sub-teks dinamis: tampilkan info hari saat bar 7-hari di-hover/klik */}
          <div className="flex items-center justify-between text-xs text-white/85 mt-1 min-h-[18px]">
            {focusedDay ? (
              <span className="font-medium text-white">
                {focusedDay.label}: {formatRp(focusedDay.revenue)} (
                {focusedDay.transactions_count ?? 0} transaksi)
              </span>
            ) : (
              <span>
                {showExactRevenue
                  ? formatRp(revenueCard.last_month)
                  : formatCompactRp(revenueCard.last_month)}{' '}
                bulan lalu
              </span>
            )}
            {pinnedDayIdx !== null && (
              <button
                type="button"
                onClick={() => setPinnedDayIdx(null)}
                className="text-[11px] text-white underline cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>

          {/* Mini Bar 7 Hari Terakhir Interaktif (Hover Tooltip + Klik Pin) */}
          <div className="mt-6 h-16 flex items-end gap-2 relative">
            {sevenDaysBars.map((d, i) => {
              const isDayHovered = hoveredDayIdx === i;
              const isDayPinned = pinnedDayIdx === i;
              const isDayActive =
                isDayHovered || isDayPinned || (pinnedDayIdx === null && d.is_peak);

              return (
                <div
                  key={d.date || i}
                  onMouseEnter={() => setHoveredDayIdx(i)}
                  onMouseLeave={() => setHoveredDayIdx(null)}
                  onClick={() => setPinnedDayIdx((prev) => (prev === i ? null : i))}
                  style={{
                    height: `${mounted ? d.height : 0}%`,
                    transition: barTransition(300 + i * 50),
                  }}
                  className={`relative flex-1 rounded-md cursor-pointer ${
                    isDayActive ? 'bg-[#1c1c1e]' : 'bg-white/85 hover:bg-white'
                  }`}
                >
                  {isDayHovered && (
                    <div className="absolute -top-11 left-1/2 -translate-x-1/2 z-20 bg-[#1c1c1e] text-white text-[10px] rounded-lg px-2 py-1 shadow-md whitespace-nowrap pointer-events-none">
                      <div className="font-semibold">{d.label}</div>
                      <div className="text-slate-300">{formatCompactRp(d.revenue)}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] text-white/75 mt-1.5">
            <span>{sevenDaysBars[0]?.label}</span>
            <span>7 Hari Terakhir</span>
            <span>{sevenDaysBars[sevenDaysBars.length - 1]?.label}</span>
          </div>
        </section>

        {/* Soft Peach Gradient Card: Total Orders */}
        <section
          style={stagger(300)}
          className="rounded-[24px] p-6 bg-gradient-to-br from-[#fbf9f7] via-[#f5eae3] to-[#ead9d2] text-[#1c1c1e] shadow-[0_4px_24px_rgba(20,20,40,0.04)] relative animate-fade-in-up"
        >
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-600">Total Transaksi (Bulan Ini)</span>

            {/* Dropdown Titik Tiga: Total Transaksi */}
            <div className="relative">
              <button
                type="button"
                onClick={() =>
                  setOpenMenu((prev) => (prev === 'transactions' ? null : 'transactions'))
                }
                className="w-7 h-7 rounded-full hover:bg-black/5 flex items-center justify-center text-slate-500 hover:text-[#1c1c1e] transition cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {openMenu === 'transactions' && (
                <div className="absolute right-0 top-8 z-30 w-52 bg-white text-[#1c1c1e] rounded-2xl shadow-xl border border-slate-100 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      navigate('/pos');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center justify-between cursor-pointer"
                  >
                    <span>Buka Layar Kasir (POS)</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      navigate('/reports');
                    }}
                    className="w-full px-3.5 py-2 text-left hover:bg-[#F5F6FA] flex items-center justify-between cursor-pointer font-medium"
                  >
                    <span>Riwayat Transaksi Lengkap</span>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-baseline gap-2 mt-3">
            <span className="text-3xl font-semibold">
              {txCard.this_month.toLocaleString('id-ID')}
            </span>
            <span
              className={`text-xs font-medium ${
                txCard.growth_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'
              }`}
            >
              {txCard.growth_pct >= 0 ? `+${txCard.growth_pct}%` : `${txCard.growth_pct}%`}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {txCard.last_month.toLocaleString('id-ID')} transaksi bulan lalu
          </p>

          <div className="mt-6 h-12 border-b border-slate-300/60 flex items-end justify-between text-[11px] text-slate-500 pb-1">
            {txCard.date_ticks.map((tick) => (
              <span key={tick}>{tick}</span>
            ))}
          </div>
        </section>

        {/* Dark CTA Button */}
        <button
          type="button"
          onClick={handleExportStats}
          style={stagger(400)}
          className="animate-fade-in-up w-full h-13 rounded-[20px] bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(20,20,40,0.12)] transition cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Export Statistik
        </button>
      </div>

      {/* MODAL ATUR TARGET PENJUALAN BULANAN */}
      {targetModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Target className="w-5 h-5 text-[#7c6fd6]" />
                <h3 className="text-base font-semibold text-[#1c1c1e]">
                  Atur Target Penjualan Bulanan
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTargetModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveTargetMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-2 gap-2 bg-[#F5F6FA] p-1.5 rounded-2xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setTargetModeInput('auto')}
                  className={`h-9 rounded-xl transition cursor-pointer ${
                    targetModeInput === 'auto'
                      ? 'bg-[#1c1c1e] text-white'
                      : 'text-slate-600 hover:text-[#1c1c1e]'
                  }`}
                >
                  Otomatis (Benchmark)
                </button>
                <button
                  type="button"
                  onClick={() => setTargetModeInput('manual')}
                  className={`h-9 rounded-xl transition cursor-pointer ${
                    targetModeInput === 'manual'
                      ? 'bg-[#1c1c1e] text-white'
                      : 'text-slate-600 hover:text-[#1c1c1e]'
                  }`}
                >
                  Set Manual (Rp)
                </button>
              </div>

              {targetModeInput === 'auto' ? (
                <div className="p-4 rounded-2xl bg-[#F5F6FA] text-xs text-slate-600 space-y-1.5">
                  <div className="font-semibold text-[#1c1c1e]">
                    Target Benchmark Saat Ini: {formatRp(targetConfig.benchmark_target)} / bulan
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Dihitung otomatis dari rata-rata omzet bulanan historis toko Anda ditambah
                    margin pertumbuhan +10%.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">
                    Nominal Target Bulanan (Rp) *
                  </label>
                  <input
                    type="number"
                    min={100000}
                    step={50000}
                    required
                    value={targetAmountInput}
                    onChange={(e) => setTargetAmountInput(e.target.value)}
                    placeholder="Contoh: 15000000"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-semibold text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Rekomendasi benchmark historis: {formatRp(targetConfig.benchmark_target)}
                  </p>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTargetModalOpen(false)}
                  className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveTargetMutation.isPending}
                  className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium cursor-pointer"
                >
                  {saveTargetMutation.isPending ? 'Menyimpan...' : 'Simpan Target'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}