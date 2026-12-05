import { fileIcon, formatAge, formatSize, isLong, linkify } from './format';

describe('Transfer formatting', () => {
  it('formats sizes in the largest unit', () => {
    expect(formatSize(512, 'en')).toBe('512 B');
    expect(formatSize(1536, 'en')).toBe('1.5 KB');
    expect(formatSize(1.2 * 1024 ** 3, 'en')).toBe('1.2 GB');
    expect(formatSize(5 * 1024 ** 3, 'fr')).toBe('5 Go');
    expect(formatSize(250 * 1024 ** 2, 'fr')).toBe('250 Mo');
  });

  it('gives ages, then the date past a week', () => {
    const now = Date.parse('2026-12-05T12:00:00Z');
    expect(formatAge('2026-12-05T11:58:00Z', now, 'en')).toBe('2 min. ago');
    expect(formatAge('2026-12-05T09:00:00Z', now, 'en')).toBe('3 hr. ago');
    expect(formatAge('2026-12-04T10:00:00Z', now, 'en')).toBe('yesterday');
    expect(formatAge('2026-11-01T10:00:00Z', now, 'en')).toBe('Nov 1, 2026');
  });

  it('picks an icon by kind', () => {
    expect(fileIcon('image/jpeg', 'a.jpg')).toBe('image');
    expect(fileIcon('video/mp4', 'a.mp4')).toBe('film');
    expect(fileIcon('audio/mpeg', 'a.mp3')).toBe('music');
    expect(fileIcon('application/octet-stream', 'backup.tar.gz')).toBe('archive');
    expect(fileIcon('application/zip', 'x')).toBe('archive');
    expect(fileIcon('application/pdf', 'a.pdf')).toBe('file');
    expect(fileIcon('', 'notes')).toBe('file');
  });

  it('turns http(s) URLs into links, without trailing punctuation', () => {
    expect(linkify('see https://example.com/a?b=1, then ftp://x.')).toEqual([
      { text: 'see ' },
      { text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { text: ', then ftp://x.' },
    ]);
    expect(linkify('javascript:alert(1)')).toEqual([{ text: 'javascript:alert(1)' }]);
  });

  it('clamps texts past 6 lines or 400 characters', () => {
    expect(isLong('a\nb')).toBe(false);
    expect(isLong('1\n2\n3\n4\n5\n6\n7')).toBe(true);
    expect(isLong('x'.repeat(401))).toBe(true);
  });
});
