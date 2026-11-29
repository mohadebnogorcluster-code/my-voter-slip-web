import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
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
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type {
  PollingCenter,
  UserRequest,
  UserRequestStatus,
} from '../types/schema';
import {
  formatBnNumber,
  formatIsoDateShort,
  toFirestoreMillis,
} from '../utils/slipHelpers';
import {
  buildDeterministicCenterId,
  parseSerialInteger,
  parseVoterCsvText,
  sanitizeCsvText,
  SAMPLE_VOTER_CSV_CONTENT,
  type ParsedVoterImportRow,
} from '../utils/csvVoterParser';
import { downloadBlob } from '../utils/slipCapture';
import { BdLocationSelector, normalizeGeoText, type BdLocationValue } from './BdLocationSelector';
import { SeatPlanManager } from './SeatPlanManager';

interface AdminConsoleViewProps {
  adminUid: string;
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
  onCentersLoaded,
  onSeatPlanUpdated,
}: AdminConsoleViewProps) {
  const [activeTab, setActiveTab] = useState<'requests' | 'centers' | 'seatPlans'>('requests');
  const [seatPlanModalOpen, setSeatPlanModalOpen] = useState(false);

  // User Requests state
  const [requests, setRequests] = useState<UserRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | UserRequestStatus>('all');
  const [requestSearch, setRequestSearch] = useState('');
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [editingRequest, setEditingRequest] = useState<UserRequest | null>(null);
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
  const [centers, setCenters] = useState<PollingCenter[]>([]);
  const [loadingCenters, setLoadingCenters] = useState(true);
  const [deletingCenterId, setDeletingCenterId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Import state (CSV primary + optional JSON fallback)
  const [showImporter, setShowImporter] = useState(false);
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
  const [importing, setImporting] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Subscribe to user_requests
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, 'user_requests'),
      (snap) => {
        const list: UserRequest[] = snap.docs.map((d) => ({
          ...(d.data() as UserRequest),
          userId: d.id,
        }));
        list.sort((a, b) => toFirestoreMillis(b.updatedAt) - toFirestoreMillis(a.updatedAt));
        setRequests(list);
        setLoadingRequests(false);
      },
      (err) => {
        setLoadingRequests(false);
        handleFirestoreError(err, OperationType.LIST, 'user_requests');
      }
    );
    return () => unsub();
  }, []);

  // Load centers list
  const refreshCenters = async () => {
    setLoadingCenters(true);
    try {
      const snap = await getDocs(collection(db, 'centers_list'));
      const list: PollingCenter[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PollingCenter, 'id'>),
      }));
      list.sort((a, b) => toFirestoreMillis(b.createdAt) - toFirestoreMillis(a.createdAt));
      setCenters(list);
      onCentersLoaded?.(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'centers_list');
    } finally {
      setLoadingCenters(false);
    }
  };

  useEffect(() => {
    refreshCenters();
  }, []);

  const handleUpdateUserStatus = async (userId: string, status: UserRequestStatus) => {
    setUpdatingUid(userId);
    const path = `user_requests/${userId}`;
    try {
      const targetReq = requests.find((r) => r.userId === userId);
      const matchedCenter =
        status === 'approved' && targetReq
          ? findMatchingCenterForRequest(targetReq, centers)
          : undefined;

      const updatePayload: Record<string, unknown> = {
        status,
        updatedAt: serverTimestamp(),
      };
      if (matchedCenter) {
        updatePayload.centerId = matchedCenter.id;
        updatePayload.centerName = getPollingCenterLabel(matchedCenter);
      }

      await updateDoc(doc(db, 'user_requests', userId), updatePayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setUpdatingUid(null);
    }
  };

  const openEditRequestModal = (req: UserRequest) => {
    setEditError(null);
    setEditingRequest(req);
    const matchedCenter = findMatchingCenterForRequest(req, centers);
    setEditSelectedCenterId(matchedCenter?.id || req.centerId || '');
    setEditLocation({
      division: req.division || matchedCenter?.division || '',
      district: req.district || matchedCenter?.district || '',
      upazila: req.upazila || matchedCenter?.upazila || '',
      union: req.union || matchedCenter?.union || '',
      ward: req.ward || matchedCenter?.ward || '',
      centerName: req.centerName || (matchedCenter ? getPollingCenterLabel(matchedCenter) : ''),
    });
  };

  const handleSelectCenterInEditModal = (centerId: string) => {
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

  const handleSaveEditedLocation = async (alsoApprove: boolean) => {
    if (!editingRequest) return;
    setEditError(null);

    const division = normalizeGeoText(editLocation.division);
    const district = normalizeGeoText(editLocation.district);
    const upazila = normalizeGeoText(editLocation.upazila);
    const union = normalizeGeoText(editLocation.union);
    const ward = normalizeGeoText(editLocation.ward);
    const centerName = normalizeGeoText(editLocation.centerName);

    if (!division || !district || !upazila || !union || !ward || !centerName) {
      setEditError(
        'অনুগ্রহ করে বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড এবং ভোট কেন্দ্রের সবগুলো ঘর পূরণ করুন।'
      );
      return;
    }

    // Resolve exact centerId from centers_list if selected or matched
    const explicitCenter = editSelectedCenterId
      ? centers.find(
          (c) =>
            c.id === editSelectedCenterId && getPollingCenterLabel(c) === centerName
        )
      : undefined;
    const matchedCenter =
      explicitCenter || findCenterByLocationValue(editLocation, centers);

    setSavingEdit(true);
    const path = `user_requests/${editingRequest.userId}`;
    try {
      const payload: Record<string, unknown> = {
        division,
        district,
        upazila,
        union,
        ward,
        centerName: matchedCenter ? getPollingCenterLabel(matchedCenter) : centerName,
        ...(matchedCenter ? { centerId: matchedCenter.id } : {}),
        ...(alsoApprove ? { status: 'approved' as const } : {}),
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'user_requests', editingRequest.userId), payload);
      setEditingRequest(null);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'তথ্য সংরক্ষণ করতে সমস্যা হয়েছে।'
      );
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteCenter = async (centerId: string) => {
    setDeletingCenterId(centerId);
    try {
      const votersSnap = await getDocs(
        query(collection(db, 'voters_data'), where('centerId', '==', centerId))
      );
      const docs = votersSnap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      const centerBatch = writeBatch(db);
      centerBatch.delete(doc(db, 'centers_list', centerId));
      await centerBatch.commit();
      setConfirmDeleteId(null);
      await refreshCenters();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `centers_list/${centerId}`);
    } finally {
      setDeletingCenterId(null);
    }
  };

  const handleCsvFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFeedback(null);
    try {
      const text = await file.text();
      const rows = parseVoterCsvText(text);
      setCsvFileName(file.name);
      setParsedCsvRows(rows);
    } catch (err) {
      setCsvFileName(file.name);
      setParsedCsvRows([]);
      setImportFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'CSV ফাইলটি পড়া যায়নি।',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([SAMPLE_VOTER_CSV_CONTENT], {
      type: 'text/csv;charset=utf-8;',
    });
    downloadBlob(blob, 'sample-voter-list.csv');
  };

  const handleImportCenter = async (e: React.FormEvent) => {
    e.preventDefault();
    setImportFeedback(null);

    const { division, district, upazila, union, ward, centerName, voterAreaCode } =
      importLocation;

    if (
      !division.trim() ||
      !district.trim() ||
      !upazila.trim() ||
      !union.trim() ||
      !ward.trim() ||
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
      const safeWard = cleanStr(ward, 30);
      const safeCenterName = cleanStr(centerName, 200);
      const safeFormAreaCode = cleanStr(voterAreaCode, 60);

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
      const centerRef = doc(db, 'centers_list', centerId);
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(centerId)) {
        throw new Error('অবৈধ centerId তৈরি হয়েছে।');
      }

      let maleCount = 0;
      let femaleCount = 0;
      const voterCreatedTimestamp = serverTimestamp();

      const voterPayloads = parsedRows.map((row, idx) => {
        const centerIndex = idx + 1;
        // Preserve exact voterSerial from "ভোটার ক্রমিক" column; never overwrite with centerIndex
        const rawVoterSerial = cleanStr(row.voterSerial ?? row.serialNo, 40);
        const serialStr = rawVoterSerial || String(centerIndex);
        const serialNum = parseSerialInteger(rawVoterSerial, centerIndex);
        const rowWard = cleanStr(row.ward, 30) || safeWard;

        const genderStr = cleanStr(row.gender, 40);
        const gLower = genderStr.toLowerCase();
        if (gLower.includes('female') || gLower.includes('মহিলা') || gLower.includes('নারী')) {
          femaleCount += 1;
        } else if (gLower.includes('male') || gLower.includes('পুরুষ')) {
          maleCount += 1;
        }

        // Ignore CSV votingCenter column completely; strictly enforce Admin's centerId & centerName
        const voterDoc: Record<string, unknown> = {
          centerId,
          division: safeDivision,
          district: safeDistrict,
          upazila: safeUpazila,
          union: safeUnion,
          ward: rowWard,
          centerName: safeCenterName,
          votingCenter: safeCenterName,
          voterSerial: rawVoterSerial,
          centerIndex,
          serialNo: serialStr,
          serialNumeric: serialNum,
          name: cleanStr(row.name, 200),
          voterNo: cleanStr(row.voterNo, 80),
          fatherName: cleanStr(row.fatherName, 200),
          motherName: cleanStr(row.motherName, 200),
          gender: genderStr,
          dateOfBirth: cleanStr(row.dateOfBirth, 60),
          address: cleanStr(row.address, 300),
          occupation: cleanStr(row.occupation, 120),
          createdAt: voterCreatedTimestamp,
        };

        const rowVoterArea = cleanStr(row.voterArea, 180);
        if (rowVoterArea) {
          voterDoc.voterArea = rowVoterArea;
        }

        const rowAreaCode = cleanStr(row.voterAreaCode, 60) || safeFormAreaCode;
        if (rowAreaCode) {
          voterDoc.voterAreaCode = rowAreaCode;
        }

        return voterDoc;
      });

      const existingCenterSnap = await getDoc(centerRef);

      if (existingCenterSnap.exists()) {
        // Re-uploading to an existing deterministic centerId: clear previous voters for this centerId first
        const oldVotersSnap = await getDocs(
          query(collection(db, 'voters_data'), where('centerId', '==', centerId))
        );
        const oldDocs = oldVotersSnap.docs;
        for (let i = 0; i < oldDocs.length; i += 400) {
          const delBatch = writeBatch(db);
          oldDocs.slice(i, i + 400).forEach((d) => delBatch.delete(d.ref));
          await delBatch.commit();
        }

        const updateCenterPayload: Record<string, unknown> = {
          division: safeDivision,
          district: safeDistrict,
          upazila: safeUpazila,
          union: safeUnion,
          ward: safeWard,
          centerName: safeCenterName,
          totalVoters: Math.trunc(voterPayloads.length),
          maleCount: Math.trunc(maleCount),
          femaleCount: Math.trunc(femaleCount),
          uploadedByUid: currentUid,
          updatedAt: serverTimestamp(),
        };
        if (safeFormAreaCode) {
          updateCenterPayload.voterAreaCode = safeFormAreaCode;
        }
        await updateDoc(centerRef, updateCenterPayload);
      } else {
        // Use the exact same serverTimestamp() reference so createdAt == updatedAt in Firestore Rules
        const centerTimestamp = serverTimestamp();
        const centerPayload: Record<string, unknown> = {
          division: safeDivision,
          district: safeDistrict,
          upazila: safeUpazila,
          union: safeUnion,
          ward: safeWard,
          centerName: safeCenterName,
          totalVoters: Math.trunc(voterPayloads.length),
          maleCount: Math.trunc(maleCount),
          femaleCount: Math.trunc(femaleCount),
          uploadedByUid: currentUid,
          createdAt: centerTimestamp,
          updatedAt: centerTimestamp,
        };
        if (safeFormAreaCode) {
          centerPayload.voterAreaCode = safeFormAreaCode;
        }

        // 1. Write center metadata document first
        const headerBatch = writeBatch(db);
        headerBatch.set(centerRef, centerPayload);
        await headerBatch.commit();
      }

      // 2. Write voter records sequentially in batches of 450 documents (Firestore max 500)
      const BATCH_LIMIT = 450;
      for (let i = 0; i < voterPayloads.length; i += BATCH_LIMIT) {
        const batch = writeBatch(db);
        voterPayloads.slice(i, i + BATCH_LIMIT).forEach((vp) => {
          const vRef = doc(collection(db, 'voters_data'));
          batch.set(vRef, vp);
        });
        await batch.commit();
      }

      setImportFeedback({
        type: 'success',
        text: `"${safeCenterName}" (ID: ${centerId}) কেন্দ্রে ${formatBnNumber(
          voterPayloads.length
        )} জন ভোটারের তথ্য সফলভাবে সংরক্ষিত হয়েছে।`,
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
      const message =
        err instanceof Error
          ? err.message
          : 'ভোটকেন্দ্র ও ভোটার তালিকা আপলোড করা যায়নি।';
      setImportFeedback({
        type: 'error',
        text: `আপলোড ব্যর্থ হয়েছে: ${message}`,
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
      return [r.name, r.phone, r.division, r.district, r.upazila, r.union, r.paymentNote]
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
        </div>
      </div>

      {activeTab === 'requests' ? (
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
                        <div className="font-semibold text-slate-900">{req.name}</div>
                        <div className="font-mono tabular-nums text-slate-600">{req.phone}</div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        <div>
                          {req.union}, ওয়ার্ড {req.ward}
                        </div>
                        {req.centerName && (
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
                          {req.upazila} · {req.district} · {req.division}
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
      ) : activeTab === 'seatPlans' ? (
        <SeatPlanManager
          centers={centers}
          currentUserId={adminUid}
          isModalOpen={seatPlanModalOpen}
          onOpenModal={() => setSeatPlanModalOpen(true)}
          onCloseModal={() => setSeatPlanModalOpen(false)}
          onSeatPlanUpdated={onSeatPlanUpdated}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowImporter((s) => !s)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {showImporter ? 'CSV আপলোড প্যানেল বন্ধ করুন' : 'নতুন কেন্দ্রের CSV আপলোড করুন'}
            </button>
          </div>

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
                  className={`flex items-start gap-2 p-3 rounded-lg border text-xs ${
                    importFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{importFeedback.text}</span>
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
                নিরাপত্তা নিয়ম: CSV ফাইলের &ldquo;ভোট কেন্দ্র&rdquo; কলামটি উপেক্ষা করা হবে এবং ওপরে অ্যাডমিনের নির্বাচিত বা লিখিত ভোটকেন্দ্রের নাম ও ইউনিক centerId প্রতিটি ভোটারের সাথে যুক্ত হবে।
              </p>

              {importMode === 'csv' ? (
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700">
                      ভোটার তালিকা CSV ফাইল নির্বাচন করুন (.csv) *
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
                        : 'কম্পিউটার বা মোবাইল থেকে CSV ফাইল বেছে নিতে এখানে ক্লিক করুন'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ১৩টি বাংলা কলাম: ভোট কেন্দ্র, লিঙ্গ, ওয়ার্ড, ভোটার ক্রমিক, ভোটার নাম, ভোটার নম্বর, পিতার নাম, মাতার নাম, জন্ম তারিখ, ঠিকানা, পেশা, ভোটার এলাকা, ভোটার এলাকা কোড
                    </div>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleCsvFileSelected}
                      className="sr-only"
                    />
                  </label>

                  {parsedCsvRows.length > 0 && (
                    <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 space-y-2 text-xs">
                      <div className="font-semibold text-emerald-950">
                        মোট {formatBnNumber(parsedCsvRows.length)} জন ভোটার শনাক্ত হয়েছে (আপলোডের জন্য প্রস্তুত)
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
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              মুছুন
                            </button>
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
                  তালিকা থেকে কেন্দ্র নির্বাচন করলে সঠিক centerId ও এলাকা স্বয়ংক্রিয়ভাবে যুক্ত হবে, ফলে ইউজার লগইন করলেই সরাসরি ভোটার তালিকা দেখতে পাবেন।
                </p>
              </div>

              <BdLocationSelector
                value={editLocation}
                onChange={(next) => {
                  setEditLocation(next);
                  const matched = findCenterByLocationValue(next, centers);
                  setEditSelectedCenterId(matched?.id || '');
                }}
                requireCenterName={true}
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
    </div>
  );
}
