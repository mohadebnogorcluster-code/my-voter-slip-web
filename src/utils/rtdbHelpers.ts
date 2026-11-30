import type {
  PollingCenter,
  SeatPlanRecord,
  SlipPrintConfig,
  UserRequest,
  VoterRecord,
} from '../types/schema';
import { buildDeterministicCenterId } from './csvVoterParser';
import {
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
  const ward = String(raw.ward ?? '').trim();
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

  const rawSerial = String(raw.voterSerial ?? raw.serialNo ?? '').trim();
  const numeric =
    typeof raw.serialNumeric === 'number' && Number.isFinite(raw.serialNumeric)
      ? raw.serialNumeric
      : parseSerialNumber(rawSerial || (raw.centerIndex as number | undefined));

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
    voterArea: raw.voterArea ? String(raw.voterArea) : '',
    voterAreaCode: raw.voterAreaCode ? String(raw.voterAreaCode) : '',
    voterSerial: rawSerial,
    centerIndex:
      typeof raw.centerIndex === 'number' ? raw.centerIndex : undefined,
    serialNo: String(raw.serialNo ?? rawSerial),
    serialNumeric: numeric,
    name: String(raw.name ?? raw.voterName ?? '').trim(),
    voterNo: String(raw.voterNo ?? '').trim(),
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
        const c = val as Partial<PollingCenter>;
        map.set(id, {
          id,
          division: String(c.division ?? '').trim(),
          district: String(c.district ?? '').trim(),
          upazila: String(c.upazila ?? '').trim(),
          union: String(c.union ?? '').trim(),
          ward: String(c.ward ?? '').trim(),
          centerName: String(c.centerName ?? c.votingCenter ?? '').trim(),
          votingCenter: String(c.votingCenter ?? c.centerName ?? '').trim(),
          voterAreaCode: c.voterAreaCode ? String(c.voterAreaCode).trim() : '',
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
    { total: number; male: number; female: number; sample: VoterRecord }
  >();

  for (const v of voters) {
    const cid = v.centerId;
    if (!cid) continue;
    let entry = voterCounts.get(cid);
    if (!entry) {
      entry = { total: 0, male: 0, female: 0, sample: v };
      voterCounts.set(cid, entry);
    }
    entry.total += 1;
    if (matchesGenderLabel(v.gender, 'মহিলা')) {
      entry.female += 1;
    } else if (matchesGenderLabel(v.gender, 'পুরুষ')) {
      entry.male += 1;
    }
  }

  voterCounts.forEach(({ total, male, female, sample }, cid) => {
    const existing = map.get(cid);
    if (existing) {
      existing.totalVoters = total;
      existing.maleCount = male;
      existing.femaleCount = female;
      if (!existing.voterAreaCode && sample.voterAreaCode) {
        existing.voterAreaCode = sample.voterAreaCode;
      }
    } else {
      map.set(cid, {
        id: cid,
        division: sample.division,
        district: sample.district,
        upazila: sample.upazila,
        union: sample.union,
        ward: sample.ward,
        centerName: sample.centerName || sample.votingCenter || 'ভোট কেন্দ্র',
        votingCenter: sample.votingCenter || sample.centerName || 'ভোট কেন্দ্র',
        voterAreaCode: sample.voterAreaCode || '',
        totalVoters: total,
        maleCount: male,
        femaleCount: female,
        uploadedByUid: '',
        createdAt: sample.createdAt,
        updatedAt: sample.createdAt,
      });
    }
  });

  const list = Array.from(map.values());
  list.sort((a, b) =>
    (a.centerName || a.votingCenter || '').localeCompare(
      b.centerName || b.votingCenter || ''
    )
  );
  return list;
}

export function parseRtdbUsersSnapshot(rawVal: unknown): UserRequest[] {
  if (!rawVal || typeof rawVal !== 'object') return [];
  const list: UserRequest[] = [];
  Object.entries(rawVal as Record<string, unknown>).forEach(([uid, val]) => {
    if (!val || typeof val !== 'object') return;
    const u = val as Partial<UserRequest>;
    list.push({
      userId: u.userId || uid,
      name: String(u.name ?? ''),
      phone: String(u.phone ?? ''),
      division: String(u.division ?? ''),
      district: String(u.district ?? ''),
      upazila: String(u.upazila ?? ''),
      union: String(u.union ?? ''),
      ward: String(u.ward ?? ''),
      centerId: u.centerId ? String(u.centerId) : undefined,
      centerName: u.centerName ? String(u.centerName) : undefined,
      paymentNote: String(u.paymentNote ?? ''),
      deviceId: String(u.deviceId ?? ''),
      email: u.email ? String(u.email) : undefined,
      role: u.role ? String(u.role) : undefined,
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
      status:
        u.status === 'approved' || u.status === 'blocked' || u.status === 'pending'
          ? u.status
          : 'pending',
      createdAt: u.createdAt ?? null,
      updatedAt: u.updatedAt ?? null,
    });
  });
  list.sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
  return list;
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
