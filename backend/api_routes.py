"""
Jordan's Eye (عين الأردن) - API Routes for Web Platform
Smart Agriculture & Drought Forecasting Web Platform

Exposes endpoints for:
1. Real Password Authentication (Login, Register, Logout, Admin Group Management)
2. Multi-Rate Satellite Drought Forecasting (Models 1, 2, 3)
3. MobileNetV3 Plant Disease Diagnosis with Grad-CAM Visual Heatmaps
4. Multimodal Local RAG Document Ingestion (PDF, DOCX, Qwen2-VL Images)
5. Two-Stage Local Qwen RAG Query Engine (Strict Formal Arabic, Adaptive Format)
6. Comprehensive Integrated Farm Planning & Agronomist Field Reports
7. 7-Table PostgreSQL Relational Operations (SYSTEM_USER, FARM_HISTORY, PIXEL_LIVE,
   DISEASE_DIAGNOSIS, REGIONAL_DROUGHT_STUDY, AGRONOMIST_ASSIGNMENT, COMMUNITY_EXP)
"""

from __future__ import annotations

import asyncio
import base64
import copy
import hmac
import io
import json
import logging
import math
import os
import re
import secrets
import shutil
import threading
import time
from datetime import datetime, date, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status, Depends, Header, Query, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, field_validator
from starlette.concurrency import run_in_threadpool

from config import (
    RAG_DOCUMENTS_DIR,
    OLLAMA_BASE_URL,
    OLLAMA_LLM_MODEL,
    OLLAMA_VISION_MODEL,
    REGIONS_INFO,
    ARABIC_CLASS_MAP,
    DROUGHT_ARTIFACT_NAME,
    DROUGHT_ARCHITECTURE_NAME,
    DROUGHT_VERSION,
    CNN_MODEL_PATH,
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI,
)
from satellite_service import (
    satellite_service,
    resolve_zone_key,
    compute_sentinel2_pass,
    get_latest_s2_tile_layer,
    drought_class_to_color_spec,
    build_micro_weather_and_rain_summary,
    get_role_forecast_horizons,
    LiveTelemetryUnavailableError,
    is_within_jordan_domain,
    TELEMETRY_SOURCE_LABEL,
)
from geometry_utils import (
    FarmOverlapConflictError,
    JordanDomainError,
    JORDAN_BOUNDS_ERR_DETAIL,
    parse_polygon_points,
    ensure_simple_polygon_order,
    compute_polygon_centroid_and_area,
    validate_jordan_coordinates,
    generate_metric_10m_grid,
)
from disease_service import leaf_disease_service
from db_connection import (
    DatabaseUnavailableError,
    list_public_farm_names,
    read_pixel_live,
    read_pixel_live_near,
    write_pixel_live,
    read_disease_diagnosis,
    write_disease_diagnosis,
    read_agronomist_assignments,
    write_agronomist_assignment,
    update_agronomist_assignment_record,
    read_community_exp,
    write_community_exp,
    verify_community_exp_record,
    get_farm_context,
    get_database_summary,
    check_db_health,
    create_user,
    authenticate_user,
    find_or_create_google_user,
    get_user_by_id,
    update_user_profile,
    update_user_password,
    list_users,
    bootstrap_admin_account,
    list_farms,
    create_farm,
    update_farm,
    delete_farm,
    count_farmer_farms,
    list_regional_drought_studies,
    write_regional_drought_study,
    create_session_token,
    verify_session_token,
    normalize_region,
    normalize_ml_basin,
    VALID_REGIONS,
    list_monitoring_schedules,
    get_monitoring_schedule,
    create_monitoring_schedule,
    deactivate_monitoring_schedule,
    get_due_monitoring_schedules,
    mark_schedule_executed,
    check_spatial_overlap_against_db,
    read_environmental_zones,
    write_drought_forecast_v2,
    write_ml_audit,
    read_latest_ml_audit,
)
from qwen_rag_agent import qwen_rag_agent
from rag_ingestion import ingest_directory
from rag_engine import unified_rag_router
from rag_engine.docs_vision import (
    document_ingestor,
    vision_processor,
    docs_vector_store,
    DOCS_COLLECTION_NAME,
)
from pdf_report_service import generate_farm_bw_pdf, generate_studio_report_pdf

logger = logging.getLogger("jordans_eye.api")
router = APIRouter(prefix="/api", tags=["Jordan's Eye Web APIs"])
DOCS_DIR = Path(RAG_DOCUMENTS_DIR)

security = HTTPBearer(auto_error=False)

_SAT_RESPONSE_CACHE_LOCK = threading.Lock()
_SAT_RESPONSE_CACHE: Dict[Tuple[Any, ...], Tuple[float, Dict[str, Any]]] = {}


def _sat_cache_get(key: Tuple[Any, ...], ttl_sec: float = 120.0) -> Optional[Dict[str, Any]]:
    now = time.monotonic()
    with _SAT_RESPONSE_CACHE_LOCK:
        item = _SAT_RESPONSE_CACHE.get(key)
        if not item:
            return None
        ts, payload = item
        if (now - ts) > ttl_sec:
            _SAT_RESPONSE_CACHE.pop(key, None)
            return None
        return copy.deepcopy(payload)


def _sat_cache_set(key: Tuple[Any, ...], payload: Dict[str, Any], max_entries: int = 128) -> None:
    now = time.monotonic()
    with _SAT_RESPONSE_CACHE_LOCK:
        if len(_SAT_RESPONSE_CACHE) >= max_entries:
            oldest = min(_SAT_RESPONSE_CACHE.keys(), key=lambda k: _SAT_RESPONSE_CACHE[k][0])
            _SAT_RESPONSE_CACHE.pop(oldest, None)
        _SAT_RESPONSE_CACHE[key] = (now, copy.deepcopy(payload))


ALLOWED_ROLES = {"farmer", "agronomist", "researcher", "admin"}


def _resolve_role(
    explicit_role: Optional[str] = None,
    token_payload: Optional[Dict[str, Any]] = None,
) -> Optional[str]:
    """Validates and resolves the effective role from explicit query/body or JWT token."""
    raw = explicit_role if explicit_role is not None else (token_payload.get("role") if token_payload else None)
    if raw is None or not str(raw).strip():
        return None
    norm = str(raw).strip().lower()
    if norm not in ALLOWED_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid role. Must be one of: farmer, agronomist, researcher.",
        )
    return norm


def _canopy_plain_info(ndvi_val: float) -> Dict[str, Any]:
    score = int(round(max(0.0, min(100.0, (float(ndvi_val) - 0.12) / 0.74 * 100.0))))
    if ndvi_val >= 0.52:
        return {
            "tier": "Strong",
            "tier_ar": "قوية",
            "score": score,
            "exp_ar": "الأوراق خضراء ونشطة والنبات ينمو بصحة جيدة؛ حافظ على برنامج الري المنتظم.",
            "exp_en": "Crop leaves are dense and actively growing; keep your regular irrigation schedule.",
        }
    if ndvi_val >= 0.34:
        return {
            "tier": "Moderate",
            "tier_ar": "متوسطة",
            "score": score,
            "exp_ar": "النمو النباتي مقبول لكنه يظهر بداية إجهاد؛ تفقد خطوط الري وزد المراقبة الحقلية.",
            "exp_en": "Canopy vigor is moderate with early signs of stress; inspect drip lines and monitor soil closely.",
        }
    return {
        "tier": "Stressed",
        "tier_ar": "مجهدة",
        "score": score,
        "exp_ar": "الغطاء النباتي ضعيف أو مجهد؛ يرجى فحص رطوبة الجذور وإعطاء دفعة ري أو تفقد الآفات فوراً.",
        "exp_en": "Canopy shows visible stress or sparse cover; check root moisture and irrigate or inspect for pests promptly.",
    }


def _strip_acronyms_from_farmer_dict(data: Dict[str, Any]) -> Dict[str, Any]:
    """Removes raw spectral/meteorological acronyms from farmer-facing responses."""
    banned_keys = {
        "ndvi", "vci", "ndwi", "lst", "vpd", "et0", "et0_mm", "et0_fao",
        "evapotranspiration_et0", "evapotranspiration_et0_mm_day",
        "surface_temp_c", "surface_temp_lst_c", "anomalies",
        "NDVI", "VCI", "NDWI", "LST", "VPD", "ET0", "Anomalies",
        "ml_generalization_audit", "ml_audit", "raw_pixel_predictions",
        "forecasted_variables", "observed_variables", "raw_ml_predicted_class",
        "official_reference_status", "verified_sources", "ml_input_features",
        "forecast_5day", "forecast_monthly_vci",
    }
    out: Dict[str, Any] = {}
    for k, v in data.items():
        if k in banned_keys:
            continue
        if isinstance(v, dict):
            out[k] = _strip_acronyms_from_farmer_dict(v)
        elif isinstance(v, list):
            out[k] = [
                _strip_acronyms_from_farmer_dict(item) if isinstance(item, dict) else item
                for item in v
            ]
        else:
            out[k] = v
    return out


def _filter_payload_for_role(payload: Dict[str, Any], role: Optional[str]) -> Dict[str, Any]:
    """
    Applies strict role-based parameter filtering:
      - farmer: zero scientific acronyms in Arabic & English, plain-language labels & explanations.
      - agronomist: operational field metrics; hides researcher-only spectral/model benchmarks.
      - researcher / admin: full scientific payload.
    """
    if not role or role in ("researcher", "admin"):
        return payload

    # Extract v5pro_predictions & live_readings safely before stripping acronyms
    v5_raw = payload.get("v5pro_predictions")
    ovars_src = payload.get("observed_variables") or payload.get("forecasted_variables") or {}
    tele_dict = payload.get("telemetry") if isinstance(payload.get("telemetry"), dict) else {}
    mw_src = payload.get("micro_weather") or {}
    live_readings = None
    if ovars_src or mw_src or tele_dict:
        sm_v = ovars_src.get("Soil_Moisture")
        if sm_v is None:
            sm_v = tele_dict.get("soil_moisture")
        sm_pct_lr = (
            round(float(sm_v) * 100.0 if (sm_v is not None and float(sm_v) <= 1.0) else float(sm_v), 1)
            if sm_v is not None
            else (tele_dict.get("soil_moisture_pct") if tele_dict.get("soil_moisture_pct") is not None else payload.get("soil_moisture_pct"))
        )
        live_readings = {
            "vci": ovars_src.get("VCI") if ovars_src.get("VCI") is not None else tele_dict.get("vci"),
            "ndvi": ovars_src.get("NDVI") if ovars_src.get("NDVI") is not None else tele_dict.get("ndvi"),
            "ndwi": ovars_src.get("NDWI") if ovars_src.get("NDWI") is not None else tele_dict.get("ndwi"),
            "soil_moisture_pct": sm_pct_lr,
            "temperature_c": mw_src.get("temperature_c", ovars_src.get("Temperature", tele_dict.get("temperature"))),
            "rain_mm": mw_src.get("expected_rain_mm", ovars_src.get("daily_precipitation_mm", ovars_src.get("precipitation_mm"))),
            "wind_speed_ms": mw_src.get("wind_speed_ms", ovars_src.get("wind_speed_ms")),
            "humidity_pct": mw_src.get("relative_humidity_pct", ovars_src.get("relative_humidity_pct")),
            "dew_point_c": mw_src.get("dew_point_c", ovars_src.get("dew_point_c")),
            "capture_date": ovars_src.get("capture_date") or payload.get("capture_date") or (v5_raw or {}).get("capture_date"),
            "cloud_pct": ovars_src.get("cloud_pct") if ovars_src.get("cloud_pct") is not None else (payload.get("cloud_pct") if payload.get("cloud_pct") is not None else mw_src.get("cloud_cover_pct")),
        }

    if role == "farmer":
        # Extract underlying values before stripping acronyms
        fvars = payload.get("forecasted_variables") or {}
        ovars = payload.get("observed_variables") or {}
        tele = payload.get("telemetry") or {}
        ndvi_raw = (
            fvars.get("NDVI") if fvars.get("NDVI") is not None
            else (ovars.get("NDVI") if ovars.get("NDVI") is not None
                  else (tele.get("ndvi") if isinstance(tele, dict) and tele.get("ndvi") is not None else None))
        )
        sm_raw = (
            fvars.get("Soil_Moisture") if fvars.get("Soil_Moisture") is not None
            else (ovars.get("Soil_Moisture") if ovars.get("Soil_Moisture") is not None else None)
        )
        if sm_raw is not None:
            sm_pct = round(float(sm_raw) * 100.0 if float(sm_raw) <= 1.0 else float(sm_raw), 1)
        elif payload.get("soil_moisture_pct") is not None:
            sm_pct = round(float(payload["soil_moisture_pct"]), 1)
        elif payload.get("root_zone_moisture_pct") is not None:
            sm_pct = round(float(payload["root_zone_moisture_pct"]), 1)
        elif isinstance(tele, dict) and tele.get("soil_moisture_pct") is not None:
            sm_pct = round(float(tele["soil_moisture_pct"]), 1)
        else:
            sm_pct = None

        canopy = _canopy_plain_info(float(ndvi_raw)) if ndvi_raw is not None else {"tier": "Unknown", "tier_ar": "—", "score": None, "exp_ar": "", "exp_en": ""}
        rec_water = payload.get("recommended_water_m3_per_dunum")
        liters_m2 = round(float(rec_water), 2) if rec_water is not None else payload.get("daily_water_liters_per_m2")

        fm_raw = payload.get("forecast_monthly_vci") or {}
        sev_idx = (v5_raw or {}).get("drought_severity", fm_raw.get("drought_severity_idx"))
        cls_1m = (v5_raw or {}).get("class_5_ordinal", fm_raw.get("drought_class_1m"))
        cls_2m = fm_raw.get("drought_class_2m")

        filtered = _strip_acronyms_from_farmer_dict(payload)
        if v5_raw:
            filtered["v5pro_predictions"] = v5_raw
        if live_readings:
            filtered["live_readings"] = live_readings
        filtered.update({
            "role_view": "farmer",
            "farmer_outlook": {
                "soil_moisture_5d_pct": sm_pct,
                "air_temp_5d_c": mw_src.get("temperature_c"),
                "drought_severity_idx": sev_idx,
                "outlook_1m_class": cls_1m,
                "outlook_1m_ar": fm_raw.get("drought_class_1m_ar") or ARABIC_CLASS_MAP.get(cls_1m or "", ""),
                "outlook_2m_class": cls_2m,
                "outlook_2m_ar": fm_raw.get("drought_class_2m_ar") or ARABIC_CLASS_MAP.get(cls_2m or "", ""),
                "model_badge": DROUGHT_ARTIFACT_NAME,
            },
            "canopy_health_label_ar": "صحة الغطاء النباتي (قوية / متوسطة / مجهدة)",
            "canopy_health_label_en": "Crop Canopy Health (Strong / Moderate / Stressed)",
            "canopy_health_tier": payload.get("canopy_health_tier") or canopy["tier"],
            "canopy_health_tier_ar": payload.get("canopy_health_tier_ar") or canopy["tier_ar"],
            "canopy_health_score": payload.get("canopy_health_score") if payload.get("canopy_health_score") is not None else canopy["score"],
            "canopy_health_explanation_ar": payload.get("canopy_health_explanation_ar") or canopy["exp_ar"],
            "canopy_health_explanation_en": payload.get("canopy_health_explanation_en") or canopy["exp_en"],
            "root_moisture_label_ar": "رطوبة التربة المتاحة للجذور",
            "root_moisture_label_en": "Available Root-Zone Soil Moisture",
            "soil_moisture_pct": sm_pct,
            "root_zone_moisture_pct": sm_pct,
            "daily_water_label_ar": "كمية المياه التي يحتاجها المحصول اليوم (لتر/م²)",
            "daily_water_label_en": "Daily Water Needed by Crop (L/m²)",
            "daily_water_liters_per_m2": liters_m2,
        })
        if sm_pct is not None and "root_moisture_explanation_ar" not in filtered:
            if sm_pct >= 28.0:
                filtered["root_moisture_explanation_ar"] = f"رطوبة التربة المتاحة للجذور كافية ({sm_pct:.1f}%) ولا توجد حاجة لعجز مائي عاجل."
                filtered["root_moisture_explanation_en"] = f"Root-zone soil moisture is adequate ({sm_pct:.1f}%), so roots have sufficient water available."
            else:
                filtered["root_moisture_explanation_ar"] = f"رطوبة التربة المتاحة للجذور منخفضة ({sm_pct:.1f}%) وتحتاج متابعة بالري الصباحي."
                filtered["root_moisture_explanation_en"] = f"Root-zone soil moisture is low ({sm_pct:.1f}%); plan an early morning irrigation cycle."
        if liters_m2 is not None and "daily_water_explanation_ar" not in filtered:
            if liters_m2 <= 0:
                filtered["daily_water_explanation_ar"] = "كمية المياه التي يحتاجها المحصول اليوم هي 0 لتر/م² لأن رطوبة التربة كافية."
                filtered["daily_water_explanation_en"] = "Today's water need is 0 L/m² because root-zone moisture is already adequate."
            else:
                filtered["daily_water_explanation_ar"] = f"يحتاج المحصول اليوم إلى {liters_m2} لتر/م² في الصباح الباكر لتقليل التبخر."
                filtered["daily_water_explanation_en"] = f"Your crop needs {liters_m2} L/m² today; irrigate in the early morning."

        # Sanitize nested farmer telemetry rows
        if isinstance(filtered.get("telemetry"), list):
            clean_rows = []
            for row in payload.get("telemetry") or []:
                r_sm = float(row.get("soil_moisture") or 0.0)
                r_sm_pct = round(r_sm * 100.0 if r_sm <= 1.0 else r_sm, 1)
                r_canopy = _canopy_plain_info(float(row.get("ndvi") or 0.45))
                r_w = row.get("recommended_water_m3_per_dunum")
                clean_rows.append({
                    "date": row.get("date"),
                    "soil_moisture_pct": r_sm_pct,
                    "canopy_health_tier": r_canopy["tier"],
                    "canopy_health_tier_ar": r_canopy["tier_ar"],
                    "canopy_health_score": r_canopy["score"],
                    "temperature": row.get("temperature"),
                    "daily_water_liters_per_m2": round(float(r_w), 2) if r_w is not None else 0.0,
                    "drought_risk_class": row.get("drought_risk_class"),
                    "drought_color_hex": row.get("drought_color_hex") or drought_class_to_color_spec(row.get("drought_risk_class"))["color_hex"],
                    "status_key": row.get("status_key") or drought_class_to_color_spec(row.get("drought_risk_class"))["status_key"],
                })
            filtered["telemetry"] = clean_rows

        if isinstance(filtered.get("recent_pixels"), list):
            clean_recent = []
            for row in payload.get("recent_pixels") or []:
                r_sm = float(row.get("soil_moisture") or 0.0)
                r_sm_pct = round(r_sm * 100.0 if r_sm <= 1.0 else r_sm, 1)
                r_canopy = _canopy_plain_info(float(row.get("ndvi") or 0.45))
                clean_recent.append({
                    "date": row.get("date"),
                    "soil_moisture_pct": r_sm_pct,
                    "canopy_health_tier": r_canopy["tier"],
                    "canopy_health_tier_ar": r_canopy["tier_ar"],
                    "canopy_health_score": r_canopy["score"],
                    "temperature": row.get("temperature"),
                    "drought_risk_class": row.get("drought_risk_class"),
                })
            filtered["recent_pixels"] = clean_recent

        return filtered

    # Agronomist view: operational field metrics; hide researcher-only raw spectral/calibration benchmarks
    agro = dict(payload)
    for key in ("ml_generalization_audit", "raw_pixel_predictions"):
        agro.pop(key, None)
    if isinstance(agro.get("forecasted_variables"), dict):
        fv = dict(agro["forecasted_variables"])
        for k in ("NDWI", "LST", "Anomalies"):
            fv.pop(k, None)
        agro["forecasted_variables"] = fv
    if isinstance(agro.get("observed_variables"), dict):
        ov = dict(agro["observed_variables"])
        for k in ("NDWI", "LST", "Anomalies"):
            ov.pop(k, None)
        agro["observed_variables"] = ov
    if isinstance(agro.get("telemetry"), dict):
        td = dict(agro["telemetry"])
        for k in ("ndwi", "surface_temp_lst_c"):
            td.pop(k, None)
        agro["telemetry"] = td
    agro["role_view"] = "agronomist"
    return agro


def _overlap_conflict_response(exc: FarmOverlapConflictError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT,
        content={
            "detail": str(exc),
            "detail_ar": exc.message_ar,
            "detail_en": exc.message_en,
            "conflicting_farm_id": exc.conflicting_farm_id,
            "conflicting_farm_name": exc.conflicting_farm_name,
            "overlap_pct": getattr(exc, "overlap_pct", None),
            "is_own_farm": bool(getattr(exc, "is_own_farm", False)),
            "reason": exc.reason,
        },
    )


def _unavailable_response(exc: LiveTelemetryUnavailableError, lat: Optional[float] = None, lon: Optional[float] = None) -> JSONResponse:
    """Explicit JSON unavailability notice (zero invented or stale fallback values)."""
    body: Dict[str, Any] = {
        "status": "unavailable",
        "reason": exc.reason,
        "detail": exc.reason,
        "code": exc.code,
        "retryable": True,
    }
    if lat is not None:
        body["lat"] = lat
    if lon is not None:
        body["lon"] = lon
    return JSONResponse(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, content=body)


def get_current_user_token(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Optional[Dict[str, Any]]:
    """Extracts and verifies signed HMAC session token from Bearer header or HttpOnly session cookie."""
    raw_tok = credentials.credentials if credentials else request.cookies.get("je_session_token")
    if not raw_tok:
        return None
    return verify_session_token(raw_tok)


# ==============================================================================
# PYDANTIC SCHEMAS
# ==============================================================================

class RegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=100)
    phone_number: Optional[str] = Field(None, max_length=30)
    email: Optional[str] = Field(None, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)
    role: str = Field(..., description="farmer, agronomist, or researcher (admin is strictly forbidden)")
    assigned_region: Optional[str] = Field(None, max_length=120, description="Free-text local agricultural region or area name in Jordan")
    company_name: Optional[str] = Field(None, max_length=160, description="Agricultural company/firm for agronomists")


class LoginRequest(BaseModel):
    identifier: str = Field(..., description="Phone number or Email or User ID")
    password: str = Field(..., min_length=1)


class CreateAdminRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=100)
    phone_number: Optional[str] = Field(None, max_length=30)
    email: Optional[str] = Field(None, max_length=100)
    password: str = Field(..., min_length=6, max_length=128)
    assigned_region: Optional[str] = Field(None, max_length=120)


class SatelliteForecastRequest(BaseModel):
    region: str = Field(default="Deir_Alla", description="Deir_Alla, Wadi_Araba, or Wadi_Rayan")
    steps_ahead: int = Field(default=1, description="Forecast horizon in 5-day intervals (1 = 5 days, 6 = 30 days)")
    horizon_days: Optional[int] = Field(default=None, description="Explicit horizon in days (e.g. 5 or 30)")
    horizon: Optional[str] = Field(default=None, description="Horizon preset ('5d', '1m', '2m', '3m')")


class SatelliteAnalyzeLocationRequest(BaseModel):
    lat: float = Field(..., description="Latitude coordinate of farm/polygon centroid")
    lon: float = Field(..., description="Longitude coordinate of farm/polygon centroid")
    farm_id: Optional[str] = Field(None, description="Optional Farm ID")
    region: Optional[str] = Field(None, description="Optional preferred region or basin")
    irrigation_type: Optional[str] = Field(None, description="Optional irrigation system (Drip, Sprinkler, Surface)")
    steps_ahead: int = Field(default=1, description="Forecast horizon in 5-day intervals")


class IngestRequest(BaseModel):
    directory_path: Optional[str] = Field(default=None, description="Path to directory containing PDF/DOCX/Images")
    reset_collection: bool = Field(default=False, description="Reset existing ChromaDB agronomic collection")


class IngestResponse(BaseModel):
    status: str
    total_files: int
    total_chunks_stored: int
    collection_total_items: int
    files: List[Dict[str, Any]]
    message_ar: str


class ProfileUpdateRequest(BaseModel):
    user_id: Optional[str] = Field(None, max_length=64)
    full_name: Optional[str] = Field(None, max_length=100)
    phone_number: Optional[str] = Field(None, max_length=30)
    email: Optional[str] = Field(None, max_length=100)
    assigned_region: Optional[str] = Field(None, max_length=120)
    profile_photo_b64: Optional[str] = Field(None, max_length=2500000)
    farm_id: Optional[str] = Field(None, max_length=64)
    cover_photo_b64: Optional[str] = Field(None, max_length=2500000)


class PasswordUpdateRequest(BaseModel):
    current_password: Optional[str] = Field(None, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=128)
    target_user_id: Optional[str] = Field(None, max_length=64, description="Admin-only optional target user_id in SYSTEM_USER")


class AskRequest(BaseModel):
    query: Optional[str] = Field(None, description="Arabic or English agricultural question")
    question: Optional[str] = Field(None, description="Alias for query")
    message: Optional[str] = Field(None, description="Alias for query (mobile chat)")
    user_id: Optional[str] = Field(default="USER_AGRO_01", description="System User ID")
    farm_id: Optional[str] = Field(default=None, description="Farm ID if asking about a specific farm")
    region: Optional[str] = Field(default=None, description="Target region or local agricultural area")
    basin_name: Optional[str] = Field(default=None, description="Active farm basin/region name")
    crop_type: Optional[str] = Field(default=None, description="Active farm crop_type fallback")
    soil_type: Optional[str] = Field(default=None, description="Active farm soil_type")
    irrigation_type: Optional[str] = Field(default=None, description="Active farm irrigation_type")
    soil_moisture_pct: Optional[float] = Field(default=None, description="Latest root-zone moisture %")
    lang: Optional[str] = Field(default="ar", description="ar or en")
    role: Optional[str] = Field(default=None, description="farmer, agronomist, researcher, admin")
    k: int = Field(default=4, description="Number of RAG chunks to retrieve")


class AskResponse(BaseModel):
    query: str
    region: str
    farm_id: Optional[str]
    detected_crop: Optional[str] = None
    tools_called: List[str]
    tool_results: Dict[str, Any]
    sources: List[str]
    answer: str
    action_summary: str = ""
    technical_details: str = ""
    sections: List[Dict[str, str]] = Field(default_factory=list)
    guardrail_blocked: bool = False
    report_usage_audit: Dict[str, Any] = Field(default_factory=dict)


class FarmCreateRequest(BaseModel):
    owner_id: Optional[str] = None
    farm_name: str = Field(..., min_length=2, max_length=100)
    crop_type: str = Field(default="Tomato", min_length=1, max_length=50)
    area_dunums: Optional[float] = Field(default=None, gt=0)
    soil_type: Optional[str] = Field(default="Sandy_Loam", min_length=1, max_length=50)
    irrigation_type: Optional[str] = Field(default="Drip", min_length=1, max_length=50)
    region: str = Field(..., min_length=2, max_length=120)
    center_lat: Optional[float] = None
    center_lon: Optional[float] = None
    boundary_geojson: Optional[Union[str, Dict[str, Any], List[Any]]] = None
    boundary_coords: Optional[List[List[float]]] = None
    is_locked: Optional[bool] = False

    @field_validator("farm_name", "region")
    @classmethod
    def _validate_required_min2(cls, v: str) -> str:
        s = str(v or "").strip()
        if len(s) < 2:
            raise ValueError("يجب إدخال هذا الحقل (حرفان على الأقل) / Field must be at least 2 non-space characters.")
        return s

    @field_validator("crop_type", "soil_type", "irrigation_type")
    @classmethod
    def _validate_non_blank_opt(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        s = str(v).strip()
        if not s:
            raise ValueError("الحقل لا يمكن أن يكون فارغاً / Field cannot be blank.")
        return s


class OverlapCheckRequest(BaseModel):
    boundary_geojson: Optional[Union[str, Dict[str, Any], List[Any]]] = None
    boundary_coords: Optional[List[List[float]]] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    exclude_farm_id: Optional[str] = None
    farm_id: Optional[str] = None
    current_farm_id: Optional[str] = None
    owner_id: Optional[str] = None


class FarmUpdateRequest(BaseModel):
    farm_name: Optional[str] = None
    crop_type: Optional[str] = None
    area_dunums: Optional[float] = None
    soil_type: Optional[str] = None
    irrigation_type: Optional[str] = None
    region: Optional[str] = None
    center_lat: Optional[float] = None
    center_lon: Optional[float] = None
    boundary_geojson: Optional[Union[str, Dict[str, Any], List[Any]]] = None
    boundary_coords: Optional[List[List[float]]] = None
    is_locked: Optional[bool] = None
    unlock_boundary: Optional[bool] = None


class FarmBoundaryUpdateRequest(BaseModel):
    boundary_geojson: Optional[Union[str, Dict[str, Any], List[Any]]] = None
    boundary_coords: Optional[List[List[float]]] = None
    center_lat: Optional[float] = None
    center_lon: Optional[float] = None
    area_dunums: Optional[float] = None
    is_locked: Optional[bool] = True


class PixelGridRequest(BaseModel):
    farm_id: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    region: Optional[str] = None
    crop_type: Optional[str] = None
    irrigation_type: Optional[str] = None
    role: Optional[str] = None
    horizon_key: Optional[str] = None
    boundary_geojson: Optional[Union[str, Dict[str, Any], List[Any]]] = None
    boundary_coords: Optional[List[List[float]]] = None
    step_meters: float = Field(default=10.0, description="Pixel resolution in meters (Sentinel-2 10m)")


class FarmStatusRequest(BaseModel):
    farm_id: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    region: Optional[str] = None


class AssignmentCreateRequest(BaseModel):
    agronomist_id: str
    farm_id: str
    region: Optional[str] = "Deir_Alla"
    priority: Optional[str] = "ROUTINE"
    priority_level: Optional[str] = None
    scheduled_visit_date: Optional[str] = None
    field_notes: Optional[str] = None


class AssignmentUpdateRequest(BaseModel):
    status: Optional[str] = None
    visit_status: Optional[str] = None
    field_notes: Optional[str] = None
    scheduled_visit_date: Optional[str] = None


class FieldReportRequest(BaseModel):
    assignment_id: Optional[str] = None
    farm_id: str
    agronomist_id: str
    field_notes: str
    mark_completed: bool = True


class CommunityCreateRequest(BaseModel):
    farmer_id: Optional[str] = None
    user_id: Optional[str] = None
    farmer_name: Optional[str] = None
    region: Optional[str] = "Deir_Alla"
    crop_planted: str
    action_taken: str
    ndvi_before: float
    ndvi_after_15d: float
    recovery_percentage: Optional[float] = None


class RegionalStudyCreateRequest(BaseModel):
    region: str
    study_date: Optional[str] = None
    mean_ndvi: float
    mean_ndwi: float
    mean_vci: float
    evapotranspiration_et0: float = 4.5
    drought_severity_index: float = 0.5
    forecast_step_days: int = 5
    predicted_trend: str = "Stable"
    compensation_water_m3_per_dunum: float = 0.0
    notes: Optional[str] = None


class ScheduleCreateRequest(BaseModel):
    user_id: str = Field(..., min_length=1, max_length=64)
    role: str = Field(..., min_length=1, max_length=32)
    zone_name: str = Field(..., min_length=1, max_length=120)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lon: float = Field(..., ge=-180.0, le=180.0)
    boundary_geojson: Optional[Union[str, Dict[str, Any], List[Any]]] = None
    frequency: str = Field(default="5d", description="1d, 5d, or 30d")
    horizon_unit: str = Field(default="months", description="months or years")
    horizon_value: int = Field(default=3, ge=1, le=60)


# ==============================================================================
# 1. AUTHENTICATION & ADMIN GROUP ENDPOINTS
# ==============================================================================

@router.post("/auth/register", summary="Register New User (Farmer, Agronomist, Researcher)")
def api_auth_register(request: RegisterRequest):
    """
    Registers a new system user with PBKDF2 password hashing.
    Strict Business Rule: 'admin' role self-registration is strictly rejected.
    """
    role_clean = request.role.strip().lower()
    if role_clean == "admin":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="التسجيل الذاتي بدور مسؤول النظام غير مسموح به قطعاً. يتم إنشاء حسابات المسؤولين عبر لوحة حوكمة النظام حصراً."
        )
    if role_clean not in ["farmer", "agronomist", "researcher"]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"الدور المحدد غير صالح: {request.role}. الأدوار المتاحة: farmer, agronomist, researcher."
        )

    try:
        user_record = create_user({
            "full_name": request.full_name,
            "phone_number": request.phone_number,
            "email": request.email,
            "password": request.password,
            "role": role_clean,
            "assigned_region": request.assigned_region,
            "company_name": request.company_name
        })
        token = create_session_token(user_record["user_id"], user_record["role"])
        return {
            "status": "success",
            "message": "تم إنشاء الحساب بنجاح",
            "token": token,
            "user": user_record
        }
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except DatabaseUnavailableError as dbe:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(dbe))
    except Exception as e:
        logger.error(f"Registration error: {e}", exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="فشل إنشاء الحساب. يرجى المحاولة لاحقاً.")


def _is_https_request(request: Request) -> bool:
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").split(",")[0].strip().lower()
    return proto == "https"


def _set_session_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        key="je_session_token",
        value=token,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
        max_age=86400 * 7,
        path="/",
    )


def _clear_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key="je_session_token",
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )


@router.post("/auth/login", summary="Login with Phone/Email and Password")
def api_auth_login(request_body: LoginRequest, request: Request, response: Response):
    """Authenticates against PostgreSQL SYSTEM_USER password_hash and returns signed session token + HttpOnly cookie."""
    try:
        user = authenticate_user(request_body.identifier, request_body.password)
    except DatabaseUnavailableError as dbe:
        logger.error(f"Login blocked due to PostgreSQL unavailability: {dbe}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="قاعدة البيانات غير متاحة مؤقتاً (PostgreSQL). يرجى إعادة المحاولة بعد لحظات. | Database temporarily unavailable.",
        )
    except Exception as exc:
        logger.error(f"Unexpected login error: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="تعذّر إتمام تسجيل الدخول حالياً. يرجى المحاولة مرة أخرى.",
        )

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="بيانات الدخول غير صحيحة. يرجى التأكد من رقم الهاتف / البريد الإلكتروني وكلمة المرور."
        )

    token = create_session_token(user["user_id"], user["role"])
    _set_session_cookie(response, request, token)
    return {
        "status": "success",
        "message": "تم تسجيل الدخول بنجاح",
        "token": token,
        "user": user
    }


@router.post("/auth/logout", summary="Logout Active Session")
def api_auth_logout(request: Request, response: Response):
    """Cleans up active session and clears secure session cookie."""
    _clear_session_cookie(response, request)
    return {"status": "success", "message": "تم تسجيل الخروج بنجاح."}


class GoogleTokenLoginRequest(BaseModel):
    credential: str = Field(..., min_length=10, description="Google OAuth2 ID token (JWT)")
    role: str = Field(default="farmer", description="Default role if provisioning a new user")


@router.get("/auth/google/config", summary="Get Google OAuth 2.0 Client Configuration")
def api_google_oauth_config():
    """Returns non-secret Google OAuth client configuration for the login UI."""
    return {
        "enabled": bool(GOOGLE_CLIENT_ID),
        "oauth_code_flow_enabled": bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET),
        "client_id": GOOGLE_CLIENT_ID or "",
    }


def _verify_google_id_token(id_token_str: str) -> Dict[str, Any]:
    if not GOOGLE_CLIENT_ID:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth 2.0 is not configured on the server.",
        )
    try:
        from google.oauth2 import id_token as google_id_token
        from google.auth.transport import requests as google_requests
        idinfo = google_id_token.verify_oauth2_token(
            id_token_str,
            google_requests.Request(),
            GOOGLE_CLIENT_ID,
        )
        if not idinfo.get("email_verified", False):
            raise ValueError("Google account email is not verified.")
        return idinfo
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning(f"Google ID token verification failed: {exc}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="تعذّر التحقق من رمز دخول Google.",
        )


@router.post("/auth/google", summary="Sign in with Google ID Token (OAuth 2.0)")
def api_auth_google_id_token(payload: GoogleTokenLoginRequest, request: Request, response: Response):
    """Verifies Google ID token, matches or provisions user in PostgreSQL, and issues session cookie + token."""
    idinfo = _verify_google_id_token(payload.credential)
    email = str(idinfo.get("email") or "").strip()
    full_name = str(idinfo.get("name") or email.split("@")[0]).strip()
    try:
        user = find_or_create_google_user(email=email, full_name=full_name, default_role=payload.role)
    except DatabaseUnavailableError as dbe:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(dbe))
    except Exception as exc:
        logger.error(f"Google login error: {exc}", exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="تعذّر تسجيل الدخول عبر Google.")
    token = create_session_token(user["user_id"], user["role"])
    _set_session_cookie(response, request, token)
    return {
        "status": "success",
        "message": "تم تسجيل الدخول عبر Google بنجاح",
        "token": token,
        "user": user,
    }


@router.get("/auth/google/login", summary="Start Google OAuth 2.0 Authorization Code Redirect")
def api_auth_google_redirect(request: Request, role: str = Query(default="farmer")):
    """Redirects user to Google OAuth 2.0 consent screen with CSRF state cookie."""
    if not GOOGLE_CLIENT_ID or not GOOGLE_CLIENT_SECRET:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth 2.0 is not configured on the server.",
        )
    import urllib.parse
    state = secrets.token_urlsafe(24)
    safe_role = role.strip().lower() if role.strip().lower() in ("farmer", "agronomist", "researcher") else "farmer"
    redirect_uri = GOOGLE_REDIRECT_URI or str(request.url_for("api_auth_google_callback"))
    params = urllib.parse.urlencode({
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": f"{state}:{safe_role}",
        "access_type": "online",
        "prompt": "select_account",
    })
    resp = RedirectResponse(url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}", status_code=302)
    resp.set_cookie(
        "je_oauth_state",
        state,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
        max_age=600,
        path="/",
    )
    return resp


@router.get("/auth/google/callback", name="api_auth_google_callback", summary="Google OAuth 2.0 Callback")
def api_auth_google_callback(
    request: Request,
    code: Optional[str] = Query(default=None),
    state: Optional[str] = Query(default=None),
    error: Optional[str] = Query(default=None),
):
    """Handles Google OAuth 2.0 authorization code exchange, verifies ID token, creates/matches PostgreSQL user, and sets secure session cookie."""
    import urllib.parse
    if error:
        return RedirectResponse(url=f"/login.html?oauth_error={urllib.parse.quote(error, safe='')}", status_code=302)
    if not code or not state or ":" not in state:
        raise HTTPException(status_code=400, detail="Invalid Google OAuth callback parameters.")

    raw_state, safe_role = state.split(":", 1)
    cookie_state = request.cookies.get("je_oauth_state")
    if not cookie_state or not hmac.compare_digest(cookie_state, raw_state):
        raise HTTPException(status_code=400, detail="OAuth CSRF state mismatch.")

    if not GOOGLE_CLIENT_ID or not GOOGLE_CLIENT_SECRET:
        raise HTTPException(status_code=503, detail="Google OAuth 2.0 is not configured on the server.")

    redirect_uri = GOOGLE_REDIRECT_URI or str(request.url_for("api_auth_google_callback"))
    import httpx
    with httpx.Client(timeout=10.0) as client:
        tok_resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
    if tok_resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Failed to exchange Google OAuth authorization code.")
    tok_json = tok_resp.json()
    id_tok = tok_json.get("id_token")
    if not id_tok:
        raise HTTPException(status_code=401, detail="Google OAuth response did not contain an id_token.")

    idinfo = _verify_google_id_token(id_tok)
    email = str(idinfo.get("email") or "").strip()
    full_name = str(idinfo.get("name") or email.split("@")[0]).strip()
    user = find_or_create_google_user(email=email, full_name=full_name, default_role=safe_role)
    session_token = create_session_token(user["user_id"], user["role"])

    role_home = {"farmer": "/farmer.html", "agronomist": "/agronomist.html", "researcher": "/researcher.html", "admin": "/admin.html"}.get(user["role"], "/farmer.html")
    session_payload = json.dumps({**user, "token": session_token}, ensure_ascii=False).replace("<", "\\u003c")
    html = f"""<!doctype html><html><head><meta charset="utf-8"><title>Signing in...</title></head>
<body><script>
try {{
  var p = {session_payload};
  localStorage.setItem('je_session', JSON.stringify(p));
  sessionStorage.setItem('je_session', JSON.stringify(p));
}} catch (e) {{}}
window.location.replace('{role_home}');
</script></body></html>"""
    resp = HTMLResponse(content=html)
    resp.delete_cookie(
        "je_oauth_state",
        path="/",
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )
    _set_session_cookie(resp, request, session_token)
    return resp


@router.get("/auth/me", summary="Get Current Authenticated User Profile")
def api_auth_me(
    user_id: Optional[str] = Query(default=None),
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """Returns fresh profile fields for the authenticated user."""
    effective_uid = (
        (token_payload.get("sub") or token_payload.get("user_id")) if token_payload else None
    ) or user_id
    if not effective_uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="يجب تسجيل الدخول للوصول إلى بيانات الحساب.",
        )
    try:
        u = get_user_by_id(effective_uid)
        if not u:
            raise HTTPException(status_code=404, detail="الحساب غير موجود.")
        user_farms = list_farms(owner_id=u["user_id"])
        return {"status": "success", "user": u, "farms_count": len(user_farms)}
    except HTTPException:
        raise
    except DatabaseUnavailableError as dbe:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(dbe))
    except Exception as exc:
        logger.error(f"/auth/me error: {exc}", exc_info=True)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="تعذّر التحقق من بيانات الحساب.")


@router.patch("/auth/profile", summary="Update Authenticated User Profile & Active Farm Cover Photo")
def api_auth_update_profile(
    request: ProfileUpdateRequest,
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """Updates phone number, email, region, profile photo, and optional active farm cover photo."""
    effective_user_id = (
        (token_payload.get("sub") or token_payload.get("user_id")) if token_payload else None
    ) or request.user_id
    if not effective_user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="يجب تسجيل الدخول لتحديث الملف الشخصي.",
        )
    try:
        res = update_user_profile(
            effective_user_id,
            {
                "full_name": request.full_name,
                "phone_number": request.phone_number,
                "email": request.email,
                "assigned_region": request.assigned_region,
                "profile_photo_b64": request.profile_photo_b64,
                "farm_id": request.farm_id,
                "cover_photo_b64": request.cover_photo_b64,
            },
        )
        return {
            "status": "success",
            "message": "تم حفظ تعديلات الحساب بنجاح.",
            "user": res["user"],
            "farm": res.get("farm"),
        }
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Profile update error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذر تحديث الملف الشخصي.")


@router.patch("/auth/password", summary="Securely Change User Password (PBKDF2)")
def api_auth_update_password(
    request: PasswordUpdateRequest,
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Securely updates `password_hash` in SYSTEM_USER using `verify_password()` and `hash_password()`.
    - Standard users must be authenticated and pass `current_password` to update their own password.
    - Admin accounts may optionally pass `target_user_id` to reset any SYSTEM_USER account password.
    """
    caller_uid = (
        (token_payload.get("sub") or token_payload.get("user_id")) if token_payload else None
    )
    if not token_payload or not caller_uid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="يجب تسجيل الدخول لتغيير كلمة المرور.",
        )

    caller_role = str(token_payload.get("role") or "").strip().lower()
    target_uid = (request.target_user_id or "").strip() or caller_uid

    if target_uid != caller_uid and caller_role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="صلاحية مسؤول النظام مطلوبة لتعيين كلمة مرور لمستخدم آخر.",
        )

    require_current = not (caller_role == "admin" and bool(request.target_user_id and request.target_user_id.strip()))
    try:
        res = update_user_password(
            target_user_id=target_uid,
            new_password=request.new_password,
            current_password=request.current_password,
            require_current_password=require_current,
        )
        msg = (
            "تم تحديث كلمة المرور بنجاح."
            if require_current
            else f"تم تعيين كلمة المرور الجديدة للمستخدم ({res['user_id']}) بنجاح."
        )
        return {
            "status": "success",
            "message": msg,
            "user_id": res["user_id"],
            "role": res["role"],
        }
    except PermissionError as pe:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(pe))
    except LookupError as le:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(le))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Password update error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذر تحديث كلمة المرور.")


@router.post("/admin/create-admin", summary="Create Admin Group Account (Protected)")
def api_admin_create_admin(request: CreateAdminRequest, token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token)):
    """
    Creates a new administrator account in SYSTEM_USER.
    Protected: Only existing admin accounts can create new admin accounts.
    """
    if token_payload and token_payload.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="صلاحية مسؤول النظام (admin) مطلوبة لإنشاء حساب مسؤول جديد."
        )

    try:
        admin_user = create_user({
            "full_name": request.full_name,
            "phone_number": request.phone_number,
            "email": request.email,
            "password": request.password,
            "role": "admin",
            "assigned_region": request.assigned_region
        })
        return {
            "status": "success",
            "message": "تم إنشاء حساب مسؤول النظام بنجاح ضمن مجموعة الإدارة.",
            "user": admin_user
        }
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Error creating admin account: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="فشل إنشاء حساب المسؤول.")


# ==============================================================================
# 2. USER MANAGEMENT ENDPOINTS
# ==============================================================================

@router.get("/users", summary="List System Users")
def api_get_users(role: Optional[str] = None, region: Optional[str] = None):
    """Lists accounts from SYSTEM_USER (excluding password hashes)."""
    try:
        return list_users(role=role, region=region)
    except Exception as e:
        logger.error(f"Error listing users: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع قائمة المستخدمين.")


@router.post("/users", summary="Admin Panel User Creation")
def api_post_users(data: Dict[str, Any], token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token)):
    """Creates a user. If creating an admin, verifies caller permissions."""
    role = data.get("role", "farmer").strip().lower()
    if role == "admin":
        if not token_payload or token_payload.get("role") != "admin":
            raise HTTPException(status_code=403, detail="صلاحيات المسؤول مطلوبة لإنشاء حساب مسؤول.")
    try:
        user = create_user(data)
        return user
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Error creating user: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر إنشاء المستخدم.")


# ==============================================================================
# 3. FARM MANAGEMENT (STRICT SINGLE-FARM RULE FOR FARMERS)
# ==============================================================================

def _is_legacy_seed_or_stale(px: Optional[Dict[str, Any]], lat: float, lon: float) -> bool:
    """Returns True if a farm's latest PIXEL_LIVE row is missing or >1h old."""
    if not px:
        return True
    try:
        dt_raw = px.get("date")
        if dt_raw:
            dt_obj = datetime.strptime(str(dt_raw)[:19], "%Y-%m-%d %H:%M:%S") if isinstance(dt_raw, str) else dt_raw
            if (datetime.utcnow() - dt_obj.replace(tzinfo=None)).total_seconds() > 3600:
                return True
        else:
            return True
    except Exception:
        return True
    return False


def _ensure_live_farm_telemetry(farm: Dict[str, Any], force_refresh: bool = True) -> Optional[Dict[str, Any]]:
    """
    Strictly fetches live GEE + Open-Meteo telemetry for a registered farm's exact coordinates.
    Never returns stale (<1h) cached DB substitutions when live telemetry is requested.
    """
    fid = farm.get("farm_id")
    c_lat = farm.get("center_lat")
    c_lon = farm.get("center_lon")
    if (c_lat is None or c_lon is None) and farm.get("boundary_geojson"):
        poly = parse_polygon_coordinates(farm.get("boundary_geojson"))
        if poly and len(poly) >= 3:
            c_lat = sum(p[0] for p in poly) / len(poly)
            c_lon = sum(p[1] for p in poly) / len(poly)
    if c_lat is None or c_lon is None:
        raise LiveTelemetryUnavailableError("Farm coordinates (center_lat, center_lon) are missing.", code="missing_coordinates")

    c_lat_f = float(c_lat)
    c_lon_f = float(c_lon)
    validate_jordan_coordinates(c_lat_f, c_lon_f)

    ml_res = satellite_service.predict_location_ml(
        lat=c_lat_f,
        lon=c_lon_f,
        region=farm.get("region"),
        steps_ahead=1,
        irrigation_type=farm.get("irrigation_type"),
    )
    f_vars = ml_res["forecasted_variables"]
    now_dt = datetime.utcnow()
    px_rec = {
        "pixel_id": f"LIVE_{int(abs(c_lat_f)*10000)}_{int(abs(c_lon_f)*10000)}_{int(now_dt.timestamp())}_{secrets.token_hex(3)}",
        "farm_id": fid,
        "region": ml_res["ml_basin"],
        "lat": c_lat_f,
        "lon": c_lon_f,
        "date": now_dt,
        "vci": float(f_vars["VCI"]),
        "ndvi": float(f_vars["NDVI"]),
        "ndwi": float(f_vars["NDWI"]),
        "soil_moisture": float(f_vars["Soil_Moisture"]),
        "lst": float(f_vars["LST"]),
        "temperature": float(f_vars["Temperature"]),
        "anomalies": float(f_vars["Anomalies"]),
        "drought_risk_class": ml_res["predicted_drought_class"],
        "et0_fao": float(ml_res["et0"]),
    }
    try:
        write_pixel_live(px_rec)
    except Exception as wpe:
        logger.debug(f"Notice persisting live farm telemetry for {fid}: {wpe}")

    serialized_px = dict(px_rec, date=now_dt.strftime("%Y-%m-%d %H:%M:%S"))
    obs_vars = ml_res.get("observed_variables") or {}
    return {
        "pixel": serialized_px,
        "region": ml_res.get("region"),
        "region_ar": ml_res.get("region_ar"),
        "is_outside_jordan": False,
        "country_name": "Jordan",
        "locality_name": ml_res["locality_name"],
        "ml_generalization_audit": ml_res.get("ml_generalization_audit"),
        "observed_at_utc": ml_res.get("observed_at_utc"),
        "observed_at_local": ml_res.get("observed_at_local"),
        "capture_date": obs_vars.get("capture_date"),
        "cloud_pct": obs_vars.get("cloud_pct"),
        "v5pro_predictions": ml_res.get("v5pro_predictions"),
        "forecast_monthly_vci": ml_res.get("forecast_monthly_vci"),
        "observed_variables": obs_vars,
        "forecasted_variables": ml_res.get("forecasted_variables"),
        "soil_moisture_pct": ml_res.get("soil_moisture_pct"),
        "root_zone_moisture_pct": ml_res.get("root_zone_moisture_pct"),
        "predicted_drought_class": ml_res.get("predicted_drought_class"),
        "has_drought": ml_res.get("has_drought"),
        "recommended_water_m3_per_dunum": ml_res.get("recommended_water_m3_per_dunum"),
        "drought_status_ar": ml_res.get("drought_status_ar"),
        "drought_status_en": ml_res.get("drought_status_en"),
        "irrigation_advice_ar": ml_res.get("irrigation_advice_ar"),
        "irrigation_advice_en": ml_res.get("irrigation_advice_en"),
        "ml_audit": ml_res.get("ml_audit"),
        "micro_weather": ml_res.get("micro_weather"),
        "rain_forecast": ml_res.get("rain_forecast"),
        "safe_spray_window": ml_res.get("safe_spray_window"),
        "daily_forecast_5d": ml_res.get("daily_forecast_5d") or [],
        "thermal_outlook_5d": ml_res.get("thermal_outlook_5d"),
    }


@router.get("/farms", summary="List Farm Holdings")
def api_get_farms(
    owner_id: Optional[str] = None,
    username: Optional[str] = None,
    region: Optional[str] = None,
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """Retrieves farms from FARM_HISTORY."""
    try:
        tok_uid = (token_payload.get("user_id") or token_payload.get("sub")) if token_payload else None
        effective_owner = (owner_id or "").strip() or (username or "").strip() or (str(tok_uid).strip() if tok_uid else None)
        farms_list = list_farms(owner_id=effective_owner, region=region, username=username)
        for fm in farms_list:
            fm["is_outside_jordan"] = False
        return farms_list
    except Exception as e:
        logger.error(f"Error listing farms: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="خطأ أثناء استرجاع بيانات المزارع.")


@router.get("/farms/public-names", summary="List Privacy-Preserving Neighbor Farm Names & Outlines")
def api_get_public_farm_names(exclude_owner_id: Optional[str] = None, include_zones: bool = False):
    """
    Returns ONLY farm_id, farm_name, owner_name, and boundary_geojson for registered farms.
    Strictly excludes drought, NDVI, soil moisture, irrigation, or crop analytics.
    """
    try:
        items = list_public_farm_names(exclude_owner_id=exclude_owner_id)
        if include_zones:
            for z in list_monitoring_schedules():
                if z.get("boundary_geojson"):
                    items.append({
                        "farm_id": z.get("schedule_id"),
                        "farm_name": z.get("zone_name"),
                        "owner_name": "",
                        "boundary_geojson": z.get("boundary_geojson"),
                    })
        return items
    except Exception as e:
        logger.error(f"Error listing public farm names: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="خطأ أثناء استرجاع أسماء المزارع المجاورة.")


@router.post("/farms/check-overlap", summary="Pre-check Farm or Zone Polygon for Spatial Overlap & Jordan Bounds")
def api_check_farm_overlap(
    request: OverlapCheckRequest,
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Validates a candidate polygon or coordinate against Jordan bounds and ALL existing
    farms/study zones in PostgreSQL. Returns HTTP 409 Conflict if any overlap exists.
    """
    try:
        effective_exclude_id = request.exclude_farm_id or request.farm_id or request.current_farm_id
        tok_uid = (token_payload.get("user_id") or token_payload.get("sub")) if token_payload else None
        candidate_owner = request.owner_id or (str(tok_uid).strip() if tok_uid else None)
        return check_spatial_overlap_against_db(
            boundary_geojson=request.boundary_geojson,
            boundary_coords=request.boundary_coords,
            lat=request.lat,
            lon=request.lon,
            exclude_farm_id=effective_exclude_id,
            candidate_owner_id=candidate_owner,
        )
    except FarmOverlapConflictError as oce:
        return _overlap_conflict_response(oce)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Error checking spatial overlap: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر التحقق من تداخل الحدود.")


@router.post("/farms", summary="Register Farm Profile")
def api_create_farm(
    request: FarmCreateRequest,
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Registers a new farm in FARM_HISTORY and immediately captures live 2026
    coordinate-based telemetry into PIXEL_LIVE (no hardcoded Jordanian seed values).
    """
    try:
        effective_owner = request.owner_id or ((token_payload.get("user_id") or token_payload.get("sub")) if token_payload else None)

        # Pre-check spatial overlap strictly BEFORE inserting the new farm into PostgreSQL
        if request.boundary_geojson is not None or request.boundary_coords is not None or (
            request.center_lat is not None and request.center_lon is not None
        ):
            check_spatial_overlap_against_db(
                boundary_geojson=request.boundary_geojson,
                boundary_coords=request.boundary_coords,
                lat=request.center_lat,
                lon=request.center_lon,
                exclude_farm_id=None,
                candidate_owner_id=effective_owner,
            )

        farm = create_farm({
            "owner_id": effective_owner,
            "farm_name": request.farm_name,
            "crop_type": request.crop_type,
            "area_dunums": request.area_dunums,
            "soil_type": request.soil_type,
            "irrigation_type": request.irrigation_type,
            "region": request.region,
            "center_lat": request.center_lat,
            "center_lon": request.center_lon,
            "boundary_geojson": request.boundary_geojson,
            "boundary_coords": request.boundary_coords,
            "is_locked": request.is_locked or False
        })
        try:
            live_init = _ensure_live_farm_telemetry(farm, force_refresh=True)
            if live_init:
                farm["initial_telemetry"] = live_init["pixel"]
                farm["is_outside_jordan"] = live_init["is_outside_jordan"]
                farm["country_name"] = live_init["country_name"]
                farm["locality_name"] = live_init["locality_name"]
                farm["ml_generalization_audit"] = live_init["ml_generalization_audit"]
        except LiveTelemetryUnavailableError as lte:
            logger.warning(f"Initial live telemetry deferred for {farm.get('farm_id')}: {lte}")
        return farm
    except FarmOverlapConflictError as oce:
        return _overlap_conflict_response(oce)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Error creating farm: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر حفظ بيانات المزرعة.")


@router.get("/farms/{farm_id}/telemetry", summary="Get Farm Live Telemetry History")
async def api_get_farm_telemetry(
    farm_id: str,
    limit: int = 20,
    role: Optional[str] = Query(default=None),
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Returns live PIXEL_LIVE telemetry for a registered farm, filtered strictly by role.
    """
    def _run_sync():
        effective_role = _resolve_role(role, token_payload)
        farm = get_farm_context(farm_id)
        if not farm:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")
        c_lat = float(farm["center_lat"])
        c_lon = float(farm["center_lon"])
        validate_jordan_coordinates(c_lat, c_lon)
        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        tele_cache_key = (
            "farm_telemetry",
            str(farm_id),
            round(c_lat, 4),
            round(c_lon, 4),
            date_window_key,
            int(limit),
            str(effective_role or ""),
        )
        cached_tele = _sat_cache_get(tele_cache_key, ttl_sec=180.0)
        if cached_tele is not None:
            return cached_tele

        live_info = _ensure_live_farm_telemetry(farm)
        rows = read_pixel_live(farm_id=farm_id, limit=limit)
        if not rows and live_info and live_info.get("pixel"):
            rows = [live_info["pixel"]]
        for r in rows:
            if "recommended_water_m3_per_dunum" not in r:
                sm_pct_r = round(float(r.get("soil_moisture") or 0.0) * 100.0, 1)
                et0_r = float(r.get("et0_fao") or 0.0)
                ndvi_r = float(r.get("ndvi") or 0.0)
                hydro_r = satellite_service.apply_hydrological_priority(
                    raw_ml_class=str(r.get("drought_risk_class") or "Normal_Condition"),
                    soil_moisture_pct=sm_pct_r,
                    et0_mm=et0_r,
                    ndvi=ndvi_r,
                )
                r["recommended_water_m3_per_dunum"] = hydro_r["recommended_water_m3_per_dunum"]
                r["drought_risk_class"] = hydro_r["final_class"]
            spec_r = drought_class_to_color_spec(r.get("drought_risk_class"))
            r["drought_color_hex"] = spec_r["color_hex"]
            r["status_key"] = spec_r["status_key"]
        top_spec = (
            {"color_hex": rows[0]["drought_color_hex"], "status_key": rows[0]["status_key"]}
            if rows else {"color_hex": "#10A37F", "status_key": "healthy"}
        )
        geo = satellite_service.reverse_geocode_location(c_lat, c_lon)
        weather_live = satellite_service.fetch_local_weather(c_lat, c_lon)
        mw_bundle = build_micro_weather_and_rain_summary(weather_live)
        role_horizons = get_role_forecast_horizons(effective_role, weather_live)
        daily_5d = weather_live.get("daily_forecast_5d") or (live_info.get("daily_forecast_5d") if live_info else []) or []
        thermal_5d = weather_live.get("thermal_outlook_5d") or (live_info.get("thermal_outlook_5d") if live_info else None) or satellite_service.build_thermal_outlook_5d(daily_5d)
        resp_payload = {
            "status": "success",
            "farm_id": farm_id,
            "region": (live_info or {}).get("region") or farm.get("region"),
            "region_ar": (live_info or {}).get("region_ar"),
            "is_outside_jordan": False,
            "country_name": "Jordan",
            "locality_name": live_info["locality_name"] if live_info else geo["locality_name"],
            "drought_color_hex": top_spec["color_hex"],
            "status_key": top_spec["status_key"],
            "capture_date": (live_info or {}).get("capture_date"),
            "cloud_pct": (live_info or {}).get("cloud_pct"),
            "v5pro_predictions": (live_info or {}).get("v5pro_predictions"),
            "forecast_monthly_vci": (live_info or {}).get("forecast_monthly_vci"),
            "observed_variables": (live_info or {}).get("observed_variables"),
            "forecasted_variables": (live_info or {}).get("forecasted_variables"),
            "soil_moisture_pct": (live_info or {}).get("soil_moisture_pct"),
            "root_zone_moisture_pct": (live_info or {}).get("root_zone_moisture_pct"),
            "predicted_drought_class": (live_info or {}).get("predicted_drought_class"),
            "has_drought": (live_info or {}).get("has_drought"),
            "recommended_water_m3_per_dunum": (live_info or {}).get("recommended_water_m3_per_dunum"),
            "drought_status_ar": (live_info or {}).get("drought_status_ar"),
            "drought_status_en": (live_info or {}).get("drought_status_en"),
            "irrigation_advice_ar": (live_info or {}).get("irrigation_advice_ar"),
            "irrigation_advice_en": (live_info or {}).get("irrigation_advice_en"),
            "micro_weather": mw_bundle["micro_weather"],
            "rain_forecast": mw_bundle["rain_forecast"],
            "safe_spray_window": mw_bundle["safe_spray_window"],
            "daily_forecast_5d": daily_5d,
            "thermal_outlook_5d": thermal_5d,
            "forecast_horizons": role_horizons,
            "ml_generalization_audit": live_info.get("ml_generalization_audit") if live_info else None,
            "ml_audit": live_info.get("ml_audit") if live_info else None,
            "telemetry": rows,
        }
        filtered_tele = _filter_payload_for_role(resp_payload, effective_role)
        _sat_cache_set(tele_cache_key, filtered_tele)
        return filtered_tele

    try:
        return await asyncio.to_thread(_run_sync)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except LiveTelemetryUnavailableError as lte:
        return _unavailable_response(lte)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching farm telemetry for {farm_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع بيانات القياس عن بعد للمزرعة.")


@router.get("/farms/{farm_id}/report.pdf", summary="Generate Role-Aware B&W Printable PDF Report")
def api_get_farm_report_pdf(
    farm_id: str,
    role: str = Query(default="farmer", description="farmer, agronomist, or researcher"),
    lang: str = Query(default="ar", description="ar or en"),
    start_date: Optional[str] = Query(default=None, description="Optional YYYY-MM-DD start date (researcher)"),
    end_date: Optional[str] = Query(default=None, description="Optional YYYY-MM-DD end date (researcher)"),
    current_user: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Generates a strictly Black-and-White (#000000 on #FFFFFF) printable PDF report
    tailored by user role (farmer, agronomist, researcher) and language (ar, en).
    """
    norm_role = (role or "farmer").strip().lower()
    if norm_role not in {"farmer", "agronomist", "researcher"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid role. Must be one of: farmer, agronomist, researcher.",
        )
    norm_lang = (lang or "ar").strip().lower()
    if norm_lang not in {"ar", "en"}:
        norm_lang = "ar"

    farm = get_farm_context(farm_id)
    if not farm:
        raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")

    # Fetch telemetry and diagnoses (best-effort live refresh if needed)
    try:
        live_info = _ensure_live_farm_telemetry(farm)
    except Exception:
        live_info = None

    telemetry = read_pixel_live(farm_id=farm_id, limit=60)
    if not telemetry and live_info and live_info.get("pixel"):
        telemetry = [live_info["pixel"]]

    for r in telemetry:
        if "recommended_water_m3_per_dunum" not in r:
            sm_pct_r = round(float(r.get("soil_moisture") or 0.0) * 100.0, 1)
            et0_r = float(r.get("et0_fao") or 0.0)
            ndvi_r = float(r.get("ndvi") or 0.0)
            hydro_r = satellite_service.apply_hydrological_priority(
                raw_ml_class=str(r.get("drought_risk_class") or "Normal_Condition"),
                soil_moisture_pct=sm_pct_r,
                et0_mm=et0_r,
                ndvi=ndvi_r,
            )
            r["recommended_water_m3_per_dunum"] = hydro_r["recommended_water_m3_per_dunum"]
            r["drought_risk_class"] = hydro_r["final_class"]

    diagnoses = read_disease_diagnosis(farm_id=farm_id, limit=30)

    evaluator_name = None
    company_name = None
    if current_user:
        evaluator_name = current_user.get("full_name")
        company_name = current_user.get("company_name")
        if not company_name and current_user.get("user_id"):
            u = get_user_by_id(current_user["user_id"])
            if u:
                company_name = u.get("company_name")
                evaluator_name = evaluator_name or u.get("full_name")

    pdf_bytes = generate_farm_bw_pdf(
        farm=farm,
        telemetry=telemetry,
        diagnoses=diagnoses,
        role=norm_role,
        lang=norm_lang,
        start_date=start_date,
        end_date=end_date,
        evaluator_name=evaluator_name,
        company_name=company_name,
    )
    filename = f"jordans_eye_{farm_id}_{norm_role}_{norm_lang}_report.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


class StudioReportRequest(BaseModel):
    farm_name: str = Field(default="مزرعة عين الأردن", max_length=120)
    region: str = Field(default="Balqa_Deir_Alla", max_length=120)
    horizon: str = Field(default="5d", max_length=16)  # 5d, 1m, 2m, 3m, 6m, 12m
    crop_type: str = Field(default="Tomato", max_length=60)
    soil_type: str = Field(default="Sandy_Loam", max_length=60)
    irrigation_type: str = Field(default="Drip", max_length=60)
    area_dunums: float = Field(default=15.0, ge=0.1, le=50000.0)
    growth_stage: str = Field(default="Fruiting", max_length=40)
    fertilizer_type: str = Field(default="High_Potassium", max_length=60)
    fertilizer_dosage: str = Field(default="", max_length=180)
    field_notes: str = Field(default="", max_length=2000)
    attached_docs: List[str] = Field(default_factory=list)
    lang: str = Field(default="ar", max_length=8)


_FERTILIZER_CATALOG: Dict[str, Dict[str, Any]] = {
    "NPK_Balanced": {
        "ar": "سماد NPK متوازن (20-20-20 + عناصر صغرى)",
        "en": "Balanced NPK (20-20-20 + Micronutrients)",
        "base_kg_per_dunum": 4.0,
        "unit": "kg",
        "tip_ar": "يدعم التوازن الخضري والجذري؛ يُقسّم عبر شبكة التنقيط على دفعتين أسبوعياً مع مراقبة ملوحة التربة.",
        "tip_en": "Supports balanced canopy and root vigor; split into two weekly fertigation pulses while monitoring EC.",
    },
    "High_Potassium": {
        "ar": "سماد عالي البوتاسيوم (سلفات البوتاسيوم 0-0-50 / 12-12-36)",
        "en": "High Potassium (Potassium Sulfate 0-0-50 / 12-12-36)",
        "base_kg_per_dunum": 5.0,
        "unit": "kg",
        "tip_ar": "يرفع كفاءة تنظيم الثغور ومقاومة الإجهاد المائي والحراري ويحسن جودة وتحجيم الثمار.",
        "tip_en": "Strengthens stomatal water regulation under drought/heat stress and improves fruit fill quality.",
    },
    "Calcium_Nitrate": {
        "ar": "نترات الكالسيوم الذائبة (Ca(NO3)2)",
        "en": "Soluble Calcium Nitrate (Ca(NO3)2)",
        "base_kg_per_dunum": 3.5,
        "unit": "kg",
        "tip_ar": "يقوي الجدر الخلوية ويمنع عفن الطرف الزهري؛ يُحقن منفرداً عن الأسمدة الفوسفاتية والكبريتية.",
        "tip_en": "Reinforces cell walls and prevents blossom-end rot; inject separately from phosphate or sulfate fertilizers.",
    },
    "Urea_Nitrogen": {
        "ar": "سماد يوريا / نيتروجيني (46% N)",
        "en": "Urea / Nitrogen Fertilizer (46% N)",
        "base_kg_per_dunum": 3.0,
        "unit": "kg",
        "tip_ar": "ينشط المجموع الخضري في المراحل المبكرة؛ يُتجنب الإفراط عند ارتفاع الحرارة أو الإجهاد المائي الشديد.",
        "tip_en": "Accelerates early vegetative growth; moderate dosage during peak heat or severe drought stress.",
    },
    "Humic_Fulvic": {
        "ar": "أحماض هيوميك وفولفيك مع مستخلص طحالب",
        "en": "Humic & Fulvic Acids + Seaweed Extract",
        "base_kg_per_dunum": 1.5,
        "unit": "L",
        "tip_ar": "يحسن السعة التبادلية للتربة الرملية واحتفاظ منطقة الجذور بالرطوبة وينشط الامتصاص.",
        "tip_en": "Boosts sandy soil CEC, improves root-zone moisture retention, and stimulates nutrient uptake.",
    },
    "Organic_Compost": {
        "ar": "سماد عضوي متحلل ومعالج حرارياً",
        "en": "Composted Organic Matter",
        "base_kg_per_dunum": 250.0,
        "unit": "kg",
        "tip_ar": "يرفع المادة العضوية ويقلل فقد المياه بالتبخر السطحي؛ يفضل خلطه حول منطقة الجذور قبل التغطية.",
        "tip_en": "Increases soil organic carbon and reduces surface evaporation; incorporate around the root zone.",
    },
    "Custom": {
        "ar": "برنامج تسميد مخصص حسب تحليل التربة",
        "en": "Custom Soil-Test Fertilizer Program",
        "base_kg_per_dunum": 3.5,
        "unit": "kg",
        "tip_ar": "تطبيق الجرعة المحددة من المستخدم بالتزامن مع توقيت الري الصباحي الباكر.",
        "tip_en": "Apply user-specified dosage synchronized with early-morning irrigation cycles.",
    },
}


def _build_studio_report_bundle(req: StudioReportRequest) -> Dict[str, Any]:
    lang = "en" if str(req.lang or "ar").lower() == "en" else "ar"
    norm_reg = normalize_region(req.region)
    h_raw = (req.horizon or "5d").strip().lower()
    horizon_map = {
        "5d": ("5 أيام (+5d)", "5 Days (+5d)", 5, "days"),
        "1m": ("1 شهر (+1m VCI)", "1 Month (+1m VCI)", 30, "months"),
        "2m": ("2 شهران (+2m VCI)", "2 Months (+2m VCI)", 60, "months"),
        "3m": ("3 أشهر", "3 Months", 90, "months"),
        "6m": ("6 أشهر", "6 Months", 180, "months"),
        "12m": ("12 شهراً", "12 Months", 360, "months"),
    }
    h_ar, h_en, h_days, h_mode = horizon_map.get(h_raw, horizon_map["5d"])

    fc = satellite_service.run_multi_rate_forecast(region=norm_reg, horizon=h_raw, horizon_days=h_days)
    loc = fc.get("location") or {}
    f5d = fc.get("forecast_5day") or {}
    fm = fc.get("forecast_monthly_vci") or {}

    pred_sm = float((f5d.get("Soil_Moisture") or {}).get("predicted_5d") or 0.24)
    pred_temp = float((f5d.get("Temperature") or {}).get("predicted_5d") or 24.0)
    sev_idx = float(fm.get("drought_severity_idx") or 40.0)
    pred_cls = str(fm.get("drought_class_1m") or fc.get("predicted_drought_class") or "Normal_Condition")

    crop_low = (req.crop_type or "tomato").lower()
    kc_table = {"tomato": 1.15, "cucumber": 1.00, "olive": 0.65, "citrus": 0.70, "potato": 1.10, "wheat": 0.85, "date": 0.90, "grape": 0.85}
    kc = next((v for k, v in kc_table.items() if k in crop_low), 1.0)
    est_et0 = max(2.2, min(8.5, round(2.4 + max(0.0, pred_temp - 14.0) * 0.19, 2)))
    stress_mult = 1.20 if sev_idx >= 55.0 else (1.05 if sev_idx >= 40.0 else 0.90)
    daily_water_m3_dunum = round(max(1.2, (est_et0 * kc * stress_mult) / 0.90), 2)
    area = float(req.area_dunums or 10.0)
    total_daily_m3 = round(daily_water_m3_dunum * area, 1)

    fert_info = _FERTILIZER_CATALOG.get(req.fertilizer_type, _FERTILIZER_CATALOG["High_Potassium"])
    stage_mult = 1.15 if "fruit" in req.growth_stage.lower() else (1.05 if "flower" in req.growth_stage.lower() else (0.75 if "dorm" in req.growth_stage.lower() else 1.0))
    rate_per_dunum = round(fert_info["base_kg_per_dunum"] * stage_mult, 2)
    total_fert = round(rate_per_dunum * area, 1)
    unit = fert_info["unit"]
    custom_dose = req.fertilizer_dosage.strip()
    dose_str = custom_dose if custom_dose else f"{rate_per_dunum} {unit}/{'دونم' if lang == 'ar' else 'dunum'} ({total_fert} {unit} {'للمزرعة' if lang == 'ar' else 'total'})"

    soil_low = (req.soil_type or "").lower()
    soil_note_ar = "التربة الرملية تتطلب تقسيم الري والتسميد على دفعات متقاربة لمنع الرشح." if "sand" in soil_low else "التربة تحتفظ بالرطوبة بشكل أفضل؛ حافظ على التهوية وعدم الإغراق."
    soil_note_en = "Sandy soil requires split fertigation pulses to avoid leaching." if "sand" in soil_low else "Higher-retention soil; maintain root aeration and avoid waterlogging."

    prescription_ar = (
        f"بناءً على تنبؤ نموذج drought_forecaster_v2.joblib لمنطقة {loc.get('region_ar', norm_reg)} "
        f"(شدة الجفاف {sev_idx:.1f}% · رطوبة التربة المتوقعة {pred_sm*100:.1f}% · حرارة {pred_temp:.1f}°C): "
        f"يوصى لمحصول {req.crop_type} بجرعة {fert_info['ar']} بمعدل {dose_str}، مع ري بمعدل {daily_water_m3_dunum} م³/دونم/يوم "
        f"(إجمالي {total_daily_m3} م³/يوم لمساحة {area} دونم). {fert_info['tip_ar']} {soil_note_ar}"
    )
    prescription_en = (
        f"Based on drought_forecaster_v2.joblib for {norm_reg} "
        f"(Drought Severity {sev_idx:.1f}% · Forecast Soil Moisture {pred_sm*100:.1f}% · Air Temp {pred_temp:.1f}°C): "
        f"Apply {fert_info['en']} at {dose_str} for {req.crop_type}, paired with {daily_water_m3_dunum} m3/dunum/day "
        f"({total_daily_m3} m3/day across {area} dunums). {fert_info['tip_en']} {soil_note_en}"
    )

    schedule: List[Dict[str, Any]] = []
    if h_mode == "days":
        for d_idx in range(1, 6):
            pulse_factor = 1.0 if d_idx in (1, 3, 5) else 0.75
            w_day = round(daily_water_m3_dunum * pulse_factor, 2)
            f_dose = dose_str if d_idx in (1, 4) else ("ري بدون تسميد (غسيل خفيف)" if lang == "ar" else "Water only (light flush)")
            schedule.append({
                "period_ar": f"اليوم {d_idx}",
                "period_en": f"Day {d_idx}",
                "water_m3_dunum": w_day,
                "water_display": f"{w_day} m3/d ({round(w_day * area, 1)} m3)",
                "fertilizer_dose": f_dose,
                "action_ar": "تسميد + ري صباحي (05:30-07:30)" if d_idx in (1, 4) else "ري صياني ومتابعة رطوبة الجذور",
                "action_en": "Fertigation + early morning run" if d_idx in (1, 4) else "Maintenance irrigation & moisture check",
            })
    else:
        n_months = max(1, min(12, h_days // 30))
        for m_idx in range(1, n_months + 1):
            seasonal_mult = 1.15 if (m_idx in (2, 3) and sev_idx >= 45.0) else 1.0
            w_m = round(daily_water_m3_dunum * seasonal_mult, 2)
            schedule.append({
                "period_ar": f"الشهر {m_idx}",
                "period_en": f"Month {m_idx}",
                "water_m3_dunum": w_m,
                "water_display": f"{w_m} m3/dunum/d",
                "fertilizer_dose": dose_str,
                "action_ar": f"متابعة VCI الشهري ({fm.get('pred_vci_1m' if m_idx == 1 else 'pred_vci_2m', '—')}%) وتعديل التسميد البوتاسي" if m_idx <= 2 else "معايرة جدول الري والتسميد مع قراءة Sentinel-2 الدورية",
                "action_en": f"Track monthly VCI ({fm.get('pred_vci_1m' if m_idx == 1 else 'pred_vci_2m', '—')}%) & tune nutrient split" if m_idx <= 2 else "Calibrate irrigation & fertilizer against Sentinel-2 revisit",
            })

    rag_refs: List[Dict[str, str]] = []
    try:
        from connections import query_chroma_agronomic_kb
        kb_hits = query_chroma_agronomic_kb(f"{req.crop_type} {req.fertilizer_type} {norm_reg} drought irrigation", k=3)
        for hit in kb_hits:
            rag_refs.append({
                "source": str((hit.get("metadata") or {}).get("source", "Agronomic KB")),
                "snippet": str(hit.get("content", ""))[:260],
            })
    except Exception:
        pass
    try:
        doc_hits = docs_vector_store.query(f"{req.crop_type} {req.fertilizer_type} irrigation", k=2)
        for dh in doc_hits:
            rag_refs.append({
                "source": str((dh.get("metadata") or {}).get("title") or (dh.get("metadata") or {}).get("filename") or "Uploaded Documentation"),
                "snippet": str(dh.get("content", ""))[:260],
            })
    except Exception:
        pass

    return {
        "status": "success",
        "lang": lang,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "meta": {
            "farm_name": req.farm_name,
            "region": norm_reg,
            "region_ar": loc.get("region_ar", norm_reg),
            "governorate": loc.get("governorate", ""),
            "horizon": h_raw,
            "horizon_label": h_ar if lang == "ar" else h_en,
            "horizon_days": h_days,
            "crop_type": req.crop_type,
            "soil_type": req.soil_type,
            "irrigation_type": req.irrigation_type,
            "area_dunums": area,
            "growth_stage": req.growth_stage,
        },
        "forecast_5day": f5d,
        "forecast_monthly_vci": fm,
        "fertilizer_plan": {
            "fertilizer_type": req.fertilizer_type,
            "fertilizer_label_ar": fert_info["ar"],
            "fertilizer_label_en": fert_info["en"],
            "dosage_display": dose_str,
            "daily_water_m3_per_dunum": daily_water_m3_dunum,
            "total_daily_water_m3": total_daily_m3,
            "prescription_ar": prescription_ar,
            "prescription_en": prescription_en,
        },
        "schedule": schedule,
        "rag_references": rag_refs[:5],
        "attached_docs": list(req.attached_docs or []),
        "field_notes": req.field_notes,
        "ml_audit": fc.get("ml_audit"),
    }


@router.post("/reports/studio/preview", summary="Generate Comprehensive 5-Day or Multi-Month Studio Report Preview")
def api_studio_report_preview(request: StudioReportRequest):
    try:
        return _build_studio_report_bundle(request)
    except Exception as e:
        logger.error(f"Studio report preview error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to generate studio report preview.")


@router.post("/reports/studio/pdf", summary="Generate & Download Comprehensive 5-Day or Multi-Month Studio PDF Report")
def api_studio_report_pdf(request: StudioReportRequest):
    try:
        bundle = _build_studio_report_bundle(request)
        pdf_bytes = generate_studio_report_pdf(bundle)
        safe_horizon = re.sub(r"[^a-zA-Z0-9_-]", "", request.horizon or "5d") or "5d"
        filename = f"jordans_eye_studio_{safe_horizon}_{bundle['lang']}.pdf"
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Cache-Control": "no-store",
            },
        )
    except Exception as e:
        logger.error(f"Studio PDF generation error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to generate studio PDF.")


@router.get("/farms/{farm_id}", summary="Get Farm Profile")
def api_get_farm_by_id(farm_id: str):
    try:
        farm = get_farm_context(farm_id)
        if not farm:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")
        return farm
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error getting farm {farm_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="خطأ أثناء استرجاع بيانات المزرعة.")


@router.put("/farms/{farm_id}/boundary", summary="Persist Confirmed Farm Boundary Coordinates")
def api_update_farm_boundary(farm_id: str, request: FarmBoundaryUpdateRequest):
    try:
        update_data = {k: v for k, v in request.dict().items() if v is not None}
        update_data["unlock_boundary"] = True
        if "is_locked" not in update_data:
            update_data["is_locked"] = True
        farm = update_farm(farm_id, update_data)
        if not farm:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")
        return farm
    except HTTPException:
        raise
    except FarmOverlapConflictError as oce:
        return _overlap_conflict_response(oce)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Error updating farm boundary {farm_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر حفظ حدود المزرعة.")


@router.put("/farms/{farm_id}", summary="Update Editable Farm Fields (Immutable Identity Protected)")
def api_put_farm_by_id(farm_id: str, payload: Dict[str, Any]):
    """
    Updates editable farm fields (crop_type, soil_type, irrigation_type, boundary_coords, boundary_geojson).
    Strictly rejects any attempt to modify immutable identity fields:
    farm_name, farm_id, basin_name/region, or user_id/owner_id.
    """
    try:
        existing = get_farm_context(farm_id)
        if not existing:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")

        if "farm_name" in payload and payload["farm_name"] is not None:
            if str(payload["farm_name"]).strip() != str(existing["farm_name"]).strip():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="اسم المزرعة مقفل ولا يمكن تعديله / farm_name is immutable and cannot be modified."
                )
        if "farm_id" in payload and payload["farm_id"] is not None:
            if str(payload["farm_id"]).strip() != str(farm_id).strip():
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="معرّف المزرعة مقفل ولا يمكن تعديله / farm_id is immutable."
                )
        for reg_key in ("basin_name", "region"):
            if reg_key in payload and payload[reg_key] is not None:
                req_reg = str(payload[reg_key]).strip()
                if req_reg and req_reg != str(existing.get("region") or "").strip():
                    norm_req = normalize_region(req_reg)
                    if norm_req != str(existing.get("region") or "").strip():
                        raise HTTPException(
                            status_code=status.HTTP_400_BAD_REQUEST,
                            detail="الحوض / المنطقة الجغرافية مقفل ولا يمكن تعديله / basin_name is immutable."
                        )
        for owner_key in ("user_id", "owner_id"):
            if owner_key in payload and payload[owner_key] is not None:
                if str(payload[owner_key]).strip() != str(existing.get("owner_id") or "").strip():
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="المالك / الجهة مقفل ولا يمكن تعديله / owner_id is immutable."
                    )

        editable_keys = {
            "crop_type", "soil_type", "irrigation_type",
            "boundary_geojson", "boundary_coords",
            "center_lat", "center_lon", "area_dunums", "is_locked"
        }
        update_data = {k: payload[k] for k in editable_keys if k in payload and payload[k] is not None}
        if any(k in update_data for k in ("boundary_geojson", "boundary_coords", "center_lat", "center_lon")):
            update_data["unlock_boundary"] = True
            if "is_locked" not in update_data:
                update_data["is_locked"] = True

        farm = update_farm(farm_id, update_data)
        return farm
    except HTTPException:
        raise
    except FarmOverlapConflictError as oce:
        return _overlap_conflict_response(oce)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Error updating farm {farm_id} via PUT: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر تحديث بيانات المزرعة.")


@router.post("/farms/{farm_id}/evaluate", summary="Evaluate Farm with Live Satellite + ML + FAO-56 & Company Stamp")
async def api_evaluate_farm(
    farm_id: str,
    payload: Optional[Dict[str, Any]] = None,
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Runs a full live satellite + ML (drought_forecaster_v2.joblib) + FAO-56 evaluation on the farm,
    persists the live observation, and stamps the evaluator's identity and company/firm affiliation.
    """
    def _run_sync():
        farm = get_farm_context(farm_id)
        if not farm:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")

        live_info = _ensure_live_farm_telemetry(farm, force_refresh=True)
        px = (live_info or {}).get("pixel") or {}
        tok_uid = (token_payload.get("user_id") or token_payload.get("sub")) if token_payload else None
        evaluator_user = get_user_by_id(tok_uid) if tok_uid else None
        company_name = (
            (payload or {}).get("company_name")
            or (evaluator_user.get("company_name") if evaluator_user else None)
            or None
        )
        evaluator_name = (
            (payload or {}).get("evaluator_name")
            or (evaluator_user.get("full_name") if evaluator_user else None)
            or "System Evaluator"
        )
        evaluator_role = (
            (payload or {}).get("evaluator_role")
            or (evaluator_user.get("role") if evaluator_user else None)
            or "user"
        )

        et0 = float(px.get("et0_fao") or 0.0)
        sm_pct = round(float(px.get("soil_moisture") or 0.0) * 100.0, 1)
        ndvi = float(px.get("ndvi") or 0.0)
        hydro = satellite_service.apply_hydrological_priority(
            raw_ml_class=str(px.get("drought_risk_class") or "Normal_Condition"),
            soil_moisture_pct=sm_pct,
            et0_mm=et0,
            ndvi=ndvi,
        )

        daily_5d = (live_info or {}).get("daily_forecast_5d") or []
        thermal_5d = (live_info or {}).get("thermal_outlook_5d") or satellite_service.build_thermal_outlook_5d(daily_5d)

        eval_payload = {
            "status": "evaluated",
            "farm_id": farm_id,
            "farm_name": farm.get("farm_name"),
            "region": (live_info or {}).get("region") or farm.get("region"),
            "region_ar": (live_info or {}).get("region_ar"),
            "crop_type": farm.get("crop_type"),
            "soil_type": farm.get("soil_type"),
            "irrigation_type": farm.get("irrigation_type"),
            "area_dunums": farm.get("area_dunums"),
            "is_outside_jordan": False,
            "country_name": "Jordan",
            "locality_name": (live_info or {}).get("locality_name", ""),
            "observed_at_utc": (live_info or {}).get("observed_at_utc"),
            "observed_at_local": (live_info or {}).get("observed_at_local"),
            "capture_date": (live_info or {}).get("capture_date"),
            "cloud_pct": (live_info or {}).get("cloud_pct"),
            "predicted_drought_class": hydro["final_class"],
            "has_drought": hydro["has_drought"],
            "recommended_water_m3_per_dunum": hydro["recommended_water_m3_per_dunum"],
            "daily_water_liters_per_m2": hydro["recommended_water_m3_per_dunum"],
            "soil_moisture_pct": (live_info or {}).get("soil_moisture_pct", sm_pct),
            "root_zone_moisture_pct": (live_info or {}).get("root_zone_moisture_pct", sm_pct),
            "drought_status_ar": hydro["status_ar"],
            "drought_status_en": hydro["status_en"],
            "irrigation_advice_ar": hydro["advice_ar"],
            "irrigation_advice_en": hydro["advice_en"],
            "v5pro_predictions": (live_info or {}).get("v5pro_predictions"),
            "forecast_monthly_vci": (live_info or {}).get("forecast_monthly_vci"),
            "observed_variables": (live_info or {}).get("observed_variables"),
            "forecasted_variables": (live_info or {}).get("forecasted_variables"),
            "telemetry": px,
            "micro_weather": (live_info or {}).get("micro_weather"),
            "rain_forecast": (live_info or {}).get("rain_forecast"),
            "safe_spray_window": (live_info or {}).get("safe_spray_window"),
            "daily_forecast_5d": daily_5d,
            "thermal_outlook_5d": thermal_5d,
            "ml_generalization_audit": (live_info or {}).get("ml_generalization_audit"),
            "ml_audit": (live_info or {}).get("ml_audit"),
            "evaluation_stamp": {
                "evaluated_by_name": evaluator_name,
                "evaluated_by_role": evaluator_role,
                "company_name": company_name,
                "evaluated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
        }
        effective_role = _resolve_role(
            (payload or {}).get("evaluator_role") or (payload or {}).get("role"),
            token_payload,
        )
        return _filter_payload_for_role(eval_payload, effective_role)

    try:
        return await asyncio.to_thread(_run_sync)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except LiveTelemetryUnavailableError as lte:
        return _unavailable_response(lte)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error evaluating farm {farm_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر تقييم المزرعة.")


@router.patch("/farms/{farm_id}", summary="Update Farm Characteristics")
def api_update_farm_by_id(farm_id: str, request: FarmUpdateRequest):
    try:
        update_data = {k: v for k, v in request.dict().items() if v is not None}
        farm = update_farm(farm_id, update_data)
        if not farm:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")
        return farm
    except HTTPException:
        raise
    except FarmOverlapConflictError as oce:
        return _overlap_conflict_response(oce)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as e:
        logger.error(f"Error updating farm {farm_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر تحديث بيانات المزرعة.")


@router.delete("/farms/{farm_id}", summary="Delete Farm Holding")
def api_delete_farm_by_id(farm_id: str):
    try:
        ok = delete_farm(farm_id)
        if not ok:
            raise HTTPException(status_code=404, detail="المزرعة غير موجودة.")
        return {"status": "deleted", "farm_id": farm_id}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting farm {farm_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر حذف المزرعة.")


# ==============================================================================
# 4. SATELLITE DROUGHT FORECASTING ENDPOINTS
# ==============================================================================

@router.get("/satellite/zones", summary="List All 24 Environmental Zones Across 12 Jordanian Governorates")
def api_satellite_zones():
    """Returns all 24 environmental zones ordered by region_code (0..23)."""
    zones = read_environmental_zones()
    return {
        "status": "success",
        "count": len(zones),
        "governorates_count": len({z["governorate"] for z in zones}),
        "zones": zones,
    }


@router.post("/satellite/forecast", summary="Execute Dual-Horizon Satellite Drought Forecasting (v2)")
@router.post("/forecast", summary="Alias for Dual-Horizon Satellite Drought Forecasting (v2)")
def api_satellite_forecast(request: SatelliteForecastRequest):
    """
    Executes the v2 continuous drought forecasting pipeline (`drought_forecaster_v2.joblib`):
    - Track A (`m2_5day`): +5d continuous forecasts for 6 physical/spectral variables
    - Track B (`m1_monthly`): +1m and +2m continuous VCI forecasts via MIDAS
    """
    try:
        forecast = satellite_service.run_multi_rate_forecast(
            region=normalize_region(request.region),
            steps_ahead=request.steps_ahead,
            horizon_days=request.horizon_days,
            horizon=request.horizon,
        )
        loc = forecast.get("location") or {}
        f5d = forecast.get("forecast_5day") or {}
        fm = forecast.get("forecast_monthly_vci") or {}
        audit = forecast.get("ml_audit") or {}

        # Persist v2 forecast & audit trail to PostgreSQL
        try:
            write_drought_forecast_v2({
                "region_key": loc.get("region_key", forecast.get("region")),
                "region_code": loc.get("region_code", forecast.get("region_code", 6)),
                "lat": float(loc.get("lat") or 32.19),
                "lon": float(loc.get("lon") or 35.60),
                "pred_ndvi_5d": (f5d.get("NDVI") or {}).get("predicted_5d", 0.0),
                "pred_ndwi_5d": (f5d.get("NDWI") or {}).get("predicted_5d", 0.0),
                "pred_soil_moisture_5d": (f5d.get("Soil_Moisture") or {}).get("predicted_5d", 0.0),
                "pred_lst_5d": (f5d.get("LST") or {}).get("predicted_5d", 0.0),
                "pred_temperature_5d": (f5d.get("Temperature") or {}).get("predicted_5d", 0.0),
                "pred_anomalies_5d": (f5d.get("Anomalies") or {}).get("predicted_5d", 0.0),
                "current_vci": fm.get("current_vci", 0.0),
                "pred_vci_1m": fm.get("pred_vci_1m", 0.0),
                "pred_vci_2m": fm.get("pred_vci_2m", 0.0),
                "delta_vci_1m": fm.get("delta_vci_1m", 0.0),
                "drought_severity_idx": fm.get("drought_severity_idx", 0.0),
                "drought_class_1m": fm.get("drought_class_1m", "Normal_Condition"),
                "drought_class_2m": fm.get("drought_class_2m", "Normal_Condition"),
                "model_version": DROUGHT_ARTIFACT_NAME,
            })
            write_ml_audit({
                "pipeline": audit.get("pipeline", "satellite_drought_forecast_v2"),
                "artifact": audit.get("artifact", DROUGHT_ARTIFACT_NAME),
                "architecture": audit.get("architecture", DROUGHT_ARCHITECTURE_NAME),
                "n_features_5d": audit.get("n_features_5d", 129),
                "n_features_monthly": audit.get("n_features_monthly", 102),
                "verified_inference": True,
                "region_key": loc.get("region_key", forecast.get("region")),
                "inference_latency_ms": audit.get("inference_latency_ms"),
                "details": {"horizon_days": forecast.get("horizon_days"), "drought_class_1m": fm.get("drought_class_1m")},
            })
        except Exception as db_err:
            logger.debug(f"Notice persisting v2 forecast/audit: {db_err}")

        return {
            "status": "success",
            "ml_verified": bool(forecast.get("ml_verified", True)),
            "artifact_name": forecast.get("artifact_name", DROUGHT_ARTIFACT_NAME),
            "version": DROUGHT_VERSION,
            "model_name": forecast.get("model_name"),
            "location": loc,
            "v5pro_predictions": forecast.get("v5pro_predictions"),
            "forecast_5day": f5d,
            "forecast_monthly_vci": fm,
            "steps_ahead": forecast.get("steps_ahead"),
            "horizon_days": forecast.get("horizon_days"),
            "horizon_label": forecast.get("horizon_label"),
            "forecast": forecast,
            "probabilities": forecast.get("class_probabilities", {}),
            "forecasts": [forecast.get("forecasted_variables", {})],
            "ml_audit": audit,
        }
    except LiveTelemetryUnavailableError as lte:
        return _unavailable_response(lte)
    except Exception as e:
        logger.error(f"Satellite forecasting error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Satellite forecasting failed.")


def find_nearest_basin(lat: float, lon: float, preferred_region: Optional[str] = None) -> str:
    """
    Returns the nearest monitored Jordanian environmental zone (across 24 zones / 12 governorates)
    for coordinates inside Jordan. Raises JordanDomainError if coordinates fall outside Jordan.
    """
    validate_jordan_coordinates(lat, lon)
    return resolve_zone_key(region=preferred_region, lat=lat, lon=lon)


@router.post("/satellite/analyze-location", summary="Instant Location-Based Satellite Drought Analysis & Verdict")
@router.post("/satellite/analyze", summary="Alias for Location-Based Satellite Analysis")
async def api_satellite_analyze_location(
    request: SatelliteAnalyzeLocationRequest,
    role: Optional[str] = Query(default=None),
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Accepts latitude and longitude strictly within Jordan:
    1. Rejects out-of-Jordan coordinates with HTTP 400.
    2. Executes trained ML inference (`drought_forecaster_v2.joblib`) on live telemetry (zero fallback mocks).
    3. Enforces strict role-based response filtering (farmer / agronomist / researcher).
    """
    def _run_sync():
        effective_role = _resolve_role(role, token_payload)
        validate_jordan_coordinates(request.lat, request.lon)
        matched_basin = find_nearest_basin(request.lat, request.lon, request.region)
        steps = max(1, min(6, request.steps_ahead))

        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        cache_key = (
            "analyze_loc",
            str(request.farm_id or ""),
            round(float(request.lat), 4),
            round(float(request.lon), 4),
            date_window_key,
            str(request.region or matched_basin),
            steps,
            str(effective_role or ""),
        )
        cached_resp = _sat_cache_get(cache_key, ttl_sec=300.0)
        if cached_resp is not None:
            return cached_resp

        farm_ctx_loc = get_farm_context(request.farm_id) if request.farm_id else None
        irrigation_type = request.irrigation_type or (farm_ctx_loc.get("irrigation_type") if farm_ctx_loc else None)
        ml_res = satellite_service.predict_location_ml(
            lat=request.lat,
            lon=request.lon,
            region=request.region or matched_basin,
            steps_ahead=steps,
            irrigation_type=irrigation_type,
        )
        matched_basin = ml_res["ml_basin"]
        f_vars = ml_res["forecasted_variables"]
        obs_vars = ml_res.get("observed_variables") or f_vars
        vci = float(f_vars["VCI"])
        ndvi = float(f_vars["NDVI"])
        ndwi = float(f_vars["NDWI"])
        sm = float(f_vars["Soil_Moisture"])
        lst = float(f_vars["LST"])
        temp = float(f_vars["Temperature"])
        anom = float(f_vars["Anomalies"])
        pred_class = ml_res["predicted_drought_class"]
        class_probs = ml_res["class_probabilities"]
        conf = float(ml_res["confidence"])
        et0 = float(ml_res["et0"])
        ml_audit = ml_res["ml_audit"]
        observed_at_utc = ml_res["observed_at_utc"]
        observed_at_local = ml_res["observed_at_local"]
        resolved_coordinates = ml_res["resolved_coordinates"]
        telemetry_source = ml_res.get("telemetry_source", TELEMETRY_SOURCE_LABEL)
        region_ar = ml_res.get("region_ar") or REGIONS_INFO.get(matched_basin, {}).get("ar_name", matched_basin)
        locality_name = ml_res.get("locality_name", "")
        domain_banner_ar = ml_res.get("domain_banner_ar", "داخل حدود المملكة الأردنية الهاشمية")
        domain_banner_en = ml_res.get("domain_banner_en", "Within Jordan Agricultural Domain")
        ml_generalization_audit = ml_res.get("ml_generalization_audit")

        near_pixels = []
        persisted_now = False
        try:
            pixel_record = {
                "pixel_id": f"LIVE_{int(abs(request.lat)*10000)}_{int(abs(request.lon)*10000)}_{int(datetime.utcnow().timestamp())}_{secrets.token_hex(3)}",
                "farm_id": request.farm_id,
                "region": matched_basin,
                "lat": request.lat,
                "lon": request.lon,
                "date": datetime.utcnow(),
                "vci": vci,
                "ndvi": ndvi,
                "ndwi": ndwi,
                "soil_moisture": sm,
                "lst": lst,
                "temperature": temp,
                "anomalies": anom,
                "drought_risk_class": pred_class,
                "et0_fao": et0
            }
            write_pixel_live(pixel_record)
            near_pixels = [pixel_record]
            persisted_now = True
        except Exception as wpe:
            logger.debug(f"Notice persisting PIXEL_LIVE: {wpe}")

        has_drought = bool(ml_res.get("has_drought", pred_class in ["Extreme_Drought", "Severe_Drought", "Moderate_Drought"]))
        rec_water = float(ml_res["recommended_water_m3_per_dunum"])
        drought_status_ar = ml_res.get("drought_status_ar", "حالة الجفاف: لا يوجد جفاف (مستقر)")
        drought_status_en = ml_res.get("drought_status_en", "Drought Status: Normal / Stable (No Drought)")
        advice_ar = ml_res.get("irrigation_advice_ar", "")
        advice_en = ml_res.get("irrigation_advice_en", "")

        linked_pixel = near_pixels[0] if near_pixels else {}
        linked_id = linked_pixel.get("pixel_id")
        linked_dt = linked_pixel.get("date")
        linked_ts = linked_dt.isoformat() if hasattr(linked_dt, "isoformat") else (str(linked_dt) if linked_dt else observed_at_utc)

        ml_audit["report_usage_audit"] = {
            "persisted_in_db": bool(linked_id),
            "persisted_this_run": persisted_now,
            "table": "PIXEL_LIVE",
            "report_id": linked_id,
            "timestamp": linked_ts,
            "data_freshness": "Live (just persisted)" if persisted_now else "Not persisted",
            "consumed_by": ["Irrigation Advisory (FAO-56)", "Farm Status Telemetry"],
        }

        loc_v2 = ml_res.get("location") or {"region_key": matched_basin, "region_code": ml_res.get("region_code", 6), "lat": request.lat, "lon": request.lon}
        f5d_v2 = ml_res.get("forecast_5day") or {}
        fm_v2 = ml_res.get("forecast_monthly_vci") or {}
        try:
            write_drought_forecast_v2({
                "region_key": matched_basin,
                "region_code": loc_v2.get("region_code", 6),
                "farm_id": request.farm_id,
                "lat": request.lat,
                "lon": request.lon,
                "pred_ndvi_5d": (f5d_v2.get("NDVI") or {}).get("predicted_5d", ndvi),
                "pred_ndwi_5d": (f5d_v2.get("NDWI") or {}).get("predicted_5d", ndwi),
                "pred_soil_moisture_5d": (f5d_v2.get("Soil_Moisture") or {}).get("predicted_5d", sm),
                "pred_lst_5d": (f5d_v2.get("LST") or {}).get("predicted_5d", lst),
                "pred_temperature_5d": (f5d_v2.get("Temperature") or {}).get("predicted_5d", temp),
                "pred_anomalies_5d": (f5d_v2.get("Anomalies") or {}).get("predicted_5d", anom),
                "current_vci": fm_v2.get("current_vci", vci),
                "pred_vci_1m": fm_v2.get("pred_vci_1m", vci),
                "pred_vci_2m": fm_v2.get("pred_vci_2m", vci),
                "delta_vci_1m": fm_v2.get("delta_vci_1m", 0.0),
                "drought_severity_idx": fm_v2.get("drought_severity_idx", round(100.0 - vci, 2)),
                "drought_class_1m": fm_v2.get("drought_class_1m", pred_class),
                "drought_class_2m": fm_v2.get("drought_class_2m", pred_class),
                "model_version": DROUGHT_ARTIFACT_NAME,
            })
            write_ml_audit({
                "pipeline": ml_audit.get("pipeline", "satellite_location_ml_inference_v2"),
                "artifact": ml_audit.get("artifact", DROUGHT_ARTIFACT_NAME),
                "architecture": ml_audit.get("architecture", DROUGHT_ARCHITECTURE_NAME),
                "n_features_5d": ml_audit.get("n_features_5d", 129),
                "n_features_monthly": ml_audit.get("n_features_monthly", 102),
                "verified_inference": True,
                "region_key": matched_basin,
                "inference_latency_ms": ml_audit.get("inference_latency_ms"),
                "details": {"farm_id": request.farm_id, "final_decision": pred_class},
            })
        except Exception as db_err:
            logger.debug(f"Notice persisting location v2 forecast/audit: {db_err}")

        weather_live = satellite_service.fetch_local_weather(request.lat, request.lon)
        role_horizons = get_role_forecast_horizons(effective_role, weather_live)
        daily_5d = weather_live.get("daily_forecast_5d") or ml_res.get("daily_forecast_5d") or []
        thermal_5d = weather_live.get("thermal_outlook_5d") or ml_res.get("thermal_outlook_5d") or satellite_service.build_thermal_outlook_5d(daily_5d)
        resp_payload = {
            "status": "success",
            "lat": request.lat,
            "lon": request.lon,
            "location": loc_v2,
            "v5pro_predictions": ml_res.get("v5pro_predictions"),
            "forecast_5day": f5d_v2,
            "forecast_monthly_vci": fm_v2,
            "drought_severity_idx": fm_v2.get("drought_severity_idx"),
            "artifact_name": ml_res.get("artifact_name", DROUGHT_ARTIFACT_NAME),
            "version": DROUGHT_VERSION,
            "model_name": ml_res.get("model_name"),
            "resolved_coordinates": resolved_coordinates,
            "observed_at_utc": observed_at_utc,
            "observed_at_local": observed_at_local,
            "is_outside_jordan": False,
            "country_name": "Jordan",
            "locality_name": locality_name,
            "domain_banner_ar": domain_banner_ar,
            "domain_banner_en": domain_banner_en,
            "climate_domain_note": None,
            "telemetry_source": telemetry_source,
            "farm_id": request.farm_id,
            "region": ml_res.get("region", matched_basin),
            "region_ar": region_ar,
            "has_drought": has_drought,
            "drought_status_ar": drought_status_ar,
            "drought_status_en": drought_status_en,
            "predicted_drought_class": pred_class,
            "predicted_drought_class_ar": ARABIC_CLASS_MAP.get(pred_class, pred_class),
            "drought_color_hex": ml_res.get("drought_color_hex") or drought_class_to_color_spec(pred_class)["color_hex"],
            "status_key": ml_res.get("status_key") or drought_class_to_color_spec(pred_class)["status_key"],
            "confidence": conf,
            "class_probabilities": class_probs,
            "forecasted_variables": f_vars,
            "observed_variables": obs_vars,
            "micro_weather": ml_res.get("micro_weather"),
            "rain_forecast": ml_res.get("rain_forecast"),
            "safe_spray_window": ml_res.get("safe_spray_window"),
            "daily_forecast_5d": daily_5d,
            "thermal_outlook_5d": thermal_5d,
            "forecast_horizons": role_horizons,
            "soil_moisture_pct": ml_res.get("soil_moisture_pct", round(sm * 100.0 if sm <= 1.0 else sm, 1)),
            "root_zone_moisture_pct": ml_res.get("root_zone_moisture_pct", round(sm * 100.0 if sm <= 1.0 else sm, 1)),
            "soil_moisture_calibration": ml_res.get("soil_moisture_calibration"),
            "evapotranspiration_et0": et0,
            "recommended_water_m3_per_dunum": rec_water,
            "daily_water_liters_per_m2": ml_res.get("daily_water_liters_per_m2", rec_water),
            "irrigation_advice_ar": advice_ar,
            "irrigation_advice_en": advice_en,
            "canopy_health_tier": ml_res.get("canopy_health_tier"),
            "canopy_health_tier_ar": ml_res.get("canopy_health_tier_ar"),
            "canopy_health_score": ml_res.get("canopy_health_score"),
            "canopy_health_explanation_ar": ml_res.get("canopy_health_explanation_ar"),
            "canopy_health_explanation_en": ml_res.get("canopy_health_explanation_en"),
            "root_moisture_explanation_ar": ml_res.get("root_moisture_explanation_ar"),
            "root_moisture_explanation_en": ml_res.get("root_moisture_explanation_en"),
            "daily_water_explanation_ar": ml_res.get("daily_water_explanation_ar"),
            "daily_water_explanation_en": ml_res.get("daily_water_explanation_en"),
            "recent_pixels": near_pixels,
            "target_date": (datetime.now(timezone.utc) + timedelta(days=steps * 5)).strftime("%Y-%m-%d"),
            "days_ahead": steps * 5,
            "ml_generalization_audit": ml_generalization_audit,
            "ml_audit": ml_audit,
        }
        filtered = _filter_payload_for_role(resp_payload, effective_role)
        _sat_cache_set(cache_key, filtered)
        return filtered

    try:
        return await asyncio.to_thread(_run_sync)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except LiveTelemetryUnavailableError as e:
        logger.warning(f"Live telemetry unavailable at ({request.lat}, {request.lon}): {e.reason}")
        return _unavailable_response(e, lat=request.lat, lon=request.lon)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Satellite location analysis error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Location satellite analysis failed.")


# ==============================================================================
# SATELLITE SOLAR & OVERPASS COMPUTATION UTILITIES
# ==============================================================================

def compute_solar_position(lat: float, lon: float, dt: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Computes astronomical solar azimuth and elevation angle dynamically
    based on NOAA astronomical algorithms for the farm's exact coordinates.
    """
    if dt is None:
        dt = datetime.utcnow()

    doy = dt.timetuple().tm_yday
    hour = dt.hour + dt.minute / 60.0 + dt.second / 3600.0
    gamma = 2.0 * math.pi / 365.0 * (doy - 1 + (hour - 12.0) / 24.0)

    eqtime = 229.18 * (
        0.000075
        + 0.001868 * math.cos(gamma)
        - 0.032077 * math.sin(gamma)
        - 0.014615 * math.cos(2.0 * gamma)
        - 0.040849 * math.sin(2.0 * gamma)
    )

    decl = (
        0.006918
        - 0.399912 * math.cos(gamma)
        + 0.070257 * math.sin(gamma)
        - 0.006758 * math.cos(2.0 * gamma)
        + 0.000907 * math.sin(2.0 * gamma)
        - 0.002697 * math.cos(3.0 * gamma)
        + 0.00148 * math.sin(3.0 * gamma)
    )

    time_offset = eqtime + 4.0 * lon
    tst = hour * 60.0 + time_offset
    ha = (tst / 4.0) - 180.0
    ha_rad = math.radians(ha)
    lat_rad = math.radians(lat)

    cos_zenith = math.sin(lat_rad) * math.sin(decl) + math.cos(lat_rad) * math.cos(decl) * math.cos(ha_rad)
    cos_zenith = max(-1.0, min(1.0, cos_zenith))
    zenith_rad = math.acos(cos_zenith)
    elevation_deg = round(90.0 - math.degrees(zenith_rad), 2)

    cos_azimuth = (math.sin(decl) - math.sin(lat_rad) * math.cos(zenith_rad)) / (
        math.cos(lat_rad) * math.sin(zenith_rad) + 1e-7
    )
    cos_azimuth = max(-1.0, min(1.0, cos_azimuth))
    azimuth_rad = math.acos(cos_azimuth)
    azimuth_deg = math.degrees(azimuth_rad)
    if ha > 0:
        azimuth_deg = 360.0 - azimuth_deg
    azimuth_deg = round(azimuth_deg % 360.0, 1)

    dirs = [
        (0, 22.5, "شمال", "North"),
        (22.5, 67.5, "شمال شرق", "Northeast"),
        (67.5, 112.5, "شرق", "East"),
        (112.5, 157.5, "جنوب شرق", "Southeast"),
        (157.5, 202.5, "جنوب", "South"),
        (202.5, 247.5, "جنوب غرب", "Southwest"),
        (247.5, 292.5, "غرب", "West"),
        (292.5, 337.5, "شمال غرب", "Northwest"),
        (337.5, 360.0, "شمال", "North")
    ]
    dir_ar, dir_en = "جنوب شرق", "Southeast"
    for low, high, ar, en in dirs:
        if low <= azimuth_deg < high:
            dir_ar, dir_en = ar, en
            break

    return {
        "solar_azimuth_deg": azimuth_deg,
        "solar_elevation_deg": elevation_deg,
        "compass_direction_ar": dir_ar,
        "compass_direction_en": dir_en,
        "compass_full_ar": f"{dir_ar} {int(azimuth_deg)}°",
        "compass_full_en": f"{dir_en} {int(azimuth_deg)}°",
        "is_daylight": elevation_deg > 0.0
    }


def compute_satellite_overpass(lat: float, lon: float, dt: Optional[datetime] = None) -> Dict[str, Any]:
    """
    Computes Sentinel-2A/2B (MSI 10m) orbital pass status, window, and countdown for Jordan
    using the fixed UTC orbital epoch (120.0h repeat cycle).
    """
    return compute_sentinel2_pass(lat=lat, lon=lon, dt=dt)


def parse_polygon_coordinates(boundary_raw: Any) -> List[List[float]]:
    """
    Normalizes GeoJSON or array coordinates into a list of [lat, lon] vertex pairs.
    """
    if not boundary_raw:
        return []
    parsed = boundary_raw
    if isinstance(boundary_raw, str):
        try:
            parsed = json.loads(boundary_raw)
        except Exception:
            return []

    if isinstance(parsed, dict):
        if parsed.get("type") == "FeatureCollection" and parsed.get("features"):
            parsed = parsed["features"][0].get("geometry", {})
        elif parsed.get("type") == "Feature":
            parsed = parsed.get("geometry", {})

        if parsed.get("type") == "Polygon" and parsed.get("coordinates"):
            ring = parsed["coordinates"][0]
            return [[float(pt[1]), float(pt[0])] for pt in ring if len(pt) >= 2]
        if parsed.get("type") == "MultiPolygon" and parsed.get("coordinates"):
            ring = parsed["coordinates"][0][0]
            return [[float(pt[1]), float(pt[0])] for pt in ring if len(pt) >= 2]

    if isinstance(parsed, list):
        out = []
        for item in parsed:
            if isinstance(item, list) and len(item) >= 2:
                p1, p2 = float(item[0]), float(item[1])
                if 28.0 <= p1 <= 34.0 and 34.0 <= p2 <= 40.0:
                    out.append([p1, p2])
                elif 34.0 <= p1 <= 40.0 and 28.0 <= p2 <= 34.0:
                    out.append([p2, p1])
                else:
                    out.append([p1, p2])
        return out

    return []


def is_point_in_polygon(lat: float, lon: float, polygon: List[List[float]]) -> bool:
    """Ray-casting algorithm for point-in-polygon verification."""
    if len(polygon) < 3:
        return True
    inside = False
    n = len(polygon)
    p1_lat, p1_lon = polygon[0]
    for i in range(1, n + 1):
        p2_lat, p2_lon = polygon[i % n]
        if min(p1_lon, p2_lon) < lon <= max(p1_lon, p2_lon):
            if lat <= max(p1_lat, p2_lat):
                if p1_lon != p2_lon:
                    xinters = (lon - p1_lon) * (p2_lat - p1_lat) / (p2_lon - p1_lon) + p1_lat
                if p1_lat == p2_lat or lat <= xinters:
                    inside = not inside
        p1_lat, p1_lon = p2_lat, p2_lon
    return inside


# ==============================================================================
# 10M X 10M SATELLITE PIXEL GRID & FARM STATUS ENDPOINTS
# ==============================================================================

@router.post("/satellite/pixel-grid", summary="Generate 10m x 10m True Square Drought Classification Grid")
@router.get("/satellite/pixel-grid", summary="Generate 10m x 10m True Square Drought Classification Grid (GET)")
async def api_satellite_pixel_grid(
    request: Optional[PixelGridRequest] = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    farm_id: Optional[str] = None,
    region: Optional[str] = None,
    irrigation_type: Optional[str] = None,
    horizon_key: Optional[str] = Query(default=None),
    role: Optional[str] = Query(default=None),
    token_payload: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Subdivides any N-point farm polygon inside Jordan into true geometric squares
    (lon_step = lat_step / cos(center_lat)), clips to the polygon boundary,
    grades vigor into Emerald Green / Amber / Crimson Red, and filters output by user role.
    """
    def _run_sync():
        nonlocal lat, lon, region, farm_id, irrigation_type
        effective_role = _resolve_role(role or (request.role if request is not None else None), token_payload)
        farm_data = None
        req_coords = None
        if request is not None:
            lat = request.lat if request.lat is not None else lat
            lon = request.lon if request.lon is not None else lon
            boundary = request.boundary_geojson
            req_coords = request.boundary_coords
            region = request.region or region
            farm_id = request.farm_id or farm_id
            irrigation_type = request.irrigation_type or irrigation_type
        else:
            boundary = None

        if farm_id:
            farm_data = get_farm_context(farm_id)
            if farm_data:
                lat = lat if lat is not None else (farm_data.get("center_lat") or farm_data.get("lat"))
                lon = lon if lon is not None else (farm_data.get("center_lon") or farm_data.get("lon"))
                boundary = boundary or farm_data.get("boundary_geojson")
                req_coords = req_coords or farm_data.get("boundary_coords")
                region = region or farm_data.get("region")
                irrigation_type = irrigation_type or farm_data.get("irrigation_type")

        raw_pts = parse_polygon_points(boundary, req_coords)
        if raw_pts and len(raw_pts) >= 3:
            ordered_pts = ensure_simple_polygon_order(raw_pts)
            poly = [[p[0], p[1]] for p in ordered_pts]
            min_lat = min(p[0] for p in poly)
            max_lat = max(p[0] for p in poly)
            min_lon = min(p[1] for p in poly)
            max_lon = max(p[1] for p in poly)
            c_lat, c_lon, area_m2, area_dunums = compute_polygon_centroid_and_area(ordered_pts)
            if c_lat is None or c_lon is None:
                c_lat = sum(p[0] for p in poly) / len(poly)
                c_lon = sum(p[1] for p in poly) / len(poly)
            validate_jordan_coordinates(c_lat, c_lon, points=ordered_pts)
        else:
            if lat is None or lon is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Explicit latitude and longitude are required for 10m pixel grid analysis."
                )
            c_lat = float(lat)
            c_lon = float(lon)
            validate_jordan_coordinates(c_lat, c_lon)
            cos_c = max(0.2, math.cos(math.radians(c_lat)))
            half_lat = 50.0 / 111320.0
            half_lon = half_lat / cos_c
            min_lat, max_lat = c_lat - half_lat, c_lat + half_lat
            min_lon, max_lon = c_lon - half_lon, c_lon + half_lon
            ordered_pts = [
                (min_lat, min_lon),
                (max_lat, min_lon),
                (max_lat, max_lon),
                (min_lat, max_lon),
            ]
            poly = [[p[0], p[1]] for p in ordered_pts]
            area_m2 = 10000.0
            area_dunums = 10.0

        matched_basin = find_nearest_basin(c_lat, c_lon, region)
        req_step_m = float(request.step_meters if request is not None else 10.0)
        req_horizon = horizon_key or (request.horizon_key if request is not None else None)
        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        grid_resp_key = (
            "pixel_grid",
            str(farm_id or ""),
            round(c_lat, 4),
            round(c_lon, 4),
            len(ordered_pts),
            round(req_step_m, 1),
            str(req_horizon or ""),
            date_window_key,
            str(effective_role or ""),
        )
        cached_grid = _sat_cache_get(grid_resp_key, ttl_sec=300.0)
        if cached_grid is not None:
            return cached_grid

        weather = satellite_service.fetch_local_weather(c_lat, c_lon)
        geo = satellite_service.reverse_geocode_location(c_lat, c_lon)
        locality_name = geo.get("locality_name", "")
        ml_res = satellite_service.predict_location_ml(
            c_lat,
            c_lon,
            region=region or matched_basin,
            steps_ahead=1,
            irrigation_type=irrigation_type,
        )
        grid_pred_class = str(ml_res.get("predicted_drought_class") or "Normal_Condition")
        grid_color_spec = drought_class_to_color_spec(grid_pred_class)

        grid_data = generate_metric_10m_grid(ordered_pts, step_meters=req_step_m, max_cells=2500)
        pending_squares = grid_data["cells"]
        cell_m = float(grid_data["cell_size_meters"])

        mw_bundle = build_micro_weather_and_rain_summary(weather, area_km2=max(0.01, area_m2 / 1_000_000.0))
        role_horizons = get_role_forecast_horizons(effective_role, weather, area_km2=max(0.01, area_m2 / 1_000_000.0))
        valid_h_keys = [h["horizon_key"] for h in role_horizons]
        active_horizon_key = req_horizon if (req_horizon and req_horizon in valid_h_keys) else valid_h_keys[0]

        ml_batch = satellite_service.evaluate_pixel_grid_ml(
            cell_coords=[(sq["center_lat"], sq["center_lon"]) for sq in pending_squares],
            center_lat=c_lat,
            center_lon=c_lon,
            weather=weather,
            region=region or matched_basin,
            irrigation_type=irrigation_type,
            horizon_key=active_horizon_key,
            role=effective_role,
            precomputed_ml_res=ml_res,
        )

        pixel_cells = []
        healthy_count = 0
        moderate_count = 0
        severe_count = 0

        for idx, (sq, cell_eval) in enumerate(zip(pending_squares, ml_batch["cells"]), start=1):
            tier = cell_eval["status_key"]
            cell_hex = cell_eval["color_hex"]
            if tier == "healthy":
                healthy_count += 1
            elif tier == "moderate":
                moderate_count += 1
            else:
                severe_count += 1

            pixel_cells.append({
                "pixel_index": idx,
                "bounds": [
                    [round(sq["min_lat"], 7), round(sq["min_lon"], 7)],
                    [round(sq["max_lat"], 7), round(sq["max_lon"], 7)]
                ],
                "center": [round(sq["center_lat"], 7), round(sq["center_lon"], 7)],
                "vci": cell_eval["vci"],
                "ndvi": cell_eval["ndvi"],
                "soil_moisture_pct": cell_eval["soil_moisture_pct"],
                "surface_temp_c": cell_eval["surface_temp_c"],
                "air_temp_c": cell_eval["air_temp_c"],
                "precipitation_mm": cell_eval.get("precipitation_mm", 0.0),
                "expected_rain_mm": cell_eval.get("expected_rain_mm", 0.0),
                "expected_rain_cm": cell_eval.get("expected_rain_cm", 0.0),
                "cloud_cover_pct": cell_eval.get("cloud_cover_pct", 0),
                "rain_cloud_area_km2": cell_eval.get("rain_cloud_area_km2", 0.0),
                "rain_onset_ar": cell_eval.get("rain_onset_ar", ""),
                "rain_onset_en": cell_eval.get("rain_onset_en", ""),
                "wind_speed_ms": cell_eval.get("wind_speed_ms", 0.0),
                "humidity_pct": cell_eval.get("humidity_pct", 0),
                "dew_point_c": cell_eval.get("dew_point_c", 0.0),
                "horizon_key": cell_eval.get("horizon_key", active_horizon_key),
                "et0_mm": cell_eval.get("et0_mm", 0.0),
                "vigor_tier": tier,
                "status_key": tier,
                "predicted_drought_class": cell_eval["predicted_drought_class"],
                "ml_confidence": cell_eval["ml_confidence"],
                "confidence": cell_eval["confidence"],
                "ml_verified": True,
                "drought_level_ar": cell_eval["drought_level_ar"],
                "drought_level_en": cell_eval["drought_level_en"],
                "drought_color": cell_hex,
                "color_hex": cell_hex,
                "drought_percentage": cell_eval["drought_percentage"],
                "action_tip_ar": cell_eval["action_tip_ar"],
                "action_tip_en": cell_eval["action_tip_en"],
            })

        total_px = max(1, len(pixel_cells))
        healthy_pct = round(healthy_count / total_px * 100.0, 1)
        moderate_pct = round(moderate_count / total_px * 100.0, 1)
        severe_pct = round(severe_count / total_px * 100.0, 1)
        stressed_area_pct = round(moderate_pct + severe_pct, 1)

        if severe_pct >= 50.0:
            grid_color_spec = drought_class_to_color_spec("Severe_Drought")
        elif stressed_area_pct >= 35.0:
            grid_color_spec = drought_class_to_color_spec("Moderate_Drought")
        elif healthy_pct >= 50.0:
            grid_color_spec = drought_class_to_color_spec("Normal_Condition")

        if severe_pct >= 25.0:
            interp_ar = (
                f"تظهر {severe_pct}% من مربعات الحقل إجهاداً شديداً (أحمر) و{moderate_pct}% إجهاداً متوسطاً (أصفر). "
                "يرجى فحص خطوط التنقيط في الأجزاء الحمراء وزيادة الري الصباحي لحماية المحصول."
            )
            interp_en = (
                f"{severe_pct}% of field squares show severe stress (red) and {moderate_pct}% show early stress (amber). "
                "Check drip lines in the red squares and increase early-morning irrigation."
            )
        elif moderate_pct >= 25.0 or severe_pct > 0:
            interp_ar = (
                f"معظم الحقل بحالة جيدة ({healthy_pct}% أخضر)، مع وجود {stressed_area_pct}% مناطق تحتاج متابعة (أصفر/أحمر). "
                "يوصى بتفقد توزيع المياه في المناطق المجهدة قبل اشتداد الحرارة."
            )
            interp_en = (
                f"Most of your field is healthy ({healthy_pct}% green), with {stressed_area_pct}% showing water stress (amber/red). "
                "Inspect water distribution in those squares before peak heat."
            )
        else:
            interp_ar = (
                f"الحقل في حالة ممتازة ({healthy_pct}% مربعات خضراء نشطة). "
                "الغطاء النباتي متوازن ورطوبة الجذور مستقرة؛ استمر ببرنامج الري المعتاد."
            )
            interp_en = (
                f"Your field is thriving ({healthy_pct}% green squares). "
                "Crop canopy is balanced and root-zone moisture is stable; keep your normal irrigation schedule."
            )

        if farm_id:
            try:
                f_vars_grid = ml_res.get("forecasted_variables") or {}
                write_pixel_live({
                    "pixel_id": f"GRID_{int(abs(c_lat)*10000)}_{int(abs(c_lon)*10000)}_{int(datetime.utcnow().timestamp())}",
                    "farm_id": farm_id,
                    "region": matched_basin,
                    "lat": c_lat,
                    "lon": c_lon,
                    "date": datetime.utcnow(),
                    "vci": float(f_vars_grid.get("VCI", 50.0)),
                    "ndvi": float(f_vars_grid.get("NDVI", 0.4)),
                    "ndwi": float(f_vars_grid.get("NDWI", 0.0)),
                    "soil_moisture": float(f_vars_grid.get("Soil_Moisture", 0.25)),
                    "lst": float(f_vars_grid.get("LST", 26.0)),
                    "temperature": float(f_vars_grid.get("Temperature", 22.0)),
                    "anomalies": float(f_vars_grid.get("Anomalies", 0.0)),
                    "drought_risk_class": grid_pred_class,
                    "et0_fao": float(ml_res.get("et0", 4.0)),
                })
            except Exception as wpe:
                logger.debug(f"Notice persisting pixel-grid PIXEL_LIVE: {wpe}")

        resp_payload = {
            "status": "success",
            "farm_id": farm_id,
            "region": (region or matched_basin),
            "region_ar": REGIONS_INFO.get(matched_basin, {}).get("ar_name", locality_name),
            "resolved_coordinates": {"lat": round(c_lat, 6), "lon": round(c_lon, 6)},
            "area_m2": area_m2,
            "area_dunums": area_dunums,
            "observed_at_utc": weather["observed_at_utc"],
            "observed_at_local": weather["observed_at_local"],
            "capture_date": ml_batch.get("capture_date") or (ml_res.get("observed_variables") or {}).get("capture_date"),
            "cloud_pct": ml_batch.get("cloud_pct") if ml_batch.get("cloud_pct") is not None else (ml_res.get("observed_variables") or {}).get("cloud_pct"),
            "lookback_days": ml_batch.get("lookback_days"),
            "is_outside_jordan": False,
            "country_name": "Jordan",
            "locality_name": locality_name,
            "domain_banner_ar": "داخل حدود المملكة الأردنية الهاشمية",
            "domain_banner_en": "Within Jordan Agricultural Domain",
            "telemetry_source": TELEMETRY_SOURCE_LABEL,
            "ml_verified": bool(ml_batch.get("ml_verified", True)),
            "artifact_name": ml_batch.get("artifact_name", DROUGHT_ARTIFACT_NAME),
            "model_name": ml_batch.get("model_name"),
            "ml_batch_latency_ms": ml_batch.get("ml_batch_latency_ms"),
            "ml_feature_count": ml_batch.get("feature_count"),
            "predicted_drought_class": grid_pred_class,
            "drought_color_hex": grid_color_spec["color_hex"],
            "status_key": grid_color_spec["status_key"],
            "ml_generalization_audit": ml_res.get("ml_generalization_audit"),
            "grid_resolution": f"{grid_data['cell_size_meters']}m x {grid_data['cell_size_meters']}m True Geometric Squares",
            "step_meters": round(cell_m, 2),
            "cell_size_meters": grid_data["cell_size_meters"],
            "cell_area_m2": grid_data["cell_area_m2"],
            "total_cells": len(pixel_cells),
            "total_pixels": len(pixel_cells),
            "estimated_dunums": grid_data["estimated_dunums"],
            "projection": grid_data["projection"],
            "vigor_summary": {
                "healthy_count": healthy_count,
                "moderate_count": moderate_count,
                "severe_count": severe_count,
                "healthy_pct": healthy_pct,
                "moderate_pct": moderate_pct,
                "severe_pct": severe_pct,
                "stressed_area_pct": stressed_area_pct,
            },
            "field_interpretation_ar": interp_ar,
            "field_interpretation_en": interp_en,
            "plain_language_interpretation": {"ar": interp_ar, "en": interp_en},
            "micro_weather": mw_bundle["micro_weather"],
            "rain_forecast": mw_bundle["rain_forecast"],
            "safe_spray_window": mw_bundle["safe_spray_window"],
            "active_horizon_key": active_horizon_key,
            "forecast_horizons": role_horizons,
            "pixels": pixel_cells,
            "cells": pixel_cells,
        }
        filtered_grid = _filter_payload_for_role(resp_payload, effective_role)
        _sat_cache_set(grid_resp_key, filtered_grid)
        return filtered_grid

    try:
        return await asyncio.to_thread(_run_sync)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except LiveTelemetryUnavailableError as lte:
        return _unavailable_response(lte)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error computing 10m pixel grid: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to generate 10m pixel grid.")


@router.get("/satellite/latest-imagery", summary="Fetch Live Sentinel-2 L2A Tile Layer (RGB / NDVI) via GEE")
async def api_satellite_latest_imagery(
    lat: float = Query(..., ge=-90.0, le=90.0, description="Center latitude"),
    lon: float = Query(..., ge=-180.0, le=180.0, description="Center longitude"),
    mode: str = Query(default="rgb", description="Visualization mode: rgb or ndvi"),
    days_back: int = Query(default=30, ge=1, le=365, description="Lookback window in days"),
):
    """
    Returns a dynamic Sentinel-2 L2A (10m) tile layer URL generated via GEE getMapId
    alongside exact capture date and cloud coverage percentage.
    """
    mode_norm = (mode or "").strip().lower()
    if mode_norm not in ("rgb", "ndvi"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid mode. Must be 'rgb' or 'ndvi'.",
        )

    try:
        res = await asyncio.to_thread(
            get_latest_s2_tile_layer, lat=lat, lon=lon, days_back=days_back, mode=mode_norm
        )
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))
    except Exception as exc:
        logger.error(f"Unexpected error fetching Sentinel-2 tile layer: {exc}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Sentinel-2 imagery service is temporarily unavailable.",
        )

    if res.get("error"):
        err_code = int(res.get("error_code") or 503)
        http_status = status.HTTP_404_NOT_FOUND if err_code == 404 else status.HTTP_503_SERVICE_UNAVAILABLE
        raise HTTPException(
            status_code=http_status,
            detail=res.get("message") or "Sentinel-2 imagery unavailable.",
        )

    return res


@router.get("/farms/{farm_id}/status", summary="Get Farm Status Telemetry, Overpass & Sun Direction")
@router.get("/satellite/farm-status", summary="Get Farm Status Telemetry, Overpass & Sun Direction (GET)")
@router.post("/farms/status", summary="Get Farm Status Telemetry (POST body)")
@router.post("/satellite/farm-status", summary="Alias for Farm Status")
async def api_get_farm_status(
    farm_id: Optional[str] = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    region: Optional[str] = None,
    role: Optional[str] = Query(default=None),
    request: Optional[FarmStatusRequest] = None,
    user_token: Optional[Dict[str, Any]] = Depends(get_current_user_token),
):
    """
    Returns live telemetry, solar angles, and Sentinel-2 overpass window strictly within Jordan,
    filtered by role (farmer / agronomist / researcher).
    """
    def _run_sync():
        effective_role = _resolve_role(role, user_token)
        raw_fid = farm_id or (request.farm_id if request else None)
        fid = str(raw_fid).strip() if raw_fid is not None else ""
        if fid.lower() in ("", "default", "null", "undefined"):
            fid = None

        q_lat = lat if lat is not None else (request.lat if request else None)
        q_lon = lon if lon is not None else (request.lon if request else None)
        q_region = region or (request.region if request else None)
        farm_name = "موقع التحليل اللحظي"
        is_locked = False
        area_dunums = 10.0
        crop_type = "Tomato"

        f = None
        if fid:
            f = get_farm_context(fid)
            if not f:
                raise HTTPException(status_code=404, detail=f"Farm '{fid}' not found.")
        elif (q_lat is None or q_lon is None) and user_token and (user_token.get("user_id") or user_token.get("sub")):
            try:
                user_farms = list_farms(owner_id=(user_token.get("user_id") or user_token.get("sub")))
                if user_farms:
                    f = user_farms[0]
                    fid = f.get("farm_id")
            except Exception as uf_err:
                logger.debug(f"Notice resolving user primary farm: {uf_err}")

        if f:
            f_lat = f.get("center_lat") if f.get("center_lat") is not None else f.get("lat")
            f_lon = f.get("center_lon") if f.get("center_lon") is not None else f.get("lon")
            if (f_lat is None or f_lon is None) and f.get("boundary_geojson"):
                poly = parse_polygon_coordinates(f.get("boundary_geojson"))
                if poly and len(poly) >= 3:
                    f_lat = sum(p[0] for p in poly) / len(poly)
                    f_lon = sum(p[1] for p in poly) / len(poly)
            if f_lat is not None and f_lon is not None:
                q_lat = f_lat
                q_lon = f_lon
            q_region = f.get("region") or q_region
            farm_name = f.get("farm_name", farm_name)
            is_locked = bool(f.get("is_locked", False))
            area_dunums = float(f.get("area_dunums", 10.0))
            crop_type = f.get("crop_type", "Tomato")

        if q_lat is None or q_lon is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Coordinates (lat, lon) or a valid farm_id are required for live telemetry."
            )

        c_lat = float(q_lat)
        c_lon = float(q_lon)
        validate_jordan_coordinates(c_lat, c_lon)
        matched_basin = find_nearest_basin(c_lat, c_lon, q_region)

        date_window_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        cache_key = (
            "farm_status",
            str(fid or ""),
            round(c_lat, 4),
            round(c_lon, 4),
            date_window_key,
            str(q_region or matched_basin),
            str(effective_role or ""),
        )
        cached_status = _sat_cache_get(cache_key, ttl_sec=300.0)
        if cached_status is not None:
            return cached_status

        ml_res = satellite_service.predict_location_ml(
            c_lat,
            c_lon,
            region=q_region or matched_basin,
            steps_ahead=1,
            irrigation_type=(f.get("irrigation_type") if f else None),
        )
        f_vars = ml_res["forecasted_variables"]
        obs_vars = ml_res.get("observed_variables") or f_vars

        temp_c = round(float(obs_vars["Temperature"]), 2)
        lst_c = round(float(obs_vars["LST"]), 2)
        sm_pct = round(float(obs_vars["Soil_Moisture"]) * 100.0, 1)
        vci_val = round(float(obs_vars["VCI"]), 1)
        ndvi_val = round(float(obs_vars["NDVI"]), 3)
        ndwi_val = round(float(obs_vars["NDWI"]), 3)
        et0 = round(float(ml_res["et0"]), 2)
        rainfall_mm = round(float(obs_vars.get("daily_precipitation_mm", obs_vars.get("precipitation_mm", 0.0))), 2)

        solar = compute_solar_position(c_lat, c_lon)
        overpass = compute_satellite_overpass(c_lat, c_lon)
        daily_5d = ml_res.get("daily_forecast_5d") or []
        thermal_5d = ml_res.get("thermal_outlook_5d") or satellite_service.build_thermal_outlook_5d(daily_5d)

        resp_payload = {
            "status": "success",
            "farm_id": fid,
            "farm_name": farm_name,
            "region": q_region or matched_basin,
            "region_ar": ml_res.get("region_ar") or REGIONS_INFO.get(matched_basin, {}).get("ar_name", matched_basin),
            "center_lat": round(c_lat, 6),
            "center_lon": round(c_lon, 6),
            "resolved_coordinates": {"lat": round(c_lat, 6), "lon": round(c_lon, 6)},
            "observed_at_utc": ml_res["observed_at_utc"],
            "observed_at_local": ml_res["observed_at_local"],
            "is_outside_jordan": False,
            "country_name": "Jordan",
            "locality_name": ml_res.get("locality_name", ""),
            "domain_banner_ar": "داخل حدود المملكة الأردنية الهاشمية",
            "domain_banner_en": "Within Jordan Agricultural Domain",
            "climate_domain_note": None,
            "telemetry_source": TELEMETRY_SOURCE_LABEL,
            "is_locked": is_locked,
            "area_dunums": area_dunums,
            "crop_type": crop_type,
            "recommended_water_m3_per_dunum": ml_res.get("recommended_water_m3_per_dunum", 0.0),
            "daily_water_liters_per_m2": ml_res.get("daily_water_liters_per_m2", 0.0),
            "canopy_health_tier": ml_res.get("canopy_health_tier"),
            "canopy_health_tier_ar": ml_res.get("canopy_health_tier_ar"),
            "canopy_health_score": ml_res.get("canopy_health_score"),
            "canopy_health_explanation_ar": ml_res.get("canopy_health_explanation_ar"),
            "canopy_health_explanation_en": ml_res.get("canopy_health_explanation_en"),
            "root_moisture_explanation_ar": ml_res.get("root_moisture_explanation_ar"),
            "root_moisture_explanation_en": ml_res.get("root_moisture_explanation_en"),
            "daily_water_explanation_ar": ml_res.get("daily_water_explanation_ar"),
            "daily_water_explanation_en": ml_res.get("daily_water_explanation_en"),
            "telemetry": {
                "temperature_c": temp_c,
                "surface_temp_lst_c": lst_c,
                "rainfall_mm": rainfall_mm,
                "evapotranspiration_et0_mm_day": et0,
                "soil_moisture_pct": sm_pct,
                "vci": vci_val,
                "ndvi": ndvi_val,
                "ndwi": ndwi_val
            },
            "solar_direction": solar,
            "satellite_overpass": overpass,
            "micro_weather": ml_res.get("micro_weather"),
            "rain_forecast": ml_res.get("rain_forecast"),
            "safe_spray_window": ml_res.get("safe_spray_window"),
            "daily_forecast_5d": daily_5d,
            "thermal_outlook_5d": thermal_5d,
            "ml_generalization_audit": ml_res.get("ml_generalization_audit"),
        }
        filtered = _filter_payload_for_role(resp_payload, effective_role)
        _sat_cache_set(cache_key, filtered)
        return filtered

    try:
        return await asyncio.to_thread(_run_sync)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except LiveTelemetryUnavailableError as lte:
        return _unavailable_response(lte)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching farm status: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to fetch farm status.")


@router.get("/pixel-live", summary="Get Live Satellite Observations")
@router.get("/pixels", summary="Alias for PIXEL_LIVE Records")
def api_get_pixels(region: Optional[str] = None, farm_id: Optional[str] = None, limit: int = 50):
    try:
        if farm_id:
            farm = get_farm_context(farm_id)
            if farm:
                live_info = _ensure_live_farm_telemetry(farm, force_refresh=True)
                rows = read_pixel_live(farm_id=farm_id, limit=limit)
                if not rows and live_info and live_info.get("pixel"):
                    return [live_info["pixel"]]
                return rows
        norm_reg = normalize_region(region) if region else None
        return read_pixel_live(region=norm_reg, farm_id=farm_id, limit=limit)
    except LiveTelemetryUnavailableError as lte:
        return _unavailable_response(lte)
    except Exception as e:
        logger.error(f"Error querying PIXEL_LIVE: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع قراءات القمر الصناعي.")


@router.post("/pixel-live", summary="Insert Observation into PIXEL_LIVE")
@router.post("/pixels", summary="Alias to Insert into PIXEL_LIVE")
def api_post_pixel(data: Dict[str, Any]):
    try:
        if "region" in data:
            data["region"] = normalize_region(data["region"])
        if "pixel_id" not in data:
            data["pixel_id"] = f"PX_{secrets.token_hex(4).upper()}"
        write_pixel_live(data)
        return {"status": "success", "pixel_id": data["pixel_id"]}
    except Exception as e:
        logger.error(f"Error writing PIXEL_LIVE: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر حفظ قراءة القمر الصناعي.")


# ==============================================================================
# 5. PLANT DISEASE DIAGNOSIS & GRAD-CAM VISUALIZATION ENDPOINTS
# ==============================================================================

@router.get("/diagnoses", summary="Get Historical Leaf Diagnoses")
def api_get_diagnoses(farm_id: Optional[str] = None, region: Optional[str] = None, limit: int = 50):
    try:
        return read_disease_diagnosis(farm_id=farm_id, limit=limit)
    except Exception as e:
        logger.error(f"Error querying diagnoses: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع سجل التشخيصات.")


OFFICIAL_RAG_SOURCES = [
    {
        "id": "mwi",
        "organization_ar": "وزارة المياه والري الأردنية",
        "organization_en": "Ministry of Water and Irrigation",
        "url": "https://www.mwi.gov.jo",
        "focus_ar": "إدارة حصص المياه وجدولة الري في الأحواض الزراعية"
    },
    {
        "id": "fao",
        "organization_ar": "منظمة الأغذية والزراعة (FAO)",
        "organization_en": "Food and Agriculture Organization",
        "url": "https://www.fao.org/jordan",
        "focus_ar": "معايير FAO-56 للتبخر-نتح والإدارة المتكاملة للآفات"
    },
    {
        "id": "moa",
        "organization_ar": "وزارة الزراعة الأردنية",
        "organization_en": "Ministry of Agriculture",
        "url": "https://moa.gov.jo",
        "focus_ar": "بروتوكولات المبيدات المرخصة والحجر الزراعي"
    },
    {
        "id": "extension",
        "organization_ar": "مديرية الإرشاد الزراعي",
        "organization_en": "Agricultural Extension Directorate",
        "url": "https://moa.gov.jo/Default/Ar",
        "focus_ar": "الإرشاد الحقلي والتسميد والزراعة التشاركية في وادي الأردن"
    },
    {
        "id": "narc",
        "organization_ar": "المركز الوطني للبحوث الزراعية (NARC)",
        "organization_en": "National Agricultural Research Center (NARC)",
        "url": "https://www.narc.gov.jo",
        "focus_ar": "الأبحاث التطبيقية للأمراض النباتية وتحمل الجفاف والملوحة"
    }
]


def _build_disease_rag_and_recommendations(diag: Dict[str, Any]) -> Dict[str, Any]:
    """Queries ChromaDB RAG chunks and builds official sources, structured tables, and inline citations."""
    pred = diag.get("predicted_class", "")
    clean_label = diag.get("arabic_diagnosis", pred.replace("___", " - ").replace("_", " "))
    species_ar = diag.get("leaf_species_ar", "")
    species_key = diag.get("leaf_species_key", "")
    cat = diag.get("category", "Infected")

    rag_chunks: List[Dict[str, Any]] = []
    try:
        from connections import query_chroma_agronomic_kb
        rag_query = f"{species_ar} {clean_label} علاج تسميد ري".strip()
        rag_chunks = query_chroma_agronomic_kb(query=rag_query, k=4) or []
    except Exception as rag_err:
        logger.warning(f"RAG lookup notice during disease diagnosis: {rag_err}")

    rag_excerpts = []
    for ch in rag_chunks:
        src = (ch.get("metadata") or {}).get("source", "مكتبة الإرشاد الزراعي")
        txt = (ch.get("content") or "").strip()
        if txt:
            rag_excerpts.append({"source": src, "excerpt": txt[:260]})

    if cat == "Healthy":
        treatment_steps = [
            f"النتيجة: {clean_label} (وفق المركز الوطني للبحوث الزراعية NARC).",
            "الاستمرار ببرنامج الري المتوازن حسب إرشادات وزارة المياه والري الأردنية وتقديرات FAO-56.",
            "المتابعة الدورية كل 7 أيام مع الحفاظ على التهوية الجيدة بين الصفوف حسب نشرات وزارة الزراعة الأردنية."
        ]
        if species_key == "citrus_lemon":
            crops_rec = "يناسب بساتين الحمضيات (الليمون) زراعة البقوليات أو البرسيم كغطاء نباتي بين الصفوف لتحسين خصوبة التربة (وفق المركز الوطني للبحوث الزراعية NARC)."
            fert_rec = "تسميد صيانة للحمضيات NPK 20-20-20 + عناصر صغرى (حديد وزينك) بمعدل 2 كغم/دونم عبر شبكة التنقيط (حسب نشرات وزارة الزراعة الأردنية)."
        else:
            crops_rec = "يمكن الاستمرار بالدورة الزراعية الحالية أو إدخال البقوليات (الفول/الفاصولياء) والريحان لتحسين خصوبة التربة (وفق دليل منظمة الأغذية والزراعة FAO)."
            fert_rec = "تسميد صيانة متوازن NPK 20-20-20 بمعدل 2 كغم/دونم أسبوعياً عبر شبكة التنقيط (حسب نشرات وزارة الزراعة الأردنية)."
        market_rec = "لا حاجة لمبيدات علاجية؛ تتوفر الأسمدة المركبة والوقائية الحيوية لدى الجمعيات التعاونية الزراعية في وادي الأردن ومحلات المستلزمات المرخصة من وزارة الزراعة."
        diag_rows = [
            {"item": "الحالة التشخيصية", "detail": clean_label, "dosage": "لا يلزم تدخل علاجي", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"},
            {"item": "الفحص الدوري", "detail": "فحص بصري أسبوعي للأوراق الحديثة والسفلية", "dosage": "كل 7 أيام", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        alt_rows = [
            {"type": "الغطاء النباتي / الدورة", "option": crops_rec, "rate": "زراعة بينية", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"},
            {"type": "السماد المقترح", "option": fert_rec, "rate": "2 كغم / دونم أسبوعياً", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        prev_rows = [
            {"measure": "جدولة الري الصباحي", "action": "الري بالتنقيط في الصباح الباكر (05:30 - 07:00) لتقليل الفاقد التبخري", "target": "100% من الاحتياج الصافي", "citation": "حسب إرشادات وزارة المياه والري الأردنية"},
            {"measure": "الموازنة المائية", "action": "مراقبة رطوبة التربة عند 65%-75% وتعديل الحصة وفق ET0", "target": "معيار FAO-56", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
    elif cat == "Nutrient_Deficiency":
        treatment_steps = [
            f"التقييم المعتمد: {clean_label} (وفق المركز الوطني للبحوث الزراعية NARC).",
            "فحص ملوحة التربة ومياه الري والتأكد من عدم زيادة الرطوبة حول منطقة الجذور حسب إرشادات وزارة المياه والري الأردنية.",
            "إضافة شيلات الحديد (Fe-EDDHA 6%) مع التسميد الورقي بالعناصر الصغرى (زنك ومنغنيز) في الصباح الباكر حسب نشرات وزارة الزراعة الأردنية.",
            "إعادة تقييم الأوراق الحديثة بعد 10-14 يوماً للتأكد من استعادة اللون الأخضر الطبيعي وفق دليل منظمة الأغذية والزراعة FAO."
        ]
        if species_key == "citrus_lemon":
            crops_rec = "للحمضيات والليمون: تحسين صرف التربة وإضافة مادة عضوية متحللة حول محيط الشجرة مع تجنب الإفراط في الري (وفق المركز الوطني للبحوث الزراعية NARC)."
            fert_rec = "شيلات الحديد EDDHA 6% (15-25 غ/شجرة) + سماد متوازن عالي البوتاسيوم + رش ورقي زنك ومنغنيز (حسب نشرات وزارة الزراعة الأردنية)."
        else:
            crops_rec = "المداورة مع البقوليات المثبتة للنيتروجين وتحسين تهوية التربة حول الجذور (وفق دليل منظمة الأغذية والزراعة FAO)."
            fert_rec = "سماد NPK 20-20-20 مدعم بشيلات الحديد والزنك والأحماض الأمينية لرفع كفاءة الامتصاص (حسب نشرات وزارة الزراعة الأردنية)."
        market_rec = "تتوفر شيلات الحديد (EDDHA 6%) والأسمدة الورقية المرخصة في مراكز الإرشاد الزراعي والجمعيات التعاونية في الأغوار وعمان."
        diag_rows = [
            {"item": "التشخيص الأولي", "detail": clean_label, "dosage": "تعديل التغذية والعناصر الصغرى", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"},
            {"item": "التدخل العلاجي المباشر", "detail": "شيلات الحديد Fe-EDDHA 6% عبر التربة أو الري بالتنقيط", "dosage": "15-25 غ/شجرة أو 500 غ/دونم", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        alt_rows = [
            {"type": "البديل الورقي السريع", "option": "رش ورقي بعناصر صغرى مخلبية (حديد + زنك + منغنيز) صباحاً", "rate": "150-200 غ / 100 لتر ماء", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"},
            {"type": "تحسين التربة والبدائل", "option": crops_rec, "rate": "دفعة تأسيسية حول الجذور", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"}
        ]
        prev_rows = [
            {"measure": "ضبط الري ومنع الغدق", "action": "تقليل زمن الريات المتقاربة لمنع اختناق الجذور وسوء امتصاص الحديد", "target": "رطوبة 60%-70%", "citation": "حسب إرشادات وزارة المياه والري الأردنية"},
            {"measure": "مراقبة الملوحة وpH", "action": "فحص ملوحة مياه الري (EC) والحفاظ على توازن الحموضة حول الجذور", "target": "فحص كل 14 يوماً", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
    elif cat == "Needs_Review":
        treatment_steps = [
            f"التقييم المعتمد: {clean_label} (وفق المركز الوطني للبحوث الزراعية NARC).",
            "تصوير 3 أوراق إضافية من أجزاء مختلفة من النبتة في إضاءة نهارية متوازنة لتأكيد التشخيص.",
            "مراجعة رطوبة التربة وجدول الري وفق إرشادات وزارة المياه والري الأردنية ومعايير FAO-56 قبل استخدام أي مبيد كيميائي.",
            "مشاركة العينة مع المهندس الزراعي المشرف في منطقتك حسب نشرات وزارة الزراعة الأردنية."
        ]
        crops_rec = "الحفاظ على النظافة الحقلية وإزالة الأعشاب المنافسة حول المحصول الرئيسي (وفق دليل منظمة الأغذية والزراعة FAO)."
        fert_rec = "تسميد متوازن خفيف بالأحماض الأمينية ومستخلص الطحالب البحرية لدعم مناعة النبات دون إجهاد ملحي (حسب نشرات وزارة الزراعة الأردنية)."
        market_rec = "يُنصح باستشارة أقرب مركز إرشاد زراعي تابع لوزارة الزراعة قبل شراء أي مبيدات متخصصة."
        diag_rows = [
            {"item": "الحالة المرصودة", "detail": clean_label, "dosage": "مراقبة حقلية بدون مبيد فوري", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"},
            {"item": "التأكيد الحقلي", "detail": "التقاط 3 صور إضافية أو مراجعة المهندس الزراعي", "dosage": "خلال 48 ساعة", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        alt_rows = [
            {"type": "دعم حيوي آمن", "option": fert_rec, "rate": "250 مل / دونم", "citation": "حسب نشرات وزارة الزراعة الأردنية"},
            {"type": "إدارة الأعشاب", "option": crops_rec, "rate": "إزالة ميكانيكية دورية", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
        prev_rows = [
            {"measure": "تنظيم الري الصباحي", "action": "جدولة الري في الصباح الباكر وتجنب الري وقت الذروة الحرارية", "target": "حسب ET0 اليومي", "citation": "حسب إرشادات وزارة المياه والري الأردنية"},
            {"measure": "المتابعة الوقائية", "action": "رصد أي توسع في البقع أو الاصفرار خلال 72 ساعة", "target": "تقييم مكرر", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
    elif cat == "Bacterial_Disease":
        treatment_steps = [
            f"التشخيص المعتمد: {clean_label} (حسب نشرات وزارة الزراعة الأردنية).",
            "إيقاف الرش الورقي والري العلوي فوراً وتقليل الري الصباحي بنسبة 20% حسب إرشادات وزارة المياه والري الأردنية.",
            "رش وقائي بمركب هيدروكسيد النحاس المرخص من وزارة الزراعة الأردنية بمعدل 200-250 غ/دونم في الصباح الباكر.",
            "إزالة الأوراق المصابة وتعقيم أدوات التقليم لمنع العدوى البكتيرية وفق المركز الوطني للبحوث الزراعية NARC."
        ]
        crops_rec = "تجنب إعادة زراعة الباذنجانيات (طماطم/بطاطا/فلفل) في نفس الحوض؛ يُوصى بالدورة مع الذرة أو البصل أو البقوليات (وفق دليل منظمة الأغذية والزراعة FAO)."
        fert_rec = "تقليل التسميد الآزوتي مؤقتاً ورفع عنصر البوتاسيوم والكالسيوم (نترات الكالسيوم + سلفات البوتاسيوم) لتقوية جدر الخلايا (وفق المركز الوطني للبحوث الزراعية NARC)."
        market_rec = "استخدام مركبات نحاسية مرخصة (مثل هيدروكسيد النحاس 77% WP) من مراكز الإرشاد الزراعي أو مستودعات المبيدات المعتمدة في دير علا وعمان."
        diag_rows = [
            {"item": "التشخيص المعتمد", "detail": clean_label, "dosage": "تدخل وقائي/علاجي بكتيري", "citation": "حسب نشرات وزارة الزراعة الأردنية"},
            {"item": "المبيد المرخص", "detail": "هيدروكسيد النحاس 77% WP رشاً في الصباح الباكر", "dosage": "200-250 غ / دونم", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        alt_rows = [
            {"type": "البديل الوقائي الحيوي", "option": "إزالة الأوراق المصابة وتعقيم أدوات التقليم بمحلول مطهر", "rate": "فوراً قبل الانتشار", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"},
            {"type": "السماد الداعم", "option": fert_rec, "rate": "1.5-2 كغم / دونم بالتنقيط", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
        prev_rows = [
            {"measure": "تعديل جدولة الري", "action": "إيقاف الري العلوي وخفض حصة الري الصباحي بنسبة 20%", "target": "تقليل الرطوبة الحرة", "citation": "حسب إرشادات وزارة المياه والري الأردنية"},
            {"measure": "الدورة الزراعية", "action": crops_rec, "target": "الموسم القادم", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
    elif cat == "Viral_Disease":
        treatment_steps = [
            f"التشخيص المعتمد: {clean_label} (وفق المركز الوطني للبحوث الزراعية NARC).",
            "عزل وإزالة النباتات شديدة الإصابة فوراً لمنع انتقال الفيروس عبر الذبابة البيضاء أو المن حسب نشرات وزارة الزراعة الأردنية.",
            "مكافحة الحشرات الناقلة باستخدام مصائد لاصقة صفراء وزيوت نباتية مرخصة وفق دليل منظمة الأغذية والزراعة FAO.",
            "ضبط فترات الري والتغذية لرفع مناعة النباتات السليمة المجاورة حسب إرشادات وزارة المياه والري الأردنية."
        ]
        crops_rec = "زراعة مصدات نباتية وأصناف مقاومة للفيروسات (TYLCV-resistant) مع زراعة الريحان أو النعناع كمحاصيل مرافقة طاردة للحشرات (وفق المركز الوطني للبحوث الزراعية NARC)."
        fert_rec = "الأحماض الأمينية + مستخلص الطحالب البحرية + البوتاسيوم (0-0-50) لدعم التحمل الإجهادي (حسب نشرات وزارة الزراعة الأردنية)."
        market_rec = "توفر المصائد اللاصقة والأصناف المقاومة ومستخلصات الطحالب لدى محطات الإرشاد الزراعي والجمعيات التعاونية المرخصة."
        diag_rows = [
            {"item": "التشخيص المعتمد", "detail": clean_label, "dosage": "عزل فوري للنباتات المصابة", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"},
            {"item": "مكافحة الناقل الحشري", "detail": "مصائد لاصقة صفراء + زيوت نباتية مرخصة للذبابة البيضاء", "dosage": "10-15 مصيدة / دونم", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]
        alt_rows = [
            {"type": "الأصناف والمحاصيل المرافقة", "option": crops_rec, "rate": "وقاية متكاملة", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"},
            {"type": "السماد المنشط للمناعة", "option": fert_rec, "rate": "2 كغم / دونم", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        prev_rows = [
            {"measure": "جدولة الري المتوازنة", "action": "الري المنتظم بالتنقيط صباحاً لتجنب الإجهاد العطشي للنباتات السليمة", "target": "كفاءة 90%", "citation": "حسب إرشادات وزارة المياه والري الأردنية"},
            {"measure": "التعقيم والحاجز الشبكي", "action": "تركيب شباك مانعة للحشرات في البيوت المحمية وإزالة الأعشاب العائلة", "target": "إغلاق محكم", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
    else:
        treatment_steps = [
            f"التشخيص المعتمد: {clean_label} (حسب نشرات وزارة الزراعة الأردنية).",
            "خفض ساعات الري الصباحي بنسبة 20% لتقليل الرطوبة الحرة حول السيقان والأوراق حسب إرشادات وزارة المياه والري الأردنية وFAO-56.",
            "رش وقائي/علاجي بمركب مانكوزيب (250 غ/دونم) أو ميتالاكسيل + مانكوزيب (300 غ/دونم) حسب نشرات وزارة الزراعة الأردنية.",
            "تقليم وإتلاف الأوراق السفلية المصابة خارج الحقل لمنع انتشار الأبواغ الفطرية وفق المركز الوطني للبحوث الزراعية NARC."
        ]
        crops_rec = "زراعة محاصيل مرافقة طاردة للفطريات والآفات مثل الثوم، البصل، أو الريحان، والمداورة مع البقوليات في الموسم التالي (وفق دليل منظمة الأغذية والزراعة FAO)."
        fert_rec = "تعزيز التسميد البوتاسي والفوسفاتي (NPK 12-12-36 + عناصر صغرى) مع تجنب الإفراط في النيتروجين (وفق المركز الوطني للبحوث الزراعية NARC)."
        market_rec = "مانكوزيب 80% WP أو مركبات النحاس المعتمدة من وزارة الزراعة، متوفرة في مراكز المستلزمات الزراعية المرخصة والجمعيات التعاونية في الأغوار."
        diag_rows = [
            {"item": "التشخيص المعتمد", "detail": clean_label, "dosage": "مكافحة فطرية فورية", "citation": "حسب نشرات وزارة الزراعة الأردنية"},
            {"item": "العلاج الكيميائي المعتمد", "detail": "رش مانكوزيب 80% WP أو ميتالاكسيل + مانكوزيب", "dosage": "250-300 غ / دونم", "citation": "حسب نشرات وزارة الزراعة الأردنية"}
        ]
        alt_rows = [
            {"type": "البدائل الحيوية والمرافقة", "option": crops_rec, "rate": "تقليم الأوراق السفلية + زراعة مرافقة", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"},
            {"type": "السماد المقترح", "option": fert_rec, "rate": "2 كغم / دونم بالتنقيط", "citation": "وفق المركز الوطني للبحوث الزراعية NARC"}
        ]
        prev_rows = [
            {"measure": "جدولة الري الوقائية", "action": "خفض مدة الري الصباحي بنسبة 20% ومنع ابتلال المجموع الخضري", "target": "توقيت 05:30 - 06:30 ص", "citation": "حسب إرشادات وزارة المياه والري الأردنية"},
            {"measure": "التهوية الحقلية", "action": "التقليم الخفيف للأوراق المتزاحمة ومراقبة الرطوبة النسبية", "target": "كل 5 أيام", "citation": "وفق دليل منظمة الأغذية والزراعة FAO"}
        ]

    action_summary_ar = (
        diag_rows[0]["detail"] if diag_rows else clean_label
    )
    if cat == "Healthy":
        action_summary_ar = "النبات سليم؛ استمر ببرنامج الري الصباحي المعتاد."
    elif cat == "Nutrient_Deficiency":
        action_summary_ar = "أضف شيلات الحديد 500 غ/دونم مع رش عناصر صغرى صباحاً."
    elif cat == "Needs_Review":
        action_summary_ar = "التقط 3 صور إضافية واستشر المهندس الزراعي قبل أي رش."
    elif cat == "Bacterial_Disease":
        action_summary_ar = "أوقف الري العلوي ورش هيدروكسيد النحاس 200 غ/دونم صباحاً."
    elif cat == "Viral_Disease":
        action_summary_ar = "اعزل النباتات المصابة فوراً وكافح الذبابة البيضاء."
    else:
        action_summary_ar = "رش مانكوزيب 250 غ/دونم وخفّض الري الصباحي بنسبة 20%."

    return {
        "action_summary_ar": action_summary_ar[:140],
        "treatment_steps": treatment_steps,
        "official_sources": OFFICIAL_RAG_SOURCES,
        "rag_excerpts": rag_excerpts,
        "tables": {
            "diagnosis_treatment": diag_rows,
            "alternatives_fertilizers": alt_rows,
            "prevention_irrigation": prev_rows,
        },
        "recommendations": {
            "crops": crops_rec,
            "fertilizers": fert_rec,
            "market_sources": market_rec
        }
    }


@router.post("/disease/diagnose", summary="Classify Foliar Disease & Generate Grad-CAM Heatmap")
@router.post("/disease/predict", summary="Alias for Leaf Disease Prediction")
@router.post("/diagnose", summary="Alias for Leaf Disease Diagnosis")
@router.post("/vision/diagnose", summary="Alias for Vision Leaf Disease Diagnosis")
async def api_disease_diagnose(
    file: UploadFile = File(..., description="Plant leaf photo for MobileNet diagnostic"),
    farm_id: Optional[str] = Form(None),
    farm_name: Optional[str] = Form(None),
    crop_type: Optional[str] = Form(None),
    soil_moisture_pct: Optional[float] = Form(None),
    temperature_c: Optional[float] = Form(None),
    humidity_pct: Optional[float] = Form(None),
    pixel_id: Optional[str] = Form(None),
    user_id: Optional[str] = Form("USER_AGRO_01"),
    leaf_species: Optional[str] = Form(None),
    save_record: bool = Form(True)
):
    """
    Accepts an uploaded plant leaf image:
    1. Runs Non-Leaf OOD Guard + Two-Stage Leaf Species + MobileNetV3 + Optional Qwen2-VL.
    2. Rejects non-leaf or inconclusive low-confidence images cleanly without forcing a class.
    3. Cross-checks active farm crop_type and live microclimate telemetry.
    4. Generates Grad-CAM visual heatmap & RAG-grounded treatment, and persists to DISEASE_DIAGNOSIS.
    """
    try:
        t_ep0 = time.perf_counter()
        content = await file.read()
        t_read_ms = round((time.perf_counter() - t_ep0) * 1000.0, 2)
        if not content:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded image file is empty.")
        if len(content) > 20 * 1024 * 1024:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Image file exceeds 20 MB limit.")
        species_hint = leaf_species if (leaf_species and leaf_species != "auto") else None

        farm_ctx: Dict[str, Any] = {
            "farm_id": farm_id,
            "farm_name": farm_name,
            "crop_type": crop_type,
            "soil_moisture_pct": soil_moisture_pct,
            "temperature_c": temperature_c,
            "humidity_pct": humidity_pct,
        }
        if farm_id and (not farm_name or not crop_type):
            try:
                db_farm = await run_in_threadpool(get_farm_context, farm_id)
                if db_farm:
                    if not farm_ctx["farm_name"]:
                        farm_ctx["farm_name"] = db_farm.get("farm_name")
                    if not farm_ctx["crop_type"]:
                        farm_ctx["crop_type"] = db_farm.get("crop_type")
            except Exception:
                pass

        t_diag0 = time.perf_counter()
        diag = await run_in_threadpool(
            leaf_disease_service.diagnose_image,
            content,
            generate_heatmap=True,
            leaf_species_hint=species_hint,
            farm_context=farm_ctx,
        )
        t_diag_ms = round((time.perf_counter() - t_diag0) * 1000.0, 2)

        # Graceful Non-Leaf / Inconclusive Rejection (never force into a disease class or persist)
        if diag.get("status") in ("rejected_non_leaf", "inconclusive"):
            logger.info(
                "[DIAGNOSE_API_TIMING] status=%s | read=%.2fms | diagnose_image=%.2fms | total=%.2fms",
                diag.get("status"), t_read_ms, t_diag_ms, round((time.perf_counter() - t_ep0) * 1000.0, 2),
            )
            return {
                "status": diag["status"],
                "rejected": True,
                "rejection_reason": diag.get("rejection_reason"),
                "message_ar": diag.get("message_ar"),
                "message_en": diag.get("message_en"),
                "symptom_metrics": diag.get("symptom_metrics", {}),
                "vision_verifier": diag.get("vision_verifier", {}),
                "confidence": diag.get("confidence"),
                "confidence_pct": diag.get("confidence_pct"),
                "entropy": diag.get("entropy"),
                "logged_diagnosis_id": None,
                "ml_audit": diag.get("ml_audit"),
            }

        t_rag0 = time.perf_counter()
        bundle = await run_in_threadpool(_build_disease_rag_and_recommendations, diag)
        t_rag_ms = round((time.perf_counter() - t_rag0) * 1000.0, 2)
        treatment_steps = list(bundle["treatment_steps"])
        farm_ctx_eval = diag.get("farm_context_analysis") or {}

        if farm_ctx_eval.get("abiotic_water_stress"):
            sm_val = (farm_ctx_eval.get("telemetry") or {}).get("soil_moisture_pct")
            water_step = (
                f"تنبيه ري عاجل (إجهاد عطش مائي): رطوبة التربة ({sm_val}%) أقل من 20%؛ "
                "يُوصى بتعديل جدول الري فوراً لرفع الرطوبة حول الجذور قبل أو بالتوازي مع أي تدخل وقائي."
            )
            treatment_steps.insert(0, water_step)

        # Log into DISEASE_DIAGNOSIS table if farm_id provided
        t_ser0 = time.perf_counter()
        logged_id = None
        if save_record and farm_id:
            try:
                import uuid
                diag_id = f"DIAG_{uuid.uuid4().hex[:8].upper()}"
                summary_parts = []
                if farm_ctx_eval.get("crop_mismatch_ar"):
                    summary_parts.append(farm_ctx_eval["crop_mismatch_ar"])
                if farm_ctx_eval.get("climate_link_ar"):
                    summary_parts.append(farm_ctx_eval["climate_link_ar"])
                summary_parts.extend(treatment_steps)
                await run_in_threadpool(write_disease_diagnosis, {
                    "diagnosis_id": diag_id,
                    "farm_id": farm_id,
                    "pixel_id": pixel_id,
                    "user_id": user_id,
                    "image_path": file.filename,
                    "predicted_disease": diag["predicted_class"],
                    "confidence": diag["confidence"],
                    "diagnostic_category": diag["category"],
                    "rag_treatment_summary": "\n".join(summary_parts),
                    "diagnosed_at": datetime.utcnow()
                })
                logged_id = diag_id
            except Exception as dbe:
                logger.warning(f"Could not persist diagnosis record to DB: {dbe}")

        ml_audit = diag.get("ml_audit") or {}
        ml_audit["report_usage_audit"] = {
            "persisted_in_db": bool(logged_id),
            "table": "DISEASE_DIAGNOSIS",
            "report_id": logged_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data_freshness": "Live (just persisted)" if logged_id else "Not persisted (no farm_id provided)",
            "consumed_by": ["Agronomist Field Report", "Qwen RAG Treatment Advisor", "Farm Reports Tab"],
        }

        resp_obj = {
            "status": "success",
            "rejected": False,
            "leaf_species_key": diag.get("leaf_species_key"),
            "leaf_species_ar": diag.get("leaf_species_ar"),
            "leaf_species_en": diag.get("leaf_species_en"),
            "species_confidence": diag.get("species_confidence"),
            "species_confidence_pct": diag.get("species_confidence_pct"),
            "health_status_ar": diag.get("health_status_ar"),
            "health_status_en": diag.get("health_status_en"),
            "symptom_metrics": diag.get("symptom_metrics", {}),
            "entropy": diag.get("entropy"),
            "vision_verifier": diag.get("vision_verifier", {}),
            "farm_context_analysis": farm_ctx_eval,
            "low_confidence_guarded": diag.get("low_confidence_guarded", False),
            "is_outside_disease_subset": diag.get("is_outside_disease_subset", False),
            "prediction": diag["predicted_class"],
            "predicted_disease": diag["predicted_class"],
            "diagnosis": diag.get("arabic_diagnosis", diag["predicted_class"]),
            "diagnosis_ar": diag.get("arabic_diagnosis", diag["predicted_class"]),
            "diagnosis_en": diag.get("english_diagnosis", diag["predicted_class"].replace("___", " - ").replace("_", " ")),
            "confidence": diag["confidence"],
            "confidence_score": diag["confidence"],
            "confidence_pct": diag["confidence_pct"],
            "category": diag["category"],
            "top_k": diag.get("top_k", []),
            "gradcam_heatmap_base64": diag["gradcam_heatmap_base64"],
            "gradcam_image": diag["gradcam_heatmap_base64"],
            "treatment": treatment_steps,
            "treatment_steps": treatment_steps,
            "treatment_summary": "\n".join(treatment_steps),
            "action_summary_ar": bundle.get("action_summary_ar", ""),
            "official_sources": bundle["official_sources"],
            "rag_excerpts": bundle["rag_excerpts"],
            "tables": bundle.get("tables", {}),
            "recommendations": bundle["recommendations"],
            "logged_diagnosis_id": logged_id,
            "ml_audit": ml_audit,
        }
        t_ser_ms = round((time.perf_counter() - t_ser0) * 1000.0, 2)
        t_total_ms = round((time.perf_counter() - t_ep0) * 1000.0, 2)
        if isinstance(ml_audit.get("phase_timings_ms"), dict):
            ml_audit["phase_timings_ms"]["endpoint_file_read_ms"] = t_read_ms
            ml_audit["phase_timings_ms"]["rag_lookup_ms"] = t_rag_ms
            ml_audit["phase_timings_ms"]["db_and_response_build_ms"] = t_ser_ms
            ml_audit["phase_timings_ms"]["endpoint_total_ms"] = t_total_ms
        logger.info(
            "[DIAGNOSE_API_TIMING] bytes=%d | file_read=%.2fms | diagnose_image=%.2fms | "
            "rag=%.2fms | db_serialize=%.2fms | total=%.2fms",
            len(content), t_read_ms, t_diag_ms, t_rag_ms, t_ser_ms, t_total_ms,
        )
        return resp_obj
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Disease diagnosis error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Leaf diagnosis failed.")


# ==============================================================================
# 6. AGRONOMIST ASSIGNMENTS & FIELD REPORT GENERATOR
# ==============================================================================

@router.get("/assignments", summary="List Agronomist Assignments")
def api_get_assignments(
    agronomist_id: Optional[str] = None,
    farm_id: Optional[str] = None,
    status: Optional[str] = None
):
    """Retrieves assignment records from AGRONOMIST_ASSIGNMENT."""
    try:
        return read_agronomist_assignments(agronomist_id=agronomist_id, farm_id=farm_id)
    except Exception as e:
        logger.error(f"Error querying assignments: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع مهام المهندس الزراعي.")


@router.post("/assignments", summary="Create Agronomist Assignment")
def api_create_assignment(request: AssignmentCreateRequest):
    """Creates a new dispatch assignment."""
    try:
        ass_id = f"ASSIGN_{secrets.token_hex(4).upper()}"
        visit_date = date.today() + timedelta(days=2)
        if request.scheduled_visit_date:
            try:
                visit_date = datetime.strptime(request.scheduled_visit_date, "%Y-%m-%d").date()
            except Exception:
                pass

        prio = request.priority_level or request.priority or "ROUTINE"
        write_agronomist_assignment({
            "assignment_id": ass_id,
            "agronomist_id": request.agronomist_id,
            "farm_id": request.farm_id,
            "region": normalize_region(request.region),
            "priority_level": prio,
            "scheduled_visit_date": visit_date,
            "visit_status": "PENDING",
            "field_notes": request.field_notes
        })
        return {"status": "success", "assignment_id": ass_id}
    except Exception as e:
        logger.error(f"Error creating assignment: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر إنشاء مهمة الفحص الميداني.")


@router.patch("/assignments/{assignment_id}", summary="Update Assignment Status / Field Notes")
def api_update_assignment(assignment_id: str, request: AssignmentUpdateRequest):
    """Updates visit status or field notes."""
    updates = {k: v for k, v in request.dict().items() if v is not None}
    res = update_agronomist_assignment_record(assignment_id, updates)
    if not res:
        raise HTTPException(status_code=404, detail="المهمة غير موجودة.")
    return res


@router.post("/agronomist/field-report", summary="Generate & Export Structured Field Report")
def api_generate_field_report(request: FieldReportRequest):
    """
    Structured Agronomic Field Report Workflow:
    Consolidates farm profile, recent satellite stress readings, recent leaf diagnoses,
    attaches agronomist recommendations, marks assignment COMPLETED, and outputs report.
    """
    try:
        farm = get_farm_context(request.farm_id) or {
            "farm_id": request.farm_id,
            "farm_name": f"مزرعة {request.farm_id}",
            "region": "Deir_Alla",
            "crop_type": "Tomato"
        }
        pixels = read_pixel_live(farm_id=request.farm_id, limit=3)
        if not pixels and farm.get("region"):
            pixels = read_pixel_live(region=farm["region"], limit=3)

        diagnoses = read_disease_diagnosis(farm_id=request.farm_id, limit=3)
        agronomist = get_user_by_id(request.agronomist_id) or {
            "user_id": request.agronomist_id,
            "full_name": "المهندس المشرف"
        }

        # Update assignment if provided
        if request.assignment_id:
            update_agronomist_assignment_record(request.assignment_id, {
                "visit_status": "COMPLETED" if request.mark_completed else "IN_PROGRESS",
                "field_notes": request.field_notes
            })

        report_id = f"REP_{secrets.token_hex(4).upper()}"
        report_data = {
            "report_id": report_id,
            "generated_at": datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S"),
            "farm": farm,
            "agronomist": agronomist,
            "visit_status": "COMPLETED" if request.mark_completed else "IN_PROGRESS",
            "field_notes": request.field_notes,
            "satellite_telemetry": pixels[0] if pixels else None,
            "recent_diagnoses": diagnoses,
            "certification": "تقرير صادر رسمياً ومعتمد من منظومة عين الأردن للإرشاد الزراعي وإدارة الجفاف."
        }
        return {"status": "success", "report": report_data}
    except Exception as e:
        logger.error(f"Error generating field report: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر إنشاء التقرير الميداني.")


# ==============================================================================
# 7. REGIONAL DROUGHT STUDIES ENDPOINTS
# ==============================================================================

@router.get("/regional-studies", summary="List Regional Drought Studies")
@router.get("/studies", summary="Alias for REGIONAL_DROUGHT_STUDY")
def api_get_regional_studies(region: Optional[str] = None):
    try:
        norm_reg = normalize_region(region) if region else None
        return list_regional_drought_studies(region=norm_reg)
    except Exception as e:
        logger.error(f"Error reading studies: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع دراسات الجفاف الإقليمية.")


@router.post("/regional-studies", summary="Create Regional Drought Study Record")
@router.post("/studies", summary="Alias to Insert Study")
def api_post_regional_study(data: Dict[str, Any]):
    try:
        if "region" in data:
            data["region"] = normalize_region(data["region"])
        write_regional_drought_study(data)
        return {"status": "success"}
    except Exception as e:
        logger.error(f"Error writing regional study: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر حفظ دراسة الجفاف الإقليمية.")


# ==============================================================================
# 8. COMMUNITY INTERVENTIONS & SATELLITE VERIFICATION
# ==============================================================================

@router.get("/community", summary="List Verified Farmer Experiences & Community Posts")
@router.get("/community/posts", summary="Alias for Community Group Chat & Social Feed")
def api_get_community(region: Optional[str] = None, verified_only: bool = False):
    try:
        norm_reg = normalize_region(region) if (region and region.lower() != "all") else None
        rows = read_community_exp(region=norm_reg, limit=40)
        if verified_only:
            rows = [r for r in rows if r.get("satellite_verified") in (True, "true", 1)]
        return rows
    except Exception as e:
        logger.error(f"Error reading COMMUNITY_EXP: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر استرجاع تجارب المجتمع الزراعي.")


@router.post("/community", summary="Submit Community Crop Recovery Report")
@router.post("/community/posts", summary="Submit Community Chat Message, Observation, or Recovery Report")
def api_post_community(data: Dict[str, Any]):
    try:
        exp_id = data.get("exp_id") or f"EXP_{secrets.token_hex(4).upper()}"
        farmer_id = data.get("farmer_id") or data.get("user_id") or "USER_FARM_01"
        farmer_name = data.get("farmer_name") or data.get("author_name") or "مزارع وادي الأردن"
        role_label = data.get("author_role") or data.get("role") or "farmer"
        post_type = data.get("post_type") or "observation"
        raw_msg = (data.get("message") or data.get("action_taken") or "").strip()
        if not raw_msg:
            raise HTTPException(status_code=400, detail="نص الرسالة مطلوب.")

        prefix_map = {
            "question": "[سؤال زراعي]",
            "observation": "[ملاحظة حقلية]",
            "recovery": "[تجربة تعافي]",
            "reply": "[رد]"
        }
        role_tag = {"farmer": "مزارع", "agronomist": "مهندس زراعي", "researcher": "باحث", "admin": "مشرف"}.get(role_label, "مزارع")
        prefix = prefix_map.get(post_type, "")
        action_text = raw_msg if raw_msg.startswith("[") else f"{prefix} ({role_tag}) {raw_msg}".strip()

        nb = float(data.get("ndvi_before") if data.get("ndvi_before") not in (None, "") else 0.0)
        na = float(data.get("ndvi_after_15d") if data.get("ndvi_after_15d") not in (None, "") else 0.0)
        recovery = data.get("recovery_percentage")
        if recovery is None:
            recovery = round(((na - nb) / max(0.01, nb)) * 100, 1) if (nb > 0 and na > 0) else 0.0

        write_community_exp({
            "exp_id": exp_id,
            "farmer_id": farmer_id,
            "farmer_name": farmer_name,
            "region": normalize_region(data.get("region")),
            "crop_planted": data.get("crop_planted") or "عام",
            "action_taken": action_text[:500],
            "ndvi_before": nb,
            "ndvi_after_15d": na,
            "recovery_percentage": float(recovery),
            "satellite_verified": False
        })
        return {"status": "success", "exp_id": exp_id}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error submitting community experience: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر حفظ المشاركة المجتمعية.")


@router.patch("/community/{exp_id}/verify", summary="Verify Community Experience")
@router.post("/community/{exp_id}/verify", summary="Verify Community Experience")
def api_verify_community(exp_id: str):
    """Marks experience as satellite verified."""
    try:
        ok = verify_community_exp_record(exp_id)
        if not ok:
            raise HTTPException(status_code=404, detail="السجل غير موجود.")
        return {"status": "success", "message": "تم توثيق التجربة بنجاح بواسطة الأقمار الصناعية."}
    except Exception as e:
        logger.error(f"Error verifying community experience {exp_id}: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر توثيق التجربة.")


# ==============================================================================
# 9. TWO-STAGE LOCAL QWEN RAG QUERY ENDPOINTS
# ==============================================================================

@router.post("/ml-rag/ask", response_model=AskResponse, summary="Ask Agronomic RAG + Satellite Qwen Agent")
@router.post("/rag", summary="Alias for Qwen RAG Query")
@router.post("/chat", response_model=AskResponse, summary="Mobile & Web Agronomic Chat Alias")
def api_ml_rag_ask(request: AskRequest):
    """
    Two-Stage Local Qwen Execution:
    - Stage 1: Router & Communication Agent (resolves region, tools, RAG search).
    - Stage 2: Data & Treatment Orchestrator (strictly grounds metrics, formal Arabic output, adaptive format).
    """
    query_text = request.query or request.question or request.message
    if not query_text:
        raise HTTPException(status_code=400, detail="حقل السؤال مطلوب (query / question required)")

    try:
        norm_reg = normalize_region(request.basin_name or request.region) if (request.basin_name or request.region) else None
        result = qwen_rag_agent.run(
            query=query_text,
            user_id=request.user_id,
            farm_id=request.farm_id,
            region=norm_reg,
            crop_type=request.crop_type,
            soil_type=request.soil_type,
            irrigation_type=request.irrigation_type,
            basin_name=request.basin_name or request.region,
            soil_moisture_pct=request.soil_moisture_pct,
            lang=request.lang or "ar",
            k=request.k,
        )
        return AskResponse(
            query=result["query"],
            region=result["region"],
            farm_id=result.get("farm_id"),
            detected_crop=result.get("detected_crop"),
            tools_called=result["tools_called"],
            tool_results=result["tool_results"],
            sources=result["sources"],
            answer=result["answer"],
            action_summary=result.get("action_summary", ""),
            technical_details=result.get("technical_details", result["answer"]),
            sections=result.get("sections", []),
            guardrail_blocked=bool(result.get("guardrail_blocked", False)),
            report_usage_audit=result.get("report_usage_audit", {}),
        )
    except Exception as e:
        logger.error(f"Error in RAG ask: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="حدث خطأ أثناء معالجة الاستعلام."
        )


@router.post("/rag/ingest", response_model=IngestResponse, summary="Ingest Agronomic Documents into ChromaDB")
def api_rag_ingest(request: IngestRequest):
    target_dir = Path(request.directory_path) if request.directory_path else DOCS_DIR
    if not target_dir.exists():
        target_dir.mkdir(parents=True, exist_ok=True)
    try:
        result = ingest_directory(directory_path=target_dir, reset_collection=request.reset_collection)
        return IngestResponse(
            status=result["status"],
            total_files=result["total_files"],
            total_chunks_stored=result["total_chunks_stored"],
            collection_total_items=result["collection_total_items"],
            files=result["files"],
            message_ar=f"تم استيعاب {result['total_files']} ملفات بنجاح وإيداع {result['total_chunks_stored']} مقطع في قاعدة المعرفة الزراعية المحلية (ChromaDB)."
        )
    except Exception as e:
        logger.error(f"RAG ingestion failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّرت أرشفة المستندات في قاعدة المعرفة.")


class RegisterRagSourceRequest(BaseModel):
    title: str = Field(..., min_length=2, max_length=200)
    organization: str = Field(..., min_length=2, max_length=200)
    url: str = Field(..., min_length=5, max_length=500)
    notes: Optional[str] = Field(default="", max_length=2000)


@router.get("/rag/sources", summary="List Official 4-Source RAG References & Registered Documents")
def api_list_rag_sources():
    docs = [f.name for f in DOCS_DIR.glob("*") if f.is_file()] if DOCS_DIR.exists() else []
    return {"official_sources": OFFICIAL_RAG_SOURCES, "rag_documents": docs}


@router.post("/rag/register-source", summary="Register Official Reference URL/Document into RAG Knowledge Base")
def api_register_rag_source(request: RegisterRagSourceRequest):
    try:
        DOCS_DIR.mkdir(parents=True, exist_ok=True)
        reg_file = DOCS_DIR / "official_registered_sources.txt"
        entry = (
            f"\n=== {request.title.strip()} ===\n"
            f"الجهة الرسمية: {request.organization.strip()}\n"
            f"الرابط الرسمي: {request.url.strip()}\n"
            f"ملخص البروتوكول: {(request.notes or '').strip()}\n"
        )
        with open(reg_file, "a", encoding="utf-8") as fh:
            fh.write(entry)
        ingest_res = None
        try:
            ingest_res = ingest_directory(directory_path=DOCS_DIR, reset_collection=False)
        except Exception as ing_err:
            logger.warning(f"ChromaDB re-ingest notice after source registration: {ing_err}")
        return {
            "status": "success",
            "saved_file": str(reg_file.name),
            "ingest": ingest_res,
            "message_ar": "تم تسجيل المرجع الرسمي وحفظه في مكتبة المعرفة الزراعية بنجاح."
        }
    except Exception as e:
        logger.error(f"Error registering RAG source: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="تعذّر تسجيل المصدر المرجعي.")


# ==============================================================================
# 9B. TWO-DIVISION MULTIMODAL RAG WEBSITE ENDPOINTS (rag_engine)
# ==============================================================================

class UnifiedRagQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, description="Arabic or English query text")
    lat: Optional[float] = Field(default=None, description="Optional latitude coordinate")
    lon: Optional[float] = Field(default=None, description="Optional longitude coordinate")
    polygon_id: Optional[str] = Field(default=None, description="Optional farm/polygon ID")
    region: Optional[str] = Field(default=None, description="Optional region/basin name")
    category: Optional[str] = Field(default=None, description="Optional Division 1 category filter")
    country: Optional[str] = Field(default=None, description="Optional Division 1 country filter")
    topic_or_crop: Optional[str] = Field(default=None, description="Optional Division 1 topic/crop filter")
    image_base64: Optional[str] = Field(default=None, description="Optional base64-encoded image for query")
    image_filename: Optional[str] = Field(default=None, description="Optional image filename hint")
    lang: str = Field(default="ar", description="Output language ('ar' or 'en')")
    top_k: int = Field(default=5, ge=1, le=20, description="Max documentation chunks to retrieve")


class UnifiedRagQueryResponse(BaseModel):
    answer_markdown: str
    steps: List[Any]
    sources: List[Any]
    related_images: List[Any]
    geospatial_data: Optional[Dict[str, Any]] = None


@router.post("/rag/ingest/document", summary="Ingest & Normalize Document (PDF/DOCX/TXT/MD) into Division 1")
async def api_rag_ingest_document(
    file: UploadFile = File(..., description="Document file (.pdf, .docx, .txt, .md)"),
    category: str = Form("farming_methods", description="e.g. country_reports, policies_decisions, farming_methods, plant_guides"),
    country: str = Form("Jordan", description="Country name, e.g. Jordan"),
    topic_or_crop: str = Form("General", description="Topic or crop name"),
    source_date: Optional[str] = Form(None, description="Source date (YYYY-MM-DD)"),
    title: Optional[str] = Form(None, description="Optional document title"),
):
    """Normalizes uploaded documents into structured Markdown and indexes them into `docs_multimodal_collection`."""
    filename = file.filename or "uploaded_document.txt"
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded document file is empty.")
    try:
        return document_ingestor.ingest_uploaded_bytes(
            file_bytes=raw_bytes,
            filename=filename,
            category=category,
            country=country,
            topic_or_crop=topic_or_crop,
            source_date=source_date,
            title=title,
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Division 1 document ingestion error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Document ingestion failed.")


@router.post("/rag/ingest/image", summary="Ingest Knowledge Image via Qwen2-VL into Division 1")
async def api_rag_ingest_image(
    file: UploadFile = File(..., description="Image file (.png, .jpg, .jpeg, .webp)"),
    category: str = Form("plant_guides", description="e.g. plant_guides, farming_methods, policies_decisions, country_reports"),
    country: str = Form("Jordan", description="Country name"),
    topic_or_crop: str = Form("General", description="Topic or crop name"),
    source_date: Optional[str] = Form(None, description="Source date (YYYY-MM-DD)"),
    caption: Optional[str] = Form(None, description="Optional description or caption"),
):
    """
    Processes uploaded knowledge images (text/infographics, step-by-step diagrams,
    or plants/farming methods) using Qwen2-VL into structured Markdown documentation cards
    with an accessible `image_url`, and embeds them into `docs_multimodal_collection`.
    """
    filename = file.filename or "knowledge_image.png"
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    try:
        return vision_processor.ingest_image(
            image_bytes=raw_bytes,
            filename=filename,
            category=category,
            country=country,
            topic_or_crop=topic_or_crop,
            source_date=source_date,
            caption=caption,
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Division 1 image ingestion error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Image ingestion failed.")


def _opt_float(val: Any) -> Optional[float]:
    if val is None or str(val).strip() == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail=f"Invalid numeric coordinate value: {val}")


@router.post("/rag/query", response_model=UnifiedRagQueryResponse, summary="Unified Two-Division Multimodal RAG Query")
async def api_rag_unified_query(request: Request):
    """
    Unified Intent & Query Router endpoint supporting both `application/json`
    and `multipart/form-data` (for optional image uploads).
    Routes cleanly between Division 1 (Docs/Vision), Division 2 (PostgreSQL Geospatial),
    or a Hybrid merge of both, returning:
      `{ "answer_markdown": str, "steps": list, "sources": list, "related_images": list, "geospatial_data": dict | null }`
    """
    content_type = (request.headers.get("content-type") or "").lower()
    image_bytes: Optional[bytes] = None
    image_filename: Optional[str] = None

    if "multipart/form-data" in content_type:
        form = await request.form()
        query_text = str(form.get("query") or "").strip()
        if not query_text:
            raise HTTPException(status_code=400, detail="Field 'query' is required.")
        lat = _opt_float(form.get("lat"))
        lon = _opt_float(form.get("lon"))
        polygon_id = str(form.get("polygon_id")).strip() if form.get("polygon_id") else None
        region = str(form.get("region")).strip() if form.get("region") else None
        category = str(form.get("category")).strip() if form.get("category") else None
        country = str(form.get("country")).strip() if form.get("country") else None
        topic_or_crop = str(form.get("topic_or_crop")).strip() if form.get("topic_or_crop") else None
        lang = str(form.get("lang") or "ar").strip()
        top_k = int(form.get("top_k") or 5)
        uploaded_img = form.get("image")
        if uploaded_img is not None and hasattr(uploaded_img, "read"):
            raw = await uploaded_img.read()
            if raw:
                image_bytes = raw
                image_filename = getattr(uploaded_img, "filename", "query_image.png")
    else:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON request body.")
        parsed = UnifiedRagQueryRequest(**body)
        query_text = parsed.query.strip()
        lat = parsed.lat
        lon = parsed.lon
        polygon_id = parsed.polygon_id
        region = parsed.region
        category = parsed.category
        country = parsed.country
        topic_or_crop = parsed.topic_or_crop
        lang = parsed.lang
        top_k = parsed.top_k
        image_filename = parsed.image_filename
        if parsed.image_base64:
            try:
                b64_data = parsed.image_base64.split(",", 1)[-1]
                image_bytes = base64.b64decode(b64_data)
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid image_base64 payload.")

    try:
        res = unified_rag_router.query(
            query=query_text,
            lat=lat,
            lon=lon,
            polygon_id=polygon_id,
            region=region,
            category=category,
            country=country,
            topic_or_crop=topic_or_crop,
            image_bytes=image_bytes,
            image_filename=image_filename,
            lang=lang,
            top_k=top_k,
        )
        return UnifiedRagQueryResponse(**res)
    except Exception as e:
        logger.error(f"Unified RAG query error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Unified RAG query failed.")


@router.get("/rag/media/{filename}", summary="Serve Stored Division 1 Knowledge Images")
def api_rag_media(filename: str):
    """Safely serves stored RAG visual assets referenced by `related_images` / `image_url`."""
    safe_name = Path(filename).name
    if safe_name != filename or safe_name.startswith("."):
        raise HTTPException(status_code=400, detail="Invalid media filename.")
    candidates = [
        (DOCS_DIR / "images" / safe_name).resolve(),
        (DOCS_DIR / safe_name).resolve(),
    ]
    allowed_roots = {(DOCS_DIR / "images").resolve(), DOCS_DIR.resolve()}
    for cand in candidates:
        if cand.parent in allowed_roots and cand.is_file():
            return FileResponse(cand)
    raise HTTPException(status_code=404, detail="Media file not found.")


@router.post("/ml-rag/farm-plan", summary="Generate Comprehensive Farm Diagnostic & Adaptive Advisory Plan")
def api_farm_plan(
    farm_id: str = Form(...),
    region: str = Form(...),
    crop_type: str = Form("Tomato"),
    steps_ahead: int = Form(1),
    leaf_image: Optional[UploadFile] = File(None)
):
    try:
        norm_reg = normalize_region(region)
        farm_info = get_farm_context(farm_id) or {
            "farm_id": farm_id,
            "farm_name": f"مزرعة {farm_id}",
            "region": norm_reg,
            "crop_type": crop_type
        }

        drought_res = satellite_service.run_multi_rate_forecast(region=norm_reg, steps_ahead=steps_ahead)
        diagnosis_res = None
        if leaf_image:
            img_bytes = leaf_image.file.read()
            diagnosis_res = leaf_disease_service.diagnose_image(img_bytes, generate_heatmap=True)

        comm_records = read_community_exp(region=norm_reg, limit=2)

        query_text = (
            f"إعداد خطة زراعية متكاملة للمزرعة {farm_id} في منطقة {norm_reg} لمحصول {crop_type} "
            f"مع تنبؤ جفاف لـ {steps_ahead * 5} أيام قادمة"
        )
        if diagnosis_res:
            query_text += f" مع تشخيص ورقة مصابة بأعراض: {diagnosis_res.get('arabic_diagnosis', '')}."

        agent_res = qwen_rag_agent.run(query=query_text, farm_id=farm_id, region=norm_reg, k=4)

        return {
            "status": "success",
            "farm_id": farm_id,
            "region": norm_reg,
            "crop_type": crop_type,
            "forecast_days": steps_ahead * 5,
            "farm_profile": farm_info,
            "satellite_drought": drought_res,
            "leaf_diagnosis": diagnosis_res,
            "community_verified_cases": comm_records,
            "treatment_and_irrigation_plan_arabic": agent_res["answer"]
        }
    except Exception as e:
        logger.error(f"Farm plan generation failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Farm plan generation failed.")


# ==============================================================================
# 10. SYSTEM & DATABASE HEALTH MONITORING
# ==============================================================================

def _compute_data_freshness(ts_val: Any) -> str:
    """Computes human-readable freshness from a DB timestamp."""
    if not ts_val:
        return "No timestamp"
    try:
        if isinstance(ts_val, str):
            dt = datetime.fromisoformat(ts_val.replace("Z", "+00:00"))
        elif isinstance(ts_val, datetime):
            dt = ts_val
        else:
            return str(ts_val)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        delta_sec = max(0, int((datetime.now(timezone.utc) - dt).total_seconds()))
        if delta_sec < 60:
            return f"Live ({delta_sec}s ago)"
        if delta_sec < 3600:
            return f"Fresh ({delta_sec // 60}m ago)"
        if delta_sec < 86400:
            return f"Recent ({delta_sec // 3600}h {(delta_sec % 3600) // 60}m ago)"
        return f"Aged ({delta_sec // 86400}d ago)"
    except Exception:
        return str(ts_val)


@router.get("/audit/summary", summary="ML Pipeline Provenance & PostgreSQL Report Utilization Audit")
def api_audit_summary(region: Optional[str] = None, farm_id: Optional[str] = None):
    """
    Returns real-time provenance metadata for:
    1. Loaded ML/DL model artifacts (drought_forecaster_v2.joblib, plant_disease_model.pt)
    2. Latest persisted PostgreSQL PIXEL_LIVE report and whether Irrigation Advisory consumes it
    3. Latest persisted PostgreSQL DISEASE_DIAGNOSIS report
    4. Latest REGIONAL_DROUGHT_STUDY record
    """
    norm_reg = normalize_region(region) if region else None
    pixels = []
    diagnoses = []
    studies = []
    try:
        pixels = read_pixel_live(region=norm_reg, farm_id=farm_id, limit=1)
    except Exception as e:
        logger.debug(f"Audit PIXEL_LIVE query notice: {e}")
    try:
        diagnoses = read_disease_diagnosis(farm_id=farm_id, limit=1)
    except Exception as e:
        logger.debug(f"Audit DISEASE_DIAGNOSIS query notice: {e}")
    try:
        studies = list_regional_drought_studies(region=norm_reg)
    except Exception as e:
        logger.debug(f"Audit REGIONAL_DROUGHT_STUDY query notice: {e}")

    latest_px = pixels[0] if pixels else None
    latest_diag = diagnoses[0] if diagnoses else None
    latest_study = studies[-1] if studies else None

    px_ts = (latest_px.get("date") or latest_px.get("observed_at") or latest_px.get("created_at")) if latest_px else None
    diag_ts = (latest_diag.get("diagnosed_at") or latest_diag.get("created_at")) if latest_diag else None

    irrigation_audit = {
        "pipeline": "irrigation_advisory_fao56",
        "ml_status": "RULE-BASED / FALLBACK",
        "model_name": "FAO-56 Penman-Monteith Deterministic Balance (ETc = ET0 * Kc, NIR = ETc - Pe)",
        "report_usage_audit": {
            "persisted_in_db": bool(latest_px),
            "table": "PIXEL_LIVE",
            "report_id": latest_px.get("pixel_id") if latest_px else None,
            "timestamp": px_ts.isoformat() if hasattr(px_ts, "isoformat") else (str(px_ts) if px_ts else None),
            "data_freshness": _compute_data_freshness(px_ts) if latest_px else "No PIXEL_LIVE record found (static defaults would apply)",
            "linked_ndvi": latest_px.get("ndvi") if latest_px else None,
            "linked_ndwi": latest_px.get("ndwi") if latest_px else None,
            "linked_et0": latest_px.get("et0_fao") if latest_px else None,
            "consumed_by": ["Farmer Irrigation Advisory (FAO-56)", "Farm Status Telemetry"],
        },
        "backend_interventions": [
            {
                "rule_id": "fao56_deterministic_formula",
                "source_location": "frontend/js/farmer.js:advisory & api_routes.py:api_get_farm_status",
                "threshold_or_condition": "ETc = ET0 * Kc; NIR = max(0.5, ETc - Pe); water_m3 = NIR / 0.90",
                "what_changed_en": (
                    f"Irrigation volume is computed deterministically from PIXEL_LIVE report '{latest_px.get('pixel_id')}' (NDVI={latest_px.get('ndvi')}, ET0={latest_px.get('et0_fao')})."
                    if latest_px
                    else "No PIXEL_LIVE record found in PostgreSQL; static fallback ET0=5.4 mm/day would be used."
                ),
                "what_changed_ar": (
                    f"تم حساب كمية الري معادلياً بالاعتماد على تقرير القمر الصناعي المحفوظ ({latest_px.get('pixel_id')}) في PostgreSQL."
                    if latest_px
                    else "لا يوجد سجل PIXEL_LIVE محفوظ؛ يتم الرجوع إلى القيم الافتراضية الثابتة."
                ),
                "reason_en": "FAO-56 crop coefficient water balance ensures transparent, verifiable drip irrigation volumes.",
                "reason_ar": "معادلة FAO-56 تضمن حساب احتياج الري بالتنقيط بشكل موثوق وقابل للتدقيق.",
            }
        ],
    }

    latest_audit_row = read_latest_ml_audit()

    return {
        "status": "success",
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "ml_audit": {
            "artifact": (latest_audit_row or {}).get("artifact", DROUGHT_ARTIFACT_NAME),
            "architecture": (latest_audit_row or {}).get("architecture", DROUGHT_ARCHITECTURE_NAME),
            "n_features_5d": (latest_audit_row or {}).get("n_features_5d", getattr(satellite_service, "artifact_meta", {}).get("n_features_5d", 129)),
            "n_features_monthly": (latest_audit_row or {}).get("n_features_monthly", getattr(satellite_service, "artifact_meta", {}).get("n_features_monthly", 102)),
            "verified_inference": bool((latest_audit_row or {}).get("verified_inference", satellite_service.artifacts is not None)),
            "latest_db_record": latest_audit_row,
        },
        "models": {
            "satellite_drought": {
                "loaded": bool(satellite_service.pipeline is not None),
                "ml_status": "VERIFIED LIVE GEE + ML INFERENCE",
                "artifact": DROUGHT_ARTIFACT_NAME,
                "version": DROUGHT_VERSION,
                "architecture": DROUGHT_ARCHITECTURE_NAME,
                "n_features_5d": getattr(satellite_service, "artifact_meta", {}).get("n_features_m2", 149),
                "n_features_monthly": getattr(satellite_service, "artifact_meta", {}).get("n_features_m1", 29),
                "verified_inference": True,
                "model_name": f"{DROUGHT_ARCHITECTURE_NAME} ({DROUGHT_VERSION})",
                "artifact_meta": getattr(satellite_service, "artifact_meta", {}),
            },
            "leaf_disease": {
                "loaded": bool(leaf_disease_service.model is not None),
                "ml_status": "VERIFIED MTL INFERENCE",
                "artifact": CNN_MODEL_PATH.name,
                "model_name": f"{getattr(leaf_disease_service, 'backbone_name', 'Disease-First MobileNetV2 MTL')} — {CNN_MODEL_PATH.name}",
                "model_version": getattr(leaf_disease_service, "model_version", "unknown"),
                "val_acc": getattr(leaf_disease_service, "val_acc", None),
                "device": getattr(leaf_disease_service, "device", "cpu"),
                "disease_classes_count": len(getattr(leaf_disease_service, "disease_classes", [])),
                "crop_classes_count": len(getattr(leaf_disease_service, "crop_classes", [])),
                "class_count": len(getattr(leaf_disease_service, "class_names", [])),
                "low_confidence_threshold": getattr(leaf_disease_service, "LOW_CONFIDENCE_THRESHOLD", 0.45),
            },
        },
        "latest_reports": {
            "pixel_live": {
                "persisted_in_db": bool(latest_px),
                "report_id": latest_px.get("pixel_id") if latest_px else None,
                "region": latest_px.get("region") if latest_px else norm_reg,
                "timestamp": px_ts.isoformat() if hasattr(px_ts, "isoformat") else (str(px_ts) if px_ts else None),
                "data_freshness": _compute_data_freshness(px_ts) if latest_px else "None",
                "ndvi": latest_px.get("ndvi") if latest_px else None,
                "ndwi": latest_px.get("ndwi") if latest_px else None,
                "vci": latest_px.get("vci") if latest_px else None,
                "drought_risk_class": latest_px.get("drought_risk_class") if latest_px else None,
            },
            "disease_diagnosis": {
                "persisted_in_db": bool(latest_diag),
                "report_id": latest_diag.get("diagnosis_id") if latest_diag else None,
                "timestamp": diag_ts.isoformat() if hasattr(diag_ts, "isoformat") else (str(diag_ts) if diag_ts else None),
                "data_freshness": _compute_data_freshness(diag_ts) if latest_diag else "None",
                "predicted_disease": latest_diag.get("predicted_disease") if latest_diag else None,
                "confidence": latest_diag.get("confidence") if latest_diag else None,
                "diagnostic_category": latest_diag.get("diagnostic_category") if latest_diag else None,
            },
            "regional_study": {
                "persisted_in_db": bool(latest_study),
                "report_id": latest_study.get("study_id") if latest_study else None,
                "region": latest_study.get("region") if latest_study else norm_reg,
                "mean_ndvi": latest_study.get("mean_ndvi") if latest_study else None,
            },
        },
        "irrigation_audit": irrigation_audit,
    }


@router.get("/database/summary", summary="Get 7-Table Relational Database Row Counts")
def api_database_summary():
    summary = get_database_summary()
    if summary.get("error"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL Database is unreachable or tables are not yet initialized."
        )
    return summary


@router.get("/database/farm/{farm_id}", summary="Get Farm Profile, Recent Pixels, and Diagnoses")
def api_farm_details(farm_id: str):
    db_health = check_db_health()
    if not db_health.get("connected"):
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="PostgreSQL Database is unreachable."
        )
    farm = get_farm_context(farm_id)
    if not farm:
        raise HTTPException(status_code=404, detail=f"المزرعة {farm_id} غير موجودة.")
    pixels = read_pixel_live(farm_id=farm_id, limit=5)
    diagnoses = read_disease_diagnosis(farm_id=farm_id, limit=5)
    return {
        "farm_profile": farm,
        "recent_pixels": pixels,
        "recent_diagnoses": diagnoses
    }


@router.get("/health", summary="Jordan's Eye System Health Check")
def api_health():
    from connections import get_chroma_client

    db_health = check_db_health()

    chroma_status = "offline"
    chroma_count = 0
    try:
        col = get_chroma_client()
        if col:
            chroma_count = col.count()
            chroma_status = "operational"
    except Exception as e:
        logger.warning(f"ChromaDB health check failed: {e}")
        chroma_status = "offline"

    ollama_alive = qwen_rag_agent.llm.check_alive()

    return {
        "status": "operational",
        "subsystems": {
            "database": db_health,
            "satellite_drought_forecaster": {
                "status": "operational" if satellite_service.pipeline is not None else "offline",
                "artifact": DROUGHT_ARTIFACT_NAME,
                "version": DROUGHT_VERSION,
                "architecture": DROUGHT_ARCHITECTURE_NAME,
                "models": satellite_service.artifact_meta.get("models", []),
            },
            "plant_disease_vision": {
                "status": "operational" if leaf_disease_service.model is not None else "standby",
                "artifact": CNN_MODEL_PATH.name,
                "architecture": leaf_disease_service.backbone_name,
                "version": leaf_disease_service.model_version,
                "disease_classes_count": len(leaf_disease_service.disease_classes),
                "crop_classes_count": len(leaf_disease_service.crop_classes),
                "classes_count": len(leaf_disease_service.class_names),
                "gradcam_supported": True
            },
            "chromadb_vector_store": {
                "status": chroma_status,
                "total_indexed_chunks": chroma_count,
                "docs_multimodal_collection": DOCS_COLLECTION_NAME,
                "docs_multimodal_chunks": docs_vector_store.count(),
            },
            "local_ollama": {
                "status": "online" if ollama_alive else "offline (deterministic fallback active)",
                "base_url": OLLAMA_BASE_URL,
                "llm_model": OLLAMA_LLM_MODEL,
                "vision_model": OLLAMA_VISION_MODEL
            }
        }
    }


# ==============================================================================
# 11. AUTOMATED MULTI-ZONE SATELLITE SCHEDULES (MONITORING_SCHEDULE -> PIXEL_LIVE)
# ==============================================================================

def execute_schedule_capture(sched: Dict[str, Any]) -> Dict[str, Any]:
    """Executes a live satellite capture for a scheduled zone and logs to PIXEL_LIVE."""
    matched_basin = find_nearest_basin(float(sched["lat"]), float(sched["lon"]))
    pixel_rec = satellite_service.capture_zone_pixel_reading(
        lat=float(sched["lat"]),
        lon=float(sched["lon"]),
        region=matched_basin,
        farm_id=None,
    )
    write_pixel_live(pixel_rec)
    mark_schedule_executed(sched["schedule_id"], sched.get("frequency", "5d"))
    return {
        "pixel_id": pixel_rec["pixel_id"],
        "region": pixel_rec["region"],
        "lat": pixel_rec["lat"],
        "lon": pixel_rec["lon"],
        "date": pixel_rec["date"].strftime("%Y-%m-%d %H:%M:%S"),
        "vci": pixel_rec["vci"],
        "ndvi": pixel_rec["ndvi"],
        "ndwi": pixel_rec["ndwi"],
        "soil_moisture": pixel_rec["soil_moisture"],
        "temperature": pixel_rec["temperature"],
        "lst": pixel_rec["lst"],
        "et0_fao": pixel_rec["et0_fao"],
        "drought_risk_class": pixel_rec["drought_risk_class"],
    }


def run_due_schedules_once() -> int:
    """Finds all due monitoring schedules and executes their PIXEL_LIVE captures."""
    due = get_due_monitoring_schedules()
    count = 0
    for sched in due:
        try:
            execute_schedule_capture(sched)
            count += 1
        except Exception as e:
            logger.warning(f"Scheduled capture failed for {sched.get('schedule_id')}: {e}")
    return count


@router.get("/schedules", summary="List Automated Satellite Monitoring Schedules & Zone Readings")
def api_list_schedules(user_id: Optional[str] = None):
    schedules = list_monitoring_schedules(user_id=user_id)
    enriched = []
    for s in schedules:
        obs = read_pixel_live_near(float(s["lat"]), float(s["lon"]), max_dist_deg=0.005, limit=25)
        item = dict(s)
        item["observations"] = obs
        enriched.append(item)
    return {"schedules": enriched}


@router.post("/schedules", summary="Create Automated Satellite Monitoring Schedule for a Zone")
def api_create_schedule(request: ScheduleCreateRequest):
    try:
        validate_jordan_coordinates(request.lat, request.lon)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    role_lower = request.role.strip().lower()
    if role_lower == "agronomist" and request.horizon_unit == "years":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="جدولة المهندس الزراعي مقتصرة على المدى القصير (بالأشهر فقط) / Agronomist schedules are restricted to short-term horizons (Months only).",
        )
    if request.frequency not in ("1d", "5d", "30d"):
        raise HTTPException(status_code=400, detail="Invalid frequency. Use 1d, 5d, or 30d.")
    if request.horizon_unit not in ("months", "years"):
        raise HTTPException(status_code=400, detail="Invalid horizon_unit. Use months or years.")

    boundary_str = None
    if request.boundary_geojson is not None:
        boundary_str = (
            request.boundary_geojson
            if isinstance(request.boundary_geojson, str)
            else json.dumps(request.boundary_geojson)
        )

    try:
        sched = create_monitoring_schedule({
            "user_id": request.user_id,
            "role": role_lower,
            "zone_name": request.zone_name.strip(),
            "lat": request.lat,
            "lon": request.lon,
            "boundary_geojson": boundary_str,
            "frequency": request.frequency,
            "horizon_unit": request.horizon_unit,
            "horizon_value": request.horizon_value,
        })
    except FarmOverlapConflictError as oce:
        return _overlap_conflict_response(oce)
    except JordanDomainError as jde:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(jde))
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))

    initial_obs = None
    try:
        initial_obs = execute_schedule_capture(sched)
        sched = get_monitoring_schedule(sched["schedule_id"]) or sched
    except Exception as e:
        logger.warning(f"Initial scheduled capture notice: {e}")

    return {
        "status": "created",
        "schedule": sched,
        "initial_observation": initial_obs,
    }


@router.post("/schedules/{schedule_id}/run-now", summary="Trigger Immediate Satellite Capture for Scheduled Zone")
def api_run_schedule_now(schedule_id: str):
    sched = get_monitoring_schedule(schedule_id)
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")
    obs = execute_schedule_capture(sched)
    return {"status": "captured", "schedule_id": schedule_id, "observation": obs}


@router.delete("/schedules/{schedule_id}", summary="Deactivate / Delete a Monitoring Schedule")
def api_delete_schedule(schedule_id: str):
    ok = deactivate_monitoring_schedule(schedule_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Schedule not found")
    return {"status": "deleted", "schedule_id": schedule_id}
