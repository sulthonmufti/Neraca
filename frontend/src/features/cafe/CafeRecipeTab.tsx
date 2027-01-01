import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChefHat,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import type { BottleneckIngredient } from '../../stores/cartStore';

interface RecipeIngredientRow {
  id: number;
  ingredient_variant_id: number;
  sku: string;
  name: string;
  unit_id: number;
  unit_code: string;
  base_unit_code?: string;
  track_stock?: boolean;
  current_stock?: number | null;
  max_portions?: number | null;
  qty: number;
  waste_percent: number;
  base_qty_per_portion: number;
  ingredient_cost_price: number;
  cost_per_portion: number;
  note: string | null;
}

interface RecipeRecord {
  id: number;
  variant_id: number;
  sku: string;
  menu_name: string;
  sell_price: number;
  current_cost_price: number;
  calculated_cost: number;
  margin_pct: number;
  yield_qty: number;
  note: string | null;
  is_active: boolean;
  available_portions: number | null;
  bottleneck_ingredient?: BottleneckIngredient | null;
  items: RecipeIngredientRow[];
}

interface UnitOption {
  id: number;
  code: string;
  name: string;
  factor: number;
}

interface IngredientOption {
  variant_id: number;
  sku: string;
  name: string;
  kind: string;
  track_stock: boolean;
  base_unit_id: number;
  base_unit_code: string;
  cost_price: number;
  units: UnitOption[];
}

interface MenuOption {
  variant_id: number;
  sku: string;
  name: string;
  kind: string;
  sell_price: number;
  cost_price: number;
  has_recipe: boolean;
}

interface ModifierOptionBom {
  id: number;
  group_name: string;
  option_name: string;
  price_delta: number;
  ingredients: {
    id: number;
    ingredient_variant_id: number;
    ingredient_name: string;
    unit_id: number;
    unit_code: string;
    qty: number;
    waste_percent: number;
  }[];
}

interface FormIngredientItem {
  ingredient_variant_id: string;
  unit_id: string;
  qty: string;
  waste_percent: string;
  note: string;
}

const LOW_PORTION_THRESHOLD = 5;

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const formatQty = (n: number) =>
  Number(n).toLocaleString('id-ID', { maximumFractionDigits: 3 });

const extractErr = (err: any, fallback: string) => {
  const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
  return firstErr?.[0] || err.response?.data?.message || fallback;
};

export function CafeRecipeTab() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);

  const [subView, setSubView] = useState<'menu_recipes' | 'modifier_bom'>('menu_recipes');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modal Resep Menu
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<RecipeRecord | null>(null);
  const [variantId, setVariantId] = useState('');
  const [yieldQty, setYieldQty] = useState('1');
  const [recipeNote, setRecipeNote] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [syncCostOnSave, setSyncCostOnSave] = useState(true);
  const [rows, setRows] = useState<FormIngredientItem[]>([
    { ingredient_variant_id: '', unit_id: '', qty: '1', waste_percent: '0', note: '' },
  ]);

  // Modal Bahan Baku Modifier
  const [editingModOpt, setEditingModOpt] = useState<ModifierOptionBom | null>(null);
  const [modRows, setModRows] = useState<FormIngredientItem[]>([]);

  const notify = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    if (type === 'success') setTimeout(() => setFeedback(null), 3500);
  };

  const { data: recipes = [], isLoading } = useQuery<RecipeRecord[]>({
    queryKey: ['cafe-recipes', outletId],
    queryFn: async () =>
      (await api.get('/cafe/recipes', { params: { outlet_id: outletId } })).data?.data ?? [],
  });

  const { data: formOptions } = useQuery<{
    menus: MenuOption[];
    ingredients: IngredientOption[];
    modifier_options: ModifierOptionBom[];
  }>({
    queryKey: ['cafe-recipes-form-options'],
    queryFn: async () => (await api.get('/cafe/recipes/form-options')).data?.data,
  });

  const menus = formOptions?.menus ?? [];
  const ingredients = formOptions?.ingredients ?? [];
  const modifierOptions = formOptions?.modifier_options ?? [];

  const ingredientMap = useMemo(() => {
    const map = new Map<number, IngredientOption>();
    for (const ing of ingredients) map.set(ing.variant_id, ing);
    return map;
  }, [ingredients]);

  // Ringkasan bahan baku kritis (cukup untuk <= 5 porsi atau habis) dari seluruh resep aktif
  const criticalIngredients = useMemo(() => {
    const map = new Map<
      number,
      {
        variant_id: number;
        name: string;
        stock_qty: number;
        unit_code: string;
        min_portions: number;
        affected_menus: string[];
      }
    >();

    for (const r of recipes) {
      if (!r.is_active) continue;
      for (const it of r.items) {
        if (it.max_portions === null || it.max_portions === undefined) continue;
        if (it.max_portions > LOW_PORTION_THRESHOLD) continue;

        const existing = map.get(it.ingredient_variant_id);
        if (!existing) {
          map.set(it.ingredient_variant_id, {
            variant_id: it.ingredient_variant_id,
            name: it.name,
            stock_qty: Number(it.current_stock ?? 0),
            unit_code: it.base_unit_code || it.unit_code,
            min_portions: it.max_portions,
            affected_menus: [r.menu_name],
          });
        } else {
          existing.min_portions = Math.min(existing.min_portions, it.max_portions);
          if (!existing.affected_menus.includes(r.menu_name)) {
            existing.affected_menus.push(r.menu_name);
          }
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => a.min_portions - b.min_portions);
  }, [recipes]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['cafe-recipes'] });
    queryClient.invalidateQueries({ queryKey: ['cafe-recipes-form-options'] });
    queryClient.invalidateQueries({ queryKey: ['pos-catalog'] });
  };

  const saveRecipeMutation = useMutation({
    mutationFn: async () => {
      await api.post('/cafe/recipes', {
        variant_id: Number(variantId),
        yield_qty: Math.max(0.001, Number(yieldQty) || 1),
        note: recipeNote.trim() || null,
        is_active: isActive,
        sync_cost_price: syncCostOnSave,
        items: rows.map((r) => ({
          ingredient_variant_id: Number(r.ingredient_variant_id),
          unit_id: Number(r.unit_id),
          qty: Number(r.qty),
          waste_percent: Number(r.waste_percent) || 0,
          note: r.note.trim() || null,
        })),
      });
    },
    onSuccess: () => {
      setModalOpen(false);
      invalidateAll();
      notify('success', 'Resep bahan baku berhasil disimpan.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal menyimpan resep.')),
  });

  const deleteRecipeMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/cafe/recipes/${id}`);
    },
    onSuccess: () => {
      invalidateAll();
      notify('success', 'Resep berhasil dihapus.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal menghapus resep.')),
  });

  const syncAllCostMutation = useMutation({
    mutationFn: async () => (await api.post('/cafe/recipes/sync-all-costs')).data,
    onSuccess: (res) => {
      invalidateAll();
      notify('success', res?.message || 'HPP seluruh resep berhasil diperbarui.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal sinkron HPP resep.')),
  });

  const saveModBomMutation = useMutation({
    mutationFn: async () => {
      if (!editingModOpt) return;
      await api.put(`/cafe/modifier-options/${editingModOpt.id}/ingredients`, {
        ingredients: modRows
          .filter((r) => r.ingredient_variant_id && Number(r.qty) > 0)
          .map((r) => ({
            ingredient_variant_id: Number(r.ingredient_variant_id),
            unit_id: Number(r.unit_id),
            qty: Number(r.qty),
            waste_percent: Number(r.waste_percent) || 0,
          })),
      });
    },
    onSuccess: () => {
      setEditingModOpt(null);
      invalidateAll();
      notify('success', 'Bahan baku opsi modifier berhasil disimpan.');
    },
    onError: (err) => notify('error', extractErr(err, 'Gagal menyimpan bahan baku modifier.')),
  });

  const openCreateRecipe = () => {
    setEditingRecipe(null);
    const firstAvailableMenu = menus.find((m) => !m.has_recipe) ?? menus[0];
    setVariantId(firstAvailableMenu ? String(firstAvailableMenu.variant_id) : '');
    setYieldQty('1');
    setRecipeNote('');
    setIsActive(true);
    setSyncCostOnSave(true);
    setRows([{ ingredient_variant_id: '', unit_id: '', qty: '1', waste_percent: '0', note: '' }]);
    setModalOpen(true);
  };

  const openEditRecipe = (r: RecipeRecord) => {
    setEditingRecipe(r);
    setVariantId(String(r.variant_id));
    setYieldQty(String(r.yield_qty));
    setRecipeNote(r.note ?? '');
    setIsActive(r.is_active);
    setSyncCostOnSave(true);
    setRows(
      r.items.map((it) => ({
        ingredient_variant_id: String(it.ingredient_variant_id),
        unit_id: String(it.unit_id),
        qty: String(it.qty),
        waste_percent: String(it.waste_percent),
        note: it.note ?? '',
      }))
    );
    setModalOpen(true);
  };

  const openModBomModal = (opt: ModifierOptionBom) => {
    setEditingModOpt(opt);
    setModRows(
      opt.ingredients.length > 0
        ? opt.ingredients.map((mi) => ({
            ingredient_variant_id: String(mi.ingredient_variant_id),
            unit_id: String(mi.unit_id),
            qty: String(mi.qty),
            waste_percent: String(mi.waste_percent),
            note: '',
          }))
        : [{ ingredient_variant_id: '', unit_id: '', qty: '1', waste_percent: '0', note: '' }]
    );
  };

  const liveEstimatedCost = useMemo(() => {
    const y = Math.max(0.001, Number(yieldQty) || 1);
    let total = 0;
    for (const r of rows) {
      const ing = ingredientMap.get(Number(r.ingredient_variant_id));
      if (!ing) continue;
      const unitObj = ing.units.find((u) => u.id === Number(r.unit_id));
      const factor = unitObj?.factor ?? 1;
      const qty = Number(r.qty) || 0;
      const waste = Math.max(0, Number(r.waste_percent) || 0);
      const basePerPortion = (qty * (1 + waste / 100) * factor) / y;
      total += basePerPortion * ing.cost_price;
    }
    return Math.round(total);
  }, [rows, yieldQty, ingredientMap]);

  const handleIngredientChange = (
    setter: React.Dispatch<React.SetStateAction<FormIngredientItem[]>>,
    idx: number,
    nextIngId: string
  ) => {
    const ing = ingredientMap.get(Number(nextIngId));
    setter((prev) =>
      prev.map((row, i) =>
        i === idx
          ? {
              ...row,
              ingredient_variant_id: nextIngId,
              unit_id: ing ? String(ing.base_unit_id) : '',
            }
          : row
      )
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 bg-[#F5F6FA] p-1 rounded-xl w-fit text-xs font-semibold">
          <button
            type="button"
            onClick={() => setSubView('menu_recipes')}
            className={`px-3.5 h-8 rounded-lg flex items-center gap-1.5 cursor-pointer ${
              subView === 'menu_recipes' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <ChefHat className="w-3.5 h-3.5" /> Resep Menu ({recipes.length})
          </button>
          <button
            type="button"
            onClick={() => setSubView('modifier_bom')}
            className={`px-3.5 h-8 rounded-lg flex items-center gap-1.5 cursor-pointer ${
              subView === 'modifier_bom' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" /> Bahan Modifier ({modifierOptions.length})
          </button>
        </div>

        {subView === 'menu_recipes' && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={syncAllCostMutation.isPending || recipes.length === 0}
              onClick={() => syncAllCostMutation.mutate()}
              className="h-9 px-3.5 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              title="Perbarui cost_price seluruh varian menu mengikuti harga modal bahan baku terbaru"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncAllCostMutation.isPending ? 'animate-spin' : ''}`} />
              Sinkron HPP Semua
            </button>
            <button
              type="button"
              onClick={openCreateRecipe}
              className="h-9 px-4 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Buat Resep
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center gap-2 ${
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

      {/* VIEW 1: RESEP MENU */}
      {subView === 'menu_recipes' ? (
        isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" /> Memuat daftar resep...
          </div>
        ) : recipes.length === 0 ? (
          <div className="py-12 text-center space-y-1">
            <p className="text-sm font-medium text-[#1c1c1e]">Belum ada resep bahan baku</p>
            <p className="text-xs text-slate-400">
              Tambahkan bahan baku (jenis <b>ingredient</b>) di menu Produk lalu susun resep di sini.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Banner Bahan Baku Kritis / Perlu Restock */}
            {criticalIngredients.length > 0 && (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200/70 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-amber-900 font-semibold text-xs">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {criticalIngredients.length} Bahan Baku Menipis / Habis (≤ {LOW_PORTION_THRESHOLD} porsi)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/inventory')}
                    className="px-3 h-8 rounded-xl bg-amber-900 hover:bg-black text-white text-[11px] font-semibold inline-flex items-center gap-1.5 w-fit cursor-pointer"
                  >
                    Restock di Stok Gudang
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {criticalIngredients.map((ci) => (
                    <div
                      key={ci.variant_id}
                      className={`px-3 py-1.5 rounded-xl text-[11px] border ${
                        ci.min_portions <= 0
                          ? 'bg-rose-50 border-rose-200 text-rose-700'
                          : 'bg-white border-amber-200 text-amber-900'
                      }`}
                    >
                      <span className="font-semibold">{ci.name}</span>
                      <span className="mx-1">·</span>
                      <span>
                        Sisa <b>{formatQty(ci.stock_qty)} {ci.unit_code}</b>
                      </span>
                      <span className="mx-1">·</span>
                      <span>
                        {ci.min_portions <= 0 ? 'Habis' : `Cukup ${ci.min_portions} porsi`}
                      </span>
                      <span className="text-[10px] opacity-75 ml-1">
                        ({ci.affected_menus.join(', ')})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {recipes.map((r) => {
                const costDiff = r.calculated_cost !== r.current_cost_price;
                const bottleneck = r.bottleneck_ingredient;
                const isLow = r.available_portions !== null && r.available_portions <= LOW_PORTION_THRESHOLD;
                const isEmpty = r.available_portions !== null && r.available_portions <= 0;

                return (
                  <div
                    key={r.id}
                    className="p-5 rounded-2xl border border-slate-100 bg-[#F5F6FA]/40 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-sm text-[#1c1c1e]">{r.menu_name}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {r.sku} · Hasil: {r.yield_qty} porsi
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {r.available_portions !== null && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                isEmpty
                                  ? 'bg-rose-50 text-rose-600'
                                  : isLow
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {isEmpty ? 'Bahan Habis' : `Est. ${r.available_portions} porsi`}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              r.is_active ? 'bg-[#ede9fe] text-[#5b4bc4]' : 'bg-slate-200 text-slate-500'
                            }`}
                          >
                            {r.is_active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </div>
                      </div>

                      {/* Info Bahan Penahan (Bottleneck) */}
                      {bottleneck && (
                        <div
                          className={`px-3 py-2 rounded-xl text-[11px] flex items-center justify-between gap-2 ${
                            isEmpty
                              ? 'bg-rose-50 text-rose-700'
                              : isLow
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-white text-slate-600'
                          }`}
                        >
                          <span className="truncate">
                            {isEmpty ? 'Habis pada: ' : 'Penentu porsi: '}
                            <b className="text-current">{bottleneck.name}</b>
                          </span>
                          <span className="font-semibold shrink-0">
                            Sisa {formatQty(bottleneck.stock_qty)} {bottleneck.unit_code}
                          </span>
                        </div>
                      )}

                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div className="p-2.5 rounded-xl bg-white">
                          <div className="text-[10px] text-slate-400">Harga Jual</div>
                          <div className="font-bold text-[#1c1c1e]">{formatRp(r.sell_price)}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white">
                          <div className="text-[10px] text-slate-400">HPP Resep</div>
                          <div className="font-bold text-[#7c6fd6]">{formatRp(r.calculated_cost)}</div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white">
                          <div className="text-[10px] text-slate-400">Margin</div>
                          <div className="font-bold text-emerald-700">{r.margin_pct}%</div>
                        </div>
                      </div>

                      {costDiff && (
                        <div className="text-[10px] text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg">
                          HPP master ({formatRp(r.current_cost_price)}) berbeda dari HPP resep terbaru ({formatRp(r.calculated_cost)}).
                        </div>
                      )}

                      <div className="space-y-1.5 pt-2 border-t border-slate-200/60">
                        {r.items.map((it) => {
                          const isBottleneckRow = bottleneck?.variant_id === it.ingredient_variant_id;
                          const rowLow =
                            it.max_portions !== null &&
                            it.max_portions !== undefined &&
                            it.max_portions <= LOW_PORTION_THRESHOLD;

                          return (
                            <div key={it.id} className="flex items-start justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <div className="text-slate-700">
                                  <span className="font-medium">{it.name}</span> ·{' '}
                                  <b>{formatQty(it.qty)} {it.unit_code}</b>
                                  {it.waste_percent > 0 && (
                                    <span className="text-[10px] text-amber-700 ml-1">
                                      (+{it.waste_percent}% susut)
                                    </span>
                                  )}
                                </div>
                                {it.current_stock !== null && it.current_stock !== undefined && (
                                  <div
                                    className={`text-[10px] mt-0.5 ${
                                      it.max_portions !== null && it.max_portions !== undefined && it.max_portions <= 0
                                        ? 'text-rose-600 font-semibold'
                                        : rowLow
                                        ? 'text-amber-700 font-medium'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    Sisa stok: {formatQty(it.current_stock)} {it.base_unit_code || it.unit_code}
                                    {it.max_portions !== null && it.max_portions !== undefined && (
                                      <span> · cukup {it.max_portions} porsi</span>
                                    )}
                                    {isBottleneckRow && (
                                      <span className="ml-1 px-1.5 py-0.2 rounded bg-slate-200/70 text-slate-700 text-[9px] font-semibold">
                                        Penahan
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <span className="text-slate-500 font-medium shrink-0">
                                {formatRp(it.cost_per_portion)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-200/60">
                      <button
                        type="button"
                        onClick={() => openEditRecipe(r)}
                        className="h-8 px-3 rounded-xl bg-white hover:bg-slate-100 text-slate-700 text-xs font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Hapus resep "${r.menu_name}"?`)) {
                            deleteRecipeMutation.mutate(r.id);
                          }
                        }}
                        className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                        title="Hapus Resep"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )
      ) : (
        /* VIEW 2: BAHAN BAKU OPSI MODIFIER */
        <div className="overflow-x-auto border border-slate-100 rounded-2xl">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#F5F6FA]">
              <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-3">Grup & Opsi Modifier</th>
                <th className="py-2.5 px-3">Pemakaian Bahan Baku</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {modifierOptions.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-10 text-center text-slate-400">
                    Belum ada opsi modifier. Buat dulu di tab Modifier Menu.
                  </td>
                </tr>
              ) : (
                modifierOptions.map((opt) => (
                  <tr key={opt.id} className="hover:bg-[#F5F6FA]/50">
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[#1c1c1e]">{opt.option_name}</div>
                      <div className="text-[10px] text-slate-400">
                        {opt.group_name} · {opt.price_delta > 0 ? `+${formatRp(opt.price_delta)}` : 'Gratis'}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      {opt.ingredients.length === 0 ? (
                        <span className="text-slate-400">Tidak memotong bahan tambahan</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {opt.ingredients.map((mi) => (
                            <span
                              key={mi.id}
                              className="px-2 py-0.5 rounded-lg bg-[#ede9fe] text-[#5b4bc4] text-[11px] font-medium"
                            >
                              {mi.ingredient_name}: {formatQty(mi.qty)} {mi.unit_code}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => openModBomModal(opt)}
                        className="h-8 px-3 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-xs font-semibold cursor-pointer"
                      >
                        Atur Bahan
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL BUAT / EDIT RESEP MENU */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-2xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                {editingRecipe ? `Edit Resep — ${editingRecipe.menu_name}` : 'Buat Resep Bahan Baku'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveRecipeMutation.mutate();
              }}
              className="p-6 space-y-4 overflow-y-auto flex-1"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Varian Menu *</label>
                  <select
                    required
                    disabled={!!editingRecipe}
                    value={variantId}
                    onChange={(e) => setVariantId(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs font-semibold disabled:opacity-60"
                  >
                    <option value="">-- Pilih Menu --</option>
                    {menus.map((m) => (
                      <option key={m.variant_id} value={m.variant_id}>
                        {m.name} ({m.sku}){m.has_recipe && !editingRecipe ? ' [Sudah ada resep]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Hasil (Yield Porsi) *
                  </label>
                  <input
                    type="number"
                    required
                    min={0.001}
                    step="any"
                    value={yieldQty}
                    onChange={(e) => setYieldQty(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs font-semibold"
                  />
                </div>
              </div>

              {/* Daftar Bahan Baku */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-xs font-semibold text-[#1c1c1e]">Komposisi Bahan Baku *</span>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Isi takaran bahan (<b>Qty</b>) dan perkiraan terbuang (<b>Susut %</b>, isi 0 jika tidak ada).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setRows((prev) => [
                        ...prev,
                        { ingredient_variant_id: '', unit_id: '', qty: '1', waste_percent: '0', note: '' },
                      ])
                    }
                    className="text-[11px] font-semibold text-[#7c6fd6] hover:underline flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Tambah Bahan
                  </button>
                </div>

                {/* Header Kolom Desktop */}
                <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <div className="col-span-5">Bahan Baku</div>
                  <div className="col-span-2 text-right">Takaran (Qty)</div>
                  <div className="col-span-2">Satuan</div>
                  <div className="col-span-2 text-right">Susut (%)</div>
                  <div className="col-span-1" />
                </div>

                {rows.map((row, idx) => {
                  const selectedIng = ingredientMap.get(Number(row.ingredient_variant_id));
                  const allowedUnits = selectedIng?.units ?? [];

                  return (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-[#F5F6FA] grid grid-cols-12 gap-2 items-end sm:items-center"
                    >
                      <div className="col-span-12 sm:col-span-5">
                        <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                          Bahan Baku *
                        </label>
                        <select
                          required
                          value={row.ingredient_variant_id}
                          onChange={(e) => handleIngredientChange(setRows, idx, e.target.value)}
                          className="w-full h-9 px-2.5 rounded-lg bg-white text-xs"
                        >
                          <option value="">-- Pilih Bahan --</option>
                          {ingredients
                            .filter((ing) => String(ing.variant_id) !== variantId)
                            .map((ing) => (
                              <option key={ing.variant_id} value={ing.variant_id}>
                                {ing.name} ({ing.base_unit_code})
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                          Takaran (Qty) *
                        </label>
                        <input
                          type="number"
                          required
                          min={0.001}
                          step="any"
                          value={row.qty}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                            )
                          }
                          placeholder="Qty"
                          aria-label="Takaran (Qty)"
                          className="w-full h-9 px-2.5 rounded-lg bg-white text-xs text-right font-semibold"
                        />
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                          Satuan *
                        </label>
                        <select
                          required
                          value={row.unit_id}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, unit_id: e.target.value } : r))
                            )
                          }
                          aria-label="Satuan"
                          className="w-full h-9 px-2 rounded-lg bg-white text-xs"
                        >
                          <option value="">Satuan</option>
                          {allowedUnits.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.code}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="col-span-3 sm:col-span-2">
                        <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                          Susut (%)
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            max={95}
                            step="any"
                            value={row.waste_percent}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((r, i) => (i === idx ? { ...r, waste_percent: e.target.value } : r))
                              )
                            }
                            placeholder="0"
                            aria-label="Susut (%)"
                            title="Persentase bahan susut / terbuang saat produksi (0–95%)"
                            className="w-full h-9 pl-2 pr-6 rounded-lg bg-white text-xs text-right"
                          />
                          <span className="text-[10px] text-slate-400 font-medium absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none">
                            %
                          </span>
                        </div>
                      </div>

                      <div className="col-span-1 flex justify-end">
                        {rows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="w-8 h-8 rounded-lg text-rose-500 hover:bg-white flex items-center justify-center cursor-pointer"
                            title="Hapus baris bahan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-3.5 rounded-2xl bg-[#f6f4ff] flex items-center justify-between text-xs">
                <span className="font-medium text-slate-600">Estimasi HPP per Porsi</span>
                <span className="text-base font-bold text-[#5b4bc4]">{formatRp(liveEstimatedCost)}</span>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncCostOnSave}
                    onChange={(e) => setSyncCostOnSave(e.target.checked)}
                    className="rounded accent-[#8b7fd0]"
                  />
                  Otomatis perbarui HPP master varian
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="rounded accent-[#1c1c1e]"
                  />
                  Resep Aktif
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveRecipeMutation.isPending}
                  className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {saveRecipeMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan Resep
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL ATUR BAHAN BAKU OPSI MODIFIER */}
      {editingModOpt && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-lg max-h-[85vh] flex flex-col shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-base font-semibold text-[#1c1c1e]">
                  Bahan Tambahan — {editingModOpt.option_name}
                </h3>
                <p className="text-xs text-slate-400">Grup: {editingModOpt.group_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingModOpt(null)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3 overflow-y-auto flex-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#1c1c1e]">Daftar Bahan Tambahan</span>
                <button
                  type="button"
                  onClick={() =>
                    setModRows((prev) => [
                      ...prev,
                      { ingredient_variant_id: '', unit_id: '', qty: '1', waste_percent: '0', note: '' },
                    ])
                  }
                  className="text-[11px] font-semibold text-[#7c6fd6] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Tambah Bahan
                </button>
              </div>

              <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <div className="col-span-6">Bahan Baku</div>
                <div className="col-span-2 text-right">Qty</div>
                <div className="col-span-3">Satuan</div>
                <div className="col-span-1" />
              </div>

              {modRows.map((row, idx) => {
                const selectedIng = ingredientMap.get(Number(row.ingredient_variant_id));
                const allowedUnits = selectedIng?.units ?? [];
                return (
                  <div key={idx} className="p-3 rounded-xl bg-[#F5F6FA] grid grid-cols-12 gap-2 items-end sm:items-center">
                    <div className="col-span-12 sm:col-span-6">
                      <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                        Bahan Baku
                      </label>
                      <select
                        value={row.ingredient_variant_id}
                        onChange={(e) => handleIngredientChange(setModRows, idx, e.target.value)}
                        className="w-full h-9 px-2 rounded-lg bg-white text-xs"
                      >
                        <option value="">-- Tidak ada --</option>
                        {ingredients.map((ing) => (
                          <option key={ing.variant_id} value={ing.variant_id}>
                            {ing.name} ({ing.base_unit_code})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-5 sm:col-span-2">
                      <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                        Qty
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={row.qty}
                        onChange={(e) =>
                          setModRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                          )
                        }
                        aria-label="Qty bahan tambahan"
                        className="w-full h-9 px-2 rounded-lg bg-white text-xs text-right font-semibold"
                      />
                    </div>
                    <div className="col-span-5 sm:col-span-3">
                      <label className="block sm:hidden text-[10px] font-medium text-slate-500 mb-1">
                        Satuan
                      </label>
                      <select
                        value={row.unit_id}
                        onChange={(e) =>
                          setModRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, unit_id: e.target.value } : r))
                          )
                        }
                        aria-label="Satuan bahan tambahan"
                        className="w-full h-9 px-2 rounded-lg bg-white text-xs"
                      >
                        <option value="">Satuan</option>
                        {allowedUnits.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      onClick={() => setModRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-2 sm:col-span-1 h-9 text-rose-500 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditingModOpt(null)}
                className="px-4 h-9 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saveModBomMutation.isPending}
                onClick={() => saveModBomMutation.mutate()}
                className="px-5 h-9 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold cursor-pointer"
              >
                {saveModBomMutation.isPending ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}