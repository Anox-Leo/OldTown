export const PAGE_HOST = 'oldtown-app.netlify.app';
export const VERSION = '1.4.0';
const RELEASE = `https://github.com/Anox-Leo/OldTown/releases/download/v${VERSION}`;
export const APK_URL = `${RELEASE}/oldtown-v${VERSION}.apk`;
export const XPI_URL = `${RELEASE}/oldtown.xpi`;
export const UPDATES_PATH = '/firefox-updates.json';
export const FIREFOX_READY = true;
export const STORE_URL =
  'https://chromewebstore.google.com/detail/hfndliclmlfjgflbncekdpndcohninii';

export const KNOWN_NETWORKS = ['fb039dd2076fd77faadb237012e456b4'];

const MAX_TEXT_BYTES = 8 * 1024;
const MAX_NAME_CHARS = 32;
const APP_PREFIX = 'oldtown://invite?';
const PAGE_LINK = /^https:\/\/[^/?#]+(?:\/[^?#]*)?\/i\/?(?:\?[^#]*)?#(.*)$/;
const EDGE = '<>"\'«»()\\[\\].,;:!?';
const EDGES = new RegExp(`^[${EDGE}]+|[${EDGE}]+$`, 'g');
const CODE_PREFIX = 'ot2-';
const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const CODE_BYTES = 43;
const CODE_VERSION = 1;
const ANCHOR_BYTES = 16;
const CONTROL_OR_INVISIBLE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u200b-\u200f\u202a-\u202e\u2060-\u2069\u2800\u3164\ufeff\uffa0]/;
const LIKE_AN_ADDRESS = /[/:@]|\.[\p{Alphabetic}\p{N}]{2}/u;
const STACKED_MARKS = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{3}/;
const OLDEST_BLOCKED_ANDROID = 1;
const NEWEST_BLOCKED_ANDROID = 12;
const OLDEST_FIREFOX = 153;

export function escape(text) {
  let out = '';
  for (const byte of new TextEncoder().encode(text)) {
    const char = String.fromCharCode(byte);
    out += /[A-Za-z0-9\-._~:/]/.test(char)
      ? char
      : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

export function unescape(text) {
  const input = new TextEncoder().encode(text);
  const bytes = [];
  for (let i = 0; i < input.length; i++) {
    if (input[i] !== 0x25) {
      bytes.push(input[i]);
      continue;
    }
    const hex = String.fromCharCode(...input.slice(i + 1, i + 3));
    if (!/^[0-9a-f]{2}$/i.test(hex)) return null;
    bytes.push(parseInt(hex, 16));
    i += 2;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

export function validCode(code) {
  const text = code.trim();
  if (text.slice(0, CODE_PREFIX.length).toLowerCase() !== CODE_PREFIX) return false;
  const digits = [...text.slice(CODE_PREFIX.length).replace(/[ -]/g, '').toLowerCase()].map((c) =>
    CODE_ALPHABET.indexOf(c),
  );
  if (digits.includes(-1) || digits.length !== Math.ceil((CODE_BYTES * 8) / 5)) return false;
  const version = (digits[0] << 3) | (digits[1] >> 2);
  const unusedBits = digits.length * 5 - CODE_BYTES * 8;
  return version === CODE_VERSION && (digits.at(-1) & ((1 << unusedBits) - 1)) === 0;
}

export function networkOf(code) {
  const bytes = [];
  let bits = 0;
  let held = 0;
  for (const char of code.trim().slice(CODE_PREFIX.length).replace(/[ -]/g, '').toLowerCase()) {
    bits = ((bits << 5) | CODE_ALPHABET.indexOf(char)) & 0xfff;
    held += 5;
    if (held < 8) continue;
    held -= 8;
    bytes.push((bits >> held) & 0xff);
  }
  return bytes
    .slice(-ANCHOR_BYTES)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function isKnownNetwork(code, networks = KNOWN_NETWORKS) {
  return networks.length === 0 || networks.includes(networkOf(code));
}

export function validName(name) {
  return (
    name !== '' &&
    name.trim() === name &&
    [...name].length <= MAX_NAME_CHARS &&
    !CONTROL_OR_INVISIBLE.test(name) &&
    !LIKE_AN_ADDRESS.test(name) &&
    !STACKED_MARKS.test(name)
  );
}

export function readQuery(query) {
  const values = {};
  for (const pair of query.split('&')) {
    const equals = pair.indexOf('=');
    if (equals < 0) continue;
    const key = pair.slice(0, equals);
    const value = unescape(pair.slice(equals + 1));
    if (value === null && (key === 's' || key === 'c')) return null;
    values[key] = value;
  }
  const name = (value) => (value != null && validName(value) ? value : null);
  if (!values.s || !values.c || !validCode(values.c)) return null;
  return { server: values.s, code: values.c, host: name(values.h), guest: name(values.g) };
}

export function parseInvite(text) {
  const link = text.trim();
  if (link.startsWith(APP_PREFIX)) return readQuery(link.slice(APP_PREFIX.length));
  const page = PAGE_LINK.exec(link);
  return page && readQuery(page[1]);
}

export function findInvite(text) {
  const bytes = new TextEncoder().encode(text).slice(0, MAX_TEXT_BYTES);
  for (const word of new TextDecoder().decode(bytes).split(/\s+/)) {
    const invite = parseInvite(word.replace(EDGES, ''));
    if (invite) return invite;
  }
  return null;
}

function query({ server, code, host, guest }) {
  const pairs = [`s=${escape(server)}`, `c=${escape(code)}`];
  if (host) pairs.push(`h=${escape(host)}`);
  if (guest) pairs.push(`g=${escape(guest)}`);
  return pairs.join('&');
}

export function appLink(invite) {
  return APP_PREFIX + query(invite);
}

export function pageLink(page, invite) {
  return `${page}#${query(invite)}`;
}

export function route({ invite, userAgent, maxTouchPoints = 0, androidMajor = null }) {
  if (!invite) return 'incomplete';
  if (!isKnownNetwork(invite.code)) return 'unknown';
  if (/iPhone|iPad/.test(userAgent)) return 'iphone';
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return 'iphone';
  if (/FBAN|FBAV|Instagram|; wv\)/.test(userAgent)) return 'inapp';
  if (!/Android/.test(userAgent)) return 'computer';
  if (androidMajor >= OLDEST_BLOCKED_ANDROID && androidMajor <= NEWEST_BLOCKED_ANDROID) {
    return 'old-android';
  }
  return 'android';
}

export function browserFamily(userAgent) {
  if (/Firefox\//.test(userAgent)) return 'firefox';
  return /Chrome\/|Chromium\//.test(userAgent) ? 'chromium' : 'other';
}

export function browserName(userAgent) {
  if (browserFamily(userAgent) === 'firefox') return 'Firefox';
  if (/Edg\//.test(userAgent)) return 'Edge';
  return /OPR\//.test(userAgent) ? 'Opera' : 'Chrome';
}

export function isOldFirefox(userAgent) {
  return Number(/Firefox\/(\d+)/.exec(userAgent)?.[1]) < OLDEST_FIREFOX;
}

export async function androidMajor(userAgentData, timeoutMs = 500) {
  if (!userAgentData?.getHighEntropyValues) return null;
  const late = new Promise((resolve) => setTimeout(resolve, timeoutMs, null));
  try {
    const values = await Promise.race([
      userAgentData.getHighEntropyValues(['platformVersion']),
      late,
    ]);
    const major = /^\d+/.exec(values?.platformVersion ?? '');
    return major ? Number(major[0]) : null;
  } catch {
    return null;
  }
}
