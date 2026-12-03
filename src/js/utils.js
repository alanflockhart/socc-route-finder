/* ════════════════════════════════════════════════════════════════════
   HELPERS — pure utility functions with no side effects
   ════════════════════════════════════════════════════════════════════ */

export function escHtml(s) {
  if (s === null || s === undefined || s === false) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function safe(v) {
  if (v === null || v === undefined || v === false || v === true) return '';
  return String(v).trim();
}

export function safeNum(v) {
  const n = parseFloat(v);
  return isNaN(n) ? 0 : n;
}

export function normaliseDir(d) {
  const s = safe(d).toUpperCase().replace(/\s/g, '');
  if (s.includes('/')) return s.split('/')[0];
  return s;
}

export function slugify(name) {
  return safe(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function distBadgeClass(mi) {
  if (mi < 25) return 'badge-dist-green';
  if (mi <= 40) return 'badge-dist-amber';
  return 'badge-dist-red';
}

const COMPASS_DIRS = new Set(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);

export function dirBadgeClass(dir) {
  const norm = normaliseDir(dir);
  return COMPASS_DIRS.has(norm) ? `badge-dir-${norm}` : '';
}

export function hasRoadwork(notes) {
  return notes && /pothole|roadworks/i.test(notes);
}

export function typeBadgeInfo(type) {
  const t = safe(type).toLowerCase();
  if (t === 'gravel') return { cls: 'badge-type-gravel', icon: '🏕' };
  if (t === 'mtb') return { cls: 'badge-type-mtb', icon: '🚵' };
  return { cls: 'badge-type-road', icon: '🚴' };
}

/**
 * Validate URL safety against XSS / dangerous schemes.
 * Allows http:, https:, and relative paths (/, ./, ../, gpx/..., etc.).
 * Blocks protocol-relative //, javascript:, data:, vbscript:, file:, blob:, control chars.
 */
export function safeUrl(url) {
  if (typeof url !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const cleaned = url.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!cleaned) return '';
  if (/^[/\\]{2}/.test(cleaned)) return '';

  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return '';
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      return cleaned;
    } catch {
      return '';
    }
  }

  return cleaned;
}

/**
 * Convert GPX URLs (relative, legacy Netlify, GitHub blob, Google Drive, Dropbox)
 * to fetchable direct/local URLs aligned with Vite's BASE_URL.
 */
export function normaliseGpxUrl(url, baseUrl = import.meta.env?.BASE_URL || '/socc-route-finder/') {
  if (!url || typeof url !== 'string') return url;
  // eslint-disable-next-line no-control-regex
  const trimmed = url.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!trimmed) return '';

  const normBase = (baseUrl || '/socc-route-finder/').replace(/\/?$/, '/');

  // Block unsafe schemes / protocol-relative URLs (including /\ and \\ variants)
  if (/^[/\\]{2}/.test(trimmed) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    if (!safeUrl(trimmed)) return '';
  }

  // Already normalised under normBase + gpx/
  if (trimmed.startsWith(`${normBase}gpx/`)) {
    return trimmed;
  }

  // Local / relative GPX paths: gpx/..., ./gpx/..., /gpx/..., public/gpx/..., ./public/gpx/..., /public/gpx/...
  const localGpxMatch = trimmed.match(/^(?:\.?\/)?(?:public\/)?gpx\/(.+)$/i);
  if (localGpxMatch) {
    return `${normBase}gpx/${localGpxMatch[1]}`;
  }

  // Legacy Netlify URLs pointing to /gpx/... or /public/gpx/...
  const netlifyMatch = trimmed.match(
    /^https?:\/\/socc-route-finder\.netlify\.app\/(?:public\/)?gpx\/(.+)$/i
  );
  if (netlifyMatch) {
    return `${normBase}gpx/${netlifyMatch[1]}`;
  }

  // GitHub blob URL -> raw.githubusercontent.com
  const ghBlobMatch = trimmed.match(
    /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i
  );
  if (ghBlobMatch) {
    const [, owner, repo, branch, filePath] = ghBlobMatch;
    return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
  }

  // Google Drive share link -> direct download
  const driveMatch = trimmed.match(/drive\.google\.com\/file\/d\/([^/]+)/);
  if (driveMatch) {
    return `https://drive.google.com/uc?export=download&id=${driveMatch[1]}`;
  }
  const driveOpenMatch = trimmed.match(/drive\.google\.com\/open\?id=([^&]+)/);
  if (driveOpenMatch) {
    return `https://drive.google.com/uc?export=download&id=${driveOpenMatch[1]}`;
  }

  // Dropbox share link -> CORS-friendly direct download via dl.dropboxusercontent.com
  if (trimmed.includes('dropbox.com')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname === 'www.dropbox.com' || parsed.hostname === 'dropbox.com') {
        parsed.hostname = 'dl.dropboxusercontent.com';
      }
      parsed.searchParams.delete('dl');
      parsed.searchParams.delete('st');
      return parsed.toString();
    } catch {
      return trimmed
        .replace('www.dropbox.com', 'dl.dropboxusercontent.com')
        .replace(/[?&]dl=[01]/, '')
        .replace(/&st=[^&]*/, '');
    }
  }

  return trimmed;
}

/**
 * RFC 4180 CSV parser handling quoted fields, escaped quotes (""),
 * embedded newlines inside quotes, and CRLF/LF/CR line endings.
 * @param {string} csv
 * @returns {Array<Array<string>>}
 */
export function parseCsvRows(csv) {
  if (!csv || typeof csv !== 'string') return [];
  const text = csv.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQ = false;
        }
      } else {
        cur += c;
      }
    } else {
      if (c === '"') {
        inQ = true;
      } else if (c === ',') {
        row.push(cur);
        cur = '';
      } else if (c === '\r' || c === '\n') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cur);
        cur = '';
        if (row.length > 1 || row[0] !== '') {
          rows.push(row);
        }
        row = [];
      } else {
        cur += c;
      }
    }
  }

  if (cur !== '' || row.length > 0) {
    row.push(cur);
    if (row.length > 1 || row[0] !== '') {
      rows.push(row);
    }
  }

  return rows;
}
