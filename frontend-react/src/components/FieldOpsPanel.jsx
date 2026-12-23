import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { JordanEyeApi, extractErrorMessage } from '../api/client';
import { IconAlert, IconSpinner } from './Icons';
import MetricTile, { MetricTileGrid } from './MetricTile';

export default function FieldOpsPanel({ onSelectCoordinates }) {
  const { t, isAr, role, setSelectedLocation } = useApp();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      if (role === 'agronomist') {
        setItems(await JordanEyeApi.getAssignments());
      } else if (role === 'researcher') {
        setItems(await JordanEyeApi.getRegionalStudies());
      } else {
        setItems(await JordanEyeApi.getFarms());
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Could not load records.'));
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [role]);

  const title =
    role === 'agronomist'
      ? t('assignmentsTitle')
      : role === 'researcher'
      ? t('regionalStudiesTitle')
      : t('farmsTitle');

  return (
    <section className="je-card">
      <div className="je-card-head">
        <h3 className="je-card-title">{title}</h3>
        <button type="button" className="je-btn subtle" disabled={loading} onClick={loadData}>
          {loading ? <IconSpinner size={14} /> : null}
          <span>{loading ? '...' : 'Refresh'}</span>
        </button>
      </div>

      {error ? (
        <div className="je-alert warning" style={{ marginBottom: 10 }}>
          <IconAlert size={16} />
          <span>{error}</span>
        </div>
      ) : null}

      <div style={{ marginBottom: 12 }}>
        <MetricTileGrid>
          <MetricTile
            kind="generic"
            label={isAr ? 'إجمالي السجلات' : 'Total Records'}
            value={items.length}
            numericValue={Math.min(100, items.length * 10)}
            toneOverride="teal"
            statusOverride={title}
            summaryOverride={
              isAr
                ? `يتم عرض السجلات النشطة لقسم ${title} من قاعدة البيانات.`
                : `Active ${title} records retrieved from FastAPI.`
            }
          />
          {role === 'agronomist' ? (
            <MetricTile
              kind="severity"
              label={isAr ? 'حالات عاجلة' : 'Urgent Visits'}
              value={items.filter((x) => (x.priority_level || x.priority) === 'URGENT').length}
              numericValue={items.some((x) => (x.priority_level || x.priority) === 'URGENT') ? 75 : 10}
              toneOverride={items.some((x) => (x.priority_level || x.priority) === 'URGENT') ? 'red' : 'green'}
              statusOverride={items.some((x) => (x.priority_level || x.priority) === 'URGENT') ? (isAr ? 'يتطلب تدخل' : 'Action Needed') : (isAr ? 'مستقر' : 'Routine')}
              summaryOverride={
                isAr
                  ? 'عدد الزيارات الميدانية ذات الأولوية العاجلة المجدولة للمهندس.'
                  : 'Scheduled field visits marked URGENT requiring immediate inspection.'
              }
            />
          ) : null}
          {role === 'researcher' && items.length > 0 ? (
            <MetricTile
              kind="ndvi"
              label={isAr ? 'متوسط NDVI' : 'Avg NDVI'}
              value={(
                items.reduce((acc, r) => acc + (Number(r.mean_ndvi) || 0), 0) /
                Math.max(1, items.filter((r) => r.mean_ndvi != null).length)
              ).toFixed(2)}
              numericValue={
                items.reduce((acc, r) => acc + (Number(r.mean_ndvi) || 0), 0) /
                Math.max(1, items.filter((r) => r.mean_ndvi != null).length)
              }
              technical={{ source: 'REGIONAL_DROUGHT_STUDY' }}
            />
          ) : null}
        </MetricTileGrid>
      </div>

      {items.length === 0 ? (
        <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)' }}>{t('noRecords')}</p>
      ) : role === 'agronomist' ? (
        <div className="je-table-wrap">
          <table className="je-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Farm</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Visit Date</th>
              </tr>
            </thead>
            <tbody>
              {items.slice(0, 25).map((r, i) => (
                <tr key={r.assignment_id || i}>
                  <td className="je-mono">{r.assignment_id || '—'}</td>
                  <td>{r.farm_id || '—'}</td>
                  <td>{r.priority_level || r.priority || 'ROUTINE'}</td>
                  <td>{r.visit_status || r.status || 'PENDING'}</td>
                  <td className="je-mono">{r.scheduled_visit_date || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : role === 'researcher' ? (
        <div className="je-table-wrap">
          <table className="je-table">
            <thead>
              <tr>
                <th>Region</th>
                <th>Mean NDVI</th>
                <th>Mean VCI</th>
                <th>ET0</th>
                <th>Severity</th>
                <th>Trend</th>
              </tr>
            </thead>
            <tbody>
              {items.slice(0, 25).map((r, i) => (
                <tr key={r.study_id || i}>
                  <td>{r.region || r.region_name || '—'}</td>
                  <td className="je-mono">{r.mean_ndvi ?? '—'}</td>
                  <td className="je-mono">{r.mean_vci ?? '—'}</td>
                  <td className="je-mono">{r.evapotranspiration_et0 ?? '—'}</td>
                  <td className="je-mono">{r.drought_severity_index ?? '—'}</td>
                  <td>{r.predicted_trend || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="je-table-wrap">
          <table className="je-table">
            <thead>
              <tr>
                <th>Farm</th>
                <th>Region</th>
                <th>Crop</th>
                <th>Area (dunums)</th>
                <th>Coordinates</th>
              </tr>
            </thead>
            <tbody>
              {items.slice(0, 25).map((f, i) => (
                <tr
                  key={f.farm_id || i}
                  style={{ cursor: f.center_lat != null ? 'pointer' : 'default' }}
                  onClick={() => {
                    if (f.center_lat != null && f.center_lon != null) {
                      setSelectedLocation((prev) => ({
                        ...prev,
                        region_key: f.region || prev.region_key,
                        lat: Number(f.center_lat),
                        lon: Number(f.center_lon),
                      }));
                      if (onSelectCoordinates) {
                        onSelectCoordinates({ lat: Number(f.center_lat), lon: Number(f.center_lon), region: f.region });
                      }
                    }
                  }}
                >
                  <td><strong>{f.farm_name || f.farm_id}</strong></td>
                  <td>{f.region || '—'}</td>
                  <td>{f.crop_type || '—'}</td>
                  <td className="je-mono">{f.area_dunums ?? '—'}</td>
                  <td className="je-mono" dir="ltr">
                    {f.center_lat != null ? `${Number(f.center_lat).toFixed(4)}, ${Number(f.center_lon).toFixed(4)}` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
