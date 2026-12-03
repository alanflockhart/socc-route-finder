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
import { state, allRoutes } from './state.js';
import {
  getSelectedDayWeather,
  windAlignmentScore,
  windLabel,
  computeRouteMatchScore,
} from './weather.js';
import { parseGpxText } from './gpx-parser.js';

/* ════════════════════════════════════════════════════════════════════
   ROUTE COMPARISON
   ════════════════════════════════════════════════════════════════════ */
const compareSet = new Set();
const COMPARE_COLORS = ['#2CBCB3', '#f59e0b', '#8b5cf6'];

let compareChartInstance = null;
let compareRequestId = 0;
let lastFocusedElement = null;

export function isCompared(slug) {
  return compareSet.has(slug);
}

export function clearCompare() {
  compareSet.clear();
  updateCompareUI();
}

function destroyCompareChart() {
  if (compareChartInstance) {
    try {
      compareChartInstance.destroy();
    } catch (e) {}
    compareChartInstance = null;
  }
}

function showToast(msg) {
  const existing = document.getElementById('socc-toast');
  if (existing) existing.remove();
  const toast = document.createElement('div');
  toast.id = 'socc-toast';
  toast.textContent = msg;
  toast.style.cssText =
    'position:fixed;bottom:5rem;left:50%;transform:translateX(-50%);background:var(--dark);color:#fff;padding:0.6rem 1.2rem;border-radius:2rem;font-size:0.85rem;z-index:9999;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,0.3);opacity:1;transition:opacity 0.3s ease';
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

export function toggleCompare(slug) {
  if (compareSet.has(slug)) {
    compareSet.delete(slug);
  } else {
    if (compareSet.size >= 3) {
      showToast('Comparison is limited to 3 routes');
      return;
    }
    compareSet.add(slug);
  }
  updateCompareUI();
}

function updateCompareUI() {
  document.querySelectorAll('.compare-toggle').forEach((btn) => {
    const slug = btn.id.replace('cmp-', '');
    const active = compareSet.has(slug);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    const check = btn.querySelector('.compare-check');
    if (check) check.textContent = active ? '✓' : '';
  });

  const bar = document.getElementById('compareBar');
  const chips = document.getElementById('compareChips');
  const btn = document.getElementById('compareBtn');
  if (!bar || !chips || !btn) return;

  if (compareSet.size > 0) {
    bar.classList.add('visible');
    chips.innerHTML = Array.from(compareSet)
      .map((slug) => {
        const route = allRoutes.find((r) => slugify(r.route_name) === slug);
        const name = route ? escHtml(safe(route.route_name)) : escHtml(slug);
        return `<span class="compare-chip">
        ${name}
        <button type="button" class="compare-chip-remove" onclick="window.toggleCompare('${escHtml(slug)}')" aria-label="Remove ${name}">✕</button>
      </span>`;
      })
      .join('');
    btn.disabled = compareSet.size < 2;
  } else {
    bar.classList.remove('visible');
  }
}

function handleModalKeydown(e) {
  const overlay = document.getElementById('compareOverlay');
  if (!overlay || !overlay.classList.contains('visible')) return;

  if (e.key === 'Escape') {
    e.preventDefault();
    closeComparison();
    return;
  }

  if (e.key === 'Tab') {
    const modal = document.getElementById('compareModal');
    if (!modal) return;
    const focusable = Array.from(
      modal.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusable.length === 0) {
      e.preventDefault();
      modal.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === modal)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
}

export function initCompare() {
  const compareBtn = document.getElementById('compareBtn');
  const closeBtn = document.getElementById('compareClose');
  const overlay = document.getElementById('compareOverlay');

  if (compareBtn) {
    compareBtn.addEventListener('click', () => {
      if (compareSet.size >= 2) showComparison();
    });
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', closeComparison);
  }
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeComparison();
    });
  }
  document.removeEventListener('keydown', handleModalKeydown);
  document.addEventListener('keydown', handleModalKeydown);
}

export function showComparison() {
  const slugs = Array.from(compareSet);
  const routes = slugs
    .map((slug) => allRoutes.find((r) => slugify(r.route_name) === slug))
    .filter(Boolean);
  if (routes.length < 2) return;

  const body = document.getElementById('compareBody');
  const overlay = document.getElementById('compareOverlay');
  if (!body || !overlay) return;

  destroyCompareChart();
  lastFocusedElement = document.activeElement;

  const metrics = [
    { label: 'Route', key: 'name' },
    { label: 'Distance', key: 'distance', unit: ' mi' },
    { label: 'Ascent', key: 'ascent', unit: ' m' },
    { label: 'Type', key: 'type' },
    { label: 'Direction', key: 'direction' },
    { label: 'Ride time', key: 'time' },
    { label: 'With coffee', key: 'coffee_time' },
    { label: 'Café', key: 'cafe' },
    { label: 'Wind', key: 'wind' },
    { label: 'Match', key: 'match' },
    { label: 'Busway', key: 'busway' },
    { label: 'Last ridden', key: 'last_ridden' },
  ];

  const getCellVal = (route, key) => {
    switch (key) {
      case 'name':
        return escHtml(safe(route.route_name));
      case 'distance':
        return safeNum(route.distance_miles) || '—';
      case 'ascent':
        return safeNum(route.ascent_metres) || '—';
      case 'type':
        return escHtml(safe(route.type) || '—');
      case 'direction':
        return escHtml(normaliseDir(route.direction) || '—');
      case 'time':
        return escHtml(safe(route.estimated_time) || '—');
      case 'coffee_time':
        return escHtml(safe(route.time_with_coffee) || '—');
      case 'cafe':
        return route.cafe_name ? escHtml(safe(route.cafe_name)) : '—';
      case 'wind': {
        const cmpDay = getSelectedDayWeather();
        if (!cmpDay) return '—';
        const ws = windAlignmentScore(normaliseDir(route.direction), cmpDay);
        const wl = windLabel(ws);
        return `<span class="compare-wind-cell ${wl.cls.replace('pick-', 'card-wind-badge ')}">${escHtml(wl.text)}</span>`;
      }
      case 'match': {
        if (state.fmrPrefs && route.fmrScore !== undefined) return route.fmrScore + '%';
        const cmpDayM = getSelectedDayWeather();
        if (!cmpDayM) return '—';
        const targetDist = state.targetDistance || CONFIG.TARGET_DISTANCE || 40;
        return computeRouteMatchScore(route, cmpDayM, targetDist) + '%';
      }
      case 'busway':
        return route.busway_segment === true || route.busway_segment === 'TRUE' ? 'Yes' : 'No';
      case 'last_ridden':
        return escHtml(safe(route.last_ridden) || 'Never');
      default:
        return '—';
    }
  };

  let tableHtml = '<table class="compare-table"><tbody>';
  metrics.forEach((metric) => {
    tableHtml += '<tr>';
    tableHtml += `<th>${escHtml(metric.label)}</th>`;
    routes.forEach((route) => {
      const val = getCellVal(route, metric.key);
      const unit = metric.unit && val !== '—' ? metric.unit : '';
      const cls = metric.key === 'name' ? ' class="compare-route-name"' : '';
      tableHtml += `<td${cls}>${val}${unit}</td>`;
    });
    tableHtml += '</tr>';
  });
  tableHtml += '</tbody></table>';

  tableHtml += `
    <div class="compare-elev-wrap">
      <div class="compare-elev-title">Elevation Profiles (overlaid)</div>
      <div class="compare-elev-chart">
        <canvas id="compareElevChart"></canvas>
      </div>
    </div>`;

  body.innerHTML = tableHtml;
  overlay.classList.add('visible');
  overlay.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';

  const closeBtn = document.getElementById('compareClose');
  if (closeBtn && typeof closeBtn.focus === 'function') {
    closeBtn.focus();
  }

  loadCompareElevations(routes);
}

export function downsampleElevationPoints(points, maxPoints = 120) {
  if (points.length <= maxPoints) {
    return points.map((p) => ({
      x: Number(p.cumDistMi.toFixed(2)),
      y: Math.round(p.ele * 10) / 10,
    }));
  }
  const result = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = i === maxPoints - 1 ? points.length - 1 : Math.round(i * step);
    const p = points[idx];
    result.push({
      x: Number(p.cumDistMi.toFixed(2)),
      y: Math.round(p.ele * 10) / 10,
    });
  }
  return result;
}

function loadCompareElevations(routes) {
  const canvas = document.getElementById('compareElevChart');
  const overlay = document.getElementById('compareOverlay');
  if (!canvas || typeof Chart === 'undefined') return;

  const reqId = ++compareRequestId;

  const fetchElevation = (route, i) => {
    const gpxUrl = safe(route.gpx_url) ? safeUrl(normaliseGpxUrl(safe(route.gpx_url))) : '';
    if (!gpxUrl) return Promise.resolve(null);
    return fetch(gpxUrl)
      .then((r) => {
        if (!r.ok) return null;
        return r.text();
      })
      .then((gpxText) => {
        if (!gpxText) return null;
        const parsed = parseGpxText(gpxText);
        const elePoints = parsed.points.filter((p) => p.ele !== null);
        if (elePoints.length === 0) return null;
        return {
          label: safe(route.route_name),
          data: downsampleElevationPoints(elePoints, 120),
          borderColor: COMPARE_COLORS[i % COMPARE_COLORS.length],
          backgroundColor: COMPARE_COLORS[i % COMPARE_COLORS.length] + '20',
          fill: true,
          tension: 0.3,
          pointRadius: 0,
          borderWidth: 2,
        };
      })
      .catch(() => null);
  };

  Promise.all(routes.map((route, i) => fetchElevation(route, i))).then((results) => {
    if (reqId !== compareRequestId) return;
    if (!overlay || !overlay.classList.contains('visible')) return;
    const datasets = results.filter(Boolean);
    renderCompareChart(canvas, datasets);
  });
}

function renderCompareChart(canvas, datasets) {
  destroyCompareChart();
  if (datasets.length === 0) {
    if (canvas.parentElement) {
      canvas.parentElement.innerHTML =
        '<div style="text-align:center;padding:2rem;color:var(--grey-500);font-size:0.82rem">No GPX elevation data available for these routes</div>';
    }
    return;
  }

  compareChartInstance = new Chart(canvas, {
    type: 'line',
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      parsing: { xAxisKey: 'x', yAxisKey: 'y' },
      interaction: { intersect: false, mode: 'nearest', axis: 'x' },
      plugins: {
        legend: {
          display: true,
          position: 'top',
          labels: {
            usePointStyle: true,
            padding: 12,
            font: { size: 11, family: "'Inter', sans-serif" },
          },
        },
        tooltip: {
          callbacks: {
            title: (items) =>
              items.length > 0 ? `${Number(items[0].parsed.x).toFixed(1)} mi` : '',
            label: (ctx) => `${ctx.dataset.label}: ${Math.round(ctx.parsed.y)}m`,
          },
        },
      },
      scales: {
        x: {
          type: 'linear',
          min: 0,
          display: true,
          title: { display: true, text: 'Distance (miles)', font: { size: 10 } },
          ticks: {
            maxTicksLimit: 6,
            font: { size: 9 },
            callback: (val) => `${val} mi`,
          },
          grid: { display: false },
        },
        y: {
          display: true,
          title: { display: true, text: 'Elevation (m)', font: { size: 10 } },
          ticks: { font: { size: 9 } },
          grid: { color: 'rgba(0,0,0,0.05)' },
        },
      },
    },
  });
}

export function closeComparison() {
  compareRequestId++;
  destroyCompareChart();
  const overlay = document.getElementById('compareOverlay');
  if (overlay) {
    overlay.classList.remove('visible');
    overlay.setAttribute('aria-hidden', 'true');
  }
  document.body.style.overflow = '';
  if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') {
    lastFocusedElement.focus();
  }
  lastFocusedElement = null;
}
