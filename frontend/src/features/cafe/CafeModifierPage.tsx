import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Coffee,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface ModifierOptionForm {
  id?: number;
  name: string;
  price_delta: string;
  is_default: boolean;
  is_active: boolean;
}

interface ModifierGroupRecord {
  id: number;
  name: string;
  selection_type: 'single' | 'multiple';
  is_required: boolean;
  min_select: number;
  max_select: number;
  sort_order: number;
  is_active: boolean;
  product_ids: number[];
  products_count: number;
  options: {
    id: number;
    name: string;
    price_delta: number;
    is_default: boolean;
    sort_order: number;
    is_active: boolean;
  }[];
}

interface SimpleProduct {
  id: number;
  name: string;
  category_name: string;
  modifier_group_ids: number[];
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const extractErr = (err: any, fallback: string) => {
  const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
  return firstErr?.[0] || err.response?.data?.message || fallback;
};

export function CafeModifierPage() {
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal Form Grup Modifier
  const [formOpen, setFormOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ModifierGroupRecord | null>(null);
  const [name, setName] = useState('');
  const [selectionType, setSelectionType] = useState<'single' | 'multiple'>('single');
  const [isRequired, setIsRequired] = useState(false);
  const [minSelect, setMinSelect] = useState('0');
  const [maxSelect, setMaxSelect] = useState('1');
  const [sortOrder, setSortOrder] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [options, setOptions] = useState<ModifierOptionForm[]>([
    { name: '', price_delta: '0', is_default: false, is_active: true },
  ]);

  // Modal Kaitkan Produk
  const [assignTarget, setAssignTarget] = useState<ModifierGroupRecord | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>([]);
  const [productSearch, setProductSearch] = useState('');

  const notify = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    if (type === 'success') setTimeout(() => setFeedback(null), 3500);
  };

  const { data: groups = [], isLoading } = useQuery<ModifierGroupRecord[]>({
    queryKey: ['cafe-modifier-groups'],
    queryFn: async () => (await api.get('/cafe/modifier-groups')).data?.data ?? [],
  });

  const { data: products = [] } = useQuery<SimpleProduct[]>({
    queryKey: ['cafe-modifier-products'],
    enabled: !!assignTarget,
    queryFn: async () => (await api.get('/cafe/modifier-products')).data?.data ?? [],
  });

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) => p.name.toLowerCase().includes(q) || p.category_name.toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['cafe-modifier-groups'] });
    queryClient.invalidateQueries({ queryKey: ['cafe-modifier-products'] });
    queryClient.invalidateQueries({ queryKey: ['pos-catalog'] });
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: name.trim(),
        selection_type: selectionType,
        is_required: isRequired,
        min_select: selectionType === 'single' ? (isRequired ? 1 : 0) : Number(minSelect) || 0,
        max_select: selectionType === 'single' ? 1 : Math.max(1, Number(maxSelect) || 1),
        sort_order: Number(sortOrder) || 0,
        is_active: isActive,
        options: options.map((o, idx) => ({
          id: o.id,
          name: o.name.trim(),
          price_delta: Math.round(Number(o.price_delta) || 0),
          is_default: o.is_default,
          sort_order: idx,
          is_active: o.is_active,
        })),
      };

      if (editingGroup) {
        await api.put(`/cafe/modifier-groups/${editingGroup.id}`, payload);
      } else {
        await api.post('/cafe/modifier-groups', payload);
      }
    },
    onSuccess: () => {
      setFormOpen(false);
      invalidateAll();
      notify('success', editingGroup ? 'Grup modifier diperbarui.' : 'Grup modifier berhasil ditambahkan.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal menyimpan grup modifier.')),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/cafe/modifier-groups/${id}`);
    },
    onSuccess: () => {
      invalidateAll();
      notify('success', 'Grup modifier dihapus.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal menghapus grup modifier.')),
  });

  const assignMutation = useMutation({
    mutationFn: async () => {
      if (!assignTarget) return;
      await api.put(`/cafe/modifier-groups/${assignTarget.id}/products`, {
        product_ids: selectedProductIds,
      });
    },
    onSuccess: () => {
      setAssignTarget(null);
      invalidateAll();
      notify('success', 'Kaitan produk berhasil disimpan.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal mengaitkan produk.')),
  });

  const openCreate = () => {
    setEditingGroup(null);
    setName('');
    setSelectionType('single');
    setIsRequired(false);
    setMinSelect('0');
    setMaxSelect('1');
    setSortOrder('0');
    setIsActive(true);
    setOptions([{ name: '', price_delta: '0', is_default: false, is_active: true }]);
    setFormOpen(true);
  };

  const openEdit = (g: ModifierGroupRecord) => {
    setEditingGroup(g);
    setName(g.name);
    setSelectionType(g.selection_type);
    setIsRequired(g.is_required);
    setMinSelect(String(g.min_select));
    setMaxSelect(String(g.max_select));
    setSortOrder(String(g.sort_order));
    setIsActive(g.is_active);
    setOptions(
      g.options.map((o) => ({
        id: o.id,
        name: o.name,
        price_delta: String(o.price_delta),
        is_default: o.is_default,
        is_active: o.is_active,
      }))
    );
    setFormOpen(true);
  };

  const openAssign = (g: ModifierGroupRecord) => {
    setAssignTarget(g);
    setSelectedProductIds([...g.product_ids]);
    setProductSearch('');
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Header */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#1c1c1e] text-[#b9aef0] flex items-center justify-center shrink-0">
            <Coffee className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#1c1c1e]">Modifier Menu Kafe</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Atur pilihan level gula, es, ukuran cup, topping, dan selisih harga per menu.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="h-10 px-4 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          Tambah Grup Modifier
        </button>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-2xl text-xs flex items-center gap-2 ${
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
          {feedback.text}
        </div>
      )}

      {/* Daftar Grup Modifier */}
      {isLoading ? (
        <div className="bg-white rounded-[24px] p-12 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Memuat grup modifier...
        </div>
      ) : groups.length === 0 ? (
        <div className="bg-white rounded-[24px] p-12 text-center space-y-2">
          <p className="text-sm font-medium text-[#1c1c1e]">Belum ada grup modifier</p>
          <p className="text-xs text-slate-400">
            Contoh: Level Gula (Normal/Less/No Sugar), Ukuran Cup (Regular/Large), atau Topping.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {groups.map((g) => (
            <div
              key={g.id}
              className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#1c1c1e]">{g.name}</h3>
                    <div className="flex flex-wrap items-center gap-1.5 mt-1">
                      <span className="px-2 py-0.5 rounded-full bg-[#F5F6FA] text-slate-600 text-[10px] font-semibold">
                        {g.selection_type === 'single' ? 'Pilih 1' : `Multi (${g.min_select}–${g.max_select})`}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          g.is_required ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {g.is_required ? 'Wajib' : 'Opsional'}
                      </span>
                      {!g.is_active && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[10px] font-semibold">
                          Nonaktif
                        </span>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-[#7c6fd6] shrink-0">
                    {g.products_count} produk
                  </span>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  {g.options.map((o) => (
                    <div key={o.id} className="flex items-center justify-between text-xs">
                      <span className={o.is_active ? 'text-slate-700' : 'text-slate-400 line-through'}>
                        {o.name}
                        {o.is_default && (
                          <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-semibold">
                            Default
                          </span>
                        )}
                      </span>
                      <span className="font-semibold text-[#1c1c1e]">
                        {o.price_delta === 0 ? 'Rp 0' : `+${formatRp(o.price_delta)}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => openAssign(g)}
                  className="flex-1 h-9 rounded-xl bg-[#f6f4ff] hover:bg-[#eae5ff] text-[#5b4bc4] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" /> Kaitkan Produk
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(g)}
                  className="w-9 h-9 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                  title="Edit"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Hapus grup modifier "${g.name}"?`)) {
                      deleteMutation.mutate(g.id);
                    }
                  }}
                  className="w-9 h-9 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                  title="Hapus"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Tambah / Edit Grup Modifier */}
      {formOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-lg max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                {editingGroup ? 'Edit Grup Modifier' : 'Tambah Grup Modifier'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveMutation.mutate();
              }}
              className="p-6 space-y-4 overflow-y-auto flex-1"
            >
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Nama Grup *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Level Gula / Topping"
                  className="w-full h-10 px-3.5 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Tipe Pilihan</label>
                  <select
                    value={selectionType}
                    onChange={(e) => setSelectionType(e.target.value as 'single' | 'multiple')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs font-medium"
                  >
                    <option value="single">Tunggal (Pilih 1)</option>
                    <option value="multiple">Ganda (Bisa Banyak)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Urutan Tampil</label>
                  <input
                    type="number"
                    min={0}
                    value={sortOrder}
                    onChange={(e) => setSortOrder(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-xl bg-[#F5F6FA] text-xs"
                  />
                </div>
              </div>

              {selectionType === 'multiple' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">Minimal Pilih</label>
                    <input
                      type="number"
                      min={0}
                      value={minSelect}
                      onChange={(e) => setMinSelect(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-xl bg-[#F5F6FA] text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">Maksimal Pilih</label>
                    <input
                      type="number"
                      min={1}
                      value={maxSelect}
                      onChange={(e) => setMaxSelect(e.target.value)}
                      className="w-full h-10 px-3.5 rounded-xl bg-[#F5F6FA] text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRequired}
                    onChange={(e) => setIsRequired(e.target.checked)}
                    className="rounded accent-[#1c1c1e]"
                  />
                  Wajib dipilih kasir
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded accent-[#1c1c1e]"
                  />
                  Aktif
                </label>
              </div>

              {/* Opsi */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1c1c1e]">Daftar Opsi *</span>
                  <button
                    type="button"
                    onClick={() =>
                      setOptions((prev) => [
                        ...prev,
                        { name: '', price_delta: '0', is_default: false, is_active: true },
                      ])
                    }
                    className="text-[11px] font-semibold text-[#7c6fd6] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Opsi
                  </button>
                </div>

                {options.map((opt, idx) => (
                  <div key={idx} className="p-3 rounded-xl bg-[#F5F6FA] space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        required
                        value={opt.name}
                        onChange={(e) =>
                          setOptions((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                          )
                        }
                        placeholder="Nama opsi (mis. Less Sugar)"
                        className="flex-1 h-9 px-3 rounded-lg bg-white text-xs"
                      />
                      <input
                        type="number"
                        value={opt.price_delta}
                        onChange={(e) =>
                          setOptions((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, price_delta: e.target.value } : row
                            )
                          )
                        }
                        placeholder="+Rp"
                        className="w-28 h-9 px-3 rounded-lg bg-white text-xs text-right font-semibold"
                        title="Selisih harga (Rp)"
                      />
                      {options.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                          className="w-8 h-8 rounded-lg text-rose-500 hover:bg-white flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-4 text-[11px] text-slate-600 pl-0.5">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={opt.is_default}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, is_default: e.target.checked }
                                  : selectionType === 'single' && e.target.checked
                                  ? { ...row, is_default: false }
                                  : row
                              )
                            )
                          }
                          className="rounded accent-[#8b7fd0]"
                        />
                        Default
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={opt.is_active}
                          onChange={(e) =>
                            setOptions((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, is_active: e.target.checked } : row))
                            )
                          }
                          className="rounded accent-[#1c1c1e]"
                        />
                        Aktif
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {saveMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan Grup
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Kaitkan Produk */}
      {assignTarget && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-md max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-[#1c1c1e]">Kaitkan Produk</h3>
                <p className="text-xs text-slate-400">Grup: {assignTarget.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Cari produk atau kategori..."
                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
            </div>

            <div className="p-4 space-y-1.5 overflow-y-auto flex-1">
              {filteredProducts.map((p) => {
                const checked = selectedProductIds.includes(p.id);
                return (
                  <label
                    key={p.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-xs cursor-pointer transition ${
                      checked ? 'bg-[#f6f4ff] text-[#1c1c1e]' : 'bg-[#F5F6FA]/70 hover:bg-[#F5F6FA]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedProductIds((prev) =>
                            e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)
                          )
                        }
                        className="rounded accent-[#8b7fd0]"
                      />
                      <span className="font-medium truncate">{p.name}</span>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">{p.category_name}</span>
                  </label>
                );
              })}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between shrink-0">
              <span className="text-xs text-slate-500">{selectedProductIds.length} dipilih</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAssignTarget(null)}
                  className="px-4 h-9 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={assignMutation.isPending}
                  onClick={() => assignMutation.mutate()}
                  className="px-4 h-9 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold cursor-pointer"
                >
                  {assignMutation.isPending ? 'Menyimpan...' : 'Simpan Kaitan'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}