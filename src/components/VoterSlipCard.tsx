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
    printerParts.push(`সংখ্যা: ${toBanglaDigits(config.printQuantity.trim())}`);
  }
  if (config.printDate?.trim()) {
    printerParts.push(`তারিখ: ${toBanglaDigits(config.printDate.trim())}`);
  }
  const printerLine = printerParts.join(' | ');

  // Strict EC 2026 80mm x 120mm (8cm x 12cm / 2:3 ratio) card
  // Explicit 50%/50% equal split (.voter-half & .candidate-half) with no overflow:hidden on text containers.
  // Pure hex/rgba colors throughout so html2canvas exports cleanly without Tailwind oklch errors.
  return (
    <article
      className="slip-card voter-slip-print-exact a4-slip-card relative w-full h-full rounded-[8px] box-border"
      style={{
        aspectRatio: '2 / 3',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "'Hind Siliguri', sans-serif",
        background: monochrome
          ? '#ffffff'
          : 'linear-gradient(180deg, #dcfce7 0%, #ffffff 50%, #bbf7d0 100%)',
        color: '#000000',
        border: monochrome ? '1.8px solid #000000' : '1.5px solid #065f46',
        boxShadow: monochrome ? 'none' : '0 4px 14px rgba(6, 95, 70, 0.14)',
      }}
    >
      {/* TOP HALF (50%): Voter Information */}
      <div
        className="voter-half"
        style={{
          flex: '1 1 0%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '2px',
          padding: '6px 7px 4px 7px',
        }}
      >
        {/* Election Header Banner */}
        <div
          style={{
            borderRadius: '9999px',
            padding: '2px 8px',
            textAlign: 'center',
            backgroundColor: monochrome ? '#ffffff' : '#065f46',
            border: monochrome ? '1.4px solid #000000' : '1px solid #047857',
          }}
        >
          <div
            style={{
              fontSize: '8.8pt',
              fontWeight: 800,
              color: monochrome ? '#000000' : '#fef08a',
            }}
          >
            {electionTitle}
          </div>
        </div>

        {/* Administrative Area & Center Summary */}
        <div
          style={{
            textAlign: 'center',
            fontSize: '6.6pt',
            color: '#000000',
            display: 'flex',
            flexDirection: 'column',
            gap: '1px',
          }}
        >
          <div style={{ fontWeight: 500 }}>
            {voter.division || '—'} · {voter.district || '—'} · {voter.upazila || '—'}
          </div>
          <div style={{ fontWeight: 600 }}>
            ইউনিয়ন: {voter.union || '—'} | ওয়ার্ড নং: {wardText} | এলাকা কোড:{' '}
            <span className="tabular-nums" style={{ fontWeight: 800 }}>
              {areaCodeText}
            </span>
          </div>
          <div
            style={{
              fontSize: '7.2pt',
              fontWeight: 800,
              color: monochrome ? '#000000' : '#065f46',
            }}
          >
            ভোট কেন্দ্র: {centerDisplay}
          </div>
        </div>

        {/* Voter Serial No. Badge */}
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <div
            style={{
              borderRadius: '9999px',
              padding: '1px 12px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              backgroundColor: monochrome ? '#ffffff' : '#047857',
              border: monochrome ? '1.5px solid #000000' : '1px solid #065f46',
            }}
          >
            <span
              style={{
                fontSize: '7.5pt',
                fontWeight: 700,
                color: monochrome ? '#000000' : '#ffffff',
              }}
            >
              ভোটার ক্রমিক নং:
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: '9.5pt',
                fontWeight: 800,
                color: monochrome ? '#000000' : '#fef08a',
              }}
            >
              {serialText}
            </span>
          </div>
        </div>

        {/* Voter Details 2-Column Row (13-digit Voter ID omitted for clarity) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'stretch',
            gap: '5px',
          }}
        >
          {/* Left Box (66%): Voter Name, Father, Mother, Address */}
          <div
            style={{
              width: '66%',
              borderRadius: '6px',
              backgroundColor: '#ffffff',
              border: monochrome ? '1.3px solid #000000' : '1px solid #10b981',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              paddingBottom: '3px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              <span
                style={{
                  fontSize: '6.5pt',
                  fontWeight: 700,
                  padding: '1px 7px',
                  borderTopLeftRadius: '5px',
                  borderBottomRightRadius: '6px',
                  backgroundColor: monochrome ? '#ffffff' : '#065f46',
                  color: monochrome ? '#000000' : '#ffffff',
                  borderBottom: monochrome ? '1px solid #000000' : 'none',
                  borderRight: monochrome ? '1px solid #000000' : 'none',
                }}
              >
                ভোটারের নাম
              </span>
            </div>

            <div
              style={{
                padding: '1px 6px',
                fontSize: '9.5pt',
                fontWeight: 800,
                color: '#000000',
              }}
            >
              {voter.name || '—'}
            </div>

            <div
              style={{
                margin: '1px 6px',
                borderTop: monochrome
                  ? '1px solid #000000'
                  : '1px solid rgba(16, 185, 129, 0.35)',
              }}
            />

            <div
              style={{
                padding: '1px 6px',
                fontSize: '7.1pt',
                color: '#000000',
                display: 'flex',
                flexDirection: 'column',
                gap: '1px',
              }}
            >
              {config.showFatherMother && (
                <>
                  <div>
                    <span style={{ fontWeight: 700 }}>পিতা:</span>{' '}
                    <span style={{ fontWeight: 600 }}>{voter.fatherName || '—'}</span>
                  </div>
                  <div>
                    <span style={{ fontWeight: 700 }}>মাতা:</span>{' '}
                    <span style={{ fontWeight: 600 }}>{voter.motherName || '—'}</span>
                  </div>
                </>
              )}
              {config.showAddress && (
                <div>
                  <span style={{ fontWeight: 700 }}>ঠিকানা:</span>{' '}
                  <span style={{ fontWeight: 500 }}>{voter.address || '—'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column (34%): Gender, Building Name, Room No. */}
          <div
            style={{
              width: '34%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '3px',
            }}
          >
            <div
              style={{
                borderRadius: '9999px',
                padding: '1px 5px',
                textAlign: 'center',
                fontSize: '7.2pt',
                fontWeight: 800,
                backgroundColor: monochrome ? '#ffffff' : '#047857',
                color: monochrome ? '#000000' : '#ffffff',
                border: monochrome ? '1.3px solid #000000' : '1px solid #065f46',
              }}
            >
              {genderText}
            </div>

            <div
              style={{
                flex: 1,
                borderRadius: '6px',
                padding: '2px 4px',
                textAlign: 'center',
                backgroundColor: '#ffffff',
                border: monochrome ? '1.3px solid #000000' : '1px solid #10b981',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  fontSize: '6.5pt',
                  fontWeight: 700,
                  color: monochrome ? '#000000' : '#047857',
                }}
              >
                ভবন
              </div>
              <div
                style={{
                  fontSize: '7pt',
                  fontWeight: 800,
                  color: '#000000',
                  wordBreak: 'break-word',
                }}
              >
                {buildingText}
              </div>
            </div>

            <div
              style={{
                flex: 1,
                borderRadius: '6px',
                padding: '2px 4px',
                textAlign: 'center',
                backgroundColor: '#ffffff',
                border: monochrome ? '1.3px solid #000000' : '1px solid #10b981',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  fontSize: '6.5pt',
                  fontWeight: 700,
                  color: monochrome ? '#000000' : '#047857',
                }}
              >
                কক্ষ নং
              </div>
              <div
                className="tabular-nums"
                style={{
                  fontSize: '9.5pt',
                  fontWeight: 800,
                  color: monochrome ? '#000000' : '#065f46',
                }}
              >
                {roomText}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* CENTER SCISSOR CUT LINE (50% Midpoint) */}
      <div
        className="cut-divider"
        style={{
          position: 'relative',
          padding: '2px 7px',
          display: 'flex',
          alignItems: 'center',
          flex: '0 0 auto',
        }}
      >
        <div
          style={{
            width: '100%',
            borderTop: monochrome ? '1.5px dashed #000000' : '1.5px dashed #047857',
          }}
        />
        <div
          style={{
            position: 'absolute',
            right: '12px',
            padding: '0 4px',
            borderRadius: '9999px',
            backgroundColor: '#ffffff',
            color: monochrome ? '#000000' : '#065f46',
            display: 'flex',
            alignItems: 'center',
          }}
        >
          <Scissors className="w-3 h-3" />
        </div>
      </div>

      {/* BOTTOM HALF (50%): Candidate Information & Mandatory Printer's Line */}
      <div
        className="candidate-half"
        style={{
          flex: '1 1 0%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '2px',
          padding: '4px 7px 6px 7px',
        }}
      >
        {/* Candidate Post & Name */}
        <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div>
            <span
              style={{
                display: 'inline-block',
                borderRadius: '9999px',
                padding: '1px 10px',
                fontSize: '7.5pt',
                fontWeight: 700,
                backgroundColor: monochrome ? '#ffffff' : '#065f46',
                color: monochrome ? '#000000' : '#fef08a',
                border: monochrome ? '1.2px solid #000000' : '1px solid #047857',
              }}
            >
              {postTitle}
            </span>
          </div>
          <div
            style={{
              fontSize: '9.5pt',
              fontWeight: 800,
              color: '#000000',
            }}
          >
            {candidateTitle}
          </div>
        </div>

        {/* Candidate Photo & Symbol 2-Column Box */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '6px',
            alignItems: 'center',
          }}
        >
          {/* Left: Candidate Photo */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div
              style={{
                width: '54px',
                height: '64px',
                borderRadius: '6px',
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#ffffff',
                border: monochrome ? '1.4px solid #000000' : '1.2px solid #10b981',
              }}
            >
              {config.candidatePhotoUrl ? (
                <img
                  src={config.candidatePhotoUrl}
                  alt={rawCandidate || 'প্রার্থীর ছবি'}
                  crossOrigin="anonymous"
                  referrerPolicy="no-referrer"
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    filter: monochrome ? 'grayscale(100%) contrast(120%)' : undefined,
                  }}
                />
              ) : (
                <div
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: monochrome ? '#ffffff' : '#f0fdf4',
                    color: monochrome ? '#334155' : '#047857',
                  }}
                >
                  <UserIcon className="w-5 h-5" />
                  <span style={{ fontSize: '6.5pt', fontWeight: 600 }}>প্রার্থীর ছবি</span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Election Symbol & Conditional Label (Never shows nill/null) */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              gap: '2px',
            }}
          >
            {symbolLabel && (
              <div
                style={{
                  fontSize: '7.5pt',
                  fontWeight: 800,
                  color: monochrome ? '#000000' : '#065f46',
                }}
              >
                {symbolLabel}
              </div>
            )}

            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '9999px',
                padding: '3px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#ffffff',
                border: monochrome ? '1.6px solid #000000' : '1.5px solid #047857',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: '9999px',
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '3px',
                  backgroundColor: '#ffffff',
                  border: monochrome ? '1px solid #000000' : '1px solid #10b981',
                }}
              >
                {config.symbolPhotoUrl ? (
                  <img
                    src={config.symbolPhotoUrl}
                    alt={cleanSymbolName || 'নির্বাচনী প্রতীক'}
                    crossOrigin="anonymous"
                    referrerPolicy="no-referrer"
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'contain',
                      filter: monochrome ? 'grayscale(100%) contrast(120%)' : undefined,
                    }}
                  />
                ) : (
                  <svg
                    viewBox="0 0 64 64"
                    style={{
                      width: '80%',
                      height: '80%',
                      color: monochrome ? '#000000' : '#065f46',
                    }}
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

        {/* Vote Appeal Banner + Mandatory Printer's Line */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <div
            style={{
              borderRadius: '9999px',
              padding: '2px 8px',
              textAlign: 'center',
              fontSize: '7.8pt',
              fontWeight: 800,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              backgroundColor: monochrome ? '#ffffff' : '#065f46',
              color: monochrome ? '#000000' : '#fef08a',
              border: monochrome ? '1.5px solid #000000' : '1px solid #047857',
            }}
          >
            <span aria-hidden="true">★</span>
            <span>{footerText}</span>
            <span aria-hidden="true">★</span>
          </div>

          {printerLine && (
            <div
              style={{
                textAlign: 'center',
                fontSize: '6.5pt',
                fontWeight: 600,
                padding: '2px 4px 0 4px',
                color: monochrome ? '#000000' : '#065f46',
                borderTop: monochrome
                  ? '1px dotted #000000'
                  : '1px dotted rgba(6, 95, 70, 0.45)',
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
