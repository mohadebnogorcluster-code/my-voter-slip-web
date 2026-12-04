import React, { useEffect, useMemo, useState } from 'react';
import { get, onValue, ref, remove, set, update } from 'firebase/database';
import {
  CheckCircle2,
  Ban,
  Clock,
  Search,
  Trash2,
  Upload,
  AlertCircle,
  Loader2,
  FileSpreadsheet,
  Download,
  Pencil,
  X,
  MapPin,
  Save,
  ImagePlus,
  FileUp,
  Copy,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { auth, handleDatabaseError, OperationType, rtdb } from '../firebase';
import type {
  AccessScopeLevel,
  PendingUploadRecord,
  PollingCenter,
  SeatPlanRecord,
  SlipPrintConfig,
  UserRequest,
  UserRequestStatus,
  VoterRecord,
} from '../types/schema';
import {
  buildDefaultPrintConfig,
  formatBnNumber,
  formatIsoDateShort,
  persistLocalPrintConfig,
  resizeImageFileToDataUrl,
  toBanglaDigits,
  toTimestampMillis,
} from '../utils/slipHelpers';
import {
  buildCentersList,
  encodeEmailKey,
  filterCentersByUserScope,
  getAccessScopeDescriptionBn,
  mergeCenterVotersForUpload,
  mergeUniqueAreaCodes,
  mergeUserRequestCollections,
  normalizeEmail,
  parseRtdbVotersSnapshot,
  readCachedCenters,
  readCachedUsers,
  resolveUserAccessScope,
  writeCachedCenters,
  writeCachedUsers,
} from '../utils/rtdbHelpers';
import {
  buildDeterministicCenterId,
  exportVotersToCsvContent,
  parseVoterCsvText,
  sanitizeCsvText,
  SAMPLE_VOTER_CSV_CONTENT,
  unwrapExcelFormulaText,
  type ParsedVoterImportRow,
} from '../utils/csvVoterParser';
import { downloadBlob } from '../utils/slipCapture';
import { PERMANENT_DEMO_VOTERS } from '../data/demoVoters';
import { BdLocationSelector, normalizeGeoText, type BdLocationValue } from './BdLocationSelector';
import { SeatPlanManager } from './SeatPlanManager';
import { VoterSlipCard } from './VoterSlipCard';
import { PdfVoterUploadView } from './PdfVoterUploadView';
import { isPermissionDeniedError, RECOMMENDED_RTDB_RULES_JSON } from '../utils/rtdbRulesHelper';

interface AdminConsoleViewProps {
  adminUid: string;
  allVoters?: VoterRecord[];
  centersList?: PollingCenter[];
  seatPlans?: SeatPlanRecord[];
  printConfig?: SlipPrintConfig;
  onUpdatePrintConfig?: (next: SlipPrintConfig) => void;
  onCentersLoaded?: (centers: PollingCenter[]) => void;
  onSeatPlanUpdated?: (centerId: string) => void;
}

interface RawVoterImportRow {
  voterSerial?: string | number;
  serialNo?: string | number;
  centerIndex?: number;
  serialNumeric?: number;
  ward?: string;
  name?: string;
  voterNo?: string;
  fatherName?: string;
  motherName?: string;
  gender?: string;
  dateOfBirth?: string;
  address?: string;
  occupation?: string;
  votingCenter?: string;
  voterArea?: string;
  voterAreaCode?: string;
}

const REQUEST_STATUS_FILTERS: { id: 'all' | UserRequestStatus; label: string }[] = [
  { id: 'all', label: 'সকল' },
  { id: 'pending', label: 'অপেক্ষমাণ' },
  { id: 'approved', label: 'অনুমোদিত' },
  { id: 'blocked', label: 'স্থগিত' },
];

const ACCESS_SCOPE_OPTIONS: {
  id: AccessScopeLevel;
  label: string;
  hint: string;
}[] = [
  {
    id: 'center',
    label: 'নির্দিষ্ট কেন্দ্র',
    hint: 'ইউজার কেবল অনুমোদিত ১টি ভোটকেন্দ্রের ভোটার তালিকা ও আসন বিন্যাস দেখতে পাবে।',
  },
  {
    id: 'ward',
    label: 'ওয়ার্ড ভিত্তিক',
    hint: 'নির্বাচিত ওয়ার্ডের অধীনে থাকা সকল ভোটকেন্দ্রে প্রবেশাধিকার পাবে।',
  },
  {
    id: 'union',
    label: 'ইউনিয়ন / পৌরসভা',
    hint: 'নির্বাচিত ইউনিয়ন বা পৌরসভার সকল ভোটকেন্দ্রে প্রবেশাধিকার পাবে।',
  },
  {
    id: 'upazila',
    label: 'উপজেলা / থানা',
    hint: 'নির্বাচিত উপজেলার অধীনে থাকা সকল ইউনিয়ন ও ভোটকেন্দ্রে প্রবেশাধিকার পাবে।',
  },
  {
    id: 'district',
    label: 'জেলা ভিত্তিক',
    hint: 'নির্বাচিত জেলার সকল উপজেলা, ইউনিয়ন ও ভোটকেন্দ্রে প্রবেশাধিকার পাবে।',
  },
  {
    id: 'division',
    label: 'বিভাগ ভিত্তিক',
    hint: 'নির্বাচিত বিভাগের সকল জেলা ও ভোটকেন্দ্রে প্রবেশাধিকার পাবে।',
  },
];

function getPollingCenterLabel(c: { centerName?: string; votingCenter?: string }): string {
  return normalizeGeoText(c.centerName || c.votingCenter || '');
}

function findMatchingCenterForRequest(
  req: UserRequest,
  centers: PollingCenter[]
): PollingCenter | undefined {
  if (req.centerId) {
    const byId = centers.find((c) => c.id === req.centerId);
    if (byId) return byId;
  }
  const reqCenter = normalizeGeoText(req.centerName || '');
  if (!reqCenter) return undefined;

  const reqDiv = normalizeGeoText(req.division || '');
  const reqDist = normalizeGeoText(req.district || '');
  const reqUpz = normalizeGeoText(req.upazila || '');
  const reqUnion = normalizeGeoText(req.union || '');
  const reqWard = normalizeGeoText(req.ward || '');

  const sameCenterInArea = centers.filter(
    (c) =>
      getPollingCenterLabel(c) === reqCenter &&
      (!reqDiv || normalizeGeoText(c.division || '') === reqDiv) &&
      (!reqDist || normalizeGeoText(c.district || '') === reqDist) &&
      (!reqUpz || normalizeGeoText(c.upazila || '') === reqUpz) &&
      (!reqUnion || normalizeGeoText(c.union || '') === reqUnion)
  );
  if (sameCenterInArea.length === 1) return sameCenterInArea[0];
  if (sameCenterInArea.length > 1) {
    return (
      sameCenterInArea.find((c) => normalizeGeoText(c.ward || '') === reqWard) ||
      sameCenterInArea[0]
    );
  }
  return undefined;
}

function findCenterByLocationValue(
  loc: BdLocationValue,
  centers: PollingCenter[]
): PollingCenter | undefined {
  const div = normalizeGeoText(loc.division);
  const dist = normalizeGeoText(loc.district);
  const upz = normalizeGeoText(loc.upazila);
  const union = normalizeGeoText(loc.union);
  const ward = normalizeGeoText(loc.ward);
  const centerName = normalizeGeoText(loc.centerName);
  if (!centerName) return undefined;

  const candidates = centers.filter(
    (c) =>
      getPollingCenterLabel(c) === centerName &&
      (!div || normalizeGeoText(c.division || '') === div) &&
      (!dist || normalizeGeoText(c.district || '') === dist) &&
      (!upz || normalizeGeoText(c.upazila || '') === upz) &&
      (!union || normalizeGeoText(c.union || '') === union)
  );
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    return candidates.find((c) => normalizeGeoText(c.ward || '') === ward) || candidates[0];
  }
  return undefined;
}

export function AdminConsoleView({
  adminUid,
  allVoters,
  centersList: externalCenters,
  seatPlans,
  printConfig: externalPrintConfig,
  onUpdatePrintConfig,
  onCentersLoaded,
  onSeatPlanUpdated,
}: AdminConsoleViewProps) {
  const [activeTab, setActiveTab] = useState<
    'requests' | 'pendingUploads' | 'centers' | 'seatPlans' | 'campaignSettings'
  >('requests');
  const [seatPlanModalOpen, setSeatPlanModalOpen] = useState(false);

  const [localCampaignConfig, setLocalCampaignConfig] = useState<SlipPrintConfig>(() =>
    externalPrintConfig ?? buildDefaultPrintConfig(null)
  );
  const [savingCampaign, setSavingCampaign] = useState(false);
  const [campaignSavedMsg, setCampaignSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (externalPrintConfig) {
      setLocalCampaignConfig(externalPrintConfig);
    }
  }, [externalPrintConfig]);

  const campaignConfig = externalPrintConfig ?? localCampaignConfig;
  const updateCampaignConfig = (patch: Partial<SlipPrintConfig>) => {
    const next = { ...campaignConfig, ...patch };
    setLocalCampaignConfig(next);
    onUpdatePrintConfig?.(next);
    persistLocalPrintConfig(next);
  };

  const handleCampaignImagePick = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: 'candidatePhotoUrl' | 'symbolPhotoUrl'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFileToDataUrl(file, 260);
      updateCampaignConfig({ [field]: dataUrl });
    } catch {
      // Ignore invalid image
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveCampaignSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCampaign(true);
    setCampaignSavedMsg(null);
    const cleaned: SlipPrintConfig = {
      ...campaignConfig,
      electionNameYear: campaignConfig.electionNameYear.trim(),
      postName: campaignConfig.postName.trim(),
      candidateName: campaignConfig.candidateName.trim(),
      symbolName: campaignConfig.symbolName.trim(),
      topBadgeText: (campaignConfig.topBadgeText ?? '').trim(),
      redRibbonText: (campaignConfig.redRibbonText ?? '').trim(),
      campaignSlogan: (campaignConfig.campaignSlogan ?? '').trim(),
      bottomBadgeText: (campaignConfig.bottomBadgeText ?? '').trim(),
      footerNote: campaignConfig.footerNote.trim(),
      printerNameAddress: campaignConfig.printerNameAddress.trim(),
      printQuantity: campaignConfig.printQuantity.trim(),
      printDate: campaignConfig.printDate.trim(),
    };
    setLocalCampaignConfig(cleaned);
    onUpdatePrintConfig?.(cleaned);
    persistLocalPrintConfig(cleaned);

    const payload = {
      electionNameYear: cleaned.electionNameYear,
      postName: cleaned.postName,
      candidateName: cleaned.candidateName,
      symbolName: cleaned.symbolName,
      candidatePhotoUrl: cleaned.candidatePhotoUrl,
      symbolPhotoUrl: cleaned.symbolPhotoUrl,
      topBadgeText: cleaned.topBadgeText,
      redRibbonText: cleaned.redRibbonText,
      campaignSlogan: cleaned.campaignSlogan,
      bottomBadgeText: cleaned.bottomBadgeText,
      footerNote: cleaned.footerNote,
      printerNameAddress: cleaned.printerNameAddress,
      printQuantity: cleaned.printQuantity,
      printDate: cleaned.printDate,
      updatedAt: Date.now(),
    };

    try {
      await update(ref(rtdb, 'settings/slipConfig'), payload);
      setCampaignSavedMsg('স্লিপের প্রচারণা ও হেডার Realtime Database-এ সংরক্ষিত হয়েছে।');
      setTimeout(() => setCampaignSavedMsg(null), 3500);
    } catch (err) {
      handleDatabaseError(err, OperationType.UPDATE, 'settings/slipConfig');
    } finally {
      setSavingCampaign(false);
    }
  };

  // User Requests state (`user_requests` + `users` nodes in RTDB)
  const [requests, setRequests] = useState<UserRequest[]>(() => readCachedUsers());
  const [loadingRequests, setLoadingRequests] = useState(
    () => readCachedUsers().length === 0
  );
  const [requestsError, setRequestsError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | UserRequestStatus>('all');
  const [requestSearch, setRequestSearch] = useState('');
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [editingRequest, setEditingRequest] = useState<UserRequest | null>(null);
  const [editAccessScope, setEditAccessScope] = useState<AccessScopeLevel>('center');
  const [editSelectedCenterId, setEditSelectedCenterId] = useState<string>('');
  const [editLocation, setEditLocation] = useState<BdLocationValue>({
    division: '',
    district: '',
    upazila: '',
    union: '',
    ward: '',
    centerName: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Centers state
  const [localCenters, setLocalCenters] = useState<PollingCenter[]>(
    () => externalCenters ?? readCachedCenters()
  );
  const [loadingCenters, setLoadingCenters] = useState(!externalCenters);
  const [deletingCenterId, setDeletingCenterId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [downloadingCenterCsvId, setDownloadingCenterCsvId] = useState<string | null>(null);

  const centers = useMemo(() => {
    const source = externalCenters ?? localCenters;
    return [...source].sort(
      (a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt)
    );
  }, [externalCenters, localCenters]);

  // Pending PDF Uploads state (`pending_uploads` RTDB node)
  const [pendingUploads, setPendingUploads] = useState<PendingUploadRecord[]>([]);
  const [loadingPendingUploads, setLoadingPendingUploads] = useState(true);
  const [pendingUploadError, setPendingUploadError] = useState<string | null>(null);
  const [pendingPermissionError, setPendingPermissionError] = useState(false);
  const [pendingUploadSuccess, setPendingUploadSuccess] = useState<string | null>(null);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);
  const [confirmRejectPendingId, setConfirmRejectPendingId] = useState<string | null>(null);
  const [editingPendingUpload, setEditingPendingUpload] =
    useState<PendingUploadRecord | null>(null);
  const [pendingEditLocation, setPendingEditLocation] = useState<BdLocationValue>({
    division: '',
    district: '',
    upazila: '',
    union: '',
    ward: '',
    centerName: '',
    voterAreaCode: '',
  });
  const [savingPendingEdit, setSavingPendingEdit] = useState(false);
  const [pendingEditError, setPendingEditError] = useState<string | null>(null);
  const [previewPendingId, setPreviewPendingId] = useState<string | null>(null);
  const [mergePendingMap, setMergePendingMap] = useState<Record<string, boolean>>({});

  // Import state (CSV primary + optional JSON fallback + PDF panel toggle)
  const [showImporter, setShowImporter] = useState(false);
  const [showPdfImporter, setShowPdfImporter] = useState(false);
  const [importLocation, setImportLocation] = useState<BdLocationValue>({
    division: '',
    district: '',
    upazila: '',
    union: '',
    ward: '',
    centerName: '',
    voterAreaCode: '',
  });
  const [importMode, setImportMode] = useState<'csv' | 'json'>('csv');
  const [csvFileName, setCsvFileName] = useState('');
  const [parsedCsvRows, setParsedCsvRows] = useState<ParsedVoterImportRow[]>([]);
  const [impJsonText, setImpJsonText] = useState('');
  const [mergeExistingOnImport, setMergeExistingOnImport] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    isPermissionError?: boolean;
  } | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);
  const [syncingMetadata, setSyncingMetadata] = useState(false);
  const [metadataSyncMsg, setMetadataSyncMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Subscribe to RTDB `pending_uploads`
  useEffect(() => {
    const pendingRef = ref(rtdb, 'pending_uploads');
    const unsub = onValue(
      pendingRef,
      (snap) => {
        const raw = snap.val();
        if (!raw || typeof raw !== 'object') {
          setPendingUploads([]);
          setLoadingPendingUploads(false);
          return;
        }
        const list: PendingUploadRecord[] = [];
        Object.entries(raw as Record<string, unknown>).forEach(([id, val]) => {
          if (!val || typeof val !== 'object') return;
          const rec = val as Partial<PendingUploadRecord>;
          list.push({
            id,
            status: rec.status || 'pending',
            division: String(rec.division ?? ''),
            district: String(rec.district ?? ''),
            upazila: String(rec.upazila ?? ''),
            union: String(rec.union ?? ''),
            ward: String(rec.ward ?? ''),
            centerName: String(rec.centerName ?? ''),
            voterAreaCode: rec.voterAreaCode ? String(rec.voterAreaCode) : '',
            uploadedByUid: String(rec.uploadedByUid ?? ''),
            uploaderName: rec.uploaderName ? String(rec.uploaderName) : '',
            uploaderEmail: rec.uploaderEmail ? String(rec.uploaderEmail) : '',
            uploaderPhone: rec.uploaderPhone ? String(rec.uploaderPhone) : '',
            totalVoters: Number(rec.totalVoters ?? (Array.isArray(rec.voters) ? rec.voters.length : 0)),
            maleCount: Number(rec.maleCount ?? 0),
            femaleCount: Number(rec.femaleCount ?? 0),
            migratedCount: Number(rec.migratedCount ?? 0),
            duplicateCount: Number(rec.duplicateCount ?? 0),
            fileSummaries: Array.isArray(rec.fileSummaries) ? rec.fileSummaries : [],
            voters: Array.isArray(rec.voters)
              ? rec.voters
              : rec.voters && typeof rec.voters === 'object'
              ? Object.values(rec.voters as Record<string, ParsedVoterImportRow>)
              : [],
            createdAt: rec.createdAt ?? null,
            updatedAt: rec.updatedAt ?? null,
          });
        });
        list.sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
        setPendingUploads(list);
        setPendingPermissionError(false);
        setLoadingPendingUploads(false);
      },
      (err) => {
        const permDenied = isPermissionDeniedError(err);
        setPendingPermissionError(permDenied);
        setPendingUploadError(
          permDenied
            ? `pending_uploads পড়তে সমস্যা (${
                err instanceof Error ? err.message : 'PERMISSION_DENIED'
              })। Firebase Console → Realtime Database → Rules-এ নিচের নিয়মগুলো Publish করুন।`
            : err instanceof Error
            ? err.message
            : 'Pending আপলোড তালিকা লোড করা যায়নি।'
        );
        setLoadingPendingUploads(false);
      }
    );
    return () => unsub();
  }, []);

  // Subscribe once to RTDB `user_requests` and `users` nodes
  useEffect(() => {
    const reqRef = ref(rtdb, 'user_requests');
    const usersRef = ref(rtdb, 'users');
    let latestReqs: unknown = null;
    let latestUsers: unknown = null;
    let reqErrorMsg: string | null = null;
    let usersErrorMsg: string | null = null;

    const updateCombined = () => {
      const list = mergeUserRequestCollections(latestReqs, latestUsers);
      setRequests(list);
      writeCachedUsers(list);
      setLoadingRequests(false);
      if (reqErrorMsg && usersErrorMsg) {
        setRequestsError(
          `আবেদন তালিকা পড়তে সমস্যা হয়েছে (Permission/Network): ${reqErrorMsg}`
        );
      } else {
        setRequestsError(null);
      }
    };

    const unsubReq = onValue(
      reqRef,
      (snap) => {
        reqErrorMsg = null;
        latestReqs = snap.val();
        updateCombined();
      },
      (err) => {
        reqErrorMsg = err instanceof Error ? err.message : String(err);
        updateCombined();
      }
    );

    const unsubUsers = onValue(
      usersRef,
      (snap) => {
        usersErrorMsg = null;
        latestUsers = snap.val();
        updateCombined();
      },
      (err) => {
        usersErrorMsg = err instanceof Error ? err.message : String(err);
        updateCombined();
      }
    );

    return () => {
      unsubReq();
      unsubUsers();
    };
  }, []);

  // Refresh centers from RTDB when standalone or after mutations
  const refreshCenters = async () => {
    setLoadingCenters(true);
    try {
      const [centersSnap, votersSnap] = await Promise.all([
        get(ref(rtdb, 'settings/centers')),
        get(ref(rtdb, 'voters')),
      ]);
      const parsedVoters = parseRtdbVotersSnapshot(votersSnap.val());
      const list = buildCentersList(parsedVoters, centersSnap.val());
      list.sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      setLocalCenters(list);
      writeCachedCenters(list);
      onCentersLoaded?.(list);
    } catch (err) {
      handleDatabaseError(err, OperationType.LIST, 'settings/centers');
    } finally {
      setLoadingCenters(false);
    }
  };

  useEffect(() => {
    if (externalCenters !== undefined) {
      setLoadingCenters(false);
      return;
    }
    refreshCenters();
  }, [externalCenters !== undefined]);

  const handleUpdateUserStatus = async (userId: string, status: UserRequestStatus) => {
    setUpdatingUid(userId);
    setRequestsError(null);
    try {
      const targetReq = requests.find((r) => r.userId === userId);
      const targetScope = targetReq
        ? resolveUserAccessScope(targetReq, false)
        : 'center';
      const matchedCenter =
        targetReq && targetScope === 'center'
          ? findMatchingCenterForRequest(targetReq, centers)
          : undefined;

      const updatePayload: Record<string, unknown> = {
        status,
        accessScope: targetScope,
        updatedAt: Date.now(),
      };
      if (targetReq) {
        if (targetReq.division) updatePayload.division = targetReq.division;
        if (targetReq.district) updatePayload.district = targetReq.district;
        if (targetReq.upazila) updatePayload.upazila = targetReq.upazila;
        if (targetReq.union) updatePayload.union = targetReq.union;
        if (targetReq.ward) updatePayload.ward = targetReq.ward;
        if (targetScope === 'center') {
          if (matchedCenter) {
            updatePayload.centerId = matchedCenter.id;
            updatePayload.centerName = getPollingCenterLabel(matchedCenter);
          } else if (targetReq.centerName) {
            updatePayload.centerName = targetReq.centerName;
            if (targetReq.centerId) updatePayload.centerId = targetReq.centerId;
          }
        }
      }

      const writeTasks: Promise<unknown>[] = [
        update(ref(rtdb, `user_requests/${userId}`), updatePayload),
        update(ref(rtdb, `users/${userId}`), updatePayload),
      ];
      if (targetReq?.rtdbRequestKey && targetReq.rtdbRequestKey !== userId) {
        writeTasks.push(
          update(ref(rtdb, `user_requests/${targetReq.rtdbRequestKey}`), updatePayload)
        );
      }
      if (targetReq?.email) {
        const emailKey = encodeEmailKey(targetReq.email);
        if (status === 'approved') {
          writeTasks.push(
            set(ref(rtdb, `approved_emails/${emailKey}`), {
              ...targetReq,
              ...updatePayload,
              userId,
              email: targetReq.email,
              emailLower: normalizeEmail(targetReq.email),
            })
          );
        } else {
          writeTasks.push(remove(ref(rtdb, `approved_emails/${emailKey}`)));
        }
      }

      const results = await Promise.allSettled(writeTasks);
      if (!results.some((r) => r.status === 'fulfilled')) {
        setRequestsError('ইউজারের অবস্থা হালনাগাদ করা যায়নি। ডাটাবেস অনুমতি যাচাই করুন।');
      }
    } catch (err) {
      setRequestsError(
        err instanceof Error ? err.message : 'ইউজারের অবস্থা হালনাগাদ করতে সমস্যা হয়েছে।'
      );
    } finally {
      setUpdatingUid(null);
    }
  };

  const openEditRequestModal = (req: UserRequest) => {
    setEditError(null);
    setEditingRequest(req);
    const scope = resolveUserAccessScope(req, false);
    setEditAccessScope(scope);
    const matchedCenter =
      scope === 'center' ? findMatchingCenterForRequest(req, centers) : undefined;
    setEditSelectedCenterId(
      scope === 'center' ? matchedCenter?.id || req.centerId || '' : ''
    );
    setEditLocation({
      division: req.division || matchedCenter?.division || '',
      district: req.district || matchedCenter?.district || '',
      upazila: req.upazila || matchedCenter?.upazila || '',
      union: req.union || matchedCenter?.union || '',
      ward: req.ward || matchedCenter?.ward || '',
      centerName:
        scope === 'center'
          ? req.centerName || (matchedCenter ? getPollingCenterLabel(matchedCenter) : '')
          : '',
    });
  };

  const handleSelectCenterInEditModal = (centerId: string) => {
    setEditAccessScope('center');
    setEditSelectedCenterId(centerId);
    const chosen = centers.find((c) => c.id === centerId);
    if (!chosen) return;
    setEditLocation({
      division: chosen.division || '',
      district: chosen.district || '',
      upazila: chosen.upazila || '',
      union: chosen.union || '',
      ward: chosen.ward || '',
      centerName: getPollingCenterLabel(chosen),
    });
  };

  const editScopeMatchingCentersCount = useMemo(() => {
    if (!editingRequest) return 0;
    const previewReq: UserRequest = {
      ...editingRequest,
      accessScope: editAccessScope,
      division: normalizeGeoText(editLocation.division),
      district: normalizeGeoText(editLocation.district),
      upazila: normalizeGeoText(editLocation.upazila),
      union: normalizeGeoText(editLocation.union),
      ward: normalizeGeoText(editLocation.ward),
      centerId: editAccessScope === 'center' ? editSelectedCenterId : '',
      centerName:
        editAccessScope === 'center' ? normalizeGeoText(editLocation.centerName) : '',
    };
    return filterCentersByUserScope(centers, previewReq, false).length;
  }, [editingRequest, editAccessScope, editLocation, editSelectedCenterId, centers]);

  const handleSaveEditedLocation = async (alsoApprove: boolean) => {
    if (!editingRequest) return;
    setEditError(null);

    const division = normalizeGeoText(editLocation.division);
    const district =
      editAccessScope === 'division' ? '' : normalizeGeoText(editLocation.district);
    const upazila =
      editAccessScope === 'division' || editAccessScope === 'district'
        ? ''
        : normalizeGeoText(editLocation.upazila);
    const union =
      editAccessScope === 'division' ||
      editAccessScope === 'district' ||
      editAccessScope === 'upazila'
        ? ''
        : normalizeGeoText(editLocation.union);
    const ward =
      editAccessScope === 'center' || editAccessScope === 'ward'
        ? normalizeGeoText(editLocation.ward)
        : '';
    const centerName =
      editAccessScope === 'center' ? normalizeGeoText(editLocation.centerName) : '';

    const missing: string[] = [];
    if (!division) missing.push('বিভাগ');
    if (editAccessScope !== 'division' && !district) missing.push('জেলা');
    if (
      editAccessScope !== 'division' &&
      editAccessScope !== 'district' &&
      !upazila
    ) {
      missing.push('উপজেলা');
    }
    if (
      editAccessScope !== 'division' &&
      editAccessScope !== 'district' &&
      editAccessScope !== 'upazila' &&
      !union
    ) {
      missing.push('ইউনিয়ন');
    }
    if (
      (editAccessScope === 'ward' || editAccessScope === 'center') &&
      !ward
    ) {
      missing.push('ওয়ার্ড');
    }
    if (editAccessScope === 'center' && !centerName) {
      missing.push('ভোট কেন্দ্র');
    }

    if (missing.length > 0) {
      setEditError(`অনুগ্রহ করে প্রয়োজনীয় ঘরগুলো পূরণ করুন: ${missing.join(', ')}।`);
      return;
    }

    // Resolve exact centerId from centers_list only when scope is 'center'
    const explicitCenter =
      editAccessScope === 'center' && editSelectedCenterId
        ? centers.find(
            (c) =>
              c.id === editSelectedCenterId && getPollingCenterLabel(c) === centerName
          )
        : undefined;
    const matchedCenter =
      editAccessScope === 'center'
        ? explicitCenter || findCenterByLocationValue(editLocation, centers)
        : undefined;

    setSavingEdit(true);
    const userId = editingRequest.userId;
    try {
      const payload: Record<string, unknown> = {
        accessScope: editAccessScope,
        division,
        district,
        upazila,
        union,
        ward,
        centerName:
          editAccessScope === 'center'
            ? matchedCenter
              ? getPollingCenterLabel(matchedCenter)
              : centerName
            : '',
        centerId:
          editAccessScope === 'center'
            ? matchedCenter
              ? matchedCenter.id
              : editSelectedCenterId || ''
            : '',
        ...(alsoApprove ? { status: 'approved' as const } : {}),
        updatedAt: Date.now(),
      };
      const writeTasks: Promise<unknown>[] = [
        update(ref(rtdb, `user_requests/${userId}`), payload),
        update(ref(rtdb, `users/${userId}`), payload),
      ];
      if (editingRequest.rtdbRequestKey && editingRequest.rtdbRequestKey !== userId) {
        writeTasks.push(
          update(ref(rtdb, `user_requests/${editingRequest.rtdbRequestKey}`), payload)
        );
      }
      if (editingRequest.email && (alsoApprove || editingRequest.status === 'approved')) {
        const emailKey = encodeEmailKey(editingRequest.email);
        writeTasks.push(
          set(ref(rtdb, `approved_emails/${emailKey}`), {
            ...editingRequest,
            ...payload,
            userId,
            status: alsoApprove ? 'approved' : editingRequest.status,
            email: editingRequest.email,
            emailLower: normalizeEmail(editingRequest.email),
          })
        );
      }
      const results = await Promise.allSettled(writeTasks);
      if (!results.some((r) => r.status === 'fulfilled')) {
        setEditError('তথ্য সংরক্ষণ করতে সমস্যা হয়েছে। ডাটাবেস অনুমতি যাচাই করুন।');
        return;
      }
      setEditingRequest(null);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'তথ্য সংরক্ষণ করতে সমস্যা হয়েছে।'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteCenter = async (centerId: string) => {
    setDeletingCenterId(centerId);
    try {
      const deleteTasks: Promise<void>[] = [
        remove(ref(rtdb, `voters/${centerId}`)),
        remove(ref(rtdb, `settings/centers/${centerId}`)),
      ];

      // Also clean up any flat legacy `voters/{voterId}` paths if present
      if (allVoters && allVoters.length > 0) {
        const flatUpdates: Record<string, null> = {};
        allVoters.forEach((v) => {
          if (
            v.centerId === centerId &&
            v.rtdbPath &&
            !v.rtdbPath.startsWith(`voters/${centerId}/`)
          ) {
            flatUpdates[v.rtdbPath] = null;
          }
        });
        if (Object.keys(flatUpdates).length > 0) {
          deleteTasks.push(update(ref(rtdb), flatUpdates));
        }
      }

      await Promise.all(deleteTasks);
      setConfirmDeleteId(null);
      await refreshCenters();
    } catch (err) {
      handleDatabaseError(err, OperationType.DELETE, `voters/${centerId}`);
    } finally {
      setDeletingCenterId(null);
    }
  };

  const handleCsvFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setImportFeedback(null);
    try {
      const combinedRows: ParsedVoterImportRow[] = [];
      for (const file of files) {
        const text = await file.text();
        const rows = parseVoterCsvText(text);
        combinedRows.push(...rows);
      }
      setCsvFileName(files.map((f) => f.name).join(', '));
      setParsedCsvRows(combinedRows);
      const csvWard =
        combinedRows.map((r) => sanitizeCsvText(r.ward)).find(Boolean) || '';
      const csvAreaCode = mergeUniqueAreaCodes(
        combinedRows.map((r) => r.voterAreaCode)
      );
      if (csvWard || csvAreaCode) {
        setImportLocation((prev) => ({
          ...prev,
          ward: prev.ward.trim() || csvWard,
          voterAreaCode: prev.voterAreaCode?.trim() || csvAreaCode,
        }));
      }
    } catch (err) {
      setCsvFileName(files.map((f) => f.name).join(', '));
      setParsedCsvRows([]);
      setImportFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'CSV ফাইলটি পড়া যায়নি।',
      });
    } finally {
      e.target.value = '';
    }
  };

  // Audit existing centers & voters to identify recoverable vs missing metadata in RTDB
  const metadataAudit = useMemo(() => {
    const votersByCenter = new Map<string, VoterRecord[]>();
    for (const v of allVoters ?? []) {
      if (!v.centerId) continue;
      const arr = votersByCenter.get(v.centerId) ?? [];
      arr.push(v);
      votersByCenter.set(v.centerId, arr);
    }

    const syncableCenters: Array<{
      center: PollingCenter;
      recoveredWard: string;
      recoveredAreaCode: string;
    }> = [];
    const missingCodeCenters: PollingCenter[] = [];
    let completeCount = 0;

    for (const c of centers) {
      const centerVoters = votersByCenter.get(c.id) ?? [];
      const rowAreaCode = mergeUniqueAreaCodes(
        centerVoters.map((v) => v.voterAreaCode)
      );
      const rowWard =
        centerVoters.map((v) => sanitizeCsvText(v.ward)).find(Boolean) || '';

      const combinedCode = mergeUniqueAreaCodes([c.voterAreaCode, rowAreaCode]);
      const combinedWard = sanitizeCsvText(c.ward) || rowWard;

      if (!combinedCode) {
        missingCodeCenters.push(c);
      } else {
        completeCount += 1;
      }

      const needsCenterWrite =
        (combinedCode && combinedCode !== sanitizeCsvText(c.voterAreaCode ?? '')) ||
        (combinedWard && combinedWard !== sanitizeCsvText(c.ward));
      if (needsCenterWrite) {
        syncableCenters.push({
          center: c,
          recoveredWard: combinedWard,
          recoveredAreaCode: combinedCode,
        });
      }
    }

    return {
      totalCenters: centers.length,
      completeCount,
      syncableCenters,
      missingCodeCenters,
    };
  }, [centers, allVoters]);

  const handleSyncMissingCenterMetadata = async () => {
    setSyncingMetadata(true);
    setMetadataSyncMsg(null);
    try {
      const [centersSnap, votersSnap] = await Promise.all([
        get(ref(rtdb, 'settings/centers')),
        get(ref(rtdb, 'voters')),
      ]);

      const rawCenters =
        centersSnap.exists() && typeof centersSnap.val() === 'object'
          ? (centersSnap.val() as Record<string, Record<string, unknown>>)
          : {};
      const parsedVoters = parseRtdbVotersSnapshot(votersSnap.val());

      const votersByCenter = new Map<string, VoterRecord[]>();
      for (const v of parsedVoters) {
        if (!v.centerId) continue;
        const arr = votersByCenter.get(v.centerId) ?? [];
        arr.push(v);
        votersByCenter.set(v.centerId, arr);
      }

      const multiUpdates: Record<string, unknown> = {};
      let syncedCentersCount = 0;
      let updatedVotersCount = 0;
      const nowTimestamp = Date.now();

      const allCenterIds = new Set<string>([
        ...Object.keys(rawCenters),
        ...Array.from(votersByCenter.keys()),
      ]);

      for (const cid of allCenterIds) {
        const rawCenter = rawCenters[cid] ?? {};
        const centerVoters = votersByCenter.get(cid) ?? [];

        const rawCenterCode = unwrapExcelFormulaText(
          sanitizeCsvText(rawCenter.voterAreaCode ?? rawCenter.areaCode ?? '')
        );
        const rawCenterWard = unwrapExcelFormulaText(
          sanitizeCsvText(rawCenter.ward ?? rawCenter.wardNo ?? '')
        );

        const rowAreaCodes = mergeUniqueAreaCodes(
          centerVoters.map((v) => v.voterAreaCode)
        );
        const rowWard =
          centerVoters.map((v) => sanitizeCsvText(v.ward)).find(Boolean) || '';

        const finalAreaCode = mergeUniqueAreaCodes([rawCenterCode, rowAreaCodes]);
        const finalWard = rawCenterWard || rowWard;

        if (
          rawCenters[cid] &&
          ((finalAreaCode && finalAreaCode !== rawCenterCode) ||
            (finalWard && finalWard !== rawCenterWard))
        ) {
          if (finalAreaCode) {
            multiUpdates[`settings/centers/${cid}/voterAreaCode`] = finalAreaCode;
          }
          if (finalWard) {
            multiUpdates[`settings/centers/${cid}/ward`] = finalWard;
          }
          multiUpdates[`settings/centers/${cid}/updatedAt`] = nowTimestamp;
          syncedCentersCount += 1;
        }

        // Backfill or clean Excel ="..." wrappers on voter rows if center has single area code / ward
        const singleCenterCode =
          finalAreaCode && !finalAreaCode.includes(',') ? finalAreaCode : '';
        for (const v of centerVoters) {
          const path = v.rtdbPath || `voters/${cid}/${v.id}`;
          let rowDirty = false;
          if (!v.ward && finalWard) {
            multiUpdates[`${path}/ward`] = finalWard;
            rowDirty = true;
          }
          if (!v.voterAreaCode && singleCenterCode) {
            multiUpdates[`${path}/voterAreaCode`] = singleCenterCode;
            rowDirty = true;
          }
          if (rowDirty) updatedVotersCount += 1;
        }
      }

      if (Object.keys(multiUpdates).length === 0) {
        setMetadataSyncMsg({
          type: 'success',
          text:
            metadataAudit.missingCodeCenters.length > 0
              ? `যেসব কেন্দ্রের ভোটার তথ্যে এলাকা কোড ছিল সেগুলো আগেই সিঙ্ক করা রয়েছে। তবে ${formatBnNumber(
                  metadataAudit.missingCodeCenters.length
                )}টি কেন্দ্রের ডাটাবেসে এখনো ভোটার এলাকা কোড সংরক্ষিত নেই — সেগুলোর CSV পুনরায় আপলোড করুন।`
              : 'সকল কেন্দ্রের ওয়ার্ড ও ভোটার এলাকা কোড মেটাডাটা ইতিমধ্যেই সম্পূর্ণ ও সিঙ্ক করা রয়েছে।',
        });
        return;
      }

      await update(ref(rtdb), multiUpdates);
      await refreshCenters();
      setMetadataSyncMsg({
        type: 'success',
        text: `মেটাডাটা সিঙ্ক সম্পন্ন: ${formatBnNumber(
          syncedCentersCount
        )}টি কেন্দ্র এবং ${formatBnNumber(
          updatedVotersCount
        )}টি ভোটার সারির ওয়ার্ড/এলাকা কোড আপডেট হয়েছে।`,
      });
    } catch (err) {
      setMetadataSyncMsg({
        type: 'error',
        text:
          err instanceof Error
            ? `মেটাডাটা সিঙ্ক ব্যর্থ: ${err.message}`
            : 'মেটাডাটা সিঙ্ক করা যায়নি।',
      });
    } finally {
      setSyncingMetadata(false);
    }
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_VOTER_CSV_CONTENT], {
      type: 'text/csv;charset=utf-8;',
    });
    downloadBlob(blob, 'sample-voter-list.csv');
  };

  const handleDownloadPendingCsv = (item: PendingUploadRecord) => {
    if (!item.voters || item.voters.length === 0) return;
    const csvContent = exportVotersToCsvContent(item.voters, item.centerName);
    const safeName =
      normalizeGeoText(item.centerName).replace(/[^\u0980-\u09FF\w\s-]/g, '').replace(/\s+/g, '_') ||
      item.id;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `${safeName}.csv`);
  };

  const handleDownloadApprovedCenterCsv = async (center: PollingCenter) => {
    setDownloadingCenterCsvId(center.id);
    try {
      let centerVoters = (allVoters ?? []).filter((v) => v.centerId === center.id);
      if (centerVoters.length === 0) {
        const snap = await get(ref(rtdb, `voters/${center.id}`));
        if (snap.exists()) {
          centerVoters = parseRtdbVotersSnapshot({ [center.id]: snap.val() });
        }
      }
      if (centerVoters.length === 0) {
        setImportFeedback({
          type: 'error',
          text: `"${getPollingCenterLabel(center)}" কেন্দ্রে কোনো ভোটার ডেটা পাওয়া যায়নি।`,
        });
        return;
      }
      const sorted = [...centerVoters].sort(
        (a, b) => (a.centerIndex ?? a.serialNumeric ?? 0) - (b.centerIndex ?? b.serialNumeric ?? 0)
      );
      const centerLabel = getPollingCenterLabel(center);
      const csvContent = exportVotersToCsvContent(sorted, centerLabel);
      const safeName =
        centerLabel.replace(/[^\u0980-\u09FF\w\s-]/g, '').replace(/\s+/g, '_') || center.id;
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      downloadBlob(blob, `${safeName}.csv`);
    } catch (err) {
      setImportFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? `CSV ডাউনলোড ব্যর্থ: ${err.message}`
            : 'CSV ডাউনলোড করা যায়নি।',
      });
    } finally {
      setDownloadingCenterCsvId(null);
    }
  };

  const openEditPendingModal = (item: PendingUploadRecord) => {
    setPendingEditError(null);
    setEditingPendingUpload(item);
    setPendingEditLocation({
      division: item.division || '',
      district: item.district || '',
      upazila: item.upazila || '',
      union: item.union || '',
      ward: item.ward || '',
      centerName: item.centerName || '',
      voterAreaCode: item.voterAreaCode || '',
    });
  };

  const handleSavePendingEdit = async (alsoApprove: boolean) => {
    if (!editingPendingUpload) return;
    setPendingEditError(null);

    const division = normalizeGeoText(pendingEditLocation.division);
    const district = normalizeGeoText(pendingEditLocation.district);
    const upazila = normalizeGeoText(pendingEditLocation.upazila);
    const union = normalizeGeoText(pendingEditLocation.union);
    const ward = normalizeGeoText(pendingEditLocation.ward);
    const centerName = normalizeGeoText(pendingEditLocation.centerName);
    const voterAreaCode = normalizeGeoText(pendingEditLocation.voterAreaCode ?? '');

    if (!division || !district || !upazila || !union || !ward || !centerName) {
      setPendingEditError(
        'অনুগ্রহ করে বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড এবং ভোট কেন্দ্রের নাম পূরণ করুন।'
      );
      return;
    }

    setSavingPendingEdit(true);
    try {
      const updatedVoters = editingPendingUpload.voters.map((row) => ({
        ...row,
        votingCenter: centerName,
        ward: row.ward || ward,
        voterAreaCode: voterAreaCode || row.voterAreaCode,
      }));

      const updatedItem: PendingUploadRecord = {
        ...editingPendingUpload,
        division,
        district,
        upazila,
        union,
        ward,
        centerName,
        voterAreaCode,
        voters: updatedVoters,
        updatedAt: Date.now(),
      };

      if (alsoApprove) {
        setEditingPendingUpload(null);
        await handleApprovePendingUpload(updatedItem);
        return;
      }

      await update(ref(rtdb, `pending_uploads/${editingPendingUpload.id}`), {
        division,
        district,
        upazila,
        union,
        ward,
        centerName,
        voterAreaCode,
        voters: updatedVoters,
        updatedAt: Date.now(),
      });

      setEditingPendingUpload(null);
      setPendingUploadSuccess(`"${centerName}" কেন্দ্রের তথ্য হালনাগাদ হয়েছে।`);
      setTimeout(() => setPendingUploadSuccess(null), 4000);
    } catch (err) {
      setPendingEditError(
        err instanceof Error ? err.message : 'তথ্য সংরক্ষণ করা যায়নি।'
      );
    } finally {
      setSavingPendingEdit(false);
    }
  };

  const handleApprovePendingUpload = async (item: PendingUploadRecord) => {
    setPendingActionId(item.id);
    setPendingUploadError(null);
    setPendingPermissionError(false);
    setPendingUploadSuccess(null);

    try {
      const cleanStr = (val: unknown, maxLen: number): string =>
        sanitizeCsvText(val).slice(0, maxLen);

      const safeDivision = cleanStr(item.division, 100);
      const safeDistrict = cleanStr(item.district, 100);
      const safeUpazila = cleanStr(item.upazila, 100);
      const safeUnion = cleanStr(item.union, 120);
      const safeWard = cleanStr(item.ward, 30);
      const safeCenterName = cleanStr(item.centerName, 200);
      const safeFormAreaCode = cleanStr(item.voterAreaCode, 60);

      if (
        !safeDivision ||
        !safeDistrict ||
        !safeUpazila ||
        !safeUnion ||
        !safeWard ||
        !safeCenterName
      ) {
        throw new Error(
          'অনুমোদনের আগে বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড এবং ভোট কেন্দ্রের নাম Edit করে পূরণ করুন।'
        );
      }

      if (!item.voters || item.voters.length === 0) {
        throw new Error('এই পেন্ডিং আপলোডে কোনো ভোটার ডেটা নেই।');
      }

      const centerId = buildDeterministicCenterId(
        safeDivision,
        safeDistrict,
        safeUpazila,
        safeUnion,
        safeWard,
        safeCenterName
      );

      const nowTimestamp = Date.now();
      let existingData: Record<string, unknown> | null = null;
      try {
        const existingCenterSnap = await get(ref(rtdb, `settings/centers/${centerId}`));
        existingData = existingCenterSnap.val() as Record<string, unknown> | null;
      } catch {
        // Fallback when pre-read of single center fails; rely on loaded centers metadata
      }
      const matchedExistingCenter = centers.find((c) => c.id === centerId);

      // Determine whether to merge with existing center voters (e.g. male uploaded earlier, female now)
      const explicitMerge = mergePendingMap[item.id];
      const autoMergeDisjointGender =
        Boolean(matchedExistingCenter) &&
        ((matchedExistingCenter!.maleCount > 0 &&
          matchedExistingCenter!.femaleCount === 0 &&
          item.femaleCount > 0 &&
          item.maleCount === 0) ||
          (matchedExistingCenter!.femaleCount > 0 &&
            matchedExistingCenter!.maleCount === 0 &&
            item.maleCount > 0 &&
            item.femaleCount === 0));
      const shouldMerge =
        explicitMerge !== undefined ? explicitMerge : autoMergeDisjointGender;

      let existingParsed: VoterRecord[] = [];
      if (shouldMerge) {
        const existingVotersSnap = await get(ref(rtdb, `voters/${centerId}`));
        if (existingVotersSnap.exists()) {
          existingParsed = parseRtdbVotersSnapshot({
            [centerId]: existingVotersSnap.val(),
          });
        }
      }

      const mergeResult = mergeCenterVotersForUpload({
        centerId,
        division: safeDivision,
        district: safeDistrict,
        upazila: safeUpazila,
        union: safeUnion,
        ward: safeWard,
        centerName: safeCenterName,
        formAreaCode: safeFormAreaCode,
        existingCenterAreaCode: existingData?.voterAreaCode
          ? cleanStr(existingData.voterAreaCode, 120)
          : '',
        existingVoters: existingParsed,
        incomingRows: item.voters,
        mergeWithExisting: shouldMerge,
        nowTimestamp,
      });

      const createdAt =
        existingData && existingData.createdAt ? existingData.createdAt : nowTimestamp;

      const centerPayload: Record<string, unknown> = {
        division: safeDivision,
        district: safeDistrict,
        upazila: safeUpazila,
        union: safeUnion,
        ward: mergeResult.resolvedWard || safeWard,
        centerName: safeCenterName,
        votingCenter: safeCenterName,
        totalVoters: mergeResult.totalVoters,
        maleCount: mergeResult.maleCount,
        femaleCount: mergeResult.femaleCount,
        uploadedByUid: item.uploadedByUid || auth.currentUser?.uid || adminUid,
        createdAt,
        updatedAt: nowTimestamp,
      };
      if (mergeResult.mergedAreaCode) {
        centerPayload.voterAreaCode = mergeResult.mergedAreaCode;
      }

      try {
        await set(ref(rtdb, `settings/centers/${centerId}`), centerPayload);
      } catch (err1) {
        const msg = err1 instanceof Error ? err1.message : String(err1);
        throw new Error(`settings/centers/${centerId} — ${msg}`);
      }

      try {
        await set(ref(rtdb, `voters/${centerId}`), mergeResult.votersMap);
      } catch (err2) {
        const msg = err2 instanceof Error ? err2.message : String(err2);
        throw new Error(`voters/${centerId} — ${msg}`);
      }

      try {
        await remove(ref(rtdb, `pending_uploads/${item.id}`));
      } catch (err3) {
        const msg = err3 instanceof Error ? err3.message : String(err3);
        throw new Error(`pending_uploads/${item.id} — ${msg}`);
      }

      await refreshCenters();
      setPendingUploadSuccess(
        `"${safeCenterName}" কেন্দ্রের ${formatBnNumber(
          mergeResult.totalVoters
        )} জন ভোটার অনুমোদিত হয়ে মূল ডাটাবেসে যুক্ত হয়েছে (নতুন: ${formatBnNumber(
          mergeResult.addedNewCount
        )} জন)।`
      );
      setTimeout(() => setPendingUploadSuccess(null), 5000);
    } catch (err) {
      const permDenied = isPermissionDeniedError(err);
      setPendingPermissionError(permDenied);
      setPendingUploadError(
        permDenied
          ? `অনুমোদন ব্যর্থ হয়েছে (${
              err instanceof Error ? err.message : 'PERMISSION_DENIED'
            })। Firebase Console → Realtime Database → Rules-এ নিচের নিয়মগুলো Publish করুন।`
          : err instanceof Error
          ? `অনুমোদন ব্যর্থ হয়েছে: ${err.message}`
          : 'পেন্ডিং আপলোড অনুমোদন করা যায়নি।'
      );
    } finally {
      setPendingActionId(null);
    }
  };

  const handleRejectPendingUpload = async (uploadId: string) => {
    setPendingActionId(uploadId);
    setPendingUploadError(null);
    try {
      await remove(ref(rtdb, `pending_uploads/${uploadId}`));
      setConfirmRejectPendingId(null);
      setPendingUploadSuccess('পেন্ডিং আপলোড তালিকা থেকে মুছে ফেলা হয়েছে।');
      setTimeout(() => setPendingUploadSuccess(null), 3500);
    } catch (err) {
      setPendingUploadError(
        err instanceof Error ? err.message : 'পেন্ডিং আপলোড মুছে ফেলা যায়নি।'
      );
    } finally {
      setPendingActionId(null);
    }
  };

  const handleImportCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportFeedback(null);

    const { division, district, upazila, union, ward, centerName, voterAreaCode } =
      importLocation;

    const csvFirstWard =
      importMode === 'csv'
        ? parsedCsvRows.map((r) => sanitizeCsvText(r.ward)).find(Boolean) || ''
        : '';
    const effectiveWard = ward.trim() || csvFirstWard;

    if (
      !division.trim() ||
      !district.trim() ||
      !upazila.trim() ||
      !union.trim() ||
      !effectiveWard ||
      !centerName.trim()
    ) {
      setImportFeedback({
        type: 'error',
        text: 'অনুগ্রহ করে বিভাগ, জেলা, উপজেলা নির্বাচন করুন এবং ইউনিয়ন, ওয়ার্ড নম্বর ও ভোট কেন্দ্রের নাম লিখুন।',
      });
      return;
    }

    let parsedRows: RawVoterImportRow[];
    if (importMode === 'csv') {
      if (parsedCsvRows.length === 0) {
        setImportFeedback({
          type: 'error',
          text: 'অনুগ্রহ করে একটি বৈধ ভোটার তালিকা CSV (.csv) ফাইল নির্বাচন করুন।',
        });
        return;
      }
      parsedRows = parsedCsvRows;
    } else {
      if (!impJsonText.trim()) {
        setImportFeedback({
          type: 'error',
          text: 'অনুগ্রহ করে সঠিক JSON তালিকা পেস্ট করুন।',
        });
        return;
      }
      try {
        const candidate = JSON.parse(impJsonText);
        if (!Array.isArray(candidate) || candidate.length === 0) {
          throw new Error('JSON অবশ্যই ভোটার তথ্যের একটি অ-শূন্য তালিকা (Array) হতে হবে।');
        }
        parsedRows = candidate;
      } catch (err) {
        setImportFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : 'JSON ফরম্যাট সঠিক নয়।',
        });
        return;
      }
    }

    setImporting(true);
    try {
      const currentUid = auth.currentUser?.uid || adminUid;
      if (!currentUid) {
        throw new Error('অ্যাডমিন অ্যাকাউন্ট লগইন করা নেই। অনুগ্রহ করে পুনরায় সাইন ইন করুন।');
      }

      const cleanStr = (val: unknown, maxLen: number): string =>
        sanitizeCsvText(val).slice(0, maxLen);

      const safeDivision = cleanStr(division, 100);
      const safeDistrict = cleanStr(district, 100);
      const safeUpazila = cleanStr(upazila, 100);
      const safeUnion = cleanStr(union, 120);
      const safeWard = cleanStr(effectiveWard, 30);
      const safeCenterName = cleanStr(centerName, 200);
      const csvFirstAreaCode = mergeUniqueAreaCodes(
        parsedRows.map((r) => cleanStr(r.voterAreaCode, 60))
      );
      const safeFormAreaCode = mergeUniqueAreaCodes([
        cleanStr(voterAreaCode, 120),
        csvFirstAreaCode,
      ]);

      if (
        !safeDivision ||
        !safeDistrict ||
        !safeUpazila ||
        !safeUnion ||
        !safeWard ||
        !safeCenterName
      ) {
        throw new Error('কেন্দ্রের বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড এবং নাম খালি রাখা যাবে না।');
      }

      // Generate deterministic centerId from Admin-entered Division, District, Upazila, Union, Ward & Center Name
      const centerId = buildDeterministicCenterId(
        safeDivision,
        safeDistrict,
        safeUpazila,
        safeUnion,
        safeWard,
        safeCenterName
      );
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(centerId)) {
        throw new Error('অবৈধ centerId তৈরি হয়েছে।');
      }

      const nowTimestamp = Date.now();
      let existingData: Record<string, unknown> | null = null;
      let existingParsedVoters: VoterRecord[] = [];

      try {
        const [existingCenterSnap, existingVotersSnap] = await Promise.all([
          get(ref(rtdb, `settings/centers/${centerId}`)),
          mergeExistingOnImport
            ? get(ref(rtdb, `voters/${centerId}`))
            : Promise.resolve(null),
        ]);
        existingData = existingCenterSnap.val() as Record<string, unknown> | null;
        if (existingVotersSnap && existingVotersSnap.exists()) {
          existingParsedVoters = parseRtdbVotersSnapshot({
            [centerId]: existingVotersSnap.val(),
          });
        }
      } catch {
        // Fallback when pre-read fails
      }

      const mergeResult = mergeCenterVotersForUpload({
        centerId,
        division: safeDivision,
        district: safeDistrict,
        upazila: safeUpazila,
        union: safeUnion,
        ward: safeWard,
        centerName: safeCenterName,
        formAreaCode: safeFormAreaCode,
        existingCenterAreaCode: existingData?.voterAreaCode
          ? cleanStr(existingData.voterAreaCode, 120)
          : '',
        existingVoters: existingParsedVoters,
        incomingRows: parsedRows,
        mergeWithExisting: mergeExistingOnImport,
        nowTimestamp,
      });

      const createdAt =
        existingData && existingData.createdAt ? existingData.createdAt : nowTimestamp;

      const centerPayload: Record<string, unknown> = {
        division: safeDivision,
        district: safeDistrict,
        upazila: safeUpazila,
        union: safeUnion,
        ward: mergeResult.resolvedWard || safeWard,
        centerName: safeCenterName,
        votingCenter: safeCenterName,
        totalVoters: mergeResult.totalVoters,
        maleCount: mergeResult.maleCount,
        femaleCount: mergeResult.femaleCount,
        uploadedByUid: currentUid,
        createdAt,
        updatedAt: nowTimestamp,
      };
      if (mergeResult.mergedAreaCode) {
        centerPayload.voterAreaCode = mergeResult.mergedAreaCode;
      }

      try {
        await set(ref(rtdb, `settings/centers/${centerId}`), centerPayload);
      } catch (err1) {
        const msg = err1 instanceof Error ? err1.message : String(err1);
        throw new Error(`settings/centers/${centerId} — ${msg}`);
      }

      try {
        await set(ref(rtdb, `voters/${centerId}`), mergeResult.votersMap);
      } catch (err2) {
        const msg = err2 instanceof Error ? err2.message : String(err2);
        throw new Error(`voters/${centerId} — ${msg}`);
      }

      const summaryParts: string[] = [
        `"${safeCenterName}" কেন্দ্রে মোট ${formatBnNumber(mergeResult.totalVoters)} জন ভোটার সংরক্ষিত হয়েছে`,
      ];
      if (existingParsedVoters.length > 0 && mergeExistingOnImport) {
        summaryParts.push(
          `নতুন যুক্ত: ${formatBnNumber(mergeResult.addedNewCount)} জন`,
          `মেটাডাটা আপডেট (পুনরাবৃত্তি পরিহার): ${formatBnNumber(
            mergeResult.updatedExistingCount
          )} জন`
        );
      }
      if (mergeResult.skippedDuplicateCount > 0) {
        summaryParts.push(
          `CSV-এর অভ্যন্তরীণ ডুপ্লিকেট বাদ: ${formatBnNumber(
            mergeResult.skippedDuplicateCount
          )}টি`
        );
      }
      if (mergeResult.mergedAreaCode) {
        summaryParts.push(`এলাকা কোড: ${toBanglaDigits(mergeResult.mergedAreaCode)}`);
      }

      setImportFeedback({
        type: 'success',
        text: `${summaryParts.join(' · ')}।`,
      });
      setImportLocation((prev) => ({
        ...prev,
        centerName: '',
        voterAreaCode: '',
      }));
      setCsvFileName('');
      setParsedCsvRows([]);
      setImpJsonText('');
      await refreshCenters();
    } catch (err) {
      console.error('CSV/Center upload failed:', err);
      const permDenied = isPermissionDeniedError(err);
      const message =
        err instanceof Error
          ? err.message
          : 'ভোটকেন্দ্র ও ভোটার তালিকা আপলোড করা যায়নি।';
      setImportFeedback({
        type: 'error',
        isPermissionError: permDenied,
        text: permDenied
          ? `আপলোড ব্যর্থ হয়েছে (${message})। Firebase Console → Realtime Database → Rules-এ নিচের নিয়মগুলো Publish করুন।`
          : `আপলোড ব্যর্থ হয়েছে: ${message}`,
      });
    } finally {
      setImporting(false);
    }
  };

  const filteredRequests = useMemo(() => {
    const q = requestSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return [
        r.name,
        r.phone,
        r.email ?? '',
        r.division,
        r.district,
        r.upazila,
        r.union,
        r.centerName ?? '',
        r.paymentNote,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [requests, statusFilter, requestSearch]);

  const counts = useMemo(() => {
    return {
      all: requests.length,
      pending: requests.filter((r) => r.status === 'pending').length,
      approved: requests.filter((r) => r.status === 'approved').length,
      blocked: requests.filter((r) => r.status === 'blocked').length,
    };
  }, [requests]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">অ্যাডমিনিস্ট্রেটর কনসোল</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            ব্যবহারকারীর সক্রিয়করণ আবেদন অনুমোদন করুন এবং ভোটকেন্দ্রের ডাটাবেস পরিচালনা করুন।
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('requests')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'requests'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            সক্রিয়করণের আবেদন ({formatBnNumber(counts.pending)}টি অপেক্ষমাণ)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pendingUploads')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'pendingUploads'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Pending Approvals ({formatBnNumber(pendingUploads.length)})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('centers')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'centers'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            ভোটকেন্দ্রসমূহ ({formatBnNumber(centers.length)})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('seatPlans')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'seatPlans'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            আসন বিন্যাস
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('campaignSettings')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'campaignSettings'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            স্লিপের প্রচারণা ও হেডার
          </button>
        </div>
      </div>

      {activeTab === 'pendingUploads' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Pending Approvals — ইউজারদের জমাকৃত PDF ভোটার তালিকা
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                এলাকা বা ভোটকেন্দ্রের নাম প্রয়োজন হলে Edit করুন, CSV ডাউনলোড করে যাচাই করুন এবং Approve বাটনে ক্লিক করে মূল ডাটাবেসে যুক্ত করুন।
              </p>
            </div>
            <span className="text-xs font-medium px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-900">
              মোট পেন্ডিং: {formatBnNumber(pendingUploads.length)}টি কেন্দ্র
            </span>
          </div>

          {pendingUploadError && (
            <div className="mx-4 mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{pendingUploadError}</span>
              </div>

              {pendingPermissionError && (
                <div className="bg-white border border-red-200 rounded-lg p-3 space-y-2 text-slate-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      <ShieldAlert className="w-4 h-4 text-red-600" />
                      Firebase Realtime Database Rules সমাধান (Firebase Console → Realtime Database → Rules)
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(RECOMMENDED_RTDB_RULES_JSON);
                        setCopiedRules(true);
                        setTimeout(() => setCopiedRules(false), 3000);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {copiedRules ? 'কপি হয়েছে!' : 'Rules কপি করুন'}
                    </button>
                  </div>
                  <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-48">
                    {RECOMMENDED_RTDB_RULES_JSON}
                  </pre>
                </div>
              )}
            </div>
          )}

          {pendingUploadSuccess && (
            <div className="mx-4 mt-4 flex items-start gap-2.5 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-950">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              <span>{pendingUploadSuccess}</span>
            </div>
          )}

          {loadingPendingUploads ? (
            <div className="p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
              পেন্ডিং তালিকা লোড হচ্ছে...
            </div>
          ) : pendingUploads.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              বর্তমানে অনুমোদনের জন্য কোনো পেন্ডিং PDF আপলোড নেই।
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    <th className="py-2.5 px-4">ভোট কেন্দ্র ও আপলোডকারী</th>
                    <th className="py-2.5 px-3">বিভাগ / জেলা / উপজেলা / ইউনিয়ন / ওয়ার্ড</th>
                    <th className="py-2.5 px-3 text-right">ভোটার সংখ্যা</th>
                    <th className="py-2.5 px-3">তারিখ</th>
                    <th className="py-2.5 px-4 text-right">পদক্ষেপ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {pendingUploads.map((item) => {
                    const targetCenterId =
                      item.division &&
                      item.district &&
                      item.upazila &&
                      item.union &&
                      item.ward &&
                      item.centerName
                        ? buildDeterministicCenterId(
                            item.division,
                            item.district,
                            item.upazila,
                            item.union,
                            item.ward,
                            item.centerName
                          )
                        : '';
                    const existingMatchedCenter = targetCenterId
                      ? centers.find((c) => c.id === targetCenterId)
                      : undefined;
                    const autoMergeChecked =
                      Boolean(existingMatchedCenter) &&
                      ((existingMatchedCenter!.maleCount > 0 &&
                        existingMatchedCenter!.femaleCount === 0 &&
                        item.femaleCount > 0 &&
                        item.maleCount === 0) ||
                        (existingMatchedCenter!.femaleCount > 0 &&
                          existingMatchedCenter!.maleCount === 0 &&
                          item.maleCount > 0 &&
                          item.femaleCount === 0));
                    const isMergeEnabled =
                      mergePendingMap[item.id] !== undefined
                        ? mergePendingMap[item.id]
                        : autoMergeChecked;
                    const isPreviewOpen = previewPendingId === item.id;

                    return (
                      <React.Fragment key={item.id}>
                        <tr className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">
                              {item.centerName || 'নামহীন কেন্দ্র'}
                            </div>
                            {item.voterAreaCode && (
                              <div className="text-[11px] font-mono text-slate-500">
                                এলাকা কোড: {item.voterAreaCode}
                              </div>
                            )}
                            <div className="text-[11px] text-slate-600 mt-1">
                              আপলোডকারী:{' '}
                              {item.uploaderName || item.uploaderEmail || item.uploadedByUid}
                              {item.uploaderPhone ? ` (${item.uploaderPhone})` : ''}
                            </div>
                            {existingMatchedCenter && (
                              <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={isMergeEnabled}
                                  onChange={(e) =>
                                    setMergePendingMap((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.checked,
                                    }))
                                  }
                                  className="rounded border-emerald-400 text-emerald-700"
                                />
                                বিদ্যমান কেন্দ্রের সাথে যোগ করুন (Merge · পূর্বের{' '}
                                {formatBnNumber(existingMatchedCenter.totalVoters)} জন)
                              </label>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            <div className="font-medium">
                              {item.union}, ওয়ার্ড {item.ward || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {[item.upazila, item.district, item.division]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">
                              মোট {formatBnNumber(item.totalVoters)}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              পুরুষ {formatBnNumber(item.maleCount)} · মহিলা{' '}
                              {formatBnNumber(item.femaleCount)}
                            </div>
                            {item.migratedCount > 0 && (
                              <div className="text-[10px] text-amber-800">
                                মাইগ্রেট/কর্তন: {formatBnNumber(item.migratedCount)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                            {formatIsoDateShort(item.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPendingId((cur) =>
                                    cur === item.id ? null : item.id
                                  )
                                }
                                className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                              >
                                {isPreviewOpen ? 'প্রিভিউ বন্ধ' : 'প্রিভিউ'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditPendingModal(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadPendingCsv(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                CSV
                              </button>
                              <button
                                type="button"
                                disabled={pendingActionId === item.id}
                                onClick={() => handleApprovePendingUpload(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                              >
                                {pendingActionId === item.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-3 h-3" />
                                )}
                                Approve
                              </button>
                              {confirmRejectPendingId === item.id ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={pendingActionId === item.id}
                                    onClick={() => handleRejectPendingUpload(item.id)}
                                    className="px-2 py-1 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                                  >
                                    নিশ্চিত মুছুন
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRejectPendingId(null)}
                                    className="px-2 py-1 text-xs text-slate-600 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                                  >
                                    বাতিল
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRejectPendingId(item.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  বাতিল
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isPreviewOpen && (
                          <tr className="bg-slate-50/70">
                            <td colSpan={5} className="p-4">
                              <div className="text-[11px] font-semibold text-slate-700 mb-2">
                                প্রথম ১৫ জন ভোটারের প্রিভিউ (মোট {formatBnNumber(item.voters.length)} জন)
                              </div>
                              <div className="overflow-x-auto border border-slate-200 rounded-lg bg-white">
                                <table className="w-full text-left border-collapse text-[11px] whitespace-nowrap">
                                  <thead>
                                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                      <th className="py-1.5 px-2.5">লিঙ্গ</th>
                                      <th className="py-1.5 px-2.5">ক্রমিক</th>
                                      <th className="py-1.5 px-2.5">ভোটার নাম</th>
                                      <th className="py-1.5 px-2.5">ভোটার নম্বর</th>
                                      <th className="py-1.5 px-2.5">পিতার নাম</th>
                                      <th className="py-1.5 px-2.5">মাতার নাম</th>
                                      <th className="py-1.5 px-2.5">জন্ম তারিখ</th>
                                      <th className="py-1.5 px-2.5">ঠিকানা</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {item.voters.slice(0, 15).map((v, idx) => (
                                      <tr
                                        key={idx}
                                        className={
                                          v.name === 'মাইগ্রেট/কর্তন' ? 'bg-amber-50/60' : ''
                                        }
                                      >
                                        <td className="py-1.5 px-2.5">{v.gender}</td>
                                        <td className="py-1.5 px-2.5 font-mono">
                                          {v.voterSerial}
                                        </td>
                                        <td className="py-1.5 px-2.5 font-medium text-slate-900">
                                          {v.name}
                                        </td>
                                        <td className="py-1.5 px-2.5 font-mono">
                                          {v.voterNo || '—'}
                                        </td>
                                        <td className="py-1.5 px-2.5">{v.fatherName || '—'}</td>
                                        <td className="py-1.5 px-2.5">{v.motherName || '—'}</td>
                                        <td className="py-1.5 px-2.5 font-mono">
                                          {v.dateOfBirth || '—'}
                                        </td>
                                        <td className="py-1.5 px-2.5 max-w-[220px] truncate">
                                          {v.address || '—'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : activeTab === 'requests' ? (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={requestSearch}
                onChange={(e) => setRequestSearch(e.target.value)}
                placeholder="নাম, মোবাইল, এলাকা বা TrxID দিয়ে খুঁজুন..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {REQUEST_STATUS_FILTERS.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    statusFilter === st.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st.label} ({formatBnNumber(counts[st.id])})
                </button>
              ))}
            </div>
          </div>

          {requestsError && (
            <div className="mx-4 mt-4 flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{requestsError}</span>
            </div>
          )}

          {loadingRequests ? (
            <div className="p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
              আবেদন তালিকা লোড হচ্ছে...
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              আপনার ফিল্টার অনুযায়ী কোনো আবেদন পাওয়া যায়নি।
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    <th className="py-2.5 px-4">আবেদনকারী</th>
                    <th className="py-2.5 px-3">এলাকা</th>
                    <th className="py-2.5 px-3">পেমেন্ট নোট</th>
                    <th className="py-2.5 px-3">অবস্থা</th>
                    <th className="py-2.5 px-3">হালনাগাদ</th>
                    <th className="py-2.5 px-4 text-right">পদক্ষেপ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {filteredRequests.map((req) => (
                    <tr key={req.userId} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{req.name || 'নামহীন ব্যবহারকারী'}</div>
                        <div className="font-mono tabular-nums text-slate-600">{req.phone}</div>
                        {req.email && (
                          <div className="text-[11px] font-mono text-slate-500 truncate max-w-[200px]">
                            {req.email}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700 space-y-0.5">
                        <div className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                          {getAccessScopeDescriptionBn(req, false)}
                        </div>
                        {(req.union || req.ward) && (
                          <div>
                            {[req.union, req.ward ? `ওয়ার্ড ${req.ward}` : '']
                              .filter(Boolean)
                              .join(', ')}
                          </div>
                        )}
                        {resolveUserAccessScope(req, false) === 'center' && req.centerName && (
                          <div className="text-[11px] font-medium text-emerald-800 flex items-center gap-1.5 flex-wrap">
                            <span>কেন্দ্র: {req.centerName}</span>
                            {req.centerId ? (
                              <span className="text-[10px] font-mono bg-emerald-50 border border-emerald-200 text-emerald-800 px-1.5 py-0.5 rounded">
                                লিংকড
                              </span>
                            ) : findMatchingCenterForRequest(req, centers) ? (
                              <span className="text-[10px] bg-sky-50 border border-sky-200 text-sky-800 px-1.5 py-0.5 rounded">
                                অনুমোদনে স্বয়ংক্রিয় লিংক হবে
                              </span>
                            ) : (
                              <span className="text-[10px] bg-amber-50 border border-amber-200 text-amber-800 px-1.5 py-0.5 rounded">
                                কেন্দ্র মিলেনি
                              </span>
                            )}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500">
                          {[req.upazila, req.district, req.division].filter(Boolean).join(' · ') || '—'}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700 max-w-[200px] break-words">
                        {req.paymentNote}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {req.status === 'approved' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                              <span className="text-emerald-800">অনুমোদিত</span>
                            </>
                          ) : req.status === 'blocked' ? (
                            <>
                              <Ban className="w-3.5 h-3.5 text-red-600" />
                              <span className="text-red-700">স্থগিত</span>
                            </>
                          ) : (
                            <>
                              <Clock className="w-3.5 h-3.5 text-amber-600" />
                              <span className="text-amber-800">অপেক্ষমাণ</span>
                            </>
                          )}
                        </span>
                      </td>
                      <td className="py-3 px-3 tabular-nums text-slate-500 whitespace-nowrap">
                        {formatIsoDateShort(req.updatedAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditRequestModal(req)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            এডিট / কেন্দ্র
                          </button>
                          {req.status !== 'approved' && (
                            <button
                              type="button"
                              disabled={updatingUid === req.userId}
                              onClick={() => handleUpdateUserStatus(req.userId, 'approved')}
                              className="px-2.5 py-1 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                            >
                              অনুমোদন দিন
                            </button>
                          )}
                          {req.status !== 'blocked' && (
                            <button
                              type="button"
                              disabled={updatingUid === req.userId}
                              onClick={() => handleUpdateUserStatus(req.userId, 'blocked')}
                              className="px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                            >
                              ব্লক করুন
                            </button>
                          )}
                          {req.status !== 'pending' && (
                            <button
                              type="button"
                              disabled={updatingUid === req.userId}
                              onClick={() => handleUpdateUserStatus(req.userId, 'pending')}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                            >
                              অপেক্ষমাণ রাখুন
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : activeTab === 'campaignSettings' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveCampaignSettings}
            className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                স্লিপের প্রচারণা ও হেডার (রঙিন শেয়ার কার্ড ও প্রিন্টার্স লাইন)
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                এখান থেকে সেভ করা তথ্য Firebase Realtime Database-এর settings নোডে সংরক্ষিত হবে।
              </p>
            </div>

            {campaignSavedMsg && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{campaignSavedMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  নির্বাচনের নাম ও সাল
                </label>
                <input
                  type="text"
                  value={campaignConfig.electionNameYear}
                  onChange={(e) =>
                    updateCampaignConfig({ electionNameYear: e.target.value })
                  }
                  placeholder="ইউনিয়ন পরিষদ নির্বাচন - ২০২৬"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  পদের নাম
                </label>
                <input
                  type="text"
                  value={campaignConfig.postName}
                  onChange={(e) => updateCampaignConfig({ postName: e.target.value })}
                  placeholder="চেয়ারম্যান পদপ্রার্থী"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  প্রার্থীর নাম
                </label>
                <input
                  type="text"
                  value={campaignConfig.candidateName}
                  onChange={(e) => updateCampaignConfig({ candidateName: e.target.value })}
                  placeholder="যেমন: মোঃ মোস্তফা কামাল"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  নির্বাচনী প্রতীক
                </label>
                <input
                  type="text"
                  value={campaignConfig.symbolName}
                  onChange={(e) => updateCampaignConfig({ symbolName: e.target.value })}
                  placeholder="যেমন: কলম"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  উপরের কোণার ব্যাজ
                </label>
                <input
                  type="text"
                  value={campaignConfig.topBadgeText ?? ''}
                  onChange={(e) => updateCampaignConfig({ topBadgeText: e.target.value })}
                  placeholder="স্মার্ট ভোট, স্মার্ট বাংলাদেশ"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  লাল রিবন প্রচারণা
                </label>
                <input
                  type="text"
                  value={campaignConfig.redRibbonText ?? ''}
                  onChange={(e) => updateCampaignConfig({ redRibbonText: e.target.value })}
                  placeholder="আপনার মূল্যবান ভোট দিন"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  প্রার্থীর স্লোগান
                </label>
                <input
                  type="text"
                  value={campaignConfig.campaignSlogan ?? ''}
                  onChange={(e) => updateCampaignConfig({ campaignSlogan: e.target.value })}
                  placeholder="উন্নয়নের ধারাবাহিকতায় পাশে থাকুন"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  নিচের কোণার ব্যাজ
                </label>
                <input
                  type="text"
                  value={campaignConfig.bottomBadgeText ?? ''}
                  onChange={(e) =>
                    updateCampaignConfig({ bottomBadgeText: e.target.value })
                  }
                  placeholder="ভোট দিন, দেশ গড়ুন"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ভোট প্রার্থনা
                </label>
                <input
                  type="text"
                  value={campaignConfig.footerNote}
                  onChange={(e) => updateCampaignConfig({ footerNote: e.target.value })}
                  placeholder="মূল্যবান ভোট ও দোয়া চাই"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="sm:col-span-2 pt-2 border-t border-slate-200 space-y-3">
                <div className="text-xs font-semibold text-slate-900">
                  মুদ্রণকারীর তথ্য (বাধ্যতামূলক প্রিন্টার্স লাইন)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      মুদ্রণকারী প্রতিষ্ঠানের নাম ও ঠিকানা
                    </label>
                    <input
                      type="text"
                      value={campaignConfig.printerNameAddress}
                      onChange={(e) =>
                        updateCampaignConfig({ printerNameAddress: e.target.value })
                      }
                      placeholder="যেমন: সাতক্ষীরা ডিজিটাল প্রেস, বড় বাজার, সাতক্ষীরা"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      সংখ্যা
                    </label>
                    <input
                      type="text"
                      value={campaignConfig.printQuantity}
                      onChange={(e) =>
                        updateCampaignConfig({ printQuantity: e.target.value })
                      }
                      placeholder="৫,০০০ কপি"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      তারিখ
                    </label>
                    <input
                      type="text"
                      value={campaignConfig.printDate}
                      onChange={(e) =>
                        updateCampaignConfig({ printDate: e.target.value })
                      }
                      placeholder="০৫ ফেব্রুয়ারি ২০২৬"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-800">প্রার্থীর ছবি</div>
                <div className="flex items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5" />
                    {campaignConfig.candidatePhotoUrl ? 'পরিবর্তন' : 'আপলোড'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleCampaignImagePick(e, 'candidatePhotoUrl')}
                      className="sr-only"
                    />
                  </label>
                  {campaignConfig.candidatePhotoUrl && (
                    <button
                      type="button"
                      onClick={() => updateCampaignConfig({ candidatePhotoUrl: '' })}
                      className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-800">প্রতীকের ছবি</div>
                <div className="flex items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5" />
                    {campaignConfig.symbolPhotoUrl ? 'পরিবর্তন' : 'আপলোড'}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleCampaignImagePick(e, 'symbolPhotoUrl')}
                      className="sr-only"
                    />
                  </label>
                  {campaignConfig.symbolPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => updateCampaignConfig({ symbolPhotoUrl: '' })}
                      className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingCampaign}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingCampaign ? 'সংরক্ষণ হচ্ছে...' : 'প্রচারণা ও সেটিংস সংরক্ষণ করুন'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col items-center space-y-3">
            <div className="w-full flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900">রঙিন PNG শেয়ার কার্ড প্রিভিউ</span>
              <span className="text-slate-500 tabular-nums">৮ × ১২ সেমি (২:৩)</span>
            </div>
            <div className="w-[320px] h-[480px] max-w-full">
              <VoterSlipCard
                voter={allVoters?.[0] ?? PERMANENT_DEMO_VOTERS[0]}
                config={campaignConfig}
                monochrome={false}
              />
            </div>
          </div>
        </div>
      ) : activeTab === 'seatPlans' ? (
        <SeatPlanManager
          centers={centers}
          allVoters={allVoters}
          seatPlans={seatPlans}
          currentUserId={adminUid}
          isModalOpen={seatPlanModalOpen}
          onOpenModal={() => setSeatPlanModalOpen(true)}
          onCloseModal={() => setSeatPlanModalOpen(false)}
          onSeatPlanUpdated={onSeatPlanUpdated}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowPdfImporter((s) => !s);
                setShowImporter(false);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5" />
              {showPdfImporter ? 'PDF আপলোড প্যানেল বন্ধ করুন' : 'PDF থেকে ভোটার তালিকা আপলোড'}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowImporter((s) => !s);
                setShowPdfImporter(false);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {showImporter ? 'CSV আপলোড প্যানেল বন্ধ করুন' : 'নতুন কেন্দ্রের CSV আপলোড করুন'}
            </button>
          </div>

          {showPdfImporter && auth.currentUser && (
            <PdfVoterUploadView
              user={auth.currentUser}
              userRequest={null}
              isAdmin={true}
              centersList={centers}
              onSavedDirectToDatabase={refreshCenters}
            />
          )}

          {showImporter && (
            <form
              onSubmit={handleImportCenter}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    নতুন ভোটকেন্দ্র ও ভোটার তালিকা CSV আপলোড করুন
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    মোবাইল অ্যাপের মতো বিভাগ, জেলা ও উপজেলা ড্রপডাউন থেকে নির্বাচন করে ইউনিয়ন, ওয়ার্ড ও ভোট কেন্দ্র লিখুন এবং CSV ফাইল আপলোড করুন।
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setImportMode('csv')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      importMode === 'csv'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    CSV ফাইল
                  </button>
                  <button
                    type="button"
                    onClick={() => setImportMode('json')}
                    className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      importMode === 'json'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    JSON পেস্ট
                  </button>
                </div>
              </div>

              {importFeedback && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-3 ${
                    importFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{importFeedback.text}</span>
                  </div>

                  {importFeedback.isPermissionError && (
                    <div className="bg-white border border-red-200 rounded-lg p-3 space-y-2 text-slate-800">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                          <ShieldAlert className="w-4 h-4 text-red-600" />
                          Firebase Realtime Database Rules সমাধান (Firebase Console → Realtime Database → Rules)
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(RECOMMENDED_RTDB_RULES_JSON);
                            setCopiedRules(true);
                            setTimeout(() => setCopiedRules(false), 3000);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {copiedRules ? 'কপি হয়েছে!' : 'Rules কপি করুন'}
                        </button>
                      </div>
                      <pre className="p-2.5 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-48">
                        {RECOMMENDED_RTDB_RULES_JSON}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              <BdLocationSelector
                value={importLocation}
                onChange={setImportLocation}
                requireCenterName={true}
                showAreaCode={true}
                compact={true}
                enableDynamicCenterSuggestions={true}
                preloadedCenters={centers}
              />

              <p className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                নিরাপত্তা নিয়ম: CSV ফাইলের &ldquo;ভোট কেন্দ্র&rdquo; কলামটি উপেক্ষা করা হবে এবং ওপরে অ্যাডমিনের নির্বাচিত বা লিখিত ভোটকেন্দ্রের নাম ও ইউনিক centerId প্রতিটি ভোটারের সাথে যুক্ত হবে। CSV-এর &ldquo;ওয়ার্ড&rdquo; ও &ldquo;ভোটার এলাকা কোড&rdquo; কলাম স্বয়ংক্রিয়ভাবে সংরক্ষিত হবে।
              </p>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={mergeExistingOnImport}
                  onChange={(e) => setMergeExistingOnImport(e.target.checked)}
                  className="mt-0.5 rounded border-slate-400 text-emerald-700 focus:ring-emerald-600"
                />
                <span>
                  <span className="font-semibold text-slate-900">
                    একই কেন্দ্রে আগে থেকে ভোটার থাকলে পুনরাবৃত্তি পরিহার করে কেবল অতিরিক্ত ভোটার যুক্ত ও মেটাডাটা আপডেট করুন
                  </span>
                  <span className="block text-[11px] text-slate-600 mt-0.5">
                    চালু থাকলে আগের ভোটারদের ভবন/কক্ষ বিন্যাস অপরিবর্তিত রেখে ওয়ার্ড ও ভোটার এলাকা কোড আপডেট হবে এবং কেবল নতুন ভোটার যোগ হবে।
                  </span>
                </span>
              </label>

              {importMode === 'csv' ? (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      ভোটার তালিকা CSV ফাইল নির্বাচন করুন (.csv — একসাথে একাধিক ফাইল নেওয়া যাবে) *
                    </span>
                    <button
                      type="button"
                      onClick={handleDownloadSampleCsv}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      নমুনা CSV ডাউনলোড
                    </button>
                  </div>

                  <label className="flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed border-slate-300 rounded-xl bg-slate-50/70 hover:bg-emerald-50/40 hover:border-emerald-400 transition-colors cursor-pointer text-center">
                    <FileSpreadsheet className="w-8 h-8 text-emerald-700" />
                    <div className="text-xs font-semibold text-slate-800">
                      {csvFileName
                        ? `নির্বাচিত ফাইল: ${csvFileName}`
                        : 'কম্পিউটার বা মোবাইল থেকে এক বা একাধিক CSV ফাইল বেছে নিতে এখানে ক্লিক করুন'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ১৩টি বাংলা কলাম: ভোট কেন্দ্র, লিঙ্গ, ওয়ার্ড, ভোটার ক্রমিক, ভোটার নাম, ভোটার নম্বর, পিতার নাম, মাতার নাম, জন্ম তারিখ, ঠিকানা, পেশা, ভোটার এলাকা, ভোটার এলাকা কোড
                    </div>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      multiple
                      onChange={handleCsvFileSelected}
                      className="sr-only"
                    />
                  </label>

                  {parsedCsvRows.length > 0 && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-emerald-950">
                          মোট {formatBnNumber(parsedCsvRows.length)} জন ভোটার শনাক্ত হয়েছে (আপলোডের জন্য প্রস্তুত)
                        </span>
                        <span className="text-[11px] font-medium text-emerald-900">
                          ওয়ার্ডঃ-{' '}
                          {toBanglaDigits(
                            parsedCsvRows.map((r) => r.ward).find(Boolean) ||
                              importLocation.ward ||
                              '—'
                          )}{' '}
                          | ভোটার এলাকা কোডঃ-{' '}
                          {toBanglaDigits(
                            mergeUniqueAreaCodes(parsedCsvRows.map((r) => r.voterAreaCode)) ||
                              importLocation.voterAreaCode ||
                              '—'
                          )}
                        </span>
                      </div>
                      <div className="text-[11px] text-emerald-900 space-y-0.5">
                        {parsedCsvRows.slice(0, 3).map((row, idx) => (
                          <div key={idx} className="truncate">
                            ক্রমিক: {row.voterSerial || row.centerIndex} · {row.name} · {row.voterNo} · {row.gender || '—'}
                          </div>
                        ))}
                        {parsedCsvRows.length > 3 && (
                          <div className="text-emerald-700">
                            ... আরও {formatBnNumber(parsedCsvRows.length - 3)} জন ভোটার
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ভোটার তালিকা JSON (ফিল্ডসমূহ: voterSerial, name, voterNo, fatherName, motherName, gender, dateOfBirth, address, occupation, votingCenter, voterArea, voterAreaCode)
                  </label>
                  <textarea
                    rows={5}
                    required={importMode === 'json'}
                    value={impJsonText}
                    onChange={(e) => setImpJsonText(e.target.value)}
                    placeholder='[{"voterSerial":"০০১","name":"মোঃ রহিম মিয়া","voterNo":"1234567890123","fatherName":"...","motherName":"...","gender":"পুরুষ","dateOfBirth":"01/01/1985","address":"...","occupation":"কৃষি"}]'
                    className="w-full p-3 text-xs font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={importing}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 rounded-lg hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                >
                  {importing
                    ? 'আপলোড হচ্ছে...'
                    : importMode === 'csv'
                    ? 'CSV ও কেন্দ্র সংরক্ষণ করুন'
                    : 'কেন্দ্র ও ভোটার তালিকা আপলোড করুন'}
                </button>
              </div>
            </form>
          )}

          {!loadingCenters && metadataAudit.totalCenters > 0 && (
            <div
              className={`rounded-xl border p-4 space-y-2.5 text-xs ${
                metadataAudit.missingCodeCenters.length > 0 ||
                metadataAudit.syncableCenters.length > 0
                  ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold">
                    কেন্দ্রের মেটাডাটা যাচাই (ওয়ার্ড ও ভোটার এলাকা কোড):{' '}
                    {formatBnNumber(metadataAudit.completeCount)} /{' '}
                    {formatBnNumber(metadataAudit.totalCenters)}টি কেন্দ্র সম্পূর্ণ
                  </div>
                  <p className="text-[11px] opacity-85 mt-0.5">
                    {metadataAudit.missingCodeCenters.length === 0 &&
                    metadataAudit.syncableCenters.length === 0
                      ? 'সকল কেন্দ্রের ওয়ার্ড ও ভোটার এলাকা কোড সঠিকভাবে সংরক্ষিত আছে এবং সকল স্লিপ ও আসন বিন্যাসে স্বয়ংক্রিয়ভাবে প্রদর্শিত হচ্ছে।'
                      : metadataAudit.syncableCenters.length > 0
                      ? `${formatBnNumber(
                          metadataAudit.syncableCenters.length
                        )}টি কেন্দ্রের ভোটার সারিতে পাওয়া ওয়ার্ড/এলাকা কোড কেন্দ্রের মেটাডাটায় সিঙ্ক করার জন্য প্রস্তুত।`
                      : 'নিচের কেন্দ্রগুলোর ডাটাবেসে এখনো ভোটার এলাকা কোড সংরক্ষিত পাওয়া যায়নি।'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={syncingMetadata}
                  onClick={handleSyncMissingCenterMetadata}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {syncingMetadata ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  {syncingMetadata ? 'সিঙ্ক হচ্ছে...' : 'মেটাডাটা অটো-সিঙ্ক করুন'}
                </button>
              </div>

              {metadataAudit.missingCodeCenters.length > 0 && (
                <div className="bg-white/80 border border-amber-200 rounded-lg px-3 py-2 text-[11px] text-amber-950">
                  <span className="font-semibold">
                    এলাকা কোড অনুপস্থিত ({formatBnNumber(metadataAudit.missingCodeCenters.length)}টি কেন্দ্র — অনুগ্রহ করে এই কেন্দ্রগুলোর CSV পুনরায় আপলোড করুন):
                  </span>{' '}
                  {metadataAudit.missingCodeCenters
                    .map((c) => `${c.centerName || c.votingCenter || 'নামহীন কেন্দ্র'} (ওয়ার্ডঃ- ${toBanglaDigits(c.ward) || '—'})`)
                    .join(' · ')}
                </div>
              )}

              {metadataSyncMsg && (
                <div
                  className={`rounded-lg px-3 py-2 text-[11px] border ${
                    metadataSyncMsg.type === 'success'
                      ? 'bg-emerald-100/80 border-emerald-300 text-emerald-950'
                      : 'bg-red-100/80 border-red-300 text-red-950'
                  }`}
                >
                  {metadataSyncMsg.text}
                </div>
              )}
            </div>
          )}

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loadingCenters ? (
              <div className="p-12 flex items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
                ভোটকেন্দ্রের তালিকা লোড হচ্ছে...
              </div>
            ) : centers.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                এখনো কোনো ভোটকেন্দ্র আপলোড করা হয়নি।
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                      <th className="py-2.5 px-4">ভোটকেন্দ্রের নাম</th>
                      <th className="py-2.5 px-3">প্রশাসনিক এলাকা</th>
                      <th className="py-2.5 px-3 text-right">মোট ভোটার</th>
                      <th className="py-2.5 px-3 text-right">পুরুষ</th>
                      <th className="py-2.5 px-3 text-right">মহিলা</th>
                      <th className="py-2.5 px-4 text-right">পদক্ষেপ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {centers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">
                            {c.centerName || c.votingCenter || 'নামহীন কেন্দ্র'}
                          </div>
                          {c.voterAreaCode && (
                            <div className="text-[11px] font-mono text-slate-500">
                              কোড: {c.voterAreaCode}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-slate-700">
                          <div>
                            {c.union}, ওয়ার্ড {c.ward}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {c.upazila} · {c.district} · {c.division}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatBnNumber(c.totalVoters)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatBnNumber(c.maleCount)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatBnNumber(c.femaleCount)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          {confirmDeleteId === c.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingCenterId === c.id}
                                onClick={() => handleDeleteCenter(c.id)}
                                className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                              >
                                {deletingCenterId === c.id ? 'মুছে ফেলা হচ্ছে...' : 'নিশ্চিত করুন'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1 text-xs text-slate-600 border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer"
                              >
                                বাতিল
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={downloadingCenterCsvId === c.id}
                                onClick={() => handleDownloadApprovedCenterCsv(c)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                              >
                                {downloadingCenterCsvId === c.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Download className="w-3.5 h-3.5" />
                                )}
                                CSV
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(c.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                মুছুন
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {editingRequest && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <MapPin className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    ব্যবহারকারীর এলাকা ও ভোটকেন্দ্র সংশোধন / নির্ধারণ
                  </h2>
                  <p className="text-xs text-slate-500">
                    আপলোডকৃত ডাটাবেস থেকে সঠিক কেন্দ্র নির্বাচন করুন অথবা বানান সংশোধন করে সংরক্ষণ করুন।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingRequest(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
                aria-label="বন্ধ করুন"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <span className="text-slate-500 block">আবেদনকারী</span>
                  <span className="font-semibold text-slate-900">{editingRequest.name}</span>
                  <span className="block font-mono text-slate-600">{editingRequest.phone}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">পেমেন্ট নোট</span>
                  <span className="font-medium text-slate-800 break-words">
                    {editingRequest.paymentNote || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">বর্তমান অবস্থা</span>
                  <span className="font-semibold text-slate-900">
                    {editingRequest.status === 'approved'
                      ? 'অনুমোদিত'
                      : editingRequest.status === 'blocked'
                      ? 'স্থগিত'
                      : 'অপেক্ষমাণ'}
                  </span>
                </div>
              </div>

              {editError && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-900">
                    প্রবেশাধিকারের ধরন / অনুমোদনের স্তর (Access Scope)
                  </label>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                    আওতাভুক্ত কেন্দ্র: {formatBnNumber(editScopeMatchingCentersCount)}টি
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ACCESS_SCOPE_OPTIONS.map((opt) => {
                    const active = editAccessScope === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setEditAccessScope(opt.id);
                          if (opt.id !== 'center') {
                            setEditSelectedCenterId('');
                          }
                        }}
                        className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-600">
                  {ACCESS_SCOPE_OPTIONS.find((o) => o.id === editAccessScope)?.hint}
                </p>
              </div>

              {editAccessScope === 'center' && (
                <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                  <label className="block text-xs font-semibold text-emerald-950">
                    ডাটাবেস থেকে সরাসরি ভোটকেন্দ্র নির্বাচন করুন (centers_list)
                  </label>
                  <select
                    value={editSelectedCenterId}
                    onChange={(e) => handleSelectCenterInEditModal(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-white border border-emerald-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    <option value="">— আপলোডকৃত কেন্দ্রের তালিকা থেকে নির্বাচন করুন —</option>
                    {centers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {getPollingCenterLabel(c) || 'নামহীন কেন্দ্র'} · {c.union} (ওয়ার্ড {c.ward}) —{' '}
                        {c.upazila}, {c.district}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-emerald-900">
                    তালিকা থেকে কেন্দ্র নির্বাচন করলে সঠিক centerId ও এলাকা স্বয়ংক্রিয়ভাবে যুক্ত হবে, ফলে ইউজার লগইন করলেই কেবল এই কেন্দ্রের ভোটার তালিকা দেখতে পাবেন।
                  </p>
                </div>
              )}

              <BdLocationSelector
                value={editLocation}
                scopeLevel={editAccessScope}
                onChange={(next) => {
                  setEditLocation(next);
                  if (editAccessScope === 'center') {
                    const matched = findCenterByLocationValue(next, centers);
                    setEditSelectedCenterId(matched?.id || '');
                  }
                }}
                requireCenterName={editAccessScope === 'center'}
                enableDynamicCenterSuggestions={true}
                preloadedCenters={centers}
              />
            </div>

            <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingRequest(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => handleSaveEditedLocation(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                {savingEdit ? 'সংরক্ষণ হচ্ছে...' : 'তথ্য সংরক্ষণ করুন'}
              </button>
              {editingRequest.status !== 'approved' && (
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => handleSaveEditedLocation(true)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingEdit ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ ও অনুমোদন দিন'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {editingPendingUpload && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  পেন্ডিং আপলোডের এলাকা ও ভোটকেন্দ্র সংশোধন
                </h2>
                <p className="text-xs text-slate-500">
                  বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড এবং ভোট কেন্দ্রের নাম Edit করে সংরক্ষণ বা Approve করুন।
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingPendingUpload(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
                aria-label="বন্ধ করুন"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {pendingEditError && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{pendingEditError}</span>
                </div>
              )}

              <BdLocationSelector
                value={pendingEditLocation}
                onChange={setPendingEditLocation}
                requireCenterName={true}
                showAreaCode={true}
                enableDynamicCenterSuggestions={true}
                preloadedCenters={centers}
              />
            </div>

            <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={savingPendingEdit}
                onClick={() => setEditingPendingUpload(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={savingPendingEdit}
                onClick={() => handleSavePendingEdit(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                {savingPendingEdit ? 'সংরক্ষণ হচ্ছে...' : 'তথ্য সংরক্ষণ করুন'}
              </button>
              <button
                type="button"
                disabled={savingPendingEdit}
                onClick={() => handleSavePendingEdit(true)}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {savingPendingEdit ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ ও Approve করুন'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
