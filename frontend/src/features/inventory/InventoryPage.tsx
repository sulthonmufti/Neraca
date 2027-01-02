import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Loader2,
  PackagePlus,
  PackageX,
  Pencil,
  Plus,
  Power,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { PurchaseOrderTab, type PurchaseOrderRow } from './PurchaseOrderTab';

interface StockLevel {
  id: number;
  outlet_id: number;
  variant_id: number;
  qty: number;
  reorder_point: number;
  variant?: {
    id: number;
    sku: string;
    name: string;
    base_unit_id: number;
    cost_price: number;
    base_unit?: { id: number; code: string; name: string };
    product?: {
      id: number;
      name: string;
      kind?: string;
      track_stock: boolean;
    };
  };
}

interface Supplier {
  id: number;
  code: string;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  term_days?: number;
  is_active?: boolean;
}

interface GoodsReceipt {
  id: number;
  receipt_no?: string;
  supplier_invoice_no: string | null;
  note: string | null;
  received_at: string;
  total_cost?: number;
  purchase_order?: { id: number; po_no: string; status: string } | null;
  supplier?: Supplier | null;
  user?: { id: number; name: string } | null;
  items: {
    id: number;
    variant_id: number;
    qty: number;
    unit_cost: number;
    variant?: { sku: string; name: string; product?: { name: string } };
  }[];
}

interface StockOpname {
  id: number;
  opname_no?: string;
  note: string | null;
  opname_at: string;
  user?: { id: number; name: string } | null;
  items: {
    id: number;
    variant_id: number;
    system_qty?: number;
    physical_qty: number;
    diff_qty?: number;
    reason: string | null;
    variant?: { sku: string; name: string; product?: { name: string } };
  }[];
}

interface CatalogProduct {
  id: number;
  name: string;
  kind?: string;
  track_stock: boolean;
  variants: {
    id: number;
    sku: string;
    name: string;
    base_unit_id: number;
    cost_price: number;
    base_unit?: { id: number; code: string; name: string };
  }[];
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

export function InventoryPage() {
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);

  const [activeTab, setActiveTab] = useState<'stocks' | 'po' | 'receipts' | 'opnames' | 'suppliers'>(
    'stocks'
  );
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'empty'>('all');
  const [kindFilter, setKindFilter] = useState<'all' | 'goods' | 'ingredient'>('all');

  const [searchParams] = useSearchParams();

  useEffect(() => {
    const tab = searchParams.get('tab');
    const f = searchParams.get('filter');
    if (
      tab === 'stocks' ||
      tab === 'po' ||
      tab === 'receipts' ||
      tab === 'opnames' ||
      tab === 'suppliers'
    ) {
      setActiveTab(tab);
    }
    if (f === 'low' || f === 'empty' || f === 'all') {
      setActiveTab('stocks');
      setStockFilter(f);
    }
  }, [searchParams]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Edit Reorder Point
  const [editingReorder, setEditingReorder] = useState<StockLevel | null>(null);
  const [reorderInput, setReorderInput] = useState('');

  // Form Supplier
  const [supCode, setSupCode] = useState('');
  const [supName, setSupName] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supAddress, setSupAddress] = useState('');

  // Edit Supplier
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [supEmail, setSupEmail] = useState('');
  const [supTermDays, setSupTermDays] = useState('0');

  // PO yang sedang diterima di Modal Barang Masuk
  const [receivingPo, setReceivingPo] = useState<PurchaseOrderRow | null>(null);

  // Modal Goods Receipt (Barang Masuk)
  const [grModalOpen, setGrModalOpen] = useState(false);
  const [grSupplierId, setGrSupplierId] = useState('');
  const [grInvoiceNo, setGrInvoiceNo] = useState('');
  const [grNote, setGrNote] = useState('');
  const [grItems, setGrItems] = useState<
    {
      purchase_order_item_id?: number;
      max_qty?: number;
      variant_id: string;
      unit_id: string;
      qty: string;
      unit_cost: string;
    }[]
  >([]);

  // Modal Stock Opname
  const [opnameModalOpen, setOpnameModalOpen] = useState(false);
  const [opnameNote, setOpnameNote] = useState('');
  const [opnameItems, setOpnameItems] = useState<
    { variant_id: string; physical_qty: string; reason: string }[]
  >([]);

  // 1. Queries (ambil semua stok outlet agar angka kartu KPI selalu akurat)
  const { data: stocks = [], isLoading: loadingStocks } = useQuery<StockLevel[]>({
    queryKey: ['inventory-stocks', outletId],
    queryFn: async () => {
      const res = await api.get('/inventory/stocks', {
        params: { outlet_id: outletId },
      });
      return res.data?.data ?? [];
    },
  });

  const { data: suppliers = [], isLoading: loadingSuppliers } = useQuery<Supplier[]>({
    queryKey: ['suppliers'],
    queryFn: async () => {
      const res = await api.get('/suppliers');
      return res.data?.data ?? [];
    },
  });

  const { data: receipts = [], isLoading: loadingReceipts } = useQuery<GoodsReceipt[]>({
    queryKey: ['goods-receipts', outletId],
    queryFn: async () => {
      const res = await api.get('/inventory/goods-receipts', {
        params: { outlet_id: outletId },
      });
      return res.data?.data ?? [];
    },
  });

  const { data: opnames = [], isLoading: loadingOpnames } = useQuery<StockOpname[]>({
    queryKey: ['stock-opnames', outletId],
    queryFn: async () => {
      const res = await api.get('/inventory/stock-opnames', {
        params: { outlet_id: outletId },
      });
      return res.data?.data ?? [];
    },
  });

  const { data: catalogProducts = [] } = useQuery<CatalogProduct[]>({
    queryKey: ['catalog-products-for-inventory'],
    queryFn: async () => {
      const res = await api.get('/catalog/products');
      return res.data?.data ?? [];
    },
  });

  const allVariants = useMemo(() => {
    return catalogProducts
      .filter((p) => p.track_stock)
      .flatMap((p) =>
        p.variants.map((v) => ({
          id: v.id,
          label: `${p.name} — ${v.name} (${v.sku})`,
          base_unit_id: v.base_unit_id,
          unit_code: v.base_unit?.code ?? 'pcs',
          cost_price: v.cost_price,
        }))
      );
  }, [catalogProducts]);

  // Hitung KPI Stok
  const kpiStats = useMemo(() => {
    const total = stocks.length;
    const low = stocks.filter((s) => Number(s.qty) <= Number(s.reorder_point)).length;
    const empty = stocks.filter((s) => Number(s.qty) <= 0).length;
    return { total, low, empty };
  }, [stocks]);

  const filteredStocks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stocks.filter((s) => {
      const qty = Number(s.qty);
      const reorder = Number(s.reorder_point);

      if (stockFilter === 'low' && qty > reorder) return false;
      if (stockFilter === 'empty' && qty > 0) return false;
      if (kindFilter !== 'all' && s.variant?.product?.kind !== kindFilter) return false;

      if (!q) return true;
      const prodName = s.variant?.product?.name?.toLowerCase() ?? '';
      const varName = s.variant?.name?.toLowerCase() ?? '';
      const sku = s.variant?.sku?.toLowerCase() ?? '';
      return prodName.includes(q) || varName.includes(q) || sku.includes(q);
    });
  }, [stocks, search, stockFilter, kindFilter]);

  // 2. Mutations
  const updateReorderMutation = useMutation({
    mutationFn: async () => {
      if (!editingReorder) return;
      await api.put('/inventory/stocks/reorder-point', {
        outlet_id: outletId,
        variant_id: editingReorder.variant_id,
        reorder_point: Number(reorderInput) || 0,
      });
    },
    onSuccess: () => {
      setEditingReorder(null);
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.message || 'Gagal memperbarui reorder point.');
    },
  });

  const resetSupplierForm = () => {
    setEditingSupplier(null);
    setSupCode('');
    setSupName('');
    setSupContact('');
    setSupPhone('');
    setSupEmail('');
    setSupTermDays('0');
    setSupAddress('');
  };

  const startEditSupplier = (sup: Supplier) => {
    setErrorMsg(null);
    setEditingSupplier(sup);
    setSupCode(sup.code);
    setSupName(sup.name);
    setSupContact(sup.contact_person ?? '');
    setSupPhone(sup.phone ?? '');
    setSupEmail(sup.email ?? '');
    setSupTermDays(String(sup.term_days ?? 0));
    setSupAddress(sup.address ?? '');
  };

  const saveSupplierMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        code: supCode.trim(),
        name: supName.trim(),
        contact_person: supContact.trim() || null,
        phone: supPhone.trim() || null,
        email: supEmail.trim() || null,
        address: supAddress.trim() || null,
        term_days: Number(supTermDays) || 0,
      };
      if (editingSupplier) {
        await api.put(`/suppliers/${editingSupplier.id}`, payload);
      } else {
        await api.post('/suppliers', payload);
      }
    },
    onSuccess: () => {
      resetSupplierForm();
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal menyimpan supplier.');
    },
  });

  const toggleSupplierMutation = useMutation({
    mutationFn: async (sup: Supplier) => {
      // is_active undefined dianggap aktif
      const isActive = sup.is_active !== false;
      await api.put(`/suppliers/${sup.id}`, { is_active: !isActive });
    },
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.message || 'Gagal mengubah status supplier.');
    },
  });

  const deleteSupplierMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/suppliers/${id}`);
    },
    onSuccess: (_data, id) => {
      if (editingSupplier?.id === id) resetSupplierForm();
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.message || 'Gagal menghapus supplier.');
    },
  });

  const createGrMutation = useMutation({
    mutationFn: async () => {
      await api.post('/inventory/goods-receipts', {
        outlet_id: outletId,
        supplier_id: grSupplierId ? Number(grSupplierId) : null,
        purchase_order_id: receivingPo?.id ?? null,
        supplier_invoice_no: grInvoiceNo.trim() || null,
        note: grNote.trim() || null,
        items: grItems.map((i) => ({
          purchase_order_item_id: i.purchase_order_item_id ?? null,
          variant_id: Number(i.variant_id),
          unit_id: Number(i.unit_id),
          qty: Number(i.qty),
          unit_cost: Number(i.unit_cost) || 0,
        })),
      });
    },
    onSuccess: () => {
      setGrModalOpen(false);
      setReceivingPo(null);
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['goods-receipts'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog'] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
      queryClient.invalidateQueries({ queryKey: ['cafe-recipes'] });
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['catalog-products-for-inventory'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal menyimpan barang masuk.');
    },
  });

  const createOpnameMutation = useMutation({
    mutationFn: async () => {
      await api.post('/inventory/stock-opnames', {
        outlet_id: outletId,
        note: opnameNote.trim() || null,
        items: opnameItems.map((i) => ({
          variant_id: Number(i.variant_id),
          physical_qty: Number(i.physical_qty),
          reason: i.reason.trim() || null,
        })),
      });
    },
    onSuccess: () => {
      setOpnameModalOpen(false);
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['stock-opnames'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog'] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
      queryClient.invalidateQueries({ queryKey: ['cafe-recipes'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal menyimpan stok opname.');
    },
  });

  // Helpers Modal Goods Receipt (mendukung pre-select dari tombol Restock)
  const openGrModal = (preselectedVariantId?: number) => {
    setReceivingPo(null);
    setErrorMsg(null);
    setGrSupplierId(suppliers[0]?.id ? String(suppliers[0].id) : '');
    setGrInvoiceNo('');
    setGrNote('');

    const target = preselectedVariantId
      ? allVariants.find((v) => v.id === preselectedVariantId) ?? allVariants[0]
      : allVariants[0];

    // Cari data stok & batas minimum untuk varian yang dipilih
    const stockInfo = target
      ? stocks.find((s) => s.variant_id === target.id)
      : undefined;

    // Default Qty: ikuti batas minimum (minimal 1 jika batas min = 0)
    const suggestedQty = stockInfo && Number(stockInfo.reorder_point) > 0
      ? Math.max(1, Number(stockInfo.reorder_point))
      : 1;

    setGrItems(
      target
        ? [
            {
              variant_id: String(target.id),
              unit_id: String(target.base_unit_id),
              qty: String(suggestedQty),
              unit_cost: String(target.cost_price),
            },
          ]
        : []
    );
    setGrModalOpen(true);
  };

  const openGrFromPo = (po: PurchaseOrderRow) => {
    setErrorMsg(null);
    setReceivingPo(po);
    setGrSupplierId(String(po.supplier_id));
    setGrInvoiceNo('');
    setGrNote(`Penerimaan dari ${po.po_no}`);
    const remainingItems = po.items
      .map((it) => {
        const remaining = Math.max(0, Number(it.qty_ordered) - Number(it.qty_received));
        return { it, remaining };
      })
      .filter(({ remaining }) => remaining > 0.0001)
      .map(({ it, remaining }) => ({
        purchase_order_item_id: it.id,
        max_qty: remaining,
        variant_id: String(it.variant_id),
        unit_id: String(it.unit_id),
        qty: String(remaining),
        unit_cost: String(it.unit_cost),
      }));
    setGrItems(remainingItems);
    setGrModalOpen(true);
  };

  const closeGrModal = () => {
    setGrModalOpen(false);
    setReceivingPo(null);
  };

  const grEstimatedTotal = grItems.reduce(
    (sum, r) => sum + (Number(r.qty) || 0) * (Number(r.unit_cost) || 0),
    0
  );

  const handleGrVariantChange = (idx: number, variantId: string) => {
    const found = allVariants.find((v) => String(v.id) === variantId);
    setGrItems((prev) =>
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

  // Helpers Modal Opname
  const openOpnameModal = () => {
    setErrorMsg(null);
    setOpnameNote('');
    const first = allVariants[0];
    setOpnameItems(first ? [{ variant_id: String(first.id), physical_qty: '0', reason: '' }] : []);
    setOpnameModalOpen(true);
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Header & Tabs */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#1c1c1e]">Stok Gudang & Inventori</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Pantau saldo stok, terima barang dari supplier, dan lakukan stok opname.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-[#F5F6FA] p-1.5 rounded-2xl w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('stocks')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'stocks' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Boxes className="w-3.5 h-3.5" />
            Stok ({stocks.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('po')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'po' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            Purchase Order
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('receipts')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'receipts' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <ArrowDownToLine className="w-3.5 h-3.5" />
            Barang Masuk
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('opnames')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'opnames' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            Stok Opname
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('suppliers')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'suppliers' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            Supplier ({suppliers.length})
          </button>
        </div>
      </div>

      {/* 3 Kartu Ringkasan (Bento KPI) Interaktif */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => {
            setActiveTab('stocks');
            setStockFilter('all');
          }}
          className={`text-left bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] border transition cursor-pointer ${
            activeTab === 'stocks' && stockFilter === 'all'
              ? 'border-[#1c1c1e]'
              : 'border-transparent hover:border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Total Varian Terlacak</span>
            <div className="w-9 h-9 rounded-xl bg-[#F5F6FA] text-[#1c1c1e] flex items-center justify-center">
              <Boxes className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-[#1c1c1e] mt-2">{kpiStats.total}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Klik untuk tampilkan semua stok</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('stocks');
            setStockFilter('low');
          }}
          className={`text-left bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] border transition cursor-pointer ${
            activeTab === 'stocks' && stockFilter === 'low'
              ? 'border-amber-500'
              : 'border-transparent hover:border-amber-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Stok Menipis (≤ Batas Min)</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-amber-600 mt-2">{kpiStats.low}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Klik untuk filter barang perlu restock</div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('stocks');
            setStockFilter('empty');
          }}
          className={`text-left bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] border transition cursor-pointer ${
            activeTab === 'stocks' && stockFilter === 'empty'
              ? 'border-rose-500'
              : 'border-transparent hover:border-rose-200'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Stok Habis (0)</span>
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <PackageX className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold text-rose-600 mt-2">{kpiStats.empty}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Klik untuk filter barang kosong</div>
        </button>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {/* TAB 1: SALDO STOK */}
      {activeTab === 'stocks' && (
        <div className="space-y-4">
          <div className="bg-white rounded-[24px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative flex-1 w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama produk atau SKU..."
                className="w-full h-11 pl-11 pr-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#8b7fd0]"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as 'all' | 'goods' | 'ingredient')}
                className="h-11 px-4 rounded-xl bg-[#F5F6FA] text-xs font-medium text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              >
                <option value="all">Semua Jenis</option>
                <option value="goods">Barang Dagangan</option>
                <option value="ingredient">Bahan Baku</option>
              </select>

              <select
                value={stockFilter}
                onChange={(e) => setStockFilter(e.target.value as 'all' | 'low' | 'empty')}
                className="h-11 px-4 rounded-xl bg-[#F5F6FA] text-xs font-medium text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              >
                <option value="all">Semua Status Stok</option>
                <option value="low">Hanya Stok Menipis</option>
                <option value="empty">Hanya Stok Habis (0)</option>
              </select>

              <button
                type="button"
                onClick={() => openGrModal()}
                className="h-11 px-4 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Barang Masuk
              </button>
            </div>
          </div>

          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            {loadingStocks ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat saldo stok...
              </div>
            ) : filteredStocks.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Tidak ada data stok yang sesuai filter.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3">Produk & Varian</th>
                    <th className="py-3 px-3">SKU</th>
                    <th className="py-3 px-3 text-right">Stok Saat Ini</th>
                    <th className="py-3 px-3 text-right">Batas Min (Reorder)</th>
                    <th className="py-3 px-3 text-right">Harga Modal (HPP)</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredStocks.map((s) => {
                    const qty = Number(s.qty);
                    const isEmpty = qty <= 0;
                    const isLow = qty <= Number(s.reorder_point);
                    return (
                      <tr key={s.id} className="hover:bg-[#F5F6FA]/60 transition">
                        <td className="py-3.5 px-3">
                          <div className="font-semibold text-[#1c1c1e]">
                            {s.variant?.product?.name ?? '-'}
                          </div>
                          <div className="text-xs text-slate-400">{s.variant?.name ?? '-'}</div>
                        </td>
                        <td className="py-3.5 px-3 font-mono text-xs text-slate-600">
                          {s.variant?.sku ?? '-'}
                        </td>
                        <td className="py-3.5 px-3 text-right font-bold text-[#1c1c1e]">{qty}</td>
                        <td className="py-3.5 px-3 text-right text-slate-500">
                          {Number(s.reorder_point)}
                        </td>
                        <td className="py-3.5 px-3 text-right text-slate-600 whitespace-nowrap">
                          {formatRp(Number(s.variant?.cost_price ?? 0))}
                        </td>
                        <td className="py-3.5 px-3 text-center">
                          {isEmpty ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-600 text-[11px] font-medium">
                              Habis
                            </span>
                          ) : isLow ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 text-[11px] font-medium">
                              <AlertTriangle className="w-3 h-3" /> Menipis
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                              Aman
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openGrModal(s.variant_id)}
                              className="px-3 h-8 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                              title="Catat barang masuk untuk produk ini"
                            >
                              <PackagePlus className="w-3.5 h-3.5" />
                              Restock
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingReorder(s);
                                setReorderInput(String(s.reorder_point));
                              }}
                              className="px-3 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium text-[#1c1c1e] cursor-pointer"
                            >
                              Atur Batas
                            </button>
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

      {/* TAB PO: PURCHASE ORDER */}
      {activeTab === 'po' && (
        <PurchaseOrderTab
          outletId={outletId}
          suppliers={suppliers}
          allVariants={allVariants}
          onReceiveFromPo={openGrFromPo}
        />
      )}

      {/* TAB 2: BARANG MASUK (GOODS RECEIPTS) */}
      {activeTab === 'receipts' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => openGrModal()}
              className="h-11 px-5 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Catat Barang Masuk
            </button>
          </div>

          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            {loadingReceipts ? (
              <div className="py-12 text-center text-slate-400 text-sm">Memuat riwayat...</div>
            ) : receipts.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm">
                Belum ada riwayat barang masuk.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3">Tanggal</th>
                    <th className="py-3 px-3">Supplier & Faktur</th>
                    <th className="py-3 px-3">Item Diterima</th>
                    <th className="py-3 px-3 text-right">Total Nilai</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {receipts.map((r) => {
                    const total = r.items.reduce(
                      (sum, i) => sum + Number(i.qty) * Number(i.unit_cost),
                      0
                    );
                    return (
                      <tr key={r.id} className="align-top hover:bg-[#F5F6FA]/50">
                        <td className="py-3.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                          {new Date(r.received_at).toLocaleString('id-ID')}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="font-semibold text-[#1c1c1e]">
                            {r.supplier?.name ?? 'Tanpa Supplier'}
                          </div>
                          {r.purchase_order && (
                            <span className="mt-1 inline-block px-2 py-0.5 rounded-full bg-[#7c6fd6]/10 text-[#7c6fd6] text-[10px] font-mono font-semibold">
                              {r.purchase_order.po_no}
                            </span>
                          )}
                          <div className="text-xs text-slate-400">
                            Faktur: {r.supplier_invoice_no || r.receipt_no || `#GR-${r.id}`}
                          </div>
                          {r.note && (
                            <div className="mt-1.5 inline-block px-2 py-0.5 rounded-lg bg-[#F5F6FA] text-[11px] text-slate-600">
                              Catatan: {r.note}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="space-y-1.5">
                            {r.items.map((it) => (
                              <div
                                key={it.id}
                                className="flex flex-wrap items-center justify-between gap-2 bg-[#F5F6FA] px-3 py-1.5 rounded-xl text-xs"
                              >
                                <div>
                                  <span className="font-semibold text-[#1c1c1e]">
                                    {it.variant?.product?.name ?? 'Produk'}
                                  </span>
                                  {it.variant?.name && (
                                    <span className="text-slate-500"> · {it.variant.name}</span>
                                  )}
                                  <span className="ml-1.5 text-[10px] font-mono text-slate-400">
                                    ({it.variant?.sku ?? '-'})
                                  </span>
                                </div>
                                <div className="text-slate-600 font-medium">
                                  {Number(it.qty)} pcs × {formatRp(Number(it.unit_cost))}
                                </div>
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right font-bold text-[#7c6fd6] whitespace-nowrap">
                          {formatRp(r.total_cost ?? total)}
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

      {/* TAB 3: STOK OPNAME */}
      {activeTab === 'opnames' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={openOpnameModal}
              className="h-11 px-5 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Buat Stok Opname
            </button>
          </div>

          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            {loadingOpnames ? (
              <div className="py-12 text-center text-slate-400 text-sm">Memuat riwayat...</div>
            ) : opnames.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-sm">
                Belum ada riwayat stok opname.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3">Tanggal & Ref</th>
                    <th className="py-3 px-3">Produk & Varian</th>
                    <th className="py-3 px-3 text-right">Sistem → Fisik</th>
                    <th className="py-3 px-3 text-center">Selisih</th>
                    <th className="py-3 px-3">Alasan & Petugas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {opnames.flatMap((op) =>
                    op.items.map((it) => {
                      const sysQty = Number(it.system_qty ?? 0);
                      const physQty = Number(it.physical_qty ?? 0);
                      const diff =
                        it.diff_qty !== undefined ? Number(it.diff_qty) : physQty - sysQty;

                      return (
                        <tr key={`${op.id}-${it.id}`} className="hover:bg-[#F5F6FA]/60 transition">
                          <td className="py-3 px-3 whitespace-nowrap">
                            <div className="text-xs font-semibold text-[#1c1c1e]">
                              {op.opname_no || `#OP-${op.id}`}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {new Date(op.opname_at).toLocaleString('id-ID', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-xs text-[#1c1c1e]">
                              {it.variant?.product?.name ?? 'Produk'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {it.variant?.name ?? '-'} ·{' '}
                              <span className="font-mono">{it.variant?.sku ?? '-'}</span>
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap text-xs">
                            <span className="text-slate-400">{sysQty}</span>
                            <span className="mx-1.5 text-slate-300">→</span>
                            <span className="font-bold text-[#1c1c1e]">{physQty}</span>
                          </td>
                          <td className="py-3 px-3 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                                diff > 0
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : diff < 0
                                  ? 'bg-rose-50 text-rose-600'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {diff > 0 ? `+${diff}` : diff}
                            </span>
                          </td>
                          <td className="py-3 px-3">
                            <div className="text-xs text-slate-700">
                              {it.reason || op.note || '-'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Oleh: {op.user?.name ?? 'Admin'}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: SUPPLIER */}
      {activeTab === 'suppliers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] h-fit">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">
              {editingSupplier ? `Edit Supplier — ${editingSupplier.code}` : 'Tambah Supplier'}
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveSupplierMutation.mutate();
              }}
              className="space-y-3"
            >
              <input
                type="text"
                required
                value={supCode}
                onChange={(e) => setSupCode(e.target.value)}
                placeholder="Kode supplier (misal: SUP-001) *"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <input
                type="text"
                required
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Nama supplier *"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <input
                type="text"
                value={supContact}
                onChange={(e) => setSupContact(e.target.value)}
                placeholder="Nama PIC / Kontak"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <input
                type="text"
                value={supPhone}
                onChange={(e) => setSupPhone(e.target.value)}
                placeholder="No. Telepon"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <input
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                placeholder="Email"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Tempo Pembayaran (Hari)
                </label>
                <input
                  type="number"
                  min={0}
                  value={supTermDays}
                  onChange={(e) => setSupTermDays(e.target.value)}
                  placeholder="0 = tunai"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <textarea
                rows={2}
                value={supAddress}
                onChange={(e) => setSupAddress(e.target.value)}
                placeholder="Alamat supplier"
                className="w-full p-3 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <button
                type="submit"
                disabled={saveSupplierMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
              >
                {saveSupplierMutation.isPending
                  ? 'Menyimpan...'
                  : editingSupplier
                  ? 'Perbarui Supplier'
                  : 'Simpan Supplier'}
              </button>
              {editingSupplier && (
                <button
                  type="button"
                  onClick={resetSupplierForm}
                  className="w-full h-11 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-sm font-medium cursor-pointer"
                >
                  Batal Edit
                </button>
              )}
            </form>
          </div>

          <div className="lg:col-span-8 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Daftar Supplier</h2>
            {loadingSuppliers ? (
              <div className="py-8 text-center text-slate-400 text-sm">Memuat...</div>
            ) : suppliers.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-sm">Belum ada supplier.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {suppliers.map((sup) => {
                  const active = sup.is_active !== false;
                  return (
                    <div key={sup.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className={active ? '' : 'opacity-60'}>
                        <div className="font-semibold text-sm text-[#1c1c1e]">
                          {sup.name}{' '}
                          <span className="ml-1.5 px-2 py-0.5 rounded bg-[#F5F6FA] text-[11px] font-mono text-slate-500">
                            {sup.code}
                          </span>
                          {!active && (
                            <span className="ml-1.5 px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-medium text-slate-500">
                              Nonaktif
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          {sup.contact_person || '-'} · {sup.phone || '-'}
                          {sup.email ? ` · ${sup.email}` : ''}
                        </div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          Tempo: {Number(sup.term_days ?? 0) > 0 ? `${sup.term_days} hari` : 'Tunai'}
                        </div>
                        {sup.address && (
                          <div className="text-xs text-slate-400 mt-0.5">{sup.address}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditSupplier(sup)}
                          className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] flex items-center justify-center cursor-pointer"
                          title="Edit supplier"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={toggleSupplierMutation.isPending}
                          onClick={() => toggleSupplierMutation.mutate(sup)}
                          className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer ${
                            active
                              ? 'bg-emerald-50 text-emerald-600 hover:bg-emerald-100'
                              : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                          }`}
                          title={active ? 'Nonaktifkan supplier' : 'Aktifkan supplier'}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={deleteSupplierMutation.isPending}
                          onClick={() => {
                            if (window.confirm(`Hapus supplier "${sup.name}"?`)) {
                              deleteSupplierMutation.mutate(sup.id);
                            }
                          }}
                          className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                          title="Hapus supplier"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL ATUR REORDER POINT */}
      {editingReorder && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-sm p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-[#1c1c1e]">Atur Batas Minimum Stok</h3>
              <button
                type="button"
                onClick={() => setEditingReorder(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              {editingReorder.variant?.product?.name} ({editingReorder.variant?.sku})
            </p>
            <input
              type="number"
              min={0}
              value={reorderInput}
              onChange={(e) => setReorderInput(e.target.value)}
              className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-semibold mb-4 focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
            />
            <button
              type="button"
              disabled={updateReorderMutation.isPending}
              onClick={() => updateReorderMutation.mutate()}
              className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
            >
              {updateReorderMutation.isPending ? 'Menyimpan...' : 'Simpan Batas Minimum'}
            </button>
          </div>
        </div>
      )}

      {/* MODAL BARANG MASUK */}
      {grModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl my-8">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[#1c1c1e]">
                {receivingPo ? `Terima Barang — ${receivingPo.po_no}` : 'Catat Barang Masuk'}
              </h3>
              <button
                type="button"
                onClick={closeGrModal}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createGrMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Supplier</label>
                  <select
                    value={grSupplierId}
                    onChange={(e) => setGrSupplierId(e.target.value)}
                    disabled={!!receivingPo}
                    className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm disabled:opacity-60"
                  >
                    <option value="">Tanpa Supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    No. Faktur Supplier (Opsional)
                  </label>
                  <input
                    type="text"
                    value={grInvoiceNo}
                    onChange={(e) => setGrInvoiceNo(e.target.value)}
                    placeholder="Contoh: INV-SUP-001"
                    className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1c1c1e]">Daftar Barang</span>
                  <button
                    type="button"
                    disabled={!!receivingPo}
                    onClick={() => {
                      const first = allVariants[0];
                      if (!first) return;
                      setGrItems((prev) => [
                        ...prev,
                        {
                          variant_id: String(first.id),
                          unit_id: String(first.base_unit_id),
                          qty: '1',
                          unit_cost: String(first.cost_price),
                        },
                      ]);
                    }}
                    className="text-xs font-medium text-[#7c6fd6] hover:underline cursor-pointer disabled:hidden"
                  >
                    + Tambah Baris
                  </button>
                </div>

                {/* Label Kolom */}
                <div className="grid grid-cols-12 gap-2 px-3 text-[11px] font-medium text-slate-400">
                  <span className="col-span-6">Produk / Varian</span>
                  <span className="col-span-2">Qty Masuk</span>
                  <span className="col-span-3">Harga Beli (Rp)</span>
                  <span className="col-span-1" />
                </div>

                {grItems.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-[#F5F6FA] p-3 rounded-2xl"
                  >
                    <select
                      value={row.variant_id}
                      onChange={(e) => handleGrVariantChange(idx, e.target.value)}
                      disabled={!!receivingPo || row.purchase_order_item_id !== undefined}
                      className="col-span-6 h-10 px-2.5 rounded-xl bg-white text-xs disabled:opacity-60"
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
                      max={row.max_qty}
                      step="any"
                      required
                      value={row.qty}
                      onChange={(e) => {
                        let val = e.target.value;
                        if (row.max_qty !== undefined && Number(val) > row.max_qty) {
                          val = String(row.max_qty);
                        }
                        setGrItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, qty: val } : r))
                        );
                      }}
                      title={row.max_qty !== undefined ? `Maksimal ${row.max_qty} (sisa PO)` : undefined}
                      placeholder="Qty"
                      className="col-span-2 h-10 px-2.5 rounded-xl bg-white text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      required
                      value={row.unit_cost}
                      onChange={(e) =>
                        setGrItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, unit_cost: e.target.value } : r))
                        )
                      }
                      placeholder="Harga Beli"
                      className="col-span-3 h-10 px-2.5 rounded-xl bg-white text-xs"
                    />
                    <button
                      type="button"
                      disabled={grItems.length <= 1}
                      onClick={() => setGrItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 h-10 flex items-center justify-center text-rose-500 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <input
                type="text"
                value={grNote}
                onChange={(e) => setGrNote(e.target.value)}
                placeholder="Catatan penerimaan (opsional)"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div>
                  <div className="text-[11px] text-slate-400">Estimasi Total Nilai Penerimaan</div>
                  <div className="text-base font-bold text-[#7c6fd6]">
                    {formatRp(grEstimatedTotal)}
                  </div>
                </div>
                <div className="flex gap-2">
                <button
                  type="button"
                  onClick={closeGrModal}
                  className="px-5 h-11 rounded-xl bg-[#F5F6FA] text-sm font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={createGrMutation.isPending || grItems.length === 0}
                  className="px-6 h-11 rounded-xl bg-[#1c1c1e] text-white text-sm font-medium cursor-pointer"
                >
                  {createGrMutation.isPending ? 'Memproses...' : 'Simpan Barang Masuk'}
                </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL STOK OPNAME */}
      {opnameModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl my-8">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[#1c1c1e]">Buat Stok Opname</h3>
              <button
                type="button"
                onClick={() => setOpnameModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createOpnameMutation.mutate();
              }}
              className="space-y-4"
            >
              <div className="space-y-2 max-h-64 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#1c1c1e]">
                    Hasil Hitung Fisik Gudang
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const first = allVariants[0];
                      if (!first) return;
                      setOpnameItems((prev) => [
                        ...prev,
                        { variant_id: String(first.id), physical_qty: '0', reason: '' },
                      ]);
                    }}
                    className="text-xs font-medium text-[#7c6fd6] hover:underline cursor-pointer"
                  >
                    + Tambah Item
                  </button>
                </div>

                {/* Label Kolom */}
                <div className="grid grid-cols-12 gap-2 px-3 text-[11px] font-medium text-slate-400">
                  <span className="col-span-5">Produk / Varian</span>
                  <span className="col-span-2">Stok Fisik</span>
                  <span className="col-span-4">Alasan Selisih</span>
                  <span className="col-span-1" />
                </div>

                {opnameItems.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-12 gap-2 items-center bg-[#F5F6FA] p-3 rounded-2xl"
                  >
                    <select
                      value={row.variant_id}
                      onChange={(e) =>
                        setOpnameItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, variant_id: e.target.value } : r))
                        )
                      }
                      className="col-span-5 h-10 px-2.5 rounded-xl bg-white text-xs"
                    >
                      {allVariants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={row.physical_qty}
                      onChange={(e) =>
                        setOpnameItems((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, physical_qty: e.target.value } : r
                          )
                        )
                      }
                      placeholder="Stok Fisik"
                      className="col-span-2 h-10 px-2.5 rounded-xl bg-white text-xs"
                    />
                    <input
                      type="text"
                      value={row.reason}
                      onChange={(e) =>
                        setOpnameItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, reason: e.target.value } : r))
                        )
                      }
                      placeholder="Alasan selisih (opsional)"
                      className="col-span-4 h-10 px-2.5 rounded-xl bg-white text-xs"
                    />
                    <button
                      type="button"
                      disabled={opnameItems.length <= 1}
                      onClick={() => setOpnameItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 h-10 flex items-center justify-center text-rose-500 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <input
                type="text"
                value={opnameNote}
                onChange={(e) => setOpnameNote(e.target.value)}
                placeholder="Catatan opname (misal: Opname rutin akhir bulan)"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
              />

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOpnameModalOpen(false)}
                  className="px-5 h-11 rounded-xl bg-[#F5F6FA] text-sm font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={createOpnameMutation.isPending || opnameItems.length === 0}
                  className="px-6 h-11 rounded-xl bg-[#1c1c1e] text-white text-sm font-medium cursor-pointer"
                >
                  {createOpnameMutation.isPending ? 'Memproses...' : 'Simpan Stok Opname'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}