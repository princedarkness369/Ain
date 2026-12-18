/**
 * Jordan's Eye (عين الأردن) - Farmer-Friendly Tooltips & Metrics Helper
 * Plain language explanations + units + direct link to metrics-guide.html.
 */

(function (window) {
  'use strict';

  var METRIC_DEFINITIONS = {
    et0: {
      title_ar: 'التبخر-نتح المرجعي (ET₀)',
      title_en: 'Reference Evapotranspiration (ET₀)',
      unit: 'ملم/يوم',
      unit_en: 'mm/day',
      explanation_ar: 'مقدار الماء الذي يتبخر من سطح التربة والنبات في اليوم الواحد. ارتفاعه يعني حاجة المحصول لري إضافي فوراً.',
      explanation_en: 'Water lost through soil evaporation and crop transpiration daily. High values demand immediate irrigation.'
    },
    vci: {
      title_ar: 'مؤشر حالة الغطاء النباتي (VCI)',
      title_en: 'Vegetation Condition Index (VCI)',
      unit: '%',
      unit_en: '%',
      explanation_ar: 'يقيس حيوية وصحة المحصول مقارنة بالسنوات السابقة. أقل من 35% يعني جفافاً حرجاً، وفوق 65% يعني نمواً ممتازاً.',
      explanation_en: 'Measures crop vitality relative to historical records. Below 35% indicates severe drought, above 65% optimal vigor.'
    },
    ndvi: {
      title_ar: 'مؤشر الكثافة النباتية (NDVI)',
      title_en: 'Normalized Difference Vegetation Index (NDVI)',
      unit: 'مؤشر نسبي (0 - 1)',
      unit_en: 'Index (0 - 1)',
      explanation_ar: 'يعكس كثافة خضار الأوراق وصحة الكلوروفيل من الفضاء. القيم فوق 0.5 تعني غطاءً نباتياً كثيفاً وصحياً.',
      explanation_en: 'Reflects leaf greenness and chlorophyll density from space. Values above 0.5 signify dense, vigorous crop canopy.'
    },
    ndwi: {
      title_ar: 'مؤشر المحتوى المائي للنبات (NDWI)',
      title_en: 'Normalized Difference Water Index (NDWI)',
      unit: 'مؤشر نسبي (-1 إلى +1)',
      unit_en: 'Index (-1 to +1)',
      explanation_ar: 'يرصد رطوبة وسوائل الأنسجة النباتية الداخلية. تراجعه ينبّهك لعطش النبات قبل ظهور الذبول بالعين المجردة.',
      explanation_en: 'Detects internal leaf liquid water content. Drops alert you to plant thirst before physical wilting appears.'
    },
    soil_moisture: {
      title_ar: 'رطوبة التربة السطحية',
      title_en: 'Surface Soil Moisture',
      unit: '%',
      unit_en: '%',
      explanation_ar: 'نسبة الرطوبة المخزنة في الطبقة الجذرية. انخفاضها الحاد تحت 15% يستدعي تكثيف الري لتفادي جفاف الجذور.',
      explanation_en: 'Moisture stored in the root zone. Drops below 15% necessitate immediate supplemental irrigation.'
    },
    temperature: {
      title_ar: 'درجة حرارة الهواء والسطح',
      title_en: 'Air & Surface Temperature',
      unit: '°C',
      unit_en: '°C',
      explanation_ar: 'درجة الحرارة في الحقل؛ الارتفاع الشديد يزيد معدلات التبخر ويستلزم جدولة الري في ساعات الصباح الباكر.',
      explanation_en: 'Field temperature; heat spikes accelerate evapotranspiration, requiring early-morning irrigation cycles.'
    },
    rainfall: {
      title_ar: 'معدل هطول الأمطار',
      title_en: 'Precipitation / Rainfall Rate',
      unit: 'ملم',
      unit_en: 'mm',
      explanation_ar: 'كمية الأمطار التراكمية في الحوض؛ تساعدك في تقليل ساعات الري الاصطناعي وتوفير تكاليف الضخ والمياه.',
      explanation_en: 'Basin rainfall accumulation; allows you to reduce pumping hours and conserve water resources.'
    },
    solar_azimuth: {
      title_ar: 'زاوية اتجاه الشمس السمتية',
      title_en: 'Solar Azimuth Angle',
      unit: '°',
      unit_en: '°',
      explanation_ar: 'اتجاه قرص الشمس بالنسبة للمزرعة (شمال/جنوب/شرق/غرب)؛ تفيدك في توجيه شبكات التظليل والبيوت البلاستيكية.',
      explanation_en: 'Compass orientation of the sun relative to the farm; useful for greenhouse alignment and shading.'
    },
    solar_elevation: {
      title_ar: 'زاوية ارتفاع الشمس',
      title_en: 'Solar Elevation Angle',
      unit: '°',
      unit_en: '°',
      explanation_ar: 'ارتفاع الشمس فوق الأفق؛ القيمة الأعلى تعني أشعة عمودية قصوى وتبخراً سريعاً.',
      explanation_en: 'Height of the sun above the horizon; peak angles indicate maximum solar radiation and rapid evaporation.'
    },
    recommended_water: {
      title_ar: 'حصة الري الموصى بها',
      title_en: 'Recommended Water Allocation',
      unit: 'م³/دونم',
      unit_en: 'm³/dunum',
      explanation_ar: 'حجم مياه الري الدقيق المحسوب لتعويض العجز المائي بالكامل دون إهدار (1 دونم = 1,000 م²).',
      explanation_en: 'Calculated precision water volume required to offset water deficit without waste (1 dunum = 1,000 m²).'
    },
    area_dunums: {
      title_ar: 'مساحة المزرعة بالدونم الأردني',
      title_en: 'Farm Area in Jordanian Dunums',
      unit: 'دونم (1,000 م²)',
      unit_en: 'dunum (1,000 m²)',
      explanation_ar: 'الدونم الزراعي المعتمد في الأردن يساوي 1,000 متر مربع.',
      explanation_en: 'The standard agricultural dunum in Jordan equals 1,000 square meters.'
    }
  };

  var tooltipPopup = null;

  function ensureTooltipPopup() {
    if (!tooltipPopup) {
      tooltipPopup = document.createElement('div');
      tooltipPopup.id = 'farmer-metric-tooltip-popup';
      tooltipPopup.className = 'farmer-metric-tooltip-popup';
      document.body.appendChild(tooltipPopup);
    }
    return tooltipPopup;
  }

  function showTooltip(el, metricKey, customText) {
    var popup = ensureTooltipPopup();
    var isArabic = document.documentElement.lang === 'ar' || document.documentElement.dir === 'rtl';
    var def = METRIC_DEFINITIONS[metricKey] || {};

    var title = isArabic ? (def.title_ar || metricKey) : (def.title_en || metricKey);
    var unit = isArabic ? (def.unit || '') : (def.unit_en || '');
    var text = customText || (isArabic ? def.explanation_ar : def.explanation_en) || '';

    popup.innerHTML = [
      '<div class="tooltip-title">' + title + (unit ? ' <span class="tooltip-unit">(' + unit + ')</span>' : '') + '</div>',
      '<div class="tooltip-body">' + text + '</div>',
      '<div class="tooltip-footer">',
      '  <a href="metrics-guide.html" class="tooltip-guide-link">' + (isArabic ? 'اقرأ المزيد في دليل المقاييس ←' : 'Read full Metrics Guide →') + '</a>',
      '</div>'
    ].join('');

    var rect = el.getBoundingClientRect();
    var top = rect.bottom + window.scrollY + 8;
    var left = rect.left + window.scrollX + (rect.width / 2) - 140;

    // Keep inside viewport horizontally
    if (left < 10) left = 10;
    if (left + 290 > window.innerWidth) left = window.innerWidth - 300;

    popup.style.top = top + 'px';
    popup.style.left = left + 'px';
    popup.classList.add('visible');
  }

  function hideTooltip() {
    if (tooltipPopup) {
      tooltipPopup.classList.remove('visible');
    }
  }

  var globalBound = false;

  var Tooltips = {
    DEFINITIONS: METRIC_DEFINITIONS,

    hide: hideTooltip,

    bind: function (root) {
      root = root || document;
      if (!globalBound) {
        globalBound = true;
        window.addEventListener('scroll', hideTooltip, { passive: true, capture: true });
        document.addEventListener('click', hideTooltip, { capture: true });
        window.addEventListener('blur', hideTooltip);
      }
      var elements = root.querySelectorAll('[data-metric], [data-tooltip]');
      elements.forEach(function (el) {
        if (el.dataset.tooltipBound === '1') return;
        el.dataset.tooltipBound = '1';
        var key = el.getAttribute('data-metric');
        var custom = el.getAttribute('data-tooltip');

        el.addEventListener('mouseenter', function () {
          showTooltip(el, key, custom);
        });
        el.addEventListener('mouseleave', hideTooltip);
        el.addEventListener('click', hideTooltip);
        el.addEventListener('focus', function () {
          showTooltip(el, key, custom);
        });
        el.addEventListener('blur', hideTooltip);
      });
    },

    formatValue: function (metricKey, val) {
      var def = METRIC_DEFINITIONS[metricKey];
      var isArabic = document.documentElement.lang === 'ar' || document.documentElement.dir === 'rtl';
      if (!def) return val;
      var unit = isArabic ? def.unit : def.unit_en;
      return val + ' ' + unit;
    }
  };

  window.Tooltips = Tooltips;

  document.addEventListener('DOMContentLoaded', function () {
    Tooltips.bind();
  });

})(typeof window !== 'undefined' ? window : this);
