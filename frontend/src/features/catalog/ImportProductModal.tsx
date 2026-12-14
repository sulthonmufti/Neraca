import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';

interface ParsedImportRow {
  row_number: number;
  product_name: string;
  category_name: string;
  kind: string;
  variant_name: string;
  sku: string;
  barcode: string;
  unit_code: string;
  cost_price: number;
  sell_price: number;
  track_stock: boolean;
  initial_stock: number;
  reorder_point: number;
  description: string;
  client_error?: string;
}

interface ImportResult {
  total_rows: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: {
    row_number: number;
    sku: string;
    product_name: string;
    message: string;
  }[];
}

interface Props {
  outletId: number;
  onClose: () => void;
}

const TEMPLATE_HEADERS = [
  'nama_produk',
  'kategori',
  'jenis',
  'nama_varian',
  'sku',
  'barcode',
  'satuan',
  'harga_modal',
  'harga_jual',
  'lacak_stok',
  'stok_awal',
  'batas_min_stok',
  'deskripsi',
];

const TEMPLATE_SAMPLE_ROWS = [
  [
    'Teh Botol Sosro 350ml',
    'Minuman Dingin',
    'goods',
    'Default',
    'MIN-TBS-350',
    '8996006856011',
    'btl',
    3200,
    5000,
    'ya',
    48,
    12,
    'Minuman teh siap minum',
  ],
  [
    'Es Matcha Latte',
    'Kopi & Minuman',
    'menu',
    'Regular',
    'CAFE-MAT-REG',
    '',
    'cup',
    9500,
    22000,
    'tidak',
    0,
    0,
    'Matcha Jepang dengan susu segar',
  ],
  [
    'Es Matcha Latte',
    'Kopi & Minuman',
    'menu',
    'Large',
    'CAFE-MAT-LRG',
    '',
    'cup',
    12000,
    27000,
    'tidak',
    0,
    0,
    'Ukuran besar 500ml',
  ],
];

const formatRp = (n: number) =>
  new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n);

const normalizeHeaderKey = (key: string) =>
  key
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const pickCell = (rawRow: Record<string, unknown>, aliases: string[]): unknown => {
  for (const alias of aliases) {
    if (alias in rawRow && rawRow[alias] !== undefined && rawRow[alias] !== null) {
      const val = rawRow[alias];
      if (String(val).trim() !== '') return val;
    }
  }
  return '';
};

const toCleanText = (val: unknown): string => {
  if (val === undefined || val === null) return '';
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : String(val);
  }
  return String(val).trim();
};

const toCleanBarcode = (val: unknown): string => {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number') {
    return Math.round(val).toString();
  }
  return String(val).trim();
};

const parseRupiahInt = (val: unknown): number => {
  if (typeof val === 'number') return Math.round(val);
  const cleaned = String(val ?? '')
    .replace(/rp/gi, '')
    .replace(/\s+/g, '')
    .replace(/\./g, '')
    .replace(/,/g, '');
  if (cleaned === '') return NaN;
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.round(num) : NaN;
};

const parseDecimal = (val: unknown): number => {
  if (typeof val === 'number') return val;
  const str = String(val ?? '').trim().replace(',', '.');
  if (str === '') return 0;
  const num = Number(str);
  return Number.isFinite(num) ? num : NaN;
};

const parseBool = (val: unknown, fallback = true): boolean => {
  if (typeof val === 'boolean') return val;
  const str = String(val ?? '').trim().toLowerCase();
  if (str === '') return fallback;
  if (['0', 'false', 'no', 'n', 'tidak', 'tdk', 'nonaktif'].includes(str)) return false;
  if (['1', 'true', 'yes', 'y', 'ya', 'aktif'].includes(str)) return true;
  return fallback;
};

export function ImportProductModal({ outletId, onClose }: Props) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedImportRow[]>([]);
  const [duplicateMode, setDuplicateMode] = useState<'skip' | 'update'>('skip');
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const handleDownloadTemplate = (format: 'xlsx' | 'csv') => {
    const aoa = [TEMPLATE_HEADERS, ...TEMPLATE_SAMPLE_ROWS];
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Paksa kolom barcode (kolom F / indeks 5) bertipe teks agar tidak jadi notasi ilmiah di Excel
    for (let r = 1; r <= TEMPLATE_SAMPLE_ROWS.length; r++) {
      const cellRef = XLSX.utils.encode_cell({ r, c: 5 });
      if (ws[cellRef]) {
        ws[cellRef].t = 's';
      }
    }

    if (format === 'csv') {
      const csv = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'template_impor_produk_neraca.csv';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return;
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Produk');

    const guideAoa = [
      ['Kolom', 'Wajib?', 'Keterangan / Contoh Nilai'],
      ['nama_produk', 'Ya', 'Nama produk induk. Nama yang sama di beberapa baris otomatis jadi multi-varian.'],
      ['kategori', 'Tidak', 'Nama kategori (otomatis dibuat jika belum ada).'],
      ['jenis', 'Tidak', 'goods (default), menu, service, atau ingredient.'],
      ['nama_varian', 'Tidak', 'Default, Regular, Large, Rasa Kari, dll.'],
      ['sku', 'Ya', 'Kode unik per varian (misal: MIN-TBS-350).'],
      ['barcode', 'Tidak', 'Barcode unik (format teks agar tidak terpotong).'],
      ['satuan', 'Tidak', 'Kode satuan: pcs (default), btl, cup, porsi, pack, kg, dus.'],
      ['harga_modal', 'Tidak', 'Harga modal / HPP dalam Rupiah (angka bulat).'],
      ['harga_jual', 'Ya', 'Harga jual dalam Rupiah (angka bulat).'],
      ['lacak_stok', 'Tidak', 'ya (default) atau tidak.'],
      ['stok_awal', 'Tidak', 'Saldo stok awal untuk produk baru di outlet aktif.'],
      ['batas_min_stok', 'Tidak', 'Batas minimum stok (reorder point) untuk notifikasi menipis.'],
      ['deskripsi', 'Tidak', 'Catatan / deskripsi produk.'],
    ];
    const wsGuide = XLSX.utils.aoa_to_sheet(guideAoa);
    XLSX.utils.book_append_sheet(wb, wsGuide, 'Panduan');

    XLSX.writeFile(wb, 'template_impor_produk_neraca.xlsx');
  };

  const handleFileSelected = async (file: File) => {
    setParseError(null);
    setResult(null);
    setFileName(file.name);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setParseError('File tidak memiliki sheet yang dapat dibaca.');
        setRows([]);
        return;
      }

      const sheet = workbook.Sheets[firstSheetName];
      const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        raw: true,
        defval: '',
      });

      if (rawObjects.length === 0) {
        setParseError('File kosong. Pastikan baris header dan minimal 1 baris data tersedia.');
        setRows([]);
        return;
      }

      if (rawObjects.length > 500) {
        setParseError(
          `File berisi ${rawObjects.length} baris. Batas maksimal per impor adalah 500 baris; silakan pecah file terlebih dahulu.`
        );
        setRows([]);
        return;
      }

      const parsed: ParsedImportRow[] = [];

      rawObjects.forEach((origRow, idx) => {
        const normalized: Record<string, unknown> = {};
        Object.entries(origRow).forEach(([k, v]) => {
          normalized[normalizeHeaderKey(k)] = v;
        });

        const productName = toCleanText(
          pickCell(normalized, ['nama_produk', 'product_name', 'nama', 'produk', 'name'])
        );
        const categoryName = toCleanText(
          pickCell(normalized, ['kategori', 'category', 'category_name'])
        );
        const kind = toCleanText(pickCell(normalized, ['jenis', 'kind', 'tipe'])) || 'goods';
        const variantName =
          toCleanText(pickCell(normalized, ['nama_varian', 'varian', 'variant_name', 'variant'])) ||
          'Default';
        const sku = toCleanText(pickCell(normalized, ['sku', 'kode', 'kode_sku', 'kode_produk']));
        const barcode = toCleanBarcode(pickCell(normalized, ['barcode', 'kode_barcode', 'ean']));
        const unitCode =
          toCleanText(pickCell(normalized, ['satuan', 'unit', 'unit_code', 'kode_satuan'])) ||
          'pcs';
        const costRaw = pickCell(normalized, ['harga_modal', 'hpp', 'modal', 'cost_price', 'harga_beli']);
        const sellRaw = pickCell(normalized, ['harga_jual', 'harga', 'sell_price', 'price']);
        const trackRaw = pickCell(normalized, ['lacak_stok', 'track_stock', 'kelola_stok']);
        const initStockRaw = pickCell(normalized, ['stok_awal', 'stok', 'initial_stock', 'qty']);
        const reorderRaw = pickCell(normalized, ['batas_min_stok', 'batas_min', 'reorder_point', 'min_stok']);
        const description = toCleanText(pickCell(normalized, ['deskripsi', 'description', 'catatan']));

        // Lewati baris yang seluruh kolomnya benar-benar kosong
        if (!productName && !sku && !categoryName && !sellRaw) {
          return;
        }

        const costPrice = costRaw === '' ? 0 : parseRupiahInt(costRaw);
        const sellPrice = parseRupiahInt(sellRaw);
        const initialStock = parseDecimal(initStockRaw);
        const reorderPoint = parseDecimal(reorderRaw);

        let clientError: string | undefined;
        if (!productName) clientError = 'Nama produk kosong';
        else if (!sku) clientError = 'SKU kosong';
        else if (Number.isNaN(sellPrice) || sellPrice < 0) clientError = 'Harga jual tidak valid';
        else if (Number.isNaN(costPrice) || costPrice < 0) clientError = 'Harga modal tidak valid';
        else if (Number.isNaN(initialStock) || initialStock < 0) clientError = 'Stok awal tidak valid';

        parsed.push({
          row_number: idx + 2,
          product_name: productName,
          category_name: categoryName,
          kind,
          variant_name: variantName,
          sku,
          barcode,
          unit_code: unitCode.toLowerCase(),
          cost_price: Number.isNaN(costPrice) ? 0 : costPrice,
          sell_price: Number.isNaN(sellPrice) ? -1 : sellPrice,
          track_stock: parseBool(trackRaw, true),
          initial_stock: Number.isNaN(initialStock) ? 0 : initialStock,
          reorder_point: Number.isNaN(reorderPoint) ? 0 : reorderPoint,
          description,
          client_error: clientError,
        });
      });

      if (parsed.length === 0) {
        setParseError('Tidak ditemukan baris produk yang valid di dalam file.');
      }
      setRows(parsed);
    } catch {
      setParseError('Gagal membaca file. Pastikan file berformat .xlsx, .xls, atau .csv yang valid.');
      setRows([]);
    }
  };

  const importMutation = useMutation({
    mutationFn: async () => {
      const res = await api.post('/catalog/products/import', {
        outlet_id: outletId,
        duplicate_mode: duplicateMode,
        rows: rows.map(({ client_error: _ignored, ...payloadRow }) => payloadRow),
      });
      return res.data?.data as ImportResult;
    },
    onSuccess: (data) => {
      setResult(data);
      queryClient.invalidateQueries({ queryKey: ['catalog-products'] });
      queryClient.invalidateQueries({ queryKey: ['catalog-categories'] });
      queryClient.invalidateQueries({ queryKey: ['catalog-units'] });
      queryClient.invalidateQueries({ queryKey: ['catalog-products-for-inventory'] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-stocks'] });
      queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
    },
    onError: (err: any) => {
      setParseError(err.response?.data?.message || 'Gagal mengimpor produk ke server.');
    },
  });

  const invalidPreviewCount = rows.filter((r) => !!r.client_error).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-[28px] w-full max-w-4xl p-6 shadow-xl my-8 max-h-[90vh] flex flex-col">
        {/* Header Modal */}
        <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#7c6fd6]/10 text-[#7c6fd6] flex items-center justify-center">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                Impor Produk Massal (Excel / CSV)
              </h3>
              <p className="text-[11px] text-slate-400">
                Unggah hingga 500 baris sekaligus. Kategori & satuan baru akan dibuat otomatis.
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

        <div className="flex-1 overflow-y-auto space-y-4 pr-1">
          {/* Langkah 1: Unduh Template */}
          <div className="p-4 rounded-2xl bg-[#F5F6FA] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-[#1c1c1e]">
                1. Unduh Template & Panduan Kolom
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Gunakan template agar format kolom sesuai. Baris dengan <b>nama_produk</b> sama
                otomatis digabung menjadi multi-varian.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleDownloadTemplate('xlsx')}
                className="h-9 px-3.5 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Template .XLSX
              </button>
              <button
                type="button"
                onClick={() => handleDownloadTemplate('csv')}
                className="h-9 px-3.5 rounded-xl bg-white hover:bg-slate-200 text-[#1c1c1e] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Template .CSV
              </button>
            </div>
          </div>

          {/* Langkah 2: Pilih File & Opsi Duplikat */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-7">
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileSelected(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="w-full h-full min-h-[88px] px-4 py-3 rounded-2xl border-2 border-dashed border-slate-300 hover:border-[#8b7fd0] hover:bg-[#f6f4ff]/50 transition flex items-center justify-center gap-3 cursor-pointer text-left"
              >
                <div className="w-10 h-10 rounded-xl bg-[#7c6fd6]/10 text-[#7c6fd6] flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#1c1c1e] truncate">
                    {fileName ? fileName : '2. Pilih File Excel (.xlsx / .xls) atau CSV'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {fileName
                      ? 'Klik untuk mengganti file unggahan'
                      : 'Klik di sini untuk memilih file dari komputer Anda'}
                  </div>
                </div>
              </button>
            </div>

            <div className="md:col-span-5 p-3.5 rounded-2xl bg-[#F5F6FA] flex flex-col justify-center gap-2">
              <div className="text-xs font-semibold text-[#1c1c1e]">
                Jika SKU Sudah Terdaftar di Sistem:
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="radio"
                  name="dup_mode"
                  checked={duplicateMode === 'skip'}
                  onChange={() => setDuplicateMode('skip')}
                  className="accent-[#1c1c1e]"
                />
                <span>Lewati SKU yang sudah ada (Aman)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="radio"
                  name="dup_mode"
                  checked={duplicateMode === 'update'}
                  onChange={() => setDuplicateMode('update')}
                  className="accent-[#1c1c1e]"
                />
                <span>Perbarui info & harga (Stok tidak ditimpa)</span>
              </label>
            </div>
          </div>

          {parseError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 text-rose-600 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {parseError}
            </div>
          )}

          {/* Laporan Hasil Impor */}
          {result && (
            <div className="p-4 rounded-2xl border border-slate-200 bg-[#F5F6FA]/70 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                Impor selesai diproses ({result.total_rows} baris diperiksa)
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-white rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Produk Baru</div>
                  <div className="text-lg font-bold text-emerald-700">{result.created}</div>
                </div>
                <div className="bg-white rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Diperbarui</div>
                  <div className="text-lg font-bold text-[#7c6fd6]">{result.updated}</div>
                </div>
                <div className="bg-white rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Dilewati</div>
                  <div className="text-lg font-bold text-slate-600">{result.skipped}</div>
                </div>
                <div className="bg-white rounded-xl p-3">
                  <div className="text-[11px] text-slate-400">Gagal</div>
                  <div className="text-lg font-bold text-rose-600">{result.failed}</div>
                </div>
              </div>

              {result.errors.length > 0 && (
                <div className="bg-white rounded-xl p-3 space-y-1.5 max-h-40 overflow-y-auto">
                  <div className="text-[11px] font-semibold text-rose-600">
                    Rincian Baris Gagal ({result.errors.length}):
                  </div>
                  {result.errors.map((err, i) => (
                    <div key={i} className="text-[11px] text-slate-600">
                      <span className="font-mono font-semibold text-rose-600">
                        Baris {err.row_number}
                      </span>{' '}
                      ({err.sku} · {err.product_name}): {err.message}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tabel Pratinjau Data */}
          {rows.length > 0 && !result && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#1c1c1e]">
                  Pratinjau Data ({rows.length} baris siap diproses)
                </span>
                {invalidPreviewCount > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[11px] font-medium">
                    {invalidPreviewCount} baris perlu dicek (akan dilewati saat impor)
                  </span>
                )}
              </div>

              <div className="border border-slate-100 rounded-2xl overflow-x-auto max-h-64">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-[#F5F6FA] sticky top-0">
                    <tr className="text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3">Baris</th>
                      <th className="py-2.5 px-3">Produk & Varian</th>
                      <th className="py-2.5 px-3">SKU & Barcode</th>
                      <th className="py-2.5 px-3">Kategori</th>
                      <th className="py-2.5 px-3 text-right">Modal</th>
                      <th className="py-2.5 px-3 text-right">Harga Jual</th>
                      <th className="py-2.5 px-3 text-right">Stok Awal</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, 100).map((r) => (
                      <tr
                        key={r.row_number}
                        className={r.client_error ? 'bg-rose-50/50' : 'hover:bg-[#F5F6FA]/50'}
                      >
                        <td className="py-2 px-3 font-mono text-slate-400">{r.row_number}</td>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-[#1c1c1e]">
                            {r.product_name || '-'}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {r.variant_name} · {r.kind} ({r.unit_code})
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono">
                          <div className="text-[#1c1c1e]">{r.sku || '-'}</div>
                          {r.barcode && (
                            <div className="text-[10px] text-slate-400">{r.barcode}</div>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600">{r.category_name || '-'}</td>
                        <td className="py-2 px-3 text-right text-slate-500 whitespace-nowrap">
                          {formatRp(r.cost_price)}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#7c6fd6] whitespace-nowrap">
                          {r.sell_price >= 0 ? formatRp(r.sell_price) : '-'}
                        </td>
                        <td className="py-2 px-3 text-right text-slate-600 whitespace-nowrap">
                          {r.track_stock ? `${r.initial_stock} (min ${r.reorder_point})` : 'Non-stok'}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {r.client_error ? (
                            <span className="text-[10px] font-semibold text-rose-600">
                              {r.client_error}
                            </span>
                          ) : (
                            <span className="text-[10px] font-semibold text-emerald-700">Siap</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > 100 && (
                <p className="text-[11px] text-slate-400">
                  Menampilkan 100 baris pertama dari total {rows.length} baris.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer Aksi */}
        <div className="flex items-center justify-end gap-2 pt-4 mt-4 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-10 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium cursor-pointer"
          >
            {result ? 'Selesai & Tutup' : 'Batal'}
          </button>

          {!result && (
            <button
              type="button"
              disabled={rows.length === 0 || importMutation.isPending}
              onClick={() => importMutation.mutate()}
              className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-2 disabled:opacity-40 cursor-pointer"
            >
              {importMutation.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {importMutation.isPending
                ? 'Mengimpor...'
                : `Mulai Impor (${rows.length} Baris)`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}