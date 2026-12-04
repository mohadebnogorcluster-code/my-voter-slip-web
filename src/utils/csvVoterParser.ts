import { banglaToEnglishDigits } from './slipHelpers';

export interface ParsedVoterImportRow {
  votingCenter: string;
  gender: string;
  ward: string;
  voterSerial: string;
  centerIndex: number;
  serialNumeric: number;
  name: string;
  voterNo: string;
  fatherName: string;
  motherName: string;
  dateOfBirth: string;
  address: string;
  occupation: string;
  voterArea: string;
  voterAreaCode: string;
}

type CsvMappedField = keyof Omit<
  ParsedVoterImportRow,
  'centerIndex' | 'serialNumeric'
>;

/**
 * Strips invisible Unicode characters (ZWNJ \u200c, ZWJ \u200d, ZWSP \u200b,
 * BOM \uFEFF, directional marks, soft hyphens), collapses extra whitespace,
 * normalizes NFC, and preserves leading zeros (e.g., "০০১" stays "০০১").
 */
export function sanitizeCsvText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .normalize('NFC')
    .replace(/[\u200B-\u200F\u202A-\u202E\uFEFF\u00AD]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates a deterministic, Firestore-rule-compliant document ID (^[a-zA-Z0-9_-]{1,128}$)
 * from Division, District, Upazila, Union, Ward, and Center Name.
 */
export function buildDeterministicCenterId(
  division: string,
  district: string,
  upazila: string,
  union: string,
  ward: string,
  centerName: string
): string {
  const canonical = [division, district, upazila, union, ward, centerName]
    .map((part) => sanitizeCsvText(part).toLowerCase())
    .join('|');

  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `ctr_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

const HEADER_ALIASES: Record<CsvMappedField, string[]> = {
  votingCenter: [
    'ভোটকেন্দ্র',
    'ভোটকেন্দ্রেরনাম',
    'votingcenter',
    'voting_center',
    'pollingcenter',
    'polling_center',
    'centername',
  ],
  gender: ['লিঙ্গ', 'gender', 'sex'],
  ward: [
    'ওয়ার্ড',
    'ওয়ার্ড',
    'ওয়ার্ডঃ',
    'ওয়ার্ডঃ',
    'ওয়ার্ডনং',
    'ওয়ার্ডনং',
    'ওয়ার্ডনম্বর',
    'ওয়ার্ডনম্বর',
    'ওয়ার্ডনংঃ',
    'ward',
    'wardno',
    'ward_no',
    'wardnumber',
  ],
  voterSerial: [
    'ভোটারক্রমিক',
    'ভোটারক্রমিকনং',
    'ভোটারক্রমিকনম্বর',
    'voterserial',
    'voter_serial',
    'serialno',
    'serial_no',
    'serial',
    'sl',
    'sl_no',
    'ক্রম',
    'ক্রমিক',
    'ক্রমিকনং',
    'ক্রমিকনম্বর',
    'সিরিয়াল',
  ],
  name: ['ভোটারনাম', 'ভোটারেরনাম', 'নাম', 'name', 'votername', 'voter_name'],
  voterNo: [
    'ভোটারনম্বর',
    'ভোটারনং',
    'voterno',
    'voter_no',
    'voterid',
    'voter_id',
    'nid',
    'আইডি',
  ],
  fatherName: [
    'পিতারনাম',
    'পিতা',
    'পিতাস্বামী',
    'স্বামীরনাম',
    'fathername',
    'father_name',
    'father',
    'husband',
  ],
  motherName: ['মাতারনাম', 'মাতা', 'mothername', 'mother_name', 'mother'],
  dateOfBirth: [
    'জন্মতারিখ',
    'dateofbirth',
    'date_of_birth',
    'dob',
    'birthdate',
  ],
  address: ['ঠিকানা', 'গ্রাম', 'address'],
  occupation: ['পেশা', 'occupation', 'profession'],
  voterArea: ['ভোটারএলাকা', 'এলাকা', 'voterarea', 'voter_area', 'area'],
  voterAreaCode: [
    'ভোটারএলাকাকোড',
    'ভোটারএলাকারকোড',
    'ভোটারএলাকানং',
    'ভোটারএলাকানম্বর',
    'এলাকাকোড',
    'এলাকারকোড',
    'কোড',
    'voterareacode',
    'voter_area_code',
    'areacode',
    'area_code',
    'code',
  ],
};

function normalizeHeaderKey(raw: string): string {
  return sanitizeCsvText(raw)
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\-_:./()ঃ]+/g, '');
}

function matchHeaderField(header: string): CsvMappedField | null {
  const norm = normalizeHeaderKey(header);
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const normalizedAliases = aliases.map((a) => normalizeHeaderKey(a));
    if (normalizedAliases.includes(norm)) {
      return field as CsvMappedField;
    }
  }
  return null;
}

export function parseSerialInteger(serialStr: string, fallbackIndex: number): number {
  const englishDigitsOnly = banglaToEnglishDigits(sanitizeCsvText(serialStr)).replace(
    /\D/g,
    ''
  );
  if (!englishDigitsOnly) return fallbackIndex;
  const parsed = parseInt(englishDigitsOnly, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallbackIndex;
}

/**
 * RFC-4180 compliant CSV parser handling quoted fields, embedded commas, and newlines.
 */
export function parseCsvMatrix(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      if (current.trim() === '=') {
        current = '';
      }
      inQuotes = true;
    } else if (ch === ',') {
      row.push(sanitizeCsvText(current));
      current = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(sanitizeCsvText(current));
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      current = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(sanitizeCsvText(current));
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.length > 0 || row.length > 0) {
    row.push(sanitizeCsvText(current));
    if (row.some((cell) => cell !== '')) rows.push(row);
  }

  return rows;
}

export function unwrapExcelFormulaText(val: string): string {
  const trimmed = val.trim();
  const quotedMatch = trimmed.match(/^=\s*"(.*)"$/);
  if (quotedMatch) return quotedMatch[1].trim();
  const bareFormulaMatch = trimmed.match(/^=([0-9০-৯A-Za-z._/\-\s]+)$/);
  if (bareFormulaMatch) return bareFormulaMatch[1].trim();
  return trimmed;
}

export function parseVoterCsvText(csvText: string): ParsedVoterImportRow[] {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    throw new Error(
      'CSV ফাইলে অন্তত একটি হেডার সারি (Column Header) এবং কমপক্ষে একটি ভোটার সারি থাকতে হবে।'
    );
  }

  const headers = matrix[0];
  const columnMap = headers.map((h) => matchHeaderField(h));
  const hasAnyRecognizedHeader = columnMap.some((f) => f !== null);
  if (!hasAnyRecognizedHeader) {
    throw new Error(
      'CSV ফাইলের কলাম হেডার চেনা যায়নি। নমুনা CSV ডাউনলোড করে সঠিক ১৩টি বাংলা কলাম হেডার ব্যবহার করুন।'
    );
  }

  const results: ParsedVoterImportRow[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (cells.every((c) => !sanitizeCsvText(c))) continue;

    const record: Record<string, string> = {};
    columnMap.forEach((field, idx) => {
      if (field && cells[idx] !== undefined) {
        record[field] = sanitizeCsvText(unwrapExcelFormulaText(cells[idx]));
      }
    });

    const name = record.name || '';
    const voterNo = record.voterNo || '';
    if (!name && !voterNo) continue;

    const centerIndex = results.length + 1;
    // Preserve exact voterSerial string (including leading zeros like "০০১"), never overwrite with centerIndex
    const voterSerial = (record.voterSerial || '').slice(0, 40);
    const serialNumeric = parseSerialInteger(voterSerial, centerIndex);

    results.push({
      votingCenter: record.votingCenter || '',
      gender: record.gender || '',
      ward: record.ward || '',
      voterSerial,
      centerIndex,
      serialNumeric,
      name,
      voterNo,
      fatherName: record.fatherName || '',
      motherName: record.motherName || '',
      dateOfBirth: record.dateOfBirth || '',
      address: record.address || '',
      occupation: record.occupation || '',
      voterArea: record.voterArea || '',
      voterAreaCode: record.voterAreaCode || '',
    });
  }

  if (results.length === 0) {
    throw new Error('CSV ফাইল থেকে কোনো বৈধ ভোটার তথ্য পাওয়া যায়নি।');
  }

  return results;
}

export const VOTER_CSV_HEADERS = [
  'ভোট কেন্দ্র',
  'লিঙ্গ',
  'ওয়ার্ড',
  'ভোটার ক্রমিক',
  'ভোটার নাম',
  'ভোটার নম্বর',
  'পিতার নাম',
  'মাতার নাম',
  'জন্ম তারিখ',
  'ঠিকানা',
  'পেশা',
  'ভোটার এলাকা',
  'ভোটার এলাকা কোড',
] as const;

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function formatExcelProtectedCsvValue(raw: string): string {
  const cleaned = sanitizeCsvText(raw);
  if (!cleaned) return '';
  return `="${cleaned}"`;
}

export interface VoterCsvExportSource {
  votingCenter?: string;
  centerName?: string;
  gender?: string;
  ward?: string;
  voterSerial?: string;
  serialNo?: string;
  name?: string;
  voterNo?: string;
  fatherName?: string;
  motherName?: string;
  dateOfBirth?: string;
  address?: string;
  occupation?: string;
  voterArea?: string;
  voterAreaCode?: string;
}

/**
 * Generates a UTF-8 BOM CSV with the exact 13 Bangla columns and wraps
 * "ভোটার নম্বর", "ভোটার এলাকা কোড", and "ভোটার ক্রমিক" as ="value"
 * so Excel never converts long IDs to E+11 scientific notation or drops leading zeros.
 */
export function exportVotersToCsvContent(
  rows: VoterCsvExportSource[],
  overrideCenterName?: string
): string {
  const lines: string[] = [VOTER_CSV_HEADERS.map(escapeCsvCell).join(',')];

  for (const row of rows) {
    const centerLabel = sanitizeCsvText(
      overrideCenterName || row.votingCenter || row.centerName || ''
    );
    const serialRaw = sanitizeCsvText(row.voterSerial || row.serialNo || '');
    const voterNoRaw = sanitizeCsvText(row.voterNo || '');
    const areaCodeRaw = sanitizeCsvText(row.voterAreaCode || '');

    const cols = [
      centerLabel,
      sanitizeCsvText(row.gender || ''),
      sanitizeCsvText(row.ward || ''),
      formatExcelProtectedCsvValue(serialRaw),
      sanitizeCsvText(row.name || ''),
      formatExcelProtectedCsvValue(voterNoRaw),
      sanitizeCsvText(row.fatherName || ''),
      sanitizeCsvText(row.motherName || ''),
      sanitizeCsvText(row.dateOfBirth || ''),
      sanitizeCsvText(row.address || ''),
      sanitizeCsvText(row.occupation || ''),
      sanitizeCsvText(row.voterArea || ''),
      formatExcelProtectedCsvValue(areaCodeRaw),
    ];

    lines.push(cols.map(escapeCsvCell).join(','));
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export const SAMPLE_VOTER_CSV_CONTENT =
  '\uFEFFভোট কেন্দ্র,লিঙ্গ,ওয়ার্ড,ভোটার ক্রমিক,ভোটার নাম,ভোটার নম্বর,পিতার নাম,মাতার নাম,জন্ম তারিখ,ঠিকানা,পেশা,ভোটার এলাকা,ভোটার এলাকা কোড\n' +
  'আগরদাঁড়ি সরকারি প্রাথমিক বিদ্যালয়,পুরুষ,০৪,="০০১",মোঃ রহিম মিয়া,="8765432100001",মোঃ করিম উদ্দিন,মোছাঃ আমেনা বেগম,01/01/1985,পূর্ব পাড়া,কৃষি,পূর্ব পাড়া,="০৪৫৬"\n' +
  'আগরদাঁড়ি সরকারি প্রাথমিক বিদ্যালয়,মহিলা,০৪,="০০২",মোছাঃ খাদিজা খাতুন,="8765432100002",মোঃ জব্বার আলী,মোছাঃ রোকেয়া বেগম,12/05/1990,মধ্য পাড়া,গৃহিণী,মধ্য পাড়া,="০৪৫৬"\n';

