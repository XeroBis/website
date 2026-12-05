import { IconName } from '@shared';

/** `1.2 GB` / `1,2 Go`: bytes in the largest unit that keeps the number ≥ 1. */
export function formatSize(bytes: number, language: string): string {
  const units = language === 'fr' ? ['o', 'Ko', 'Mo', 'Go'] : ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : 1;
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value);
  return `${number} ${units[unit]}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "2 min ago", "yesterday"…; the date past a week. */
export function formatAge(iso: string, now: number, language: string): string {
  const then = new Date(iso).getTime();
  const elapsed = Math.max(0, now - then);
  const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto', style: 'short' });
  if (elapsed < MINUTE) return rtf.format(0, 'second');
  if (elapsed < HOUR) return rtf.format(-Math.floor(elapsed / MINUTE), 'minute');
  if (elapsed < DAY) return rtf.format(-Math.floor(elapsed / HOUR), 'hour');
  if (elapsed < 7 * DAY) return rtf.format(-Math.floor(elapsed / DAY), 'day');
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(then);
}

const ARCHIVE = /\.(zip|7z|rar|tar|gz|tgz|bz2|xz)$/i;
/** The icon for a file, from its type, else its extension: documents and the rest share one. */
export function fileIcon(contentType: string, name: string): IconName {
  const type = contentType.toLowerCase();
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'film';
  if (type.startsWith('audio/')) return 'music';
  if (ARCHIVE.test(name) || /zip|compressed|x-tar|x-7z|x-rar/.test(type)) return 'archive';
  return 'file';
}

export interface TextPart {
  text: string;
  href?: string;
}

const URL_RE = /https?:\/\/[^\s<>"]+/g;

/** The text cut into plain parts and links (http/https only). */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    let url = match[0];
    // Punctuation ending a sentence isn't part of the link.
    const trail = /[.,;:!?)\]}'»]+$/.exec(url);
    if (trail) url = url.slice(0, -trail[0].length);
    const start = match.index;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: url, href: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** Long enough to be clamped to 6 lines behind "Show more". */
export function isLong(text: string): boolean {
  return text.split('\n').length > 6 || text.length > 400;
}
