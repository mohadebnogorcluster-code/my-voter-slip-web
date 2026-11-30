import { Scissors, User as UserIcon } from 'lucide-react';
import type { SlipPrintConfig, VoterRecord } from '../types/schema';
import {
  formatGenderBangla,
  sanitizeSymbolName,
  toBanglaDigits,
} from '../utils/slipHelpers';

interface VoterSlipCardProps {
  voter: VoterRecord;
  config: SlipPrintConfig;
  compact?: boolean;
  monochrome?: boolean;
}

export function VoterSlipCard({
  voter,
  config,
  compact = true,
  monochrome = false,
}: VoterSlipCardProps) {
  const electionTitle = config.electionNameYear.trim() || 'ইউনিয়ন পরিষদ নির্বাচন - ২০২৬';
  const postTitle = config.postName.trim() || 'চেয়ারম্যান পদপ্রার্থী';
  const rawCandidate = config.candidateName.trim();
  const candidateTitle = rawCandidate
    ? rawCandidate.endsWith('এর')
      ? rawCandidate
      : `${rawCandidate} এর`
    : 'প্রার্থীর নাম';

  const cleanSymbolName = sanitizeSymbolName(config.symbolName);
  const symbolLabel = cleanSymbolName ? `${cleanSymbolName} প্রতীকে` : '';
  const footerText = config.footerNote.trim() || 'মূল্যবান ভোট ও দোয়া চাই';

  const serialText = voter.voterSerial?.trim() || voter.serialNo?.trim() || '—';
  const wardText = toBanglaDigits(voter.ward) || '—';
  const areaCodeText = voter.voterAreaCode ? toBanglaDigits(voter.voterAreaCode) : '—';
  const roomText = voter.roomNumber ? toBanglaDigits(voter.roomNumber) : '—';
  const buildingText = voter.buildingName?.trim() || '—';
  const genderText = formatGenderBangla(voter.gender);
  const centerDisplay = voter.votingCenter?.trim() || voter.centerName || '—';

  const printerParts: string[] = [];
  if (config.printerNameAddress?.trim()) {
    printerParts.push(`মুদ্রণে: ${config.printerNameAddress.trim()}`);
  }
  if (config.printQuantity?.trim()) {
    printerParts.push(`কপি: ${toBanglaDigits(config.printQuantity.trim())}`);
  }
  if (config.printDate?.trim()) {
    printerParts.push(`তারিখ: ${toBanglaDigits(config.printDate.trim())}`);
  }
  const printerLine = printerParts.join(' | ');

  // Strict EC 2026 Compliance: 8cm x 12cm (80mm x 120mm / 2:3 portrait ratio).
  // Uses explicit hex/rgba colors everywhere so html2canvas renders cleanly without oklch errors.
  return (
    <article
      className={`voter-slip-print-exact a4-slip-card relative w-full overflow-hidden flex flex-col justify-between rounded-[10px] ${
        compact ? 'text-[10px]' : 'text-[10.5px]'
      }`}
      style={{
        aspectRatio: '2 / 3',
        fontFamily: "'Hind Siliguri', sans-serif",
        background: monochrome
          ? '#ffffff'
          : 'linear-gradient(158deg, #f0fdf4 0%, #ffffff 48%, #fff1f2 100%)',
        color: '#000000',
        border: monochrome ? '2px solid #000000' : '3px solid #006A4E',
        boxShadow: monochrome ? 'none' : '0 4px 14px rgba(0, 106, 78, 0.12)',
      }}
    >
      {/* TOP SECTION: Voter Information */}
      <div className="flex flex-col">
        {/* Top Patriotic Accent Bar (Red-Green theme) */}
        {!monochrome && (
          <div
            className="h-[4px] w-full flex"
            aria-hidden="true"
          >
            <div className="h-full w-[65%]" style={{ backgroundColor: '#006A4E' }} />
            <div className="h-full w-[35%]" style={{ backgroundColor: '#F42A41' }} />
          </div>
        )}

        {/* Election Header Capsule */}
        <div className="px-2.5 pt-1.5">
          <div
            className="rounded-full px-2.5 py-[3px] text-center"
            style={
              monochrome
                ? {
                    backgroundColor: '#ffffff',
                    border: '1.5px solid #000000',
                  }
                : {
                    backgroundColor: '#006A4E',
                    border: '1px solid #004d38',
                  }
            }
          >
            <div
              className="leading-tight tracking-tight font-extrabold text-[1.22em] truncate"
              style={{ color: monochrome ? '#000000' : '#ffffff' }}
            >
              {electionTitle}
            </div>
          </div>
        </div>

        {/* Administrative Location & Center Information */}
        <div
          className="px-2.5 pt-1 pb-1 text-center text-[0.84em] leading-snug space-y-[1px]"
          style={{ color: '#000000' }}
        >
          <div className="truncate font-medium">
            {voter.division || '—'} · {voter.district || '—'} · {voter.upazila || '—'}
          </div>
          <div className="truncate font-semibold">
            ইউনিয়ন: {voter.union || '—'} | ওয়ার্ড নং: {wardText} | এলাকা কোড:{' '}
            <span className="font-extrabold tabular-nums">{areaCodeText}</span>
          </div>
          <div className="truncate font-extrabold text-[1.06em]">
            ভোট কেন্দ্র: {centerDisplay}
          </div>
        </div>

        {/* Voter Serial Capsule (Prominent) */}
        <div className="px-3 pb-1 flex items-center justify-center">
          <div
            className="rounded-full px-4 py-[2px] text-center min-w-[64%] flex items-center justify-center gap-2"
            style={
              monochrome
                ? {
                    backgroundColor: '#ffffff',
                    border: '1.8px solid #000000',
                  }
                : {
                    backgroundColor: '#F42A41',
                    border: '1.5px solid #006A4E',
                  }
            }
          >
            <span
              className="font-bold text-[0.94em] leading-none"
              style={{ color: monochrome ? '#000000' : '#ffffff' }}
            >
              ভোটার ক্রমিক নং:
            </span>
            <span
              className="font-extrabold text-[1.52em] leading-none tabular-nums"
              style={{ color: monochrome ? '#000000' : '#ffffff' }}
            >
              {serialText}
            </span>
          </div>
        </div>

        {/* Voter Details 2-Column Grid (13-digit Voter ID intentionally removed for clarity) */}
        <div className="px-2 pb-1 flex items-stretch gap-1.5">
          {/* Left Column (66%): Name, Father, Mother, Address */}
          <div
            className="w-[66%] rounded-[7px] overflow-hidden flex flex-col"
            style={
              monochrome
                ? {
                    backgroundColor: '#ffffff',
                    border: '1.5px solid #000000',
                  }
                : {
                    backgroundColor: '#ffffff',
                    border: '1.5px solid #006A4E',
                  }
            }
          >
            <div
              className="text-[0.8em] px-2 py-[1px] self-start rounded-br-[6px] font-bold"
              style={
                monochrome
                  ? {
                      backgroundColor: '#ffffff',
                      color: '#000000',
                      borderBottom: '1px solid #000000',
                      borderRight: '1px solid #000000',
                    }
                  : {
                      backgroundColor: '#006A4E',
                      color: '#ffffff',
                    }
              }
            >
              ভোটারের নাম
            </div>

            <div
              className="px-2 pt-[2px] pb-[2px] font-extrabold text-[1.34em] leading-tight truncate"
              style={{ color: '#000000' }}
            >
              {voter.name || '—'}
            </div>

            <div
              className="mx-1.5"
              style={{
                borderTop: monochrome ? '1px solid #000000' : '1px solid rgba(0, 106, 78, 0.28)',
              }}
            />

            <div
              className="px-2 py-1 space-y-[2px] text-[0.92em] leading-tight flex-1 flex flex-col justify-center"
              style={{ color: '#000000' }}
            >
              {config.showFatherMother && (
                <>
                  <div className="truncate">
                    <span className="font-bold">পিতা:</span>{' '}
                    <span className="font-semibold">{voter.fatherName || '—'}</span>
                  </div>
                  <div className="truncate">
                    <span className="font-bold">মাতা:</span>{' '}
                    <span className="font-semibold">{voter.motherName || '—'}</span>
                  </div>
                </>
              )}
              {config.showAddress && (
                <div className="truncate">
                  <span className="font-bold">ঠিকানা:</span>{' '}
                  <span className="font-medium">{voter.address || '—'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column (34%): Gender Badge, Building, Polling Room */}
          <div className="w-[34%] flex flex-col gap-1">
            <div
              className="rounded-full py-[2px] px-1.5 text-center leading-tight font-extrabold text-[0.92em]"
              style={
                monochrome
                  ? {
                      backgroundColor: '#ffffff',
                      border: '1.5px solid #000000',
                      color: '#000000',
                    }
                  : {
                      backgroundColor: '#006A4E',
                      color: '#ffffff',
                    }
              }
            >
              {genderText}
            </div>

            <div
              className="rounded-[6px] px-1 py-[2px] text-center flex-1 flex flex-col justify-center"
              style={
                monochrome
                  ? {
                      backgroundColor: '#ffffff',
                      border: '1.5px solid #000000',
                    }
                  : {
                      backgroundColor: '#f0fdf4',
                      border: '1.2px solid #006A4E',
                    }
              }
            >
              <div
                className="font-bold text-[0.76em] leading-none"
                style={{ color: monochrome ? '#000000' : '#006A4E' }}
              >
                ভবন
              </div>
              <div
                className="font-extrabold text-[0.88em] leading-tight mt-[2px] break-words line-clamp-2"
                style={{ color: '#000000' }}
              >
                {buildingText}
              </div>
            </div>

            <div
              className="rounded-[6px] px-1 py-[2px] text-center flex-1 flex flex-col justify-center"
              style={
                monochrome
                  ? {
                      backgroundColor: '#ffffff',
                      border: '1.5px solid #000000',
                    }
                  : {
                      backgroundColor: '#fff1f2',
                      border: '1.2px solid #F42A41',
                    }
              }
            >
              <div
                className="font-bold text-[0.76em] leading-none"
                style={{ color: monochrome ? '#000000' : '#F42A41' }}
              >
                কক্ষ নং
              </div>
              <div
                className="font-extrabold text-[1.46em] leading-none mt-[2px] tabular-nums"
                style={{ color: '#000000' }}
              >
                {roomText}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* HORIZONTAL SCISSOR CUT SEPARATOR */}
      <div className="relative px-2 py-[3px] flex items-center">
        <div
          className="w-full"
          style={{
            borderTop: monochrome ? '1.5px dashed #000000' : '1.5px dashed #F42A41',
          }}
        />
        <div
          className="absolute right-3.5 px-1 flex items-center"
          style={{
            backgroundColor: monochrome ? '#ffffff' : '#fef2f2',
            color: monochrome ? '#000000' : '#F42A41',
          }}
        >
          <Scissors className="w-3 h-3" />
        </div>
      </div>

      {/* BOTTOM SECTION: Candidate Campaign Information & Mandatory Printer's Line */}
      <div className="flex-1 flex flex-col justify-between px-2 pb-1.5 pt-[1px]">
        {/* Candidate Post & Name */}
        <div className="text-center">
          <div
            className="inline-block px-3 py-[1px] rounded-full text-[0.9em] font-bold leading-tight"
            style={
              monochrome
                ? {
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    border: '1.3px solid #000000',
                  }
                : {
                    backgroundColor: '#006A4E',
                    color: '#ffffff',
                  }
            }
          >
            {postTitle}
          </div>
          <div
            className="font-extrabold text-[1.24em] leading-tight mt-[2px] truncate"
            style={{ color: '#000000' }}
          >
            {candidateTitle}
          </div>
        </div>

        {/* Candidate Photo + Election Symbol 2-Column Row */}
        <div className="grid grid-cols-2 gap-2 items-center my-auto py-[2px]">
          {/* Left: Candidate Photo */}
          <div className="flex justify-center">
            <div
              className="rounded-[7px] overflow-hidden flex items-center justify-center w-[58px] h-[70px]"
              style={
                monochrome
                  ? {
                      backgroundColor: '#ffffff',
                      border: '1.5px solid #000000',
                    }
                  : {
                      backgroundColor: '#ffffff',
                      border: '2px solid #006A4E',
                    }
              }
            >
              {config.candidatePhotoUrl ? (
                <img
                  src={config.candidatePhotoUrl}
                  alt={rawCandidate || 'প্রার্থীর ছবি'}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  style={
                    monochrome
                      ? { filter: 'grayscale(100%) contrast(120%)' }
                      : undefined
                  }
                />
              ) : (
                <div
                  className="w-full h-full flex flex-col items-center justify-center"
                  style={{
                    backgroundColor: monochrome ? '#ffffff' : '#f8fafc',
                    color: monochrome ? '#334155' : '#94a3b8',
                  }}
                >
                  <UserIcon className="w-6 h-6" />
                  <span className="text-[7.5px] mt-0.5 font-semibold">প্রার্থীর ছবি</span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Election Symbol & Conditional Label (Never renders nill/null) */}
          <div className="flex flex-col items-center justify-center text-center">
            {symbolLabel && (
              <div
                className="text-[0.94em] font-extrabold leading-tight mb-[2px] truncate max-w-full"
                style={{ color: monochrome ? '#000000' : '#006A4E' }}
              >
                {symbolLabel}
              </div>
            )}

            <div className="relative flex flex-col items-center">
              <div
                className="rounded-full p-[2px] flex items-center justify-center w-[60px] h-[60px]"
                style={
                  monochrome
                    ? {
                        backgroundColor: '#ffffff',
                        border: '1.8px solid #000000',
                      }
                    : {
                        backgroundColor: '#ffffff',
                        border: '2px solid #F42A41',
                      }
                }
              >
                <div
                  className="w-full h-full rounded-full overflow-hidden flex items-center justify-center p-1"
                  style={{
                    backgroundColor: '#ffffff',
                    border: monochrome ? '1.2px solid #000000' : '1.5px solid #006A4E',
                  }}
                >
                  {config.symbolPhotoUrl ? (
                    <img
                      src={config.symbolPhotoUrl}
                      alt={cleanSymbolName || 'নির্বাচনী প্রতীক'}
                      crossOrigin="anonymous"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                      style={
                        monochrome
                          ? { filter: 'grayscale(100%) contrast(120%)' }
                          : undefined
                      }
                    />
                  ) : (
                    <svg
                      viewBox="0 0 64 64"
                      className="w-4/5 h-4/5"
                      style={{ color: monochrome ? '#000000' : '#006A4E' }}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M46 10L54 18L26 46L14 50L18 38L46 10Z" />
                      <path d="M39 17L47 25" />
                      <path d="M14 50L25 39" />
                      <circle cx="29" cy="35" r="2.2" fill="currentColor" />
                    </svg>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Vote Appeal Banner + Mandatory Printer's Line */}
        <div className="space-y-[2px]">
          <div
            className="rounded-full py-[2px] px-2.5 text-center text-[0.92em] leading-tight flex items-center justify-center gap-1.5 font-extrabold"
            style={
              monochrome
                ? {
                    backgroundColor: '#ffffff',
                    border: '1.8px solid #000000',
                    color: '#000000',
                  }
                : {
                    backgroundColor: '#F42A41',
                    color: '#ffffff',
                  }
            }
          >
            <span aria-hidden="true">★</span>
            <span className="truncate">{footerText}</span>
            <span aria-hidden="true">★</span>
          </div>

          {printerLine && (
            <div
              className="text-center text-[0.74em] leading-tight pt-[2px] px-1 truncate font-semibold"
              style={{
                color: monochrome ? '#000000' : '#1e293b',
                borderTop: monochrome
                  ? '1px dotted #000000'
                  : '1px dotted rgba(0, 106, 78, 0.35)',
              }}
            >
              {printerLine}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
