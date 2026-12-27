import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import { api } from '../../lib/api';

interface Props {
  tab: 'receivables' | 'wallets';
  startDate: string;
  endDate: string;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

function exportSheet(
  filenameBase: string,
  format: 'xlsx' | 'csv',
  sheetName: string,
  rows: Record<string, string | number>[]
) {
  const ws = XLSX.utils.json_to_sheet(rows);
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filenameBase}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, `${filenameBase}.xlsx`);
  }
}

export function MemberFinanceReports({ tab, startDate, endDate }: Props) {
  const [departmentId, setDepartmentId] = useState('');
  const [search, setSearch] = useState('');

  const params = {
    start_date: startDate,
    end_date: endDate,
    department_id: departmentId || undefined,
    search: search.trim() || undefined,
  };
  const suffix = `${startDate}_sd_${endDate}`;

  const { data: recData, isLoading: loadingRec } = useQuery<any>({
    queryKey: ['report-adv-receivables', params],
    enabled: tab === 'receivables',
    queryFn: async () => (await api.get('/reports/members/receivables', { params })).data?.data,
  });

  const { data: walData, isLoading: loadingWal } = useQuery<any>({
    queryKey: ['report-adv-wallets', params],
    enabled: tab === 'wallets',
    queryFn: async () => (await api.get('/reports/members/wallets', { params })).data?.data,
  });

  const departments = ((tab === 'receivables' ? recData?.departments : walData?.departments) ?? []) as {
    id: number;
    code: string;
    name: string;
  }[];

  const isLoading = tab === 'receivables' ? loadingRec : loadingWal;

  const handleExport = (format: 'xlsx' | 'csv') => {
    if (tab === 'receivables') {
      const rows = ((recData?.members ?? []) as any[]).map((m) => ({
        'No. Member': m.member_no,
        NIP: m.employee_no ?? '-',
        Nama: m.name,
        Departemen: m.department_name,
        'Limit Kasbon': m.credit_limit,
        'Piutang Aktif': m.credit_used,
        'Sudah Ditagih': m.billed_outstanding,
        'Belum Ditagih': m.unbilled,
        'Jatuh Tempo': m.overdue_total,
        'JT 1-30 hr': m.aging?.d1_30 ?? 0,
        'JT 31-60 hr': m.aging?.d31_60 ?? 0,
        'JT 61-90 hr': m.aging?.d61_90 ?? 0,
        'JT >90 hr': m.aging?.d90_plus ?? 0,
        'Ledger Kasbon': m.ledger_credit_used,
        Selisih: m.diff,
      }));
      exportSheet(`laporan_piutang_member_${suffix}`, format, 'Piutang Member', rows);
    } else {
      const rows = ((walData?.members ?? []) as any[]).map((m) => ({
        'No. Member': m.member_no,
        NIP: m.employee_no ?? '-',
        Nama: m.name,
        Departemen: m.department_name,
        'Saldo Akhir': m.balance,
        'Top-Up Periode': m.period_topup,
        'Belanja POS': m.period_payment,
        'Bayar Kasbon': m.period_credit_payment,
        'Refund Retur': m.period_refund,
        'Ledger Saldo': m.ledger_balance,
        Selisih: m.diff,
      }));
      exportSheet(`laporan_saldo_member_${suffix}`, format, 'Saldo Member', rows);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Departemen, Search & Ekspor */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-60">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama / no. member / NIP..."
              className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
            />
          </div>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="h-9 px-3 rounded-xl bg-[#F5F6FA] text-xs font-medium text-[#1c1c1e] focus:outline-none"
          >
            <option value="">Semua Departemen</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.code})
              </option>
            ))}
          </select>
          <span className="text-[10px] text-slate-400">
            Saldo lintas outlet (per tenant)
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="h-8 px-3 rounded-lg bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> .XLSX
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="h-8 px-3 rounded-lg bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> .CSV
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Memuat laporan keuangan member...
        </div>
      ) : tab === 'receivables' ? (
        (() => {
          const s = recData?.summary ?? {};
          const aging = recData?.aging_totals ?? {};
          const pSum = recData?.period_summary ?? {};
          const members = (recData?.members ?? []) as any[];
          const payBreakdown = (recData?.payment_breakdown ?? []) as any[];
          const isMismatch = Number(s.mismatch_count ?? 0) > 0;

          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-amber-50">
                  <div className="text-[11px] text-amber-700">Total Piutang Aktif</div>
                  <div className="text-lg font-bold text-amber-800 mt-0.5">
                    {formatRp(Number(s.total_credit_used ?? 0))}
                  </div>
                  <div className="text-[10px] text-amber-700 mt-0.5">
                    {Number(s.members_with_debt_count ?? 0)} member · Terpakai {Number(s.utilization_pct ?? 0).toFixed(1)}% dari plafon
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-rose-50">
                  <div className="text-[11px] text-rose-600">Lewat Jatuh Tempo</div>
                  <div className="text-lg font-bold text-rose-700 mt-0.5">
                    {formatRp(Number(s.overdue_total ?? 0))}
                  </div>
                  <div className="text-[10px] text-rose-600 mt-0.5">
                    {Number(s.overdue_bills_count ?? 0)} tagihan melewati jatuh tempo
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[#F5F6FA]">
                  <div className="text-[11px] text-slate-500">Belum Ditagihkan</div>
                  <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">
                    {formatRp(Number(s.total_unbilled ?? 0))}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Sudah ditagih: {formatRp(Number(s.total_billed_outstanding ?? 0))}
                  </div>
                </div>
                <div className={`p-4 rounded-2xl ${isMismatch ? 'bg-rose-50' : 'bg-emerald-50'}`}>
                  <div className={`text-[11px] flex items-center gap-1 ${isMismatch ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {isMismatch ? <ShieldAlert className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    Rekonsiliasi Ledger
                  </div>
                  <div className={`text-lg font-bold mt-0.5 ${isMismatch ? 'text-rose-700' : 'text-emerald-800'}`}>
                    {isMismatch ? `${s.mismatch_count} Selisih` : 'Cocok'}
                  </div>
                  <div className={`text-[10px] mt-0.5 ${isMismatch ? 'text-rose-600' : 'text-emerald-700'}`}>
                    Ledger: {formatRp(Number(s.ledger_total ?? 0))}
                  </div>
                </div>
              </div>

              {/* Aging Buckets & Arus Periode */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center">
                {[
                  { label: 'Belum Ditagih', val: aging.unbilled, cls: 'bg-slate-50 text-slate-700' },
                  { label: 'Belum JT', val: aging.current, cls: 'bg-emerald-50 text-emerald-700' },
                  { label: '1–30 Hari', val: aging.d1_30, cls: 'bg-amber-50 text-amber-700' },
                  { label: '31–60 Hari', val: aging.d31_60, cls: 'bg-orange-50 text-orange-700' },
                  { label: '61–90 Hari', val: aging.d61_90, cls: 'bg-rose-50 text-rose-600' },
                  { label: '> 90 Hari', val: aging.d90_plus, cls: 'bg-rose-100 text-rose-800' },
                ].map((b) => (
                  <div key={b.label} className={`p-3 rounded-xl ${b.cls}`}>
                    <div className="text-[10px] font-medium opacity-80">{b.label}</div>
                    <div className="text-xs font-bold mt-0.5">{formatRp(Number(b.val ?? 0))}</div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-2xl bg-[#F5F6FA] text-xs">
                <span className="font-semibold text-[#1c1c1e]">Mutasi Periode:</span>
                <span className="text-rose-600">Kasbon Baru: +{formatRp(Number(pSum.charges ?? 0))}</span>
                <span className="text-emerald-700">Pelunasan: -{formatRp(Number(pSum.payments ?? 0))}</span>
                <span className="text-amber-700">Retur/Void: -{formatRp(Number(pSum.refunds ?? 0) + Number(pSum.reversals ?? 0))}</span>
                {payBreakdown.length > 0 && (
                  <span className="text-slate-500">
                    ({payBreakdown.map((p) => `${p.name}: ${formatRp(p.total_amount)}`).join(' · ')})
                  </span>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-100 rounded-2xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F5F6FA]">
                    <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3">Member & Dept</th>
                      <th className="py-2.5 px-3 text-right">Piutang Aktif / Limit</th>
                      <th className="py-2.5 px-3 text-right">Belum Ditagih</th>
                      <th className="py-2.5 px-3 text-right">Jatuh Tempo</th>
                      <th className="py-2.5 px-3 text-right">Mutasi Periode</th>
                      <th className="py-2.5 px-3 text-center">Ledger</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {members.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          Tidak ada piutang member pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      members.map((m) => (
                        <tr key={m.member_id} className="hover:bg-[#F5F6FA]/60">
                          <td className="py-3 px-3">
                            <div className="font-semibold text-[#1c1c1e]">{m.name}</div>
                            <div className="text-[10px] text-slate-400">
                              <span className="font-mono">{m.member_no}</span> · {m.department_name}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="font-bold text-amber-700">{formatRp(m.credit_used)}</div>
                            <div className="text-[10px] text-slate-400">Limit {formatRp(m.credit_limit)}</div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap text-slate-600">
                            {formatRp(m.unbilled)}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap font-semibold text-rose-600">
                            {m.overdue_total > 0 ? formatRp(m.overdue_total) : '-'}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap text-[11px]">
                            <span className="text-rose-600">+{formatRp(m.period_charge)}</span>
                            <span className="text-slate-300 mx-1">/</span>
                            <span className="text-emerald-700">-{formatRp(m.period_payment)}</span>
                          </td>
                          <td className="py-3 px-3 text-center">
                            {m.diff === 0 ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                                Cocok
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[10px] font-semibold inline-flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" /> {formatRp(m.diff)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()
      ) : (
        (() => {
          const s = walData?.summary ?? {};
          const topupByMethod = (walData?.topup_by_method ?? []) as any[];
          const members = (walData?.members ?? []) as any[];
          const isMismatch = Number(s.mismatch_count ?? 0) > 0;

          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-2xl bg-emerald-50">
                  <div className="text-[11px] text-emerald-700 flex items-center gap-1">
                    <Wallet className="w-3.5 h-3.5" /> Liabilitas Saldo Aktif
                  </div>
                  <div className="text-lg font-bold text-emerald-800 mt-0.5">
                    {formatRp(Number(s.total_liability_balance ?? 0))}
                  </div>
                  <div className="text-[10px] text-emerald-700 mt-0.5">
                    {Number(s.members_with_balance_count ?? 0)} dari {Number(s.total_members_count ?? 0)} member bersaldo
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[#F5F6FA]">
                  <div className="text-[11px] text-slate-500">Top-Up Periode</div>
                  <div className="text-lg font-bold text-[#7c6fd6] mt-0.5">
                    +{formatRp(Number(s.topup_total ?? 0))}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    Tunai: {formatRp(Number(s.topup_cash ?? 0))} · Non-tunai: {formatRp(Number(s.topup_non_cash ?? 0))}
                  </div>
                </div>
                <div className="p-4 rounded-2xl bg-[#F5F6FA]">
                  <div className="text-[11px] text-slate-500">Pemakaian Saldo Periode</div>
                  <div className="text-lg font-bold text-rose-600 mt-0.5">
                    -{formatRp(Number(s.pos_payment_total ?? 0) + Number(s.credit_payment_total ?? 0))}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5">
                    POS: {formatRp(Number(s.pos_payment_total ?? 0))} · Bayar Kasbon: {formatRp(Number(s.credit_payment_total ?? 0))}
                  </div>
                </div>
                <div className={`p-4 rounded-2xl ${isMismatch ? 'bg-rose-50' : 'bg-emerald-50'}`}>
                  <div className={`text-[11px] flex items-center gap-1 ${isMismatch ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {isMismatch ? <ShieldAlert className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    Rekonsiliasi Ledger
                  </div>
                  <div className={`text-lg font-bold mt-0.5 ${isMismatch ? 'text-rose-700' : 'text-emerald-800'}`}>
                    {isMismatch ? `${s.mismatch_count} Selisih` : 'Cocok'}
                  </div>
                  <div className={`text-[10px] mt-0.5 ${isMismatch ? 'text-rose-600' : 'text-emerald-700'}`}>
                    Ledger: {formatRp(Number(s.ledger_balance_total ?? 0))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-2xl bg-[#F5F6FA] text-xs">
                <span className="font-semibold text-[#1c1c1e]">Arus Saldo:</span>
                <span>Awal: <b>{formatRp(Number(s.opening_balance ?? 0))}</b></span>
                <span className="text-emerald-700">Refund/Void: +{formatRp(Number(s.refund_total ?? 0) + Number(s.reversal_total ?? 0))}</span>
                <span>Akhir (per {endDate}): <b>{formatRp(Number(s.closing_balance_ledger ?? 0))}</b></span>
                {topupByMethod.length > 0 && (
                  <span className="text-slate-500">
                    (Top-up: {topupByMethod.map((p) => `${p.name}: ${formatRp(p.total_amount)}`).join(' · ')})
                  </span>
                )}
              </div>

              <div className="overflow-x-auto border border-slate-100 rounded-2xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F5F6FA]">
                    <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3">Member & Dept</th>
                      <th className="py-2.5 px-3 text-right">Saldo Aktif</th>
                      <th className="py-2.5 px-3 text-right">Top-Up</th>
                      <th className="py-2.5 px-3 text-right">Belanja POS</th>
                      <th className="py-2.5 px-3 text-right">Bayar Kasbon</th>
                      <th className="py-2.5 px-3 text-center">Ledger</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {members.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-400">
                          Belum ada data saldo member pada filter ini.
                        </td>
                      </tr>
                    ) : (
                      members.map((m) => (
                        <tr key={m.member_id} className="hover:bg-[#F5F6FA]/60">
                          <td className="py-3 px-3">
                            <div className="font-semibold text-[#1c1c1e]">{m.name}</div>
                            <div className="text-[10px] text-slate-400">
                              <span className="font-mono">{m.member_no}</span> · {m.department_name}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                            {formatRp(m.balance)}
                          </td>
                          <td className="py-3 px-3 text-right text-[#7c6fd6] whitespace-nowrap">
                            {m.period_topup > 0 ? `+${formatRp(m.period_topup)}` : '-'}
                          </td>
                          <td className="py-3 px-3 text-right text-slate-600 whitespace-nowrap">
                            {m.period_payment > 0 ? `-${formatRp(m.period_payment)}` : '-'}
                          </td>
                          <td className="py-3 px-3 text-right text-indigo-700 whitespace-nowrap">
                            {m.period_credit_payment > 0 ? `-${formatRp(m.period_credit_payment)}` : '-'}
                          </td>
                          <td className="py-3 px-3 text-center">
                            {m.diff === 0 ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                                Cocok
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[10px] font-semibold inline-flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" /> {formatRp(m.diff)}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()
      )}
    </div>
  );
}