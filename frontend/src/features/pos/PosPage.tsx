import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Clock,
  CloudOff,
  CreditCard,
  History,
  Loader2,
  Minus,
  PauseCircle,
  Pencil,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  UserCheck,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { api, isNetworkError } from '../../lib/api';
import { useAuthStore } from '../../stores/authStore';
import {
  useCartStore,
  buildCartKey,
  type CatalogItem,
  type CartItem,
  type SelectedModifier,
} from '../../stores/cartStore';
import { ReceiptModal, type ReceiptData } from './ReceiptModal';
import { TodayHistoryModal } from './TodayHistoryModal';
import { MemberWalletModal } from '../member/MemberWalletModal';
import {
  OFFLINE_LIMITS,
  deductLocalCatalogStock,
  getPendingMemberOfflineUsage,
  getSnapshot,
  lookupCachedMember,
  offlineDb,
  saveSnapshot,
  type CachedCatalogPayload,
  type CachedMember,
  type CachedPaymentMethod,
} from '../../lib/db-offline';
import { useOfflineSync } from '../../hooks/useOfflineSync';
import { OfflineQueueModal } from './OfflineQueueModal';
import { ModifierPickerModal } from './ModifierPickerModal';

interface HoldSale {
  id: number;
  receipt_no: string | null;
  grand_total: number;
  created_at: string;
  member?: {
    id: number;
    name: string;
    member_no: string;
    member_type?: { discount_percent: number };
    wallet?: { balance: number } | null;
  } | null;
  items: {
    id: number;
    variant_id: number;
    unit_id: number;
    name_snapshot: string;
    sku_snapshot: string;
    qty: number;
    unit_price: number;
    modifiers?: SelectedModifier[] | string | null;
    note?: string | null;
  }[];
}

interface PaymentRow {
  id: string;
  payment_method_id: number;
  amount: string;
  reference: string;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

// Saldo Member & Kasbon hanya tersedia bila sudah ada member
const filterPaymentMethods = <T extends { type: string }>(list: T[], memberId: number | null) =>
  list.filter((m) => {
    if (m.type === 'member_balance' || m.type === 'member_credit') return !!memberId;
    return true;
  });

const parseModifiers = (raw: SelectedModifier[] | string | null | undefined): SelectedModifier[] => {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

export function PosPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const outletId = useAuthStore((s) => s.outletId);
  const { isOnline, isSyncing, counts: offlineCounts, triggerSync } = useOfflineSync(outletId);
  const [offlineQueueOpen, setOfflineQueueOpen] = useState(false);

  const {
    activeHoldId,
    items,
    member,
    addItem,
    updateQty,
    updateItemCustomization,
    removeItem,
    setMember,
    loadHoldSale,
    clearCart,
  } = useCartStore();

  const [modifierProduct, setModifierProduct] = useState<CatalogItem | null>(null);
  const [editingCartItem, setEditingCartItem] = useState<CartItem | null>(null);

  const handleSelectProduct = (product: CatalogItem) => {
    if (product.modifier_groups && product.modifier_groups.length > 0) {
      setEditingCartItem(null);
      setModifierProduct(product);
      return;
    }
    addItem(product);
  };

  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<number | 'all'>('all');
  const [memberCode, setMemberCode] = useState('');
  const [memberWalletBalance, setMemberWalletBalance] = useState<number>(0);
  const [memberCreditLimit, setMemberCreditLimit] = useState<number>(0);
  const [memberCreditUsed, setMemberCreditUsed] = useState<number>(0);
  // Posisi saldo & kasbon member milik Hold Bill yang sedang dibayar (bisa beda dari member keranjang)
  const [holdPayFinance, setHoldPayFinance] = useState<{
    balance: number;
    creditLimit: number;
    creditUsed: number;
  } | null>(null);
  const [posWalletModalOpen, setPosWalletModalOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Modal Pembayaran (mendukung bayar tunggal maupun split payment)
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payingHoldSale, setPayingHoldSale] = useState<HoldSale | null>(null);
  const [paymentRows, setPaymentRows] = useState<PaymentRow[]>([]);

  // Modal Daftar Hold Bill & Struk
  const [holdModalOpen, setHoldModalOpen] = useState(false);
  const [todayHistoryOpen, setTodayHistoryOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);

  useEffect(() => {
    if (!member) {
      setMemberWalletBalance(0);
      setMemberCreditLimit(0);
      setMemberCreditUsed(0);
    }
  }, [member]);

  // 1. Shift Aktif (fallback ke snapshot jika offline)
  const { data: currentShift, isLoading: loadingShift } = useQuery({
    queryKey: ['current-shift', outletId],
    networkMode: 'always',
    queryFn: async () => {
      try {
        const res = await api.get('/shifts/current', { params: { outlet_id: outletId } });
        const shiftData = res.data?.data ?? null;
        await saveSnapshot(`shift:${outletId}`, shiftData);
        return shiftData;
      } catch (err) {
        if (isNetworkError(err)) {
          const cached = await getSnapshot<any>(`shift:${outletId}`);
          return cached?.data ?? null;
        }
        throw err;
      }
    },
  });

  // 2. Katalog Produk (fallback ke snapshot jika offline)
  const { data: catalogData, isLoading: loadingCatalog } = useQuery<CachedCatalogPayload>({
    queryKey: ['pos-catalog', outletId],
    networkMode: 'always',
    queryFn: async () => {
      try {
        const res = await api.get('/pos/catalog', { params: { outlet_id: outletId } });
        const payload = res.data?.data ?? { categories: [], items: [] };
        await saveSnapshot(`catalog:${outletId}`, payload);
        return payload;
      } catch (err) {
        if (isNetworkError(err)) {
          const cached = await getSnapshot<CachedCatalogPayload>(`catalog:${outletId}`);
          return cached?.data ?? { categories: [], items: [] };
        }
        throw err;
      }
    },
    enabled: !!currentShift,
  });

  // 3. Metode Pembayaran (fallback ke snapshot jika offline)
  const { data: paymentMethods = [] } = useQuery<CachedPaymentMethod[]>({
    queryKey: ['payment-methods'],
    networkMode: 'always',
    queryFn: async () => {
      try {
        const res = await api.get('/payment-methods');
        const list = res.data?.data ?? [];
        await saveSnapshot('payment_methods', list);
        return list;
      } catch (err) {
        if (isNetworkError(err)) {
          const cached = await getSnapshot<CachedPaymentMethod[]>('payment_methods');
          return cached?.data ?? [];
        }
        throw err;
      }
    },
    enabled: !!currentShift,
  });

  // Prefetch Cache Member Ringan (untuk lookup offline)
  useQuery<CachedMember[]>({
    queryKey: ['pos-members-cache'],
    networkMode: 'always',
    queryFn: async () => {
      try {
        const res = await api.get('/members/pos-cache');
        const list = res.data?.data ?? [];
        await saveSnapshot('members_cache', list);
        return list;
      } catch (err) {
        if (isNetworkError(err)) {
          const cached = await getSnapshot<CachedMember[]>('members_cache');
          return cached?.data ?? [];
        }
        throw err;
      }
    },
    enabled: !!currentShift,
    staleTime: 60000,
  });

  // 4. Ambil Daftar Hold Bill
  const { data: holdSales = [] } = useQuery<HoldSale[]>({
    queryKey: ['hold-sales', outletId],
    queryFn: async () => {
      const res = await api.get('/sales/hold', { params: { outlet_id: outletId } });
      return res.data?.data ?? [];
    },
    enabled: !!currentShift,
  });

  // Filter produk
  const filteredProducts = useMemo(() => {
    const list = catalogData?.items ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((p) => {
      const matchCat = selectedCategory === 'all' || p.category_id === selectedCategory;
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcodes.some((b) => b.toLowerCase().includes(q));
      return matchCat && matchSearch;
    });
  }, [catalogData, search, selectedCategory]);

  // Scan barcode (tekan Enter di kolom search)
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const q = search.trim().toLowerCase();
    if (!q) return;

    const exact = (catalogData?.items ?? []).find(
      (p) => p.sku.toLowerCase() === q || p.barcodes.some((b) => b.toLowerCase() === q)
    );
    if (exact) {
      handleSelectProduct(exact);
      setSearch('');
    }
  };

  // Lookup Member (online, dengan fallback ke cache perangkat saat offline)
  const handleLookupMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberCode.trim()) return;
    setErrorMsg(null);
    try {
      const res = await api.get('/members/lookup', { params: { code: memberCode.trim() } });
      const m = res.data?.data;
      if (m) {
        const pending = await getPendingMemberOfflineUsage(m.id);
        setMember({
          id: m.id,
          name: m.name,
          member_no: m.member_no,
          discount_percent: Number(m.member_type?.discount_percent ?? 0),
        });
        setMemberWalletBalance(Math.max(0, Number(m.wallet?.balance ?? 0) - pending.walletPending));
        setMemberCreditLimit(Number(m.credit_limit ?? 0));
        setMemberCreditUsed(Number(m.wallet?.credit_used ?? 0) + pending.creditPending);
        setMemberCode('');
      }
    } catch (err) {
      if (isNetworkError(err)) {
        const cached = await lookupCachedMember(memberCode);
        if (cached) {
          const pending = await getPendingMemberOfflineUsage(cached.id);
          setMember({
            id: cached.id,
            name: cached.name,
            member_no: cached.member_no,
            discount_percent: cached.discount_percent,
          });
          setMemberWalletBalance(Math.max(0, cached.wallet_balance - pending.walletPending));
          setMemberCreditLimit(cached.credit_limit);
          setMemberCreditUsed(cached.credit_used + pending.creditPending);
          setMemberCode('');
          return;
        }
        setErrorMsg('Offline: kode member tidak ditemukan di cache perangkat.');
        return;
      }
      setErrorMsg('Kode member tidak ditemukan.');
    }
  };

  // Hitung Total Keranjang
  const subtotal = items.reduce((sum, i) => sum + i.unit_price * i.qty, 0);
  const discountPercent = member?.discount_percent ?? 0;
  const discountTotal = Math.round((subtotal * discountPercent) / 100);
  const grandTotal = Math.max(0, subtotal - discountTotal);

  const activeTotalToPay = payingHoldSale ? Number(payingHoldSale.grand_total) : grandTotal;

  const activeMemberIdForPay = payingHoldSale
    ? payingHoldSale.member?.id ?? null
    : member?.id ?? null;

  const availablePaymentMethods = useMemo(
    () => filterPaymentMethods(paymentMethods, activeMemberIdForPay),
    [paymentMethods, activeMemberIdForPay]
  );

  const memberCreditAvailable = Math.max(0, memberCreditLimit - memberCreditUsed);

  // Batas saldo & plafon untuk pembayaran: member keranjang, atau member milik Hold Bill yang dibayar
  // (null = belum diketahui -> validasi klien dilewati, server tetap memvalidasi)
  const payFinance = payingHoldSale
    ? holdPayFinance
    : {
        balance: memberWalletBalance,
        creditLimit: memberCreditLimit,
        creditUsed: memberCreditUsed,
      };
  const walletLimit: number | null = payFinance ? payFinance.balance : null;
  const creditAvailable: number | null = payFinance
    ? Math.max(0, payFinance.creditLimit - payFinance.creditUsed)
    : null;

  const paymentSummary = useMemo(() => {
    let totalPaid = 0;
    let cashTotal = 0;
    let nonCashTotal = 0;
    let walletUsedInRows = 0;
    let creditUsedInRows = 0;

    for (const row of paymentRows) {
      const amt = Math.max(0, Math.round(Number(row.amount) || 0));
      totalPaid += amt;
      const method = paymentMethods.find((m) => m.id === row.payment_method_id);
      if (method?.type === 'cash') {
        cashTotal += amt;
      } else {
        nonCashTotal += amt;
      }
      if (method?.type === 'member_balance') walletUsedInRows += amt;
      if (method?.type === 'member_credit') creditUsedInRows += amt;
    }

    const remaining = Math.max(0, activeTotalToPay - totalPaid);
    const change = Math.max(0, totalPaid - activeTotalToPay);
    const nonCashExceeds = nonCashTotal > activeTotalToPay;
    const walletExceeds = walletLimit !== null && walletUsedInRows > walletLimit;
    const creditExceeds = creditAvailable !== null && creditUsedInRows > creditAvailable;
    const validRows = paymentRows.filter((r) => (Number(r.amount) || 0) > 0 || activeTotalToPay === 0);

    return {
      totalPaid,
      cashTotal,
      nonCashTotal,
      remaining,
      change,
      nonCashExceeds,
      walletUsedInRows,
      creditUsedInRows,
      walletExceeds,
      creditExceeds,
      canSubmit:
        validRows.length > 0 &&
        totalPaid >= activeTotalToPay &&
        !nonCashExceeds &&
        !walletExceeds &&
        !creditExceeds,
    };
  }, [paymentRows, paymentMethods, activeTotalToPay, walletLimit, creditAvailable]);

  const buildPaymentsPayload = () => {
    const filtered = paymentRows.filter((r) => Math.round(Number(r.amount) || 0) > 0);
    const rowsToUse = filtered.length > 0 ? filtered : paymentRows.slice(0, 1);

    return rowsToUse.map((r) => ({
      payment_method_id: r.payment_method_id,
      amount: Math.max(0, Math.round(Number(r.amount) || 0)),
      reference: r.reference.trim() || null,
    }));
  };

  const mapPaymentsForReceipt = (
    payload: { payment_method_id: number; amount: number; reference: string | null }[]
  ) =>
    payload.map((p) => ({
      method_name: paymentMethods.find((m) => m.id === p.payment_method_id)?.name ?? 'Bayar',
      amount: p.amount,
      reference: p.reference,
    }));

  // Simpan transaksi ke antrean IndexedDB (dipakai saat offline / koneksi putus saat checkout)
  const saveToOfflineQueue = async (
    clientUuid: string,
    paymentsPayload: { payment_method_id: number; amount: number; reference: string | null }[],
    walletAmt: number,
    creditAmt: number
  ) => {
    const soldAt = new Date().toISOString();
    const mappedItems = items.map((i) => ({
      variant_id: i.variant_id,
      unit_id: i.unit_id,
      name_snapshot: i.name_snapshot,
      sku_snapshot: i.sku_snapshot,
      qty: i.qty,
      unit_price: i.unit_price,
      modifiers: i.modifiers?.length ? i.modifiers : undefined,
      modifier_option_ids: i.modifiers?.length ? i.modifiers.map((m) => m.option_id) : undefined,
      note: i.note?.trim() || undefined,
    }));
    const totalPaid = paymentsPayload.reduce((sum, p) => sum + p.amount, 0);
    const change = Math.max(0, totalPaid - grandTotal);
    const receiptPayments = mapPaymentsForReceipt(paymentsPayload);

    await offlineDb.offline_sales.put({
      uuid: clientUuid,
      outlet_id: outletId,
      shift_id: currentShift?.shift?.id ?? null,
      member_id: member?.id ?? null,
      member_name: member?.name ?? null,
      subtotal,
      discount_total: discountTotal,
      grand_total: grandTotal,
      paid_total: totalPaid,
      change_total: change,
      wallet_amount: walletAmt,
      credit_amount: creditAmt,
      sold_at: soldAt,
      items: mappedItems,
      payments: paymentsPayload,
      receipt_payments: receiptPayments,
      status: 'pending',
      attempts: 0,
      created_at: soldAt,
    });

    const updatedCatalog = await deductLocalCatalogStock(outletId, mappedItems);
    if (updatedCatalog) {
      queryClient.setQueryData(['pos-catalog', outletId], updatedCatalog);
    }
    if (walletAmt > 0) {
      setMemberWalletBalance((prev) => Math.max(0, prev - walletAmt));
    }
    if (creditAmt > 0) {
      setMemberCreditUsed((prev) => prev + creditAmt);
    }

    window.dispatchEvent(new CustomEvent('neraca:offline-queue-updated'));

    return {
      offline: true as const,
      uuid: clientUuid,
      sold_at: soldAt,
      paymentsPayload,
      receiptPayments,
      totalPaid,
      change,
    };
  };

  // Batas pemakaian Saldo Member / Kasbon pada transaksi offline
  const assertOfflineLimits = async (walletAmt: number, creditAmt: number) => {
    if (walletAmt > OFFLINE_LIMITS.MAX_WALLET_PER_TX) {
      throw new Error(
        `Batas offline Saldo Member maksimal ${formatRp(OFFLINE_LIMITS.MAX_WALLET_PER_TX)} per transaksi.`
      );
    }
    if (creditAmt > OFFLINE_LIMITS.MAX_CREDIT_PER_TX) {
      throw new Error(
        `Batas offline Kasbon maksimal ${formatRp(OFFLINE_LIMITS.MAX_CREDIT_PER_TX)} per transaksi.`
      );
    }
    if (member && (walletAmt > 0 || creditAmt > 0)) {
      const pending = await getPendingMemberOfflineUsage(member.id);
      if (pending.pendingCount >= OFFLINE_LIMITS.MAX_MEMBER_TX_PENDING) {
        throw new Error(
          `Maksimal ${OFFLINE_LIMITS.MAX_MEMBER_TX_PENDING} transaksi saldo/kasbon offline per member sebelum sinkronisasi.`
        );
      }
    }
  };

  // Mutation: Simpan Transaksi (Baru, Update Hold Bill, atau antrean offline)
  const checkoutMutation = useMutation({
    networkMode: 'always',
    mutationFn: async (mode: 'completed' | 'hold') => {
      const paymentsPayload = mode === 'completed' ? buildPaymentsPayload() : [];
      const mappedItems = items.map((i) => ({
        variant_id: i.variant_id,
        unit_id: i.unit_id,
        name_snapshot: i.name_snapshot,
        sku_snapshot: i.sku_snapshot,
        qty: i.qty,
        unit_price: i.unit_price,
        modifiers: i.modifiers?.length ? i.modifiers : undefined,
        modifier_option_ids: i.modifiers?.length ? i.modifiers.map((m) => m.option_id) : undefined,
        note: i.note?.trim() || undefined,
      }));

      if (mode === 'hold' && !isOnline) {
        throw new Error('Hold Bill memerlukan koneksi internet.');
      }
      if (activeHoldId && !isOnline) {
        throw new Error('Pelunasan atau perubahan Hold Bill memerlukan koneksi internet.');
      }

      // Jika sedang mengedit Hold Bill yang sudah ada
      if (activeHoldId) {
        const updateRes = await api.put(`/sales/${activeHoldId}/hold`, {
          member_id: member?.id ?? null,
          items: mappedItems,
        });

        if (mode === 'hold') {
          return { res: updateRes.data, mode, paymentsPayload };
        }

        const payRes = await api.post(`/sales/${activeHoldId}/pay`, {
          payments: paymentsPayload,
        });
        return { res: payRes.data, mode, paymentsPayload };
      }

      // Transaksi baru
      const clientUuid = crypto.randomUUID();
      const payload: Record<string, unknown> = {
        outlet_id: outletId,
        shift_id: currentShift?.shift?.id,
        member_id: member?.id ?? null,
        uuid: clientUuid,
        status: mode,
        items: mappedItems,
      };

      let walletAmt = 0;
      let creditAmt = 0;

      if (mode === 'completed') {
        payload.payments = paymentsPayload;

        for (const p of paymentsPayload) {
          const type = paymentMethods.find((m) => m.id === p.payment_method_id)?.type;
          if (type === 'member_balance') walletAmt += p.amount;
          if (type === 'member_credit') creditAmt += p.amount;
        }

        // Sedang offline: cek batas offline, lalu simpan ke antrean lokal
        if (!isOnline) {
          await assertOfflineLimits(walletAmt, creditAmt);
          return saveToOfflineQueue(clientUuid, paymentsPayload, walletAmt, creditAmt);
        }
      }

      try {
        const res = await api.post('/sales', payload);
        return { res: res.data, mode, paymentsPayload };
      } catch (err) {
        // Koneksi tiba-tiba putus saat klik Bayar: tetap simpan ke antrean offline
        if (mode === 'completed' && isNetworkError(err)) {
          await assertOfflineLimits(walletAmt, creditAmt);
          return saveToOfflineQueue(clientUuid, paymentsPayload, walletAmt, creditAmt);
        }
        throw err;
      }
    },
    onSuccess: (result) => {
      // Transaksi tersimpan di antrean offline -> struk sementara
      if ('offline' in result) {
        const ref = result.uuid.slice(0, 8).toUpperCase();
        setReceipt({
          receipt_no: `OFF-${ref}`,
          sold_at: result.sold_at,
          member_name: member?.name ?? null,
          items: items.map((i) => ({
            name_snapshot: i.name_snapshot,
            qty: i.qty,
            unit_price: i.unit_price,
            modifiers: i.modifiers,
            note: i.note || null,
          })),
          subtotal,
          discount_total: discountTotal,
          grand_total: grandTotal,
          paid_total: result.totalPaid,
          change_total: result.change,
          payment_method_name:
            result.receiptPayments.map((p) => p.method_name).join(' + ') || 'Tunai',
          payments: result.receiptPayments,
          is_offline: true,
          offline_ref: ref,
        });
        clearCart();
        setPayModalOpen(false);
        setPaymentRows([]);
        setErrorMsg(null);
        return;
      }

      const { res, mode, paymentsPayload } = result;
      const sale = res?.data;
      if (
        sale?.member?.wallet?.balance !== undefined &&
        sale?.member?.id === member?.id
      ) {
        setMemberWalletBalance(Number(sale.member.wallet.balance));
      }
      if (
        sale?.member?.wallet?.credit_used !== undefined &&
        sale?.member?.id === member?.id
      ) {
        setMemberCreditUsed(Number(sale.member.wallet.credit_used));
      }
      if (mode === 'completed') {
        const receiptPayments = mapPaymentsForReceipt(paymentsPayload);
        const totalPaid = paymentsPayload.reduce((sum, p) => sum + p.amount, 0);
        const finalGrandTotal = Number(sale?.grand_total ?? grandTotal);

        setReceipt({
          receipt_no: sale?.receipt_no,
          sold_at: sale?.sold_at,
          member_name: member?.name ?? null,
          items: items.map((i) => ({
            name_snapshot: i.name_snapshot,
            qty: i.qty,
            unit_price: i.unit_price,
            modifiers: i.modifiers,
            note: i.note || null,
          })),
          subtotal: Number(sale?.subtotal ?? subtotal),
          discount_total: Number(sale?.discount_total ?? discountTotal),
          grand_total: finalGrandTotal,
          paid_total: Number(sale?.paid_total ?? totalPaid),
          change_total: Number(sale?.change_total ?? Math.max(0, totalPaid - finalGrandTotal)),
          payment_method_name: receiptPayments.map((p) => p.method_name).join(' + ') || 'Tunai',
          payments: receiptPayments,
        });
      }
      clearCart();
      setPayModalOpen(false);
      setPaymentRows([]);
      setErrorMsg(null);
      queryClient.invalidateQueries({ queryKey: ['pos-catalog', outletId] });
      queryClient.invalidateQueries({ queryKey: ['hold-sales', outletId] });
      queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
    },
    onError: (err: any) => {
      setErrorMsg(
        err.response
          ? err.response.data?.error ||
              err.response.data?.message ||
              'Gagal memproses transaksi.'
          : err.message || 'Gagal memproses transaksi.'
      );
    },
  });

  // Mutation: Bayar Hold Bill langsung dari modal Hold
  const payHoldMutation = useMutation({
    mutationFn: async () => {
      if (!payingHoldSale) return;
      const paymentsPayload = buildPaymentsPayload();
      const res = await api.post(`/sales/${payingHoldSale.id}/pay`, {
        payments: paymentsPayload,
      });
      return { res: res.data, paymentsPayload };
    },
    onSuccess: (result) => {
      if (!result || !payingHoldSale) return;
      const sale = result.res?.data;
      if (
        sale?.member?.wallet?.balance !== undefined &&
        sale?.member?.id === member?.id
      ) {
        setMemberWalletBalance(Number(sale.member.wallet.balance));
      }
      if (
        sale?.member?.wallet?.credit_used !== undefined &&
        sale?.member?.id === member?.id
      ) {
        setMemberCreditUsed(Number(sale.member.wallet.credit_used));
      }
      const receiptPayments = mapPaymentsForReceipt(result.paymentsPayload);
      const totalPaid = result.paymentsPayload.reduce((sum, p) => sum + p.amount, 0);
      const finalGrandTotal = Number(sale?.grand_total ?? payingHoldSale.grand_total);

      setReceipt({
        receipt_no: sale?.receipt_no ?? payingHoldSale.receipt_no ?? undefined,
        sold_at: sale?.sold_at,
        member_name: payingHoldSale.member?.name ?? null,
        items: payingHoldSale.items.map((it) => ({
          name_snapshot: it.name_snapshot,
          qty: Number(it.qty),
          unit_price: Number(it.unit_price),
          modifiers: parseModifiers(it.modifiers),
          note: it.note ?? null,
        })),
        subtotal: Number(sale?.subtotal ?? payingHoldSale.grand_total),
        discount_total: Number(sale?.discount_total ?? 0),
        grand_total: finalGrandTotal,
        paid_total: Number(sale?.paid_total ?? totalPaid),
        change_total: Number(sale?.change_total ?? Math.max(0, totalPaid - finalGrandTotal)),
        payment_method_name: receiptPayments.map((p) => p.method_name).join(' + ') || 'Tunai',
        payments: receiptPayments,
      });
      setPayingHoldSale(null);
      setPayModalOpen(false);
      setPaymentRows([]);
      queryClient.invalidateQueries({ queryKey: ['hold-sales', outletId] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog', outletId] });
      queryClient.invalidateQueries({ queryKey: ['current-shift', outletId] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.message || 'Gagal membayar hold bill.');
    },
  });

  // Mutation: Batalkan Hold Bill
  const cancelHoldMutation = useMutation({
    mutationFn: async (holdId: number) => {
      await api.post(`/sales/${holdId}/cancel-hold`, {
        void_reason: 'Dibatalkan pelanggan',
      });
    },
    onSuccess: (_, holdId) => {
      if (activeHoldId === holdId) {
        clearCart();
      }
      queryClient.invalidateQueries({ queryKey: ['hold-sales', outletId] });
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.message || 'Gagal membatalkan hold bill.');
    },
  });

  // Muat ulang Hold Bill ke keranjang untuk diedit
  const handleResumeHold = (h: HoldSale) => {
    const restoredItems: CartItem[] = h.items.map((it) => {
      const mods = parseModifiers(it.modifiers);
      const cleanNote = it.note ?? '';
      const modDelta = mods.reduce((sum, m) => sum + Number(m.price_delta || 0), 0);
      const unitPrice = Number(it.unit_price);
      return {
        cart_key: buildCartKey(it.variant_id, mods, cleanNote),
        variant_id: it.variant_id,
        unit_id: it.unit_id,
        name_snapshot: it.name_snapshot,
        sku_snapshot: it.sku_snapshot,
        unit_code: 'pcs',
        base_price: Math.max(0, unitPrice - modDelta),
        unit_price: unitPrice,
        qty: Number(it.qty),
        modifiers: mods,
        note: cleanNote,
      };
    });
    const restoredMember = h.member
      ? {
          id: h.member.id,
          name: h.member.name,
          member_no: h.member.member_no,
          discount_percent: Number(h.member.member_type?.discount_percent ?? 0),
        }
      : null;

    loadHoldSale(h.id, restoredItems, restoredMember);
    setMemberWalletBalance(Number(h.member?.wallet?.balance ?? 0));
    setMemberCreditLimit(0);
    setMemberCreditUsed(0);
    setHoldModalOpen(false);

    // Ambil saldo & plafon kasbon terbaru dari lookup member
    if (h.member?.member_no) {
      api
        .get('/members/lookup', { params: { code: h.member.member_no } })
        .then((res) => {
          const m = res.data?.data;
          if (m) {
            setMemberWalletBalance(Number(m.wallet?.balance ?? 0));
            setMemberCreditLimit(Number(m.credit_limit ?? 0));
            setMemberCreditUsed(Number(m.wallet?.credit_used ?? 0));
          }
        })
        .catch(() => {});
    }
  };

  const openPaymentModal = (holdSale: HoldSale | null = null) => {
    setErrorMsg(null);
    setPayingHoldSale(holdSale);
    setHoldPayFinance(null);

    // Bayar Hold Bill milik member: ambil saldo & plafon kasbon terbaru
    if (holdSale?.member?.member_no) {
      api
        .get('/members/lookup', { params: { code: holdSale.member.member_no } })
        .then((res) => {
          const m = res.data?.data;
          if (m) {
            setHoldPayFinance({
              balance: Number(m.wallet?.balance ?? 0),
              creditLimit: Number(m.credit_limit ?? 0),
              creditUsed: Number(m.wallet?.credit_used ?? 0),
            });
          }
        })
        .catch(() => {});
    }

    const methodsForPay = filterPaymentMethods(
      paymentMethods,
      holdSale ? holdSale.member?.id ?? null : member?.id ?? null
    );
    const defaultMethod = methodsForPay[0]?.id ?? 0;
    const total = holdSale ? Number(holdSale.grand_total) : grandTotal;
    setPaymentRows([
      {
        id: crypto.randomUUID(),
        payment_method_id: defaultMethod,
        amount: String(total),
        reference: '',
      },
    ]);
    setPayModalOpen(true);
  };

  const handleAddPaymentRow = () => {
    const usedIds = new Set(paymentRows.map((r) => r.payment_method_id));
    const nextMethod =
      availablePaymentMethods.find((m) => !usedIds.has(m.id)) ?? availablePaymentMethods[0];
    if (!nextMethod) return;

    setPaymentRows((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        payment_method_id: nextMethod.id,
        amount: paymentSummary.remaining > 0 ? String(paymentSummary.remaining) : '',
        reference: '',
      },
    ]);
  };

  const handleUpdatePaymentRow = (
    rowId: string,
    patch: Partial<Omit<PaymentRow, 'id'>>
  ) => {
    setPaymentRows((prev) =>
      prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row))
    );
  };

  const handleRemovePaymentRow = (rowId: string) => {
    setPaymentRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== rowId)));
  };

  const handleFillRemaining = (rowId: string) => {
    const otherTotal = paymentRows
      .filter((r) => r.id !== rowId)
      .reduce((sum, r) => sum + Math.max(0, Math.round(Number(r.amount) || 0)), 0);
    const needed = Math.max(0, activeTotalToPay - otherTotal);
    handleUpdatePaymentRow(rowId, { amount: String(needed) });
  };

  if (loadingShift) {
    return (
      <div className="flex items-center justify-center h-64 text-slate-400 gap-2 text-sm">
        <Loader2 className="w-5 h-5 animate-spin" />
        Memeriksa status shift...
      </div>
    );
  }

  // Jika belum buka shift
  if (!currentShift) {
    return (
      <div className="max-w-lg mx-auto mt-10 bg-white rounded-[28px] p-8 text-center shadow-[0_8px_30px_rgba(20,20,40,0.04)]">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#1c1c1e] text-[#b9aef0] flex items-center justify-center mb-4">
          <Clock className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-semibold text-[#1c1c1e]">Shift Belum Dibuka</h2>
        <p className="text-sm text-slate-400 mt-1 mb-6">
          Buka shift terlebih dahulu di halaman Shift & Kas sebelum melakukan transaksi penjualan.
        </p>
        <button
          type="button"
          onClick={() => navigate('/shift')}
          className="px-6 h-12 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium cursor-pointer"
        >
          Buka Halaman Shift & Kas
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 pb-6">
      {/* KIRI: Katalog Produk (8 cols) */}
      <div className="xl:col-span-8 flex flex-col gap-4">
        {/* Search & Hold Bill Bar */}
        <div className="bg-white rounded-[24px] p-4 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Cari produk atau scan barcode lalu Enter..."
              className="w-full h-11 pl-11 pr-4 rounded-xl bg-[#F5F6FA] text-sm text-[#1c1c1e] placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#8b7fd0]"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setOfflineQueueOpen(true)}
              className={`h-11 px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 ${
                !isOnline
                  ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                  : offlineCounts.conflict > 0 || offlineCounts.failed > 0
                  ? 'bg-rose-50 text-rose-600 hover:bg-rose-100'
                  : offlineCounts.pending > 0
                  ? 'bg-[#ede9fe] text-[#5b4bc4] hover:bg-[#e1dbfc]'
                  : 'bg-[#F5F6FA] text-emerald-700 hover:bg-slate-200/70'
              }`}
              title="Status koneksi & antrean transaksi offline"
            >
              {!isOnline ? (
                <WifiOff className="w-4 h-4" />
              ) : isSyncing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : offlineCounts.conflict > 0 ? (
                <CloudOff className="w-4 h-4" />
              ) : (
                <Wifi className="w-4 h-4" />
              )}
              <span>{!isOnline ? 'Offline' : isSyncing ? 'Sinkron...' : 'Online'}</span>
              {offlineCounts.unsynced > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#1c1c1e] text-white text-[10px]">
                  {offlineCounts.unsynced}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTodayHistoryOpen(true)}
              className="h-11 px-4 rounded-xl bg-[#F5F6FA] hover:bg-slate-200/70 text-[#1c1c1e] text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              <History className="w-4 h-4 text-[#7c6fd6]" />
              Riwayat Hari Ini
            </button>

            <button
              type="button"
              onClick={() => setHoldModalOpen(true)}
              className="h-11 px-4 rounded-xl bg-[#F5F6FA] hover:bg-slate-200/70 text-[#1c1c1e] text-sm font-medium flex items-center justify-center gap-2 cursor-pointer"
            >
              <PauseCircle className="w-4 h-4 text-[#8b7fd0]" />
              Hold Bill
              {holdSales.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#1c1c1e] text-white text-xs">
                  {holdSales.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Filter Kategori */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`px-4 py-2 rounded-full text-xs font-medium shrink-0 transition cursor-pointer ${
              selectedCategory === 'all'
                ? 'bg-[#1c1c1e] text-white'
                : 'bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            Semua Produk
          </button>
          {(catalogData?.categories ?? []).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-4 py-2 rounded-full text-xs font-medium shrink-0 transition cursor-pointer ${
                selectedCategory === cat.id
                  ? 'bg-[#1c1c1e] text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* Grid Produk */}
        {loadingCatalog ? (
          <div className="flex items-center justify-center h-48 text-slate-400 text-sm gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Memuat katalog...
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white rounded-[24px] p-12 text-center text-slate-400 text-sm">
            Produk tidak ditemukan.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {filteredProducts.map((product) => {
              const recipeOutOfStock =
                !!product.has_recipe &&
                product.available_portions !== null &&
                product.available_portions !== undefined &&
                product.available_portions <= 0;
              const bottleneck = product.bottleneck_ingredient;
              const recipeLow =
                !!product.has_recipe &&
                product.available_portions !== null &&
                product.available_portions !== undefined &&
                product.available_portions > 0 &&
                product.available_portions <= 5;
              const outOfStock =
                recipeOutOfStock ||
                (!product.has_recipe && product.track_stock && product.stock_qty <= 0);
              return (
                <button
                  key={product.variant_id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => handleSelectProduct(product)}
                  className="text-left bg-white rounded-[22px] p-4 shadow-[0_4px_20px_rgba(20,20,40,0.03)] hover:shadow-md hover:-translate-y-0.5 transition disabled:opacity-50 cursor-pointer flex flex-col justify-between min-h-[132px]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
                        {product.sku}
                        {product.modifier_groups && product.modifier_groups.length > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#ede9fe] text-[#5b4bc4] text-[9px] font-semibold">
                            Custom
                          </span>
                        )}
                      </span>
                      {product.has_recipe &&
                      product.available_portions !== null &&
                      product.available_portions !== undefined ? (
                        <span
                          title={
                            bottleneck
                              ? `Bahan penahan: ${bottleneck.name} (sisa ${Number(bottleneck.stock_qty).toLocaleString('id-ID', { maximumFractionDigits: 3 })} ${bottleneck.unit_code})`
                              : undefined
                          }
                          className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                            recipeOutOfStock
                              ? 'bg-rose-50 text-rose-600'
                              : recipeLow
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-[#ede9fe] text-[#5b4bc4]'
                          }`}
                        >
                          {recipeOutOfStock ? 'Bahan Habis' : `Porsi: ${product.available_portions}`}
                        </span>
                      ) : product.track_stock ? (
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
                            outOfStock
                              ? 'bg-rose-50 text-rose-600'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          Stok: {product.stock_qty}
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-sm font-semibold text-[#1c1c1e] mt-1.5 line-clamp-2">
                      {product.name}
                    </h3>
                    {bottleneck && (recipeOutOfStock || recipeLow) && (
                      <div
                        className={`text-[10px] mt-1 truncate ${
                          recipeOutOfStock ? 'text-rose-600 font-medium' : 'text-amber-700'
                        }`}
                      >
                        {recipeOutOfStock ? 'Habis: ' : 'Terbatas: '}
                        {bottleneck.name} ({Number(bottleneck.stock_qty).toLocaleString('id-ID', { maximumFractionDigits: 3 })} {bottleneck.unit_code})
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex items-center justify-between">
                    <span className="text-sm font-bold text-[#7c6fd6]">
                      {formatRp(product.sell_price)}
                    </span>
                    <span className="w-7 h-7 rounded-xl bg-[#F5F6FA] text-[#1c1c1e] flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* KANAN: Keranjang & Checkout (4 cols) */}
      <aside className="xl:col-span-4 bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)] flex flex-col h-fit xl:sticky xl:top-4">
        <div className="flex items-center justify-between pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-[#1c1c1e]" />
            <h2 className="text-base font-semibold text-[#1c1c1e]">Keranjang</h2>
          </div>
          {items.length > 0 && (
            <button
              type="button"
              onClick={clearCart}
              className="text-xs text-rose-500 hover:underline cursor-pointer"
            >
              Kosongkan
            </button>
          )}
        </div>

        {/* Badge Edit Hold Bill */}
        {activeHoldId && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-[#ede9fe] text-[#5b4bc4] text-xs font-medium flex items-center justify-between">
            <span>Mengedit Hold #{activeHoldId}</span>
            <button
              type="button"
              onClick={clearCart}
              className="underline hover:text-[#1c1c1e] cursor-pointer"
            >
              Batal Edit
            </button>
          </div>
        )}

        {/* Input Member */}
        <div className="py-3 border-b border-slate-100">
          {member ? (
            <div className="bg-[#F5F6FA] px-3 py-2.5 rounded-xl text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-[#1c1c1e] font-medium">
                  <UserCheck className="w-4 h-4 text-emerald-600" />
                  <span>
                    {member.name}
                    {discountPercent > 0 && ` (Diskon ${discountPercent}%)`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMember(null);
                    setMemberWalletBalance(0);
                    setMemberCreditLimit(0);
                    setMemberCreditUsed(0);
                  }}
                  className="text-slate-400 hover:text-rose-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-200/70">
                <span className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Wallet className="w-3 h-3 text-emerald-600" />
                  Saldo: <b className="text-emerald-700">{formatRp(memberWalletBalance)}</b>
                </span>
                <button
                  type="button"
                  onClick={() => setPosWalletModalOpen(true)}
                  className="text-[11px] font-semibold text-[#7c6fd6] hover:underline cursor-pointer"
                >
                  + Top-Up
                </button>
              </div>
              <div className="flex items-center justify-between pt-1 border-t border-slate-200/70">
                <span className="text-[11px] text-slate-500">
                  Sisa Kasbon:{' '}
                  <b className={memberCreditAvailable > 0 ? 'text-amber-700' : 'text-slate-500'}>
                    {formatRp(memberCreditAvailable)}
                  </b>
                </span>
                <span className="text-[10px] text-slate-400">
                  Limit {formatRp(memberCreditLimit)}
                </span>
              </div>
            </div>
          ) : (
            <form onSubmit={handleLookupMember} className="flex gap-2">
              <input
                type="text"
                value={memberCode}
                onChange={(e) => setMemberCode(e.target.value)}
                placeholder="Kode / kartu member (opsional)"
                className="flex-1 h-9 px-3 rounded-xl bg-[#F5F6FA] text-xs focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
              />
              <button
                type="submit"
                className="px-3 h-9 rounded-xl bg-[#1c1c1e] text-white text-xs font-medium cursor-pointer"
              >
                Cek
              </button>
            </form>
          )}
        </div>

        {errorMsg && (
          <div className="mt-3 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {errorMsg}
          </div>
        )}

        {/* Daftar Item Keranjang */}
        <div className="py-4 space-y-3 max-h-[340px] overflow-y-auto">
          {items.length === 0 ? (
            <p className="text-center text-xs text-slate-400 py-10">
              Belum ada produk dipilih. Klik produk di sebelah kiri.
            </p>
          ) : (
            items.map((item) => {
              const catalogRef = (catalogData?.items ?? []).find(
                (p) => p.variant_id === item.variant_id
              );
              const canEditMod = !!(catalogRef?.modifier_groups && catalogRef.modifier_groups.length > 0);

              return (
                <div key={item.cart_key} className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-[#1c1c1e] truncate">
                      {item.name_snapshot}
                    </div>
                    {item.modifiers && item.modifiers.length > 0 && (
                      <div className="text-[11px] text-[#5b4bc4] leading-snug mt-0.5">
                        {item.modifiers.map((m) => m.option_name).join(', ')}
                      </div>
                    )}
                    {item.note && (
                      <div className="text-[10px] italic text-slate-400 truncate">
                        Catatan: {item.note}
                      </div>
                    )}
                    <div className="text-xs text-slate-400 flex items-center gap-2 mt-0.5">
                      <span>
                        {formatRp(item.unit_price)} / {item.unit_code}
                      </span>
                      {canEditMod && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCartItem(item);
                            setModifierProduct(catalogRef!);
                          }}
                          className="text-[#7c6fd6] hover:underline inline-flex items-center gap-0.5 text-[10px] font-semibold cursor-pointer"
                        >
                          <Pencil className="w-2.5 h-2.5" /> Ubah
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => updateQty(item.cart_key, -1)}
                      className="w-7 h-7 rounded-lg bg-[#F5F6FA] flex items-center justify-center text-slate-600 hover:bg-slate-200 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-6 text-center text-xs font-semibold">{item.qty}</span>
                    <button
                      type="button"
                      onClick={() => updateQty(item.cart_key, 1)}
                      className="w-7 h-7 rounded-lg bg-[#F5F6FA] flex items-center justify-center text-slate-600 hover:bg-slate-200 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItem(item.cart_key)}
                      className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-500 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Ringkasan & Tombol Aksi */}
        <div className="pt-4 border-t border-slate-100 space-y-2 text-sm">
          <div className="flex justify-between text-slate-500">
            <span>Subtotal</span>
            <span>{formatRp(subtotal)}</span>
          </div>
          {discountTotal > 0 && (
            <div className="flex justify-between text-emerald-600">
              <span>Diskon Member</span>
              <span>-{formatRp(discountTotal)}</span>
            </div>
          )}
          <div className="flex justify-between text-base font-bold text-[#1c1c1e] pt-1">
            <span>Total</span>
            <span>{formatRp(grandTotal)}</span>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-3">
            <button
              type="button"
              disabled={items.length === 0 || checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate('hold')}
              className="h-12 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {activeHoldId ? 'Simpan Hold' : 'Hold'}
            </button>
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => openPaymentModal(null)}
              className="col-span-2 h-12 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              <CreditCard className="w-4 h-4" />
              Bayar
            </button>
          </div>
        </div>
      </aside>

      {/* MODAL PEMBAYARAN (TUNGGAL & SPLIT PAYMENT) */}
      {payModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-[28px] w-full max-w-md p-6 shadow-xl my-8">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-semibold text-[#1c1c1e]">
                  {payingHoldSale ? `Bayar Hold #${payingHoldSale.id}` : 'Pembayaran'}
                </h3>
                {paymentRows.length > 1 && (
                  <p className="text-[11px] text-[#7c6fd6] font-medium">
                    Mode Split Payment ({paymentRows.length} metode)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPayModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#1c1c1e] text-white rounded-2xl p-4 mb-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-400">Total Tagihan</div>
                <div className="text-2xl font-bold mt-0.5">{formatRp(activeTotalToPay)}</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-400">Total Diinput</div>
                <div className="text-sm font-semibold text-[#b9aef0] mt-0.5">
                  {formatRp(paymentSummary.totalPaid)}
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="mb-3 p-3 rounded-xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {errorMsg}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-3 max-h-[300px] overflow-y-auto pr-1">
                {paymentRows.map((row, idx) => {
                  const activeMethod = paymentMethods.find(
                    (m) => m.id === row.payment_method_id
                  );
                  const isNonCash = activeMethod && activeMethod.type !== 'cash';
                  const isSplit = paymentRows.length > 1;

                  return (
                    <div
                      key={row.id}
                      className={
                        isSplit
                          ? 'p-3.5 rounded-2xl bg-[#F5F6FA] space-y-2.5'
                          : 'space-y-3'
                      }
                    >
                      {isSplit ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500">
                            Pembayaran #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemovePaymentRow(row.id)}
                            className="text-rose-500 hover:text-rose-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> Hapus
                          </button>
                        </div>
                      ) : (
                        <label className="block text-xs font-medium text-slate-500">
                          Metode Pembayaran
                        </label>
                      )}

                      {isSplit ? (
                        <select
                          value={row.payment_method_id}
                          onChange={(e) =>
                            handleUpdatePaymentRow(row.id, {
                              payment_method_id: Number(e.target.value),
                            })
                          }
                          className="w-full h-10 px-3 rounded-xl bg-white text-xs font-semibold text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0]"
                        >
                          {availablePaymentMethods.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {availablePaymentMethods.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() =>
                                handleUpdatePaymentRow(row.id, {
                                  payment_method_id: m.id,
                                  reference: m.type === 'cash' ? '' : row.reference,
                                })
                              }
                              className={`h-10 px-3 rounded-xl text-xs font-medium transition cursor-pointer ${
                                row.payment_method_id === m.id
                                  ? 'bg-[#8b7fd0] text-white'
                                  : 'bg-[#F5F6FA] text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {m.name}
                            </button>
                          ))}
                        </div>
                      )}

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-xs font-medium text-slate-500">
                            Nominal (Rp)
                          </label>
                          <button
                            type="button"
                            onClick={() => handleFillRemaining(row.id)}
                            className="text-[11px] font-semibold text-[#7c6fd6] hover:underline cursor-pointer"
                          >
                            {isSplit ? 'Isi Sisa Tagihan' : 'Uang Pas'}
                          </button>
                        </div>
                        <input
                          type="number"
                          min={0}
                          value={row.amount}
                          onChange={(e) =>
                            handleUpdatePaymentRow(row.id, { amount: e.target.value })
                          }
                          placeholder="0"
                          className={`w-full h-11 px-4 rounded-xl text-base font-semibold text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0] ${
                            isSplit ? 'bg-white' : 'bg-[#F5F6FA]'
                          }`}
                        />
                      </div>

                      {isNonCash && (
                        <input
                          type="text"
                          value={row.reference}
                          onChange={(e) =>
                            handleUpdatePaymentRow(row.id, { reference: e.target.value })
                          }
                          placeholder={`No. referensi ${activeMethod.name} (opsional)`}
                          className={`w-full h-9 px-3 rounded-xl text-xs text-[#1c1c1e] focus:outline-none focus:ring-2 focus:ring-[#8b7fd0] ${
                            isSplit ? 'bg-white' : 'bg-[#F5F6FA]'
                          }`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Tombol Tambah Metode Bayar (Split Payment) */}
              {availablePaymentMethods.length > 1 && (
                <button
                  type="button"
                  onClick={handleAddPaymentRow}
                  className="w-full h-10 rounded-xl border border-dashed border-[#8b7fd0] text-[#7c6fd6] hover:bg-[#f6f4ff] text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {paymentRows.length > 1
                    ? 'Tambah Metode Bayar Lain'
                    : 'Split Pembayaran (Gabung Metode)'}
                </button>
              )}

              {/* Indikator Status: Non-Tunai Berlebih / Kurang Bayar / Kembalian */}
              {paymentSummary.walletExceeds && (
                <div className="flex items-center gap-2 bg-rose-50 text-rose-600 px-4 py-3 rounded-xl text-xs font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Saldo member tidak mencukupi (tersedia: {formatRp(walletLimit ?? 0)}).
                  </span>
                </div>
              )}
              {paymentSummary.creditExceeds && (
                <div className="flex items-center gap-2 bg-rose-50 text-rose-600 px-4 py-3 rounded-xl text-xs font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Sisa plafon kasbon tidak mencukupi (tersedia: {formatRp(creditAvailable ?? 0)}).
                  </span>
                </div>
              )}
              {paymentSummary.nonCashExceeds ? (
                <div className="flex items-center gap-2 bg-rose-50 text-rose-600 px-4 py-3 rounded-xl text-xs font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    Total non-tunai ({formatRp(paymentSummary.nonCashTotal)}) tidak boleh
                    melebihi tagihan ({formatRp(activeTotalToPay)}).
                  </span>
                </div>
              ) : paymentSummary.remaining > 0 ? (
                <div className="flex justify-between items-center bg-amber-50 text-amber-800 px-4 py-3 rounded-xl text-sm">
                  <span>Kurang Bayar</span>
                  <span className="font-bold">{formatRp(paymentSummary.remaining)}</span>
                </div>
              ) : (
                <div className="flex justify-between items-center bg-emerald-50 text-emerald-700 px-4 py-3 rounded-xl text-sm">
                  <span>Kembalian</span>
                  <span className="font-bold">{formatRp(paymentSummary.change)}</span>
                </div>
              )}

              <button
                type="button"
                disabled={
                  !paymentSummary.canSubmit ||
                  checkoutMutation.isPending ||
                  payHoldMutation.isPending
                }
                onClick={() =>
                  payingHoldSale ? payHoldMutation.mutate() : checkoutMutation.mutate('completed')
                }
                className="w-full h-12 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {(checkoutMutation.isPending || payHoldMutation.isPending) && (
                  <Loader2 className="w-4 h-4 animate-spin" />
                )}
                Konfirmasi & Cetak Struk
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DAFTAR HOLD BILL */}
      {holdModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-[28px] w-full max-w-md p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[#1c1c1e]">Daftar Hold Bill</h3>
              <button
                type="button"
                onClick={() => setHoldModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {holdSales.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-8">
                Tidak ada transaksi yang ditahan.
              </p>
            ) : (
              <div className="space-y-3 max-h-80 overflow-y-auto">
                {holdSales.map((h) => (
                  <div
                    key={h.id}
                    className="p-4 rounded-2xl bg-[#F5F6FA] flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#1c1c1e]">
                        Hold #{h.id} ({h.items.length} item)
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Total: {formatRp(h.grand_total)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleResumeHold(h)}
                        className="px-3 h-9 rounded-xl bg-white hover:bg-slate-200 text-[#1c1c1e] text-xs font-medium cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHoldModalOpen(false);
                          openPaymentModal(h);
                        }}
                        className="px-3 h-9 rounded-xl bg-[#1c1c1e] text-white text-xs font-medium cursor-pointer"
                      >
                        Bayar
                      </button>
                      <button
                        type="button"
                        disabled={cancelHoldMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`Batalkan Hold #${h.id}?`)) {
                            cancelHoldMutation.mutate(h.id);
                          }
                        }}
                        className="w-9 h-9 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center cursor-pointer"
                        title="Batalkan Hold Bill"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL RIWAYAT HARI INI (CETAK ULANG, VOID, RETUR) */}
      {todayHistoryOpen && (
        <TodayHistoryModal
          outletId={outletId}
          paymentMethods={paymentMethods}
          onClose={() => setTodayHistoryOpen(false)}
          onReprint={(reprintReceipt) => {
            setTodayHistoryOpen(false);
            setReceipt(reprintReceipt);
          }}
        />
      )}

      {/* MODAL STRUK */}
      {receipt && (
        <ReceiptModal
          receipt={receipt}
          outlet={catalogData?.outlet}
          onClose={() => setReceipt(null)}
        />
      )}

      {/* MODAL TOP-UP CEPAT SALDO MEMBER */}
      {posWalletModalOpen && member && (
        <MemberWalletModal
          member={{
            id: member.id,
            name: member.name,
            member_no: member.member_no,
            balance: memberWalletBalance,
          }}
          outletId={outletId}
          onSuccessTopup={(newBal) => setMemberWalletBalance(newBal)}
          onClose={() => setPosWalletModalOpen(false)}
        />
      )}

      {/* MODAL PILIH MODIFIER MENU */}
      {modifierProduct && (
        <ModifierPickerModal
          product={modifierProduct}
          mode={editingCartItem ? 'edit' : 'add'}
          initialModifiers={editingCartItem?.modifiers}
          initialNote={editingCartItem?.note}
          initialQty={editingCartItem?.qty ?? 1}
          onConfirm={(mods, itemNote, qty) => {
            if (editingCartItem) {
              updateItemCustomization(editingCartItem.cart_key, mods, itemNote, qty);
            } else {
              addItem(modifierProduct, mods, itemNote, qty);
            }
            setModifierProduct(null);
            setEditingCartItem(null);
          }}
          onClose={() => {
            setModifierProduct(null);
            setEditingCartItem(null);
          }}
        />
      )}

      {/* MODAL ANTREAN TRANSAKSI OFFLINE */}
      {offlineQueueOpen && (
        <OfflineQueueModal
          isOnline={isOnline}
          isSyncing={isSyncing}
          currentShiftId={currentShift?.shift?.id ?? null}
          onSync={triggerSync}
          onReprint={(reprintReceipt) => {
            setOfflineQueueOpen(false);
            setReceipt(reprintReceipt);
          }}
          onClose={() => setOfflineQueueOpen(false)}
        />
      )}
    </div>
  );
}