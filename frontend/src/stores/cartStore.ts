import { create } from 'zustand';

export interface ModifierOptionItem {
  id: number;
  name: string;
  price_delta: number;
  is_default: boolean;
}

export interface ModifierGroupItem {
  id: number;
  name: string;
  selection_type: 'single' | 'multiple';
  is_required: boolean;
  min_select: number;
  max_select: number;
  sort_order: number;
  options: ModifierOptionItem[];
}

export interface SelectedModifier {
  group_id: number;
  group_name: string;
  option_id: number;
  option_name: string;
  price_delta: number;
}

export interface BottleneckIngredient {
  variant_id: number;
  sku: string;
  name: string;
  stock_qty: number;
  unit_code: string;
  required_per_portion: number;
  max_portions: number;
}

export interface CatalogItem {
  variant_id: number;
  product_id: number;
  name: string;
  product_name: string;
  variant_name: string;
  sku: string;
  category_id: number | null;
  base_unit_id: number;
  unit_code: string;
  sell_price: number;
  track_stock: boolean;
  stock_qty: number;
  tax_rate: number;
  tax_inclusive: boolean;
  barcodes: string[];
  modifier_groups?: ModifierGroupItem[];
  has_recipe?: boolean;
  recipe_cost?: number | null;
  available_portions?: number | null;
  bottleneck_ingredient?: BottleneckIngredient | null;
}

export interface CartItem {
  cart_key: string;
  variant_id: number;
  unit_id: number;
  name_snapshot: string;
  sku_snapshot: string;
  unit_code: string;
  base_price: number;
  unit_price: number;
  qty: number;
  modifiers: SelectedModifier[];
  note: string;
}

export interface SelectedMember {
  id: number;
  name: string;
  member_no: string;
  discount_percent?: number;
}

export function buildCartKey(
  variantId: number,
  modifiers: SelectedModifier[] = [],
  note = ''
): string {
  const optPart = modifiers
    .map((m) => m.option_id)
    .sort((a, b) => a - b)
    .join(',');
  const notePart = note.trim().toLowerCase();
  return `${variantId}|${optPart}|${notePart}`;
}

interface CartState {
  activeHoldId: number | null;
  items: CartItem[];
  member: SelectedMember | null;
  note: string;
  addItem: (
    product: CatalogItem,
    modifiers?: SelectedModifier[],
    itemNote?: string,
    qty?: number
  ) => void;
  updateQty: (cartKey: string, delta: number) => void;
  updateItemCustomization: (
    cartKey: string,
    modifiers: SelectedModifier[],
    itemNote: string,
    qty?: number
  ) => void;
  removeItem: (cartKey: string) => void;
  setMember: (member: SelectedMember | null) => void;
  setNote: (note: string) => void;
  loadHoldSale: (holdId: number, items: CartItem[], member: SelectedMember | null) => void;
  clearCart: () => void;
}

export const useCartStore = create<CartState>((set) => ({
  activeHoldId: null,
  items: [],
  member: null,
  note: '',

  addItem: (product, modifiers = [], itemNote = '', qty = 1) =>
    set((state) => {
      const cleanNote = itemNote.trim();
      const cartKey = buildCartKey(product.variant_id, modifiers, cleanNote);
      const modifierDelta = modifiers.reduce((sum, m) => sum + Number(m.price_delta || 0), 0);
      const unitPrice = Math.max(0, product.sell_price + modifierDelta);

      const existing = state.items.find((i) => i.cart_key === cartKey);
      if (existing) {
        return {
          items: state.items.map((i) =>
            i.cart_key === cartKey ? { ...i, qty: i.qty + qty } : i
          ),
        };
      }
      return {
        items: [
          ...state.items,
          {
            cart_key: cartKey,
            variant_id: product.variant_id,
            unit_id: product.base_unit_id,
            name_snapshot: product.name,
            sku_snapshot: product.sku,
            unit_code: product.unit_code,
            base_price: product.sell_price,
            unit_price: unitPrice,
            qty,
            modifiers,
            note: cleanNote,
          },
        ],
      };
    }),

  updateQty: (cartKey, delta) =>
    set((state) => ({
      items: state.items
        .map((i) => (i.cart_key === cartKey ? { ...i, qty: i.qty + delta } : i))
        .filter((i) => i.qty > 0),
    })),

  updateItemCustomization: (cartKey, modifiers, itemNote, qty) =>
    set((state) => {
      const target = state.items.find((i) => i.cart_key === cartKey);
      if (!target) return state;

      const cleanNote = itemNote.trim();
      const nextKey = buildCartKey(target.variant_id, modifiers, cleanNote);
      const modifierDelta = modifiers.reduce((sum, m) => sum + Number(m.price_delta || 0), 0);
      const nextPrice = Math.max(0, target.base_price + modifierDelta);
      const nextQty = qty ?? target.qty;

      const others = state.items.filter((i) => i.cart_key !== cartKey);
      const collision = others.find((i) => i.cart_key === nextKey);

      if (collision) {
        return {
          items: others.map((i) =>
            i.cart_key === nextKey ? { ...i, qty: i.qty + nextQty } : i
          ),
        };
      }

      return {
        items: state.items.map((i) =>
          i.cart_key === cartKey
            ? {
                ...i,
                cart_key: nextKey,
                unit_price: nextPrice,
                qty: nextQty,
                modifiers,
                note: cleanNote,
              }
            : i
        ),
      };
    }),

  removeItem: (cartKey) =>
    set((state) => ({
      items: state.items.filter((i) => i.cart_key !== cartKey),
    })),

  setMember: (member) => set({ member }),
  setNote: (note) => set({ note }),
  loadHoldSale: (holdId, items, member) => set({ activeHoldId: holdId, items, member }),
  clearCart: () => set({ activeHoldId: null, items: [], member: null, note: '' }),
}));