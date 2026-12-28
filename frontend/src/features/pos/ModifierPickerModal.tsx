import { useMemo, useState } from 'react';
import { AlertCircle, Check, Minus, Plus, X } from 'lucide-react';
import type {
  CatalogItem,
  ModifierGroupItem,
  SelectedModifier,
} from '../../stores/cartStore';

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

interface Props {
  product: CatalogItem;
  initialModifiers?: SelectedModifier[];
  initialNote?: string;
  initialQty?: number;
  mode?: 'add' | 'edit';
  onConfirm: (modifiers: SelectedModifier[], note: string, qty: number) => void;
  onClose: () => void;
}

export function ModifierPickerModal({
  product,
  initialModifiers,
  initialNote = '',
  initialQty = 1,
  mode = 'add',
  onConfirm,
  onClose,
}: Props) {
  const groups = useMemo<ModifierGroupItem[]>(
    () => product.modifier_groups ?? [],
    [product.modifier_groups]
  );

  const [selectedIdsByGroup, setSelectedIdsByGroup] = useState<Record<number, number[]>>(() => {
    const init: Record<number, number[]> = {};
    if (initialModifiers && initialModifiers.length > 0) {
      for (const m of initialModifiers) {
        init[m.group_id] = [...(init[m.group_id] ?? []), m.option_id];
      }
      return init;
    }

    for (const g of groups) {
      const defaults = g.options.filter((o) => o.is_default).map((o) => o.id);
      if (g.selection_type === 'single') {
        init[g.id] = defaults.length > 0 ? [defaults[0]] : [];
      } else {
        init[g.id] = defaults.slice(0, g.max_select);
      }
    }
    return init;
  });

  const [note, setNote] = useState(initialNote);
  const [qty, setQty] = useState(Math.max(1, initialQty));

  const toggleOption = (group: ModifierGroupItem, optionId: number) => {
    setSelectedIdsByGroup((prev) => {
      const current = prev[group.id] ?? [];
      if (group.selection_type === 'single') {
        if (current.includes(optionId) && !group.is_required) {
          return { ...prev, [group.id]: [] };
        }
        return { ...prev, [group.id]: [optionId] };
      }

      if (current.includes(optionId)) {
        return { ...prev, [group.id]: current.filter((id) => id !== optionId) };
      }
      if (current.length >= group.max_select) {
        return prev;
      }
      return { ...prev, [group.id]: [...current, optionId] };
    });
  };

  const selectedModifiers = useMemo<SelectedModifier[]>(() => {
    const list: SelectedModifier[] = [];
    for (const g of groups) {
      const picked = selectedIdsByGroup[g.id] ?? [];
      for (const opt of g.options) {
        if (picked.includes(opt.id)) {
          list.push({
            group_id: g.id,
            group_name: g.name,
            option_id: opt.id,
            option_name: opt.name,
            price_delta: Number(opt.price_delta || 0),
          });
        }
      }
    }
    return list;
  }, [groups, selectedIdsByGroup]);

  const validationErrors = useMemo(() => {
    const errs: string[] = [];
    for (const g of groups) {
      const count = (selectedIdsByGroup[g.id] ?? []).length;
      if (count < g.min_select) {
        errs.push(`"${g.name}" wajib pilih minimal ${g.min_select} opsi.`);
      } else if (count > g.max_select) {
        errs.push(`"${g.name}" maksimal pilih ${g.max_select} opsi.`);
      }
    }
    return errs;
  }, [groups, selectedIdsByGroup]);

  const modifierDelta = selectedModifiers.reduce((sum, m) => sum + m.price_delta, 0);
  const unitPrice = Math.max(0, product.sell_price + modifierDelta);
  const totalPrice = unitPrice * qty;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-[28px] w-full max-w-md max-h-[90vh] flex flex-col shadow-xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div>
            <h3 className="text-base font-semibold text-[#1c1c1e]">{product.name}</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Harga dasar: {formatRp(product.sell_price)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {groups.map((group) => {
            const picked = selectedIdsByGroup[group.id] ?? [];
            const isAtMax =
              group.selection_type === 'multiple' && picked.length >= group.max_select;

            return (
              <div key={group.id} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-[#1c1c1e]">{group.name}</h4>
                    <p className="text-[10px] text-slate-400">
                      {group.selection_type === 'single'
                        ? 'Pilih 1'
                        : `Pilih ${group.min_select > 0 ? `${group.min_select}–` : 'maks '}${group.max_select}`}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      group.is_required || group.min_select > 0
                        ? picked.length >= group.min_select
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-600'
                        : 'bg-[#F5F6FA] text-slate-500'
                    }`}
                  >
                    {group.is_required || group.min_select > 0 ? 'Wajib' : 'Opsional'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2">
                  {group.options.map((opt) => {
                    const checked = picked.includes(opt.id);
                    const disabled = !checked && isAtMax;

                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleOption(group, opt.id)}
                        className={`px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          checked
                            ? 'border-[#8b7fd0] bg-[#f6f4ff] text-[#1c1c1e]'
                            : 'border-slate-100 bg-[#F5F6FA] text-slate-700 hover:border-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-4 h-4 shrink-0 flex items-center justify-center border ${
                              group.selection_type === 'single' ? 'rounded-full' : 'rounded-md'
                            } ${
                              checked
                                ? 'bg-[#8b7fd0] border-[#8b7fd0] text-white'
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span className="text-xs font-medium truncate">{opt.name}</span>
                        </div>
                        <span className="text-[11px] font-semibold text-[#7c6fd6] shrink-0">
                          {opt.price_delta === 0
                            ? 'Gratis'
                            : opt.price_delta > 0
                            ? `+${formatRp(opt.price_delta)}`
                            : formatRp(opt.price_delta)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div>
            <label className="block text-xs font-semibold text-[#1c1c1e] mb-1.5">
              Catatan Pesanan (Opsional)
            </label>
            <input
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Contoh: Es sedikit, tanpa sedotan..."
              className="w-full h-10 px-3.5 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
            />
          </div>

          {validationErrors.length > 0 && (
            <div className="p-3 rounded-xl bg-rose-50 text-rose-600 text-[11px] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{validationErrors[0]}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-1.5 bg-[#F5F6FA] rounded-xl p-1">
            <button
              type="button"
              onClick={() => setQty((q) => Math.max(1, q - 1))}
              className="w-8 h-8 rounded-lg bg-white text-[#1c1c1e] flex items-center justify-center cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-7 text-center text-xs font-bold">{qty}</span>
            <button
              type="button"
              onClick={() => setQty((q) => q + 1)}
              className="w-8 h-8 rounded-lg bg-white text-[#1c1c1e] flex items-center justify-center cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={validationErrors.length > 0}
            onClick={() => onConfirm(selectedModifiers, note, qty)}
            className="flex-1 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center justify-between px-4 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <span>{mode === 'edit' ? 'Simpan Perubahan' : 'Tambah ke Keranjang'}</span>
            <span>{formatRp(totalPrice)}</span>
          </button>
        </div>
      </div>
    </div>
  );
}