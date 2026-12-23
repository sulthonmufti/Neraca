import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  History,
  Loader2,
  PlusCircle,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface PaymentMethod {
  id: number;
  code: string;
  name: string;
  type: string;
}

interface WalletTx {
  id: number;
  type: 'topup' | 'payment' | 'credit_payment' | 'refund' | 'adjustment' | 'reversal' | string;
  amount: number;
  balance_after: number;
  reference: string | null;
  note: string | null;
  created_at: string;
  payment_method?: { id: number; name: string; type: string } | null;
  creator?: { id: number; name: string } | null;
  sale?: { id: number; receipt_no: string } | null;
}

interface Props {
  member: {
    id: number;
    name: string;
    member_no: string;
    balance: number;
  };
  outletId: number;
  initialTab?: 'topup' | 'history';
  onSuccessTopup?: (newBalance: number) => void;
  onClose: () => void;
}

const QUICK_AMOUNTS = [20000, 50000, 100000, 200000];

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const TYPE_LABELS: Record<string, { label: string; badge: string }> = {
  topup: { label: 'Top-Up Saldo', badge: 'bg-emerald-50 text-emerald-700' },
  payment: { label: 'Belanja POS', badge: 'bg-rose-50 text-rose-600' },
  credit_payment: { label: 'Bayar Kasbon', badge: 'bg-indigo-50 text-indigo-700' },
  refund: { label: 'Refund Retur', badge: 'bg-amber-50 text-amber-700' },
  reversal: { label: 'Batal (Void)', badge: 'bg-sky-50 text-sky-700' },
  adjustment: { label: 'Penyesuaian', badge: 'bg-slate-100 text-slate-600' },
};

export function MemberWalletModal({
  member,
  outletId,
  initialTab = 'topup',
  onSuccessTopup,
  onClose,
}: Props) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'topup' | 'history'>(initialTab);
  const [currentBalance, setCurrentBalance] = useState<number>(member.balance);
  const [amount, setAmount] = useState<string>('50000');
  const [paymentMethodId, setPaymentMethodId] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: paymentMethods = [] } = useQuery<PaymentMethod[]>({
    queryKey: ['payment-methods-for-topup'],
    queryFn: async () => {
      const res = await api.get('/payment-methods');
      const all = (res.data?.data ?? []) as PaymentMethod[];
      return all.filter((m) => !['member_balance', 'member_credit'].includes(m.type));
    },
  });

  const selectedMethodId = paymentMethodId || (paymentMethods[0]?.id ? String(paymentMethods[0].id) : '');
  const selectedMethod = paymentMethods.find((m) => String(m.id) === selectedMethodId);

  const { data: historyData, isLoading: loadingHistory } = useQuery<{
    balance: number;
    transactions: WalletTx[];
  }>({
    queryKey: ['member-wallet-transactions', member.id],
    queryFn: async () => {
      const res = await api.get(`/members/${member.id}/wallet-transactions`);
      return res.data?.data ?? { balance: member.balance, transactions: [] };
    },
  });

  const topupMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post(`/members/${member.id}/topup`, {
        outlet_id: outletId,
        payment_method_id: Number(selectedMethodId),
        amount: Math.round(Number(amount) || 0),
        reference: reference.trim() || null,
        note: note.trim() || null,
      });
      return res.data?.data;
    },
    onSuccess: (data) => {
      const updatedBal = Number(data?.member?.wallet?.balance ?? currentBalance + Number(amount));
      setCurrentBalance(updatedBal);
      setReference('');
      setNote('');
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['members'] });
      queryClient.invalidateQueries({ queryKey: ['member-wallet-transactions', member.id] });
      queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
      queryClient.invalidateQueries({ queryKey: ['member-credit-transactions', member.id] });
      queryClient.invalidateQueries({ queryKey: ['pos-members-cache'] });
      onSuccessTopup?.(updatedBal);
      setTab('history');
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal melakukan top-up saldo.');
    },
  });

  const displayBalance = historyData?.balance ?? currentBalance;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-[28px] w-full max-w-lg p-6 shadow-xl my-8">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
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

        {/* Kartu Saldo Aktif */}
        <div className="bg-[#1c1c1e] text-white rounded-2xl p-4 mb-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] text-slate-400">Saldo Deposit Tersedia</div>
            <div className="text-2xl font-bold text-emerald-400 mt-0.5">
              {formatRp(displayBalance)}
            </div>
          </div>

          <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setTab('topup');
                setErrorMsg(null);
              }}
              className={`px-3 h-8 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                tab === 'topup' ? 'bg-white text-[#1c1c1e]' : 'text-slate-300 hover:text-white'
              }`}
            >
              <PlusCircle className="w-3.5 h-3.5" /> Top-Up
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

        {errorMsg && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {errorMsg}
          </div>
        )}

        {/* TAB 1: FORM TOP-UP */}
        {tab === 'topup' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              topupMutation.mutate();
            }}
            className="space-y-3.5"
          >
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1.5">
                Nominal Top-Up (Rp) *
              </label>
              <input
                type="number"
                min={1000}
                step={500}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-base font-bold text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <div className="grid grid-cols-4 gap-2 mt-2">
                {QUICK_AMOUNTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setAmount(String(q))}
                    className={`h-8 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      Number(amount) === q
                        ? 'bg-[#7c6fd6] text-white'
                        : 'bg-[#F5F6FA] hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    +{q / 1000}rb
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1.5">
                Metode Pembayaran Top-Up *
              </label>
              <div className="grid grid-cols-3 gap-2">
                {paymentMethods.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethodId(String(m.id))}
                    className={`h-10 px-2.5 rounded-xl text-xs font-medium truncate transition cursor-pointer ${
                      selectedMethodId === String(m.id)
                        ? 'bg-[#1c1c1e] text-white'
                        : 'bg-[#F5F6FA] text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
              {selectedMethod?.type === 'cash' && (
                <p className="text-[11px] text-slate-400 mt-1">
                  Top-up tunai otomatis masuk ke kas laci pada shift aktif.
                </p>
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
                  placeholder="No. bukti transfer / QRIS"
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
                  placeholder="Misal: Isi saldo mingguan"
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
                disabled={topupMutation.isPending || !selectedMethodId}
                className="px-5 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {topupMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan Top-Up
              </button>
            </div>
          </form>
        )}

        {/* TAB 2: RIWAYAT MUTASI SALDO */}
        {tab === 'history' && (
          <div className="space-y-3">
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-2xl">
              {loadingHistory ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" /> Memuat mutasi saldo...
                </div>
              ) : (historyData?.transactions ?? []).length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  Belum ada riwayat mutasi saldo untuk member ini.
                </div>
              ) : (
                (historyData?.transactions ?? []).map((tx) => {
                  const isIn = Number(tx.amount) >= 0;
                  const meta = TYPE_LABELS[tx.type] ?? {
                    label: tx.type,
                    badge: 'bg-slate-100 text-slate-600',
                  };

                  return (
                    <div key={tx.id} className="p-3.5 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                            isIn
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-600'
                          }`}
                        >
                          {isIn ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${meta.badge}`}
                            >
                              {meta.label}
                            </span>
                            {tx.payment_method && (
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
                            isIn ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {isIn ? '+' : ''}
                          {formatRp(Number(tx.amount))}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          Saldo: {formatRp(Number(tx.balance_after))}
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
  );
}