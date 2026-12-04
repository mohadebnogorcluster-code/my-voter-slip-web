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

const BENGALI_TEXT_STYLE = {
  letterSpacing: '0px',
  wordSpacing: 'normal',
  fontFeatureSettings: '"kern" 1, "liga" 1',
  lineHeight: 1.4,
} as const;

function splitCornerBadgeLines(text: string): [string, string | null] {
  const cleaned = text.trim();
  if (!cleaned) return ['', null];
  if (cleaned.includes(',')) {
    const [first, ...rest] = cleaned.split(',');
    const second = rest.join(',').trim();
    return [first.trim(), second || null];
  }
  const words = cleaned.split(/\s+/);
  if (words.length >= 4) {
    const mid = Math.ceil(words.length / 2);
    return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
  }
  return [cleaned, null];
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
    ? rawCandidate.endsWith('কে')
      ? rawCandidate
      : `${rawCandidate} কে`
    : 'প্রার্থীর নাম';

  const cleanSymbolName = sanitizeSymbolName(config.symbolName);
  const symbolLabel = cleanSymbolName ? `${cleanSymbolName} প্রতীকে` : '';
  const footerText = config.footerNote?.trim() || 'মূল্যবান ভোট ও দোয়া চাই';

  const topBadgeRaw = (config.topBadgeText ?? 'স্মার্ট ভোট, স্মার্ট বাংলাদেশ').trim();
  const [topBadgeLine1, topBadgeLine2] = splitCornerBadgeLines(topBadgeRaw);
  const redRibbonText = (config.redRibbonText ?? 'আপনার মূল্যবান ভোট দিন').trim();
  const campaignSlogan = (
    config.campaignSlogan ?? 'উন্নয়নের ধারাবাহিকতায় পাশে থাকুন'
  ).trim();
  const bottomBadgeText = (config.bottomBadgeText ?? 'ভোট দিন, দেশ গড়ুন').trim();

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

  // ---------------------------------------------------------------------------
  // 1. MONOCHROME (8-per-page A4 Landscape B&W Print & PDF, Tiro Bangla ~70mm)
  // ---------------------------------------------------------------------------
  if (monochrome) {
    const printTextStyle = {
      ...BENGALI_TEXT_STYLE,
      fontFamily: "'Tiro Bangla', 'Hind Siliguri', serif",
      lineHeight: 1.25,
    } as const;

    return (
      <article
        className="slip-card voter-slip-print-exact a4-slip-card relative w-full h-full rounded-[8px] box-border"
        style={{
          width: '100%',
          height: '100%',
          aspectRatio: 'auto',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          ...printTextStyle,
          background: '#ffffff',
          color: '#000000',
          border: '1.6px solid #000000',
          borderRadius: '8px',
          boxShadow: 'none',
        }}
      >
        {/* TOP HALF (50%): Voter Information */}
        <div
          className="voter-half px-2"
          style={{
            flex: '1 1 0%',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '2px',
            paddingTop: '4px',
            paddingBottom: '3px',
            paddingLeft: '8px',
            paddingRight: '8px',
          }}
        >
          {/* Election Header Banner */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div
              className="slip-header"
              style={{
                width: '100%',
                borderRadius: '9999px',
                padding: '1px 10px 4px 10px',
                textAlign: 'center',
                backgroundColor: '#ffffff',
                border: '1.3px solid #000000',
                lineHeight: 1.25,
                boxSizing: 'border-box',
              }}
            >
              <span
                style={{
                  fontSize: '10.5px',
                  fontWeight: 700,
                  color: '#000000',
                  ...printTextStyle,
                }}
              >
                {electionTitle}
              </span>
            </div>
          </div>

          {/* Administrative Area & Center Summary */}
          <div
            style={{
              textAlign: 'center',
              fontSize: '9.5px',
              color: '#000000',
              display: 'flex',
              flexDirection: 'column',
              gap: '1px',
              ...printTextStyle,
            }}
          >
            <div style={{ fontWeight: 400 }}>
              {voter.division || '—'} · {voter.district || '—'} · {voter.upazila || '—'}
            </div>
            <div style={{ fontSize: '9px', fontWeight: 500, lineHeight: 1.25 }}>
              ইউনিয়ন: {voter.union || '—'} | ওয়ার্ডঃ- {wardText} | ভোটার এলাকা কোডঃ-{' '}
              <span className="tabular-nums" style={{ fontWeight: 700 }}>
                {areaCodeText}
              </span>
            </div>
            <div
              style={{
                fontSize: '10px',
                fontWeight: 700,
                color: '#000000',
                ...printTextStyle,
              }}
            >
              ভোট কেন্দ্র: {centerDisplay}
            </div>
          </div>

          {/* Voter Serial No. Badge */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div
              className="serial-badge"
              style={{
                borderRadius: '9999px',
                padding: '1px 12px 4px 12px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
                backgroundColor: '#ffffff',
                border: '1.4px solid #000000',
                lineHeight: 1.25,
                boxSizing: 'border-box',
              }}
            >
              <span
                style={{
                  fontSize: '9.5px',
                  fontWeight: 700,
                  color: '#000000',
                  ...printTextStyle,
                }}
              >
                ভোটার ক্রমিক নং:
              </span>
              <span
                className="tabular-nums"
                style={{
                  fontSize: '11.5px',
                  fontWeight: 700,
                  color: '#000000',
                  ...printTextStyle,
                }}
              >
                {serialText}
              </span>
            </div>
          </div>

          {/* Voter Details 2-Column Row (13-digit Voter ID omitted) */}
          <div
            style={{
              display: 'flex',
              alignItems: 'stretch',
              gap: '5px',
            }}
          >
            <div
              style={{
                width: '67%',
                borderRadius: '6px',
                backgroundColor: '#ffffff',
                border: '1.2px solid #000000',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                paddingBottom: '4px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start' }}>
                <span
                  className="voter-label-tab"
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 700,
                    padding: '1px 8px 4px 8px',
                    borderTopLeftRadius: '5px',
                    borderBottomRightRadius: '6px',
                    backgroundColor: '#ffffff',
                    color: '#000000',
                    borderBottom: '1px solid #000000',
                    borderRight: '1px solid #000000',
                    ...printTextStyle,
                    boxSizing: 'border-box',
                  }}
                >
                  ভোটারের নাম
                </span>
              </div>

              <div
                style={{
                  padding: '1px 5px',
                  fontSize: '12px',
                  fontWeight: 700,
                  color: '#000000',
                  ...printTextStyle,
                }}
              >
                {voter.name || '—'}
              </div>

              <div
                style={{
                  margin: '1px 5px',
                  borderTop: '1px solid #000000',
                }}
              />

              <div
                style={{
                  padding: '1px 5px',
                  fontSize: '9.5px',
                  color: '#000000',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '1px',
                  ...printTextStyle,
                }}
              >
                {config.showFatherMother && (
                  <>
                    <div>
                      <span style={{ fontWeight: 700 }}>পিতা:</span>{' '}
                      <span style={{ fontWeight: 400 }}>{voter.fatherName || '—'}</span>
                    </div>
                    <div>
                      <span style={{ fontWeight: 700 }}>মাতা:</span>{' '}
                      <span style={{ fontWeight: 400 }}>{voter.motherName || '—'}</span>
                    </div>
                  </>
                )}
                {config.showAddress && (
                  <div>
                    <span style={{ fontWeight: 700 }}>ঠিকানা:</span>{' '}
                    <span style={{ fontWeight: 400 }}>{voter.address || '—'}</span>
                  </div>
                )}
              </div>
            </div>

            <div
              style={{
                width: '33%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '2px',
              }}
            >
              <div
                className="gender-badge"
                style={{
                  borderRadius: '9999px',
                  padding: '1px 8px 4px 8px',
                  textAlign: 'center',
                  fontSize: '9.5px',
                  fontWeight: 700,
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  border: '1.2px solid #000000',
                  ...printTextStyle,
                  boxSizing: 'border-box',
                }}
              >
                {genderText}
              </div>

              <div
                style={{
                  flex: 1,
                  borderRadius: '6px',
                  padding: '1px 3px 3px 3px',
                  textAlign: 'center',
                  backgroundColor: '#ffffff',
                  border: '1.2px solid #000000',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                }}
              >
                <div
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 700,
                    color: '#000000',
                    ...printTextStyle,
                  }}
                >
                  ভবন
                </div>
                <div
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 700,
                    color: '#000000',
                    wordBreak: 'break-word',
                    ...printTextStyle,
                  }}
                >
                  {buildingText}
                </div>
              </div>

              <div
                style={{
                  flex: 1,
                  borderRadius: '6px',
                  padding: '1px 3px 3px 3px',
                  textAlign: 'center',
                  backgroundColor: '#ffffff',
                  border: '1.2px solid #000000',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                }}
              >
                <div
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 700,
                    color: '#000000',
                    ...printTextStyle,
                  }}
                >
                  কক্ষ নং
                </div>
                <div
                  className="tabular-nums"
                  style={{
                    fontSize: '11.5px',
                    fontWeight: 700,
                    color: '#000000',
                    ...printTextStyle,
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
              borderTop: '1.5px dashed #000000',
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: '12px',
              padding: '0 4px',
              borderRadius: '9999px',
              backgroundColor: '#ffffff',
              color: '#000000',
              display: 'flex',
              alignItems: 'center',
            }}
          >
            <Scissors className="w-3 h-3" />
          </div>
        </div>

        {/* BOTTOM HALF (50%): Candidate Information & Mandatory Printer's Line */}
        <div
          className="candidate-half px-2"
          style={{
            flex: '1 1 0%',
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: '2px',
            paddingTop: '3px',
            paddingBottom: '4px',
            paddingLeft: '8px',
            paddingRight: '8px',
          }}
        >
          <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <div>
              <span
                className="cand-post-pill"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '9999px',
                  padding: '1px 12px 4px 12px',
                  fontSize: '10px',
                  fontWeight: 700,
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  border: '1.2px solid #000000',
                  ...printTextStyle,
                  boxSizing: 'border-box',
                }}
              >
                {postTitle}
              </span>
            </div>
            <div
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: '#000000',
                ...printTextStyle,
              }}
            >
              {candidateTitle}
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '5px',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <div
                style={{
                  width: '46px',
                  height: '52px',
                  borderRadius: '6px',
                  overflow: 'hidden',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#ffffff',
                  border: '1.3px solid #000000',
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
                      filter: 'grayscale(100%) contrast(120%)',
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
                      backgroundColor: '#ffffff',
                      color: '#334155',
                    }}
                  >
                    <UserIcon className="w-4 h-4" />
                    <span style={{ fontSize: '9px', fontWeight: 600, ...printTextStyle }}>
                      প্রার্থীর ছবি
                    </span>
                  </div>
                )}
              </div>
            </div>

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
                    fontSize: '10px',
                    fontWeight: 700,
                    color: '#000000',
                    ...printTextStyle,
                  }}
                >
                  {symbolLabel}
                </div>
              )}

              <div
                style={{
                  width: '46px',
                  height: '46px',
                  borderRadius: '9999px',
                  padding: '2px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#ffffff',
                  border: '1.5px solid #000000',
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
                    padding: '2px',
                    backgroundColor: '#ffffff',
                    border: '1px solid #000000',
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
                        filter: 'grayscale(100%) contrast(120%)',
                      }}
                    />
                  ) : (
                    <svg
                      viewBox="0 0 64 64"
                      style={{
                        width: '80%',
                        height: '80%',
                        color: '#000000',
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

          <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <div
                className="vote-appeal-footer"
                style={{
                  width: '100%',
                  borderRadius: '9999px',
                  padding: '1px 12px 4px 12px',
                  textAlign: 'center',
                  fontSize: '10px',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '4px',
                  backgroundColor: '#ffffff',
                  color: '#000000',
                  border: '1.4px solid #000000',
                  ...printTextStyle,
                  boxSizing: 'border-box',
                }}
              >
                <span aria-hidden="true">★</span>
                <span>{footerText}</span>
                <span aria-hidden="true">★</span>
              </div>
            </div>

            {printerLine && (
              <div
                style={{
                  textAlign: 'center',
                  fontSize: '9.5px',
                  fontWeight: 500,
                  padding: '1px 2px 1px 2px',
                  color: '#000000',
                  borderTop: '1px dotted #000000',
                  ...printTextStyle,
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

  // ---------------------------------------------------------------------------
  // 2. COLORFUL CAMPAIGN SHARE CARD (8cm x 12cm / 320px x 480px Red-Green Design)
  //    Pure hex/rgba colors + inline SVG accents for razor-sharp html2canvas PNG
  // ---------------------------------------------------------------------------
  return (
    <article
      className="slip-card voter-slip-print-exact a4-slip-card relative w-full h-full rounded-[10px] box-border"
      style={{
        width: '100%',
        height: '100%',
        aspectRatio: '2 / 3',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
        overflow: 'hidden',
        fontFamily: "'Hind Siliguri', sans-serif",
        ...BENGALI_TEXT_STYLE,
        background:
          'linear-gradient(180deg, #dcfce7 0%, #f0fdf4 26%, #ffffff 50%, #f0fdf4 74%, #bbf7d0 100%)',
        color: '#0f172a',
        border: '2px solid #047857',
        borderRadius: '10px',
        boxShadow: '0 6px 20px rgba(6, 95, 70, 0.18)',
      }}
    >
      {/* Decorative Lush Green Foliage & Soft Bokeh Accents (SVG Background Layer) */}
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 320 480"
        preserveAspectRatio="none"
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      >
        <defs>
          <radialGradient id="bokehGold" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fde047" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#fde047" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="bokehEmerald" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Top corner lush foliage leaves */}
        <path
          d="M0 0 C28 6, 46 20, 48 42 C24 38, 8 24, 0 0 Z"
          fill="#10b981"
          fillOpacity="0.18"
        />
        <path
          d="M0 16 C20 22, 32 38, 28 56 C12 46, 2 34, 0 16 Z"
          fill="#047857"
          fillOpacity="0.14"
        />
        <path
          d="M320 0 C292 6, 274 20, 272 42 C296 38, 312 24, 320 0 Z"
          fill="#10b981"
          fillOpacity="0.18"
        />
        <path
          d="M320 18 C300 24, 288 38, 292 56 C308 46, 318 34, 320 18 Z"
          fill="#047857"
          fillOpacity="0.14"
        />
        {/* Soft ambient bokeh circles */}
        <circle cx="48" cy="36" r="24" fill="url(#bokehGold)" />
        <circle cx="276" cy="48" r="26" fill="url(#bokehEmerald)" />
        <circle cx="28" cy="284" r="28" fill="url(#bokehEmerald)" />
        <circle cx="292" cy="312" r="26" fill="url(#bokehGold)" />
      </svg>

      {/* TOP HALF (50%): Voter Information */}
      <div
        className="voter-half"
        style={{
          position: 'relative',
          zIndex: 1,
          flex: '1 1 0%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '3px',
          padding: '6px 7px 4px 7px',
        }}
      >
        {/* Top Header Row: Ballot Box Icon + Emerald Gold Pill + Tilted Smart Vote Badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '4px',
          }}
        >
          {/* Top-Left Ballot Box Tick Icon */}
          <div
            style={{
              width: '26px',
              height: '26px',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <svg viewBox="0 0 36 36" width="25" height="25" aria-hidden="true">
              <rect
                x="5"
                y="14"
                width="26"
                height="18"
                rx="3"
                fill="#065f46"
                stroke="#fde047"
                strokeWidth="1.5"
              />
              <rect x="9" y="16.5" width="18" height="2.6" rx="1.2" fill="#022c22" />
              <path
                d="M12 4 L24 4 L24 17 L12 17 Z"
                fill="#ffffff"
                stroke="#047857"
                strokeWidth="1.2"
              />
              <path
                d="M14.5 10.5 L17 13 L22 7.5"
                fill="none"
                stroke="#dc2626"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          {/* Center Emerald Pill Header */}
          <div
            style={{
              flex: '1 1 auto',
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <div
              className="slip-header"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1px 14px 5px 14px',
                borderRadius: '9999px',
                background: 'linear-gradient(180deg, #047857 0%, #065f46 100%)',
                border: '1.4px solid #fde047',
                boxShadow: '0 2px 6px rgba(6, 95, 70, 0.25)',
                textAlign: 'center',
                lineHeight: 1.25,
                height: 'auto',
                boxSizing: 'border-box',
              }}
            >
              <span
                style={{
                  fontSize: '8.2pt',
                  fontWeight: 800,
                  color: '#fde047',
                  ...BENGALI_TEXT_STYLE,
                  lineHeight: 1.25,
                }}
              >
                {electionTitle}
              </span>
            </div>
          </div>

          {/* Top-Right Tilted Dark-Green Campaign Badge */}
          {topBadgeLine1 ? (
            <div
              className="corner-badge-pill"
              style={{
                flexShrink: 0,
                transform: 'rotate(-5deg)',
                display: 'inline-flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1px 8px 4px 8px',
                borderRadius: '6px',
                background: 'linear-gradient(135deg, #065f46 0%, #064e3b 100%)',
                border: '1px solid #86efac',
                boxShadow: '0 2px 5px rgba(6, 78, 59, 0.28)',
                textAlign: 'center',
                lineHeight: 1.25,
                height: 'auto',
                boxSizing: 'border-box',
              }}
            >
              <span
                style={{
                  fontSize: '5.5pt',
                  fontWeight: 800,
                  color: '#fde047',
                  whiteSpace: 'nowrap',
                  ...BENGALI_TEXT_STYLE,
                  lineHeight: 1.25,
                }}
              >
                {topBadgeLine1}
              </span>
              {topBadgeLine2 && (
                <span
                  style={{
                    fontSize: '5.2pt',
                    fontWeight: 700,
                    color: '#ffffff',
                    whiteSpace: 'nowrap',
                    ...BENGALI_TEXT_STYLE,
                    lineHeight: 1.25,
                  }}
                >
                  {topBadgeLine2}
                </span>
              )}
            </div>
          ) : (
            <div style={{ width: '26px', flexShrink: 0 }} />
          )}
        </div>

        {/* Administrative Area & Center Badge */}
        <div
          style={{
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '2px',
          }}
        >
          <div style={{ fontSize: '6pt', fontWeight: 600, color: '#1e293b', ...BENGALI_TEXT_STYLE, lineHeight: 1.3 }}>
            <div>
              {voter.division || '—'} · {voter.district || '—'} · {voter.upazila || '—'} | ইউনিয়ন:{' '}
              {voter.union || '—'}
            </div>
            <div>
              ওয়ার্ডঃ- <span className="tabular-nums" style={{ fontWeight: 800 }}>{wardText}</span> |{' '}
              ভোটার এলাকা কোডঃ-{' '}
              <span className="tabular-nums" style={{ fontWeight: 800 }}>
                {areaCodeText}
              </span>
            </div>
          </div>

          <div
            className="center-badge-pill"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1px 10px 4px 10px',
              borderRadius: '9999px',
              backgroundColor: '#ecfdf5',
              border: '1px solid #10b981',
              lineHeight: 1.25,
              height: 'auto',
              boxSizing: 'border-box',
            }}
          >
            <span
              style={{
                fontSize: '6.8pt',
                fontWeight: 800,
                color: '#065f46',
                ...BENGALI_TEXT_STYLE,
                lineHeight: 1.25,
              }}
            >
              ভোট কেন্দ্র: {centerDisplay}
            </span>
          </div>
        </div>

        {/* Voter Serial No. Green Pill */}
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <div
            className="serial-badge"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '5px',
              padding: '1px 14px 5px 14px',
              borderRadius: '9999px',
              background: 'linear-gradient(180deg, #059669 0%, #047857 100%)',
              border: '1.2px solid #064e3b',
              boxShadow: '0 2px 4px rgba(4, 120, 87, 0.2)',
              lineHeight: 1.25,
              height: 'auto',
              boxSizing: 'border-box',
            }}
          >
            <span
              style={{
                fontSize: '7.3pt',
                fontWeight: 700,
                color: '#ffffff',
                ...BENGALI_TEXT_STYLE,
                lineHeight: 1.25,
              }}
            >
              ভোটার ক্রমিক নং:
            </span>
            <span
              className="tabular-nums"
              style={{
                fontSize: '9.2pt',
                fontWeight: 800,
                color: '#fde047',
                ...BENGALI_TEXT_STYLE,
                lineHeight: 1.25,
              }}
            >
              {serialText}
            </span>
          </div>
        </div>

        {/* Voter Details 2-Column White Rounded Cards (13-digit Voter ID omitted) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'stretch',
            gap: '5px',
          }}
        >
          {/* Left Box (65%): Name, Father, Mother, Address */}
          <div
            style={{
              width: '65%',
              borderRadius: '7px',
              backgroundColor: '#ffffff',
              border: '1.3px solid #10b981',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              paddingBottom: '6px',
              boxShadow: '0 1px 4px rgba(6, 95, 70, 0.08)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              <span
                className="voter-label-tab"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '6.3pt',
                  fontWeight: 700,
                  padding: '1px 10px 4px 10px',
                  borderTopLeftRadius: '5px',
                  borderBottomRightRadius: '7px',
                  backgroundColor: '#065f46',
                  color: '#ffffff',
                  ...BENGALI_TEXT_STYLE,
                  lineHeight: 1.25,
                  height: 'auto',
                  boxSizing: 'border-box',
                }}
              >
                ভোটারের নাম
              </span>
            </div>

            <div
              style={{
                padding: '1px 7px',
                fontSize: '9.1pt',
                fontWeight: 800,
                color: '#000000',
                ...BENGALI_TEXT_STYLE,
              }}
            >
              {voter.name || '—'}
            </div>

            <div
              style={{
                margin: '1px 7px',
                borderTop: '1px solid rgba(16, 185, 129, 0.35)',
              }}
            />

            <div
              style={{
                padding: '1px 7px 2px 7px',
                fontSize: '6.9pt',
                color: '#0f172a',
                display: 'flex',
                flexDirection: 'column',
                gap: '1px',
                ...BENGALI_TEXT_STYLE,
              }}
            >
              {config.showFatherMother && (
                <>
                  <div>
                    <span style={{ fontWeight: 700, color: '#065f46' }}>পিতা:</span>{' '}
                    <span style={{ fontWeight: 600 }}>{voter.fatherName || '—'}</span>
                  </div>
                  <div>
                    <span style={{ fontWeight: 700, color: '#065f46' }}>মাতা:</span>{' '}
                    <span style={{ fontWeight: 600 }}>{voter.motherName || '—'}</span>
                  </div>
                </>
              )}
              {config.showAddress && (
                <div>
                  <span style={{ fontWeight: 700, color: '#065f46' }}>ঠিকানা:</span>{' '}
                  <span style={{ fontWeight: 500 }}>{voter.address || '—'}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column (35%): Gender, Building, Room No. with Crisp Bengali Glyph Spacing */}
          <div
            style={{
              width: '35%',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: '3px',
            }}
          >
            <div
              className="gender-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: '9999px',
                padding: '1px 10px 4px 10px',
                textAlign: 'center',
                fontSize: '7pt',
                fontWeight: 800,
                backgroundColor: '#047857',
                color: '#ffffff',
                border: '1px solid #065f46',
                ...BENGALI_TEXT_STYLE,
                lineHeight: 1.25,
                height: 'auto',
                boxSizing: 'border-box',
              }}
            >
              {genderText}
            </div>

            <div
              style={{
                flex: 1,
                borderRadius: '7px',
                padding: '1px 5px 4px 5px',
                textAlign: 'center',
                backgroundColor: '#ffffff',
                border: '1.3px solid #10b981',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 1px 3px rgba(6, 95, 70, 0.08)',
              }}
            >
              <div
                style={{
                  fontSize: '6.4pt',
                  fontWeight: 700,
                  color: '#047857',
                  ...BENGALI_TEXT_STYLE,
                }}
              >
                ভবন
              </div>
              <div
                style={{
                  fontSize: '6.9pt',
                  fontWeight: 800,
                  color: '#000000',
                  ...BENGALI_TEXT_STYLE,
                }}
              >
                {buildingText}
              </div>
            </div>

            <div
              style={{
                flex: 1,
                borderRadius: '7px',
                padding: '1px 5px 4px 5px',
                textAlign: 'center',
                backgroundColor: '#ffffff',
                border: '1.3px solid #10b981',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 1px 3px rgba(6, 95, 70, 0.08)',
              }}
            >
              <div
                style={{
                  fontSize: '6.4pt',
                  fontWeight: 700,
                  color: '#047857',
                  ...BENGALI_TEXT_STYLE,
                }}
              >
                কক্ষ নং
              </div>
              <div
                className="tabular-nums"
                style={{
                  fontSize: '9.2pt',
                  fontWeight: 800,
                  color: '#065f46',
                  ...BENGALI_TEXT_STYLE,
                }}
              >
                {roomText}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* CENTER SCISSOR CUT LINE (50% Midpoint: ------✂------) */}
      <div
        className="cut-divider"
        style={{
          position: 'relative',
          zIndex: 2,
          padding: '1px 8px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: '0 0 auto',
        }}
      >
        <div
          style={{
            width: '100%',
            borderTop: '1.6px dashed #047857',
          }}
        />
        <div
          style={{
            position: 'absolute',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '0 6px',
            borderRadius: '9999px',
            backgroundColor: '#ffffff',
            border: '1px solid #a7f3d0',
            color: '#065f46',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Scissors className="w-3 h-3" />
        </div>
      </div>

      {/* BOTTOM HALF (50%): Candidate Campaign */}
      <div
        className="candidate-half"
        style={{
          position: 'relative',
          zIndex: 1,
          flex: '1 1 0%',
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '2px',
          paddingTop: '3px',
        }}
      >
        {/* Candidate Post Green Pill & Bold Name */}
        <div
          style={{
            padding: '0 8px',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '2px',
          }}
        >
          <div
            className="cand-post-pill"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '9999px',
              padding: '1px 14px 5px 14px',
              background: 'linear-gradient(180deg, #065f46 0%, #064e3b 100%)',
              border: '1px solid #fde047',
              lineHeight: 1.25,
              height: 'auto',
              boxSizing: 'border-box',
            }}
          >
            <span
              style={{
                fontSize: '7.1pt',
                fontWeight: 800,
                color: '#fde047',
                ...BENGALI_TEXT_STYLE,
                lineHeight: 1.25,
              }}
            >
              {postTitle}
            </span>
          </div>

          <div
            style={{
              fontSize: '9.4pt',
              fontWeight: 800,
              color: '#064e3b',
              ...BENGALI_TEXT_STYLE,
            }}
          >
            {candidateTitle}
          </div>
        </div>

        {/* Vibrant 3D-Style Red Ribbon Banner + Candidate Slogan Directly Beneath */}
        <div
          style={{
            padding: '0 8px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '2px',
          }}
        >
          {redRibbonText && (
            <div
              style={{
                position: 'relative',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {/* Left 3D Ribbon Fold */}
              <svg
                width="14"
                height="22"
                viewBox="0 0 14 20"
                aria-hidden="true"
                style={{ marginRight: '-3px', flexShrink: 0 }}
              >
                <polygon points="0,3 14,3 14,19 0,19 5,11" fill="#991b1b" />
                <polygon points="10,16 14,19 14,16" fill="#7f1d1d" />
              </svg>

              {/* Main Raised Red Ribbon Banner */}
              <div
                className="red-ribbon"
                style={{
                  position: 'relative',
                  zIndex: 2,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '1px 14px 5px 14px',
                  borderRadius: '4px',
                  background: 'linear-gradient(180deg, #ef4444 0%, #dc2626 55%, #b91c1c 100%)',
                  border: '1px solid #fecaca',
                  boxShadow: '0 2px 5px rgba(185, 28, 28, 0.35)',
                  lineHeight: 1.25,
                  height: 'auto',
                  boxSizing: 'border-box',
                }}
              >
                <span
                  style={{
                    fontSize: '7.2pt',
                    fontWeight: 800,
                    color: '#ffffff',
                    ...BENGALI_TEXT_STYLE,
                    lineHeight: 1.25,
                  }}
                >
                  {redRibbonText}
                </span>
              </div>

              {/* Right 3D Ribbon Fold */}
              <svg
                width="14"
                height="22"
                viewBox="0 0 14 20"
                aria-hidden="true"
                style={{ marginLeft: '-3px', flexShrink: 0 }}
              >
                <polygon points="0,3 14,3 9,11 14,19 0,19" fill="#991b1b" />
                <polygon points="0,16 4,16 0,19" fill="#7f1d1d" />
              </svg>
            </div>
          )}

          {campaignSlogan && (
            <div
              style={{
                textAlign: 'center',
                fontSize: '6.6pt',
                fontWeight: 700,
                color: '#b91c1c',
                ...BENGALI_TEXT_STYLE,
              }}
            >
              {campaignSlogan}
            </div>
          )}
        </div>

        {/* 3-Column Visual Row: Candidate Photo (Left) + Ballot-Box Hand & Corner Badge (Center) + Symbol Circle (Right) */}
        <div
          style={{
            padding: '0 8px',
            display: 'grid',
            gridTemplateColumns: '1fr auto 1fr',
            gap: '6px',
            alignItems: 'center',
          }}
        >
          {/* Left: Candidate Photo Frame */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div
              style={{
                width: '52px',
                height: '60px',
                borderRadius: '7px',
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#ffffff',
                border: '1.8px solid #047857',
                boxShadow: '0 2px 6px rgba(6, 95, 70, 0.2)',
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
                    backgroundColor: '#ecfdf5',
                    color: '#047857',
                  }}
                >
                  <UserIcon className="w-5 h-5" />
                  <span style={{ fontSize: '6pt', fontWeight: 700 }}>প্রার্থীর ছবি</span>
                </div>
              )}
            </div>
          </div>

          {/* Center: Decorative Ballot-Box & Voting Hand Graphic + Bottom Corner Badge */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '3px',
            }}
          >
            <svg viewBox="0 0 64 46" width="54" height="39" aria-hidden="true">
              {/* Hand holding ballot */}
              <path
                d="M27 2 C29 1, 35 1, 37 5 L39 14 L25 14 L25 6 C25 4, 26 2.5, 27 2 Z"
                fill="#fde68a"
                stroke="#b45309"
                strokeWidth="1.2"
              />
              {/* Ballot paper going into slot */}
              <rect
                x="23"
                y="11"
                width="18"
                height="13"
                rx="1.5"
                fill="#ffffff"
                stroke="#047857"
                strokeWidth="1.2"
              />
              <path
                d="M27 17 L30.5 20 L37 14"
                fill="none"
                stroke="#dc2626"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {/* Ballot box body */}
              <rect
                x="11"
                y="22"
                width="42"
                height="21"
                rx="4"
                fill="#065f46"
                stroke="#fde047"
                strokeWidth="1.4"
              />
              <rect x="19" y="25" width="26" height="3" rx="1.5" fill="#022c22" />
              <circle cx="32" cy="34.5" r="4.2" fill="#dc2626" stroke="#fde047" strokeWidth="1" />
              <path
                d="M30 34.5 L31.6 36 L34.4 33"
                fill="none"
                stroke="#ffffff"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>

            {bottomBadgeText && (
              <div
                className="bottom-slogan-pill"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '1px 10px 4px 10px',
                  borderRadius: '9999px',
                  backgroundColor: '#065f46',
                  border: '1px solid #fde047',
                  lineHeight: 1.25,
                  height: 'auto',
                  boxSizing: 'border-box',
                }}
              >
                <span
                  style={{
                    fontSize: '5.5pt',
                    fontWeight: 800,
                    color: '#fde047',
                    whiteSpace: 'nowrap',
                    ...BENGALI_TEXT_STYLE,
                    lineHeight: 1.25,
                  }}
                >
                  {bottomBadgeText}
                </span>
              </div>
            )}
          </div>

          {/* Right: Election Symbol Circle + Label */}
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
                  fontSize: '7pt',
                  fontWeight: 800,
                  color: '#065f46',
                  ...BENGALI_TEXT_STYLE,
                }}
              >
                {symbolLabel}
              </div>
            )}

            <div
              style={{
                width: '52px',
                height: '52px',
                borderRadius: '9999px',
                padding: '3px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: '#ffffff',
                border: '1.8px solid #047857',
                boxShadow: '0 2px 6px rgba(6, 95, 70, 0.2)',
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
                  border: '1px solid #10b981',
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
                    }}
                  />
                ) : (
                  <svg
                    viewBox="0 0 64 64"
                    style={{
                      width: '80%',
                      height: '80%',
                      color: '#065f46',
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

        {/* Flowing Red-and-Green Curved Wave Footer + Vote Appeal + Mandatory Printer's Line */}
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: '1px' }}>
          <div
            style={{
              position: 'relative',
              padding: '5px 8px 2px 8px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              background: 'linear-gradient(90deg, #065f46 0%, #047857 50%, #065f46 100%)',
            }}
          >
            {/* Flowing Red & Emerald Curved Wave SVG */}
            <svg
              width="100%"
              height="100%"
              viewBox="0 0 320 34"
              preserveAspectRatio="none"
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
              }}
            >
              <path
                d="M0 0 L320 0 L320 7 C250 18, 175 2, 105 11 C55 17, 22 9, 0 5 Z"
                fill="#f0fdf4"
              />
              <path
                d="M0 4 C50 14, 115 0, 185 8 C245 15, 290 6, 320 3 L320 12 C275 18, 225 22, 165 14 C95 5, 45 19, 0 12 Z"
                fill="#dc2626"
              />
            </svg>

            <div
              className="vote-appeal-footer"
              style={{
                position: 'relative',
                zIndex: 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '5px',
                padding: '1px 14px 5px 14px',
                fontSize: '7.5pt',
                fontWeight: 800,
                color: '#fde047',
                ...BENGALI_TEXT_STYLE,
                lineHeight: 1.25,
                height: 'auto',
                boxSizing: 'border-box',
              }}
            >
              <span aria-hidden="true">★</span>
              <span>{footerText}</span>
              <span aria-hidden="true">★</span>
            </div>
          </div>

          {printerLine && (
            <div
              style={{
                textAlign: 'center',
                fontSize: '6pt',
                fontWeight: 600,
                padding: '2px 6px 5px 6px',
                backgroundColor: '#ffffff',
                color: '#0f172a',
                borderTop: '1px solid rgba(6, 95, 70, 0.28)',
                ...BENGALI_TEXT_STYLE,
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
