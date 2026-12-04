import * as pdfjsLib from 'pdfjs-dist';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import type { PdfFileSummary } from '../types/schema';
import {
  parseSerialInteger,
  sanitizeCsvText,
  type ParsedVoterImportRow,
} from './csvVoterParser';

// Configure Vite-bundled local worker so pdfjs-dist runs 100% client-side with zero timeouts
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).href;

// ============================================================
// ১. বিজয় থেকে ইউনিকোড কনভার্টার (হুবহু বাংলাদেশ নির্বাচন কমিশন রুলস + সম্পূর্ণ যুক্তবর্ণ/ফলা ফিক্স)
// ============================================================
const PRE_FIXES: ReadonlyArray<readonly [string, string]> = [
  ['Ïভাটার', 'ভোটার'],
  ['তািলকা', 'তালিকা'],
  ['মিহলা', 'মহিলা'],
  ['পুƁষ', 'পুরুষ'],
  ['িপতা:', 'পিতা:'],
  ['Ïপশা:', 'পেশা:'],
  ['জĥ তািরখ:', 'জন্ম তারিখ:'],
  ['িঠকানা:', 'ঠিকানা:'],
  ['Ïমাছাঃ', 'মোছাঃ'],
  ['Ïমাসাঃ', 'মোসাঃ'],
  ['Ïমাঃ', 'মোঃ'],
  ['Řীমতী', 'শ্রীমতী'],
  ['Řীমতি', 'শ্রীমতি'],
  ['Řী', 'শ্রী'],
  ['সাতÙীরা', 'সাতক্ষীরা'],
  ['Ðবকারী', 'বৈকারী'],
  ['বইকারী', 'বৈকারী'],
  ['ৈবকারী', 'বৈকারী'],
  ['ওয়াডÎ', 'ওয়ার্ড'],
  ['গৃিহনী', 'গৃহিণী'],
  ['গৃহনিী', 'গৃহিণী'],
  ['ছাĔ/ছাĔী', 'ছাত্র/ছাত্রী'],
  ['িশÙক', 'শিক্ষক'],
  ['শক্ষিক', 'শিক্ষক'],
  ['Ïবকার', 'বেকার'],
  ['বকোর', 'বেকার'],
  ['িদনমজুর', 'দিনমজুর'],
  ['দনিমজুর', 'দিনমজুর'],
  ['পূবÎ', 'পূর্ব'],
  ['পুবÎ', 'পূর্ব'],
  ['পৃবÎ', 'পূর্ব'],
  ['পূবর্পাড়া', 'পূর্বপাড়া'],
  ['পিŔম', 'পশ্চিম'],
  ['পৃিŔম', 'পশ্চিম'],
  ['পি‘চম', 'পশ্চিম'],
  ['পশ্চমি', 'পশ্চিম'],
  ['Řমিক', 'শ্রমিক'],
  ['Ĵাইমারি', 'প্রাইমারি'],
  ['Ĵাইমারী', 'প্রাইমারী'],
  ['মস্ত্রিী', 'মিস্ত্রী'],
  ['মিস্ত্রিী', 'মিস্ত্রী'],
  ['িমűী', 'মিস্ত্রী'],
  ['ăাইভার', 'ড্রাইভার'],
  ['বলফিŏ', 'বলফিল্ড'],
  ['বল ফিŏ', 'বলফিল্ড'],
  ['বলিফŏ', 'বলফিল্ড'],
  ['অįাį', 'অন্যান্য'],
  ['রেজিেŢশন', 'রেজিস্ট্রেশন'],
  // \x8c ও Œ প্রেক্ষাপটভিত্তিক শব্দ (ণ্ড বনাম ঞ্জ)
  ['িচēর\x8cজন', 'চিত্তরঞ্জন'],
  ['িচēর\x8cন', 'চিত্তরঞ্জন'],
  ['চিত্তর\x8cজন', 'চিত্তরঞ্জন'],
  ['চিত্তর\x8cন', 'চিত্তরঞ্জন'],
  ['িনর\x8cজন', 'নিরঞ্জন'],
  ['িনর\x8cন', 'নিরঞ্জন'],
  ['নির\x8cজন', 'নিরঞ্জন'],
  ['নির\x8cন', 'নিরঞ্জন'],
  ['র\x8cজন', 'রঞ্জন'],
  ['অ\x8cজন', 'অঞ্জন'],
  ['গু\x8cজন', 'গুঞ্জন'],
  ['গু\x8cন', 'গুঞ্জন'],
  ['স\x8cজয়', 'সঞ্জয়'],
  ['স\x8cয়', 'সঞ্জয়'],
  ['ম\x8cজুর', 'মঞ্জুর'],
  ['ম\x8cজু', 'মঞ্জু'],
  ['অ\x8cজু', 'অঞ্জু'],
  ['ব\x8cচিত', 'বঞ্চিত'],
  ['ম\x8cডল', 'মণ্ডল'],
  ['ম\x8cল', 'মণ্ডল'],
  ['চ\x8cডী', 'চণ্ডী'],
  ['চ\x8cী', 'চণ্ডী'],
  ['পা\x8cডব', 'পাণ্ডব'],
  ['প\x8cিত', 'পণ্ডিত'],
  ['িচēরŒজন', 'চিত্তরঞ্জন'],
  ['িচēরŒন', 'চিত্তরঞ্জন'],
  ['িনরŒজন', 'নিরঞ্জন'],
  ['িনরŒন', 'নিরঞ্জন'],
  ['রŒজন', 'রঞ্জন'],
  ['ম ডল', 'মণ্ডল'],
  ['মŒডল', 'মণ্ডল'],
  ['মডল', 'মণ্ডল'],
  ['মćল', 'মঙ্গল'],
  ['Ïমাড়ল', 'মোড়ল'],
  ['ÏমালËা', 'মোল্ল্যা'],
  ['ÏমাŌা', 'মোল্লা'],
  ['মলËা', 'মল্ল্যা'],
  ['িবśাস', 'বিশ্বাস'],
  ['বশ্বিাস', 'বিশ্বাস'],
  ['আ×ার', 'আক্তার'],
  ['মু×া', 'মুক্তা'],
  ['Ïমা×ার', 'মোক্তার'],
  ['আĺুল', 'আব্দুল'],
  ['আĺুর', 'আব্দুর'],
  ['আĺুস', 'আব্দুস'],
  ['আĺুŌাহ', 'আব্দুল্লাহ'],
  ['উėীন', 'উদ্দীন'],
  ['উিėন', 'উদ্দিন'],
  ['উদ্দনি', 'উদ্দীন'],
  ['িসয়ামėীন', 'সিয়ামদ্দীন'],
  ['িনয়ামėীন', 'নিয়ামদ্দীন'],
  ['রাõাক', 'রাজ্জাক'],
  ['সõাদ', 'সজ্জাদ'],
  ['Ïমাজা ফার', 'মোজাফ্ফর'],
  ['মোজােŇল', 'মোজাম্মেল'],
  ['মোজাŇেল', 'মোজাম্মেল'],
  ['আহেŇদ', 'আহম্মেদ'],
  ['আহŇেদ', 'আহম্মেদ'],
  ['মোহাŇাদ', 'মোহাম্মদ'],
  ['মোহাŇদ', 'মোহাম্মদ'],
  ['আļাস', 'আব্বাস'],
  ['জļার', 'জব্বার'],
  ['রাļানী', 'রাব্বানী'],
  ['সািļর', 'সাব্বির'],
  ['ƁƆল', 'রুহুল'],
  ['Ɓপভান', 'রূপভান'],
  ['Ɓপালী', 'রূপালী'],
  ['Ɓিপয়া', 'রুপিয়া'],
  ['রুপয়িা', 'রুপিয়া'],
  ['ſর', 'নূর'],
  ['ſƁল', 'নূরুল'],
  ['জাĨাত', 'জান্নাত'],
  ['Ĩাহার', 'ন্নাহার'],
  ['ƣলƀম', 'কুলসুম'],
  ['ƣėুস', 'কুদ্দুস'],
  ['ইয়াƣব', 'ইয়াকুব'],
  ['ƄÑল', 'শুক্কুর'],
  ['বÑার', 'বক্কার'],
  ['মÑা', 'মক্কা'],
  ['বÔ', 'বক্স'],
  ['খঁা', 'খাঁ'],
  ['চঁাদ', 'চাঁদ'],
  ['আঁিখ', 'আঁখি'],
  ['আলহাú', 'আলহাজ্ব'],
  ['সাēার', 'সাত্তার'],
  ['আēাপ', 'আত্তাপ'],
  ['মēাপ', 'মত্তাপ'],
  ['পė', 'পদ্ম'],
  ['পĚ', 'পদ্ম'],
  ['পĚাবতী', 'পদ্মাবতী'],
  ['পėাবতী', 'পদ্মাবতী'],
  ['লÚী', 'লক্ষ্মী'],
  ['অরবিƏ', 'অরবিন্দ'],
  ['অরিবƏ', 'অরবিন্দ'],
  ['নিরýন', 'নিরঞ্জন'],
  ['িনরýন', 'নিরঞ্জন'],
  ['রোũম', 'রুস্তম'],
  ['Ĵফুল্ল', 'প্রফুল্ল'],
  ['ĴফুŌ', 'প্রফুল্ল'],
  ['চØবর্তী', 'চক্রবর্তী'],
  ['চØবতÎী', 'চক্রবর্তী'],
  ['আİাব', 'আফতাব'],
  ['বিıব', 'বিপ্লব'],
  ['িবıব', 'বিপ্লব'],
  ['হĤকার', 'খন্দকার'],
  ['মাĤারী', 'মান্দারী'],
  ['ƀĤরী', 'সুন্দরী'],
  ['সħËা', 'সন্ধ্যা'],
  ['গাħারী', 'গান্ধারী'],
  ['বħনা', 'বন্ধনা'],
  ['চĦ', 'চন্দ'],
  ['ƀিফয়া', 'সুফিয়া'],
  ['সুফয়িা', 'সুফিয়া'],
  ['আিńয়া', 'আছিয়া'],
  ['ƀলতানা', 'সুলতানা'],
  ['Ɔসনা', 'হুসনা'],
  ['Ɔদা', 'হুদা'],
  ['জƆরা', 'জহুরা'],
  ['তƆরা', 'তহুরা'],
  ['মাইেåট', 'মাইগ্রেট'],
  ['কতÎন', 'কর্তন'],
  ['চূড়াĢ', 'চূড়ান্ত'],
  ['অûল', 'অঞ্চল'],
  ['মêল', 'মঙ্গল'],
  ['জাহাêীর', 'জাহাঙ্গীর'],
];

const CHAR_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['ſ', 'নূ'],
  ['ƀ', 'সু'],
  ['Ɓ', 'রু'],
  ['ƣ', 'কু'],
  ['ĥ', 'ন্ম'],
  ['Ĥ', 'ন্দ'],
  ['Ĩ', 'ন্ন'],
  ['ė', 'দ্দ'],
  ['ś', 'শ্ব'],
  ['š', 'শ্ম'],
  ['Ō', 'ল্ল'],
  ['×', 'ক্ত'],
  ['ĺ', 'ব্দ'],
  ['õ', 'জ্জ'],
  ['ú', 'জ্জ্ব'],
  ['ē', 'ত্ত'],
  ['Ĕ', 'ত্র'],
  ['Ù', 'ক্ষ'],
  ['Ŧ', 'স্ক'],
  ['ž', 'স্ত'],
  ['Ž', 'গু'],
  ['ż', 'হ্য'],
  ['Ů', 'স্ব'],
  ['ĳ', 'প্ন'],
  ['Č', 'ভ্র'],
  ['ć', 'ঙ্গ'],
  ['ƌ', 'ন্ধ'],
  ['Ɗ', 'ব্দ'],
  ['ƒ', 'ন্দ্ব'],
  ['Ƅ', 'শু'],
  ['ƃ', 'দু'],
  ['Ɔ', 'হু'],
  ['Ƃ', 'রূ'],
  ['å', 'গ্র'],
  ['Ģ', 'ন্ত'],
  ['û', 'ঞ্চ'],
  ['ê', 'ঙ্গ'],
  ['ű', 'স্ত্রী'],
  ['Ñ', 'ক্ক'],
  ['Ô', 'ক্স'],
  ['Ŕ', 'শ্চ'],
  ['Ň', 'ম্ম'],
  ['ũ', 'স্ত'],
  ['Ř', 'শ্র'],
  ['Ĵ', 'প্র'],
  ['ļ', 'ব্ব'],
  ['Œ', 'ন্ড'],
  ['ę', 'দ্র'],
  ['ă', 'ড্র'],
  ['į', 'ন্য'],
  ['ŏ', 'ল্ড'],
  ['ï', 'চ্ছ'],
  ['ù', 'জ্জ্ব'],
  ['ń', 'ম্ব'],
  ['‘', 'স্প'],
  ['ƞ', 'ম্মদ'],
  ['Ţ', 'স্ট'],
  ['Ş', 'স্টা'],
  ['Ě', 'দ্ম'],
  ['Ľ', 'ব্র'],
  ['Ĳ', 'প্প'],
  ['Ā', 'ট্ট'],
  ['ě', 'দ্ম'],
  ['ř', 'শ্ম'],
  ['ņ', 'ম্র'],
  ['ū', 'স্ন'],
  ['Ť', 'স্ফ'],
  ['¡', 'ৎ'],
  ['ł', 'ম্প'],
  ['Đ', 'ত্ন'],
  ['ý', 'ঞ্জ'],
  ['Ǝ', 'স্ত'],
  // অতিরিক্ত বিজয়/ভাঙা ইউনিকোড যুক্তবর্ণ ও ফলা ম্যাপিং
  ['Ú', 'ক্ষ্ম'],
  ['Ø', 'ক্র'],
  ['İ', 'ফ্ত'],
  ['ı', 'প্ল'],
  ['ħ', 'ন্দ'],
  ['Ħ', 'ন্ধ'],
  ['ŝ', 'ষ্ণ'],
  ['ş', 'ষ্ঠ'],
  ['Š', 'স্ম'],
  ['Ő', 'ল্প'],
  ['Ə', 'ন্দ'],
  ['\x8f', '্র'],
  ['\x98', 'য়'],
  ['ÿ', 'ঁয়'],
];

const SORTED_PRE_FIXES: ReadonlyArray<readonly [string, string]> = [...PRE_FIXES].sort(
  (a, b) => b[0].length - a[0].length
);

const CONS_PATTERN = '(?:ড়|ঢ়|য়|ড়|ঢ়|য়|[ক-হ])';
const CLUSTER_PATTERN = `(${CONS_PATTERN}(?:্${CONS_PATTERN})*(?:্য|্র)?)`;
const RE_YA_PHALA = new RegExp(`(${CONS_PATTERN})Ë`, 'g');
const RE_REPH = new RegExp(
  `((?:${CONS_PATTERN}(?:্${CONS_PATTERN})*)(?:্য|্র)?[িীুূৃেৈোৌ]?)Î`,
  'g'
);
const RE_REPH_FALLBACK = new RegExp(`(${CONS_PATTERN})Î`, 'g');
const RE_I_KAR = new RegExp(`ি(ঁ?${CONS_PATTERN}(?:্${CONS_PATTERN})*(?:্য|্র)?)`, 'g');
const RE_E_KAR = new RegExp(`[Ïে](ঁ?${CONS_PATTERN}(?:্${CONS_PATTERN})*(?:্য|্র)?)`, 'g');
const RE_OI_KAR = new RegExp(`[Ðৈ](ঁ?${CONS_PATTERN}(?:্${CONS_PATTERN})*(?:্য|্র)?)`, 'g');
const RE_TITLE_SPACE = /(মোছাঃ|মোসাঃ|মোঃ|মিঃ|মিসেস|ডাঃ|আলহাজ্ব)([^\s])/g;
const RE_SENTINEL = /\uE000(\d+)\uE001/g;

// সিগন্যাল ডিটেকশন: বিজয়-অর্ডার্ড টেক্সট বনাম আগে থেকেই ইউনিকোড-অর্ডার্ড টেক্সট
const RE_BIJOY_SIGNAL = new RegExp(
  `[ÏÐÎË\x8fſƀƁƣĥĤĨėśšŌ×ĺõúēĔÙŦžŽżŮĳČćƌƊƒƄƃƆƂåĢûêűÑÔŔũļŒăïùń‘ƞŢŞěřņŤ¡ĐƎ]|(?:^|[\\s:(,;\\-"'])ি${CONS_PATTERN}|[ািীুূৃেৈোৌংঃঁৎ]ি${CONS_PATTERN}`,
  'm'
);
const RE_TOKEN_BIJOY_PRE_VOWEL = new RegExp(
  `[ÏÐ\x8f]|^[^\\u0980-\\u09FF]*ি${CONS_PATTERN}|[ািীুূৃেৈোৌংঃঁৎ](?:ি|ে|ৈ)${CONS_PATTERN}|^[^\\u0980-\\u09FF]*(?:ে|ৈ)${CONS_PATTERN}`
);
const RE_TOKEN_BIJOY_ANSI_ONLY = /[ĤĥĨėśšŌ×ĺõúēĔÙŦžŽżŮĳČćƌƊƒƄƃƆƂåĢûêűÑÔŔũļŒăïùń‘ƞŢŞěřņŤ¡ĐƎſƀƁƣ\x8c\x98]/;
const RE_TOKEN_UNICODE_CMAP_ONLY = /[ƏÚØİıħĦŝşŠŐ\u09cb\u09cc]|\u09b0\u09cd/;

function convertContextualX8c(text: string): string {
  if (!text.includes('\x8c')) return text;
  let out = text.replace(
    /(?:র|অ|স|গ|গু|ম)\x8c(?=[জনুিী])/g,
    (match) => match.slice(0, -1) + 'ঞ্জ'
  );
  out = out.replace(/(?:প|ব|খ)\x8c(?=[জচ])/g, (match) => match.slice(0, -1) + 'ঞ্জ');
  return out.replaceAll('\x8c', 'ণ্ড');
}

function reorderTokenChars(rawToken: string, convertedToken: string, hasGlobalBijoy: boolean): string {
  let tok = convertedToken.replace(RE_YA_PHALA, '$1্য');

  const hasExplicitPreVowel = RE_TOKEN_BIJOY_PRE_VOWEL.test(rawToken);
  const hasUnicodeCmapOnly = RE_TOKEN_UNICODE_CMAP_ONLY.test(rawToken);
  const hasBijoyAnsiOnly = RE_TOKEN_BIJOY_ANSI_ONLY.test(rawToken);
  const hasPureUnicodeVirama = /\u09cd/.test(rawToken);

  const shouldShiftKar =
    hasExplicitPreVowel ||
    (!hasUnicodeCmapOnly &&
      (hasBijoyAnsiOnly || (hasGlobalBijoy && !hasPureUnicodeVirama)));

  if (shouldShiftKar) {
    tok = tok.replace(RE_I_KAR, '$1ি');
    tok = tok.replace(RE_E_KAR, '$1ে');
    tok = tok.replace(RE_OI_KAR, '$1ৈ');
  } else {
    // অ-ইউনিকোড Ï এবং Ð চিহ্ন সবসময় পরিবর্তন করা নিরাপদ
    tok = tok.replace(new RegExp(`Ï(ঁ?${CLUSTER_PATTERN.slice(1, -1)})`, 'g'), '$1ে');
    tok = tok.replace(new RegExp(`Ð(ঁ?${CLUSTER_PATTERN.slice(1, -1)})`, 'g'), '$1ৈ');
  }

  tok = tok.replaceAll('\u09c7\u09be', '\u09cb').replaceAll('\u09c7\u09d7', '\u09cc');
  tok = tok.replace(RE_REPH, 'র্$1');
  tok = tok.replace(RE_REPH_FALLBACK, 'র্$1');
  return tok;
}

export function bijoyToUnicode(input: string): string {
  if (!input) return '';

  // \x8c, \x8f, \x98 সংরক্ষণ করে অদৃশ্য ক্যারেক্টার ও dotted circle পরিষ্কার
  let text = input.replace(/\x8e/g, ' ').replace(/\xa0/g, ' ');
  text = text.replace(/[\x00-\x09\x0b-\x1f\x7f\u200b-\u200f\ufeff\u00ad]/g, ' ');
  text = text.replaceAll('◌্', '').replaceAll('◌', '');
  text = text.normalize('NFC');

  const hasGlobalBijoy = RE_BIJOY_SIGNAL.test(text);

  const tokens = text.split(/(\s+)/);
  const convertedTokens = tokens.map((part) => {
    if (!part || /^\s+$/.test(part)) return part;

    const rawPart = part;
    let cur = part;
    const preFixValues: string[] = [];

    for (const [oldStr, newStr] of SORTED_PRE_FIXES) {
      if (cur.includes(oldStr)) {
        const idx = preFixValues.length;
        preFixValues.push(newStr);
        cur = cur.replaceAll(oldStr, `\uE000${idx}\uE001`);
      }
    }

    for (const [oldStr, newStr] of CHAR_REPLACEMENTS) {
      if (cur.includes(oldStr)) {
        cur = cur.replaceAll(oldStr, newStr);
      }
    }

    cur = convertContextualX8c(cur);
    cur = reorderTokenChars(rawPart, cur, hasGlobalBijoy);

    if (preFixValues.length > 0) {
      cur = cur.replace(RE_SENTINEL, (_, i) => preFixValues[Number(i)] ?? '');
    }
    return cur;
  });

  text = convertedTokens.join('');

  text = text.replaceAll('সরদা“', 'সর্দার');
  text = text.replaceAll('\u09c7\u09be', '\u09cb').replaceAll('\u09c7\u09d7', '\u09cc');

  text = text
    .replaceAll('বকৈারী', 'বৈকারী')
    .replaceAll('গৃহনিী', 'গৃহিণী')
    .replaceAll('শক্ষিক', 'শিক্ষক')
    .replaceAll('দনিমজুর', 'দিনমজুর')
    .replaceAll('বকোর', 'বেকার')
    .replaceAll('পশ্চমি', 'পশ্চিম')
    .replaceAll('বশ্বিাস', 'বিশ্বাস')
    .replaceAll('সুফয়িা', 'সুফিয়া')
    .replaceAll('রুপয়িা', 'রুপিয়া')
    .replaceAll('মস্ত্রিী', 'মিস্ত্রী')
    .replaceAll('মিস্ত্রিী', 'মিস্ত্রী')
    .replaceAll('ত্রিী', 'ত্রী')
    .replaceAll('উদ্দনি', 'উদ্দীন');

  text = text.replace(RE_TITLE_SPACE, '$1 $2');
  // অবশিষ্ট যেকোনো কন্ট্রোল/অদৃশ্য ক্যারেক্টার ও dotted circle সম্পূর্ণ পরিষ্কার
  text = text.replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\ufeff\u00ad]/g, '');
  text = text.replaceAll('◌', '');
  text = text.replace(/\s+/g, ' ').trim();
  return text.normalize('NFC');
}

// ============================================================
// ২. PDF পেজ থেকে লাইন-ব্রেকসহ নির্ভুল টেক্সট এক্সট্রাকশন (Single & Multi-Column)
// ============================================================
interface PositionedItem {
  str: string;
  tx: number;
  ty: number;
  endX: number;
  hasEOL: boolean;
}

function groupPositionedItemsIntoLines(items: PositionedItem[]): string {
  if (items.length === 0) return '';

  // Sort strictly top-to-bottom (higher ty first), then left-to-right (lower tx first)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.ty - b.ty) > 2.6) return b.ty - a.ty;
    return a.tx - b.tx;
  });

  const lines: PositionedItem[][] = [];
  let currentLine: PositionedItem[] = [];
  let lineTy = sorted[0].ty;

  for (const item of sorted) {
    if (currentLine.length === 0) {
      currentLine.push(item);
      lineTy = item.ty;
    } else if (Math.abs(item.ty - lineTy) <= 2.6) {
      currentLine.push(item);
    } else {
      currentLine.sort((a, b) => a.tx - b.tx);
      lines.push(currentLine);
      currentLine = [item];
      lineTy = item.ty;
    }
  }
  if (currentLine.length > 0) {
    currentLine.sort((a, b) => a.tx - b.tx);
    lines.push(currentLine);
  }

  return lines
    .map((line) => {
      let rowText = '';
      let prevEndX = line[0].tx;
      for (let i = 0; i < line.length; i++) {
        const token = line[i];
        if (i === 0) {
          rowText += token.str;
        } else {
          const gap = token.tx - prevEndX;
          const needsSpace =
            gap > 2.2 && !rowText.endsWith(' ') && !token.str.startsWith(' ');
          rowText += (needsSpace ? ' ' : '') + token.str;
        }
        prevEndX = Math.max(prevEndX, token.endX);
      }
      return rowText.trimEnd();
    })
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

function detectColumnBoundsFromSerialStarts(items: PositionedItem[]): number[] {
  // Look for horizontal starting X coordinates of voter blocks (e.g. "০০১." / "০১২.")
  const serialXs: number[] = [];
  let topSerialY = -Infinity;

  for (const item of items) {
    if (/^[০-৯]{3,4}\./.test(item.str.trim())) {
      serialXs.push(item.tx);
      if (item.ty > topSerialY) topSerialY = item.ty;
    }
  }

  if (serialXs.length < 2) return [];

  const sortedXs = [...serialXs].sort((a, b) => a - b);
  const clusters: number[][] = [[sortedXs[0]]];
  for (let i = 1; i < sortedXs.length; i++) {
    const prevCluster = clusters[clusters.length - 1];
    const clusterMean = prevCluster.reduce((s, x) => s + x, 0) / prevCluster.length;
    if (sortedXs[i] - clusterMean > 85) {
      clusters.push([sortedXs[i]]);
    } else {
      prevCluster.push(sortedXs[i]);
    }
  }

  if (clusters.length <= 1) return [];

  const clusterMinXs = clusters.map((c) => Math.min(...c));
  const boundaries: number[] = [];
  for (let i = 1; i < clusterMinXs.length; i++) {
    // Slightly left of the next column's serial start X
    boundaries.push(clusterMinXs[i] - 12);
  }
  return boundaries;
}

async function extractPageText(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const content = await page.getTextContent();
  const positioned: PositionedItem[] = [];

  for (const rawItem of content.items) {
    if (!('str' in rawItem)) continue;
    const item = rawItem as TextItem;
    const str = item.str;
    if (!str || !str.replace(/\s+/g, '')) continue;
    const tx = item.transform?.[4] ?? 0;
    const ty = item.transform?.[5] ?? 0;
    const width = typeof item.width === 'number' ? item.width : 0;
    positioned.push({
      str,
      tx,
      ty,
      endX: tx + Math.max(width, 0),
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (positioned.length === 0) return '';

  const colBounds = detectColumnBoundsFromSerialStarts(positioned);
  if (colBounds.length === 0) {
    return groupPositionedItemsIntoLines(positioned);
  }

  // Keep page header lines positioned cleanly above the topmost voter block full-width
  const serialYs = positioned
    .filter((it) => /^[০-৯]{3,4}\./.test(it.str.trim()))
    .map((it) => it.ty);
  const topSerialY = serialYs.length > 0 ? Math.max(...serialYs) : Infinity;
  const headerCutoffY = topSerialY + 10;

  const headerItems: PositionedItem[] = [];
  const columnBuckets: PositionedItem[][] = Array.from(
    { length: colBounds.length + 1 },
    () => []
  );

  for (const item of positioned) {
    if (item.ty > headerCutoffY) {
      headerItems.push(item);
      continue;
    }
    let colIdx = 0;
    while (colIdx < colBounds.length && item.tx >= colBounds[colIdx]) {
      colIdx += 1;
    }
    columnBuckets[colIdx].push(item);
  }

  const parts: string[] = [];
  if (headerItems.length > 0) {
    const headerText = groupPositionedItemsIntoLines(headerItems);
    if (headerText) parts.push(headerText);
  }
  for (const bucket of columnBuckets) {
    if (bucket.length > 0) {
      const colText = groupPositionedItemsIntoLines(bucket);
      if (colText) parts.push(colText);
    }
  }

  return parts.join('\n');
}

// ============================================================
// ৩. কভার পেজ ও ভোটারের নাম উভয় থেকে লিঙ্গ নির্ণয়ের যৌক্তিক সিদ্ধান্ত
// ============================================================
type BinaryGender = 'পুরুষ' | 'মহিলা';

interface CoverGenderAnalysis {
  gender: BinaryGender | null;
  confidence: 'strong' | 'moderate' | 'ambiguous' | 'none';
  femaleScore: number;
  maleScore: number;
}

interface VoterNameGenderAnalysis {
  gender: BinaryGender | null;
  strength: 'strong' | 'weak' | 'none';
  femaleScore: number;
  maleScore: number;
  hasExplicitSalutation: boolean;
}

const FEMALE_SALUTATION_TOKENS = new Set([
  'মোছাঃ',
  'মোছা',
  'মোসাঃ',
  'মোসা',
  'মোসাম্মৎ',
  'মোসাম্মাত',
  'মোসাম্মত',
  'শ্রীমতি',
  'শ্রীমতী',
  'শ্রীমতিঃ',
  'শ্রীমতীঃ',
  'মিসেস',
  'মিস',
  'কুমারী',
]);

const FEMALE_NAME_TOKENS = new Set([
  'বেগম',
  'খাতুন',
  'বিবি',
  'রানী',
  'রাণী',
  'দেবী',
  'বালা',
  'লতা',
  'দাসী',
  'পারভীন',
  'পারভিন',
  'আক্তার',
  'আখতার',
  'আক্তারুন্নাহার',
  'নাহার',
  'সুলতানা',
  'জাহান',
  'ইয়াসমিন',
  'ইয়াসমীন',
  'ইয়াছমিন',
  'ফারজানা',
  'শিরিন',
  'শিরীন',
  'নার্গিস',
  'রোকসানা',
  'সালমা',
  'নাসরিন',
  'নাসরীন',
  'তাসলিমা',
  'ফাতেমা',
  'আয়শা',
  'আয়েশা',
  'মরিয়ম',
  'খাদিজা',
  'জান্নাত',
  'জান্নাতুল',
  'ফিরোজা',
  'নূরজাহান',
  'মনোয়ারা',
  'দিলরুবা',
  'হালিমা',
  'হাসিনা',
  'রেহানা',
  'শাহানা',
  'সাজেদা',
  'রাবেয়া',
  'সখিনা',
  'ছকিনা',
  'মর্জিনা',
  'আম্বিয়া',
  'জুলেখা',
  'রূপবান',
  'রূপভান',
  'আছিয়া',
  'সুফিয়া',
  'কুলসুম',
  'তহুরা',
  'জহুরা',
  'সুন্দরী',
  'সুস্মিতা',
  'কল্পনা',
  'পদ্মাবতী',
  'লক্ষ্মী',
  'গান্ধারী',
  'সন্ধ্যা',
  'মল্লিকা',
  'মালতী',
  'সরস্বতী',
  'আরতী',
  'ভারতী',
  'প্রভাতী',
  'অনিতা',
  'সুনীতা',
  'ববিতা',
  'কবিতা',
  'সবিতা',
  'রিতা',
  'রীতা',
  'মিতা',
  'গীতা',
  'সীতা',
  'হুসনা',
  'রুপিয়া',
  'আনোয়ারা',
  'জাহানারা',
]);

const MALE_SALUTATION_TOKENS = new Set([
  'মোঃ',
  'মো',
  'শ্রী',
  'আলহাজ্ব',
  'আলহাজ',
  'হাজী',
  'হাজি',
  'মাওলানা',
  'মৌলভী',
  'মুফতি',
  'মুফতী',
  'হাফেজ',
  'হাফিজ',
  'কারী',
  'ক্বারী',
  'মিঃ',
  'মিস্টার',
  'বাবু',
]);

const MALE_NAME_TOKENS = new Set([
  'মুহাম্মদ',
  'মুহম্মদ',
  'মোহাম্মদ',
  'উদ্দীন',
  'উদ্দিন',
  'আহম্মেদ',
  'আহমেদ',
  'আহমদ',
  'হোসেন',
  'হোসাইন',
  'মিয়া',
  'মিঞা',
  'আব্দুল',
  'আব্দুর',
  'আব্দুস',
  'আব্দুল্লাহ',
  'গোলাম',
  'রহিম',
  'করিম',
  'সেলিম',
  'হালিম',
  'তরিকুল',
  'রফিকুল',
  'শফিকুল',
  'রবিউল',
  'সাইফুল',
  'শহিদুল',
  'জহিরুল',
  'নজরুল',
  'নূরুল',
  'রুহুল',
  'আমিরুল',
  'মনিরুল',
  'মফিজুল',
  'আশরাফুল',
  'রাজ্জাক',
  'জব্বার',
  'সাত্তার',
  'গফুর',
  'মজিদ',
  'হামিদ',
  'রশিদ',
  'কাদের',
  'বক্কর',
  'বক্কার',
  'সিদ্দিক',
  'ইব্রাহিম',
  'ইসমাইল',
  'ইউসুফ',
  'ইয়াকুব',
  'দাউদ',
  'সোলায়মান',
  'ওসমান',
  'ফারুক',
  'তারেক',
  'সুব্রত',
  'অরবিন্দ',
  'চিত্তরঞ্জন',
  'নিরঞ্জন',
  'প্রফুল্ল',
  'বিপ্লব',
  'আফতাব',
  'রুস্তম',
  'কুমার',
  'কৃষ্ণপদ',
  'গোপাল',
  'নিতাই',
  'হরেন্দ্র',
  'নরেন্দ্র',
  'সুরেন্দ্র',
  'মহেন্দ্র',
  'দেবেন্দ্র',
  'উপেন্দ্র',
  'রবীন্দ্র',
  'রমেশ',
  'সুরেশ',
  'নরেশ',
  'পরেশ',
  'মহেশ',
  'গণেশ',
  'ভবেশ',
  'আলী',
]);

export function analyzeCoverAndFileGender(
  coverUnicodeText: string,
  fileName: string
): CoverGenderAnalysis {
  let femaleScore = 0;
  let maleScore = 0;

  if (/মহিলা\s*ভোটার(?:ের|দের)?\s*তালিকা|মহিলা\s*তালিকা|ভোটার\s*তালিকা\s*\(?মহিলা\)?/.test(coverUnicodeText)) {
    femaleScore += 10;
  }
  if (/পুরুষ\s*ভোটার(?:ের|দের)?\s*তালিকা|পুরুষ\s*তালিকা|ভোটার\s*তালিকা\s*\(?পুরুষ\)?/.test(coverUnicodeText)) {
    maleScore += 10;
  }

  const femaleWordMatches = coverUnicodeText.match(/(?:মহিলা|নারী)/g);
  const maleWordMatches = coverUnicodeText.match(/পুরুষ/g);
  if (femaleWordMatches) femaleScore += Math.min(femaleWordMatches.length, 3) * 3;
  if (maleWordMatches) maleScore += Math.min(maleWordMatches.length, 3) * 3;

  // ফাইলের নাম থেকে সীমিত সংকেত (কেবল সহায়ক হিসেবে)
  if (/(?:^|[^a-z])(?:female|mohila|mahila)(?:[^a-z]|$)/i.test(fileName) || fileName.includes('মহিলা')) {
    femaleScore += 2;
  } else if (/(?:^|[^a-z])(?:male|purush)(?:[^a-z]|$)/i.test(fileName) || fileName.includes('পুরুষ')) {
    maleScore += 2;
  }

  if (femaleScore === 0 && maleScore === 0) {
    return { gender: null, confidence: 'none', femaleScore, maleScore };
  }

  const diff = Math.abs(femaleScore - maleScore);
  const winner: BinaryGender = femaleScore >= maleScore ? 'মহিলা' : 'পুরুষ';

  if (diff >= 8 && Math.min(femaleScore, maleScore) <= 2) {
    return { gender: winner, confidence: 'strong', femaleScore, maleScore };
  }
  if (diff >= 3 && Math.min(femaleScore, maleScore) === 0) {
    return { gender: winner, confidence: 'moderate', femaleScore, maleScore };
  }
  return {
    gender: diff > 0 ? winner : null,
    confidence: 'ambiguous',
    femaleScore,
    maleScore,
  };
}

export function analyzeVoterNameGender(unicodeName: string): VoterNameGenderAnalysis {
  const cleaned = unicodeName.normalize('NFC').trim();
  if (!cleaned || cleaned === 'মাইগ্রেট/কর্তন') {
    return {
      gender: null,
      strength: 'none',
      femaleScore: 0,
      maleScore: 0,
      hasExplicitSalutation: false,
    };
  }

  let femaleScore = 0;
  let maleScore = 0;
  let hasFemaleSalutation = false;
  let hasMaleSalutation = false;

  // ডট বা কোলন যুক্ত শুরু হওয়া সম্বোধন আলাদা করা (যেমন "মোছাঃরাহেলা", "মোঃকরিম")
  const normalizedForTokens = cleaned
    .replace(/(মোছাঃ|মোসাঃ|মোঃ|মিঃ|শ্রীমতী|শ্রীমতি)/g, ' $1 ')
    .replace(/[.,;:()\-/]+/g, ' ')
    .trim();

  const tokens = normalizedForTokens.split(/\s+/).filter(Boolean);

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const cleanTok = tok.replace(/[ঃ.:]/g, '');

    // স্পষ্ট স্ত্রীবাচক সম্বোধন (শ্রীমতি/শ্রীমতী অবশ্যই শ্রী-র আগে চেক হবে)
    if (FEMALE_SALUTATION_TOKENS.has(tok) || FEMALE_SALUTATION_TOKENS.has(cleanTok)) {
      femaleScore += 6;
      hasFemaleSalutation = true;
      continue;
    }
    if (/^(?:শ্রীমতি|শ্রীমতী|মোছা|মোসা|মোসাম্ম)/.test(cleanTok)) {
      femaleScore += 6;
      hasFemaleSalutation = true;
      continue;
    }

    // স্পষ্ট পুরুষবাচক সম্বোধন ("শ্রী" কেবল স্বতন্ত্র টোকেন হলে, "শ্রীমতী"-তে নয়)
    if (
      MALE_SALUTATION_TOKENS.has(tok) ||
      MALE_SALUTATION_TOKENS.has(cleanTok) ||
      (i === 0 && (tok === 'মোঃ' || cleanTok === 'মো'))
    ) {
      maleScore += 6;
      hasMaleSalutation = true;
      continue;
    }

    // স্ত্রীবাচক নাম/উপাধি
    if (
      FEMALE_NAME_TOKENS.has(cleanTok) ||
      /(?:আক্তার|আখতার|খাতুন|বেগম|সুলতানা|পারভীন|পারভিন|ন্নাহার|দেবী|দাসী)$/.test(cleanTok) ||
      (cleanTok.length >= 4 && /(?:রানী|রাণী|বালা|বতী|মতী|মতি)$/.test(cleanTok) && cleanTok !== 'কেরানী')
    ) {
      femaleScore += 3;
      continue;
    }

    // পুরুষবাচক নাম
    if (
      MALE_NAME_TOKENS.has(cleanTok) ||
      (cleanTok.length >= 4 && /(?:উদ্দীন|উদ্দিন|আহম্মেদ|আহমেদ)$/.test(cleanTok))
    ) {
      maleScore += 2;
    }
  }

  // সম্বোধনের স্পষ্ট অগ্রাধিকার: স্ত্রীবাচক সম্বোধন থাকলে পেছনের পারিবারিক/স্বামীর পদবি পুরুষ ধরবে না
  if (hasFemaleSalutation && !hasMaleSalutation) {
    return {
      gender: 'মহিলা',
      strength: 'strong',
      femaleScore,
      maleScore: 0,
      hasExplicitSalutation: true,
    };
  }
  if (hasMaleSalutation && !hasFemaleSalutation) {
    return {
      gender: 'পুরুষ',
      strength: 'strong',
      femaleScore: 0,
      maleScore,
      hasExplicitSalutation: true,
    };
  }

  if (femaleScore === 0 && maleScore === 0) {
    return {
      gender: null,
      strength: 'none',
      femaleScore: 0,
      maleScore: 0,
      hasExplicitSalutation: false,
    };
  }

  if (femaleScore > maleScore) {
    return {
      gender: 'মহিলা',
      strength: femaleScore >= 3 && maleScore === 0 ? 'strong' : 'weak',
      femaleScore,
      maleScore,
      hasExplicitSalutation: false,
    };
  }
  if (maleScore > femaleScore) {
    return {
      gender: 'পুরুষ',
      strength: maleScore >= 3 && femaleScore === 0 ? 'strong' : 'weak',
      femaleScore,
      maleScore,
      hasExplicitSalutation: false,
    };
  }

  return {
    gender: null,
    strength: 'none',
    femaleScore,
    maleScore,
    hasExplicitSalutation: false,
  };
}

// ============================================================
// ৪. পিডিএফ পার্সিং ও ১২/১৩ কলাম ভোটার ডেটা এক্সট্রাকশন
// ============================================================
const MIGRATED_MARKERS = ['মাইেåট', 'কতÎন', 'মাইগ্রেট', 'কর্তন'] as const;
const RE_ALLOWED_CHARS = /[^\u0980-\u09FF\s,./:\-()0-9]/;

export interface ParsedPdfBatchResult {
  voters: ParsedVoterImportRow[];
  fileSummaries: PdfFileSummary[];
  totalVoters: number;
  maleCount: number;
  femaleCount: number;
  migratedCount: number;
  duplicateCount: number;
  suspiciousRowCount: number;
  genderConflictCount?: number;
  detectedWard: string;
  detectedAreaCode: string;
  detectedVoterArea: string;
}

export interface PdfParseProgress {
  currentFileIndex: number;
  totalFiles: number;
  fileName: string;
  currentPage: number;
  totalPages: number;
  extractedCount: number;
}

function cleanVal(val: string | undefined | null): string {
  return val ? String(val).trim() : '';
}

function isMigratedOrDeletedBlock(rawBlock: string): boolean {
  if (MIGRATED_MARKERS.some((marker) => rawBlock.includes(marker))) {
    return true;
  }
  const converted = bijoyToUnicode(rawBlock);
  return converted.includes('মাইগ্রেট') || converted.includes('কর্তন');
}

interface StagedFileVoter {
  row: Omit<ParsedVoterImportRow, 'gender'>;
  nameAnalysis: VoterNameGenderAnalysis;
  isMigrated: boolean;
}

export async function parseVoterPdfFiles(
  files: File[],
  voteCenterName: string,
  fallbackLocation?: {
    ward?: string;
    voterAreaCode?: string;
  },
  onProgress?: (progress: PdfParseProgress) => void
): Promise<ParsedPdfBatchResult> {
  const safeVoteCenter = sanitizeCsvText(voteCenterName);
  const fallbackWard = sanitizeCsvText(fallbackLocation?.ward ?? '');
  const fallbackAreaCode = sanitizeCsvText(fallbackLocation?.voterAreaCode ?? '');

  const allVoters: ParsedVoterImportRow[] = [];
  const fileSummaries: PdfFileSummary[] = [];
  let maleCount = 0;
  let femaleCount = 0;
  let migratedCount = 0;
  let suspiciousRowCount = 0;
  let genderConflictCount = 0;

  let firstDetectedWard = '';
  let firstDetectedAreaCode = '';
  let firstDetectedVoterArea = '';

  for (let fileIdx = 0; fileIdx < files.length; fileIdx++) {
    const file = files[fileIdx];
    const buffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;

    let fileMigratedCount = 0;

    let coverTextRaw = '';
    if (pdfDoc.numPages >= 1) {
      const coverPage = await pdfDoc.getPage(1);
      coverTextRaw = await extractPageText(coverPage);
    }
    const coverText = bijoyToUnicode(coverTextRaw);
    const coverAnalysis = analyzeCoverAndFileGender(coverText, file.name);

    let ward = '';
    let areaCode = '';
    let voterArea = '';

    const wMatch = coverText.match(/ওয়ার্ড নম্বর.*?\s+([০-৯]+)/);
    if (wMatch) ward = wMatch[1].trim();

    const cMatch = coverText.match(/ভোটার এলাকার (?:নম্বর|কোড)\s*:?\s*([০-৯]{4})/);
    if (cMatch) areaCode = cMatch[1].trim();

    const aMatch = coverText.match(/ভোটার এলাকা\s+(.+?)\s+ভোটার এলাকার/);
    if (aMatch) voterArea = aMatch[1].trim();

    const stagedRows: StagedFileVoter[] = [];
    let fileStrongFemaleVotes = 0;
    let fileStrongMaleVotes = 0;
    let fileWeakFemaleVotes = 0;
    let fileWeakMaleVotes = 0;

    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      onProgress?.({
        currentFileIndex: fileIdx + 1,
        totalFiles: files.length,
        fileName: file.name,
        currentPage: pageNum,
        totalPages: pdfDoc.numPages,
        extractedCount: allVoters.length + stagedRows.length,
      });

      const page = await pdfDoc.getPage(pageNum);
      const rawText = pageNum === 1 ? coverTextRaw : await extractPageText(page);
      if (!rawText.trim()) continue;

      if (!ward) {
        const wm = rawText.match(/ওয়াডÎ নńর[^:]*:\s*([০-৯]+)/);
        if (wm) ward = wm[1].trim();
        else {
          const wmUni = bijoyToUnicode(rawText).match(/ওয়ার্ড নং[^:]*:\s*([০-৯]+)/);
          if (wmUni) ward = wmUni[1].trim();
        }
      }
      if (!areaCode) {
        const cm = rawText.match(/Ïভাটার এলাকার Ïকাড\s*:?\s*([০-৯]{4})/);
        if (cm) areaCode = cm[1].trim();
        else {
          const cmUni = bijoyToUnicode(rawText).match(
            /ভোটার এলাকার (?:কোড|নম্বর)\s*:?\s*([০-৯]{4})/
          );
          if (cmUni) areaCode = cmUni[1].trim();
        }
      }
      if (!voterArea) {
        const am = rawText.match(/Ïভাটার এলাকার নাম\s*:\s*([^\n]+)/);
        if (am) voterArea = bijoyToUnicode(am[1].trim());
      }

      const blocks = rawText.split(/\n(?=[০-৯]{3,4}\.\s*)/);

      for (const rawBlock of blocks) {
        const block = rawBlock.trim();
        if (!block) continue;

        const serialM = block.match(/^([০-৯]{3,4})\./);
        if (!serialM) continue;

        const serial = cleanVal(serialM[1]);
        const effectiveWard = ward || fallbackWard;
        const effectiveAreaCode = areaCode || fallbackAreaCode;

        // মাইগ্রেট বা কর্তন সংক্রান্ত বাধ্যতামূলক নিয়ম:
        // কোনো ব্লক বাদ না দিয়ে ভোটার ক্রমিক ঠিক রেখে ভোটার নাম "মাইগ্রেট/কর্তন" বসাতে হবে
        if (isMigratedOrDeletedBlock(block)) {
          const rawMigratedNameM = block.match(/নাম:\s*([^\n]+)/);
          const migratedNameAnalysis = rawMigratedNameM
            ? analyzeVoterNameGender(bijoyToUnicode(rawMigratedNameM[1].trim()))
            : {
                gender: null,
                strength: 'none' as const,
                femaleScore: 0,
                maleScore: 0,
                hasExplicitSalutation: false,
              };

          const vnoM = block.match(/নং:\s*([০-৯]+)/);
          const fatherM = block.match(/(?:িপতা|পিতা):\s*([^\n]+)/);
          const motherM = block.match(/মাতা:\s*([^\n]+)/);
          const occDobM = block.match(
            /(?:Ïপশা|পেশা):\s*([^\n]*?),\s*(?:জĥ\s*তািরখ|জন্ম\s*তারিখ):\s*([০-৯/]+)/
          );

          const centerIndex = allVoters.length + stagedRows.length + 1;
          const serialNumeric = parseSerialInteger(serial, centerIndex);

          stagedRows.push({
            isMigrated: true,
            nameAnalysis: migratedNameAnalysis,
            row: {
              votingCenter: safeVoteCenter,
              ward: effectiveWard,
              voterSerial: serial,
              centerIndex,
              serialNumeric,
              name: 'মাইগ্রেট/কর্তন',
              voterNo: vnoM ? cleanVal(vnoM[1]) : '',
              fatherName: fatherM ? bijoyToUnicode(fatherM[1].trim()) : '',
              motherName: motherM ? bijoyToUnicode(motherM[1].trim()) : '',
              dateOfBirth: occDobM ? cleanVal(occDobM[2]) : '',
              address: '',
              occupation: occDobM ? bijoyToUnicode(occDobM[1].trim()) : '',
              voterArea,
              voterAreaCode: effectiveAreaCode,
            },
          });

          migratedCount += 1;
          fileMigratedCount += 1;
          continue;
        }

        if (!block.includes('নাম:') || !block.includes('নং:')) {
          continue;
        }

        const nameM = block.match(/নাম:\s*([^\n]+)/);
        const vnoM = block.match(/নং:\s*([০-৯]+)/);
        const fatherM = block.match(/(?:িপতা|পিতা):\s*([^\n]+)/);
        const motherM = block.match(/মাতা:\s*([^\n]+)/);
        const occDobM = block.match(
          /(?:Ïপশা|পেশা):\s*([^\n]*?),\s*(?:জĥ\s*তািরখ|জন্ম\s*তারিখ):\s*([০-৯/]+)/
        );
        const addrM = block.match(/(?:িঠকানা|ঠিকানা):\s*([\s\S]+)/);

        const name = nameM ? bijoyToUnicode(nameM[1].trim()) : '';
        const vno = vnoM ? cleanVal(vnoM[1]) : '';
        const father = fatherM ? bijoyToUnicode(fatherM[1].trim()) : '';
        const mother = motherM ? bijoyToUnicode(motherM[1].trim()) : '';
        const occ = occDobM ? bijoyToUnicode(occDobM[1].trim()) : '';
        const dob = occDobM ? cleanVal(occDobM[2]) : '';

        let addrRaw = addrM ? addrM[1].replace(/\n/g, ' ').trim() : '';
        addrRaw = addrRaw.replace(/\s*[০-৯]+\s*Ïরিজে.*$/, '');
        addrRaw = addrRaw.replace(/\s+[০-৯]+$/, '');
        let addr = bijoyToUnicode(addrRaw);
        addr = addr.replace(/^(?:নাই\s*,?\s*|[,.\s]+)+/, '').trim();

        const centerIndex = allVoters.length + stagedRows.length + 1;
        const serialNumeric = parseSerialInteger(serial, centerIndex);

        if (
          [name, father, mother, addr, occ].some((val) => RE_ALLOWED_CHARS.test(val))
        ) {
          suspiciousRowCount += 1;
        }

        const nameAnalysis = analyzeVoterNameGender(name);
        if (nameAnalysis.gender === 'মহিলা') {
          if (nameAnalysis.strength === 'strong') fileStrongFemaleVotes += 1;
          else fileWeakFemaleVotes += 1;
        } else if (nameAnalysis.gender === 'পুরুষ') {
          if (nameAnalysis.strength === 'strong') fileStrongMaleVotes += 1;
          else fileWeakMaleVotes += 1;
        }

        stagedRows.push({
          isMigrated: false,
          nameAnalysis,
          row: {
            votingCenter: safeVoteCenter,
            ward: effectiveWard,
            voterSerial: serial,
            centerIndex,
            serialNumeric,
            name,
            voterNo: vno,
            fatherName: father,
            motherName: mother,
            dateOfBirth: dob,
            address: addr,
            occupation: occ,
            voterArea,
            voterAreaCode: effectiveAreaCode,
          },
        });
      }
    }

    // কভার পেজ ও ভোটারের নাম বিশ্লেষণ থেকে ফাইল-ভিত্তিক যৌক্তিক লিঙ্গ নির্ধারণ (Consensus Logic)
    const nameFemaleScore = fileStrongFemaleVotes * 2 + fileWeakFemaleVotes;
    const nameMaleScore = fileStrongMaleVotes * 2 + fileWeakMaleVotes;
    const totalStrongNameSignals = fileStrongFemaleVotes + fileStrongMaleVotes;

    let nameConsensusGender: BinaryGender | null = null;
    if (nameFemaleScore > nameMaleScore) nameConsensusGender = 'মহিলা';
    else if (nameMaleScore > nameFemaleScore) nameConsensusGender = 'পুরুষ';

    const nameConsensusDominance =
      totalStrongNameSignals > 0
        ? Math.max(fileStrongFemaleVotes, fileStrongMaleVotes) / totalStrongNameSignals
        : 0;

    let fileDefaultGender: BinaryGender;
    if (coverAnalysis.confidence === 'strong' || coverAnalysis.confidence === 'moderate') {
      // কভার পেজ স্পষ্ট; কেবল নামের সংকেত প্রবলভাবে বিপরীত (যেমন >= ৭৫% এবং ন্যূনতম ৩টি স্পষ্ট সম্বোধন) হলে নামের যৌক্তিক অগ্রাধিকার
      if (
        nameConsensusGender &&
        nameConsensusGender !== coverAnalysis.gender &&
        totalStrongNameSignals >= 3 &&
        nameConsensusDominance >= 0.75
      ) {
        fileDefaultGender = nameConsensusGender;
        genderConflictCount += 1;
        console.warn(
          `[PDF লিঙ্গ সতর্কতা] "${file.name}": কভার পেজের সংকেত (${coverAnalysis.gender}) ও ভোটার নামের অধিকাংশ সংকেত (${nameConsensusGender}) পরস্পরবিরোধী — নামের ভিত্তিতে "${fileDefaultGender}" নির্ধারণ করা হয়েছে।`
        );
      } else {
        fileDefaultGender = coverAnalysis.gender ?? nameConsensusGender ?? 'পুরুষ';
      }
    } else {
      // কভার পেজ অস্পষ্ট বা অনুপস্থিত: ভোটারের নামের সম্বোধন ও প্যাটার্ন থেকে যৌক্তিক সিদ্ধান্ত
      fileDefaultGender = nameConsensusGender ?? coverAnalysis.gender ?? 'পুরুষ';
    }

    let fileMaleRows = 0;
    let fileFemaleRows = 0;

    for (const staged of stagedRows) {
      let resolvedGender: BinaryGender = fileDefaultGender;

      if (staged.isMigrated) {
        // মাইগ্রেট/কর্তন এন্ট্রির ক্ষেত্রে ব্লকে স্পষ্ট সম্বোধন না থাকলে ফাইল/কভার লিঙ্গ বজায় রাখবে
        if (
          staged.nameAnalysis.hasExplicitSalutation &&
          staged.nameAnalysis.gender
        ) {
          resolvedGender = staged.nameAnalysis.gender;
        }
      } else if (
        staged.nameAnalysis.gender &&
        staged.nameAnalysis.gender !== fileDefaultGender &&
        (staged.nameAnalysis.hasExplicitSalutation ||
          (staged.nameAnalysis.strength === 'strong' &&
            coverAnalysis.confidence !== 'strong'))
      ) {
        // কভার/ফাইল ও নির্দিষ্ট ভোটারের স্পষ্ট সম্বোধনের মধ্যে অমিল হলে নামের যৌক্তিক অগ্রাধিকার + সতর্কতা
        resolvedGender = staged.nameAnalysis.gender;
        genderConflictCount += 1;
      }

      if (resolvedGender === 'মহিলা') {
        femaleCount += 1;
        fileFemaleRows += 1;
      } else {
        maleCount += 1;
        fileMaleRows += 1;
      }

      allVoters.push({
        ...staged.row,
        gender: resolvedGender,
      });
    }

    const foundInFile = stagedRows.length;
    const summaryGender: BinaryGender =
      fileFemaleRows > fileMaleRows
        ? 'মহিলা'
        : fileMaleRows > fileFemaleRows
        ? 'পুরুষ'
        : fileDefaultGender;

    const finalFileWard = ward || fallbackWard;
    const finalFileAreaCode = areaCode || fallbackAreaCode;

    if (!firstDetectedWard && finalFileWard) firstDetectedWard = finalFileWard;
    if (!firstDetectedAreaCode && finalFileAreaCode) {
      firstDetectedAreaCode = finalFileAreaCode;
    }
    if (!firstDetectedVoterArea && voterArea) {
      firstDetectedVoterArea = voterArea;
    }

    fileSummaries.push({
      fileName: file.name,
      gender: summaryGender,
      ward: finalFileWard,
      areaCode: finalFileAreaCode,
      voterArea,
      voterCount: foundInFile,
      migratedCount: fileMigratedCount,
    });
  }

  // Count duplicates by (voterNo + gender), ignoring blank migrated rows
  const seenKeys = new Set<string>();
  let duplicateCount = 0;
  for (const row of allVoters) {
    if (!row.voterNo) continue;
    const key = `${row.voterNo}|${row.gender}`;
    if (seenKeys.has(key)) {
      duplicateCount += 1;
    } else {
      seenKeys.add(key);
    }
  }

  return {
    voters: allVoters,
    fileSummaries,
    totalVoters: allVoters.length,
    maleCount,
    femaleCount,
    migratedCount,
    duplicateCount,
    suspiciousRowCount,
    genderConflictCount,
    detectedWard: firstDetectedWard || fallbackWard,
    detectedAreaCode: firstDetectedAreaCode || fallbackAreaCode,
    detectedVoterArea: firstDetectedVoterArea,
  };
}
