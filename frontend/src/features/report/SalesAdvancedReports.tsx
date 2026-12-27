import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  Loader2,
  Percent,
  RotateCcw,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../lib/api';

interface Props {
  tab: 'gross_profit' | 'discounts' | 'returns';
  outletId: number;
  startDate: string;
  endDate: string;
}

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

function exportSheet(
  filenameBase: string,
  format: 'xlsx' | 'csv',
  sheetName: string,
  rows: Record<string, string | number>[]
) {
  const ws = XLSX.utils.json_to_sheet(rows);
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filenameBase}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } else {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, `${filenameBase}.xlsx`);
  }
}

export function SalesAdvancedReports({ tab, outletId, startDate, endDate }: Props) {
  const [gpView, setGpView] = useState<'product' | 'daily'>('product');
  const queryParams = { outlet_id: outletId, start_date: startDate, end_date: endDate };
  const suffix = `${startDate}_sd_${endDate}`;

  const { data: gpData, isLoading: loadingGp } = useQuery<any>({
    queryKey: ['report-adv-gross-profit', queryParams],
    enabled: tab === 'gross_profit',
    queryFn: async () => (await api.get('/reports/sales/gross-profit', { params: queryParams })).data?.data,
  });

  const { data: discData, isLoading: loadingDisc } = useQuery<any>({
    queryKey: ['report-adv-discounts', queryParams],
    enabled: tab === 'discounts',
    queryFn: async () => (await api.get('/reports/sales/discounts', { params: queryParams })).data?.data,
  });

  const { data: retData, isLoading: loadingRet } = useQuery<any>({
    queryKey: ['report-adv-returns', queryParams],
    enabled: tab === 'returns',
    queryFn: async () => (await api.get('/reports/sales/returns', { params: queryParams })).data?.data,
  });

  // --- TAB LABA KOTOR ---
  if (tab === 'gross_profit') {
    if (loadingGp) {
      return (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Menghitung laporan laba kotor...
        </div>
      );
    }

    const s = gpData?.summary ?? {};
    const daily = (gpData?.daily_breakdown ?? []) as any[];
    const products = (gpData?.by_product ?? []) as any[];

    const handleExport = (format: 'xlsx' | 'csv') => {
      if (gpView === 'daily') {
        exportSheet(
          `laba_kotor_harian_${suffix}`,
          format,
          'Laba Kotor Harian',
          daily.map((d) => ({
            Tanggal: d.date,
            Transaksi: d.transactions_count,
            'Penjualan Kotor': d.gross_sales,
            Diskon: d.discount_total,
            Retur: d.returns_total,
            'Penjualan Bersih': d.net_sales,
            'HPP Terjual': d.gross_cogs,
            'HPP Retur Restock': d.restocked_cogs,
            'HPP Bersih': d.net_cogs,
            'Laba Kotor': d.gross_profit,
            'Margin (%)': d.gross_margin_pct,
          }))
        );
      } else {
        exportSheet(
          `laba_kotor_produk_${suffix}`,
          format,
          'Laba Kotor Produk',
          products.map((p) => ({
            SKU: p.sku,
            Produk: p.product_name,
            'Qty Terjual': p.qty_sold,
            'Qty Retur': p.qty_returned,
            'Penjualan Baris': p.gross_revenue,
            'Diskon Item': p.item_discount,
            'Retur (Rp)': p.return_amount,
            'Pendapatan Bersih*': p.net_revenue,
            'HPP Bersih': p.net_cogs,
            'Laba Kotor*': p.gross_profit,
            'Margin (%)*': p.gross_margin_pct,
            'Item Tanpa HPP': p.missing_cost_count,
          }))
        );
      }
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setGpView('product')}
              className={`px-3 h-8 rounded-lg font-semibold cursor-pointer ${
                gpView === 'product' ? 'bg-[#7c6fd6] text-white' : 'bg-[#F5F6FA] text-slate-600'
              }`}
            >
              Per Produk
            </button>
            <button
              type="button"
              onClick={() => setGpView('daily')}
              className={`px-3 h-8 rounded-lg font-semibold cursor-pointer ${
                gpView === 'daily' ? 'bg-[#7c6fd6] text-white' : 'bg-[#F5F6FA] text-slate-600'
              }`}
            >
              Tren Harian
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="h-8 px-3 rounded-lg bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> .XLSX
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="h-8 px-3 rounded-lg bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> .CSV
            </button>
          </div>
        </div>

        {/* Kartu Rekonsiliasi Laba Kotor */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-[#F5F6FA]">
            <div className="text-[11px] text-slate-500">Penjualan Kotor</div>
            <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">{formatRp(Number(s.gross_sales ?? 0))}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Diskon: -{formatRp(Number(s.discount_total ?? 0))} · Retur: -{formatRp(Number(s.returns_total ?? 0))}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[#F5F6FA]">
            <div className="text-[11px] text-slate-500">Penjualan Bersih (Net Sales)</div>
            <div className="text-lg font-bold text-[#7c6fd6] mt-0.5">{formatRp(Number(s.net_sales ?? 0))}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {Number(s.transactions_count ?? 0)} transaksi selesai
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[#F5F6FA]">
            <div className="text-[11px] text-slate-500">HPP Bersih (COGS)</div>
            <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">{formatRp(Number(s.net_cogs ?? 0))}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Retur restock: -{formatRp(Number(s.restocked_cogs ?? 0))}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-emerald-50">
            <div className="text-[11px] text-emerald-700 flex items-center gap-1">
              <TrendingUp className="w-3.5 h-3.5" /> Laba Kotor & Margin
            </div>
            <div className="text-lg font-bold text-emerald-800 mt-0.5">
              {formatRp(Number(s.gross_profit ?? 0))}
            </div>
            <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
              Margin {Number(s.gross_margin_pct ?? 0).toFixed(2)}%
            </div>
          </div>
        </div>

        {(Number(s.missing_cost_items_count ?? 0) > 0 || Number(s.non_restocked_cogs ?? 0) > 0) && (
          <div className="p-3 rounded-xl bg-amber-50 text-amber-800 text-[11px] flex flex-wrap items-center gap-x-4 gap-y-1">
            {Number(s.missing_cost_items_count ?? 0) > 0 && (
              <span className="flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {s.missing_cost_items_count} baris penjualan ({s.missing_cost_qty} qty) tercatat tanpa HPP (cost snapshot Rp 0).
              </span>
            )}
            {Number(s.non_restocked_cogs ?? 0) > 0 && (
              <span>
                Beban HPP retur non-restock (tetap dibebankan): <b>{formatRp(Number(s.non_restocked_cogs))}</b>.
              </span>
            )}
          </div>
        )}

        {gpView === 'daily' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="py-2.5 px-3">Tanggal</th>
                  <th className="py-2.5 px-3 text-right">Penjualan Bersih</th>
                  <th className="py-2.5 px-3 text-right">HPP Terjual</th>
                  <th className="py-2.5 px-3 text-right">HPP Restock</th>
                  <th className="py-2.5 px-3 text-right">HPP Bersih</th>
                  <th className="py-2.5 px-3 text-right">Laba Kotor</th>
                  <th className="py-2.5 px-3 text-right">Margin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {daily.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-400">Belum ada data pada periode ini.</td>
                  </tr>
                ) : (
                  daily.map((d) => (
                    <tr key={d.date} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-3 px-3 font-semibold text-[#1c1c1e]">{d.date}</td>
                      <td className="py-3 px-3 text-right font-medium text-[#7c6fd6]">{formatRp(d.net_sales)}</td>
                      <td className="py-3 px-3 text-right text-slate-500">{formatRp(d.gross_cogs)}</td>
                      <td className="py-3 px-3 text-right text-emerald-700">-{formatRp(d.restocked_cogs)}</td>
                      <td className="py-3 px-3 text-right text-slate-700">{formatRp(d.net_cogs)}</td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-700">{formatRp(d.gross_profit)}</td>
                      <td className="py-3 px-3 text-right text-slate-600">{Number(d.gross_margin_pct).toFixed(1)}%</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="py-2.5 px-3">Produk / SKU</th>
                    <th className="py-2.5 px-3 text-right">Qty (Retur)</th>
                    <th className="py-2.5 px-3 text-right">Pendapatan Bersih*</th>
                    <th className="py-2.5 px-3 text-right">HPP Bersih</th>
                    <th className="py-2.5 px-3 text-right">Laba Kotor*</th>
                    <th className="py-2.5 px-3 text-right">Margin*</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {products.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">Belum ada data produk pada periode ini.</td>
                    </tr>
                  ) : (
                    products.map((p) => (
                      <tr key={p.variant_id} className="hover:bg-[#F5F6FA]/60">
                        <td className="py-3 px-3">
                          <div className="font-semibold text-[#1c1c1e] flex items-center gap-1.5">
                            <span>{p.product_name}</span>
                            {p.missing_cost_count > 0 && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[9px] font-semibold"
                                title="Ada item terjual tanpa cost snapshot (HPP Rp 0)"
                              >
                                HPP 0
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">{p.sku}</div>
                        </td>
                        <td className="py-3 px-3 text-right whitespace-nowrap">
                          <span className="font-semibold text-[#1c1c1e]">{p.qty_sold}</span>
                          {p.qty_returned > 0 && (
                            <span className="text-[10px] text-rose-500 ml-1">(-{p.qty_returned})</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right text-[#7c6fd6] font-medium whitespace-nowrap">
                          {formatRp(p.net_revenue)}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600 whitespace-nowrap">
                          {formatRp(p.net_cogs)}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                          {formatRp(p.gross_profit)}
                        </td>
                        <td className="py-3 px-3 text-right text-slate-600 whitespace-nowrap">
                          {Number(p.gross_margin_pct).toFixed(1)}%
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-400">
              *Angka per produk belum mengurangi diskon tingkat transaksi/member ({formatRp(Number(s.discount_total ?? 0))}), yang sudah diperhitungkan pada kartu ringkasan dan tab Tren Harian.
            </p>
          </div>
        )}
      </div>
    );
  }

  // --- TAB DISKON ---
  if (tab === 'discounts') {
    if (loadingDisc) {
      return (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Memuat laporan diskon...
        </div>
      );
    }

    const s = discData?.summary ?? {};
    const bySource = (discData?.by_source ?? []) as any[];
    const txs = (discData?.transactions ?? []) as any[];

    const handleExport = (format: 'xlsx' | 'csv') => {
      exportSheet(
        `laporan_diskon_${suffix}`,
        format,
        'Diskon',
        txs.map((t) => ({
          'No. Struk': t.receipt_no,
          Waktu: new Date(t.sold_at).toLocaleString('id-ID'),
          Kasir: t.cashier_name,
          Member: t.member_name ?? 'Umum',
          Sumber: (t.sources ?? []).join('; '),
          Subtotal: t.subtotal,
          'Diskon Transaksi': t.header_discount,
          'Diskon Item': t.item_discount,
          'Total Diskon': t.total_discount,
          'Grand Total': t.grand_total,
        }))
      );
    };

    return (
      <div className="space-y-4">
        <div className="flex justify-end gap-1.5">
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="h-8 px-3 rounded-lg bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> .XLSX
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="h-8 px-3 rounded-lg bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> .CSV
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-rose-50">
            <div className="text-[11px] text-rose-600 flex items-center gap-1">
              <Percent className="w-3.5 h-3.5" /> Total Potongan Diskon
            </div>
            <div className="text-lg font-bold text-rose-700 mt-0.5">
              {formatRp(Number(s.combined_discount_total ?? 0))}
            </div>
            <div className="text-[10px] text-rose-600 mt-0.5">
              Header: {formatRp(Number(s.header_discount_total ?? 0))} · Item: {formatRp(Number(s.item_discount_total ?? 0))}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[#F5F6FA]">
            <div className="text-[11px] text-slate-500">Rasio Diskon vs Omzet Kotor</div>
            <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">
              {Number(s.discount_rate_pct ?? 0).toFixed(2)}%
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Dari {formatRp(Number(s.gross_sales ?? 0))}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[#F5F6FA]">
            <div className="text-[11px] text-slate-500">Transaksi Berdiskon</div>
            <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">
              {Number(s.discounted_sales_count ?? 0)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Dari total {Number(s.total_sales_count ?? 0)} transaksi
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[#F5F6FA]">
            <div className="text-[11px] text-slate-500">Rata-rata Diskon / Transaksi</div>
            <div className="text-lg font-bold text-[#7c6fd6] mt-0.5">
              {formatRp(Number(s.avg_discount_per_tx ?? 0))}
            </div>
          </div>
        </div>

        {/* Ringkasan per Sumber Diskon */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 border border-slate-100 rounded-2xl p-4 space-y-2.5">
            <h3 className="text-xs font-semibold text-[#1c1c1e]">Komposisi Sumber Diskon</h3>
            {bySource.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">Tidak ada diskon pada periode ini.</div>
            ) : (
              bySource.map((src) => (
                <div key={src.source_key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#1c1c1e] truncate">{src.label}</span>
                    <span className="font-bold text-rose-600 whitespace-nowrap ml-2">
                      {formatRp(src.total_amount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>{src.count} kali</span>
                    <span>{Number(src.share_pct).toFixed(1)}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-rose-400"
                      style={{ width: `${Math.min(100, Number(src.share_pct))}%` }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="lg:col-span-8 overflow-x-auto border border-slate-100 rounded-2xl">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#F5F6FA]">
                <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-3">Struk & Waktu</th>
                  <th className="py-2.5 px-3">Kasir / Member</th>
                  <th className="py-2.5 px-3">Sumber</th>
                  <th className="py-2.5 px-3 text-right">Subtotal</th>
                  <th className="py-2.5 px-3 text-right">Diskon</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {txs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-400">
                      Belum ada transaksi berdiskon pada periode ini.
                    </td>
                  </tr>
                ) : (
                  txs.map((t) => (
                    <tr key={t.sale_id} className="hover:bg-[#F5F6FA]/60">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-[#1c1c1e]">{t.receipt_no}</div>
                        <div className="text-[10px] text-slate-400">
                          {new Date(t.sold_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-[#1c1c1e]">{t.cashier_name}</div>
                        <div className="text-[10px] text-slate-400">{t.member_name ?? 'Umum'}</div>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-slate-600">
                        {(t.sources ?? []).join(', ') || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-500 whitespace-nowrap">
                        {formatRp(t.subtotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-rose-600 whitespace-nowrap">
                        -{formatRp(t.total_discount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // --- TAB RETUR ---
  if (loadingRet) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" /> Memuat laporan retur...
      </div>
    );
  }

  const s = retData?.summary ?? {};
  const byMethod = (retData?.by_refund_method ?? []) as any[];
  const byReason = (retData?.by_reason ?? []) as any[];
  const records = (retData?.records ?? []) as any[];

  const handleExportReturns = (format: 'xlsx' | 'csv') => {
    exportSheet(
      `laporan_retur_${suffix}`,
      format,
      'Retur Penjualan',
      records.map((r) => ({
        'No. Retur': r.return_no,
        'No. Struk': r.receipt_no,
        Waktu: new Date(r.created_at).toLocaleString('id-ID'),
        Alasan: r.reason,
        'Metode Refund': r.refund_method_name,
        'Total Refund': r.refund_total,
        Kasir: r.processor_name,
        Otorisasi: r.approver_name ?? '-',
        Item: (r.items ?? []).map((it: any) => `${it.name} (${it.qty} ${it.restock ? 'restock' : 'non-restock'})`).join('; '),
      }))
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={() => handleExportReturns('xlsx')}
          className="h-8 px-3 rounded-lg bg-[#7c6fd6]/10 hover:bg-[#7c6fd6]/20 text-[#7c6fd6] text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" /> .XLSX
        </button>
        <button
          type="button"
          onClick={() => handleExportReturns('csv')}
          className="h-8 px-3 rounded-lg bg-[#F5F6FA] hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> .CSV
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-amber-50">
          <div className="text-[11px] text-amber-700 flex items-center gap-1">
            <RotateCcw className="w-3.5 h-3.5" /> Total Nilai Refund
          </div>
          <div className="text-lg font-bold text-amber-800 mt-0.5">
            {formatRp(Number(s.total_refund ?? 0))}
          </div>
          <div className="text-[10px] text-amber-700 mt-0.5">
            {Number(s.returns_count ?? 0)} dokumen retur · {Number(s.return_rate_pct ?? 0).toFixed(2)}% dari omzet kotor
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[#F5F6FA]">
          <div className="text-[11px] text-slate-500">Total Qty Diretur</div>
          <div className="text-lg font-bold text-[#1c1c1e] mt-0.5">
            {Number(s.total_qty_returned ?? 0)}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">
            Restock: {Number(s.restock_qty ?? 0)} · Non-restock: {Number(s.non_restock_qty ?? 0)}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-emerald-50">
          <div className="text-[11px] text-emerald-700">Kembali ke Stok (Restock)</div>
          <div className="text-lg font-bold text-emerald-800 mt-0.5">
            {formatRp(Number(s.restock_amount ?? 0))}
          </div>
          <div className="text-[10px] text-emerald-700 mt-0.5">
            HPP dibalik: {formatRp(Number(s.restock_cogs_reversed ?? 0))}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-rose-50">
          <div className="text-[11px] text-rose-600">Non-Restock (Rusak/Buang)</div>
          <div className="text-lg font-bold text-rose-700 mt-0.5">
            {formatRp(Number(s.non_restock_amount ?? 0))}
          </div>
          <div className="text-[10px] text-rose-600 mt-0.5">
            HPP tertahan: {formatRp(Number(s.non_restock_cogs_loss ?? 0))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="border border-slate-100 rounded-2xl p-4 space-y-2">
          <h3 className="text-xs font-semibold text-[#1c1c1e]">Per Metode Refund</h3>
          {byMethod.length === 0 ? (
            <div className="text-xs text-slate-400 py-3">Belum ada data.</div>
          ) : (
            byMethod.map((m) => (
              <div key={m.payment_method_id} className="flex items-center justify-between text-xs py-1">
                <span className="text-slate-700">{m.name} ({m.returns_count}x)</span>
                <span className="font-bold text-[#1c1c1e]">{formatRp(m.total_refund)}</span>
              </div>
            ))
          )}
        </div>
        <div className="border border-slate-100 rounded-2xl p-4 space-y-2">
          <h3 className="text-xs font-semibold text-[#1c1c1e]">Alasan Retur Terbanyak</h3>
          {byReason.length === 0 ? (
            <div className="text-xs text-slate-400 py-3">Belum ada data.</div>
          ) : (
            byReason.slice(0, 6).map((rs, idx) => (
              <div key={idx} className="flex items-center justify-between text-xs py-1">
                <span className="text-slate-700 truncate pr-2">{rs.reason} ({rs.returns_count}x)</span>
                <span className="font-bold text-amber-700 shrink-0">{formatRp(rs.total_refund)}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="overflow-x-auto border border-slate-100 rounded-2xl">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-[#F5F6FA]">
            <tr className="text-[10px] uppercase tracking-wider text-slate-500">
              <th className="py-2.5 px-3">No. Retur & Struk</th>
              <th className="py-2.5 px-3">Item</th>
              <th className="py-2.5 px-3">Alasan & Otorisasi</th>
              <th className="py-2.5 px-3">Metode Refund</th>
              <th className="py-2.5 px-3 text-right">Total Refund</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {records.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-10 text-center text-slate-400">
                  Belum ada retur pada periode ini.
                </td>
              </tr>
            ) : (
              records.map((r) => (
                <tr key={r.id} className="align-top hover:bg-[#F5F6FA]/60">
                  <td className="py-3 px-3 whitespace-nowrap">
                    <div className="font-mono font-semibold text-[#1c1c1e]">{r.return_no}</div>
                    <div className="text-[10px] text-slate-400">Struk: {r.receipt_no}</div>
                    <div className="text-[10px] text-slate-400">
                      {new Date(r.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                    </div>
                  </td>
                  <td className="py-3 px-3 space-y-1">
                    {(r.items ?? []).map((it: any, i: number) => (
                      <div key={i} className="flex items-center gap-1.5">
                        <span className="font-medium text-[#1c1c1e]">{it.name} ({it.qty})</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                            it.restock ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'
                          }`}
                        >
                          {it.restock ? 'Restock' : 'Rusak'}
                        </span>
                      </div>
                    ))}
                  </td>
                  <td className="py-3 px-3">
                    <div className="text-slate-700">{r.reason}</div>
                    <div className="text-[10px] text-slate-400">
                      Kasir: {r.processor_name}
                      {r.approver_name ? ` · ACC: ${r.approver_name}` : ''}
                    </div>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap text-slate-600">{r.refund_method_name}</td>
                  <td className="py-3 px-3 text-right font-bold text-amber-700 whitespace-nowrap">
                    {formatRp(r.refund_total)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}