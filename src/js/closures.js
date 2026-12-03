import { CONFIG } from './config.js';
import { escHtml } from './utils.js';
import { state } from './state.js';
import { dbg } from './api.js';
import { haversineMetres } from './gpx-parser.js';

/* ════════════════════════════════════════════════════════════════════
   MAP CLOSURE LAYERS — region-wide TomTom data for master + card maps
   ════════════════════════════════════════════════════════════════════ */
export let masterClosureLayer = null;
export let masterRoadworkLayer = null;
let _closuresLoaded = false;
let _closureIncidents = [];
let _pendingClosureMaps = [];

/**
 * Test helper to inspect or seed closure incidents without network fetch.
 */
export function _setClosureState({ loaded, incidents } = {}) {
  if (typeof loaded === 'boolean') _closuresLoaded = loaded;
  if (Array.isArray(incidents)) _closureIncidents = incidents;
}

/**
 * Normalise GeoJSON Point, LineString, and MultiLineString coordinates
 * into { midLat, midLon, latLngs, flatLatLngs }.
 */
export function normaliseIncidentGeometry(geom) {
  if (!geom || !geom.coordinates) return null;
  const type = geom.type || '';
  const coords = geom.coordinates;

  if (type === 'Point' || (Array.isArray(coords) && typeof coords[0] === 'number')) {
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {
      midLat: lat,
      midLon: lon,
      latLngs: [],
      flatLatLngs: [[lat, lon]],
    };
  }

  if (
    type === 'MultiLineString' ||
    (Array.isArray(coords) && Array.isArray(coords[0]) && Array.isArray(coords[0][0]))
  ) {
    const lines = coords
      .map((line) =>
        Array.isArray(line)
          ? line
              .filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
              .map((c) => [c[1], c[0]])
          : []
      )
      .filter((line) => line.length > 0);
    const flatLatLngs = lines.flat();
    if (flatLatLngs.length === 0) return null;
    const mid = flatLatLngs[Math.floor(flatLatLngs.length / 2)];
    return {
      midLat: mid[0],
      midLon: mid[1],
      latLngs: lines,
      flatLatLngs,
    };
  }

  // LineString (2D array of [lon, lat])
  if (Array.isArray(coords)) {
    const line = coords
      .filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
      .map((c) => [c[1], c[0]]);
    if (line.length === 0) return null;
    const mid = line[Math.floor(line.length / 2)];
    return {
      midLat: mid[0],
      midLon: mid[1],
      latLngs: line,
      flatLatLngs: line,
    };
  }

  return null;
}

function formatClosureDates(props) {
  if (!props.startTime && !props.endTime) return '';
  const fmt = (d) => {
    try {
      return new Date(d).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    } catch (e) {
      return '';
    }
  };
  const s = props.startTime ? fmt(props.startTime) : '';
  const e = props.endTime ? fmt(props.endTime) : '';
  return s && e ? `${s} – ${e}` : s ? `From ${s}` : e ? `Until ${e}` : '';
}

function buildClosurePopup(inc) {
  const props = inc.properties || {};
  const isClosure = inc._isClosure;
  const desc = inc._desc;
  const from = escHtml(props.from || '');
  const to = escHtml(props.to || '');
  const dateStr = formatClosureDates(props);
  const icon = isClosure ? '🚫' : '🚧';
  return `<div style="min-width:160px;font-size:0.82rem">
    <div style="font-weight:700;font-size:0.9rem">${icon} ${escHtml(desc)}</div>
    ${from ? `<div style="margin-top:0.3rem;color:#555">${from}${to ? ' → ' + to : ''}</div>` : ''}
    ${dateStr ? `<div style="margin-top:0.2rem;font-size:0.75rem;color:#64748b">${escHtml(dateStr)}</div>` : ''}
  </div>`;
}

export async function loadMapClosures() {
  if (_closuresLoaded) return;

  if (masterClosureLayer) {
    masterClosureLayer.clearLayers();
  } else {
    masterClosureLayer = L.layerGroup();
  }
  if (masterRoadworkLayer) {
    masterRoadworkLayer.clearLayers();
  } else {
    masterRoadworkLayer = L.layerGroup();
  }

  try {
    const bbox = '-0.55,52.0,0.45,52.55';
    const apiUrl =
      `https://api.tomtom.com/traffic/services/5/incidentDetails` +
      `?key=${encodeURIComponent(CONFIG.TOMTOM_API_KEY)}` +
      `&bbox=${bbox}` +
      `&fields=${encodeURIComponent('{incidents{type,geometry{type,coordinates},properties{iconCategory,from,to,startTime,endTime,events{description}}}}')}` +
      `&language=en-GB` +
      `&categoryFilter=6,7,8,9` +
      `&timeValidityFilter=present`;

    const resp = await fetch(apiUrl);
    if (!resp.ok) {
      dbg(`TomTom map closures: HTTP ${resp.status}`, false);
      return;
    }
    const data = await resp.json();

    if (!data.incidents || data.incidents.length === 0) {
      dbg('TomTom: no incidents in area', true);
      _closuresLoaded = true;
      return;
    }

    _closureIncidents = data.incidents
      .map((inc) => {
        const props = inc.properties || {};
        const cat = props.iconCategory;
        if (![6, 7, 8, 9].includes(cat)) return null;
        const norm = normaliseIncidentGeometry(inc.geometry);
        if (!norm) return null;
        const isClosure = cat === 7 || cat === 8;
        const desc =
          (props.events && props.events[0] && props.events[0].description) || 'Road incident';
        return {
          ...inc,
          _isClosure: isClosure,
          _desc: desc,
          _midLat: norm.midLat,
          _midLon: norm.midLon,
          _latLngs: norm.latLngs,
          _flatLatLngs: norm.flatLatLngs,
        };
      })
      .filter(Boolean);

    let closureCount = 0;
    let roadworkCount = 0;
    _closureIncidents.forEach((inc) => {
      const emoji = inc._isClosure ? '🚫' : '🚧';
      const markerCls = inc._isClosure ? 'closure-marker-closure' : 'closure-marker-roadwork';
      const size = 22;
      const icon = L.divIcon({
        className: '',
        html: `<div class="closure-marker ${markerCls}" style="width:${size}px;height:${size}px">${emoji}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker([inc._midLat, inc._midLon], { icon, interactive: true });
      marker.bindPopup(buildClosurePopup(inc), { maxWidth: 260 });
      marker.bindTooltip(`${emoji} ${escHtml(inc._desc)}`, { sticky: true });
      if (inc._isClosure) {
        marker.addTo(masterClosureLayer);
        closureCount++;
      } else {
        marker.addTo(masterRoadworkLayer);
        roadworkCount++;
      }
    });

    dbg(`TomTom: ${closureCount} closures + ${roadworkCount} roadworks loaded`, true);
    _closuresLoaded = true;

    if (_pendingClosureMaps.length > 0) {
      _pendingClosureMaps.forEach((m) => {
        try {
          addClosuresToCardMap(m, m._soccRoute);
        } catch (e) {}
      });
      _pendingClosureMaps = [];
    }
  } catch (e) {
    dbg(`Map closures failed: ${e.message}`, false);
    _closuresLoaded = true;
  }
}

export function addClosuresToCardMap(map, route = null) {
  if (!map || state.closureMode === 'off') return;
  if (!_closureIncidents || _closureIncidents.length === 0) {
    if (!_closuresLoaded && !_pendingClosureMaps.includes(map)) {
      _pendingClosureMaps.push(map);
    }
    return;
  }

  const routePoints = [];
  if (typeof map.eachLayer === 'function') {
    map.eachLayer((l) => {
      if (
        (typeof L !== 'undefined' &&
          ((L.GPX && l instanceof L.GPX) ||
            (L.FeatureGroup && l instanceof L.FeatureGroup && l.getLayers))) ||
        l._isGpxTrack
      ) {
        (l.getLayers ? l.getLayers() : [l]).forEach((sub) => {
          if (sub.getLatLngs) {
            const lls = sub.getLatLngs();
            if (lls.length > 0 && lls[0] && typeof lls[0].lat === 'number') {
              lls.forEach((ll) => routePoints.push(ll));
            } else if (Array.isArray(lls[0])) {
              lls.forEach((arr) => arr.forEach((ll) => routePoints.push(ll)));
            }
          }
        });
      }
    });
  }

  const hasGpxTrack = routePoints.length > 0;
  let sampled = [];
  if (hasGpxTrack) {
    const step = Math.max(1, Math.floor(routePoints.length / 200));
    sampled = routePoints.filter((_, i) => i % step === 0);
  } else {
    const targetRoute = route || map._soccRoute;
    const sLat = parseFloat(targetRoute?.start_lat);
    const sLon = parseFloat(targetRoute?.start_lon);
    if (Number.isFinite(sLat) && Number.isFinite(sLon) && (sLat !== 0 || sLon !== 0)) {
      sampled = [{ lat: sLat, lng: sLon }];
    } else if (typeof map.getCenter === 'function') {
      const c = map.getCenter();
      if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        sampled = [{ lat: c.lat, lng: c.lng }];
      }
    }
  }

  const mapBounds = typeof map.getBounds === 'function' ? map.getBounds() : null;
  if (!hasGpxTrack && sampled.length === 0 && !mapBounds) return;

  const PROXIMITY_M = hasGpxTrack ? 500 : 5000;
  let added = 0;

  _closureIncidents.forEach((inc) => {
    if (state.closureMode === 'closures' && !inc._isClosure) return;

    const pts =
      inc._flatLatLngs && inc._flatLatLngs.length > 0
        ? inc._flatLatLngs
        : [[inc._midLat, inc._midLon]];

    const nearRoute = pts.some(([iLat, iLon]) => {
      if (!hasGpxTrack && mapBounds && typeof mapBounds.contains === 'function') {
        if (mapBounds.contains([iLat, iLon])) return true;
      }
      return sampled.some((rp) => haversineMetres(iLat, iLon, rp.lat, rp.lng) < PROXIMITY_M);
    });
    if (!nearRoute) return;

    const colour = inc._isClosure ? '#dc2626' : '#f59e0b';
    const emoji = inc._isClosure ? '🚫' : '🚧';

    if (inc._latLngs && inc._latLngs.length > 0) {
      const glow = L.polyline(inc._latLngs, {
        color: '#000',
        weight: 12,
        opacity: 0.3,
        lineCap: 'round',
      });
      glow._isClosureOverlay = true;
      glow.addTo(map);

      const line = L.polyline(inc._latLngs, {
        color: colour,
        weight: 7,
        opacity: 0.95,
        dashArray: inc._isClosure ? null : '10 6',
        lineCap: 'round',
      });
      line.bindPopup(buildClosurePopup(inc), { maxWidth: 260 });
      line.bindTooltip(`${emoji} ${escHtml(inc._desc)}`, { sticky: true });
      line._isClosureOverlay = true;
      line.on('mouseover', function () {
        this.setStyle({ weight: 10, opacity: 1 });
      });
      line.on('mouseout', function () {
        this.setStyle({ weight: 7, opacity: 0.95 });
      });
      line.addTo(map);
    } else {
      const markerCls = inc._isClosure ? 'closure-marker-closure' : 'closure-marker-roadwork';
      const icon = L.divIcon({
        className: '',
        html: `<div class="closure-marker ${markerCls}" style="width:22px;height:22px">${emoji}</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      const marker = L.marker([inc._midLat, inc._midLon], { icon, interactive: true });
      marker.bindPopup(buildClosurePopup(inc), { maxWidth: 260 });
      marker.bindTooltip(`${emoji} ${escHtml(inc._desc)}`, { sticky: true });
      marker._isClosureOverlay = true;
      marker.addTo(map);
    }
    added++;
  });

  if (added > 0) dbg(`Card map: ${added} closures near route`, true);
}

// Lazy-loaded reference to masterMapInstance (set by map.js)
let _getMasterMap = () => null;
let _getLeafletMaps = () => ({});
export function setMapRefs(getMasterMap, getLeafletMaps) {
  _getMasterMap = getMasterMap;
  _getLeafletMaps = getLeafletMaps;
}

export function updateClosureLayers() {
  const masterMapInstance = _getMasterMap();
  if (masterMapInstance) {
    if (state.closureMode === 'off') {
      if (masterClosureLayer && masterMapInstance.hasLayer(masterClosureLayer)) {
        masterMapInstance.removeLayer(masterClosureLayer);
      }
      if (masterRoadworkLayer && masterMapInstance.hasLayer(masterRoadworkLayer)) {
        masterMapInstance.removeLayer(masterRoadworkLayer);
      }
    } else if (state.closureMode === 'closures') {
      if (masterClosureLayer && !masterMapInstance.hasLayer(masterClosureLayer)) {
        masterMapInstance.addLayer(masterClosureLayer);
      }
      if (masterRoadworkLayer && masterMapInstance.hasLayer(masterRoadworkLayer)) {
        masterMapInstance.removeLayer(masterRoadworkLayer);
      }
    } else {
      if (masterClosureLayer && !masterMapInstance.hasLayer(masterClosureLayer)) {
        masterMapInstance.addLayer(masterClosureLayer);
      }
      if (masterRoadworkLayer && !masterMapInstance.hasLayer(masterRoadworkLayer)) {
        masterMapInstance.addLayer(masterRoadworkLayer);
      }
    }
  }
  const leafletMaps = _getLeafletMaps();
  Object.keys(leafletMaps).forEach((slug) => {
    const map = leafletMaps[slug];
    if (map) refreshCardMapClosures(map);
  });
}

function refreshCardMapClosures(map) {
  const toRemove = [];
  map.eachLayer((l) => {
    if (l._isClosureOverlay) toRemove.push(l);
  });
  toRemove.forEach((l) => map.removeLayer(l));
  if (state.closureMode !== 'off') addClosuresToCardMap(map, map._soccRoute);
}
