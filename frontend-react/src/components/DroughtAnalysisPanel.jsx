import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useApp } from '../context/AppContext';
import MetricTile, { MetricTileGrid } from './MetricTile';
import { computeVpdKpa } from '../utils/metricSpecs';
import { IconActivity, IconAlert, IconDroplet, IconLeaf, IconSatellite, IconShield, IconSpinner, IconSun } from './Icons';

function severityBadgeClass(cls = '') {
  const low = String(cls).toLowerCase();
  if (low.includes('extreme') || low.includes('severe')) return 'danger';
  if (low.includes('moderate') || low.includes('mild') || low.includes('watch')) return 'warning';
  return 'emerald';
}

const TONE_PRIORITY = { red: 0, blue: 1, amber: 2, green: 3, slate: 4 };

function makeReadingItem(key, label, value, display, evalFn, icon) {
  const res = evalFn(value);
  return {
    key,
    label,
    value,
    display,
    tone: res.tone,
    priority: TONE_PRIORITY[res.tone] ?? 4,
    statusLabel: res.statusLabel,
    icon,
  };
}

export default function DroughtAnalysisPanel({
  forecast15d,
  forecast30d,
  locationResult,
  forecastLoading,
  forecastError,
  locationError,
  onRunForecast,
}) {
  const { t, isAr, role, selectedLocation } = useApp();

  const fm30 = forecast30d?.forecast_monthly_vci || forecast30d?.forecast?.forecast_monthly_vci || {};
  const fm15 = forecast15d?.forecast_monthly_vci || forecast15d?.forecast?.forecast_monthly_vci || {};
  const f5d = locationResult?.forecast_5day || forecast30d?.forecast_5day || forecast30d?.forecast?.forecast_5day || {};
  const v5 = locationResult?.v5pro_predictions || forecast30d?.v5pro_predictions || {};
  const live = locationResult?.live_readings || {};
  const probs = forecast30d?.probabilities || locationResult?.class_probabilities || {};

  const currentVci = live.vci ?? fm30.current_vci ?? fm15.current_vci ?? locationResult?.forecast_monthly_vci?.current_vci ?? null;
  const vci15 =
    fm15.pred_vci_1m != null && currentVci != null
      ? Number(((Number(currentVci) + Number(fm15.pred_vci_1m)) / 2).toFixed(1))
      : fm15.pred_vci_1m != null
      ? Number(Number(fm15.pred_vci_1m).toFixed(1))
      : null;
  const vci30 = v5.vci_meta ?? fm30.pred_vci_1m ?? locationResult?.forecast_monthly_vci?.pred_vci_1m ?? null;
  const vci60 = v5.vci_m2 ?? fm30.pred_vci_2m ?? locationResult?.forecast_monthly_vci?.pred_vci_2m ?? null;

  const trajectoryData = [
    currentVci != null ? { horizon: isAr ? 'الحالي' : 'Current', vci: Number(currentVci) } : null,
    vci15 != null ? { horizon: '+15d', vci: Number(vci15) } : null,
    vci30 != null ? { horizon: '+30d', vci: Number(vci30) } : null,
    vci60 != null ? { horizon: '+60d', vci: Number(vci60) } : null,
  ].filter(Boolean);

  const probData = Object.entries(probs).map(([name, val]) => ({
    name: name.replace(/_/g, ' '),
    pct: Number((Number(val) <= 1 ? Number(val) * 100 : Number(val)).toFixed(1)),
  }));

  const sevIdx = v5.drought_severity ?? fm30.drought_severity_idx ?? locationResult?.drought_severity_idx ?? null;
  const cls1m = v5.class_5_ordinal || fm30.drought_class_1m || forecast30d?.forecast?.predicted_drought_class;
  const cls2m = fm30.drought_class_2m;
  const alert3Level = v5.alert_3_level || (sevIdx != null ? (Number(sevIdx) >= 65 ? 'Severe_Alert' : Number(sevIdx) >= 45 ? 'Moderate_Watch' : 'Normal_Healthy') : null);
  const probSeverePct = v5['prob_severe_drought_%'] ?? null;

  // Strictly live location telemetry (zero fallback/assumed substitutions)
  const mw = locationResult?.micro_weather || {};
  const rf = locationResult?.rain_forecast || {};
  const ov = locationResult?.observed_variables || {};

  const numOrNull = (val) => (val != null && val !== '' && Number.isFinite(Number(val)) ? Number(val) : null);

  const tempC = numOrNull(live.temperature_c ?? mw.temperature_c ?? ov.Temperature);
  const temp5dDelta =
    f5d.Temperature?.delta_5d != null ? `${Number(f5d.Temperature.delta_5d) >= 0 ? '+' : ''}${Number(f5d.Temperature.delta_5d).toFixed(1)}°C (+5d)` : null;

  const rawSm = live.soil_moisture_pct ?? locationResult?.soil_moisture_pct ?? null;
  const soilMoisturePct = rawSm != null ? Number(Number(rawSm).toFixed(1)) : null;

  const ndviVal = numOrNull(live.ndvi ?? ov.NDVI ?? locationResult?.forecasted_variables?.NDVI);
  const ndviFormatted = ndviVal != null ? ndviVal.toFixed(2) : null;
  const ndviDelta =
    f5d.NDVI?.delta_5d != null ? `${Number(f5d.NDVI.delta_5d) >= 0 ? '+' : ''}${Number(f5d.NDVI.delta_5d).toFixed(3)} (+5d)` : null;

  const ndwiVal = numOrNull(live.ndwi ?? ov.NDWI ?? locationResult?.forecasted_variables?.NDWI);
  const rainMm = numOrNull(live.rain_mm ?? rf.expected_rain_mm ?? mw.expected_rain_mm ?? ov.daily_precipitation_mm);
  const windMs = numOrNull(live.wind_speed_ms ?? mw.wind_speed_ms);
  const rhPct = numOrNull(live.humidity_pct ?? mw.relative_humidity_pct ?? ov.relative_humidity_pct);
  const dewPointC = numOrNull(live.dew_point_c ?? mw.dew_point_c);
  const vpdKpa = tempC != null && rhPct != null ? computeVpdKpa(tempC, rhPct) : null;

  const waterNeed = locationResult?.recommended_water_m3_per_dunum ?? null;
  const et0Val = locationResult?.evapotranspiration_et0 ?? null;
  const sprayBadge = locationResult?.safe_spray_window;

  const isUnavailable = locationResult?.status === 'unavailable' || Boolean(locationError);
  const unavailableReason = locationResult?.reason || locationError;

  const liveCards = [
    makeReadingItem(
      'vci',
      'VCI',
      numOrNull(currentVci),
      currentVci != null ? `${Number(currentVci).toFixed(0)}%` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v < 35 ? { tone: 'red', statusLabel: isAr ? 'خطر جفاف' : 'Drought Stress' } : v < 55 ? { tone: 'amber', statusLabel: isAr ? 'مراقبة' : 'Watch' } : { tone: 'green', statusLabel: isAr ? 'مثالي' : 'Optimal' },
      <IconSatellite size={16} />
    ),
    makeReadingItem(
      'ndvi',
      isAr ? 'كثافة الغطاء (NDVI)' : 'NDVI',
      ndviVal,
      ndviFormatted || '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v < 0.2 ? { tone: 'red', statusLabel: isAr ? 'غطاء مجهد' : 'Stressed' } : v < 0.4 ? { tone: 'amber', statusLabel: isAr ? 'متوسط' : 'Moderate' } : { tone: 'green', statusLabel: isAr ? 'نشط' : 'Healthy' },
      <IconLeaf size={16} />
    ),
    makeReadingItem(
      'ndwi',
      isAr ? 'المحتوى المائي (NDWI)' : 'NDWI',
      ndwiVal,
      ndwiVal != null ? ndwiVal.toFixed(2) : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v < -0.1 ? { tone: 'red', statusLabel: isAr ? 'عطش مائي' : 'Water Deficit' } : v <= 0.05 ? { tone: 'amber', statusLabel: isAr ? 'مراقبة' : 'Watch' } : { tone: 'green', statusLabel: isAr ? 'مرتوي' : 'Hydrated' },
      <IconDroplet size={16} />
    ),
    makeReadingItem(
      'soil_moisture',
      t('soilMoisture'),
      soilMoisturePct,
      soilMoisturePct != null ? `${soilMoisturePct.toFixed(1)}%` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v < 18 ? { tone: 'red', statusLabel: isAr ? 'جفاف جذور' : 'Dry Stress' } : v < 28 ? { tone: 'amber', statusLabel: isAr ? 'مراقبة' : 'Watch' } : v > 75 ? { tone: 'blue', statusLabel: isAr ? 'رطوبة عالية' : 'High Moisture' } : { tone: 'green', statusLabel: isAr ? 'مثالي' : 'Optimal' },
      <IconDroplet size={16} />
    ),
    makeReadingItem(
      'temperature',
      t('airTemp'),
      tempC,
      tempC != null ? `${tempC.toFixed(1)} °C` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v < 5 ? { tone: 'blue', statusLabel: isAr ? 'خطر صقيع' : 'Frost Risk' } : v > 34 ? { tone: 'red', statusLabel: isAr ? 'إجهاد حراري' : 'Heat Stress' } : v >= 29 ? { tone: 'amber', statusLabel: isAr ? 'دافئ' : 'Warm' } : { tone: 'green', statusLabel: isAr ? 'مثالي' : 'Optimal' },
      <IconSun size={16} />
    ),
    makeReadingItem(
      'rain',
      t('rainLabel'),
      rainMm,
      rainMm != null ? `${rainMm.toFixed(1)} mm` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v >= 15 ? { tone: 'blue', statusLabel: isAr ? 'أمطار غزيرة' : 'Heavy Rain' } : v >= 1 ? { tone: 'green', statusLabel: isAr ? 'أمطار مفيدة' : 'Rain' } : soilMoisturePct != null && soilMoisturePct < 22 ? { tone: 'amber', statusLabel: isAr ? 'جاف' : 'Dry Spell' } : { tone: 'green', statusLabel: isAr ? 'مستقر' : 'Clear' },
      <IconDroplet size={16} />
    ),
    makeReadingItem(
      'wind',
      isAr ? 'سرعة الرياح' : 'Wind Speed',
      windMs,
      windMs != null ? `${windMs.toFixed(1)} m/s` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v >= 8 ? { tone: 'red', statusLabel: isAr ? 'رياح شديدة' : 'High Wind' } : v >= 4.5 ? { tone: 'amber', statusLabel: isAr ? 'معتدلة' : 'Moderate' } : { tone: 'green', statusLabel: isAr ? 'آمنة' : 'Calm' },
      <IconActivity size={16} />
    ),
    makeReadingItem(
      'humidity',
      isAr ? 'الرطوبة النسبية' : 'Humidity',
      rhPct,
      rhPct != null ? `${rhPct.toFixed(0)}%` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v < 25 ? { tone: 'red', statusLabel: isAr ? 'هواء جاف' : 'Very Dry' } : v < 40 ? { tone: 'amber', statusLabel: isAr ? 'منخفضة' : 'Low' } : v > 82 ? { tone: 'blue', statusLabel: isAr ? 'مرتفعة' : 'High' } : { tone: 'green', statusLabel: isAr ? 'مثالية' : 'Optimal' },
      <IconActivity size={16} />
    ),
    makeReadingItem(
      'dew_point',
      isAr ? 'نقطة الندى' : 'Dew Point',
      dewPointC,
      dewPointC != null ? `${dewPointC.toFixed(1)} °C` : '—',
      (v) => v == null ? { tone: 'slate', statusLabel: isAr ? 'غير متوفر' : 'Unavailable' } : v <= 2 ? { tone: 'blue', statusLabel: isAr ? 'خطر صقيع' : 'Frost Risk' } : v > 18 ? { tone: 'amber', statusLabel: isAr ? 'ندى مرتفع' : 'Humid' } : { tone: 'green', statusLabel: isAr ? 'آمن' : 'Safe' },
      <IconShield size={16} />
    ),
  ].sort((a, b) => a.priority - b.priority);

  let dfTone = 'green';
  let dfTitle = isAr ? 'سليم / لا يوجد جفاف' : 'Healthy / No Drought';
  const lowAlert = String(alert3Level || '').toLowerCase();
  const lowCls = String(cls1m || '').toLowerCase();
  if (lowAlert.includes('severe') || lowCls.includes('severe') || lowCls.includes('extreme') || (probSeverePct != null && Number(probSeverePct) >= 60)) {
    dfTone = 'red';
    dfTitle = isAr ? 'إنذار جفاف شديد أو حرج' : 'Severe / Extreme Drought Alert';
  } else if (lowAlert.includes('watch') || lowCls.includes('moderate') || lowCls.includes('mild') || (probSeverePct != null && Number(probSeverePct) >= 35)) {
    dfTone = 'amber';
    dfTitle = isAr ? 'مراقبة متوسطة للجفاف' : 'Moderate Drought Watch';
  }

  return (
    <div className="je-panel-stack">
      {/* TOP PRIORITY: Live Readings Grid + Dedicated Drought Forecast Box */}
      <div className="je-react-hci-top">
        <section className="je-card">
          <div className="je-card-head">
            <h3 className="je-card-title">
              <IconActivity size={16} />
              <span>{isAr ? 'القراءات الحية المباشرة (مرتبة حسب الأولوية)' : 'Live Readings Grid (Prioritized by Risk)'}</span>
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {sprayBadge ? (
                <span className={`je-badge ${sprayBadge.is_safe_now ? 'emerald' : 'warning'}`}>
                  {isAr ? sprayBadge.window_ar : sprayBadge.window_en}
                </span>
              ) : null}
            </div>
          </div>

          {isUnavailable ? (
            <div className="je-alert warning" style={{ marginBottom: 12, justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <IconAlert size={16} />
                <span>{unavailableReason || (isAr ? 'البيانات الحية غير متوفرة حالياً.' : 'Live telemetry unavailable.')}</span>
              </div>
              <button type="button" className="je-btn primary" onClick={onRunForecast} disabled={forecastLoading}>
                {isAr ? 'إعادة المحاولة' : 'Retry'}
              </button>
            </div>
          ) : (
            <div className="je-react-hci-grid">
              {liveCards.map((item) => (
                <article key={item.key} className={`je-react-hci-card je-tone-${item.tone}`}>
                  <div className="je-react-hci-toprow">
                    <span className="je-react-hci-icon">{item.icon}</span>
                    <span className={`je-react-hci-pill je-tone-${item.tone}`}>{item.statusLabel}</span>
                  </div>
                  <div className="je-react-hci-label">{item.label}</div>
                  <div className="je-react-hci-value" dir="ltr">{item.display}</div>
                </article>
              ))}
            </div>
          )}
        </section>

        {/* Dedicated Drought Forecast Box */}
        <aside className={`je-react-forecast-box je-tone-${dfTone}`}>
          <div className="je-card-head" style={{ marginBottom: 8 }}>
            <div>
              <div style={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'uppercase', opacity: 0.85 }}>
                {isAr ? 'توقعات الجفاف v5-Pro' : 'v5-Pro Drought Forecast'}
              </div>
              <h3 style={{ margin: '2px 0 0', fontSize: '1.02rem' }}>{dfTitle}</h3>
            </div>
            <button type="button" className="je-btn primary" disabled={forecastLoading} onClick={onRunForecast}>
              {forecastLoading ? <IconSpinner size={14} /> : null}
              <span>{forecastLoading ? t('runningForecast') : t('runForecast')}</span>
            </button>
          </div>

          {forecastError ? (
            <div className="je-alert danger" style={{ marginBottom: 10 }}>
              <IconAlert size={16} />
              <span>{forecastError}</span>
            </div>
          ) : null}

          <div className="je-react-df-stats">
            <div className="je-react-df-stat">
              <span>{isAr ? 'VCI المتوقع الشهر القادم' : 'Predicted Next-Month VCI'}</span>
              <strong dir="ltr">{vci30 != null ? `${Number(vci30).toFixed(1)}%` : '—'}</strong>
            </div>
            <div className="je-react-df-stat">
              <span>{isAr ? 'شدة الجفاف' : 'Drought Severity'}</span>
              <strong dir="ltr">{sevIdx != null ? `${Number(sevIdx).toFixed(1)}%` : '—'}</strong>
            </div>
            <div className="je-react-df-stat">
              <span>{isAr ? 'مستوى الإنذار والتصنيف' : 'Alert & Ordinal Class'}</span>
              <strong style={{ fontSize: '0.84rem' }}>{alert3Level || '—'} / {cls1m || '—'}</strong>
            </div>
            <div className="je-react-df-stat">
              <span>{isAr ? 'احتمالية الجفاف الشديد' : 'Severe Drought Prob.'}</span>
              <strong dir="ltr">{probSeverePct != null ? `${Number(probSeverePct).toFixed(1)}%` : '—'}</strong>
            </div>
          </div>

          <div className="je-react-df-legend">
            {isAr
              ? 'أخضر = سليم / لا جفاف · كهرماني = مراقبة متوسطة · أحمر = إنذار جفاف شديد'
              : 'Green = Healthy / No Drought · Amber = Moderate Watch · Red = Severe / Extreme Drought'}
          </div>
        </aside>
      </div>

      {/* Detailed Telemetry Matrix (Progressive Disclosure Tiles) */}
      <section className="je-card">
        <div className="je-card-head">
          <h3 className="je-card-title">
            <IconActivity size={16} />
            <span>{t('droughtVerdict')}</span>
          </h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {cls1m ? (
              <span className={`je-badge ${severityBadgeClass(cls1m)}`}>
                {String(cls1m).replace(/_/g, ' ')}
              </span>
            ) : null}
          </div>
        </div>

        <MetricTileGrid>
          <MetricTile
            kind="temperature"
            label={t('airTemp')}
            value={tempC != null ? Number(tempC).toFixed(1) : null}
            numericValue={tempC}
            unit="°C"
            technical={{
              source: 'Open-Meteo / ERA5-Land 2m Air Temp',
              delta: temp5dDelta,
              formula: 'T_air (2m) + LST calibration',
            }}
          />

          <MetricTile
            kind="soil_moisture"
            label={t('soilMoisture')}
            value={soilMoisturePct}
            numericValue={soilMoisturePct}
            unit="%"
            summaryOverride={
              isAr ? locationResult?.root_moisture_explanation_ar : locationResult?.root_moisture_explanation_en
            }
            technical={{
              source: 'Open-Meteo / ERA5-Land Root Zone Moisture',
              formula: 'theta_eff = cal(SM_raw, irrigation_factor, NDVI)',
            }}
          />

          <MetricTile
            kind="vci"
            label="VCI"
            value={currentVci != null ? Number(currentVci).toFixed(0) : null}
            numericValue={currentVci}
            unit="%"
            technical={{
              source: 'Sentinel-2 + v5pro_causal_gee_30d_all12',
              formula: 'VCI = 100 * (NDVI - NDVI_min) / (NDVI_max - NDVI_min)',
              delta: vci30 != null && currentVci != null ? `${(vci30 - currentVci >= 0 ? '+' : '')}${(vci30 - currentVci).toFixed(1)}% (+30d)` : null,
            }}
          />

          {role !== 'farmer' ? (
            <MetricTile
              kind="ndvi"
              label={t('ndviLabel')}
              value={ndviFormatted}
              numericValue={ndviVal}
              unit=""
              technical={{
                source: 'Sentinel-2 L2A (B8, B4) 10m',
                formula: 'NDVI = (B8 - B4) / (B8 + B4)',
                delta: ndviDelta,
              }}
            />
          ) : (
            <MetricTile
              kind="water_need"
              label={t('dailyWaterNeed')}
              value={waterNeed != null ? Number(waterNeed).toFixed(1) : null}
              numericValue={waterNeed}
              unit="L/m²"
              summaryOverride={
                isAr ? locationResult?.daily_water_explanation_ar : locationResult?.daily_water_explanation_en
              }
              technical={{
                source: 'FAO-56 Penman-Monteith',
              }}
            />
          )}

          <MetricTile
            kind="rain"
            label={t('rainLabel')}
            value={rainMm != null ? Number(rainMm).toFixed(1) : null}
            numericValue={rainMm}
            unit="mm"
            summaryOverride={isAr ? rf.rain_onset_ar : rf.rain_onset_en}
            technical={{
              source: 'Open-Meteo / CHIRPS Precipitation',
              extra: rf.rain_cloud_area_km2 != null ? `Cloud footprint: ${rf.rain_cloud_area_km2} km²` : null,
            }}
          />

          {role !== 'farmer' ? (
            <MetricTile
              kind="vpd"
              label={t('vpdLabel')}
              value={vpdKpa != null ? vpdKpa.toFixed(2) : null}
              numericValue={vpdKpa}
              unit="kPa"
              technical={{
                source: 'Derived from Open-Meteo T2m & RH2m',
                formula: 'VPD = 0.6108 * exp(17.27*T/(T+237.3)) * (1 - RH/100)',
              }}
            />
          ) : null}

          {role !== 'farmer' ? (
            <MetricTile
              kind="et0"
              label={t('evapotranspiration')}
              value={et0Val != null ? Number(et0Val).toFixed(2) : null}
              numericValue={et0Val}
              unit="mm/d"
              technical={{
                source: 'FAO-56 Reference Evapotranspiration',
                formula: 'ETc = ET0 * Kc',
              }}
            />
          ) : null}
        </MetricTileGrid>
      </section>

      {/* Dual-Horizon VCI Forecast Matrix & Trajectory Chart */}
      <section className="je-card">
        <div className="je-card-head">
          <h3 className="je-card-title">
            <IconSatellite size={16} />
            <span>{t('vciForecastTitle')}</span>
          </h3>
          <span className="je-badge">{isAr ? selectedLocation.ar_name : selectedLocation.region_key}</span>
        </div>

        <div style={{ marginBottom: 14 }}>
          <MetricTileGrid>
            <MetricTile
              kind="vci"
              label={t('currentVci')}
              value={currentVci != null ? Number(currentVci).toFixed(1) : null}
              numericValue={currentVci}
              unit="%"
              technical={{
                source: 'jordans_eye_v5pro_gee_30d_all12.joblib',
                extra: 'Baseline observation step',
              }}
            />
            <MetricTile
              kind="vci"
              label={t('vci15d')}
              value={vci15 != null ? Number(vci15).toFixed(1) : null}
              numericValue={vci15}
              unit="%"
              technical={{
                source: 'v5-Pro Causal (+15d interpolated)',
                delta: currentVci != null && vci15 != null ? `${(vci15 - currentVci >= 0 ? '+' : '')}${(vci15 - currentVci).toFixed(1)}%` : null,
              }}
            />
            <MetricTile
              kind="vci"
              label={t('vci30d')}
              value={vci30 != null ? Number(vci30).toFixed(1) : null}
              numericValue={vci30}
              unit="%"
              technical={{
                source: 'v5-Pro Meta (+1m)',
                delta: currentVci != null && vci30 != null ? `${(vci30 - currentVci >= 0 ? '+' : '')}${(vci30 - currentVci).toFixed(1)}%` : null,
                extra: cls1m ? `Class: ${cls1m}` : null,
              }}
            />
            <MetricTile
              kind="vci"
              label={t('vci60d')}
              value={vci60 != null ? Number(vci60).toFixed(1) : null}
              numericValue={vci60}
              unit="%"
              technical={{
                source: 'v5-Pro M2 (+2m)',
                extra: cls2m ? `Class: ${cls2m}` : null,
              }}
            />
            <MetricTile
              kind="severity"
              label={t('severityIndex')}
              value={sevIdx != null ? Number(sevIdx).toFixed(1) : null}
              numericValue={sevIdx}
              unit="%"
              technical={{
                source: 'v5-Pro Causal Severity',
                formula: 'Severity = 100 - vci_meta',
              }}
            />
          </MetricTileGrid>
        </div>

        {(cls1m || cls2m) ? (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
            {cls1m ? (
              <span className={`je-badge ${severityBadgeClass(cls1m)}`}>
                {t('class1m')}: {isAr ? fm30.drought_class_1m_ar || cls1m : String(cls1m).replace(/_/g, ' ')}
              </span>
            ) : null}
            {cls2m ? (
              <span className={`je-badge ${severityBadgeClass(cls2m)}`}>
                {t('class2m')}: {isAr ? fm30.drought_class_2m_ar || cls2m : String(cls2m).replace(/_/g, ' ')}
              </span>
            ) : null}
          </div>
        ) : null}

        {trajectoryData.length > 0 ? (
          <div style={{ width: '100%', height: 210 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trajectoryData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="vciGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10a37f" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10a37f" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" />
                <XAxis dataKey="horizon" tick={{ fontSize: 12 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                <Tooltip />
                <Area type="monotone" dataKey="vci" stroke="#10a37f" strokeWidth={2.5} fill="url(#vciGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : null}
      </section>

      {/* Researcher / Agronomist Class Distribution Chart */}
      {role !== 'farmer' && probData.length > 0 ? (
        <section className="je-card">
          <div className="je-card-head">
            <h4 style={{ margin: 0, fontSize: '0.9rem' }}>{t('classProbabilities')}</h4>
          </div>
          <div style={{ width: '100%', height: 190 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={probData} margin={{ top: 4, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.2)" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="pct" fill="#10a37f" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      ) : null}
    </div>
  );
}
