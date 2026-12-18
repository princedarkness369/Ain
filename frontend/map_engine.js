/**
 * Jordan's Eye (عين الأردن) - Satellite Map & Clean Polygon Engine
 * Built for OpenAI Platform Dashboard White & Green aesthetic
 * Permanent interactive Esri World Imagery with automatic OpenStreetMap fallback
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

  const JORDAN_CENTER = [31.85, 35.85]; // Jordan overview center
  const BASIN_COORDS = {
    'Deir_Alla': [32.1965, 35.6214],
    'Wadi_Araba': [30.1250, 35.2500],
    'Wadi_Rayan': [32.4150, 35.5680]
  };

  // Spherical Earth radius for geodesic calculations (WGS84 in meters)
  const EARTH_RADIUS = 6378137;

  /**
   * Computes accurate geodesic surface area of a polygon on Earth in square meters,
   * then converts to Jordanian Dunums (1 Dunum = 1,000 m²).
   */
  function computeGeodesicArea(coords) {
    if (!coords || coords.length < 3) return 0;
    let total = 0;
    const len = coords.length;
    for (let i = 0; i < len; i++) {
      const p1 = coords[i];
      const p2 = coords[(i + 1) % len];
      const p3 = coords[(i + 2) % len];
      const lat = (p2[0] * Math.PI) / 180;
      const lon1 = (p1[1] * Math.PI) / 180;
      const lon3 = (p3[1] * Math.PI) / 180;
      total += (lon3 - lon1) * Math.sin(lat);
    }
    const areaM2 = Math.abs((total * EARTH_RADIUS * EARTH_RADIUS) / 2);
    return areaM2 / 1000.0; // Jordanian Dunums
  }

  /**
   * Computes geodesic centroid [lat, lon] of a set of vertices.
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
   * Mathematically sorts polygon vertices by polar angle around their centroid:
   * atan2(lat - centroidLat, lon - centroidLon).
   * This guarantees a simple, clean perimeter polygon whose edges NEVER cross or tangle,
   * even if the user clicked points out of sequence or across existing lines.
   */
  function orderVerticesCounterClockwise(points) {
    if (!points || points.length < 3) return points ? [...points] : [];
    let cLat = 0, cLon = 0;
    const len = points.length;
    for (let i = 0; i < len; i++) {
      cLat += points[i][0];
      cLon += points[i][1];
    }
    cLat /= len;
    cLon /= len;

    const indexed = points.map((pt, i) => ({
      pt,
      origIdx: i,
      angle: Math.atan2(pt[0] - cLat, pt[1] - cLon)
    }));

    indexed.sort((a, b) => a.angle - b.angle);
    return indexed.map(item => item.pt);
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
        onConfirmLocationAndAnalyze: null
      }, options);

      this.map = null;
      this.baseLayers = {};
      this.currentLayer = 'satellite';
      this.drawnPolygon = null;
      this.cornerMarkers = [];
      this.activeCorners = []; // [[lat, lon], ...]
      this.isDrawing = false;
      this.isLocked = false;
      this.activeFarmId = null;
      this.pixelGridGroup = null;
      this.farmLayers = new Map();
      this.neighborLayers = new Map();
      this.zoneLayers = new Map();
      this.targetMarker = null;
      this.bottomStripEl = null;

      this.init();
    }

    init() {
      const container = document.getElementById(this.containerId);
      if (!container || !window.L) {
        console.warn('Map container or Leaflet not ready:', this.containerId);
        return;
      }

      // Guarantee explicit non-zero dimensions before Leaflet init
      container.style.width = '100%';
      container.style.minHeight = '480px';
      container.style.height = '480px';
      container.style.position = 'relative';
      if (container.parentElement) {
        container.parentElement.style.width = '100%';
        container.parentElement.style.minHeight = '480px';
      }

      // Initialize Leaflet Map with smooth zoom & scroll
      this.map = L.map(this.containerId, {
        center: this.options.center,
        zoom: this.options.zoom,
        maxZoom: 20,
        zoomControl: false,
        attributionControl: false
      });

      // Layer 1: Esri World Imagery (Latest High-Resolution Satellite, upscaled cleanly past 18)
      this.baseLayers.satellite = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 18,
          maxZoom: 20,
          attribution: `Esri World Imagery (${CURRENT_YEAR})`
        }
      );

      // Layer 2: Google Satellite Hybrid (High-Res Roads + Labels + Satellite)
      this.baseLayers.google = L.tileLayer(
        'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
        {
          maxNativeZoom: 18,
          maxZoom: 20,
          attribution: `Google Satellite Hybrid (${CURRENT_YEAR})`
        }
      );

      // Layer 3: NASA GIBS Dynamic Current-Year TrueColor Layer (2026 -> 2027+ auto-rollover)
      const gibsDate = getGibsDateString();
      this.baseLayers.gibs = L.tileLayer(
        `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${gibsDate}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
        {
          maxNativeZoom: 9,
          maxZoom: 20,
          attribution: `NASA GIBS (${CURRENT_YEAR})`
        }
      );

      // Layer 4: OpenStreetMap Standard Fallback
      this.baseLayers.streets = L.tileLayer(
        'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        { maxNativeZoom: 19, maxZoom: 20, subdomains: 'abc' }
      );

      // Automatic Fallback on Tile Error (Guarantees map NEVER renders black)
      let tileFailCount = 0;
      this.baseLayers.satellite.on('tileerror', () => {
        tileFailCount++;
        if (tileFailCount > 4 && this.currentLayer === 'satellite') {
          console.warn('Esri satellite tiles unavailable, falling back to Google Satellite Hybrid...');
          try {
            this.map.removeLayer(this.baseLayers.satellite);
            this.baseLayers.google.addTo(this.map);
            this.currentLayer = 'google';
            const txt = document.getElementById('toggle-layer-text');
            if (txt) txt.textContent = 'Google Hybrid';
          } catch (_) {}
        }
      });

      // Add default high-res satellite layer
      this.baseLayers.satellite.addTo(this.map);

      // Reposition Zoom Control to bottom-right
      L.control.zoom({ position: 'bottomright' }).addTo(this.map);

      // Mount Top Latitude / Longitude Jump Bar, Bottom Control Strip & Floating Map Cards
      this.mountTopCoordJumpBar();
      this.mountBottomControlStrip();
      this.mountFloatingInfoCards();

      // Persistent 10m x 10m Pixel FeatureGroup kept crisp above polygons at every zoom level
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

      // Click listener for manual corner drawing
      this.map.on('click', (e) => {
        if (!this.isDrawing) return;
        this.addCorner(e.latlng.lat, e.latlng.lng);
      });

      // Staggered InvalidateSize + ResizeObserver on container and parent to prevent blank map
      const safeInvalidate = () => {
        if (this.map) this.map.invalidateSize({ animate: false });
      };
      window.addEventListener('resize', safeInvalidate);
      if (window.ResizeObserver && container) {
        const ro = new ResizeObserver(safeInvalidate);
        ro.observe(container);
        if (container.parentElement) ro.observe(container.parentElement);
      }
      setTimeout(safeInvalidate, 60);
      setTimeout(safeInvalidate, 250);
      setTimeout(safeInvalidate, 750);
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
              <button type="button" class="je-sat-pill active" data-layer="satellite">Esri Satellite</button>
              <button type="button" class="je-sat-pill" data-layer="google">Google Satellite</button>
              <button type="button" class="je-sat-pill" data-layer="gibs">NASA GIBS ${CURRENT_YEAR}</button>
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
                this.t('invalid_coords_range', 'يرجى إدخال خط عرض صحيح (-90 إلى 90) وخط طول صحيح (-180 إلى 180).')
              );
            }
            return;
          }
          if (msgEl) msgEl.textContent = '';
          this.flyToTargetCoordinate(lat, lon);
        };
      }
    }

    flyToTargetCoordinate(lat, lon) {
      if (!this.map) return;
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
      this.fetchAndRenderPixelGrid(this.activeFarmId, null, { lat, lon });

      const wirePopupButtons = () => {
        const analyzeBtn = document.getElementById('je-popup-analyze-btn');
        const drawBtn = document.getElementById('je-popup-draw-btn');
        const removeBtn = document.getElementById('je-popup-remove-btn');

        if (analyzeBtn) {
          analyzeBtn.onclick = async () => {
            analyzeBtn.disabled = true;
            try {
              if (window.API && window.API.post) {
                const res = await window.API.post(window.API.EP.satellite_analyze, {
                  lat: Number(lat),
                  lon: Number(lon),
                  farm_id: this.activeFarmId || null
                });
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

        <!-- Row 3: 10m x 10m Pixel Classification Legend -->
        <div class="map-strip-legend">
          <span class="legend-title">${this.t('pixel_grid_10m', 'تصنيف بكسل 10م')}:</span>
          <span class="legend-badge"><span class="legend-swatch green"></span> ${this.t('legend_green_healthy', 'أخضر: سليم')}</span>
          <span class="legend-badge"><span class="legend-swatch yellow"></span> ${this.t('legend_yellow_mild', 'أصفر: إجهاد خفيف')}</span>
          <span class="legend-badge"><span class="legend-swatch orange"></span> ${this.t('legend_orange_moderate', 'برتقالي: جفاف متوسط')}</span>
          <span class="legend-badge"><span class="legend-swatch red"></span> ${this.t('legend_red_severe', 'أحمر: جفاف شديد')}</span>
        </div>
      `;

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
      document.querySelectorAll('.je-sat-pill').forEach(p => {
        p.classList.toggle('active', p.getAttribute('data-layer') === layerKey);
      });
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
     * Mounts high-contrast White & Emerald floating info cards directly ON TOP of #satellite-map
     * with a crisp top-corner Show/Hide toggle button (z-index 600).
     */
    mountFloatingInfoCards() {
      const mapContainer = document.getElementById(this.containerId);
      if (!mapContainer) return;

      let toggleBtn = document.getElementById('btn-toggle-map-cards');
      if (!toggleBtn) {
        toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.id = 'btn-toggle-map-cards';
        toggleBtn.className = 'je-map-cards-toggle';
        toggleBtn.textContent = this.t('hide_map_cards', 'إخفاء البطاقات');
        mapContainer.appendChild(toggleBtn);
      }

      let cardsWrap = document.getElementById('je-map-floating-cards');
      if (!cardsWrap) {
        cardsWrap = document.createElement('div');
        cardsWrap.id = 'je-map-floating-cards';
        cardsWrap.className = 'je-map-floating-cards';
        cardsWrap.innerHTML = `
          <div class="je-map-float-card" id="je-float-cadastral-card">
            <div class="je-float-card-head">
              <strong>${this.t('geometry_hud', 'الحدود والمساحة')}</strong>
              <span class="mono-badge emerald">${CURRENT_YEAR}</span>
            </div>
            <div class="je-float-grid">
              <div><span class="je-float-lbl">${this.t('centroid_coords', 'الإحداثيات')}:</span> <span class="je-float-val" id="float-hud-center" dir="ltr">—</span></div>
              <div><span class="je-float-lbl">${this.t('area_dunums', 'المساحة')}:</span> <span class="je-float-val" id="float-hud-area">0.00 ${this.t('dunum', 'دونم')}</span></div>
              <div><span class="je-float-lbl">${this.t('corners_count', 'الزوايا')}:</span> <span class="je-float-val" id="float-hud-corners">0</span></div>
            </div>
          </div>
          <div class="je-map-float-card" id="je-float-telemetry-card">
            <div class="je-float-card-head">
              <strong>${this.t('pixel_grid_10m', 'مؤشرات بكسل 10م × 10م')}</strong>
            </div>
            <div class="je-float-grid">
              <div><span class="je-float-lbl">NDVI:</span> <span class="je-float-val" id="float-tele-ndvi" dir="ltr">—</span></div>
              <div><span class="je-float-lbl">VCI:</span> <span class="je-float-val" id="float-tele-vci" dir="ltr">—</span></div>
              <div><span class="je-float-lbl">${this.t('soil_moisture', 'رطوبة التربة')}:</span> <span class="je-float-val" id="float-tele-moisture" dir="ltr">—</span></div>
              <div><span class="je-float-lbl">${this.t('temperature', 'الحرارة')}:</span> <span class="je-float-val" id="float-tele-temp" dir="ltr">—</span></div>
            </div>
            <div class="je-float-legend">
              <span class="legend-badge"><span class="legend-swatch green"></span> ${this.t('legend_green_healthy', 'أخضر: سليم')}</span>
              <span class="legend-badge"><span class="legend-swatch yellow"></span> ${this.t('legend_yellow_mild', 'أصفر: إجهاد خفيف')}</span>
              <span class="legend-badge"><span class="legend-swatch orange"></span> ${this.t('legend_orange_moderate', 'برتقالي: جفاف متوسط')}</span>
              <span class="legend-badge"><span class="legend-swatch red"></span> ${this.t('legend_red_severe', 'أحمر: جفاف شديد')}</span>
            </div>
          </div>
        `;
        mapContainer.appendChild(cardsWrap);
      }

      if (window.L && L.DomEvent) {
        L.DomEvent.disableClickPropagation(toggleBtn);
        L.DomEvent.disableClickPropagation(cardsWrap);
        L.DomEvent.disableScrollPropagation(cardsWrap);
      }

      toggleBtn.onclick = (e) => {
        if (e) e.stopPropagation();
        const hidden = cardsWrap.classList.toggle('cards-hidden');
        toggleBtn.textContent = hidden
          ? this.t('show_map_cards', 'إظهار البطاقات')
          : this.t('hide_map_cards', 'إخفاء البطاقات');
      };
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
      });

      this.cornerMarkers.push(marker);
      this.renderPolygon();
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
      const dunums = computeGeodesicArea(ordered);
      const centroid = computeCentroid(ordered);

      if (countEl) countEl.textContent = count;
      if (areaEl) {
        areaEl.textContent = dunums > 0 ? `${dunums.toFixed(2)} ${this.t('dunum', 'دونم')}` : '0.00 دونم';
      }
      if (centerEl) {
        centerEl.textContent = count > 0 ? `${centroid[0].toFixed(4)}° N, ${centroid[1].toFixed(4)}° E` : '—';
      }

      const fCountEl = document.getElementById('float-hud-corners');
      const fAreaEl = document.getElementById('float-hud-area');
      const fCenterEl = document.getElementById('float-hud-center');
      if (fCountEl) fCountEl.textContent = count;
      if (fAreaEl) fAreaEl.textContent = dunums > 0 ? `${dunums.toFixed(2)} ${this.t('dunum', 'دونم')}` : '0.00 دونم';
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
     * Confirms and locks polygon boundaries, then triggers automatic 10m drought analysis.
     */
    confirmAndLockBoundaries() {
      if (this.activeCorners.length < 3) {
        if (window.UI && window.UI.toast) {
          window.UI.toast(this.t('draw_at_least_3', 'يرجى تحديد 3 زوايا على الأقل لرسم حدود المزرعة'));
        }
        return;
      }

      const ordered = orderVerticesCounterClockwise(this.activeCorners);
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

      if (typeof this.options.onConfirmLocationAndAnalyze === 'function') {
        this.options.onConfirmLocationAndAnalyze(payload);
      }
      document.dispatchEvent(new CustomEvent('satellite-analyze-trigger', { detail: payload }));
      this.fetchAndRenderPixelGrid(this.activeFarmId, payload.geojson, { lat: centroid[0], lon: centroid[1] });
    }

    enableDrawing() {
      this.startNewFarmRegistration();
    }

    startNewFarmRegistration() {
      this.isLocked = false;
      this.activeFarmId = null;
      this.clearDrawing();
      if (this.pixelGridGroup) {
        this.pixelGridGroup.clearLayers();
      }
      if (!this.isDrawing) {
        this.toggleDrawing();
      }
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
     * Renders individual 10m x 10m rectangles inside a persistent L.featureGroup()
     * with high-contrast borders (weight 1.2, fillOpacity 0.45) kept in front at all zoom levels.
     */
    renderPixelGrid(pixels) {
      if (!this.map) return;
      if (!this.pixelGridGroup) {
        this.pixelGridGroup = L.featureGroup().addTo(this.map);
      } else {
        this.pixelGridGroup.clearLayers();
      }

      if (!pixels || !pixels.length) return;

      let ndviSum = 0, ndviCnt = 0;
      let moistSum = 0, moistCnt = 0;
      let tempSum = 0, tempCnt = 0;
      let vciSum = 0, vciCnt = 0;

      pixels.forEach(p => {
        if (p.ndvi != null && Number.isFinite(Number(p.ndvi))) { ndviSum += Number(p.ndvi); ndviCnt++; }
        if (p.soil_moisture_pct != null && Number.isFinite(Number(p.soil_moisture_pct))) { moistSum += Number(p.soil_moisture_pct); moistCnt++; }
        if (p.surface_temp_c != null && Number.isFinite(Number(p.surface_temp_c))) { tempSum += Number(p.surface_temp_c); tempCnt++; }
        if (p.vci != null && Number.isFinite(Number(p.vci))) { vciSum += Number(p.vci); vciCnt++; }
        const rect = L.rectangle(p.bounds, {
          color: p.drought_color,
          weight: 1.2,
          fillColor: p.drought_color,
          fillOpacity: 0.45
        });

        const isAr = !window.I18N || window.I18N.lang === 'ar';
        const levelLabel = isAr ? (p.drought_level_ar || p.drought_level_en) : (p.drought_level_en || (window.I18N ? window.I18N.translateValue(p.drought_level_ar) : p.drought_level_ar));
        const tipLabel = isAr ? (p.action_tip_ar || p.action_tip_en || '') : (p.action_tip_en || p.action_tip_ar || '');
        const popupHtml = `
          <div style="font-size:0.84rem;min-width:220px;padding:6px;color:#072418;direction:${isAr ? 'rtl' : 'ltr'};text-align:${isAr ? 'right' : 'left'};">
            <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #e0e0e0;padding-bottom:5px;margin-bottom:6px;">
              <strong style="color:${p.drought_color};font-size:0.92rem;">${levelLabel}</strong>
              <span style="font-size:0.72rem;background:#f0f0f0;padding:2px 6px;border-radius:4px;font-weight:600;">${isAr ? 'بكسل 10م × 10م' : '10m × 10m Pixel'}</span>
            </div>
            <div style="margin-bottom:3px;"><strong>${this.t('drought_risk', 'نسبة الجفاف')}:</strong> ${p.drought_percentage}%</div>
            <div style="margin-bottom:3px;"><strong>${this.t('ndvi_label', 'مؤشر الخضار (NDVI)')}:</strong> ${p.ndvi != null ? p.ndvi : '—'}</div>
            <div style="margin-bottom:3px;"><strong>${this.t('soil_moisture', 'رطوبة التربة')}:</strong> ${p.soil_moisture_pct}%</div>
            <div style="margin-bottom:3px;"><strong>${this.t('temperature', 'درجة الحرارة')}:</strong> ${p.surface_temp_c} °C / ${p.air_temp_c} °C</div>
            ${tipLabel ? `<div style="margin-top:6px;padding:6px 8px;background:rgba(25,195,125,0.12);border-radius:6px;font-size:0.78rem;line-height:1.4;">
              • <strong>${this.t('nav_advisory', 'توجيه الري')}:</strong> ${tipLabel}
            </div>` : ''}
          </div>
        `;
        rect.bindPopup(popupHtml);
        this.pixelGridGroup.addLayer(rect);
      });

      if (!this.map.hasLayer(this.pixelGridGroup)) {
        this.pixelGridGroup.addTo(this.map);
      }
      this.pixelGridGroup.bringToFront();

      const ndviEl = document.getElementById('float-tele-ndvi');
      const vciEl = document.getElementById('float-tele-vci');
      const moistEl = document.getElementById('float-tele-moisture');
      const tempEl = document.getElementById('float-tele-temp');
      if (ndviEl && ndviCnt) ndviEl.textContent = (ndviSum / ndviCnt).toFixed(2);
      if (vciEl && vciCnt) vciEl.textContent = Math.round(vciSum / vciCnt) + '%';
      if (moistEl && moistCnt) moistEl.textContent = Math.round(moistSum / moistCnt) + '%';
      if (tempEl && tempCnt) tempEl.textContent = (tempSum / tempCnt).toFixed(1) + ' °C';
    }

    async fetchAndRenderPixelGrid(farmId, boundaryGeojson, coords) {
      try {
        const payload = {
          farm_id: farmId,
          boundary_geojson: boundaryGeojson,
          lat: coords ? coords.lat : null,
          lon: coords ? coords.lon : null
        };
        const res = await API.post('/api/satellite/pixel-grid', payload);
        if (res && res.pixels) {
          this.renderPixelGrid(res.pixels);
        }
      } catch (e) {
        console.warn('Could not load 10m pixel grid:', e);
      }
    }

    loadPolygon(coordsOrGeojson, isLocked = false, farmId = null) {
      this.clearDrawing();
      this.isLocked = Boolean(isLocked);
      this.activeFarmId = farmId;
      let coords = [];
      if (typeof coordsOrGeojson === 'string') {
        try {
          const parsed = JSON.parse(coordsOrGeojson);
          if (parsed.type === 'Polygon' && parsed.coordinates && parsed.coordinates[0]) {
            coords = parsed.coordinates[0].map(pt => [pt[1], pt[0]]);
            if (coords.length > 3 && coords[0][0] === coords[coords.length-1][0] && coords[0][1] === coords[coords.length-1][1]) {
              coords.pop();
            }
          }
        } catch (e) {
          console.warn('Could not parse GeoJSON boundary:', e);
        }
      } else if (Array.isArray(coordsOrGeojson)) {
        coords = coordsOrGeojson;
      }

      if (coords && coords.length >= 3) {
        const ordered = orderVerticesCounterClockwise(coords);
        ordered.forEach(pt => this.addCorner(pt[0], pt[1]));
        const centroid = computeCentroid(ordered);
        if (this.drawnPolygon && this.map) {
          this.map.fitBounds(this.drawnPolygon.getBounds(), { padding: [44, 44], maxZoom: 17, animate: true });
        } else {
          this.map.flyTo(centroid, 16, { duration: 1.2 });
        }
        // Automatically fetch and render 10m x 10m drought pixel grid
        const geoArg = typeof coordsOrGeojson === 'string'
          ? coordsOrGeojson
          : JSON.stringify({ type: 'Polygon', coordinates: [[...ordered.map(c => [c[1], c[0]]), [ordered[0][1], ordered[0][0]]]] });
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
      this.updateHUD();
    }

    /**
     * Renders a collection of registered farms with interactive popups and select triggers.
     */
    renderFarms(farms, selectedFarmId = null) {
      this.farmLayers.forEach(layer => this.map.removeLayer(layer));
      this.farmLayers.clear();

      if (!farms || !farms.length) return;

      const bounds = [];

      farms.forEach(farm => {
        const lat = parseFloat(farm.center_lat || farm.lat);
        const lon = parseFloat(farm.center_lon || farm.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        bounds.push([lat, lon]);

        let farmLayer = null;
        let coords = [];

        if (farm.boundary_geojson) {
          try {
            const geo = JSON.parse(farm.boundary_geojson);
            if (geo.coordinates && geo.coordinates[0]) {
              coords = geo.coordinates[0].map(pt => [pt[1], pt[0]]);
            }
          } catch (_) {}
        }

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
        this.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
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
      if (this.map) {
        this.map.flyTo(latlng, zoom, Object.assign({ duration: 1.2 }, options));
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
      const toggleBtn = document.getElementById('btn-toggle-map-cards');
      if (toggleBtn) toggleBtn.remove();
      const cardsWrap = document.getElementById('je-map-floating-cards');
      if (cardsWrap) cardsWrap.remove();
      const modal = document.getElementById('je-boundary-confirm-modal');
      if (modal) modal.remove();

      this.mountTopCoordJumpBar();
      this.mountBottomControlStrip();
      this.mountFloatingInfoCards();
      this.updateHUD();
    }
  }

  window.JordanEyeMap = JordanEyeMap;
})(window);
