import html2canvas from 'html2canvas';
import { toBlob as htmlToImageBlob, toPng as htmlToImagePng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import type { SlipPrintConfig, VoterRecord } from '../types/schema';
import {
  formatGenderBangla,
  sanitizeSymbolName,
  toBanglaDigits,
} from './slipHelpers';

async function waitForFonts(): Promise<void> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness warnings
    }
  }
}

async function renderElementToCanvas(
  element: HTMLElement,
  scale = 4,
  fixedSize?: { width: number; height: number }
): Promise<HTMLCanvasElement> {
  await waitForFonts();

  const rect = element.getBoundingClientRect();
  const targetWidth = fixedSize?.width ?? Math.max(Math.round(rect.width), 320);
  const targetHeight = fixedSize?.height ?? Math.max(Math.round(rect.height), 480);

  return html2canvas(element, {
    scale,
    useCORS: true,
    allowTaint: false,
    backgroundColor: '#ffffff',
    logging: false,
    ...(fixedSize
      ? {
          width: fixedSize.width,
          height: fixedSize.height,
          windowWidth: fixedSize.width,
          windowHeight: fixedSize.height,
          scrollX: 0,
          scrollY: 0,
        }
      : {
          width: targetWidth,
          height: targetHeight,
        }),
    onclone: (clonedDoc, clonedElement) => {
      clonedDoc.documentElement.style.color = '#000000';
      clonedDoc.documentElement.style.backgroundColor = '#ffffff';
      clonedDoc.body.style.color = '#000000';
      clonedDoc.body.style.backgroundColor = '#ffffff';
      clonedDoc.body.style.letterSpacing = '0px';
      clonedDoc.body.style.wordSpacing = 'normal';
      clonedDoc.body.style.fontFeatureSettings = '"kern" 1, "liga" 1';

      if (fixedSize && clonedElement instanceof HTMLElement) {
        clonedElement.style.width = `${fixedSize.width}px`;
        clonedElement.style.height = `${fixedSize.height}px`;
        clonedElement.style.minWidth = `${fixedSize.width}px`;
        clonedElement.style.maxWidth = `${fixedSize.width}px`;
        clonedElement.style.minHeight = `${fixedSize.height}px`;
        clonedElement.style.maxHeight = `${fixedSize.height}px`;
      }

      const textNodes = clonedDoc.querySelectorAll<HTMLElement>(
        '.slip-card, .slip-card h1, .slip-card h2, .slip-card h3, .slip-card p, .slip-card div, .slip-card span'
      );
      textNodes.forEach((node) => {
        node.style.letterSpacing = '0px';
        node.style.wordSpacing = 'normal';
        node.style.fontFeatureSettings = '"kern" 1, "liga" 1';
        const isInsideShape = Boolean(
          node.closest(
            '.badge-pill, .slip-header, .serial-badge, .gender-badge, .voter-label-tab, .cand-post-pill, .red-ribbon, .bottom-slogan-pill, .vote-appeal-footer, .corner-badge-pill, .center-badge-pill'
          )
        );
        node.style.lineHeight = isInsideShape ? '1.25' : '1.4';
      });
    },
  });
}

export async function captureSlipElementToPngBlob(
  element: HTMLElement,
  scale = 4
): Promise<Blob> {
  await waitForFonts();

  const cardWidth = 320;
  const cardHeight = 480;

  // Primary: Browser-native SVG foreignObject capture via html-to-image
  // Produces exact 1280x1920px output matching the live preview pixel-for-pixel
  const baseOptions = {
    width: cardWidth,
    height: cardHeight,
    pixelRatio: scale,
    backgroundColor: '#ffffff',
    cacheBust: true,
    style: {
      margin: '0',
      width: `${cardWidth}px`,
      height: `${cardHeight}px`,
      transform: 'none',
    },
  };

  try {
    const blob = await htmlToImageBlob(element, baseOptions);
    if (blob) return blob;
  } catch (err) {
    console.warn('html-to-image primary capture failed, retrying without font fetch:', err);
    try {
      const blobNoFont = await htmlToImageBlob(element, {
        ...baseOptions,
        skipFonts: true,
      });
      if (blobNoFont) return blobNoFont;
    } catch (err2) {
      console.warn('html-to-image retry failed, falling back to html2canvas:', err2);
    }
  }

  // Fallback: html2canvas locked strictly to 320x480
  const canvas = await renderElementToCanvas(element, scale, {
    width: cardWidth,
    height: cardHeight,
  });
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('ভোটার স্লিপের উচ্চ-রেজল্যুশন PNG ছবি তৈরি করা যায়নি।'));
      }
    }, 'image/png');
  });
}

export async function captureSlipElementToDataUrl(
  element: HTMLElement,
  scale = 2.5
): Promise<string> {
  await waitForFonts();

  const cardWidth = 320;
  const cardHeight = 480;
  const baseOptions = {
    width: cardWidth,
    height: cardHeight,
    pixelRatio: scale,
    backgroundColor: '#ffffff',
    cacheBust: true,
    style: {
      margin: '0',
      width: `${cardWidth}px`,
      height: `${cardHeight}px`,
      transform: 'none',
    },
  };

  try {
    return await htmlToImagePng(element, baseOptions);
  } catch (err) {
    console.warn('html-to-image PDF slip capture failed, retrying without font fetch:', err);
    try {
      return await htmlToImagePng(element, { ...baseOptions, skipFonts: true });
    } catch (err2) {
      console.warn('html-to-image PDF retry failed, falling back to html2canvas:', err2);
    }
  }

  const canvas = await renderElementToCanvas(element, scale, {
    width: cardWidth,
    height: cardHeight,
  });
  return canvas.toDataURL('image/png');
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'image/png': blob,
        }),
      ]);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Generates an A4 Landscape PDF (297mm x 210mm) with 6 fixed-size slots per page (3x2 grid).
 * Strictly preserves 8cm x 12cm (2:3) proportions scaled cleanly to fit within 200mm usable height
 * (5mm margins) so all 6 slips remain on a single A4 landscape sheet without overflow.
 */
export async function generateBwA4PdfFromElements(
  elements: HTMLElement[],
  filename = 'voter-slips-bw-a4-landscape.pdf'
): Promise<void> {
  if (elements.length === 0) return;

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const marginY = 5;
  const gapY = 4;
  const maxRowHeightMm = (210 - marginY * 2 - gapY) / 2; // 98mm per row
  const cellHeightMm = maxRowHeightMm;
  const cellWidthMm = Number(((cellHeightMm * 2) / 3).toFixed(2)); // 65.33mm (exact 2:3 ratio)

  const gapX = 14;
  const totalGridWidth = cellWidthMm * 3 + gapX * 2;
  const startX = (297 - totalGridWidth) / 2;

  const slots: [number, number][] = [
    [startX, marginY],
    [startX + cellWidthMm + gapX, marginY],
    [startX + (cellWidthMm + gapX) * 2, marginY],
    [startX, marginY + cellHeightMm + gapY],
    [startX + cellWidthMm + gapX, marginY + cellHeightMm + gapY],
    [startX + (cellWidthMm + gapX) * 2, marginY + cellHeightMm + gapY],
  ];

  for (let i = 0; i < elements.length; i++) {
    const slotIdx = i % 6;
    if (i > 0 && slotIdx === 0) {
      pdf.addPage('a4', 'landscape');
    }
    const [x, y] = slots[slotIdx];
    const dataUrl = await captureSlipElementToDataUrl(elements[i], 2.5);
    pdf.addImage(dataUrl, 'PNG', x, y, cellWidthMm, cellHeightMm, undefined, 'FAST');
  }

  pdf.save(filename);
}

export function buildSlipShareText(voter: VoterRecord, config: SlipPrintConfig): string {
  const cleanSymbol = sanitizeSymbolName(config.symbolName);
  const lines = [
    config.electionNameYear.trim() || 'ভোটার স্লিপ',
    `ভোটারের নাম: ${voter.name}`,
    `ভোটার ক্রমিক নং: ${voter.voterSerial?.trim() || voter.serialNo || '—'} | লিঙ্গ: ${formatGenderBangla(voter.gender)}`,
    voter.voterAreaCode?.trim()
      ? `ভোটার এলাকা কোড: ${toBanglaDigits(voter.voterAreaCode.trim())}`
      : '',
    `ভোট কেন্দ্র: ${voter.votingCenter?.trim() || voter.centerName || '—'}`,
    voter.buildingName?.trim()
      ? `ভবন: ${voter.buildingName.trim()}${
          voter.roomNumber?.trim() ? ` | কক্ষ নং: ${toBanglaDigits(voter.roomNumber.trim())}` : ''
        }`
      : voter.roomNumber?.trim()
      ? `কক্ষ নং: ${toBanglaDigits(voter.roomNumber.trim())}`
      : '',
    config.candidateName.trim()
      ? `${config.candidateName.trim()}${cleanSymbol ? ` (${cleanSymbol} প্রতীক)` : ''}`
      : '',
  ].filter(Boolean);

  return lines.join('\n');
}
