import Dexie, { type EntityTable } from 'dexie';
import type { CatalogItem, SelectedModifier } from '../stores/cartStore';
import type { OutletReceiptInfo, ReceiptPaymentItem } from '../features/pos/ReceiptModal';

export const OFFLINE_LIMITS = {
  MAX_WALLET_PER_TX: 150000,
  MAX_CREDIT_PER_TX: 150000,
  MAX_MEMBER_TX_PENDING: 3,
} as const;

export interface OfflineSaleItemPayload {
  variant_id: number;
  unit_id: number;
  name_snapshot: string;
  sku_snapshot: string;
  qty: number;
  unit_price: number;
  modifiers?: SelectedModifier[];
  modifier_option_ids?: number[];
  note?: string;
}

export interface OfflinePaymentPayload {
  payment_method_id: number;
  amount: number;
  reference: string | null;
}

export type OfflineSaleStatus = 'pending' | 'syncing' | 'synced' | 'conflict' | 'failed';

export interface OfflineSaleRecord {
  uuid: string;
  outlet_id: number;
  shift_id: number | null;
  member_id: number | null;
  member_name: string | null;
  subtotal: number;
  discount_total: number;
  grand_total: number;
  paid_total: number;
  change_total: number;
  wallet_amount: number;
  credit_amount: number;
  sold_at: string;
  note?: string | null;
  items: OfflineSaleItemPayload[];
  payments: OfflinePaymentPayload[];
  receipt_payments: ReceiptPaymentItem[];
  status: OfflineSaleStatus;
  attempts: number;
  last_error?: string | null;
  conflict_type?: string | null;
  receipt_no?: string | null;
  created_at: string;
  synced_at?: string | null;
}

export interface CachedMember {
  id: number;
  member_no: string;
  card_code: string;
  name: string;
  phone: string | null;
  discount_percent: number;
  wallet_balance: number;
  credit_limit: number;
  credit_used: number;
}

export interface CachedCatalogPayload {
  cafe_enabled?: boolean;
  outlet?: OutletReceiptInfo;
  categories: { id: number; name: string }[];
  items: CatalogItem[];
}

export interface CachedPaymentMethod {
  id: number;
  code: string;
  name: string;
  type: string;
}

export interface SnapshotRecord {
  key: string;
  data: unknown;
  updated_at: string;
}

class NeracaOfflineDB extends Dexie {
  offline_sales!: EntityTable<OfflineSaleRecord, 'uuid'>;
  snapshots!: EntityTable<SnapshotRecord, 'key'>;

  constructor() {
    super('neraca_pos_offline');
    this.version(1).stores({
      offline_sales: 'uuid, status, created_at, outlet_id, member_id',
      snapshots: 'key',
    });
  }
}

export const offlineDb = new NeracaOfflineDB();

// --- SNAPSHOT HELPERS ---
export async function saveSnapshot<T>(key: string, data: T): Promise<void> {
  await offlineDb.snapshots.put({
    key,
    data,
    updated_at: new Date().toISOString(),
  });
}

export async function getSnapshot<T>(key: string): Promise<{ data: T; updated_at: string } | null> {
  const rec = await offlineDb.snapshots.get(key);
  if (!rec) return null;
  return { data: rec.data as T, updated_at: rec.updated_at };
}

export async function lookupCachedMember(code: string): Promise<CachedMember | null> {
  const snap = await getSnapshot<CachedMember[]>('members_cache');
  if (!snap) return null;
  const q = code.trim().toLowerCase();
  return (
    snap.data.find(
      (m) =>
        m.card_code.toLowerCase() === q ||
        m.member_no.toLowerCase() === q ||
        (m.phone && m.phone === code.trim())
    ) ?? null
  );
}

/**
 * Hitung total pemakaian saldo & kasbon member yang masih tertahan di antrean offline
 */
export async function getPendingMemberOfflineUsage(memberId: number): Promise<{
  walletPending: number;
  creditPending: number;
  pendingCount: number;
}> {
  const rows = await offlineDb.offline_sales
    .where('member_id')
    .equals(memberId)
    .toArray();

  const activeRows = rows.filter((r) => r.status !== 'synced');
  return {
    walletPending: activeRows.reduce((sum, r) => sum + (Number(r.wallet_amount) || 0), 0),
    creditPending: activeRows.reduce((sum, r) => sum + (Number(r.credit_amount) || 0), 0),
    pendingCount: activeRows.filter((r) => r.wallet_amount > 0 || r.credit_amount > 0).length,
  };
}

/**
 * Terapkan pengurangan stok sementara di snapshot katalog lokal saat transaksi masuk antrean offline
 */
export async function deductLocalCatalogStock(
  outletId: number,
  items: OfflineSaleItemPayload[]
): Promise<CachedCatalogPayload | null> {
  const key = `catalog:${outletId}`;
  const snap = await getSnapshot<CachedCatalogPayload>(key);
  if (!snap) return null;

  const qtyByVariant = new Map<number, number>();
  for (const it of items) {
    qtyByVariant.set(it.variant_id, (qtyByVariant.get(it.variant_id) ?? 0) + Number(it.qty));
  }

  const updated: CachedCatalogPayload = {
    ...snap.data,
    items: snap.data.items.map((prod) => {
      const used = qtyByVariant.get(prod.variant_id);
      if (!used || !prod.track_stock) return prod;
      return {
        ...prod,
        stock_qty: Math.max(0, Number(prod.stock_qty) - used),
      };
    }),
  };

  await saveSnapshot(key, updated);
  return updated;
}

export async function getOfflineQueueCounts() {
  const all = await offlineDb.offline_sales.toArray();
  return {
    total: all.length,
    pending: all.filter((r) => r.status === 'pending' || r.status === 'syncing').length,
    conflict: all.filter((r) => r.status === 'conflict').length,
    failed: all.filter((r) => r.status === 'failed').length,
    synced: all.filter((r) => r.status === 'synced').length,
    unsynced: all.filter((r) => r.status !== 'synced').length,
  };
}