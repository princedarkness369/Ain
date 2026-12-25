/**
 * Jordan's Eye (عين الأردن) - Live Camera & Plant Disease Scanner
 * Real-time navigator.mediaDevices.getUserMedia camera capture, adaptive constraints,
 * explicit permission/context guards, mandatory upload fallback, and 2-line farmer results.
 * WCAG 2.1 AA compliant, zero emojis, clean SVG icons.
 */
(function (window) {
  'use strict';

  const SVG_ICONS = {
    leaf: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>',
    camera: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>',
    upload: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    switchCam: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>',
    stop: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
    alert: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    check: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
  };

  function escHtml(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function truncateWords(text, maxWords = 18) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const words = clean.split(' ');
    if (words.length <= maxWords) return clean;
    return words.slice(0, maxWords).join(' ') + '…';
  }

  async function compressLeafImage(file, maxDim = 1024, quality = 0.85) {
    if (!file || typeof document === 'undefined') return file;
    // Skip tiny JPEGs already under 160 KB
    if (file.type === 'image/jpeg' && file.size > 0 && file.size <= 160 * 1024) {
      return file;
    }
    let objUrl = null;
    try {
      objUrl = URL.createObjectURL(file);
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objUrl;
      });
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (!w || !h) return file;
      const scale = Math.max(w, h) > maxDim ? (maxDim / Math.max(w, h)) : 1;
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob || blob.size === 0) return file;
      if (blob.size >= file.size && scale === 1) return file;
      const baseName = (file.name || 'leaf').replace(/\.[^.]+$/, '');
      return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
    } catch (_) {
      return file;
    } finally {
      if (objUrl) {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
      }
    }
  }

  class CameraScanner {
    constructor(container, options = {}) {
      this.container = typeof container === 'string' ? document.getElementById(container) : container;
      this.options = Object.assign({
        farmId: null,
        userId: null,
        onDiagnoseComplete: null
      }, options);

      this.stream = null;
      this.facingMode = 'environment'; // 'environment' or 'user'
      this.activeBlobUrl = null;
      this.activeFile = null;

      this._onPageHide = () => this.stopCamera();
      this._onFarmChanged = () => this.updateFarmBanner();
      window.addEventListener('pagehide', this._onPageHide);
      window.addEventListener('je:farm-changed', this._onFarmChanged);
      document.addEventListener('farmchange', this._onFarmChanged);

      this.render();
    }

    t(key, fallback) {
      if (window.I18N && window.I18N.t) {
        const val = window.I18N.t(key);
        if (val && val !== key) return val;
      }
      return fallback;
    }

    isAr() {
      return !window.I18N || window.I18N.lang === 'ar';
    }

    getFarmContextPayload() {
      const central = (window.UI && typeof window.UI.getActiveFarm === 'function') ? window.UI.getActiveFarm() : null;
      const optFarm = (typeof this.options.getActiveFarm === 'function') ? this.options.getActiveFarm() : null;
      const farm = central || optFarm || null;

      const farmId = (farm && farm.farm_id) ? farm.farm_id : this.options.farmId;
      const farmName = farm && farm.farm_name ? farm.farm_name : null;
      const cropType = farm && farm.crop_type ? farm.crop_type : null;

      let sm = farm && (farm.soil_moisture_pct != null ? farm.soil_moisture_pct : farm.soil_moisture);
      let tempC = farm && (farm.temperature_c != null ? farm.temperature_c : farm.temperature);
      let humPct = farm && (farm.humidity_pct != null ? farm.humidity_pct : farm.humidity);

      const v = window._lastDroughtVerdict;
      if (v && (!farmId || !v.farm_id || String(v.farm_id) === String(farmId))) {
        const fv = v.forecasted_variables || {};
        const wc = v.weather_context || {};
        if (sm == null && fv.Soil_Moisture != null) sm = Number(fv.Soil_Moisture);
        if (tempC == null && fv.Temperature != null) tempC = Number(fv.Temperature);
        if (humPct == null && wc.humidity_pct != null) humPct = Number(wc.humidity_pct);
      }

      if (sm != null && Number.isFinite(Number(sm))) {
        sm = Number(sm) <= 1 ? Math.round(Number(sm) * 1000) / 10 : Math.round(Number(sm) * 10) / 10;
      } else {
        sm = null;
      }
      tempC = (tempC != null && Number.isFinite(Number(tempC))) ? Math.round(Number(tempC) * 10) / 10 : null;
      humPct = (humPct != null && Number.isFinite(Number(humPct))) ? Math.round(Number(humPct) * 10) / 10 : null;

      return {
        farm_id: farmId || null,
        farm_name: farmName,
        crop_type: cropType,
        soil_moisture_pct: sm,
        temperature_c: tempC,
        humidity_pct: humPct
      };
    }

    updateFarmBanner() {
      if (!this.farmBannerEl) return;
      const isAr = this.isAr();
      const ctx = this.getFarmContextPayload();
      if (!ctx.farm_id && !ctx.farm_name) {
        this.farmBannerEl.innerHTML = `
          <span style="font-size:0.95rem;color:var(--text-secondary);">
            ${escHtml(isAr ? 'لم يتم تحديد مزرعة نشطة بعد — اختر مزرعة لربط التشخيص بالمحصول والمناخ وحفظه في التقارير.' : 'No active farm selected — select a farm to bind crop, microclimate, and save reports.')}
          </span>
        `;
        return;
      }
      const cropLbl = (window.UI && window.UI.formatEnum && ctx.crop_type) ? window.UI.formatEnum(ctx.crop_type) : (ctx.crop_type || (isAr ? 'غير محدد' : 'Unspecified'));
      const nameLbl = ctx.farm_name || ctx.farm_id;
      const telePills = [];
      if (ctx.soil_moisture_pct != null) telePills.push(`<span class="mono-badge" dir="ltr">${escHtml(isAr ? 'رطوبة التربة:' : 'Soil:')} ${ctx.soil_moisture_pct}%</span>`);
      if (ctx.temperature_c != null) telePills.push(`<span class="mono-badge" dir="ltr">${escHtml(isAr ? 'الحرارة:' : 'Temp:')} ${ctx.temperature_c} C</span>`);
      if (ctx.humidity_pct != null) telePills.push(`<span class="mono-badge" dir="ltr">${escHtml(isAr ? 'الرطوبة:' : 'RH:')} ${ctx.humidity_pct}%</span>`);

      this.farmBannerEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <strong style="font-size:0.95rem;color:var(--brand-emerald);">
            ${escHtml(isAr ? `المزرعة المحددة: ${nameLbl} — المحصول المسجل: ${cropLbl}` : `Active Farm: ${nameLbl} — Registered Crop: ${cropLbl}`)}
          </strong>
          ${telePills.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">${telePills.join('')}</div>` : ''}
        </div>
      `;
    }

    render() {
      if (!this.container) return;
      this.stopCameraTrackOnly();
      this.container.innerHTML = '';
      this.container.className = 'scanner-module-root';

      const isAr = this.isAr();

      const wrapper = document.createElement('article');
      wrapper.className = 'scanner-card card-craft';
      wrapper.setAttribute('aria-label', this.t('leaf_scanner_title', 'مختبر تشخيص أوراق النبات'));

      // Header
      const header = document.createElement('header');
      header.className = 'card-craft-header';
      header.innerHTML = `
        <h3 style="margin:0;display:flex;align-items:center;gap:10px;font-size:1.15rem;line-height:1.4;color:var(--text-primary);">
          <span style="color:var(--brand-emerald);display:inline-flex;">${SVG_ICONS.leaf}</span>
          <span>${escHtml(this.t('leaf_scanner_title', 'مختبر تشخيص أوراق النبات'))}</span>
        </h3>
        <span class="mono-badge emerald">${escHtml(this.t('ai_vision_ready', 'AI VISION'))}</span>
      `;

      // Active Farm Context Banner
      const farmBanner = document.createElement('div');
      farmBanner.className = 'je-active-farm-scanner-banner';
      farmBanner.style.cssText = 'margin:10px 0;padding:10px 14px;border-radius:var(--radius-md);border:1px solid var(--brand-emerald);background:rgba(16,185,129,0.08);';
      this.farmBannerEl = farmBanner;
      this.updateFarmBanner();

      // Concise 1-line guidance
      const refBanner = document.createElement('div');
      refBanner.className = 'je-action-banner';
      refBanner.innerHTML = `
        <p style="margin:0;font-size:1rem;line-height:1.6;color:var(--text-secondary);">
          ${escHtml(this.t('leaf_ref_desc', 'وجه الكاميرا إلى الورقة المصابة أو ارفع صورة واضحة للتشخيص الفوري.'))}
        </p>
      `;

      // Optional Leaf / Plant Species Selector
      const speciesRow = document.createElement('div');
      speciesRow.className = 'je-species-row';
      speciesRow.innerHTML = `
        <label for="scanner-species-select" style="font-size:1rem;font-weight:600;color:var(--text-primary);white-space:nowrap;margin:0;">${escHtml(this.t('leaf_species_select_lbl', 'نوع النبات:'))}</label>
        <select id="scanner-species-select" style="flex:1;min-width:190px;min-height:44px;font-size:1rem;">
          <option value="auto" selected>${escHtml(this.t('species_auto', 'تلقائي (اكتشاف ذكي)'))}</option>
          <option value="citrus_lemon">${escHtml(this.t('species_citrus', 'ليمون وحمضيات'))}</option>
          <option value="olive">${escHtml(this.t('species_olive', 'زيتون'))}</option>
          <option value="tomato">${escHtml(this.t('species_tomato', 'بندورة (طماطم)'))}</option>
          <option value="potato">${escHtml(this.t('species_potato', 'بطاطا'))}</option>
          <option value="pepper">${escHtml(this.t('species_pepper', 'فلفل حلو'))}</option>
          <option value="grape">${escHtml(this.t('species_grape', 'عنب'))}</option>
          <option value="peach">${escHtml(this.t('species_peach', 'دراق'))}</option>
          <option value="cucumber">${escHtml(this.t('species_cucumber', 'خيار / قرعيات'))}</option>
        </select>
      `;
      this.speciesSelectEl = speciesRow.querySelector('#scanner-species-select');

      // Mode Switcher Tabs
      const tabNav = document.createElement('div');
      tabNav.className = 'scanner-mode-tabs';
      tabNav.setAttribute('role', 'tablist');
      tabNav.style.cssText = 'display:flex;gap:8px;margin:12px 0;border-bottom:1px solid var(--border-hairline);padding-bottom:10px;';
      tabNav.innerHTML = `
        <button type="button" role="tab" aria-selected="true" class="tab-btn active" id="tab-cam-btn" style="flex:1;min-height:44px;padding:10px 14px;border-radius:var(--radius-md);border:1px solid var(--brand-emerald);background:var(--brand-tint);color:var(--brand-emerald);font-weight:700;font-size:1rem;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;">
           ${SVG_ICONS.camera}
           <span>${escHtml(this.t('mode_live_camera', 'الكاميرا المباشرة'))}</span>
        </button>
        <button type="button" role="tab" aria-selected="false" class="tab-btn" id="tab-file-btn" style="flex:1;min-height:44px;padding:10px 14px;border-radius:var(--radius-md);border:1px solid var(--border-hairline);background:var(--bg-surface);color:var(--text-primary);font-weight:600;font-size:1rem;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;">
           ${SVG_ICONS.upload}
           <span>${escHtml(this.t('mode_upload_file', 'رفع صورة من الجهاز'))}</span>
        </button>
      `;

      // Section A: Live Camera Box
      const cameraBox = document.createElement('div');
      cameraBox.id = 'scanner-camera-box';
      cameraBox.style.cssText = 'display:flex;flex-direction:column;gap:12px;';

      // Inline Alert Box (for insecure context, permission denied, hardware errors)
      const cameraAlert = document.createElement('div');
      cameraAlert.id = 'scanner-camera-alert';
      cameraAlert.setAttribute('role', 'alert');
      cameraAlert.setAttribute('aria-live', 'assertive');
      cameraAlert.style.display = 'none';

      const viewfinderContainer = document.createElement('div');
      viewfinderContainer.className = 'viewfinder-box';
      viewfinderContainer.style.cssText = 'position:relative;width:100%;height:320px;background:#06130D;border-radius:var(--radius-md);border:1px solid var(--border-hairline);overflow:hidden;display:flex;align-items:center;justify-content:center;';

      const videoEl = document.createElement('video');
      videoEl.id = 'scanner-video';
      videoEl.autoplay = true;
      videoEl.playsInline = true;
      videoEl.muted = true;
      videoEl.setAttribute('autoplay', '');
      videoEl.setAttribute('playsinline', '');
      videoEl.setAttribute('webkit-playsinline', '');
      videoEl.setAttribute('muted', '');
      videoEl.style.cssText = 'width:100%;height:100%;object-fit:cover;display:none;';

      const placeholderOverlay = document.createElement('div');
      placeholderOverlay.id = 'scanner-placeholder';
      placeholderOverlay.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:10px;color:#E2F1E9;font-size:1rem;line-height:1.6;padding:20px;text-align:center;';
      placeholderOverlay.innerHTML = `
        <span style="color:#19C37D;display:inline-flex;">${SVG_ICONS.camera}</span>
        <span>${escHtml(this.t('camera_idle_prompt', 'اضغط "تشغيل الكاميرا" أو استخدم "رفع صورة الورقة"'))}</span>
      `;

      const canvasEl = document.createElement('canvas');
      canvasEl.id = 'scanner-canvas';
      canvasEl.style.display = 'none';

      const scanLaser = document.createElement('div');
      scanLaser.className = 'scanner-laser-line';
      scanLaser.setAttribute('aria-hidden', 'true');

      viewfinderContainer.append(videoEl, placeholderOverlay, scanLaser, canvasEl);

      // Camera Action Controls + ALWAYS-VISIBLE Mandatory Fallback Upload beside camera toggle
      const cameraControls = document.createElement('div');
      cameraControls.className = 'camera-controls-row';
      cameraControls.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;align-items:stretch;';

      const startCamBtn = document.createElement('button');
      startCamBtn.type = 'button';
      startCamBtn.id = 'scanner-start-btn';
      startCamBtn.className = 'primary';
      startCamBtn.style.cssText = 'flex:1 1 200px;min-height:46px;font-size:1rem;font-weight:700;gap:8px;';
      startCamBtn.innerHTML = `${SVG_ICONS.camera}<span>${escHtml(this.t('start_camera_btn', 'تشغيل الكاميرا'))}</span>`;

      const switchCamBtn = document.createElement('button');
      switchCamBtn.type = 'button';
      switchCamBtn.id = 'scanner-switch-btn';
      switchCamBtn.className = 'ghost';
      switchCamBtn.style.cssText = 'display:none;min-height:46px;padding:10px 14px;font-size:1rem;font-weight:600;gap:6px;';
      switchCamBtn.innerHTML = `${SVG_ICONS.switchCam}<span>${escHtml(this.t('switch_camera_btn', 'تبديل الكاميرا'))}</span>`;

      const captureBtn = document.createElement('button');
      captureBtn.type = 'button';
      captureBtn.id = 'scanner-capture-btn';
      captureBtn.className = 'primary';
      captureBtn.style.cssText = 'display:none;flex:1.4 1 220px;min-height:46px;background:var(--brand-emerald);color:var(--on-brand);font-weight:700;font-size:1rem;gap:8px;';
      captureBtn.innerHTML = `${SVG_ICONS.check}<span>${escHtml(this.t('capture_diagnose_btn', 'التقاط وتحليل الورقة'))}</span>`;

      const stopCamBtn = document.createElement('button');
      stopCamBtn.type = 'button';
      stopCamBtn.id = 'scanner-stop-btn';
      stopCamBtn.className = 'ghost';
      stopCamBtn.style.cssText = 'display:none;min-height:46px;padding:10px 14px;font-size:1rem;font-weight:600;gap:6px;';
      stopCamBtn.innerHTML = `${SVG_ICONS.stop}<span>${escHtml(this.t('stop_camera_btn', 'إغلاق'))}</span>`;

      // Mandatory Fallback Upload Button directly beside live camera toggle
      const quickUploadInput = document.createElement('input');
      quickUploadInput.type = 'file';
      quickUploadInput.id = 'scanner-quick-upload-input';
      quickUploadInput.accept = 'image/*';
      quickUploadInput.setAttribute('capture', 'environment');
      quickUploadInput.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none;';

      const quickUploadLabel = document.createElement('label');
      quickUploadLabel.htmlFor = 'scanner-quick-upload-input';
      quickUploadLabel.className = 'btn ghost';
      quickUploadLabel.setAttribute('role', 'button');
      quickUploadLabel.setAttribute('tabindex', '0');
      quickUploadLabel.style.cssText = 'flex:1 1 200px;min-height:46px;margin:0;font-size:1rem;font-weight:700;gap:8px;border:1px solid var(--brand-emerald);color:var(--brand-emerald);background:var(--bg-surface);cursor:pointer;';
      quickUploadLabel.innerHTML = `${SVG_ICONS.upload}<span>${escHtml(isAr ? 'رفع صورة الورقة' : 'Upload Leaf Photo')}</span>`;
      quickUploadLabel.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          quickUploadInput.click();
        }
      });

      cameraControls.append(startCamBtn, switchCamBtn, captureBtn, stopCamBtn, quickUploadLabel, quickUploadInput);
      cameraBox.append(cameraAlert, viewfinderContainer, cameraControls);

      // Section B: File Drop Box (Tab 2)
      const fileBox = document.createElement('div');
      fileBox.id = 'scanner-file-box';
      fileBox.style.cssText = 'display:none;flex-direction:column;gap:12px;';

      const fileDropArea = document.createElement('div');
      fileDropArea.setAttribute('role', 'button');
      fileDropArea.setAttribute('tabindex', '0');
      fileDropArea.style.cssText = 'border:2px dashed var(--border-subtle);border-radius:var(--radius-md);padding:28px 16px;text-align:center;cursor:pointer;background:var(--bg-surface-subtle);transition:border-color 0.2s;';
      fileDropArea.innerHTML = `
        <span style="display:inline-flex;color:var(--brand-emerald);margin-bottom:8px;">${SVG_ICONS.upload}</span>
        <p style="margin:0 0 6px 0;font-weight:700;font-size:1rem;line-height:1.6;">${escHtml(this.t('drop_photo_title', 'اسحب صورة الورقة إلى هنا أو انقر للاختيار'))}</p>
        <span style="font-size:0.875rem;color:var(--text-secondary);">JPEG, PNG, WebP (Max 15MB)</span>
      `;
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.setAttribute('capture', 'environment');
      fileInput.style.display = 'none';

      fileDropArea.onclick = () => fileInput.click();
      fileDropArea.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });
      fileDropArea.append(fileInput);

      const fileDiagnoseBtn = document.createElement('button');
      fileDiagnoseBtn.type = 'button';
      fileDiagnoseBtn.className = 'primary';
      fileDiagnoseBtn.disabled = true;
      fileDiagnoseBtn.style.cssText = 'width:100%;min-height:46px;opacity:0.6;font-size:1rem;font-weight:700;';
      fileDiagnoseBtn.innerHTML = `<span>${escHtml(this.t('diagnose_uploaded_btn', 'تحليل الصورة المرفوعة'))}</span>`;

      fileBox.append(fileDropArea, fileDiagnoseBtn);

      // Section C: Diagnostics Result Container
      const resultContainer = document.createElement('section');
      resultContainer.id = 'scanner-result-container';
      resultContainer.setAttribute('aria-live', 'polite');
      resultContainer.style.cssText = 'margin-top:16px;';

      wrapper.append(header, farmBanner, refBanner, speciesRow, tabNav, cameraBox, fileBox, resultContainer);
      this.container.appendChild(wrapper);

      // Store refs
      this.videoEl = videoEl;
      this.placeholderOverlay = placeholderOverlay;
      this.cameraAlert = cameraAlert;
      this.startCamBtn = startCamBtn;
      this.switchCamBtn = switchCamBtn;
      this.captureBtn = captureBtn;
      this.stopCamBtn = stopCamBtn;

      // Tab switching handlers
      const tabCamBtn = tabNav.querySelector('#tab-cam-btn');
      const tabFileBtn = tabNav.querySelector('#tab-file-btn');

      tabCamBtn.onclick = () => {
        tabCamBtn.setAttribute('aria-selected', 'true');
        tabFileBtn.setAttribute('aria-selected', 'false');
        tabCamBtn.style.borderColor = 'var(--brand-emerald)';
        tabCamBtn.style.background = 'var(--brand-tint)';
        tabCamBtn.style.color = 'var(--brand-emerald)';
        tabFileBtn.style.borderColor = 'var(--border-hairline)';
        tabFileBtn.style.background = 'var(--bg-surface)';
        tabFileBtn.style.color = 'var(--text-primary)';
        cameraBox.style.display = 'flex';
        fileBox.style.display = 'none';
      };

      tabFileBtn.onclick = () => {
        this.stopCamera();
        tabFileBtn.setAttribute('aria-selected', 'true');
        tabCamBtn.setAttribute('aria-selected', 'false');
        tabFileBtn.style.borderColor = 'var(--brand-emerald)';
        tabFileBtn.style.background = 'var(--brand-tint)';
        tabFileBtn.style.color = 'var(--brand-emerald)';
        tabCamBtn.style.borderColor = 'var(--border-hairline)';
        tabCamBtn.style.background = 'var(--bg-surface)';
        tabCamBtn.style.color = 'var(--text-primary)';
        cameraBox.style.display = 'none';
        fileBox.style.display = 'flex';
      };

      // Camera lifecycle handlers
      startCamBtn.onclick = async () => {
        await this.startCamera();
      };

      switchCamBtn.onclick = async () => {
        this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
        await this.startCamera();
      };

      stopCamBtn.onclick = () => {
        this.stopCamera();
      };

      captureBtn.onclick = async () => {
        await this.captureAndDiagnose(videoEl, canvasEl, captureBtn, resultContainer);
      };

      // Quick Upload handler (always visible beside camera toggle)
      quickUploadInput.onchange = async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        this.activeFile = f;
        this.stopCamera();
        await this.sendDiagnoseRequest(f, resultContainer);
        quickUploadInput.value = '';
      };

      // File upload tab handlers
      fileInput.onchange = (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) {
          this.activeFile = f;
          fileDropArea.querySelector('p').textContent = `${f.name} (${Math.round(f.size / 1024)} KB)`;
          fileDiagnoseBtn.disabled = false;
          fileDiagnoseBtn.style.opacity = '1';
        }
      };

      ['dragenter', 'dragover'].forEach(ev => {
        fileDropArea.addEventListener(ev, e => {
          e.preventDefault();
          fileDropArea.style.borderColor = 'var(--brand-emerald)';
        });
      });
      ['dragleave', 'drop'].forEach(ev => {
        fileDropArea.addEventListener(ev, e => {
          e.preventDefault();
          fileDropArea.style.borderColor = 'var(--border-subtle)';
        });
      });
      fileDropArea.addEventListener('drop', e => {
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) {
          this.activeFile = f;
          fileDropArea.querySelector('p').textContent = `${f.name} (${Math.round(f.size / 1024)} KB)`;
          fileDiagnoseBtn.disabled = false;
          fileDiagnoseBtn.style.opacity = '1';
        }
      });

      fileDiagnoseBtn.onclick = async () => {
        if (!this.activeFile) return;
        fileDiagnoseBtn.disabled = true;
        await this.sendDiagnoseRequest(this.activeFile, resultContainer);
        fileDiagnoseBtn.disabled = false;
      };
    }

    showCameraAlert(arMsg, enMsg) {
      if (!this.cameraAlert) return;
      const msg = this.isAr() ? arMsg : enMsg;
      this.cameraAlert.style.display = 'flex';
      this.cameraAlert.className = 'je-camera-alert';
      this.cameraAlert.innerHTML = `
        <span style="flex-shrink:0;display:inline-flex;color:var(--brand-emerald);">${SVG_ICONS.alert}</span>
        <span style="font-size:1rem;line-height:1.6;color:var(--text-primary);">${escHtml(msg)}</span>
      `;
    }

    clearCameraAlert() {
      if (!this.cameraAlert) return;
      this.cameraAlert.style.display = 'none';
      this.cameraAlert.innerHTML = '';
    }

    async startCamera() {
      this.clearCameraAlert();
      this.stopCameraTrackOnly();

      const videoEl = this.videoEl || document.getElementById('scanner-video');
      const placeholderEl = this.placeholderOverlay || document.getElementById('scanner-placeholder');

      // 1. Secure Context Guard (HTTPS or localhost)
      if (!window.isSecureContext) {
        this.showCameraAlert(
          'يتطلب تشغيل الكاميرا المباشرة اتصالاً آمناً (HTTPS أو localhost). استخدم زر "رفع صورة الورقة" المجاور للمتابعة.',
          'Live camera requires a secure context (HTTPS or localhost). Use the "Upload Leaf Photo" button beside it.'
        );
        return;
      }

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        this.showCameraAlert(
          'المتصفح الحالي لا يدعم تشغيل الكاميرا المباشرة. استخدم زر "رفع صورة الورقة" المجاور.',
          'This browser does not support live camera access. Use the "Upload Leaf Photo" button beside it.'
        );
        return;
      }

      try {
        // Ensure attributes are set BEFORE attaching srcObject
        videoEl.autoplay = true;
        videoEl.playsInline = true;
        videoEl.muted = true;
        videoEl.setAttribute('autoplay', '');
        videoEl.setAttribute('playsinline', '');
        videoEl.setAttribute('webkit-playsinline', '');
        videoEl.setAttribute('muted', '');

        const adaptiveConstraints = {
          video: {
            facingMode: { ideal: this.facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        };

        let stream = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia(adaptiveConstraints);
        } catch (constraintErr) {
          // Automatic fallback for desktop/laptop webcams (Windows 10/11) when facingMode/resolution fails
          if (
            constraintErr.name === 'OverconstrainedError' ||
            constraintErr.name === 'ConstraintNotSatisfiedError' ||
            constraintErr.name === 'NotFoundError'
          ) {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          } else {
            throw constraintErr;
          }
        }

        this.stream = stream;
        videoEl.srcObject = this.stream;
        videoEl.style.display = 'block';
        if (placeholderEl) placeholderEl.style.display = 'none';

        // Wait for metadata if needed, then explicitly call play()
        if (videoEl.readyState < 1) {
          await new Promise((resolve) => {
            const onMeta = () => {
              videoEl.removeEventListener('loadedmetadata', onMeta);
              resolve();
            };
            videoEl.addEventListener('loadedmetadata', onMeta);
            setTimeout(resolve, 1500);
          });
        }
        await videoEl.play();

        if (this.startCamBtn) this.startCamBtn.style.display = 'none';
        if (this.switchCamBtn) this.switchCamBtn.style.display = 'inline-flex';
        if (this.captureBtn) this.captureBtn.style.display = 'inline-flex';
        if (this.stopCamBtn) this.stopCamBtn.style.display = 'inline-flex';
      } catch (err) {
        this.stopCameraTrackOnly();
        console.warn('Camera access error:', err);

        const name = err && err.name ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          this.showCameraAlert(
            'تم رفض إذن الكاميرا. فعّل الإذن من شريط العنوان أو استخدم زر "رفع صورة الورقة" المجاور.',
            'Camera permission denied. Allow camera access in your browser or use "Upload Leaf Photo".'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          this.showCameraAlert(
            'لا توجد كاميرا متصلة بهذا الجهاز. استخدم زر "رفع صورة الورقة" المجاور.',
            'No camera device found on this device. Use "Upload Leaf Photo" beside it.'
          );
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          this.showCameraAlert(
            'الكاميرا مستخدمة من تطبيق آخر. أغلقه وأعد المحاولة، أو استخدم زر "رفع صورة الورقة".',
            'Camera is in use by another app. Close it and retry, or use "Upload Leaf Photo".'
          );
        } else {
          this.showCameraAlert(
            'تعذّر تشغيل الكاميرا مباشرة. استخدم زر "رفع صورة الورقة" المجاور للمتابعة.',
            'Could not start live camera. Use the "Upload Leaf Photo" button beside it.'
          );
        }
      }
    }

    stopCameraTrackOnly() {
      if (this.stream) {
        try {
          this.stream.getTracks().forEach(track => track.stop());
        } catch (_) {}
        this.stream = null;
      }
      const v = this.videoEl || document.getElementById('scanner-video');
      if (v && v.srcObject) {
        v.srcObject = null;
      }
    }

    stopCamera() {
      this.stopCameraTrackOnly();
      const v = this.videoEl || document.getElementById('scanner-video');
      const p = this.placeholderOverlay || document.getElementById('scanner-placeholder');
      if (v) {
        v.srcObject = null;
        v.style.display = 'none';
      }
      if (p) p.style.display = 'flex';
      if (this.startCamBtn) this.startCamBtn.style.display = 'inline-flex';
      if (this.switchCamBtn) this.switchCamBtn.style.display = 'none';
      if (this.captureBtn) this.captureBtn.style.display = 'none';
      if (this.stopCamBtn) this.stopCamBtn.style.display = 'none';
    }

    async captureAndDiagnose(videoEl, canvasEl, captureBtn, resultContainer) {
      if (!this.stream || !videoEl) return;
      captureBtn.disabled = true;
      const originalHtml = captureBtn.innerHTML;
      captureBtn.innerHTML = `<span>${escHtml(this.isAr() ? 'جاري تحليل الورقة...' : this.t('analyzing_leaf', 'Analyzing leaf...'))}</span>`;

      try {
        const rawW = videoEl.videoWidth || 640;
        const rawH = videoEl.videoHeight || 480;
        const scale = Math.max(rawW, rawH) > 1024 ? (1024 / Math.max(rawW, rawH)) : 1;
        const width = Math.max(1, Math.round(rawW * scale));
        const height = Math.max(1, Math.round(rawH * scale));
        canvasEl.width = width;
        canvasEl.height = height;

        const ctx = canvasEl.getContext('2d');
        ctx.drawImage(videoEl, 0, 0, width, height);

        const blob = await new Promise((resolve) => {
          canvasEl.toBlob(resolve, 'image/jpeg', 0.85);
        });

        if (!blob) throw new Error('Could not create JPEG blob from video frame.');

        const file = new File([blob], `leaf_snap_${Date.now()}.jpg`, { type: 'image/jpeg' });
        await this.sendDiagnoseRequest(file, resultContainer);
      } catch (err) {
        console.error('Capture diagnosis error:', err);
        if (window.UI && window.UI.fail) window.UI.fail(err);
      } finally {
        captureBtn.disabled = false;
        captureBtn.innerHTML = originalHtml;
      }
    }

    async sendDiagnoseRequest(file, resultContainer) {
      if (!resultContainer) return;
      const isAr = this.isAr();
      const progressMsg = isAr
        ? 'جاري تحليل الورقة وتوليد خريطة الإصابة...'
        : 'Analyzing leaf and generating infection heatmap...';
      resultContainer.innerHTML = `
        <div class="card-craft" style="text-align:center;padding:24px;display:flex;flex-direction:column;align-items:center;gap:10px;" role="status">
          <svg class="je-s2-spinner" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--brand-emerald)" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
          <p style="margin:0;font-size:1rem;line-height:1.6;color:var(--text-secondary);font-weight:600;">${escHtml(progressMsg)}</p>
        </div>
      `;

      try {
        const uploadFile = await compressLeafImage(file, 1024, 0.85);
        const ctx = this.getFarmContextPayload();
        const fd = new FormData();
        fd.append('file', uploadFile);
        if (ctx.farm_id) fd.append('farm_id', String(ctx.farm_id));
        if (ctx.farm_name) fd.append('farm_name', String(ctx.farm_name));
        if (ctx.crop_type) fd.append('crop_type', String(ctx.crop_type));
        if (ctx.soil_moisture_pct != null) fd.append('soil_moisture_pct', String(ctx.soil_moisture_pct));
        if (ctx.temperature_c != null) fd.append('temperature_c', String(ctx.temperature_c));
        if (ctx.humidity_pct != null) fd.append('humidity_pct', String(ctx.humidity_pct));
        if (this.options.userId) fd.append('user_id', String(this.options.userId));
        if (this.speciesSelectEl && this.speciesSelectEl.value && this.speciesSelectEl.value !== 'auto') {
          fd.append('leaf_species', this.speciesSelectEl.value);
        }

        const res = await window.API.upload(window.API.EP.diagnose, fd, { timeout: 120000 });

        if (this.activeBlobUrl) URL.revokeObjectURL(this.activeBlobUrl);
        this.activeBlobUrl = URL.createObjectURL(file);

        this.renderDiagnosticResult(res, this.activeBlobUrl, resultContainer);

        if (typeof this.options.onDiagnoseComplete === 'function') {
          this.options.onDiagnoseComplete(res);
        }
      } catch (err) {
        if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
          const timeoutTxt = isAr
            ? 'استغرق تحليل الورقة وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.'
            : 'Leaf analysis took longer than expected (120s timeout). Please try again.';
          resultContainer.innerHTML = `
            <div class="card-craft" role="alert" style="border:1px solid #f59e0b;background:rgba(245,158,11,0.08);padding:16px;">
              <strong style="color:#b45309;display:block;margin-bottom:4px;">${escHtml(isAr ? 'انتهى وقت التحليل' : 'Analysis Timeout')}</strong>
              <p style="margin:0;color:var(--text-primary);font-size:0.95rem;">${escHtml(timeoutTxt)}</p>
            </div>
          `;
          if (window.UI && window.UI.toast) window.UI.toast(timeoutTxt);
        } else {
          resultContainer.innerHTML = '';
          if (window.UI && window.UI.fail) window.UI.fail(err);
        }
      }
    }

    renderDiagnosticResult(data, originalBlobUrl, targetContainer) {
      const isArabic = this.isAr();

      // Handle Non-Leaf / Inconclusive Rejection gracefully
      if (data && (data.status === 'rejected_non_leaf' || data.status === 'inconclusive' || data.rejected)) {
        const isNonLeaf = data.status === 'rejected_non_leaf';
        const titleTxt = isNonLeaf
          ? (isArabic ? 'لم يتم التعرف على ورقة نبات صالحة' : 'Non-Leaf Image Rejected')
          : (isArabic ? 'نتيجة غير حاسمة — مطلوب صورة أوضح' : 'Inconclusive Diagnosis — Clearer Photo Needed');
        const msgTxt = isArabic
          ? (data.message_ar || 'الصورة المرفوعة لا تبدو كورقة نبات واضحة. يرجى التقاط أو رفع صورة قريبة ومضاءة جيداً لورقة نبات واحدة.')
          : (data.message_en || 'The uploaded image does not appear to be a clear plant leaf. Please upload a close-up, well-lit photo of a single plant leaf.');

        targetContainer.innerHTML = `
          <article class="card-craft" role="alert" style="border:1px solid #f59e0b;background:rgba(245,158,11,0.08);padding:18px;">
            <div style="display:flex;align-items:flex-start;gap:12px;">
              <span style="color:#f59e0b;flex-shrink:0;margin-top:2px;">${SVG_ICONS.alert}</span>
              <div style="flex:1;">
                <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
                  <strong style="font-size:1.05rem;color:var(--text-primary);">${escHtml(titleTxt)}</strong>
                  <span class="mono-badge" style="border-color:#f59e0b;color:#f59e0b;">${escHtml(data.status || 'rejected')}</span>
                </div>
                <p style="margin:0 0 10px 0;font-size:1rem;line-height:1.6;color:var(--text-secondary);">${escHtml(msgTxt)}</p>
                <div style="font-size:0.88rem;color:var(--text-secondary);">
                  ${escHtml(isArabic ? 'نصيحة التصوير: ضع ورقة واحدة في منتصف الإطار مع إضاءة نهارية واضحة وتجنب الخلفيات المزدحمة.' : 'Capture tip: Center a single leaf in good daylight and avoid cluttered backgrounds.')}
                </div>
              </div>
            </div>
          </article>
        `;
        return;
      }

      const speciesName = isArabic
        ? (data.leaf_species_ar || data.leaf_species_en || 'غير محدد')
        : (data.leaf_species_en || data.leaf_species_ar || 'Unidentified');

      const healthStatusAr = data.health_status_ar || data.diagnosis_ar || data.diagnosis || data.predicted_disease || '';
      const healthStatusEn = data.health_status_en || data.diagnosis_en || data.predicted_disease || '';
      const healthStatus = isArabic ? healthStatusAr : healthStatusEn;

      let conf = Number(data.confidence_pct || data.confidence_score || data.confidence || 0);
      if (conf <= 1) conf = Math.round(conf * 100);
      else conf = Math.round(conf);

      const symptoms = data.symptom_metrics || {};
      const farmCtx = data.farm_context_analysis || {};
      const visionVer = data.vision_verifier || {};
      const heatmapSrc = window.UI && window.UI.imgSrc
        ? window.UI.imgSrc(data.gradcam_heatmap_base64 || data.gradcam_image)
        : (data.gradcam_heatmap_base64 ? `data:image/png;base64,${data.gradcam_heatmap_base64}` : null);

      let treatmentSteps = data.treatment_steps || data.treatment || [];
      if (typeof treatmentSteps === 'string') treatmentSteps = treatmentSteps.split(/\r?\n/).filter(Boolean);

      const officialSources = Array.isArray(data.official_sources) ? data.official_sources : [];
      const ragExcerpts = Array.isArray(data.rag_excerpts) ? data.rag_excerpts : [];
      const recs = data.recommendations || {};
      const tables = data.tables || {};
      const diagRows = Array.isArray(tables.diagnosis_treatment) ? tables.diagnosis_treatment : [];
      const altRows = Array.isArray(tables.alternatives_fertilizers) ? tables.alternatives_fertilizers : [];
      const prevRows = Array.isArray(tables.prevention_irrigation) ? tables.prevention_irrigation : [];

      // Strict 2-Line Rule for Farmer Result
      const cat = data.category || '';
      const statusBadgeLabel = cat === 'Healthy'
        ? (isArabic ? 'حالة سليمة' : 'Healthy')
        : (cat === 'Needs_Review'
          ? (isArabic ? 'يحتاج مراجعة' : 'Needs Review')
          : (isArabic ? 'تدخل علاجي مطلوب' : 'Action Required'));

      const actionLine = isArabic
        ? truncateWords(data.action_summary_ar || (diagRows[0] && diagRows[0].detail) || treatmentSteps[1] || treatmentSteps[0] || 'راقب المحصول وتابع برنامج الري المعتاد.', 18)
        : truncateWords(data.action_summary_en || 'Follow the recommended field treatment and adjust morning irrigation.', 18);

      const reasonLine = isArabic
        ? truncateWords(data.reason_summary_ar || `${healthStatus} (نسبة التأكد ${conf}%).`, 18)
        : truncateWords(data.reason_summary_en || `${healthStatus} (${conf}% confidence).`, 18);

      const renderStructuredTable = (title, cols, rows) => {
        if (!rows || !rows.length) return '';
        return `
          <div style="margin-top:14px;">
            <h5 style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:1rem;">${escHtml(title)}</h5>
            <div class="table-wrap">
              <table class="je-structured-table">
                <thead>
                  <tr>${cols.map(c => `<th scope="col">${escHtml(c.label)}</th>`).join('')}</tr>
                </thead>
                <tbody>
                  ${rows.map(row => `<tr>${cols.map(c => `<td>${escHtml(row[c.key] || '—')}</td>`).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      };

      const cropMismatchMsg = isArabic ? farmCtx.crop_mismatch_ar : farmCtx.crop_mismatch_en;
      const abioticAlertMsg = isArabic ? farmCtx.abiotic_stress_alert_ar : farmCtx.abiotic_stress_alert_en;
      const climateLinkMsg = isArabic ? farmCtx.climate_link_ar : farmCtx.climate_link_en;
      const microTele = farmCtx.telemetry || {};

      targetContainer.innerHTML = `
        <article class="card-craft je-farmer-result-card" aria-label="${escHtml(isArabic ? 'نتيجة فحص الورقة' : 'Leaf Diagnosis Result')}">
          <!-- 1. التشخيص والحالة الصحية -->
          <div style="margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <h4 style="margin:0;color:var(--brand-emerald);font-size:1.05rem;">
              ${escHtml(isArabic ? '1. التشخيص والحالة الصحية' : '1. Diagnosis & Health Status')}
            </h4>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="mono-badge emerald">${escHtml(statusBadgeLabel)}</span>
              ${visionVer && visionVer.used ? `<span class="mono-badge" dir="ltr">Hybrid: CNN + ${escHtml(visionVer.model || 'qwen2-vl:7b')}</span>` : ''}
            </div>
          </div>

          <div class="je-kpi-strip">
            <div class="je-kpi-highlight">
              <span class="je-kpi-label">${escHtml(isArabic ? 'التشخيص (عربي / إنجليزي)' : 'Diagnosis (AR / EN)')}</span>
              <strong class="je-kpi-value-lg" style="font-size:1.05rem;">${escHtml(healthStatusAr)}</strong>
              <span style="display:block;font-size:0.84rem;color:var(--text-secondary);margin-top:2px;" dir="ltr">${escHtml(healthStatusEn)}</span>
            </div>
            <div class="je-kpi-highlight">
              <span class="je-kpi-label">${escHtml(isArabic ? 'نسبة التأكد' : 'Confidence')}</span>
              <strong class="je-kpi-value-lg" dir="ltr">${conf}%</strong>
            </div>
            <div class="je-kpi-highlight">
              <span class="je-kpi-label">${escHtml(isArabic ? 'النبات المكتشف' : 'Detected Species')}</span>
              <strong class="je-kpi-value-lg" style="font-size:1.05rem;">${escHtml(speciesName)}</strong>
            </div>
          </div>

          ${cropMismatchMsg ? `
          <div role="alert" style="margin:12px 0;padding:10px 14px;border-radius:var(--radius-md);border:1px solid #f59e0b;background:rgba(245,158,11,0.09);color:var(--text-primary);font-size:0.95rem;line-height:1.55;">
            <strong>${escHtml(isArabic ? 'تنبيه تطابق المحصول:' : 'Crop Match Advisory:')}</strong> ${escHtml(cropMismatchMsg.replace(/^تنبيه تطابق المحصول:\s*/, ''))}
          </div>
          ` : ''}

          <!-- 2. الربط بالظروف المناخية للمزرعة -->
          <div style="margin:14px 0;padding:12px 14px;border-radius:var(--radius-md);border:1px solid var(--border-hairline);background:var(--bg-surface-subtle);">
            <h4 style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:1rem;">
              ${escHtml(isArabic ? '2. الربط بالظروف المناخية للمزرعة' : '2. Farm Microclimate & Telemetry Link')}
            </h4>
            ${abioticAlertMsg ? `
            <div role="alert" style="margin-bottom:8px;padding:10px 12px;border-radius:var(--radius-md);border:1px solid #ef4444;background:rgba(239,68,68,0.09);color:var(--text-primary);font-size:0.95rem;line-height:1.55;">
              <strong>${escHtml(isArabic ? 'إجهاد عطش مائي (Abiotic Water Stress):' : 'Abiotic Water Stress:')}</strong> ${escHtml(abioticAlertMsg)}
            </div>
            ` : ''}
            <p style="margin:0 0 8px 0;font-size:0.96rem;line-height:1.6;color:var(--text-primary);">
              ${escHtml(climateLinkMsg || (isArabic ? 'يتم ربط التوصيات بقراءات الرطوبة والحرارة الحية للمزرعة.' : 'Recommendations are linked to live farm humidity and temperature telemetry.'))}
            </p>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${microTele.soil_moisture_pct != null ? `<span class="mono-badge" dir="ltr">${escHtml(isArabic ? 'رطوبة التربة:' : 'Soil Moisture:')} ${microTele.soil_moisture_pct}%</span>` : ''}
              ${microTele.temperature_c != null ? `<span class="mono-badge" dir="ltr">${escHtml(isArabic ? 'الحرارة:' : 'Temp:')} ${microTele.temperature_c} C</span>` : ''}
              ${microTele.humidity_pct != null ? `<span class="mono-badge" dir="ltr">${escHtml(isArabic ? 'الرطوبة النسبية:' : 'Humidity:')} ${microTele.humidity_pct}%</span>` : ''}
            </div>
          </div>

          <!-- 3. خطة العلاج والوقاية العملية -->
          <div class="je-direct-action-box" style="margin-bottom:12px;">
            <h4 style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:1rem;">
              ${escHtml(isArabic ? '3. خطة العلاج والوقاية العملية' : '3. Practical Treatment & Prevention Plan')}
            </h4>
            <p class="je-action-line">${escHtml(actionLine)}</p>
            <p class="je-reason-line">${escHtml(reasonLine)}</p>
            ${treatmentSteps.length ? `
            <ol style="margin:8px 0 0 0;padding-inline-start:20px;font-size:0.95rem;line-height:1.6;color:var(--text-primary);">
              ${treatmentSteps.map(s => `<li>${escHtml(s)}</li>`).join('')}
            </ol>
            ` : ''}
          </div>

          <!-- Visual Evidence: Captured Leaf vs Grad-CAM Heatmap -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin:12px 0;">
            <figure style="margin:0;">
              <img src="${originalBlobUrl}" alt="${escHtml(this.t('captured_leaf', 'صورة الورقة الملتقطة'))}" style="width:100%;height:180px;object-fit:cover;border-radius:var(--radius-md);border:1px solid var(--border-hairline);">
              <figcaption style="font-size:0.875rem;color:var(--text-secondary);text-align:center;margin-top:6px;">${escHtml(this.t('captured_leaf', 'صورة الورقة الملتقطة'))}</figcaption>
            </figure>
            ${heatmapSrc ? `
            <figure style="margin:0;">
              <img src="${heatmapSrc}" alt="${escHtml(this.t('gradcam_heatmap', 'خريطة التفعيل الحراري (Grad-CAM)'))}" style="width:100%;height:180px;object-fit:cover;border-radius:var(--radius-md);border:1px solid var(--border-hairline);">
              <figcaption style="font-size:0.875rem;color:var(--brand-emerald);text-align:center;margin-top:6px;font-weight:700;">${escHtml(this.t('gradcam_heatmap', 'خريطة التفعيل الحراري (Grad-CAM)'))}</figcaption>
            </figure>
            ` : ''}
          </div>

          <!-- 3. Collapsible Technical Details Drawer (Collapsed by default) -->
          <details class="je-tech-drawer">
            <summary>${escHtml(isArabic ? 'التفاصيل الفنية والجداول العلمية (FAO / NARC)' : 'Technical Details & Scientific Protocols')}</summary>
            <div class="je-tech-drawer-body">
              ${(symptoms.healthy_green_pct != null) ? `
              <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
                <span class="mono-badge emerald">${escHtml(isArabic ? 'نسيج أخضر سليم:' : 'Healthy Green:')} ${symptoms.healthy_green_pct}%</span>
                <span class="mono-badge">${escHtml(isArabic ? 'اصفرار:' : 'Chlorosis:')} ${symptoms.chlorosis_pct}%</span>
                <span class="mono-badge">${escHtml(isArabic ? 'تبقعات:' : 'Spotting:')} ${symptoms.spotting_pct}%</span>
              </div>
              ` : ''}

              ${renderStructuredTable(
                isArabic ? '1. جدول التشخيص وطرق العلاج' : '1. Diagnosis & Treatment Protocol',
                [
                  { key: 'item', label: isArabic ? 'البند' : 'Item' },
                  { key: 'detail', label: isArabic ? 'الإجراء' : 'Action' },
                  { key: 'dosage', label: isArabic ? 'الجرعة' : 'Dosage' },
                  { key: 'citation', label: isArabic ? 'المرجع' : 'Citation' }
                ],
                diagRows
              )}

              ${renderStructuredTable(
                isArabic ? '2. جدول البدائل والأسمدة المقترحة' : '2. Alternatives & Fertilizers',
                [
                  { key: 'type', label: isArabic ? 'الفئة' : 'Category' },
                  { key: 'option', label: isArabic ? 'البديل / السماد' : 'Option' },
                  { key: 'rate', label: isArabic ? 'المعدل' : 'Rate' },
                  { key: 'citation', label: isArabic ? 'المرجع' : 'Citation' }
                ],
                altRows
              )}

              ${renderStructuredTable(
                isArabic ? '3. جدول الوقاية وجدولة الري' : '3. Prevention & Irrigation',
                [
                  { key: 'measure', label: isArabic ? 'الإجراء' : 'Measure' },
                  { key: 'action', label: isArabic ? 'التطبيق' : 'Execution' },
                  { key: 'target', label: isArabic ? 'المستهدف' : 'Target' },
                  { key: 'citation', label: isArabic ? 'المرجع' : 'Citation' }
                ],
                prevRows
              )}

              ${(ragExcerpts.length || officialSources.length) ? `
              <div style="margin-top:14px;background:var(--brand-tint);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:12px;">
                ${ragExcerpts.length ? `
                <div style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px dashed var(--border-hairline);font-size:1rem;line-height:1.6;color:var(--text-primary);">
                  <strong style="color:var(--brand-emerald);display:block;margin-bottom:4px;">${escHtml(this.t('rag_excerpts_title', 'مقتطفات مكتبة الإرشاد:'))}</strong>
                  ${ragExcerpts.map(ex => `<div style="margin-bottom:4px;"><strong>${escHtml(ex.source)}:</strong> ${escHtml(ex.excerpt)}</div>`).join('')}
                </div>
                ` : ''}
                ${officialSources.length ? `
                <div>
                  <strong style="font-size:1rem;color:var(--brand-emerald);display:block;margin-bottom:6px;">${escHtml(this.t('official_sources_title', 'المراجع الرسمية المعتمدة:'))}</strong>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;">
                    ${officialSources.map((src, idx) => `
                      <div style="background:var(--bg-surface);border:1px solid var(--border-hairline);border-radius:6px;padding:8px 10px;font-size:0.875rem;line-height:1.5;">
                        <div style="font-weight:700;color:var(--text-primary);">${idx + 1}. ${escHtml(isArabic ? (src.organization_ar || src.organization_en) : (src.organization_en || src.organization_ar))}</div>
                        <a href="${escHtml(src.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--brand-emerald);font-size:0.875rem;word-break:break-all;">${escHtml(src.url)}</a>
                      </div>
                    `).join('')}
                  </div>
                </div>
                ` : ''}
              </div>
              ` : ''}

              ${(!diagRows.length && treatmentSteps.length) ? `
              <div style="margin-top:14px;background:var(--brand-tint);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:12px;">
                <h5 style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:1rem;">
                  ${escHtml(this.t('treatment_protocol', 'طريقة العلاج حسب المراجع الرسمية'))}
                </h5>
                <ol style="margin:0;padding-inline-start:20px;font-size:1rem;line-height:1.6;color:var(--text-primary);">
                  ${treatmentSteps.map(s => `<li>${escHtml(s)}</li>`).join('')}
                </ol>
              </div>
              ` : ''}

              ${(recs.crops || recs.fertilizers || recs.market_sources) ? `
              <div style="margin-top:14px;display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;">
                ${recs.crops ? `<div class="card-craft"><strong>${escHtml(this.t('rec_crops_title', 'النباتات المناسبة'))}</strong><p style="margin:6px 0 0 0;font-size:1rem;line-height:1.6;">${escHtml(recs.crops)}</p></div>` : ''}
                ${recs.fertilizers ? `<div class="card-craft"><strong>${escHtml(this.t('rec_fert_title', 'السماد المناسب'))}</strong><p style="margin:6px 0 0 0;font-size:1rem;line-height:1.6;">${escHtml(recs.fertilizers)}</p></div>` : ''}
                ${recs.market_sources ? `<div class="card-craft"><strong>${escHtml(this.t('rec_market_title', 'توافر العلاج'))}</strong><p style="margin:6px 0 0 0;font-size:1rem;line-height:1.6;">${escHtml(recs.market_sources)}</p></div>` : ''}
              </div>
              ` : ''}
            </div>
          </details>
          <div class="je-disease-audit-mount"></div>
        </article>
      `;
      if (data.ml_audit && window.UI && window.UI.renderAuditInspector) {
        if (window.UI.recordAuditRun) window.UI.recordAuditRun('leaf_disease', data.ml_audit);
        const mount = targetContainer.querySelector('.je-disease-audit-mount');
        const inspector = window.UI.renderAuditInspector(data.ml_audit, { open: false });
        if (mount && inspector) mount.appendChild(inspector);
      }
    }
  }

  window.CameraScanner = CameraScanner;
})(window);
