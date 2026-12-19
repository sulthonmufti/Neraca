import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Award,
  Building2,
  CreditCard,
  Loader2,
  Pencil,
  Plus,
  Power,
  Printer,
  QrCode,
  Receipt,
  Search,
  Trash2,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import { MemberCardModal, type PrintableMember } from './MemberCardModal';
import { MemberWalletModal } from './MemberWalletModal';
import { MemberCreditModal } from './MemberCreditModal';
import { MemberBillingTab } from './MemberBillingTab';

interface Department {
  id: number;
  code: string;
  name: string;
  is_active: boolean;
}

interface MemberType {
  id: number;
  name: string;
  discount_percent: number;
  default_credit_limit: number;
  points_rate: number;
  is_active: boolean;
}

interface MemberWallet {
  id: number;
  balance: number;
  credit_used: number;
}

interface Member {
  id: number;
  member_no: string;
  member_type_id: number;
  department_id: number | null;
  card_code: string;
  employee_no: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  status: 'active' | 'inactive' | string;
  credit_limit: number;
  joined_at: string;
  note: string | null;
  member_type?: MemberType | null;
  department?: Department | null;
  wallet?: MemberWallet | null;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const extractError = (err: any, fallback: string) => {
  const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
  return firstErr?.[0] || err.response?.data?.message || fallback;
};

export function MemberPage() {
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);
  const [activeTab, setActiveTab] = useState<'members' | 'types' | 'departments' | 'billing'>('members');
  const [creditMember, setCreditMember] = useState<{
    id: number;
    name: string;
    member_no: string;
    credit_limit: number;
    credit_used: number;
    bill_id?: number | null;
    amount?: number | null;
  } | null>(null);
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form Tipe Member (Create & Edit)
  const [editingType, setEditingType] = useState<MemberType | null>(null);
  const [typeName, setTypeName] = useState('');
  const [typeDiscount, setTypeDiscount] = useState('');
  const [typeCreditLimit, setTypeCreditLimit] = useState('');
  const [typePointsRate, setTypePointsRate] = useState('');

  // Form Departemen (Create & Edit)
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');

  // Modal Member (Create & Edit)
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [memberNo, setMemberNo] = useState('');
  const [memberName, setMemberName] = useState('');
  const [memberTypeId, setMemberTypeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [employeeNo, setEmployeeNo] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [cardCode, setCardCode] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [memberStatus, setMemberStatus] = useState<'active' | 'inactive'>('active');
  const [note, setNote] = useState('');

  // State Cetak Kartu & QR Member
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [printingMembers, setPrintingMembers] = useState<PrintableMember[] | null>(null);

  // State Top-Up & Mutasi Saldo Member
  const [walletMember, setWalletMember] = useState<{
    id: number;
    name: string;
    member_no: string;
    balance: number;
  } | null>(null);

  const { data: outletInfo } = useQuery<{ name: string; address?: string | null } | null>({
    queryKey: ['member-card-outlet', outletId],
    queryFn: async () => {
      const res = await api.get('/bootstrap', { params: { outlet_id: outletId } });
      return res.data?.data?.outlet ?? null;
    },
  });

  // 1. Queries
  const { data: members = [], isLoading: loadingMembers } = useQuery<Member[]>({
    queryKey: ['members', search],
    queryFn: async () => {
      const res = await api.get('/members', {
        params: { search: search.trim() || undefined },
      });
      return res.data?.data ?? [];
    },
  });

  const { data: memberTypes = [], isLoading: loadingTypes } = useQuery<MemberType[]>({
    queryKey: ['member-types'],
    queryFn: async () => {
      const res = await api.get('/member/types');
      return res.data?.data ?? [];
    },
  });

  const { data: departments = [], isLoading: loadingDepartments } = useQuery<Department[]>({
    queryKey: ['departments'],
    queryFn: async () => {
      const res = await api.get('/member/departments');
      return res.data?.data ?? [];
    },
  });

  // 2. Mutations: MEMBER
  const saveMemberMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        member_no: memberNo.trim(),
        member_type_id: Number(memberTypeId),
        department_id: departmentId ? Number(departmentId) : null,
        employee_no: employeeNo.trim() || null,
        name: memberName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        card_code: cardCode.trim() || null,
        credit_limit: creditLimit !== '' ? Number(creditLimit) : null,
        note: note.trim() || null,
        ...(editingMember ? { status: memberStatus } : {}),
      };

      if (editingMember) {
        await api.put(`/members/${editingMember.id}`, payload);
      } else {
        await api.post('/members', {
          ...payload,
          credit_limit: creditLimit !== '' ? Number(creditLimit) : undefined,
        });
      }
    },
    onSuccess: () => {
      setMemberModalOpen(false);
      setEditingMember(null);
      setModalError(null);
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err: any) => {
      setModalError(extractError(err, 'Gagal menyimpan data member.'));
    },
  });

  const toggleMemberStatusMutation = useMutation({
    mutationFn: async (m: Member) => {
      const nextStatus = m.status === 'active' ? 'inactive' : 'active';
      await api.put(`/members/${m.id}`, { status: nextStatus });
    },
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal mengubah status member.')),
  });

  const deleteMemberMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/members/${id}`);
    },
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal menghapus member.')),
  });

  // 3. Mutations: TIPE MEMBER
  const saveTypeMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: typeName.trim(),
        discount_percent: Number(typeDiscount) || 0,
        default_credit_limit: Number(typeCreditLimit) || 0,
        points_rate: Number(typePointsRate) || 0,
      };
      if (editingType) {
        await api.put(`/member/types/${editingType.id}`, payload);
      } else {
        await api.post('/member/types', payload);
      }
    },
    onSuccess: () => {
      resetTypeForm();
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['member-types'] });
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal menyimpan tipe member.')),
  });

  const toggleTypeStatusMutation = useMutation({
    mutationFn: async (t: MemberType) => {
      await api.put(`/member/types/${t.id}`, { is_active: !t.is_active });
    },
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['member-types'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal mengubah status tipe member.')),
  });

  const deleteTypeMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/member/types/${id}`);
    },
    onSuccess: () => {
      if (editingType) resetTypeForm();
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['member-types'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal menghapus tipe member.')),
  });

  // 4. Mutations: DEPARTEMEN
  const saveDeptMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        code: deptCode.trim(),
        name: deptName.trim(),
      };
      if (editingDept) {
        await api.put(`/member/departments/${editingDept.id}`, payload);
      } else {
        await api.post('/member/departments', payload);
      }
    },
    onSuccess: () => {
      resetDeptForm();
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['departments'] });
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal menyimpan departemen.')),
  });

  const toggleDeptStatusMutation = useMutation({
    mutationFn: async (d: Department) => {
      await api.put(`/member/departments/${d.id}`, { is_active: !d.is_active });
    },
    onSuccess: () => {
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal mengubah status departemen.')),
  });

  const deleteDeptMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/member/departments/${id}`);
    },
    onSuccess: () => {
      if (editingDept) resetDeptForm();
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err: any) => setErrorMsg(extractError(err, 'Gagal menghapus departemen.')),
  });

  // Helpers Form
  const resetTypeForm = () => {
    setEditingType(null);
    setTypeName('');
    setTypeDiscount('');
    setTypeCreditLimit('');
    setTypePointsRate('');
  };

  const startEditType = (t: MemberType) => {
    setErrorMsg(null);
    setEditingType(t);
    setTypeName(t.name);
    setTypeDiscount(String(Number(t.discount_percent)));
    setTypeCreditLimit(String(Number(t.default_credit_limit)));
    setTypePointsRate(String(Number(t.points_rate)));
  };

  const resetDeptForm = () => {
    setEditingDept(null);
    setDeptCode('');
    setDeptName('');
  };

  const startEditDept = (d: Department) => {
    setErrorMsg(null);
    setEditingDept(d);
    setDeptCode(d.code);
    setDeptName(d.name);
  };

  const openCreateMemberModal = () => {
    setEditingMember(null);
    setModalError(null);
    setMemberNo('');
    setMemberName('');
    const firstActiveType = memberTypes.find((t) => t.is_active);
    setMemberTypeId(firstActiveType?.id ? String(firstActiveType.id) : '');
    setDepartmentId('');
    setEmployeeNo('');
    setPhone('');
    setEmail('');
    setCardCode('');
    setCreditLimit('');
    setMemberStatus('active');
    setNote('');
    setMemberModalOpen(true);
  };

  const openEditMemberModal = (m: Member) => {
    setEditingMember(m);
    setModalError(null);
    setMemberNo(m.member_no);
    setMemberName(m.name);
    setMemberTypeId(String(m.member_type?.id ?? m.member_type_id ?? ''));
    setDepartmentId(m.department?.id ? String(m.department.id) : m.department_id ? String(m.department_id) : '');
    setEmployeeNo(m.employee_no ?? '');
    setPhone(m.phone ?? '');
    setEmail(m.email ?? '');
    setCardCode(m.card_code ?? '');
    setCreditLimit(String(Number(m.credit_limit ?? 0)));
    setMemberStatus(m.status === 'inactive' ? 'inactive' : 'active');
    setNote(m.note ?? '');
    setMemberModalOpen(true);
  };

  const allChecked = members.length > 0 && members.every((m) => selectedIds.includes(m.id));

  const toggleSelectAll = () => {
    if (allChecked) {
      setSelectedIds([]);
    } else {
      setSelectedIds(members.map((m) => m.id));
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBatchPrintCards = () => {
    const chosen = members.filter((m) => selectedIds.includes(m.id));
    if (chosen.length === 0) return;
    setPrintingMembers(chosen);
  };

  const switchTab = (tab: 'members' | 'types' | 'departments' | 'billing') => {
    setActiveTab(tab);
    setErrorMsg(null);
    resetTypeForm();
    resetDeptForm();
  };

  const currentEditingTypeId = editingMember
    ? Number(editingMember.member_type?.id ?? editingMember.member_type_id)
    : null;
  const currentEditingDeptId = editingMember
    ? Number(editingMember.department?.id ?? editingMember.department_id ?? 0) || null
    : null;

  const selectableMemberTypes = memberTypes.filter(
    (t) => t.is_active || (currentEditingTypeId !== null && t.id === currentEditingTypeId)
  );
  const selectableDepartments = departments.filter(
    (d) => d.is_active || (currentEditingDeptId !== null && d.id === currentEditingDeptId)
  );

  return (
    <div className="space-y-5 pb-8">
      {/* Header & Tabs */}
      <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-[#1c1c1e]">Data Member & Pelanggan</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Kelola keanggotaan, kartu member, diskon otomatis, limit kasbon, dan departemen.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 bg-[#F5F6FA] p-1.5 rounded-2xl w-fit">
          <button
            type="button"
            onClick={() => switchTab('members')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'members' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Member ({members.length})
          </button>
          <button
            type="button"
            onClick={() => switchTab('types')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'types' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            Tipe Member ({memberTypes.length})
          </button>
          <button
            type="button"
            onClick={() => switchTab('departments')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'departments' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Departemen ({departments.length})
          </button>
          <button
            type="button"
            onClick={() => switchTab('billing')}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'billing' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            Tagihan & Gaji
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {errorMsg}
        </div>
      )}

      {/* TAB 1: DAFTAR MEMBER */}
      {activeTab === 'members' && (
        <div className="space-y-4">
          <div className="bg-white rounded-[24px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama, no. member, kode kartu, atau no. HP..."
                className="w-full h-11 pl-11 pr-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#8b7fd0]"
              />
            </div>

            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={handleBatchPrintCards}
                className="h-11 px-4 rounded-xl bg-[#7c6fd6] hover:bg-[#6a5dc4] text-white text-sm font-medium flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Cetak Kartu ({selectedIds.length})
              </button>
            )}

            <button
              type="button"
              onClick={openCreateMemberModal}
              className="h-11 px-5 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center justify-center gap-2 shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Tambah Member
            </button>
          </div>

          <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            {loadingMembers ? (
              <div className="flex items-center justify-center py-12 text-slate-400 text-sm gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat data member...
              </div>
            ) : members.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-sm">
                Belum ada data member. Klik <b>Tambah Member</b> untuk mendaftarkan anggota baru.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-3 w-10">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={toggleSelectAll}
                        aria-label="Pilih semua member"
                        className="rounded accent-[#1c1c1e] cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-3">Member & Kontak</th>
                    <th className="py-3 px-3">No. Member / Kartu</th>
                    <th className="py-3 px-3">Tipe & Departemen</th>
                    <th className="py-3 px-3 text-right">Saldo Deposit</th>
                    <th className="py-3 px-3 text-right">Kredit Terpakai / Limit</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {members.map((m) => {
                    const isActive = m.status === 'active';
                    return (
                      <tr key={m.id} className="hover:bg-[#F5F6FA]/60 transition">
                        <td className="py-3 px-3">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(m.id)}
                            onChange={() => toggleSelectOne(m.id)}
                            aria-label={`Pilih ${m.name}`}
                            className="rounded accent-[#1c1c1e] cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-xs text-[#1c1c1e]">{m.name}</div>
                          <div className="text-[11px] text-slate-400">
                            {m.phone || '-'}
                            {m.email ? ` · ${m.email}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-xs font-mono font-semibold text-[#1c1c1e]">
                            {m.member_no}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">{m.card_code}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-xs font-medium text-[#7c6fd6]">
                            {m.member_type?.name ?? '-'}
                            {Number(m.member_type?.discount_percent ?? 0) > 0 && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#7c6fd6]/10 text-[10px] font-semibold">
                                Diskon {Number(m.member_type?.discount_percent)}%
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {m.department?.name ?? 'Umum / Tanpa Departemen'}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-xs font-semibold text-emerald-700 whitespace-nowrap">
                          {formatRp(Number(m.wallet?.balance ?? 0))}
                        </td>
                        <td className="py-3 px-3 text-right text-xs whitespace-nowrap">
                          <span className="font-semibold text-[#1c1c1e]">
                            {formatRp(Number(m.wallet?.credit_used ?? 0))}
                          </span>
                          <span className="text-slate-400">
                            {' '}
                            / {formatRp(Number(m.credit_limit ?? 0))}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                              isActive
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {isActive ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setWalletMember({
                                  id: m.id,
                                  name: m.name,
                                  member_no: m.member_no,
                                  balance: Number(m.wallet?.balance ?? 0),
                                })
                              }
                              className="w-8 h-8 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 flex items-center justify-center cursor-pointer"
                              title="Top-Up & Mutasi Saldo"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCreditMember({
                                  id: m.id,
                                  name: m.name,
                                  member_no: m.member_no,
                                  credit_limit: Number(m.credit_limit ?? 0),
                                  credit_used: Number(m.wallet?.credit_used ?? 0),
                                })
                              }
                              className="w-8 h-8 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 flex items-center justify-center cursor-pointer"
                              title="Kasbon & Pelunasan"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPrintingMembers([m])}
                              className="w-8 h-8 rounded-xl bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] flex items-center justify-center cursor-pointer"
                              title="Kartu & QR Member"
                            >
                              <QrCode className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditMemberModal(m)}
                              className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                              title="Edit Member"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={toggleMemberStatusMutation.isPending}
                              onClick={() => toggleMemberStatusMutation.mutate(m)}
                              className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer ${
                                isActive
                                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-700'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                              }`}
                              title={isActive ? 'Nonaktifkan Member' : 'Aktifkan Member'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={deleteMemberMutation.isPending}
                              onClick={() => {
                                if (window.confirm(`Hapus member "${m.name}" (${m.member_no})?`)) {
                                  deleteMemberMutation.mutate(m.id);
                                }
                              }}
                              className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                              title="Hapus Member"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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

      {/* TAB 2: TIPE MEMBER */}
      {activeTab === 'types' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] h-fit">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#1c1c1e]">
                {editingType ? 'Edit Tipe Member' : 'Tambah Tipe Member'}
              </h2>
              {editingType && (
                <button
                  type="button"
                  onClick={resetTypeForm}
                  className="text-xs text-slate-500 hover:text-[#1c1c1e] cursor-pointer"
                >
                  Batal
                </button>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveTypeMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Nama Tipe *
                </label>
                <input
                  type="text"
                  required
                  value={typeName}
                  onChange={(e) => setTypeName(e.target.value)}
                  placeholder="Contoh: Karyawan, VIP, Anggota Koperasi"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Diskon Otomatis (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={typeDiscount}
                  onChange={(e) => setTypeDiscount(e.target.value)}
                  placeholder="Contoh: 5"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Default Limit Kredit / Kasbon (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  value={typeCreditLimit}
                  onChange={(e) => setTypeCreditLimit(e.target.value)}
                  placeholder="Contoh: 500000"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Rate Poin (Opsional)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={typePointsRate}
                  onChange={(e) => setTypePointsRate(e.target.value)}
                  placeholder="Contoh: 1"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <button
                type="submit"
                disabled={saveTypeMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
              >
                {saveTypeMutation.isPending
                  ? 'Menyimpan...'
                  : editingType
                  ? 'Perbarui Tipe Member'
                  : 'Simpan Tipe Member'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Daftar Tipe Member</h2>
            {loadingTypes ? (
              <div className="py-8 text-center text-slate-400 text-sm">Memuat...</div>
            ) : memberTypes.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-sm">Belum ada tipe member.</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Nama Tipe</th>
                    <th className="py-2.5 px-3 text-right">Diskon</th>
                    <th className="py-2.5 px-3 text-right">Default Limit Kredit</th>
                    <th className="py-2.5 px-3 text-right">Rate Poin</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {memberTypes.map((t) => (
                    <tr
                      key={t.id}
                      className={`hover:bg-[#F5F6FA]/60 ${
                        editingType?.id === t.id ? 'bg-[#7c6fd6]/5' : ''
                      }`}
                    >
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{t.name}</td>
                      <td className="py-3 px-3 text-right font-semibold text-[#7c6fd6]">
                        {Number(t.discount_percent)}%
                      </td>
                      <td className="py-3 px-3 text-right text-slate-600">
                        {formatRp(Number(t.default_credit_limit))}
                      </td>
                      <td className="py-3 px-3 text-right text-slate-500">
                        {Number(t.points_rate)}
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
                            onClick={() => startEditType(t)}
                            className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                            title="Edit Tipe Member"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={toggleTypeStatusMutation.isPending}
                            onClick={() => toggleTypeStatusMutation.mutate(t)}
                            className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer ${
                              t.is_active
                                ? 'bg-amber-50 hover:bg-amber-100 text-amber-700'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                            }`}
                            title={t.is_active ? 'Nonaktifkan Tipe' : 'Aktifkan Tipe'}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deleteTypeMutation.isPending}
                            onClick={() => {
                              if (window.confirm(`Hapus tipe member "${t.name}"?`)) {
                                deleteTypeMutation.mutate(t.id);
                              }
                            }}
                            className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                            title="Hapus Tipe Member"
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

      {/* TAB 3: DEPARTEMEN */}
      {activeTab === 'departments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] h-fit">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-[#1c1c1e]">
                {editingDept ? 'Edit Departemen' : 'Tambah Departemen'}
              </h2>
              {editingDept && (
                <button
                  type="button"
                  onClick={resetDeptForm}
                  className="text-xs text-slate-500 hover:text-[#1c1c1e] cursor-pointer"
                >
                  Batal
                </button>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveDeptMutation.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Kode Departemen *
                </label>
                <input
                  type="text"
                  required
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                  placeholder="Contoh: IT, HRD, FARMASI"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Nama Departemen *
                </label>
                <input
                  type="text"
                  required
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  placeholder="Contoh: Instalasi Teknologi Informasi"
                  className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                />
              </div>
              <button
                type="submit"
                disabled={saveDeptMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
              >
                {saveDeptMutation.isPending
                  ? 'Menyimpan...'
                  : editingDept
                  ? 'Perbarui Departemen'
                  : 'Simpan Departemen'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] overflow-x-auto">
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Daftar Departemen</h2>
            {loadingDepartments ? (
              <div className="py-8 text-center text-slate-400 text-sm">Memuat...</div>
            ) : departments.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-sm">Belum ada departemen.</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Kode</th>
                    <th className="py-2.5 px-3">Nama Departemen</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {departments.map((d) => (
                    <tr
                      key={d.id}
                      className={`hover:bg-[#F5F6FA]/60 ${
                        editingDept?.id === d.id ? 'bg-[#7c6fd6]/5' : ''
                      }`}
                    >
                      <td className="py-3 px-3 font-mono font-semibold text-[#1c1c1e]">
                        {d.code}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{d.name}</td>
                      <td className="py-3 px-3 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            d.is_active
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {d.is_active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEditDept(d)}
                            className="w-8 h-8 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
                            title="Edit Departemen"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={toggleDeptStatusMutation.isPending}
                            onClick={() => toggleDeptStatusMutation.mutate(d)}
                            className={`w-8 h-8 rounded-xl flex items-center justify-center cursor-pointer ${
                              d.is_active
                                ? 'bg-amber-50 hover:bg-amber-100 text-amber-700'
                                : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                            }`}
                            title={d.is_active ? 'Nonaktifkan Departemen' : 'Aktifkan Departemen'}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={deleteDeptMutation.isPending}
                            onClick={() => {
                              if (window.confirm(`Hapus departemen "${d.name}" (${d.code})?`)) {
                                deleteDeptMutation.mutate(d.id);
                              }
                            }}
                            className="w-8 h-8 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                            title="Hapus Departemen"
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

      {/* MODAL TAMBAH / EDIT MEMBER */}
      {memberModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-[28px] w-full max-w-xl p-6 shadow-xl my-8">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-[#8b7fd0]" />
                <h3 className="text-lg font-semibold text-[#1c1c1e]">
                  {editingMember ? 'Edit Data Member' : 'Daftar Member Baru'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMemberModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="mb-4 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {modalError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveMemberMutation.mutate();
              }}
              className="space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    No. Member *
                  </label>
                  <input
                    type="text"
                    required
                    value={memberNo}
                    onChange={(e) => setMemberNo(e.target.value)}
                    placeholder="Contoh: MBR-001"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Nama Lengkap *
                  </label>
                  <input
                    type="text"
                    required
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Contoh: Budi Santoso"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Tipe Member *
                  </label>
                  <select
                    required
                    value={memberTypeId}
                    onChange={(e) => setMemberTypeId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  >
                    <option value="">Pilih Tipe Member</option>
                    {selectableMemberTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} (Diskon {Number(t.discount_percent)}%)
                        {!t.is_active ? ' [Nonaktif]' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Departemen (Opsional)
                  </label>
                  <select
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  >
                    <option value="">Tanpa Departemen</option>
                    {selectableDepartments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                        {!d.is_active ? ' [Nonaktif]' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">No. HP</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Kode Kartu / QR (Opsional)
                  </label>
                  <input
                    type="text"
                    value={cardCode}
                    onChange={(e) => setCardCode(e.target.value)}
                    placeholder="Otomatis CARD-{No.Member}"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Limit Kredit Khusus (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    placeholder="Kosongkan = ikut tipe member"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    No. Pegawai / NIP (Opsional)
                  </label>
                  <input
                    type="text"
                    value={employeeNo}
                    onChange={(e) => setEmployeeNo(e.target.value)}
                    placeholder="Contoh: EMP-102"
                    className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                  />
                </div>

                {editingMember ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">
                      Status Keanggotaan
                    </label>
                    <select
                      value={memberStatus}
                      onChange={(e) =>
                        setMemberStatus(e.target.value === 'inactive' ? 'inactive' : 'active')
                      }
                      className="w-full h-11 px-3 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    >
                      <option value="active">Aktif</option>
                      <option value="inactive">Nonaktif</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">Catatan</label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Catatan tambahan..."
                      className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    />
                  </div>
                )}

                {editingMember && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-500 mb-1">Catatan</label>
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Catatan tambahan..."
                      className="w-full h-11 px-4 rounded-xl bg-[#F5F6FA] text-sm focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setMemberModalOpen(false)}
                  className="px-5 h-11 rounded-xl bg-[#F5F6FA] text-sm font-medium cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saveMemberMutation.isPending}
                  className="px-6 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {saveMemberMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editingMember ? 'Simpan Perubahan' : 'Simpan Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CETAK KARTU & QR MEMBER */}
      {printingMembers && printingMembers.length > 0 && (
        <MemberCardModal
          members={printingMembers}
          outletName={outletInfo?.name ?? 'NERACA POS'}
          outletAddress={outletInfo?.address}
          onClose={() => setPrintingMembers(null)}
        />
      )}

      {walletMember && (
        <MemberWalletModal
          member={walletMember}
          outletId={outletId}
          onClose={() => setWalletMember(null)}
        />
      )}

      {/* TAB 4: TAGIHAN PERIODIK & BATCH POTONG GAJI */}
      {activeTab === 'billing' && (
        <MemberBillingTab
          outletId={outletId}
          departments={departments}
          onOpenCreditModal={(payload) => setCreditMember(payload)}
        />
      )}

      {creditMember && (
        <MemberCreditModal
          member={creditMember}
          outletId={outletId}
          initialBillId={creditMember.bill_id ?? null}
          initialAmount={creditMember.amount ?? null}
          onClose={() => setCreditMember(null)}
        />
      )}
    </div>
  );
}