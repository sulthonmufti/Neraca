import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  History,
  Loader2,
  Receipt,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface PaymentMethod {
  id: number;
  code: string;
  name: string;
  type: string;
}

interface OpenBill {
  id: number;
  bill_no: string;
  period_start: string;
  period_end: string;
  total: number;
  paid: number;
  status: string;
  due_date: string | null;
}

interface CreditTx {
  id: number;
  type: 'charge' | 'payment' | 'refund' | 'reversal' | 'adjustment' | string;
  amount: number;
  balance_after: number;
  reference: string | null;
  note: string | null;
  created_at: string;
  payment_method?: { id: number; name: string; type: string } | null;
  creator?: { id: number; name: string } | null;
  sale?: { id: number; receipt_no: string } | null;
  bill?: { id: number; bill_no: string } | null;
}

interface Props {
  member: {
    id: number;
    name: string;
    member_no: string;
    credit_limit: number;
    credit_used: number;
  };
  outletId: number;
  initialBillId?: number | null;
  initialAmount?: number | null;
  initialTab?: 'pay' | 'history';
  onSuccess?: (newCreditUsed: number) => void;
  onClose: () => void;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const TYPE_LABELS: Record<string, { label: string; badge: string }> = {
  charge: { label: 'Kasbon POS', badge: 'bg-rose-50 text-rose-600' },
  payment: { label: 'Pelunasan', badge: 'bg-emerald-50 text-emerald-700' },
  refund: { label: 'Refund Retur', badge: 'bg-amber-50 text-amber-700' },
  reversal: { label: 'Batal (Void)', badge: 'bg-sky-50 text-sky-700' },
  adjustment: { label: 'Penyesuaian', badge: 'bg-slate-100 text-slate-600' },
};

export function MemberCreditModal({
  member,
  outletId,
  initialBillId = null,
  initialAmount = null,
  initialTab = 'pay',
  onSuccess,
  onClose,
}: Props) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'pay' | 'history'>(initialTab);
  const [selectedBillId, setSelectedBillId] = useState<string>(initialBillId ? String(initialBillId) : '');
  const [amount, setAmount] = useState<string>(
    initialAmount && initialAmount > 0
      ? String(initialAmount)
      : member.credit_used > 0
      ? String(member.credit_used)
      : ''
  );
  const [paymentMethodId, setPaymentMethodId] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: paymentMethods = [] } = useQuery<PaymentMethod[]>({
    queryKey: ['payment-methods-for-credit-pay'],
    queryFn: async () => {
      const res = await api.get('/payment-methods');
      const all = (res.data?.data ?? []) as PaymentMethod[];
      return all.filter((m) => m.type !== 'member_credit');
    },
  });

  const selectedMethodId =
    paymentMethodId || (paymentMethods[0]?.id ? String(paymentMethods[0].id) : '');
  const selectedMethod = paymentMethods.find((m) => String(m.id) === selectedMethodId);

  const { data: creditData, isLoading: loadingHistory } = useQuery<{
    credit_limit: number;
    credit_used: number;
    credit_available: number;
    wallet_balance?: number;
    open_bills: OpenBill[];
    transactions: CreditTx[];
  }>({
    queryKey: ['member-credit-transactions', member.id],
    queryFn: async () => {
      const res = await api.get(`/members/${member.id}/credit-transactions`);
      return res.data?.data;
    },
  });

  const creditLimit = creditData?.credit_limit ?? member.credit_limit;
  const creditUsed = creditData?.credit_used ?? member.credit_used;
  const creditAvailable = creditData?.credit_available ?? Math.max(0, creditLimit - creditUsed);
  const walletBalance = Number(creditData?.wallet_balance ?? 0);
  const openBills = creditData?.open_bills ?? [];
  const usedPercent = creditLimit > 0 ? Math.min(100, Math.round((creditUsed / creditLimit) * 100)) : 0;

  const selectedBill = openBills.find((b) => String(b.id) === selectedBillId);
  const maxPayable = selectedBill
    ? Math.max(0, selectedBill.total - selectedBill.paid)
    : creditUsed;

  const numericAmount = Math.round(Number(amount) || 0);
  const isWalletMethod = selectedMethod?.type === 'member_balance';
  const walletInsufficient = isWalletMethod && !loadingHistory && numericAmount > walletBalance;
  const showUseWalletBtn = isWalletMethod && !loadingHistory && walletBalance > 0 && walletBalance < maxPayable;

  const payMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/members/${member.id}/credit-payments`, {
        outlet_id: outletId,
        payment_method_id: Number(selectedMethodId),
        amount: Math.round(Number(amount) || 0),
        bill_id: selectedBillId ? Number(selectedBillId) : null,
        reference: reference.trim() || null,
        note: note.trim() || null,
      });
      return res.data?.data;
    },
    onSuccess: (data) => {
      const updatedUsed = Number(data?.member?.wallet?.credit_used ?? 0);
      setSelectedBillId('');
      setAmount(updatedUsed > 0 ? String(updatedUsed) : '');
      setReference('');
      setNote('');
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['members'] });
      queryClient.invalidateQueries({ queryKey: ['member-credit-transactions', member.id] });
      queryClient.invalidateQueries({ queryKey: ['member-wallet-transactions', member.id] });
      queryClient.invalidateQueries({ queryKey: ['member-bills'] });
      queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
      queryClient.invalidateQueries({ queryKey: ['member-payroll-batches'] });
      queryClient.invalidateQueries({ queryKey: ['pos-members-cache'] });
      onSuccess?.(updatedUsed);
      setTab('history');
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal mencatat pelunasan kasbon.');
    },
  });

  const handleBillChange = (billIdStr: string) => {
    setSelectedBillId(billIdStr);
    if (!billIdStr) {
      setAmount(creditUsed > 0 ? String(creditUsed) : '');
      return;
    }
    const found = openBills.find((b) => String(b.id) === billIdStr);
    if (found) {
      setAmount(String(Math.max(0, found.total - found.paid)));
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-[28px] w-full max-w-lg p-6 shadow-xl my-8 max-h-[90vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1c1c1e]">{member.name}</h3>
              <p className="text-[11px] font-mono text-slate-400">{member.member_no}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Kartu Ringkasan Kasbon */}
        <div className="bg-[#1c1c1e] text-white rounded-2xl p-4 mb-4 space-y-3 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] text-slate-400">Kasbon Terpakai</div>
              <div className="text-2xl font-bold text-amber-400 mt-0.5">
                {formatRp(creditUsed)}
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">
                Sisa Limit: <b>{formatRp(creditAvailable)}</b> / {formatRp(creditLimit)}
              </div>
              <div className="text-[11px] text-emerald-400 mt-0.5">
                Saldo Deposit: <b>{loadingHistory ? 'Memuat...' : formatRp(walletBalance)}</b>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setTab('pay');
                  setErrorMsg(null);
                }}
                className={`px-3 h-8 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                  tab === 'pay' ? 'bg-white text-[#1c1c1e]' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" /> Bayar
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('history');
                  setErrorMsg(null);
                }}
                className={`px-3 h-8 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                  tab === 'history' ? 'bg-white text-[#1c1c1e]' : 'text-slate-300 hover:text-white'
                }`}
              >
                <History className="w-3.5 h-3.5" /> Mutasi
              </button>
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                usedPercent >= 90 ? 'bg-rose-400' : usedPercent >= 60 ? 'bg-amber-400' : 'bg-[#b9aef0]'
              }`}
              style={{ width: `${usedPercent}%` }}
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pr-0.5">
          {errorMsg && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {errorMsg}
            </div>
          )}

          {/* TAB 1: FORM PELUNASAN KASBON */}
          {tab === 'pay' && (
            creditUsed <= 0 ? (
              <div className="py-10 text-center space-y-2">
                <div className="text-sm font-semibold text-emerald-700">
                  Tidak Ada Kasbon Aktif
                </div>
                <p className="text-xs text-slate-400">
                  Member ini tidak memiliki tagihan atau kasbon yang perlu dilunasi.
                </p>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  payMutation.mutate();
                }}
                className="space-y-3.5"
              >
                {openBills.length > 0 && (
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      Alokasi Tagihan (Opsional)
                    </label>
                    <select
                      value={selectedBillId}
                      onChange={(e) => handleBillChange(e.target.value)}
                      className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs font-medium text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    >
                      <option value="">Otomatis (Tagihan Tertua / FIFO)</option>
                      {openBills.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.bill_no} — Sisa {formatRp(Math.max(0, b.total - b.paid))}
                          {b.due_date ? ` (Jatuh tempo ${b.due_date})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">
                    Nominal Pelunasan (Rp) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={maxPayable}
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-base font-bold text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                  <div className={`grid gap-2 mt-2 ${showUseWalletBtn ? 'grid-cols-4' : 'grid-cols-3'}`}>
                    <button
                      type="button"
                      onClick={() => setAmount(String(Math.max(1, Math.round(maxPayable * 0.25))))}
                      className="h-8 rounded-lg text-xs font-semibold bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 cursor-pointer"
                    >
                      25%
                    </button>
                    <button
                      type="button"
                      onClick={() => setAmount(String(Math.max(1, Math.round(maxPayable * 0.5))))}
                      className="h-8 rounded-lg text-xs font-semibold bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 cursor-pointer"
                    >
                      50%
                    </button>
                    {showUseWalletBtn && (
                      <button
                        type="button"
                        onClick={() => setAmount(String(walletBalance))}
                        className="h-8 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                      >
                        Pakai Saldo
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setAmount(String(maxPayable))}
                      className="h-8 rounded-lg text-xs font-semibold bg-[#7c6fd6] hover:bg-[#6a5dc4] text-white cursor-pointer"
                    >
                      Lunasi Semua
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">
                    Metode Pembayaran *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {paymentMethods.map((m) => {
                      const disabledMethod =
                        m.type === 'member_balance' && !loadingHistory && walletBalance <= 0;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={disabledMethod}
                          onClick={() => setPaymentMethodId(String(m.id))}
                          className={`h-10 px-3 rounded-xl text-xs font-medium truncate transition ${
                            selectedMethodId === String(m.id)
                              ? 'bg-[#1c1c1e] text-white cursor-pointer'
                              : disabledMethod
                              ? 'bg-[#F5F6FA] text-slate-400 opacity-55 cursor-not-allowed'
                              : 'bg-[#F5F6FA] text-slate-700 hover:bg-slate-200 cursor-pointer'
                          }`}
                        >
                          {m.name}
                        </button>
                      );
                    })}
                  </div>
                  {selectedMethod?.type === 'cash' && (
                    <p className="text-[11px] text-slate-400 mt-1">
                      Pelunasan tunai otomatis masuk ke kas laci pada shift aktif.
                    </p>
                  )}
                  {isWalletMethod && !loadingHistory && (
                    walletInsufficient ? (
                      <p className="text-[11px] text-rose-600 font-medium mt-1.5 flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        Saldo deposit tidak mencukupi (tersedia: {formatRp(walletBalance)}).
                      </p>
                    ) : (
                      <p className="text-[11px] text-emerald-700 mt-1">
                        Memotong Saldo Deposit (tersedia: {formatRp(walletBalance)}) tanpa menambah kas laci.
                      </p>
                    )
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      No. Referensi (Opsional)
                    </label>
                    <input
                      type="text"
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                      placeholder="No. transfer / slip gaji"
                      className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      Catatan (Opsional)
                    </label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Misal: Cicilan kasbon"
                      className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 h-11 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium cursor-pointer"
                  >
                    Tutup
                  </button>
                  <button
                    type="submit"
                    disabled={
                      payMutation.isPending ||
                      !selectedMethodId ||
                      maxPayable <= 0 ||
                      walletInsufficient ||
                      (isWalletMethod && loadingHistory)
                    }
                    className="px-5 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {payMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Simpan Pelunasan
                  </button>
                </div>
              </form>
            )
          )}

          {/* TAB 2: RIWAYAT MUTASI KASBON */}
          {tab === 'history' && (
            <div className="space-y-3">
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-2xl">
                {loadingHistory ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin" /> Memuat mutasi kasbon...
                  </div>
                ) : (creditData?.transactions ?? []).length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Belum ada riwayat mutasi kasbon untuk member ini.
                  </div>
                ) : (
                  (creditData?.transactions ?? []).map((tx) => {
                    const isDebtIncrease = Number(tx.amount) >= 0;
                    const meta = TYPE_LABELS[tx.type] ?? {
                      label: tx.type,
                      badge: 'bg-slate-100 text-slate-600',
                    };

                    return (
                      <div key={tx.id} className="p-3.5 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                              isDebtIncrease
                                ? 'bg-rose-50 text-rose-600'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {isDebtIncrease ? (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${meta.badge}`}
                              >
                                {meta.label}
                              </span>
                              {tx.bill && (
                                <span className="text-[10px] font-mono text-slate-400">
                                  · {tx.bill.bill_no}
                                </span>
                              )}
                              {tx.payment_method && !['member_credit'].includes(tx.payment_method.type) && (
                                <span className="text-[10px] text-slate-400">
                                  · {tx.payment_method.name}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#1c1c1e] mt-1 truncate">
                              {tx.note || tx.reference || '-'}
                            </div>
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              {new Date(tx.created_at).toLocaleString('id-ID', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                              {tx.creator ? ` · ${tx.creator.name}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`text-xs font-bold ${
                              isDebtIncrease ? 'text-rose-600' : 'text-emerald-700'
                            }`}
                          >
                            {isDebtIncrease ? '+' : ''}
                            {formatRp(Number(tx.amount))}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Hutang: {formatRp(Number(tx.balance_after))}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 h-10 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}