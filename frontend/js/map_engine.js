/**
 * Jordan's Eye (عين الأردن) - Satellite Map & Clean Polygon Engine
 * Built for OpenAI Platform Dashboard White & Green aesthetic
 * Permanent interactive Esri World Imagery with CartoDB Voyager street/terrain layer & GEE Sentinel-2 Live overlays
 * Dedicated full-width bottom control strip with Immediate Cancel, Undo, and Confirm
 * Numbered draggable corner pins with automatic polar-angle simple-polygon ordering (Zero Tangles)
 * Individual 10m x 10m drought pixel grid overlay with hollow polygon boundary
 */
(function(window){
  'use strict';

  const CURRENT_YEAR = new Date().getFullYear();

  function getGibsDateString() {
    const d = new Date(Date.now() - 86400000 * 3);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  const JORDAN_CENTER = [31.95, 35.91]; // Jordan overview center
  const JORDAN_BOUNDS = {
    latMin: 29.18,
    latMax: 33.38,
    lonMin: 34.95,
    lonMax: 39.30
  };
  const BASIN_COORDS = {
    'Ajloun_Kufranjah': [32.28520, 35.68911],
    'Ajloun_Ras_Munif': [32.36984, 35.78692],
    'Amman_Muwaqqar': [31.81290, 36.12947],
    'Amman_Naour_Hisban': [31.82656, 35.80653],
    'Aqaba_Disi_Wadi_Rum': [29.63893, 35.53678],
    'Aqaba_Wadi_Araba': [30.15809, 35.21422],
    'Balqa_Deir_Alla': [32.18678, 35.59644],
    'Balqa_Salt_Highlands': [32.06968, 35.72778],
    'Irbid_Bani_Kinanah': [32.66175, 35.82208],
    'Irbid_Wadi_Rayan': [32.39283, 35.58720],
    'Jerash_Burma': [32.22186, 35.77708],
    'Jerash_Suf': [32.31438, 35.84819],
    'Karak_Ghor_Safi': [31.03969, 35.47188],
    'Karak_Rabba_Plains': [31.28512, 35.73756],
    'Maan_Jafr_Basin': [30.30902, 36.15694],
    'Maan_Shoubak': [30.50855, 35.55148],
    'Madaba_Plains': [31.60524, 35.77981],
    'Madaba_Wadi_Mujib': [31.50705, 35.60569],
    'Mafraq_Khaldiyah': [32.18115, 36.27042],
    'Mafraq_Safawi_Badia': [32.18087, 37.14020],
    'Tafilah_Dana_Highlands': [30.71747, 35.61280],
    'Tafilah_Ghor_Fifa': [30.95287, 35.45179],
    'Zarqa_Azraq_Oasis': [31.84545, 36.82828],
    'Zarqa_Dulail': [32.12569, 36.29177],
    'Deir_Alla': [32.18678, 35.59644],
    'Wadi_Araba': [30.15809, 35.21422],
    'Wadi_Rayan': [32.39283, 35.58720]
  };

  function isWithinJordanBounds(lat, lon) {
    const la = Number(lat), lo = Number(lon);
    return Number.isFinite(la) && Number.isFinite(lo) &&
      la >= JORDAN_BOUNDS.latMin && la <= JORDAN_BOUNDS.latMax &&
      lo >= JORDAN_BOUNDS.lonMin && lo <= JORDAN_BOUNDS.lonMax;
  }

  function getJordanOnlyError() {
    const isAr = !window.I18N || window.I18N.lang === 'ar';
    return isAr
      ? 'النظام مخصص حصراً للأراضي الزراعية داخل المملكة الأردنية الهاشمية.'
      : 'This system is dedicated exclusively to agricultural lands within Jordan.';
  }

  function getActiveUserRole() {
    try {
      if (window.Auth && window.Auth.get) {
        const s = window.Auth.get();
        if (s && s.role) return String(s.role).toLowerCase();
      }
      const p = String((window.location && window.location.pathname) || '').toLowerCase();
      if (p.includes('farmer')) return 'farmer';
      if (p.includes('agronomist')) return 'agronomist';
      if (p.includes('researcher')) return 'researcher';
    } catch (_) {}
    return 'farmer';
  }

  // Spherical Earth / local tangent projection in meters
  const METERS_PER_DEG_LAT = 111320.0;

  function _orient(ax, ay, bx, by, cx, cy) {
    const v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(v) < 1e-11) return 0;
    return v > 0 ? 1 : -1;
  }

  function _segCross(a1, a2, b1, b2) {
    const o1 = _orient(a1[1], a1[0], a2[1], a2[0], b1[1], b1[0]);
    const o2 = _orient(a1[1], a1[0], a2[1], a2[0], b2[1], b2[0]);
    const o3 = _orient(b1[1], b1[0], b2[1], b2[0], a1[1], a1[0]);
    const o4 = _orient(b1[1], b1[0], b2[1], b2[0], a2[1], a2[0]);
    return o1 !== o2 && o3 !== o4;
  }

  function _isSelfIntersecting(pts) {
    const n = pts.length;
    if (n < 4) return false;
    for (let i = 0; i < n; i++) {
      const a1 = pts[i], a2 = pts[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const b1 = pts[j], b2 = pts[(j + 1) % n];
        if (_segCross(a1, a2, b1, b2)) return true;
      }
    }
    return false;
  }

  /**
   * Computes exact interior polygon area in m^2 and Jordanian Dunums (1 Dunum = 1,000 m^2)
   * using local tangent-plane Shoelace formula for any N >= 3 vertices.
   */
  function computeGeodesicAreaMetrics(coords) {
    if (!coords || coords.length < 3) return { areaM2: 0, areaDunums: 0 };
    const c = computeCentroid(coords);
    const cosLat = Math.max(0.2, Math.cos((c[0] * Math.PI) / 180));
    const xy = coords.map(pt => [
      (pt[1] - c[1]) * METERS_PER_DEG_LAT * cosLat,
      (pt[0] - c[0]) * METERS_PER_DEG_LAT
    ]);
    let shoelace2 = 0;
    for (let i = 0; i < xy.length; i++) {
      const [x0, y0] = xy[i];
      const [x1, y1] = xy[(i + 1) % xy.length];
      shoelace2 += x0 * y1 - x1 * y0;
    }
    const areaM2 = Math.abs(shoelace2) * 0.5;
    return { areaM2, areaDunums: areaM2 / 1000.0 };
  }

  function computeGeodesicArea(coords) {
    return computeGeodesicAreaMetrics(coords).areaDunums;
  }

  /**
   * Computes centroid [lat, lon] of a set of vertices.
   */
  function computeCentroid(coords) {
    if (!coords || !coords.length) return [32.1965, 35.6214];
    let latSum = 0, lonSum = 0;
    coords.forEach(pt => {
      latSum += pt[0];
      lonSum += pt[1];
    });
    return [
      Math.round((latSum / coords.length) * 100000) / 100000,
      Math.round((lonSum / coords.length) * 100000) / 100000
    ];
  }

  /**
   * Preserves user vertex sequence for any valid simple (convex or concave) N-point polygon;
   * only sorts by polar angle if edges self-intersect.
   */
  function orderVerticesCounterClockwise(points) {
    if (!points || points.length < 3) return points ? [...points] : [];
    if (!_isSelfIntersecting(points)) return [...points];
    let cLat = 0, cLon = 0;
    const len = points.length;
    for (let i = 0; i < len; i++) {
      cLat += points[i][0];
      cLon += points[i][1];
    }
    cLat /= len;
    cLon /= len;

    return points
      .map(pt => ({ pt, angle: Math.atan2(pt[0] - cLat, pt[1] - cLon) }))
      .sort((a, b) => a.angle - b.angle)
      .map(item => item.pt);
  }

  function _toLocalXY(lat, lon, refLat, refLon) {
    const cosLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
    return [
      (lon - refLon) * METERS_PER_DEG_LAT * cosLat,
      (lat - refLat) * METERS_PER_DEG_LAT
    ];
  }

  function _pointToSegDistM(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-9) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function _pointInPolyXY(px, py, polyXY) {
    const n = polyXY.length;
    if (n < 3) return false;
    let inside = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = polyXY[i];
      const [xj, yj] = polyXY[j];
      if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-12) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function _onSegXY(px, py, ax, ay, bx, by) {
    return px >= Math.min(ax, bx) - 1e-6 && px <= Math.max(ax, bx) + 1e-6 &&
      py >= Math.min(ay, by) - 1e-6 && py <= Math.max(ay, by) + 1e-6;
  }

  function _segCrossOrTouchXY(a1, a2, b1, b2) {
    const [ax1, ay1] = a1, [ax2, ay2] = a2, [bx1, by1] = b1, [bx2, by2] = b2;
    if (Math.max(ax1, ax2) < Math.min(bx1, bx2) - 1e-6 || Math.max(bx1, bx2) < Math.min(ax1, ax2) - 1e-6) return false;
    if (Math.max(ay1, ay2) < Math.min(by1, by2) - 1e-6 || Math.max(by1, by2) < Math.min(ay1, ay2) - 1e-6) return false;
    const o1 = _orient(ax1, ay1, ax2, ay2, bx1, by1);
    const o2 = _orient(ax1, ay1, ax2, ay2, bx2, by2);
    const o3 = _orient(bx1, by1, bx2, by2, ax1, ay1);
    const o4 = _orient(bx1, by1, bx2, by2, ax2, ay2);
    if (o1 !== o2 && o3 !== o4) return true;
    if (o1 === 0 && _onSegXY(bx1, by1, ax1, ay1, ax2, ay2)) return true;
    if (o2 === 0 && _onSegXY(bx2, by2, ax1, ay1, ax2, ay2)) return true;
    if (o3 === 0 && _onSegXY(ax1, ay1, bx1, by1, bx2, by2)) return true;
    if (o4 === 0 && _onSegXY(ax2, ay2, bx1, by1, bx2, by2)) return true;
    return false;
  }

  function _polygonsOverlapClient(ptsA, ptsB, minClearanceM = 5.0) {
    if (!ptsA || ptsA.length < 3 || !ptsB || ptsB.length < 3) return false;
    const ordA = orderVerticesCounterClockwise(ptsA);
    const ordB = orderVerticesCounterClockwise(ptsB);
    const cA = computeCentroid(ordA);
    const xyA = ordA.map(p => _toLocalXY(p[0], p[1], cA[0], cA[1]));
    const xyB = ordB.map(p => _toLocalXY(p[0], p[1], cA[0], cA[1]));

    let aMinX = Infinity, aMaxX = -Infinity, aMinY = Infinity, aMaxY = -Infinity;
    xyA.forEach(([x, y]) => {
      if (x < aMinX) aMinX = x; if (x > aMaxX) aMaxX = x;
      if (y < aMinY) aMinY = y; if (y > aMaxY) aMaxY = y;
    });
    let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
    xyB.forEach(([x, y]) => {
      if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x;
      if (y < bMinY) bMinY = y; if (y > bMaxY) bMaxY = y;
    });
    if (aMaxX + minClearanceM < bMinX || bMaxX + minClearanceM < aMinX ||
        aMaxY + minClearanceM < bMinY || bMaxY + minClearanceM < aMinY) {
      return false;
    }

    for (const [px, py] of xyA) {
      if (_pointInPolyXY(px, py, xyB)) return true;
      for (let j = 0; j < xyB.length; j++) {
        const [ax, ay] = xyB[j], [bx, by] = xyB[(j + 1) % xyB.length];
        if (_pointToSegDistM(px, py, ax, ay, bx, by) < minClearanceM) return true;
      }
    }
    for (const [px, py] of xyB) {
      if (_pointInPolyXY(px, py, xyA)) return true;
      for (let i = 0; i < xyA.length; i++) {
        const [ax, ay] = xyA[i], [bx, by] = xyA[(i + 1) % xyA.length];
        if (_pointToSegDistM(px, py, ax, ay, bx, by) < minClearanceM) return true;
      }
    }
    const cxA = xyA.reduce((s, p) => s + p[0], 0) / xyA.length;
    const cyA = xyA.reduce((s, p) => s + p[1], 0) / xyA.length;
    if (_pointInPolyXY(cxA, cyA, xyB)) return true;
    const cxB = xyB.reduce((s, p) => s + p[0], 0) / xyB.length;
    const cyB = xyB.reduce((s, p) => s + p[1], 0) / xyB.length;
    if (_pointInPolyXY(cxB, cyB, xyA)) return true;

    for (let i = 0; i < xyA.length; i++) {
      const a1 = xyA[i], a2 = xyA[(i + 1) % xyA.length];
      for (let j = 0; j < xyB.length; j++) {
        const b1 = xyB[j], b2 = xyB[(j + 1) % xyB.length];
        if (_segCrossOrTouchXY(a1, a2, b1, b2)) return true;
      }
    }
    return false;
  }

  function _extractParcelCoords(item) {
    if (!item) return [];
    if (Array.isArray(item.boundary_coords) && item.boundary_coords.length >= 3) {
      return item.boundary_coords.map(p => [Number(p[0]), Number(p[1])]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    }
    const raw = item.boundary_geojson;
    if (!raw) return [];
    try {
      const geo = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (geo && geo.type === 'Polygon' && Array.isArray(geo.coordinates) && Array.isArray(geo.coordinates[0])) {
        const pts = geo.coordinates[0].map(c => [Number(c[1]), Number(c[0])]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
        if (pts.length > 3 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-9 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-9) {
          pts.pop();
        }
        return pts;
      }
    } catch (_) {}
    return [];
  }

  class JordanEyeMap {
    constructor(containerId, options = {}) {
      this.containerId = containerId;
      this.options = Object.assign({
        center: options.center || JORDAN_CENTER,
        zoom: options.zoom || 8,
        allowDrawing: true,
        onPolygonChange: null,
        onFarmSelect: null,
        onConfirmLocationAndAnalyze: null,
        onOverlapConflict: null
      }, options);

      this.map = null;
      this.baseLayers = {};
      this.currentLayer = 'satellite';
      this.drawnPolygon = null;
      this.cornerMarkers = [];
      this.activeCorners = []; // [[lat, lon], ...]
      this.isDrawing = false;
      this.isLocked = false;
      this.registrationMode = false;
      this.boundaryVerified = false;
      this.lastOverlapError = null;
      this._overlapCheckSeq = 0;
      this.activeFarmId = null;
      this.pixelGridGroup = null;
      this.pixelGridRenderer = null;
      this.farmLayers = new Map();
      this.neighborLayers = new Map();
      this.zoneLayers = new Map();
      this.registeredParcels = [];
      this.targetMarker = null;
      this.bottomStripEl = null;
      this.timelineBarEl = null;
      this.activeHorizonKey = null;
      this.lastGridContext = null;
      this._hasFocusedView = false;
      this._activeFarmBounds = null;
      this._activePointLatLon = null;
      this.sentinelOverlayLayer = null;
      this.sentinelControlEl = null;
      this.sentinelState = {
        mode: 'basemap', // 'basemap' | 'rgb' | 'ndvi'
        opacity: 0.85,
        lat: Number(this.options.center[0]) || JORDAN_CENTER[0],
        lon: Number(this.options.center[1]) || JORDAN_CENTER[1],
        meta: null,
        loading: false,
        errorMsg: null,
        seq: 0,
        abortCtrl: null
      };

      this.init();
    }

    init() {
      const container = document.getElementById(this.containerId);
      if (!container || !window.L) {
        console.warn('Map container or Leaflet not ready:', this.containerId);
        return;
      }
      this.containerEl = container;

      // Guarantee explicit non-zero dimensions and crisp non-black background before Leaflet init
      const isNarrowViewport = typeof window !== 'undefined' && window.innerWidth <= 640;
      const mapHeightPx = isNarrowViewport ? '360px' : '480px';
      container.style.width = '100%';
      container.style.minHeight = mapHeightPx;
      container.style.height = mapHeightPx;
      container.style.position = 'relative';
      container.style.display = 'block';
      container.style.background = (document.documentElement.dataset.theme === 'dark') ? '#0E1915' : '#E3EDE8';
      window.addEventListener('je:themeChanged', (ev) => {
        const isDark = ev && ev.detail ? ev.detail.theme === 'dark' : (document.documentElement.dataset.theme === 'dark');
        container.style.background = isDark ? '#0E1915' : '#E3EDE8';
      });
      if (container.parentElement) {
        container.parentElement.style.width = '100%';
        container.parentElement.style.minHeight = mapHeightPx;
        container.parentElement.style.display = 'flex';
      }

      // Initialize Leaflet Map with Canvas renderer and smooth zoom & scroll
      this.map = L.map(this.containerId, {
        center: this.options.center,
        zoom: this.options.zoom,
        minZoom: 6,
        maxZoom: 20,
        preferCanvas: true,
        zoomControl: false,
        attributionControl: false
      });

      // Layer 1: Esri World Imagery (Satellite / Google Earth style)
      this.baseLayers.satellite = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 18,
          maxZoom: 20,
          attribution: `Esri World Imagery (${CURRENT_YEAR})`
        }
      );

      // Layer 2: Google Satellite Hybrid
      this.baseLayers.google = L.tileLayer(
        'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
        {
          maxNativeZoom: 18,
          maxZoom: 20,
          attribution: `Google Satellite (${CURRENT_YEAR})`
        }
      );

      // Layer 3: NASA GIBS Earth Observation TrueColor Layer
      const gibsDate = getGibsDateString();
      this.baseLayers.gibs = L.tileLayer(
        `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${gibsDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
        {
          maxNativeZoom: 9,
          maxZoom: 20,
          attribution: `NASA GIBS (${CURRENT_YEAR})`
        }
      );

      // Layer 4: Street / Terrain Map (CartoDB Voyager — zero 403)
      this.baseLayers.streets = L.tileLayer(
        'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
        { maxNativeZoom: 20, maxZoom: 20, subdomains: 'abcd', attribution: 'CartoDB Voyager' }
      );

      // Multi-stage tile error fallback (prevents black map on any provider outage/date mismatch)
      let tileFailCount = 0;
      this.baseLayers.satellite.on('tileerror', () => {
        tileFailCount++;
        if (tileFailCount > 4 && this.currentLayer === 'satellite') {
          this.setBaseLayer('google');
        }
      });
      let googleFailCount = 0;
      this.baseLayers.google.on('tileerror', () => {
        googleFailCount++;
        if (googleFailCount > 4 && this.currentLayer === 'google') {
          this.setBaseLayer('streets');
        }
      });
      let gibsFailCount = 0;
      this.baseLayers.gibs.on('tileerror', () => {
        gibsFailCount++;
        if (gibsFailCount > 4 && this.currentLayer === 'gibs') {
          this.setBaseLayer('satellite');
        }
      });

      // Add default high-res satellite layer immediately
      this.baseLayers.satellite.addTo(this.map);

      // Reposition Zoom Control to bottom-right
      L.control.zoom({ position: 'bottomright' }).addTo(this.map);

      // Mount Top Latitude / Longitude Jump Bar, Bottom Control Strip & Floating Map Cards
      this.mountTopCoordJumpBar();
      this.mountBottomControlStrip();
      this.mountFloatingInfoCards();
      this.mountSentinelLayerControl();

      // Persistent 10m x 10m Pixel FeatureGroup rendered on Canvas for 60fps 1,000+ square panning/zooming
      this.pixelGridRenderer = L.canvas({ padding: 0.5 });
      this.pixelGridGroup = L.featureGroup().addTo(this.map);
      this.map.on('zoomend', () => {
        if (this.pixelGridGroup && typeof this.pixelGridGroup.bringToFront === 'function') {
          this.pixelGridGroup.bringToFront();
        }
      });

      // Live cursor coordinate tracker in docked top bar
      this.map.on('mousemove', (e) => {
        const cursorEl = document.getElementById('map-cursor-coords');
        if (cursorEl) {
          cursorEl.textContent = `${e.latlng.lat.toFixed(5)}° N, ${e.latlng.lng.toFixed(5)}° E`;
        }
      });

      // Click listener for manual corner drawing (strictly within Jordan)
      this.map.on('click', (e) => {
        if (!this.isDrawing) return;
        if (!isWithinJordanBounds(e.latlng.lat, e.latlng.lng)) {
          if (window.UI && window.UI.toast) window.UI.toast(getJordanOnlyError());
          return;
        }
        this.addCorner(e.latlng.lat, e.latlng.lng);
      });

      // Staggered InvalidateSize + ResizeObserver on container and parent to prevent black/blank map
      let didInitialPaint = false;
      const safeInvalidate = () => {
        if (!this.map || !container) return;
        if (container.offsetWidth > 0 && container.offsetHeight > 0) {
          this.map.invalidateSize({ animate: false });
          if (!didInitialPaint) {
            didInitialPaint = true;
            if (this._activeFarmBounds) {
              this.map.fitBounds(this._activeFarmBounds, { padding: [48, 48], maxZoom: 17, animate: false });
            } else if (this._activePointLatLon) {
              this.map.setView(this._activePointLatLon, 16, { animate: false });
            } else if (!this._hasFocusedView) {
              this.map.setView(this.map.getCenter(), this.map.getZoom(), { animate: false });
            }
          }
        }
      };
      window.addEventListener('resize', safeInvalidate);
      if (window.ResizeObserver && container) {
        const ro = new ResizeObserver(safeInvalidate);
        ro.observe(container);
        if (container.parentElement) ro.observe(container.parentElement);
      }
      if (window.requestAnimationFrame) {
        requestAnimationFrame(safeInvalidate);
      }
      setTimeout(safeInvalidate, 80);
      setTimeout(safeInvalidate, 280);
      setTimeout(safeInvalidate, 780);
      setTimeout(safeInvalidate, 1400);

      // Load all registered parcels non-blockingly for immediate client-side overlap protection
      this.refreshRegisteredParcels();

      // If launched from the National Coverage Explorer (?region=...&lat=...&lon=...), focus on that zone
      try {
        const qs = new URLSearchParams(window.location.search || '');
        const qLat = parseFloat(qs.get('lat'));
        const qLon = parseFloat(qs.get('lon'));
        const qRegion = qs.get('region');
        if (Number.isFinite(qLat) && Number.isFinite(qLon) && isWithinJordanBounds(qLat, qLon)) {
          setTimeout(() => {
            this.flyTo([qLat, qLon], 13);
            if (typeof this.setTargetMarker === 'function') this.setTargetMarker(qLat, qLon);
          }, 350);
        } else if (qRegion && BASIN_COORDS[qRegion]) {
          setTimeout(() => this.panToBasin(qRegion), 350);
        }
      } catch (_) {}
    }

    mountTopCoordJumpBar() {
      const mapContainer = document.getElementById(this.containerId);
      if (!mapContainer) return;

      const barId = this.containerId + '-coord-topbar';
      if (document.getElementById(barId)) return;

      const anchor = (mapContainer.parentElement && mapContainer.parentElement.classList.contains('satellite-map-card'))
        ? mapContainer.parentElement
        : mapContainer;

      const topBar = document.createElement('div');
      topBar.id = barId;
      topBar.className = 'je-map-coord-topbar';
      topBar.innerHTML = `
        <div class="je-map-meta-row">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <svg class="je-radar-svg" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="3" fill="#10B981"/>
              <circle class="je-radar-ring" cx="12" cy="12" r="7" stroke="#10B981" stroke-width="1.6"/>
              <circle class="je-radar-ring je-radar-ring-2" cx="12" cy="12" r="10.5" stroke="#10B981" stroke-width="1.2" opacity="0.5"/>
            </svg>
            <span class="mono-badge" id="map-cursor-coords" dir="ltr">${this.options.center[0].toFixed(5)}° N, ${this.options.center[1].toFixed(5)}° E</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <div class="je-sat-switcher" role="group" aria-label="${this.t('layer_satellite', 'طبقة القمر الصناعي')}">
              <button type="button" class="je-sat-pill active" data-layer="satellite">${!window.I18N || window.I18N.lang === 'ar' ? 'قمر صناعي (Esri)' : 'Satellite (Esri)'}</button>
              <button type="button" class="je-sat-pill" data-layer="google">${!window.I18N || window.I18N.lang === 'ar' ? 'Google Earth' : 'Google Satellite'}</button>
              <button type="button" class="je-sat-pill" data-layer="gibs">NASA GIBS</button>
              <button type="button" class="je-sat-pill" data-layer="streets">${!window.I18N || window.I18N.lang === 'ar' ? 'خريطة الشوارع / التضاريس' : 'Streets / Voyager'}</button>
            </div>
            <button type="button" class="btn-map-action utility" id="map-top-orbit-btn">
              <span>${this.t('satellite_orbit_status', 'حالة القمر الصناعي والمدار')}</span>
            </button>
          </div>
        </div>
        <div class="je-map-coord-row">
          <label class="je-coord-field">
            <span>${this.t('latitude', 'خط العرض')}</span>
            <input type="text" inputmode="decimal" dir="ltr" id="map-top-lat-input" placeholder="32.4182" />
          </label>
          <label class="je-coord-field">
            <span>${this.t('longitude', 'خط الطول')}</span>
            <input type="text" inputmode="decimal" dir="ltr" id="map-top-lon-input" placeholder="35.5602" />
          </label>
          <button type="button" class="btn-map-action primary" id="map-top-go-btn">
            <span>${this.t('go_show_location', 'عرض الموقع')}</span>
          </button>
        </div>
        <div class="je-map-coord-msg" id="map-top-coord-msg" aria-live="polite"></div>
      `;

      anchor.insertAdjacentElement('beforebegin', topBar);

      topBar.querySelectorAll('.je-sat-pill').forEach(pill => {
        pill.onclick = () => {
          const lyr = pill.getAttribute('data-layer');
          this.setBaseLayer(lyr);
        };
      });

      const orbitBtn = document.getElementById('map-top-orbit-btn');
      if (orbitBtn) {
        orbitBtn.onclick = () => {
          const af = (window.UI && window.UI.getActiveFarm) ? window.UI.getActiveFarm() : null;
          const centroid = this.activeCorners.length ? computeCentroid(this.activeCorners) : this.options.center;
          if (window.UI && window.UI.openFarmStatusModal) {
            window.UI.openFarmStatusModal({
              farm_id: (af && af.farm_id) || this.activeFarmId,
              lat: (af && af.center_lat != null) ? af.center_lat : (centroid ? centroid[0] : undefined),
              lon: (af && af.center_lon != null) ? af.center_lon : (centroid ? centroid[1] : undefined)
            });
          }
        };
      }

      const latIn = document.getElementById('map-top-lat-input');
      const lonIn = document.getElementById('map-top-lon-input');
      const goBtn = document.getElementById('map-top-go-btn');
      const msgEl = document.getElementById('map-top-coord-msg');

      // Smart paste: "32.4182, 35.5602" splits automatically into both fields
      if (latIn && lonIn) {
        latIn.addEventListener('paste', (ev) => {
          const pasted = (ev.clipboardData || window.clipboardData).getData('text');
          const nums = pasted.match(/-?\d+(?:\.\d+)?/g);
          if (nums && nums.length >= 2) {
            ev.preventDefault();
            latIn.value = nums[0];
            lonIn.value = nums[1];
            if (msgEl) msgEl.textContent = '';
          }
        });
      }

      if (goBtn && latIn && lonIn) {
        goBtn.onclick = () => {
          const lat = parseFloat(latIn.value.trim());
          const lon = parseFloat(lonIn.value.trim());
          if (Number.isNaN(lat) || Number.isNaN(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
            if (msgEl) {
              msgEl.textContent = this.t(
                'invalid_coords_range',
                'يرجى إدخال خط عرض صحيح وخط طول صحيح.'
              );
            }
            return;
          }
          if (!isWithinJordanBounds(lat, lon)) {
            const errTxt = getJordanOnlyError();
            if (msgEl) msgEl.textContent = errTxt;
            if (window.UI && window.UI.toast) window.UI.toast(errTxt);
            return;
          }
          if (msgEl) msgEl.textContent = '';
          this.flyToTargetCoordinate(lat, lon);
        };
      }
    }

    flyToTargetCoordinate(lat, lon) {
      if (!this.map) return;
      if (!isWithinJordanBounds(lat, lon)) {
        if (window.UI && window.UI.toast) window.UI.toast(getJordanOnlyError());
        return;
      }
      this.map.flyTo([lat, lon], 17, { duration: 1.1 });
      if (this.targetMarker) {
        this.map.removeLayer(this.targetMarker);
      }

      const popupHtml = `
        <div style="min-width:215px;font-family:inherit;">
          <div style="font-weight:700;margin-bottom:4px;color:#0B6E46;">${this.t('target_coordinates', 'الموقع المستهدف')}</div>
          <div dir="ltr" style="font-family:monospace;font-size:0.8rem;color:#355E4B;">${lat.toFixed(6)}° N, ${lon.toFixed(6)}° E</div>
          <div class="je-popup-actions">
            <button type="button" class="je-popup-btn primary" id="je-popup-analyze-btn">
              ${this.t('analyze_point_sat', 'تحليل النقطة بالقمر الصناعي')}
            </button>
            <button type="button" class="je-popup-btn" id="je-popup-draw-btn">
              ${this.t('draw_corners_here', 'بدء تحديد زوايا المزرعة هنا')}
            </button>
            <button type="button" class="je-popup-btn ghost" id="je-popup-remove-btn">
              ${this.t('remove_pin', 'إزالة العلامة')}
            </button>
          </div>
        </div>
      `;

      this.targetMarker = L.marker([lat, lon]).addTo(this.map).bindPopup(popupHtml).openPopup();
      document.dispatchEvent(new CustomEvent('map-coords-selected', { detail: { lat, lon } }));
      this.setSentinelLocation(lat, lon);
      this.fetchAndRenderPixelGrid(this.activeFarmId, null, { lat, lon });

      const wirePopupButtons = () => {
        const analyzeBtn = document.getElementById('je-popup-analyze-btn');
        const drawBtn = document.getElementById('je-popup-draw-btn');
        const removeBtn = document.getElementById('je-popup-remove-btn');

        if (analyzeBtn) {
          analyzeBtn.onclick = async () => {
            if (analyzeBtn.disabled) return;
            analyzeBtn.disabled = true;
            try {
              if (window.API && window.API.post) {
                const scanKey = `analyze:${this.activeFarmId || 'point'}:${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;
                const runner = () => window.API.post(window.API.EP.satellite_analyze, {
                  lat: Number(lat),
                  lon: Number(lon),
                  farm_id: this.activeFarmId || null
                }, { timeout: 90000 });
                const res = window.API.runSatelliteScan
                  ? await window.API.runSatelliteScan(scanKey, runner, { userInitiated: true })
                  : await runner();
                if (window.UI && window.UI.renderDroughtVerdict) {
                  window.UI.renderDroughtVerdict(res);
                }
                if (window.UI && window.UI.toast) {
                  window.UI.toast(this.t('analysis_complete', 'تم إنجاز التحليل الفضائي وتحديث مؤشرات الجفاف بنجاح!'));
                }
              }
              this.fetchAndRenderPixelGrid(this.activeFarmId, null, { lat, lon });
            } catch (err) {
              if (window.UI && window.UI.fail) window.UI.fail(err);
            } finally {
              analyzeBtn.disabled = false;
            }
          };
        }

        if (drawBtn) {
          drawBtn.onclick = () => {
            this.map.closePopup();
            this.isLocked = false;
            if (!this.isDrawing) {
              this.toggleDrawing();
            }
          };
        }

        if (removeBtn) {
          removeBtn.onclick = () => {
            if (this.targetMarker) {
              this.map.removeLayer(this.targetMarker);
              this.targetMarker = null;
            }
          };
        }
      };

      this.targetMarker.on('popupopen', () => setTimeout(wirePopupButtons, 30));
      setTimeout(wirePopupButtons, 50);
    }

    /**
     * Renders a dedicated full-width control bar directly UNDER the map container.
     * Keeps all buttons 100% visible, accessible, and unclipped on all screen sizes.
     */
    mountBottomControlStrip() {
      const mapContainer = document.getElementById(this.containerId);
      if (!mapContainer) return;

      // Ensure no duplicate strip
      let strip = document.getElementById(this.containerId + '-bottom-strip');
      if (!strip) {
        strip = document.createElement('div');
        strip.id = this.containerId + '-bottom-strip';
        strip.className = 'map-bottom-control-strip';
        mapContainer.insertAdjacentElement('afterend', strip);
      }
      this.bottomStripEl = strip;

      strip.innerHTML = `
        <!-- Row 1: Real-Time Cadastral Geometry HUD -->
        <div class="map-strip-hud">
          <div class="hud-item status-item">
            <span class="hud-dot live"></span>
            <span class="hud-status-text" id="hud-status">${this.t('hud_ready', 'أقمار صناعية فورية')}</span>
          </div>
          <div class="hud-item">
            <span class="hud-label">${this.t('corners_count', 'الزوايا')}:</span>
            <span class="hud-value" id="hud-corners">0</span>
          </div>
          <div class="hud-item">
            <span class="hud-label">${this.t('area_dunums', 'المساحة')}:</span>
            <span class="hud-value" id="hud-area">0.00 ${this.t('dunum', 'دونم')}</span>
          </div>
          <div class="hud-item centroid-item">
            <span class="hud-label">${this.t('centroid_coords', 'إحداثيات المركز')}:</span>
            <span class="hud-value" id="hud-center" dir="ltr">—</span>
          </div>
        </div>

        <!-- Row 2: Minimalist Action Controls Strip -->
        <div class="map-strip-actions">
          <button type="button" class="btn-map-action primary" id="btn-draw-corners">
            <span id="btn-draw-text">${this.t('draw_location_btn', 'تحديد الموقع')}</span>
          </button>

          <button type="button" class="btn-map-action warning" id="btn-cancel-drawing" title="${this.t('cancel_drawing', 'إلغاء')}">
            <span>${this.t('cancel_btn', 'إلغاء')}</span>
          </button>
        </div>

        <!-- Row 3: True Square 10m × 10m Field Vigor Legend -->
        <div class="map-strip-legend">
          <span class="legend-title">${this.t('pixel_grid_10m', 'حالة مربعات الحقل (10م × 10م)')}:</span>
          <span class="legend-badge"><span class="legend-swatch green" style="background:#10A37F;"></span> ${this.t('legend_green_healthy', 'أخضر: نمو قوي ورطوبة كافية')}</span>
          <span class="legend-badge"><span class="legend-swatch yellow" style="background:#F59E0B;"></span> ${this.t('legend_yellow_mild', 'أصفر: إجهاد مبكر يحتاج متابعة')}</span>
          <span class="legend-badge"><span class="legend-swatch red" style="background:#DC2626;"></span> ${this.t('legend_red_severe', 'أحمر: إجهاد شديد وجفاف تربة')}</span>
        </div>
      `;

      // Plain-Language Field Interpretation Card directly below the map strip
      let interpCard = document.getElementById(this.containerId + '-field-interpretation');
      if (!interpCard) {
        interpCard = document.createElement('div');
        interpCard.id = this.containerId + '-field-interpretation';
        interpCard.className = 'card-craft je-field-interpretation-card';
        interpCard.style.cssText = 'margin-top:12px;margin-bottom:6px;padding:12px 14px;border:1px solid rgba(16,163,127,0.28);background:var(--bg-surface-subtle);clear:both;';
        strip.insertAdjacentElement('afterend', interpCard);
      }
      this.renderFieldInterpretationCard(null);

      // Wire Action Listeners
      const drawBtn = document.getElementById('btn-draw-corners');
      if (drawBtn) {
        drawBtn.onclick = () => {
          if (this.isLocked) {
            this.unlockForEditing();
            return;
          }
          if (this.isDrawing && this.activeCorners.length >= 3) {
            this.openBoundaryConfirmModal();
            return;
          }
          this.toggleDrawing();
        };
      }

      const cancelBtn = document.getElementById('btn-cancel-drawing');
      if (cancelBtn) {
        cancelBtn.onclick = () => this.cancelDrawing();
      }

      const headerDrawBtn = document.getElementById('btn-header-draw-toggle');
      if (headerDrawBtn) {
        headerDrawBtn.onclick = () => {
          if (this.isLocked) {
            this.unlockForEditing();
            return;
          }
          if (this.isDrawing && this.activeCorners.length >= 3) {
            this.openBoundaryConfirmModal();
            return;
          }
          this.toggleDrawing();
        };
      }

      this.syncToolbarVisibility();
    }

    syncToolbarVisibility() {
      const showStrip = Boolean(this.isDrawing && !this.isLocked);
      if (this.bottomStripEl) {
        this.bottomStripEl.style.display = showStrip ? 'flex' : 'none';
      }
      const headerDrawBtn = document.getElementById('btn-header-draw-toggle');
      if (headerDrawBtn) {
        headerDrawBtn.classList.toggle('active', showStrip);
        if (this.isDrawing && !this.isLocked && this.activeCorners.length >= 3) {
          headerDrawBtn.textContent = this.t('confirm_btn', 'تأكيد');
        } else if (this.isDrawing && !this.isLocked) {
          headerDrawBtn.textContent = this.t('cancel_btn', 'إلغاء');
        } else {
          headerDrawBtn.textContent = this.t('draw_edit_boundaries', 'تحديد / تعديل الحدود');
        }
      }
    }

    setBaseLayer(layerKey) {
      if (!this.map || !this.baseLayers[layerKey]) return;
      Object.values(this.baseLayers).forEach(layer => {
        if (this.map.hasLayer(layer)) this.map.removeLayer(layer);
      });
      this.baseLayers[layerKey].addTo(this.map);
      this.currentLayer = layerKey;
      if (this.sentinelOverlayLayer && this.map.hasLayer(this.sentinelOverlayLayer)) {
        this.sentinelOverlayLayer.bringToFront();
      }
      document.querySelectorAll('.je-sat-pill').forEach(p => {
        p.classList.toggle('active', p.getAttribute('data-layer') === layerKey);
      });
      if (this.map && typeof this.map.invalidateSize === 'function') {
        this.map.invalidateSize({ animate: false });
      }
    }

    unlockForEditing() {
      this.isLocked = false;
      this.cornerMarkers.forEach(m => {
        if (m.dragging) m.dragging.enable();
      });
      if (!this.isDrawing) {
        this.toggleDrawing();
      } else {
        this.updateHUD();
      }
      if (window.UI && window.UI.toast) {
        window.UI.toast(this.t('edit_boundaries_unlocked', 'تم فتح تعديل الحدود؛ اسحب الزوايا أو أضف نقاطاً جديدة ثم اضغط تأكيد.'));
      }
    }

    openBoundaryConfirmModal() {
      if (this.activeCorners.length < 3) return;
      const existing = document.getElementById('je-boundary-confirm-modal');
      if (existing) existing.remove();

      const modal = document.createElement('div');
      modal.id = 'je-boundary-confirm-modal';
      modal.className = 'je-confirm-modal-backdrop active';
      modal.innerHTML = `
        <div class="je-confirm-modal-card" role="dialog" aria-modal="true" aria-labelledby="je-confirm-modal-title">
          <h4 id="je-confirm-modal-title" style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:1rem;">${this.t('confirm_lock_boundaries', 'تأكيد حدود المزرعة')}</h4>
          <p style="margin:0 0 16px 0;font-size:0.88rem;color:var(--text-primary);line-height:1.5;">${this.t('map_guide_tip', 'هل تريد تأكيد واعتماد حدود هذه المزرعة؟')}</p>
          <div style="display:flex;gap:10px;justify-content:flex-end;">
            <button type="button" class="ghost" id="je-modal-cancel-btn">${this.t('cancel_btn', 'إلغاء')}</button>
            <button type="button" class="primary" id="je-modal-confirm-btn">${this.t('confirm_btn', 'تأكيد')}</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      const closeModal = () => {
        document.removeEventListener('keydown', onEsc);
        modal.classList.remove('active');
        modal.style.display = 'none';
        if (modal.parentNode) modal.parentNode.removeChild(modal);
      };

      const onEsc = (ev) => {
        if (ev.key === 'Escape') closeModal();
      };
      document.addEventListener('keydown', onEsc);

      modal.addEventListener('click', (ev) => {
        if (ev.target === modal) closeModal();
      });

      const cancelBtn = modal.querySelector('#je-modal-cancel-btn');
      const confirmBtn = modal.querySelector('#je-modal-confirm-btn');
      if (cancelBtn) {
        cancelBtn.onclick = () => closeModal();
      }
      if (confirmBtn) {
        confirmBtn.onclick = () => {
          closeModal();
          this.confirmAndLockBoundaries();
        };
      }
    }

    /**
     * Mounts structured summary cards (Cadastral Geometry, Field Indicators, and
     * Field Interpretation) BELOW the map container so the polygon and boundaries
     * stay 100% unobstructed on the map canvas.
     */
    mountFloatingInfoCards() {
      const mapContainer = document.getElementById(this.containerId);
      if (!mapContainer) return;

      // Remove any legacy floating overlay elements from inside the map canvas
      const oldToggle = document.getElementById('btn-toggle-map-cards');
      if (oldToggle) oldToggle.remove();
      const oldFloat = document.getElementById('je-map-floating-cards');
      if (oldFloat) oldFloat.remove();

      const activeRole = getActiveUserRole();
      const isAr = !window.I18N || window.I18N.lang === 'ar';
      const telemetryCardBody = activeRole === 'farmer'
        ? `
          <div><span class="je-float-lbl">${isAr ? 'صحة الغطاء النباتي' : 'Crop Canopy Health'}:</span> <span class="je-float-val" id="float-tele-canopy">—</span></div>
          <div><span class="je-float-lbl">${isAr ? 'رطوبة التربة المتاحة للجذور' : 'Available Root-Zone Soil Moisture'}:</span> <span class="je-float-val" id="float-tele-moisture" dir="ltr">—</span></div>
          <div><span class="je-float-lbl">${this.t('temperature', isAr ? 'حرارة الجو' : 'Air Temp')}:</span> <span class="je-float-val" id="float-tele-temp" dir="ltr">—</span></div>
        `
        : (activeRole === 'agronomist'
          ? `
            <div><span class="je-float-lbl">${isAr ? 'صحة الغطاء النباتي' : 'Canopy Vigor'}:</span> <span class="je-float-val" id="float-tele-canopy">—</span></div>
            <div><span class="je-float-lbl">${isAr ? 'رطوبة التربة المتاحة للجذور' : 'Root-Zone Soil Moisture'}:</span> <span class="je-float-val" id="float-tele-moisture" dir="ltr">—</span></div>
            <div><span class="je-float-lbl">${this.t('temperature', isAr ? 'الحرارة' : 'Temp')}:</span> <span class="je-float-val" id="float-tele-temp" dir="ltr">—</span></div>
          `
          : `
            <div><span class="je-float-lbl">NDVI:</span> <span class="je-float-val" id="float-tele-ndvi" dir="ltr">—</span></div>
            <div><span class="je-float-lbl">VCI:</span> <span class="je-float-val" id="float-tele-vci" dir="ltr">—</span></div>
            <div><span class="je-float-lbl">${this.t('soil_moisture', 'رطوبة التربة')}:</span> <span class="je-float-val" id="float-tele-moisture" dir="ltr">—</span></div>
            <div><span class="je-float-lbl">${this.t('temperature', 'الحرارة')}:</span> <span class="je-float-val" id="float-tele-temp" dir="ltr">—</span></div>
          `);

      let cardsWrap = document.getElementById('je-map-below-cards');
      if (!cardsWrap) {
        cardsWrap = document.createElement('section');
        cardsWrap.id = 'je-map-below-cards';
        cardsWrap.className = 'je-map-below-cards';
        cardsWrap.setAttribute('aria-label', isAr ? 'تفاصيل المزرعة ومؤشرات الحقل' : 'Farm Geometry & Field Indicators');
        cardsWrap.innerHTML = `
          <div class="je-map-below-card" id="je-float-cadastral-card">
            <div class="je-float-card-head">
              <strong>${this.t('geometry_hud', 'بيانات المساحة والزوايا الفورية')}</strong>
              <span class="mono-badge emerald">${CURRENT_YEAR}</span>
            </div>
            <div class="je-float-grid">
              <div><span class="je-float-lbl">${this.t('centroid_coords', 'الإحداثيات')}:</span> <span class="je-float-val" id="float-hud-center" dir="ltr">—</span></div>
              <div><span class="je-float-lbl">${this.t('area_dunums', 'المساحة')}:</span> <span class="je-float-val" id="float-hud-area">0.00 ${this.t('dunum', 'دونم')}</span></div>
              <div><span class="je-float-lbl">${this.t('corners_count', 'الزوايا')}:</span> <span class="je-float-val" id="float-hud-corners">0</span></div>
            </div>
          </div>
          <div class="je-map-below-card" id="je-float-telemetry-card">
            <div class="je-float-card-head">
              <strong>${isAr ? 'مؤشرات الحقل (10م × 10م)' : 'Field Indicators (10m × 10m)'}</strong>
            </div>
            <div class="je-float-grid">
              ${telemetryCardBody}
            </div>
            <div class="je-float-legend">
              <span class="legend-badge"><span class="legend-swatch green" style="background:#10A37F;"></span> ${isAr ? 'أخضر: نمو قوي' : 'Green: Strong'}</span>
              <span class="legend-badge"><span class="legend-swatch yellow" style="background:#F59E0B;"></span> ${isAr ? 'أصفر: إجهاد مبكر' : 'Amber: Early Stress'}</span>
              <span class="legend-badge"><span class="legend-swatch red" style="background:#DC2626;"></span> ${isAr ? 'أحمر: جفاف شديد' : 'Red: Severe Stress'}</span>
            </div>
          </div>
        `;
        const interpCard = document.getElementById(this.containerId + '-field-interpretation');
        const anchor = interpCard || this.bottomStripEl || mapContainer;
        anchor.insertAdjacentElement('afterend', cardsWrap);
      }
    }

    t(key, fallback) {
      if (window.I18N && window.I18N.t) {
        const val = window.I18N.t(key);
        if (val && val !== key) return val;
      }
      return fallback;
    }

    toggleDrawing() {
      this.isDrawing = !this.isDrawing;
      const drawText = document.getElementById('btn-draw-text');
      const drawBtn = document.getElementById('btn-draw-corners');
      const mapCanvas = document.getElementById(this.containerId);

      if (this.isDrawing) {
        if (drawText) drawText.textContent = this.t('finish_location_btn', 'تثبيت وتأكيد الموقع');
        if (drawBtn) drawBtn.classList.add('active');
        if (mapCanvas) mapCanvas.style.cursor = 'crosshair';
        if (window.UI && window.UI.toast) {
          window.UI.toast(this.t('drawing_guide', 'اضغط على زوايا الأرض على الخريطة لتحديد أركان الحقل...'));
        }
      } else {
        if (drawText) drawText.textContent = this.t('draw_location_btn', 'تحديد الموقع');
        if (drawBtn) drawBtn.classList.remove('active');
        if (mapCanvas) mapCanvas.style.cursor = '';
      }

      const statusEl = document.getElementById('hud-status');
      if (statusEl) {
        statusEl.textContent = this.isDrawing ? this.t('drawing_active', 'قيد تحديد الزوايا') : this.t('hud_ready', 'أقمار صناعية فورية');
      }

      if (!this.isDrawing && this.activeCorners.length >= 3) {
        this.renderPolygon();
      }
      this.syncToolbarVisibility();
    }

    createPinIcon(number) {
      return L.divIcon({
        className: 'corner-pin-marker',
        html: `<div class="corner-pin-badge">${number}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });
    }

    _mergeParcels(items) {
      if (!Array.isArray(items) || !items.length) return;
      const byId = new Map();
      this.registeredParcels.forEach(p => {
        if (p && p.farm_id) byId.set(String(p.farm_id), p);
      });
      items.forEach(item => {
        const fid = item && (item.farm_id || item.schedule_id);
        if (!fid) return;
        const coords = _extractParcelCoords(item);
        if (coords.length >= 3) {
          byId.set(String(fid), {
            farm_id: String(fid),
            farm_name: String(item.farm_name || item.zone_name || fid),
            coords
          });
        }
      });
      this.registeredParcels = Array.from(byId.values());
    }

    async refreshRegisteredParcels() {
      try {
        if (window.API && window.API.get && window.API.EP && window.API.EP.farms_public_names) {
          const all = await window.API.get(window.API.EP.farms_public_names, { include_zones: 'true' });
          this._mergeParcels(window.API.list(all));
        }
      } catch (_) {}
    }

    buildOverlapMessage(farmName) {
      const isAr = !window.I18N || window.I18N.lang === 'ar';
      const label = (farmName || '').trim() || (isAr ? 'مزرعة مسجلة' : 'existing farm');
      return isAr
        ? `تتعارض الحدود المحددة مع ملكية مزرعة مسجلة مسبقاً (${label}). تم إلغاء الطلب والتحديد بالكامل.`
        : `The selected boundaries conflict with an already registered farm (${label}). The request and selection have been completely cancelled.`;
    }

    checkClientOverlap(candidateCoords, excludeFarmId = null) {
      if (!Array.isArray(candidateCoords) || candidateCoords.length < 3) {
        return { conflict: false };
      }
      for (const pt of candidateCoords) {
        if (!isWithinJordanBounds(pt[0], pt[1])) {
          return { conflict: true, reason: 'jordan_bounds', detail: getJordanOnlyError() };
        }
      }
      for (const parcel of this.registeredParcels) {
        if (excludeFarmId && String(parcel.farm_id) === String(excludeFarmId)) continue;
        if (_polygonsOverlapClient(candidateCoords, parcel.coords, 5.0)) {
          return {
            conflict: true,
            conflicting_farm_id: parcel.farm_id,
            conflicting_farm_name: parcel.farm_name,
            reason: 'client_polygon_overlap',
            detail: this.buildOverlapMessage(parcel.farm_name)
          };
        }
      }
      return { conflict: false };
    }

    async verifyPolygonNoOverlap(candidateCoords, excludeFarmId = null) {
      const effectiveExcludeId = excludeFarmId || this.activeFarmId || null;
      const localRes = this.checkClientOverlap(candidateCoords, effectiveExcludeId);
      if (localRes.conflict) return localRes;

      if (window.API && window.API.post && window.API.EP && window.API.EP.farms_check_overlap) {
        try {
          const sess = (window.Auth && window.Auth.get) ? window.Auth.get() : null;
          await window.API.post(window.API.EP.farms_check_overlap, {
            boundary_coords: candidateCoords,
            exclude_farm_id: effectiveExcludeId,
            owner_id: (sess && sess.user_id) ? sess.user_id : null
          });
        } catch (err) {
          const data = (err && err.data) || {};
          const farmName = data.conflicting_farm_name || null;
          return {
            conflict: true,
            conflicting_farm_id: data.conflicting_farm_id || null,
            conflicting_farm_name: farmName,
            is_own_farm: Boolean(data.is_own_farm),
            reason: data.reason || 'backend_polygon_overlap',
            detail: (err && err.detail) || this.buildOverlapMessage(farmName)
          };
        }
      }
      return { conflict: false };
    }

    handleOverlapRejection(conflictInfo = {}) {
      const farmName = conflictInfo.conflicting_farm_name || '';
      const detail = conflictInfo.detail || this.buildOverlapMessage(farmName);

      // Immediately clear/delete all drawn markers, polygon layers, pixel previews, and pending coordinates
      this.isLocked = false;
      this.boundaryVerified = false;
      this.lastOverlapError = Object.assign({ detail }, conflictInfo);
      this.clearDrawing();
      if (this.pixelGridGroup) {
        this.pixelGridGroup.clearLayers();
      }
      const statusEl = document.getElementById('hud-status');
      if (statusEl) {
        statusEl.textContent = !window.I18N || window.I18N.lang === 'ar'
          ? 'تم إلغاء التحديد بسبب تعارض الحدود'
          : 'Selection cancelled due to boundary conflict';
      }
      if (window.UI && typeof window.UI.showConflictBanner === 'function') {
        window.UI.showConflictBanner(detail, conflictInfo.reason === 'jordan_bounds' ? 400 : 409);
      } else if (window.UI && window.UI.toast) {
        window.UI.toast(detail);
      }
      if (typeof this.options.onOverlapConflict === 'function') {
        this.options.onOverlapConflict(this.lastOverlapError);
      }
      document.dispatchEvent(new CustomEvent('je:polygon-overlap-rejected', { detail: this.lastOverlapError }));
    }

    async _runLiveOverlapCheck() {
      if (!this.isDrawing || this.isLocked || this.activeCorners.length < 3) return true;
      const ordered = orderVerticesCounterClockwise(this.activeCorners);
      const seq = ++this._overlapCheckSeq;
      this.boundaryVerified = false;
      document.dispatchEvent(new CustomEvent('je:polygon-checking', { detail: { count: ordered.length } }));

      const localRes = this.checkClientOverlap(ordered, this.activeFarmId);
      if (localRes.conflict) {
        this.handleOverlapRejection(localRes);
        return false;
      }

      const res = await this.verifyPolygonNoOverlap(ordered, this.activeFarmId);
      if (seq !== this._overlapCheckSeq || this.activeCorners.length < 3) return !res.conflict;
      if (res.conflict) {
        this.handleOverlapRejection(res);
        return false;
      }
      this.boundaryVerified = true;
      this.lastOverlapError = null;
      document.dispatchEvent(new CustomEvent('je:polygon-verified', {
        detail: {
          coordinates: ordered,
          centroid: computeCentroid(ordered),
          areaDunums: parseFloat(computeGeodesicArea(ordered).toFixed(2)),
          valid: true
        }
      }));
      return true;
    }

    addCorner(lat, lon) {
      this.activeCorners.push([lat, lon]);
      const pinIndex = this.activeCorners.length;

      // Add draggable numbered marker
      const marker = L.marker([lat, lon], {
        icon: this.createPinIcon(pinIndex),
        draggable: !this.isLocked,
        autoPan: true
      }).addTo(this.map);

      // Smooth live drag listener to fine-tune corner coordinates
      marker.on('drag', (e) => {
        if (this.isLocked) return;
        const newPos = e.target.getLatLng();
        const idx = this.cornerMarkers.indexOf(marker);
        if (idx !== -1) {
          this.activeCorners[idx] = [newPos.lat, newPos.lng];
          this.renderPolygon();
        }
      });

      marker.on('dragend', () => {
        this.updateHUD();
        if (this.isDrawing && !this.isLocked && this.activeCorners.length >= 3) {
          this._runLiveOverlapCheck();
        }
      });

      this.cornerMarkers.push(marker);
      this.renderPolygon();
      if (this.isDrawing && !this.isLocked && this.activeCorners.length >= 3) {
        this._runLiveOverlapCheck();
      }
    }

    /**
     * Renders a clean, non-intersecting simple polygon by ordering vertices by polar angle.
     * Mathematically guarantees no self-intersecting bowtie shapes or tangled edges.
     */
    renderPolygon() {
      if (this.drawnPolygon) {
        this.map.removeLayer(this.drawnPolygon);
        this.drawnPolygon = null;
      }

      if (this.activeCorners.length >= 3) {
        // Order vertices counter-clockwise around centroid to guarantee a simple non-tangled polygon
        const orderedCorners = orderVerticesCounterClockwise(this.activeCorners);

        // When locked: hollow boundary (opacity 0.04) so satellite imagery is completely clear underneath
        const fillOp = this.isLocked ? 0.04 : (this.isDrawing ? 0.16 : 0.22);

        this.drawnPolygon = L.polygon(orderedCorners, {
          color: '#10B981',
          weight: 2.5,
          fillColor: '#10B981',
          fillOpacity: fillOp,
          dashArray: this.isDrawing ? '4, 6' : null
        }).addTo(this.map);
      } else if (this.activeCorners.length === 2) {
        this.drawnPolygon = L.polyline(this.activeCorners, {
          color: '#10B981',
          weight: 2,
          dashArray: '4, 6'
        }).addTo(this.map);
      }

      this.updateHUD();
    }

    updateHUD() {
      const countEl = document.getElementById('hud-corners');
      const areaEl = document.getElementById('hud-area');
      const centerEl = document.getElementById('hud-center');
      const confirmBtn = document.getElementById('btn-confirm-lock');

      const count = this.activeCorners.length;
      const ordered = count >= 3 ? orderVerticesCounterClockwise(this.activeCorners) : this.activeCorners;
      const areaMetrics = computeGeodesicAreaMetrics(ordered);
      const dunums = areaMetrics.areaDunums;
      const areaM2 = areaMetrics.areaM2;
      const centroid = computeCentroid(ordered);
      const isAr = !window.I18N || window.I18N.lang === 'ar';

      if (countEl) countEl.textContent = count;
      if (areaEl) {
        areaEl.textContent = dunums > 0
          ? `${dunums.toFixed(2)} ${this.t('dunum', 'دونم')} (${Math.round(areaM2)} ${isAr ? 'م²' : 'm²'})`
          : `0.00 ${this.t('dunum', 'دونم')}`;
      }
      if (centerEl) {
        centerEl.textContent = count > 0 ? `${centroid[0].toFixed(4)}° N, ${centroid[1].toFixed(4)}° E` : '—';
      }

      const fCountEl = document.getElementById('float-hud-corners');
      const fAreaEl = document.getElementById('float-hud-area');
      const fCenterEl = document.getElementById('float-hud-center');
      if (fCountEl) fCountEl.textContent = count;
      if (fAreaEl) {
        fAreaEl.textContent = dunums > 0
          ? `${dunums.toFixed(2)} ${this.t('dunum', 'دونم')} (${Math.round(areaM2)} ${isAr ? 'م²' : 'm²'})`
          : `0.00 ${this.t('dunum', 'دونم')}`;
      }
      if (fCenterEl) fCenterEl.textContent = count > 0 ? `${centroid[0].toFixed(4)}° N, ${centroid[1].toFixed(4)}° E` : '—';

      const drawText = document.getElementById('btn-draw-text');
      const drawBtn = document.getElementById('btn-draw-corners');
      if (drawText) {
        if (this.isLocked) {
          drawText.textContent = this.t('edit_location_btn', 'تعديل الموقع');
        } else if (this.isDrawing && count >= 3) {
          drawText.textContent = this.t('confirm_btn', 'تأكيد');
        } else if (this.isDrawing) {
          drawText.textContent = this.t('finish_location_btn', 'اضغط على الخريطة لتحديد الزوايا');
        } else {
          drawText.textContent = this.t('draw_location_btn', 'تحديد الموقع');
        }
      }
      if (drawBtn) {
        drawBtn.classList.toggle('active', this.isDrawing);
      }
      this.syncToolbarVisibility();

      // Notify callback and listeners if 3+ corners exist
      if (count >= 3) {
        const geojson = {
          type: 'Polygon',
          coordinates: [[...ordered.map(c => [c[1], c[0]]), [ordered[0][1], ordered[0][0]]]]
        };
        const polyDetail = {
          coordinates: ordered,
          centroid,
          areaDunums: parseFloat(dunums.toFixed(2)),
          geojson: JSON.stringify(geojson)
        };
        if (typeof this.options.onPolygonChange === 'function') {
          this.options.onPolygonChange(polyDetail);
        }
        document.dispatchEvent(new CustomEvent('map-polygon-updated', { detail: polyDetail }));
      }
    }

    undoLastCorner() {
      if (this.isLocked) {
        if (window.UI && window.UI.toast) {
          window.UI.toast(this.t('farm_locked_notice', 'حدود المزرعة معتمدة ومؤمنة في السجل العقاري.'));
        }
        return;
      }
      if (!this.activeCorners.length) return;
      this.activeCorners.pop();
      const lastMarker = this.cornerMarkers.pop();
      if (lastMarker && this.map) {
        this.map.removeLayer(lastMarker);
      }
      this.renderPolygon();
      if (this.activeCorners.length < 3) {
        this.boundaryVerified = false;
        document.dispatchEvent(new CustomEvent('je:polygon-cleared', { detail: {} }));
      } else if (this.isDrawing && !this.isLocked) {
        this._runLiveOverlapCheck();
      }
      if (window.UI && window.UI.toast) {
        window.UI.toast(this.t('corner_undone', 'تم التراجع عن آخر نقطة'));
      }
    }

    /**
     * Immediate Cancel: Aborts drawing, clears draft pins, resets polygon, and restores map state.
     */
    cancelDrawing() {
      if (this.isLocked) {
        if (window.UI && window.UI.toast) {
          window.UI.toast(this.t('locked_farm_cancel_hint', 'الحدود الحالية معتمدة ومسجلة؛ إذا أردت رسم مزرعة أخرى اضغط "+ إضافة مزرعة جديدة أخرى".'));
        }
        return;
      }

      this.isDrawing = false;
      const mapCanvas = document.getElementById(this.containerId);
      if (mapCanvas) mapCanvas.style.cursor = '';
      const drawText = document.getElementById('btn-draw-text');
      const drawBtn = document.getElementById('btn-draw-corners');
      if (drawText) drawText.textContent = this.t('draw_location_btn', 'تحديد الموقع');
      if (drawBtn) drawBtn.classList.remove('active');

      this.clearDrawing();

      const statusEl = document.getElementById('hud-status');
      if (statusEl) statusEl.textContent = this.t('hud_ready', 'أقمار صناعية فورية');

      if (window.UI && window.UI.toast) {
        window.UI.toast(this.t('selection_cancelled', 'تم إلغاء التحديد وإعادة تعيين الخريطة'));
      }
      this.syncToolbarVisibility();
    }

    /**
     * Confirms and locks polygon boundaries, then triggers automatic 10m drought analysis
     * (after strict anti-overlap verification). In registrationMode, completes Step 1 only.
     */
    async confirmAndLockBoundaries() {
      if (this.activeCorners.length < 3) {
        if (window.UI && window.UI.toast) {
          window.UI.toast(this.t('draw_at_least_3', 'يرجى تحديد 3 زوايا على الأقل لرسم حدود المزرعة'));
        }
        return;
      }

      const ordered = orderVerticesCounterClockwise(this.activeCorners);
      const overlapRes = await this.verifyPolygonNoOverlap(ordered, this.activeFarmId);
      if (overlapRes.conflict) {
        this.handleOverlapRejection(overlapRes);
        return;
      }

      const dunums = computeGeodesicArea(ordered);
      const centroid = computeCentroid(ordered);
      const geojson = {
        type: 'Polygon',
        coordinates: [[...ordered.map(c => [c[1], c[0]]), [ordered[0][1], ordered[0][0]]]]
      };

      const payload = {
        coordinates: ordered,
        boundary_coords: ordered,
        centroid,
        areaDunums: parseFloat(dunums.toFixed(2)),
        geojson: JSON.stringify(geojson)
      };

      this.boundaryVerified = true;
      this.lastOverlapError = null;
      this.isLocked = true;
      this.isDrawing = false;
      const mapCanvas = document.getElementById(this.containerId);
      if (mapCanvas) mapCanvas.style.cursor = '';

      // Disable dragging on markers once locked
      this.cornerMarkers.forEach(m => {
        if (m.dragging) m.dragging.disable();
      });

      const statusEl = document.getElementById('hud-status');
      if (statusEl) statusEl.textContent = this.t('boundary_locked_badge', 'حدود معتمدة ومؤمنة');

      // Re-render hollow polygon
      this.renderPolygon();
      this.syncToolbarVisibility();

      document.dispatchEvent(new CustomEvent('je:polygon-verified', { detail: Object.assign({ valid: true }, payload) }));

      // During new farm registration, do NOT trigger satellite/ML analysis until Step 2 & Step 3 save the farm
      if (this.registrationMode && !this.activeFarmId) {
        if (window.UI && window.UI.toast) {
          window.UI.toast(!window.I18N || window.I18N.lang === 'ar'
            ? 'تم التحقق من الحدود بنجاح! أكمل الآن الخطوة 2 لإدخال بيانات المزرعة.'
            : 'Boundaries verified with zero overlap! Complete Step 2 to enter farm details.');
        }
        return;
      }

      if (typeof this.options.onConfirmLocationAndAnalyze === 'function') {
        this.options.onConfirmLocationAndAnalyze(payload);
      }
      document.dispatchEvent(new CustomEvent('satellite-analyze-trigger', { detail: payload }));
      this.setSentinelLocation(centroid[0], centroid[1]);
      this.fetchAndRenderPixelGrid(this.activeFarmId, payload.geojson, { lat: centroid[0], lon: centroid[1] });
    }

    enableDrawing() {
      this.startNewFarmRegistration();
    }

    startNewFarmRegistration() {
      this.registrationMode = true;
      this.isLocked = false;
      this.boundaryVerified = false;
      this.lastOverlapError = null;
      this.activeFarmId = null;
      this.clearDrawing();
      if (this.pixelGridGroup) {
        this.pixelGridGroup.clearLayers();
      }
      if (!this.isDrawing) {
        this.toggleDrawing();
      }
      this.refreshRegisteredParcels();
      const statusEl = document.getElementById('hud-status');
      if (statusEl) {
        statusEl.textContent = this.t('drawing_new_farm', 'تحديد أركان مزرعة جديدة');
      }
      if (window.UI && window.UI.toast) {
        window.UI.toast(this.t('new_farm_mode_toast', '+ تم فتح نمط رسم مزرعة جديدة؛ حدد زوايا الحقل على الخريطة.'));
      }
      document.dispatchEvent(new CustomEvent('register-new-farm-mode', { detail: {} }));
    }

    /**
     * Renders true geometric square 10m x 10m cells (lonStep = latStep / cos(centerLat))
     * inside a persistent L.featureGroup() with OneSoil-style Emerald / Amber / Red grading.
     */
    renderFieldInterpretationCard(gridResponse, counts) {
      const card = document.getElementById(this.containerId + '-field-interpretation');
      if (!card) return;
      const isAr = !window.I18N || window.I18N.lang === 'ar';
      if (gridResponse && gridResponse.status === 'unavailable') {
        const reasonTxt = String(gridResponse.reason || gridResponse.detail || (isAr
          ? 'بيانات القمر الصناعي Sentinel-2 غير متوفرة حالياً لهذه القطعة.'
          : 'Live Sentinel-2 10m grid telemetry is currently unavailable for this parcel.'));
        card.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:6px;">
            <strong style="font-size:0.9rem;color:#B45309;">${isAr ? 'شبكة 10م × 10م غير متوفرة حالياً' : '10m × 10m Grid Unavailable'}</strong>
            <button type="button" class="ghost" id="je-grid-retry-btn" style="padding:4px 10px;min-height:30px;font-size:0.78rem;">${isAr ? 'إعادة المحاولة' : 'Retry'}</button>
          </div>
          <p style="margin:0;font-size:0.82rem;line-height:1.5;color:var(--text-secondary);"></p>
        `;
        const pEl = card.querySelector('p');
        if (pEl) pEl.textContent = reasonTxt;
        const retryBtn = card.querySelector('#je-grid-retry-btn');
        if (retryBtn && this.lastGridContext) {
          retryBtn.onclick = () => this.fetchAndRenderPixelGrid(
            this.lastGridContext.farmId,
            this.lastGridContext.boundaryGeojson,
            this.lastGridContext.coords,
            this.activeHorizonKey
          );
        }
        return;
      }

      const summary = (gridResponse && gridResponse.vigor_summary) || counts || null;
      const hPct = summary ? Number(summary.healthy_pct || 0) : null;
      const mPct = summary ? Number(summary.moderate_pct || 0) : null;
      const sPct = summary ? Number(summary.severe_pct || 0) : null;
      const captureDate = (gridResponse && gridResponse.capture_date) || null;
      const interpTxt = gridResponse
        ? (isAr ? gridResponse.field_interpretation_ar : gridResponse.field_interpretation_en)
        : (isAr
          ? 'توضح المربعات الملونة حالة المحصول في كل 10م × 10م: الأخضر يعني نمو قوي ورطوبة جيدة، الأصفر يعني بداية عطش تحتاج متابعة، والأحمر يعني جفاف شديد يتطلب فحص التنقيط والري فوراً.'
          : 'Colored 10m × 10m squares show crop vigor across your field: green means healthy growth, amber means early water stress needing attention, and red means dry soil requiring prompt irrigation.');

      const cellCountBadge = gridResponse
        ? (gridResponse.total_cells != null ? gridResponse.total_cells : (gridResponse.total_pixels != null ? gridResponse.total_pixels : ''))
        : '';

      card.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <strong style="font-size:0.9rem;color:var(--brand-emerald);">${isAr ? 'شرح حالة الحقل وخطة الري بلغة مبسطة' : 'Plain-Language Field Vigor & Irrigation Guide'}</strong>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${captureDate ? `<span class="mono-badge" dir="ltr">${isAr ? 'رصد Sentinel-2: ' : 'S2 Pass: '}${String(captureDate)}</span>` : ''}
            ${summary ? `<span class="mono-badge emerald" dir="ltr">${isAr ? `${cellCountBadge} مربع` : `${cellCountBadge} squares`}</span>` : ''}
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:8px;font-size:0.82rem;">
          <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(16,163,127,0.12);border:1px solid rgba(16,163,127,0.35);">
            <span style="width:10px;height:10px;border-radius:3px;background:#10A37F;display:inline-block;"></span>
            <strong>${isAr ? 'أخضر (نمو قوي):' : 'Green (Healthy):'}</strong> ${hPct != null ? hPct.toFixed(0) + '%' : '—'}
          </span>
          <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);">
            <span style="width:10px;height:10px;border-radius:3px;background:#F59E0B;display:inline-block;"></span>
            <strong>${isAr ? 'أصفر (إجهاد مبكر):' : 'Amber (Moderate Stress):'}</strong> ${mPct != null ? mPct.toFixed(0) + '%' : '—'}
          </span>
          <span style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.35);">
            <span style="width:10px;height:10px;border-radius:3px;background:#DC2626;display:inline-block;"></span>
            <strong>${isAr ? 'أحمر (جفاف شديد):' : 'Red (Severe Stress):'}</strong> ${sPct != null ? sPct.toFixed(0) + '%' : '—'}
          </span>
        </div>
        <p style="margin:0;font-size:0.84rem;line-height:1.55;color:var(--text-primary);">${interpTxt || ''}</p>
      `;
    }

    renderTimelineBar(gridResponse) {
      const mapContainer = document.getElementById(this.containerId);
      if (!mapContainer) return;

      let bar = document.getElementById(this.containerId + '-timeline-bar');
      const horizons = (gridResponse && Array.isArray(gridResponse.forecast_horizons))
        ? gridResponse.forecast_horizons
        : [];
      if (!horizons.length) {
        if (bar) bar.style.display = 'none';
        return;
      }

      if (!bar) {
        bar = document.createElement('div');
        bar.id = this.containerId + '-timeline-bar';
        bar.className = 'je-map-timeline-bar';
        mapContainer.insertAdjacentElement('afterend', bar);
      }
      this.timelineBarEl = bar;
      bar.style.display = 'flex';

      const isAr = !window.I18N || window.I18N.lang === 'ar';
      const activeKey = (gridResponse && gridResponse.horizon_key) || this.activeHorizonKey || horizons[0].key;
      this.activeHorizonKey = activeKey;

      const rainInfo = (gridResponse && gridResponse.rain_forecast) || {};
      const onsetText = isAr ? (rainInfo.onset_ar || '') : (rainInfo.onset_en || '');
      const cloudAreaKm2 = rainInfo.rain_cloud_area_km2 != null ? `${rainInfo.rain_cloud_area_km2} km²` : '';

      bar.innerHTML = `
        <div class="je-timeline-pills" role="group" aria-label="${isAr ? 'أفق التوقعات الزمنية' : 'Forecast Horizon'}">
          <span style="font-size:0.78rem;font-weight:700;color:var(--text-primary);margin-inline-end:4px;">${isAr ? 'الجدول الزمني:' : 'Timeline:'}</span>
          ${horizons.map(hItem => {
            const lbl = isAr ? (hItem.label_ar || hItem.label_en || hItem.key) : (hItem.label_en || hItem.label_ar || hItem.key);
            const isAct = String(hItem.key) === String(activeKey);
            return `<button type="button" class="je-timeline-pill${isAct ? ' active' : ''}" data-horizon="${String(hItem.key)}">${lbl}</button>`;
          }).join('')}
        </div>
        <div class="je-timeline-meta">
          ${onsetText ? `<span class="mono-badge emerald">${onsetText}</span>` : ''}
          ${cloudAreaKm2 ? `<span class="mono-badge" dir="ltr">${isAr ? 'نطاق السحب الممطرة:' : 'Rain Cloud Area:'} ${cloudAreaKm2}</span>` : ''}
        </div>
      `;

      bar.querySelectorAll('.je-timeline-pill').forEach(btn => {
        btn.onclick = () => {
          const hk = btn.getAttribute('data-horizon');
          if (!hk || !this.lastGridContext) return;
          this.activeHorizonKey = hk;
          this.fetchAndRenderPixelGrid(
            this.lastGridContext.farmId,
            this.lastGridContext.boundaryGeojson,
            this.lastGridContext.coords,
            hk
          );
        };
      });
    }

    renderPixelGrid(pixels, gridResponse = null) {
      if (!this.map) return;
      if (!this.pixelGridRenderer) {
        this.pixelGridRenderer = L.canvas({ padding: 0.5 });
      }
      if (!this.pixelGridGroup) {
        this.pixelGridGroup = L.featureGroup().addTo(this.map);
      } else {
        this.pixelGridGroup.clearLayers();
      }

      this.renderTimelineBar(gridResponse);

      if (!pixels || !pixels.length) {
        this.renderFieldInterpretationCard(null);
        return;
      }

      const activeRole = getActiveUserRole();
      let ndviSum = 0, ndviCnt = 0;
      let moistSum = 0, moistCnt = 0;
      let tempSum = 0, tempCnt = 0;
      let vciSum = 0, vciCnt = 0;
      let healthyCnt = 0, moderateCnt = 0, severeCnt = 0;

      pixels.forEach(p => {
        if (p.ndvi != null && Number.isFinite(Number(p.ndvi))) { ndviSum += Number(p.ndvi); ndviCnt++; }
        if (p.soil_moisture_pct != null && Number.isFinite(Number(p.soil_moisture_pct))) { moistSum += Number(p.soil_moisture_pct); moistCnt++; }
        const dispTemp = p.air_temp_c != null ? p.air_temp_c : p.surface_temp_c;
        if (dispTemp != null && Number.isFinite(Number(dispTemp))) { tempSum += Number(dispTemp); tempCnt++; }
        if (p.vci != null && Number.isFinite(Number(p.vci))) { vciSum += Number(p.vci); vciCnt++; }

        let sqBounds = p.bounds;
        if (Array.isArray(p.bounds) && p.bounds.length === 2 && Array.isArray(p.bounds[0]) && Array.isArray(p.bounds[1])) {
          sqBounds = [
            [Number(p.bounds[0][0]), Number(p.bounds[0][1])],
            [Number(p.bounds[1][0]), Number(p.bounds[1][1])]
          ];
        }

        const rawTier = String(p.status_key || p.vigor_tier || '').toLowerCase();
        const rawHex = String(p.color_hex || p.drought_color || '').trim().toUpperCase();
        let tier = rawTier;
        let cellColor = '#10A37F';
        if (rawTier === 'severe' || rawHex === '#DC2626' || rawHex === '#B91C1C') {
          tier = 'severe';
          cellColor = '#DC2626';
        } else if (rawTier === 'moderate' || rawHex === '#F59E0B' || rawHex === '#B45309') {
          tier = 'moderate';
          cellColor = '#F59E0B';
        } else {
          tier = 'healthy';
          cellColor = '#10A37F';
        }
        if (tier === 'healthy') healthyCnt++;
        else if (tier === 'moderate') moderateCnt++;
        else severeCnt++;

        const rect = L.rectangle(sqBounds, {
          renderer: this.pixelGridRenderer,
          color: cellColor,
          weight: 0.7,
          fillColor: cellColor,
          fillOpacity: 0.54
        });

        rect.bindPopup(() => {
          const isAr = !window.I18N || window.I18N.lang === 'ar';
          const levelLabel = isAr ? (p.drought_level_ar || p.drought_level_en) : (p.drought_level_en || p.drought_level_ar);
          const tipLabel = isAr ? (p.action_tip_ar || p.action_tip_en || '') : (p.action_tip_en || p.action_tip_ar || '');

          let metricsHtml = '';
          if (activeRole === 'farmer') {
            const canopyLabel = tier === 'healthy'
              ? (isAr ? 'قوية' : 'Strong')
              : (tier === 'moderate' ? (isAr ? 'متوسطة' : 'Moderate') : (isAr ? 'مجهدة' : 'Stressed'));
            metricsHtml = `
              <div style="margin-bottom:3px;"><strong>${isAr ? 'صحة الغطاء النباتي' : 'Crop Canopy Health'}:</strong> ${canopyLabel}</div>
              <div style="margin-bottom:3px;"><strong>${isAr ? 'رطوبة التربة المتاحة للجذور' : 'Available Root-Zone Soil Moisture'}:</strong> ${p.soil_moisture_pct}%</div>
              <div style="margin-bottom:3px;"><strong>${isAr ? 'درجة الحرارة' : 'Air Temperature'}:</strong> ${p.air_temp_c} °C</div>
            `;
          } else if (activeRole === 'agronomist') {
            metricsHtml = `
              <div style="margin-bottom:3px;"><strong>${this.t('drought_risk', isAr ? 'شدة الإجهاد' : 'Stress Level')}:</strong> ${p.drought_percentage}%</div>
              <div style="margin-bottom:3px;"><strong>${isAr ? 'رطوبة التربة المتاحة للجذور' : 'Root-Zone Soil Moisture'}:</strong> ${p.soil_moisture_pct}%</div>
              <div style="margin-bottom:3px;"><strong>${isAr ? 'حرارة الهواء' : 'Air Temp'}:</strong> ${p.air_temp_c} °C</div>
            `;
          } else {
            metricsHtml = `
              <div style="margin-bottom:3px;"><strong>${this.t('drought_risk', 'نسبة الجفاف')}:</strong> ${p.drought_percentage}%</div>
              <div style="margin-bottom:3px;"><strong>NDVI:</strong> ${p.ndvi != null ? p.ndvi : '—'} | <strong>VCI:</strong> ${p.vci != null ? p.vci + '%' : '—'}</div>
              <div style="margin-bottom:3px;"><strong>${this.t('soil_moisture', 'رطوبة التربة')}:</strong> ${p.soil_moisture_pct}%</div>
              <div style="margin-bottom:3px;"><strong>${this.t('temperature', 'درجة الحرارة')}:</strong> ${p.surface_temp_c} °C / ${p.air_temp_c} °C</div>
            `;
          }

          const rainMm = p.expected_rain_mm != null ? p.expected_rain_mm : (gridResponse && gridResponse.rain_forecast ? gridResponse.rain_forecast.expected_rain_mm : null);
          const rainCm = p.expected_rain_cm != null ? p.expected_rain_cm : (rainMm != null ? Number((Number(rainMm) / 10).toFixed(2)) : null);
          const cloudPct = p.cloud_cover_pct != null ? p.cloud_cover_pct : (gridResponse && gridResponse.micro_weather ? gridResponse.micro_weather.cloud_cover_pct : null);
          const cloudArea = p.rain_cloud_area_km2 != null ? p.rain_cloud_area_km2 : (gridResponse && gridResponse.rain_forecast ? gridResponse.rain_forecast.rain_cloud_area_km2 : null);
          const rainOnset = isAr ? (p.rain_onset_ar || (gridResponse && gridResponse.rain_forecast && gridResponse.rain_forecast.onset_ar) || '') : (p.rain_onset_en || (gridResponse && gridResponse.rain_forecast && gridResponse.rain_forecast.onset_en) || '');

          const rainWeatherHtml = `
            <div style="margin-top:6px;padding-top:6px;border-top:1px dashed var(--border-hairline);font-size:0.78rem;display:flex;flex-direction:column;gap:2px;">
              ${rainOnset ? `<div><strong>${isAr ? 'توقيت الأمطار' : 'Rain Onset'}:</strong> ${rainOnset}</div>` : ''}
              ${rainMm != null ? `<div><strong>${isAr ? 'الأمطار المتوقعة' : 'Expected Rain'}:</strong> <span dir="ltr">${rainMm} mm (${rainCm != null ? rainCm : (Number(rainMm)/10).toFixed(2)} cm)</span></div>` : ''}
              ${cloudPct != null ? `<div><strong>${isAr ? 'تغطية السحب' : 'Cloud Cover'}:</strong> <span dir="ltr">${cloudPct}%</span>${cloudArea != null ? ` · <span dir="ltr">${cloudArea} km²</span>` : ''}</div>` : ''}
            </div>
          `;

          return `
            <div style="font-size:0.84rem;min-width:236px;padding:6px;color:var(--text-primary);direction:${isAr ? 'rtl' : 'ltr'};text-align:${isAr ? 'right' : 'left'};">
              <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--border-hairline);padding-bottom:5px;margin-bottom:6px;">
                <strong style="color:${cellColor};font-size:0.92rem;">${levelLabel}</strong>
                <span style="font-size:0.72rem;background:var(--bg-surface-subtle);color:var(--text-secondary);border:1px solid var(--border-hairline);padding:2px 6px;border-radius:4px;font-weight:600;">${isAr ? 'مربع 10م × 10م' : '10m × 10m Square'}</span>
              </div>
              ${metricsHtml}
              ${rainWeatherHtml}
              ${tipLabel ? `<div style="margin-top:6px;padding:6px 8px;background:var(--brand-tint);border:1px solid rgba(16,163,127,0.25);border-radius:6px;font-size:0.78rem;line-height:1.4;color:var(--text-primary);">
                <strong>${isAr ? 'توصية الري' : 'Irrigation Tip'}:</strong> ${tipLabel}
              </div>` : ''}
            </div>
          `;
        });
        this.pixelGridGroup.addLayer(rect);
      });

      if (!this.map.hasLayer(this.pixelGridGroup)) {
        this.pixelGridGroup.addTo(this.map);
      }
      this.pixelGridGroup.bringToFront();

      const total = Math.max(1, pixels.length);
      this.renderFieldInterpretationCard(gridResponse, {
        healthy_pct: (healthyCnt / total) * 100,
        moderate_pct: (moderateCnt / total) * 100,
        severe_pct: (severeCnt / total) * 100
      });

      const ndviEl = document.getElementById('float-tele-ndvi');
      const vciEl = document.getElementById('float-tele-vci');
      const canopyEl = document.getElementById('float-tele-canopy');
      const moistEl = document.getElementById('float-tele-moisture');
      const tempEl = document.getElementById('float-tele-temp');
      const isAr = !window.I18N || window.I18N.lang === 'ar';
      if (ndviEl && ndviCnt) ndviEl.textContent = (ndviSum / ndviCnt).toFixed(2);
      if (vciEl && vciCnt) vciEl.textContent = Math.round(vciSum / vciCnt) + '%';
      if (canopyEl) {
        const hRatio = healthyCnt / total;
        canopyEl.textContent = hRatio >= 0.65
          ? (isAr ? 'قوية' : 'Strong')
          : (severeCnt / total >= 0.30 ? (isAr ? 'مجهدة' : 'Stressed') : (isAr ? 'متوسطة' : 'Moderate'));
      }
      if (moistEl && moistCnt) moistEl.textContent = Math.round(moistSum / moistCnt) + '%';
      if (tempEl && tempCnt) tempEl.textContent = (tempSum / tempCnt).toFixed(1) + ' °C';
    }

    async fetchAndRenderPixelGrid(farmId, boundaryGeojson, coords, horizonKey = null) {
      try {
        const activeRole = getActiveUserRole();
        const chosenHorizon = horizonKey || this.activeHorizonKey || null;
        this.lastGridContext = { farmId, boundaryGeojson, coords };
        const payload = {
          farm_id: farmId,
          boundary_geojson: boundaryGeojson,
          lat: coords ? coords.lat : null,
          lon: coords ? coords.lon : null
        };
        if (chosenHorizon) {
          payload.horizon_key = chosenHorizon;
        }
        const res = await API.post('/api/satellite/pixel-grid?role=' + encodeURIComponent(activeRole), payload, { timeout: 90000 });
        if (res && res.status === 'unavailable') {
          if (this.pixelGridGroup) this.pixelGridGroup.clearLayers();
          this.renderFieldInterpretationCard(res);
          return;
        }
        if (res && res.horizon_key) {
          this.activeHorizonKey = res.horizon_key;
        }
        if (res && res.pixels) {
          this.renderPixelGrid(res.pixels, res);
        } else {
          this.renderFieldInterpretationCard({ status: 'unavailable' });
        }
      } catch (e) {
        console.warn('Could not load 10m pixel grid:', e);
        if (this.pixelGridGroup) this.pixelGridGroup.clearLayers();
        const reason = (e && e.data && (e.data.reason || e.data.detail)) || (e && (e.detail || e.message)) || null;
        this.renderFieldInterpretationCard({ status: 'unavailable', reason });
      }
    }

    _parseCoordsInput(coordsOrGeojson) {
      if (!coordsOrGeojson) return [];
      if (Array.isArray(coordsOrGeojson)) {
        return coordsOrGeojson
          .filter(pt => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
          .map(pt => [Number(pt[0]), Number(pt[1])]);
      }
      let parsed = coordsOrGeojson;
      if (typeof coordsOrGeojson === 'string') {
        try {
          parsed = JSON.parse(coordsOrGeojson);
        } catch (e) {
          console.warn('Could not parse GeoJSON boundary:', e);
          return [];
        }
      }
      if (parsed && typeof parsed === 'object') {
        if (parsed.type === 'FeatureCollection' && Array.isArray(parsed.features) && parsed.features.length) {
          parsed = parsed.features[0] && parsed.features[0].geometry;
        } else if (parsed.type === 'Feature' && parsed.geometry) {
          parsed = parsed.geometry;
        }
        if (parsed && parsed.type === 'Polygon' && Array.isArray(parsed.coordinates) && Array.isArray(parsed.coordinates[0])) {
          const pts = parsed.coordinates[0]
            .filter(pt => Array.isArray(pt) && pt.length >= 2)
            .map(pt => [Number(pt[1]), Number(pt[0])]);
          if (pts.length > 3 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-9 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-9) {
            pts.pop();
          }
          return pts;
        }
        if (parsed && parsed.type === 'MultiPolygon' && Array.isArray(parsed.coordinates) && parsed.coordinates[0] && parsed.coordinates[0][0]) {
          const pts = parsed.coordinates[0][0]
            .filter(pt => Array.isArray(pt) && pt.length >= 2)
            .map(pt => [Number(pt[1]), Number(pt[0])]);
          if (pts.length > 3 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-9 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-9) {
            pts.pop();
          }
          return pts;
        }
      }
      return [];
    }

    fitActiveFarmBounds(skipIfDrawing = true) {
      if (!this.map) return;
      if (skipIfDrawing && this.isDrawing && !this.isLocked) return;
      const container = this.containerEl || document.getElementById(this.containerId);
      const applyFit = () => {
        if (!this.map) return;
        if (container && (container.offsetWidth <= 0 || container.offsetHeight <= 0)) return;
        this.map.invalidateSize({ animate: false });
        if (this._activeFarmBounds) {
          this.map.fitBounds(this._activeFarmBounds, { padding: [48, 48], maxZoom: 17, animate: true });
        } else if (this._activePointLatLon) {
          this.map.flyTo(this._activePointLatLon, 16, { duration: 0.9 });
        }
      };
      this._hasFocusedView = true;
      applyFit();
      setTimeout(applyFit, 180);
    }

    setActivePointFocus(lat, lon) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      this._activePointLatLon = [Number(lat), Number(lon)];
      this._activeFarmBounds = null;
      this._hasFocusedView = true;
      this.setSentinelLocation(Number(lat), Number(lon));
      if (this.map) {
        this.map.invalidateSize({ animate: false });
        this.map.flyTo([Number(lat), Number(lon)], 16, { duration: 1.0 });
      }
    }

    loadPolygon(coordsOrGeojson, isLocked = false, farmId = null) {
      this.registrationMode = false;
      this.isDrawing = false;
      const mapCanvas = document.getElementById(this.containerId);
      if (mapCanvas) mapCanvas.style.cursor = '';
      this.clearDrawing();
      this.isLocked = Boolean(isLocked);
      this.activeFarmId = farmId;
      this.boundaryVerified = true;
      const coords = this._parseCoordsInput(coordsOrGeojson);

      if (coords && coords.length >= 3) {
        const ordered = orderVerticesCounterClockwise(coords);
        ordered.forEach(pt => this.addCorner(pt[0], pt[1]));
        const centroid = computeCentroid(ordered);
        this._activePointLatLon = centroid;
        if (this.drawnPolygon && this.map) {
          this._activeFarmBounds = this.drawnPolygon.getBounds();
          this.fitActiveFarmBounds(false);
        } else if (this.map) {
          this._activeFarmBounds = L.latLngBounds(ordered);
          this.fitActiveFarmBounds(false);
        }
        // Automatically fetch and render 10m x 10m drought pixel grid
        const geoArg = typeof coordsOrGeojson === 'string'
          ? coordsOrGeojson
          : JSON.stringify({ type: 'Polygon', coordinates: [[...ordered.map(c => [c[1], c[0]]), [ordered[0][1], ordered[0][0]]]] });
        this.setSentinelLocation(centroid[0], centroid[1]);
        this.fetchAndRenderPixelGrid(farmId, geoArg, { lat: centroid[0], lon: centroid[1] });
      }

      const statusEl = document.getElementById('hud-status');
      if (statusEl) {
        statusEl.textContent = this.isLocked ? this.t('boundary_locked_badge', 'حدود معتمدة ومؤمنة') : this.t('hud_ready', 'أقمار صناعية فورية');
      }
      this.syncToolbarVisibility();
    }

    clearDrawing() {
      if (this.drawnPolygon) {
        this.map.removeLayer(this.drawnPolygon);
        this.drawnPolygon = null;
      }
      this.cornerMarkers.forEach(m => this.map.removeLayer(m));
      this.cornerMarkers = [];
      this.activeCorners = [];
      this._activeFarmBounds = null;
      this.boundaryVerified = false;
      this.updateHUD();
      document.dispatchEvent(new CustomEvent('je:polygon-cleared', { detail: {} }));
    }

    /**
     * Renders a collection of registered farms with interactive popups and select triggers.
     */
    renderFarms(farms, selectedFarmId = null) {
      this.farmLayers.forEach(layer => this.map.removeLayer(layer));
      this.farmLayers.clear();

      if (!farms || !farms.length) return;
      this._mergeParcels(farms);

      const bounds = [];

      farms.forEach(farm => {
        const lat = parseFloat(farm.center_lat || farm.lat);
        const lon = parseFloat(farm.center_lon || farm.lon);
        const coords = (Array.isArray(farm.boundary_coords) && farm.boundary_coords.length >= 3)
          ? farm.boundary_coords
          : this._parseCoordsInput(farm.boundary_geojson);
        if ((!Number.isFinite(lat) || !Number.isFinite(lon)) && coords.length < 3) return;

        if (coords.length >= 3) {
          coords.forEach(pt => bounds.push([pt[0], pt[1]]));
        } else {
          bounds.push([lat, lon]);
        }

        let farmLayer = null;
        const isSelected = String(farm.farm_id) === String(selectedFarmId);

        if (coords.length >= 3) {
          const ordered = orderVerticesCounterClockwise(coords);
          farmLayer = L.polygon(ordered, {
            color: isSelected ? '#FFFFFF' : '#10B981',
            weight: isSelected ? 3 : 2,
            fillColor: '#10B981',
            fillOpacity: isSelected ? 0.35 : 0.08
          });
        } else {
          const radiusMeters = Math.sqrt((parseFloat(farm.area_dunums || 10) * 1000) / Math.PI);
          farmLayer = L.circle([lat, lon], {
            radius: Math.max(radiusMeters, 40),
            color: isSelected ? '#FFFFFF' : '#10B981',
            weight: isSelected ? 3 : 2,
            fillColor: '#10B981',
            fillOpacity: isSelected ? 0.35 : 0.08
          });
        }

        const isAr = !window.I18N || window.I18N.lang === 'ar';
        const tr = v => (window.I18N && window.I18N.translateValue) ? window.I18N.translateValue(v) : (v || '—');
        const popupContent = `
          <div style="font-size:0.85rem;padding:4px;direction:${isAr ? 'rtl' : 'ltr'};text-align:${isAr ? 'right' : 'left'};">
            <div style="font-weight:700;color:#10B981;margin-bottom:4px;">${farm.farm_name || farm.farm_id}</div>
            <div><strong>${this.t('crop_type', 'نوع المحصول')}:</strong> ${tr(farm.crop_type)}</div>
            <div><strong>${this.t('area_dunums', 'المساحة')}:</strong> ${farm.area_dunums || '10'} ${this.t('dunum', 'دونم')}</div>
            <div><strong>${this.t('region', 'الحوض')}:</strong> ${tr(farm.region)}</div>
          </div>
        `;
        farmLayer.bindPopup(popupContent);

        farmLayer.on('click', () => {
          if (typeof this.options.onFarmSelect === 'function') {
            this.options.onFarmSelect(farm);
          }
        });

        farmLayer.addTo(this.map);
        this.farmLayers.set(String(farm.farm_id), farmLayer);
      });

      if (bounds.length > 0 && !selectedFarmId) {
        this._activeFarmBounds = L.latLngBounds(bounds);
        this.fitActiveFarmBounds(true);
      }
    }

    /**
     * Renders privacy-preserving neighbor farm outlines labeled ONLY with farm/owner name.
     * No telemetry or clickable popup is attached for non-owners.
     */
    renderNeighborFarms(neighbors) {
      if (!this.map) return;
      this.neighborLayers.forEach(layer => this.map.removeLayer(layer));
      this.neighborLayers.clear();
      if (!Array.isArray(neighbors) || !neighbors.length) return;
      this._mergeParcels(neighbors);

      neighbors.forEach(n => {
        if (!n.boundary_geojson) return;
        try {
          const geo = typeof n.boundary_geojson === 'string' ? JSON.parse(n.boundary_geojson) : n.boundary_geojson;
          if (!geo || !geo.coordinates || !geo.coordinates[0]) return;
          const coords = geo.coordinates[0].map(pt => [pt[1], pt[0]]);
          if (coords.length < 3) return;
          const ordered = orderVerticesCounterClockwise(coords);
          const label = n.farm_name || n.owner_name || '';
          const layer = L.polygon(ordered, {
            color: '#94A3B8',
            weight: 1.5,
            dashArray: '4, 4',
            fillColor: '#94A3B8',
            fillOpacity: 0.06,
            interactive: false
          });
          if (label) {
            layer.bindTooltip(label, {
              permanent: true,
              direction: 'center',
              className: 'je-neighbor-label'
            });
          }
          layer.addTo(this.map);
          this.neighborLayers.set(String(n.farm_id), layer);
        } catch (_) {}
      });
    }

    flyTo(latlng, zoom = 15, options = {}) {
      this._hasFocusedView = true;
      if (this.map) {
        this.map.flyTo(latlng, zoom, Object.assign({ duration: 1.2 }, options));
      }
      if (Array.isArray(latlng) && latlng.length >= 2) {
        this.setSentinelLocation(latlng[0], latlng[1]);
      }
    }

    flyToBasin(basinName) {
      const coords = BASIN_COORDS[basinName] || BASIN_COORDS['Deir_Alla'];
      this.flyTo(coords, 14);
    }

    panToBasin(basinName) {
      this.flyToBasin(basinName);
    }

    renderZones(zones) {
      if (!this.map) return;
      this.zoneLayers.forEach(layer => this.map.removeLayer(layer));
      this.zoneLayers.clear();
      if (!Array.isArray(zones) || !zones.length) return;
      this._mergeParcels(zones);
      zones.forEach(z => {
        const lat = parseFloat(z.lat);
        const lon = parseFloat(z.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        let layer = null;
        if (z.boundary_geojson) {
          try {
            const geo = typeof z.boundary_geojson === 'string' ? JSON.parse(z.boundary_geojson) : z.boundary_geojson;
            if (geo && geo.coordinates && geo.coordinates[0]) {
              const ring = geo.coordinates[0].map(pt => [pt[1], pt[0]]);
              if (ring.length >= 3) {
                layer = L.polygon(orderVerticesCounterClockwise(ring), {
                  color: '#0B6E46',
                  weight: 2.5,
                  fillColor: '#19C37D',
                  fillOpacity: 0.14
                });
              }
            }
          } catch (_) {}
        }
        if (!layer) {
          layer = L.circleMarker([lat, lon], {
            radius: 8,
            color: '#0B6E46',
            weight: 2.5,
            fillColor: '#19C37D',
            fillOpacity: 0.7
          });
        }
        layer.bindPopup(`<div style="font-size:0.84rem;"><strong>${z.zone_name || z.schedule_id}</strong><div dir="ltr" style="font-family:monospace;font-size:0.78rem;">${lat.toFixed(5)}, ${lon.toFixed(5)}</div></div>`);
        layer.addTo(this.map);
        this.zoneLayers.set(String(z.schedule_id || z.zone_name), layer);
      });
    }

    getCurrentSelection() {
      if (this.activeCorners && this.activeCorners.length >= 3) {
        const ordered = orderVerticesCounterClockwise(this.activeCorners);
        const centroid = computeCentroid(ordered);
        const geojson = JSON.stringify({
          type: 'Polygon',
          coordinates: [[...ordered.map(c => [c[1], c[0]]), [ordered[0][1], ordered[0][0]]]]
        });
        return { lat: centroid[0], lon: centroid[1], boundary_geojson: geojson };
      }
      if (this.map) {
        const c = this.map.getCenter();
        return { lat: Number(c.lat.toFixed(6)), lon: Number(c.lng.toFixed(6)), boundary_geojson: null };
      }
      return { lat: 32.1965, lon: 35.6214, boundary_geojson: null };
    }

    refreshLanguage() {
      const topBar = document.getElementById(this.containerId + '-coord-topbar');
      if (topBar) topBar.remove();
      if (this.bottomStripEl) {
        this.bottomStripEl.remove();
        this.bottomStripEl = null;
      }
      const interpCard = document.getElementById(this.containerId + '-field-interpretation');
      if (interpCard) interpCard.remove();
      const toggleBtn = document.getElementById('btn-toggle-map-cards');
      if (toggleBtn) toggleBtn.remove();
      const cardsWrap = document.getElementById('je-map-floating-cards');
      if (cardsWrap) cardsWrap.remove();
      const belowCards = document.getElementById('je-map-below-cards');
      if (belowCards) belowCards.remove();
      const modal = document.getElementById('je-boundary-confirm-modal');
      if (modal) modal.remove();

      this.mountTopCoordJumpBar();
      this.mountBottomControlStrip();
      this.mountFloatingInfoCards();
      this.mountSentinelLayerControl();
      this.updateHUD();
    }

    _getSentinelLabels() {
      if (window.UI && typeof window.UI.getSentinelLayerLabels === 'function') {
        return window.UI.getSentinelLayerLabels();
      }
      const isAr = !window.I18N || window.I18N.lang === 'ar';
      return {
        isAr,
        controlLabel: isAr ? 'طبقة القمر الصناعي الحية' : 'Live Satellite Layer',
        basemap: isAr ? 'خريطة الأساس (عالية الدقة)' : 'Basemap (High-Res)',
        rgb: isAr ? 'Sentinel-2 مباشر (RGB)' : 'Sentinel-2 Live (RGB)',
        ndvi: isAr ? 'Sentinel-2 مباشر (NDVI)' : 'Sentinel-2 Live (NDVI)',
        opacity: isAr ? 'الشفافية' : 'Opacity',
        ndviBare: isAr ? 'تربة جرداء' : 'Bare Soil',
        ndviDense: isAr ? 'غطاء نباتي كثيف' : 'Dense Vegetation',
        loading: isAr ? 'جارٍ تحميل Sentinel-2...' : 'Loading Sentinel-2...',
        fallbackNoScene: isAr
          ? 'لا تتوفر مرئية Sentinel-2 صافية حديثة؛ تم الرجوع إلى خريطة الأساس.'
          : 'No clear recent Sentinel-2 scene; showing static basemap.',
        fallbackUnavailable: isAr
          ? 'مرئية Sentinel-2 المباشرة غير متاحة حالياً؛ تم الرجوع إلى خريطة الأساس.'
          : 'Live Sentinel-2 layer unavailable; showing static basemap.',
        dismiss: isAr ? 'إخفاء' : 'Dismiss'
      };
    }

    _formatSentinelMeta(meta) {
      if (!meta) return '';
      if (window.UI && typeof window.UI.formatSentinelMetaBadge === 'function') {
        return window.UI.formatSentinelMetaBadge(meta);
      }
      const isAr = !window.I18N || window.I18N.lang === 'ar';
      const dateStr = String(meta.capture_date || '—');
      const cloudVal = (meta.cloud_pct != null && Number.isFinite(Number(meta.cloud_pct)))
        ? Number(meta.cloud_pct).toFixed(1).replace(/\.0$/, '')
        : '—';
      const resM = meta.resolution_m != null ? meta.resolution_m : 10;
      return isAr
        ? `التصوير: ${dateStr} | السحب: ${cloudVal}% | ${resM}م (Sentinel-2)`
        : `Imagery: ${dateStr} | Cloud: ${cloudVal}% | ${resM}m (Sentinel-2)`;
    }

    mountSentinelLayerControl() {
      const mapContainer = document.getElementById(this.containerId);
      if (!mapContainer) return;

      const prev = document.getElementById('je-s2-layer-control');
      if (prev) prev.remove();

      const ctrl = document.createElement('div');
      ctrl.id = 'je-s2-layer-control';
      ctrl.className = 'je-s2-layer-control';
      mapContainer.appendChild(ctrl);
      this.sentinelControlEl = ctrl;

      if (window.L && L.DomEvent) {
        L.DomEvent.disableClickPropagation(ctrl);
        L.DomEvent.disableScrollPropagation(ctrl);
      }
      this.renderSentinelLayerControl();
    }

    renderSentinelLayerControl() {
      const ctrl = this.sentinelControlEl || document.getElementById('je-s2-layer-control');
      if (!ctrl) return;
      const lbl = this._getSentinelLabels();
      const st = this.sentinelState;
      const isS2Active = st.mode === 'rgb' || st.mode === 'ndvi';
      const pct = Math.round((st.opacity != null ? st.opacity : 0.85) * 100);
      const layerSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';
      const spinnerSvg = '<svg class="je-s2-spinner" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
      const alertSvg = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#F59E0B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex-shrink:0;margin-top:1px;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';

      const metaText = (isS2Active && st.meta) ? this._formatSentinelMeta(st.meta) : '';

      ctrl.innerHTML = `
        <div class="je-s2-switcher" role="group" aria-label="${lbl.controlLabel}">
          <button type="button" class="je-s2-pill${st.mode === 'basemap' ? ' active' : ''}" data-s2-mode="basemap">${layerSvg}<span>${lbl.basemap}</span></button>
          <button type="button" class="je-s2-pill${st.mode === 'rgb' ? ' active' : ''}" data-s2-mode="rgb">${lbl.rgb}</button>
          <button type="button" class="je-s2-pill${st.mode === 'ndvi' ? ' active' : ''}" data-s2-mode="ndvi">${lbl.ndvi}</button>
        </div>
        ${st.loading ? `<div class="je-s2-loading" role="status">${spinnerSvg}<span>${lbl.loading}</span></div>` : ''}
        ${isS2Active ? `
          <div class="je-s2-opacity-row">
            <label class="je-s2-opacity-label" for="je-s2-opacity-range">${lbl.opacity}</label>
            <input type="range" id="je-s2-opacity-range" class="je-s2-opacity-slider" min="0" max="100" step="1" value="${pct}" aria-label="${lbl.opacity}">
            <span class="je-s2-opacity-val" id="je-s2-opacity-val" dir="ltr">${pct}%</span>
          </div>
        ` : ''}
        ${(st.mode === 'ndvi' && st.meta) ? `
          <div class="je-s2-ndvi-legend">
            <div class="je-s2-ndvi-bar" dir="ltr" aria-hidden="true"></div>
            <div class="je-s2-ndvi-labels">
              <span>${lbl.ndviBare}</span>
              <span>${lbl.ndviDense}</span>
            </div>
          </div>
        ` : ''}
        ${metaText ? `
          <div class="je-s2-meta-badge" id="je-s2-meta-badge" dir="${lbl.isAr ? 'rtl' : 'ltr'}">
            <span>${metaText}</span>
          </div>
        ` : ''}
        ${st.errorMsg ? `
          <div class="je-s2-notice" role="alert">
            <div style="display:flex;align-items:flex-start;gap:5px;">
              ${alertSvg}
              <span id="je-s2-notice-text"></span>
            </div>
            <button type="button" class="je-s2-notice-dismiss" id="je-s2-notice-dismiss" aria-label="${lbl.dismiss}">×</button>
          </div>
        ` : ''}
      `;

      const noticeTextEl = ctrl.querySelector('#je-s2-notice-text');
      if (noticeTextEl && st.errorMsg) {
        noticeTextEl.textContent = st.errorMsg;
      }

      ctrl.querySelectorAll('.je-s2-pill').forEach(btn => {
        btn.onclick = (ev) => {
          if (ev) ev.stopPropagation();
          const m = btn.getAttribute('data-s2-mode');
          this.setSentinelMode(m);
        };
      });

      const slider = ctrl.querySelector('#je-s2-opacity-range');
      const valEl = ctrl.querySelector('#je-s2-opacity-val');
      if (slider) {
        slider.oninput = (ev) => {
          const pctVal = Math.max(0, Math.min(100, Number(ev.target.value)));
          this.sentinelState.opacity = pctVal / 100.0;
          if (valEl) valEl.textContent = `${pctVal}%`;
          if (this.sentinelOverlayLayer && typeof this.sentinelOverlayLayer.setOpacity === 'function') {
            this.sentinelOverlayLayer.setOpacity(this.sentinelState.opacity);
          }
        };
      }

      const dismissBtn = ctrl.querySelector('#je-s2-notice-dismiss');
      if (dismissBtn) {
        dismissBtn.onclick = (ev) => {
          if (ev) ev.stopPropagation();
          this.sentinelState.errorMsg = null;
          this.renderSentinelLayerControl();
        };
      }
    }

    clearSentinelOverlay() {
      if (this.sentinelOverlayLayer && this.map && this.map.hasLayer(this.sentinelOverlayLayer)) {
        this.map.removeLayer(this.sentinelOverlayLayer);
      }
      this.sentinelOverlayLayer = null;
    }

    setSentinelMode(mode) {
      const m = String(mode || 'basemap').toLowerCase();
      if (!['basemap', 'rgb', 'ndvi'].includes(m)) return;

      if (this.sentinelState.abortCtrl) {
        try { this.sentinelState.abortCtrl.abort('Sentinel-2 layer mode switched by user'); } catch (_) {}
        this.sentinelState.abortCtrl = null;
      }

      this.sentinelState.mode = m;
      this.sentinelState.errorMsg = null;

      if (m === 'basemap') {
        this.sentinelState.seq++;
        this.sentinelState.loading = false;
        this.sentinelState.meta = null;
        this.clearSentinelOverlay();
        this.renderSentinelLayerControl();
        return;
      }

      this.fetchSentinelOverlay();
    }

    setSentinelLocation(lat, lon, opts = {}) {
      const latN = Number(lat);
      const lonN = Number(lon);
      if (!Number.isFinite(latN) || !Number.isFinite(lonN)) return;

      const prevLat = Number(this.sentinelState.lat);
      const prevLon = Number(this.sentinelState.lon);
      const moved = !Number.isFinite(prevLat) || !Number.isFinite(prevLon) ||
        Math.abs(latN - prevLat) > 0.002 || Math.abs(lonN - prevLon) > 0.002;

      this.sentinelState.lat = latN;
      this.sentinelState.lon = lonN;

      if ((this.sentinelState.mode === 'rgb' || this.sentinelState.mode === 'ndvi') && (moved || opts.force || !this.sentinelState.meta)) {
        this.fetchSentinelOverlay();
      }
    }

    async fetchSentinelOverlay() {
      if (!this.map) return;
      const mode = this.sentinelState.mode;
      if (mode !== 'rgb' && mode !== 'ndvi') return;

      let lat = Number(this.sentinelState.lat);
      let lon = Number(this.sentinelState.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        if (this.activeCorners && this.activeCorners.length >= 3) {
          const c = computeCentroid(this.activeCorners);
          lat = c[0];
          lon = c[1];
        } else {
          const c = this.map.getCenter();
          lat = c.lat;
          lon = c.lng;
        }
      }

      if (this.sentinelState.abortCtrl) {
        try { this.sentinelState.abortCtrl.abort('Superseded by newer Sentinel-2 layer request'); } catch (_) {}
      }
      const ac = new AbortController();
      this.sentinelState.abortCtrl = ac;
      const reqSeq = ++this.sentinelState.seq;

      this.sentinelState.loading = true;
      this.sentinelState.errorMsg = null;
      this.renderSentinelLayerControl();

      const lbl = this._getSentinelLabels();
      const timeoutId = setTimeout(() => ac.abort('Sentinel-2 imagery request timed out after 90s'), 90000);

      try {
        const apiBase = (window.API && window.API.CONFIG && window.API.CONFIG.apiBase) ? window.API.CONFIG.apiBase : '';
        const epPath = (window.API && window.API.EP && window.API.EP.satellite_latest_imagery)
          ? window.API.EP.satellite_latest_imagery
          : '/api/satellite/latest-imagery';
        const url = new URL(apiBase + epPath, window.location.origin);
        url.searchParams.set('lat', lat.toFixed(5));
        url.searchParams.set('lon', lon.toFixed(5));
        url.searchParams.set('mode', mode);
        url.searchParams.set('days_back', '30');

        const headers = { Accept: 'application/json' };
        try {
          const rawSess = localStorage.getItem('je_session') || sessionStorage.getItem('je_session');
          const sess = rawSess ? JSON.parse(rawSess) : null;
          if (sess && sess.token) headers.Authorization = 'Bearer ' + sess.token;
        } catch (_) {}

        const resp = await fetch(url.toString(), {
          method: 'GET',
          headers,
          signal: ac.signal,
          credentials: 'same-origin',
          referrerPolicy: 'no-referrer'
        });

        let data = null;
        try { data = await resp.json(); } catch (_) {}

        if (reqSeq !== this.sentinelState.seq) return;

        if (!resp.ok || !data || !data.tile_url) {
          const detail = (data && (data.detail || data.message)) ? String(data.detail || data.message) : '';
          const fallbackMsg = resp.status === 404
            ? lbl.fallbackNoScene
            : (detail ? `${lbl.fallbackUnavailable} (${detail.slice(0, 110)})` : lbl.fallbackUnavailable);
          throw { status: resp.status, message: fallbackMsg };
        }

        this.clearSentinelOverlay();
        const s2Layer = L.tileLayer(data.tile_url, {
          opacity: this.sentinelState.opacity,
          zIndex: 250,
          maxNativeZoom: 14,
          maxZoom: 20,
          attribution: data.source || 'Sentinel-2 L2A (GEE)'
        });

        let s2TileFailCount = 0;
        s2Layer.on('tileerror', () => {
          s2TileFailCount++;
          if (s2TileFailCount > 8 && this.sentinelOverlayLayer === s2Layer) {
            this.clearSentinelOverlay();
            this.sentinelState.mode = 'basemap';
            this.sentinelState.meta = null;
            this.sentinelState.errorMsg = lbl.fallbackUnavailable;
            this.renderSentinelLayerControl();
          }
        });

        s2Layer.addTo(this.map);
        s2Layer.bringToFront();
        if (this.pixelGridGroup && typeof this.pixelGridGroup.bringToFront === 'function') {
          this.pixelGridGroup.bringToFront();
        }
        this.sentinelOverlayLayer = s2Layer;
        this.sentinelState.meta = data;
        this.sentinelState.loading = false;
        this.sentinelState.errorMsg = null;
        this.renderSentinelLayerControl();
      } catch (err) {
        if (reqSeq !== this.sentinelState.seq) return;
        this.clearSentinelOverlay();
        this.sentinelState.loading = false;
        this.sentinelState.mode = 'basemap';
        this.sentinelState.meta = null;
        if ((err && err.name === 'AbortError') || typeof err === 'string') {
          this.sentinelState.errorMsg = lbl.fallbackUnavailable;
        } else {
          this.sentinelState.errorMsg = (err && err.message) ? err.message : lbl.fallbackUnavailable;
        }
        this.renderSentinelLayerControl();
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  window.JordanEyeMap = JordanEyeMap;
})(window);
