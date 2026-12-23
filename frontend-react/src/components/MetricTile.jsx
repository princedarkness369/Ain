import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { evaluateMetric } from '../utils/metricSpecs';
import {
  IconActivity,
  IconChevron,
  IconClose,
  IconCloudRain,
  IconDroplet,
  IconGauge,
  IconLeaf,
  IconShield,
  IconSprout,
  IconThermometer,
} from './Icons';

function getIconForKind(kind) {
  switch (kind) {
    case 'temperature':
      return IconThermometer;
    case 'soil_moisture':
      return IconDroplet;
    case 'rain':
      return IconCloudRain;
    case 'vpd':
      return IconGauge;
    case 'ndvi':
      return IconSprout;
    case 'vci':
    case 'severity':
      return IconActivity;
    case 'water_need':
    case 'et0':
      return IconDroplet;
    case 'confidence':
      return IconShield;
    default:
      return IconLeaf;
  }
}

export function MetricTileGrid({ children, columns }) {
  return (
    <div
      className="je-metric-grid"
      style={columns ? { gridTemplateColumns: columns } : undefined}
    >
      {children}
    </div>
  );
}

export default function MetricTile({
  kind = 'generic',
  label,
  value,
  unit = '',
  numericValue,
  summaryOverride,
  statusOverride,
  toneOverride,
  technical,
  icon: CustomIcon,
}) {
  const { isAr, role } = useApp();
  const [open, setOpen] = useState(false);

  const evalRes = evaluateMetric(kind, numericValue !== undefined ? numericValue : value, isAr);
  const tone = toneOverride || evalRes.tone || 'teal';
  const statusLabel = statusOverride || evalRes.statusLabel;
  const summaryText = summaryOverride || evalRes.summary;
  const IconComp = CustomIcon || getIconForKind(kind);

  const displayVal =
    value === null || value === undefined || value === ''
      ? '—'
      : `${value}${unit ? (unit.startsWith('°') || unit === '%' ? unit : ` ${unit}`) : ''}`;

  const showTechnical = (role === 'researcher' || role === 'agronomist') && technical && (
    technical.formula || technical.source || technical.delta || technical.extra
  );

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        className={`je-metric-tile je-tone-${tone}`}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${displayVal} (${statusLabel})`}
      >
        <div className="je-metric-tile-top">
          <span className="je-metric-icon-box" aria-hidden="true">
            <IconComp size={18} />
          </span>
          <span className="je-metric-tap-hint" aria-hidden="true">
            <IconChevron size={14} />
          </span>
        </div>

        <div className="je-metric-value je-mono" dir="ltr">
          {displayVal}
        </div>

        <div className="je-metric-label">{label}</div>
      </button>

      {open ? (
        <div
          className="je-sheet-backdrop"
          onClick={() => setOpen(false)}
          role="presentation"
        >
          <div
            className="je-sheet-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="je-sheet-handle" aria-hidden="true" />

            <div className="je-sheet-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span className={`je-metric-icon-box je-tone-${tone}`} aria-hidden="true">
                  <IconComp size={20} />
                </span>
                <div>
                  <h4 className="je-sheet-title">{label}</h4>
                  <div className="je-sheet-val-row">
                    <span className="je-sheet-big-val je-mono" dir="ltr">{displayVal}</span>
                    <span className={`je-status-pill je-tone-${tone}`}>
                      <span className="je-status-dot" aria-hidden="true" />
                      <span>{statusLabel}</span>
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="je-sheet-close"
                aria-label={isAr ? 'إغلاق' : 'Close'}
                onClick={() => setOpen(false)}
              >
                <IconClose size={16} />
              </button>
            </div>

            {summaryText ? (
              <p className="je-sheet-summary">{summaryText}</p>
            ) : null}

            {/* Threshold Scale Bar */}
            {evalRes.segments && evalRes.segments.length > 0 ? (
              <div className="je-threshold-block" dir="ltr">
                <div className="je-threshold-head">
                  <span>{isAr ? 'مقياس العتبات' : 'Threshold Scale'}</span>
                  <span className="je-mono">
                    {evalRes.min}{evalRes.unitLabel} — {evalRes.max}{evalRes.unitLabel}
                  </span>
                </div>
                <div className="je-threshold-track">
                  <div className="je-threshold-segments">
                    {evalRes.segments.map((seg, idx) => (
                      <div
                        key={idx}
                        className={`je-threshold-seg je-seg-${seg.tone}`}
                        style={{ width: `${seg.pct}%` }}
                        title={seg.label}
                      />
                    ))}
                  </div>
                  {displayVal !== '—' ? (
                    <div
                      className={`je-threshold-marker je-tone-${tone}`}
                      style={{ left: `${evalRes.pct}%` }}
                    />
                  ) : null}
                </div>
                <div className="je-threshold-labels">
                  {evalRes.segments.map((seg, idx) => (
                    <span key={idx} style={{ width: `${seg.pct}%` }}>
                      {seg.label}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Technical Context for Agronomist & Researcher */}
            {showTechnical ? (
              <div className="je-tech-box">
                <div className="je-tech-title">
                  {isAr ? 'السياق العلمي والتقني' : 'Technical Context'}
                </div>
                <dl className="je-tech-list">
                  {technical.source ? (
                    <div className="je-tech-item">
                      <dt>{isAr ? 'المصدر' : 'Source'}</dt>
                      <dd>{technical.source}</dd>
                    </div>
                  ) : null}
                  {technical.formula ? (
                    <div className="je-tech-item">
                      <dt>{isAr ? 'المعادلة' : 'Formula'}</dt>
                      <dd className="je-mono" dir="ltr">{technical.formula}</dd>
                    </div>
                  ) : null}
                  {technical.delta ? (
                    <div className="je-tech-item">
                      <dt>{isAr ? 'التغير المتوقع' : 'Forecast Delta'}</dt>
                      <dd className="je-mono" dir="ltr">{technical.delta}</dd>
                    </div>
                  ) : null}
                  {technical.extra ? (
                    <div className="je-tech-item">
                      <dt>{isAr ? 'تفاصيل' : 'Details'}</dt>
                      <dd>{technical.extra}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
