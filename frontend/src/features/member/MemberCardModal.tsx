import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ChevronDown, CreditCard, Download, Loader2, Printer, QrCode, X } from 'lucide-react';

export interface PrintableMember {
  id: number;
  member_no: string;
  card_code: string;
  employee_no?: string | null;
  name: string;
  phone?: string | null;
  status: string;
  joined_at?: string;
  member_type?: {
    name: string;
    discount_percent: number;
  } | null;
  department?: {
    code: string;
    name: string;
  } | null;
}

interface Props {
  members: PrintableMember[];
  outletName: string;
  outletAddress?: string | null;
  onClose: () => void;
}

const escapeHtml = (str: string) =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const drawRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

const truncateText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let result = text;
  while (result.length > 0 && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
};

const wrapTextLines = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] => {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  return lines.slice(0, maxLines).map((line, idx) =>
    idx === maxLines - 1 ? truncateText(ctx, line, maxWidth) : line
  );
};

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

const triggerFileDownload = (href: string, filename: string) => {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

async function renderMemberCardToPng(
  member: PrintableMember,
  qrDataUrl: string,
  outletName: string,
  outletAddress: string | null | undefined,
  theme: 'dark' | 'light'
): Promise<string> {
  // Ukuran standar CR80 pada 300 DPI (85.6mm x 54mm = 1011 x 638 px)
  const W = 1011;
  const H = 638;
  const isDark = theme === 'dark';

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia');

  // 1. Latar Belakang Kartu
  drawRoundedRect(ctx, 0, 0, W, H, 40);
  if (isDark) {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#1c1c1e');
    grad.addColorStop(1, '#2a2740');
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = '#ffffff';
  }
  ctx.fill();

  if (!isDark) {
    drawRoundedRect(ctx, 2, 2, W - 4, H - 4, 38);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  const fontSans = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const fontMono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

  const padX = 56;
  const leftMaxW = 580;

  // 2. Header Outlet
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = isDark ? '#ffffff' : '#1c1c1e';
  ctx.font = `800 34px ${fontSans}`;
  ctx.fillText(truncateText(ctx, (outletName || 'NERACA POS').toUpperCase(), leftMaxW), padX, 88);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = `500 20px ${fontSans}`;
  ctx.fillText(
    truncateText(ctx, outletAddress || 'KARTU ANGGOTA RESMI', leftMaxW),
    padX,
    120
  );

  // 3. Badge Tipe & Diskon
  const typeLabel = (member.member_type?.name || 'MEMBER').toUpperCase();
  const discount = Number(member.member_type?.discount_percent ?? 0);

  let badgeX = padX;
  const badgeY = 210;
  const badgeH = 38;

  ctx.font = `700 18px ${fontSans}`;
  const typeTextW = ctx.measureText(typeLabel).width;
  const typePillW = typeTextW + 34;

  drawRoundedRect(ctx, badgeX, badgeY, typePillW, badgeH, 19);
  ctx.fillStyle = '#7c6fd6';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(typeLabel, badgeX + 17, badgeY + badgeH / 2 + 1);
  badgeX += typePillW + 14;

  if (discount > 0) {
    const discLabel = `Diskon ${discount}%`;
    const discTextW = ctx.measureText(discLabel).width;
    const discPillW = discTextW + 32;

    drawRoundedRect(ctx, badgeX, badgeY, discPillW, badgeH, 19);
    ctx.fillStyle = isDark ? 'rgba(16, 185, 129, 0.22)' : '#ecfdf5';
    ctx.fill();

    ctx.fillStyle = isDark ? '#6ee7b7' : '#047857';
    ctx.fillText(discLabel, badgeX + 16, badgeY + badgeH / 2 + 1);
  }

  // 4. Nama Member & Departemen / NIP
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = isDark ? '#ffffff' : '#1c1c1e';
  ctx.font = `700 44px ${fontSans}`;
  const nameLines = wrapTextLines(ctx, member.name, leftMaxW, 2);
  let textY = 304;
  nameLines.forEach((line) => {
    ctx.fillText(line, padX, textY);
    textY += 54;
  });

  const metaText = [
    member.department?.name,
    member.employee_no ? `NIP: ${member.employee_no}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (metaText) {
    ctx.fillStyle = isDark ? '#cbd5e1' : '#64748b';
    ctx.font = `500 22px ${fontSans}`;
    ctx.fillText(truncateText(ctx, metaText, leftMaxW), padX, textY + 2);
  }

  // 5. Footer Kiri (Garis Putus-Putus, No. Member, Tahun Gabung)
  const footerLineY = 528;
  ctx.save();
  ctx.setLineDash([8, 8]);
  ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.22)' : '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerLineY);
  ctx.lineTo(padX + leftMaxW, footerLineY);
  ctx.stroke();
  ctx.restore();

  const joinedYear = member.joined_at
    ? new Date(member.joined_at).getFullYear()
    : new Date().getFullYear();

  ctx.fillStyle = isDark ? '#ffffff' : '#1c1c1e';
  ctx.font = `700 28px ${fontMono}`;
  ctx.textAlign = 'left';
  ctx.fillText(member.member_no, padX, 578);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = `500 20px ${fontSans}`;
  ctx.textAlign = 'right';
  ctx.fillText(`Sejak ${joinedYear}`, padX + leftMaxW, 578);

  // 6. Kolom Kanan (Kotak QR + Card Code + Label Scan)
  const qrBoxSize = 264;
  const qrBoxX = W - padX - qrBoxSize;
  const qrBoxY = 128;
  const rightCenterX = qrBoxX + qrBoxSize / 2;

  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 26);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  if (!isDark) {
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  const qrImg = await loadImage(qrDataUrl);
  const qrPad = 14;
  ctx.drawImage(
    qrImg,
    qrBoxX + qrPad,
    qrBoxY + qrPad,
    qrBoxSize - qrPad * 2,
    qrBoxSize - qrPad * 2
  );

  ctx.textAlign = 'center';
  ctx.fillStyle = isDark ? '#e2e8f0' : '#475569';
  ctx.font = `600 19px ${fontMono}`;
  ctx.fillText(truncateText(ctx, member.card_code, qrBoxSize + 16), rightCenterX, 434);

  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 15px ${fontSans}`;
  ctx.fillText('SCAN DI KASIR', rightCenterX, 466);

  return canvas.toDataURL('image/png');
}

export function MemberCardModal({ members, outletName, outletAddress, onClose }: Props) {
  const [qrMap, setQrMap] = useState<Record<number, string>>({});
  const [loadingQr, setLoadingQr] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [cardTheme, setCardTheme] = useState<'dark' | 'light'>('dark');

  const downloadMenuRef = useRef<HTMLDivElement | null>(null);
  const isSingle = members.length === 1;

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingQr(true);

    Promise.all(
      members.map(async (m) => {
        const codeValue = m.card_code || m.member_no;
        const dataUrl = await QRCode.toDataURL(codeValue, {
          width: 480,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: {
            dark: '#1c1c1e',
            light: '#ffffff',
          },
        });
        return [m.id, dataUrl] as const;
      })
    )
      .then((entries) => {
        if (!active) return;
        setQrMap(Object.fromEntries(entries));
        setLoadingQr(false);
      })
      .catch(() => {
        if (!active) return;
        setLoadingQr(false);
      });

    return () => {
      active = false;
    };
  }, [members]);

  const handleDownloadQrPng = async () => {
    setDownloadMenuOpen(false);
    setDownloading(true);
    try {
      for (const m of members) {
        const dataUrl = qrMap[m.id];
        if (!dataUrl) continue;
        triggerFileDownload(dataUrl, `QR_${m.member_no}_${m.name.replace(/\s+/g, '_')}.png`);
        if (members.length > 1) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadCardPng = async () => {
    setDownloadMenuOpen(false);
    setDownloading(true);
    try {
      for (const m of members) {
        const qrUrl = qrMap[m.id];
        if (!qrUrl) continue;
        const cardPng = await renderMemberCardToPng(m, qrUrl, outletName, outletAddress, cardTheme);
        triggerFileDownload(
          cardPng,
          `Kartu_Member_${m.member_no}_${m.name.replace(/\s+/g, '_')}.png`
        );
        if (members.length > 1) {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
    } finally {
      setDownloading(false);
    }
  };

  const handlePrint = (layout: 'cr80' | 'a4') => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.top = '0';
    iframe.style.width = layout === 'cr80' ? '85.6mm' : '210mm';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const isDark = cardTheme === 'dark';
    const safeOutletName = escapeHtml(outletName || 'NERACA POS');
    const safeOutletAddr = outletAddress ? escapeHtml(outletAddress) : '';

    const cardsHtml = members
      .map((m) => {
        const qrSrc = qrMap[m.id] ?? '';
        const discount = Number(m.member_type?.discount_percent ?? 0);
        const typeLabel = escapeHtml(m.member_type?.name || 'Member');
        const deptLabel = m.department?.name ? escapeHtml(m.department.name) : '';
        const empLabel = m.employee_no ? ` · NIP: ${escapeHtml(m.employee_no)}` : '';
        const joinedYear = m.joined_at
          ? new Date(m.joined_at).getFullYear()
          : new Date().getFullYear();

        return `
          <div class="card-slot">
            <div class="member-card ${isDark ? 'theme-dark' : 'theme-light'}">
              <div class="card-left">
                <div>
                  <div class="brand-name">${safeOutletName}</div>
                  ${
                    safeOutletAddr
                      ? `<div class="brand-sub">${safeOutletAddr}</div>`
                      : '<div class="brand-sub">KARTU ANGGOTA RESMI</div>'
                  }
                </div>

                <div class="member-info">
                  <div class="badge-row">
                    <span class="type-badge">${typeLabel}</span>
                    ${discount > 0 ? `<span class="disc-badge">Diskon ${discount}%</span>` : ''}
                  </div>
                  <div class="member-name">${escapeHtml(m.name)}</div>
                  ${
                    deptLabel
                      ? `<div class="member-meta">${deptLabel}${empLabel}</div>`
                      : empLabel
                      ? `<div class="member-meta">${empLabel.slice(3)}</div>`
                      : ''
                  }
                </div>

                <div class="card-footer">
                  <div class="member-no">${escapeHtml(m.member_no)}</div>
                  <div class="member-since">Sejak ${joinedYear}</div>
                </div>
              </div>

              <div class="card-right">
                <div class="qr-box">
                  ${qrSrc ? `<img src="${qrSrc}" alt="QR ${escapeHtml(m.card_code)}" />` : ''}
                </div>
                <div class="card-code">${escapeHtml(m.card_code)}</div>
                <div class="scan-hint">SCAN DI KASIR</div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8" />
          <title>Cetak Kartu Member</title>
          <style>
            * {
              box-sizing: border-box;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            @page {
              size: ${layout === 'cr80' ? '85.6mm 54mm' : 'A4 portrait'};
              margin: ${layout === 'cr80' ? '0' : '10mm'};
            }
            html, body {
              margin: 0;
              padding: 0;
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              background: #ffffff;
            }
            .sheet {
              ${
                layout === 'cr80'
                  ? 'width: 85.6mm; display: block;'
                  : 'display: grid; grid-template-columns: repeat(2, 85.6mm); gap: 6mm 8mm; justify-content: center;'
              }
            }
            .card-slot {
              break-inside: avoid;
              page-break-inside: avoid;
              ${
                layout === 'cr80'
                  ? 'width: 85.6mm; height: 54mm; overflow: hidden; break-after: page; page-break-after: always;'
                  : 'padding: 1.5mm; border: 0.3mm dashed #cbd5e1; border-radius: 4mm;'
              }
            }
            .card-slot:last-child {
              break-after: auto;
              page-break-after: auto;
            }
            .member-card {
              width: 85.6mm;
              height: 54mm;
              border-radius: ${layout === 'cr80' ? '0' : '3.5mm'};
              padding: 4.5mm 5mm;
              display: flex;
              justify-content: space-between;
              align-items: stretch;
              gap: 3.5mm;
              overflow: hidden;
              position: relative;
            }
            .theme-dark {
              background: linear-gradient(135deg, #1c1c1e 0%, #2a2740 100%);
              color: #ffffff;
            }
            .theme-light {
              background: #ffffff;
              color: #1c1c1e;
              border: 0.4mm solid #cbd5e1;
            }
            .card-left {
              flex: 1;
              min-width: 0;
              display: flex;
              flex-direction: column;
              justify-content: space-between;
            }
            .brand-name {
              font-size: 9pt;
              font-weight: 800;
              letter-spacing: 0.04em;
              text-transform: uppercase;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            }
            .brand-sub {
              font-size: 6pt;
              margin-top: 0.5mm;
              opacity: 0.65;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            }
            .badge-row {
              display: flex;
              align-items: center;
              gap: 1.5mm;
              margin-bottom: 1.5mm;
            }
            .type-badge {
              font-size: 6pt;
              font-weight: 700;
              padding: 0.6mm 2mm;
              border-radius: 99px;
              background: #7c6fd6;
              color: #ffffff;
              text-transform: uppercase;
            }
            .disc-badge {
              font-size: 6pt;
              font-weight: 700;
              padding: 0.6mm 2mm;
              border-radius: 99px;
              background: rgba(16, 185, 129, 0.2);
              color: ${isDark ? '#6ee7b7' : '#047857'};
            }
            .member-name {
              font-size: 11pt;
              font-weight: 700;
              line-height: 1.2;
              overflow: hidden;
              display: -webkit-box;
              -webkit-line-clamp: 2;
              -webkit-box-orient: vertical;
            }
            .member-meta {
              font-size: 6.5pt;
              opacity: 0.72;
              margin-top: 0.8mm;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            }
            .card-footer {
              display: flex;
              align-items: baseline;
              justify-content: space-between;
              padding-top: 1.5mm;
              border-top: 0.25mm dashed ${isDark ? 'rgba(255,255,255,0.2)' : '#cbd5e1'};
            }
            .member-no {
              font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
              font-size: 8pt;
              font-weight: 700;
              letter-spacing: 0.03em;
            }
            .member-since {
              font-size: 6pt;
              opacity: 0.6;
            }
            .card-right {
              width: 24mm;
              flex-shrink: 0;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 1.2mm;
            }
            .qr-box {
              width: 22mm;
              height: 22mm;
              background: #ffffff;
              padding: 1.2mm;
              border-radius: 2.2mm;
              display: flex;
              align-items: center;
              justify-content: center;
              border: ${isDark ? 'none' : '0.3mm solid #e2e8f0'};
            }
            .qr-box img {
              width: 100%;
              height: 100%;
              display: block;
            }
            .card-code {
              font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
              font-size: 5.5pt;
              font-weight: 600;
              text-align: center;
              word-break: break-all;
              line-height: 1.15;
              opacity: 0.85;
            }
            .scan-hint {
              font-size: 5pt;
              letter-spacing: 0.08em;
              opacity: 0.55;
            }
          </style>
        </head>
        <body>
          <div class="sheet">${cardsHtml}</div>
        </body>
      </html>
    `;

    const doc = iframe.contentWindow?.document;
    if (!doc) return;

    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => document.body.removeChild(iframe), 1000);
    }, 250);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-[28px] w-full max-w-2xl p-6 shadow-xl my-8 max-h-[90vh] flex flex-col">
        {/* Header Modal */}
        <div className="flex items-center justify-between gap-3 mb-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#7c6fd6]/10 text-[#7c6fd6] flex items-center justify-center">
              <QrCode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#1c1c1e]">
                {isSingle
                  ? `Kartu & QR Member — ${members[0].name}`
                  : `Cetak Massal Kartu Member (${members.length} Kartu)`}
              </h3>
              <p className="text-[11px] text-slate-400">
                Ukuran standar ID Card CR80 (85,6 × 54 mm) · QR langsung terbaca di layar Kasir (POS).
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

        {/* Pilihan Tema & Dropdown Unduh PNG */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-1.5 bg-[#F5F6FA] p-1 rounded-xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => setCardTheme('dark')}
              className={`px-3 h-8 rounded-lg transition cursor-pointer ${
                cardTheme === 'dark' ? 'bg-[#1c1c1e] text-white' : 'text-slate-600'
              }`}
            >
              Tema Gelap (Premium)
            </button>
            <button
              type="button"
              onClick={() => setCardTheme('light')}
              className={`px-3 h-8 rounded-lg transition cursor-pointer ${
                cardTheme === 'light' ? 'bg-white text-[#1c1c1e] shadow-2xs' : 'text-slate-600'
              }`}
            >
              Tema Terang (Hemat Tinta)
            </button>
          </div>

          <div ref={downloadMenuRef} className="relative">
            <button
              type="button"
              disabled={loadingQr || downloading}
              onClick={() => setDownloadMenuOpen((prev) => !prev)}
              className="h-9 px-3.5 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              {downloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Unduh PNG</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-500 transition ${
                  downloadMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {downloadMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-2xl shadow-[0_12px_32px_rgba(20,20,40,0.14)] border border-slate-100 p-1.5 z-20">
                <button
                  type="button"
                  onClick={handleDownloadCardPng}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1c1c1e] hover:bg-[#F5F6FA] flex items-center gap-2 cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5 text-[#7c6fd6]" />
                  <span>
                    {isSingle ? 'Unduh Kartu (PNG)' : `Unduh ${members.length} Kartu (PNG)`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadQrPng}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs font-medium text-[#1c1c1e] hover:bg-[#F5F6FA] flex items-center gap-2 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5 text-slate-600" />
                  <span>
                    {isSingle ? 'Unduh QR (PNG)' : `Unduh ${members.length} QR (PNG)`}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Pratinjau Kartu */}
        <div className="flex-1 overflow-y-auto py-5">
          {loadingQr ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Membuat QR Code member...
            </div>
          ) : (
            <div
              className={
                isSingle
                  ? 'flex justify-center'
                  : 'grid grid-cols-1 sm:grid-cols-2 gap-4 place-items-center'
              }
            >
              {members.map((m) => {
                const discount = Number(m.member_type?.discount_percent ?? 0);
                const joinedYear = m.joined_at
                  ? new Date(m.joined_at).getFullYear()
                  : new Date().getFullYear();

                return (
                  <div
                    key={m.id}
                    className={`w-full max-w-[340px] aspect-[85.6/54] rounded-2xl p-4 flex justify-between gap-3 shadow-md transition ${
                      cardTheme === 'dark'
                        ? 'bg-gradient-to-br from-[#1c1c1e] to-[#2a2740] text-white'
                        : 'bg-white text-[#1c1c1e] border border-slate-200'
                    }`}
                  >
                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wider truncate">
                          {outletName || 'NERACA POS'}
                        </div>
                        <div
                          className={`text-[10px] truncate ${
                            cardTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'
                          }`}
                        >
                          {outletAddress || 'KARTU ANGGOTA RESMI'}
                        </div>
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="px-2 py-0.5 rounded-full bg-[#7c6fd6] text-white text-[9px] font-bold uppercase">
                            {m.member_type?.name || 'Member'}
                          </span>
                          {discount > 0 && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] font-bold ${
                                cardTheme === 'dark'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              Diskon {discount}%
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-bold leading-tight line-clamp-2">
                          {m.name}
                        </div>
                        {(m.department?.name || m.employee_no) && (
                          <div
                            className={`text-[10px] mt-0.5 truncate ${
                              cardTheme === 'dark' ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
                            {[
                              m.department?.name,
                              m.employee_no ? `NIP: ${m.employee_no}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </div>

                      <div
                        className={`pt-1.5 border-t border-dashed flex items-center justify-between text-[10px] ${
                          cardTheme === 'dark' ? 'border-white/20' : 'border-slate-300'
                        }`}
                      >
                        <span className="font-mono font-bold">{m.member_no}</span>
                        <span
                          className={cardTheme === 'dark' ? 'text-slate-400' : 'text-slate-500'}
                        >
                          Sejak {joinedYear}
                        </span>
                      </div>
                    </div>

                    <div className="w-[92px] shrink-0 flex flex-col items-center justify-center gap-1">
                      <div
                        className={`w-[84px] h-[84px] bg-white rounded-xl p-1.5 flex items-center justify-center ${
                          cardTheme === 'light' ? 'border border-slate-200' : ''
                        }`}
                      >
                        {qrMap[m.id] && (
                          <img
                            src={qrMap[m.id]}
                            alt={`QR ${m.card_code}`}
                            className="w-full h-full object-contain"
                          />
                        )}
                      </div>
                      <div
                        className={`font-mono text-[8.5px] font-semibold text-center break-all leading-tight ${
                          cardTheme === 'dark' ? 'text-slate-300' : 'text-slate-600'
                        }`}
                      >
                        {m.card_code}
                      </div>
                      <div className="text-[8px] tracking-widest uppercase text-slate-400">
                        SCAN DI KASIR
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tombol Cetak */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-4 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 h-10 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-xs font-medium cursor-pointer"
          >
            Tutup
          </button>

          <button
            type="button"
            disabled={loadingQr}
            onClick={() => handlePrint('cr80')}
            className="px-4 h-10 rounded-xl bg-[#F5F6FA] hover:bg-slate-200 text-[#1c1c1e] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            {isSingle ? 'Cetak Kartu (CR80)' : `Cetak CR80 (${members.length} Hal)`}
          </button>

          <button
            type="button"
            disabled={loadingQr}
            onClick={() => handlePrint('a4')}
            className="px-5 h-10 rounded-xl bg-[#1c1c1e] hover:bg-black text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            {isSingle ? 'Cetak di Kertas A4' : `Cetak Lembar A4 (${members.length} Kartu)`}
          </button>
        </div>
      </div>
    </div>
  );
}