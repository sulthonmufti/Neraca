import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getOfflineQueueCounts } from '../lib/db-offline';
import { syncPendingOfflineSales, type SyncRunSummary } from '../lib/sync';

export function useOfflineSync(outletId: number) {
  const queryClient = useQueryClient();
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSummary, setLastSummary] = useState<SyncRunSummary | null>(null);
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    conflict: 0,
    failed: 0,
    synced: 0,
    unsynced: 0,
  });

  const refreshCounts = useCallback(async () => {
    const next = await getOfflineQueueCounts();
    setCounts(next);
  }, []);

  const triggerSync = useCallback(
    async (onlyUuids?: string[]) => {
      if (!navigator.onLine) return null;
      setIsSyncing(true);
      try {
        const summary = await syncPendingOfflineSales({ onlyUuids });
        if (summary) {
          setLastSummary(summary);
          if (summary.synced > 0 || summary.already_synced > 0) {
            queryClient.invalidateQueries({ queryKey: ['pos-catalog', outletId] });
            queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
            queryClient.invalidateQueries({ queryKey: ['pos-members-cache'] });
            queryClient.invalidateQueries({ queryKey: ['members'] });
            queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
          }
        }
        await refreshCounts();
        return summary;
      } finally {
        setIsSyncing(false);
      }
    },
    [outletId, queryClient, refreshCounts]
  );

  useEffect(() => {
    refreshCounts();

    const handleOnline = () => {
      setIsOnline(true);
      triggerSync();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleQueueUpdated = () => {
      refreshCounts();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('neraca:offline-queue-updated', handleQueueUpdated);

    // Polling ringan setiap 30 detik jika masih ada antrean pending
    const timer = window.setInterval(async () => {
      if (!navigator.onLine) return;
      const latest = await getOfflineQueueCounts();
      if (latest.pending > 0) {
        triggerSync();
      }
    }, 30000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('neraca:offline-queue-updated', handleQueueUpdated);
      window.clearInterval(timer);
    };
  }, [refreshCounts, triggerSync]);

  return {
    isOnline,
    isSyncing,
    counts,
    lastSummary,
    refreshCounts,
    triggerSync,
  };
}