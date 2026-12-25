import axios from 'axios';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL || 'https://jordans-eye.fly.dev').replace(/\/+$/, '');

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 90000,
  headers: {
    Accept: 'application/json',
  },
});

api.interceptors.request.use((config) => {
  try {
    const raw = localStorage.getItem('je_react_session');
    if (raw) {
      const sess = JSON.parse(raw);
      if (sess?.token) {
        config.headers.Authorization = `Bearer ${sess.token}`;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return config;
});

export function extractErrorMessage(err, fallback = 'Request failed') {
  if (!err) return fallback;
  if (err.response?.data?.detail) {
    const d = err.response.data.detail;
    return typeof d === 'string' ? d : JSON.stringify(d);
  }
  if (err.response?.data?.message) return String(err.response.data.message);
  if (err.message) return err.message;
  return fallback;
}

export const JordanEyeApi = {
  async getHealth() {
    const { data } = await api.get('/api/health');
    return data;
  },

  async getZones() {
    const { data } = await api.get('/api/satellite/zones');
    return data;
  },

  async getLatestImagery({ lat, lon, mode = 'rgb', daysBack = 30, signal }) {
    const { data } = await api.get('/api/satellite/latest-imagery', {
      params: { lat, lon, mode, days_back: daysBack },
      signal,
    });
    return data;
  },

  async runForecast({ region, horizon = '1m', stepsAhead = 6, horizonDays = 30 }) {
    const { data } = await api.post('/api/satellite/forecast', {
      region,
      horizon,
      steps_ahead: stepsAhead,
      horizon_days: horizonDays,
    });
    return data;
  },

  async analyzeLocation({ lat, lon, region, farmId = null, stepsAhead = 1, role = 'farmer' }) {
    const { data } = await api.post(
      '/api/satellite/analyze-location',
      {
        lat: Number(lat),
        lon: Number(lon),
        region: region || null,
        farm_id: farmId || null,
        steps_ahead: stepsAhead,
      },
      { params: { role } }
    );
    return data;
  },

  async diagnoseDisease({ file, cropType, farmId }) {
    const formData = new FormData();
    formData.append('file', file);
    if (cropType) formData.append('crop_type', cropType);
    if (farmId) formData.append('farm_id', farmId);
    const { data } = await api.post('/api/disease/diagnose', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    });
    return data;
  },

  async getAuditSummary(params = {}) {
    const { data } = await api.get('/api/audit/summary', { params });
    return data;
  },

  async getFarms(params = {}) {
    const { data } = await api.get('/api/farms', { params });
    return Array.isArray(data) ? data : data?.items || [];
  },

  async getAssignments(params = {}) {
    const { data } = await api.get('/api/assignments', { params });
    return Array.isArray(data) ? data : data?.items || [];
  },

  async getRegionalStudies(params = {}) {
    const { data } = await api.get('/api/regional-studies', { params });
    return Array.isArray(data) ? data : data?.items || [];
  },

  async login({ identifier, password }) {
    const { data } = await api.post('/api/auth/login', {
      email_or_phone: identifier,
      password,
    });
    return data;
  },
};

export default api;
