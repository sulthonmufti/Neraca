import { api, isNetworkError } from './api';
import { offlineDb, type OfflineSaleRecord } from './db-offline';

export interface SyncRunSummary {
  total: number;
  synced: number;
  already_synced: number;
  conflict: number;
  failed: number;
}

interface SyncItemResponse {
  uuid: string;
  status: 'synced' | 'already_synced' | 'conflict' | 'failed';
  receipt_no?: string | null;
  conflict_type?: string | null;
  message?: string;
}

let activeSyncPromise: Promise<SyncRunSummary | null> | null = null;

export async function syncPendingOfflineSales(options?: {
  onlyUuids?: string[];
}): Promise<SyncRunSummary | null> {
  if (!navigator.onLine) return null;
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    let targetRows: OfflineSaleRecord[] = [];

    if (options?.onlyUuids && options.onlyUuids.length > 0) {
      const fetched = await offlineDb.offline_sales.bulkGet(options.onlyUuids);
      targetRows = fetched.filter(
        (r): r is OfflineSaleRecord => !!r && r.status !== 'synced'
      );
    } else {
      targetRows = await offlineDb.offline_sales
        .where('status')
        .anyOf('pending', 'failed')
        .toArray();
    }

    if (targetRows.length === 0) {
      return { total: 0, synced: 0, already_synced: 0, conflict: 0, failed: 0 };
    }

    // Tandai sedang disinkronkan
    await Promise.all(
      targetRows.map((r) =>
        offlineDb.offline_sales.update(r.uuid, {
          status: 'syncing',
          attempts: (r.attempts || 0) + 1,
        })
      )
    );

    const payload = {
      sales: targetRows.map((r) => ({
        uuid: r.uuid,
        outlet_id: r.outlet_id,
        shift_id: r.shift_id,
        member_id: r.member_id,
        sold_at: r.sold_at,
        note: r.note ?? null,
        items: r.items,
        payments: r.payments,
      })),
    };

    try {
      const res = await api.post('/sales/sync', payload);
      const data = res.data?.data as {
        summary: SyncRunSummary;
        results: SyncItemResponse[];
      };

      const nowIso = new Date().toISOString();
      await Promise.all(
        (data?.results ?? []).map(async (item) => {
          if (item.status === 'synced' || item.status === 'already_synced') {
            await offlineDb.offline_sales.update(item.uuid, {
              status: 'synced',
              receipt_no: item.receipt_no ?? null,
              last_error: null,
              conflict_type: null,
              synced_at: nowIso,
            });
          } else if (item.status === 'conflict') {
            await offlineDb.offline_sales.update(item.uuid, {
              status: 'conflict',
              conflict_type: item.conflict_type ?? 'business',
              last_error: item.message ?? 'Konflik data di server.',
            });
          } else {
            await offlineDb.offline_sales.update(item.uuid, {
              status: 'failed',
              conflict_type: item.conflict_type ?? 'server',
              last_error: item.message ?? 'Gagal disinkronkan.',
            });
          }
        })
      );

      window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));
      return data?.summary ?? null;
    } catch (err) {
      // Kembalikan ke status pending jika jaringan putus di tengah sync
      const fallbackStatus = isNetworkError(err) ? 'pending' : 'failed';
      const msg = isNetworkError(err)
        ? 'Koneksi terputus saat sinkronisasi.'
        : 'Gagal terhubung ke endpoint sinkronisasi.';

      await Promise.all(
        targetRows.map((r) =>
          offlineDb.offline_sales.update(r.uuid, {
            status: fallbackStatus,
            last_error: msg,
          })
        )
      );
      window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));
      return null;
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}