import React, { useEffect, useMemo, useState } from 'react';
import { get, onValue, push, ref, set } from 'firebase/database';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  FileUp,
  Loader2,
  Send,
  Trash2,
  Upload,
  Copy,
  ShieldAlert,
} from 'lucide-react';
import { rtdb } from '../firebase';
import {
  isPermissionDeniedError,
  RECOMMENDED_RTDB_RULES_JSON,
} from '../utils/rtdbRulesHelper';
import type {
  PendingUploadRecord,
  PollingCenter,
  UserRequest,
} from '../types/schema';
import {
  buildDeterministicCenterId,
  exportVotersToCsvContent,
  parseSerialInteger,
  sanitizeCsvText,
  type ParsedVoterImportRow,
} from '../utils/csvVoterParser';
import {
  parseVoterPdfFiles,
  type ParsedPdfBatchResult,
  type PdfParseProgress,
} from '../utils/pdfVoterParser';
import { downloadBlob } from '../utils/slipCapture';
import { formatBnNumber, formatIsoDateShort } from '../utils/slipHelpers';
import { BdLocationSelector, normalizeGeoText, type BdLocationValue } from './BdLocationSelector';

interface PdfVoterUploadViewProps {
  user: User;
  userRequest: UserRequest | null;
  isAdmin: boolean;
  centersList: PollingCenter[];
  onSavedDirectToDatabase?: () => Promise<void> | void;
}

export function PdfVoterUploadView({
  user,
  userRequest,
  isAdmin,
  centersList,
  onSavedDirectToDatabase,
}: PdfVoterUploadViewProps) {
  const [location, setLocation] = useState<BdLocationValue>(() => ({
    division: userRequest?.division || '',
    district: userRequest?.district || '',
    upazila: userRequest?.upazila || '',
    union: userRequest?.union || '',
    ward: userRequest?.ward || '',
    centerName: userRequest?.centerName || '',
    voterAreaCode: '',
  }));

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [parsing, setParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState<PdfParseProgress | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedPdfBatchResult | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitFeedback, setSubmitFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
    isPermissionError?: boolean;
  } | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);

  const [previewFilter, setPreviewFilter] = useState<'all' | 'migrated'>('all');
  const [myPendingUploads, setMyPendingUploads] = useState<PendingUploadRecord[]>([]);

  // Pre-fill user location once when userRequest loads if form fields are still empty
  useEffect(() => {
    if (!userRequest) return;
    setLocation((prev) => {
      if (prev.division || prev.district || prev.upazila) return prev;
      return {
        division: userRequest.division || '',
        district: userRequest.district || '',
        upazila: userRequest.upazila || '',
        union: userRequest.union || '',
        ward: userRequest.ward || '',
        centerName: userRequest.centerName || '',
        voterAreaCode: prev.voterAreaCode || '',
      };
    });
  }, [userRequest]);

  // Listen to user's own pending uploads so they can track approval status
  useEffect(() => {
    const pendingRef = ref(rtdb, 'pending_uploads');
    const unsub = onValue(
      pendingRef,
      (snap) => {
        const raw = snap.val();
        if (!raw || typeof raw !== 'object') {
          setMyPendingUploads([]);
          return;
        }
        const list: PendingUploadRecord[] = [];
        Object.entries(raw as Record<string, unknown>).forEach(([id, val]) => {
          if (!val || typeof val !== 'object') return;
          const rec = val as Partial<PendingUploadRecord>;
          if (rec.uploadedByUid !== user.uid) return;
          list.push({
            id,
            status: rec.status || 'pending',
            division: rec.division || '',
            district: rec.district || '',
            upazila: rec.upazila || '',
            union: rec.union || '',
            ward: rec.ward || '',
            centerName: rec.centerName || '',
            voterAreaCode: rec.voterAreaCode || '',
            uploadedByUid: rec.uploadedByUid || '',
            uploaderName: rec.uploaderName || '',
            uploaderEmail: rec.uploaderEmail || '',
            uploaderPhone: rec.uploaderPhone || '',
            totalVoters: Number(rec.totalVoters ?? 0),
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
        list.sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0));
        setMyPendingUploads(list);
      },
      () => {
        // Ignore permission/read errors gracefully
      }
    );
    return () => unsub();
  }, [user.uid]);

  const runPdfParsing = async (filesToParse: File[]) => {
    if (filesToParse.length === 0) return;
    setParsing(true);
    setParseError(null);
    setSubmitFeedback(null);
    setParseProgress(null);

    try {
      const result = await parseVoterPdfFiles(
        filesToParse,
        normalizeGeoText(location.centerName),
        {
          ward: normalizeGeoText(location.ward),
          voterAreaCode: normalizeGeoText(location.voterAreaCode ?? ''),
        },
        (progress) => setParseProgress(progress)
      );

      if (result.totalVoters === 0) {
        setParsedResult(result);
        setParseError(
          'নির্বাচিত PDF ফাইলগুলো থেকে কোনো ভোটারের তথ্য শনাক্ত করা যায়নি। অনুগ্রহ করে নির্বাচন কমিশনের আসল বিজয় ফন্টের ভোটার তালিকা PDF দিন।'
        );
        return;
      }

      setParsedResult(result);
      // Auto-fill ward or voterAreaCode from PDF metadata if user hasn't entered them yet
      setLocation((prev) => ({
        ...prev,
        ward: prev.ward.trim() ? prev.ward : result.detectedWard,
        voterAreaCode: prev.voterAreaCode?.trim()
          ? prev.voterAreaCode
          : result.detectedAreaCode,
      }));
    } catch (err) {
      setParsedResult(null);
      setParseError(
        err instanceof Error
          ? `PDF পার্স করতে সমস্যা হয়েছে: ${err.message}`
          : 'PDF ফাইল পড়া যায়নি।'
      );
    } finally {
      setParsing(false);
      setParseProgress(null);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const pdfs = Array.from(fileList).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    e.target.value = '';

    if (pdfs.length === 0) {
      setParseError('অনুগ্রহ করে কেবল PDF (.pdf) ফাইল নির্বাচন করুন।');
      return;
    }

    setSelectedFiles(pdfs);
    await runPdfParsing(pdfs);
  };

  const handleAddMoreFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const extraPdfs = Array.from(fileList).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    );
    e.target.value = '';

    if (extraPdfs.length === 0) {
      setParseError('অনুগ্রহ করে কেবল PDF (.pdf) ফাইল নির্বাচন করুন।');
      return;
    }

    const existingNames = new Set(selectedFiles.map((f) => `${f.name}:${f.size}`));
    const merged = [
      ...selectedFiles,
      ...extraPdfs.filter((f) => !existingNames.has(`${f.name}:${f.size}`)),
    ];
    setSelectedFiles(merged);
    await runPdfParsing(merged);
  };

  const handleRemoveFile = async (indexToRemove: number) => {
    const nextFiles = selectedFiles.filter((_, idx) => idx !== indexToRemove);
    setSelectedFiles(nextFiles);
    if (nextFiles.length === 0) {
      setParsedResult(null);
      setParseError(null);
    } else {
      await runPdfParsing(nextFiles);
    }
  };

  const effectiveRows = useMemo<ParsedVoterImportRow[]>(() => {
    if (!parsedResult) return [];
    const safeCenter = normalizeGeoText(location.centerName);
    const safeWard = normalizeGeoText(location.ward);
    const safeAreaCode = normalizeGeoText(location.voterAreaCode ?? '');

    return parsedResult.voters.map((row, idx) => ({
      ...row,
      votingCenter: safeCenter || row.votingCenter,
      ward: safeWard || row.ward,
      voterAreaCode: safeAreaCode || row.voterAreaCode,
      centerIndex: idx + 1,
    }));
  }, [parsedResult, location.centerName, location.ward, location.voterAreaCode]);

  const previewRows = useMemo(() => {
    if (previewFilter === 'migrated') {
      return effectiveRows.filter((r) => r.name === 'মাইগ্রেট/কর্তন');
    }
    return effectiveRows;
  }, [effectiveRows, previewFilter]);

  const handleDownloadCsv = () => {
    if (effectiveRows.length === 0) return;
    const csvContent = exportVotersToCsvContent(
      effectiveRows,
      normalizeGeoText(location.centerName)
    );
    const safeBase =
      normalizeGeoText(location.centerName).replace(/[^\u0980-\u09FF\w\s-]/g, '').replace(/\s+/g, '_') ||
      'Voter_List';
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `${safeBase}.csv`);
  };

  const validateBeforeUpload = (): {
    division: string;
    district: string;
    upazila: string;
    union: string;
    ward: string;
    centerName: string;
    voterAreaCode: string;
  } | null => {
    const division = normalizeGeoText(location.division);
    const district = normalizeGeoText(location.district);
    const upazila = normalizeGeoText(location.upazila);
    const union = normalizeGeoText(location.union);
    const ward = normalizeGeoText(location.ward);
    const centerName = normalizeGeoText(location.centerName);
    const voterAreaCode = normalizeGeoText(location.voterAreaCode ?? '');

    if (!division || !district || !upazila || !union || !ward || !centerName) {
      setSubmitFeedback({
        type: 'error',
        text: 'অনুগ্রহ করে বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড নম্বর এবং ভোট কেন্দ্রের নাম সঠিকভাবে পূরণ করুন।',
      });
      return null;
    }

    if (effectiveRows.length === 0) {
      setSubmitFeedback({
        type: 'error',
        text: 'আপলোড করার আগে অন্তত একটি বৈধ ভোটার তালিকা PDF নির্বাচন ও পার্স করুন।',
      });
      return null;
    }

    return { division, district, upazila, union, ward, centerName, voterAreaCode };
  };

  const handleSubmitPending = async () => {
    setSubmitFeedback(null);
    const loc = validateBeforeUpload();
    if (!loc || !parsedResult) return;

    setSubmitting(true);
    try {
      const now = Date.now();
      const pendingListRef = ref(rtdb, 'pending_uploads');
      const newRef = push(pendingListRef);
      const uploadId = newRef.key || `pu_${now}_${user.uid.slice(0, 6)}`;

      let maleCount = 0;
      let femaleCount = 0;
      let migratedCount = 0;

      const cleanedVoters = effectiveRows.map((row, idx) => {
        const gLower = row.gender.toLowerCase();
        if (gLower.includes('female') || row.gender.includes('মহিলা')) {
          femaleCount += 1;
        } else if (gLower.includes('male') || row.gender.includes('পুরুষ')) {
          maleCount += 1;
        }
        if (row.name === 'মাইগ্রেট/কর্তন') {
          migratedCount += 1;
        }

        return {
          votingCenter: loc.centerName,
          gender: sanitizeCsvText(row.gender),
          ward: sanitizeCsvText(row.ward) || loc.ward,
          voterSerial: sanitizeCsvText(row.voterSerial),
          centerIndex: idx + 1,
          serialNumeric: parseSerialInteger(row.voterSerial, idx + 1),
          name: sanitizeCsvText(row.name),
          voterNo: sanitizeCsvText(row.voterNo),
          fatherName: sanitizeCsvText(row.fatherName),
          motherName: sanitizeCsvText(row.motherName),
          dateOfBirth: sanitizeCsvText(row.dateOfBirth),
          address: sanitizeCsvText(row.address),
          occupation: sanitizeCsvText(row.occupation),
          voterArea: sanitizeCsvText(row.voterArea),
          voterAreaCode: sanitizeCsvText(row.voterAreaCode) || loc.voterAreaCode,
        };
      });

      const payload: Omit<PendingUploadRecord, 'id'> & { id: string } = {
        id: uploadId,
        status: 'pending',
        division: loc.division,
        district: loc.district,
        upazila: loc.upazila,
        union: loc.union,
        ward: loc.ward,
        centerName: loc.centerName,
        voterAreaCode: loc.voterAreaCode,
        uploadedByUid: user.uid,
        uploaderName: userRequest?.name || user.displayName || '',
        uploaderEmail: user.email || userRequest?.email || '',
        uploaderPhone: userRequest?.phone || '',
        totalVoters: cleanedVoters.length,
        maleCount,
        femaleCount,
        migratedCount,
        duplicateCount: parsedResult.duplicateCount,
        fileSummaries: parsedResult.fileSummaries,
        voters: cleanedVoters,
        createdAt: now,
        updatedAt: now,
      };

      try {
        await set(ref(rtdb, `pending_uploads/${uploadId}`), payload);
      } catch (writeErr) {
        const msg = writeErr instanceof Error ? writeErr.message : String(writeErr);
        throw new Error(`pending_uploads/${uploadId} — ${msg}`);
      }

      setSubmitFeedback({
        type: 'success',
        text: `সফলভাবে জমা হয়েছে! "${loc.centerName}" কেন্দ্রের ${formatBnNumber(
          cleanedVoters.length
        )} জন ভোটারের তথ্য অ্যাডমিন অনুমোদনের জন্য পেন্ডিং (Pending) তালিকায় যুক্ত হয়েছে। অ্যাডমিন Approve করলে ভোটার স্লিপ সার্চে সক্রিয় হবে।`,
      });
      setSelectedFiles([]);
      setParsedResult(null);
    } catch (err) {
      const permDenied = isPermissionDeniedError(err);
      setSubmitFeedback({
        type: 'error',
        isPermissionError: permDenied,
        text: permDenied
          ? `Firebase Realtime Database অনুমতি পাওয়া যায়নি (${
              err instanceof Error ? err.message : 'PERMISSION_DENIED'
            })। অনুগ্রহ করে অ্যাডমিনকে Realtime Database Rules-এ pending_uploads নোডে লেখার অনুমতি যুক্ত করতে বলুন।`
          : err instanceof Error
          ? `জমা দিতে ব্যর্থ: ${err.message}`
          : 'পেন্ডিং তালিকায় জমা দেওয়া যায়নি।',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDirectAsAdmin = async () => {
    if (!isAdmin) return;
    setSubmitFeedback(null);
    const loc = validateBeforeUpload();
    if (!loc) return;

    setSubmitting(true);
    try {
      const centerId = buildDeterministicCenterId(
        loc.division,
        loc.district,
        loc.upazila,
        loc.union,
        loc.ward,
        loc.centerName
      );
      const nowTimestamp = Date.now();
      let maleCount = 0;
      let femaleCount = 0;
      const votersMap: Record<string, Record<string, unknown>> = {};

      effectiveRows.forEach((row, idx) => {
        const centerIndex = idx + 1;
        const rawVoterSerial = sanitizeCsvText(row.voterSerial).slice(0, 40);
        const serialStr = rawVoterSerial || String(centerIndex);
        const serialNum = parseSerialInteger(rawVoterSerial, centerIndex);
        const rowWard = sanitizeCsvText(row.ward).slice(0, 30) || loc.ward;
        const genderStr = sanitizeCsvText(row.gender).slice(0, 40);

        if (genderStr.includes('মহিলা') || genderStr.toLowerCase().includes('female')) {
          femaleCount += 1;
        } else if (
          genderStr.includes('পুরুষ') ||
          genderStr.toLowerCase().includes('male')
        ) {
          maleCount += 1;
        }

        const voterDoc: Record<string, unknown> = {
          centerId,
          division: loc.division,
          district: loc.district,
          upazila: loc.upazila,
          union: loc.union,
          ward: rowWard,
          centerName: loc.centerName,
          votingCenter: loc.centerName,
          voterSerial: rawVoterSerial,
          centerIndex,
          serialNo: serialStr,
          serialNumeric: serialNum,
          name: sanitizeCsvText(row.name).slice(0, 200),
          voterNo: sanitizeCsvText(row.voterNo).slice(0, 80),
          fatherName: sanitizeCsvText(row.fatherName).slice(0, 200),
          motherName: sanitizeCsvText(row.motherName).slice(0, 200),
          gender: genderStr,
          dateOfBirth: sanitizeCsvText(row.dateOfBirth).slice(0, 60),
          address: sanitizeCsvText(row.address).slice(0, 300),
          occupation: sanitizeCsvText(row.occupation).slice(0, 120),
          createdAt: nowTimestamp,
        };

        const rowArea = sanitizeCsvText(row.voterArea).slice(0, 180);
        if (rowArea) voterDoc.voterArea = rowArea;
        const rowCode = sanitizeCsvText(row.voterAreaCode).slice(0, 60) || loc.voterAreaCode;
        if (rowCode) voterDoc.voterAreaCode = rowCode;

        votersMap[`v_${String(centerIndex).padStart(5, '0')}`] = voterDoc;
      });

      let createdAt: unknown = nowTimestamp;
      try {
        const existingCenterSnap = await get(ref(rtdb, `settings/centers/${centerId}`));
        const existingData = existingCenterSnap.val() as Record<string, unknown> | null;
        if (existingData && existingData.createdAt) {
          createdAt = existingData.createdAt;
        }
      } catch {
        // Proceed with current timestamp if existing metadata cannot be read
      }

      const centerPayload: Record<string, unknown> = {
        division: loc.division,
        district: loc.district,
        upazila: loc.upazila,
        union: loc.union,
        ward: loc.ward,
        centerName: loc.centerName,
        votingCenter: loc.centerName,
        totalVoters: effectiveRows.length,
        maleCount,
        femaleCount,
        uploadedByUid: user.uid,
        createdAt,
        updatedAt: nowTimestamp,
      };
      if (loc.voterAreaCode) {
        centerPayload.voterAreaCode = loc.voterAreaCode;
      }

      try {
        await set(ref(rtdb, `settings/centers/${centerId}`), centerPayload);
      } catch (err1) {
        const msg = err1 instanceof Error ? err1.message : String(err1);
        throw new Error(`settings/centers/${centerId} — ${msg}`);
      }

      try {
        await set(ref(rtdb, `voters/${centerId}`), votersMap);
      } catch (err2) {
        const msg = err2 instanceof Error ? err2.message : String(err2);
        throw new Error(`voters/${centerId} — ${msg}`);
      }

      await onSavedDirectToDatabase?.();

      setSubmitFeedback({
        type: 'success',
        text: `"${loc.centerName}" (ID: ${centerId}) কেন্দ্রে ${formatBnNumber(
          effectiveRows.length
        )} জন ভোটারের তথ্য সরাসরি মূল ডাটাবেসে সংরক্ষিত ও সক্রিয় হয়েছে।`,
      });
      setSelectedFiles([]);
      setParsedResult(null);
    } catch (err) {
      const permDenied = isPermissionDeniedError(err);
      setSubmitFeedback({
        type: 'error',
        isPermissionError: permDenied,
        text: permDenied
          ? `ডাটাবেসে সেভ করতে সমস্যা (${
              err instanceof Error ? err.message : 'PERMISSION_DENIED'
            })। Firebase Console → Realtime Database → Rules-এ নিচের নিয়মগুলো Publish করুন।`
          : err instanceof Error
          ? `ডাটাবেসে সেভ করতে সমস্যা: ${err.message}`
          : 'সরাসরি ডাটাবেসে সেভ করা যায়নি।',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <FileUp className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-slate-900">
                PDF থেকে ভোটার তালিকা আপলোড
              </h1>
              <p className="text-xs text-slate-600 mt-0.5">
                আপনার ব্রাউজারেই নির্বাচন কমিশনের বিজয় (Bijoy) ফন্টের পুরুষ ও মহিলা ভোটার তালিকা PDF নিখুঁত ইউনিকোডে রূপান্তর করুন এবং আপলোড করুন।
              </p>
            </div>
          </div>

          {parsedResult && effectiveRows.length > 0 && (
            <button
              type="button"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV ডাউনলোড (UTF-8)
            </button>
          )}
        </div>

        {/* প্রশাসনিক এলাকা ও ভোটকেন্দ্র নির্বাচন */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-slate-900">
            ১. বিভাগ, জেলা, উপজেলা, ইউনিয়ন, ওয়ার্ড ও ভোট কেন্দ্রের তথ্য দিন
          </div>
          <BdLocationSelector
            value={location}
            onChange={setLocation}
            requireCenterName={true}
            showAreaCode={true}
            enableDynamicCenterSuggestions={true}
            preloadedCenters={centersList}
          />
        </div>

        {/* একাধিক PDF ফাইল সিলেকশন */}
        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-900">
              ২. পুরুষ ও মহিলা ভোটার তালিকার PDF ফাইল নির্বাচন করুন (একসাথে একাধিক ফাইল সিলেক্ট করা যাবে) *
            </span>
            <span className="text-[11px] text-slate-500">
              Ctrl চেপে ধরে পুরুষ ও মহিলা উভয় PDF একসাথে সিলেক্ট করুন
            </span>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 p-6 border-2 border-dashed border-slate-300 rounded-xl bg-slate-50/70 hover:bg-emerald-50/40 hover:border-emerald-500 transition-colors cursor-pointer text-center">
            <Upload className="w-8 h-8 text-emerald-700" />
            <div className="text-xs sm:text-sm font-semibold text-slate-800">
              {selectedFiles.length > 0
                ? `${formatBnNumber(selectedFiles.length)}টি PDF ফাইল নির্বাচিত হয়েছে (পরিবর্তন করতে ক্লিক করুন)`
                : 'কম্পিউটার বা মোবাইল থেকে পুরুষ ও মহিলা PDF ফাইল বেছে নিতে এখানে ক্লিক করুন'}
            </div>
            <div className="text-[11px] text-slate-500 max-w-xl">
              ফাইলের নামে FEMALE বা প্রথম পৃষ্ঠায় &ldquo;মহিলা&rdquo; থাকলে স্বয়ংক্রিয়ভাবে মহিলা ও অন্যথায় পুরুষ নির্ধারিত হবে। মাইগ্রেট/কর্তন ব্লকগুলো ক্রমিক ঠিক রেখে &ldquo;মাইগ্রেট/কর্তন&rdquo; হিসেবে সংরক্ষিত হবে।
            </div>
            <input
              type="file"
              accept=".pdf,application/pdf"
              multiple
              disabled={parsing || submitting}
              onChange={handleFilesSelected}
              className="sr-only"
            />
          </label>

          {selectedFiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {selectedFiles.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs text-slate-800"
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span className="font-medium max-w-[240px] truncate">{file.name}</span>
                  <span className="text-[11px] text-slate-500">
                    ({(file.size / (1024 * 1024)).toFixed(2)} MB)
                  </span>
                  <button
                    type="button"
                    disabled={parsing || submitting}
                    onClick={() => handleRemoveFile(idx)}
                    className="p-0.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    title="ফাইল সরান"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                আরও PDF যোগ করুন
                <input
                  type="file"
                  accept=".pdf,application/pdf"
                  multiple
                  disabled={parsing || submitting}
                  onChange={handleAddMoreFiles}
                  className="sr-only"
                />
              </label>
            </div>
          )}

          {parsing && (
            <div className="flex items-center gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-700 shrink-0" />
              <div>
                <div className="font-semibold">
                  ব্রাউজারে PDF বিশ্লেষণ ও বিজয়-টু-ইউনিকোড রূপান্তর চলছে...
                </div>
                {parseProgress && (
                  <div className="text-[11px] text-emerald-800 mt-0.5">
                    ফাইল {formatBnNumber(parseProgress.currentFileIndex)}/
                    {formatBnNumber(parseProgress.totalFiles)}: {parseProgress.fileName} — পৃষ্ঠা{' '}
                    {formatBnNumber(parseProgress.currentPage)}/
                    {formatBnNumber(parseProgress.totalPages)} (এ পর্যন্ত শনাক্ত:{' '}
                    {formatBnNumber(parseProgress.extractedCount)} জন)
                  </div>
                )}
              </div>
            </div>
          )}

          {parseError && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{parseError}</span>
            </div>
          )}
        </div>

        {/* পার্সকৃত ফলাফল ও প্রিভিউ */}
        {parsedResult && effectiveRows.length > 0 && (
          <div className="space-y-4 pt-3 border-t border-slate-200">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">সর্বমোট ভোটার</div>
                <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                  {formatBnNumber(parsedResult.totalVoters)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <div className="text-[11px] text-emerald-800">পুরুষ ভোটার</div>
                <div className="text-base font-bold text-emerald-950 tabular-nums mt-0.5">
                  {formatBnNumber(parsedResult.maleCount)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200">
                <div className="text-[11px] text-sky-800">মহিলা ভোটার</div>
                <div className="text-base font-bold text-sky-950 tabular-nums mt-0.5">
                  {formatBnNumber(parsedResult.femaleCount)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                <div className="text-[11px] text-amber-900">মাইগ্রেট / কর্তন</div>
                <div className="text-base font-bold text-amber-950 tabular-nums mt-0.5">
                  {formatBnNumber(parsedResult.migratedCount)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">ডুপ্লিকেট / সতর্কতা</div>
                <div className="text-xs font-semibold text-slate-800 mt-1">
                  ডুপ্লিকেট: {formatBnNumber(parsedResult.duplicateCount)} · অমিল অক্ষর:{' '}
                  {formatBnNumber(parsedResult.suspiciousRowCount)}
                </div>
              </div>
            </div>

            {parsedResult.fileSummaries.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                      <th className="py-2 px-3">PDF ফাইল</th>
                      <th className="py-2 px-3">লিঙ্গ</th>
                      <th className="py-2 px-3">ওয়ার্ড</th>
                      <th className="py-2 px-3">এলাকা কোড</th>
                      <th className="py-2 px-3">ভোটার এলাকা</th>
                      <th className="py-2 px-3 text-right">ভোটার</th>
                      <th className="py-2 px-3 text-right">মাইগ্রেট/কর্তন</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedResult.fileSummaries.map((fs, i) => (
                      <tr key={i}>
                        <td className="py-2 px-3 font-medium text-slate-900">{fs.fileName}</td>
                        <td className="py-2 px-3 text-slate-700">{fs.gender}</td>
                        <td className="py-2 px-3 font-mono text-slate-700">{fs.ward || '—'}</td>
                        <td className="py-2 px-3 font-mono text-slate-700">
                          {fs.areaCode || '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-700">{fs.voterArea || '—'}</td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums">
                          {formatBnNumber(fs.voterCount)}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-amber-800">
                          {formatBnNumber(fs.migratedCount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-900">
                  এক্সট্র্যাক্টকৃত ডেটা প্রিভিউ (১৩টি কলাম — প্রথম ২৫টি সারি)
                </div>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('all')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      previewFilter === 'all'
                        ? 'bg-white font-semibold text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    সকল ({formatBnNumber(effectiveRows.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewFilter('migrated')}
                    className={`px-2.5 py-1 rounded-md cursor-pointer ${
                      previewFilter === 'migrated'
                        ? 'bg-white font-semibold text-slate-900 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    মাইগ্রেট/কর্তন ({formatBnNumber(parsedResult.migratedCount)})
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-80">
                <table className="w-full text-left border-collapse text-[11px] whitespace-nowrap">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                    <tr>
                      <th className="py-2 px-2.5">ভোট কেন্দ্র</th>
                      <th className="py-2 px-2.5">লিঙ্গ</th>
                      <th className="py-2 px-2.5">ওয়ার্ড</th>
                      <th className="py-2 px-2.5">ভোটার ক্রমিক</th>
                      <th className="py-2 px-2.5">ভোটার নাম</th>
                      <th className="py-2 px-2.5">ভোটার নম্বর</th>
                      <th className="py-2 px-2.5">পিতার নাম</th>
                      <th className="py-2 px-2.5">মাতার নাম</th>
                      <th className="py-2 px-2.5">জন্ম তারিখ</th>
                      <th className="py-2 px-2.5">ঠিকানা</th>
                      <th className="py-2 px-2.5">পেশা</th>
                      <th className="py-2 px-2.5">ভোটার এলাকা</th>
                      <th className="py-2 px-2.5">ভোটার এলাকা কোড</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows.slice(0, 25).map((row, idx) => (
                      <tr
                        key={`${row.gender}-${row.voterSerial}-${idx}`}
                        className={row.name === 'মাইগ্রেট/কর্তন' ? 'bg-amber-50/50' : ''}
                      >
                        <td className="py-1.5 px-2.5">{row.votingCenter || '—'}</td>
                        <td className="py-1.5 px-2.5">{row.gender}</td>
                        <td className="py-1.5 px-2.5 font-mono">{row.ward || '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono font-semibold">
                          {row.voterSerial}
                        </td>
                        <td className="py-1.5 px-2.5 font-medium text-slate-900">
                          {row.name}
                        </td>
                        <td className="py-1.5 px-2.5 font-mono">{row.voterNo || '—'}</td>
                        <td className="py-1.5 px-2.5">{row.fatherName || '—'}</td>
                        <td className="py-1.5 px-2.5">{row.motherName || '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono">{row.dateOfBirth || '—'}</td>
                        <td className="py-1.5 px-2.5 max-w-[200px] truncate">
                          {row.address || '—'}
                        </td>
                        <td className="py-1.5 px-2.5">{row.occupation || '—'}</td>
                        <td className="py-1.5 px-2.5">{row.voterArea || '—'}</td>
                        <td className="py-1.5 px-2.5 font-mono">
                          {row.voterAreaCode || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {submitFeedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs space-y-3 ${
              submitFeedback.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {submitFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              )}
              <span>{submitFeedback.text}</span>
            </div>

            {submitFeedback.isPermissionError && isAdmin && (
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

        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
          <p className="text-[11px] text-slate-500">
            {isAdmin
              ? 'অ্যাডমিন হিসেবে আপনি সরাসরি মূল ডাটাবেসে সেভ করতে পারেন অথবা Pending Approvals-এ রাখতে পারেন।'
              : 'সাধারণ ইউজার হিসেবে আপনার আপলোডকৃত তথ্য প্রথমে অ্যাডমিনের অনুমোদনের জন্য Pending তালিকায় জমা হবে।'}
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            {effectiveRows.length > 0 && (
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                CSV ডাউনলোড করুন
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                disabled={parsing || submitting || effectiveRows.length === 0}
                onClick={handleSaveDirectAsAdmin}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                সরাসরি মূল ডাটাবেসে সেভ করুন
              </button>
            )}

            <button
              type="button"
              disabled={parsing || submitting || effectiveRows.length === 0}
              onClick={handleSubmitPending}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${
                isAdmin
                  ? 'text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100'
                  : 'text-white bg-emerald-700 hover:bg-emerald-800'
              }`}
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {isAdmin ? 'Pending Approvals-এ জমা দিন' : 'ভোটার তালিকা আপলোড জমা দিন'}
            </button>
          </div>
        </div>
      </section>

      {/* ইউজারের নিজের জমা দেওয়া Pending আপলোডসমূহ */}
      {myPendingUploads.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              আপনার জমাকৃত PDF আপলোডের অবস্থা ({formatBnNumber(myPendingUploads.length)})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4">ভোট কেন্দ্র</th>
                  <th className="py-2.5 px-3">এলাকা</th>
                  <th className="py-2.5 px-3 text-right">মোট ভোটার</th>
                  <th className="py-2.5 px-3">অবস্থা</th>
                  <th className="py-2.5 px-4 text-right">তারিখ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {myPendingUploads.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 px-4 font-semibold text-slate-900">
                      {item.centerName}
                      {item.voterAreaCode ? (
                        <span className="block text-[11px] font-mono font-normal text-slate-500">
                          কোড: {item.voterAreaCode}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {item.union}, ওয়ার্ড {item.ward} · {item.upazila}, {item.district}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {formatBnNumber(item.totalVoters)}
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                        <Clock className="w-3.5 h-3.5 text-amber-600" />
                        অপেক্ষমাণ (Pending)
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right text-slate-500 tabular-nums">
                      {formatIsoDateShort(item.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
