import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  Loader2,
  Plus,
  Receipt,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface Department {
  id: number;
  code: string;
  name: string;
}

interface PaymentMethod {
  id: number;
  name: string;
  type: string;
}

interface MemberBillRow {
  id: number;
  bill_no: string;
  member_id: number;
  period_start: string;
  period_end: string;
  total: number;
  paid: number;
  status: 'unpaid' | 'partial' | 'paid' | string;
  due_date: string | null;
  member?: {
    id: number;
    member_no: string;
    name: string;
    employee_no: string | null;
    credit_limit: number;
    department?: Department | null;
    wallet?: { credit_used: number } | null;
  };
}

interface PayrollBatch {
  id: number;
  batch_no: string;
  period: string;
  status: 'draft' | 'exported' | 'paid' | string;
  total: number;
  note: string | null;
  items_count: number;
  exported_at: string | null;
  paid_at: string | null;
  creator?: { id: number; name: string } | null;
}

interface PayrollBatchDetail extends Omit<PayrollBatch, 'items_count'> {
  items: {
    id: number;
    member_id: number;
    employee_no_snapshot: string | null;
    member_name_snapshot: string;
    department_name_snapshot: string | null;
    amount: number;
    status: 'pending' | 'paid' | string;
    paid_at: string | null;
    member?: { id: number; member_no: string; name: string; employee_no: string | null };
  }[];
}

interface Props {
  outletId: number;
  departments: Department[];
  onOpenCreditModal: (payload: {
    id: number;
    name: string;
    member_no: string;
    credit_limit: number;
    credit_used: number;
    bill_id: number;
    amount: number;
  }) => void;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const BILL_STATUS_MAP: Record<string, { label: string; cls: string }> = {
  unpaid: { label: 'Belum Lunas', cls: 'bg-rose-50 text-rose-600' },
  partial: { label: 'Sebagian', cls: 'bg-amber-50 text-amber-700' },
  paid: { label: 'Lunas', cls: 'bg-emerald-50 text-emerald-700' },
};

const BATCH_STATUS_MAP: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  exported: { label: 'Diekspor', cls: 'bg-sky-50 text-sky-700' },
  paid: { label: 'Lunas', cls: 'bg-emerald-50 text-emerald-700' },
};

const getDefaultMonthBounds = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
  return {
    period: `${y}-${m}`,
    start: `${y}-${m}-01`,
    end: `${y}-${m}-${String(lastDay).padStart(2, '0')}`,
  };
};

export function MemberBillingTab({ outletId, departments, onOpenCreditModal }: Props) {
  const queryClient = useQueryClient();
  const defaults = getDefaultMonthBounds();

  const [subTab, setSubTab] = useState<'bills' | 'payroll'>('bills');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // State Tagihan Periodik
  const [billStatusFilter, setBillStatusFilter] = useState<string>('all');
  const [periodStart, setPeriodStart] = useState(defaults.start);
  const [periodEnd, setPeriodEnd] = useState(defaults.end);
  const [dueDate, setDueDate] = useState('');
  const [billDeptId, setBillDeptId] = useState('');

  // State Batch Potong Gaji
  const [payrollPeriod, setPayrollPeriod] = useState(defaults.period);
  const [payrollDeptId, setPayrollDeptId] = useState('');
  const [includeUnbilled, setIncludeUnbilled] = useState(true);
  const [payrollNote, setPayrollNote] = useState('');

  // Modal Detail & Pay Batch
  const [detailBatchId, setDetailBatchId] = useState<number | null>(null);
  const [payingBatch, setPayingBatch] = useState<PayrollBatch | null>(null);
  const [payBatchMethodId, setPayBatchMethodId] = useState<string>('');
  const [payBatchRef, setPayBatchRef] = useState('');

  const { data: billsPayload, isLoading: loadingBills } = useQuery<{
    data: MemberBillRow[];
    summary: {
      total_billed: number;
      total_paid: number;
      total_outstanding: number;
      unpaid_count: number;
    };
  }>({
    queryKey: ['member-bills', billStatusFilter],
    queryFn: async () => {
      const res = await api.get('/member/bills', {
        params: { status: billStatusFilter },
      });
      return res.data;
    },
  });

  const { data: batches = [], isLoading: loadingBatches } = useQuery<PayrollBatch[]>({
    queryKey: ['member-payroll-batches'],
    queryFn: async () => {
      const res = await api.get('/member/payroll-deductions');
      return res.data?.data ?? [];
    },
  });

  const { data: batchDetail, isLoading: loadingDetail } = useQuery<PayrollBatchDetail | null>({
    queryKey: ['member-payroll-batch-detail', detailBatchId],
    queryFn: async () => {
      if (!detailBatchId) return null;
      const res = await api.get(`/member/payroll-deductions/${detailBatchId}`);
      return res.data?.data ?? null;
    },
    enabled: !!detailBatchId,
  });

  const { data: paymentMethods = [] } = useQuery<PaymentMethod[]>({
    queryKey: ['payment-methods-for-batch-pay'],
    queryFn: async () => {
      const res = await api.get('/payment-methods');
      const all = (res.data?.data ?? []) as PaymentMethod[];
      return all.filter((m) => !['member_balance', 'member_credit'].includes(m.type));
    },
  });

  const defaultBatchMethod =
    paymentMethods.find((m) => m.type === 'transfer') ?? paymentMethods[0];
  const activeBatchMethodId =
    payBatchMethodId || (defaultBatchMethod?.id ? String(defaultBatchMethod.id) : '');

  const generateBillsMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/member/bills/generate', {
        period_start: periodStart,
        period_end: periodEnd,
        due_date: dueDate || null,
        department_id: billDeptId ? Number(billDeptId) : null,
      });
      return res.data;
    },
    onSuccess: (res) => {
      setFeedback({ type: 'ok', text: res?.message || 'Tagihan berhasil digenerate.' });
      queryClient.invalidateQueries({ queryKey: ['member-bills'] });
    },
    onError: (err: any) => {
      setFeedback({
        type: 'err',
        text: err.response?.data?.message || 'Gagal membuat tagihan periodik.',
      });
    },
  });

  const createBatchMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/member/payroll-deductions', {
        period: payrollPeriod,
        department_id: payrollDeptId ? Number(payrollDeptId) : null,
        include_unbilled: includeUnbilled,
        note: payrollNote.trim() || null,
      });
      return res.data;
    },
    onSuccess: (res) => {
      setPayrollNote('');
      const skipped = (res?.data?.skipped_members ?? []) as string[];
      const extra = skipped.length > 0 ? ` (${skipped.length} member dilewati karena sudah ada di batch aktif)` : '';
      setFeedback({ type: 'ok', text: (res?.message || 'Batch berhasil dibuat.') + extra });
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batches'] });
    },
    onError: (err: any) => {
      setFeedback({
        type: 'err',
        text: err.response?.data?.message || 'Gagal membuat batch potong gaji.',
      });
    },
  });

  const payBatchMutation = useMutation({
    mutationFn: async () => {
      if (!payingBatch) return;
      const res = await api.post(`/member/payroll-deductions/${payingBatch.id}/pay`, {
        outlet_id: outletId,
        payment_method_id: Number(activeBatchMethodId),
        reference: payBatchRef.trim() || null,
      });
      return res.data;
    },
    onSuccess: (res) => {
      setPayingBatch(null);
      setPayBatchRef('');
      setFeedback({ type: 'ok', text: res?.message || 'Batch potong gaji ditandai lunas.' });
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batches'] });
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batch-detail'] });
      queryClient.invalidateQueries({ queryKey: ['member-bills'] });
      queryClient.invalidateQueries({ queryKey: ['members'] });
      queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
    },
    onError: (err: any) => {
      setFeedback({
        type: 'err',
        text: err.response?.data?.message || 'Gagal melunasi batch potong gaji.',
      });
    },
  });

  const deleteBatchMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/member/payroll-deductions/${id}`);
    },
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Batch potong gaji dihapus.' });
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batches'] });
    },
    onError: (err: any) => {
      setFeedback({
        type: 'err',
        text: err.response?.data?.message || 'Gagal menghapus batch potong gaji.',
      });
    },
  });

  const handleExportBatch = async (batchId: number, format: 'xlsx' | 'csv') => {
    try {
      const res = await api.get(`/member/payroll-deductions/${batchId}`);
      const detail = res.data?.data as PayrollBatchDetail;
      if (!detail || !detail.items) return;

      const rows = detail.items.map((it) => ({
        Batch: detail.batch_no,
        Periode: detail.period,
        'No. Member': it.member?.member_no ?? '-',
        'NIP / No. Pegawai': it.employee_no_snapshot ?? '-',
        'Nama Karyawan': it.member_name_snapshot,
        Departemen: it.department_name_snapshot ?? '-',
        'Nominal Potongan (Rp)': Number(it.amount),
        Status: it.status === 'paid' ? 'Lunas' : 'Menunggu Potong Gaji',
        'Tanggal Bayar': it.paid_at
          ? new Date(it.paid_at).toLocaleDateString('id-ID')
          : '-',
      }));

      const ws = XLSX.utils.json_to_sheet(rows);
      const filename = `Potong_Gaji_${detail.batch_no}_${detail.period}.${format}`;

      if (format === 'csv') {
        const csv = XLSX.utils.sheet_to_csv(ws);
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } else {
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Potong Gaji');
        XLSX.writeFile(wb, filename);
      }

      await api.post(`/member/payroll-deductions/${batchId}/export`);
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batches'] });
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batch-detail', batchId] });
      setFeedback({ type: 'ok', text: `File ${filename} berhasil diunduh.` });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal mengekspor batch potong gaji.' });
    }
  };

  const bills = billsPayload?.data ?? [];
  const summary = billsPayload?.summary ?? {
    total_billed: 0,
    total_paid: 0,
    total_outstanding: 0,
    unpaid_count: 0,
  };

  return (
    <div className="space-y-4">
      {/* Sub-tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
          <button
            type="button"
            onClick={() => {
              setSubTab('bills');
              setFeedback(null);
            }}
            className={`px-4 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              subTab === 'bills' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            Tagihan Periodik ({bills.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('payroll');
              setFeedback(null);
            }}
            className={`px-4 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              subTab === 'payroll' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Batch Potong Gaji ({batches.length})
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-700'
              : 'bg-rose-50 text-rose-600'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          {feedback.text}
        </div>
      )}

      {/* SUB-TAB 1: TAGIHAN PERIODIK */}
      {subTab === 'bills' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] h-fit space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#1c1c1e]">Generate Tagihan</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Rangkum kasbon yang belum ditagihkan ke dalam tagihan periodik per member.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                generateBillsMutation.mutate();
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Mulai Periode
                  </label>
                  <input
                    type="date"
                    required
                    value={periodStart}
                    onChange={(e) => setPeriodStart(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Akhir Periode
                  </label>
                  <input
                    type="date"
                    required
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Jatuh Tempo (Opsional)
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Filter Departemen (Opsional)
                </label>
                <select
                  value={billDeptId}
                  onChange={(e) => setBillDeptId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                >
                  <option value="">Semua Departemen</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="submit"
                disabled={generateBillsMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {generateBillsMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Generate Tagihan
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 space-y-4">
            {/* Ringkasan KPI */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-white rounded-[20px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
                <div className="text-[11px] text-slate-400">Total Sisa Piutang</div>
                <div className="text-lg font-bold text-rose-600 mt-0.5">
                  {formatRp(summary.total_outstanding)}
                </div>
              </div>
              <div className="bg-white rounded-[20px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
                <div className="text-[11px] text-slate-400">Sudah Dibayar</div>
                <div className="text-lg font-bold text-emerald-700 mt-0.5">
                  {formatRp(summary.total_paid)}
                </div>
              </div>
              <div className="bg-white rounded-[20px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
                <div className="text-[11px] text-slate-400">Tagihan Aktif</div>
                <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">
                  {summary.unpaid_count} tagihan
                </div>
              </div>
            </div>

            <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <h2 className="text-base font-semibold text-[#1c1c1e]">Daftar Tagihan</h2>
                <select
                  value={billStatusFilter}
                  onChange={(e) => setBillStatusFilter(e.target.value)}
                  className="h-9 px-3 rounded-xl bg-[#F5F6FA] text-xs font-medium focus:outline-none"
                >
                  <option value="all">Semua Status</option>
                  <option value="unpaid">Belum Lunas</option>
                  <option value="partial">Sebagian</option>
                  <option value="paid">Lunas</option>
                </select>
              </div>

              {loadingBills ? (
                <div className="py-10 text-center text-xs text-slate-400">Memuat tagihan...</div>
              ) : bills.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Belum ada tagihan kasbon pada filter ini.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-400">
                      <th className="py-2.5 px-3">No. Tagihan</th>
                      <th className="py-2.5 px-3">Member</th>
                      <th className="py-2.5 px-3">Periode / Jatuh Tempo</th>
                      <th className="py-2.5 px-3 text-right">Total</th>
                      <th className="py-2.5 px-3 text-right">Sisa</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bills.map((b) => {
                      const remaining = Math.max(0, b.total - b.paid);
                      const st = BILL_STATUS_MAP[b.status] ?? { label: b.status, cls: 'bg-slate-100 text-slate-600' };
                      return (
                        <tr key={b.id} className="hover:bg-[#F5F6FA]/60">
                          <td className="py-3 px-3 font-mono font-semibold text-[#1c1c1e]">
                            {b.bill_no}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-[#1c1c1e]">
                              {b.member?.name ?? '-'}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {b.member?.department?.name ?? 'Umum'}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-[11px] text-slate-600">
                            <div>
                              {b.period_start} s/d {b.period_end}
                            </div>
                            {b.due_date && (
                              <div className="text-[10px] text-slate-400">JT: {b.due_date}</div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            {formatRp(b.total)}
                          </td>
                          <td className="py-3 px-3 text-right font-semibold text-rose-600 whitespace-nowrap">
                            {formatRp(remaining)}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            {remaining > 0 && b.member ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenCreditModal({
                                    id: b.member!.id,
                                    name: b.member!.name,
                                    member_no: b.member!.member_no,
                                    credit_limit: Number(b.member!.credit_limit ?? 0),
                                    credit_used: Number(b.member!.wallet?.credit_used ?? remaining),
                                    bill_id: b.id,
                                    amount: remaining,
                                  })
                                }
                                className="px-3 h-7 rounded-lg bg-[#1c1c1e] hover:bg-black text-white text-[11px] font-medium cursor-pointer"
                              >
                                Bayar
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: BATCH POTONG GAJI */}
      {subTab === 'payroll' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] h-fit space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#1c1c1e]">Buat Batch Potong Gaji</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Siapkan daftar potongan gaji per karyawan untuk diekspor ke HR/Keuangan.
              </p>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createBatchMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Periode Gaji (Bulan) *
                </label>
                <input
                  type="month"
                  required
                  value={payrollPeriod}
                  onChange={(e) => setPayrollPeriod(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Filter Departemen (Opsional)
                </label>
                <select
                  value={payrollDeptId}
                  onChange={(e) => setPayrollDeptId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                >
                  <option value="">Semua Departemen</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={includeUnbilled}
                  onChange={(e) => setIncludeUnbilled(e.target.checked)}
                  className="rounded accent-[#1c1c1e] mt-0.5"
                />
                <span>Sertakan seluruh kasbon aktif yang belum masuk tagihan</span>
              </label>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Catatan (Opsional)
                </label>
                <input
                  type="text"
                  value={payrollNote}
                  onChange={(e) => setPayrollNote(e.target.value)}
                  placeholder="Misal: Potong gaji akhir bulan"
                  className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>

              <button
                type="submit"
                disabled={createBatchMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {createBatchMutation.isPending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                Buat Batch Potong Gaji
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">
              Daftar Batch Potong Gaji
            </h2>

            {loadingBatches ? (
              <div className="py-10 text-center text-xs text-slate-400">Memuat batch...</div>
            ) : batches.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                Belum ada batch potong gaji yang dibuat.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">No. Batch</th>
                    <th className="py-2.5 px-3">Periode</th>
                    <th className="py-2.5 px-3 text-center">Member</th>
                    <th className="py-2.5 px-3 text-right">Total Potongan</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((batch) => {
                    const st = BATCH_STATUS_MAP[batch.status] ?? {
                      label: batch.status,
                      cls: 'bg-slate-100 text-slate-600',
                    };
                    return (
                      <tr key={batch.id} className="hover:bg-[#F5F6FA]/60">
                        <td className="py-3 px-3">
                          <div className="font-mono font-semibold text-[#1c1c1e]">
                            {batch.batch_no}
                          </div>
                          {batch.note && (
                            <div className="text-[10px] text-slate-400">{batch.note}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-700">{batch.period}</td>
                        <td className="py-3 px-3 text-center">{batch.items_count}</td>
                        <td className="py-3 px-3 text-right font-bold text-[#7c6fd6] whitespace-nowrap">
                          {formatRp(batch.total)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${st.cls}`}>
                            {st.label}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailBatchId(batch.id)}
                              className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                              title="Lihat Rincian"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportBatch(batch.id, 'xlsx')}
                              className="h-8 px-2.5 rounded-xl bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                              title="Ekspor Excel (.xlsx)"
                            >
                              <Download className="w-3.5 h-3.5" /> .XLSX
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportBatch(batch.id, 'csv')}
                              className="h-8 px-2 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 text-[11px] font-medium cursor-pointer"
                              title="Ekspor CSV"
                            >
                              .CSV
                            </button>
                            {batch.status !== 'paid' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayingBatch(batch);
                                    setPayBatchRef(batch.batch_no);
                                  }}
                                  className="h-8 px-2.5 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-[11px] font-medium cursor-pointer"
                                >
                                  Lunasi
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (window.confirm(`Hapus batch ${batch.batch_no}?`)) {
                                      deleteBatchMutation.mutate(batch.id);
                                    }
                                  }}
                                  className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                                  title="Hapus Batch"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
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

      {/* MODAL DETAIL BATCH POTONG GAJI */}
      {detailBatchId && (
        <div
          onClick={() => setDetailBatchId(null)}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl max-h-[85vh] flex flex-col"
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-[#1c1c1e]">
                  Rincian Batch {batchDetail?.batch_no ?? '...'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Periode {batchDetail?.period ?? '-'} · Total{' '}
                  <b>{formatRp(batchDetail?.total ?? 0)}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailBatchId(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto border border-slate-100 rounded-2xl">
              {loadingDetail || !batchDetail ? (
                <div className="py-10 text-center text-xs text-slate-400">Memuat rincian...</div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F5F6FA] sticky top-0">
                    <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3">NIP</th>
                      <th className="py-2.5 px-3">Nama Karyawan</th>
                      <th className="py-2.5 px-3">Departemen</th>
                      <th className="py-2.5 px-3 text-right">Nominal</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {batchDetail.items.map((it) => (
                      <tr key={it.id}>
                        <td className="py-2.5 px-3 font-mono text-slate-500">
                          {it.employee_no_snapshot ?? '-'}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-[#1c1c1e]">
                          {it.member_name_snapshot}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          {it.department_name_snapshot ?? '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold whitespace-nowrap">
                          {formatRp(it.amount)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              it.status === 'paid'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {it.status === 'paid' ? 'Lunas' : 'Menunggu'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-4 shrink-0">
              <button
                type="button"
                onClick={() => handleExportBatch(detailBatchId, 'xlsx')}
                className="px-4 h-10 rounded-xl bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Unduh .XLSX
              </button>
              <button
                type="button"
                onClick={() => setDetailBatchId(null)}
                className="px-5 h-10 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL PELUNASAN BATCH */}
      {payingBatch && (
        <div
          onClick={() => setPayingBatch(null)}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[28px] w-full max-w-md p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-[#1c1c1e]">
                  Pelunasan Batch {payingBatch.batch_no}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Total nominal batch: <b>{formatRp(payingBatch.total)}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayingBatch(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">
                  Metode Penerimaan Dana
                </label>
                <select
                  value={activeBatchMethodId}
                  onChange={(e) => setPayBatchMethodId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                >
                  {paymentMethods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  No. Referensi (Opsional)
                </label>
                <input
                  type="text"
                  value={payBatchRef}
                  onChange={(e) => setPayBatchRef(e.target.value)}
                  placeholder="Misal: TRF-HRD-202612"
                  className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingBatch(null)}
                className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={payBatchMutation.isPending || !activeBatchMethodId}
                onClick={() => payBatchMutation.mutate()}
                className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {payBatchMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Konfirmasi Lunas
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}