(function (window, document) {
  'use strict';

  var SHOWCASE_MEDIA = {
    telemetry: {
      src: '/assets/showcase/mobile_farm_telemetry.jpg',
      altAr: 'واجهة تطبيق مزرعتي - مؤشرات الحقل والري والطقس الزراعي الدقيق',
      altEn: 'My Farm Telemetry Mobile View - Field Metrics & Micro-Weather'
    },
    grid: {
      src: '/assets/showcase/mobile_grid_map.jpg',
      altAr: 'خريطة الحقل الشبكية 10م × 10م مع الجدول الزمني والتفسير',
      altEn: '10m x 10m Field Grid Map with Timeline Switcher & Legend'
    },
    polygon: {
      src: '/assets/showcase/field_grid_polygon.jpg',
      altAr: 'تحديد زوايا المضلع المرقمة 1 إلى 7 وخلايا الإجهاد بدقة 10م × 10م',
      altEn: 'Numbered 1..7 Field Polygon Boundary & 10m Stress Grid'
    },
    scanner: {
      src: '/assets/botanical/leaf_disease_sample.jpg',
      altAr: 'تشخيص أمراض أوراق المحاصيل بالذكاء البصري وخريطة Grad-CAM',
      altEn: 'AI Leaf Disease Diagnostics & Grad-CAM Heatmap Preview'
    },
    globe: {
      src: '/assets/showcase/mobile_globe_auth.jpg',
      altAr: 'بوابة الكرة الأرضية ثلاثية الأبعاد بالوضع الليلي',
      altEn: '3D Earth Globe Dark Mode Field Auth View'
    }
  };

  var GRID_TIMELINE_STATES = {
    today: {
      green: '80%',
      amber: '13%',
      red: '7%',
      summaryAr: 'معظم الحقل بحالة جيدة (80% أخضر)، مع وجود 20% مناطق تحتاج متابعة وتفقد توزيع المياه قبل اشتداد الحرارة.',
      summaryEn: 'Most of the field is healthy (80% emerald), while 20% shows mild-to-severe stress requiring targeted water checks.'
    },
    '5d': {
      green: '74%',
      amber: '18%',
      red: '8%',
      summaryAr: 'خلال 5 أيام: يتوقع ارتفاع طفيف بالإجهاد في الحواف الشرقية (18% أصفر)، ينصح بدفعة ري تكميلية خفيفة.',
      summaryEn: '5-Day Outlook: Mild edge stress expands slightly (18% amber); schedule a light supplemental drip pulse.'
    },
    '10d': {
      green: '68%',
      amber: '21%',
      red: '11%',
      summaryAr: 'أفق 10 أيام: في حال غياب الهطول المطري ستزداد المناطق الحمراء إلى 11%؛ يوصى بتعديل جدول الري في المنطقة الشمالية.',
      summaryEn: '10-Day Max: Without rainfall, high-stress zones may reach 11%; pre-adjust irrigation valves in the northern sector.'
    }
  };

  var activeShowcaseTab = 'telemetry';
  var activeGridSubView = 'grid';

  function isAr() {
    return !window.I18N || window.I18N.lang === 'ar';
  }

  function t(key, fallback) {
    if (window.I18N && typeof window.I18N.t === 'function') {
      return window.I18N.t(key, fallback);
    }
    return fallback || key;
  }

  function openShowcaseLightbox(mediaKey) {
    var media = SHOWCASE_MEDIA[mediaKey] || SHOWCASE_MEDIA.telemetry;
    var backdrop = document.getElementById('je-showcase-lightbox');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'je-showcase-lightbox';
      backdrop.className = 'je-lightbox-backdrop';
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.innerHTML =
        '<div class="je-lightbox-dialog">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">' +
            '<strong id="je-lightbox-caption" style="font-size:0.94rem;color:var(--text-primary);"></strong>' +
            '<button type="button" class="btn-cta-secondary" id="je-lightbox-close" style="min-height:44px;padding:6px 14px;"></button>' +
          '</div>' +
          '<img id="je-lightbox-img" src="" alt="">' +
        '</div>';
      backdrop.addEventListener('click', function (ev) {
        if (ev.target === backdrop) backdrop.classList.remove('active');
      });
      document.body.appendChild(backdrop);
      var closeBtn = document.getElementById('je-lightbox-close');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () {
          backdrop.classList.remove('active');
        });
      }
    }
    var imgEl = document.getElementById('je-lightbox-img');
    var capEl = document.getElementById('je-lightbox-caption');
    var closeLabelBtn = document.getElementById('je-lightbox-close');
    var captionText = isAr() ? media.altAr : media.altEn;
    if (imgEl) {
      imgEl.src = media.src;
      imgEl.alt = captionText;
    }
    if (capEl) capEl.textContent = captionText;
    if (closeLabelBtn) closeLabelBtn.textContent = t('close_btn', isAr() ? 'إغلاق' : 'Close');
    backdrop.classList.add('active');
  }

  function syncDeviceStageImage() {
    var key = activeShowcaseTab;
    if (key === 'grid' && activeGridSubView === 'polygon') {
      key = 'polygon';
    }
    var media = SHOWCASE_MEDIA[key] || SHOWCASE_MEDIA.telemetry;
    var img = document.getElementById('je-showcase-device-img');
    var btn = document.getElementById('je-showcase-zoom-trigger');
    if (img) {
      img.src = media.src;
      img.alt = isAr() ? media.altAr : media.altEn;
    }
    if (btn) {
      btn.setAttribute('data-media-key', key);
    }
  }

  function syncGridTimelineSummary() {
    var activePill = document.querySelector('.je-showcase-timeline-pill.active');
    var hKey = (activePill && activePill.getAttribute('data-grid-horizon')) || 'today';
    var state = GRID_TIMELINE_STATES[hKey] || GRID_TIMELINE_STATES.today;
    var gEl = document.getElementById('je-grid-pct-green');
    var aEl = document.getElementById('je-grid-pct-amber');
    var rEl = document.getElementById('je-grid-pct-red');
    var sEl = document.getElementById('je-grid-summary-text');
    if (gEl) gEl.textContent = state.green;
    if (aEl) aEl.textContent = state.amber;
    if (rEl) rEl.textContent = state.red;
    if (sEl) sEl.textContent = isAr() ? state.summaryAr : state.summaryEn;
  }

  function initShowcaseGallery() {
    var tabButtons = document.querySelectorAll('.je-showcase-tab-btn');
    var panels = document.querySelectorAll('.je-showcase-panel');
    tabButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var tab = btn.getAttribute('data-showcase-tab');
        if (!tab) return;
        activeShowcaseTab = tab;
        tabButtons.forEach(function (b) {
          var isAct = b.getAttribute('data-showcase-tab') === tab;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        panels.forEach(function (p) {
          p.classList.toggle('active', p.getAttribute('data-showcase-panel') === tab);
        });
        syncDeviceStageImage();
      });
    });

    var matrixTiles = document.querySelectorAll('.je-matrix-tile');
    var drawerText = document.getElementById('je-showcase-explain-text');
    matrixTiles.forEach(function (tile) {
      tile.addEventListener('click', function () {
        matrixTiles.forEach(function (m) { m.classList.remove('active'); });
        tile.classList.add('active');
        var tipKey = tile.getAttribute('data-tip-key');
        if (drawerText && tipKey) {
          drawerText.setAttribute('data-i18n', tipKey);
          drawerText.textContent = t(tipKey);
        }
      });
    });

    var gridTimelineBtns = document.querySelectorAll('.je-showcase-timeline-pill');
    gridTimelineBtns.forEach(function (pill) {
      pill.addEventListener('click', function () {
        gridTimelineBtns.forEach(function (p) { p.classList.remove('active'); });
        pill.classList.add('active');
        syncGridTimelineSummary();
      });
    });

    var subViewBtns = document.querySelectorAll('.je-grid-subview-btn');
    subViewBtns.forEach(function (sb) {
      sb.addEventListener('click', function () {
        activeGridSubView = sb.getAttribute('data-grid-subview') || 'grid';
        subViewBtns.forEach(function (b) { b.classList.remove('active'); });
        sb.classList.add('active');
        syncDeviceStageImage();
      });
    });

    var zoomTrigger = document.getElementById('je-showcase-zoom-trigger');
    if (zoomTrigger) {
      zoomTrigger.addEventListener('click', function () {
        var mediaKey = zoomTrigger.getAttribute('data-media-key') || activeShowcaseTab;
        openShowcaseLightbox(mediaKey);
      });
    }

    document.querySelectorAll('[data-lightbox-key]').forEach(function (el) {
      el.addEventListener('click', function () {
        openShowcaseLightbox(el.getAttribute('data-lightbox-key'));
      });
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        var lb = document.getElementById('je-showcase-lightbox');
        if (lb) lb.classList.remove('active');
      }
    });

    syncDeviceStageImage();
  }

  /* --------------------------------------------------------------------------
     Reports Studio & Documentation Center (#reports-studio)
     -------------------------------------------------------------------------- */
  var studioState = {
    zones: [],
    selectedDocs: [],
    officialSources: [],
    ragDocuments: [],
    lastBundle: null
  };

  function currentLang() {
    if (window.I18N && typeof window.I18N.lang === 'function') {
      return window.I18N.lang() === 'ar' ? 'ar' : 'en';
    }
    return isAr() ? 'ar' : 'en';
  }

  function escHtml(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setStudioStatus(elId, msg, kind) {
    var el = document.getElementById(elId);
    if (!el) return;
    el.classList.remove('is-error', 'is-ok');
    if (kind === 'error') el.classList.add('is-error');
    if (kind === 'ok') el.classList.add('is-ok');
    el.textContent = msg || '';
  }

  function switchStudioTab(tabName) {
    document.querySelectorAll('.je-studio-tab').forEach(function (btn) {
      var active = btn.getAttribute('data-studio-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    var repPanel = document.getElementById('je-studio-panel-report');
    var docsPanel = document.getElementById('je-studio-panel-docs');
    if (repPanel) {
      var showRep = tabName === 'report';
      repPanel.classList.toggle('active', showRep);
      repPanel.hidden = !showRep;
    }
    if (docsPanel) {
      var showDocs = tabName === 'docs';
      docsPanel.classList.toggle('active', showDocs);
      docsPanel.hidden = !showDocs;
    }
  }

  function populateZoneSelect() {
    var sel = document.getElementById('je-rep-region');
    if (!sel || !studioState.zones.length) return;
    var prev = sel.value || 'Balqa_Deir_Alla';
    var ar = currentLang() === 'ar';
    sel.innerHTML = studioState.zones.map(function (z) {
      var label = ar
        ? (z.governorate_ar || z.governorate) + ' - ' + (z.zone_name_ar || z.zone_name)
        : (z.governorate || '') + ' - ' + (z.zone_name || z.region_key);
      return '<option value="' + escHtml(z.region_key) + '">' + escHtml(label) + '</option>';
    }).join('');
    if (studioState.zones.some(function (z) { return z.region_key === prev; })) {
      sel.value = prev;
    }
  }

  function loadStudioZones() {
    fetch('/api/satellite/zones')
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && Array.isArray(data.zones) && data.zones.length) {
          studioState.zones = data.zones;
          populateZoneSelect();
        }
      })
      .catch(function () {});
  }

  function renderAttachedChips() {
    var box = document.getElementById('je-rep-attached-chips');
    if (!box) return;
    var ar = currentLang() === 'ar';
    if (!studioState.selectedDocs.length) {
      box.innerHTML = '<span class="je-studio-muted-note">' +
        escHtml(ar
          ? 'يمكنك اختيار وثائق من تبويب (إضافة الوثائق) ليتم الاستشهاد بها داخل التقرير.'
          : 'Select documents from the (Add Documentations) tab to cite them in this report.') +
        '</span>';
      return;
    }
    box.innerHTML = studioState.selectedDocs.map(function (docName) {
      return '<span class="je-studio-doc-chip">' +
        '<span>' + escHtml(docName) + '</span>' +
        '<button type="button" data-remove-doc="' + escHtml(docName) + '" aria-label="Remove">&times;</button>' +
        '</span>';
    }).join('');

    box.querySelectorAll('[data-remove-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-remove-doc');
        studioState.selectedDocs = studioState.selectedDocs.filter(function (d) { return d !== name; });
        renderAttachedChips();
        renderDocsLibrary();
      });
    });
  }

  function toggleAttachedDoc(docName) {
    var idx = studioState.selectedDocs.indexOf(docName);
    if (idx === -1) {
      studioState.selectedDocs.push(docName);
    } else {
      studioState.selectedDocs.splice(idx, 1);
    }
    renderAttachedChips();
    renderDocsLibrary();
  }

  function renderDocsLibrary() {
    var listEl = document.getElementById('je-studio-docs-list');
    if (!listEl) return;
    var ar = currentLang() === 'ar';
    var rows = [];

    studioState.ragDocuments.forEach(function (name) {
      rows.push({
        name: name,
        kind: ar ? 'ملف / وثيقة مرفوعة (RAG)' : 'Uploaded Document / PDF (RAG)'
      });
    });
    studioState.officialSources.forEach(function (src) {
      if (typeof src === 'string') {
        rows.push({
          name: src,
          kind: ar ? 'مرجع علمي رسمي معتمد' : 'Approved Official Reference'
        });
      } else if (src && typeof src === 'object') {
        var orgName = ar
          ? (src.organization_ar || src.title || src.name || src.organization_en || src.id || 'Official Source')
          : (src.organization_en || src.title || src.name || src.organization_ar || src.id || 'Official Source');
        var subKind = (ar && src.focus_ar) ? src.focus_ar : (src.url || (ar ? 'مرجع علمي رسمي معتمد' : 'Approved Official Reference'));
        rows.push({
          name: orgName,
          kind: subKind
        });
      }
    });

    if (!rows.length) {
      listEl.innerHTML = '<div class="je-studio-muted-note">' +
        escHtml(ar ? 'لا توجد وثائق مفهرسة بعد. ارفع ملف PDF أو وثيقة جديدة على اليمين.' : 'No indexed documents yet. Upload a PDF or document to get started.') +
        '</div>';
      return;
    }

    listEl.innerHTML = rows.map(function (item) {
      var selected = studioState.selectedDocs.indexOf(item.name) !== -1;
      var btnText = selected
        ? (ar ? 'مرفق بالتقرير' : 'Attached')
        : (ar ? 'إرفاق بالتقرير' : 'Attach');
      return '<div class="je-studio-doc-row">' +
        '<div class="je-studio-doc-meta">' +
          '<span class="je-studio-doc-name" title="' + escHtml(item.name) + '">' + escHtml(item.name) + '</span>' +
          '<span class="je-studio-doc-kind">' + escHtml(item.kind) + '</span>' +
        '</div>' +
        '<button type="button" class="je-studio-attach-btn ' + (selected ? 'is-selected' : '') + '" data-toggle-doc="' + escHtml(item.name) + '">' +
          escHtml(btnText) +
        '</button>' +
      '</div>';
    }).join('');

    listEl.querySelectorAll('[data-toggle-doc]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        toggleAttachedDoc(btn.getAttribute('data-toggle-doc'));
      });
    });
  }

  function loadStudioDocs() {
    fetch('/api/rag/sources')
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data) return;
        studioState.officialSources = Array.isArray(data.official_sources) ? data.official_sources : [];
        studioState.ragDocuments = Array.isArray(data.rag_documents) ? data.rag_documents : [];
        renderDocsLibrary();
      })
      .catch(function () {});
  }

  function collectStudioPayload() {
    var areaVal = parseFloat((document.getElementById('je-rep-area') || {}).value || '25');
    if (!Number.isFinite(areaVal) || areaVal <= 0) areaVal = 25;
    return {
      farm_name: ((document.getElementById('je-rep-farm') || {}).value || '').trim() || "Jordan's Eye Field",
      region: (document.getElementById('je-rep-region') || {}).value || 'Balqa_Deir_Alla',
      horizon: (document.getElementById('je-rep-horizon') || {}).value || '5d',
      crop_type: (document.getElementById('je-rep-crop') || {}).value || 'Tomato',
      soil_type: (document.getElementById('je-rep-soil') || {}).value || 'Loamy',
      irrigation_type: (document.getElementById('je-rep-irrigation') || {}).value || 'Drip',
      area_dunums: areaVal,
      growth_stage: (document.getElementById('je-rep-stage') || {}).value || 'Vegetative',
      fertilizer_type: (document.getElementById('je-rep-fertilizer') || {}).value || 'NPK_Balanced',
      fertilizer_dosage: ((document.getElementById('je-rep-fert-dosage') || {}).value || '').trim(),
      field_notes: ((document.getElementById('je-rep-notes') || {}).value || '').trim(),
      attached_docs: studioState.selectedDocs.slice(),
      lang: currentLang()
    };
  }

  function renderStudioPreview(bundle) {
    var host = document.getElementById('je-studio-preview-host');
    if (!host || !bundle) return;
    var ar = (bundle.lang || currentLang()) === 'ar';
    var meta = bundle.meta || {};
    var f5 = bundle.forecast_5day || {};
    var fm = bundle.forecast_monthly_vci || {};
    var fert = bundle.fertilizer_plan || {};
    var sched = Array.isArray(bundle.schedule) ? bundle.schedule : [];
    var refs = Array.isArray(bundle.rag_references) ? bundle.rag_references : [];
    var attached = Array.isArray(bundle.attached_docs) ? bundle.attached_docs : [];

    var vars5d = ['NDVI', 'NDWI', 'Soil_Moisture', 'LST', 'Temperature', 'Anomalies'];
    var rows5d = vars5d.map(function (v) {
      var item = f5[v] || {};
      var cur = item.current != null ? Number(item.current).toFixed(2) : '--';
      var predVal = item.predicted_5d != null ? item.predicted_5d : item.pred_5d;
      var pred = predVal != null ? Number(predVal).toFixed(2) : '--';
      var dlt = item.delta != null ? (Number(item.delta) >= 0 ? '+' : '') + Number(item.delta).toFixed(2) : '--';
      return '<tr><td><strong>' + escHtml(v) + '</strong></td><td>' + cur + '</td><td>' + pred + '</td><td>' + dlt + '</td></tr>';
    }).join('');

    var schedRows = sched.slice(0, 12).map(function (s) {
      var period = ar ? (s.period_ar || s.period_en || '') : (s.period_en || s.period_ar || '');
      var irr = s.water_display || (s.water_m3_dunum != null ? s.water_m3_dunum + ' m3/d' : '');
      var fdose = s.fertilizer_dose || '';
      var act = ar ? (s.action_ar || s.action_en || '') : (s.action_en || s.action_ar || '');
      return '<tr>' +
        '<td><strong>' + escHtml(period) + '</strong></td>' +
        '<td>' + escHtml(irr) + '</td>' +
        '<td>' + escHtml(fdose) + '</td>' +
        '<td>' + escHtml(act) + '</td>' +
      '</tr>';
    }).join('');

    var refsHtml = refs.slice(0, 5).map(function (r) {
      var title = r.source || r.title || 'RAG Reference';
      var snip = r.snippet || r.text || '';
      return '<li style="margin-bottom:6px;"><strong>' + escHtml(title) + '</strong>' +
        (snip ? ': <span style="color:var(--text-secondary);">' + escHtml(String(snip).slice(0, 160)) + '</span>' : '') +
      '</li>';
    }).join('');

    var regionTxt = ar ? (meta.region_ar || meta.region || '') : (meta.region || '');
    var fertLabel = ar ? (fert.fertilizer_label_ar || fert.fertilizer_type || '') : (fert.fertilizer_label_en || fert.fertilizer_type || '');
    var fertPresc = ar ? (fert.prescription_ar || '') : (fert.prescription_en || '');
    var fertWater = fert.daily_water_m3_per_dunum != null
      ? (ar
          ? 'حصة الري اليومية: ' + fert.daily_water_m3_per_dunum + ' م³/دونم (' + (fert.total_daily_water_m3 || '') + ' م³/يوم إجمالي)'
          : 'Daily Irrigation Allocation: ' + fert.daily_water_m3_per_dunum + ' m3/dunum (' + (fert.total_daily_water_m3 || '') + ' m3/day total)')
      : '';
    var cls1mTxt = fm.drought_class_1m ? t(fm.drought_class_1m, fm.drought_class_1m) : '';

    host.innerHTML =
      '<div class="je-prev-head">' +
        '<div>' +
          '<h3 style="margin:0 0 4px;">' + escHtml(meta.farm_name || 'Report') + '</h3>' +
          '<span style="font-size:0.82rem;color:var(--text-secondary);">' + escHtml(regionTxt) + ' · ' + escHtml(meta.crop_type || '') + ' (' + escHtml(meta.area_dunums || 0) + (ar ? ' دونم)' : ' dunums)') + '</span>' +
        '</div>' +
        '<span class="je-prev-badge">' + escHtml(meta.horizon_label || meta.horizon || '') + '</span>' +
      '</div>' +

      '<div class="je-prev-kpis">' +
        '<div class="je-prev-kpi"><span class="je-prev-kpi-lbl">' + escHtml(ar ? 'توقع VCI (+1 شهر)' : 'VCI Outlook (+1m)') + '</span><span class="je-prev-kpi-val">' + escHtml(fm.pred_vci_1m != null ? Number(fm.pred_vci_1m).toFixed(1) + '%' : '--') + (cls1mTxt ? ' · ' + escHtml(cls1mTxt) : '') + '</span></div>' +
        '<div class="je-prev-kpi"><span class="je-prev-kpi-lbl">' + escHtml(ar ? 'توقع VCI (+2 شهر)' : 'VCI Outlook (+2m)') + '</span><span class="je-prev-kpi-val">' + escHtml(fm.pred_vci_2m != null ? Number(fm.pred_vci_2m).toFixed(1) + '%' : '--') + '</span></div>' +
        '<div class="je-prev-kpi"><span class="je-prev-kpi-lbl">' + escHtml(ar ? 'مؤشر شدة الجفاف' : 'Drought Severity Index') + '</span><span class="je-prev-kpi-val">' + escHtml(fm.drought_severity_idx != null ? Number(fm.drought_severity_idx).toFixed(1) + ' / 100' : '--') + '</span></div>' +
        '<div class="je-prev-kpi"><span class="je-prev-kpi-lbl">' + escHtml(ar ? 'السماد المختار والجرعة' : 'Selected Fertilizer & Dose') + '</span><span class="je-prev-kpi-val">' + escHtml(fertLabel) + (fert.dosage_display ? ' · ' + escHtml(fert.dosage_display) : '') + '</span></div>' +
      '</div>' +

      '<div class="je-prev-block">' +
        '<h4>' + escHtml(ar ? 'التوصية المتكاملة للأسمدة والري' : 'Integrated Fertilizer & Irrigation Prescription') + '</h4>' +
        '<p style="margin:0 0 6px;font-size:0.84rem;color:var(--text-secondary);">' + escHtml(fertPresc) + '</p>' +
        (fertWater ? '<p style="margin:0;font-size:0.82rem;color:var(--brand-emerald-deep);font-weight:700;">' + escHtml(fertWater) + '</p>' : '') +
      '</div>' +

      '<div class="je-prev-block">' +
        '<h4>' + escHtml(ar ? 'جدول التنفيذ الشامل للري والتسميد (' + (meta.horizon_label || '') + ')' : 'Comprehensive Irrigation & Fertilizer Schedule (' + (meta.horizon_label || '') + ')') + '</h4>' +
        '<div class="je-prev-table-wrap"><table class="je-prev-table"><thead><tr>' +
          '<th>' + escHtml(ar ? 'الفترة' : 'Period') + '</th>' +
          '<th>' + escHtml(ar ? 'الري' : 'Irrigation') + '</th>' +
          '<th>' + escHtml(ar ? 'السماد' : 'Fertilizer') + '</th>' +
          '<th>' + escHtml(ar ? 'الإجراء الميداني' : 'Action') + '</th>' +
        '</tr></thead><tbody>' + schedRows + '</tbody></table></div>' +
      '</div>' +

      '<div class="je-prev-block">' +
        '<h4>' + escHtml(ar ? 'المتغيرات الفيزيائية والطيفية (+5 أيام)' : 'Physical & Spectral Forecast (+5 Days)') + '</h4>' +
        '<div class="je-prev-table-wrap"><table class="je-prev-table"><thead><tr>' +
          '<th>' + escHtml(ar ? 'المتغير' : 'Metric') + '</th>' +
          '<th>' + escHtml(ar ? 'الحالي' : 'Current') + '</th>' +
          '<th>+5d</th>' +
          '<th>' + escHtml(ar ? 'التغير' : 'Delta') + '</th>' +
        '</tr></thead><tbody>' + rows5d + '</tbody></table></div>' +
      '</div>' +

      '<div class="je-prev-block" style="margin-bottom:0;">' +
        '<h4>' + escHtml(ar ? 'الوثائق المرفقة ومراجع المعرفة (RAG)' : 'Attached Documentations & RAG References') + '</h4>' +
        (attached.length
          ? '<p style="margin:0 0 6px;font-size:0.82rem;font-weight:700;">' + escHtml((ar ? 'ملفات مرفقة: ' : 'Attached files: ') + attached.join(', ')) + '</p>'
          : '') +
        (refsHtml ? '<ul style="margin:0;padding-inline-start:18px;font-size:0.81rem;">' + refsHtml + '</ul>'
          : '<p style="margin:0;font-size:0.81rem;color:var(--text-muted);">' + escHtml(ar ? 'مدعوم بنموذج drought_forecaster_v2.joblib وقاعدة FAO-56' : 'Backed by drought_forecaster_v2.joblib & FAO-56 agronomic rules') + '</p>') +
      '</div>';
  }

  function requestStudioPreview() {
    var ar = currentLang() === 'ar';
    var btn = document.getElementById('je-rep-preview-btn');
    if (btn) btn.disabled = true;
    setStudioStatus('je-rep-status', ar ? 'جارٍ حساب التوقعات وبناء المعاينة الشاملة...' : 'Computing forecasts and generating comprehensive preview...', '');
    return fetch('/api/reports/studio/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(collectStudioPayload())
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (bundle) {
        studioState.lastBundle = bundle;
        renderStudioPreview(bundle);
        setStudioStatus('je-rep-status', ar ? 'تم تحديث معاينة التقرير بنجاح.' : 'Report preview updated successfully.', 'ok');
        return bundle;
      })
      .catch(function (err) {
        setStudioStatus('je-rep-status', (ar ? 'تعذر إنشاء المعاينة: ' : 'Preview failed: ') + err.message, 'error');
        return null;
      })
      .finally(function () {
        if (btn) btn.disabled = false;
      });
  }

  function fetchStudioPdfBlob() {
    var payload = collectStudioPayload();
    return fetch('/api/reports/studio/pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob().then(function (blob) {
        return {
          blob: blob,
          filename: 'jordans_eye_report_' + payload.horizon + '_' + payload.lang + '.pdf'
        };
      });
    });
  }

  function downloadStudioPdf() {
    var ar = currentLang() === 'ar';
    var btn = document.getElementById('je-rep-pdf-btn');
    if (btn) btn.disabled = true;
    setStudioStatus('je-rep-status', ar ? 'جارٍ توليد ملف PDF الشامل...' : 'Generating comprehensive PDF report...', '');
    fetchStudioPdfBlob()
      .then(function (result) {
        var url = URL.createObjectURL(result.blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = result.filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          URL.revokeObjectURL(url);
          if (a.parentNode) a.parentNode.removeChild(a);
        }, 1200);
        setStudioStatus('je-rep-status', ar ? 'تم تنزيل ملف PDF بنجاح: ' + result.filename : 'PDF downloaded: ' + result.filename, 'ok');
      })
      .catch(function (err) {
        setStudioStatus('je-rep-status', (ar ? 'فشل تصدير ملف PDF: ' : 'PDF export failed: ') + err.message, 'error');
      })
      .finally(function () {
        if (btn) btn.disabled = false;
      });
  }

  function shareOrPrintFromPhone() {
    var ar = currentLang() === 'ar';
    var btn = document.getElementById('je-rep-share-btn');
    if (btn) btn.disabled = true;
    setStudioStatus('je-rep-status', ar ? 'جارٍ تجهيز التقرير للمشاركة من الهاتف...' : 'Preparing report for mobile share...', '');

    fetchStudioPdfBlob()
      .then(function (result) {
        if (navigator.share) {
          try {
            var file = new File([result.blob], result.filename, { type: 'application/pdf' });
            if (!navigator.canShare || navigator.canShare({ files: [file] })) {
              return navigator.share({
                title: ar ? 'تقرير عين الأردن الزراعي الشامل' : "Jordan's Eye Comprehensive Agricultural Report",
                text: ar ? 'تقرير الجفاف والتسميد المخصص' : 'Custom drought & fertilizer report',
                files: [file]
              }).then(function () {
                setStudioStatus('je-rep-status', ar ? 'تم فتح نافذة المشاركة بنجاح.' : 'Share sheet opened.', 'ok');
              });
            }
          } catch (_) {}
          return navigator.share({
            title: ar ? 'تقرير عين الأردن الزراعي الشامل' : "Jordan's Eye Agricultural Report",
            url: window.location.href
          });
        }
        return requestStudioPreview().then(function () {
          window.print();
          setStudioStatus('je-rep-status', ar ? 'تم تجهيز المعاينة للطباعة أو الحفظ كـ PDF.' : 'Prepared report preview for print or save as PDF.', 'ok');
        });
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') return;
        setStudioStatus('je-rep-status', (ar ? 'تعذرت المشاركة التلقائية، استخدم زر تصدير PDF: ' : 'Share unavailable, use PDF download: ') + (err ? err.message : ''), 'error');
      })
      .finally(function () {
        if (btn) btn.disabled = false;
      });
  }

  function handleDocUploadSubmit(ev) {
    ev.preventDefault();
    var ar = currentLang() === 'ar';
    var fileInput = document.getElementById('je-doc-file');
    var file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
      setStudioStatus('je-doc-status', ar ? 'يرجى اختيار ملف PDF أو وثيقة أو صورة أولاً.' : 'Please choose a PDF, document, or photo file first.', 'error');
      return;
    }
    var title = ((document.getElementById('je-doc-title') || {}).value || '').trim() || file.name;
    var category = (document.getElementById('je-doc-category') || {}).value || 'agronomy_fertilizer';
    var topic = ((document.getElementById('je-doc-topic') || {}).value || '').trim() || 'Jordan Agriculture';
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    var isImg = ['png', 'jpg', 'jpeg', 'webp'].indexOf(ext) !== -1;

    var fd = new FormData();
    fd.append('file', file);
    fd.append('category', category);
    fd.append('country', 'Jordan');
    fd.append('topic_or_crop', topic);
    if (isImg) {
      fd.append('caption', title);
    } else {
      fd.append('title', title);
    }

    var uploadBtn = document.getElementById('je-doc-upload-btn');
    if (uploadBtn) uploadBtn.disabled = true;
    setStudioStatus('je-doc-status', ar ? 'جارٍ رفع وفهرسة الملف في قاعدة المعرفة (RAG)...' : 'Uploading and indexing file in RAG knowledge base...', '');

    fetch(isImg ? '/api/rag/ingest/image' : '/api/rag/ingest/document', {
      method: 'POST',
      body: fd
    })
      .then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok) throw new Error(body.detail || ('HTTP ' + res.status));
          return body;
        });
      })
      .then(function () {
        if (studioState.selectedDocs.indexOf(file.name) === -1) {
          studioState.selectedDocs.push(file.name);
        }
        if (fileInput) fileInput.value = '';
        var lbl = document.getElementById('je-doc-file-label');
        if (lbl) lbl.textContent = t('studio_doc_pick');
        renderAttachedChips();
        loadStudioDocs();
        setStudioStatus('je-doc-status', ar ? 'تمت فهرسة الملف وإرفاقه بالتقرير بنجاح: ' + file.name : 'Indexed & attached to report: ' + file.name, 'ok');
      })
      .catch(function (err) {
        setStudioStatus('je-doc-status', (ar ? 'فشل رفع الملف: ' : 'Upload failed: ') + err.message, 'error');
      })
      .finally(function () {
        if (uploadBtn) uploadBtn.disabled = false;
      });
  }

  function initReportsStudio() {
    var root = document.getElementById('reports-studio');
    if (!root) return;

    document.querySelectorAll('.je-studio-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchStudioTab(btn.getAttribute('data-studio-tab'));
      });
    });

    var gotoDocs = document.getElementById('je-studio-goto-docs');
    if (gotoDocs) {
      gotoDocs.addEventListener('click', function () {
        switchStudioTab('docs');
      });
    }

    document.querySelectorAll('.je-horizon-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var h = btn.getAttribute('data-horizon') || '5d';
        var hidden = document.getElementById('je-rep-horizon');
        if (hidden) hidden.value = h;
        document.querySelectorAll('.je-horizon-btn').forEach(function (b) {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    var prevBtn = document.getElementById('je-rep-preview-btn');
    if (prevBtn) prevBtn.addEventListener('click', requestStudioPreview);

    var pdfBtn = document.getElementById('je-rep-pdf-btn');
    if (pdfBtn) pdfBtn.addEventListener('click', downloadStudioPdf);

    var shareBtn = document.getElementById('je-rep-share-btn');
    if (shareBtn) shareBtn.addEventListener('click', shareOrPrintFromPhone);

    var fileInput = document.getElementById('je-doc-file');
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        var lbl = document.getElementById('je-doc-file-label');
        if (lbl) lbl.textContent = f ? f.name : t('studio_doc_pick');
      });
    }

    var docForm = document.getElementById('je-studio-doc-form');
    if (docForm) docForm.addEventListener('submit', handleDocUploadSubmit);

    var refreshBtn = document.getElementById('je-studio-docs-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', loadStudioDocs);

    renderAttachedChips();
    loadStudioZones();
    loadStudioDocs();
  }

  document.addEventListener('DOMContentLoaded', function () {
    initShowcaseGallery();
    initReportsStudio();
  });

  function onStudioLanguageChange() {
    syncDeviceStageImage();
    syncGridTimelineSummary();
    populateZoneSelect();
    renderAttachedChips();
    renderDocsLibrary();
    if (studioState.lastBundle) {
      requestStudioPreview();
    }
  }

  document.addEventListener('langchange', onStudioLanguageChange);
  window.addEventListener('je:languageChanged', onStudioLanguageChange);
})(window, document);
