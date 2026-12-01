import React, { useEffect, useMemo, useRef, useState } from 'react';
import { get, ref } from 'firebase/database';
import { ChevronDown, Loader2, X } from 'lucide-react';
import { rtdb } from '../firebase';
import {
  getDistrictsByDivision,
  getDivisionNames,
  getUpazilasByDistrict,
} from '../data/bangladeshGeo';
import type { AccessScopeLevel, PollingCenter } from '../types/schema';
import {
  buildCentersList,
  parseRtdbVotersSnapshot,
  readCachedCenters,
  writeCachedCenters,
} from '../utils/rtdbHelpers';

export interface BdLocationValue {
  division: string;
  district: string;
  upazila: string;
  union: string;
  ward: string;
  centerName: string;
  voterAreaCode?: string;
}

interface BdLocationSelectorProps {
  value: BdLocationValue;
  onChange: (next: BdLocationValue) => void;
  requireCenterName?: boolean;
  showAreaCode?: boolean;
  compact?: boolean;
  scopeLevel?: AccessScopeLevel;
  /**
   * When true, queries Firebase `centers_list` (or uses `preloadedCenters`)
   * for the selected Division -> District -> Upazila and turns Union, Ward,
   * and Center Name into smart hybrid searchable dropdowns with manual fallback.
   */
  enableDynamicCenterSuggestions?: boolean;
  preloadedCenters?: PollingCenter[];
}

export function normalizeGeoText(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

interface SuggestionItem {
  value: string;
  sublabel?: string;
}

interface HybridSuggestionInputProps {
  label: string;
  required?: boolean;
  disabled?: boolean;
  value: string;
  onChangeText: (next: string) => void;
  onPickSuggestion: (item: SuggestionItem) => void;
  suggestions: SuggestionItem[];
  placeholder: string;
  emptyManualHint?: string;
  loading?: boolean;
  inputClass: string;
  labelClass: string;
}

function HybridSuggestionInput({
  label,
  required = false,
  disabled = false,
  value,
  onChangeText,
  onPickSuggestion,
  suggestions,
  placeholder,
  emptyManualHint,
  loading = false,
  inputClass,
  labelClass,
}: HybridSuggestionInputProps) {
  const [open, setOpen] = useState(false);
  const [showAllOnOpen, setShowAllOnOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const filteredSuggestions = useMemo(() => {
    if (showAllOnOpen || !value.trim()) return suggestions;
    const q = normalizeGeoText(value).toLowerCase();
    const matches = suggestions.filter(
      (item) =>
        item.value.toLowerCase().includes(q) ||
        (item.sublabel && item.sublabel.toLowerCase().includes(q))
    );
    return matches;
  }, [suggestions, value, showAllOnOpen]);

  const hasSuggestions = suggestions.length > 0;

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label className={labelClass.replace('mb-1.5', '').trim()}>{label}</label>
        {loading ? (
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
            <Loader2 className="w-3 h-3 animate-spin" />
            খোঁজা হচ্ছে...
          </span>
        ) : hasSuggestions ? (
          <span className="text-[10px] font-medium text-emerald-700">
            {suggestions.length}টি তালিকাভুক্ত
          </span>
        ) : null}
      </div>

      <div className="relative">
        <input
          type="text"
          required={required}
          disabled={disabled}
          value={value}
          onFocus={() => {
            if (hasSuggestions) {
              setShowAllOnOpen(true);
              setOpen(true);
            }
          }}
          onChange={(e) => {
            setShowAllOnOpen(false);
            onChangeText(e.target.value);
            if (hasSuggestions) {
              setOpen(true);
            }
          }}
          onBlur={() => {
            const trimmed = normalizeGeoText(value);
            if (trimmed !== value) {
              onChangeText(trimmed);
            }
          }}
          placeholder={placeholder}
          className={`${inputClass} ${
            hasSuggestions ? 'pr-14' : ''
          } disabled:bg-slate-50 disabled:text-slate-400`}
        />

        {hasSuggestions && !disabled && (
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {value && (
              <button
                type="button"
                tabIndex={-1}
                title="মুছে ফেলুন"
                onClick={() => {
                  onChangeText('');
                  setShowAllOnOpen(true);
                  setOpen(true);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              title="তালিকা দেখুন"
              onClick={() => {
                setShowAllOnOpen(true);
                setOpen((prev) => !prev);
              }}
              className="p-1 text-slate-500 hover:text-emerald-700 rounded cursor-pointer"
            >
              <ChevronDown
                className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
        )}
      </div>

      {!loading && !hasSuggestions && emptyManualHint && (
        <p className="mt-1 text-[11px] text-slate-500">{emptyManualHint}</p>
      )}

      {open && hasSuggestions && !disabled && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-56 overflow-y-auto">
          {filteredSuggestions.length > 0 ? (
            <ul className="py-1 divide-y divide-slate-100">
              {filteredSuggestions.map((item, idx) => {
                const isSelected =
                  normalizeGeoText(value).toLowerCase() ===
                  normalizeGeoText(item.value).toLowerCase();
                return (
                  <li key={`${item.value}-${idx}`}>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onPickSuggestion(item);
                        setOpen(false);
                        setShowAllOnOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-emerald-50 text-emerald-900 font-semibold'
                          : 'text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">{item.value}</span>
                      {item.sublabel && (
                        <span className="text-[10px] text-slate-500 shrink-0">
                          {item.sublabel}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-3 py-2.5 text-[11px] text-slate-600">
              তালিকায় মিল পাওয়া যায়নি — আপনি চাইলে সরাসরি{' '}
              <span className="font-semibold text-slate-900">&ldquo;{value}&rdquo;</span> লিখে জমা দিতে পারবেন।
            </div>
          )}
          <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 text-[10px] text-slate-500">
            তালিকা থেকে নির্বাচন করুন অথবা না পেলে নিজে টাইপ করে লিখুন।
          </div>
        </div>
      )}
    </div>
  );
}

export function BdLocationSelector({
  value,
  onChange,
  requireCenterName = true,
  showAreaCode = false,
  compact = false,
  scopeLevel = 'center',
  enableDynamicCenterSuggestions = false,
  preloadedCenters,
}: BdLocationSelectorProps) {
  const divisions = getDivisionNames();
  const districts = value.division ? getDistrictsByDivision(value.division) : [];
  const upazilas =
    value.division && value.district
      ? getUpazilasByDistrict(value.division, value.district)
      : [];

  // Preserve pre-existing custom values if an imported or older record isn't in static list
  const districtOptions =
    value.district && !districts.includes(value.district)
      ? [value.district, ...districts]
      : districts;
  const upazilaOptions =
    value.upazila && !upazilas.includes(value.upazila)
      ? [value.upazila, ...upazilas]
      : upazilas;

  const [fetchedAllCenters, setFetchedAllCenters] = useState<PollingCenter[]>(() =>
    readCachedCenters()
  );
  const [loadingCenters, setLoadingCenters] = useState(false);

  // Fetch RTDB centers once when dynamic suggestions are active and preloadedCenters is absent
  useEffect(() => {
    if (!enableDynamicCenterSuggestions || preloadedCenters) {
      return;
    }

    let active = true;
    async function loadRtdbCentersOnce() {
      setLoadingCenters(true);
      try {
        const [centersSnap, votersSnap] = await Promise.all([
          get(ref(rtdb, 'settings/centers')),
          get(ref(rtdb, 'voters')),
        ]);
        if (!active) return;
        const parsedVoters = parseRtdbVotersSnapshot(
          votersSnap.exists() ? votersSnap.val() : null
        );
        const merged = buildCentersList(
          parsedVoters,
          centersSnap.exists() ? centersSnap.val() : null
        );
        setFetchedAllCenters(merged);
        writeCachedCenters(merged);
      } catch {
        // Keep cached centers or fallback gracefully to manual text inputs
      } finally {
        if (active) setLoadingCenters(false);
      }
    }

    loadRtdbCentersOnce();
    return () => {
      active = false;
    };
  }, [enableDynamicCenterSuggestions, preloadedCenters]);

  const upazilaCenters = useMemo(() => {
    if (!enableDynamicCenterSuggestions) return [];
    const div = normalizeGeoText(value.division);
    const dist = normalizeGeoText(value.district);
    const upz = normalizeGeoText(value.upazila);
    if (!div || !dist || !upz) return [];

    const source = preloadedCenters ?? fetchedAllCenters;
    return source.filter(
      (c) =>
        normalizeGeoText(c.division) === div &&
        normalizeGeoText(c.district) === dist &&
        normalizeGeoText(c.upazila) === upz
    );
  }, [
    enableDynamicCenterSuggestions,
    preloadedCenters,
    fetchedAllCenters,
    value.division,
    value.district,
    value.upazila,
  ]);

  // Dependent suggestion lists: Upazila -> Union -> Ward -> Voting Center
  const unionSuggestions = useMemo<SuggestionItem[]>(() => {
    if (!enableDynamicCenterSuggestions || upazilaCenters.length === 0) return [];
    const map = new Map<string, number>();
    upazilaCenters.forEach((c) => {
      const u = normalizeGeoText(c.union);
      if (!u) return;
      map.set(u, (map.get(u) ?? 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'bn'))
      .map(([u, count]) => ({
        value: u,
        sublabel: `${count}টি কেন্দ্র`,
      }));
  }, [enableDynamicCenterSuggestions, upazilaCenters]);

  const wardSuggestions = useMemo<SuggestionItem[]>(() => {
    if (!enableDynamicCenterSuggestions || upazilaCenters.length === 0) return [];
    const selectedUnion = normalizeGeoText(value.union);
    const scoped = selectedUnion
      ? upazilaCenters.filter((c) => normalizeGeoText(c.union) === selectedUnion)
      : upazilaCenters;

    const map = new Map<string, number>();
    scoped.forEach((c) => {
      const w = normalizeGeoText(c.ward);
      if (!w) return;
      map.set(w, (map.get(w) ?? 0) + 1);
    });

    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'bn', { numeric: true }))
      .map(([w, count]) => ({
        value: w,
        sublabel: `${count}টি কেন্দ্র`,
      }));
  }, [enableDynamicCenterSuggestions, upazilaCenters, value.union]);

  const centerSuggestions = useMemo<SuggestionItem[]>(() => {
    if (!enableDynamicCenterSuggestions || upazilaCenters.length === 0) return [];
    const selectedUnion = normalizeGeoText(value.union);
    const selectedWard = normalizeGeoText(value.ward);

    let scoped = upazilaCenters;
    if (selectedUnion) {
      scoped = scoped.filter((c) => normalizeGeoText(c.union) === selectedUnion);
    }
    if (selectedWard) {
      scoped = scoped.filter((c) => normalizeGeoText(c.ward) === selectedWard);
    }

    const seen = new Set<string>();
    const items: SuggestionItem[] = [];
    scoped
      .slice()
      .sort((a, b) =>
        (a.centerName || a.votingCenter || '').localeCompare(
          b.centerName || b.votingCenter || '',
          'bn'
        )
      )
      .forEach((c) => {
        const name = normalizeGeoText(c.centerName || c.votingCenter || '');
        if (!name || seen.has(name)) return;
        seen.add(name);
        items.push({
          value: name,
          sublabel: c.ward ? `ওয়ার্ড ${c.ward}` : c.union,
        });
      });
    return items;
  }, [enableDynamicCenterSuggestions, upazilaCenters, value.union, value.ward]);

  const inputClass = compact
    ? 'w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600'
    : 'w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600';

  const labelClass = 'block text-xs font-medium text-slate-700 mb-1.5';

  const allowDistrict = scopeLevel !== 'division';
  const allowUpazila = allowDistrict && scopeLevel !== 'district';
  const allowUnion = allowUpazila && scopeLevel !== 'upazila';
  const allowWard = allowUnion && scopeLevel !== 'union';
  const allowCenter = allowWard && scopeLevel !== 'ward';

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label className={labelClass}>বিভাগ *</label>
          <select
            required
            value={value.division}
            onChange={(e) =>
              onChange({
                ...value,
                division: e.target.value,
                district: '',
                upazila: '',
                ...(enableDynamicCenterSuggestions
                  ? { union: '', ward: '', centerName: '' }
                  : {}),
              })
            }
            className={inputClass}
          >
            <option value="">বিভাগ নির্বাচন করুন</option>
            {divisions.map((div) => (
              <option key={div} value={div}>
                {div}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass}>
            জেলা {allowDistrict ? '*' : '(সকল)'}
          </label>
          <select
            required={allowDistrict}
            disabled={!allowDistrict || !value.division}
            value={allowDistrict ? value.district : ''}
            onChange={(e) =>
              onChange({
                ...value,
                district: e.target.value,
                upazila: '',
                ...(enableDynamicCenterSuggestions
                  ? { union: '', ward: '', centerName: '' }
                  : {}),
              })
            }
            className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
          >
            <option value="">
              {!allowDistrict
                ? 'সকল জেলা (বিভাগ ভিত্তিক)'
                : value.division
                ? 'জেলা নির্বাচন করুন'
                : 'আগে বিভাগ নির্বাচন করুন'}
            </option>
            {districtOptions.map((dist) => (
              <option key={dist} value={dist}>
                {dist}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass}>
            উপজেলা / থানা {allowUpazila ? '*' : '(সকল)'}
          </label>
          <select
            required={allowUpazila}
            disabled={!allowUpazila || !value.district}
            value={allowUpazila ? value.upazila : ''}
            onChange={(e) =>
              onChange({
                ...value,
                upazila: e.target.value,
                ...(enableDynamicCenterSuggestions
                  ? { union: '', ward: '', centerName: '' }
                  : {}),
              })
            }
            className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-400`}
          >
            <option value="">
              {!allowUpazila
                ? 'সকল উপজেলা (জেলা ভিত্তিক)'
                : value.district
                ? 'উপজেলা নির্বাচন করুন'
                : 'আগে জেলা নির্বাচন করুন'}
            </option>
            {upazilaOptions.map((upz) => (
              <option key={upz} value={upz}>
                {upz}
              </option>
            ))}
          </select>
        </div>

        {enableDynamicCenterSuggestions ? (
          <>
            <HybridSuggestionInput
              label={`ইউনিয়ন / পৌরসভা ${allowUnion ? '*' : '(সকল)'}`}
              required={allowUnion}
              disabled={!allowUnion || !value.upazila}
              value={allowUnion ? value.union : ''}
              loading={loadingCenters}
              suggestions={unionSuggestions}
              placeholder={
                !allowUnion
                  ? 'সকল ইউনিয়ন অনুমোদিত'
                  : unionSuggestions.length > 0
                  ? 'তালিকা থেকে খুঁজুন বা নিজে লিখুন'
                  : 'ইউনিয়ন বা পৌরসভার নাম লিখুন'
              }
              emptyManualHint={
                value.upazila
                  ? 'এই উপজেলায় এখনো কেন্দ্র আপলোড হয়নি — নিজে হাতে লিখুন।'
                  : undefined
              }
              inputClass={inputClass}
              labelClass={labelClass}
              onChangeText={(nextUnion) =>
                onChange({
                  ...value,
                  union: nextUnion,
                })
              }
              onPickSuggestion={(item) => {
                const pickedUnion = normalizeGeoText(item.value);
                const validWards = new Set(
                  upazilaCenters
                    .filter((c) => normalizeGeoText(c.union) === pickedUnion)
                    .map((c) => normalizeGeoText(c.ward))
                );
                const keepWard = validWards.has(normalizeGeoText(value.ward))
                  ? value.ward
                  : '';
                const validCenters = new Set(
                  upazilaCenters
                    .filter(
                      (c) =>
                        normalizeGeoText(c.union) === pickedUnion &&
                        (!keepWard || normalizeGeoText(c.ward) === normalizeGeoText(keepWard))
                    )
                    .map((c) => normalizeGeoText(c.centerName || c.votingCenter || ''))
                );
                const keepCenter = validCenters.has(normalizeGeoText(value.centerName))
                  ? value.centerName
                  : '';

                onChange({
                  ...value,
                  union: pickedUnion,
                  ward: keepWard,
                  centerName: keepCenter,
                });
              }}
            />

            <HybridSuggestionInput
              label={`ওয়ার্ড নম্বর ${allowWard ? '*' : '(সকল)'}`}
              required={allowWard}
              disabled={!allowWard || !value.upazila}
              value={allowWard ? value.ward : ''}
              loading={loadingCenters}
              suggestions={wardSuggestions}
              placeholder={
                !allowWard
                  ? 'সকল ওয়ার্ড অনুমোদিত'
                  : wardSuggestions.length > 0
                  ? 'ওয়ার্ড বাছুন বা লিখুন (যেমন: ০৪)'
                  : 'যেমন: ০৪'
              }
              inputClass={inputClass}
              labelClass={labelClass}
              onChangeText={(nextWard) =>
                onChange({
                  ...value,
                  ward: nextWard,
                })
              }
              onPickSuggestion={(item) => {
                const pickedWard = normalizeGeoText(item.value);
                const matchingCenters = upazilaCenters.filter(
                  (c) =>
                    (!value.union ||
                      normalizeGeoText(c.union) === normalizeGeoText(value.union)) &&
                    normalizeGeoText(c.ward) === pickedWard
                );
                const validNames = new Set(
                  matchingCenters.map((c) =>
                    normalizeGeoText(c.centerName || c.votingCenter || '')
                  )
                );
                const keepCenter = validNames.has(normalizeGeoText(value.centerName))
                  ? value.centerName
                  : matchingCenters.length === 1
                  ? normalizeGeoText(
                      matchingCenters[0].centerName || matchingCenters[0].votingCenter || ''
                    )
                  : '';

                onChange({
                  ...value,
                  ward: pickedWard,
                  centerName: keepCenter,
                });
              }}
            />

            <HybridSuggestionInput
              label={`ভোট কেন্দ্র ${allowCenter ? (requireCenterName ? '*' : '(ঐচ্ছিক)') : '(সকল)'}`}
              required={allowCenter && requireCenterName}
              disabled={!allowCenter || !value.upazila}
              value={allowCenter ? value.centerName : ''}
              loading={loadingCenters}
              suggestions={centerSuggestions}
              placeholder={
                !allowCenter
                  ? 'সকল কেন্দ্র অনুমোদিত'
                  : centerSuggestions.length > 0
                  ? 'ভোট কেন্দ্র বাছুন বা নিজে লিখুন'
                  : 'ভোট কেন্দ্রের নাম লিখুন'
              }
              inputClass={inputClass}
              labelClass={labelClass}
              onChangeText={(nextCenter) =>
                onChange({
                  ...value,
                  centerName: nextCenter,
                })
              }
              onPickSuggestion={(item) => {
                const pickedCenter = normalizeGeoText(item.value);
                const matched = upazilaCenters.find(
                  (c) =>
                    normalizeGeoText(c.centerName || c.votingCenter || '') === pickedCenter &&
                    (!value.union ||
                      normalizeGeoText(c.union || '') === normalizeGeoText(value.union))
                );
                onChange({
                  ...value,
                  union: value.union ? value.union : matched ? normalizeGeoText(matched.union) : '',
                  ward: value.ward ? value.ward : matched ? normalizeGeoText(matched.ward) : '',
                  centerName: pickedCenter,
                });
              }}
            />
          </>
        ) : (
          <>
            <div>
              <label className={labelClass}>ইউনিয়ন / পৌরসভা *</label>
              <input
                type="text"
                required
                value={value.union}
                onChange={(e) => onChange({ ...value, union: e.target.value })}
                onBlur={() => {
                  const trimmed = normalizeGeoText(value.union);
                  if (trimmed !== value.union) onChange({ ...value, union: trimmed });
                }}
                placeholder="ইউনিয়ন বা পৌরসভার নাম লিখুন"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>ওয়ার্ড নম্বর *</label>
              <input
                type="text"
                required
                value={value.ward}
                onChange={(e) => onChange({ ...value, ward: e.target.value })}
                onBlur={() => {
                  const trimmed = normalizeGeoText(value.ward);
                  if (trimmed !== value.ward) onChange({ ...value, ward: trimmed });
                }}
                placeholder="যেমন: ০৪"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass}>
                ভোট কেন্দ্র {requireCenterName ? '*' : '(ঐচ্ছিক)'}
              </label>
              <input
                type="text"
                required={requireCenterName}
                value={value.centerName}
                onChange={(e) => onChange({ ...value, centerName: e.target.value })}
                onBlur={() => {
                  const trimmed = normalizeGeoText(value.centerName);
                  if (trimmed !== value.centerName) onChange({ ...value, centerName: trimmed });
                }}
                placeholder="ভোট কেন্দ্রের নাম লিখুন"
                className={inputClass}
              />
            </div>
          </>
        )}

        {showAreaCode && (
          <div>
            <label className={labelClass}>ভোটার এলাকা কোড (ঐচ্ছিক)</label>
            <input
              type="text"
              value={value.voterAreaCode ?? ''}
              onChange={(e) => onChange({ ...value, voterAreaCode: e.target.value })}
              placeholder="যেমন: ০৪৫৬"
              className={`${inputClass} font-mono`}
            />
          </div>
        )}
      </div>

      {enableDynamicCenterSuggestions && value.upazila && !loadingCenters && upazilaCenters.length > 0 && (
        <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5">
          এই উপজেলায় ডাটাবেসে {upazilaCenters.length}টি ভোটকেন্দ্র রয়েছে। তালিকা থেকে সহজেই বেছে নিতে পারেন, অথবা তালিকায় না থাকলে সরাসরি টাইপ করে লিখুন।
        </p>
      )}
    </div>
  );
}
