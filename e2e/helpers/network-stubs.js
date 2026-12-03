import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const FIXTURES_DIR = path.resolve(__dirname, '../fixtures');
export const GPX_FIXTURES_DIR = path.join(FIXTURES_DIR, 'gpx');
export const DATA_FIXTURES_DIR = path.join(FIXTURES_DIR, 'data');

const TRANSPARENT_PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

export function readDataFixture(name) {
  return fs.readFileSync(path.join(DATA_FIXTURES_DIR, name), 'utf8');
}

export function gpxFixturePath(name) {
  return path.join(GPX_FIXTURES_DIR, name);
}

export function appUrl(relPath = '') {
  const clean = String(relPath).replace(/^\/+/, '');
  return `./${clean}`;
}

/* ── Lightweight offline shims for Leaflet, L.GPX, Chart.js ───────── */
const LEAFLET_CSS_SHIM = `
.leaflet-container { position: relative; overflow: hidden; min-height: 220px; background: #e5e7eb; }
.leaflet-pane, .leaflet-tile-pane, .leaflet-overlay-pane, .leaflet-marker-pane, .leaflet-popup-pane { position: absolute; left: 0; top: 0; }
.leaflet-marker-icon, .leaflet-interactive { cursor: pointer; }
.leaflet-popup { position: absolute; background: #fff; padding: 8px; border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.2); z-index: 1000; }
`;

const LEAFLET_JS_SHIM = `
(function (global) {
  if (global.L) return;

  function LatLng(lat, lng) {
    this.lat = Number(lat);
    this.lng = Number(lng);
  }
  LatLng.prototype.distanceTo = function (other) {
    var R = 6371000;
    var p1 = (this.lat * Math.PI) / 180;
    var p2 = (other.lat * Math.PI) / 180;
    var dp = ((other.lat - this.lat) * Math.PI) / 180;
    var dl = ((other.lng - this.lng) * Math.PI) / 180;
    var a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  function LatLngBounds(sw, ne) {
    this._minLat = 90; this._maxLat = -90;
    this._minLng = 180; this._maxLng = -180;
    if (sw) this.extend(sw);
    if (ne) this.extend(ne);
  }
  LatLngBounds.prototype.extend = function (pt) {
    if (!pt) return this;
    if (pt instanceof LatLngBounds) {
      this._minLat = Math.min(this._minLat, pt._minLat);
      this._maxLat = Math.max(this._maxLat, pt._maxLat);
      this._minLng = Math.min(this._minLng, pt._minLng);
      this._maxLng = Math.max(this._maxLng, pt._maxLng);
      return this;
    }
    var lat = Array.isArray(pt) ? Number(pt[0]) : Number(pt.lat);
    var lng = Array.isArray(pt) ? Number(pt[1]) : Number(pt.lng != null ? pt.lng : pt.lon);
    if (!isNaN(lat) && !isNaN(lng)) {
      this._minLat = Math.min(this._minLat, lat);
      this._maxLat = Math.max(this._maxLat, lat);
      this._minLng = Math.min(this._minLng, lng);
      this._maxLng = Math.max(this._maxLng, lng);
    }
    return this;
  };
  LatLngBounds.prototype.contains = function (pt) {
    var lat = Array.isArray(pt) ? Number(pt[0]) : Number(pt.lat);
    var lng = Array.isArray(pt) ? Number(pt[1]) : Number(pt.lng != null ? pt.lng : pt.lon);
    if (this._minLat > this._maxLat) return true;
    return lat >= this._minLat - 1 && lat <= this._maxLat + 1 && lng >= this._minLng - 1 && lng <= this._maxLng + 1;
  };
  LatLngBounds.prototype.getCenter = function () {
    if (this._minLat > this._maxLat) return new LatLng(52.3063, -0.0004);
    return new LatLng((this._minLat + this._maxLat) / 2, (this._minLng + this._maxLng) / 2);
  };
  LatLngBounds.prototype.toBBoxString = function () {
    return [this._minLng, this._minLat, this._maxLng, this._maxLat].join(',');
  };
  LatLngBounds.prototype.isValid = function () {
    return this._minLat <= this._maxLat;
  };

  function Evented() { this._ev = {}; }
  Evented.prototype.on = function (type, fn) {
    var self = this;
    String(type).split(/\\s+/).forEach(function (t) {
      if (!t) return;
      (self._ev[t] = self._ev[t] || []).push(fn);
    });
    return this;
  };
  Evented.prototype.once = function (type, fn) {
    var self = this;
    function wrapper(e) { self.off(type, wrapper); fn.call(self, e); }
    return this.on(type, wrapper);
  };
  Evented.prototype.off = function (type, fn) {
    if (!this._ev[type]) return this;
    if (!fn) { this._ev[type] = []; return this; }
    this._ev[type] = this._ev[type].filter(function (f) { return f !== fn; });
    return this;
  };
  Evented.prototype.fire = function (type, data) {
    var list = this._ev[type] || [];
    for (var i = 0; i < list.length; i++) {
      list[i].call(this, Object.assign({ type: type, target: this }, data || {}));
    }
    return this;
  };

  function Layer() { Evented.call(this); this._map = null; }
  Layer.prototype = Object.create(Evented.prototype);
  Layer.prototype.addTo = function (map) {
    if (map && map.addLayer) map.addLayer(this);
    return this;
  };
  Layer.prototype.remove = function () {
    if (this._map && this._map.removeLayer) this._map.removeLayer(this);
    return this;
  };
  Layer.prototype.bindPopup = function (html) { this._popupHtml = html; return this; };
  Layer.prototype.bindTooltip = function (html) { this._tooltipHtml = html; return this; };
  Layer.prototype.setTooltipContent = function (html) { this._tooltipHtml = html; return this; };
  Layer.prototype.openPopup = function () {
    if (this._map && this._popupHtml) this._map._showPopup(this._popupHtml);
    return this;
  };
  Layer.prototype.setStyle = function () { return this; };

  function FeatureGroup() { Layer.call(this); this._layers = []; }
  FeatureGroup.prototype = Object.create(Layer.prototype);
  FeatureGroup.prototype.addLayer = function (l) {
    this._layers.push(l);
    if (this._map && l._mount) l._mount(this._map);
    return this;
  };
  FeatureGroup.prototype.removeLayer = function (l) {
    this._layers = this._layers.filter(function (x) { return x !== l; });
    if (l._unmount) l._unmount();
    return this;
  };
  FeatureGroup.prototype.clearLayers = function () {
    this._layers.forEach(function (l) { if (l._unmount) l._unmount(); });
    this._layers = [];
    return this;
  };
  FeatureGroup.prototype.getLayers = function () { return this._layers.slice(); };
  FeatureGroup.prototype.eachLayer = function (fn) { this._layers.forEach(fn); return this; };
  FeatureGroup.prototype.getBounds = function () {
    var b = new LatLngBounds();
    this._layers.forEach(function (l) {
      if (l.getLatLng) b.extend(l.getLatLng());
      else if (l.getLatLngs) l.getLatLngs().forEach(function (p) { b.extend(p); });
      else if (l.getBounds) b.extend(l.getBounds());
    });
    return b;
  };

  function Marker(latlng, opts) {
    Layer.call(this);
    this._latlng = Array.isArray(latlng) ? new LatLng(latlng[0], latlng[1]) : new LatLng(latlng.lat, latlng.lng);
    this.options = opts || {};
  }
  Marker.prototype = Object.create(Layer.prototype);
  Marker.prototype.getLatLng = function () { return this._latlng; };
  Marker.prototype.setLatLng = function (ll) {
    this._latlng = Array.isArray(ll) ? new LatLng(ll[0], ll[1]) : new LatLng(ll.lat, ll.lng);
    this.fire('move', { latlng: this._latlng });
    return this;
  };
  Marker.prototype._mount = function (map) {
    this._map = map;
    if (!map._markerPane) return;
    var el = document.createElement('div');
    el.className = 'leaflet-marker-icon leaflet-interactive' + (this.options.draggable ? ' leaflet-marker-draggable' : '');
    if (this.options.icon && this.options.icon.className) {
      String(this.options.icon.className).split(/\\s+/).forEach(function (cls) {
        if (cls) el.classList.add(cls);
      });
    }
    el.style.cssText = 'position:absolute;left:40px;top:40px;width:16px;height:16px;';
    var self = this;
    var dragged = false;
    el.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (dragged) {
        dragged = false;
        return;
      }
      self.fire('click', { latlng: self._latlng });
      if (self._popupHtml) map._showPopup(self._popupHtml);
    });
    if (this.options.draggable) {
      el.addEventListener('mousedown', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var startX = ev.clientX;
        var startY = ev.clientY;
        var startLeft = parseFloat(el.style.left || '40') || 40;
        var startTop = parseFloat(el.style.top || '40') || 40;
        var startLL = self._latlng;
        var moved = false;
        self.fire('dragstart', { target: self, latlng: self._latlng });
        function onMove(moveEv) {
          var dx = moveEv.clientX - startX;
          var dy = moveEv.clientY - startY;
          if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moved = true;
          var rect = map._container ? map._container.getBoundingClientRect() : { width: 400, height: 260 };
          var w = rect.width || 400;
          var h = rect.height || 260;
          var lat = Number((startLL.lat - (dy / h) * 0.1).toFixed(6));
          var lng = Number((startLL.lng + (dx / w) * 0.15).toFixed(6));
          self._latlng = new LatLng(lat, lng);
          el.style.left = (startLeft + dx) + 'px';
          el.style.top = (startTop + dy) + 'px';
          self.fire('drag', { target: self, latlng: self._latlng });
        }
        function onUp(upEv) {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          var dx = upEv.clientX - startX;
          var dy = upEv.clientY - startY;
          var rect = map._container ? map._container.getBoundingClientRect() : { width: 400, height: 260 };
          var w = rect.width || 400;
          var h = rect.height || 260;
          var lat = Number((startLL.lat - (dy / h) * 0.1).toFixed(6));
          var lng = Number((startLL.lng + (dx / w) * 0.15).toFixed(6));
          self._latlng = new LatLng(lat, lng);
          if (moved) dragged = true;
          self.fire('move', { target: self, latlng: self._latlng });
          self.fire('dragend', { target: self, latlng: self._latlng });
        }
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }
    this._el = el;
    map._markerPane.appendChild(el);
  };
  Marker.prototype._unmount = function () {
    if (this._el && this._el.parentNode) this._el.parentNode.removeChild(this._el);
    this._el = null;
  };

  function CircleMarker(latlng, opts) {
    Marker.call(this, latlng, opts);
  }
  CircleMarker.prototype = Object.create(Marker.prototype);

  function Polyline(latlngs, opts) {
    Layer.call(this);
    this._latlngs = (latlngs || []).map(function (p) {
      return Array.isArray(p) ? new LatLng(p[0], p[1]) : new LatLng(p.lat, p.lng);
    });
    this.options = opts || {};
  }
  Polyline.prototype = Object.create(Layer.prototype);
  Polyline.prototype.getLatLngs = function () { return this._latlngs; };
  Polyline.prototype.getBounds = function () {
    var b = new LatLngBounds();
    this._latlngs.forEach(function (p) { b.extend(p); });
    return b;
  };
  Polyline.prototype._mount = function (map) {
    this._map = map;
    if (!map._overlayPane) return;
    var el = document.createElement('div');
    el.className = 'leaflet-interactive';
    el.style.cssText = 'position:absolute;left:10px;top:10px;width:20px;height:4px;';
    var self = this;
    el.addEventListener('click', function (ev) {
      ev.stopPropagation();
      self.fire('click', { latlng: self._latlngs[0] || new LatLng(52.3063, -0.0004) });
      if (self._popupHtml) map._showPopup(self._popupHtml);
    });
    this._el = el;
    map._overlayPane.appendChild(el);
  };
  Polyline.prototype._unmount = function () {
    if (this._el && this._el.parentNode) this._el.parentNode.removeChild(this._el);
    this._el = null;
  };

  function LeafletMap(target) {
    Evented.call(this);
    var el = typeof target === 'string' ? document.getElementById(target) : target;
    this._container = el;
    this._layers = [];
    this._center = new LatLng(52.3063, -0.0004);
    this._zoom = 11;
    if (el) {
      el.classList.add('leaflet-container');
      if (!el.style.height && !el.clientHeight) el.style.minHeight = '260px';
      el.innerHTML = '';
      this._overlayPane = document.createElement('div');
      this._overlayPane.className = 'leaflet-pane leaflet-overlay-pane';
      this._markerPane = document.createElement('div');
      this._markerPane.className = 'leaflet-pane leaflet-marker-pane';
      this._popupPane = document.createElement('div');
      this._popupPane.className = 'leaflet-pane leaflet-popup-pane';
      el.appendChild(this._overlayPane);
      el.appendChild(this._markerPane);
      el.appendChild(this._popupPane);
      var self = this;
      el.addEventListener('click', function (ev) {
        var rect = el.getBoundingClientRect();
        var relX = rect.width ? ((ev.clientX - rect.left) / rect.width - 0.5) : 0;
        var relY = rect.height ? ((ev.clientY - rect.top) / rect.height - 0.5) : 0;
        var lat = Number((self._center.lat - relY * 0.1).toFixed(6));
        var lng = Number((self._center.lng + relX * 0.15).toFixed(6));
        self.fire('click', { latlng: new LatLng(lat, lng), originalEvent: ev });
      });
    }
  }
  LeafletMap.prototype = Object.create(Evented.prototype);
  LeafletMap.prototype.getContainer = function () { return this._container; };
  LeafletMap.prototype.setView = function (c, z) {
    this._center = Array.isArray(c) ? new LatLng(c[0], c[1]) : new LatLng(c.lat, c.lng);
    if (z != null) this._zoom = z;
    this.fire('moveend');
    return this;
  };
  LeafletMap.prototype.fitBounds = function (b) {
    if (b && b.getCenter) {
      this._center = b.getCenter();
    } else if (Array.isArray(b) && b.length > 0) {
      var bounds = new LatLngBounds();
      b.forEach(function (pt) { bounds.extend(pt); });
      if (bounds.isValid()) this._center = bounds.getCenter();
    }
    this.fire('moveend');
    return this;
  };
  LeafletMap.prototype.invalidateSize = function () { return this; };
  LeafletMap.prototype.getCenter = function () { return this._center; };
  LeafletMap.prototype.getZoom = function () { return this._zoom; };
  LeafletMap.prototype.getBounds = function () {
    return new LatLngBounds([this._center.lat - 0.25, this._center.lng - 0.25], [this._center.lat + 0.25, this._center.lng + 0.25]);
  };
  LeafletMap.prototype.addLayer = function (l) {
    if (this._layers.indexOf(l) === -1) this._layers.push(l);
    l._map = this;
    if (l._mount) l._mount(this);
    if (l instanceof FeatureGroup) {
      var self = this;
      l.getLayers().forEach(function (sub) { if (sub._mount) sub._mount(self); });
    }
    return this;
  };
  LeafletMap.prototype.removeLayer = function (l) {
    this._layers = this._layers.filter(function (x) { return x !== l; });
    if (l._unmount) l._unmount();
    if (l instanceof FeatureGroup) {
      l.getLayers().forEach(function (sub) { if (sub._unmount) sub._unmount(); });
    }
    return this;
  };
  LeafletMap.prototype.hasLayer = function (l) { return this._layers.indexOf(l) !== -1; };
  LeafletMap.prototype.eachLayer = function (fn) { this._layers.slice().forEach(fn); return this; };
  LeafletMap.prototype.remove = function () {
    if (this._container) this._container.innerHTML = '';
    this._layers = [];
  };
  LeafletMap.prototype._showPopup = function (html) {
    if (!this._popupPane) return;
    this._popupPane.innerHTML = '<div class="leaflet-popup"><div class="leaflet-popup-content">' + html + '</div></div>';
  };

  global.L = {
    LatLng: LatLng,
    LatLngBounds: LatLngBounds,
    FeatureGroup: FeatureGroup,
    LayerGroup: FeatureGroup,
    latLng: function (a, b) { return new LatLng(a, b); },
    latLngBounds: function (a, b) { return new LatLngBounds(a, b); },
    map: function (el, opts) { return new LeafletMap(el, opts); },
    tileLayer: function () { return new Layer(); },
    layerGroup: function () { return new FeatureGroup(); },
    featureGroup: function () { return new FeatureGroup(); },
    marker: function (ll, opts) { return new Marker(ll, opts); },
    circleMarker: function (ll, opts) { return new CircleMarker(ll, opts); },
    polyline: function (lls, opts) { return new Polyline(lls, opts); },
    divIcon: function (opts) { return opts || {}; },
    icon: function (opts) { return opts || {}; }
  };
})(window);
`;

const LEAFLET_GPX_JS_SHIM = `
(function (global) {
  if (!global.L || global.L.GPX) return;
  function GPX(url, opts) {
    global.L.FeatureGroup.call(this);
    this.options = opts || { polyline_options: {} };
    this.options.polyline_options = this.options.polyline_options || {};
    this._elevData = [];
    this._distanceM = 0;
    var self = this;
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(function (xml) {
      var doc = new DOMParser().parseFromString(xml, 'text/xml');
      var pts = doc.querySelectorAll('trkpt, rtept');
      var lls = [];
      var cum = 0;
      var prev = null;
      pts.forEach(function (pt) {
        var lat = parseFloat(pt.getAttribute('lat'));
        var lon = parseFloat(pt.getAttribute('lon'));
        if (isNaN(lat) || isNaN(lon)) return;
        var ll = global.L.latLng(lat, lon);
        if (prev) cum += prev.distanceTo(ll);
        prev = ll;
        lls.push(ll);
        var eleEl = pt.querySelector('ele');
        var ele = eleEl ? parseFloat(eleEl.textContent) : 0;
        self._elevData.push([cum, isNaN(ele) ? 0 : ele]);
      });
      self._distanceM = cum;
      if (lls.length > 0) {
        self.addLayer(global.L.polyline(lls, self.options.polyline_options));
      }
      self.fire('loaded', { target: self });
    }).catch(function (err) {
      self.fire('error', { err: err });
    });
  }
  GPX.prototype = Object.create(global.L.FeatureGroup.prototype);
  GPX.prototype.get_elevation_data = function () { return this._elevData; };
  GPX.prototype.get_distance = function () { return this._distanceM; };
  global.L.GPX = GPX;
})(window);
`;

const CHART_JS_SHIM = `
(function (global) {
  if (global.Chart) return;
  function Chart(canvas, config) {
    this.canvas = canvas;
    this.config = config;
    this.data = (config && config.data) || { datasets: [] };
    this.tooltip = { setActiveElements: function () {} };
    if (canvas && typeof canvas.getContext === 'function') {
      try {
        var ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#e8621a';
          ctx.fillRect(0, 0, 20, 20);
        }
      } catch (e) {}
    }
  }
  Chart.prototype.destroy = function () {};
  Chart.prototype.update = function () {};
  global.Chart = Chart;
})(window);
`;

function buildDynamicHourlyJson(baseJsonStr, urlStr) {
  try {
    const u = new URL(urlStr);
    const startDate = u.searchParams.get('start_date');
    if (!startDate) return baseJsonStr;
    return baseJsonStr.replaceAll('2026-03-01', startDate);
  } catch {
    return baseJsonStr;
  }
}

export async function installNetworkStubs(page, overrides = {}) {
  const {
    resetStorage = true,
    routesCsv,
    cafesCsv,
    routesStatus = 200,
    cafesStatus = 200,
    abortRoutes = false,
    weatherDailyJson,
    weatherHourlyJson,
    weatherStatus = 200,
    tomtomResponse,
    tomtomStatus = 200,
    overpassResponse,
    overpassStatus = 200,
    tracksIndexOverride,
    tracksIndexStatus = 200,
    abortTracksIndex = false,
    gpxMap = {},
    gpxStatus = {},
    submitResponse,
    submitStatus = 200,
    onSubmit,
    forceOfflineCdn = false,
  } = overrides;

  const defaultRoutesCsv = readDataFixture('routes.csv');
  const defaultCafesCsv = readDataFixture('cafes.csv');
  const defaultWeatherDaily = readDataFixture('weather-daily.json');
  const defaultWeatherHourly = readDataFixture('weather-hourly.json');
  const defaultTomtom = readDataFixture('tomtom-incidents.json');
  const defaultOverpass = readDataFixture('overpass-stops.json');
  const defaultTracksIndex = readDataFixture('gpx-tracks-index.json');

  const submittedPayloads = [];
  const overpassQueries = [];

  if (resetStorage) {
    await page.addInitScript(() => {
      try {
        if (!sessionStorage.getItem('__socc_e2e_init')) {
          localStorage.clear();
          sessionStorage.setItem('__socc_e2e_init', '1');
        }
      } catch {
        // ignore storage restrictions
      }
    });
  }

  // 1. Google Sheets CSVs (Routes & Cafes)
  await page.route('https://docs.google.com/spreadsheets/**', async (route) => {
    const url = route.request().url();
    const isCafes = url.includes('gid=611949053') || url.includes('gid=2092417686');

    if (isCafes) {
      if (cafesStatus >= 400) {
        return route.fulfill({ status: cafesStatus, contentType: 'text/plain', body: 'Error' });
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        body: cafesCsv !== undefined ? cafesCsv : defaultCafesCsv,
      });
    }

    if (abortRoutes) {
      return route.abort('failed');
    }
    if (routesStatus >= 400) {
      return route.fulfill({ status: routesStatus, contentType: 'text/plain', body: 'Error' });
    }
    return route.fulfill({
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      body: routesCsv !== undefined ? routesCsv : defaultRoutesCsv,
    });
  });

  // 2. Open-Meteo daily & hourly
  await page.route('https://api.open-meteo.com/**', async (route) => {
    if (weatherStatus >= 400) {
      return route.fulfill({
        status: weatherStatus,
        contentType: 'application/json',
        body: JSON.stringify({ error: true, reason: 'Stubbed Open-Meteo error' }),
      });
    }
    const url = route.request().url();
    if (url.includes('hourly=')) {
      const raw =
        weatherHourlyJson !== undefined
          ? typeof weatherHourlyJson === 'string'
            ? weatherHourlyJson
            : JSON.stringify(weatherHourlyJson)
          : defaultWeatherHourly;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: buildDynamicHourlyJson(raw, url),
      });
    }
    const rawDaily =
      weatherDailyJson !== undefined
        ? typeof weatherDailyJson === 'string'
          ? weatherDailyJson
          : JSON.stringify(weatherDailyJson)
        : defaultWeatherDaily;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: rawDaily,
    });
  });

  // 3. TomTom Traffic Incidents
  await page.route('https://api.tomtom.com/**', async (route) => {
    if (tomtomStatus >= 400) {
      return route.fulfill({ status: tomtomStatus, contentType: 'application/json', body: '{"error":"stub"}' });
    }
    const body =
      tomtomResponse !== undefined
        ? typeof tomtomResponse === 'string'
          ? tomtomResponse
          : JSON.stringify(tomtomResponse)
        : defaultTomtom;
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });

  // 4. Overpass API
  await page.route('https://overpass-api.de/**', async (route) => {
    const postData = route.request().postData() || '';
    overpassQueries.push(postData);
    if (overpassStatus >= 400) {
      return route.fulfill({ status: overpassStatus, contentType: 'text/plain', body: 'Rate limited' });
    }
    const body =
      overpassResponse !== undefined
        ? typeof overpassResponse === 'string'
          ? overpassResponse
          : JSON.stringify(overpassResponse)
        : defaultOverpass;
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });

  // 5. OSM tiles & Google Fonts
  await page.route('https://*.tile.openstreetmap.org/**', async (route) => {
    return route.fulfill({ status: 200, contentType: 'image/png', body: TRANSPARENT_PNG_1X1 });
  });

  await page.route('https://fonts.googleapis.com/**', async (route) => {
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  });

  await page.route('https://fonts.gstatic.com/**', async (route) => {
    return route.fulfill({ status: 200, contentType: 'font/woff2', body: Buffer.alloc(0) });
  });

  // 6. CDN scripts & styles (try live fetch with short timeout, else local shims)
  await page.route('https://cdnjs.cloudflare.com/**', async (route) => {
    const url = route.request().url();
    if (!forceOfflineCdn) {
      try {
        const res = await route.fetch({ timeout: 2500 });
        if (res.ok()) {
          return route.fulfill({ response: res });
        }
      } catch {
        // offline fallback below
      }
    }
    if (url.includes('leaflet.min.css')) {
      return route.fulfill({ status: 200, contentType: 'text/css', body: LEAFLET_CSS_SHIM });
    }
    if (url.includes('leaflet-gpx')) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: LEAFLET_GPX_JS_SHIM });
    }
    if (url.includes('leaflet')) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: LEAFLET_JS_SHIM });
    }
    if (url.includes('chart')) {
      return route.fulfill({ status: 200, contentType: 'application/javascript', body: CHART_JS_SHIM });
    }
    return route.fulfill({ status: 200, contentType: 'text/plain', body: '' });
  });

  // 7. Local gpx-tracks-index.json
  await page.route('**/data/gpx-tracks-index.json*', async (route) => {
    if (abortTracksIndex) {
      return route.abort('failed');
    }
    if (tracksIndexStatus >= 400) {
      return route.fulfill({ status: tracksIndexStatus, contentType: 'application/json', body: '{"error":"not found"}' });
    }
    const body =
      tracksIndexOverride !== undefined
        ? typeof tracksIndexOverride === 'string'
          ? tracksIndexOverride
          : JSON.stringify(tracksIndexOverride)
        : defaultTracksIndex;
    return route.fulfill({ status: 200, contentType: 'application/json', body });
  });

  // 8. Local / fixture GPX files
  await page.route('**/gpx/*.gpx*', async (route) => {
    const url = route.request().url();
    const urlObj = new URL(url);
    const baseName = decodeURIComponent(path.basename(urlObj.pathname));
    if (gpxStatus[baseName] >= 400) {
      return route.fulfill({ status: gpxStatus[baseName], contentType: 'text/plain', body: 'Not found' });
    }
    if (Object.prototype.hasOwnProperty.call(gpxMap, baseName)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/gpx+xml; charset=utf-8',
        body: gpxMap[baseName],
      });
    }
    const localFixture = path.join(GPX_FIXTURES_DIR, baseName);
    if (fs.existsSync(localFixture)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/gpx+xml; charset=utf-8',
        body: fs.readFileSync(localFixture, 'utf8'),
      });
    }
    return route.continue();
  });

  // 9. Missing external URLs (for T2-RF4-05)
  await page.route('https://example.com/**', async (route) => {
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
  });

  // 10. PR submission dev middleware / relay
  await page.route('**/__socc/submit-route*', async (route) => {
    let payload = null;
    try {
      payload = route.request().postDataJSON();
    } catch {
      payload = route.request().postData();
    }
    submittedPayloads.push(payload);
    if (typeof onSubmit === 'function') {
      await onSubmit(payload);
    }
    if (submitStatus >= 400) {
      return route.fulfill({
        status: submitStatus,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'Stubbed PR submission failure' }),
      });
    }
    const filename = payload?.filename || payload?.gpxFilename || 'COURSE_000000_UploadedRoute.gpx';
    const slug = payload?.slug || 'uploaded-route';
    const resObj =
      submitResponse !== undefined
        ? submitResponse
        : {
            ok: true,
            mode: 'local-dev',
            prUrl: 'https://github.com/alanflockhart/socc-route-finder/pull/999',
            branch: `route/${slug}`,
            files: [`public/gpx/${filename}`, `submissions/${slug}.json`],
          };
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(resObj),
    });
  });

  return {
    getSubmittedPayloads: () => submittedPayloads.slice(),
    getOverpassQueries: () => overpassQueries.slice(),
  };
}

export function attachErrorCollectors(page, { allowConsoleErrors = false } = {}) {
  const pageErrors = [];
  const consoleErrors = [];
  const dialogs = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err?.message || String(err));
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('dialog', async (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    await dialog.dismiss();
  });

  return {
    pageErrors,
    consoleErrors,
    dialogs,
    assertClean() {
      if (pageErrors.length > 0) {
        throw new Error(`Uncaught pageerror(s): ${pageErrors.join(' | ')}`);
      }
      if (!allowConsoleErrors && consoleErrors.length > 0) {
        throw new Error(`Unexpected console.error(s): ${consoleErrors.join(' | ')}`);
      }
      if (dialogs.length > 0) {
        throw new Error(`Unexpected browser dialog(s): ${JSON.stringify(dialogs)}`);
      }
    },
  };
}
