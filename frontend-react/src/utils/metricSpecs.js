/**
 * Evaluates metric values against agricultural thresholds to produce:
 * - Accessible color tone (blue | green | amber | red | brown | slate)
 * - Short status label (EN / AR)
 * - Plain-language farmer-friendly summary (EN / AR)
 * - Normalized 0..100 marker position and threshold scale segments
 */

function clampPct(val, min, max) {
  if (!Number.isFinite(val) || max <= min) return 0;
  return Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
}

export function computeVpdKpa(tempC, rhPct) {
  const t = Number(tempC);
  const rh = Number(rhPct);
  if (!Number.isFinite(t) || !Number.isFinite(rh)) return null;
  const es = 0.6108 * Math.exp((17.27 * t) / (t + 237.3));
  const vpd = Math.max(0, es * (1 - Math.max(1, Math.min(100, rh)) / 100));
  return Number(vpd.toFixed(2));
}

export function evaluateMetric(kind, rawValue, isAr = false) {
  const num = rawValue != null && rawValue !== '' ? Number(rawValue) : NaN;
  const hasNum = Number.isFinite(num);

  switch (kind) {
    case 'temperature': {
      const min = 0;
      const max = 45;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'بارد' : 'Cold', pct: 22, tone: 'blue' },
        { label: isAr ? 'مثالي' : 'Optimal', pct: 40, tone: 'green' },
        { label: isAr ? 'دافئ' : 'Warm', pct: 14, tone: 'amber' },
        { label: isAr ? 'إجهاد' : 'Heat', pct: 24, tone: 'red' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: '°C', segments };
      }
      if (num < 10) {
        return {
          tone: 'blue',
          statusLabel: isAr ? 'برودة / خطر صقيع' : 'Cold / Frost Risk',
          summary: isAr
            ? 'درجة الحرارة منخفضة؛ راقب المحاصيل الحساسة للصقيع وتجنب الري الليلي.'
            : 'Cold conditions detected — monitor frost-sensitive crops and avoid late-evening irrigation.',
          pct, min, max, unitLabel: '°C', segments,
        };
      }
      if (num <= 28) {
        return {
          tone: 'green',
          statusLabel: isAr ? 'حرارة مثالية' : 'Optimal',
          summary: isAr
            ? 'درجة الحرارة مثالية للنمو النشط؛ استمر بجدول الري الصباحي المعتاد.'
            : 'Temperature is in the optimal range for active crop growth and normal morning irrigation.',
          pct, min, max, unitLabel: '°C', segments,
        };
      }
      if (num <= 34) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'حرارة دافئة' : 'Warm',
          summary: isAr
            ? 'ارتفاع حراري معتدل يزيد التبخر؛ يُنصح بالري عند الفجر لتقليل الفاقد.'
            : 'Warm conditions increase evaporation — schedule irrigation near dawn to reduce water loss.',
          pct, min, max, unitLabel: '°C', segments,
        };
      }
      return {
        tone: 'red',
        statusLabel: isAr ? 'إجهاد حراري مرتفع' : 'Heat Stress',
        summary: isAr
          ? 'إجهاد حراري شديد — يُنصح بالري المسائي أو الفجري الفوري لحماية الأزهار والجذور.'
          : 'High heat stress — consider evening or pre-dawn irrigation to protect canopy and root zone.',
        pct, min, max, unitLabel: '°C', segments,
      };
    }

    case 'vci': {
      const min = 0;
      const max = 100;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'حرج' : 'Severe', pct: 35, tone: 'red' },
        { label: isAr ? 'مراقبة' : 'Watch', pct: 25, tone: 'amber' },
        { label: isAr ? 'صحي' : 'Healthy', pct: 40, tone: 'green' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: '%', segments };
      }
      if (num < 35) {
        return {
          tone: 'red',
          statusLabel: isAr ? 'جفاف حرج' : 'Severe / Critical',
          summary: isAr
            ? 'مؤشر الغطاء النباتي منخفض جداً (< 35%) ويدل على إجهاد جفاف شديد يتطلب تدخلاً عاجلاً.'
            : 'Vegetation Condition Index is critically low (< 35%), indicating severe drought stress requiring prompt action.',
          pct, min, max, unitLabel: '%', segments,
        };
      }
      if (num <= 60) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'معتدل / مراقبة' : 'Moderate / Watch',
          summary: isAr
            ? 'حالة الغطاء النباتي متوسطة (35-60%)؛ راقب رطوبة التربة وخطوط التنقيط عن قرب.'
            : 'Canopy vigor is moderate (35-60%) — inspect drip emitters and monitor moisture closely.',
          pct, min, max, unitLabel: '%', segments,
        };
      }
      return {
        tone: 'green',
        statusLabel: isAr ? 'قوي ومستقر' : 'Healthy / Stable',
        summary: isAr
          ? 'مؤشر VCI مرتفع (> 60%) ويشير إلى غطاء نباتي صحي ومستقر دون مؤشرات جفاف.'
          : 'VCI is strong (> 60%), indicating healthy, stable vegetation without drought stress.',
        pct, min, max, unitLabel: '%', segments,
      };
    }

    case 'ndvi': {
      const min = 0;
      const max = 0.9;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'جرداء' : 'Bare', pct: 28, tone: 'brown' },
        { label: isAr ? 'متوسط' : 'Moderate', pct: 28, tone: 'amber' },
        { label: isAr ? 'كثيف' : 'Dense', pct: 44, tone: 'green' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: '', segments };
      }
      if (num < 0.25) {
        return {
          tone: 'brown',
          statusLabel: isAr ? 'تربة جرداء / ضعيف' : 'Bare / Sparse',
          summary: isAr
            ? 'الغطاء النباتي متفرق أو تربة مكشوفة (< 0.25)؛ مناسب لبداية الموسم أو يحتاج فحص إنبات.'
            : 'Bare soil or sparse canopy cover (< 0.25) — expected early season or sign of weak emergence.',
          pct, min, max, unitLabel: '', segments,
        };
      }
      if (num < 0.5) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'غطاء متوسط' : 'Moderate Canopy',
          summary: isAr
            ? 'كثافة خضرية متوسطة (0.25-0.50)؛ استمر بالمتابعة والتسميد المتوازن.'
            : 'Moderate vegetation density (0.25-0.50) — maintain balanced irrigation and nutrition.',
          pct, min, max, unitLabel: '', segments,
        };
      }
      return {
        tone: 'green',
        statusLabel: isAr ? 'غطاء كثيف ونشط' : 'Dense Vegetation',
        summary: isAr
          ? 'غطاء نباتي كثيف ونشط (>= 0.50) يعكس كفاءة عالية في التمثيل الضوئي.'
          : 'Dense, photosynthetically active canopy (>= 0.50) indicating strong crop vigor.',
        pct, min, max, unitLabel: '', segments,
      };
    }

    case 'soil_moisture': {
      const min = 0;
      const max = 50;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'جاف' : 'Dry', pct: 36, tone: 'red' },
        { label: isAr ? 'مراقبة' : 'Low', pct: 20, tone: 'amber' },
        { label: isAr ? 'كافٍ' : 'Moist', pct: 44, tone: 'blue' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: '%', segments };
      }
      if (num < 18) {
        return {
          tone: 'red',
          statusLabel: isAr ? 'جفاف حرج بالتربة' : 'Critical Dry',
          summary: isAr
            ? 'رطوبة الجذور منخفضة (< 18%)؛ يلزم تشغيل الري التعويضي فوراً لتفادي الذبول.'
            : 'Root-zone moisture is critically low (< 18%) — irrigate promptly to prevent wilting.',
          pct, min, max, unitLabel: '%', segments,
        };
      }
      if (num < 28) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'رطوبة متناقصة' : 'Dry / Watch',
          summary: isAr
            ? 'رطوبة التربة تقترب من حد الحاجة (18-28%)؛ جهز دورة ري صباحية.'
            : 'Soil moisture is moderate-low (18-28%) — plan a morning irrigation cycle soon.',
          pct, min, max, unitLabel: '%', segments,
        };
      }
      return {
        tone: 'blue',
        statusLabel: isAr ? 'رطوبة كافية' : 'Adequate / Moist',
        summary: isAr
          ? 'رطوبة التربة المتاحة للجذور كافية (>= 28%) ولا يوجد عجز مائي عاجل.'
          : 'Root-zone moisture is adequate (>= 28%) — no immediate moisture deficit.',
        pct, min, max, unitLabel: '%', segments,
      };
    }

    case 'rain': {
      const min = 0;
      const max = 40;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'عجز' : 'Deficit', pct: 20, tone: 'red' },
        { label: isAr ? 'محدود' : 'Light', pct: 30, tone: 'amber' },
        { label: isAr ? 'متوازن' : 'Surplus', pct: 50, tone: 'blue' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: 'mm', segments };
      }
      if (num <= 1) {
        return {
          tone: 'red',
          statusLabel: isAr ? 'جفاف مطري / عجز' : 'Dry Spell / Deficit',
          summary: isAr
            ? 'لا توجد أمطار مؤثرة حالياً؛ اعتمد على الري التكميلي وفق رطوبة التربة.'
            : 'No effective rainfall expected — rely on scheduled irrigation based on root moisture.',
          pct, min, max, unitLabel: 'mm', segments,
        };
      }
      if (num < 10) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'هطول خفيف' : 'Light Rain',
          summary: isAr
            ? 'هطول خفيف يساعد في خفض التبخر لكنه لا يغني كلياً عن الري المنتظم.'
            : 'Light rainfall lowers evaporation slightly but may not fully replace irrigation.',
          pct, min, max, unitLabel: 'mm', segments,
        };
      }
      return {
        tone: 'blue',
        statusLabel: isAr ? 'مخزون مطري جيد' : 'Balanced / Surplus',
        summary: isAr
          ? 'كمية أمطار جيدة تساعد في تغذية الجذور؛ يمكن تأجيل أو تقليل دورة الري.'
          : 'Substantial rainfall replenishes root moisture — reduce or delay the next irrigation cycle.',
        pct, min, max, unitLabel: 'mm', segments,
      };
    }

    case 'vpd': {
      const min = 0;
      const max = 4.0;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'منخفض' : 'Low', pct: 30, tone: 'green' },
        { label: isAr ? 'متوسط' : 'Moderate', pct: 25, tone: 'amber' },
        { label: isAr ? 'مرتفع' : 'High', pct: 45, tone: 'red' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: 'kPa', segments };
      }
      if (num <= 1.2) {
        return {
          tone: 'green',
          statusLabel: isAr ? 'ضغط تبخر منخفض' : 'Low Stress',
          summary: isAr
            ? 'عجز ضغط البخار منخفض (<= 1.2 kPa)؛ فتحات الثغور مريحة والنتح متوازن.'
            : 'Low atmospheric demand (<= 1.2 kPa) — stomata stay open with balanced transpiration.',
          pct, min, max, unitLabel: 'kPa', segments,
        };
      }
      if (num <= 2.2) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'طلب تبخر متوسط' : 'Moderate Demand',
          summary: isAr
            ? 'جفاف جوي متوسط (1.2-2.2 kPa)؛ يرفع معدل استهلاك النبات للماء ظهراً.'
            : 'Moderate atmospheric demand (1.2-2.2 kPa) increases midday transpiration.',
          pct, min, max, unitLabel: 'kPa', segments,
        };
      }
      return {
        tone: 'red',
        statusLabel: isAr ? 'جفاف جوي عالٍ' : 'High Demand',
        summary: isAr
          ? 'عجز ضغط البخار مرتفع (> 2.2 kPa)؛ يغلق النبات الثغور وقد يتعرض للإجهاد المائي.'
          : 'High atmospheric demand (> 2.2 kPa) triggers stomatal closure and rapid water stress.',
        pct, min, max, unitLabel: 'kPa', segments,
      };
    }

    case 'water_need': {
      const min = 0;
      const max = 8;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'كافٍ' : 'None', pct: 20, tone: 'green' },
        { label: isAr ? 'متوسط' : 'Moderate', pct: 40, tone: 'blue' },
        { label: isAr ? 'عاجل' : 'High', pct: 40, tone: 'amber' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: 'L/m²', segments };
      }
      if (num <= 0.1) {
        return {
          tone: 'green',
          statusLabel: isAr ? 'لا يلزم ري اليوم' : 'No Irrigation Needed',
          summary: isAr
            ? 'رطوبة التربة كافية حالياً ولا حاجة لتشغيل شبكة الري اليوم.'
            : 'Root-zone moisture is sufficient today — no irrigation run is needed.',
          pct, min, max, unitLabel: 'L/m²', segments,
        };
      }
      if (num <= 4.0) {
        return {
          tone: 'blue',
          statusLabel: isAr ? 'جرعة ري اعتيادية' : 'Standard Dose',
          summary: isAr
            ? 'يوصى بإعطاء هذه الكمية في الصباح الباكر (05:30 - 07:30) لتقليل الفاقد.'
            : 'Apply this dose in the early morning (05:30 - 07:30) to minimize evaporation.',
          pct, min, max, unitLabel: 'L/m²', segments,
        };
      }
      return {
        tone: 'amber',
        statusLabel: isAr ? 'احتياج ري مرتفع' : 'High Water Need',
        summary: isAr
          ? 'استهلاك النبات مرتفع اليوم؛ قسم الجرعة إلى دفعتين وتفقد ضغط النقاطات.'
          : 'High daily crop water demand — split into two pulses and check emitter pressure.',
        pct, min, max, unitLabel: 'L/m²', segments,
      };
    }

    case 'et0': {
      const min = 0;
      const max = 10;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'منخفض' : 'Low', pct: 30, tone: 'green' },
        { label: isAr ? 'معتدل' : 'Moderate', pct: 35, tone: 'amber' },
        { label: isAr ? 'مرتفع' : 'High', pct: 35, tone: 'red' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: 'mm/d', segments };
      }
      if (num <= 3.0) {
        return {
          tone: 'green',
          statusLabel: isAr ? 'تبخر منخفض' : 'Low ET0',
          summary: isAr ? 'معدل الفاقد المائي اليومي منخفض ومستقر.' : 'Daily atmospheric water loss is low and stable.',
          pct, min, max, unitLabel: 'mm/d', segments,
        };
      }
      if (num <= 6.0) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'تبخر متوسط' : 'Moderate ET0',
          summary: isAr ? 'معدل تبخر-نتح متوسط يتطلب تعويضاً مائياً منتظماً.' : 'Moderate evapotranspiration requiring regular irrigation replenishment.',
          pct, min, max, unitLabel: 'mm/d', segments,
        };
      }
      return {
        tone: 'red',
        statusLabel: isAr ? 'تبخر مرتفع' : 'High ET0',
        summary: isAr ? 'فقد مائي سريع من التربة والأوراق؛ راقب الري الصباحي.' : 'Rapid soil and canopy moisture loss — monitor irrigation closely.',
        pct, min, max, unitLabel: 'mm/d', segments,
      };
    }

    case 'severity': {
      const min = 0;
      const max = 100;
      const pct = hasNum ? clampPct(num, min, max) : 0;
      const segments = [
        { label: isAr ? 'آمن' : 'Low', pct: 40, tone: 'green' },
        { label: isAr ? 'متوسط' : 'Watch', pct: 25, tone: 'amber' },
        { label: isAr ? 'شديد' : 'Severe', pct: 35, tone: 'red' },
      ];
      if (!hasNum) {
        return { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable', summary: '', pct: 0, min, max, unitLabel: '%', segments };
      }
      if (num < 40) {
        return {
          tone: 'green',
          statusLabel: isAr ? 'خطورة منخفضة' : 'Low Risk',
          summary: isAr ? 'مؤشر شدة الجفاف منخفض (< 40%) والحالة مستقرة.' : 'Drought severity index is low (< 40%) and conditions are stable.',
          pct, min, max, unitLabel: '%', segments,
        };
      }
      if (num <= 65) {
        return {
          tone: 'amber',
          statusLabel: isAr ? 'خطورة متوسطة' : 'Moderate Risk',
          summary: isAr ? 'مؤشر شدة الجفاف متوسط (40-65%)؛ راقب الموارد المائية.' : 'Moderate drought severity (40-65%) — monitor water allocation.',
          pct, min, max, unitLabel: '%', segments,
        };
      }
      return {
        tone: 'red',
        statusLabel: isAr ? 'خطورة عالية' : 'High Severity',
        summary: isAr ? 'مؤشر شدة الجفاف مرتفع (> 65%) ويتطلب استجابة ري عاجلة.' : 'High drought severity (> 65%) requiring immediate mitigation.',
        pct, min, max, unitLabel: '%', segments,
      };
    }

    default:
      return {
        tone: 'teal',
        statusLabel: isAr ? 'مؤشر تشغيلي' : 'Active Metric',
        summary: '',
        pct: hasNum ? clampPct(num, 0, 100) : 50,
        min: 0,
        max: 100,
        unitLabel: '',
        segments: [
          { label: isAr ? 'منخفض' : 'Low', pct: 33, tone: 'slate' },
          { label: isAr ? 'مثالي' : 'Optimal', pct: 34, tone: 'green' },
          { label: isAr ? 'مرتفع' : 'High', pct: 33, tone: 'amber' },
        ],
      };
  }
}
