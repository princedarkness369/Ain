import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { JordanEyeApi, extractErrorMessage } from '../api/client';
import { IconAlert, IconShield, IconSpinner } from './Icons';
import MetricTile, { MetricTileGrid } from './MetricTile';

export default function ModelAuditPanel() {
  const { t, isAr, selectedLocation } = useApp();
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const loadAudit = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await JordanEyeApi.getAuditSummary({ region: selectedLocation?.region_key });
      setAudit(res);
    } catch (err) {
      setError(extractErrorMessage(err, 'Failed to fetch audit summary.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAudit();
  }, [selectedLocation?.region_key]);

  const satModel = audit?.models?.satellite_drought || {};
  const disModel = audit?.models?.leaf_disease || {};
  const latestReports = audit?.latest_reports || {};
  const irrAudit = audit?.irrigation_audit || {};
  const benchmarks = Array.isArray(satModel?.artifact_meta?.benchmarks)
    ? satModel.artifact_meta.benchmarks
    : [];

  return (
    <div className="je-panel-stack">
      <section className="je-card">
        <div className="je-card-head">
          <h3 className="je-card-title">
            <IconShield size={17} />
            <span>{t('auditTitle')}</span>
          </h3>
          <button type="button" className="je-btn subtle" disabled={loading} onClick={loadAudit}>
            {loading ? <IconSpinner size={14} /> : null}
            <span>{t('refreshAudit')}</span>
          </button>
        </div>

        {error ? (
          <div className="je-alert danger" style={{ marginBottom: 12 }}>
            <IconAlert size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        {audit ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <MetricTileGrid>
              <MetricTile
                kind="generic"
                label={t('droughtModel')}
                value={satModel.loaded ? (isAr ? 'نشط' : 'Loaded') : (isAr ? 'متوقف' : 'Offline')}
                toneOverride={satModel.loaded ? 'green' : 'red'}
                statusOverride={satModel.ml_status || 'VERIFIED'}
                summaryOverride={satModel.model_name || 'StackingLevelDeltaForecaster'}
                technical={{
                  source: satModel.artifact || 'drought_forecaster_v2.joblib',
                  extra: satModel.architecture,
                }}
              />
              <MetricTile
                kind="generic"
                label={t('featureCount5d')}
                value={satModel.n_features_5d ?? 129}
                numericValue={100}
                toneOverride="blue"
                statusOverride="Track A (+5d)"
                summaryOverride={
                  isAr
                    ? 'عدد الميزات المواءمة لنموذج التنبؤ قصير المدى لـ 6 متغيرات.'
                    : 'Aligned input features for Track A 5-day continuous physical/spectral forecasting.'
                }
              />
              <MetricTile
                kind="generic"
                label={t('featureCountMonthly')}
                value={satModel.n_features_monthly ?? 102}
                numericValue={100}
                toneOverride="teal"
                statusOverride="Track B (MIDAS)"
                summaryOverride={
                  isAr
                    ? 'عدد ميزات MIDAS الشهرية للتنبؤ بمؤشر VCI لشهر وشهرين.'
                    : 'Aligned MIDAS intra-month features for +1m and +2m VCI forecasting.'
                }
              />
              <MetricTile
                kind="confidence"
                label={t('diseaseModel')}
                value={disModel.val_acc != null ? (Number(disModel.val_acc) * 100).toFixed(1) : (disModel.class_count ?? '—')}
                numericValue={disModel.val_acc != null ? Number(disModel.val_acc) * 100 : 85}
                unit={disModel.val_acc != null ? '%' : ''}
                toneOverride={disModel.loaded ? 'green' : 'amber'}
                statusOverride={`${disModel.class_count ?? 0} classes`}
                summaryOverride={disModel.model_name || 'PlantDiseaseNet (MobileNetV3)'}
                technical={{
                  source: disModel.model_version || 'plant_disease_model.pt',
                  extra: `Device: ${disModel.device || 'cpu'}`,
                }}
              />
            </MetricTileGrid>

            <div>
              <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem' }}>{t('latestDbReports')}</h4>
              <div className="je-table-wrap">
                <table className="je-table">
                  <thead>
                    <tr>
                      <th>Table / Pipeline</th>
                      <th>Persisted</th>
                      <th>Report ID</th>
                      <th>Freshness</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><strong>PIXEL_LIVE</strong></td>
                      <td>{latestReports.pixel_live?.persisted_in_db ? 'Yes' : 'No'}</td>
                      <td className="je-mono">{latestReports.pixel_live?.report_id || '—'}</td>
                      <td>{latestReports.pixel_live?.data_freshness || '—'}</td>
                      <td className="je-mono">
                        NDVI: {latestReports.pixel_live?.ndvi ?? '—'} · VCI: {latestReports.pixel_live?.vci ?? '—'}
                      </td>
                    </tr>
                    <tr>
                      <td><strong>DISEASE_DIAGNOSIS</strong></td>
                      <td>{latestReports.disease_diagnosis?.persisted_in_db ? 'Yes' : 'No'}</td>
                      <td className="je-mono">{latestReports.disease_diagnosis?.report_id || '—'}</td>
                      <td>{latestReports.disease_diagnosis?.data_freshness || '—'}</td>
                      <td>{latestReports.disease_diagnosis?.predicted_disease || '—'}</td>
                    </tr>
                    <tr>
                      <td><strong>REGIONAL_DROUGHT_STUDY</strong></td>
                      <td>{latestReports.regional_study?.study_id || latestReports.regional_study?.report_id ? 'Yes' : 'No'}</td>
                      <td className="je-mono">{latestReports.regional_study?.report_id || '—'}</td>
                      <td>{latestReports.regional_study?.region || '—'}</td>
                      <td className="je-mono">Mean NDVI: {latestReports.regional_study?.mean_ndvi ?? '—'}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {benchmarks.length > 0 ? (
              <div>
                <h4 style={{ margin: '0 0 8px', fontSize: '0.9rem' }}>{t('benchmarksTitle')}</h4>
                <div className="je-table-wrap">
                  <table className="je-table">
                    <thead>
                      <tr>
                        {Object.keys(benchmarks[0]).map((col) => (
                          <th key={col}>{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {benchmarks.map((row, idx) => (
                        <tr key={idx}>
                          {Object.keys(benchmarks[0]).map((col) => (
                            <td key={col} className="je-mono">
                              {row[col] != null ? String(row[col]) : '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {irrAudit?.model_name ? (
              <div className="je-alert emerald">
                <div>
                  <strong>{t('irrigationEngine')}:</strong> {irrAudit.model_name}
                  {Array.isArray(irrAudit.backend_interventions) && irrAudit.backend_interventions[0] ? (
                    <div style={{ marginTop: 4, fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
                      {isAr
                        ? irrAudit.backend_interventions[0].what_changed_ar
                        : irrAudit.backend_interventions[0].what_changed_en}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
