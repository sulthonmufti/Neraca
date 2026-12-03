import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Award,
  Building2,
  Loader2,
  Plus,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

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
  card_code: string;
  employee_no: string | null;
  name: string;
  phone: string | null;
  email: string | null;
  status: string;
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

export function MemberPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'members' | 'types' | 'departments'>('members');
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Form Tipe Member
  const [typeName, setTypeName] = useState('');
  const [typeDiscount, setTypeDiscount] = useState('');
  const [typeCreditLimit, setTypeCreditLimit] = useState('');
  const [typePointsRate, setTypePointsRate] = useState('');

  // Form Departemen
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');

  // Modal Tambah Member
  const [memberModalOpen, setMemberModalOpen] = useState(false);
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
  const [note, setNote] = useState('');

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

  // 2. Mutations
  const createMemberMutation = useMutation({
    mutationFn: async () => {
      await api.post('/members', {
        member_no: memberNo.trim(),
        member_type_id: Number(memberTypeId),
        department_id: departmentId ? Number(departmentId) : null,
        employee_no: employeeNo.trim() || null,
        name: memberName.trim(),
        phone: phone.trim() || null,
        email: email.trim() || null,
        card_code: cardCode.trim() || null,
        credit_limit: creditLimit !== '' ? Number(creditLimit) : undefined,
        note: note.trim() || null,
      });
    },
    onSuccess: () => {
      setMemberModalOpen(false);
      setModalError(null);
      queryClient.invalidateQueries({ queryKey: ['members'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setModalError(firstErr?.[0] || err.response?.data?.message || 'Gagal mendaftarkan member.');
    },
  });

  const createTypeMutation = useMutation({
    mutationFn: async () => {
      await api.post('/member/types', {
        name: typeName.trim(),
        discount_percent: Number(typeDiscount) || 0,
        default_credit_limit: Number(typeCreditLimit) || 0,
        points_rate: Number(typePointsRate) || 0,
      });
    },
    onSuccess: () => {
      setTypeName('');
      setTypeDiscount('');
      setTypeCreditLimit('');
      setTypePointsRate('');
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['member-types'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal menambah tipe member.');
    },
  });

  const createDeptMutation = useMutation({
    mutationFn: async () => {
      await api.post('/member/departments', {
        code: deptCode.trim(),
        name: deptName.trim(),
      });
    },
    onSuccess: () => {
      setDeptCode('');
      setDeptName('');
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['departments'] });
    },
    onError: (err: any) => {
      const firstErr = Object.values(err.response?.data?.errors ?? {})[0] as string[] | undefined;
      setErrorMsg(firstErr?.[0] || err.response?.data?.message || 'Gagal menambah departemen.');
    },
  });

  const openCreateMemberModal = () => {
    setModalError(null);
    setMemberNo('');
    setMemberName('');
    setMemberTypeId(memberTypes[0]?.id ? String(memberTypes[0].id) : '');
    setDepartmentId('');
    setEmployeeNo('');
    setPhone('');
    setEmail('');
    setCardCode('');
    setCreditLimit('');
    setNote('');
    setMemberModalOpen(true);
  };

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
            onClick={() => {
              setActiveTab('members');
              setErrorMsg(null);
            }}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'members' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Member ({members.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('types');
              setErrorMsg(null);
            }}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'types' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Award className="w-3.5 h-3.5" />
            Tipe Member ({memberTypes.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('departments');
              setErrorMsg(null);
            }}
            className={`px-3.5 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'departments' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Departemen ({departments.length})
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
                    <th className="py-3 px-3">Member & Kontak</th>
                    <th className="py-3 px-3">No. Member / Kartu</th>
                    <th className="py-3 px-3">Tipe & Departemen</th>
                    <th className="py-3 px-3 text-right">Saldo Deposit</th>
                    <th className="py-3 px-3 text-right">Kredit Terpakai / Limit</th>
                    <th className="py-3 px-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {members.map((m) => (
                    <tr key={m.id} className="hover:bg-[#F5F6FA]/60 transition">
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
                            m.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {m.status === 'active' ? 'Aktif' : m.status}
                        </span>
                      </td>
                    </tr>
                  ))}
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
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Tambah Tipe Member</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createTypeMutation.mutate();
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
                disabled={createTypeMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
              >
                {createTypeMutation.isPending ? 'Menyimpan...' : 'Simpan Tipe Member'}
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
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {memberTypes.map((t) => (
                    <tr key={t.id} className="hover:bg-[#F5F6FA]/60">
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
            <h2 className="text-base font-semibold text-[#1c1c1e] mb-4">Tambah Departemen</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createDeptMutation.mutate();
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
                disabled={createDeptMutation.isPending}
                className="w-full h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
              >
                {createDeptMutation.isPending ? 'Menyimpan...' : 'Simpan Departemen'}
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
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {departments.map((d) => (
                    <tr key={d.id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-mono font-semibold text-[#1c1c1e]">
                        {d.code}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{d.name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* MODAL TAMBAH MEMBER */}
      {memberModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-[28px] w-full max-w-xl p-6 shadow-xl my-8">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-[#8b7fd0]" />
                <h3 className="text-lg font-semibold text-[#1c1c1e]">Daftar Member Baru</h3>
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
                createMemberMutation.mutate();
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
                    {memberTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} (Diskon {Number(t.discount_percent)}%)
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
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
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
                  disabled={createMemberMutation.isPending}
                  className="px-6 h-11 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {createMemberMutation.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
                  Simpan Member
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}