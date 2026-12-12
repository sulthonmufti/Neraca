import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  History,
  Loader2,
  Printer,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import type { ReceiptData } from './ReceiptModal';

interface PaymentMethodOption {
  id: number;
  name: string;
  type: string;
}

interface TodaySale {
  id: number;
  receipt_no: string;
  status: 'completed' | 'voided';
  returns_count?: number;
  refunded_total?: number;
  return_status?: 'none' | 'partial' | 'full';
  can_return?: boolean;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  grand_total: number;
  paid_total: number;
  change_total: number;
  sold_at: string;
  void_reason?: string | null;
  cashier_name?: string;
  member?: { id: number; name: string; member_no: string } | null;
  items: {
    id: number;
    variant_id: number;
    name_snapshot: string;
    sku_snapshot: string;
    qty: number;
    returned_qty?: number;
    remaining_qty?: number;
    unit_price: number;
    line_total: number;
  }[];
  payments: {
    id: number;
    payment_method_id: number;
    amount: number;
    reference?: string | null;
    payment_method?: { id: number; name: string; type: string };
  }[];
}

interface TodayHistoryModalProps {
  outletId: number;
  paymentMethods: PaymentMethodOption[];
  onClose: () => void;
  onReprint: (receipt: ReceiptData) => void;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

export function TodayHistoryModal({
  outletId,
  paymentMethods,
  onClose,
  onReprint,
}: TodayHistoryModalProps) {
  const queryClient = useQueryClient();

  const [view, setView] = useState<'list' | 'void' | 'return'>('list');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // State Void
  const [voidTarget, setVoidTarget] = useState<TodaySale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidPin, setVoidPin] = useState('');

  // State Retur
  const [returnTarget, setReturnTarget] = useState<TodaySale | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnPin, setReturnPin] = useState('');
  const [refundMethodId, setRefundMethodId] = useState('');
  const [returnItems, setReturnItems] = useState<
    {
      sale_item_id: number;
      name: string;
      orig_qty: number;
      returned_qty: number;
      max_qty: number;
      qty: number;
      unit_price: number;
      line_total: number;
      restock: boolean;
    }[]
  >([]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Ambil transaksi hari ini (default backend: hari ini zona Asia/Jakarta)
  const { data: sales = [], isLoading } = useQuery<TodaySale[]>({
    queryKey: ['pos-today-sales', outletId, debouncedSearch],
    queryFn: async () => {
      const res = await api.get('/sales', {
        params: {
          outlet_id: outletId,
          per_page: 50,
          search: debouncedSearch || undefined,
        },
      });
      return res.data?.data ?? [];
    },
  });

  const invalidateAfterAction = () => {
    queryClient.invalidateQueries({ queryKey: ['pos-today-sales', outletId] });
    queryClient.invalidateQueries({ queryKey: ['pos-catalog', outletId] });
    queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
    queryClient.invalidateQueries({ queryKey: ['report-sales-history'] });
    queryClient.invalidateQueries({ queryKey: ['report-summary'] });
    queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
    queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
  };

  // Mutation: Void Transaksi
  const voidMutation = useMutation({
    mutationFn: async () => {
      if (!voidTarget) return null;
      const res = await api.post(`/sales/${voidTarget.id}/void`, {
        void_reason: voidReason.trim(),
        manager_pin: voidPin.trim(),
      });
      return res.data;
    },
    onSuccess: (res) => {
      setView('list');
      setVoidTarget(null);
      setVoidReason('');
      setVoidPin('');
      setFeedback({
        type: 'success',
        text: res?.message || 'Transaksi berhasil dibatalkan (void).',
      });
      invalidateAfterAction();
    },
    onError: (err: any) => {
      setFeedback({
        type: 'error',
        text: err.response?.data?.message || 'Gagal membatalkan transaksi.',
      });
    },
  });

  // Mutation: Retur Transaksi
  const returnMutation = useMutation({
    mutationFn: async () => {
      if (!returnTarget) return null;
      const selected = returnItems.filter((i) => i.qty > 0);
      if (selected.length === 0) {
        throw new Error('Pilih minimal 1 item untuk diretur.');
      }

      const res = await api.post(`/sales/${returnTarget.id}/returns`, {
        reason: returnReason.trim(),
        refund_method_id: Number(refundMethodId),
        manager_pin: returnPin.trim(),
        items: selected.map((i) => ({
          sale_item_id: i.sale_item_id,
          qty: i.qty,
          amount:
            i.orig_qty > 0
              ? Math.round((i.line_total / i.orig_qty) * i.qty)
              : Math.round(i.qty * i.unit_price),
          restock: i.restock,
        })),
      });
      return res.data;
    },
    onSuccess: (res) => {
      setView('list');
      setReturnTarget(null);
      setReturnReason('');
      setReturnPin('');
      setFeedback({
        type: 'success',
        text: res?.message || 'Retur transaksi berhasil diproses.',
      });
      invalidateAfterAction();
    },
    onError: (err: any) => {
      setFeedback({
        type: 'error',
        text: err.response?.data?.message || err.message || 'Gagal memproses retur.',
      });
    },
  });

  const handleOpenVoid = (sale: TodaySale) => {
    setFeedback(null);
    setVoidTarget(sale);
    setVoidReason('');
    setVoidPin('');
    setView('void');
  };

  const handleOpenReturn = (sale: TodaySale) => {
    setFeedback(null);
    setReturnTarget(sale);
    setReturnReason('');
    setReturnPin('');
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
            orig_qty: origQty,
            returned_qty: returnedQty,
            max_qty: remainingQty,
            qty: 0,
            unit_price: Number(it.unit_price),
            line_total: Number(it.line_total),
            restock: true,
          };
        })
        .filter((it) => it.max_qty > 0)
    );
    setView('return');
  };

  const handleReprint = (sale: TodaySale) => {
    const methodLabel =
      sale.payments.map((p) => p.payment_method?.name ?? 'Bayar').join(' + ') || 'Tunai';

    onReprint({
      receipt_no: sale.receipt_no,
      sold_at: sale.sold_at,
      cashier_name: sale.cashier_name,
      member_name: sale.member?.name ?? null,
      items: sale.items.map((it) => ({
        name_snapshot: it.name_snapshot,
        qty: Number(it.qty),
        unit_price: Number(it.unit_price),
      })),
      subtotal: Number(sale.subtotal),
      discount_total: Number(sale.discount_total),
      grand_total: Number(sale.grand_total),
      paid_total: Number(sale.paid_total),
      change_total: Number(sale.change_total),
      payment_method_name: methodLabel,
      payments: sale.payments.map((p) => ({
        method_name: p.payment_method?.name ?? 'Bayar',
        amount: Number(p.amount),
        reference: p.reference ?? null,
      })),
    });
  };

  const estimatedRefund = returnItems.reduce((sum, it) => {
    if (it.qty <= 0 || it.orig_qty <= 0) return sum;
    return sum + Math.round((it.line_total / it.orig_qty) * it.qty);
  }, 0);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl max-h-[88vh] flex flex-col">
        {/* Header Modal */}
        <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
          <div className="flex items-center gap-2.5">
            {view !== 'list' ? (
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setView('list');
                }}
                className="w-8 h-8 rounded-full bg-[#F5F6FA] hover:bg-slate-200 flex items-center justify-center text-[#1c1c1e] cursor-pointer"
                title="Kembali ke daftar"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#7c6fd6]/10 text-[#7c6fd6] flex items-center justify-center">
                <History className="w-4 h-4" />
              </div>
            )}
            <div>
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                {view === 'list' && 'Riwayat Transaksi Hari Ini'}
                {view === 'void' && `Void Transaksi (${voidTarget?.receipt_no})`}
                {view === 'return' && `Retur Barang (${returnTarget?.receipt_no})`}
              </h3>
              <p className="text-[11px] text-slate-400">
                {view === 'list' && 'Cetak ulang struk, retur barang, atau void dengan PIN Manajer/Supervisor.'}
                {view === 'void' && 'Pembatalan penuh akan mengembalikan stok dan memotong kas tunai.'}
                {view === 'return' && 'Pilih item yang dikembalikan beserta metode pengembalian dana.'}
              </p>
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

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`mb-3 p-3 rounded-2xl text-xs flex items-center gap-2 shrink-0 ${
              feedback.type === 'success'
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-rose-50 text-rose-600'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* VIEW 1: DAFTAR TRANSAKSI HARI INI */}
        {view === 'list' && (
          <div className="flex flex-col min-h-0 flex-1 space-y-3">
            <div className="relative shrink-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nomor struk, member, atau nama produk..."
                className="w-full h-10 pl-10 pr-4 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {isLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" /> Memuat transaksi hari ini...
                </div>
              ) : sales.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  Belum ada transaksi hari ini.
                </div>
              ) : (
                sales.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-2xl bg-[#F5F6FA] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1c1c1e]">
                          {s.receipt_no}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {new Date(s.sold_at).toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {s.status === 'voided' ? (
                          <span
                            className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-600 text-[10px] font-semibold"
                            title={s.void_reason ?? ''}
                          >
                            Void
                          </span>
                        ) : s.return_status === 'full' ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
                            Retur Penuh
                          </span>
                        ) : s.return_status === 'partial' ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-semibold">
                            Retur Sebagian
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-semibold">
                            Selesai
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-600 truncate">
                        {s.items.map((it) => `${it.name_snapshot} (${Number(it.qty)})`).join(', ')}
                      </div>

                      {(s.refunded_total ?? 0) > 0 && (
                        <div className="text-[11px] font-medium text-amber-700">
                          Diretur: {formatRp(Number(s.refunded_total))} ({s.returns_count}x)
                        </div>
                      )}

                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
                        <span>Kasir: {s.cashier_name ?? 'Kasir'}</span>
                        <span>•</span>
                        <span>{s.member?.name ?? 'Umum'}</span>
                        <span>•</span>
                        <span>
                          {s.payments.map((p) => p.payment_method?.name ?? 'Bayar').join(' + ')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-sm font-bold text-[#7c6fd6]">
                        {formatRp(Number(s.grand_total))}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleReprint(s)}
                          className="w-8 h-8 rounded-xl bg-white hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer shadow-2xs"
                          title="Cetak Ulang Struk"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>

                        {s.status === 'completed' && (
                          <>
                            {s.can_return !== false && (
                              <button
                                type="button"
                                onClick={() => handleOpenReturn(s)}
                                className="w-8 h-8 rounded-xl bg-amber-100/80 hover:bg-amber-200 text-amber-800 flex items-center justify-center cursor-pointer"
                                title="Retur Barang (Perlu PIN Manajer)"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {(s.returns_count ?? 0) === 0 && (
                              <button
                                type="button"
                                onClick={() => handleOpenVoid(s)}
                                className="w-8 h-8 rounded-xl bg-rose-100/80 hover:bg-rose-200 text-rose-600 flex items-center justify-center cursor-pointer"
                                title="Void Transaksi (Perlu PIN Manajer)"
                              >
                                <Ban className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* VIEW 2: FORM VOID TRANSAKSI */}
        {view === 'void' && voidTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              voidMutation.mutate();
            }}
            className="space-y-4 overflow-y-auto"
          >
            <div className="p-4 rounded-2xl bg-[#F5F6FA] text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500">No. Struk</span>
                <span className="font-mono font-bold text-[#1c1c1e]">{voidTarget.receipt_no}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Transaksi</span>
                <span className="font-bold text-rose-600">
                  {formatRp(Number(voidTarget.grand_total))}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">
                Alasan Pembatalan *
              </label>
              <input
                type="text"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Contoh: Salah metode bayar / pelanggan batal"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-rose-400"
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
                value={voidPin}
                onChange={(e) => setVoidPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Masukkan 6 digit PIN otorisasi..."
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-rose-400"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setView('list');
                }}
                className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
              >
                Kembali
              </button>
              <button
                type="submit"
                disabled={voidMutation.isPending}
                className="px-5 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium flex items-center gap-2 cursor-pointer"
              >
                {voidMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Konfirmasi Void
              </button>
            </div>
          </form>
        )}

        {/* VIEW 3: FORM RETUR BARANG */}
        {view === 'return' && returnTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              returnMutation.mutate();
            }}
            className="space-y-4 overflow-y-auto pr-1"
          >
            <div className="space-y-2 max-h-52 overflow-y-auto">
              {returnItems.map((it, idx) => (
                <div
                  key={it.sale_item_id}
                  className="flex items-center justify-between gap-3 bg-[#F5F6FA] p-3 rounded-2xl text-xs"
                >
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-[#1c1c1e] truncate">{it.name}</div>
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

            {estimatedRefund > 0 && (
              <div className="px-4 py-2.5 rounded-xl bg-amber-50 text-amber-800 text-xs flex items-center justify-between font-semibold">
                <span>Estimasi Refund</span>
                <span>{formatRp(estimatedRefund)}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Metode Pengembalian Dana *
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
                  PIN Manajer / Supervisor (6 Digit) *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  pattern="\d{6}"
                  value={returnPin}
                  onChange={(e) => setReturnPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6 digit PIN..."
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono tracking-widest"
                />
              </div>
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

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setView('list');
                }}
                className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
              >
                Kembali
              </button>
              <button
                type="submit"
                disabled={returnMutation.isPending}
                className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-2 cursor-pointer"
              >
                {returnMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Proses Retur
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}