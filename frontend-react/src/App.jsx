import React, { useEffect, useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { JordanEyeApi, extractErrorMessage } from './api/client';
import InteractiveMap from './components/InteractiveMap';
import DroughtAnalysisPanel from './components/DroughtAnalysisPanel';
import DiseaseDetectionPanel from './components/DiseaseDetectionPanel';
import ModelAuditPanel from './components/ModelAuditPanel';
import FieldOpsPanel from './components/FieldOpsPanel';
import { IconActivity, IconGlobe, IconLeaf, IconMoon, IconSatellite, IconShield, IconSun } from './components/Icons';

function DashboardShell() {
  const { theme, toggleTheme, toggleLang, t, role, setRole, selectedLocation, apiHealth } = useApp();
  const [activeTab, setActiveTab] = useState('overview');

  const [forecast15d, setForecast15d] = useState(null);
  const [forecast30d, setForecast30d] = useState(null);
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastError, setForecastError] = useState(null);

  const [locationResult, setLocationResult] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [locationError, setLocationError] = useState(null);

  const runDualForecast = async (regionKey = selectedLocation.region_key) => {
    setForecastLoading(true);
    setForecastError(null);
    try {
      const [res15, res30] = await Promise.all([
        JordanEyeApi.runForecast({ region: regionKey, horizon: '15d', stepsAhead: 3, horizonDays: 15 }),
        JordanEyeApi.runForecast({ region: regionKey, horizon: '1m', stepsAhead: 6, horizonDays: 30 }),
      ]);
      setForecast15d(res15);
      setForecast30d(res30);
    } catch (err) {
      setForecastError(extractErrorMessage(err, 'Forecast request failed.'));
    } finally {
      setForecastLoading(false);
    }
  };

  const runLocationAnalysis = async ({ lat, lon, region }) => {
    setAnalyzing(true);
    setLocationError(null);
    try {
      const res = await JordanEyeApi.analyzeLocation({
        lat,
        lon,
        region,
        stepsAhead: 3,
        role,
      });
      setLocationResult(res);
    } catch (err) {
      setLocationError(extractErrorMessage(err, 'Location analysis failed.'));
    } finally {
      setAnalyzing(false);
    }
  };

  useEffect(() => {
    runDualForecast(selectedLocation.region_key);
  }, [selectedLocation.region_key]);

  const showMap = activeTab === 'overview' || activeTab === 'ops';

  return (
    <div className="je-app-shell">
      <header className="je-topbar">
        <div className="je-brand">
          <div className="je-brand-mark">
            <IconSatellite size={18} />
          </div>
          <div>
            <h1 className="je-brand-title">{t('appName')}</h1>
            <p className="je-brand-sub">{t('appSub')}</p>
          </div>
        </div>

        <div className="je-topbar-controls">
          {/* Role Switcher */}
          <div className="je-segmented" role="group" aria-label="Role">
            {[
              { id: 'farmer', label: t('roleFarmer') },
              { id: 'researcher', label: t('roleResearcher') },
              { id: 'agronomist', label: t('roleAgronomist') },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`je-seg-btn ${role === item.id ? 'active' : ''}`}
                onClick={() => setRole(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <span className={`je-badge ${apiHealth.online ? 'emerald' : 'warning'}`}>
            {apiHealth.online ? t('apiOnline') : t('apiOffline')}
          </span>

          <button type="button" className="je-btn" onClick={toggleLang}>
            <IconGlobe size={15} />
            <span>{t('langToggle')}</span>
          </button>

          <button type="button" className="je-btn" onClick={toggleTheme}>
            {theme === 'light' ? <IconMoon size={15} /> : <IconSun size={15} />}
            <span>{theme === 'light' ? t('themeDark') : t('themeLight')}</span>
          </button>
        </div>
      </header>

      <nav className="je-nav-tabs" aria-label="Sections">
        <button
          type="button"
          className={`je-tab-btn ${activeTab === 'overview' ? 'active' : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          <IconActivity size={15} />
          <span>{t('tabOverview')}</span>
        </button>

        <button
          type="button"
          className={`je-tab-btn ${activeTab === 'disease' ? 'active' : ''}`}
          onClick={() => setActiveTab('disease')}
        >
          <IconLeaf size={15} />
          <span>{t('tabDisease')}</span>
        </button>

        <button
          type="button"
          className={`je-tab-btn ${activeTab === 'audit' ? 'active' : ''}`}
          onClick={() => setActiveTab('audit')}
        >
          <IconShield size={15} />
          <span>{t('tabAudit')}</span>
        </button>

        <button
          type="button"
          className={`je-tab-btn ${activeTab === 'ops' ? 'active' : ''}`}
          onClick={() => setActiveTab('ops')}
        >
          <IconSatellite size={15} />
          <span>{t('tabFieldOps')}</span>
        </button>
      </nav>

      <main className={`je-workbench ${showMap ? '' : 'single-col'}`}>
        {activeTab === 'overview' ? (
          <DroughtAnalysisPanel
            forecast15d={forecast15d}
            forecast30d={forecast30d}
            locationResult={locationResult}
            forecastLoading={forecastLoading}
            forecastError={forecastError}
            locationError={locationError}
            onRunForecast={() => runDualForecast(selectedLocation.region_key)}
          />
        ) : null}

        {activeTab === 'disease' ? <DiseaseDetectionPanel /> : null}

        {activeTab === 'audit' ? <ModelAuditPanel /> : null}

        {activeTab === 'ops' ? <FieldOpsPanel onSelectCoordinates={runLocationAnalysis} /> : null}

        {showMap ? (
          <InteractiveMap onAnalyzeClick={runLocationAnalysis} analyzing={analyzing} />
        ) : null}
      </main>

      <footer className="je-footer">
        <span>{t('footerText')}</span>
        <span className="je-mono">Sentinel-2 L2A + FAO-56 + MobileNetV3</span>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <DashboardShell />
    </AppProvider>
  );
}
