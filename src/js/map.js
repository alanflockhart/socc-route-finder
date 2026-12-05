import { CONFIG } from './config.js';
import {
  escHtml,
  safe,
  safeNum,
  normaliseDir,
  slugify,
  safeUrl,
  normaliseGpxUrl,
} from './utils.js';
import { state, allRoutes, allCafes, filteredRoutes, openMaps, tracksIndex } from './state.js';
import { dbg } from './api.js';
import { addClosuresToCardMap, loadMapClosures, updateClosureLayers } from './closures.js';
import { getOverlapOverlaySegments } from './overlap.js';

/* ════════════════════════════════════════════════════════════════════
   MAP LOGIC — Master map + individual card maps
   ════════════════════════════════════════════════════════════════════ */
export const SWAVESEY = { lat: 52.3063, lon: -0.0004 };
const DIR_BEARING = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };

export const leafletMaps = {};
const elevCharts = {};
const cardOverlapLayers = {};

let masterMapInstance = null;
let masterMarkerLayer = null;
let masterCafeLayer = null;
let masterGpxLayer = null;
let currentView = 'list';

export function getMasterMap() {
  return masterMapInstance;
}
export function getLeafletMaps() {
  return leafletMaps;
}

/* ── View switching ── */
export function switchView(view) {
  currentView = view;
  const listPanel = document.getElementById('listPanel');
  const masterMapPanel = document.getElementById('masterMapPanel');
  const tabList = document.getElementById('tabList');
  const tabMap = document.getElementById('tabMap');

  if (listPanel) listPanel.style.display = view === 'list' ? '' : 'none';
  if (masterMapPanel) masterMapPanel.classList.toggle('active', view === 'map');
  if (tabList) {
    tabList.classList.toggle('active', view === 'list');
    tabList.setAttribute('aria-selected', String(view === 'list'));
  }
  if (tabMap) {
    tabMap.classList.toggle('active', view === 'map');
    tabMap.setAttribute('aria-selected', String(view === 'map'));
  }
  if (view === 'map') refreshMasterMap();
}

/* ── Card map toggle ── */
export function toggleMap(slug, idx) {
  const panel = document.getElementById(`mapPanel-${slug}`);
  const btn = document.getElementById(`mapBtn-${slug}`);
  if (!panel || !btn) return;
  const isOpen = panel.classList.contains('open');

  if (isOpen) {
    panel.classList.remove('open');
    btn.classList.remove('active');
    btn.textContent = '📍 View on Map';
    delete openMaps[slug];
    if (leafletMaps[slug]) {
      leafletMaps[slug].remove();
      delete leafletMaps[slug];
    }
    if (cardOverlapLayers[slug]) {
      delete cardOverlapLayers[slug];
    }
    updateOverlapLegend(slug, false);
    if (elevCharts[slug]) {
      elevCharts[slug].destroy();
      delete elevCharts[slug];
    }
  } else {
    const route = filteredRoutes[idx];
    openMaps[slug] = true;
    openMapForCard(route, idx, slug);
  }
}

export function openMapForCard(route, _idx, slug) {
  const panel = document.getElementById(`mapPanel-${slug}`);
  const btn = document.getElementById(`mapBtn-${slug}`);
  if (!panel || !btn) return;

  panel.classList.add('open');
  btn.classList.add('active');
  btn.textContent = '🗺 Hide Map';

  if (leafletMaps[slug]) {
    try {
      leafletMaps[slug].remove();
    } catch (e) {}
    delete leafletMaps[slug];
  }
  if (elevCharts[slug]) {
    try {
      elevCharts[slug].destroy();
    } catch (e) {}
    delete elevCharts[slug];
  }

  setTimeout(() => initMap(slug, route), 80);
}

function updateOverlapLegend(routeSlug, hasActiveOverlays) {
  const legendEl = document.getElementById(`overlapLegend-${routeSlug}`);
  if (!legendEl) return;
  if (!hasActiveOverlays) {
    legendEl.innerHTML = '';
    legendEl.classList.add('hidden');
    return;
  }
  legendEl.innerHTML = `
    <span class="legend-title">Overlap Key:</span>
    <span class="legend-item"><span class="legend-swatch" style="background:#e8621a"></span>Main route</span>
    <span class="legend-item"><span class="legend-swatch legend-dashed" style="border-color:#7c3aed"></span>Partner route</span>
    <span class="legend-item"><span class="legend-swatch" style="background:#2563eb"></span>Initial overlap</span>
    <span class="legend-item"><span class="legend-swatch" style="background:#db2777"></span>Later overlap</span>
  `;
  legendEl.classList.remove('hidden');
}

function updateOverlapPlotButton(routeSlug, partnerSlug, active) {
  const btn = document.querySelector(
    `#route-${routeSlug} [data-overlap-plot="${partnerSlug}"]`
  );
  if (!btn) return;
  btn.classList.toggle('active', active);
  btn.setAttribute('aria-pressed', String(active));
  btn.textContent = active ? '✓ Plotted' : '🗺 Plot';
}

export function toggleOverlapPartnerOnCard(routeSlug, partnerSlug, cardIdx = 0) {
  const route =
    filteredRoutes.find((r) => (safe(r.slug) || slugify(r.route_name)) === routeSlug) ||
    filteredRoutes[cardIdx];
  if (!route) return;

  const partnerRoute = allRoutes.find(
    (r) => (safe(r.slug) || slugify(r.route_name)) === partnerSlug
  );
  if (!partnerRoute || !tracksIndex) return;

  if (!leafletMaps[routeSlug]) {
    openMaps[routeSlug] = true;
    openMapForCard(route, cardIdx, routeSlug);
    setTimeout(() => toggleOverlapPartnerOnCard(routeSlug, partnerSlug, cardIdx), 180);
    return;
  }

  const map = leafletMaps[routeSlug];
  if (!cardOverlapLayers[routeSlug]) {
    cardOverlapLayers[routeSlug] = new Map();
  }
  const layerMap = cardOverlapLayers[routeSlug];

  if (layerMap.has(partnerSlug)) {
    const existing = layerMap.get(partnerSlug);
    map.removeLayer(existing);
    layerMap.delete(partnerSlug);
    updateOverlapPlotButton(routeSlug, partnerSlug, false);
    updateOverlapLegend(routeSlug, layerMap.size > 0);
    return;
  }

  const { partnerLatLngs, sharedSegments } = getOverlapOverlaySegments(
    route,
    partnerRoute,
    tracksIndex,
    { ignoreMiles: state.overlapIgnoreMiles }
  );
  if (!partnerLatLngs.length) return;

  const group = L.layerGroup();
  const partnerName = escHtml(safe(partnerRoute.route_name));
  const partnerPoly = L.polyline(partnerLatLngs, {
    color: '#7c3aed',
    weight: 3,
    opacity: 0.78,
    dashArray: '6 5',
  }).bindTooltip(`Partner: ${partnerName}`, { sticky: true });
  group.addLayer(partnerPoly);

  sharedSegments.forEach((seg, segIdx) => {
    if (seg.length < 2) return;
    const isInitial = segIdx === 0;
    const color = isInitial ? '#2563eb' : '#db2777';
    const label = isInitial
      ? `Initial overlap — ${partnerName}`
      : `Later overlap — ${partnerName}`;

    group.addLayer(
      L.polyline(seg, { color, weight: 6, opacity: 0.95 }).bindTooltip(label, { sticky: true })
    );
    group.addLayer(
      L.circleMarker(seg[0], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
      }).bindTooltip(`${isInitial ? 'Initial overlap start' : 'Later overlap start'} (${partnerName})`)
    );
    group.addLayer(
      L.circleMarker(seg[seg.length - 1], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
      }).bindTooltip(`${isInitial ? 'Initial overlap end' : 'Later overlap end'} (${partnerName})`)
    );
  });

  group.addTo(map);
  layerMap.set(partnerSlug, group);
  updateOverlapPlotButton(routeSlug, partnerSlug, true);
  updateOverlapLegend(routeSlug, true);

  try {
    const bounds = partnerPoly.getBounds();
    if (bounds?.isValid()) {
      map.fitBounds(map.getBounds().extend(bounds), { padding: [20, 20] });
    }
  } catch {
    // Keep current map bounds if extend fails
  }
}

/* ── Share / Hash ── */
export function shareRoute(slug) {
  const url = `${location.origin}${location.pathname}#${slug}`;
  navigator.clipboard
    ?.writeText(url)
    .then(() => {
      const btn = document.querySelector(`#route-${slug} .btn-share`);
      if (btn) {
        btn.textContent = '✅ Copied!';
        setTimeout(() => {
          btn.textContent = '🔗 Share';
        }, 1800);
      }
    })
    .catch(() => {
      window.location.hash = slug;
    });
  window.location.hash = slug;
}

export function checkHash() {
  const hash = window.location.hash.replace('#', '');
  if (!hash) return;
  const el = document.getElementById(`route-${hash}`);
  if (el) {
    setTimeout(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('pulse');
      setTimeout(() => el.classList.remove('pulse'), 1400);
    }, 200);
  }
}

export function scrollToCard(slug) {
  switchView('list');
  setTimeout(() => {
    const el = document.getElementById('route-' + slug);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('highlighted');
    setTimeout(() => el.classList.remove('highlighted'), 3000);
  }, 120);
}

/* ── Café helpers (shared by master map + card maps) ── */
export function buildCafePopupHtml(cafe) {
  const name = escHtml(safe(cafe.cafe_name));
  const village = escHtml(safe(cafe.village));
  const rating = cafe.rating ? '⭐'.repeat(Math.min(parseInt(cafe.rating, 10) || 0, 5)) : '';
  const satHrs = safe(cafe.saturday_hours);
  const sunHrs = safe(cafe.sunday_hours);
  const hours =
    satHrs || sunHrs
      ? `<div style="font-size:0.75rem;margin-top:0.3rem">` +
        (satHrs ? `<div>Sat: ${escHtml(satHrs)}</div>` : '') +
        (sunHrs ? `<div>Sun: ${escHtml(sunHrs)}</div>` : '') +
        `</div>`
      : '';
  const notes = safe(cafe.notes)
    ? `<div style="font-size:0.7rem;color:#4e5d6e;margin-top:0.2rem">${escHtml(cafe.notes)}</div>`
    : '';
  const validWebsite = safeUrl(safe(cafe.website));
  const website = validWebsite
    ? `<a href="${escHtml(validWebsite)}" target="_blank" rel="noopener noreferrer" style="display:block;font-size:0.7rem;color:#0f766e;margin-top:0.2rem">Visit website ↗</a>`
    : '';
  return `
    <div style="min-width:140px">
      <div style="font-weight:700;font-size:0.85rem">🍳 ${name}</div>
      ${village ? `<div style="font-size:0.75rem;color:#4e5d6e">${village}</div>` : ''}
      ${rating ? `<div style="font-size:0.8rem">${rating}</div>` : ''}
      ${hours}${notes}${website}
    </div>`;
}

function addCafesToMap(map, fontSize) {
  if (!allCafes || allCafes.length === 0) return;
  const bounds = map.getBounds();
  allCafes.forEach((cafe) => {
    const lat = parseFloat(cafe.lat);
    const lon = parseFloat(cafe.lon);
    if (isNaN(lat) || isNaN(lon)) return;
    if (!bounds.contains([lat, lon])) return;
    const cafeIcon = L.icon({
      iconUrl: 'images/cafe-icon.png',
      shadowUrl: '',
      iconSize: [fontSize, fontSize],
      iconAnchor: [fontSize / 2, fontSize],
      popupAnchor: [0, -fontSize],
      className: 'cafe-marker',
    });
    const name = escHtml(safe(cafe.cafe_name));
    L.marker([lat, lon], { icon: cafeIcon })
      .addTo(map)
      .bindPopup(buildCafePopupHtml(cafe), { maxWidth: 220 })
      .bindTooltip(`🍳 ${name}`, { sticky: true });
  });
}

/* ── Direction arrows along GPX tracks ── */
function calcBearing(a, b) {
  const dLon = ((b.lng - a.lng) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos((b.lat * Math.PI) / 180);
  const x =
    Math.cos((a.lat * Math.PI) / 180) * Math.sin((b.lat * Math.PI) / 180) -
    Math.sin((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.cos(dLon);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

function addDirectionArrows(container, gpxLayer) {
  const points = [];
  gpxLayer.eachLayer((l) => {
    if (l.getLatLngs) {
      const lls = l.getLatLngs();
      if (lls.length > 0 && lls[0] instanceof L.LatLng) {
        lls.forEach((ll) => points.push(ll));
      } else if (Array.isArray(lls[0])) {
        lls.forEach((arr) => arr.forEach((ll) => points.push(ll)));
      }
    }
  });
  if (points.length < 2) return;

  const ARROW_INTERVAL_M = 12000;
  let accumulatedDist = 0;
  const colour = gpxLayer.options.polyline_options.color || '#e8621a';

  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const d = p1.distanceTo(p2);
    accumulatedDist += d;

    if (accumulatedDist >= ARROW_INTERVAL_M) {
      const bearing = calcBearing(p1, p2);
      const icon = L.divIcon({
        className: '',
        html: `<svg width="14" height="14" viewBox="0 0 14 14" style="transform:rotate(${bearing}deg); filter: drop-shadow(0 0 1.5px white); opacity:0.85; pointer-events:none; display:block;">
                 <path d="M3 10L7 6L11 10" stroke="${colour}" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" />
               </svg>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      });
      L.marker(p2, { icon, interactive: false }).addTo(container);
      accumulatedDist = 0;
    }
  }
}

/* ── Card-level map initialization ── */
export function initMap(slug, route) {
  if (leafletMaps[slug]) {
    leafletMaps[slug].invalidateSize();
    return;
  }

  const mapEl = document.getElementById(`map-${slug}`);
  if (!mapEl) return;

  const lat = parseFloat(route.start_lat) || SWAVESEY.lat;
  const lon = parseFloat(route.start_lon) || SWAVESEY.lon;

  const map = L.map(mapEl).setView([lat, lon], 12);
  map._soccRoute = route;
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors',
    maxZoom: 18,
  }).addTo(map);

  leafletMaps[slug] = map;

  const startIcon = L.divIcon({
    html: `<div style="background:var(--green);border:3px solid white;border-radius:50%;width:20px;height:20px;box-shadow:0 2px 6px rgba(0,0,0,.3)"></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    className: '',
  });
  L.marker([lat, lon], { icon: startIcon })
    .addTo(map)
    .bindPopup(
      `<b>Start:</b> ${escHtml(safe(route.route_name))} — ${safeNum(route.distance_miles)} miles`
    );

  let overlaysAdded = false;
  const renderCardOverlays = () => {
    if (overlaysAdded) return;
    overlaysAdded = true;
    addCafesToMap(map, 22);
    addClosuresToCardMap(map, route);
  };

  const gpxUrl = safe(route.gpx_url) ? safeUrl(normaliseGpxUrl(safe(route.gpx_url))) : '';
  if (gpxUrl) {
    new L.GPX(gpxUrl, {
      async: true,
      marker_options: { startIconUrl: '', endIconUrl: '', shadowUrl: '', wptIconUrls: { '': '' } },
      polyline_options: { color: '#e8621a', weight: 3.5, opacity: 0.9 },
    })
      .on('loaded', function (e) {
        map.fitBounds(e.target.getBounds());
        buildElevationChart(slug, e.target, route);
        addDirectionArrows(map, e.target);
        map.once('moveend', renderCardOverlays);
        setTimeout(renderCardOverlays, 250);
        e.target.eachLayer(function (layer) {
          if (layer.setStyle) {
            layer.on('mouseover', function () {
              this.setStyle({ weight: 5, opacity: 1.0 });
            });
            layer.on('mouseout', function () {
              this.setStyle({ weight: 3.5, opacity: 0.9 });
            });
          }
        });
      })
      .on('error', function () {
        dbg(`Card GPX failed for "${safe(route.route_name)}"`, false);
        buildDemoElevationChart(slug, route);
        renderCardOverlays();
      })
      .addTo(map);
  } else {
    buildDemoElevationChart(slug, route);
    renderCardOverlays();
  }

  map.invalidateSize();
}

/* ── Elevation charts ── */
function setElevationLabel(slug, isEstimated) {
  const canvas = document.getElementById(`elev-${slug}`);
  const label = canvas?.closest('.elevation-wrap')?.querySelector('.elevation-label');
  if (label) {
    label.textContent = isEstimated
      ? 'Estimated Elevation Profile (no GPX data)'
      : 'Elevation Profile';
  }
}

export function buildElevationChart(slug, gpxLayer, route) {
  const canvas = document.getElementById(`elev-${slug}`);
  if (!canvas) return;
  let elevArr = [];
  try {
    elevArr = gpxLayer.get_elevation_data() || [];
  } catch (e) {}
  if (elevArr.length === 0) {
    buildDemoElevationChart(slug, route);
    return;
  }
  const step = Math.max(1, Math.floor(elevArr.length / 200));
  const data = elevArr.filter((_, i) => i % step === 0).map((pt) => pt[1]);
  if (data.length === 0) {
    buildDemoElevationChart(slug, route);
    return;
  }
  setElevationLabel(slug, false);
  createElevChart(slug, data, false);
}

export function buildDemoElevationChart(slug, route) {
  const base = 10;
  const pts = 30;
  const ascent = parseFloat((route || {}).ascent_metres) || 80;
  const data = Array.from({ length: pts }, (_, i) => {
    const t = i / (pts - 1);
    return (
      Math.round(
        (base + Math.sin(t * Math.PI * 2) * (ascent / 4) + Math.sin(t * Math.PI * 4) * 3) * 10
      ) / 10
    );
  });
  setElevationLabel(slug, true);
  createElevChart(slug, data, true);
}

function createElevChart(slug, data, isEstimated = false) {
  if (elevCharts[slug]) elevCharts[slug].destroy();
  const canvas = document.getElementById(`elev-${slug}`);
  if (!canvas || typeof Chart === 'undefined') return;

  const labels = data.map(() => '');
  elevCharts[slug] = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          data,
          borderColor: isEstimated ? '#64748b' : '#e8621a',
          backgroundColor: isEstimated ? 'rgba(100,116,139,0.1)' : 'rgba(232,98,26,0.1)',
          borderDash: isEstimated ? [4, 4] : undefined,
          borderWidth: 2,
          pointRadius: 0,
          fill: true,
          tension: 0.4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { display: false },
        y: {
          display: true,
          ticks: { font: { size: 9 }, color: '#64748b', maxTicksLimit: 4 },
          grid: { color: '#eef0f4' },
        },
      },
    },
  });
}

/* ── Route position estimation ── */
function routeApproxCoords(route) {
  const lat = parseFloat(route.start_lat);
  const lon = parseFloat(route.start_lon);
  if (!isNaN(lat) && !isNaN(lon) && lat !== 0 && lon !== 0) {
    return { lat, lon, exact: true };
  }
  const dir = normaliseDir(route.direction);
  const bearing = DIR_BEARING[dir] ?? 180;
  const dist = safeNum(route.distance_miles) || 20;
  const reach = dist * 0.35;
  const bearingRad = (bearing * Math.PI) / 180;
  const latPerMile = 1 / 69.0;
  const lonPerMile = 1 / (69.0 * Math.cos((SWAVESEY.lat * Math.PI) / 180));
  return {
    lat: SWAVESEY.lat + reach * Math.cos(bearingRad) * latPerMile,
    lon: SWAVESEY.lon + reach * Math.sin(bearingRad) * lonPerMile,
    exact: false,
  };
}

function markerColour(miles) {
  if (miles < 25) return '#22a05a';
  if (miles <= 40) return '#d97706';
  return '#dc2626';
}

/* ── Master map popup ── */
export function buildRoutePopupHtml(route, slug) {
  const dist = safeNum(route.distance_miles);
  const dir = normaliseDir(route.direction) || '\u2014';
  const timeStr = safe(route.estimated_time) || '\u2014';
  const ascentStr = safeNum(route.ascent_metres) ? safeNum(route.ascent_metres) + ' m' : '\u2014';
  const coords = routeApproxCoords(route);
  const exactNote = coords.exact
    ? ''
    : '<div style="font-size:0.7rem;color:#64748b;margin-top:0.3rem">\u26a0\ufe0f Approximate position</div>';
  const validGarmin = safeUrl(safe(route.garmin_link));

  return `
    <div class="map-route-popup">
      <div class="pop-name">${escHtml(safe(route.route_name))}</div>
      <div class="pop-stats">
        <span>\ud83d\udccf ${dist} mi</span>
        <span>\u26f0 ${escHtml(ascentStr)}</span>
        <span>\u23f1 ${escHtml(timeStr)}</span>
        <span>\ud83e\udded ${escHtml(dir)}</span>
      </div>
      ${validGarmin ? `<a href="${escHtml(validGarmin)}" target="_blank" rel="noopener noreferrer" style="display:block;text-align:center;margin-bottom:0.4rem;font-size:0.75rem;color:#0f766e">Open in Garmin Connect \u2197</a>` : ''}
      <button type="button" class="pop-btn" onclick="window.scrollToCard('${slug}')">
        View full details \u2192
      </button>
      ${exactNote}
    </div>`;
}

/* ── Master map ── */
export async function refreshMasterMap() {
  if (currentView !== 'map') return;

  const mapEl = document.getElementById('masterMap');
  if (!mapEl) return;

  if (!masterMapInstance) {
    await new Promise((resolve) => {
      const timeout = setTimeout(resolve, 200);
      requestAnimationFrame(() => {
        clearTimeout(timeout);
        setTimeout(resolve, 50);
      });
    });
    try {
      masterMapInstance = L.map(mapEl).setView([SWAVESEY.lat, SWAVESEY.lon], 9);
    } catch (e) {
      console.error('Map init error:', e.message);
      return;
    }
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 18,
      crossOrigin: true,
    }).addTo(masterMapInstance);
    L.marker([SWAVESEY.lat, SWAVESEY.lon], {
      icon: L.divIcon({
        className: '',
        html: '<div style="width:14px;height:14px;background:#1a2e4a;border:3px solid white;border-radius:50%;box-shadow:0 1px 4px rgba(0,0,0,0.4)"></div>',
        iconSize: [14, 14],
        iconAnchor: [7, 7],
      }),
    })
      .addTo(masterMapInstance)
      .bindTooltip('🏠 Swavesey HQ', { permanent: false });
    masterMapInstance._userMoved = false;
    masterMapInstance.on('dragend zoomend', function () {
      if (!masterMapInstance._programmaticMove) masterMapInstance._userMoved = true;
    });
    masterMapInstance.invalidateSize();
  }

  if (masterGpxLayer) {
    masterGpxLayer.clearLayers();
  } else {
    masterGpxLayer = L.layerGroup().addTo(masterMapInstance);
  }
  if (masterCafeLayer) {
    masterCafeLayer.clearLayers();
  } else {
    masterCafeLayer = L.layerGroup().addTo(masterMapInstance);
  }
  if (masterMarkerLayer) {
    masterMarkerLayer.clearLayers();
  } else {
    masterMarkerLayer = L.layerGroup().addTo(masterMapInstance);
  }

  const showCafes = state.mapDisplay === 'all' || state.mapDisplay === 'cafes';
  const showRoutes = state.mapDisplay === 'all' || state.mapDisplay === 'routes';

  if (showCafes && allCafes.length > 0) {
    allCafes.forEach((cafe) => {
      const lat = parseFloat(cafe.lat);
      const lon = parseFloat(cafe.lon);
      if (isNaN(lat) || isNaN(lon)) return;
      const cafeIcon = L.icon({
        iconUrl: 'images/cafe-icon.png',
        shadowUrl: '',
        iconSize: [36, 36],
        iconAnchor: [18, 36],
        popupAnchor: [0, -36],
        className: 'cafe-marker',
      });
      const name = escHtml(safe(cafe.cafe_name));
      L.marker([lat, lon], { icon: cafeIcon })
        .addTo(masterCafeLayer)
        .bindPopup(buildCafePopupHtml(cafe), { maxWidth: 220 })
        .bindTooltip(`🍳 ${name}`, { sticky: true });
    });
  }

  if (!showRoutes) {
    if (allCafes.length > 0) {
      const cafeBounds = allCafes
        .filter((c) => !isNaN(parseFloat(c.lat)) && !isNaN(parseFloat(c.lon)))
        .map((c) => [parseFloat(c.lat), parseFloat(c.lon)]);
      if (cafeBounds.length > 0) {
        masterMapInstance.fitBounds(cafeBounds, { padding: [40, 40], maxZoom: 12 });
      }
    }
    masterMapInstance.invalidateSize(true);
    return;
  }

  if (filteredRoutes.length === 0) {
    masterMapInstance.setView([SWAVESEY.lat, SWAVESEY.lon], 9);
    return;
  }

  const isLocalRegion =
    !state.region || state.region === 'Cambridge Core' || state.region === 'all';
  const bounds = isLocalRegion ? [[SWAVESEY.lat, SWAVESEY.lon]] : [];

  const GPX_PALETTE = [
    '#e8621a',
    '#2563eb',
    '#16a34a',
    '#9333ea',
    '#dc2626',
    '#0891b2',
    '#d97706',
    '#be185d',
    '#059669',
    '#7c3aed',
  ];
  const GPX_DASHES = [null, '12 6', '4 6', '12 4 4 4'];

  filteredRoutes.forEach((route, idx) => {
    const coords = routeApproxCoords(route);
    const dist = safeNum(route.distance_miles);
    const colour = markerColour(dist);
    const slug = slugify(safe(route.route_name));

    const marker = L.circleMarker([coords.lat, coords.lon], {
      radius: 10,
      color: '#ffffff',
      fillColor: colour,
      fillOpacity: 0.9,
      weight: 2,
      opacity: 1,
      interactive: true,
    });
    marker.bindPopup(buildRoutePopupHtml(route, slug), { maxWidth: 240 });
    marker.bindTooltip(escHtml(safe(route.route_name)), { sticky: true });
    marker.on('click', () => marker.openPopup());
    marker.addTo(masterMarkerLayer);
    bounds.push([coords.lat, coords.lon]);

    const gpxColour = GPX_PALETTE[idx % GPX_PALETTE.length];
    const gpxDash = GPX_DASHES[Math.floor(idx / GPX_PALETTE.length) % GPX_DASHES.length];
    const gpxUrl = safe(route.gpx_url) ? safeUrl(normaliseGpxUrl(safe(route.gpx_url))) : '';

    if (gpxUrl) {
      new L.GPX(gpxUrl, {
        async: true,
        polyline_options: { color: gpxColour, opacity: 0.7, weight: 4, dashArray: gpxDash },
        marker_options: {
          startIconUrl: '',
          endIconUrl: '',
          shadowUrl: '',
          wptIconUrls: { '': '' },
        },
      })
        .on('loaded', function (e) {
          const popupHtml = buildRoutePopupHtml(route, slug);
          const routeLabel = escHtml(safe(route.route_name));
          e.target.eachLayer(function (layer) {
            if (layer.bindPopup) layer.bindPopup(popupHtml, { maxWidth: 240 });
            if (layer.bindTooltip) layer.bindTooltip(routeLabel, { sticky: true });
            if (layer.setStyle) {
              layer.on('mouseover', function () {
                this.setStyle({ weight: 7, opacity: 1.0, dashArray: gpxDash });
              });
              layer.on('mouseout', function () {
                this.setStyle({ weight: 4, opacity: 0.7, dashArray: gpxDash });
              });
            }
          });
          masterGpxLayer.addLayer(e.target);
          addDirectionArrows(masterGpxLayer, e.target);
        })
        .on('error', function () {
          dbg(`GPX load failed for "${safe(route.route_name)}"`, false);
        });
    }
  });

  if (!masterMapInstance._userMoved) {
    const isDefaultView =
      isLocalRegion && state.type === 'all' && state.distMin === 0 && state.distMax >= 160;
    masterMapInstance._programmaticMove = true;
    if (isDefaultView) {
      masterMapInstance.setView([SWAVESEY.lat, SWAVESEY.lon], 9);
    } else if (bounds.length > 0) {
      masterMapInstance.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
    }
    setTimeout(() => {
      masterMapInstance._programmaticMove = false;
    }, 500);
  }

  masterMapInstance.invalidateSize(true);

  if (CONFIG.ROAD_CLOSURES_ENABLED && CONFIG.TOMTOM_API_KEY) {
    loadMapClosures()
      .then(() => {
        updateClosureLayers();
      })
      .catch(() => {});
  }
}
