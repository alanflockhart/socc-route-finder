import { CONFIG } from './config.js';
import {
  escHtml,
  safe,
  safeNum,
  normaliseDir,
  slugify,
  distBadgeClass,
  dirBadgeClass,
  hasRoadwork,
  safeUrl,
  normaliseGpxUrl,
  typeBadgeInfo,
} from './utils.js';
import { state, filteredRoutes, openMaps, routeOverlaps } from './state.js';
import {
  getSelectedDayWeather,
  windAlignmentScore,
  windLabel,
  computeRouteMatchScore,
} from './weather.js';
import { isCompared } from './compare.js';

// Lazy-loaded references (set by main.js to break circular deps)
let _openMapForCard = null;
let _checkHash = null;
export function setCardDeps(openMapForCard, checkHash) {
  _openMapForCard = openMapForCard;
  _checkHash = checkHash;
}

/* ════════════════════════════════════════════════════════════════════
   RENDER — Route card list
   ════════════════════════════════════════════════════════════════════ */
export function renderCards() {
  const grid = document.getElementById('routesGrid');
  if (!grid) return;

  if (filteredRoutes.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🚴</div>
        <h3>No routes match your filters</h3>
        <p>Try widening your distance or ascent range, or deselecting some directions.</p>
        <button type="button" class="empty-reset" onclick="window.resetFilters()">↺ Reset all filters</button>
      </div>`;
    return;
  }

  grid.innerHTML = filteredRoutes.map((route, idx) => buildCard(route, idx)).join('');

  filteredRoutes.forEach((route, idx) => {
    const slug = slugify(route.route_name);
    if (openMaps[slug]) {
      setTimeout(() => _openMapForCard && _openMapForCard(route, idx, slug), 50);
    }
  });

  if (_checkHash) _checkHash();
}

export function buildOverlapWarningHtml(overlaps, opts = {}) {
  if (!Array.isArray(overlaps) || overlaps.length === 0) return '';
  const mode = opts.mode || 'contiguous';
  const routeSlug = opts.routeSlug || '';
  const cardIdx = Number.isFinite(opts.cardIdx) ? opts.cardIdx : 0;

  const top = overlaps[0];
  const topVal = mode === 'cumulative' ? top.sharedMiles : top.maxContiguousMiles;
  const topMiles = Number.isFinite(Number(topVal)) ? Number(topVal).toFixed(1) : '0.0';
  const modeLabel = mode === 'cumulative' ? 'shared' : 'corridor';

  const itemsHtml = overlaps
    .map((p) => {
      const contig = Number.isFinite(Number(p.maxContiguousMiles))
        ? Number(p.maxContiguousMiles).toFixed(1)
        : '0.0';
      const shared = Number.isFinite(Number(p.sharedMiles))
        ? Number(p.sharedMiles).toFixed(1)
        : '0.0';
      const plotBtnHtml = routeSlug
        ? `<button type="button" class="overlap-plot-btn" data-overlap-plot="${escHtml(p.partnerSlug)}" data-route-slug="${escHtml(routeSlug)}" aria-pressed="false" onclick="window.toggleOverlapPartner('${escHtml(routeSlug)}', '${escHtml(p.partnerSlug)}', ${cardIdx})">🗺 Plot</button>`
        : '';
      return `<li class="overlap-partner-item">
        <span class="overlap-partner-name">${escHtml(p.partnerName)}</span>
        <span class="overlap-partner-meta">
          <span class="overlap-partner-miles">${escHtml(contig)} mi corridor · ${escHtml(shared)} mi total</span>
          ${plotBtnHtml}
        </span>
      </li>`;
    })
    .join('');

  return `
    <div class="card-overlap-row" data-overlap="true">
      <div class="overlap-summary">
        <span class="overlap-badge">⚠️ Overlaps ${overlaps.length} route${overlaps.length === 1 ? '' : 's'}</span>
        <span class="overlap-top-text">Top: <strong>${escHtml(top.partnerName)}</strong> (${escHtml(topMiles)} mi ${escHtml(modeLabel)})</span>
      </div>
      <details class="overlap-details">
        <summary class="overlap-details-toggle">Overlap details (${overlaps.length})</summary>
        <ul class="overlap-partner-list">${itemsHtml}</ul>
      </details>
    </div>`;
}

export function buildCard(route, idx, options = {}) {
  const slug = safe(route.slug) || slugify(route.route_name);
  const dist = parseFloat(route.distance_miles) || 0;
  const ascent = parseFloat(route.ascent_metres) || 0;

  const rawGpx = safe(route.gpx_url);
  const gpxHref = rawGpx ? safeUrl(normaliseGpxUrl(rawGpx)) : '';
  const gpxLinkHtml = gpxHref
    ? `<a class="action-btn btn-gpx" href="${escHtml(gpxHref)}" download>⬇️ Download GPX</a>`
    : `<a class="action-btn btn-gpx tooltip" aria-disabled="true" tabindex="-1" data-tip="GPX not yet available">⬇️ Download GPX</a>`;

  const fmrActive = Boolean(state.fmrPrefs && route.fmrScore !== undefined);
  let weatherRowHtml = '';
  const selectedDayW = getSelectedDayWeather();
  if (selectedDayW) {
    const sun = selectedDayW;
    const dir = normaliseDir(route.direction);
    const ws = windAlignmentScore(dir, sun);
    const wl = windLabel(ws);

    const targetDist = state.targetDistance || CONFIG.TARGET_DISTANCE || 40;
    const matchPct = fmrActive ? route.fmrScore : computeRouteMatchScore(route, sun, targetDist);

    const windBlowTo = (sun.windDir + 180) % 360;
    const windArrowSvg = `<svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g transform="rotate(${windBlowTo}, 8, 8)">
        <line x1="8" y1="13" x2="8" y2="3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <polyline points="5,6 8,3 11,6" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
    </svg>`;

    const windDotHtml = ws > 0.7 ? '🟢' : ws > 0.25 ? '🟡' : ws > -0.25 ? '🟠' : '🔴';

    weatherRowHtml = `
      <div class="card-weather-row">
        <span class="card-weather-icon">${escHtml(sun.icon)}</span>
        <span class="card-weather-temp">${escHtml(String(sun.tempMax))}°C</span>
        <span class="card-weather-wind">
          ${windArrowSvg}
          ${escHtml(sun.windDirLabel)} ${escHtml(String(sun.windSpeed))} mph
        </span>
        <span class="card-wind-badge ${wl.cls}">${windDotHtml} ${escHtml(wl.text)}</span>
        <span class="card-match-score"><span class="match-num">${escHtml(String(matchPct))}%</span> match</span>
      </div>`;
  } else if (fmrActive) {
    weatherRowHtml = `
      <div class="card-weather-row">
        <span class="card-match-score"><span class="match-num">${escHtml(String(route.fmrScore))}%</span> match</span>
      </div>`;
  }

  const rw = hasRoadwork(safe(route.notes));
  const warningHtml = safe(route.notes)
    ? `
    <div class="warning-banner ${rw ? 'has-roadwork' : ''}">
      ⚠️ <span>${escHtml(route.notes)}${rw ? '<span class="roadwork-badge">🚧 HAZARD</span>' : ''}</span>
    </div>`
    : '';

  const safeCafeUrl = safeUrl(safe(route.cafe_maps_url));
  const cafeHtml = safe(route.cafe_name)
    ? `
    <div class="cafe-row">
      <span class="cafe-icon">☕</span>
      <div>
        <div class="cafe-name">
          ${
            safeCafeUrl
              ? `<a href="${escHtml(safeCafeUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(route.cafe_name)}</a>`
              : escHtml(route.cafe_name)
          }
        </div>
        ${route.cafe_hours ? `<div class="cafe-hours">${escHtml(route.cafe_hours)}</div>` : ''}
      </div>
    </div>`
    : '';

  const lastRidden = safe(route.last_ridden)
    ? `<div class="last-ridden">Last ridden: <span>${escHtml(safe(route.last_ridden))}</span></div>`
    : `<div class="last-ridden" style="color:var(--grey-500)">Never ridden</div>`;

  const buswayBadge =
    route.busway_segment === true || route.busway_segment === 'TRUE'
      ? `<span class="badge badge-busway">🚌 Busway</span>`
      : '';

  const typeStr = safe(route.type);
  const typeBadge = typeBadgeInfo(typeStr);

  const safeGarminUrl = safeUrl(safe(route.garmin_link));
  const normDir = normaliseDir(route.direction);
  const dirCls = escHtml(dirBadgeClass(normDir));
  const estTimeStat = safe(route.estimated_time).replace(' h ', 'h ').replace(' min', 'm');
  const coffeeTimeStat = safe(route.time_with_coffee).replace(' h ', 'h ').replace(' min', 'm');
  const compared = isCompared(slug);

  const rawOverlaps =
    options.overlaps ??
    (state.overlapEnabled && routeOverlaps instanceof Map ? routeOverlaps.get(slug) || [] : []);
  const overlaps = Array.isArray(rawOverlaps)
    ? rawOverlaps.filter((p) => p && p.partnerSlug !== slug)
    : [];
  const overlapHtml = buildOverlapWarningHtml(overlaps, {
    mode: options.overlapMode ?? state.overlapMode,
    routeSlug: slug,
    cardIdx: idx,
  });

  return `
    <article class="route-card" id="route-${slug}">
      <div class="card-main">
        <div class="card-top">
          <div>
            <div class="route-name">${escHtml(route.route_name)}</div>
            ${route.source ? `<div class="route-source">${escHtml(route.source)}</div>` : ''}
          </div>
          <div class="badges">
            <span class="badge ${distBadgeClass(dist)}">📏 ${dist} mi</span>
            <span class="badge badge-ascent">⛰ ${ascent} m</span>
            ${typeStr ? `<span class="badge ${typeBadge.cls}">${typeBadge.icon} ${escHtml(typeStr)}</span>` : ''}
            ${normDir ? `<span class="badge${dirCls ? ` ${dirCls}` : ''}">🧭 ${escHtml(normDir)}</span>` : ''}
            ${buswayBadge}
          </div>
        </div>

        ${weatherRowHtml}

        <div class="card-meta">
          <div class="meta-item">
            <div class="meta-key">⏱ Ride time</div>
            <div class="meta-val">${escHtml(safe(route.estimated_time) || '—')}</div>
          </div>
          <div class="meta-item">
            <div class="meta-key">☕ inc. coffee</div>
            <div class="meta-val">${escHtml(safe(route.time_with_coffee) || '—')}</div>
          </div>
          <div class="meta-item">
            <div class="meta-key">💨 Speed</div>
            <div class="meta-val mono">${safeNum(route.recommended_speed_mph) || '—'} mph</div>
          </div>
        </div>

        ${cafeHtml}
        ${lastRidden}
        ${warningHtml}
        ${overlapHtml}

        <div class="card-actions">
          <button type="button" class="action-btn btn-map" onclick="window.toggleMap('${slug}', ${idx})" id="mapBtn-${slug}">
            📍 View on Map
          </button>
          ${gpxLinkHtml}
          ${safeGarminUrl ? `<a class="action-btn btn-garmin" href="${escHtml(safeGarminUrl)}" target="_blank" rel="noopener noreferrer">🔗 Garmin Connect</a>` : ''}
          <button type="button" class="action-btn btn-share" onclick="window.shareRoute('${slug}')" title="Copy share link">🔗 Share</button>
          <button type="button" class="compare-toggle${compared ? ' active' : ''}" onclick="window.toggleCompare('${slug}')" id="cmp-${slug}" aria-pressed="${compared}" title="Add to comparison">
            <span class="compare-check">${compared ? '✓' : ''}</span> Compare
          </button>
        </div>
      </div>

      <!-- Map panel (hidden until toggled) -->
      <div class="map-panel" id="mapPanel-${slug}">
        <div class="stats-bar" id="statsBar-${slug}">
          <div class="stats-bar-item">
            <span class="stats-bar-icon">📏</span>
            <div class="stats-bar-val">${dist}</div>
            <div class="stats-bar-key">miles</div>
          </div>
          <div class="stats-bar-item">
            <span class="stats-bar-icon">⛰</span>
            <div class="stats-bar-val">${ascent}</div>
            <div class="stats-bar-key">metres ascent</div>
          </div>
          <div class="stats-bar-item">
            <span class="stats-bar-icon">⏱</span>
            <div class="stats-bar-val">${escHtml(estTimeStat || '—')}</div>
            <div class="stats-bar-key">ride time</div>
          </div>
          <div class="stats-bar-item">
            <span class="stats-bar-icon">☕</span>
            <div class="stats-bar-val">${escHtml(coffeeTimeStat || '—')}</div>
            <div class="stats-bar-key">w/ coffee</div>
          </div>
          <div class="stats-bar-item">
            <span class="stats-bar-icon">🧭</span>
            <div class="stats-bar-val">${escHtml(normDir || '—')}</div>
            <div class="stats-bar-key">direction</div>
          </div>
          <div class="stats-bar-item">
            <span class="stats-bar-icon">💨</span>
            <div class="stats-bar-val">${safeNum(route.recommended_speed_mph) || '—'}</div>
            <div class="stats-bar-key">rec. mph</div>
          </div>
        </div>
        <div class="map-container" id="map-${slug}"></div>
        <div class="overlap-map-legend hidden" id="overlapLegend-${slug}" aria-live="polite"></div>
        <div class="elevation-wrap">
          <div class="elevation-label">Elevation Profile</div>
          <div class="elevation-chart-wrap">
            <canvas id="elev-${slug}"></canvas>
          </div>
        </div>
      </div>
    </article>
  `;
}
