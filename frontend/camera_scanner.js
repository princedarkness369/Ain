/**
 * Jordan's Eye (عين الأردن) - Live Camera & Plant Disease Scanner
 * Real-time navigator.mediaDevices.getUserMedia camera capture, camera switching,
 * snapshot extraction via Canvas, and instant MobileNetV3 + Grad-CAM diagnostic submission.
 * Strictly White & Green aesthetic.
 */
(function(window){
  'use strict';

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

      this.render();
    }

    t(key, fallback) {
      if (window.I18N && window.I18N.t) {
        const val = window.I18N.t(key);
        if (val && val !== key) return val;
      }
      return fallback;
    }

    render() {
      if (!this.container) return;
      this.container.innerHTML = '';
      this.container.className = 'scanner-module-root';

      const wrapper = document.createElement('div');
      wrapper.className = 'scanner-card card-craft';

      // Header with lightweight SVGator-style animated leaf scan icon
      const header = document.createElement('div');
      header.className = 'card-craft-header';
      header.innerHTML = `
        <h4 style="margin:0;display:flex;align-items:center;gap:8px;">
          <svg class="je-anim-svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--brand-emerald)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/>
            <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>
            <line class="je-svg-scanline" x1="4" y1="12" x2="20" y2="12" stroke="#10B981" stroke-width="1.5" opacity="0.85"/>
          </svg>
          <span>${this.t('leaf_scanner_title', 'مختبر تشخيص أوراق النبات (النوع والحالة الصحية)')}</span>
        </h4>
        <span class="mono-badge emerald">${this.t('ai_vision_ready', 'AI VISION')}</span>
      `;

      // Botanical Diagnostic Reference Card
      const refBanner = document.createElement('div');
      refBanner.className = 'diagnostic-ref-header frosted-card';
      refBanner.style.cssText = 'display:flex;align-items:center;gap:12px;margin:10px 0;padding:8px 12px;border-radius:var(--radius-md);background:rgba(15,29,24,0.72);border:1px solid rgba(255,255,255,0.12);';
      refBanner.innerHTML = `
        <div>
          <div style="font-size:0.78rem;font-weight:700;color:#10B981;">${this.t('leaf_ref_title', 'عينة استرشادية لتصوير نصل الورقة')}</div>
          <div style="font-size:0.72rem;color:var(--text-muted);line-height:1.4;">${this.t('leaf_ref_desc', 'وجه عدسة الكاميرا مباشرة إلى الورقة المصابة لتوليد خريطة الانتباه الحراري (Grad-CAM) بدقة.')}</div>
        </div>
      `;
      this.container.appendChild(refBanner);

      // Optional Leaf / Plant Species Selector (Stage 1 Hint)
      const speciesRow = document.createElement('div');
      speciesRow.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:10px 0;padding:8px 12px;border-radius:var(--radius-md);background:var(--bg-surface-subtle);border:1px solid var(--border-hairline);';
      speciesRow.innerHTML = `
        <label for="scanner-species-select" style="font-size:0.82rem;font-weight:600;color:var(--text-secondary);white-space:nowrap;">${this.t('leaf_species_select_lbl', 'نوع الورقة / النبات:')}</label>
        <select id="scanner-species-select" style="flex:1;min-width:180px;min-height:34px;font-size:0.84rem;">
          <option value="auto" selected>${this.t('species_auto', 'تلقائي (اكتشاف ذكي)')}</option>
          <option value="citrus_lemon">${this.t('species_citrus', 'ليمون وحمضيات')}</option>
          <option value="olive">${this.t('species_olive', 'زيتون')}</option>
          <option value="tomato">${this.t('species_tomato', 'بندورة (طماطم)')}</option>
          <option value="potato">${this.t('species_potato', 'بطاطا')}</option>
          <option value="pepper">${this.t('species_pepper', 'فلفل حلو')}</option>
          <option value="grape">${this.t('species_grape', 'عنب')}</option>
          <option value="peach">${this.t('species_peach', 'دراق')}</option>
          <option value="cucumber">${this.t('species_cucumber', 'خيار / قرعيات')}</option>
        </select>
      `;
      this.speciesSelectEl = speciesRow.querySelector('#scanner-species-select');

      // Mode Switcher Tabs (Live Camera vs Upload from Device)
      const tabNav = document.createElement('div');
      tabNav.className = 'scanner-mode-tabs';
      tabNav.style.cssText = 'display:flex;gap:8px;margin:12px 0;border-bottom:1px solid var(--border-hairline);padding-bottom:8px;';
      tabNav.innerHTML = `
        <button type="button" class="tab-btn active" id="tab-cam-btn" style="flex:1;padding:8px 12px;border-radius:var(--radius-md);border:1px solid var(--brand-emerald);background:var(--brand-tint);color:var(--brand-emerald);font-weight:600;font-size:0.84rem;cursor:pointer;">
           ${this.t('mode_live_camera', 'فتح الكاميرا المباشرة')}
        </button>
        <button type="button" class="tab-btn" id="tab-file-btn" style="flex:1;padding:8px 12px;border-radius:var(--radius-md);border:1px solid var(--border-hairline);background:var(--bg-surface);color:var(--text-secondary);font-weight:500;font-size:0.84rem;cursor:pointer;">
           ${this.t('mode_upload_file', 'رفع صورة من الجهاز')}
        </button>
      `;

      // Section A: Live Camera Box
      const cameraBox = document.createElement('div');
      cameraBox.id = 'scanner-camera-box';
      cameraBox.style.cssText = 'display:flex;flex-direction:column;gap:10px;';

      const viewfinderContainer = document.createElement('div');
      viewfinderContainer.className = 'viewfinder-box';
      viewfinderContainer.style.cssText = 'position:relative;width:100%;height:320px;background:#06130D;border-radius:var(--radius-md);border:1px solid var(--border-hairline);overflow:hidden;display:flex;align-items:center;justify-content:center;';

      const videoEl = document.createElement('video');
      videoEl.id = 'scanner-video';
      videoEl.autoplay = true;
      videoEl.playsInline = true;
      videoEl.muted = true;
      videoEl.style.cssText = 'width:100%;height:100%;object-fit:cover;display:none;';

      const placeholderOverlay = document.createElement('div');
      placeholderOverlay.id = 'scanner-placeholder';
      placeholderOverlay.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--text-muted);font-size:0.86rem;padding:20px;text-align:center;';
      placeholderOverlay.innerHTML = `
        <span style="font-size:2.2rem;"></span>
        <span>${this.t('camera_idle_prompt', 'اضغط زر "بدء الكاميرا" لتوجيه عدسة الهاتف نحو الورقة المصابة')}</span>
      `;

      // Canvas for high-res snapshot
      const canvasEl = document.createElement('canvas');
      canvasEl.id = 'scanner-canvas';
      canvasEl.style.display = 'none';

      // Lightweight CSS-animated laser scan overlay
      const scanLaser = document.createElement('div');
      scanLaser.className = 'scanner-laser-line';
      scanLaser.setAttribute('aria-hidden', 'true');

      viewfinderContainer.append(videoEl, placeholderOverlay, scanLaser, canvasEl);

      // Camera Action Controls
      const cameraControls = document.createElement('div');
      cameraControls.className = 'camera-controls-row';
      cameraControls.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;';

      const startCamBtn = document.createElement('button');
      startCamBtn.type = 'button';
      startCamBtn.className = 'primary';
      startCamBtn.style.cssText = 'flex:1;min-height:38px;font-size:0.84rem;font-weight:600;';
      startCamBtn.innerHTML = `<span class='status-dot status-dot-optimal' style='display:inline-block;margin-inline-end:4px;'></span> <span>${this.t('start_camera_btn', 'تشغيل الكاميرا')}</span>`;

      const switchCamBtn = document.createElement('button');
      switchCamBtn.type = 'button';
      switchCamBtn.className = 'ghost';
      switchCamBtn.style.cssText = 'display:none;padding:8px 12px;font-size:0.84rem;';
      switchCamBtn.innerHTML = `<span></span> <span>${this.t('switch_camera_btn', 'تبديل الكاميرا')}</span>`;

      const captureBtn = document.createElement('button');
      captureBtn.type = 'button';
      captureBtn.className = 'primary';
      captureBtn.style.cssText = 'display:none;flex:1.2;min-height:38px;background:var(--brand-emerald);color:#fff;font-weight:700;font-size:0.86rem;';
      captureBtn.innerHTML = `<span>${this.t('capture_diagnose_btn', 'التقاط وتحليل الورقة')}</span>`;

      const stopCamBtn = document.createElement('button');
      stopCamBtn.type = 'button';
      stopCamBtn.className = 'ghost';
      stopCamBtn.style.cssText = 'display:none;padding:8px 12px;font-size:0.84rem;';
      stopCamBtn.innerHTML = `<span class='status-dot status-dot-critical' style='display:inline-block;margin-inline-end:4px;'></span> <span>${this.t('stop_camera_btn', 'إغلاق')}</span>`;

      cameraControls.append(startCamBtn, switchCamBtn, captureBtn, stopCamBtn);
      cameraBox.append(viewfinderContainer, cameraControls);

      // Section B: File Drop Box
      const fileBox = document.createElement('div');
      fileBox.id = 'scanner-file-box';
      fileBox.style.cssText = 'display:none;flex-direction:column;gap:10px;';

      const fileDropArea = document.createElement('div');
      fileDropArea.style.cssText = 'border:2px dashed var(--border-hairline);border-radius:var(--radius-md);padding:26px 16px;text-align:center;cursor:pointer;background:var(--bg-surface-subtle);transition:border-color 0.2s;';
      fileDropArea.innerHTML = `
        <span style="font-size:2rem;display:block;margin-bottom:6px;"></span>
        <p style="margin:0 0 6px 0;font-weight:600;font-size:0.88rem;">${this.t('drop_photo_title', 'اسحب صورة الورقة إلى هنا أو انقر للاختيار')}</p>
        <span style="font-size:0.75rem;color:var(--text-muted);">JPEG, PNG, WebP (Max 15MB)</span>
      `;
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/jpeg,image/png,image/webp';
      fileInput.style.display = 'none';

      fileDropArea.onclick = () => fileInput.click();
      fileDropArea.append(fileInput);

      const fileDiagnoseBtn = document.createElement('button');
      fileDiagnoseBtn.type = 'button';
      fileDiagnoseBtn.className = 'primary';
      fileDiagnoseBtn.disabled = true;
      fileDiagnoseBtn.style.cssText = 'width:100%;min-height:38px;opacity:0.6;font-size:0.84rem;font-weight:600;';
      fileDiagnoseBtn.innerHTML = `<span>${this.t('diagnose_uploaded_btn', 'تحليل الصورة المرفوعة')}</span>`;

      fileBox.append(fileDropArea, fileDiagnoseBtn);

      // Section C: Diagnostics Result Container
      const resultContainer = document.createElement('div');
      resultContainer.id = 'scanner-result-container';
      resultContainer.style.cssText = 'margin-top:14px;';

      wrapper.append(header, speciesRow, tabNav, cameraBox, fileBox, resultContainer);
      this.container.appendChild(wrapper);

      // Tab switching handlers
      const tabCamBtn = tabNav.querySelector('#tab-cam-btn');
      const tabFileBtn = tabNav.querySelector('#tab-file-btn');

      tabCamBtn.onclick = () => {
        tabCamBtn.style.borderColor = 'var(--brand-emerald)';
        tabCamBtn.style.background = 'var(--brand-tint)';
        tabCamBtn.style.color = 'var(--brand-emerald)';
        tabFileBtn.style.borderColor = 'var(--border-hairline)';
        tabFileBtn.style.background = 'var(--bg-surface)';
        tabFileBtn.style.color = 'var(--text-secondary)';
        cameraBox.style.display = 'flex';
        fileBox.style.display = 'none';
      };

      tabFileBtn.onclick = () => {
        this.stopCamera();
        tabFileBtn.style.borderColor = 'var(--brand-emerald)';
        tabFileBtn.style.background = 'var(--brand-tint)';
        tabFileBtn.style.color = 'var(--brand-emerald)';
        tabCamBtn.style.borderColor = 'var(--border-hairline)';
        tabCamBtn.style.background = 'var(--bg-surface)';
        tabCamBtn.style.color = 'var(--text-secondary)';
        cameraBox.style.display = 'none';
        fileBox.style.display = 'flex';
      };

      // Camera lifecycle handlers
      startCamBtn.onclick = async () => {
        await this.startCamera(videoEl, placeholderOverlay, startCamBtn, switchCamBtn, captureBtn, stopCamBtn);
      };

      switchCamBtn.onclick = async () => {
        this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
        await this.startCamera(videoEl, placeholderOverlay, startCamBtn, switchCamBtn, captureBtn, stopCamBtn);
      };

      stopCamBtn.onclick = () => {
        this.stopCamera(videoEl, placeholderOverlay, startCamBtn, switchCamBtn, captureBtn, stopCamBtn);
      };

      captureBtn.onclick = async () => {
        await this.captureAndDiagnose(videoEl, canvasEl, captureBtn, resultContainer);
      };

      // File upload handlers
      fileInput.onchange = (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) {
          this.activeFile = f;
          fileDropArea.querySelector('p').textContent = `• ${f.name} (${Math.round(f.size / 1024)} KB)`;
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
          fileDropArea.style.borderColor = 'var(--border-hairline)';
        });
      });
      fileDropArea.addEventListener('drop', e => {
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) {
          this.activeFile = f;
          fileDropArea.querySelector('p').textContent = `• ${f.name} (${Math.round(f.size / 1024)} KB)`;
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

    async startCamera(videoEl, placeholderEl, startBtn, switchBtn, captureBtn, stopBtn) {
      this.stopCameraTrackOnly();
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('getUserMedia not supported on this browser.');
        }

        const constraints = {
          video: {
            facingMode: { ideal: this.facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        };

        this.stream = await navigator.mediaDevices.getUserMedia(constraints);
        videoEl.srcObject = this.stream;
        videoEl.style.display = 'block';
        if (placeholderEl) placeholderEl.style.display = 'none';

        startBtn.style.display = 'none';
        switchBtn.style.display = 'inline-flex';
        captureBtn.style.display = 'inline-flex';
        stopBtn.style.display = 'inline-flex';
      } catch (err) {
        console.warn('Camera access issue:', err);
        if (window.UI && window.UI.toast) {
          window.UI.toast(this.t('camera_permission_notice', 'تعذّر تشغيل الكاميرا مباشرة. يمكنك رفع صورة الورقة كملف.'));
        }
        // Fallback: switch to file tab
        const tabFileBtn = document.getElementById('tab-file-btn');
        if (tabFileBtn) tabFileBtn.click();
      }
    }

    stopCameraTrackOnly() {
      if (this.stream) {
        this.stream.getTracks().forEach(t => t.stop());
        this.stream = null;
      }
    }

    stopCamera(videoEl, placeholderEl, startBtn, switchBtn, captureBtn, stopBtn) {
      this.stopCameraTrackOnly();
      const v = videoEl || document.getElementById('scanner-video');
      const p = placeholderEl || document.getElementById('scanner-placeholder');
      const s = startBtn || document.querySelector('.camera-controls-row .primary');
      if (v) {
        v.srcObject = null;
        v.style.display = 'none';
      }
      if (p) p.style.display = 'flex';
      if (s) s.style.display = 'inline-flex';
      const switchB = switchBtn || document.getElementById('scanner-switch-btn');
      const capB = captureBtn || document.getElementById('scanner-capture-btn');
      const stopB = stopBtn || document.getElementById('scanner-stop-btn');
      if (switchB) switchB.style.display = 'none';
      if (capB) capB.style.display = 'none';
      if (stopB) stopB.style.display = 'none';
    }

    async captureAndDiagnose(videoEl, canvasEl, captureBtn, resultContainer) {
      if (!this.stream || !videoEl) return;
      captureBtn.disabled = true;
      const originalText = captureBtn.innerHTML;
      captureBtn.innerHTML = `<span></span> <span>${this.t('analyzing_leaf', 'جارٍ الفحص والتشخيص...')}</span>`;

      try {
        const width = videoEl.videoWidth || 640;
        const height = videoEl.videoHeight || 480;
        canvasEl.width = width;
        canvasEl.height = height;

        const ctx = canvasEl.getContext('2d');
        ctx.drawImage(videoEl, 0, 0, width, height);

        const blob = await new Promise((resolve) => {
          canvasEl.toBlob(resolve, 'image/jpeg', 0.92);
        });

        if (!blob) throw new Error('Could not create JPEG blob from video frame.');

        const file = new File([blob], `leaf_snap_${Date.now()}.jpg`, { type: 'image/jpeg' });
        await this.sendDiagnoseRequest(file, resultContainer);
      } catch (err) {
        console.error('Capture diagnosis error:', err);
        if (window.UI && window.UI.fail) window.UI.fail(err);
      } finally {
        captureBtn.disabled = false;
        captureBtn.innerHTML = originalText;
      }
    }

    async sendDiagnoseRequest(file, resultContainer) {
      if (!resultContainer) return;
      resultContainer.innerHTML = `
        <div class="card-craft" style="text-align:center;padding:24px;">
          <p class="muted" style="margin:0;"> ${this.t('loading_model', 'جارٍ تشغيل مصنف MobileNetV3 وحساب خريطة Grad-CAM...')}</p>
        </div>
      `;

      try {
        const fd = new FormData();
        fd.append('file', file);
        if (this.options.farmId) fd.append('farm_id', String(this.options.farmId));
        if (this.options.userId) fd.append('user_id', String(this.options.userId));
        if (this.speciesSelectEl && this.speciesSelectEl.value && this.speciesSelectEl.value !== 'auto') {
          fd.append('leaf_species', this.speciesSelectEl.value);
        }

        const res = await window.API.upload(window.API.EP.diagnose, fd);

        if (this.activeBlobUrl) URL.revokeObjectURL(this.activeBlobUrl);
        this.activeBlobUrl = URL.createObjectURL(file);

        this.renderDiagnosticResult(res, this.activeBlobUrl, resultContainer);

        if (typeof this.options.onDiagnoseComplete === 'function') {
          this.options.onDiagnoseComplete(res);
        }
      } catch (err) {
        resultContainer.innerHTML = '';
        if (window.UI && window.UI.fail) window.UI.fail(err);
      }
    }

    renderDiagnosticResult(data, originalBlobUrl, targetContainer) {
      const isArabic = !window.I18N || window.I18N.lang === 'ar';
      const speciesName = isArabic
        ? (data.leaf_species_ar || data.leaf_species_en || 'غير محدد')
        : (data.leaf_species_en || data.leaf_species_ar || 'Unidentified');
      const speciesConf = data.species_confidence_pct != null ? `${Math.round(Number(data.species_confidence_pct))}%` : '';

      const healthStatus = isArabic
        ? (data.health_status_ar || data.diagnosis_ar || data.diagnosis || data.predicted_disease)
        : (data.health_status_en || data.diagnosis_en || data.predicted_disease);

      let conf = Number(data.confidence_pct || data.confidence_score || data.confidence || 0);
      if (conf <= 1) conf = Math.round(conf * 100);
      else conf = Math.round(conf);

      const symptoms = data.symptom_metrics || {};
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

      const escHtml = (v) => String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

      const renderStructuredTable = (title, cols, rows) => {
        if (!rows || !rows.length) return '';
        return `
          <div style="margin-top:14px;">
            <h5 style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:0.88rem;">${escHtml(title)}</h5>
            <div class="table-wrap">
              <table class="je-structured-table">
                <thead>
                  <tr>${cols.map(c => `<th>${escHtml(c.label)}</th>`).join('')}</tr>
                </thead>
                <tbody>
                  ${rows.map(row => `<tr>${cols.map(c => `<td>${escHtml(row[c.key] || '—')}</td>`).join('')}</tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        `;
      };

      targetContainer.innerHTML = `
        <div class="card-craft" style="background:var(--bg-surface);border:1px solid var(--brand-emerald);border-radius:var(--radius-lg);padding:16px;">
          <!-- Two-Stage Result Header: Stage 1 (Leaf Species) + Stage 2 (Health & Confidence) -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;border-bottom:1px solid var(--border-hairline);padding-bottom:12px;margin-bottom:12px;">
            <div style="background:var(--bg-surface-subtle);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:10px 12px;">
              <div style="font-size:0.74rem;font-weight:600;color:var(--text-muted);margin-bottom:4px;">${isArabic ? 'نوع الورقة / النبات (المرحلة 1)' : 'Leaf / Plant Species (Stage 1)'}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <strong style="color:var(--text-primary);font-size:0.96rem;">${speciesName}</strong>
                ${speciesConf ? `<span class="mono-badge">${speciesConf}</span>` : ''}
              </div>
            </div>
            <div style="background:var(--brand-tint);border:1px solid rgba(16,163,127,0.35);border-radius:var(--radius-md);padding:10px 12px;">
              <div style="font-size:0.74rem;font-weight:600;color:var(--brand-emerald);margin-bottom:4px;">${isArabic ? 'التشخيص ونسبة التأكد (المرحلة 2)' : 'Diagnosis & Confidence (Stage 2)'}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <strong style="color:var(--brand-emerald);font-size:0.95rem;">${healthStatus}</strong>
                <span class="mono-badge emerald" style="font-size:0.84rem;font-weight:700;">${isArabic ? 'نسبة التأكد:' : 'Confidence:'} ${conf}%</span>
              </div>
            </div>
          </div>

          ${(symptoms.healthy_green_pct != null) ? `
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;font-size:0.76rem;">
            <span class="mono-badge emerald">${isArabic ? 'نسيج أخضر سليم:' : 'Healthy Green:'} ${symptoms.healthy_green_pct}%</span>
            <span class="mono-badge">${isArabic ? 'اصفرار / كلوروز:' : 'Chlorosis:'} ${symptoms.chlorosis_pct}%</span>
            <span class="mono-badge">${isArabic ? 'تبقعات داكنة:' : 'Spotting:'} ${symptoms.spotting_pct}%</span>
          </div>
          ` : ''}

          <!-- Side-by-side: Captured Leaf vs Grad-CAM Heatmap -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0;">
            <figure style="margin:0;">
              <img src="${originalBlobUrl}" alt="Original Captured Leaf" style="width:100%;height:180px;object-fit:cover;border-radius:var(--radius-md);border:1px solid var(--border-hairline);">
              <figcaption style="font-size:0.75rem;color:var(--text-muted);text-align:center;margin-top:4px;">${this.t('captured_leaf', 'صورة الورقة الملتقطة')}</figcaption>
            </figure>
            ${heatmapSrc ? `
            <figure style="margin:0;">
              <img src="${heatmapSrc}" alt="Grad-CAM Heatmap" style="width:100%;height:180px;object-fit:cover;border-radius:var(--radius-md);border:1px solid var(--border-hairline);">
              <figcaption style="font-size:0.75rem;color:var(--brand-emerald);text-align:center;margin-top:4px;font-weight:600;">${this.t('gradcam_heatmap', 'خريطة التفعيل الحراري (Grad-CAM)')}</figcaption>
            </figure>
            ` : ''}
          </div>

          <!-- Structured Diagnostic, Alternatives & Prevention Tables (RAG-Grounded) -->
          ${renderStructuredTable(
            isArabic ? '1. جدول التشخيص وطرق العلاج' : '1. Diagnosis & Treatment Protocol',
            [
              { key: 'item', label: isArabic ? 'البند التشخيصي' : 'Item' },
              { key: 'detail', label: isArabic ? 'التشخيص والإجراء العلاجي' : 'Diagnosis & Action' },
              { key: 'dosage', label: isArabic ? 'الجرعة / التوقيت' : 'Dosage / Timing' },
              { key: 'citation', label: isArabic ? 'المرجع العلمي (RAG)' : 'Official Citation' }
            ],
            diagRows
          )}

          ${renderStructuredTable(
            isArabic ? '2. جدول البدائل والأسمدة المقترحة' : '2. Suggested Alternatives & Fertilizers',
            [
              { key: 'type', label: isArabic ? 'الفئة' : 'Category' },
              { key: 'option', label: isArabic ? 'البديل / السماد المقترح' : 'Option / Fertilizer' },
              { key: 'rate', label: isArabic ? 'معدل الاستخدام' : 'Application Rate' },
              { key: 'citation', label: isArabic ? 'المرجع العلمي (RAG)' : 'Official Citation' }
            ],
            altRows
          )}

          ${renderStructuredTable(
            isArabic ? '3. جدول الوقاية وجدولة الري' : '3. Prevention & Irrigation Scheduling',
            [
              { key: 'measure', label: isArabic ? 'الإجراء الوقائي' : 'Preventive Measure' },
              { key: 'action', label: isArabic ? 'التطبيق الحقلي وجدولة الري' : 'Field Execution' },
              { key: 'target', label: isArabic ? 'المستهدف' : 'Target' },
              { key: 'citation', label: isArabic ? 'المرجع العلمي (RAG)' : 'Official Citation' }
            ],
            prevRows
          )}

          <!-- Clickable Reference Links & RAG Excerpts directly below tables -->
          ${(ragExcerpts.length || officialSources.length) ? `
          <div style="margin-top:14px;background:var(--brand-tint);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:12px;">
            ${ragExcerpts.length ? `
            <div style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px dashed var(--border-hairline);font-size:0.78rem;color:var(--text-secondary);">
              <strong style="color:var(--brand-emerald);display:block;margin-bottom:4px;">${this.t('rag_excerpts_title', 'مقتطفات مكتبة الإرشاد المحلية:')}</strong>
              ${ragExcerpts.map(ex => `<div style="margin-bottom:4px;"><strong>${escHtml(ex.source)}:</strong> ${escHtml(ex.excerpt)}</div>`).join('')}
            </div>
            ` : ''}
            ${officialSources.length ? `
            <div>
              <strong style="font-size:0.78rem;color:var(--brand-emerald);display:block;margin-bottom:6px;">${this.t('official_sources_title', 'المراجع الرسمية المعتمدة (روابط مباشرة):')}</strong>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:6px;">
                ${officialSources.map((src, idx) => `
                  <div style="background:var(--bg-surface);border:1px solid var(--border-hairline);border-radius:6px;padding:6px 8px;font-size:0.75rem;">
                    <div style="font-weight:700;color:var(--text-primary);">${idx + 1}. ${escHtml(isArabic ? (src.organization_ar || src.organization_en) : (src.organization_en || src.organization_ar))}</div>
                    <div style="color:var(--text-muted);font-size:0.71rem;margin-top:2px;">${escHtml(isArabic ? (src.focus_ar || src.focus_en || '') : (src.focus_en || src.focus_ar || ''))}</div>
                    <a href="${escHtml(src.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--brand-emerald);font-size:0.71rem;word-break:break-all;">${escHtml(src.url)}</a>
                  </div>
                `).join('')}
              </div>
            </div>
            ` : ''}
          </div>
          ` : ''}

          <!-- Treatment Steps Summary (Fallback if tables empty) -->
          ${(!diagRows.length && treatmentSteps.length) ? `
          <div style="margin-top:14px;background:var(--brand-tint);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:12px;">
            <h5 style="margin:0 0 8px 0;color:var(--brand-emerald);font-size:0.88rem;">
              ${this.t('treatment_protocol', 'طريقة العلاج حسب المراجع الرسمية (RAG)')}
            </h5>
            <ol style="margin:0;padding-inline-start:20px;font-size:0.82rem;line-height:1.6;color:var(--text-primary);">
              ${treatmentSteps.map(s => `<li>${escHtml(s)}</li>`).join('')}
            </ol>
          </div>
          ` : ''}

          <!-- Automatic Smart Recommendations -->
          ${(recs.crops || recs.fertilizers || recs.market_sources) ? `
          <div style="margin-top:14px;">
            <h5 style="margin:0 0 8px 0;color:var(--text-primary);font-size:0.88rem;">${this.t('auto_recs_title', 'الاقتراحات التلقائية')}</h5>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;">
              ${recs.crops ? `
              <div style="background:var(--bg-surface-subtle);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:10px;">
                <div style="font-weight:700;font-size:0.82rem;color:var(--brand-emerald);margin-bottom:4px;">${this.t('rec_crops_title', 'اقتراح النباتات المناسبة')}</div>
                <div style="font-size:0.79rem;line-height:1.5;color:var(--text-primary);">${recs.crops}</div>
              </div>
              ` : ''}
              ${recs.fertilizers ? `
              <div style="background:var(--bg-surface-subtle);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:10px;">
                <div style="font-weight:700;font-size:0.82rem;color:var(--brand-emerald);margin-bottom:4px;">${this.t('rec_fert_title', 'اقتراح السماد المناسب')}</div>
                <div style="font-size:0.79rem;line-height:1.5;color:var(--text-primary);">${recs.fertilizers}</div>
              </div>
              ` : ''}
              ${recs.market_sources ? `
              <div style="background:var(--bg-surface-subtle);border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:10px;">
                <div style="font-weight:700;font-size:0.82rem;color:var(--brand-emerald);margin-bottom:4px;">${this.t('rec_market_title', 'اقتراح العلاج وسوق العلاج')}</div>
                <div style="font-size:0.79rem;line-height:1.5;color:var(--text-primary);">${recs.market_sources}</div>
              </div>
              ` : ''}
            </div>
          </div>
          ` : ''}
        </div>
      `;
    }
  }

  window.CameraScanner = CameraScanner;
})(window);

