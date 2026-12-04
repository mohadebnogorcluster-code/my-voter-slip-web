import {
  equalTo,
  get,
  orderByChild,
  query,
  ref,
  remove,
  set,
  update,
  type Database,
} from 'firebase/database';
import type {
  AccessScopeLevel,
  PollingCenter,
  SeatPlanRecord,
  SlipPrintConfig,
  UserRequest,
  UserRequestStatus,
  VoterRecord,
} from '../types/schema';
import {
  buildDeterministicCenterId,
  parseSerialInteger,
  sanitizeCsvText,
  unwrapExcelFormulaText,
} from './csvVoterParser';
import {
  banglaToEnglishDigits,
  matchesGenderLabel,
  parseSerialNumber,
  sanitizeSymbolName,
  toTimestampMillis,
} from './slipHelpers';

const CACHE_VOTERS_KEY = 'voterslip_rtdb_voters_v1';
const CACHE_CENTERS_KEY = 'voterslip_rtdb_centers_v1';
const CACHE_USERS_KEY = 'voterslip_rtdb_users_v1';
const CACHE_SEAT_PLANS_KEY = 'voterslip_rtdb_seat_plans_v1';

function isVoterObject(val: unknown): val is Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return (
    'name' in obj ||
    'voterName' in obj ||
    'voterNo' in obj ||
    'voterSerial' in obj ||
    'serialNo' in obj
  );
}

function normalizeRtdbFieldKey(key: string): string {
  return key
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\-_:./()ঃ]+/g, '');
}

function pickRtdbText(raw: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = raw[key];
    if (val !== null && val !== undefined) {
      const cleaned = unwrapExcelFormulaText(sanitizeCsvText(val));
      if (cleaned) return cleaned;
    }
  }
  const normalizedTargets = keys.map(normalizeRtdbFieldKey);
  const rawEntries = Object.entries(raw);
  for (const target of normalizedTargets) {
    for (const [rawKey, val] of rawEntries) {
      if (val === null || val === undefined) continue;
      if (normalizeRtdbFieldKey(rawKey) === target) {
        const cleaned = unwrapExcelFormulaText(sanitizeCsvText(val));
        if (cleaned) return cleaned;
      }
    }
  }
  return '';
}

export function normalizeAreaCodeKey(raw?: string | null): string {
  return banglaToEnglishDigits(unwrapExcelFormulaText(sanitizeCsvText(raw ?? ''))).trim();
}

export function splitAreaCodeTokens(raw?: string | null): string[] {
  const cleaned = unwrapExcelFormulaText(sanitizeCsvText(raw ?? ''));
  if (!cleaned) return [];
  const parts = cleaned
    .split(/[,;|/\n]+/)
    .map((p) => unwrapExcelFormulaText(sanitizeCsvText(p)))
    .filter(Boolean);
  const dedup = new Map<string, string>();
  for (const part of parts) {
    const k = normalizeAreaCodeKey(part);
    if (k && !dedup.has(k)) {
      dedup.set(k, part);
    }
  }
  return Array.from(dedup.values());
}

export function mergeUniqueAreaCodes(
  codes: Array<string | null | undefined>
): string {
  const dedup = new Map<string, string>();
  for (const item of codes) {
    for (const token of splitAreaCodeTokens(item)) {
      const k = normalizeAreaCodeKey(token);
      if (k && !dedup.has(k)) {
        dedup.set(k, token);
      }
    }
  }
  return Array.from(dedup.values()).join(', ');
}

function normalizeVoterEntry(
  id: string,
  rtdbPath: string,
  raw: Record<string, unknown>,
  fallbackCenterId?: string
): VoterRecord {
  const division = String(raw.division ?? '').trim();
  const district = String(raw.district ?? '').trim();
  const upazila = String(raw.upazila ?? '').trim();
  const union = String(raw.union ?? '').trim();
  const ward = pickRtdbText(raw, [
    'ward',
    'wardNo',
    'ward_no',
    'wardNumber',
    'ওয়ার্ড',
    'ওয়ার্ড',
    'ওয়ার্ড নং',
    'ওয়ার্ড নং',
    'ওয়ার্ড নম্বর',
  ]);
  const centerName = String(raw.centerName ?? raw.votingCenter ?? '').trim();
  const votingCenter = String(raw.votingCenter ?? raw.centerName ?? '').trim();

  const resolvedCenterId =
    String(raw.centerId ?? fallbackCenterId ?? '').trim() ||
    buildDeterministicCenterId(
      division,
      district,
      upazila,
      union,
      ward,
      centerName || votingCenter || 'default-center'
    );

  const rawSerial = unwrapExcelFormulaText(
    sanitizeCsvText(raw.voterSerial ?? raw.serialNo ?? '')
  );
  const numeric =
    typeof raw.serialNumeric === 'number' && Number.isFinite(raw.serialNumeric)
      ? raw.serialNumeric
      : parseSerialNumber(rawSerial || (raw.centerIndex as number | undefined));

  const voterArea = pickRtdbText(raw, [
    'voterArea',
    'voter_area',
    'area',
    'ভোটার এলাকা',
  ]);
  const voterAreaCode = pickRtdbText(raw, [
    'voterAreaCode',
    'areaCode',
    'voter_area_code',
    'area_code',
    'code',
    'ভোটার এলাকা কোড',
    'ভোটার এলাকার কোড',
    'ভোটার এলাকা নং',
    'এলাকা কোড',
    'এলাকার কোড',
    'কোড',
  ]);

  return {
    id,
    rtdbPath,
    centerId: resolvedCenterId,
    division,
    district,
    upazila,
    union,
    ward,
    centerName: centerName || votingCenter,
    votingCenter: votingCenter || centerName,
    voterArea,
    voterAreaCode,
    voterSerial: rawSerial,
    centerIndex:
      typeof raw.centerIndex === 'number' ? raw.centerIndex : undefined,
    serialNo: unwrapExcelFormulaText(sanitizeCsvText(raw.serialNo ?? rawSerial)),
    serialNumeric: numeric,
    name: String(raw.name ?? raw.voterName ?? '').trim(),
    voterNo: unwrapExcelFormulaText(sanitizeCsvText(raw.voterNo ?? '')),
    fatherName: String(raw.fatherName ?? '').trim(),
    motherName: String(raw.motherName ?? '').trim(),
    gender: String(raw.gender ?? '').trim(),
    dateOfBirth: String(raw.dateOfBirth ?? '').trim(),
    address: String(raw.address ?? '').trim(),
    occupation: String(raw.occupation ?? '').trim(),
    buildingName: raw.buildingName ? String(raw.buildingName) : '',
    roomNumber: raw.roomNumber ? String(raw.roomNumber) : '',
    createdAt: (raw.createdAt as VoterRecord['createdAt']) ?? null,
  };
}

/**
 * Safely parses RTDB `voters` node regardless of whether records are stored
 * flat (`voters/{voterId}`), grouped by center (`voters/{centerId}/{voterId}`),
 * or as an array. Returns [] on null/empty snapshot.
 */
export function parseRtdbVotersSnapshot(rawVal: unknown): VoterRecord[] {
  if (!rawVal) return [];
  const results: VoterRecord[] = [];

  if (Array.isArray(rawVal)) {
    rawVal.forEach((item, idx) => {
      if (isVoterObject(item)) {
        results.push(normalizeVoterEntry(String(idx), `voters/${idx}`, item));
      }
    });
    return results;
  }

  if (typeof rawVal !== 'object') return [];
  const entries = Object.entries(rawVal as Record<string, unknown>);

  for (const [key, val] of entries) {
    if (!val || typeof val !== 'object') continue;
    if (isVoterObject(val)) {
      results.push(normalizeVoterEntry(key, `voters/${key}`, val));
    } else if (Array.isArray(val)) {
      val.forEach((child, idx) => {
        if (isVoterObject(child)) {
          results.push(
            normalizeVoterEntry(String(idx), `voters/${key}/${idx}`, child, key)
          );
        }
      });
    } else {
      const childEntries = Object.entries(val as Record<string, unknown>);
      for (const [childKey, childVal] of childEntries) {
        if (isVoterObject(childVal)) {
          results.push(
            normalizeVoterEntry(
              childKey,
              `voters/${key}/${childKey}`,
              childVal,
              key
            )
          );
        }
      }
    }
  }

  results.sort((a, b) => (a.serialNumeric ?? 0) - (b.serialNumeric ?? 0));
  return results;
}

/**
 * Builds the PollingCenter[] directory from explicit `settings/centers` metadata
 * and automatically merges/derives any centers discovered in `voters`.
 */
export function buildCentersList(
  voters: VoterRecord[],
  explicitCentersRaw?: unknown
): PollingCenter[] {
  const map = new Map<string, PollingCenter>();

  if (explicitCentersRaw && typeof explicitCentersRaw === 'object') {
    Object.entries(explicitCentersRaw as Record<string, unknown>).forEach(
      ([id, val]) => {
        if (!val || typeof val !== 'object') return;
        const rawObj = val as Record<string, unknown>;
        const c = val as Partial<PollingCenter>;
        map.set(id, {
          id,
          division: String(c.division ?? '').trim(),
          district: String(c.district ?? '').trim(),
          upazila: String(c.upazila ?? '').trim(),
          union: String(c.union ?? '').trim(),
          ward: pickRtdbText(rawObj, [
            'ward',
            'wardNo',
            'ward_no',
            'wardNumber',
            'ওয়ার্ড',
            'ওয়ার্ড',
            'ওয়ার্ড নং',
          ]),
          centerName: String(c.centerName ?? c.votingCenter ?? '').trim(),
          votingCenter: String(c.votingCenter ?? c.centerName ?? '').trim(),
          voterAreaCode: pickRtdbText(rawObj, [
            'voterAreaCode',
            'areaCode',
            'voter_area_code',
            'area_code',
            'code',
            'ভোটার এলাকা কোড',
            'ভোটার এলাকার কোড',
            'এলাকা কোড',
            'কোড',
          ]),
          totalVoters: Number(c.totalVoters ?? 0),
          maleCount: Number(c.maleCount ?? 0),
          femaleCount: Number(c.femaleCount ?? 0),
          uploadedByUid: String(c.uploadedByUid ?? ''),
          createdAt: c.createdAt ?? null,
          updatedAt: c.updatedAt ?? null,
        });
      }
    );
  }

  const voterCounts = new Map<
    string,
    {
      total: number;
      male: number;
      female: number;
      sample: VoterRecord;
      firstWard: string;
      areaCodes: string[];
    }
  >();

  for (const v of voters) {
    const cid = v.centerId;
    if (!cid) continue;
    let entry = voterCounts.get(cid);
    if (!entry) {
      entry = {
        total: 0,
        male: 0,
        female: 0,
        sample: v,
        firstWard: v.ward?.trim() || '',
        areaCodes: v.voterAreaCode?.trim() ? [v.voterAreaCode.trim()] : [],
      };
      voterCounts.set(cid, entry);
    } else {
      if (!entry.firstWard && v.ward?.trim()) {
        entry.firstWard = v.ward.trim();
      }
      if (v.voterAreaCode?.trim()) {
        entry.areaCodes.push(v.voterAreaCode.trim());
      }
    }
    entry.total += 1;
    if (matchesGenderLabel(v.gender, 'মহিলা')) {
      entry.female += 1;
    } else if (matchesGenderLabel(v.gender, 'পুরুষ')) {
      entry.male += 1;
    }
  }

  voterCounts.forEach(
    ({ total, male, female, sample, firstWard, areaCodes }, cid) => {
      const mergedVoterAreaCode = mergeUniqueAreaCodes(areaCodes);
      const existing = map.get(cid);
      if (existing) {
        existing.totalVoters = total;
        existing.maleCount = male;
        existing.femaleCount = female;
        if (!existing.ward && firstWard) {
          existing.ward = firstWard;
        }
        existing.voterAreaCode = mergeUniqueAreaCodes([
          existing.voterAreaCode,
          mergedVoterAreaCode,
        ]);
      } else {
        map.set(cid, {
          id: cid,
          division: sample.division,
          district: sample.district,
          upazila: sample.upazila,
          union: sample.union,
          ward: firstWard || sample.ward,
          centerName: sample.centerName || sample.votingCenter || 'ভোট কেন্দ্র',
          votingCenter: sample.votingCenter || sample.centerName || 'ভোট কেন্দ্র',
          voterAreaCode: mergedVoterAreaCode,
          totalVoters: total,
          maleCount: male,
          femaleCount: female,
          uploadedByUid: '',
          createdAt: sample.createdAt,
          updatedAt: sample.createdAt,
        });
      }
    }
  );

  const list = Array.from(map.values());
  list.sort((a, b) =>
    (a.centerName || a.votingCenter || '').localeCompare(
      b.centerName || b.votingCenter || ''
    )
  );
  return list;
}

/**
 * Ensures every VoterRecord preserves its CSV/DB-imported `ward` and `voterAreaCode`,
 * falling back to its center metadata (`settings/centers`) or sibling center rows when missing.
 */
export function enrichVotersWithCenters(
  voters: VoterRecord[],
  centers: PollingCenter[]
): VoterRecord[] {
  if (voters.length === 0) return voters;
  const centerById = new Map<string, PollingCenter>();
  for (const c of centers) {
    if (c.id) centerById.set(c.id, c);
  }

  const siblingMeta = new Map<string, { ward: string; voterAreaCode: string }>();
  for (const v of voters) {
    if (!v.centerId) continue;
    const cur = siblingMeta.get(v.centerId) ?? { ward: '', voterAreaCode: '' };
    const cleanWard = unwrapExcelFormulaText(sanitizeCsvText(v.ward));
    const cleanAreaCode = unwrapExcelFormulaText(sanitizeCsvText(v.voterAreaCode));
    if (!cur.ward && cleanWard) cur.ward = cleanWard;
    if (!cur.voterAreaCode && cleanAreaCode) cur.voterAreaCode = cleanAreaCode;
    siblingMeta.set(v.centerId, cur);
  }

  let anyChanged = false;
  const enriched = voters.map((v) => {
    const center = v.centerId ? centerById.get(v.centerId) : undefined;
    const sibling = v.centerId ? siblingMeta.get(v.centerId) : undefined;

    const cleanOwnWard = unwrapExcelFormulaText(sanitizeCsvText(v.ward));
    const cleanOwnCode = unwrapExcelFormulaText(sanitizeCsvText(v.voterAreaCode));

    const resolvedWard =
      cleanOwnWard ||
      unwrapExcelFormulaText(sanitizeCsvText(center?.ward ?? '')) ||
      sibling?.ward ||
      '';
    const resolvedAreaCode =
      cleanOwnCode ||
      unwrapExcelFormulaText(sanitizeCsvText(center?.voterAreaCode ?? '')) ||
      sibling?.voterAreaCode ||
      '';
    const resolvedUnion = sanitizeCsvText(v.union) || sanitizeCsvText(center?.union ?? '');

    if (
      resolvedWard === v.ward &&
      resolvedAreaCode === (v.voterAreaCode ?? '') &&
      resolvedUnion === v.union
    ) {
      return v;
    }

    anyChanged = true;
    return {
      ...v,
      ward: resolvedWard,
      voterAreaCode: resolvedAreaCode,
      union: resolvedUnion,
    };
  });

  return anyChanged ? enriched : voters;
}

export interface IncomingUploadVoterInput {
  votingCenter?: unknown;
  gender?: unknown;
  ward?: unknown;
  voterSerial?: unknown;
  serialNo?: unknown;
  serialNumeric?: unknown;
  name?: unknown;
  voterNo?: unknown;
  fatherName?: unknown;
  motherName?: unknown;
  dateOfBirth?: unknown;
  address?: unknown;
  occupation?: unknown;
  voterArea?: unknown;
  voterAreaCode?: unknown;
}

/**
 * Generates a deterministic deduplication key within a polling center.
 * Uses normalized Voter No / NID when present, otherwise gender + serial + name.
 */
export function buildVoterDedupKey(row: {
  voterNo?: string;
  gender?: string;
  voterSerial?: string;
  serialNo?: string;
  name?: string;
}): string {
  const cleanVoterNo = banglaToEnglishDigits(
    unwrapExcelFormulaText(sanitizeCsvText(row.voterNo ?? ''))
  ).replace(/[^0-9A-Za-z]/g, '');

  if (cleanVoterNo && cleanVoterNo !== '0') {
    return `nid:${cleanVoterNo.toLowerCase()}`;
  }

  const gRaw = sanitizeCsvText(row.gender ?? '');
  const normGender = matchesGenderLabel(gRaw, 'মহিলা')
    ? 'f'
    : matchesGenderLabel(gRaw, 'পুরুষ')
    ? 'm'
    : gRaw.toLowerCase();

  const rawSerial = banglaToEnglishDigits(
    unwrapExcelFormulaText(sanitizeCsvText(row.voterSerial ?? row.serialNo ?? ''))
  )
    .replace(/\D/g, '')
    .replace(/^0+(?=\d)/, '');

  const normName = sanitizeCsvText(row.name ?? '').toLowerCase();
  return `ser:${normGender}|${rawSerial}|${normName}`;
}

export interface MergeCenterUploadResult {
  votersMap: Record<string, Record<string, unknown>>;
  totalVoters: number;
  maleCount: number;
  femaleCount: number;
  mergedAreaCode: string;
  resolvedWard: string;
  addedNewCount: number;
  updatedExistingCount: number;
  skippedDuplicateCount: number;
}

/**
 * Deduplicates incoming CSV/PDF rows against themselves and (when mergeWithExisting is true)
 * against existing RTDB voters in the same center:
 * - Updates location/ward/voterAreaCode metadata on matching existing voters while preserving seat plan fields
 * - Appends only additional non-duplicate voters
 */
export function mergeCenterVotersForUpload(params: {
  centerId: string;
  division: string;
  district: string;
  upazila: string;
  union: string;
  ward: string;
  centerName: string;
  formAreaCode?: string;
  existingCenterAreaCode?: string;
  existingVoters: VoterRecord[];
  incomingRows: IncomingUploadVoterInput[];
  mergeWithExisting: boolean;
  nowTimestamp: number;
}): MergeCenterUploadResult {
  const {
    centerId,
    division,
    district,
    upazila,
    union,
    ward,
    centerName,
    formAreaCode = '',
    existingCenterAreaCode = '',
    existingVoters,
    incomingRows,
    mergeWithExisting,
    nowTimestamp,
  } = params;

  const cleanStr = (val: unknown, maxLen: number): string =>
    unwrapExcelFormulaText(sanitizeCsvText(val ?? '')).slice(0, maxLen);

  interface NormalizedMergedDoc {
    ward: string;
    voterSerial: string;
    serialNo: string;
    serialNumeric: number;
    name: string;
    voterNo: string;
    fatherName: string;
    motherName: string;
    gender: string;
    dateOfBirth: string;
    address: string;
    occupation: string;
    voterArea: string;
    voterAreaCode: string;
    buildingName: string;
    roomNumber: string;
    createdAt: unknown;
  }

  const mergedDocs: NormalizedMergedDoc[] = [];
  const keyToIndex = new Map<string, number>();

  if (mergeWithExisting && existingVoters.length > 0) {
    existingVoters.forEach((ev, idx) => {
      const rawSerial = cleanStr(ev.voterSerial || ev.serialNo, 40);
      const serialNum =
        typeof ev.serialNumeric === 'number' && ev.serialNumeric > 0
          ? ev.serialNumeric
          : parseSerialInteger(rawSerial, idx + 1);
      const doc: NormalizedMergedDoc = {
        ward: cleanStr(ev.ward, 30) || ward,
        voterSerial: rawSerial,
        serialNo: cleanStr(ev.serialNo || rawSerial || String(idx + 1), 40),
        serialNumeric: serialNum,
        name: cleanStr(ev.name, 200),
        voterNo: cleanStr(ev.voterNo, 80),
        fatherName: cleanStr(ev.fatherName, 200),
        motherName: cleanStr(ev.motherName, 200),
        gender: cleanStr(ev.gender, 40),
        dateOfBirth: cleanStr(ev.dateOfBirth, 60),
        address: cleanStr(ev.address, 300),
        occupation: cleanStr(ev.occupation, 120),
        voterArea: cleanStr(ev.voterArea, 180),
        voterAreaCode: cleanStr(ev.voterAreaCode, 60) || formAreaCode,
        buildingName: cleanStr(ev.buildingName, 150),
        roomNumber: cleanStr(ev.roomNumber, 60),
        createdAt: ev.createdAt || nowTimestamp,
      };
      const k = buildVoterDedupKey(doc);
      if (!keyToIndex.has(k)) {
        keyToIndex.set(k, mergedDocs.length);
        mergedDocs.push(doc);
      }
    });
  }

  const seenIncomingKeys = new Set<string>();
  let addedNewCount = 0;
  let updatedExistingCount = 0;
  let skippedDuplicateCount = 0;

  incomingRows.forEach((row, idx) => {
    const rawVoterSerial = cleanStr(row.voterSerial ?? row.serialNo, 40);
    const serialStr = rawVoterSerial || String(idx + 1);
    const serialNum =
      typeof row.serialNumeric === 'number' && Number.isFinite(row.serialNumeric) && row.serialNumeric > 0
        ? row.serialNumeric
        : parseSerialInteger(rawVoterSerial, idx + 1);

    const incomingDoc: NormalizedMergedDoc = {
      ward: cleanStr(row.ward, 30) || ward,
      voterSerial: rawVoterSerial,
      serialNo: serialStr,
      serialNumeric: serialNum,
      name: cleanStr(row.name, 200),
      voterNo: cleanStr(row.voterNo, 80),
      fatherName: cleanStr(row.fatherName, 200),
      motherName: cleanStr(row.motherName, 200),
      gender: cleanStr(row.gender, 40),
      dateOfBirth: cleanStr(row.dateOfBirth, 60),
      address: cleanStr(row.address, 300),
      occupation: cleanStr(row.occupation, 120),
      voterArea: cleanStr(row.voterArea, 180),
      voterAreaCode: cleanStr(row.voterAreaCode, 60) || formAreaCode,
      buildingName: '',
      roomNumber: '',
      createdAt: nowTimestamp,
    };

    const k = buildVoterDedupKey(incomingDoc);
    if (seenIncomingKeys.has(k)) {
      skippedDuplicateCount += 1;
      const existingIdx = keyToIndex.get(k);
      if (existingIdx !== undefined) {
        const cur = mergedDocs[existingIdx];
        if (!cur.ward && incomingDoc.ward) cur.ward = incomingDoc.ward;
        if (!cur.voterAreaCode && incomingDoc.voterAreaCode) {
          cur.voterAreaCode = incomingDoc.voterAreaCode;
        }
        if (!cur.voterArea && incomingDoc.voterArea) cur.voterArea = incomingDoc.voterArea;
      }
      return;
    }
    seenIncomingKeys.add(k);

    const matchIdx = keyToIndex.get(k);
    if (matchIdx !== undefined) {
      updatedExistingCount += 1;
      const cur = mergedDocs[matchIdx];
      // Update metadata while preserving existing seat plan (buildingName/roomNumber) & createdAt
      mergedDocs[matchIdx] = {
        ...cur,
        ward: cleanStr(row.ward, 30) || cur.ward || ward,
        voterSerial: rawVoterSerial || cur.voterSerial,
        serialNo: rawVoterSerial || cur.serialNo,
        serialNumeric: rawVoterSerial ? serialNum : cur.serialNumeric,
        name: incomingDoc.name || cur.name,
        voterNo: incomingDoc.voterNo || cur.voterNo,
        fatherName: incomingDoc.fatherName || cur.fatherName,
        motherName: incomingDoc.motherName || cur.motherName,
        gender: incomingDoc.gender || cur.gender,
        dateOfBirth: incomingDoc.dateOfBirth || cur.dateOfBirth,
        address: incomingDoc.address || cur.address,
        occupation: incomingDoc.occupation || cur.occupation,
        voterArea: incomingDoc.voterArea || cur.voterArea,
        voterAreaCode: cleanStr(row.voterAreaCode, 60) || cur.voterAreaCode || formAreaCode,
      };
    } else {
      addedNewCount += 1;
      keyToIndex.set(k, mergedDocs.length);
      mergedDocs.push(incomingDoc);
    }
  });

  let maleCount = 0;
  let femaleCount = 0;
  const votersMap: Record<string, Record<string, unknown>> = {};
  const collectedAreaCodes: string[] = [formAreaCode, existingCenterAreaCode];
  let resolvedWard = ward;

  mergedDocs.forEach((doc, idx) => {
    const centerIndex = idx + 1;
    const gLower = doc.gender.toLowerCase();
    if (
      gLower.includes('female') ||
      doc.gender.includes('মহিলা') ||
      doc.gender.includes('নারী')
    ) {
      femaleCount += 1;
    } else if (gLower.includes('male') || doc.gender.includes('পুরুষ')) {
      maleCount += 1;
    }

    if (!resolvedWard && doc.ward) {
      resolvedWard = doc.ward;
    }
    if (doc.voterAreaCode) {
      collectedAreaCodes.push(doc.voterAreaCode);
    }

    const voterDoc: Record<string, unknown> = {
      centerId,
      division,
      district,
      upazila,
      union,
      ward: doc.ward || resolvedWard,
      centerName,
      votingCenter: centerName,
      voterSerial: doc.voterSerial,
      centerIndex,
      serialNo: doc.serialNo || String(centerIndex),
      serialNumeric: doc.serialNumeric || centerIndex,
      name: doc.name,
      voterNo: doc.voterNo,
      fatherName: doc.fatherName,
      motherName: doc.motherName,
      gender: doc.gender,
      dateOfBirth: doc.dateOfBirth,
      address: doc.address,
      occupation: doc.occupation,
      createdAt: doc.createdAt ?? nowTimestamp,
    };

    if (doc.voterArea) voterDoc.voterArea = doc.voterArea;
    if (doc.voterAreaCode) voterDoc.voterAreaCode = doc.voterAreaCode;
    if (doc.buildingName) voterDoc.buildingName = doc.buildingName;
    if (doc.roomNumber) voterDoc.roomNumber = doc.roomNumber;

    const voterKey = `v_${String(centerIndex).padStart(5, '0')}`;
    votersMap[voterKey] = voterDoc;
  });

  return {
    votersMap,
    totalVoters: mergedDocs.length,
    maleCount,
    femaleCount,
    mergedAreaCode: mergeUniqueAreaCodes(collectedAreaCodes),
    resolvedWard,
    addedNewCount,
    updatedExistingCount,
    skippedDuplicateCount,
  };
}

export function normalizeEmail(email?: string | null): string {
  return (email ?? '').trim().toLowerCase();
}

export function encodeEmailKey(email: string): string {
  return normalizeEmail(email)
    .replace(/\./g, '_dot_')
    .replace(/@/g, '_at_')
    .replace(/[#$\[\]\/]/g, '_');
}

function normalizeUserStatus(rawStatus: unknown): UserRequestStatus {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (s === 'approved' || s === 'active' || s === 'verified') return 'approved';
  if (s === 'blocked' || s === 'suspended' || s === 'disabled' || s === 'rejected') {
    return 'blocked';
  }
  return 'pending';
}

function normalizeAccessScope(raw: unknown): AccessScopeLevel | undefined {
  const s = String(raw ?? '').trim().toLowerCase();
  if (
    s === 'center' ||
    s === 'ward' ||
    s === 'union' ||
    s === 'upazila' ||
    s === 'district' ||
    s === 'division' ||
    s === 'all'
  ) {
    return s;
  }
  return undefined;
}

export function normalizeUserRequestRecord(
  key: string,
  val: unknown,
  sourceNode?: 'user_requests' | 'users' | 'approved_emails'
): UserRequest | null {
  if (!val || typeof val !== 'object') return null;
  const u = val as Record<string, unknown>;
  const resolvedUid = String(u.userId ?? u.uid ?? key).trim() || key;
  const centerNameRaw = String(u.centerName ?? u.votingCenter ?? '').trim();

  return {
    userId: resolvedUid,
    rtdbRequestKey: sourceNode === 'user_requests' ? key : undefined,
    name: String(u.name ?? u.displayName ?? u.fullName ?? '').trim(),
    phone: String(u.phone ?? u.mobile ?? u.phoneNumber ?? '').trim(),
    division: String(u.division ?? '').trim(),
    district: String(u.district ?? '').trim(),
    upazila: String(u.upazila ?? '').trim(),
    union: String(u.union ?? '').trim(),
    ward: String(u.ward ?? '').trim(),
    centerId: u.centerId ? String(u.centerId).trim() : undefined,
    centerName: centerNameRaw || undefined,
    accessScope: normalizeAccessScope(u.accessScope),
    paymentNote: String(
      u.paymentNote ?? u.trxId ?? u.transactionId ?? u.note ?? ''
    ).trim(),
    deviceId: String(u.deviceId ?? '').trim(),
    email: u.email ? String(u.email).trim() : undefined,
    role: u.role ? String(u.role).trim() : undefined,
    electionNameYear: u.electionNameYear ? String(u.electionNameYear) : undefined,
    postName: u.postName ? String(u.postName) : undefined,
    candidateName: u.candidateName ? String(u.candidateName) : undefined,
    symbolName: u.symbolName ? String(u.symbolName) : undefined,
    candidatePhotoUrl: u.candidatePhotoUrl ? String(u.candidatePhotoUrl) : undefined,
    symbolPhotoUrl: u.symbolPhotoUrl ? String(u.symbolPhotoUrl) : undefined,
    printerNameAddress: u.printerNameAddress ? String(u.printerNameAddress) : undefined,
    printQuantity: u.printQuantity ? String(u.printQuantity) : undefined,
    printDate: u.printDate ? String(u.printDate) : undefined,
    topBadgeText: u.topBadgeText ? String(u.topBadgeText) : undefined,
    redRibbonText: u.redRibbonText ? String(u.redRibbonText) : undefined,
    campaignSlogan: u.campaignSlogan ? String(u.campaignSlogan) : undefined,
    bottomBadgeText: u.bottomBadgeText ? String(u.bottomBadgeText) : undefined,
    footerNote: u.footerNote ? String(u.footerNote) : undefined,
    status: normalizeUserStatus(u.status),
    createdAt: (u.createdAt as UserRequest['createdAt']) ?? null,
    updatedAt: (u.updatedAt as UserRequest['updatedAt']) ?? null,
  };
}

export function mergeUserRecordPair(
  primary: UserRequest | null,
  secondary: UserRequest | null
): UserRequest | null {
  if (!primary) return secondary;
  if (!secondary) return primary;

  const t1 = toTimestampMillis(primary.updatedAt);
  const t2 = toTimestampMillis(secondary.updatedAt);
  // Prefer newer record; if timestamps tie, prefer 'approved' over 'pending'
  let newer = primary;
  let older = secondary;
  if (t2 > t1) {
    newer = secondary;
    older = primary;
  } else if (t2 === t1 && secondary.status === 'approved' && primary.status !== 'approved') {
    newer = secondary;
    older = primary;
  }

  const resolvedScope = newer.accessScope ?? older.accessScope;
  const isBroaderThanCenter =
    resolvedScope && resolvedScope !== 'center';
  const isBroaderThanWard =
    resolvedScope === 'union' ||
    resolvedScope === 'upazila' ||
    resolvedScope === 'district' ||
    resolvedScope === 'division' ||
    resolvedScope === 'all';
  const isBroaderThanUnion =
    resolvedScope === 'upazila' ||
    resolvedScope === 'district' ||
    resolvedScope === 'division' ||
    resolvedScope === 'all';
  const isBroaderThanUpazila =
    resolvedScope === 'district' ||
    resolvedScope === 'division' ||
    resolvedScope === 'all';

  return {
    ...older,
    ...newer,
    userId: newer.userId || older.userId,
    rtdbRequestKey: primary.rtdbRequestKey || secondary.rtdbRequestKey,
    name: newer.name || older.name,
    phone: newer.phone || older.phone,
    email: newer.email || older.email,
    accessScope: resolvedScope,
    division: newer.division || older.division,
    district: newer.district || older.district,
    upazila: isBroaderThanUpazila ? newer.upazila : newer.upazila || older.upazila,
    union: isBroaderThanUnion ? newer.union : newer.union || older.union,
    ward: isBroaderThanWard ? newer.ward : newer.ward || older.ward,
    centerId: isBroaderThanCenter ? newer.centerId : newer.centerId || older.centerId,
    centerName: isBroaderThanCenter ? newer.centerName : newer.centerName || older.centerName,
    paymentNote: newer.paymentNote || older.paymentNote,
    deviceId: newer.deviceId || older.deviceId,
    role: newer.role || older.role,
    createdAt: older.createdAt ?? newer.createdAt,
    updatedAt: Math.max(t1, t2) || newer.updatedAt || older.updatedAt,
  };
}

export function parseRtdbUsersSnapshot(
  rawVal: unknown,
  sourceNode?: 'user_requests' | 'users'
): UserRequest[] {
  if (!rawVal || typeof rawVal !== 'object') return [];
  const list: UserRequest[] = [];
  Object.entries(rawVal as Record<string, unknown>).forEach(([key, val]) => {
    const normalized = normalizeUserRequestRecord(key, val, sourceNode);
    if (normalized) list.push(normalized);
  });
  list.sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
  return list;
}

export function mergeUserRequestCollections(
  userRequestsRaw: unknown,
  usersRaw: unknown
): UserRequest[] {
  const map = new Map<string, UserRequest>();

  const reqList = parseRtdbUsersSnapshot(userRequestsRaw, 'user_requests');
  const usersList = parseRtdbUsersSnapshot(usersRaw, 'users');

  for (const item of usersList) {
    const existing = map.get(item.userId) ?? null;
    const merged = mergeUserRecordPair(existing, item);
    if (merged) map.set(item.userId, merged);
  }

  for (const item of reqList) {
    const existing = map.get(item.userId) ?? null;
    const merged = mergeUserRecordPair(existing, item);
    if (merged) map.set(item.userId, merged);
  }

  const list = Array.from(map.values());
  list.sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
  return list;
}

function pickBestEmailAccount(candidates: UserRequest[]): UserRequest | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    const rank = (s: UserRequestStatus) => (s === 'approved' ? 3 : s === 'pending' ? 2 : 1);
    const rankDiff = rank(b.status) - rank(a.status);
    if (rankDiff !== 0) return rankDiff;
    return toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt);
  });
  return sorted[0];
}

export async function findExistingAccountByEmail(
  db: Database,
  email: string | null | undefined,
  currentUid?: string
): Promise<UserRequest | null> {
  const targetEmail = normalizeEmail(email);
  if (!targetEmail) return null;

  const candidates: UserRequest[] = [];

  // 1. Fast O(1) lookup via `approved_emails/{emailKey}`
  try {
    const emailSnap = await get(ref(db, `approved_emails/${encodeEmailKey(targetEmail)}`));
    if (emailSnap.exists()) {
      const rec = normalizeUserRequestRecord(
        currentUid || encodeEmailKey(targetEmail),
        emailSnap.val(),
        'approved_emails'
      );
      if (rec && (!rec.email || normalizeEmail(rec.email) === targetEmail)) {
        candidates.push({ ...rec, email: rec.email || email?.trim() || targetEmail });
      }
    }
  } catch {
    // Ignore if node doesn't exist or rules restrict it
  }

  // 2. Indexed query on `user_requests` and `users` by `email` (tries lowercase & raw)
  const emailVariants = Array.from(
    new Set([targetEmail, (email ?? '').trim()].filter(Boolean))
  );
  for (const node of ['user_requests', 'users'] as const) {
    for (const emailVal of emailVariants) {
      try {
        const q = query(ref(db, node), orderByChild('email'), equalTo(emailVal));
        const snap = await get(q);
        if (snap.exists()) {
          const parsed = parseRtdbUsersSnapshot(snap.val(), node);
          parsed.forEach((item) => {
            if (normalizeEmail(item.email) === targetEmail) {
              candidates.push(item);
            }
          });
        }
      } catch {
        // Unindexed or restricted query — fallback below handles it
      }
    }
  }

  // 3. Fallback full-node scan if no approved match found via index yet
  if (!candidates.some((c) => c.status === 'approved')) {
    for (const node of ['user_requests', 'users'] as const) {
      try {
        const snap = await get(ref(db, node));
        if (snap.exists()) {
          const parsed = parseRtdbUsersSnapshot(snap.val(), node);
          parsed.forEach((item) => {
            if (normalizeEmail(item.email) === targetEmail) {
              candidates.push(item);
            }
          });
        }
      } catch {
        // Non-admin rules may disallow listing all users/user_requests; fail softly
      }
    }
  }

  return pickBestEmailAccount(candidates);
}

export async function syncAccountAcrossNodes(
  db: Database,
  uid: string,
  email: string | null | undefined,
  account: UserRequest
): Promise<void> {
  const cleanEmail = (account.email || email || '').trim();
  const payload: Record<string, unknown> = {
    userId: uid,
    email: cleanEmail,
    name: account.name || '',
    phone: account.phone || '',
    division: account.division || '',
    district: account.district || '',
    upazila: account.upazila || '',
    union: account.union || '',
    ward: account.ward || '',
    centerName: account.centerName || '',
    paymentNote: account.paymentNote || '',
    deviceId: account.deviceId || '',
    status: account.status,
    updatedAt: account.updatedAt ?? Date.now(),
  };

  if (account.centerId) payload.centerId = account.centerId;
  if (account.accessScope) payload.accessScope = account.accessScope;
  if (account.role) payload.role = account.role;
  if (account.createdAt) payload.createdAt = account.createdAt;
  if (account.electionNameYear) payload.electionNameYear = account.electionNameYear;
  if (account.postName) payload.postName = account.postName;
  if (account.candidateName) payload.candidateName = account.candidateName;
  if (account.symbolName) payload.symbolName = account.symbolName;
  if (account.candidatePhotoUrl) payload.candidatePhotoUrl = account.candidatePhotoUrl;
  if (account.symbolPhotoUrl) payload.symbolPhotoUrl = account.symbolPhotoUrl;
  if (account.topBadgeText) payload.topBadgeText = account.topBadgeText;
  if (account.redRibbonText) payload.redRibbonText = account.redRibbonText;
  if (account.campaignSlogan) payload.campaignSlogan = account.campaignSlogan;
  if (account.bottomBadgeText) payload.bottomBadgeText = account.bottomBadgeText;
  if (account.footerNote) payload.footerNote = account.footerNote;
  if (account.printerNameAddress) payload.printerNameAddress = account.printerNameAddress;
  if (account.printQuantity) payload.printQuantity = account.printQuantity;
  if (account.printDate) payload.printDate = account.printDate;

  const ops: Promise<unknown>[] = [
    update(ref(db, `users/${uid}`), payload).catch(() => {}),
    update(ref(db, `user_requests/${uid}`), payload).catch(() => {}),
  ];

  if (cleanEmail) {
    const emailKey = encodeEmailKey(cleanEmail);
    if (account.status === 'approved') {
      ops.push(
        set(ref(db, `approved_emails/${emailKey}`), {
          ...payload,
          emailLower: normalizeEmail(cleanEmail),
        }).catch(() => {})
      );
    } else if (account.status === 'blocked') {
      ops.push(remove(ref(db, `approved_emails/${emailKey}`)).catch(() => {}));
    }
  }

  await Promise.all(ops);
}

function normalizeBnGeo(s?: string | null): string {
  return (s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function resolveUserAccessScope(
  userRequest: UserRequest | null,
  isAdmin = false
): AccessScopeLevel {
  if (isAdmin) return 'all';
  if (!userRequest) return 'center';
  if (userRequest.role === 'admin') return 'all';
  if (userRequest.accessScope) return userRequest.accessScope;

  if (userRequest.centerId?.trim() || userRequest.centerName?.trim()) return 'center';
  if (userRequest.ward?.trim()) return 'ward';
  if (userRequest.union?.trim()) return 'union';
  if (userRequest.upazila?.trim()) return 'upazila';
  if (userRequest.district?.trim()) return 'district';
  if (userRequest.division?.trim()) return 'division';
  return 'center';
}

export function getAccessScopeDescriptionBn(
  userRequest: UserRequest | null,
  isAdmin = false
): string {
  if (isAdmin || userRequest?.role === 'admin') return 'সকল কেন্দ্র (অ্যাডমিন)';
  if (!userRequest) return 'অনুমোদিত নয়';
  const scope = resolveUserAccessScope(userRequest, false);
  switch (scope) {
    case 'all':
      return 'সকল কেন্দ্র';
    case 'division':
      return `বিভাগ ভিত্তিক: ${userRequest.division || '—'}`;
    case 'district':
      return `জেলা ভিত্তিক: ${userRequest.district || '—'}`;
    case 'upazila':
      return `উপজেলা ভিত্তিক: ${userRequest.upazila || '—'}`;
    case 'union':
      return `ইউনিয়ন ভিত্তিক: ${userRequest.union || '—'}`;
    case 'ward':
      return `ওয়ার্ড ভিত্তিক: ${userRequest.union ? `${userRequest.union}, ` : ''}ওয়ার্ড ${
        userRequest.ward || '—'
      }`;
    case 'center':
    default:
      return `নির্দিষ্ট কেন্দ্র: ${userRequest.centerName || userRequest.centerId || '—'}`;
  }
}

export function filterCentersByUserScope(
  centers: PollingCenter[],
  userRequest: UserRequest | null,
  isAdmin = false
): PollingCenter[] {
  if (isAdmin) return centers;
  if (!userRequest) return [];

  const scope = resolveUserAccessScope(userRequest, false);
  if (scope === 'all') return centers;

  const reqDiv = normalizeBnGeo(userRequest.division);
  const reqDist = normalizeBnGeo(userRequest.district);
  const reqUpz = normalizeBnGeo(userRequest.upazila);
  const reqUnion = normalizeBnGeo(userRequest.union);
  const reqWard = normalizeBnGeo(userRequest.ward);
  const reqCenterName = normalizeBnGeo(userRequest.centerName);
  const reqCenterId = (userRequest.centerId ?? '').trim();

  if (scope === 'center') {
    if (reqCenterId) {
      const byId = centers.filter((c) => c.id === reqCenterId);
      if (byId.length > 0) return byId;
    }
    if (!reqCenterName) return [];

    const nameMatches = centers.filter(
      (c) => normalizeBnGeo(c.centerName || c.votingCenter) === reqCenterName
    );
    if (nameMatches.length === 0) return [];
    if (nameMatches.length === 1) return nameMatches;

    const scoped = nameMatches.filter(
      (c) =>
        (!reqDiv || normalizeBnGeo(c.division) === reqDiv) &&
        (!reqDist || normalizeBnGeo(c.district) === reqDist) &&
        (!reqUpz || normalizeBnGeo(c.upazila) === reqUpz) &&
        (!reqUnion || normalizeBnGeo(c.union) === reqUnion)
    );
    if (scoped.length === 1) return scoped;
    if (scoped.length > 1 && reqWard) {
      const wardExact = scoped.filter((c) => normalizeBnGeo(c.ward) === reqWard);
      if (wardExact.length > 0) return [wardExact[0]];
    }
    return scoped.length > 0 ? [scoped[0]] : [nameMatches[0]];
  }

  if (scope === 'ward') {
    if (!reqWard) return [];
    return centers.filter(
      (c) =>
        (!reqDiv || normalizeBnGeo(c.division) === reqDiv) &&
        (!reqDist || normalizeBnGeo(c.district) === reqDist) &&
        (!reqUpz || normalizeBnGeo(c.upazila) === reqUpz) &&
        (!reqUnion || normalizeBnGeo(c.union) === reqUnion) &&
        normalizeBnGeo(c.ward) === reqWard
    );
  }

  if (scope === 'union') {
    if (!reqUnion) return [];
    return centers.filter(
      (c) =>
        (!reqDiv || normalizeBnGeo(c.division) === reqDiv) &&
        (!reqDist || normalizeBnGeo(c.district) === reqDist) &&
        (!reqUpz || normalizeBnGeo(c.upazila) === reqUpz) &&
        normalizeBnGeo(c.union) === reqUnion
    );
  }

  if (scope === 'upazila') {
    if (!reqUpz) return [];
    return centers.filter(
      (c) =>
        (!reqDiv || normalizeBnGeo(c.division) === reqDiv) &&
        (!reqDist || normalizeBnGeo(c.district) === reqDist) &&
        normalizeBnGeo(c.upazila) === reqUpz
    );
  }

  if (scope === 'district') {
    if (!reqDist) return [];
    return centers.filter(
      (c) =>
        (!reqDiv || normalizeBnGeo(c.division) === reqDiv) &&
        normalizeBnGeo(c.district) === reqDist
    );
  }

  if (scope === 'division') {
    if (!reqDiv) return [];
    return centers.filter((c) => normalizeBnGeo(c.division) === reqDiv);
  }

  return [];
}

export function filterVotersByUserScope(
  voters: VoterRecord[],
  allowedCenters: PollingCenter[],
  userRequest: UserRequest | null,
  isAdmin = false
): VoterRecord[] {
  if (isAdmin || resolveUserAccessScope(userRequest, isAdmin) === 'all') {
    return voters;
  }
  const allowedIds = new Set(allowedCenters.map((c) => c.id));
  if (allowedIds.size === 0) return [];
  return voters.filter((v) => allowedIds.has(v.centerId));
}

export function extractSettingsFromRtdb(
  rawSettings: unknown,
  currentConfig: SlipPrintConfig,
  userRequest: UserRequest | null
): {
  slipConfigPatch: Partial<SlipPrintConfig>;
  seatPlans: SeatPlanRecord[];
  explicitCenters: unknown;
} {
  if (!rawSettings || typeof rawSettings !== 'object') {
    return {
      slipConfigPatch: {},
      seatPlans: [],
      explicitCenters: null,
    };
  }

  const obj = rawSettings as Record<string, unknown>;
  const slipRaw =
    (obj.slipConfig && typeof obj.slipConfig === 'object'
      ? (obj.slipConfig as Record<string, unknown>)
      : obj) || {};

  const slipConfigPatch: Partial<SlipPrintConfig> = {};
  const str = (key: string): string | undefined =>
    typeof slipRaw[key] === 'string' ? (slipRaw[key] as string) : undefined;

  if (str('electionNameYear') !== undefined) {
    slipConfigPatch.electionNameYear = str('electionNameYear') || currentConfig.electionNameYear;
  }
  if (str('postName') !== undefined) {
    slipConfigPatch.postName = str('postName') || currentConfig.postName;
  }
  if (str('candidateName') !== undefined) {
    slipConfigPatch.candidateName = str('candidateName');
  }
  if (str('symbolName') !== undefined) {
    slipConfigPatch.symbolName = sanitizeSymbolName(str('symbolName'));
  }
  if (str('candidatePhotoUrl') !== undefined) {
    slipConfigPatch.candidatePhotoUrl = str('candidatePhotoUrl');
  }
  if (str('symbolPhotoUrl') !== undefined) {
    slipConfigPatch.symbolPhotoUrl = str('symbolPhotoUrl');
  }
  if (str('topBadgeText') !== undefined) {
    slipConfigPatch.topBadgeText = str('topBadgeText');
  }
  if (str('redRibbonText') !== undefined) {
    slipConfigPatch.redRibbonText = str('redRibbonText');
  }
  if (str('campaignSlogan') !== undefined) {
    slipConfigPatch.campaignSlogan = str('campaignSlogan');
  }
  if (str('bottomBadgeText') !== undefined) {
    slipConfigPatch.bottomBadgeText = str('bottomBadgeText');
  }
  if (str('footerNote') !== undefined) {
    slipConfigPatch.footerNote = str('footerNote') || currentConfig.footerNote;
  }
  if (str('printerNameAddress') !== undefined) {
    slipConfigPatch.printerNameAddress = str('printerNameAddress');
  }
  if (str('printQuantity') !== undefined) {
    slipConfigPatch.printQuantity = str('printQuantity');
  }
  if (str('printDate') !== undefined) {
    slipConfigPatch.printDate = str('printDate');
  }

  // User-specific branding overrides if present
  if (userRequest) {
    if (userRequest.electionNameYear) slipConfigPatch.electionNameYear = userRequest.electionNameYear;
    if (userRequest.postName) slipConfigPatch.postName = userRequest.postName;
    if (userRequest.candidateName) slipConfigPatch.candidateName = userRequest.candidateName;
    if (userRequest.symbolName !== undefined) {
      slipConfigPatch.symbolName = sanitizeSymbolName(userRequest.symbolName);
    }
    if (userRequest.candidatePhotoUrl) slipConfigPatch.candidatePhotoUrl = userRequest.candidatePhotoUrl;
    if (userRequest.symbolPhotoUrl) slipConfigPatch.symbolPhotoUrl = userRequest.symbolPhotoUrl;
    if (userRequest.topBadgeText !== undefined) slipConfigPatch.topBadgeText = userRequest.topBadgeText;
    if (userRequest.redRibbonText !== undefined) slipConfigPatch.redRibbonText = userRequest.redRibbonText;
    if (userRequest.campaignSlogan !== undefined) slipConfigPatch.campaignSlogan = userRequest.campaignSlogan;
    if (userRequest.bottomBadgeText !== undefined) slipConfigPatch.bottomBadgeText = userRequest.bottomBadgeText;
    if (userRequest.footerNote) slipConfigPatch.footerNote = userRequest.footerNote;
    if (userRequest.printerNameAddress) slipConfigPatch.printerNameAddress = userRequest.printerNameAddress;
    if (userRequest.printQuantity) slipConfigPatch.printQuantity = userRequest.printQuantity;
    if (userRequest.printDate) slipConfigPatch.printDate = userRequest.printDate;
  }

  const seatPlansRaw = obj.seatPlans;
  const seatPlans: SeatPlanRecord[] = [];
  if (seatPlansRaw && typeof seatPlansRaw === 'object') {
    Object.entries(seatPlansRaw as Record<string, unknown>).forEach(([id, val]) => {
      if (!val || typeof val !== 'object') return;
      const p = val as SeatPlanRecord;
      seatPlans.push({ ...p, id: p.id || id });
    });
    seatPlans.sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
  }

  return {
    slipConfigPatch,
    seatPlans,
    explicitCenters: obj.centers ?? null,
  };
}

// LocalStorage Cache Helpers
export function readCachedVoters(): VoterRecord[] {
  try {
    const raw = localStorage.getItem(CACHE_VOTERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as VoterRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedVoters(voters: VoterRecord[]): void {
  try {
    localStorage.setItem(CACHE_VOTERS_KEY, JSON.stringify(voters));
  } catch {
    // Ignore localStorage quota exceeded on very large voter datasets
  }
}

export function readCachedCenters(): PollingCenter[] {
  try {
    const raw = localStorage.getItem(CACHE_CENTERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PollingCenter[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedCenters(centers: PollingCenter[]): void {
  try {
    localStorage.setItem(CACHE_CENTERS_KEY, JSON.stringify(centers));
  } catch {
    // Ignore storage quota errors
  }
}

export function readCachedUsers(): UserRequest[] {
  try {
    const raw = localStorage.getItem(CACHE_USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UserRequest[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedUsers(users: UserRequest[]): void {
  try {
    localStorage.setItem(CACHE_USERS_KEY, JSON.stringify(users));
  } catch {
    // Ignore storage quota errors
  }
}

export function readCachedSeatPlans(): SeatPlanRecord[] {
  try {
    const raw = localStorage.getItem(CACHE_SEAT_PLANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SeatPlanRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedSeatPlans(plans: SeatPlanRecord[]): void {
  try {
    localStorage.setItem(CACHE_SEAT_PLANS_KEY, JSON.stringify(plans));
  } catch {
    // Ignore storage quota errors
  }
}
