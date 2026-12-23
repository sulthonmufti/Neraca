import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  Loader2,
  Printer,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { offlineDb, type OfflineSaleRecord } from '../../lib/db-offline';
import type { ReceiptData } from './ReceiptModal';

interface Props {
  isOnline: boolean;
  isSyncing: boolean;
  currentShiftId: number | null;
  onSync: (onlyUuids?: string[]) => Promise<unknown>;
  onReprint: (receipt: ReceiptData) => void;
  onClose: () => void;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const STATUS_BADGE: Record<OfflineSaleRecord['status'], { label: string; cls: string }> = {
  pending: { label: 'Menunggu', cls: 'bg-amber-50 text-amber-700' },
  syncing: { label: 'Menyinkronkan...', cls: 'bg-sky-50 text-sky-700' },
  synced: { label: 'Tersinkron', cls: 'bg-emerald-50 text-emerald-700' },
  conflict: { label: 'Konflik', cls: 'bg-rose-50 text-rose-600' },
  failed: { label: 'Gagal', cls: 'bg-rose-50 text-rose-600' },
};

export function OfflineQueueModal({
  isOnline,
  isSyncing,
  currentShiftId,
  onSync,
  onReprint,
  onClose,
}: Props) {
  const [records, setRecords] = useState<OfflineSaleRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const loadRecords = async () => {
    setLoading(true);
    const all = await offlineDb.offline_sales.toArray();
    all.sort((a, b) => (b.created_at > a.created_at ? 1 : -1));
    setRecords(all);
    setLoading(false);
  };

  useEffect(() => {
    loadRecords();
    const handler = () => loadRecords();
    window.addEventListener('neraca:offline-queue-updated', handler);
    return () => window.removeEventListener('neraca:offline-queue-updated', handler);
  }, []);

  const handleRetryOne = async (rec: OfflineSaleRecord) => {
    await offlineDb.offline_sales.update(rec.uuid, { status: 'pending' });
    window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));
    await onSync([rec.uuid]);
    await loadRecords();
  };

  const handleReassignShift = async (rec: OfflineSaleRecord) => {
    if (!currentShiftId) return;
    await offlineDb.offline_sales.update(rec.uuid, {
      shift_id: currentShiftId,
      status: 'pending',
      conflict_type: null,
      last_error: null,
    });
    window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));
    await onSync([rec.uuid]);
    await loadRecords();
  };

  const handleDeleteOne = async (rec: OfflineSaleRecord) => {
    if (!window.confirm('Hapus transaksi ini dari antrean lokal? Pastikan sudah dicek/diinput ulang bila perlu.')) {
      return;
    }
    await offlineDb.offline_sales.delete(rec.uuid);
    window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));
    await loadRecords();
  };

  const handleClearSynced = async () => {
    const syncedUuids = records.filter((r) => r.status === 'synced').map((r) => r.uuid);
    if (syncedUuids.length === 0) return;
    await offlineDb.offline_sales.bulkDelete(syncedUuids);
    window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));
    await loadRecords();
  };

  const syncedCount = records.filter((r) => r.status === 'synced').length;
  const unsyncedCount = records.filter((r) => r.status !== 'synced').length;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl max-h-[88vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#7c6fd6]/10 text-[#7c6fd6] flex items-center justify-center">
              <CloudOff className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                Antrean Transaksi Offline ({unsyncedCount} Belum Tersinkron)
              </h3>
              <p className="text-[11px] text-slate-400">
                Status jaringan: {isOnline ? 'Online (siap sinkron)' : 'Offline (disimpan di perangkat)'}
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

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!isOnline || isSyncing || unsyncedCount === 0}
              onClick={() => onSync().then(() => loadRecords())}
              className="h-9 px-3.5 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              {isSyncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Sinkron Sekarang
            </button>

            {syncedCount > 0 && (
              <button
                type="button"
                onClick={handleClearSynced}
                className="h-9 px-3 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium text-slate-600 cursor-pointer"
              >
                Bersihkan Tersinkron ({syncedCount})
              </button>
            )}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 min-h-0 overflow-y-auto py-4 space-y-3">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">Memuat antrean...</div>
          ) : records.length === 0 ? (
            <div className="py-12 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 mx-auto text-emerald-500" />
              <div className="text-sm font-semibold text-[#1c1c1e]">Antrean Bersih</div>
              <p className="text-xs text-slate-400">
                Tidak ada transaksi offline yang tertahan di perangkat ini.
              </p>
            </div>
          ) : (
            records.map((rec) => {
              const badge = STATUS_BADGE[rec.status];
              const refCode = rec.receipt_no || `OFF-${rec.uuid.slice(0, 8).toUpperCase()}`;

              return (
                <div
                  key={rec.uuid}
                  className="p-4 rounded-2xl bg-[#F5F6FA] space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-[#1c1c1e]">
                          {refCode}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {new Date(rec.sold_at).toLocaleString('id-ID', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                        {' · '}
                        {rec.items.length} item
                        {rec.member_name ? ` · ${rec.member_name}` : ''}
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="text-sm font-bold text-[#1c1c1e]">
                        {formatRp(rec.grand_total)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {rec.receipt_payments.map((p) => p.method_name).join(' + ')}
                      </div>
                    </div>
                  </div>

                  {rec.last_error && (
                    <div className="p-2.5 rounded-xl bg-rose-50 text-rose-600 text-[11px] flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{rec.last_error}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onReprint({
                          receipt_no: rec.receipt_no || refCode,
                          sold_at: rec.sold_at,
                          member_name: rec.member_name,
                          items: rec.items,
                          subtotal: rec.subtotal,
                          discount_total: rec.discount_total,
                          grand_total: rec.grand_total,
                          paid_total: rec.paid_total,
                          change_total: rec.change_total,
                          payment_method_name:
                            rec.receipt_payments.map((p) => p.method_name).join(' + ') || 'Tunai',
                          payments: rec.receipt_payments,
                          is_offline: rec.status !== 'synced',
                          offline_ref: rec.uuid.slice(0, 8).toUpperCase(),
                        })
                      }
                      className="h-8 px-2.5 rounded-lg bg-white hover:bg-slate-200 text-xs font-medium text-[#1c1c1e] flex items-center gap-1 cursor-pointer"
                    >
                      <Printer className="w-3 h-3" /> Struk
                    </button>

                    {rec.status === 'conflict' && rec.conflict_type === 'shift_closed' && currentShiftId && (
                      <button
                        type="button"
                        disabled={!isOnline || isSyncing}
                        onClick={() => handleReassignShift(rec)}
                        className="h-8 px-2.5 rounded-lg bg-[#7c6fd6] hover:bg-[#6a5dc4] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        Alihkan ke Shift Aktif
                      </button>
                    )}

                    {(rec.status === 'conflict' || rec.status === 'failed' || rec.status === 'pending') && (
                      <button
                        type="button"
                        disabled={!isOnline || isSyncing}
                        onClick={() => handleRetryOne(rec)}
                        className="h-8 px-2.5 rounded-lg bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
                      >
                        Coba Lagi
                      </button>
                    )}

                    {rec.status !== 'synced' && (
                      <button
                        type="button"
                        onClick={() => handleDeleteOne(rec)}
                        className="w-8 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                        title="Hapus dari antrean"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex justify-end pt-3 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 h-10 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}