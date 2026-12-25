import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  Ban,
  Bell,
  Check,
  CheckCheck,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Loader2,
  PackageX,
  PauseCircle,
  RotateCcw,
  FileSpreadsheet,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

interface NotificationItem {
  id: string;
  type:
    | 'stock_empty'
    | 'stock_low'
    | 'sale_void'
    | 'sale_return'
    | 'shift_diff'
    | 'shift_open'
    | 'hold_pending'
    | 'po_overdue'
    | 'po_draft'
    | 'hpp_change'
    | string;
  severity: 'danger' | 'warning' | 'info';
  title: string;
  message: string;
  action_url: string;
  created_at: string;
}

const formatRelativeTime = (iso: string) => {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  if (mins < 1) return 'Baru saja';
  if (mins < 60) return `${mins} mnt lalu`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return `${days} hari lalu`;
};

const renderNotifIcon = (type: string, severity?: string) => {
  switch (type) {
    case 'stock_empty':
      return (
        <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
          <PackageX className="w-4 h-4" />
        </div>
      );
    case 'stock_low':
      return (
        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
          <AlertTriangle className="w-4 h-4" />
        </div>
      );
    case 'sale_void':
      return (
        <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
          <Ban className="w-4 h-4" />
        </div>
      );
    case 'sale_return':
      return (
        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
          <RotateCcw className="w-4 h-4" />
        </div>
      );
    case 'shift_diff':
    case 'shift_open':
      return (
        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
          <Clock className="w-4 h-4" />
        </div>
      );
    case 'goods_receipt':
      return (
        <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
          <ArrowDownToLine className="w-4 h-4" />
        </div>
      );
    case 'stock_opname':
      return (
        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
          <ClipboardCheck className="w-4 h-4" />
        </div>
      );
    case 'cash_in':
      return (
        <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
          <ArrowLeftRight className="w-4 h-4" />
        </div>
      );
    case 'cash_out':
      return (
        <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
          <ArrowLeftRight className="w-4 h-4" />
        </div>
      );
    case 'catalog_import':
      return (
        <div className="w-8 h-8 rounded-xl bg-[#7c6fd6]/15 text-[#7c6fd6] flex items-center justify-center shrink-0">
          <FileSpreadsheet className="w-4 h-4" />
        </div>
      );
    case 'po_overdue':
      return (
        <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
          <Clock className="w-4 h-4" />
        </div>
      );
    case 'po_draft':
      return (
        <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
          <ClipboardList className="w-4 h-4" />
        </div>
      );
    case 'hpp_change':
      return severity === 'warning' ? (
        <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
          <TrendingUp className="w-4 h-4" />
        </div>
      ) : (
        <div className="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
          <TrendingDown className="w-4 h-4" />
        </div>
      );
    default:
      return (
        <div className="w-8 h-8 rounded-xl bg-[#7c6fd6]/15 text-[#7c6fd6] flex items-center justify-center shrink-0">
          <PauseCircle className="w-4 h-4" />
        </div>
      );
  }
};

export function NotificationBell() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const outletId = useAuthStore((s) => s.outletId);

  const storageKey = `neraca_read_notifs_u${user?.id ?? 0}_o${outletId}`;

  const [open, setOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [readIds, setReadIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      return [];
    }
  });

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Sinkron ulang daftar sudah dibaca jika akun/outlet berubah
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      setReadIds(saved ? (JSON.parse(saved) as string[]) : []);
    } catch {
      setReadIds([]);
    }
  }, [storageKey]);

  // Tutup dropdown saat klik di luar
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const { data: notifications = [], isLoading } = useQuery<NotificationItem[]>({
    queryKey: ['core-notifications', outletId, user?.id],
    enabled: !!user,
    refetchInterval: 60_000, // auto-refresh tiap 1 menit
    queryFn: async () => {
      const res = await api.get('/core/notifications', {
        params: { outlet_id: outletId },
      });
      return res.data?.data ?? [];
    },
  });

  const readSet = useMemo(() => new Set(readIds), [readIds]);

  const persistReadIds = (nextIds: string[]) => {
    // Simpan maksimal 200 ID terakhir agar localStorage tetap ringan
    const trimmed = nextIds.slice(-200);
    setReadIds(trimmed);
    try {
      localStorage.setItem(storageKey, JSON.stringify(trimmed));
    } catch {
      // Abaikan jika storage penuh
    }
  };

  const markAsRead = (id: string) => {
    if (readSet.has(id)) return;
    persistReadIds([...readIds, id]);
  };

  const markAllAsRead = () => {
    const merged = Array.from(new Set([...readIds, ...notifications.map((n) => n.id)]));
    persistReadIds(merged);
  };

  const unreadCount = useMemo(
    () => notifications.filter((n) => !readSet.has(n.id)).length,
    [notifications, readSet]
  );

  const visibleItems = useMemo(
    () => (filterMode === 'unread' ? notifications.filter((n) => !readSet.has(n.id)) : notifications),
    [notifications, filterMode, readSet]
  );

  const handleItemClick = (item: NotificationItem) => {
    markAsRead(item.id);
    setOpen(false);
    navigate(item.action_url);
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title="Notifikasi"
        className="relative w-11 h-11 rounded-full bg-white flex items-center justify-center text-slate-600 shadow-[0_4px_16px_rgba(20,20,40,0.04)] hover:text-[#1c1c1e] transition cursor-pointer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-13 z-40 w-[340px] sm:w-[390px] bg-white rounded-[24px] shadow-[0_16px_48px_rgba(20,20,40,0.14)] border border-slate-100 overflow-hidden">
          {/* Header Dropdown */}
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold text-[#1c1c1e]">Notifikasi</h3>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[10px] font-bold">
                  {unreadCount} baru
                </span>
              )}
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllAsRead}
                className="text-[11px] font-medium text-[#7c6fd6] hover:text-[#5b4bc4] flex items-center gap-1 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Tandai semua dibaca
              </button>
            )}
          </div>

          {/* Filter Tab Semua vs Belum Dibaca */}
          <div className="px-4 py-2 bg-[#F5F6FA]/70 border-b border-slate-100 flex items-center gap-1.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                filterMode === 'all'
                  ? 'bg-[#1c1c1e] text-white'
                  : 'text-slate-500 hover:text-[#1c1c1e]'
              }`}
            >
              Semua ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('unread')}
              className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                filterMode === 'unread'
                  ? 'bg-[#1c1c1e] text-white'
                  : 'text-slate-500 hover:text-[#1c1c1e]'
              }`}
            >
              Belum Dibaca ({unreadCount})
            </button>
          </div>

          {/* Daftar Notifikasi */}
          <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
            {isLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat notifikasi...
              </div>
            ) : visibleItems.length === 0 ? (
              <div className="py-10 px-6 text-center text-xs text-slate-400">
                {filterMode === 'unread'
                  ? 'Semua notifikasi sudah dibaca.'
                  : 'Tidak ada peringatan operasional saat ini.'}
              </div>
            ) : (
              visibleItems.map((item) => {
                const isRead = readSet.has(item.id);

                return (
                  <div
                    key={item.id}
                    onClick={() => handleItemClick(item)}
                    className={`group px-4 py-3.5 flex items-start gap-3 transition cursor-pointer ${
                      isRead
                        ? 'bg-white hover:bg-slate-50/80 opacity-75'
                        : 'bg-[#f6f4ff] hover:bg-[#eeebff]'
                    }`}
                  >
                    {renderNotifIcon(item.type, item.severity)}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-xs leading-snug ${
                            isRead
                              ? 'font-medium text-slate-600'
                              : 'font-semibold text-[#1c1c1e]'
                          }`}
                        >
                          {item.title}
                        </p>

                        {/* Indikator Belum Dibaca (Titik Ungu) / Tombol Tandai Dibaca */}
                        {!isRead && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              markAsRead(item.id);
                            }}
                            title="Tandai sudah dibaca"
                            className="shrink-0 mt-0.5 w-5 h-5 rounded-full flex items-center justify-center hover:bg-white cursor-pointer"
                          >
                            <span className="w-2 h-2 rounded-full bg-[#7c6fd6] group-hover:hidden" />
                            <Check className="w-3 h-3 text-[#7c6fd6] hidden group-hover:block" />
                          </button>
                        )}
                      </div>

                      <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        {item.message}
                      </p>

                      <div className="flex items-center gap-2 mt-1.5 text-[10px] text-slate-400">
                        <span>{formatRelativeTime(item.created_at)}</span>
                        <span>•</span>
                        <span>{isRead ? 'Sudah dibaca' : 'Belum dibaca'}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}