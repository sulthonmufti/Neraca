import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ClipboardList,
  Loader2,
  PackageCheck,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

export interface PoSupplierOption {
  id: number;
  code: string;
  name: string;
  term_days?: number;
  is_active?: boolean;
}

export interface PoVariantOption {
  id: number;
  label: string;
  base_unit_id: number;
  unit_code: string;
  cost_price: number;
}

export interface PurchaseOrderItemRow {
  id: number;
  variant_id: number;
  unit_id: number;
  qty_ordered: number;
  qty_received: number;
  unit_cost: number;
  line_total: number;
  variant?: {
    id: number;
    sku: string;
    name: string;
    product?: { id: number; name: string };
  };
  unit?: { id: number; code: string; name: string };
}

export interface PurchaseOrderRow {
  id: number;
  po_no: string;
  supplier_id: number;
  status: 'draft' | 'ordered' | 'partial' | 'received' | 'cancelled' | string;
  order_date: string;
  expected_date: string | null;
  total_cost: number;
  note: string | null;
  cancel_reason: string | null;
  supplier?: PoSupplierOption | null;
  user?: { id: number; name: string } | null;
  items: PurchaseOrderItemRow[];
  goods_receipts?: {
    id: number;
    receipt_no: string;
    total_cost: number;
    received_at: string;
  }[];
}

interface Props {
  outletId: number;
  suppliers: PoSupplierOption[];
  allVariants: PoVariantOption[];
  onReceiveFromPo: (po: PurchaseOrderRow) => void;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-600' },
  ordered: { label: 'Dipesan', cls: 'bg-sky-50 text-sky-700' },
  partial: { label: 'Terima Sebagian', cls: 'bg-amber-50 text-amber-700' },
  received: { label: 'Selesai', cls: 'bg-emerald-50 text-emerald-700' },
  cancelled: { label: 'Dibatalkan', cls: 'bg-rose-50 text-rose-600' },
};

const todayIso = () => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

export function PurchaseOrderTab({ outletId, suppliers, allVariants, onReceiveFromPo }: Props) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modal Buat / Edit PO
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPo, setEditingPo] = useState<PurchaseOrderRow | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poOrderDate, setPoOrderDate] = useState(todayIso());
  const [poExpectedDate, setPoExpectedDate] = useState('');
  const [poNote, setPoNote] = useState('');
  const [poItems, setPoItems] = useState<
    { variant_id: string; unit_id: string; qty_ordered: string; unit_cost: string }[]
  >([]);

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => s.is_active !== false),
    [suppliers]
  );

  const { data: orders = [], isLoading } = useQuery<PurchaseOrderRow[]>({
    queryKey: ['purchase-orders', outletId, statusFilter, search],
    queryFn: async () => {
      const res = await api.get('/inventory/purchase-orders', {
        params: {
          outlet_id: outletId,
          status: statusFilter,
          search: search.trim() || undefined,
        },
      });
      return res.data?.data ?? [];
    },
  });

  const savePoMutation = useMutation({
    mutationFn: async (targetStatus: 'draft' | 'ordered') => {
      const mappedItems = poItems.map((row) => ({
        variant_id: Number(row.variant_id),
        unit_id: Number(row.unit_id),
        qty_ordered: Number(row.qty_ordered),
        unit_cost: Math.max(0, Math.round(Number(row.unit_cost) || 0)),
      }));

      if (editingPo) {
        await api.put(`/inventory/purchase-orders/${editingPo.id}`, {
          supplier_id: Number(poSupplierId),
          order_date: poOrderDate,
          expected_date: poExpectedDate || null,
          note: poNote.trim() || null,
          items: mappedItems,
        });
        if (targetStatus === 'ordered') {
          await api.post(`/inventory/purchase-orders/${editingPo.id}/order`);
        }
        return targetStatus;
      }

      await api.post('/inventory/purchase-orders', {
        outlet_id: outletId,
        supplier_id: Number(poSupplierId),
        status: targetStatus,
        order_date: poOrderDate,
        expected_date: poExpectedDate || null,
        note: poNote.trim() || null,
        items: mappedItems,
      });
      return targetStatus;
    },
    onSuccess: (targetStatus) => {
      setModalOpen(false);
      setEditingPo(null);
      setModalError(null);
      setFeedback({
        type: 'ok',
        text:
          targetStatus === 'ordered'
            ? 'Purchase Order berhasil disimpan dan dikirim ke supplier.'
            : 'Draft Purchase Order berhasil disimpan.',
      });
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setModalError(firstErr?.[0] || err.response?.data?.message || 'Gagal menyimpan Purchase Order.');
    },
  });

  const sendPoMutation = useMutation({
    mutationFn: async (poId: number) => {
      await api.post(`/inventory/purchase-orders/${poId}/order`);
    },
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Purchase Order berstatus Dipesan dan siap diterima.' });
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err: any) => {
      setFeedback({
        type: 'err',
        text: err.response?.data?.message || 'Gagal mengirim Purchase Order.',
      });
    },
  });

  const cancelPoMutation = useMutation({
    mutationFn: async ({ poId, reason }: { poId: number; reason: string }) => {
      await api.post(`/inventory/purchase-orders/${poId}/cancel`, { cancel_reason: reason });
    },
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Purchase Order berhasil dibatalkan.' });
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err: any) => {
      setFeedback({
        type: 'err',
        text: err.response?.data?.message || 'Gagal membatalkan Purchase Order.',
      });
    },
  });

  const openCreateModal = () => {
    setEditingPo(null);
    setModalError(null);
    setPoSupplierId(activeSuppliers[0]?.id ? String(activeSuppliers[0].id) : '');
    setPoOrderDate(todayIso());
    setPoExpectedDate('');
    setPoNote('');
    const first = allVariants[0];
    setPoItems(
      first
        ? [
            {
              variant_id: String(first.id),
              unit_id: String(first.base_unit_id),
              qty_ordered: '10',
              unit_cost: String(first.cost_price),
            },
          ]
        : []
    );
    setModalOpen(true);
  };

  const openEditModal = (po: PurchaseOrderRow) => {
    setEditingPo(po);
    setModalError(null);
    setPoSupplierId(String(po.supplier_id));
    setPoOrderDate(po.order_date);
    setPoExpectedDate(po.expected_date ?? '');
    setPoNote(po.note ?? '');
    setPoItems(
      po.items.map((it) => ({
        variant_id: String(it.variant_id),
        unit_id: String(it.unit_id),
        qty_ordered: String(it.qty_ordered),
        unit_cost: String(it.unit_cost),
      }))
    );
    setModalOpen(true);
  };

  const handleVariantChange = (idx: number, variantId: string) => {
    const found = allVariants.find((v) => String(v.id) === variantId);
    setPoItems((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              variant_id: variantId,
              unit_id: found ? String(found.base_unit_id) : row.unit_id,
              unit_cost: found ? String(found.cost_price) : row.unit_cost,
            }
          : row
      )
    );
  };

  const modalEstimatedTotal = poItems.reduce(
    (sum, r) => sum + (Number(r.qty_ordered) || 0) * (Number(r.unit_cost) || 0),
    0
  );

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white rounded-[24px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col sm:flex-row gap-3 items-center justify-between">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari no. PO atau nama supplier..."
            className="w-full h-11 pl-11 pr-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#8b7fd0]"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-11 px-4 rounded-xl bg-[#F5F6FA] text-xs font-medium text-[#1c1c1e] focus:outline-none"
          >
            <option value="all">Semua Status PO</option>
            <option value="draft">Draft</option>
            <option value="ordered">Dipesan</option>
            <option value="partial">Terima Sebagian</option>
            <option value="received">Selesai</option>
            <option value="cancelled">Dibatalkan</option>
          </select>

          <button
            type="button"
            disabled={activeSuppliers.length === 0}
            onClick={openCreateModal}
            className="h-11 px-4 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-40 cursor-pointer"
            title={activeSuppliers.length === 0 ? 'Tambahkan supplier aktif terlebih dahulu' : 'Buat PO Baru'}
          >
            <Plus className="w-4 h-4" />
            Buat PO
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 ${
            feedback.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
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

      {/* Daftar PO */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" /> Memuat Purchase Order...
          </div>
        ) : orders.length === 0 ? (
          <div className="py-12 text-center space-y-1.5">
            <ClipboardList className="w-7 h-7 mx-auto text-slate-300" />
            <div className="text-sm font-semibold text-[#1c1c1e]">Belum Ada Purchase Order</div>
            <p className="text-xs text-slate-400">
              {activeSuppliers.length === 0
                ? 'Tambahkan minimal satu supplier aktif di tab Supplier untuk membuat PO.'
                : 'Klik tombol Buat PO untuk memesan barang ke supplier.'}
            </p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                <th className="py-3 px-3">No. PO & Tanggal</th>
                <th className="py-3 px-3">Supplier</th>
                <th className="py-3 px-3">Item & Progres Terima</th>
                <th className="py-3 px-3 text-right">Total PO</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {orders.map((po) => {
                const badge = STATUS_BADGE[po.status] ?? {
                  label: po.status,
                  cls: 'bg-slate-100 text-slate-600',
                };
                const canReceive = po.status === 'ordered' || po.status === 'partial';
                const canCancel = po.status === 'draft' || po.status === 'ordered';

                return (
                  <tr key={po.id} className="align-top hover:bg-[#F5F6FA]/50">
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <div className="font-mono font-bold text-[#1c1c1e]">{po.po_no}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Pesan: {po.order_date}
                      </div>
                      {po.expected_date && (
                        <div className="text-[10px] text-slate-400">
                          Est. Tiba: {po.expected_date}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="font-semibold text-[#1c1c1e]">
                        {po.supplier?.name ?? '-'}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {po.supplier?.code ?? '-'}
                        {Number(po.supplier?.term_days ?? 0) > 0
                          ? ` · Tempo ${po.supplier?.term_days} hari`
                          : ' · Tunai/COD'}
                      </div>
                      {po.note && (
                        <div className="mt-1 text-[10px] text-slate-500">Catatan: {po.note}</div>
                      )}
                      {po.cancel_reason && (
                        <div className="mt-1 text-[10px] text-rose-500">
                          Batal: {po.cancel_reason}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3">
                      <div className="space-y-1.5 min-w-[240px]">
                        {po.items.map((it) => {
                          const rem = Math.max(0, Number(it.qty_ordered) - Number(it.qty_received));
                          return (
                            <div
                              key={it.id}
                              className="flex items-center justify-between gap-2 bg-[#F5F6FA] px-3 py-1.5 rounded-xl"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-[#1c1c1e]">
                                  {it.variant?.product?.name ?? 'Produk'}
                                </span>
                                {it.variant?.name && (
                                  <span className="text-slate-500"> · {it.variant.name}</span>
                                )}
                                <div className="text-[10px] text-slate-400">
                                  @ {formatRp(it.unit_cost)} / {it.unit?.code ?? 'pcs'}
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="font-semibold text-[#1c1c1e]">
                                  {Number(it.qty_received)} / {Number(it.qty_ordered)}
                                </div>
                                {rem > 0 && po.status !== 'cancelled' && (
                                  <div className="text-[10px] text-amber-600">Sisa {rem}</div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                        {(po.goods_receipts ?? []).length > 0 && (
                          <div className="text-[10px] text-slate-400 pt-0.5">
                            GRN: {po.goods_receipts!.map((g) => g.receipt_no).join(', ')}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-right font-bold text-[#7c6fd6] whitespace-nowrap">
                      {formatRp(po.total_cost)}
                    </td>
                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-semibold ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {po.status === 'draft' && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(po)}
                              className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                              title="Edit Draft PO"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={sendPoMutation.isPending}
                              onClick={() => sendPoMutation.mutate(po.id)}
                              className="h-8 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Send className="w-3 h-3" /> Pesan
                            </button>
                          </>
                        )}

                        {canReceive && (
                          <button
                            type="button"
                            onClick={() => onReceiveFromPo(po)}
                            className="h-8 px-3 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5" /> Terima Barang
                          </button>
                        )}

                        {canCancel && (
                          <button
                            type="button"
                            disabled={cancelPoMutation.isPending}
                            onClick={() => {
                              const reason = window.prompt(
                                `Alasan pembatalan PO ${po.po_no}:`,
                                'Dibatalkan oleh admin'
                              );
                              if (reason !== null) {
                                cancelPoMutation.mutate({ poId: po.id, reason });
                              }
                            }}
                            className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                            title="Batalkan PO"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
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

      {/* MODAL BUAT / EDIT PURCHASE ORDER */}
      {modalOpen && (
        <div
          onClick={() => setModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl max-h-[90vh] flex flex-col"
          >
            <div className="flex items-center justify-between mb-4 shrink-0">
              <div>
                <h3 className="text-lg font-semibold text-[#1c1c1e]">
                  {editingPo ? `Edit Draft ${editingPo.po_no}` : 'Buat Purchase Order (PO)'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Simpan sebagai Draft atau langsung kirim sebagai Dipesan agar siap diterima di gudang.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-4">
              {modalError && (
                <div className="p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  {modalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Supplier *
                  </label>
                  <select
                    required
                    value={poSupplierId}
                    onChange={(e) => setPoSupplierId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  >
                    <option value="">Pilih Supplier</option>
                    {activeSuppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                        {Number(s.term_days ?? 0) > 0 ? ` — Tempo ${s.term_days} hr` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Tanggal Pesan *
                  </label>
                  <input
                    type="date"
                    required
                    value={poOrderDate}
                    onChange={(e) => setPoOrderDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Estimasi Tiba (Opsional)
                  </label>
                  <input
                    type="date"
                    value={poExpectedDate}
                    onChange={(e) => setPoExpectedDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Estimasi Total PO
                  </label>
                  <div className="h-10 px-3 rounded-xl bg-[#1c1c1e] text-[#b9aef0] text-xs font-bold flex items-center justify-end">
                    {formatRp(modalEstimatedTotal)}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1c1c1e]">Item Pesanan</span>
                  <button
                    type="button"
                    onClick={() => {
                      const first = allVariants[0];
                      if (!first) return;
                      setPoItems((prev) => [
                        ...prev,
                        {
                          variant_id: String(first.id),
                          unit_id: String(first.base_unit_id),
                          qty_ordered: '1',
                          unit_cost: String(first.cost_price),
                        },
                      ]);
                    }}
                    className="text-xs font-medium text-[#7c6fd6] hover:underline cursor-pointer"
                  >
                    + Tambah Baris
                  </button>
                </div>

                <div className="grid grid-cols-12 gap-2 px-3 text-[11px] font-medium text-slate-400">
                  <span className="col-span-6">Produk / Varian</span>
                  <span className="col-span-2">Qty Pesan</span>
                  <span className="col-span-3">Harga Modal (Rp)</span>
                  <span className="col-span-1" />
                </div>

                {poItems.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-[#F5F6FA] p-3 rounded-2xl"
                  >
                    <select
                      value={row.variant_id}
                      onChange={(e) => handleVariantChange(idx, e.target.value)}
                      className="col-span-6 h-10 px-2.5 rounded-xl bg-white text-xs"
                    >
                      {allVariants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0.001}
                      step="any"
                      required
                      value={row.qty_ordered}
                      onChange={(e) =>
                        setPoItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, qty_ordered: e.target.value } : r))
                        )
                      }
                      className="col-span-2 h-10 px-2.5 rounded-xl bg-white text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      required
                      value={row.unit_cost}
                      onChange={(e) =>
                        setPoItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, unit_cost: e.target.value } : r))
                        )
                      }
                      className="col-span-3 h-10 px-2.5 rounded-xl bg-white text-xs"
                    />
                    <button
                      type="button"
                      disabled={poItems.length <= 1}
                      onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 h-10 flex items-center justify-center text-rose-500 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <input
                type="text"
                value={poNote}
                onChange={(e) => setPoNote(e.target.value)}
                placeholder="Catatan untuk supplier (opsional)"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-4 mt-4 border-t border-slate-100 shrink-0">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 h-11 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savePoMutation.isPending || !poSupplierId || poItems.length === 0}
                onClick={() => savePoMutation.mutate('draft')}
                className="px-4 h-11 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                Simpan Draft
              </button>
              <button
                type="button"
                disabled={savePoMutation.isPending || !poSupplierId || poItems.length === 0}
                onClick={() => savePoMutation.mutate('ordered')}
                className="px-5 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
              >
                {savePoMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan & Pesan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}