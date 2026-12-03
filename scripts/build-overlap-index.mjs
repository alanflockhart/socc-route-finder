import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { haversineMetres } from '../src/js/gpx-parser.js';

const METRES_PER_MILE = 1609.344;
const DEFAULT_SPACING_MILES = 0.1;

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

function round2(n) {
  return Math.round(n * 1e2) / 1e2;
}

/**
 * Strip CDATA wrappers (preserving literal contents) and decode standard XML
 * named and numeric (decimal/hex) character entities in a single pass.
 *
 * @param {string} str
 * @returns {string}
 */
export function decodeXmlEntities(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+|<)/g, (match, cdata) => {
    if (cdata !== undefined) return cdata;
    return match.replace(
      /&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-fA-F]+));/g,
      (ent, name, dec, hex) => {
        if (dec !== undefined) {
          const cp = parseInt(dec, 10);
          return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
            ? String.fromCodePoint(cp)
            : ent;
        }
        if (hex !== undefined) {
          const cp = parseInt(hex, 16);
          return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
            ? String.fromCodePoint(cp)
            : ent;
        }
        switch (name) {
          case 'lt':
            return '<';
          case 'gt':
            return '>';
          case 'quot':
            return '"';
          case 'apos':
            return "'";
          case 'amp':
            return '&';
          default:
            return ent;
        }
      }
    );
  });
}

/**
 * Resample raw cumulative-mile points so consecutive samples are spaced at most
 * `spacingMiles` apart using linear interpolation, preserving start and end.
 *
 * @param {Array<{ lat: number, lon: number, cumMiles: number }>} rawPoints
 * @param {number} [spacingMiles=0.1]
 * @returns {Array<[number, number, number]>}
 */
export function resampleSamples(rawPoints, spacingMiles = DEFAULT_SPACING_MILES) {
  if (!Array.isArray(rawPoints) || rawPoints.length === 0) return [];
  const step = Number.isFinite(spacingMiles) && spacingMiles > 0 ? spacingMiles : DEFAULT_SPACING_MILES;

  const first = rawPoints[0];
  const last = rawPoints[rawPoints.length - 1];
  const totalMiles = last.cumMiles;
  const samples = [[round5(first.lat), round5(first.lon), 0]];

  let k = 1;
  for (let i = 1; i < rawPoints.length; i++) {
    const p0 = rawPoints[i - 1];
    const p1 = rawPoints[i];
    const d0 = p0.cumMiles;
    const d1 = p1.cumMiles;

    while (true) {
      const target = k * step;
      if (target >= totalMiles - 1e-9 || d1 < target - 1e-9) break;
      const t = d1 > d0 ? Math.max(0, Math.min(1, (target - d0) / (d1 - d0))) : 0;
      const lat = p0.lat + t * (p1.lat - p0.lat);
      const lon = p0.lon + t * (p1.lon - p0.lon);
      samples.push([round5(lat), round5(lon), round2(target)]);
      k++;
    }
  }

  const totalRounded = round2(totalMiles);
  const lastSample = samples[samples.length - 1];
  if (totalMiles > 0 && lastSample[2] < totalRounded - 1e-4) {
    samples.push([round5(last.lat), round5(last.lon), totalRounded]);
  }

  return samples;
}

function extractTagName(xmlText, containerTag, childStripRegex) {
  const containerRe = new RegExp(`<${containerTag}\\b[^>]*>([\\s\\S]*?)<\\/${containerTag}>`, 'i');
  const containerMatch = xmlText.match(containerRe);
  if (!containerMatch) return '';
  let inner = containerMatch[1];
  if (childStripRegex) {
    inner = inner.replace(childStripRegex, '');
  }
  const nameMatch = inner.match(/<name\b[^>]*>([\s\S]*?)<\/name>/i);
  if (!nameMatch) return '';
  return decodeXmlEntities(nameMatch[1]).trim();
}

function extractPoints(xmlText, tagName) {
  const pts = [];
  const ptRe = new RegExp(`<${tagName}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${tagName}>)`, 'gi');
  let match;
  while ((match = ptRe.exec(xmlText)) !== null) {
    const attrs = match[1] || '';
    const body = match[2] || '';
    const latMatch = attrs.match(/\blat\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const lonMatch = attrs.match(/\blon\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!latMatch || !lonMatch) continue;

    const lat = parseFloat(latMatch[1] ?? latMatch[2]);
    const lon = parseFloat(lonMatch[1] ?? lonMatch[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;

    let ele = null;
    if (body) {
      const eleMatch = body.match(/<ele\b[^>]*>([\s\S]*?)<\/ele>/i);
      if (eleMatch) {
        const parsedEle = parseFloat(eleMatch[1]);
        if (Number.isFinite(parsedEle)) {
          ele = parsedEle;
        }
      }
    }

    pts.push({ lat, lon, ele });
  }
  return pts;
}

/**
 * Parse a GPX XML string into an overlap track index entry without DOMParser.
 * Returns null if fewer than 2 valid track/route points are found.
 *
 * @param {string} xmlText
 * @param {string} filename
 * @param {number} [spacingMiles=0.1]
 * @returns {{
 *   garminId: string,
 *   name: string,
 *   totalMiles: number,
 *   ascentMetres: number,
 *   start: [number, number],
 *   end: [number, number],
 *   samples: Array<[number, number, number]>
 * } | null}
 */
export function parseGpxForIndex(xmlText, filename, spacingMiles = DEFAULT_SPACING_MILES) {
  if (typeof xmlText !== 'string' || xmlText.trim() === '') return null;

  let rawPts = extractPoints(xmlText, 'trkpt');
  if (rawPts.length < 2) {
    rawPts = extractPoints(xmlText, 'rtept');
  }
  if (rawPts.length < 2) return null;

  let cumDistM = 0;
  let totalAscentM = 0;
  let elevAccum = 0;
  let prevEle = null;

  const cumPoints = [];
  for (let i = 0; i < rawPts.length; i++) {
    const pt = rawPts[i];
    if (i > 0) {
      const prev = rawPts[i - 1];
      cumDistM += haversineMetres(prev.lat, prev.lon, pt.lat, pt.lon);
    }

    if (pt.ele !== null) {
      if (prevEle !== null) {
        const diff = pt.ele - prevEle;
        if ((elevAccum >= 0 && diff >= 0) || (elevAccum <= 0 && diff <= 0)) {
          elevAccum += diff;
        } else {
          if (elevAccum > 2) totalAscentM += elevAccum;
          elevAccum = diff;
        }
      }
      prevEle = pt.ele;
    }

    cumPoints.push({
      lat: pt.lat,
      lon: pt.lon,
      cumMiles: cumDistM / METRES_PER_MILE,
    });
  }

  if (elevAccum > 2) totalAscentM += elevAccum;

  const samples = resampleSamples(cumPoints, spacingMiles);
  const totalMiles = round2(cumDistM / METRES_PER_MILE);
  const start = [round5(rawPts[0].lat), round5(rawPts[0].lon)];
  const end = [round5(rawPts[rawPts.length - 1].lat), round5(rawPts[rawPts.length - 1].lon)];
  const garminMatch = String(filename || '').match(/^COURSE_(\d+)/);
  const garminId = garminMatch ? garminMatch[1] : '';

  const trkName = extractTagName(xmlText, 'trk', /<trkseg\b[\s\S]*?<\/trkseg>/gi);
  const rteName = extractTagName(xmlText, 'rte', /<rtept\b[\s\S]*?<\/rtept>/gi);
  const metaName = extractTagName(xmlText, 'metadata');
  const fallbackName = String(filename || '').replace(/\.gpx$/i, '');
  const name = trkName || rteName || metaName || fallbackName;

  return {
    garminId,
    name,
    totalMiles,
    ascentMetres: Math.round(totalAscentM),
    start,
    end,
    samples,
  };
}

/**
 * Build the GPX track overlap index from a directory of .gpx files and write it
 * to `outFile`.
 *
 * @param {{ gpxDir?: string, outFile?: string, spacingMiles?: number }} [opts]
 * @returns {{ version: number, generatedAt: string, sampleSpacingMiles: number, routes: Record<string, object> }}
 */
export function buildOverlapIndex({
  gpxDir,
  outFile,
  spacingMiles = DEFAULT_SPACING_MILES,
} = {}) {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');
  const resolvedGpxDir = gpxDir || join(repoRoot, 'public', 'gpx');
  const resolvedOutFile = outFile || join(repoRoot, 'public', 'data', 'gpx-tracks-index.json');

  const files = readdirSync(resolvedGpxDir)
    .filter((f) => /\.gpx$/i.test(f))
    .sort((a, b) => a.localeCompare(b, 'en'));

  const routes = {};
  for (const filename of files) {
    const fullPath = join(resolvedGpxDir, filename);
    const xmlText = readFileSync(fullPath, 'utf8');
    const entry = parseGpxForIndex(xmlText, filename, spacingMiles);
    if (!entry) {
      console.warn(`[build-overlap-index] Skipping ${filename}: fewer than 2 valid track points`);
      continue;
    }
    routes[filename] = entry;
  }

  const index = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sampleSpacingMiles: spacingMiles,
    routes,
  };

  mkdirSync(dirname(resolvedOutFile), { recursive: true });
  writeFileSync(resolvedOutFile, JSON.stringify(index), 'utf8');
  return index;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const index = buildOverlapIndex();
  const count = Object.keys(index.routes).length;
  console.log(`Built GPX overlap index with ${count} routes.`);
}
