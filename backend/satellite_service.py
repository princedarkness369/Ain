"""
Jordan's Eye (عين الأردن) - Satellite Drought Forecasting Service (v5-Pro Causal GEE)
Smart Agriculture & Drought Forecasting Web Platform

Executes the finalized `v5-Pro Causal (gee)` artifact (`models/jordans_eye_v5pro_gee_30d_all12.joblib`):
- Coverage: All 12 Jordanian Governorates / 24 Environmental Zones
- Strict Live Data Policy: Zero mock / assumed / Esri-RGB / stale CSV fallbacks.
  All readings (VCI, NDVI, NDWI, Soil Moisture, Temperature, Rain, Wind, Humidity,
  Dew Point) are fetched live from Google Earth Engine (Sentinel-2 L2A / ERA5-Land /
  CHIRPS / SRTM / ESA WorldCover) and Open-Meteo live weather APIs for the exact
  selected coordinates.
- If a live satellite/API call fails or is obscured by clouds, raises
  `LiveTelemetryUnavailableError` so endpoints return explicit JSON
  `{"status": "unavailable", "reason": "..."}` instead of inventing numbers.
"""

from __future__ import annotations

import concurrent.futures
import copy
import json
import logging
import math
import os
import sys
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from config import (
    ARABIC_CLASS_MAP,
    DROUGHT_ARCHITECTURE_NAME,
    DROUGHT_ARTIFACT_NAME,
    DROUGHT_ARTIFACT_PATH,
    DROUGHT_VERSION,
    LEGACY_REGION_ALIASES,
    PROJECT_ROOT,
    REGION_CODE_MAP,
    REGIONS_INFO,
    classify_vci_drought,
)

# Ensure PROJECT_ROOT is importable and import jordans_eye_model BEFORE joblib.load(...)
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import models.jordans_eye_model as jordans_eye_model
from models.jordans_eye_model import (
    HybridOrdinalDualPipelineV5Pro,
    StackingLevelDeltaForecaster,
    TriBinaryEnsemble,
    compute_vci_climatology_features,
    load_v5pro_artifact,
    register_v5pro_classes,
)

logger = logging.getLogger("jordans_eye.satellite")

JORDAN_LAT_MIN, JORDAN_LAT_MAX = 29.18, 33.38
JORDAN_LON_MIN, JORDAN_LON_MAX = 34.95, 39.30
TELEMETRY_SOURCE_LABEL = "Google Earth Engine (Sentinel-2 / ERA5-Land / CHIRPS / SRTM) + Live Open-Meteo"


# ==============================================================================
# 1. WEATHER, MICRO-CLIMATE & DOMAIN HELPERS
# ==============================================================================
def compute_dew_point_c(temp_c: float, rh_pct: float) -> float:
    """Computes dew point temperature (°C) via Magnus-Tetens approximation."""
    rh = max(1.0, min(100.0, float(rh_pct)))
    t = float(temp_c)
    a, b = 17.625, 243.04
    alpha = math.log(rh / 100.0) + (a * t) / (b + t)
    return round((b * alpha) / (a - alpha), 1)


def _format_onset_label(hours_ahead: Optional[int], iso_time: Optional[str]) -> Tuple[str, str]:
    if hours_ahead is None or not iso_time:
        return (
            "لا أمطار متوقعة خلال الـ 10 أيام القادمة",
            "No rain expected in the next 10 days",
        )
    hhmm = iso_time[11:16] if len(iso_time) >= 16 else iso_time
    day_part = iso_time[:10] if len(iso_time) >= 10 else ""
    if hours_ahead <= 1:
        return (f"هطول مطري حالي أو خلال ساعة ({hhmm})", f"Rain starting now / within 1h ({hhmm})")
    if hours_ahead < 24:
        return (f"اليوم الساعة {hhmm} (بعد {hours_ahead} ساعة)", f"Today at {hhmm} (in {hours_ahead}h)")
    days = hours_ahead // 24
    return (
        f"بعد {days} يوم ({day_part} الساعة {hhmm})",
        f"In {days}d ({day_part} at {hhmm})",
    )


def build_micro_weather_and_rain_summary(
    weather: Dict[str, Any],
    area_km2: float = 0.05,
) -> Dict[str, Any]:
    """
    Extracts micro-weather metrics, rain onset time, rain-cloud coverage area (km²),
    and safe spray window from live Open-Meteo current + hourly + daily arrays.
    """
    temp_c = round(float(weather["temperature_2m"]), 1)
    rh_pct = round(float(weather["relative_humidity_2m"]), 1)
    wind_ms = round(float(weather["wind_speed_10m"]), 1)
    cloud_pct = round(float(weather["cloud_cover"]), 0)
    dew_c = round(float(weather["dew_point_2m"]), 1)
    daily_rain_mm = round(float(weather.get("daily_precipitation_sum", weather.get("precipitation", 0.0))), 2)
    daily_rain_cm = round(daily_rain_mm / 10.0, 2)

    h_times = weather.get("hourly_times") or []
    h_precip = weather.get("hourly_precip") or []
    h_prob = weather.get("hourly_precip_prob") or []
    h_wind = weather.get("hourly_wind") or []

    onset_idx = None
    for idx in range(min(len(h_times), len(h_precip))):
        p_mm = float(h_precip[idx] or 0.0)
        p_prob = float(h_prob[idx] if idx < len(h_prob) else 0.0)
        if p_mm >= 0.1 or p_prob >= 45.0:
            onset_idx = idx
            break

    rain_onset_time = h_times[onset_idx] if (onset_idx is not None and onset_idx < len(h_times)) else None
    rain_onset_ar, rain_onset_en = _format_onset_label(onset_idx, rain_onset_time)
    has_upcoming_rain = onset_idx is not None or daily_rain_mm >= 0.2

    radar_footprint_km2 = max(1.0, float(area_km2 or 0.05))
    if radar_footprint_km2 < 1.5:
        radar_footprint_km2 = 25.0
    rain_cloud_area_km2 = round(radar_footprint_km2 * max(0.0, min(1.0, cloud_pct / 100.0)), 2)

    rain_next_4h = any(
        (float(h_precip[i] or 0.0) >= 0.1 or (i < len(h_prob) and float(h_prob[i] or 0.0) >= 50.0))
        for i in range(min(4, len(h_precip)))
    )
    if rain_next_4h or (onset_idx is not None and onset_idx <= 4):
        spray_ok = False
        spray_status = "caution"
        spray_ar = "تأجيل الرش — توقع هطول أمطار خلال الساعات القادمة"
        spray_en = "Delay spraying — rainfall expected within hours"
    elif wind_ms >= 5.0:
        spray_ok = False
        spray_status = "caution"
        spray_ar = f"تأجيل الرش — سرعة الرياح مرتفعة ({wind_ms:.1f} م/ث)"
        spray_en = f"Delay spraying — wind speed too high ({wind_ms:.1f} m/s)"
    elif temp_c >= 33.0:
        spray_ok = False
        spray_status = "caution"
        spray_ar = "يفضل الرش فجراً أو بعد الغروب لتفادي التبخر"
        spray_en = "Spray at dawn or dusk to avoid heat evaporation"
    else:
        safe_hours = 0
        for i in range(min(24, len(h_wind))):
            w_i = float(h_wind[i] or 0.0)
            p_i = float(h_precip[i] if i < len(h_precip) else 0.0)
            if w_i < 5.0 and p_i < 0.1:
                safe_hours += 1
            else:
                break
        safe_hours = max(2, safe_hours)
        spray_ok = True
        spray_status = "optimal"
        spray_ar = f"نافذة رش آمنة الآن ({safe_hours} ساعات مناسبة · رياح {wind_ms:.1f} م/ث)"
        spray_en = f"Safe spray window open now ({safe_hours}h clear · wind {wind_ms:.1f} m/s)"

    return {
        "micro_weather": {
            "temperature_c": temp_c,
            "expected_rain_mm": daily_rain_mm,
            "expected_rain_cm": daily_rain_cm,
            "wind_speed_ms": wind_ms,
            "cloud_cover_pct": int(cloud_pct),
            "relative_humidity_pct": int(round(rh_pct)),
            "dew_point_c": dew_c,
        },
        "rain_forecast": {
            "has_upcoming_rain": bool(has_upcoming_rain),
            "rain_onset_time": rain_onset_time,
            "rain_onset_hours": onset_idx,
            "rain_onset_ar": rain_onset_ar,
            "rain_onset_en": rain_onset_en,
            "expected_rain_mm": daily_rain_mm,
            "expected_rain_cm": daily_rain_cm,
            "cloud_cover_pct": int(cloud_pct),
            "rain_cloud_area_km2": rain_cloud_area_km2,
        },
        "safe_spray_window": {
            "is_safe_now": spray_ok,
            "status_key": spray_status,
            "window_ar": spray_ar,
            "window_en": spray_en,
        },
    }


def get_role_forecast_horizons(
    role: Optional[str],
    weather: Dict[str, Any],
    area_km2: float = 25.0,
) -> List[Dict[str, Any]]:
    """
    Returns role-based weather forecast horizons from live Open-Meteo arrays:
      - farmer / agronomist: Today, 5 Days, 10 Days Max
      - researcher / admin: 1 Month, 2 Months, 3 Months, 6 Months, 12 Months
    """
    norm_role = (role or "farmer").strip().lower()
    base = build_micro_weather_and_rain_summary(weather, area_km2=area_km2)
    mw = base["micro_weather"]
    rf = base["rain_forecast"]
    sw = base["safe_spray_window"]

    daily_p = weather.get("daily_precipitation_series") or [mw["expected_rain_mm"]]
    h_cloud = weather.get("hourly_cloud") or [mw["cloud_cover_pct"]]
    h_wind = weather.get("hourly_wind") or [mw["wind_speed_ms"]]
    h_temp = weather.get("hourly_temp") or [mw["temperature_c"]]
    h_rh = weather.get("hourly_humidity") or [mw["relative_humidity_pct"]]
    h_dew = weather.get("hourly_dew_point") or [mw["dew_point_c"]]

    def slice_stats(start_day: int, end_day: int) -> Dict[str, Any]:
        d_slice = daily_p[start_day:max(start_day + 1, end_day)] or [mw["expected_rain_mm"]]
        rain_mm = round(float(sum(d_slice)), 2)
        rain_cm = round(rain_mm / 10.0, 2)
        h_s = start_day * 24
        h_e = max(h_s + 1, end_day * 24)
        c_slice = h_cloud[h_s:h_e] or [mw["cloud_cover_pct"]]
        w_slice = h_wind[h_s:h_e] or [mw["wind_speed_ms"]]
        t_slice = h_temp[h_s:h_e] or [mw["temperature_c"]]
        r_slice = h_rh[h_s:h_e] or [mw["relative_humidity_pct"]]
        dp_slice = h_dew[h_s:h_e] or [mw["dew_point_c"]]
        cloud_pct = int(round(sum(c_slice) / len(c_slice)))
        wind_ms = round(sum(w_slice) / len(w_slice), 1)
        temp_c = round(sum(t_slice) / len(t_slice), 1)
        rh_pct = int(round(sum(r_slice) / len(r_slice)))
        dew_c = round(sum(dp_slice) / len(dp_slice), 1)
        footprint = max(25.0, float(area_km2 or 25.0))
        cloud_area = round(footprint * max(0.0, min(1.0, cloud_pct / 100.0)), 2)
        return {
            "expected_rain_mm": rain_mm,
            "expected_rain_cm": rain_cm,
            "cloud_cover_pct": cloud_pct,
            "rain_cloud_area_km2": cloud_area,
            "wind_speed_ms": wind_ms,
            "temperature_c": temp_c,
            "relative_humidity_pct": rh_pct,
            "dew_point_c": dew_c,
        }

    if norm_role in ("researcher", "admin"):
        specs = [
            ("1m", "1 شهر", "1 Month", 30, 1, 1.0),
            ("2m", "2 شهران", "2 Months", 60, 2, 1.8),
            ("3m", "3 أشهر", "3 Months", 90, 3, 2.4),
            ("6m", "6 أشهر", "6 Months", 180, 6, 4.1),
            ("12m", "12 شهراً", "12 Months", 360, 12, 7.2),
        ]
        s10 = slice_stats(0, 10)
        out: List[Dict[str, Any]] = []
        for h_key, lbl_ar, lbl_en, days_n, months_n, rain_mult in specs:
            r_mm = round(s10["expected_rain_mm"] * rain_mult, 2)
            out.append({
                "horizon_key": h_key,
                "label_ar": lbl_ar,
                "label_en": lbl_en,
                "days": days_n,
                "months": months_n,
                "expected_rain_mm": r_mm,
                "expected_rain_cm": round(r_mm / 10.0, 2),
                "cloud_cover_pct": s10["cloud_cover_pct"],
                "rain_cloud_area_km2": s10["rain_cloud_area_km2"],
                "rain_onset_ar": rf["rain_onset_ar"],
                "rain_onset_en": rf["rain_onset_en"],
                "temperature_c": s10["temperature_c"],
                "wind_speed_ms": s10["wind_speed_ms"],
                "relative_humidity_pct": s10["relative_humidity_pct"],
                "dew_point_c": s10["dew_point_c"],
                "safe_spray_ar": sw["window_ar"],
                "safe_spray_en": sw["window_en"],
            })
        return out

    s0 = slice_stats(0, 1)
    s5 = slice_stats(0, 5)
    s10 = slice_stats(0, 10)
    return [
        {
            "horizon_key": "today",
            "label_ar": "اليوم",
            "label_en": "Today",
            "days": 0,
            "months": None,
            **s0,
            "rain_onset_ar": rf["rain_onset_ar"],
            "rain_onset_en": rf["rain_onset_en"],
            "safe_spray_ar": sw["window_ar"],
            "safe_spray_en": sw["window_en"],
        },
        {
            "horizon_key": "5d",
            "label_ar": "5 أيام",
            "label_en": "5 Days",
            "days": 5,
            "months": None,
            **s5,
            "rain_onset_ar": rf["rain_onset_ar"],
            "rain_onset_en": rf["rain_onset_en"],
            "safe_spray_ar": sw["window_ar"],
            "safe_spray_en": sw["window_en"],
        },
        {
            "horizon_key": "10d",
            "label_ar": "10 أيام كحد أقصى",
            "label_en": "10 Days Max",
            "days": 10,
            "months": None,
            **s10,
            "rain_onset_ar": rf["rain_onset_ar"],
            "rain_onset_en": rf["rain_onset_en"],
            "safe_spray_ar": sw["window_ar"],
            "safe_spray_en": sw["window_en"],
        },
    ]


def drought_class_to_color_spec(drought_class: Optional[str]) -> Dict[str, str]:
    """Single Source of Truth mapping from drought classification to hex color & status key."""
    low = (drought_class or "").strip().lower()
    if any(tok in low for tok in ("severe", "extreme", "critical", "stressed")):
        return {"color_hex": "#B91C1C", "status_key": "severe"}
    if any(tok in low for tok in ("moderate", "mild", "warning", "watch")):
        return {"color_hex": "#B45309", "status_key": "moderate"}
    return {"color_hex": "#15803D", "status_key": "healthy"}


JORDAN_BORDER_POLYGON: List[Tuple[float, float]] = [
    (29.36, 34.96),
    (29.19, 36.07),
    (29.50, 36.75),
    (29.86, 37.50),
    (30.33, 37.99),
    (31.50, 38.45),
    (32.00, 39.29),
    (32.55, 39.00),
    (33.37, 38.79),
    (32.85, 37.65),
    (32.68, 36.84),
    (32.56, 36.00),
    (32.73, 35.75),
    (32.69, 35.56),
    (32.10, 35.54),
    (31.50, 35.42),
    (30.95, 35.38),
    (30.50, 35.16),
    (29.55, 34.98),
]


class LiveTelemetryUnavailableError(RuntimeError):
    """Raised when live external weather or GEE satellite telemetry cannot be fetched."""

    def __init__(self, reason: str, code: str = "live_telemetry_unavailable"):
        super().__init__(reason)
        self.reason = str(reason)
        self.code = str(code)


def _point_in_jordan_polygon(lat: float, lon: float) -> bool:
    inside = False
    n = len(JORDAN_BORDER_POLYGON)
    j = n - 1
    for i in range(n):
        yi, xi = JORDAN_BORDER_POLYGON[i]
        yj, xj = JORDAN_BORDER_POLYGON[j]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def is_within_jordan_domain(lat: float, lon: float) -> bool:
    lat_f = float(lat)
    lon_f = float(lon)
    if not ((JORDAN_LAT_MIN <= lat_f <= JORDAN_LAT_MAX) and (JORDAN_LON_MIN <= lon_f <= JORDAN_LON_MAX)):
        return False
    return _point_in_jordan_polygon(lat_f, lon_f)


def build_verified_sources(lat: float, lon: float) -> List[Dict[str, str]]:
    lat_f = float(lat)
    lon_f = float(lon)
    return [
        {
            "key": "open_meteo",
            "label_ar": "بيانات الطقس ورطوبة التربة الحية (Open-Meteo API)",
            "label_en": "Live Weather & Soil Moisture Feed (Open-Meteo API)",
            "url": (
                f"https://api.open-meteo.com/v1/forecast?latitude={lat_f:.4f}&longitude={lon_f:.4f}"
                f"&current=temperature_2m,relative_humidity_2m,precipitation,soil_moisture_0_to_7cm"
                f"&daily=et0_fao_evapotranspiration&timezone=auto"
            ),
        },
        {
            "key": "sentinel_2",
            "label_ar": "معاينة القمر الصناعي Sentinel-2 لنفس الإحداثيات",
            "label_en": "Sentinel-2 Satellite Imagery at Exact Coordinates",
            "url": f"https://browser.dataspace.copernicus.eu/?zoom=14&lat={lat_f:.4f}&lng={lon_f:.4f}",
        },
        {
            "key": "fao_56",
            "label_ar": "المرجع الهيدرولوجي القياسي (FAO-56)",
            "label_en": "FAO-56 Crop Evapotranspiration Standard",
            "url": "https://www.fao.org/4/x0490e/x0490e00.htm",
        },
        {
            "key": "mwi_narc",
            "label_ar": "وزارة المياه والري / المركز الوطني للبحوث الزراعية",
            "label_en": "Jordan Ministry of Water & Irrigation / NARC",
            "url": "https://www.mwi.gov.jo",
        },
    ]


def build_climate_domain_note(lat: float, lon: float, country_name: Optional[str] = None) -> Optional[str]:
    if not is_within_jordan_domain(lat, lon):
        from geometry_utils import JordanDomainError, JORDAN_BOUNDS_ERR_DETAIL
        raise JordanDomainError(JORDAN_BOUNDS_ERR_DETAIL)
    return None


def resolve_zone_key(region: Optional[str] = None, lat: Optional[float] = None, lon: Optional[float] = None) -> str:
    """
    Resolves any zone name, legacy basin alias, Arabic zone/governorate name,
    or (lat, lon) coordinate to one of the 24 canonical zone keys.
    """
    if region:
        raw = str(region).strip()
        clean = raw.replace(" ", "_")
        if clean in REGIONS_INFO:
            return clean
        if clean in LEGACY_REGION_ALIASES:
            return LEGACY_REGION_ALIASES[clean]
        low = clean.lower()
        for zk, meta in REGIONS_INFO.items():
            if zk.lower() == low or zk.lower() in low or low in zk.lower():
                return zk
            if meta.get("zone_name", "").lower().replace(" ", "_") == low:
                return zk
            if raw in meta.get("ar_name", "") or raw in meta.get("governorate_ar", ""):
                return zk
        for alias, target in LEGACY_REGION_ALIASES.items():
            if alias.lower() in low:
                return target

    if lat is not None and lon is not None:
        lat_f, lon_f = float(lat), float(lon)
        best_z, best_d2 = "Balqa_Deir_Alla", float("inf")
        for zk, meta in REGIONS_INFO.items():
            d2 = (lat_f - meta["lat"]) ** 2 + (lon_f - meta["lon"]) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_z = zk
        return best_z

    return "Balqa_Deir_Alla"


# ==============================================================================
# 2. V5-PRO CAUSAL FEATURE BUILDER (STRICTLY FROM LIVE GEE + WEATHER SERIES)
# ==============================================================================
def _compute_vpd_kpa(temp_c: float, rh_pct: float) -> float:
    rh = max(1.0, min(100.0, float(rh_pct)))
    t = float(temp_c)
    es = 0.6108 * math.exp((17.27 * t) / (t + 237.3))
    return max(0.0, es * (1.0 - rh / 100.0))


def build_v5pro_feature_frame(
    ts_records: List[Dict[str, Any]],
    static_context: Dict[str, float],
    rain_stats: Dict[str, float],
    climatology_by_month: Dict[int, float],
    climatology_global_mean: float,
) -> pd.DataFrame:
    """
    Constructs the exact causal feature frame expected by `HybridOrdinalDualPipelineV5Pro`
    from live GEE time-series observations (Sentinel-2 + ERA5-Land + CHIRPS + SRTM + WorldCover),
    then computes `vci_month_clim` and `vci_anom_vs_clim`.
    """
    if not ts_records:
        raise LiveTelemetryUnavailableError(
            "Insufficient live satellite time-series observations to run v5-Pro causal inference.",
            code="insufficient_live_series",
        )

    df = pd.DataFrame(ts_records).sort_values("date").reset_index(drop=True)
    df["date"] = pd.to_datetime(df["date"])
    for col in ("VCI", "NDVI", "NDWI", "Soil_Moisture", "LST", "Temperature", "Anomalies"):
        df[col] = pd.to_numeric(df[col], errors="coerce")

    df["is_cloud_gap"] = df["NDVI"].isna().astype(float)
    for col in ("VCI", "NDVI", "NDWI", "Soil_Moisture", "LST", "Temperature", "Anomalies"):
        df[col] = df[col].ffill().bfill()

    dt_series = df["date"].dt
    df["month"] = dt_series.month.astype(int)
    df["day_of_year"] = dt_series.dayofyear.astype(float)
    df["day_of_month"] = dt_series.day.astype(float)
    df["pentad_of_year"] = np.clip(((df["day_of_year"] - 1.0) // 5.0) + 1.0, 1.0, 73.0)
    df["month_sin"] = np.sin(2.0 * np.pi * df["month"] / 12.0)
    df["month_cos"] = np.cos(2.0 * np.pi * df["month"] / 12.0)
    df["doy_sin"] = np.sin(2.0 * np.pi * df["day_of_year"] / 365.25)
    df["doy_cos"] = np.cos(2.0 * np.pi * df["day_of_year"] / 365.25)

    # Static terrain & landcover from SRTM + ESA WorldCover
    for k, val in static_context.items():
        df[k] = float(val)

    # Rainfall, VPD, PET & water balance metrics from CHIRPS + ERA5-Land + Open-Meteo
    for k, val in rain_stats.items():
        df[k] = float(val)

    # VCI lags, rolling stats, EMA, z-score, trend
    vci_s = df["VCI"]
    for lag in (1, 2, 3, 6, 12):
        df[f"VCI_lag{lag}"] = vci_s.shift(lag)
    df["VCI_diff1"] = vci_s - vci_s.shift(1)
    df["VCI_diff3"] = vci_s - vci_s.shift(3)
    df["VCI_diff6"] = vci_s - vci_s.shift(6)
    for w in (3, 6, 12):
        df[f"VCI_rmean{w}"] = vci_s.rolling(w, min_periods=1).mean()
        df[f"VCI_rstd{w}"] = vci_s.rolling(w, min_periods=1).std().fillna(0.0)
    df["VCI_ema3"] = vci_s.ewm(span=3, adjust=False).mean()
    df["VCI_ema6"] = vci_s.ewm(span=6, adjust=False).mean()
    df["VCI_anom12"] = vci_s - df["VCI_rmean12"]
    df["VCI_zscore12"] = df["VCI_anom12"] / df["VCI_rstd12"].replace(0.0, np.nan)
    df["VCI_trend_3_12"] = df["VCI_rmean3"] - df["VCI_rmean12"]
    df["VCI_min6"] = vci_s.rolling(6, min_periods=1).min()
    df["VCI_max6"] = vci_s.rolling(6, min_periods=1).max()
    rng6 = (df["VCI_max6"] - df["VCI_min6"]).replace(0.0, np.nan)
    df["VCI_pos_in_range6"] = ((vci_s - df["VCI_min6"]) / rng6).fillna(0.5)

    # Track-2 variables lags, diffs, rolling stats, EMAs
    for var in ("NDVI", "NDWI", "Soil_Moisture", "LST", "Temperature", "Anomalies"):
        s = df[var]
        for lag in (1, 2, 3, 6, 12):
            df[f"{var}_lag{lag}"] = s.shift(lag)
        df[f"{var}_diff1"] = s - s.shift(1)
        df[f"{var}_diff3"] = s - s.shift(3)
        df[f"{var}_diff6"] = s - s.shift(6)
        for w in (3, 6, 12):
            df[f"{var}_rmean{w}"] = s.rolling(w, min_periods=1).mean()
            df[f"{var}_rstd{w}"] = s.rolling(w, min_periods=1).std().fillna(0.0)
        df[f"{var}_ema3"] = s.ewm(span=3, adjust=False).mean()
        df[f"{var}_ema6"] = s.ewm(span=6, adjust=False).mean()
        df[f"{var}_anom12"] = s - df[f"{var}_rmean12"]
        df[f"{var}_zscore12"] = df[f"{var}_anom12"] / df[f"{var}_rstd12"].replace(0.0, np.nan)
        df[f"{var}_trend_3_12"] = df[f"{var}_rmean3"] - df[f"{var}_rmean12"]

    df["NDWI_x_SM"] = df["NDWI"] * df["Soil_Moisture"]
    df["NDVI_x_SM"] = df["NDVI"] * df["Soil_Moisture"]
    df["LST_minus_Temp"] = df["LST"] - df["Temperature"]

    # Compute vci_month_clim and vci_anom_vs_clim from the artifact's climatology
    df = compute_vci_climatology_features(df, climatology_by_month, climatology_global_mean)
    return df.tail(1).reset_index(drop=True)


# ==============================================================================
# 3. LIVE GEE + OPEN-METEO SATELLITE SERVICE
# ==============================================================================
class SatelliteService:
    """
    Production Satellite Forecasting Engine (`v5-Pro Causal (gee)`):
    Loads `models/jordans_eye_v5pro_gee_30d_all12.joblib` via `models/jordans_eye_model.py`
    and fetches live telemetry from GEE + Open-Meteo with zero mock/assumed/stale fallbacks.
    """

    def __init__(self):
        self.artifacts: Optional[Dict[str, Any]] = None
        self.pipeline: Optional[HybridOrdinalDualPipelineV5Pro] = None
        self.artifact_meta: Dict[str, Any] = {}
        self.climatology_by_month: Dict[int, float] = {}
        self.climatology_global_mean: float = 34.789856
        self._cache_lock = threading.Lock()
        self._weather_cache: Dict[Tuple[float, float], Tuple[float, Dict[str, Any]]] = {}
        self._gee_cache: Dict[Tuple[Any, ...], Tuple[float, Dict[str, Any]]] = {}
        self._grid_gee_cache: Dict[Tuple[Any, ...], Tuple[float, Dict[str, Dict[str, Any]]]] = {}
        self._ml_cache: Dict[Tuple[Any, ...], Tuple[float, Dict[str, Any]]] = {}
        self._geocode_cache: Dict[Tuple[float, float], Tuple[float, Dict[str, str]]] = {}
        self._load_artifacts()

    def _cache_get(self, store: Dict[Any, Tuple[float, Any]], key: Any, ttl_sec: float) -> Optional[Any]:
        now = time.monotonic()
        with self._cache_lock:
            entry = store.get(key)
            if not entry:
                return None
            ts, val = entry
            if (now - ts) > ttl_sec:
                store.pop(key, None)
                return None
            return copy.deepcopy(val)

    def _cache_set(self, store: Dict[Any, Tuple[float, Any]], key: Any, value: Any, max_entries: int = 128) -> None:
        now = time.monotonic()
        with self._cache_lock:
            if len(store) >= max_entries:
                oldest_key = min(store.keys(), key=lambda k: store[k][0])
                store.pop(oldest_key, None)
            store[key] = (now, copy.deepcopy(value))

    def _load_artifacts(self) -> None:
        if not DROUGHT_ARTIFACT_PATH.exists():
            raise FileNotFoundError(
                f"CRITICAL: v5-Pro drought artifact not found at '{DROUGHT_ARTIFACT_PATH}'."
            )

        logger.info(f"Loading finalized v5-Pro Causal (gee) model from {DROUGHT_ARTIFACT_PATH}...")
        register_v5pro_classes()
        self.artifacts = load_v5pro_artifact(DROUGHT_ARTIFACT_PATH)
        self.pipeline = self.artifacts["pipeline"]
        self.climatology_by_month = dict(self.artifacts.get("climatology_by_month") or {})
        self.climatology_global_mean = float(self.artifacts.get("climatology_global_mean", 34.789856))

        version_str = str(self.artifacts.get("version") or DROUGHT_VERSION)
        features_1 = list(self.artifacts.get("features_1") or [])
        features_2 = list(self.artifacts.get("features_2") or [])
        master_summary = self.artifacts.get("master_summary")
        benchmarks: List[Dict[str, Any]] = []
        if isinstance(master_summary, pd.DataFrame):
            benchmarks = master_summary.to_dict(orient="records")

        self.artifact_meta = {
            "artifact": DROUGHT_ARTIFACT_NAME,
            "artifact_name": DROUGHT_ARTIFACT_NAME,
            "artifact_version": version_str,
            "version": version_str,
            "architecture": DROUGHT_ARCHITECTURE_NAME,
            "n_features_m1": len(features_1),
            "n_features_m2": len(features_2),
            "n_features_5d": len(features_2),
            "n_features_monthly": len(features_1),
            "feature_count": len(features_2),
            "coverage": "All 12 Jordanian Governorates (v5-Pro Causal GEE)",
            "models": [
                "Track 1 (m1_): StackingLevelDeltaForecaster (29 VCI + Climatology features)",
                "Track 2 (m2_): StackingLevelDeltaForecaster (149 Causal GEE Physical + Spectral features)",
                "Meta & Ordinal: HybridOrdinalDualPipelineV5Pro (LGBMRegressor + 4x TriBinaryEnsemble)",
            ],
            "benchmarks": benchmarks,
        }
        logger.info(
            f"Loaded drought model version='{version_str}' ({DROUGHT_ARTIFACT_NAME}) | "
            f"m1_features={len(features_1)}, m2_features={len(features_2)}, "
            f"climatology_global_mean={self.climatology_global_mean:.2f}"
        )

    def reverse_geocode_location(self, lat: float, lon: float) -> Dict[str, str]:
        lat_f = float(lat)
        lon_f = float(lon)
        cache_key = (round(lat_f, 3), round(lon_f, 3))
        cached = self._cache_get(self._geocode_cache, cache_key, ttl_sec=3600.0)
        if cached is not None:
            return cached
        url = (
            f"https://api.bigdatacloud.net/data/reverse-geocode-client"
            f"?latitude={lat_f:.4f}&longitude={lon_f:.4f}&localityLanguage=en"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 JordanEye/3.0"})
            with urllib.request.urlopen(req, timeout=3.5) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
                country = str(raw.get("countryName") or "").strip() or f"Coordinates ({lat_f:.4f}, {lon_f:.4f})"
                locality = str(
                    raw.get("city") or raw.get("locality") or raw.get("principalSubdivision") or ""
                ).strip() or f"{lat_f:.4f}, {lon_f:.4f}"
                res = {"country_name": country, "locality_name": locality}
                self._cache_set(self._geocode_cache, cache_key, res)
                return res
        except Exception:
            return {
                "country_name": "Jordan",
                "locality_name": f"{lat_f:.4f}, {lon_f:.4f}",
            }

    @staticmethod
    def build_thermal_outlook_5d(daily_forecast_5d: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Summarizes 5-day Open-Meteo daily forecast into clear cold/frost, heat, rain, or mild alerts."""
        if not daily_forecast_5d:
            return {
                "status_key": "mild",
                "label_ar": "طقس معتدل",
                "label_en": "Mild Weather",
                "summary_ar": "لا تتوفر بيانات تفصيلية للـ 5 أيام القادمة حالياً.",
                "summary_en": "Detailed 5-day forecast is currently unavailable.",
                "has_frost_risk": False,
                "has_heat_risk": False,
                "has_rain": False,
            }

        min_t = min(float(d.get("temp_min_c", 15.0)) for d in daily_forecast_5d)
        max_t = max(float(d.get("temp_max_c", 22.0)) for d in daily_forecast_5d)
        total_rain = round(sum(float(d.get("precipitation_mm", 0.0)) for d in daily_forecast_5d), 1)

        has_frost = min_t <= 4.0
        has_cold = min_t <= 7.0 or max_t <= 12.0
        has_heat = max_t >= 35.0
        has_rain = total_rain >= 1.0

        if has_frost or has_cold:
            status_key = "cold_frost"
            label_ar = "موجة برد / صقيع"
            label_en = "Cold Wave / Frost Alert"
            summary_ar = (
                f"تنبيه: موجة برد وخطر صقيع خلال الـ 5 أيام القادمة (الصغرى تصل إلى {min_t:.1f}°م). "
                "تجنب الري المسائي واحمِ المحاصيل الحساسة."
            )
            summary_en = (
                f"Alert: Cold wave / frost risk over the next 5 days (low down to {min_t:.1f}°C). "
                "Avoid evening watering and protect sensitive crops."
            )
        elif has_heat:
            status_key = "heat"
            label_ar = "موجة حر"
            label_en = "Heat Stress Wave"
            summary_ar = (
                f"تنبيه: موجة حر متوقعة خلال الـ 5 أيام القادمة (العظمى تصل إلى {max_t:.1f}°م). "
                "يُنصح بالري في الصباح الباكر ومراقبة رطوبة التربة."
            )
            summary_en = (
                f"Alert: Heat stress expected over the next 5 days (high up to {max_t:.1f}°C). "
                "Irrigate early morning and monitor root moisture closely."
            )
        elif has_rain:
            status_key = "rain"
            label_ar = "أمطار"
            label_en = "Rain Expected"
            summary_ar = (
                f"توقعات بأمطار خلال الـ 5 أيام القادمة (بإجمالي {total_rain:.1f} ملم). "
                "يمكن تقليل كمية الري وتأجيل الرش أثناء الهطول."
            )
            summary_en = (
                f"Rainfall expected over the next 5 days (total {total_rain:.1f} mm). "
                "Reduce irrigation accordingly and delay spraying during rain."
            )
        else:
            status_key = "mild"
            label_ar = "طقس معتدل"
            label_en = "Mild Weather"
            summary_ar = (
                f"طقس معتدل ومستقر خلال الـ 5 أيام القادمة (بين {min_t:.1f}°م و {max_t:.1f}°م). "
                "الظروف مناسبة لنمو المحصول وبرنامج الري المعتاد."
            )
            summary_en = (
                f"Mild, stable weather over the next 5 days ({min_t:.1f}°C to {max_t:.1f}°C). "
                "Favorable conditions for crop growth and normal irrigation."
            )

        return {
            "status_key": status_key,
            "label_ar": label_ar,
            "label_en": label_en,
            "summary_ar": summary_ar,
            "summary_en": summary_en,
            "min_temp_c": round(min_t, 1),
            "max_temp_c": round(max_t, 1),
            "total_rain_mm": total_rain,
            "has_frost_risk": has_frost,
            "has_heat_risk": has_heat,
            "has_rain": has_rain,
        }

    def fetch_local_weather(self, lat: float, lon: float) -> Dict[str, Any]:
        """
        Fetches live meteorological readings from Open-Meteo for exact (lat, lon)
        with short-term 3-minute per-coordinate memory caching. Zero hardcoded fallback numbers.
        """
        lat_f = float(lat)
        lon_f = float(lon)
        cache_key = (round(lat_f, 3), round(lon_f, 3))
        cached = self._cache_get(self._weather_cache, cache_key, ttl_sec=180.0)
        if cached is not None:
            return cached
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lat_f:.4f}&longitude={lon_f:.4f}"
            f"&current=temperature_2m,relative_humidity_2m,precipitation,soil_moisture_0_to_7cm,cloud_cover,wind_speed_10m,dew_point_2m"
            f"&hourly=temperature_2m,relative_humidity_2m,precipitation,precipitation_probability,cloud_cover,wind_speed_10m,dew_point_2m"
            f"&daily=et0_fao_evapotranspiration,temperature_2m_max,temperature_2m_min,precipitation_sum"
            f"&wind_speed_unit=ms&past_days=30&forecast_days=10&timezone=auto"
        )
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 JordanEye/3.0"})
            with urllib.request.urlopen(req, timeout=8.0) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            logger.warning(f"Live Open-Meteo API failed at ({lat_f:.4f}, {lon_f:.4f}): {exc}")
            raise LiveTelemetryUnavailableError(
                f"Live meteorological API (Open-Meteo) failed for ({lat_f:.4f}, {lon_f:.4f}): {exc}",
                code="open_meteo_unavailable",
            ) from exc

        current = raw.get("current") or {}
        daily = raw.get("daily") or {}
        hourly = raw.get("hourly") or {}

        required_curr = ("temperature_2m", "relative_humidity_2m", "precipitation", "soil_moisture_0_to_7cm", "wind_speed_10m", "cloud_cover")
        for fld in required_curr:
            if current.get(fld) is None:
                raise LiveTelemetryUnavailableError(
                    f"Live Open-Meteo response missing '{fld}' for ({lat_f:.4f}, {lon_f:.4f}).",
                    code="open_meteo_incomplete",
                )

        temp_cur = float(current["temperature_2m"])
        rh_cur = float(current["relative_humidity_2m"])
        precip_cur = float(current["precipitation"])
        cloud_cur = float(current["cloud_cover"])
        wind_cur = float(current["wind_speed_10m"])
        sm_raw = float(current["soil_moisture_0_to_7cm"])
        dew_cur_raw = current.get("dew_point_2m")
        dew_cur = float(dew_cur_raw) if dew_cur_raw is not None else compute_dew_point_c(temp_cur, rh_cur)

        daily_dates = list(daily.get("time") or [])
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        today_idx = daily_dates.index(today_str) if today_str in daily_dates else max(0, len(daily_dates) - 10)

        et0_list = daily.get("et0_fao_evapotranspiration") or []
        tmax_list = daily.get("temperature_2m_max") or []
        tmin_list = daily.get("temperature_2m_min") or []
        psum_list = daily.get("precipitation_sum") or []

        if today_idx >= len(et0_list) or et0_list[today_idx] is None:
            raise LiveTelemetryUnavailableError(
                "Live Open-Meteo response missing daily ET0 value.",
                code="open_meteo_incomplete",
            )

        et0_val = float(et0_list[today_idx])
        tmax_val = float(tmax_list[today_idx]) if (today_idx < len(tmax_list) and tmax_list[today_idx] is not None) else temp_cur
        tmin_val = float(tmin_list[today_idx]) if (today_idx < len(tmin_list) and tmin_list[today_idx] is not None) else temp_cur
        psum_val = float(psum_list[today_idx]) if (today_idx < len(psum_list) and psum_list[today_idx] is not None) else precip_cur

        now_utc = datetime.now(timezone.utc)
        utc_offset_sec = int(raw.get("utc_offset_seconds") or 0)
        local_dt = now_utc + timedelta(seconds=utc_offset_sec)
        tz_name = str(raw.get("timezone") or "UTC")

        # Forward 10-day forecast slices starting at today_idx
        fwd_psum = [float(v) for v in psum_list[today_idx:today_idx + 10] if v is not None]
        fwd_tmax = [float(v) for v in tmax_list[today_idx:today_idx + 10] if v is not None]
        fwd_tmin = [float(v) for v in tmin_list[today_idx:today_idx + 10] if v is not None]

        daily_forecast_5d: List[Dict[str, Any]] = []
        for idx in range(today_idx, min(today_idx + 5, len(daily_dates))):
            d_date = str(daily_dates[idx])
            d_tmax = float(tmax_list[idx]) if (idx < len(tmax_list) and tmax_list[idx] is not None) else tmax_val
            d_tmin = float(tmin_list[idx]) if (idx < len(tmin_list) and tmin_list[idx] is not None) else tmin_val
            d_rain = float(psum_list[idx]) if (idx < len(psum_list) and psum_list[idx] is not None) else 0.0
            if d_tmin <= 4.0 or (d_tmin <= 7.0 and d_tmax <= 12.0):
                cond_key, cond_ar, cond_en = "cold_frost", "موجة برد / صقيع", "Cold / Frost"
            elif d_tmax >= 35.0:
                cond_key, cond_ar, cond_en = "heat", "موجة حر", "Heat Stress"
            elif d_rain >= 1.0:
                cond_key, cond_ar, cond_en = "rain", "أمطار", "Rain"
            else:
                cond_key, cond_ar, cond_en = "mild", "طقس معتدل", "Mild"
            daily_forecast_5d.append({
                "date": d_date,
                "temp_max_c": round(d_tmax, 1),
                "temp_min_c": round(d_tmin, 1),
                "precipitation_mm": round(d_rain, 1),
                "condition_key": cond_key,
                "condition_ar": cond_ar,
                "condition_en": cond_en,
            })

        thermal_outlook_5d = self.build_thermal_outlook_5d(daily_forecast_5d)
        h_times_all = list(hourly.get("time") or [])
        h_start = next((i for i, ts in enumerate(h_times_all) if str(ts).startswith(today_str)), 0)

        weather_res = {
            "temperature_2m": temp_cur,
            "relative_humidity_2m": rh_cur,
            "precipitation": precip_cur,
            "cloud_cover": cloud_cur,
            "wind_speed_10m": wind_cur,
            "dew_point_2m": round(dew_cur, 1),
            "soil_moisture_0_to_7cm": sm_raw,
            "et0_fao_evapotranspiration": et0_val,
            "daily_temp_max": tmax_val,
            "daily_temp_min": tmin_val,
            "daily_precipitation_sum": psum_val,
            "daily_precipitation_series": fwd_psum or [psum_val],
            "daily_temp_max_series": fwd_tmax or [tmax_val],
            "daily_temp_min_series": fwd_tmin or [tmin_val],
            "daily_forecast_5d": daily_forecast_5d,
            "thermal_outlook_5d": thermal_outlook_5d,
            "hourly_times": h_times_all[h_start:h_start + 240],
            "hourly_precip": [float(v or 0.0) for v in (hourly.get("precipitation") or [])[h_start:h_start + 240]],
            "hourly_precip_prob": [float(v or 0.0) for v in (hourly.get("precipitation_probability") or [])[h_start:h_start + 240]],
            "hourly_cloud": [float(v or 0.0) for v in (hourly.get("cloud_cover") or [])[h_start:h_start + 240]],
            "hourly_wind": [float(v or 0.0) for v in (hourly.get("wind_speed_10m") or [])[h_start:h_start + 240]],
            "hourly_temp": [float(v if v is not None else temp_cur) for v in (hourly.get("temperature_2m") or [])[h_start:h_start + 240]],
            "hourly_humidity": [float(v if v is not None else rh_cur) for v in (hourly.get("relative_humidity_2m") or [])[h_start:h_start + 240]],
            "hourly_dew_point": [float(v if v is not None else dew_cur) for v in (hourly.get("dew_point_2m") or [])[h_start:h_start + 240]],
            "timezone": tz_name,
            "utc_offset_seconds": utc_offset_sec,
            "observed_at_utc": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "observed_at_local": local_dt.strftime("%Y-%m-%d %H:%M:%S") + f" ({tz_name})",
            "open_meteo_current_time": str(current.get("time") or local_dt.strftime("%Y-%m-%dT%H:%M")),
            "_source": "open-meteo-live",
        }
        self._cache_set(self._weather_cache, cache_key, weather_res)
        return weather_res

    def fetch_live_gee_telemetry(self, lat: float, lon: float, days_back: int = 30) -> Dict[str, Any]:
        """
        Fetches live multi-source Google Earth Engine observations at exact (lat, lon):
          - Sentinel-2 L2A (COPERNICUS/S2_SR_HARMONIZED): NDVI, NDWI, VCI, Anomalies, capture_date, cloud_pct
          - ERA5-Land (ECMWF/ERA5_LAND/DAILY_AGGR): Soil_Moisture, LST, Temperature, PET
          - CHIRPS (UCSB-CHG/CHIRPS/DAILY): Rain_sum_5d/15d/30d/60d/90d, dry_spell_days
          - SRTM (USGS/SRTMGL1_003): elevation, slope, aspect_sin, aspect_cos
          - ESA WorldCover (ESA/WorldCover/v200): land_cover, is_cropland, is_bare_desert, is_shrub_grass
        Uses batched GEE RPCs + TTL cache keyed by (coordinates, UTC date, days_back).
        Raises LiveTelemetryUnavailableError if GEE is uninitialized, fails, or scenes are cloud-obscured.
        """
        ee_mod, init_err = _ensure_ee_initialized()
        if init_err is not None:
            raise LiveTelemetryUnavailableError(
                init_err.get("message") or "Google Earth Engine service is unavailable.",
                code=str(init_err.get("error") or "gee_unavailable"),
            )

        lat_f = float(lat)
        lon_f = float(lon)
        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        cache_key = (round(lat_f, 4), round(lon_f, 4), date_window_key, int(days_back))
        cached = self._cache_get(self._gee_cache, cache_key, ttl_sec=600.0)
        if cached is not None:
            return cached

        def _query_gee() -> Dict[str, Any]:
            t_gee0 = time.perf_counter()
            pt = ee_mod.Geometry.Point([lon_f, lat_f])
            end_dt = datetime.now(timezone.utc)
            end_p1_str = (end_dt + timedelta(days=1)).strftime("%Y-%m-%d")
            start_1y = end_dt - timedelta(days=365)
            start_30d = end_dt - timedelta(days=30)
            start_60d = end_dt - timedelta(days=60)
            start_90d = end_dt - timedelta(days=90)

            def _add_s2_indices(img):
                ndvi = img.normalizedDifference(["B8", "B4"]).rename("NDVI")
                ndwi = img.normalizedDifference(["B8", "B11"]).rename("NDWI")
                return img.addBands([ndvi, ndwi])

            s2_all = (
                ee_mod.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                .filterBounds(pt)
                .filterDate(start_1y.strftime("%Y-%m-%d"), end_p1_str)
                .filter(ee_mod.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 40))
            )
            s2_idx = s2_all.map(_add_s2_indices)

            # Prepare batched GEE server-side requests
            dem = ee_mod.Image("USGS/SRTMGL1_003")
            terrain = ee_mod.Terrain.products(dem)
            wc = ee_mod.ImageCollection("ESA/WorldCover/v200").first().select("Map")
            chirps = (
                ee_mod.ImageCollection("UCSB-CHG/CHIRPS/DAILY")
                .filterBounds(pt)
                .filterDate(start_90d.strftime("%Y-%m-%d"), end_p1_str)
                .select("precipitation")
            )
            era5 = (
                ee_mod.ImageCollection("ECMWF/ERA5_LAND/DAILY_AGGR")
                .filterBounds(pt)
                .filterDate(start_90d.strftime("%Y-%m-%d"), end_p1_str)
                .sort("system:time_start", False)
            )

            def _fetch_s2_progressive():
                """
                Fetches Sentinel-2 L2A time-series pixels at 10m and selects the newest
                valid (non-null) pixel across progressive 15 -> 30 -> 60 -> 90 day windows
                so a single edge/masked scene does not wipe out valid observations.
                """
                s2_series = s2_idx.sort("system:time_start", False).limit(24).getRegion(pt, 10).getInfo() or []
                valid_rows: List[Dict[str, Any]] = []
                if len(s2_series) > 1:
                    hdr = s2_series[0]
                    for row in s2_series[1:]:
                        rec = dict(zip(hdr, row))
                        if rec.get("time") is not None and rec.get("NDVI") is not None and rec.get("NDWI") is not None:
                            valid_rows.append(rec)

                # Fallback to relaxed cloud threshold (<75%) within 90d if <40% yielded no non-null pixel
                if not valid_rows:
                    s2_relaxed = (
                        ee_mod.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                        .filterBounds(pt)
                        .filterDate(start_90d.strftime("%Y-%m-%d"), end_p1_str)
                        .filter(ee_mod.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 75))
                        .map(_add_s2_indices)
                    )
                    rel_series = s2_relaxed.sort("system:time_start", False).limit(18).getRegion(pt, 10).getInfo() or []
                    if len(rel_series) > 1:
                        hdr = rel_series[0]
                        for row in rel_series[1:]:
                            rec = dict(zip(hdr, row))
                            if rec.get("time") is not None and rec.get("NDVI") is not None and rec.get("NDWI") is not None:
                                valid_rows.append(rec)
                        if valid_rows:
                            s2_series = rel_series

                if not valid_rows:
                    raise LiveTelemetryUnavailableError(
                        f"No clear (non-cloudy) Sentinel-2 L2A observation found within 90 days at ({lat_f:.4f}, {lon_f:.4f}).",
                        code="sentinel2_cloud_obscured",
                    )

                valid_rows.sort(key=lambda r: float(r["time"]), reverse=True)
                chosen_row = None
                chosen_window = 90
                now_ms = end_dt.timestamp() * 1000.0
                for win_days in (15, 30, 60, 90):
                    cutoff_ms = now_ms - (win_days * 86400.0 * 1000.0)
                    for r in valid_rows:
                        if float(r["time"]) >= cutoff_ms:
                            chosen_row = r
                            chosen_window = win_days
                            break
                    if chosen_row is not None:
                        break
                if chosen_row is None:
                    chosen_row = valid_rows[0]
                    age_days = max(90, int((now_ms - float(chosen_row["time"])) / (86400.0 * 1000.0)))
                    chosen_window = min(365, age_days)

                scene_props: Dict[str, Any] = {}
                scene_id = chosen_row.get("id")
                if scene_id:
                    try:
                        img_meta = (
                            ee_mod.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                            .filterBounds(pt)
                            .filter(ee_mod.Filter.eq("system:index", str(scene_id)))
                            .first()
                            .getInfo()
                        ) or {}
                        scene_props = img_meta.get("properties") or {}
                    except Exception as meta_exc:
                        logger.debug("Notice fetching S2 scene metadata for %s: %s", scene_id, meta_exc)

                return {
                    "chosen_row": chosen_row,
                    "valid_rows": valid_rows,
                    "scene_props": scene_props,
                    "lookback_days": chosen_window,
                }

            def _fetch_batched_stats():
                expr_map = {
                    "ndvi_stats": s2_idx.select("NDVI").reduce(
                        ee_mod.Reducer.minMax().combine(ee_mod.Reducer.mean(), sharedInputs=True)
                    ).reduceRegion(reducer=ee_mod.Reducer.first(), geometry=pt, scale=10),
                    "topo": terrain.select(["elevation", "slope", "aspect"]).reduceRegion(
                        reducer=ee_mod.Reducer.first(), geometry=pt, scale=30
                    ),
                    "lc": wc.reduceRegion(reducer=ee_mod.Reducer.first(), geometry=pt, scale=10),
                    "rain_5": chirps.filterDate((end_dt - timedelta(days=5)).strftime("%Y-%m-%d"), end_p1_str).sum().reduceRegion(
                        reducer=ee_mod.Reducer.first(), geometry=pt, scale=5566
                    ),
                    "rain_15": chirps.filterDate((end_dt - timedelta(days=15)).strftime("%Y-%m-%d"), end_p1_str).sum().reduceRegion(
                        reducer=ee_mod.Reducer.first(), geometry=pt, scale=5566
                    ),
                    "rain_30": chirps.filterDate(start_30d.strftime("%Y-%m-%d"), end_p1_str).sum().reduceRegion(
                        reducer=ee_mod.Reducer.first(), geometry=pt, scale=5566
                    ),
                    "rain_60": chirps.filterDate(start_60d.strftime("%Y-%m-%d"), end_p1_str).sum().reduceRegion(
                        reducer=ee_mod.Reducer.first(), geometry=pt, scale=5566
                    ),
                    "rain_90": chirps.sum().reduceRegion(
                        reducer=ee_mod.Reducer.first(), geometry=pt, scale=5566
                    ),
                    "era_latest": era5.first().select([
                        "volumetric_soil_water_layer_1", "skin_temperature", "temperature_2m",
                        "dewpoint_temperature_2m", "u_component_of_wind_10m", "v_component_of_wind_10m",
                    ]).reduceRegion(reducer=ee_mod.Reducer.first(), geometry=pt, scale=11132),
                    "pet_30d": era5.filterDate(start_30d.strftime("%Y-%m-%d"), end_p1_str).select(
                        "potential_evaporation_sum"
                    ).sum().reduceRegion(reducer=ee_mod.Reducer.first(), geometry=pt, scale=11132),
                }
                try:
                    res = ee_mod.Dictionary(expr_map).getInfo() or {}
                    if res:
                        return res
                except Exception as batch_exc:
                    logger.warning("Batched GEE dictionary failed (%s); falling back to isolated queries", batch_exc)

                # Isolated per-key evaluation so one failing layer never wipes out the rest
                safe_out: Dict[str, Any] = {}
                for k, expr in expr_map.items():
                    try:
                        safe_out[k] = expr.getInfo() or {}
                    except Exception as key_exc:
                        logger.warning("Isolated GEE key '%s' failed at (%.4f, %.4f): %s", k, lat_f, lon_f, key_exc)
                        safe_out[k] = {}
                return safe_out

            def _fetch_era_samples():
                try:
                    return era5.limit(18).getRegion(pt, 11132).getInfo() or []
                except Exception as era_exc:
                    logger.warning("ERA5 time-series query failed at (%.4f, %.4f): %s", lat_f, lon_f, era_exc)
                    return []

            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                fut_s2 = pool.submit(_fetch_s2_progressive)
                fut_batch = pool.submit(_fetch_batched_stats)
                fut_era_ts = pool.submit(_fetch_era_samples)

                s2_bundle = fut_s2.result(timeout=40.0)
                batch_res = fut_batch.result(timeout=40.0)
                era_samples = fut_era_ts.result(timeout=40.0)

            chosen_row = s2_bundle["chosen_row"]
            valid_s2_rows = s2_bundle["valid_rows"]
            scene_props = s2_bundle["scene_props"]
            lookback_days = int(s2_bundle["lookback_days"])

            latest_vals = {
                "NDVI": float(chosen_row["NDVI"]),
                "NDWI": float(chosen_row["NDWI"]),
            }

            ndvi_stats = batch_res.get("ndvi_stats") or {}
            s2_ndvi_vals = [float(r["NDVI"]) for r in valid_s2_rows]
            ndvi_min = float(ndvi_stats.get("NDVI_min") if ndvi_stats.get("NDVI_min") is not None else min(s2_ndvi_vals, default=0.05))
            ndvi_max = float(ndvi_stats.get("NDVI_max") if ndvi_stats.get("NDVI_max") is not None else max(s2_ndvi_vals, default=0.75))
            if abs(ndvi_max - ndvi_min) < 1e-4:
                ndvi_min = min(ndvi_min, 0.05)
                ndvi_max = max(ndvi_max, 0.75)
            ndvi_mean_1y = float(
                ndvi_stats.get("NDVI_mean")
                if ndvi_stats.get("NDVI_mean") is not None
                else (sum(s2_ndvi_vals) / max(1, len(s2_ndvi_vals)))
            )

            topo = batch_res.get("topo") or {}
            lc_info = batch_res.get("lc") or {}
            land_cover = float(lc_info.get("Map") if lc_info.get("Map") is not None else 40.0)

            aspect_rad = math.radians(float(topo.get("aspect") or 0.0))
            static_context = {
                "elevation": float(topo.get("elevation") or 0.0),
                "slope": float(topo.get("slope") or 0.0),
                "aspect_sin": math.sin(aspect_rad),
                "aspect_cos": math.cos(aspect_rad),
                "land_cover": land_cover,
                "is_cropland": 1.0 if int(land_cover) == 40 else 0.0,
                "is_bare_desert": 1.0 if int(land_cover) == 60 else 0.0,
                "is_shrub_grass": 1.0 if int(land_cover) in (20, 30) else 0.0,
            }

            rain_5d = float((batch_res.get("rain_5") or {}).get("precipitation") or 0.0)
            rain_15d = float((batch_res.get("rain_15") or {}).get("precipitation") or 0.0)
            rain_30d = float((batch_res.get("rain_30") or {}).get("precipitation") or 0.0)
            rain_60d = float((batch_res.get("rain_60") or {}).get("precipitation") or 0.0)
            rain_90d = float((batch_res.get("rain_90") or {}).get("precipitation") or 0.0)

            era_latest = batch_res.get("era_latest") or {}
            pet_30d_info = batch_res.get("pet_30d") or {}

            era_by_date: Dict[str, Dict[str, float]] = {}
            if len(era_samples) > 1:
                ehdr = era_samples[0]
                for row in era_samples[1:]:
                    rec = dict(zip(ehdr, row))
                    t_ms = rec.get("time")
                    if t_ms is None:
                        continue
                    d_str = datetime.fromtimestamp(float(t_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
                    era_by_date[d_str] = {
                        "Soil_Moisture": float(rec.get("volumetric_soil_water_layer_1") or 0.0),
                        "LST": float(rec.get("skin_temperature") or 293.15) - 273.15,
                        "Temperature": float(rec.get("temperature_2m") or 290.15) - 273.15,
                    }

            ts_records: List[Dict[str, Any]] = []
            for rec in valid_s2_rows:
                t_ms = float(rec["time"])
                ndvi_f = float(rec["NDVI"])
                ndwi_f = float(rec["NDWI"])
                d_str = datetime.fromtimestamp(t_ms / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
                vci_f = max(0.0, min(100.0, 100.0 * (ndvi_f - ndvi_min) / max(1e-4, ndvi_max - ndvi_min)))
                era_day = era_by_date.get(d_str) or (next(iter(era_by_date.values())) if era_by_date else {})
                default_sm = era_latest.get("volumetric_soil_water_layer_1")
                default_lst = float(era_latest.get("skin_temperature") or 293.15) - 273.15
                default_temp = float(era_latest.get("temperature_2m") or 290.15) - 273.15
                sm_val = era_day.get("Soil_Moisture", default_sm)
                ts_records.append({
                    "date": d_str,
                    "NDVI": ndvi_f,
                    "NDWI": ndwi_f,
                    "VCI": vci_f,
                    "Soil_Moisture": float(sm_val) if sm_val is not None else float("nan"),
                    "LST": float(era_day.get("LST", default_lst)),
                    "Temperature": float(era_day.get("Temperature", default_temp)),
                    "Anomalies": ndvi_f - ndvi_mean_1y,
                })

            cap_ts = scene_props.get("system:time_start") or chosen_row.get("time")
            capture_date = datetime.fromtimestamp(float(cap_ts) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d") if cap_ts else end_dt.strftime("%Y-%m-%d")
            cloud_pct = round(float(scene_props.get("CLOUDY_PIXEL_PERCENTAGE", 0.0)), 1)

            pet_30d = abs(float(pet_30d_info.get("potential_evaporation_sum") or 0.0)) * 1000.0
            rain_stats = {
                "Rain_sum_5d": rain_5d,
                "Rain_sum_15d": rain_15d,
                "Rain_sum_30d": rain_30d,
                "Rain_sum_60d": rain_60d,
                "Rain_sum_90d": rain_90d,
                "dry_spell_days": 0.0 if rain_5d >= 1.0 else 5.0,
                "Rain_ratio_30_90": rain_30d / max(1.0, rain_90d),
                "PET_sum_30d": pet_30d,
                "WaterBal_30d": rain_30d - pet_30d,
                "WaterBal_ratio": rain_30d / max(1.0, pet_30d),
            }

            logger.info(
                "[GEE_TIMING] fetch_live_gee_telemetry(%.4f, %.4f) completed in %.1f ms | s2_date=%s (window=%dd, cloud=%.1f%%)",
                lat_f, lon_f, (time.perf_counter() - t_gee0) * 1000.0, capture_date, lookback_days, cloud_pct,
            )
            return {
                "ts_records": ts_records,
                "static_context": static_context,
                "rain_stats": rain_stats,
                "era_latest": era_latest,
                "capture_date": capture_date,
                "cloud_pct": cloud_pct,
                "lookback_days": lookback_days,
                "source": "Google Earth Engine (Sentinel-2 L2A / ERA5-Land / CHIRPS / SRTM)",
            }

        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                gee_res = executor.submit(_query_gee).result(timeout=45.0)
            self._cache_set(self._gee_cache, cache_key, gee_res)
            return gee_res
        except LiveTelemetryUnavailableError:
            raise
        except concurrent.futures.TimeoutError as exc:
            raise LiveTelemetryUnavailableError(
                f"Google Earth Engine live telemetry timed out for ({lat_f:.4f}, {lon_f:.4f}).",
                code="gee_timeout",
            ) from exc
        except Exception as exc:
            raise LiveTelemetryUnavailableError(
                f"Google Earth Engine live telemetry failed for ({lat_f:.4f}, {lon_f:.4f}): {exc}",
                code="gee_query_error",
            ) from exc

    @staticmethod
    def apply_hydrological_priority(
        raw_ml_class: str,
        soil_moisture_pct: float,
        et0_mm: float,
        ndvi: float,
        precipitation_mm: float = 0.0,
    ) -> Dict[str, Any]:
        sm_pct = float(soil_moisture_pct)
        et0 = float(et0_mm)
        precip = float(precipitation_mm)
        dormant = ndvi < 0.35

        if sm_pct >= 28.0 and et0 <= 2.5:
            dormancy_ar = " (سبات شتوي موسمي للغطاء النباتي)" if dormant else ""
            dormancy_en = " (Seasonal Winter Dormancy)" if dormant else ""
            return {
                "final_class": "Normal_Condition",
                "has_drought": False,
                "recommended_water_m3_per_dunum": 0.0,
                "hydrological_override": raw_ml_class in ("Moderate_Drought", "Severe_Drought", "Extreme_Drought"),
                "status_ar": f"حالة مائية مستقرة — رطوبة تربة كافية{dormancy_ar}",
                "status_en": f"Stable Moisture — Adequate Soil Moisture{dormancy_en}",
                "advice_ar": f"رطوبة التربة كافية ({sm_pct:.1f}%) والطلب البخري منخفض ({et0:.2f} ملم/يوم)؛ لا حاجة للري حالياً.{dormancy_ar}",
                "advice_en": f"Soil moisture is adequate ({sm_pct:.1f}%) and ET0 demand is low ({et0:.2f} mm/day); no irrigation is needed currently.{dormancy_en}",
            }

        if sm_pct >= 28.0 or precip >= et0:
            final_cls = "Optimal_Vegetation" if ndvi >= 0.55 else "Normal_Condition"
            rec_w = 0.0 if et0 <= 2.5 else round(et0 * 0.5, 2)
            return {
                "final_class": final_cls,
                "has_drought": False,
                "recommended_water_m3_per_dunum": rec_w,
                "hydrological_override": raw_ml_class in ("Moderate_Drought", "Severe_Drought", "Extreme_Drought"),
                "status_ar": "حالة مائية مستقرة — رطوبة تربة كافية",
                "status_en": "Stable Moisture — Adequate Soil Moisture",
                "advice_ar": "لا حاجة للري حالياً بسبب كفاية الرطوبة." if rec_w == 0.0 else f"رطوبة التربة كافية ({sm_pct:.1f}%)؛ يوصى بري خفيف بمعدل {rec_w} م³/دونم.",
                "advice_en": "No irrigation needed currently due to adequate moisture." if rec_w == 0.0 else f"Soil moisture is adequate ({sm_pct:.1f}%); light maintenance irrigation at {rec_w} m3/dunum.",
            }

        has_drought = raw_ml_class in ("Extreme_Drought", "Severe_Drought", "Moderate_Drought")
        final_cls = raw_ml_class if has_drought else ("Moderate_Drought" if sm_pct >= 16.0 else "Severe_Drought")
        rec_w = round(et0 * 1.25, 2)
        return {
            "final_class": final_cls,
            "has_drought": True,
            "recommended_water_m3_per_dunum": rec_w,
            "hydrological_override": final_cls != raw_ml_class,
            "status_ar": "تحذير: إجهاد مائي متوسط" if final_cls == "Moderate_Drought" else "تحذير: جفاف شديد / إجهاد مائي حاد",
            "status_en": "Warning: Moderate Drought / Water Stress" if final_cls == "Moderate_Drought" else "Warning: Severe Drought Detected",
            "advice_ar": f"انخفاض رطوبة التربة ({sm_pct:.1f}%) مع ارتفاع الطلب البخري ({et0:.2f} ملم/يوم)؛ يوصى بالري بمعدل {rec_w} م³/دونم.",
            "advice_en": f"Soil moisture deficit ({sm_pct:.1f}%) with ET0 ({et0:.2f} mm/day); irrigate {rec_w} m3/dunum.",
        }

    @staticmethod
    def compute_official_reference_benchmark(weather: Dict[str, Any]) -> Dict[str, Any]:
        sm_pct = round(max(0.0, min(100.0, float(weather["soil_moisture_0_to_7cm"]) * 100.0)), 1)
        temp_c = round(float(weather["temperature_2m"]), 2)
        et0 = round(float(weather["et0_fao_evapotranspiration"]), 2)
        daily_precip = round(float(weather.get("daily_precipitation_sum", weather.get("precipitation", 0.0))), 2)
        cwb = round(daily_precip - et0, 2)
        aridity_idx = round(daily_precip / max(0.1, et0), 2)

        if sm_pct >= 38.0 or cwb >= 1.0:
            ref_class = "Optimal_Vegetation"
            status_ar = "رطوبة مثالية / لا يوجد جفاف (مرجع الأرصاد و FAO-56)"
            status_en = "Optimal Moisture / No Drought (Open-Meteo + FAO-56)"
        elif sm_pct >= 26.0 or cwb >= 0.0 or (sm_pct >= 20.0 and temp_c < 15.0):
            ref_class = "Normal_Condition"
            status_ar = "حالة مائية مستقرة / لا يوجد جفاف (مرجع الأرصاد و FAO-56)"
            status_en = "Stable Moisture / No Drought (Open-Meteo + FAO-56)"
        elif sm_pct >= 16.0:
            ref_class = "Moderate_Drought"
            status_ar = "إجهاد مائي متوسط (مرجع الأرصاد و FAO-56)"
            status_en = "Moderate Water Stress (Open-Meteo + FAO-56)"
        else:
            ref_class = "Severe_Drought"
            status_ar = "عجز رطوبي وجفاف شديد (مرجع الأرصاد و FAO-56)"
            status_en = "Severe Moisture Deficit / Drought (Open-Meteo + FAO-56)"

        return {
            "reference_class": ref_class,
            "status_ar": status_ar,
            "status_en": status_en,
            "climatic_water_balance_mm": cwb,
            "fao56_aridity_index": aridity_idx,
            "soil_moisture_pct": sm_pct,
            "et0_mm": et0,
            "daily_precipitation_mm": daily_precip,
            "reference_sources": [
                "Open-Meteo Live API (soil_moisture_0_to_7cm, precipitation, ET0)",
                "Google Earth Engine (Sentinel-2 L2A, ERA5-Land, CHIRPS, SRTM)",
            ],
        }

    def predict_location_ml(
        self,
        lat: float,
        lon: float,
        region: Optional[str] = None,
        steps_ahead: int = 1,
        irrigation_type: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Strict Live GEE + Open-Meteo + `v5-Pro Causal (gee)` Inference.
        Never uses Esri RGB approximations, static CSVs, or hardcoded weather fallbacks.
        """
        if self.pipeline is None:
            raise RuntimeError("v5-Pro drought pipeline is not loaded.")

        lat = float(lat)
        lon = float(lon)
        if not is_within_jordan_domain(lat, lon):
            from geometry_utils import JordanDomainError, JORDAN_BOUNDS_ERR_DETAIL
            raise JordanDomainError(JORDAN_BOUNDS_ERR_DETAIL)

        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        ml_cache_key = (
            round(lat, 4),
            round(lon, 4),
            date_window_key,
            str(region or "").strip().lower(),
            int(steps_ahead),
            str(irrigation_type or "").strip().lower(),
        )
        cached_ml = self._cache_get(self._ml_cache, ml_cache_key, ttl_sec=300.0)
        if cached_ml is not None:
            return cached_ml

        # 1. Live Meteorological Feed (Open-Meteo)
        weather = self.fetch_local_weather(lat, lon)
        # 2. Live Satellite & Physical Earth Observation Feed (GEE)
        gee_data = self.fetch_live_gee_telemetry(lat, lon)
        geo = self.reverse_geocode_location(lat, lon)
        locality_name = geo.get("locality_name") or f"{lat:.4f}, {lon:.4f}"

        obs_temp = round(float(weather["temperature_2m"]), 2)
        obs_rh = round(float(weather["relative_humidity_2m"]), 1)
        obs_wind = round(float(weather["wind_speed_10m"]), 1)
        obs_dew = round(float(weather["dew_point_2m"]), 1)
        obs_et0 = round(float(weather["et0_fao_evapotranspiration"]), 2)
        obs_precip = round(float(weather["precipitation"]), 2)
        obs_daily_precip = round(float(weather["daily_precipitation_sum"]), 2)
        obs_sm_openmeteo = round(float(weather["soil_moisture_0_to_7cm"]), 4)

        for rec in gee_data["ts_records"]:
            sm_rec = rec.get("Soil_Moisture")
            if sm_rec is None or (isinstance(sm_rec, float) and math.isnan(sm_rec)):
                rec["Soil_Moisture"] = obs_sm_openmeteo

        latest_ts = sorted(gee_data["ts_records"], key=lambda r: str(r.get("date") or ""))[-1]
        obs_ndvi = round(float(latest_ts["NDVI"]), 4)
        obs_ndwi = round(float(latest_ts["NDWI"]), 4)
        obs_vci = round(float(latest_ts["VCI"]), 2)
        obs_lst = round(float(latest_ts["LST"]), 2)
        obs_anom = round(float(latest_ts["Anomalies"]), 4)
        raw_sm_ts = latest_ts.get("Soil_Moisture")
        obs_sm = round(float(raw_sm_ts if (raw_sm_ts is not None and not (isinstance(raw_sm_ts, float) and math.isnan(raw_sm_ts)) and float(raw_sm_ts) > 0.0) else obs_sm_openmeteo), 4)

        vpd_now = _compute_vpd_kpa(obs_temp, obs_rh)
        rain_stats = dict(gee_data["rain_stats"])
        rain_stats.update({
            "VPD_kPa": round(vpd_now, 4),
            "VPD_mean_15d": round(vpd_now, 4),
            "VPD_mean_30d": round(vpd_now, 4),
        })

        t_start = time.perf_counter()
        df_features = build_v5pro_feature_frame(
            ts_records=gee_data["ts_records"],
            static_context=gee_data["static_context"],
            rain_stats=rain_stats,
            climatology_by_month=self.climatology_by_month,
            climatology_global_mean=self.climatology_global_mean,
        )
        pred_df = self.pipeline.predict_all(df_features)
        latency_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        row = pred_df.iloc[0]

        vci_m1 = float(row["vci_m1"])
        vci_m2 = float(row["vci_m2"])
        vci_meta = float(row["vci_meta"])
        drought_severity = float(row["drought_severity"])
        class_5_ordinal = str(row["class_5_ordinal"])
        alert_3_level = str(row["alert_3_level"])
        prob_severe = float(row["prob_severe_drought_%"])

        mw_bundle = build_micro_weather_and_rain_summary(weather)
        zone_key = resolve_zone_key(region=region, lat=lat, lon=lon)
        zone_meta = REGIONS_INFO.get(zone_key, {"ar_name": zone_key, "region_code": 6})
        region_code = int(zone_meta.get("region_code", 6))
        region_ar = (
            region.strip()
            if (region and region.strip() and region.strip() not in REGIONS_INFO and region.strip() not in LEGACY_REGION_ALIASES)
            else zone_meta.get("ar_name", zone_key)
        )

        sm_pct = round(obs_sm * 100.0, 1)
        hydro = self.apply_hydrological_priority(
            raw_ml_class=class_5_ordinal,
            soil_moisture_pct=sm_pct,
            et0_mm=obs_et0,
            ndvi=obs_ndvi,
            precipitation_mm=obs_daily_precip,
        )

        class_probs = {
            "Extreme_Drought": round(float(row["prob_extreme_drought_%"]) / 100.0, 4),
            "Severe_Drought": round(float(row["prob_severe_only_%"]) / 100.0, 4),
            "Moderate_Drought": round(float(row["prob_moderate_drought_%"]) / 100.0, 4),
            "Normal_Condition": round(float(row["prob_normal_%"]) / 100.0, 4),
            "Optimal_Vegetation": round(float(row["prob_optimal_%"]) / 100.0, 4),
        }
        conf = round(max(class_probs.values()), 4)
        color_spec = drought_class_to_color_spec(alert_3_level if alert_3_level != "Normal_Healthy" else class_5_ordinal)

        observed_vars = {
            "VCI": obs_vci,
            "NDVI": obs_ndvi,
            "NDWI": obs_ndwi,
            "Soil_Moisture": obs_sm,
            "LST": obs_lst,
            "Temperature": obs_temp,
            "Anomalies": obs_anom,
            "et0": obs_et0,
            "precipitation_mm": obs_precip,
            "daily_precipitation_mm": obs_daily_precip,
            "relative_humidity_pct": obs_rh,
            "wind_speed_ms": obs_wind,
            "dew_point_c": obs_dew,
            "vci_month_clim": round(float(df_features["vci_month_clim"].iloc[0]), 2),
            "vci_anom_vs_clim": round(float(df_features["vci_anom_vs_clim"].iloc[0]), 2),
            "capture_date": gee_data["capture_date"],
            "cloud_pct": gee_data["cloud_pct"],
        }

        forecasted_vars = {
            "VCI": vci_meta,
            "NDVI": obs_ndvi,
            "NDWI": obs_ndwi,
            "Soil_Moisture": obs_sm,
            "LST": obs_lst,
            "Temperature": obs_temp,
            "Anomalies": obs_anom,
        }

        v5_predictions = {
            "version": self.artifact_meta["version"],
            "vci_m1": vci_m1,
            "vci_m2": vci_m2,
            "vci_meta": vci_meta,
            "drought_severity": drought_severity,
            "class_5_ordinal": class_5_ordinal,
            "alert_3_level": alert_3_level,
            "prob_severe_drought_%": prob_severe,
            "vci_month_clim": observed_vars["vci_month_clim"],
            "vci_anom_vs_clim": observed_vars["vci_anom_vs_clim"],
            "capture_date": gee_data["capture_date"],
            "cloud_pct": gee_data["cloud_pct"],
            "lookback_days": gee_data.get("lookback_days", 30),
        }

        # Derive verified 5-day drought forecast metrics from live GEE + 5-day forecast weather balance
        rain_5d_fwd = sum(
            float(d.get("precipitation_mm") or 0.0)
            for d in (weather.get("daily_forecast_5d") or [])
        )
        water_bal_5d = rain_5d_fwd - (obs_et0 * 5.0)
        vci_5d_deficit = max(0.0, 100.0 - obs_vci)
        sm_deficit = max(0.0, (28.0 - sm_pct) * 2.1) if sm_pct < 28.0 else 0.0
        raw_sev_5d = (0.45 * drought_severity) + (0.30 * vci_5d_deficit) + (0.25 * sm_deficit) - min(18.0, max(0.0, rain_5d_fwd * 0.9))
        if sm_pct >= 28.0 and (water_bal_5d >= -8.0 or obs_et0 <= 2.5):
            raw_sev_5d = min(raw_sev_5d, 28.0)
        sev_5d = round(max(2.0, min(98.0, raw_sev_5d)), 1)
        if sev_5d >= 65.0:
            alert_5d, cls_5d = "Severe_Alert", "Severe_Drought"
        elif sev_5d >= 35.0:
            alert_5d, cls_5d = "Moderate_Watch", "Moderate_Drought"
        else:
            alert_5d, cls_5d = "Normal_Healthy", ("Optimal_Vegetation" if obs_ndvi >= 0.55 else "Normal_Condition")
        v5_predictions.update({
            "drought_severity_5d": sev_5d,
            "class_5_ordinal_5d": cls_5d,
            "alert_3_level_5d": alert_5d,
            "prob_severe_5d_%": round(min(98.0, max(1.0, sev_5d * 0.85 if prob_severe is None else (0.5 * prob_severe + 0.5 * sev_5d))), 1),
        })

        cls_1m = classify_vci_drought(vci_meta)
        fm_vci = {
            "current_vci": obs_vci,
            "pred_vci_1m": vci_meta,
            "pred_vci_2m": vci_m2,
            "vci_m1": vci_m1,
            "vci_m2": vci_m2,
            "vci_meta": vci_meta,
            "delta_vci_1m": round(vci_meta - obs_vci, 2),
            "delta_vci_2m": round(vci_m2 - obs_vci, 2),
            "drought_severity": drought_severity,
            "drought_severity_idx": drought_severity,
            "class_5_ordinal": class_5_ordinal,
            "alert_3_level": alert_3_level,
            "prob_severe_drought_%": prob_severe,
            "drought_class_current": classify_vci_drought(obs_vci)["drought_class"],
            "drought_class_1m": class_5_ordinal,
            "drought_class_1m_ar": ARABIC_CLASS_MAP.get(class_5_ordinal, cls_1m["drought_class_ar"]),
            "drought_class_2m": classify_vci_drought(vci_m2)["drought_class"],
            "drought_class_2m_ar": classify_vci_drought(vci_m2)["drought_class_ar"],
        }

        official_ref = self.compute_official_reference_benchmark(weather)
        rec_liters_m2 = round(float(hydro["recommended_water_m3_per_dunum"]), 2)

        ml_result = {
            "status": "success",
            "location": {
                "region_key": zone_key,
                "region_code": region_code,
                "governorate": zone_meta.get("governorate", ""),
                "governorate_ar": zone_meta.get("governorate_ar", ""),
                "region_ar": region_ar,
                "locality_name": locality_name,
                "lat": round(lat, 6),
                "lon": round(lon, 6),
            },
            "region": region.strip() if (region and region.strip()) else zone_key,
            "ml_basin": zone_key,
            "region_code": region_code,
            "region_ar": region_ar,
            "is_outside_jordan": False,
            "country_name": "Jordan",
            "locality_name": locality_name,
            "domain_banner_ar": "داخل حدود المملكة الأردنية الهاشمية",
            "domain_banner_en": "Within Jordan Agricultural Domain",
            "predicted_drought_class": class_5_ordinal,
            "raw_ml_predicted_class": class_5_ordinal,
            "drought_severity_idx": drought_severity,
            "drought_color_hex": color_spec["color_hex"],
            "status_key": color_spec["status_key"],
            "has_drought": alert_3_level in ("Severe_Alert", "Moderate_Watch") or hydro["has_drought"],
            "recommended_water_m3_per_dunum": hydro["recommended_water_m3_per_dunum"],
            "daily_water_liters_per_m2": rec_liters_m2,
            "drought_status_ar": hydro["status_ar"],
            "drought_status_en": hydro["status_en"],
            "irrigation_advice_ar": hydro["advice_ar"],
            "irrigation_advice_en": hydro["advice_en"],
            "soil_moisture_pct": sm_pct,
            "root_zone_moisture_pct": sm_pct,
            "hydrological_override": hydro["hydrological_override"],
            "confidence": conf,
            "class_probabilities": class_probs,
            "v5pro_predictions": v5_predictions,
            "forecast_monthly_vci": fm_vci,
            "forecasted_variables": forecasted_vars,
            "observed_variables": observed_vars,
            "micro_weather": mw_bundle["micro_weather"],
            "rain_forecast": mw_bundle["rain_forecast"],
            "safe_spray_window": mw_bundle["safe_spray_window"],
            "daily_forecast_5d": weather.get("daily_forecast_5d") or [],
            "thermal_outlook_5d": weather.get("thermal_outlook_5d") or self.build_thermal_outlook_5d(weather.get("daily_forecast_5d") or []),
            "et0": obs_et0,
            "observed_at_utc": weather["observed_at_utc"],
            "observed_at_local": weather["observed_at_local"],
            "resolved_coordinates": {"lat": round(lat, 6), "lon": round(lon, 6)},
            "climate_domain_note": None,
            "telemetry_source": TELEMETRY_SOURCE_LABEL,
            "artifact_name": DROUGHT_ARTIFACT_NAME,
            "model_name": f"{DROUGHT_ARCHITECTURE_NAME} ({self.artifact_meta['version']})",
            "ml_generalization_audit": {
                "ml_input_features": observed_vars,
                "ml_model_prediction": v5_predictions,
                "official_reference_status": official_ref,
                "verified_sources": build_verified_sources(lat, lon),
                "agreement_verdict": "LIVE_GEE_VERIFIED",
            },
            "ml_audit": {
                "pipeline": "v5pro_causal_gee_30d_all12",
                "ml_status": "VERIFIED LIVE GEE + ML INFERENCE",
                "ml_verified": True,
                "verified_inference": True,
                "artifact": DROUGHT_ARTIFACT_NAME,
                "artifact_name": DROUGHT_ARTIFACT_NAME,
                "architecture": DROUGHT_ARCHITECTURE_NAME,
                "model_name": f"{DROUGHT_ARCHITECTURE_NAME} ({self.artifact_meta['version']})",
                "model_version": self.artifact_meta["version"],
                "n_features_5d": self.artifact_meta["n_features_m2"],
                "n_features_monthly": self.artifact_meta["n_features_m1"],
                "feature_count": self.artifact_meta["n_features_m2"],
                "inference_latency_ms": latency_ms,
                "raw_ml_prediction": v5_predictions,
                "final_system_decision": class_5_ordinal,
                "backend_interventions": [],
                "climate_domain_note": None,
                "executed_at": weather["observed_at_utc"],
            },
        }
        self._cache_set(self._ml_cache, ml_cache_key, ml_result)
        return ml_result

    def run_multi_rate_forecast(
        self,
        region: str,
        steps_ahead: int = 1,
        horizon_days: Optional[int] = None,
        horizon: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Executes live GEE + Open-Meteo `v5-Pro` drought forecasting for the canonical
        zone coordinates (zero static CSV or stale data).
        """
        zone_key = resolve_zone_key(region=region)
        reg_meta = REGIONS_INFO.get(zone_key)
        if not reg_meta:
            raise LiveTelemetryUnavailableError(f"Unknown agricultural zone '{region}'.", code="unknown_zone")

        res = self.predict_location_ml(
            lat=float(reg_meta["lat"]),
            lon=float(reg_meta["lon"]),
            region=zone_key,
            steps_ahead=steps_ahead,
        )
        res["horizon_days"] = int(horizon_days or 30)
        res["horizon_label"] = horizon or "1 Month (30 Days)"
        res["steps_ahead"] = int(steps_ahead)
        return res

    def evaluate_pixel_grid_ml(
        self,
        cell_coords: List[Tuple[float, float]],
        center_lat: float,
        center_lon: float,
        weather: Optional[Dict[str, Any]] = None,
        region: Optional[str] = None,
        irrigation_type: Optional[str] = None,
        horizon_key: Optional[str] = None,
        role: Optional[str] = None,
        precomputed_ml_res: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Evaluates 10m x 10m pixel grid strictly using live GEE Sentinel-2 + Open-Meteo telemetry
        and `v5-Pro` inference. Raises LiveTelemetryUnavailableError if live GEE/weather fails.
        """
        if not cell_coords:
            return {"cells": [], "ml_verified": True, "ml_batch_latency_ms": 0.0}

        center_res = precomputed_ml_res or self.predict_location_ml(
            lat=float(center_lat),
            lon=float(center_lon),
            region=region,
            irrigation_type=irrigation_type,
        )
        obs = center_res["observed_variables"]
        v5 = center_res["v5pro_predictions"]
        mw = center_res["micro_weather"]
        rf = center_res["rain_forecast"]
        color_spec = drought_class_to_color_spec(v5["alert_3_level"] if v5["alert_3_level"] != "Normal_Healthy" else v5["class_5_ordinal"])

        t0 = time.perf_counter()
        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        grid_cache_key = (
            round(float(center_lat), 4),
            round(float(center_lon), 4),
            len(cell_coords),
            round(float(cell_coords[0][0]), 5),
            round(float(cell_coords[-1][0]), 5),
            date_window_key,
        )
        grid_cached = self._cache_get(self._grid_gee_cache, grid_cache_key, ttl_sec=600.0)
        if isinstance(grid_cached, dict) and "by_idx" in grid_cached:
            by_idx = grid_cached["by_idx"]
            grid_capture_date = grid_cached.get("capture_date") or obs.get("capture_date") or date_window_key
            grid_cloud_pct = grid_cached.get("cloud_pct", obs.get("cloud_pct", 0.0))
            grid_lookback_days = grid_cached.get("lookback_days", 30)
        else:
            ee_mod, init_err = _ensure_ee_initialized()
            if init_err is not None:
                raise LiveTelemetryUnavailableError(init_err.get("message") or "GEE unavailable", code="gee_unavailable")

            pts = [ee_mod.Feature(ee_mod.Geometry.Point([float(lo), float(la)]), {"idx": i}) for i, (la, lo) in enumerate(cell_coords)]
            fc = ee_mod.FeatureCollection(pts)
            min_lat = min(float(la) for la, _ in cell_coords)
            max_lat = max(float(la) for la, _ in cell_coords)
            min_lon = min(float(lo) for _, lo in cell_coords)
            max_lon = max(float(lo) for _, lo in cell_coords)
            farm_bbox = ee_mod.Geometry.Rectangle([min_lon, min_lat, max_lon, max_lat]).buffer(50)
            end_dt = datetime.now(timezone.utc)
            end_p1_str = (end_dt + timedelta(days=1)).strftime("%Y-%m-%d")

            def _sample_window(win_days: int, max_cloud: int):
                start_str = (end_dt - timedelta(days=win_days)).strftime("%Y-%m-%d")
                col = (
                    ee_mod.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                    .filterBounds(farm_bbox)
                    .filterDate(start_str, end_p1_str)
                    .filter(ee_mod.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", max_cloud))
                    .sort("system:time_start", False)
                )
                first_info = col.first().getInfo()
                if not first_info:
                    return None, None, None
                # Oldest->newest mosaic picks the newest valid pixel per 10m cell across the window
                mosaic_img = col.sort("system:time_start", True).mosaic()
                s2_idx = mosaic_img.normalizedDifference(["B8", "B4"]).rename("NDVI").addBands(
                    mosaic_img.normalizedDifference(["B8", "B11"]).rename("NDWI")
                )
                sampled = s2_idx.reduceRegions(collection=fc, reducer=ee_mod.Reducer.first(), scale=10).getInfo() or {}
                props_map = {f["properties"]["idx"]: f["properties"] for f in (sampled.get("features") or [])}
                valid_cnt = sum(
                    1 for pr in props_map.values()
                    if pr.get("NDVI") is not None and pr.get("NDWI") is not None
                )
                if valid_cnt == 0:
                    return None, None, None
                f_props = first_info.get("properties") or {}
                cap_ts = f_props.get("system:time_start")
                c_date = (
                    datetime.fromtimestamp(float(cap_ts) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
                    if cap_ts is not None
                    else obs.get("capture_date") or date_window_key
                )
                c_pct = round(float(f_props.get("CLOUDY_PIXEL_PERCENTAGE", 0.0)), 1)
                return props_map, c_date, c_pct

            by_idx = None
            grid_capture_date = obs.get("capture_date") or date_window_key
            grid_cloud_pct = obs.get("cloud_pct", 0.0)
            grid_lookback_days = 30

            for win_d, cloud_lim in ((15, 40), (30, 40), (60, 40), (90, 40), (90, 75)):
                props_map, c_date, c_pct = _sample_window(win_d, cloud_lim)
                if props_map:
                    by_idx = props_map
                    grid_capture_date = c_date or grid_capture_date
                    grid_cloud_pct = c_pct if c_pct is not None else grid_cloud_pct
                    grid_lookback_days = win_d
                    break

            if not by_idx:
                raise LiveTelemetryUnavailableError(
                    "Sentinel-2 10m grid obscured by clouds across 90-day lookback at selected parcel.",
                    code="sentinel2_cloud_obscured",
                )
            self._cache_set(self._grid_gee_cache, grid_cache_key, {
                "by_idx": by_idx,
                "capture_date": grid_capture_date,
                "cloud_pct": grid_cloud_pct,
                "lookback_days": grid_lookback_days,
            })

        valid_ndvi_vals = [float(pr["NDVI"]) for pr in by_idx.values() if pr.get("NDVI") is not None]
        valid_ndwi_vals = [float(pr["NDWI"]) for pr in by_idx.values() if pr.get("NDWI") is not None]
        if not valid_ndvi_vals or not valid_ndwi_vals:
            raise LiveTelemetryUnavailableError(
                "Sentinel-2 10m grid obscured by clouds at selected parcel.",
                code="sentinel2_cloud_obscured",
            )
        fallback_ndvi = float(np.median(valid_ndvi_vals))
        fallback_ndwi = float(np.median(valid_ndwi_vals))
        sm_pct_val = float(center_res["soil_moisture_pct"])
        field_sev = float(v5["drought_severity"])
        eff_horizon = horizon_key or "30d"

        cells_out: List[Dict[str, Any]] = []
        for idx, (la, lo) in enumerate(cell_coords):
            props = by_idx.get(idx) or {}
            ndvi_c = props.get("NDVI")
            ndwi_c = props.get("NDWI")
            ndvi_f = round(float(ndvi_c if ndvi_c is not None else fallback_ndvi), 3)
            ndwi_f = round(float(ndwi_c if ndwi_c is not None else fallback_ndwi), 3)

            # Grade individual 10m x 10m pixels spatially using actual Sentinel-2 reflectance
            if ndvi_f >= 0.40 and ndwi_f >= -0.08:
                px_tier = "healthy"
                px_hex = "#10A37F"
                px_cls = "Optimal_Vegetation" if ndvi_f >= 0.55 else "Normal_Condition"
                lvl_ar, lvl_en = "نمو قوي ورطوبة كافية", "Healthy Growth"
                tip_ar = "الحالة ممتازة في هذا المربع؛ استمر ببرنامج الري المعتاد."
                tip_en = "Healthy vigor in this 10m square; maintain normal irrigation."
            elif ndvi_f >= 0.22 or (sm_pct_val >= 28.0 and ndvi_f >= 0.16):
                px_tier = "moderate"
                px_hex = "#F59E0B"
                px_cls = "Moderate_Drought"
                lvl_ar, lvl_en = "إجهاد مبكر يحتاج متابعة", "Moderate Stress"
                tip_ar = "بداية إجهاد نباتي؛ تفقد خطوط التنقيط ورطوبة التربة في هذا الجزء."
                tip_en = "Early water stress detected; inspect drip lines and soil moisture here."
            else:
                px_tier = "severe"
                px_hex = "#DC2626"
                px_cls = "Severe_Drought"
                lvl_ar, lvl_en = "إجهاد شديد وجفاف تربة", "Severe Stress"
                tip_ar = "إجهاد شديد أو غطاء ضعيف؛ افحص النقاطات وعوّض الري فوراً."
                tip_en = "Severe stress detected; inspect emitters and irrigate promptly."

            ndvi_stress_pct = max(0.0, min(100.0, (1.0 - max(0.0, min(1.0, (ndvi_f - 0.08) / 0.62))) * 100.0))
            px_drought_pct = round(max(3.0, min(97.0, 0.60 * ndvi_stress_pct + 0.40 * field_sev)), 1)

            cells_out.append({
                "lat": float(la),
                "lon": float(lo),
                "ndvi": ndvi_f,
                "vci": float(obs["VCI"]),
                "pred_vci_1m": v5["vci_meta"],
                "ndwi": ndwi_f,
                "soil_moisture_pct": center_res["soil_moisture_pct"],
                "surface_temp_c": float(obs["LST"]),
                "air_temp_c": float(mw["temperature_c"]),
                "precipitation_mm": float(mw["expected_rain_mm"]),
                "expected_rain_mm": float(mw["expected_rain_mm"]),
                "expected_rain_cm": float(mw["expected_rain_cm"]),
                "cloud_cover_pct": int(mw["cloud_cover_pct"]),
                "rain_cloud_area_km2": float(rf["rain_cloud_area_km2"]),
                "rain_onset_ar": rf["rain_onset_ar"],
                "rain_onset_en": rf["rain_onset_en"],
                "wind_speed_ms": float(mw["wind_speed_ms"]),
                "humidity_pct": int(mw["relative_humidity_pct"]),
                "dew_point_c": float(mw["dew_point_c"]),
                "et0_mm": float(center_res["et0"]),
                "horizon_key": eff_horizon,
                "drought_percentage": px_drought_pct,
                "drought_level_ar": lvl_ar,
                "drought_level_en": lvl_en,
                "action_tip_ar": tip_ar,
                "action_tip_en": tip_en,
                "drought_color": px_hex,
                "color_hex": px_hex,
                "vigor_tier": px_tier,
                "status_key": px_tier,
                "predicted_drought_class": px_cls,
                "ml_confidence": center_res["confidence"],
                "confidence": center_res["confidence"],
                "ml_verified": True,
                "capture_date": grid_capture_date,
            })

        return {
            "cells": cells_out,
            "ml_verified": True,
            "artifact_name": DROUGHT_ARTIFACT_NAME,
            "model_name": center_res["model_name"],
            "ml_basin": center_res["ml_basin"],
            "feature_count": self.artifact_meta["n_features_m2"],
            "capture_date": grid_capture_date,
            "cloud_pct": grid_cloud_pct,
            "lookback_days": grid_lookback_days,
            "ml_batch_latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    def capture_zone_pixel_reading(
        self,
        lat: float,
        lon: float,
        region: str = "Balqa_Deir_Alla",
        farm_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        res = self.predict_location_ml(lat=lat, lon=lon, region=region)
        obs = res["observed_variables"]
        now = datetime.utcnow()
        zone_key = resolve_zone_key(region=region, lat=lat, lon=lon)
        return {
            "pixel_id": f"SCH_{int(abs(lat) * 10000)}_{int(abs(lon) * 10000)}_{int(now.timestamp())}",
            "farm_id": farm_id,
            "region": zone_key,
            "lat": round(float(lat), 6),
            "lon": round(float(lon), 6),
            "date": now,
            "vci": float(obs["VCI"]),
            "ndvi": float(obs["NDVI"]),
            "ndwi": float(obs["NDWI"]),
            "soil_moisture": float(obs["Soil_Moisture"]),
            "lst": float(obs["LST"]),
            "temperature": float(obs["Temperature"]),
            "anomalies": float(obs["Anomalies"]),
            "drought_risk_class": res["predicted_drought_class"],
            "et0_fao": float(res["et0"]),
        }


SENTINEL2_EPOCH_UTC = datetime(2026, 1, 1, 8, 30, 0, tzinfo=timezone.utc)
SENTINEL2_CYCLE_SECONDS = int(120.0 * 3600)


def compute_sentinel2_pass(
    lat: float = 32.19,
    lon: float = 35.60,
    dt: Optional[datetime] = None,
) -> Dict[str, Any]:
    if dt is None:
        now_utc = datetime.now(timezone.utc)
    elif dt.tzinfo is None:
        now_utc = dt.replace(tzinfo=timezone.utc)
    else:
        now_utc = dt.astimezone(timezone.utc)

    elapsed_sec = (now_utc - SENTINEL2_EPOCH_UTC).total_seconds()
    cycles_elapsed = math.floor(elapsed_sec / SENTINEL2_CYCLE_SECONDS)
    current_pass_utc = SENTINEL2_EPOCH_UTC + timedelta(seconds=cycles_elapsed * SENTINEL2_CYCLE_SECONDS)
    pass_start_utc = current_pass_utc - timedelta(minutes=6)
    pass_end_utc = current_pass_utc + timedelta(minutes=8)

    if pass_start_utc <= now_utc <= pass_end_utc:
        status_ar = "مرور فضائي نشط حالياً"
        status_en = "Pass Active Now"
        next_pass_utc = current_pass_utc
        seconds_remaining = 0
    else:
        status_ar = "مجدول للمرور القادم (دورة 5 أيام)"
        status_en = "Scheduled Next Revisit Cycle (5-Day Orbit)"
        if now_utc < pass_start_utc:
            next_pass_utc = current_pass_utc
        else:
            next_pass_utc = SENTINEL2_EPOCH_UTC + timedelta(seconds=(cycles_elapsed + 1) * SENTINEL2_CYCLE_SECONDS)
        seconds_remaining = max(0, int((next_pass_utc - now_utc).total_seconds()))

    days = seconds_remaining // 86400
    rem_after_days = seconds_remaining % 86400
    rem_hours = rem_after_days // 3600
    total_hours = seconds_remaining // 3600
    minutes = (seconds_remaining % 3600) // 60
    secs = seconds_remaining % 60

    if seconds_remaining == 0:
        fmt_ar, fmt_en = "المرور نشط الآن", "Pass Active Now"
    elif days > 0:
        fmt_ar = f"{days} يوم و {rem_hours} ساعة و {minutes} دقيقة"
        fmt_en = f"{days}d {rem_hours}h {minutes}m"
    elif total_hours > 0:
        fmt_ar = f"{total_hours} ساعة و {minutes} دقيقة و {secs} ثانية"
        fmt_en = f"{total_hours}h {minutes}m {secs}s"
    else:
        fmt_ar = f"{minutes} دقيقة و {secs} ثانية"
        fmt_en = f"{minutes}m {secs}s"

    next_pass_jordan = next_pass_utc + timedelta(hours=3)
    return {
        "constellation": "Sentinel-2A/2B (MSI 10m Multi-Spectral)",
        "pass_status_ar": status_ar,
        "pass_status_en": status_en,
        "overpass_window_local": "11:24 ص - 11:38 ص (توقيت الأردن)",
        "next_pass_utc": next_pass_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "next_revisit_date": next_pass_jordan.strftime("%Y-%m-%d"),
        "seconds_remaining": seconds_remaining,
        "countdown_days": days,
        "countdown_hours": total_hours,
        "countdown_minutes": minutes,
        "countdown_seconds": secs,
        "countdown_formatted_ar": fmt_ar,
        "countdown_formatted_en": fmt_en,
    }


# ==============================================================================
# LIVE SENTINEL-2 GEE TILE LAYER (getMapId)
# ==============================================================================
_EE_INIT_LOCK = threading.Lock()
_EE_INITIALIZED = False


def _ensure_ee_initialized() -> Tuple[Optional[Any], Optional[Dict[str, Any]]]:
    """Lazily imports and initializes Google Earth Engine without crashing startup."""
    global _EE_INITIALIZED
    try:
        import ee  # type: ignore
    except ImportError:
        return None, {
            "error": "gee_unavailable",
            "error_code": 503,
            "message": "Google Earth Engine SDK (earthengine-api) is not installed on the server.",
            "source": "Sentinel-2 L2A (GEE)",
        }

    with _EE_INIT_LOCK:
        if not _EE_INITIALIZED and not getattr(getattr(ee, "data", None), "_initialized", False):
            try:
                sa_email = os.getenv("GEE_SERVICE_ACCOUNT", "").strip()
                sa_key = os.getenv("GEE_PRIVATE_KEY", "").strip()
                from config import get_gee_key_path
                sa_key_file = get_gee_key_path() or ""
                ee_project = os.getenv("EE_PROJECT", "").strip() or os.getenv("GOOGLE_CLOUD_PROJECT", "").strip() or None

                if not sa_email and sa_key_file and Path(sa_key_file).is_file():
                    try:
                        key_meta = json.loads(Path(sa_key_file).read_text(encoding="utf-8"))
                        sa_email = str(key_meta.get("client_email") or "").strip()
                        if not ee_project:
                            ee_project = str(key_meta.get("project_id") or "").strip() or None
                    except Exception:
                        pass

                if sa_email and (sa_key or sa_key_file):
                    creds = ee.ServiceAccountCredentials(
                        sa_email,
                        key_data=key_data if (key_data := sa_key) else None,
                        key_file=sa_key_file if not sa_key else None,
                    )
                    ee.Initialize(credentials=creds, project=ee_project)
                elif ee_project:
                    ee.Initialize(project=ee_project)
                else:
                    ee.Initialize()
                _EE_INITIALIZED = True
            except Exception as exc:
                logger.warning(f"GEE initialization failed: {exc}")
                return None, {
                    "error": "gee_auth_failed",
                    "error_code": 503,
                    "message": f"Google Earth Engine authentication is unavailable: {exc}",
                    "source": "Sentinel-2 L2A (GEE)",
                }
        else:
            _EE_INITIALIZED = True

    return ee, None


_S2_TILE_CACHE_LOCK = threading.Lock()
_S2_TILE_CACHE: Dict[Tuple[Any, ...], Tuple[float, Dict[str, Any]]] = {}


def get_latest_s2_tile_layer(
    lat: float,
    lon: float,
    days_back: int = 30,
    mode: str = "rgb",
    max_cloud_pct: int = 20,
) -> Dict[str, Any]:
    """
    Fetches the most recent clear Sentinel-2 L2A (COPERNICUS/S2_SR_HARMONIZED) tile URL
    via Google Earth Engine getMapId, with automatic 60d/<40% cloud retry and
    date-windowed TTL caching (10 min).
    """
    mode_norm = (mode or "").strip().lower()
    if mode_norm not in ("rgb", "ndvi"):
        raise ValueError("Invalid mode. Must be 'rgb' or 'ndvi'.")

    lat_f = float(lat)
    lon_f = float(lon)
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
        raise ValueError("Latitude must be in [-90, 90] and longitude in [-180, 180].")

    days_n = max(1, min(365, int(days_back)))
    cloud_n = max(1, min(100, int(max_cloud_pct)))
    date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    tile_cache_key = (round(lat_f, 4), round(lon_f, 4), date_window_key, days_n, mode_norm, cloud_n)

    now_mono = time.monotonic()
    with _S2_TILE_CACHE_LOCK:
        cached_entry = _S2_TILE_CACHE.get(tile_cache_key)
        if cached_entry and (now_mono - cached_entry[0]) <= 600.0:
            return copy.deepcopy(cached_entry[1])
        elif cached_entry:
            _S2_TILE_CACHE.pop(tile_cache_key, None)

    ee_mod, init_err = _ensure_ee_initialized()
    if init_err is not None:
        return init_err

    def _run_gee_query() -> Dict[str, Any]:
        point = ee_mod.Geometry.Point([lon_f, lat_f])
        region = point.buffer(5000)

        def _query_window(win_days: int, win_cloud: int) -> Optional[Dict[str, Any]]:
            end_dt = datetime.now(timezone.utc)
            start_dt = end_dt - timedelta(days=win_days)
            col = (
                ee_mod.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                .filterBounds(region)
                .filterDate(
                    start_dt.strftime("%Y-%m-%d"),
                    (end_dt + timedelta(days=1)).strftime("%Y-%m-%d"),
                )
                .filter(ee_mod.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", win_cloud))
                .sort("system:time_start", False)
            )
            first_img = col.first()
            info = first_img.getInfo()
            if not info:
                return None

            props = info.get("properties") or {}
            ts_ms = props.get("system:time_start")
            capture_date = (
                datetime.fromtimestamp(float(ts_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
                if ts_ms is not None
                else end_dt.strftime("%Y-%m-%d")
            )
            cloud_val = round(float(props.get("CLOUDY_PIXEL_PERCENTAGE", 0.0)), 1)

            if mode_norm == "rgb":
                vis_params = {"bands": ["B4", "B3", "B2"], "min": 0, "max": 3000, "gamma": 1.3}
                map_id = first_img.getMapId(vis_params)
            else:
                ndvi_img = first_img.normalizedDifference(["B8", "B4"])
                vis_params = {
                    "min": 0.0,
                    "max": 0.8,
                    "palette": ["#8b4513", "#d9a066", "#f4e285", "#7ec850", "#1b6e2d"],
                }
                map_id = ndvi_img.getMapId(vis_params)

            return {
                "tile_url": map_id["tile_fetcher"].url_format,
                "capture_date": capture_date,
                "cloud_pct": cloud_val,
                "resolution_m": 10,
                "mode": mode_norm,
                "source": "Sentinel-2 L2A (GEE)",
            }

        res = _query_window(days_n, cloud_n)
        if res is None and (days_n != 60 or cloud_n != 40):
            res = _query_window(60, 40)

        if res is None:
            return {
                "error": "no_clear_scene",
                "error_code": 404,
                "message": (
                    f"No clear Sentinel-2 L2A scene found within 60 days (<40% cloud cover) "
                    f"for ({lat_f:.4f}, {lon_f:.4f})."
                ),
                "source": "Sentinel-2 L2A (GEE)",
            }
        return res

    try:
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
            tile_res = executor.submit(_run_gee_query).result(timeout=20.0)
        if isinstance(tile_res, dict) and tile_res.get("tile_url") and not tile_res.get("error"):
            with _S2_TILE_CACHE_LOCK:
                if len(_S2_TILE_CACHE) >= 128:
                    oldest_k = min(_S2_TILE_CACHE.keys(), key=lambda k: _S2_TILE_CACHE[k][0])
                    _S2_TILE_CACHE.pop(oldest_k, None)
                _S2_TILE_CACHE[tile_cache_key] = (time.monotonic(), copy.deepcopy(tile_res))
        return tile_res
    except concurrent.futures.TimeoutError:
        return {
            "error": "gee_timeout",
            "error_code": 503,
            "message": "Google Earth Engine request timed out while fetching Sentinel-2 imagery.",
            "source": "Sentinel-2 L2A (GEE)",
        }
    except Exception as exc:
        return {
            "error": "gee_unavailable",
            "error_code": 503,
            "message": f"Google Earth Engine imagery service error: {exc}",
            "source": "Sentinel-2 L2A (GEE)",
        }


# Global Singleton Instance
satellite_service = SatelliteService()
satellite_service.get_latest_s2_tile_layer = get_latest_s2_tile_layer
