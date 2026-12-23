import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { FALLBACK_ZONES, TRANSLATIONS } from '../i18n/translations';
import { JordanEyeApi } from '../api/client';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem('je_react_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [lang, setLang] = useState(() => {
    const saved = localStorage.getItem('je_react_lang');
    return saved === 'en' ? 'en' : 'ar';
  });

  const [role, setRole] = useState(() => {
    const saved = localStorage.getItem('je_react_role');
    return ['farmer', 'researcher', 'agronomist'].includes(saved) ? saved : 'farmer';
  });

  const [zones, setZones] = useState(FALLBACK_ZONES);
  const [selectedLocation, setSelectedLocation] = useState({
    region_key: 'Irbid_Wadi_Rayan',
    governorate: 'Irbid',
    governorate_ar: 'إربد',
    zone_name: 'Wadi Rayan',
    ar_name: 'إربد - وادي الريان',
    lat: 32.39283,
    lon: 35.5872,
  });

  const [apiHealth, setApiHealth] = useState({ online: false, checking: true, detail: null });
  const [session, setSession] = useState(() => {
    try {
      const raw = localStorage.getItem('je_react_session');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('je_react_theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('je_react_lang', lang);
  }, [lang]);

  useEffect(() => {
    localStorage.setItem('je_react_role', role);
  }, [role]);

  useEffect(() => {
    let active = true;
    JordanEyeApi.getHealth()
      .then((res) => {
        if (active) setApiHealth({ online: true, checking: false, detail: res });
      })
      .catch(() => {
        if (active) setApiHealth({ online: false, checking: false, detail: null });
      });

    JordanEyeApi.getZones()
      .then((res) => {
        if (active && Array.isArray(res?.zones) && res.zones.length > 0) {
          setZones(res.zones);
        }
      })
      .catch(() => {
        // Keep FALLBACK_ZONES
      });

    return () => {
      active = false;
    };
  }, []);

  const t = useMemo(() => {
    const dict = TRANSLATIONS[lang] || TRANSLATIONS.en;
    return (key) => dict[key] || TRANSLATIONS.en[key] || key;
  }, [lang]);

  const toggleTheme = () => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  const toggleLang = () => setLang((prev) => (prev === 'ar' ? 'en' : 'ar'));

  const saveSession = (nextSess) => {
    setSession(nextSess);
    if (nextSess) {
      localStorage.setItem('je_react_session', JSON.stringify(nextSess));
      if (['farmer', 'researcher', 'agronomist'].includes(nextSess.role)) {
        setRole(nextSess.role);
      }
    } else {
      localStorage.removeItem('je_react_session');
    }
  };

  const value = {
    theme,
    toggleTheme,
    lang,
    toggleLang,
    isAr: lang === 'ar',
    t,
    role,
    setRole,
    zones,
    selectedLocation,
    setSelectedLocation,
    apiHealth,
    session,
    saveSession,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
