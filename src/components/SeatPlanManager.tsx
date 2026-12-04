import React, { useEffect, useMemo, useState } from 'react';
import { get, push, ref, remove, set, update } from 'firebase/database';
import {
  Building2,
  Save,
  X,
  Pencil,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Plus,
} from 'lucide-react';
import { rtdb } from '../firebase';
import type { PollingCenter, SeatPlanRecord, VoterRecord } from '../types/schema';
import {
  formatBnNumber,
  matchesGenderLabel,
  parseSerialNumber,
  toBanglaDigits,
  toTimestampMillis,
} from '../utils/slipHelpers';
import {
  normalizeAreaCodeKey,
  parseRtdbVotersSnapshot,
  readCachedSeatPlans,
  splitAreaCodeTokens,
  writeCachedSeatPlans,
} from '../utils/rtdbHelpers';

interface SeatPlanManagerProps {
  centers: PollingCenter[];
  allVoters?: VoterRecord[];
  seatPlans?: SeatPlanRecord[];
  currentUserId: string;
  defaultCenterId?: string;
  isModalOpen: boolean;
  onCloseModal: () => void;
  onOpenModal: () => void;
  onSeatPlanUpdated?: (centerId: string) => void;
  showTable?: boolean;
}

export function SeatPlanManager({
  centers,
  allVoters,
  seatPlans: externalSeatPlans,
  currentUserId,
  defaultCenterId,
  isModalOpen,
  onCloseModal,
  onOpenModal,
  onSeatPlanUpdated,
  showTable = true,
}: SeatPlanManagerProps) {
  const [plans, setPlans] = useState<SeatPlanRecord[]>(
    () => externalSeatPlans ?? readCachedSeatPlans()
  );
  const [loadingPlans, setLoadingPlans] = useState(!externalSeatPlans);
  const [editingPlan, setEditingPlan] = useState<SeatPlanRecord | null>(null);

  // Modal Form State
  const [selectedAreaCode, setSelectedAreaCode] = useState('');
  const [selectedCenterId, setSelectedCenterId] = useState(defaultCenterId || '');
  const [buildingName, setBuildingName] = useState('');
  const [roomNumber, setRoomNumber] = useState('');
  const [gender, setGender] = useState<'পুরুষ' | 'মহিলা'>('পুরুষ');
  const [startSerial, setStartSerial] = useState('');
  const [endSerial, setEndSerial] = useState('');

  const [saving, setSaving] = useState(false);
  const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Sync with parent-provided seatPlans if available
  useEffect(() => {
    if (externalSeatPlans) {
      setPlans(externalSeatPlans);
      setLoadingPlans(false);
    }
  }, [externalSeatPlans]);

  // Otherwise fetch seat plans once cleanly on mount
  useEffect(() => {
    if (externalSeatPlans !== undefined) return;
    let active = true;

    async function loadSeatPlansOnce() {
      setLoadingPlans(true);
      try {
        const snap = await get(ref(rtdb, 'settings/seatPlans'));
        if (!active) return;
        if (snap.exists() && typeof snap.val() === 'object') {
          const list: SeatPlanRecord[] = Object.entries(
            snap.val() as Record<string, SeatPlanRecord>
          ).map(([id, p]) => ({ ...p, id: p.id || id }));
          list.sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
          setPlans(list);
          writeCachedSeatPlans(list);
        } else {
          setPlans([]);
        }
      } catch {
        if (active) setPlans(readCachedSeatPlans());
      } finally {
        if (active) setLoadingPlans(false);
      }
    }

    loadSeatPlansOnce();
    return () => {
      active = false;
    };
  }, [externalSeatPlans]);

  const sortedCenters = useMemo(
    () =>
      [...centers].sort((a, b) =>
        (a.voterAreaCode || a.centerName || a.votingCenter || '').localeCompare(
          b.voterAreaCode || b.centerName || b.votingCenter || '',
          'bn',
          { numeric: true }
        )
      ),
    [centers]
  );

  // Aggregate distinct voter area codes across both center metadata and loaded CSV/DB voter rows
  const { areaCodeOptions, centersMissingCode } = useMemo(() => {
    const map = new Map<
      string,
      {
        normKey: string;
        code: string;
        centerIds: Set<string>;
        centerNames: string[];
        wards: string[];
      }
    >();
    const centerHasCode = new Set<string>();

    const registerCode = (rawCode: string, center?: PollingCenter) => {
      const tokens = splitAreaCodeTokens(rawCode);
      for (const token of tokens) {
        const normKey = normalizeAreaCodeKey(token);
        if (!normKey) continue;
        let entry = map.get(normKey);
        if (!entry) {
          entry = {
            normKey,
            code: toBanglaDigits(token),
            centerIds: new Set<string>(),
            centerNames: [],
            wards: [],
          };
          map.set(normKey, entry);
        }
        if (center) {
          centerHasCode.add(center.id);
          if (!entry.centerIds.has(center.id)) {
            entry.centerIds.add(center.id);
            const title = (center.centerName || center.votingCenter || '').trim();
            if (title) entry.centerNames.push(title);
            if (center.ward) entry.wards.push(toBanglaDigits(center.ward));
          }
        }
      }
    };

    const centerById = new Map<string, PollingCenter>(sortedCenters.map((c) => [c.id, c]));

    for (const c of sortedCenters) {
      if (c.voterAreaCode) {
        registerCode(c.voterAreaCode, c);
      }
    }

    if (allVoters && allVoters.length > 0) {
      for (const v of allVoters) {
        if (!v.voterAreaCode) continue;
        const center = v.centerId ? centerById.get(v.centerId) : undefined;
        registerCode(v.voterAreaCode, center);
      }
    }

    const options = Array.from(map.values()).sort((a, b) =>
      a.normKey.localeCompare(b.normKey, 'en', { numeric: true })
    );
    const missing = sortedCenters.filter((c) => !centerHasCode.has(c.id));
    return { areaCodeOptions: options, centersMissingCode: missing };
  }, [sortedCenters, allVoters]);

  const filteredCentersForAreaCode = useMemo(() => {
    if (!selectedAreaCode) return sortedCenters;
    if (selectedAreaCode === '__NO_CODE__') return centersMissingCode;
    const targetNorm = normalizeAreaCodeKey(selectedAreaCode);
    const matched = areaCodeOptions.find((opt) => opt.normKey === targetNorm);
    if (!matched) return sortedCenters;
    return sortedCenters.filter((c) => matched.centerIds.has(c.id));
  }, [selectedAreaCode, sortedCenters, centersMissingCode, areaCodeOptions]);

  const selectedCenterObj = useMemo(
    () => sortedCenters.find((c) => c.id === selectedCenterId) ?? null,
    [sortedCenters, selectedCenterId]
  );

  // Sync default center & area code selection when modal opens for a new entry
  useEffect(() => {
    if (isModalOpen && !editingPlan) {
      if (defaultCenterId) {
        setSelectedCenterId(defaultCenterId);
        const defCenter = sortedCenters.find((c) => c.id === defaultCenterId);
        const firstToken = splitAreaCodeTokens(defCenter?.voterAreaCode)[0];
        if (firstToken) {
          setSelectedAreaCode(toBanglaDigits(firstToken));
        } else {
          const matchedOpt = areaCodeOptions.find((opt) =>
            opt.centerIds.has(defaultCenterId)
          );
          setSelectedAreaCode(matchedOpt ? matchedOpt.code : '__NO_CODE__');
        }
      } else if (!selectedAreaCode && areaCodeOptions.length > 0) {
        const firstOpt = areaCodeOptions[0];
        setSelectedAreaCode(firstOpt.code);
        if (firstOpt.centerIds.size === 1) {
          setSelectedCenterId(Array.from(firstOpt.centerIds)[0]);
        }
      } else if (!selectedCenterId && sortedCenters.length > 0) {
        setSelectedCenterId(sortedCenters[0].id);
        const firstToken = splitAreaCodeTokens(sortedCenters[0].voterAreaCode)[0];
        setSelectedAreaCode(firstToken ? toBanglaDigits(firstToken) : '__NO_CODE__');
      }
    }
  }, [
    isModalOpen,
    editingPlan,
    defaultCenterId,
    sortedCenters,
    areaCodeOptions,
    selectedAreaCode,
    selectedCenterId,
  ]);

  const resetForm = () => {
    setEditingPlan(null);
    const targetCenterId = defaultCenterId || sortedCenters[0]?.id || '';
    const targetCenter = sortedCenters.find((c) => c.id === targetCenterId);
    const firstToken = splitAreaCodeTokens(targetCenter?.voterAreaCode)[0];
    setSelectedAreaCode(
      firstToken
        ? toBanglaDigits(firstToken)
        : areaCodeOptions[0]?.code || (centersMissingCode.length > 0 ? '__NO_CODE__' : '')
    );
    setSelectedCenterId(targetCenterId);
    setBuildingName('');
    setRoomNumber('');
    setGender('পুরুষ');
    setStartSerial('');
    setEndSerial('');
    setFeedback(null);
  };

  const handleOpenNew = () => {
    resetForm();
    onOpenModal();
  };

  const handleEditPlan = (plan: SeatPlanRecord) => {
    setEditingPlan(plan);
    const planToken = splitAreaCodeTokens(plan.voterAreaCode)[0];
    if (planToken) {
      setSelectedAreaCode(toBanglaDigits(planToken));
    } else {
      const center = sortedCenters.find((c) => c.id === plan.centerId);
      const centerToken = splitAreaCodeTokens(center?.voterAreaCode)[0];
      setSelectedAreaCode(centerToken ? toBanglaDigits(centerToken) : '__NO_CODE__');
    }
    setSelectedCenterId(plan.centerId);
    setBuildingName(plan.buildingName);
    setRoomNumber(plan.roomNumber);
    setGender(plan.gender);
    setStartSerial(String(plan.startSerial));
    setEndSerial(String(plan.endSerial));
    setFeedback(null);
    onOpenModal();
  };

  async function fetchCenterVoters(center: PollingCenter): Promise<VoterRecord[]> {
    if (allVoters && allVoters.length > 0) {
      return allVoters.filter(
        (v) =>
          v.centerId === center.id ||
          (center.voterAreaCode && v.voterAreaCode === center.voterAreaCode)
      );
    }
    const snap = await get(ref(rtdb, `voters/${center.id}`));
    if (snap.exists()) {
      return parseRtdbVotersSnapshot({ [center.id]: snap.val() });
    }
    const rootSnap = await get(ref(rtdb, 'voters'));
    if (!rootSnap.exists()) return [];
    return parseRtdbVotersSnapshot(rootSnap.val()).filter(
      (v) =>
        v.centerId === center.id ||
        (center.voterAreaCode && v.voterAreaCode === center.voterAreaCode)
    );
  }

  const handleSaveSeatPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const center = centers.find((c) => c.id === selectedCenterId);
    if (!center) {
      setFeedback({ type: 'error', text: 'অনুগ্রহ করে একটি ভোটার এলাকা কোড নির্বাচন করুন।' });
      return;
    }

    if (!buildingName.trim() || !roomNumber.trim()) {
      setFeedback({ type: 'error', text: 'ভবনের নাম এবং কক্ষ নম্বর উভয়ই লিখুন।' });
      return;
    }

    const sNum = parseSerialNumber(startSerial);
    const eNum = parseSerialNumber(endSerial);
    if (sNum <= 0 || eNum <= 0) {
      setFeedback({
        type: 'error',
        text: 'সঠিক শুরুর ক্রমিক ও শেষ ক্রমিক নম্বর লিখুন।',
      });
      return;
    }

    const minSerial = Math.min(sNum, eNum);
    const maxSerial = Math.max(sNum, eNum);

    setSaving(true);
    try {
      const centerVoters = await fetchCenterVoters(center);
      const multiPathUpdates: Record<string, unknown> = {};

      // If editing an existing plan whose range/gender/center changed, clear old assignments first
      if (editingPlan) {
        const oldCenter = centers.find((c) => c.id === editingPlan.centerId);
        const oldCenterVoters =
          oldCenter && oldCenter.id !== center.id
            ? await fetchCenterVoters(oldCenter)
            : centerVoters;

        oldCenterVoters.forEach((v) => {
          const sn = v.serialNumeric || parseSerialNumber(v.voterSerial || v.serialNo);
          if (
            sn >= editingPlan.startSerial &&
            sn <= editingPlan.endSerial &&
            matchesGenderLabel(v.gender, editingPlan.gender)
          ) {
            const path = v.rtdbPath || `voters/${v.centerId}/${v.id}`;
            multiPathUpdates[`${path}/buildingName`] = '';
            multiPathUpdates[`${path}/roomNumber`] = '';
          }
        });
      }

      const selectedAreaNorm =
        selectedAreaCode && selectedAreaCode !== '__NO_CODE__'
          ? normalizeAreaCodeKey(selectedAreaCode)
          : '';

      // Match voters by center, optional area code, gender, and serial range
      const matchedVoters = centerVoters.filter((v) => {
        if (v.centerId !== center.id) return false;
        if (selectedAreaNorm) {
          const voterTokens = splitAreaCodeTokens(v.voterAreaCode);
          if (
            voterTokens.length > 0 &&
            !voterTokens.some((t) => normalizeAreaCodeKey(t) === selectedAreaNorm)
          ) {
            return false;
          }
        }
        const sn = v.serialNumeric || parseSerialNumber(v.voterSerial || v.serialNo);
        return (
          sn >= minSerial &&
          sn <= maxSerial &&
          matchesGenderLabel(v.gender, gender)
        );
      });

      matchedVoters.forEach((v) => {
        const path = v.rtdbPath || `voters/${v.centerId}/${v.id}`;
        multiPathUpdates[`${path}/buildingName`] = buildingName.trim();
        multiPathUpdates[`${path}/roomNumber`] = roomNumber.trim();
      });

      if (Object.keys(multiPathUpdates).length > 0) {
        await update(ref(rtdb), multiPathUpdates);
      }

      const planId =
        editingPlan?.id || push(ref(rtdb, 'settings/seatPlans')).key || `sp_${Date.now()}`;
      const nowMs = Date.now();
      const effectiveAreaCode =
        selectedAreaCode && selectedAreaCode !== '__NO_CODE__'
          ? selectedAreaCode
          : center.voterAreaCode || '';
      const planRecord: SeatPlanRecord = {
        id: planId,
        centerId: center.id,
        voterAreaCode: effectiveAreaCode,
        ward: center.ward,
        centerName: center.centerName || center.votingCenter || '',
        buildingName: buildingName.trim(),
        roomNumber: roomNumber.trim(),
        gender,
        startSerial: minSerial,
        endSerial: maxSerial,
        updatedCount: matchedVoters.length,
        createdByUid: editingPlan?.createdByUid || currentUserId,
        createdAt: editingPlan?.createdAt || nowMs,
        updatedAt: nowMs,
      };

      await set(ref(rtdb, `settings/seatPlans/${planId}`), planRecord);

      const nextPlans = [planRecord, ...plans.filter((p) => p.id !== planId)];
      setPlans(nextPlans);
      writeCachedSeatPlans(nextPlans);

      setFeedback({
        type: 'success',
        text: `আসন বিন্যাস সংরক্ষিত হয়েছে এবং ${formatBnNumber(
          matchedVoters.length
        )} জন ভোটারের ভবন ও কক্ষ নম্বর আপডেট হয়েছে।`,
      });

      onSeatPlanUpdated?.(center.id);
      if (editingPlan) {
        setEditingPlan(null);
      } else {
        setBuildingName('');
        setRoomNumber('');
        setStartSerial('');
        setEndSerial('');
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? `আপডেট করতে সমস্যা হয়েছে: ${err.message}`
            : 'আসন বিন্যাস সংরক্ষণ করা যায়নি।',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlan = async (plan: SeatPlanRecord) => {
    setDeletingPlanId(plan.id);
    setFeedback(null);
    try {
      const center = centers.find((c) => c.id === plan.centerId);
      if (center) {
        const centerVoters = await fetchCenterVoters(center);
        const multiPathUpdates: Record<string, unknown> = {};
        centerVoters.forEach((v) => {
          const sn = v.serialNumeric || parseSerialNumber(v.voterSerial || v.serialNo);
          if (
            sn >= plan.startSerial &&
            sn <= plan.endSerial &&
            matchesGenderLabel(v.gender, plan.gender)
          ) {
            const path = v.rtdbPath || `voters/${v.centerId}/${v.id}`;
            multiPathUpdates[`${path}/buildingName`] = '';
            multiPathUpdates[`${path}/roomNumber`] = '';
          }
        });
        if (Object.keys(multiPathUpdates).length > 0) {
          await update(ref(rtdb), multiPathUpdates);
        }
      }

      await remove(ref(rtdb, `settings/seatPlans/${plan.id}`));

      const next = plans.filter((p) => p.id !== plan.id);
      setPlans(next);
      writeCachedSeatPlans(next);
      onSeatPlanUpdated?.(plan.centerId);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'আসন বিন্যাস মুছতে সমস্যা হয়েছে।',
      });
    } finally {
      setDeletingPlanId(null);
    }
  };

  if (!showTable && !isModalOpen) {
    return null;
  }

  return (
    <div className={showTable ? 'space-y-6' : ''}>
      {/* Saved Seat Plans Table Section */}
      {showTable && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-5 h-5 text-[#0B6E5C] shrink-0" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  সংরক্ষিত কেন্দ্রভিত্তিক আসন বিন্যাস
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  এখানে সংরক্ষিত ভবন ও কক্ষ নম্বর ভোটার স্লিপে স্বয়ংক্রিয়ভাবে যুক্ত হয়।
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleOpenNew}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0B6E5C] rounded-full hover:bg-[#09594b] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              নতুন আসন বিন্যাস যোগ করুন
            </button>
          </div>

          {loadingPlans ? (
            <div className="p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-[#0B6E5C]" />
              আসন বিন্যাস লোড হচ্ছে...
            </div>
          ) : plans.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
              <h3 className="text-sm font-semibold text-slate-900">
                এখনো কোনো আসন বিন্যাস সংরক্ষণ করা হয়নি
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                কেন্দ্রের ভবনের নাম, কক্ষ নম্বর ও ক্রমিক রেঞ্জ নির্ধারণ করতে উপরের বাটনে ক্লিক করুন।
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                    <th className="py-2.5 px-4">এলাকা কোড ও কেন্দ্র</th>
                    <th className="py-2.5 px-3">ভবনের নাম</th>
                    <th className="py-2.5 px-3">কক্ষ নম্বর</th>
                    <th className="py-2.5 px-3">লিঙ্গ</th>
                    <th className="py-2.5 px-3">ক্রমিক রেঞ্জ</th>
                    <th className="py-2.5 px-3 text-right">হালনাগাদকৃত ভোটার</th>
                    <th className="py-2.5 px-4 text-right">পদক্ষেপ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {plans.map((plan) => (
                    <tr key={plan.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{plan.centerName}</div>
                        <div className="text-[11px] text-slate-500">
                          ভোটার এলাকা কোডঃ- {plan.voterAreaCode ? toBanglaDigits(plan.voterAreaCode) : '—'} ·
                          ওয়ার্ডঃ- {toBanglaDigits(plan.ward)}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-900">
                        {plan.buildingName}
                      </td>
                      <td className="py-3 px-3 font-bold text-slate-900 tabular-nums">
                        {toBanglaDigits(plan.roomNumber)}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{plan.gender}</td>
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-700">
                        {toBanglaDigits(plan.startSerial)} – {toBanglaDigits(plan.endSerial)}
                      </td>
                      <td className="py-3 px-3 text-right tabular-nums font-medium text-slate-800">
                        {formatBnNumber(plan.updatedCount)} জন
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleEditPlan(plan)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0B6E5C] bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            এডিট
                          </button>
                          <button
                            type="button"
                            disabled={deletingPlanId === plan.id}
                            onClick={() => handleDeletePlan(plan)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            {deletingPlanId === plan.id ? 'মুছছে...' : 'ডিলিট'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Seat Plan Modal Dialog */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="seat-plan-modal-title"
        >
          <div className="w-full max-w-md bg-[#F6F2F8] border border-slate-200 rounded-[28px] p-6 sm:p-7 shadow-xl space-y-5">
            <div className="flex items-center gap-3">
              <Building2 className="w-6 h-6 text-[#0B6E5C] shrink-0" />
              <h2
                id="seat-plan-modal-title"
                className="text-xl font-semibold text-slate-900 leading-snug"
              >
                কেন্দ্রভিত্তিক ভবন ও কক্ষ বিন্যাস
              </h2>
            </div>

            {feedback && (
              <div
                className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${
                  feedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                {feedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <span>{feedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveSeatPlan} className="space-y-4">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ভোটার এলাকা কোড নির্বাচন করুন *
                  </label>
                  <select
                    required
                    value={selectedAreaCode}
                    onChange={(e) => {
                      const nextCode = e.target.value;
                      setSelectedAreaCode(nextCode);
                      if (!nextCode) {
                        setSelectedCenterId('');
                        return;
                      }
                      if (nextCode === '__NO_CODE__') {
                        setSelectedCenterId(centersMissingCode[0]?.id || '');
                        return;
                      }
                      const nextNorm = normalizeAreaCodeKey(nextCode);
                      const opt = areaCodeOptions.find((o) => o.normKey === nextNorm);
                      if (opt && opt.centerIds.size === 1) {
                        setSelectedCenterId(Array.from(opt.centerIds)[0]);
                      } else if (
                        opt &&
                        (!selectedCenterId || !opt.centerIds.has(selectedCenterId))
                      ) {
                        setSelectedCenterId(Array.from(opt.centerIds)[0] || '');
                      }
                    }}
                    className="w-full px-3.5 py-2.5 text-sm bg-white/80 border border-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0B6E5C] focus:border-[#0B6E5C] text-slate-900"
                  >
                    <option value="">এলাকা কোড নির্বাচন করুন...</option>
                    {areaCodeOptions.map((opt) => (
                      <option key={opt.normKey} value={opt.code}>
                        {opt.code} —{' '}
                        {opt.centerNames.length === 1
                          ? `${opt.centerNames[0]} (ওয়ার্ড: ${opt.wards[0] || '—'})`
                          : `${formatBnNumber(opt.centerIds.size)}টি কেন্দ্র`}
                      </option>
                    ))}
                    {centersMissingCode.length > 0 && (
                      <option value="__NO_CODE__">
                        কোডবিহীন কেন্দ্র ({formatBnNumber(centersMissingCode.length)}টি — মেটাডাটায় কোড নেই)
                      </option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ভোটকেন্দ্র নির্বাচন করুন *
                  </label>
                  <select
                    required
                    value={selectedCenterId}
                    onChange={(e) => {
                      const nextCenterId = e.target.value;
                      setSelectedCenterId(nextCenterId);
                      if (!selectedAreaCode && nextCenterId) {
                        const c = sortedCenters.find((item) => item.id === nextCenterId);
                        const tok = splitAreaCodeTokens(c?.voterAreaCode)[0];
                        if (tok) setSelectedAreaCode(toBanglaDigits(tok));
                      }
                    }}
                    className="w-full px-3.5 py-2.5 text-sm bg-white/80 border border-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0B6E5C] focus:border-[#0B6E5C] text-slate-900"
                  >
                    <option value="">ভোটকেন্দ্র নির্বাচন করুন...</option>
                    {filteredCentersForAreaCode.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.centerName || c.votingCenter || 'নামহীন কেন্দ্র'} (ওয়ার্ডঃ-{' '}
                        {toBanglaDigits(c.ward) || '—'}
                        {c.voterAreaCode
                          ? ` | কোডঃ- ${toBanglaDigits(c.voterAreaCode)}`
                          : ''}
                        )
                      </option>
                    ))}
                  </select>
                </div>

                {selectedCenterObj && (
                  <div className="text-[11px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
                    ওয়ার্ডঃ- {toBanglaDigits(selectedCenterObj.ward) || '—'} | ভোটার এলাকা কোডঃ-{' '}
                    {selectedAreaCode && selectedAreaCode !== '__NO_CODE__'
                      ? selectedAreaCode
                      : selectedCenterObj.voterAreaCode
                      ? toBanglaDigits(selectedCenterObj.voterAreaCode)
                      : 'সংরক্ষিত নেই'}
                  </div>
                )}

                {centersMissingCode.length > 0 && (
                  <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    দ্রষ্টব্য: {formatBnNumber(centersMissingCode.length)}টি কেন্দ্রের মেটাডাটায় এখনো ভোটার এলাকা কোড সংরক্ষিত নেই (
                    {centersMissingCode
                      .slice(0, 2)
                      .map((c) => c.centerName || c.votingCenter || 'নামহীন কেন্দ্র')
                      .join(', ')}
                    {centersMissingCode.length > 2 ? ' ইত্যাদি' : ''}
                    )। উক্ত কেন্দ্রের CSV পুনরায় আপলোড করলে এলাকা কোড স্বয়ংক্রিয়ভাবে যুক্ত হবে।
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  ভবনের নাম
                </label>
                <input
                  type="text"
                  required
                  value={buildingName}
                  onChange={(e) => setBuildingName(e.target.value)}
                  placeholder="ভবনের নাম (যেমন: পুরাতন ভবন)"
                  className="w-full px-3.5 py-2.5 text-sm bg-transparent border border-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0B6E5C] focus:border-[#0B6E5C] text-slate-900 placeholder:text-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  কক্ষ নম্বর
                </label>
                <input
                  type="text"
                  required
                  value={roomNumber}
                  onChange={(e) => setRoomNumber(e.target.value)}
                  placeholder="কক্ষ নম্বর (যেমন: ০৪)"
                  className="w-full px-3.5 py-2.5 text-sm bg-transparent border border-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0B6E5C] focus:border-[#0B6E5C] text-slate-900 placeholder:text-slate-500"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-sm font-medium text-slate-800">
                  লিঙ্গ নির্বাচন করুন:
                </span>
                <div className="grid grid-cols-2 gap-3">
                  {(['পুরুষ', 'মহিলা'] as const).map((g) => {
                    const active = gender === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGender(g)}
                        className={`py-2 px-4 rounded-full text-sm font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0B6E5C] text-white border border-[#0B6E5C]'
                            : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {g}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    শুরুর ক্রমিক
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    value={startSerial}
                    onChange={(e) => setStartSerial(e.target.value)}
                    placeholder="শুরুর ক্রমিক"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-transparent border border-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0B6E5C] text-slate-900 placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    শেষ ক্রমিক
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    value={endSerial}
                    onChange={(e) => setEndSerial(e.target.value)}
                    placeholder="শেষ ক্রমিক"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums bg-transparent border border-slate-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0B6E5C] text-slate-900 placeholder:text-slate-500"
                  />
                </div>
              </div>

              <div className="pt-2 flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => {
                    resetForm();
                    onCloseModal();
                  }}
                  className="px-4 py-2 text-sm font-semibold text-[#0B6E5C] hover:text-[#084f42] transition-colors cursor-pointer whitespace-nowrap"
                >
                  বাতিল
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B6E5C] rounded-full hover:bg-[#09594b] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {saving ? 'সংরক্ষণ হচ্ছে...' : 'সংরক্ষণ করুন'}
                </button>
              </div>
            </form>

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  resetForm();
                  onCloseModal();
                }}
                className="inline-flex items-center gap-1 px-3 py-1 text-sm font-semibold text-[#0B6E5C] hover:text-[#084f42] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
