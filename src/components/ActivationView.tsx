import React, { useEffect, useState } from 'react';
import { ref, set, update } from 'firebase/database';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Clock,
  Ban,
  LogOut,
  Send,
  AlertCircle,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import { rtdb } from '../firebase';
import type { UserRequest } from '../types/schema';
import { findExistingAccountByEmail, syncAccountAcrossNodes } from '../utils/rtdbHelpers';
import { formatIsoDateShort, getOrCreateWebDeviceId } from '../utils/slipHelpers';
import { DeveloperFooter, SITE_LOGO_SRC } from './DeveloperFooter';
import { BdLocationSelector, normalizeGeoText, type BdLocationValue } from './BdLocationSelector';
import { PublicDemoSection } from './PublicDemoSection';

interface ActivationViewProps {
  user: User;
  existingRequest: UserRequest | null;
  onSignOut: () => void;
  onSyncAccountByEmail?: (emailOverride?: string) => Promise<boolean>;
}

export function ActivationView({
  user,
  existingRequest,
  onSignOut,
  onSyncAccountByEmail,
}: ActivationViewProps) {
  const [name, setName] = useState(existingRequest?.name || user.displayName || '');
  const [phone, setPhone] = useState(existingRequest?.phone || '');
  const [location, setLocation] = useState<BdLocationValue>({
    division: existingRequest?.division || '',
    district: existingRequest?.district || '',
    upazila: existingRequest?.upazila || '',
    union: existingRequest?.union || '',
    ward: existingRequest?.ward || '',
    centerName: existingRequest?.centerName || '',
  });
  const [paymentNote, setPaymentNote] = useState(existingRequest?.paymentNote || '');
  const [electionNameYear, setElectionNameYear] = useState(
    existingRequest?.electionNameYear || ''
  );
  const [postName, setPostName] = useState(existingRequest?.postName || '');
  const [candidateName, setCandidateName] = useState(existingRequest?.candidateName || '');
  const [symbolName, setSymbolName] = useState(existingRequest?.symbolName || '');

  const [submitting, setSubmitting] = useState(false);
  const [syncingEmail, setSyncingEmail] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [editingPending, setEditingPending] = useState(!existingRequest);
  const [showDemo, setShowDemo] = useState(false);

  useEffect(() => {
    if (!existingRequest) return;
    setName((prev) => prev || existingRequest.name || user.displayName || '');
    setPhone((prev) => prev || existingRequest.phone || '');
    setLocation((prev) =>
      prev.division
        ? prev
        : {
            division: existingRequest.division || '',
            district: existingRequest.district || '',
            upazila: existingRequest.upazila || '',
            union: existingRequest.union || '',
            ward: existingRequest.ward || '',
            centerName: existingRequest.centerName || '',
          }
    );
    setPaymentNote((prev) => prev || existingRequest.paymentNote || '');
    setElectionNameYear((prev) => prev || existingRequest.electionNameYear || '');
    setPostName((prev) => prev || existingRequest.postName || '');
    setCandidateName((prev) => prev || existingRequest.candidateName || '');
    setSymbolName((prev) => prev || existingRequest.symbolName || '');
  }, [existingRequest, user.displayName]);

  const handleManualEmailSync = async () => {
    if (!user.email) {
      setFeedback({
        type: 'error',
        text: 'এই অ্যাকাউন্টের সাথে কোনো ইমেইল যুক্ত নেই। গুগল অ্যাকাউন্ট দিয়ে সাইন ইন করুন।',
      });
      return;
    }
    setSyncingEmail(true);
    setFeedback(null);
    try {
      const activated = onSyncAccountByEmail
        ? await onSyncAccountByEmail(user.email)
        : false;
      if (activated) {
        setFeedback({
          type: 'success',
          text: `${user.email} ইমেইলের পূর্বে সক্রিয় অ্যাকাউন্ট পাওয়া গেছে এবং লগইন সিঙ্ক হয়েছে!`,
        });
      } else {
        setFeedback({
          type: 'error',
          text: `${user.email} ইমেইলের জন্য কোনো অনুমোদিত (approved) অ্যাকাউন্ট এখনো ডাটাবেসে পাওয়া যায়নি। নতুন হলে নিচের ফরম পূরণ করে আবেদন জমা দিন।`,
        });
      }
    } catch {
      setFeedback({
        type: 'error',
        text: 'ইমেইল সিঙ্ক যাচাই করতে সমস্যা হয়েছে। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
      });
    } finally {
      setSyncingEmail(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const missingFields: string[] = [];
    if (!name.trim()) missingFields.push('পূর্ণ নাম');
    if (!phone.trim()) missingFields.push('মোবাইল নম্বর');
    if (!location.division.trim()) missingFields.push('বিভাগ');
    if (!location.district.trim()) missingFields.push('জেলা');
    if (!location.upazila.trim()) missingFields.push('উপজেলা');
    if (!location.union.trim()) missingFields.push('ইউনিয়ন');
    if (!location.ward.trim()) missingFields.push('ওয়ার্ড');
    if (!location.centerName.trim()) missingFields.push('ভোট কেন্দ্র');
    if (!paymentNote.trim()) missingFields.push('পেমেন্ট রেফারেন্স / TrxID');

    if (missingFields.length > 0) {
      setFeedback({
        type: 'error',
        text: `অনুগ্রহ করে বাধ্যতামূলক ঘরগুলো পূরণ করুন: ${missingFields.join(', ')}।`,
      });
      return;
    }

    setSubmitting(true);

    try {
      // First check if this email already has an approved account from another browser/mobile app
      if (user.email) {
        const existingByEmail = await findExistingAccountByEmail(rtdb, user.email, user.uid);
        if (existingByEmail && existingByEmail.status === 'approved') {
          await syncAccountAcrossNodes(rtdb, user.uid, user.email, {
            ...existingByEmail,
            userId: user.uid,
            email: user.email,
          });
          if (onSyncAccountByEmail) {
            await onSyncAccountByEmail(user.email);
          }
          setFeedback({
            type: 'success',
            text: `${user.email} ইমেইলের পূর্বে সক্রিয় অ্যাকাউন্ট পাওয়া গেছে এবং স্বয়ংক্রিয়ভাবে চালু করা হয়েছে।`,
          });
          setEditingPending(false);
          return;
        }
      }

      const existingDeviceId = (existingRequest?.deviceId ?? '').trim();
      const resolvedDeviceId =
        existingDeviceId.length >= 4 ? existingDeviceId : getOrCreateWebDeviceId();
      const safeDeviceId =
        resolvedDeviceId.length >= 4
          ? resolvedDeviceId
          : `web-${resolvedDeviceId}`.padEnd(8, '0');

      const nowMs = Date.now();
      const baseFields = {
        userId: user.uid,
        uid: user.uid,
        email: (user.email ?? '').trim(),
        emailLower: (user.email ?? '').trim().toLowerCase(),
        name: name.trim(),
        phone: phone.trim(),
        division: normalizeGeoText(location.division),
        district: normalizeGeoText(location.district),
        upazila: normalizeGeoText(location.upazila),
        union: normalizeGeoText(location.union),
        ward: normalizeGeoText(location.ward),
        centerName: normalizeGeoText(location.centerName),
        paymentNote: paymentNote.trim(),
        deviceId: safeDeviceId,
        electionNameYear: electionNameYear.trim(),
        postName: postName.trim(),
        candidateName: candidateName.trim(),
        symbolName: symbolName.trim(),
        status: 'pending' as const,
        updatedAt: nowMs,
      };

      const fullPayload = existingRequest
        ? baseFields
        : {
            ...baseFields,
            createdAt: nowMs,
          };

      const writeOp = (nodePath: string) =>
        existingRequest
          ? update(ref(rtdb, nodePath), fullPayload)
          : set(ref(rtdb, nodePath), fullPayload);

      const results = await Promise.allSettled([
        writeOp(`user_requests/${user.uid}`),
        writeOp(`users/${user.uid}`),
      ]);

      const anySuccess = results.some((r) => r.status === 'fulfilled');
      if (!anySuccess) {
        const firstErr =
          results[0].status === 'rejected'
            ? results[0].reason
            : results[1].status === 'rejected'
            ? results[1].reason
            : null;
        const rawMsg =
          firstErr instanceof Error ? firstErr.message : String(firstErr ?? '');
        const isPermission = rawMsg.toLowerCase().includes('permission');
        setFeedback({
          type: 'error',
          text: isPermission
            ? 'ডাটাবেস অনুমতি (Permission Denied) সমস্যার কারণে আবেদন সংরক্ষণ করা যায়নি। অনুগ্রহ করে Realtime Database Rules-এ user_requests এবং users নোডে লেখার অনুমতি আছে কিনা যাচাই করুন।'
            : `আবেদন জমা দেওয়া যায়নি: ${rawMsg || 'অজানা নেটওয়ার্ক ত্রুটি।'}`,
        });
        return;
      }

      setFeedback({
        type: 'success',
        text: existingRequest
          ? 'আপনার আবেদনের তথ্য সফলভাবে হালনাগাদ করা হয়েছে এবং অ্যাডমিন প্যানেলে পাঠানো হয়েছে।'
          : 'অ্যাকাউন্ট সক্রিয়করণের আবেদন সফলভাবে জমা হয়েছে! অ্যাডমিন প্যানেলে আবেদনটি পাঠানো হয়েছে এবং অনুমোদনের পর পোর্টাল স্বয়ংক্রিয়ভাবে চালু হবে।',
      });
      setEditingPending(false);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error ?? '');
      setFeedback({
        type: 'error',
        text: `আবেদন জমা দিতে সমস্যা হয়েছে: ${msg || 'অনুগ্রহ করে আবার চেষ্টা করুন।'}`,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const isBlocked = existingRequest?.status === 'blocked';
  const isPending = existingRequest?.status === 'pending';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <div className="h-1 bg-emerald-700 w-full" aria-hidden="true" />
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 shrink-0">
            <img
              src={SITE_LOGO_SRC}
              alt="ভোটার স্লিপ লোগো"
              className="w-9 h-9 rounded-lg object-cover border border-slate-200 shadow-xs shrink-0"
            />
            <div className="leading-tight">
              <span className="block text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                ভোটার স্লিপ পোর্টাল
              </span>
              <span className="block text-[11px] font-medium text-emerald-700 whitespace-nowrap">
                শিক্ষক ডায়েরি
              </span>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setShowDemo((d) => !d)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {showDemo ? 'রেজিস্ট্রেশনে ফিরুন' : 'লাইভ ডেমো দেখুন'}
            </button>
            <span className="hidden sm:inline text-xs text-slate-600 truncate max-w-[200px]">
              {user.email}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              সাইন আউট
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-8 space-y-6">
        {showDemo && <PublicDemoSection />}
        {existingRequest && (
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {isBlocked ? (
                    <Ban className="w-5 h-5 text-red-600 shrink-0" />
                  ) : isPending ? (
                    <Clock className="w-5 h-5 text-amber-600 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  )}
                  <h1 className="text-xl font-semibold text-slate-900">
                    {isBlocked
                      ? 'অ্যাকাউন্টের প্রবেশাধিকার স্থগিত করা হয়েছে'
                      : isPending
                      ? 'আবেদনটি অনুমোদনের অপেক্ষায় রয়েছে'
                      : 'অ্যাকাউন্ট অনুমোদিত'}
                  </h1>
                </div>
                <p className="text-sm text-slate-600">
                  {isBlocked
                    ? 'অ্যাডমিন কর্তৃক আপনার অ্যাকাউন্টটি ব্লক বা স্থগিত করা হয়েছে। সহায়তার জন্য কর্তৃপক্ষের সাথে যোগাযোগ করুন।'
                    : 'আপনার আবেদন গ্রহণ করা হয়েছে। অ্যাডমিন অনুমোদন দেওয়ার সাথে সাথেই ভোটার তালিকা ও এ৪ প্রিন্ট স্টুডিও চালু হয়ে যাবে।'}
                </p>
              </div>

              {isPending && (
                <button
                  type="button"
                  onClick={() => setEditingPending((prev) => !prev)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {editingPending ? 'সম্পাদনা বাতিল' : 'আবেদনের তথ্য পরিবর্তন করুন'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 text-sm">
              <div>
                <div className="text-xs text-slate-500">আবেদনকারী</div>
                <div className="font-medium text-slate-900 mt-0.5">{existingRequest.name}</div>
                <div className="text-xs font-mono text-slate-600 mt-0.5 tabular-nums">
                  {existingRequest.phone}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">নির্ধারিত এলাকা ও ভোট কেন্দ্র</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {existingRequest.union}, ওয়ার্ড {existingRequest.ward}
                </div>
                {existingRequest.centerName && (
                  <div className="text-xs font-medium text-emerald-800 mt-0.5">
                    কেন্দ্র: {existingRequest.centerName}
                  </div>
                )}
                <div className="text-xs text-slate-600 mt-0.5">
                  {existingRequest.upazila} · {existingRequest.district} · {existingRequest.division}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">পেমেন্ট ও জমার তারিখ</div>
                <div className="font-medium text-slate-900 mt-0.5 break-words">
                  {existingRequest.paymentNote}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  সর্বশেষ হালনাগাদ: {formatIsoDateShort(existingRequest.updatedAt)}
                </div>
              </div>
            </div>
          </section>
        )}

        {feedback && (
          <div
            role="status"
            className={`flex items-start gap-2.5 p-3.5 rounded-lg border text-sm ${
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

        {(!existingRequest || (isPending && editingPending)) && (
          <form
            noValidate
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-slate-900">
                  {existingRequest
                    ? 'সক্রিয়করণের আবেদন হালনাগাদ করুন'
                    : 'অ্যাকাউন্ট সক্রিয়করণের আবেদন ফরম'}
                </h2>
                <p className="text-sm text-slate-600">
                  আপনার নির্ধারিত নির্বাচনী এলাকা ও পেমেন্ট রেফারেন্স লিখুন। এটি মোবাইল অ্যাপের ডাটাবেসের সাথে সম্পূর্ণ সামঞ্জস্যপূর্ণ।
                </p>
              </div>
              {user.email && (
                <button
                  type="button"
                  disabled={syncingEmail}
                  onClick={handleManualEmailSync}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingEmail ? 'animate-spin' : ''}`} />
                  {syncingEmail ? 'যাচাই হচ্ছে...' : 'পূর্বের সক্রিয় অ্যাকাউন্ট সিঙ্ক করুন'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  পূর্ণ নাম *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="যেমন: মোঃ রফিকুল ইসলাম"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  মোবাইল নম্বর *
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="যেমন: 017XXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  প্রশাসনিক এলাকা ও ভোট কেন্দ্র (অভিন্ন জিপিএস লোকেশন)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  বিভাগ, জেলা ও উপজেলা নির্বাচন করলে আপলোডকৃত কেন্দ্রের তালিকা থেকে ইউনিয়ন, ওয়ার্ড ও ভোট কেন্দ্র সাজেশন হিসেবে আসবে; তালিকা না থাকলে নিজে হাতে লিখতে পারবেন।
                </p>
              </div>

              <BdLocationSelector
                value={location}
                onChange={setLocation}
                requireCenterName={true}
                enableDynamicCenterSuggestions={true}
              />

              <div className="max-w-md">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  পেমেন্ট রেফারেন্স / TrxID *
                </label>
                <input
                  type="text"
                  required
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="বিকাশ/নগদ TrxID বা মন্তব্য"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  ভোটার স্লিপ হেডার তথ্য (ঐচ্ছিক)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  প্রিন্ট করা প্রতিটি এ৪ ভোটার স্লিপের ওপরে প্রার্থী ও নির্বাচনের তথ্য স্বয়ংক্রিয়ভাবে যুক্ত হবে।
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    নির্বাচনের নাম ও সাল
                  </label>
                  <input
                    type="text"
                    value={electionNameYear}
                    onChange={(e) => setElectionNameYear(e.target.value)}
                    placeholder="যেমন: ইউনিয়ন পরিষদ নির্বাচন ২০২৬"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    পদের নাম
                  </label>
                  <input
                    type="text"
                    value={postName}
                    onChange={(e) => setPostName(e.target.value)}
                    placeholder="যেমন: চেয়ারম্যান পদপ্রার্থী"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    প্রার্থীর নাম
                  </label>
                  <input
                    type="text"
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="যেমন: মোঃ আব্দুল করিম"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    নির্বাচনী প্রতীক
                  </label>
                  <input
                    type="text"
                    value={symbolName}
                    onChange={(e) => setSymbolName(e.target.value)}
                    placeholder="যেমন: আনারস / ঘোড়া"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>
            </div>

            {feedback && (
              <div
                role="status"
                className={`flex items-start gap-2.5 p-3.5 rounded-lg border text-sm ${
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

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              {user.email ? (
                <span className="text-xs text-slate-500">
                  ইমেইল: <span className="font-mono text-slate-700">{user.email}</span>
                </span>
              ) : (
                <span />
              )}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                {submitting
                  ? 'সংরক্ষণ হচ্ছে...'
                  : existingRequest
                  ? 'পরিবর্তন সংরক্ষণ করুন'
                  : 'আবেদন জমা দিন'}
              </button>
            </div>
          </form>
        )}
      </main>
      <DeveloperFooter />
    </div>
  );
}
