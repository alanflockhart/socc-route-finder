import { describe, it, expect } from 'vitest';
import {
  escHtml,
  safe,
  safeNum,
  normaliseDir,
  slugify,
  distBadgeClass,
  dirBadgeClass,
  hasRoadwork,
  normaliseGpxUrl,
  safeUrl,
  parseCsvRows,
  typeBadgeInfo,
} from '../utils.js';

describe('escHtml', () => {
  it('escapes ampersands, angle brackets, and double quotes', () => {
    expect(escHtml('a & b')).toBe('a &amp; b');
    expect(escHtml('<script>')).toBe('&lt;script&gt;');
    expect(escHtml('"hello"')).toBe('&quot;hello&quot;');
    expect(escHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });

  it('handles null, undefined, false, numbers, and plain strings', () => {
    expect(escHtml(null)).toBe('');
    expect(escHtml(undefined)).toBe('');
    expect(escHtml(false)).toBe('');
    expect(escHtml(42)).toBe('42');
    expect(escHtml('hello world')).toBe('hello world');
    expect(escHtml('')).toBe('');
  });
});

describe('safe', () => {
  it('handles booleans, nullish, numbers, and trimming', () => {
    expect(safe(null)).toBe('');
    expect(safe(undefined)).toBe('');
    expect(safe(false)).toBe('');
    expect(safe(true)).toBe('');
    expect(safe('  hello  ')).toBe('hello');
    expect(safe(42)).toBe('42');
    expect(safe('Road')).toBe('Road');
    expect(safe('')).toBe('');
  });
});

describe('safeNum', () => {
  it('parses numbers and returns 0 on non-numeric inputs', () => {
    expect(safeNum('42')).toBe(42);
    expect(safeNum('3.14')).toBe(3.14);
    expect(safeNum('abc')).toBe(0);
    expect(safeNum(null)).toBe(0);
    expect(safeNum(undefined)).toBe(0);
    expect(safeNum('')).toBe(0);
    expect(safeNum(99)).toBe(99);
    expect(safeNum('42.5 miles')).toBe(42.5);
  });
});

describe('normaliseDir', () => {
  it('normalises casing, whitespace, slashes, and nullish values', () => {
    expect(normaliseDir('ne')).toBe('NE');
    expect(normaliseDir(' N E ')).toBe('NE');
    expect(normaliseDir('NW/SE')).toBe('NW');
    expect(normaliseDir(null)).toBe('');
    expect(normaliseDir(undefined)).toBe('');
    expect(normaliseDir('S')).toBe('S');
    expect(normaliseDir('sw/ne')).toBe('SW');
  });
});

describe('slugify', () => {
  it('slugifies route names and guards null/non-string inputs', () => {
    expect(slugify('Hello')).toBe('hello');
    expect(slugify('Hello World')).toBe('hello-world');
    expect(slugify('Foo & Bar!')).toBe('foo-bar');
    expect(slugify('--hello--')).toBe('hello');
    expect(slugify('Ely Cathedral Loop')).toBe('ely-cathedral-loop');
    expect(slugify('a   b...c')).toBe('a-b-c');
    expect(slugify(null)).toBe('');
    expect(slugify(undefined)).toBe('');
    expect(slugify(123)).toBe('123');
  });
});

describe('distBadgeClass & dirBadgeClass & hasRoadwork & typeBadgeInfo', () => {
  it('returns correct distance badge classes', () => {
    expect(distBadgeClass(10)).toBe('badge-dist-green');
    expect(distBadgeClass(25)).toBe('badge-dist-amber');
    expect(distBadgeClass(40)).toBe('badge-dist-amber');
    expect(distBadgeClass(41)).toBe('badge-dist-red');
  });

  it('returns direction badge class for valid compass points and rejects non-compass/XSS inputs', () => {
    expect(dirBadgeClass('SW')).toBe('badge-dir-SW');
    expect(dirBadgeClass('ne')).toBe('badge-dir-NE');
    expect(dirBadgeClass('"onmouseover="alert(1)')).toBe('');
    expect(dirBadgeClass('<svg>')).toBe('');
    expect(dirBadgeClass('CIRCULAR')).toBe('');
  });

  it('detects roadwork keywords case-insensitively', () => {
    expect(hasRoadwork('Watch for Pothole near bridge')).toBeTruthy();
    expect(hasRoadwork('Roadworks on A14')).toBeTruthy();
    expect(hasRoadwork('Nice scenic route')).toBeFalsy();
    expect(hasRoadwork(null)).toBeFalsy();
  });

  it('returns badge class and icon for Road, Gravel, and MTB', () => {
    expect(typeBadgeInfo('Road')).toEqual({ cls: 'badge-type-road', icon: '🚴' });
    expect(typeBadgeInfo('Gravel')).toEqual({ cls: 'badge-type-gravel', icon: '🏕' });
    expect(typeBadgeInfo('MTB')).toEqual({ cls: 'badge-type-mtb', icon: '🚵' });
    expect(typeBadgeInfo('mtb')).toEqual({ cls: 'badge-type-mtb', icon: '🚵' });
  });
});

describe('safeUrl', () => {
  it('allows http, https, and relative paths', () => {
    expect(safeUrl('https://connect.garmin.com/modern/course/1')).toBe(
      'https://connect.garmin.com/modern/course/1'
    );
    expect(safeUrl('http://example.com/route.gpx')).toBe('http://example.com/route.gpx');
    expect(safeUrl('/socc-route-finder/gpx/route.gpx')).toBe('/socc-route-finder/gpx/route.gpx');
    expect(safeUrl('./gpx/route.gpx')).toBe('./gpx/route.gpx');
    expect(safeUrl('gpx/route.gpx')).toBe('gpx/route.gpx');
    expect(safeUrl('public/gpx/route.gpx')).toBe('public/gpx/route.gpx');
  });

  it('blocks dangerous schemes, control chars, and protocol-relative URLs', () => {
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('  JaVaScRiPt:alert(1)  ')).toBe('');
    expect(safeUrl('java\nscript:alert(1)')).toBe('');
    expect(safeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(safeUrl('vbscript:msgbox(1)')).toBe('');
    expect(safeUrl('file:///etc/passwd')).toBe('');
    expect(safeUrl('blob:https://example.com/123')).toBe('');
    expect(safeUrl('//evil.example/xss.js')).toBe('');
    expect(safeUrl('/\\evil.example/xss.js')).toBe('');
    expect(safeUrl('\\/evil.example/xss.js')).toBe('');
    expect(safeUrl('\\\\evil.example\\xss.js')).toBe('');
    expect(safeUrl(null)).toBe('');
    expect(safeUrl('')).toBe('');
  });
});

describe('normaliseGpxUrl', () => {
  it('converts Google Drive share link to direct download', () => {
    const input = 'https://drive.google.com/file/d/ABC123/view?usp=sharing';
    expect(normaliseGpxUrl(input)).toBe('https://drive.google.com/uc?export=download&id=ABC123');
  });

  it('converts Dropbox link to dl.dropboxusercontent.com preserving other query params', () => {
    const input = 'https://www.dropbox.com/s/abc/route.gpx?dl=0&rlkey=keepme&st=xyz123';
    const result = normaliseGpxUrl(input);
    expect(result).toBe('https://dl.dropboxusercontent.com/s/abc/route.gpx?rlkey=keepme');
  });

  it('normalises local, relative, public/gpx, and legacy Netlify paths against baseUrl', () => {
    expect(normaliseGpxUrl('gpx/loop.gpx', '/socc-route-finder/')).toBe(
      '/socc-route-finder/gpx/loop.gpx'
    );
    expect(normaliseGpxUrl('./gpx/loop.gpx', '/socc-route-finder/')).toBe(
      '/socc-route-finder/gpx/loop.gpx'
    );
    expect(normaliseGpxUrl('/gpx/loop.gpx', '/socc-route-finder/')).toBe(
      '/socc-route-finder/gpx/loop.gpx'
    );
    expect(normaliseGpxUrl('public/gpx/loop.gpx', '/socc-route-finder/')).toBe(
      '/socc-route-finder/gpx/loop.gpx'
    );
    expect(
      normaliseGpxUrl('https://socc-route-finder.netlify.app/gpx/loop.gpx', '/socc-route-finder/')
    ).toBe('/socc-route-finder/gpx/loop.gpx');
    expect(normaliseGpxUrl('/socc-route-finder/gpx/loop.gpx', '/socc-route-finder/')).toBe(
      '/socc-route-finder/gpx/loop.gpx'
    );
  });

  it('converts GitHub blob URLs to raw.githubusercontent.com', () => {
    const blobUrl = 'https://github.com/org/socc-route-finder/blob/main/public/gpx/loop.gpx';
    expect(normaliseGpxUrl(blobUrl)).toBe(
      'https://raw.githubusercontent.com/org/socc-route-finder/main/public/gpx/loop.gpx'
    );
  });

  it('blocks unsafe schemes and protocol-relative backslash bypasses while preserving falsy input as-is', () => {
    expect(normaliseGpxUrl('javascript:alert(1)')).toBe('');
    expect(normaliseGpxUrl('//evil.example/r.gpx')).toBe('');
    expect(normaliseGpxUrl('/\\evil.example/r.gpx')).toBe('');
    expect(normaliseGpxUrl('\\/evil.example/r.gpx')).toBe('');
    expect(normaliseGpxUrl('\\\\evil.example\\r.gpx')).toBe('');
    expect(normaliseGpxUrl(null)).toBe(null);
    expect(normaliseGpxUrl('')).toBe('');
    expect(normaliseGpxUrl(undefined)).toBe(undefined);
    expect(normaliseGpxUrl('  https://example.com/r.gpx  ')).toBe('https://example.com/r.gpx');
  });
});

describe('parseCsvRows', () => {
  it('parses RFC 4180 quotes, escaped quotes, embedded newlines, and CRLF', () => {
    const csv = '\uFEFF"Col, A",Col B\r\n"Hello ""World""","Line 1\nLine 2"\r\nPlain,42\r\n';
    expect(parseCsvRows(csv)).toEqual([
      ['Col, A', 'Col B'],
      ['Hello "World"', 'Line 1\nLine 2'],
      ['Plain', '42'],
    ]);
  });
});
