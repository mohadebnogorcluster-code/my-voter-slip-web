import * as pdfjsLib from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import type { PdfFileSummary } from '../types/schema';
import {
  parseSerialInteger,
  sanitizeCsvText,
  type ParsedVoterImportRow,
} from './csvVoterParser';

// Configure Vite-bundled local worker so pdfjs-dist runs 100% client-side with zero timeouts
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).href;

// ============================================================
// ১. বিজয় থেকে ইউনিকোড কনভার্টার (হুবহু বাংলাদেশ নির্বাচন কমিশন রুলস)
// ============================================================
const PRE_FIXES: ReadonlyArray<readonly [string, string]> = [
  ['Ïভাটার', 'ভোটার'],
  ['তািলকা', 'তালিকা'],
  ['মিহলা', 'মহিলা'],
  ['পুƁষ', 'পুরুষ'],
  ['িপতা:', 'পিতা:'],
  ['Ïপশা:', 'পেশা:'],
  ['জĥ তািরখ:', 'জন্ম তারিখ:'],
  ['িঠকানা:', 'ঠিকানা:'],
  ['Ïমাছাঃ', 'মোছাঃ'],
  ['Ïমাসাঃ', 'মোসাঃ'],
  ['Ïমাঃ', 'মোঃ'],
  ['সাতÙীরা', 'সাতক্ষীরা'],
  ['Ðবকারী', 'বৈকারী'],
  ['বইকারী', 'বৈকারী'],
  ['ৈবকারী', 'বৈকারী'],
  ['ওয়াডÎ', 'ওয়ার্ড'],
  ['গৃিহনী', 'গৃহিণী'],
  ['গৃহনিী', 'গৃহিণী'],
  ['ছাĔ/ছাĔী', 'ছাত্র/ছাত্রী'],
  ['িশÙক', 'শিক্ষক'],
  ['শক্ষিক', 'শিক্ষক'],
  ['Ïবকার', 'বেকার'],
  ['বকোর', 'বেকার'],
  ['িদনমজুর', 'দিনমজুর'],
  ['দনিমজুর', 'দিনমজুর'],
  ['পূবÎ', 'পূর্ব'],
  ['পুবÎ', 'পূর্ব'],
  ['পৃবÎ', 'পূর্ব'],
  ['পূবর্পাড়া', 'পূর্বপাড়া'],
  ['পিŔম', 'পশ্চিম'],
  ['পৃিŔম', 'পশ্চিম'],
  ['পি‘চম', 'পশ্চিম'],
  ['পশ্চমি', 'পশ্চিম'],
  ['Řমিক', 'শ্রমিক'],
  ['Ĵাইমারি', 'প্রাইমারি'],
  ['Ĵাইমারী', 'প্রাইমারী'],
  ['মস্ত্রিী', 'মিস্ত্রী'],
  ['িমűী', 'মিস্ত্রী'],
  ['ăাইভার', 'ড্রাইভার'],
  ['বলফিŏ', 'বলফিল্ড'],
  ['বল ফিŏ', 'বলফিল্ড'],
  ['বলিফŏ', 'বলফিল্ড'],
  ['অįাį', 'অন্যান্য'],
  ['রেজিেŢশন', 'রেজিস্ট্রেশন'],
  ['ম ডল', 'মণ্ডল'],
  ['মŒডল', 'মণ্ডল'],
  ['মডল', 'মণ্ডল'],
  ['মćল', 'মঙ্গল'],
  ['Ïমাড়ল', 'মোড়ল'],
  ['ÏমালËা', 'মোল্ল্যা'],
  ['ÏমাŌা', 'মোল্লা'],
  ['মলËা', 'মল্ল্যা'],
  ['িবśাস', 'বিশ্বাস'],
  ['বশ্বিাস', 'বিশ্বাস'],
  ['আ×ার', 'আক্তার'],
  ['মু×া', 'মুক্তা'],
  ['Ïমা×ার', 'মোক্তার'],
  ['আĺুল', 'আব্দুল'],
  ['আĺুর', 'আব্দুর'],
  ['আĺুস', 'আব্দুস'],
  ['আĺুŌাহ', 'আব্দুল্লাহ'],
  ['উėীন', 'উদ্দীন'],
  ['উিėন', 'উদ্দিন'],
  ['উদ্দনি', 'উদ্দীন'],
  ['িসয়ামėীন', 'সিয়ামদ্দীন'],
  ['িনয়ামėীন', 'নিয়ামদ্দীন'],
  ['রাõাক', 'রাজ্জাক'],
  ['সõাদ', 'সজ্জাদ'],
  ['Ïমাজা ফার', 'মোজাফ্ফর'],
  ['মোজােŇল', 'মোজাম্মেল'],
  ['আহেŇদ', 'আহম্মেদ'],
  ['মোহাŇাদ', 'মোহাম্মদ'],
  ['মোহাŇদ', 'মোহাম্মদ'],
  ['আļাস', 'আব্বাস'],
  ['জļার', 'জব্বার'],
  ['রাļানী', 'রাব্বানী'],
  ['সািļর', 'সাব্বির'],
  ['ƁƆল', 'রুহুল'],
  ['Ɓপভান', 'রূপভান'],
  ['Ɓপালী', 'রূপালী'],
  ['Ɓিপয়া', 'রুপিয়া'],
  ['রুপয়িা', 'রুপিয়া'],
  ['ſর', 'নূর'],
  ['ſƁল', 'নূরুল'],
  ['জাĨাত', 'জান্নাত'],
  ['Ĩাহার', 'ন্নাহার'],
  ['ƣলƀম', 'কুলসুম'],
  ['ƣėুস', 'কুদ্দুস'],
  ['ইয়াƣব', 'ইয়াকুব'],
  ['ƄÑল', 'শুক্কুর'],
  ['বÑার', 'বক্কার'],
  ['মÑা', 'মক্কা'],
  ['বÔ', 'বক্স'],
  ['খঁা', 'খাঁ'],
  ['চঁাদ', 'চাঁদ'],
  ['আঁিখ', 'আঁখি'],
  ['আলহাú', 'আলহাজ্ব'],
  ['সাēার', 'সাত্তার'],
  ['আēাপ', 'আত্তাপ'],
  ['মēাপ', 'মত্তাপ'],
  ['পė', 'পদ্ম'],
  ['পĚ', 'পদ্ম'],
  ['হĤকার', 'খন্দকার'],
  ['মাĤারী', 'মান্দারী'],
  ['ƀĤরী', 'সুন্দরী'],
  ['ƀিফয়া', 'সুফিয়া'],
  ['সুফয়িা', 'সুফিয়া'],
  ['আিńয়া', 'আছিয়া'],
  ['ƀলতানা', 'সুলতানা'],
  ['Ɔসনা', 'হুসনা'],
  ['Ɔদা', 'হুদা'],
  ['জƆরা', 'জহুরা'],
  ['তƆরা', 'তহুরা'],
  ['মাইেåট', 'মাইগ্রেট'],
  ['কতÎন', 'কর্তন'],
  ['চূড়াĢ', 'চূড়ান্ত'],
  ['অûল', 'অঞ্চল'],
  ['মêল', 'মঙ্গল'],
  ['জাহাêীর', 'জাহাঙ্গীর'],
];

const CHAR_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['ſ', 'নূ'],
  ['ƀ', 'সু'],
  ['Ɓ', 'রু'],
  ['ƣ', 'কু'],
  ['ĥ', 'ন্ম'],
  ['Ĥ', 'ন্দ'],
  ['Ĩ', 'ন্ন'],
  ['ė', 'দ্দ'],
  ['ś', 'শ্ব'],
  ['š', 'শ্ম'],
  ['Ō', 'ল্ল'],
  ['×', 'ক্ত'],
  ['ĺ', 'ব্দ'],
  ['õ', 'জ্জ'],
  ['ú', 'জ্জ্ব'],
  ['ē', 'ত্ত'],
  ['Ĕ', 'ত্র'],
  ['Ù', 'ক্ষ'],
  ['Ŧ', 'স্ক'],
  ['ž', 'স্ত'],
  ['Ž', 'গু'],
  ['ż', 'হ্য'],
  ['Ů', 'স্ব'],
  ['ĳ', 'প্ন'],
  ['Č', 'ভ্র'],
  ['ć', 'ঙ্গ'],
  ['ƌ', 'ন্ধ'],
  ['Ɗ', 'ব্দ'],
  ['ƒ', 'ন্দ্ব'],
  ['Ƅ', 'শু'],
  ['ƃ', 'দু'],
  ['Ɔ', 'হু'],
  ['Ƃ', 'রূ'],
  ['å', 'গ্র'],
  ['Ģ', 'ন্ত'],
  ['û', 'ঞ্চ'],
  ['ê', 'ঙ্গ'],
  ['ű', 'স্ত্রী'],
  ['Ñ', 'ক্ক'],
  ['Ô', 'ক্স'],
  ['Ŕ', 'শ্চ'],
  ['Ň', 'ম্ম'],
  ['ũ', 'স্ত'],
  ['Ř', 'শ্র'],
  ['Ĵ', 'প্র'],
  ['ļ', 'ব্ব'],
  ['Œ', 'ন্ড'],
  ['ę', 'দ্র'],
  ['ă', 'ড্র'],
  ['į', 'ন্য'],
  ['ŏ', 'ল্ড'],
  ['ï', 'চ্ছ'],
  ['ù', 'জ্জ্ব'],
  ['ń', 'ম্ব'],
  ['‘', 'স্প'],
  ['ƞ', 'ম্মদ'],
  ['Ţ', 'স্ট'],
  ['Ş', 'স্টা'],
  ['Ě', 'দ্ম'],
  ['Ľ', 'ব্র'],
  ['Ĳ', 'প্প'],
  ['Ā', 'ট্ট'],
  ['ě', 'দ্ম'],
  ['ř', 'শ্ম'],
  ['ņ', 'ম্র'],
  ['ū', 'স্ন'],
  ['Ť', 'স্ফ'],
  ['¡', 'ৎ'],
  ['ł', 'ম্প'],
  ['Đ', 'ত্ন'],
  ['ý', 'ঞ্জ'],
  ['Ǝ', 'স্ত'],
];

const CONS_PATTERN = '(?:ড়|ঢ়|য়|ড়|ঢ়|য়|[ক-হ])';
const RE_REPH = new RegExp(`(${CONS_PATTERN})Î`, 'g');
const RE_YA_PHALA = new RegExp(`(${CONS_PATTERN})Ë`, 'g');
const CLUSTER_PATTERN = `(${CONS_PATTERN}(?:্${CONS_PATTERN})*(?:্য|্র)?)`;
const RE_I_KAR = new RegExp(`ি${CLUSTER_PATTERN}`, 'g');
const RE_E_KAR = new RegExp(`[Ïে]${CLUSTER_PATTERN}`, 'g');
const RE_OI_KAR = new RegExp(`[Ðৈ]${CLUSTER_PATTERN}`, 'g');
const RE_TITLE_SPACE = /(মোছাঃ|মোসাঃ|মোঃ|মিঃ|মিসেস|ডাঃ|আলহাজ্ব)([^\s])/g;

export function bijoyToUnicode(input: string): string {
  if (!input) return '';

  let text = input.replace(/\x8e/g, ' ').replace(/\xa0/g, ' ');
  text = text.replace(/[\x00-\x09\x0b-\x1f\x7f\u200b\u200c\u200d]/g, ' ');
  text = text.replaceAll('◌্', '').replaceAll('◌', '');

  for (const [oldStr, newStr] of PRE_FIXES) {
    text = text.replaceAll(oldStr, newStr);
  }

  for (const [oldStr, newStr] of CHAR_REPLACEMENTS) {
    text = text.replaceAll(oldStr, newStr);
  }

  text = text.replace(RE_REPH, 'র্$1');
  text = text.replace(RE_YA_PHALA, '$1্য');
  text = text.replaceAll('সরদা“', 'সর্দার');

  text = text.replace(RE_I_KAR, '$1ি');
  text = text.replace(RE_E_KAR, '$1ে');
  text = text.replace(RE_OI_KAR, '$1ৈ');

  text = text.replaceAll('\u09c7\u09be', '\u09cb').replaceAll('\u09c7\u09d7', '\u09cc');
  text = text
    .replaceAll('বকৈারী', 'বৈকারী')
    .replaceAll('গৃহনিী', 'গৃহিণী')
    .replaceAll('শক্ষিক', 'শিক্ষক')
    .replaceAll('দনিমজুর', 'দিনমজুর')
    .replaceAll('বকোর', 'বেকার')
    .replaceAll('পশ্চমি', 'পশ্চিম');

  text = text.replace(RE_TITLE_SPACE, '$1 $2');
  text = text.replace(/\s+/g, ' ').trim();
  return text.normalize('NFC');
}

// ============================================================
// ২. PDF পেজ থেকে লাইন-ব্রেকসহ নির্ভুল টেক্সট এক্সট্রাকশন (Single & Multi-Column)
// ============================================================
interface PositionedItem {
  str: string;
  tx: number;
  ty: number;
  endX: number;
  hasEOL: boolean;
}

function groupPositionedItemsIntoLines(items: PositionedItem[]): string {
  if (items.length === 0) return '';

  // Sort strictly top-to-bottom (higher ty first), then left-to-right (lower tx first)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.ty - b.ty) > 2.6) return b.ty - a.ty;
    return a.tx - b.tx;
  });

  const lines: PositionedItem[][] = [];
  let currentLine: PositionedItem[] = [];
  let lineTy = sorted[0].ty;

  for (const item of sorted) {
    if (currentLine.length === 0) {
      currentLine.push(item);
      lineTy = item.ty;
    } else if (Math.abs(item.ty - lineTy) <= 2.6) {
      currentLine.push(item);
    } else {
      currentLine.sort((a, b) => a.tx - b.tx);
      lines.push(currentLine);
      currentLine = [item];
      lineTy = item.ty;
    }
  }
  if (currentLine.length > 0) {
    currentLine.sort((a, b) => a.tx - b.tx);
    lines.push(currentLine);
  }

  return lines
    .map((line) => {
      let rowText = '';
      let prevEndX = line[0].tx;
      for (let i = 0; i < line.length; i++) {
        const token = line[i];
        if (i === 0) {
          rowText += token.str;
        } else {
          const gap = token.tx - prevEndX;
          const needsSpace =
            gap > 2.2 && !rowText.endsWith(' ') && !token.str.startsWith(' ');
          rowText += (needsSpace ? ' ' : '') + token.str;
        }
        prevEndX = Math.max(prevEndX, token.endX);
      }
      return rowText.trimEnd();
    })
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

function detectColumnBoundsFromSerialStarts(items: PositionedItem[]): number[] {
  // Look for horizontal starting X coordinates of voter blocks (e.g. "০০১." / "০১২.")
  const serialXs: number[] = [];
  let topSerialY = -Infinity;

  for (const item of items) {
    if (/^[০-৯]{3,4}\./.test(item.str.trim())) {
      serialXs.push(item.tx);
      if (item.ty > topSerialY) topSerialY = item.ty;
    }
  }

  if (serialXs.length < 2) return [];

  const sortedXs = [...serialXs].sort((a, b) => a - b);
  const clusters: number[][] = [[sortedXs[0]]];
  for (let i = 1; i < sortedXs.length; i++) {
    const prevCluster = clusters[clusters.length - 1];
    const clusterMean = prevCluster.reduce((s, x) => s + x, 0) / prevCluster.length;
    if (sortedXs[i] - clusterMean > 85) {
      clusters.push([sortedXs[i]]);
    } else {
      prevCluster.push(sortedXs[i]);
    }
  }

  if (clusters.length <= 1) return [];

  const clusterMinXs = clusters.map((c) => Math.min(...c));
  const boundaries: number[] = [];
  for (let i = 1; i < clusterMinXs.length; i++) {
    // Slightly left of the next column's serial start X
    boundaries.push(clusterMinXs[i] - 12);
  }
  return boundaries;
}

async function extractPageText(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const content = await page.getTextContent();
  const positioned: PositionedItem[] = [];

  for (const rawItem of content.items) {
    if (!('str' in rawItem)) continue;
    const item = rawItem as TextItem;
    const str = item.str;
    if (!str || !str.replace(/\s+/g, '')) continue;
    const tx = item.transform?.[4] ?? 0;
    const ty = item.transform?.[5] ?? 0;
    const width = typeof item.width === 'number' ? item.width : 0;
    positioned.push({
      str,
      tx,
      ty,
      endX: tx + Math.max(width, 0),
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (positioned.length === 0) return '';

  const colBounds = detectColumnBoundsFromSerialStarts(positioned);
  if (colBounds.length === 0) {
    return groupPositionedItemsIntoLines(positioned);
  }

  // Keep page header lines positioned cleanly above the topmost voter block full-width
  const serialYs = positioned
    .filter((it) => /^[০-৯]{3,4}\./.test(it.str.trim()))
    .map((it) => it.ty);
  const topSerialY = serialYs.length > 0 ? Math.max(...serialYs) : Infinity;
  const headerCutoffY = topSerialY + 10;

  const headerItems: PositionedItem[] = [];
  const columnBuckets: PositionedItem[][] = Array.from(
    { length: colBounds.length + 1 },
    () => []
  );

  for (const item of positioned) {
    if (item.ty > headerCutoffY) {
      headerItems.push(item);
      continue;
    }
    let colIdx = 0;
    while (colIdx < colBounds.length && item.tx >= colBounds[colIdx]) {
      colIdx += 1;
    }
    columnBuckets[colIdx].push(item);
  }

  const parts: string[] = [];
  if (headerItems.length > 0) {
    const headerText = groupPositionedItemsIntoLines(headerItems);
    if (headerText) parts.push(headerText);
  }
  for (const bucket of columnBuckets) {
    if (bucket.length > 0) {
      const colText = groupPositionedItemsIntoLines(bucket);
      if (colText) parts.push(colText);
    }
  }

  return parts.join('\n');
}

// ============================================================
// ৩. পিডিএফ পার্সিং ও ১২/১৩ কলাম ভোটার ডেটা এক্সট্রাকশন
// ============================================================
const MIGRATED_MARKERS = ['মাইেåট', 'কতÎন', 'মাইগ্রেট', 'কর্তন'] as const;
const RE_ALLOWED_CHARS = /[^\u0980-\u09FF\s,./:\-()0-9]/;

export interface ParsedPdfBatchResult {
  voters: ParsedVoterImportRow[];
  fileSummaries: PdfFileSummary[];
  totalVoters: number;
  maleCount: number;
  femaleCount: number;
  migratedCount: number;
  duplicateCount: number;
  suspiciousRowCount: number;
  detectedWard: string;
  detectedAreaCode: string;
  detectedVoterArea: string;
}

export interface PdfParseProgress {
  currentFileIndex: number;
  totalFiles: number;
  fileName: string;
  currentPage: number;
  totalPages: number;
  extractedCount: number;
}

function cleanVal(val: string | undefined | null): string {
  return val ? String(val).trim() : '';
}

function isMigratedOrDeletedBlock(rawBlock: string): boolean {
  if (MIGRATED_MARKERS.some((marker) => rawBlock.includes(marker))) {
    return true;
  }
  const converted = bijoyToUnicode(rawBlock);
  return converted.includes('মাইগ্রেট') || converted.includes('কর্তন');
}

export async function parseVoterPdfFiles(
  files: File[],
  voteCenterName: string,
  fallbackLocation?: {
    ward?: string;
    voterAreaCode?: string;
  },
  onProgress?: (progress: PdfParseProgress) => void
): Promise<ParsedPdfBatchResult> {
  const safeVoteCenter = sanitizeCsvText(voteCenterName);
  const fallbackWard = sanitizeCsvText(fallbackLocation?.ward ?? '');
  const fallbackAreaCode = sanitizeCsvText(fallbackLocation?.voterAreaCode ?? '');

  const allVoters: ParsedVoterImportRow[] = [];
  const fileSummaries: PdfFileSummary[] = [];
  let maleCount = 0;
  let femaleCount = 0;
  let migratedCount = 0;
  let suspiciousRowCount = 0;

  let firstDetectedWard = '';
  let firstDetectedAreaCode = '';
  let firstDetectedVoterArea = '';

  for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
    const file = files[fileIdx];
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;

    const countBefore = allVoters.length;
    let fileMigratedCount = 0;

    let coverTextRaw = '';
    if (pdfDoc.numPages >= 1) {
      const coverPage = await pdfDoc.getPage(1);
      coverTextRaw = await extractPageText(coverPage);
    }
    const coverText = bijoyToUnicode(coverTextRaw);

    const isFemale =
      file.name.toUpperCase().includes('FEMALE') || coverText.includes('মহিলা');
    const gender = isFemale ? 'মহিলা' : 'পুরুষ';

    let ward = '';
    let areaCode = '';
    let voterArea = '';

    const wMatch = coverText.match(/ওয়ার্ড নম্বর.*?\s+([০-৯]+)/);
    if (wMatch) ward = wMatch[1].trim();

    const cMatch = coverText.match(/ভোটার এলাকার (?:নম্বর|কোড)\s*:?\s*([০-৯]{4})/);
    if (cMatch) areaCode = cMatch[1].trim();

    const aMatch = coverText.match(/ভোটার এলাকা\s+(.+?)\s+ভোটার এলাকার/);
    if (aMatch) voterArea = aMatch[1].trim();

    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      onProgress?.({
        currentFileIndex: fileIdx + 1,
        totalFiles: files.length,
        fileName: file.name,
        currentPage: pageNum,
        totalPages: pdfDoc.numPages,
        extractedCount: allVoters.length,
      });

      const page = await pdfDoc.getPage(pageNum);
      const rawText = pageNum === 1 ? coverTextRaw : await extractPageText(page);
      if (!rawText.trim()) continue;

      if (!ward) {
        const wm = rawText.match(/ওয়াডÎ নńর[^:]*:\s*([০-৯]+)/);
        if (wm) ward = wm[1].trim();
        else {
          const wmUni = bijoyToUnicode(rawText).match(/ওয়ার্ড নং[^:]*:\s*([০-৯]+)/);
          if (wmUni) ward = wmUni[1].trim();
        }
      }
      if (!areaCode) {
        const cm = rawText.match(/Ïভাটার এলাকার Ïকাড\s*:?\s*([০-৯]{4})/);
        if (cm) areaCode = cm[1].trim();
        else {
          const cmUni = bijoyToUnicode(rawText).match(
            /ভোটার এলাকার (?:কোড|নম্বর)\s*:?\s*([০-৯]{4})/
          );
          if (cmUni) areaCode = cmUni[1].trim();
        }
      }
      if (!voterArea) {
        const am = rawText.match(/Ïভাটার এলাকার নাম\s*:\s*([^\n]+)/);
        if (am) voterArea = bijoyToUnicode(am[1].trim());
      }

      const blocks = rawText.split(/\n(?=[০-৯]{3,4}\.\s*)/);

      for (const rawBlock of blocks) {
        const block = rawBlock.trim();
        if (!block) continue;

        const serialM = block.match(/^([০-৯]{3,4})\./);
        if (!serialM) continue;

        const serial = cleanVal(serialM[1]);
        const effectiveWard = ward || fallbackWard;
        const effectiveAreaCode = areaCode || fallbackAreaCode;

        // মাইগ্রেট বা কর্তন সংক্রান্ত বাধ্যতামূলক নিয়ম:
        // কোনো ব্লক বাদ না দিয়ে ভোটার ক্রমিক ঠিক রেখে ভোটার নাম "মাইগ্রেট/কর্তন" বসাতে হবে
        if (isMigratedOrDeletedBlock(block)) {
          const vnoM = block.match(/নং:\s*([০-৯]+)/);
          const fatherM = block.match(/(?:িপতা|পিতা):\s*([^\n]+)/);
          const motherM = block.match(/মাতা:\s*([^\n]+)/);
          const occDobM = block.match(
            /(?:Ïপশা|পেশা):\s*([^\n]*?),\s*(?:জĥ তািরখ|জন্ম তারিখ):\s*([০-৯/]+)/
          );

          const centerIndex = allVoters.length + 1;
          const serialNumeric = parseSerialInteger(serial, centerIndex);

          allVoters.push({
            votingCenter: safeVoteCenter,
            gender,
            ward: effectiveWard,
            voterSerial: serial,
            centerIndex,
            serialNumeric,
            name: 'মাইগ্রেট/কর্তন',
            voterNo: vnoM ? cleanVal(vnoM[1]) : '',
            fatherName: fatherM ? bijoyToUnicode(fatherM[1].trim()) : '',
            motherName: motherM ? bijoyToUnicode(motherM[1].trim()) : '',
            dateOfBirth: occDobM ? cleanVal(occDobM[2]) : '',
            address: '',
            occupation: occDobM ? bijoyToUnicode(occDobM[1].trim()) : '',
            voterArea,
            voterAreaCode: effectiveAreaCode,
          });

          if (gender === 'মহিলা') femaleCount += 1;
          else maleCount += 1;
          migratedCount += 1;
          fileMigratedCount += 1;
          continue;
        }

        if (!block.includes('নাম:') || !block.includes('নং:')) {
          continue;
        }

        const nameM = block.match(/নাম:\s*([^\n]+)/);
        const vnoM = block.match(/নং:\s*([০-৯]+)/);
        const fatherM = block.match(/(?:িপতা|পিতা):\s*([^\n]+)/);
        const motherM = block.match(/মাতা:\s*([^\n]+)/);
        const occDobM = block.match(
          /(?:Ïপশা|পেশা):\s*([^\n]*?),\s*(?:জĥ তািরখ|জন্ম তারিখ):\s*([০-৯/]+)/
        );
        const addrM = block.match(/(?:িঠকানা|ঠিকানা):\s*([\s\S]+)/);

        const name = nameM ? bijoyToUnicode(nameM[1].trim()) : '';
        const vno = vnoM ? cleanVal(vnoM[1]) : '';
        const father = fatherM ? bijoyToUnicode(fatherM[1].trim()) : '';
        const mother = motherM ? bijoyToUnicode(motherM[1].trim()) : '';
        const occ = occDobM ? bijoyToUnicode(occDobM[1].trim()) : '';
        const dob = occDobM ? cleanVal(occDobM[2]) : '';

        let addrRaw = addrM ? addrM[1].replace(/\n/g, ' ').trim() : '';
        addrRaw = addrRaw.replace(/\s*[০-৯]+\s*Ïরিজে.*$/, '');
        addrRaw = addrRaw.replace(/\s+[০-৯]+$/, '');
        let addr = bijoyToUnicode(addrRaw);
        addr = addr.replace(/^(?:নাই\s*,?\s*|[,.\s]+)+/, '').trim();

        const centerIndex = allVoters.length + 1;
        const serialNumeric = parseSerialInteger(serial, centerIndex);

        if (
          [name, father, mother, addr, occ].some((val) => RE_ALLOWED_CHARS.test(val))
        ) {
          suspiciousRowCount += 1;
        }

        allVoters.push({
          votingCenter: safeVoteCenter,
          gender,
          ward: effectiveWard,
          voterSerial: serial,
          centerIndex,
          serialNumeric,
          name,
          voterNo: vno,
          fatherName: father,
          motherName: mother,
          dateOfBirth: dob,
          address: addr,
          occupation: occ,
          voterArea,
          voterAreaCode: effectiveAreaCode,
        });

        if (gender === 'মহিলা') femaleCount += 1;
        else maleCount += 1;
      }
    }

    const foundInFile = allVoters.length - countBefore;
    const finalFileWard = ward || fallbackWard;
    const finalFileAreaCode = areaCode || fallbackAreaCode;

    if (!firstDetectedWard && finalFileWard) firstDetectedWard = finalFileWard;
    if (!firstDetectedAreaCode && finalFileAreaCode) {
      firstDetectedAreaCode = finalFileAreaCode;
    }
    if (!firstDetectedVoterArea && voterArea) {
      firstDetectedVoterArea = voterArea;
    }

    fileSummaries.push({
      fileName: file.name,
      gender,
      ward: finalFileWard,
      areaCode: finalFileAreaCode,
      voterArea,
      voterCount: foundInFile,
      migratedCount: fileMigratedCount,
    });
  }

  // Count duplicates by (voterNo + gender), ignoring blank migrated rows
  const seenKeys = new Set<string>();
  let duplicateCount = 0;
  for (const row of allVoters) {
    if (!row.voterNo) continue;
    const key = `${row.voterNo}|${row.gender}`;
    if (seenKeys.has(key)) {
      duplicateCount += 1;
    } else {
      seenKeys.add(key);
    }
  }

  return {
    voters: allVoters,
    fileSummaries,
    totalVoters: allVoters.length,
    maleCount,
    femaleCount,
    migratedCount,
    duplicateCount,
    suspiciousRowCount,
    detectedWard: firstDetectedWard || fallbackWard,
    detectedAreaCode: firstDetectedAreaCode || fallbackAreaCode,
    detectedVoterArea: firstDetectedVoterArea,
  };
}
