import { CONFIG, DEFIB_CLUSTER_RADIUS_M } from './config.js';
import { escHtml } from './utils.js';
import { state } from './state.js';
import { dbg } from './api.js';

/* ════════════════════════════════════════════════════════════════════
   DEFIBRILLATORS (AED) — OpenStreetMap Overpass API
   One marker per settlement cluster; 24-hour localStorage cache.
   ════════════════════════════════════════════════════════════════════ */
const DEFIB_CACHE_KEY = 'socc_defibs_cache';
const DEFIB_CACHE_TTL = 24 * 60 * 60 * 1000;

// Cambridgeshire bounding box: south, west, north, east
const CAMBS_BBOX = '51.9,-0.6,52.6,0.5';

export let masterDefibLayer = null;
let _defibs = [];
let _defibs_loaded = false;

let _getMasterMap = () => null;
export function setDefibMapRef(fn) { _getMasterMap = fn; }

/* ── Haversine distance (metres) ── */
function distM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/* ── Extract the best settlement label from OSM tags ── */
function settlementLabel(tags) {
  return tags['addr:village'] || tags['addr:hamlet'] || tags['addr:town'] ||
         tags['addr:suburb'] || tags['addr:city'] || '';
}

/* ── Cluster OSM nodes into one-per-settlement groups ──
   Strategy: group by named settlement first (addr:village / addr:hamlet etc),
   then proximity-cluster any remaining untagged nodes. This prevents adjacent
   settlements like Longstanton and Northstowe from being merged together. ── */
export function clusterNodes(nodes) {
  const clusters = [];
  const untagged = [];

  // Pass 1 — group nodes that carry a settlement address tag
  const bySettlement = new Map();
  for (const node of nodes) {
    const label = settlementLabel(node.tags || {});
    if (label) {
      if (!bySettlement.has(label)) bySettlement.set(label, []);
      bySettlement.get(label).push(node);
    } else {
      untagged.push(node);
    }
  }

  for (const [label, members] of bySettlement) {
    const lat = members.reduce((s, n) => s + n.lat, 0) / members.length;
    const lon = members.reduce((s, n) => s + n.lon, 0) / members.length;
    clusters.push({ lat, lon, count: members.length, label });
  }

  // Pass 2 — absorb untagged nodes into a nearby named cluster if within radius,
  // then proximity-cluster any that remain among themselves
  const stillUntagged = [];
  for (const node of untagged) {
    let absorbed = false;
    for (const cluster of clusters) {
      if (distM(node.lat, node.lon, cluster.lat, cluster.lon) <= DEFIB_CLUSTER_RADIUS_M) {
        cluster.count += 1;
        absorbed = true;
        break;
      }
    }
    if (!absorbed) stillUntagged.push(node);
  }

  const assigned = new Array(stillUntagged.length).fill(false);
  for (let i = 0; i < stillUntagged.length; i++) {
    if (assigned[i]) continue;
    const members = [stillUntagged[i]];
    assigned[i] = true;
    for (let j = i + 1; j < stillUntagged.length; j++) {
      if (assigned[j]) continue;
      if (distM(stillUntagged[i].lat, stillUntagged[i].lon, stillUntagged[j].lat, stillUntagged[j].lon) <= DEFIB_CLUSTER_RADIUS_M) {
        members.push(stillUntagged[j]);
        assigned[j] = true;
      }
    }
    const lat = members.reduce((s, n) => s + n.lat, 0) / members.length;
    const lon = members.reduce((s, n) => s + n.lon, 0) / members.length;
    const label = members.map(n => (n.tags || {})['name'] || '').find(l => l) || '';
    clusters.push({ lat, lon, count: members.length, label });
  }

  return clusters;
}

/* ── Fetch defibrillator clusters (Overpass, 24h cache) ── */
export async function loadDefibs() {
  if (_defibs_loaded) {
    buildDefibLayer(_defibs);
    return;
  }

  // Demo mode — return synthetic clusters near Swavesey
  if (CONFIG.USE_DEMO_DATA) {
    _defibs = [
      { lat: 52.3063, lon: -0.0004, count: 2, label: 'Swavesey' },
      { lat: 52.3400, lon:  0.0600, count: 1, label: 'Willingham' },
      { lat: 52.2700, lon: -0.1200, count: 1, label: 'Oakington' },
    ];
    _defibs_loaded = true;
    buildDefibLayer(_defibs);
    return;
  }

  // Check localStorage cache
  try {
    const cached = localStorage.getItem(DEFIB_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed.timestamp && Date.now() - parsed.timestamp < DEFIB_CACHE_TTL && Array.isArray(parsed.clusters)) {
        _defibs = parsed.clusters;
        _defibs_loaded = true;
        dbg(`Defibs: ${_defibs.length} clusters from cache`, true);
        buildDefibLayer(_defibs);
        return;
      }
    }
  } catch (e) { /* corrupt cache — ignore */ }

  // Fetch from Overpass
  try {
    const query = `[out:json][timeout:25];node["emergency"="defibrillator"](${CAMBS_BBOX});out body;`;
    const url = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(query)}`;
    const resp = await fetch(url);
    if (!resp.ok) { dbg(`Overpass defibs: HTTP ${resp.status}`, false); return; }
    const data = await resp.json();

    const nodes = (data.elements || []).map(el => ({ lat: el.lat, lon: el.lon, tags: el.tags || {} }));
    _defibs = clusterNodes(nodes);

    localStorage.setItem(DEFIB_CACHE_KEY, JSON.stringify({ timestamp: Date.now(), clusters: _defibs }));
    _defibs_loaded = true;
    dbg(`Defibs: ${nodes.length} nodes → ${_defibs.length} settlement clusters`, true);
    buildDefibLayer(_defibs);
  } catch (e) {
    dbg(`Defibs fetch failed: ${e.message}`, false);
  }
}

/* ── Build the Leaflet layer from clusters ── */
function buildDefibLayer(clusters) {
  if (masterDefibLayer) {
    masterDefibLayer.clearLayers();
  } else {
    masterDefibLayer = L.layerGroup();
  }

  clusters.forEach(c => {
    const isMulti = c.count > 1;
    const html = isMulti
      ? `<div class="defib-marker defib-marker-multi">${c.count}</div>`
      : `<div class="defib-marker">♥</div>`;

    const icon = L.divIcon({
      className: '',
      html,
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });

    const locationLine = c.label
      ? `<div style="font-size:0.73rem;color:#555;margin-top:0.2rem">${escHtml(c.label)}</div>`
      : '';

    const popup = `<div style="min-width:140px">
      <div style="font-weight:700;font-size:0.88rem">♥ Defibrillator</div>
      <div style="font-size:0.78rem;margin-top:0.25rem">${c.count} AED${c.count > 1 ? 's' : ''} in this area</div>
      ${locationLine}
      <div style="font-size:0.68rem;color:#888;margin-top:0.3rem">Data: OpenStreetMap</div>
    </div>`;

    const tooltipText = c.label
      ? `♥ AED — ${escHtml(c.label)}`
      : `♥ AED (${c.count})`;

    L.marker([c.lat, c.lon], { icon })
      .bindPopup(popup, { maxWidth: 220 })
      .bindTooltip(tooltipText, { sticky: true })
      .addTo(masterDefibLayer);
  });
}

/* ── Add / remove the layer from the master map ── */
export function updateDefibLayer() {
  const map = _getMasterMap();
  if (!map) return;
  if (state.showDefibs && masterDefibLayer) {
    if (!map.hasLayer(masterDefibLayer)) map.addLayer(masterDefibLayer);
  } else {
    if (masterDefibLayer && map.hasLayer(masterDefibLayer)) map.removeLayer(masterDefibLayer);
  }
}
