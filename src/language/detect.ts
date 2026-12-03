import { franc } from 'franc';
import { normalizeLangCode } from './code';

/**
 * `franc` returns a mix of ISO 639-1, ISO 639-3 and script identifiers.
 * This map covers the codes it can return that need a BCP-47 tag; any other
 * code is already a valid BCP-47 language subtag and is used as-is.
 */
const FRANC_TO_BCP47: Record<string, string> = {
  afr: 'af',
  amh: 'am',
  bam: 'bm',
  bel: 'be',
  ben: 'bn',
  bod: 'bo',
  bos: 'bs',
  bul: 'bg',
  cat: 'ca',
  ces: 'cs',
  cmn: 'zh',
  dan: 'da',
  deu: 'de',
  ell: 'el',
  eng: 'en',
  epo: 'eo',
  ewe: 'ee',
  fin: 'fi',
  fra: 'fr',
  glg: 'gl',
  guj: 'gu',
  hat: 'ht',
  hau: 'ha',
  heb: 'he',
  hin: 'hi',
  hrv: 'hr',
  hun: 'hu',
  hye: 'hy',
  ibo: 'ig',
  ind: 'id',
  ita: 'it',
  jav: 'jv',
  jpn: 'ja',
  kan: 'kn',
  kor: 'ko',
  kat: 'ka',
  kaz: 'kk',
  khm: 'km',
  kin: 'rw',
  kir: 'ky',
  lao: 'lo',
  lin: 'ln',
  lit: 'lt',
  lug: 'lg',
  mal: 'ml',
  mar: 'mr',
  mkd: 'mk',
  mya: 'my',
  ndo: 'ng',
  nld: 'nl',
  nno: 'nn',
  nob: 'nb',
  nya: 'ny',
  pan: 'pa',
  pol: 'pl',
  por: 'pt',
  ron: 'ro',
  run: 'rn',
  rus: 'ru',
  sag: 'sg',
  sin: 'si',
  slk: 'sk',
  slv: 'sl',
  sna: 'sn',
  som: 'so',
  sot: 'st',
  spa: 'es',
  srp: 'sr',
  ssw: 'ss',
  sun: 'su',
  swe: 'sv',
  tam: 'ta',
  tat: 'tt',
  tel: 'te',
  tgk: 'tg',
  tgl: 'tl',
  tha: 'th',
  tir: 'ti',
  tsn: 'tn',
  tso: 'ts',
  tuk: 'tk',
  tur: 'tr',
  uig: 'ug',
  ukr: 'uk',
  urd: 'ur',
  ven: 've',
  vie: 'vi',
  wol: 'wo',
  xho: 'xh',
  yor: 'yo',
  zul: 'zu',
  als: 'sq',
  arb: 'ar',
  azj: 'az',
  ckb: 'ku',
  ekk: 'et',
  khk: 'mn',
  lvs: 'lv',
  npi: 'ne',
  pes: 'fa',
  plt: 'mg',
  prs: 'fa',
  pbu: 'pa',
  qug: 'qu',
  quy: 'qu',
  quz: 'qu',
  src: 'sc',
  swh: 'sw',
  uzn: 'uz',
  ydd: 'yi',
  zlm: 'ms',
};

const MIN_LETTERS = 20;
const CONFIDENT_LETTERS = 60;
const LETTER = /\p{L}/gu;

export interface LanguageDetection {
  code: string | null;
  confident: boolean;
}

/** Maps a `franc` result to a BCP-47 language tag. */
export function mapFrancCode(code: string): string {
  if (!code || code === 'und') {
    return '';
  }
  const key = code.toLowerCase();
  return normalizeLangCode(FRANC_TO_BCP47[key] ?? key);
}

/** Removes Markdown syntax that would otherwise dominate language detection. */
export function stripMarkdownForDetection(markdown: string): string {
  return markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/<[^>\n]+>/g, ' ');
}

/** Detects the language of a Markdown document without contacting a provider. */
export function detectDocumentLanguage(markdown: string): LanguageDetection {
  const text = stripMarkdownForDetection(markdown);
  const matches = text.match(LETTER);
  const letters = matches?.length ?? 0;
  if (letters < MIN_LETTERS) {
    return { code: null, confident: false };
  }
  const code = mapFrancCode(franc(text));
  if (!code) {
    return { code: null, confident: false };
  }
  return { code, confident: letters >= CONFIDENT_LETTERS };
}
