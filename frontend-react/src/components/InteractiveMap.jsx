import React, { useEffect, useRef, useState } from 'react';
import { CircleMarker, MapContainer, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { useApp } from '../context/AppContext';
import { JordanEyeApi, extractErrorMessage } from '../api/client';
import { IconAlert, IconLayers, IconMapPin, IconSpinner } from './Icons';

function MapViewportSync({ lat, lon }) {
  const map = useMap();
  useEffect(() => {
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      map.flyTo([lat, lon], Math.max(map.getZoom(), 11), { duration: 0.9 });
    }
  }, [lat, lon, map]);
  return null;
}

function MapClickHandler({ onPick }) {
  useMapEvents({
    click(e) {
      onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

export default function InteractiveMap({ onAnalyzeClick, analyzing }) {
  const { t, isAr, zones, selectedLocation, setSelectedLocation } = useApp();

  const [basemapProvider, setBasemapProvider] = useState('satellite'); // 'satellite' | 'streets'
  const [layerMode, setLayerMode] = useState('basemap'); // 'basemap' | 'rgb' | 'ndvi'
  const [opacity, setOpacity] = useState(85);
  const [s2Data, setS2Data] = useState(null);
  const [s2Loading, setS2Loading] = useState(false);
  const [s2Error, setS2Error] = useState(null);
  const [latInput, setLatInput] = useState(String(selectedLocation.lat));
  const [lonInput, setLonInput] = useState(String(selectedLocation.lon));

  const abortRef = useRef(null);

  useEffect(() => {
    setLatInput(Number(selectedLocation.lat).toFixed(5));
    setLonInput(Number(selectedLocation.lon).toFixed(5));
  }, [selectedLocation.lat, selectedLocation.lon]);

  useEffect(() => {
    if (layerMode === 'basemap') {
      if (abortRef.current) abortRef.current.abort();
      setS2Loading(false);
      setS2Data(null);
      return;
    }

    if (abortRef.current) abortRef.current.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setS2Loading(true);
    setS2Error(null);

    JordanEyeApi.getLatestImagery({
      lat: selectedLocation.lat,
      lon: selectedLocation.lon,
      mode: layerMode,
      daysBack: 30,
      signal: ac.signal,
    })
      .then((res) => {
        if (!res?.tile_url) {
          throw new Error(t('sentinelUnavailable'));
        }
        setS2Data(res);
        setS2Loading(false);
        setS2Error(null);
      })
      .catch((err) => {
        if (err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
        const status = err?.response?.status;
        const msg = status === 404 ? t('noClearScene') : `${t('sentinelUnavailable')} (${extractErrorMessage(err, '')})`;
        setS2Data(null);
        setS2Loading(false);
        setLayerMode('basemap');
        setS2Error(msg);
      });

    return () => ac.abort();
  }, [layerMode, selectedLocation.lat, selectedLocation.lon]);

  const handleZoneChange = (regionKey) => {
    const found = zones.find((z) => z.region_key === regionKey);
    if (found) {
      setSelectedLocation(found);
    }
  };

  const handleCoordApply = (e) => {
    e.preventDefault();
    const latN = parseFloat(latInput);
    const lonN = parseFloat(lonInput);
    if (!Number.isFinite(latN) || !Number.isFinite(lonN)) return;
    setSelectedLocation((prev) => ({
      ...prev,
      region_key: prev.region_key,
      lat: latN,
      lon: lonN,
    }));
  };

  const handleMapClick = (lat, lon) => {
    setSelectedLocation((prev) => ({
      ...prev,
      lat: Number(lat.toFixed(5)),
      lon: Number(lon.toFixed(5)),
    }));
  };

  const cloudText =
    s2Data && s2Data.cloud_pct != null
      ? Number(s2Data.cloud_pct).toFixed(1).replace(/\.0$/, '')
      : '—';

  const metaBadgeText = s2Data
    ? isAr
      ? `${t('imageryLabel')}: ${s2Data.capture_date} | ${t('cloudLabel')}: ${cloudText}% | ${s2Data.resolution_m || 10}م (Sentinel-2)`
      : `${t('imageryLabel')}: ${s2Data.capture_date} | ${t('cloudLabel')}: ${cloudText}% | ${s2Data.resolution_m || 10}m (Sentinel-2)`
    : '';

  return (
    <aside className="je-card je-map-card" aria-label={t('interactiveMap')}>
      <div className="je-card-head" style={{ marginBottom: 4 }}>
        <h2 className="je-card-title">
          <IconMapPin size={17} />
          <span>{t('interactiveMap')}</span>
        </h2>
        <span className="je-badge emerald je-mono" dir="ltr">
          {Number(selectedLocation.lat).toFixed(4)}°N, {Number(selectedLocation.lon).toFixed(4)}°E
        </span>
      </div>

      <div className="je-field">
        <label htmlFor="je-zone-select">{t('governorateZone')}</label>
        <select
          id="je-zone-select"
          className="je-select"
          value={selectedLocation.region_key || ''}
          onChange={(e) => handleZoneChange(e.target.value)}
        >
          {zones.map((z) => (
            <option key={z.region_key} value={z.region_key}>
              {isAr ? z.ar_name || `${z.governorate_ar} - ${z.zone_name}` : `${z.governorate} - ${z.zone_name}`}
            </option>
          ))}
        </select>
      </div>

      <form className="je-form-row" onSubmit={handleCoordApply}>
        <div className="je-field">
          <label htmlFor="je-lat-in">{t('latitude')}</label>
          <input
            id="je-lat-in"
            className="je-input je-mono"
            dir="ltr"
            value={latInput}
            onChange={(e) => setLatInput(e.target.value)}
          />
        </div>
        <div className="je-field">
          <label htmlFor="je-lon-in">{t('longitude')}</label>
          <input
            id="je-lon-in"
            className="je-input je-mono"
            dir="ltr"
            value={lonInput}
            onChange={(e) => setLonInput(e.target.value)}
          />
        </div>
        <button
          type="button"
          className="je-btn primary"
          disabled={analyzing}
          onClick={() => {
            const latN = parseFloat(latInput);
            const lonN = parseFloat(lonInput);
            if (Number.isFinite(latN) && Number.isFinite(lonN)) {
              onAnalyzeClick({ lat: latN, lon: lonN, region: selectedLocation.region_key });
            } else {
              onAnalyzeClick({ lat: selectedLocation.lat, lon: selectedLocation.lon, region: selectedLocation.region_key });
            }
          }}
        >
          {analyzing ? <IconSpinner size={14} /> : null}
          <span>{analyzing ? t('analyzing') : t('analyzeLocation')}</span>
        </button>
      </form>

      <div className="je-map-wrapper">
        <MapContainer
          center={[selectedLocation.lat, selectedLocation.lon]}
          zoom={10}
          scrollWheelZoom
          style={{ height: '100%', width: '100%' }}
        >
          <MapViewportSync lat={selectedLocation.lat} lon={selectedLocation.lon} />
          <MapClickHandler onPick={handleMapClick} />

          {/* High-Resolution Satellite (Esri World Imagery) or Streets/Terrain (CartoDB Voyager) */}
          {basemapProvider === 'streets' ? (
            <TileLayer
              key="cartodb-voyager"
              url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
              subdomains="abcd"
              attribution="CartoDB Voyager"
              maxZoom={20}
            />
          ) : (
            <TileLayer
              key="esri-world-imagery"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              attribution="Esri World Imagery"
              maxZoom={19}
            />
          )}

          {/* Live Sentinel-2 Overlay (RGB or NDVI via GEE getMapId) */}
          {(layerMode === 'rgb' || layerMode === 'ndvi') && s2Data?.tile_url ? (
            <TileLayer
              key={`${layerMode}-${s2Data.tile_url}`}
              url={s2Data.tile_url}
              opacity={opacity / 100}
              zIndex={250}
              maxNativeZoom={14}
              maxZoom={19}
              attribution={s2Data.source || 'Sentinel-2 L2A (GEE)'}
            />
          ) : null}

          {/* 24 Jordan Zones Markers */}
          {zones.map((z) => {
            const isSelected = z.region_key === selectedLocation.region_key;
            return (
              <CircleMarker
                key={z.region_key}
                center={[z.lat, z.lon]}
                radius={isSelected ? 8 : 5}
                pathOptions={{
                  color: isSelected ? '#ffffff' : '#10a37f',
                  weight: isSelected ? 2.5 : 1.5,
                  fillColor: isSelected ? '#10a37f' : '#34d399',
                  fillOpacity: isSelected ? 0.95 : 0.7,
                }}
                eventHandlers={{
                  click: () => setSelectedLocation(z),
                }}
              >
                <Popup>
                  <div style={{ fontSize: '0.82rem' }}>
                    <strong>{isAr ? z.ar_name : `${z.governorate} - ${z.zone_name}`}</strong>
                    <div className="je-mono" dir="ltr">
                      {z.lat.toFixed(4)}, {z.lon.toFixed(4)}
                    </div>
                  </div>
                </Popup>
              </CircleMarker>
            );
          })}

          {/* Custom Clicked Point Marker */}
          <CircleMarker
            center={[selectedLocation.lat, selectedLocation.lon]}
            radius={6}
            pathOptions={{ color: '#f59e0b', weight: 2, fillColor: '#fbbf24', fillOpacity: 0.9 }}
          />
        </MapContainer>

        {/* Sentinel-2 Layer Switcher Control */}
        <div
          className="je-s2-overlay-ctrl"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <div className="je-s2-pills" role="group" aria-label={t('interactiveMap')}>
            <button
              type="button"
              className={`je-s2-pill ${layerMode === 'basemap' && basemapProvider === 'satellite' ? 'active' : ''}`}
              onClick={() => {
                setS2Error(null);
                setBasemapProvider('satellite');
                setLayerMode('basemap');
              }}
            >
              <IconLayers size={12} />
              <span>{t('basemapHighRes')}</span>
            </button>
            <button
              type="button"
              className={`je-s2-pill ${layerMode === 'basemap' && basemapProvider === 'streets' ? 'active' : ''}`}
              onClick={() => {
                setS2Error(null);
                setBasemapProvider('streets');
                setLayerMode('basemap');
              }}
            >
              <span>{isAr ? 'شوارع (CartoDB)' : 'Streets (CartoDB)'}</span>
            </button>
            <button
              type="button"
              className={`je-s2-pill ${layerMode === 'rgb' ? 'active' : ''}`}
              onClick={() => setLayerMode('rgb')}
            >
              <span>{t('sentinelRgb')}</span>
            </button>
            <button
              type="button"
              className={`je-s2-pill ${layerMode === 'ndvi' ? 'active' : ''}`}
              onClick={() => setLayerMode('ndvi')}
            >
              <span>{t('sentinelNdvi')}</span>
            </button>
          </div>

          {s2Loading ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--brand-emerald)', fontWeight: 600 }}>
              <IconSpinner size={13} />
              <span>{t('loadingSentinel')}</span>
            </div>
          ) : null}

          {layerMode !== 'basemap' && !s2Loading ? (
            <div className="je-s2-slider-row">
              <label htmlFor="je-s2-opacity" style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                {t('opacity')}
              </label>
              <input
                id="je-s2-opacity"
                type="range"
                min="0"
                max="100"
                value={opacity}
                onChange={(e) => setOpacity(Number(e.target.value))}
                className="je-s2-slider"
              />
              <span className="je-mono" dir="ltr" style={{ minWidth: 34, textAlign: 'end' }}>
                {opacity}%
              </span>
            </div>
          ) : null}

          {layerMode === 'ndvi' && s2Data ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div className="je-s2-ndvi-bar" dir="ltr" />
              <div className="je-s2-ndvi-labels">
                <span>{t('bareSoil')}</span>
                <span>{t('denseVegetation')}</span>
              </div>
            </div>
          ) : null}

          {layerMode !== 'basemap' && metaBadgeText ? (
            <div className="je-s2-meta" dir={isAr ? 'rtl' : 'ltr'}>
              {metaBadgeText}
            </div>
          ) : null}

          {s2Error ? (
            <div className="je-s2-notice" role="alert">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                <IconAlert size={14} />
                <span>{s2Error}</span>
              </div>
              <button
                type="button"
                aria-label={t('dismiss')}
                onClick={() => setS2Error(null)}
                style={{ border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', fontWeight: 700 }}
              >
                ×
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
        {t('clickMapHint')}
      </p>
    </aside>
  );
}
