import { parseGpxText } from './gpx-parser.js';
import {
  extractGpxCoordinates,
  parseCoordinateInput,
  attachMapPicker,
  renderCoordinateInstructionsHtml,
} from './gps-helper.js';
import {
  validateRouteSubmission,
  buildSubmissionPayload,
} from './route-submission.js';
import { submitRoutePR } from './pr-service.js';
import { escHtml, safe } from './utils.js';

const SWAVESEY_CENTER = [52.3063, -0.0004];

const state = {
  gpxText: '',
  parsedGpx: null,
  cafes: [],
  editingCafeIdx: -1,
  pickedCoord: null,
  pickTarget: 'cafe',
  existingFilenames: [],
  map: null,
  trackLayer: null,
  pickerCtrl: null,
};

function showEl(id, show) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.toggle('hidden', !show);
}

function setAlert(id, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!msg) {
    el.textContent = '';
    el.className = 'hidden';
    el.removeAttribute('role');
  } else {
    el.textContent = msg;
    el.className = 'error-msg';
    el.setAttribute('role', 'alert');
  }
}

function initPickerMap() {
  const L = window.L;
  const container = document.getElementById('pickerMap');
  if (!L || !container) return;

  state.map = L.map(container).setView(SWAVESEY_CENTER, 11);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 18,
  }).addTo(state.map);

  state.pickerCtrl = attachMapPicker(L, state.map, {
    onPick: ({ lat, lon }) => {
      updatePickedCoordinate(lat, lon);
    },
  });
}

function applyPickedToTarget(target, lat, lon) {
  if (target === 'start') {
    document.getElementById('startLatInput').value = String(lat);
    document.getElementById('startLonInput').value = String(lon);
  } else if (target === 'end') {
    document.getElementById('endLatInput').value = String(lat);
    document.getElementById('endLonInput').value = String(lon);
  }
}

function updatePickedCoordinate(lat, lon) {
  const rLat = Number(Number(lat).toFixed(6));
  const rLon = Number(Number(lon).toFixed(6));
  state.pickedCoord = { lat: rLat, lon: rLon };

  const latEl = document.getElementById('pickedLatInput');
  const lonEl = document.getElementById('pickedLonInput');
  const readout = document.getElementById('pickedCoordReadout');
  if (latEl) latEl.value = String(rLat);
  if (lonEl) lonEl.value = String(rLon);
  if (readout) readout.textContent = `Picked: ${rLat}, ${rLon}`;
  applyPickedToTarget(state.pickTarget, rLat, rLon);
  setAlert('cafeError', '');
}

function renderGpxTrackOnMap(parsed) {
  const L = window.L;
  if (!L || !state.map || !parsed?.points?.length) return;
  if (state.trackLayer) {
    state.map.removeLayer(state.trackLayer);
  }
  const latlngs = parsed.points.map((p) => [p.lat, p.lon]);
  state.trackLayer = L.polyline(latlngs, { color: '#2CBCB3', weight: 4 }).addTo(state.map);
  state.map.fitBounds(state.trackLayer.getBounds(), { padding: [24, 24] });
}

function renderCafeList() {
  const listEl = document.getElementById('cafeList');
  const emptyHint = document.getElementById('cafeEmptyHint');
  if (!listEl) return;

  if (emptyHint) {
    emptyHint.textContent =
      state.cafes.length === 0
        ? 'No waypoints yet—click the map to pick a café or stop location, then add it below.'
        : `${state.cafes.length} stop(s) attached to this route:`;
  }

  listEl.innerHTML = state.cafes
    .map(
      (c, idx) => `
      <li class="cafe-item">
        <div>
          <strong>${escHtml(c.name)}</strong>
          <div class="cafe-item-meta">${escHtml(String(c.lat))}, ${escHtml(String(c.lon))}</div>
        </div>
        <div class="cafe-item-actions">
          <button type="button" class="btn-secondary" data-edit-cafe="${idx}" style="min-height:32px;padding:0.25rem 0.6rem;font-size:0.8rem;">Edit</button>
          <button type="button" class="btn-danger-sm" data-remove-cafe="${idx}">Remove</button>
        </div>
      </li>`
    )
    .join('');

  listEl.querySelectorAll('[data-edit-cafe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-edit-cafe'));
      const cafe = state.cafes[idx];
      if (!cafe) return;
      state.editingCafeIdx = idx;
      document.getElementById('cafeNameInput').value = cafe.name;
      updatePickedCoordinate(cafe.lat, cafe.lon);
      if (state.pickerCtrl) state.pickerCtrl.setMarker(cafe.lat, cafe.lon);
      document.getElementById('addCafeBtn').textContent = 'Save Stop';
    });
  });

  listEl.querySelectorAll('[data-remove-cafe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-remove-cafe'));
      state.cafes.splice(idx, 1);
      if (state.editingCafeIdx === idx) {
        state.editingCafeIdx = -1;
        document.getElementById('addCafeBtn').textContent = 'Add Café / Waypoint';
      }
      renderCafeList();
    });
  });
}

function clearGpxExtractedFields() {
  state.gpxText = '';
  state.parsedGpx = null;
  ['startLatInput', 'startLonInput', 'endLatInput', 'endLonInput'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  showEl('gpxSummary', false);
  showEl('gpxWarning', false);
}

async function handleGpxFile(file) {
  setAlert('gpxError', '');
  showEl('gpxSummary', false);
  showEl('gpxWarning', false);

  if (!file) return;
  if (!file.name.toLowerCase().endsWith('.gpx')) {
    clearGpxExtractedFields();
    setAlert('gpxError', 'Invalid file type: please upload a .gpx file.');
    return;
  }

  try {
    const text = await file.text();
    const parsed = parseGpxText(text);
    const coords = extractGpxCoordinates(parsed);

    state.gpxText = text;
    state.parsedGpx = parsed;

    const nameEl = document.getElementById('routeNameInput');
    if (nameEl && parsed.name) nameEl.value = parsed.name;
    document.getElementById('routeDistInput').value = parsed.totalDistMi.toFixed(2);
    document.getElementById('routeAscentInput').value = String(Math.round(parsed.totalAscentM));
    if (coords.direction) document.getElementById('routeDirInput').value = coords.direction;

    document.getElementById('startLatInput').value = coords.start.lat.toFixed(6);
    document.getElementById('startLonInput').value = coords.start.lon.toFixed(6);
    document.getElementById('endLatInput').value = coords.end.lat.toFixed(6);
    document.getElementById('endLonInput').value = coords.end.lon.toFixed(6);

    state.cafes = (coords.waypoints || []).map((w) => ({
      name: w.name || 'Waypoint',
      lat: Number(w.lat.toFixed(6)),
      lon: Number(w.lon.toFixed(6)),
    }));
    renderCafeList();
    renderGpxTrackOnMap(parsed);

    const summaryEl = document.getElementById('gpxSummary');
    summaryEl.textContent = `Loaded "${parsed.name || file.name}" — ${parsed.totalDistMi.toFixed(1)} mi, ${Math.round(parsed.totalAscentM)} m ascent, ${parsed.points.length} track points.`;
    summaryEl.classList.remove('hidden');

    if (parsed.totalDistMi < 2) {
      const warnEl = document.getElementById('gpxWarning');
      warnEl.textContent = `Short track (${parsed.totalDistMi.toFixed(1)} mi): overlap detection ignores the first 2 miles by default.`;
      warnEl.classList.remove('hidden');
    }
  } catch (err) {
    clearGpxExtractedFields();
    setAlert('gpxError', `Could not parse GPX file: ${err.message || 'Invalid XML'}`);
  }
}

function collectFormData() {
  return {
    route_name: safe(document.getElementById('routeNameInput')?.value),
    type: safe(document.getElementById('routeTypeInput')?.value) || 'Road',
    region: safe(document.getElementById('routeRegionInput')?.value) || 'Cambridge Core',
    direction: safe(document.getElementById('routeDirInput')?.value),
    distance_miles: document.getElementById('routeDistInput')?.value,
    ascent_metres: document.getElementById('routeAscentInput')?.value,
    recommended_speed_mph: document.getElementById('routeSpeedInput')?.value,
    garmin_link: safe(document.getElementById('garminLinkInput')?.value),
    source: safe(document.getElementById('sourceInput')?.value),
    busway_segment: Boolean(document.getElementById('buswayInput')?.checked),
    notes: safe(document.getElementById('notesInput')?.value),
    start_lat: document.getElementById('startLatInput')?.value,
    start_lon: document.getElementById('startLonInput')?.value,
    end_lat: document.getElementById('endLatInput')?.value,
    end_lon: document.getElementById('endLonInput')?.value,
    cafes: state.cafes,
  };
}

function handleSmartPaste() {
  const input = document.getElementById('smartPasteInput');
  const raw = safe(input?.value);
  if (!raw) {
    setAlert('smartPasteMsg', '');
    return;
  }
  const parsed = parseCoordinateInput(raw);
  if (!parsed) {
    setAlert('smartPasteMsg', 'Could not parse coordinates. Try "52.3063, -0.0004" or a Google Maps URL.');
    return;
  }
  setAlert('smartPasteMsg', '');
  updatePickedCoordinate(parsed.lat, parsed.lon);
  if (state.pickerCtrl) {
    state.pickerCtrl.setMarker(parsed.lat, parsed.lon);
  }
  if (state.map) {
    state.map.setView([parsed.lat, parsed.lon], Math.max(state.map.getZoom(), 13));
  }
}

function handleAddOrSaveCafe() {
  setAlert('cafeError', '');
  const name = safe(document.getElementById('cafeNameInput')?.value);
  if (!state.pickedCoord) {
    setAlert('cafeError', 'Please click on the map (or paste coordinates) to pick a location first.');
    return;
  }
  if (!name) {
    setAlert('cafeError', 'Please enter a café or waypoint name.');
    return;
  }

  const entry = {
    name,
    lat: state.pickedCoord.lat,
    lon: state.pickedCoord.lon,
  };

  if (state.editingCafeIdx >= 0) {
    state.cafes[state.editingCafeIdx] = entry;
    state.editingCafeIdx = -1;
    document.getElementById('addCafeBtn').textContent = 'Add Café / Waypoint';
  } else {
    state.cafes.push(entry);
  }

  document.getElementById('cafeNameInput').value = '';
  renderCafeList();
}

function renderPreviewBox(payload) {
  const box = document.getElementById('prPreviewBox');
  if (!box) return;
  box.innerHTML = `
    <div><strong>PR Branch:</strong> <code>${escHtml(payload.branch)}</code></div>
    <div><strong>GPX File:</strong> <code>${escHtml(payload.gpxPath)}</code></div>
    <div><strong>Metadata File:</strong> <code>${escHtml(payload.submissionPath)}</code></div>
    <div><strong>Generated gpx_url:</strong> <code>${escHtml(payload.gpx_url)}</code></div>
    <pre>${escHtml(JSON.stringify(payload.sheetRow, null, 2))}</pre>
  `;
  box.classList.remove('hidden');
}

async function handlePreviewOrSubmit(doSubmit) {
  setAlert('submitError', '');
  showEl('submitResult', false);

  const formData = collectFormData();
  const validation = validateRouteSubmission(formData, state.gpxText);
  if (!validation.valid) {
    const firstErr = Object.values(validation.errors)[0] || 'Please fix the highlighted fields.';
    setAlert('submitError', firstErr);
    return;
  }

  const payload = buildSubmissionPayload(formData, state.parsedGpx, state.gpxText, {
    existingFilenames: state.existingFilenames,
  });
  renderPreviewBox(payload);

  if (!doSubmit) return;

  const mode = document.getElementById('transportModeSelect')?.value || 'local-dev';
  const token = safe(document.getElementById('githubPatInput')?.value);

  try {
    const res = await submitRoutePR(payload, { mode, token });
    const resultEl = document.getElementById('submitResult');
    if (res.prUrl) {
      resultEl.innerHTML = `Pull Request created! <a href="${escHtml(res.prUrl)}" target="_blank" rel="noopener noreferrer">View PR (${escHtml(res.prUrl)})</a> — files: <code>${escHtml(res.files.join(', '))}</code>`;
    } else {
      resultEl.innerHTML = `Dry-run complete for branch <code>${escHtml(res.branch)}</code> — files: <code>${escHtml(res.files.join(', '))}</code>`;
    }
    resultEl.classList.remove('hidden');
  } catch (err) {
    setAlert('submitError', err.message || 'Submission failed.');
  }
}

async function loadExistingTracksIndex() {
  try {
    const baseUrl = import.meta.env?.BASE_URL || '/socc-route-finder/';
    const res = await fetch(`${baseUrl}data/gpx-tracks-index.json`);
    if (!res.ok) return;
    const data = await res.json();
    state.existingFilenames = Object.keys(data?.routes || {});
  } catch {
    // Non-fatal if tracks index is not yet generated
  }
}

function init() {
  initPickerMap();
  renderCafeList();
  loadExistingTracksIndex();

  const guideEl = document.getElementById('coordGuideContent');
  if (guideEl) guideEl.innerHTML = renderCoordinateInstructionsHtml();

  const fileInput = document.getElementById('gpxFileInput');
  fileInput?.addEventListener('change', (e) => handleGpxFile(e.target.files?.[0]));

  const dropzone = document.getElementById('gpxDropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      handleGpxFile(e.dataTransfer?.files?.[0]);
    });
  }

  const pasteInput = document.getElementById('smartPasteInput');
  pasteInput?.addEventListener('change', handleSmartPaste);
  document.getElementById('applyPasteBtn')?.addEventListener('click', handleSmartPaste);

  document.getElementById('copyPickedCoordBtn')?.addEventListener('click', async () => {
    if (!state.pickedCoord) return;
    const text = `${state.pickedCoord.lat}, ${state.pickedCoord.lon}`;
    try {
      await navigator.clipboard?.writeText(text);
      const btn = document.getElementById('copyPickedCoordBtn');
      if (btn) {
        btn.textContent = 'Copied!';
        setTimeout(() => {
          btn.textContent = 'Copy Coordinates';
        }, 1800);
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  });

  document.getElementById('setStartBtn')?.addEventListener('click', () => {
    state.pickTarget = 'start';
    if (state.pickedCoord) {
      applyPickedToTarget('start', state.pickedCoord.lat, state.pickedCoord.lon);
    }
  });
  document.getElementById('setEndBtn')?.addEventListener('click', () => {
    state.pickTarget = 'end';
    if (state.pickedCoord) {
      applyPickedToTarget('end', state.pickedCoord.lat, state.pickedCoord.lon);
    }
  });

  document.getElementById('addCafeBtn')?.addEventListener('click', handleAddOrSaveCafe);
  document.getElementById('previewPrBtn')?.addEventListener('click', () => handlePreviewOrSubmit(false));
  document.getElementById('submitPrBtn')?.addEventListener('click', () => handlePreviewOrSubmit(true));

  document.getElementById('transportModeSelect')?.addEventListener('change', (e) => {
    showEl('patFieldWrap', e.target.value === 'pat');
  });
}

init();
