import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Layers,
  Loader2,
  Pencil,
  Percent,
  Plus,
  Power,
  ShieldCheck,
  Store,
  Target,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';

interface OutletRecord {
  id: number;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  npwp: string | null;
  receipt_header: string | null;
  receipt_footer: string | null;
  is_active: boolean;
}

interface OutletModuleItem {
  module_key: 'cafe' | 'canteen' | 'koperasi';
  label: string;
  description: string;
  is_enabled: boolean;
}

interface UserRecord {
  id: number;
  name: string;
  email: string;
  is_active: boolean;
  has_pin: boolean;
  role: 'admin' | 'manager' | 'supervisor' | 'kasir';
  outlet_ids: number[];
}

interface TaxRecord {
  id: number;
  name: string;
  kind: 'tax' | 'service';
  rate_percent: number;
  is_inclusive: boolean;
  is_active: boolean;
}

interface PaymentMethodRecord {
  id: number;
  code: string;
  name: string;
  type: 'cash' | 'qris' | 'transfer' | 'card' | 'member_balance' | 'member_credit';
  sort_order: number;
  is_active: boolean;
}

type SettingsTab = 'outlet' | 'users' | 'taxes' | 'payments' | 'target' | 'modules' | 'audit';

const extractError = (err: any, fallback: string) => {
  const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
  return firstErr?.[0] || err.response?.data?.message || fallback;
};

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const AUDIT_FIELD_LABELS: Record<string, string> = {
  code: 'Kode',
  name: 'Nama',
  contact_person: 'PIC',
  phone: 'Telepon',
  email: 'Email',
  address: 'Alamat',
  term_days: 'Tempo',
  is_active: 'Status',
};

const formatAuditFieldValue = (field: string, value: any): string => {
  if (field === 'is_active') return value ? 'Aktif' : 'Nonaktif';
  if (field === 'term_days') return `${Number(value ?? 0)} hari`;
  if (value === null || value === undefined || value === '') return '-';
  return String(value);
};

const renderAuditDetails = (props: Record<string, any> | undefined): string[] => {
  if (!props || typeof props !== 'object') return [];
  const parts: string[] = [];

  if (props.po_no) {
    parts.push(`PO: ${props.po_no}`);
  }
  if (props.receipt_no) {
    parts.push(`GRN: ${props.receipt_no}`);
  }
  if (props.supplier) {
    parts.push(`Supplier: ${props.supplier}`);
  }
  if (props.status) {
    parts.push(`Status: ${props.status}`);
  }
  if (props.total_cost !== undefined) {
    parts.push(`Total: ${formatRp(Number(props.total_cost))}`);
  }
  if (props.grand_total !== undefined) {
    parts.push(`Total: ${formatRp(Number(props.grand_total))}`);
  }
  if (props.refund_total !== undefined) {
    parts.push(`Refund: ${formatRp(Number(props.refund_total))}`);
  }
  if (props.old_cost !== undefined && props.new_cost !== undefined) {
    const pct =
      props.diff_percent !== null && props.diff_percent !== undefined
        ? ` (${Number(props.diff) > 0 ? '+' : ''}${props.diff_percent}%)`
        : '';
    parts.push(`HPP: ${formatRp(Number(props.old_cost))} → ${formatRp(Number(props.new_cost))}${pct}`);
  }
  if (props.incoming_base_unit_cost !== undefined) {
    parts.push(`Harga Beli Masuk: ${formatRp(Number(props.incoming_base_unit_cost))}`);
  }
  if (Number(props.cost_changes_count ?? 0) > 0) {
    parts.push(`${props.cost_changes_count} item berubah HPP`);
  }
  if (props.term_days !== undefined && !props.changes) {
    parts.push(`Tempo: ${Number(props.term_days)} hari`);
  }
  if (props.options_count !== undefined) {
    parts.push(`${Number(props.options_count)} opsi`);
  }
  if (props.void_reason) {
    parts.push(`Alasan: ${props.void_reason}`);
  }
  if (props.reason) {
    parts.push(`Alasan: ${props.reason}`);
  }
  if (props.approver_name) {
    parts.push(`Disetujui oleh: ${props.approver_name}`);
  }
  if (props.changes && typeof props.changes === 'object') {
    Object.entries(props.changes).forEach(([field, val]) => {
      if (val && typeof val === 'object' && ('old' in val || 'new' in val)) {
        const label = AUDIT_FIELD_LABELS[field] ?? field;
        const oldText = formatAuditFieldValue(field, (val as any).old);
        const newText = formatAuditFieldValue(field, (val as any).new);
        parts.push(`${label}: ${oldText} → ${newText}`);
      } else {
        parts.push(String(val));
      }
    });
  }
  if (props.attributes && typeof props.attributes === 'object') {
    const oldVals = props.old ?? {};
    Object.entries(props.attributes).forEach(([field, newVal]) => {
      const label = AUDIT_FIELD_LABELS[field] ?? field;
      if (field in oldVals) {
        parts.push(`${label}: ${formatAuditFieldValue(field, oldVals[field])} → ${formatAuditFieldValue(field, newVal)}`);
      } else {
        parts.push(`${label}: ${formatAuditFieldValue(field, newVal)}`);
      }
    });
  }

  return parts;
};

export function SettingsPage() {
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);
  const currentUser = useAuthStore((s) => s.user);

  const [activeTab, setActiveTab] = useState<SettingsTab>('outlet');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // State Form Outlet & Struk
  const [outletName, setOutletName] = useState('');
  const [outletAddress, setOutletAddress] = useState('');
  const [outletPhone, setOutletPhone] = useState('');
  const [outletNpwp, setOutletNpwp] = useState('');
  const [receiptHeader, setReceiptHeader] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');

  // State Form Target Penjualan Bulanan
  const [targetModeInput, setTargetModeInput] = useState<'auto' | 'manual'>('auto');
  const [targetAmountInput, setTargetAmountInput] = useState<string>('');

  // State Modal User
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null);
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uPin, setUPin] = useState('');
  const [uRole, setURole] = useState<'admin' | 'manager' | 'supervisor' | 'kasir'>('kasir');

  // State Form Pajak
  const [editingTax, setEditingTax] = useState<TaxRecord | null>(null);
  const [taxName, setTaxName] = useState('');
  const [taxKind, setTaxKind] = useState<'tax' | 'service'>('tax');
  const [taxRate, setTaxRate] = useState('');
  const [taxInclusive, setTaxInclusive] = useState(false);

  // State Form Metode Pembayaran
  const [pmCode, setPmCode] = useState('');
  const [pmName, setPmName] = useState('');
  const [pmType, setPmType] = useState<PaymentMethodRecord['type']>('transfer');
  const [pmSort, setPmSort] = useState('10');

  const notify = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    if (type === 'success') {
      setTimeout(() => setFeedback(null), 3500);
    }
  };

  // 1. Queries
  const { data: outlets = [], isLoading: loadingOutlets } = useQuery<OutletRecord[]>({
    queryKey: ['core-outlets'],
    queryFn: async () => (await api.get('/core/outlets')).data?.data ?? [],
  });

  const activeOutlet = outlets.find((o) => o.id === outletId) ?? outlets[0];

  useEffect(() => {
    if (activeOutlet) {
      setOutletName(activeOutlet.name ?? '');
      setOutletAddress(activeOutlet.address ?? '');
      setOutletPhone(activeOutlet.phone ?? '');
      setOutletNpwp(activeOutlet.npwp ?? '');
      setReceiptHeader(activeOutlet.receipt_header ?? '');
      setReceiptFooter(activeOutlet.receipt_footer ?? '');
    }
  }, [activeOutlet]);

  const { data: targetConfig, isLoading: loadingTarget } = useQuery<{
    mode: 'auto' | 'manual';
    effective_target: number;
    manual_target: number | null;
    benchmark_target: number;
  }>({
    queryKey: ['settings-sales-target', activeOutlet?.id],
    enabled: activeTab === 'target' && !!activeOutlet?.id,
    queryFn: async () => {
      const res = await api.get('/reports/overview', {
        params: { outlet_id: activeOutlet?.id || undefined },
      });
      return (
        res.data?.data?.target_config ?? {
          mode: 'auto',
          effective_target: 10000000,
          manual_target: null,
          benchmark_target: 10000000,
        }
      );
    },
  });

  useEffect(() => {
    if (targetConfig) {
      setTargetModeInput(targetConfig.mode);
      setTargetAmountInput(
        String(targetConfig.manual_target ?? targetConfig.effective_target ?? 10000000)
      );
    }
  }, [targetConfig]);

  const { data: users = [], isLoading: loadingUsers } = useQuery<UserRecord[]>({
    queryKey: ['core-users'],
    enabled: activeTab === 'users',
    queryFn: async () => (await api.get('/core/users')).data?.data ?? [],
  });

  const { data: taxes = [], isLoading: loadingTaxes } = useQuery<TaxRecord[]>({
    queryKey: ['core-taxes'],
    enabled: activeTab === 'taxes',
    queryFn: async () => (await api.get('/core/taxes')).data?.data ?? [],
  });

  const { data: paymentMethods = [], isLoading: loadingPayments } = useQuery<PaymentMethodRecord[]>({
    queryKey: ['core-payment-methods'],
    enabled: activeTab === 'payments',
    queryFn: async () => (await api.get('/core/payment-methods')).data?.data ?? [],
  });

  const { data: modules = [], isLoading: loadingModules } = useQuery<OutletModuleItem[]>({
    queryKey: ['core-outlet-modules', activeOutlet?.id],
    enabled: activeTab === 'modules' && !!activeOutlet?.id,
    queryFn: async () =>
      (await api.get(`/core/outlets/${activeOutlet!.id}/modules`)).data?.data ?? [],
  });

  const [auditSearch, setAuditSearch] = useState('');
  const [auditLogName, setAuditLogName] = useState('');

  const { data: auditLogs = [], isLoading: loadingAudit } = useQuery<
    {
      id: number;
      log_name: string;
      description: string;
      causer_name: string;
      properties: Record<string, any>;
      created_at: string;
    }[]
  >({
    queryKey: ['core-audit-logs', auditSearch, auditLogName],
    enabled: activeTab === 'audit',
    queryFn: async () => {
      const res = await api.get('/core/audit-logs', {
        params: {
          search: auditSearch.trim() || undefined,
          log_name: auditLogName || undefined,
        },
      });
      return res.data?.data ?? [];
    },
  });

  // 2. Mutations: Outlet
  const saveOutletMutation = useMutation({
    mutationFn: async () => {
      if (!activeOutlet) return;
      await api.put(`/core/outlets/${activeOutlet.id}`, {
        name: outletName.trim(),
        address: outletAddress.trim() || null,
        phone: outletPhone.trim() || null,
        npwp: outletNpwp.trim() || null,
        receipt_header: receiptHeader.trim() || null,
        receipt_footer: receiptFooter.trim() || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['core-outlets'] });
      notify('success', 'Profil outlet & pengaturan struk berhasil disimpan.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menyimpan profil outlet.')),
  });

  const saveTargetMutation = useMutation({
    mutationFn: async () => {
      await api.put('/reports/overview/target', {
        outlet_id: activeOutlet?.id || null,
        mode: targetModeInput,
        amount: targetModeInput === 'manual' ? Number(targetAmountInput) || 0 : null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings-sales-target'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-overview'] });
      notify('success', 'Target penjualan bulanan berhasil diperbarui.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menyimpan target penjualan.')),
  });

  // 3. Mutations: Users
  const saveUserMutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, any> = {
        name: uName.trim(),
        email: uEmail.trim(),
        role: uRole,
      };
      if (uPassword.trim()) payload.password = uPassword.trim();
      if (uPin.trim()) payload.pin = uPin.trim();

      if (editingUser) {
        await api.put(`/core/users/${editingUser.id}`, payload);
      } else {
        await api.post('/core/users', { ...payload, outlet_id: activeOutlet?.id });
      }
    },
    onSuccess: () => {
      setUserModalOpen(false);
      setEditingUser(null);
      queryClient.invalidateQueries({ queryKey: ['core-users'] });
      notify('success', editingUser ? 'Data pengguna diperbarui.' : 'Pengguna baru ditambahkan.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menyimpan pengguna.')),
  });

  const toggleUserMutation = useMutation({
    mutationFn: async (u: UserRecord) => {
      await api.put(`/core/users/${u.id}`, { is_active: !u.is_active });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['core-users'] });
      notify('success', 'Status pengguna diperbarui.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal mengubah status pengguna.')),
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/core/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['core-users'] });
      notify('success', 'Pengguna berhasil dihapus.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menghapus pengguna.')),
  });

  // 4. Mutations: Taxes
  const saveTaxMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: taxName.trim(),
        kind: taxKind,
        rate_percent: Number(taxRate) || 0,
        is_inclusive: taxInclusive,
      };
      if (editingTax) {
        await api.put(`/core/taxes/${editingTax.id}`, payload);
      } else {
        await api.post('/core/taxes', payload);
      }
    },
    onSuccess: () => {
      setEditingTax(null);
      setTaxName('');
      setTaxRate('');
      setTaxInclusive(false);
      queryClient.invalidateQueries({ queryKey: ['core-taxes'] });
      notify('success', 'Pengaturan pajak berhasil disimpan.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menyimpan pajak.')),
  });

  const toggleTaxMutation = useMutation({
    mutationFn: async (t: TaxRecord) => {
      await api.put(`/core/taxes/${t.id}`, { is_active: !t.is_active });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['core-taxes'] }),
  });

  const deleteTaxMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/core/taxes/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['core-taxes'] });
      notify('success', 'Pajak berhasil dihapus.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menghapus pajak.')),
  });

  // 5. Mutations: Payment Methods
  const createPmMutation = useMutation({
    mutationFn: async () => {
      await api.post('/core/payment-methods', {
        code: pmCode.trim().toUpperCase(),
        name: pmName.trim(),
        type: pmType,
        sort_order: Number(pmSort) || 10,
      });
    },
    onSuccess: () => {
      setPmCode('');
      setPmName('');
      queryClient.invalidateQueries({ queryKey: ['core-payment-methods'] });
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
      notify('success', 'Metode pembayaran ditambahkan.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal menambah metode pembayaran.')),
  });

  const togglePmMutation = useMutation({
    mutationFn: async (pm: PaymentMethodRecord) => {
      await api.put(`/core/payment-methods/${pm.id}`, { is_active: !pm.is_active });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['core-payment-methods'] });
      queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
    },
  });

  // 6. Mutations: Outlet Modules
  const toggleModuleMutation = useMutation({
    mutationFn: async (mod: OutletModuleItem) => {
      if (!activeOutlet) return;
      await api.put(`/core/outlets/${activeOutlet.id}/modules`, {
        module_key: mod.module_key,
        is_enabled: !mod.is_enabled,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['core-outlet-modules'] });
      queryClient.invalidateQueries({ queryKey: ['outlet-bootstrap'] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog'] });
      notify('success', 'Saklar modul outlet diperbarui.');
    },
    onError: (err) => notify('error', extractError(err, 'Gagal mengubah saklar modul.')),
  });

  const openCreateUserModal = () => {
    setEditingUser(null);
    setUName('');
    setUEmail('');
    setUPassword('');
    setUPin('');
    setURole('kasir');
    setUserModalOpen(true);
  };

  const openEditUserModal = (u: UserRecord) => {
    setEditingUser(u);
    setUName(u.name);
    setUEmail(u.email);
    setUPassword('');
    setUPin('');
    setURole(u.role);
    setUserModalOpen(true);
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Header & Tabs */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#1c1c1e]">Pengaturan Sistem</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Kelola profil outlet, struk 80mm, akun kasir & PIN, pajak, metode bayar, target, dan modul aktif.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-[#F5F6FA] p-1.5 rounded-2xl w-fit max-w-full overflow-x-auto">
          {(
            [
              { key: 'outlet', label: 'Outlet & Struk', icon: Store },
              { key: 'users', label: 'Pengguna & Role', icon: Users },
              { key: 'taxes', label: 'Pajak', icon: Percent },
              { key: 'payments', label: 'Metode Bayar', icon: CreditCard },
              { key: 'target', label: 'Target Penjualan', icon: Target },
              { key: 'modules', label: 'Saklar Modul', icon: Layers },
              { key: 'audit', label: 'Audit Log', icon: ShieldCheck },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setActiveTab(t.key);
                  setFeedback(null);
                }}
                className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer ${
                  activeTab === t.key
                    ? 'bg-[#1c1c1e] text-white'
                    : 'text-slate-600 hover:text-[#1c1c1e]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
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

      {/* TAB 1: PROFIL OUTLET & STRUK */}
      {activeTab === 'outlet' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveOutletMutation.mutate();
            }}
            className="lg:col-span-8 bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-4"
          >
            <h2 className="text-base font-semibold text-[#1c1c1e]">
              Profil Outlet ({activeOutlet?.code ?? '-'})
            </h2>

            {loadingOutlets ? (
              <div className="py-8 text-center text-slate-400 text-xs">Memuat profil outlet...</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Nama Outlet *
                  </label>
                  <input
                    type="text"
                    required
                    value={outletName}
                    onChange={(e) => setOutletName(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">No. Telepon</label>
                  <input
                    type="text"
                    value={outletPhone}
                    onChange={(e) => setOutletPhone(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">NPWP (Opsional)</label>
                  <input
                    type="text"
                    value={outletNpwp}
                    onChange={(e) => setOutletNpwp(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Alamat Outlet</label>
                  <textarea
                    rows={2}
                    value={outletAddress}
                    onChange={(e) => setOutletAddress(e.target.value)}
                    className="w-full p-3.5 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Header Struk 80mm
                  </label>
                  <textarea
                    rows={2}
                    value={receiptHeader}
                    onChange={(e) => setReceiptHeader(e.target.value)}
                    placeholder="Contoh: NERACA POS - OUTLET PUSAT"
                    className="w-full p-3.5 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Footer Struk 80mm
                  </label>
                  <textarea
                    rows={2}
                    value={receiptFooter}
                    onChange={(e) => setReceiptFooter(e.target.value)}
                    placeholder="Contoh: Terima kasih atas kunjungan Anda!"
                    className="w-full p-3.5 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saveOutletMutation.isPending}
                className="px-6 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center gap-2 cursor-pointer"
              >
                {saveOutletMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                Simpan Perubahan
              </button>
            </div>
          </form>

          {/* Live Preview Struk 80mm */}
          <div className="lg:col-span-4 bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] h-fit">
            <h3 className="text-sm font-semibold text-[#1c1c1e] mb-3">Preview Struk 80mm</h3>
            <div className="bg-[#F5F6FA] rounded-2xl p-4 font-mono text-[11px] text-[#1c1c1e] space-y-2 border border-dashed border-slate-300">
              <div className="text-center border-b border-dashed border-slate-400 pb-2">
                <div className="font-bold text-xs uppercase">{outletName || 'NAMA OUTLET'}</div>
                {outletAddress && <div className="text-[10px] text-slate-500">{outletAddress}</div>}
                {outletPhone && <div className="text-[10px] text-slate-500">Telp: {outletPhone}</div>}
                {receiptHeader && (
                  <div className="text-[10px] text-slate-600 mt-1 whitespace-pre-line">
                    {receiptHeader}
                  </div>
                )}
              </div>
              <div className="flex justify-between text-[10px] text-slate-500">
                <span>Es Kopi Susu x1</span>
                <span>Rp 22.000</span>
              </div>
              <div className="flex justify-between font-bold border-t border-dashed border-slate-400 pt-2">
                <span>TOTAL</span>
                <span>Rp 22.000</span>
              </div>
              <div className="text-center text-[10px] text-slate-600 border-t border-dashed border-slate-400 pt-2 whitespace-pre-line">
                {receiptFooter || 'Terima kasih atas kunjungan Anda!'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PENGGUNA & ROLE */}
      {activeTab === 'users' && (
        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#1c1c1e]">Daftar Pengguna & Kasir</h2>
            <button
              type="button"
              onClick={openCreateUserModal}
              className="h-10 px-4 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Pengguna
            </button>
          </div>

          <div className="overflow-x-auto">
            {loadingUsers ? (
              <div className="py-10 text-center text-slate-400 text-xs">Memuat pengguna...</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3">Nama & Email</th>
                    <th className="py-3 px-3">Role</th>
                    <th className="py-3 px-3">PIN Kasir/Otorisasi</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-[#1c1c1e]">{u.name}</div>
                        <div className="text-[11px] text-slate-400">{u.email}</div>
                      </td>
                      <td className="py-3 px-3">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#7c6fd6]/10 text-[#7c6fd6] font-semibold uppercase text-[10px]">
                          {u.role}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        {u.has_pin ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                            <KeyRound className="w-3 h-3" /> Terpasang
                          </span>
                        ) : (
                          <span className="text-slate-400">Belum diatur</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            u.is_active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {u.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditUserModal(u)}
                            className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                            title="Edit Pengguna"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {u.id !== currentUser?.id && (
                            <>
                              <button
                                type="button"
                                onClick={() => toggleUserMutation.mutate(u)}
                                className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer ${
                                  u.is_active
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                                title={u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                              >
                                <Power className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (window.confirm(`Hapus akun "${u.name}"?`)) {
                                    deleteUserMutation.mutate(u.id);
                                  }
                                }}
                                className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center cursor-pointer"
                                title="Hapus Pengguna"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PAJAK & SERVICE CHARGE */}
      {activeTab === 'taxes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveTaxMutation.mutate();
            }}
            className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-3 h-fit"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#1c1c1e]">
                {editingTax ? 'Edit Pajak / Biaya' : 'Tambah Pajak / Biaya'}
              </h2>
              {editingTax && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingTax(null);
                    setTaxName('');
                    setTaxRate('');
                    setTaxInclusive(false);
                  }}
                  className="text-xs text-slate-500 cursor-pointer"
                >
                  Batal
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Nama *</label>
              <input
                type="text"
                required
                value={taxName}
                onChange={(e) => setTaxName(e.target.value)}
                placeholder="Contoh: PPN 11% / Service 5%"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Jenis</label>
                <select
                  value={taxKind}
                  onChange={(e) => setTaxKind(e.target.value as 'tax' | 'service')}
                  className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm"
                >
                  <option value="tax">Pajak (Tax)</option>
                  <option value="service">Service Charge</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Tarif (%) *</label>
                <input
                  type="number"
                  required
                  min={0}
                  max={100}
                  step="any"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  placeholder="11"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={taxInclusive}
                onChange={(e) => setTaxInclusive(e.target.checked)}
                className="rounded accent-[#1c1c1e]"
              />
              Harga jual sudah termasuk pajak (Inclusive)
            </label>

            <button
              type="submit"
              disabled={saveTaxMutation.isPending}
              className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
            >
              {editingTax ? 'Perbarui' : 'Simpan'}
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Daftar Pajak & Biaya</h2>
            {loadingTaxes ? (
              <div className="py-8 text-center text-slate-400 text-xs">Memuat...</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Nama</th>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3 text-right">Tarif</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {taxes.map((t) => (
                    <tr key={t.id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">
                        {t.name}
                        {t.is_inclusive && (
                          <span className="ml-1.5 text-[10px] text-slate-400">(Inclusive)</span>
                        )}
                      </td>
                      <td className="py-3 px-3 uppercase text-[11px] text-slate-500">{t.kind}</td>
                      <td className="py-3 px-3 text-right font-bold text-[#7c6fd6]">
                        {Number(t.rate_percent)}%
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            t.is_active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {t.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTax(t);
                              setTaxName(t.name);
                              setTaxKind(t.kind);
                              setTaxRate(String(t.rate_percent));
                              setTaxInclusive(t.is_inclusive);
                            }}
                            className="w-8 h-8 rounded-xl bg-[#F5F6FA] text-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleTaxMutation.mutate(t)}
                            className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center cursor-pointer"
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Hapus "${t.name}"?`)) {
                                deleteTaxMutation.mutate(t.id);
                              }
                            }}
                            className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: METODE PEMBAYARAN */}
      {activeTab === 'payments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createPmMutation.mutate();
            }}
            className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-3 h-fit"
          >
            <h2 className="text-base font-semibold text-[#1c1c1e]">Tambah Metode Bayar</h2>
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Kode Unik *</label>
              <input
                type="text"
                required
                value={pmCode}
                onChange={(e) => setPmCode(e.target.value)}
                placeholder="Contoh: EDC_BCA"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-500 mb-1">Nama Tampilan *</label>
              <input
                type="text"
                required
                value={pmName}
                onChange={(e) => setPmName(e.target.value)}
                placeholder="Contoh: Kartu Debit BCA"
                className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Tipe</label>
                <select
                  value={pmType}
                  onChange={(e) => setPmType(e.target.value as PaymentMethodRecord['type'])}
                  className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm"
                >
                  <option value="cash">Tunai</option>
                  <option value="qris">QRIS</option>
                  <option value="transfer">Transfer</option>
                  <option value="card">Kartu / EDC</option>
                  <option value="member_balance">Saldo Member</option>
                  <option value="member_credit">Kasbon Member</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Urutan</label>
                <input
                  type="number"
                  min={0}
                  value={pmSort}
                  onChange={(e) => setPmSort(e.target.value)}
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={createPmMutation.isPending}
              className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
            >
              Simpan Metode Bayar
            </button>
          </form>

          <div className="lg:col-span-8 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Daftar Metode Pembayaran</h2>
            {loadingPayments ? (
              <div className="py-8 text-center text-slate-400 text-xs">Memuat...</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Kode</th>
                    <th className="py-2.5 px-3">Nama</th>
                    <th className="py-2.5 px-3">Tipe</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {paymentMethods.map((pm) => (
                    <tr key={pm.id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-mono font-semibold text-[#1c1c1e]">{pm.code}</td>
                      <td className="py-3 px-3 font-medium text-[#1c1c1e]">{pm.name}</td>
                      <td className="py-3 px-3 uppercase text-[11px] text-slate-400">{pm.type}</td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            pm.is_active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {pm.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => togglePmMutation.mutate(pm)}
                          className={`px-3 h-8 rounded-xl text-[11px] font-medium cursor-pointer ${
                            pm.is_active
                              ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                              : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {pm.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB: TARGET PENJUALAN BULANAN */}
      {activeTab === 'target' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Form Pengaturan Target */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveTargetMutation.mutate();
            }}
            className="lg:col-span-7 bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-5"
          >
            <div>
              <h2 className="text-base font-semibold text-[#1c1c1e]">
                Target Penjualan Bulanan — {activeOutlet?.name ?? 'Outlet'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Target ini digunakan sebagai acuan pencapaian pada grafik Sales Analytics di halaman
                Overview.
              </p>
            </div>

            {loadingTarget ? (
              <div className="py-10 text-center text-slate-400 text-xs">Memuat pengaturan target...</div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2 bg-[#F5F6FA] p-1.5 rounded-2xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setTargetModeInput('auto')}
                    className={`h-10 rounded-xl transition cursor-pointer ${
                      targetModeInput === 'auto'
                        ? 'bg-[#1c1c1e] text-white'
                        : 'text-slate-600 hover:text-[#1c1c1e]'
                    }`}
                  >
                    Otomatis (Benchmark)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetModeInput('manual')}
                    className={`h-10 rounded-xl transition cursor-pointer ${
                      targetModeInput === 'manual'
                        ? 'bg-[#1c1c1e] text-white'
                        : 'text-slate-600 hover:text-[#1c1c1e]'
                    }`}
                  >
                    Set Manual (Rp)
                  </button>
                </div>

                {targetModeInput === 'auto' ? (
                  <div className="p-4 rounded-2xl bg-[#F5F6FA] text-xs text-slate-600 space-y-1.5">
                    <div className="font-semibold text-[#1c1c1e]">
                      Mode Otomatis: {formatRp(targetConfig?.benchmark_target ?? 10000000)} / bulan
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Target dihitung otomatis dari rata-rata omzet bulanan historis outlet ini
                      ditambah margin pertumbuhan +10% (dibulatkan ke kelipatan Rp 50.000).
                    </p>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1.5">
                      Nominal Target Bulanan (Rp) *
                    </label>
                    <input
                      type="number"
                      min={100000}
                      step={50000}
                      required
                      value={targetAmountInput}
                      onChange={(e) => setTargetAmountInput(e.target.value)}
                      placeholder="Contoh: 15000000"
                      className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-semibold text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    />
                    <p className="text-[11px] text-slate-400 mt-1.5">
                      Rekomendasi benchmark historis:{' '}
                      <b className="text-slate-600">
                        {formatRp(targetConfig?.benchmark_target ?? 10000000)}
                      </b>
                    </p>
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={saveTargetMutation.isPending}
                    className="px-6 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center gap-2 cursor-pointer"
                  >
                    {saveTargetMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                    Simpan Target
                  </button>
                </div>
              </>
            )}
          </form>

          {/* Ringkasan Status Target Aktif */}
          <div className="lg:col-span-5 bg-[#1c1c1e] text-white rounded-[24px] p-6 shadow-[0_10px_30px_rgba(20,20,40,0.12)] flex flex-col justify-between gap-5 h-fit">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">Target Aktif Saat Ini</span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-[11px] font-medium text-[#b9aef0]">
                  {targetConfig?.mode === 'manual' ? 'Manual' : 'Auto Benchmark'}
                </span>
              </div>
              <div className="text-3xl font-semibold mt-3">
                {formatRp(targetConfig?.effective_target ?? 10000000)}
              </div>
              <p className="text-xs text-slate-400 mt-1">per bulan · sinkron dengan Overview</p>
            </div>

            <div className="pt-4 border-t border-white/10 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Benchmark Historis (+10%)</span>
                <span className="font-semibold text-white">
                  {formatRp(targetConfig?.benchmark_target ?? 10000000)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Target Manual Tersimpan</span>
                <span className="font-semibold text-white">
                  {targetConfig?.manual_target ? formatRp(targetConfig.manual_target) : 'Belum diatur'}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SAKLAR MODUL OUTLET */}
      {activeTab === 'modules' && (
        <div className="bg-white rounded-[24px] p-6 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-4">
          <div>
            <h2 className="text-base font-semibold text-[#1c1c1e]">
              Saklar Modul — {activeOutlet?.name ?? 'Outlet'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Aktifkan atau matikan modul opsional per outlet sesuai tipe operasional usaha.
            </p>
          </div>

          {loadingModules ? (
            <div className="py-10 text-center text-slate-400 text-xs">Memuat modul...</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {modules.map((mod) => (
                <div
                  key={mod.module_key}
                  className="p-5 rounded-2xl bg-[#F5F6FA] flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#1c1c1e]">{mod.label}</h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          mod.is_enabled
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-200 text-slate-500'
                        }`}
                      >
                        {mod.is_enabled ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      {mod.description}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={toggleModuleMutation.isPending}
                    onClick={() => toggleModuleMutation.mutate(mod)}
                    className={`w-full h-10 rounded-xl text-xs font-semibold transition cursor-pointer ${
                      mod.is_enabled
                        ? 'bg-white text-rose-600 hover:bg-rose-50 border border-rose-100'
                        : 'bg-[#1c1c1e] text-white hover:bg-black'
                    }`}
                  >
                    {mod.is_enabled ? 'Matikan Modul' : 'Aktifkan Modul'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: AUDIT LOG */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#1c1c1e]">Audit Log Aktivitas</h2>
              <p className="text-xs text-slate-400">
                Riwayat 100 aktivitas terbaru (penjualan, inventori/PO/HPP/supplier, kafe, member, katalog, pengguna).
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select
                value={auditLogName}
                onChange={(e) => setAuditLogName(e.target.value)}
                className="h-10 px-3 rounded-xl bg-[#F5F6FA] text-xs font-medium text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              >
                <option value="">Semua Modul</option>
                <option value="inventory">Inventori (PO, GRN, HPP, Supplier)</option>
                <option value="sales">Penjualan</option>
                <option value="member">Member</option>
                <option value="catalog">Katalog</option>
                <option value="users">Pengguna</option>
                <option value="cafe">Kafe (Modifier, Resep, Meja, KOT)</option>
              </select>
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Cari aktivitas..."
                className="w-full sm:w-64 h-10 px-4 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            {loadingAudit ? (
              <div className="py-10 text-center text-slate-400 text-xs">Memuat audit log...</div>
            ) : auditLogs.length === 0 ? (
              <div className="py-10 text-center text-slate-400 text-xs">Belum ada catatan aktivitas.</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Waktu</th>
                    <th className="py-2.5 px-3">Modul</th>
                    <th className="py-2.5 px-3">Pelaku</th>
                    <th className="py-2.5 px-3">Aktivitas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 whitespace-nowrap text-slate-500">
                        {new Date(log.created_at).toLocaleString('id-ID', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded-full bg-[#F5F6FA] text-slate-600 uppercase text-[10px] font-semibold">
                          {log.log_name}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{log.causer_name}</td>
                      <td className="py-3 px-3">
                        <div className="font-medium text-[#1c1c1e]">{log.description}</div>
                        {renderAuditDetails(log.properties).length > 0 && (
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {renderAuditDetails(log.properties).join(' · ')}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* MODAL TAMBAH / EDIT PENGGUNA */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                {editingUser ? 'Edit Pengguna' : 'Tambah Pengguna Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveUserMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Nama Lengkap *</label>
                <input
                  type="text"
                  required
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Email *</label>
                <input
                  type="email"
                  required
                  value={uEmail}
                  onChange={(e) => setUEmail(e.target.value)}
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Role *</label>
                <select
                  value={uRole}
                  onChange={(e) => setURole(e.target.value as UserRecord['role'])}
                  className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm"
                >
                  <option value="kasir">Kasir</option>
                  <option value="supervisor">Supervisor</option>
                  <option value="manager">Manager</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Password {editingUser ? '(Kosongkan jika tidak diubah)' : '*'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={6}
                  value={uPassword}
                  onChange={(e) => setUPassword(e.target.value)}
                  placeholder="Minimal 6 karakter"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  PIN 6 Digit (Kasir / Otorisasi Void & Retur)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  pattern="\d{6}"
                  value={uPin}
                  onChange={(e) => setUPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={editingUser ? 'Kosongkan jika tidak diubah' : 'Contoh: 123456'}
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono tracking-widest"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="px-4 h-10 rounded-xl bg-[#F5F6FA] text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveUserMutation.isPending}
                  className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium cursor-pointer"
                >
                  {saveUserMutation.isPending ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}