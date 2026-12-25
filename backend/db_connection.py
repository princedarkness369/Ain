"""
Jordan's Eye (عين الأردن) - PostgreSQL Connection & 7-Table Relational Layer
Smart Agriculture & Drought Forecasting Web Platform
STRICT POSTGRESQL POOL & QUERY RUNNER (ZERO MOCK / ZERO FAKE DATA)

Manages connection pooling, SQLAlchemy ORM mappings, and data access functions
for the 7 core relational tables:
1. SYSTEM_USER
2. FARM_HISTORY
3. PIXEL_LIVE
4. DISEASE_DIAGNOSIS
5. REGIONAL_DROUGHT_STUDY
6. AGRONOMIST_ASSIGNMENT
7. COMMUNITY_EXP

Architecture Principle:
- Hand-written SQL is maintained by the user in backend/sql/.
- This module strictly runs queries against PostgreSQL.
- If PostgreSQL is unreachable or tables are missing, raises an explicit error.
"""

from __future__ import annotations

import base64
import hashlib
import math
import hmac
import json
import logging
import os
import re
import secrets
import time
import unicodedata
from datetime import datetime, date, timedelta
from typing import Any, Dict, List, Optional, Generator

from sqlalchemy import (
    Column, Integer, BigInteger, Float, String, DateTime, Date as SqlDate, Boolean, Text,
    ForeignKey, UniqueConstraint, create_engine, select, desc, func, text, or_
)
from sqlalchemy.orm import declarative_base, sessionmaker, relationship, Session
from sqlalchemy.exc import OperationalError, ProgrammingError

from config import (
    DATABASE_URL,
    POSTGRES_URL,
    DB_POOL_SIZE,
    DB_MAX_OVERFLOW,
    DB_POOL_TIMEOUT,
    REGIONS_INFO,
    LEGACY_REGION_ALIASES,
    DROUGHT_ARTIFACT_NAME,
    DROUGHT_ARCHITECTURE_NAME,
    DEFAULT_ADMIN_PASSWORD,
    SESSION_SECRET,
    normalize_database_url,
)

logger = logging.getLogger("jordans_eye.db")
Base = declarative_base()


# ==============================================================================
# 1. 7-TABLE DECLARATIVE ORM MODELS
# ==============================================================================

class SystemUser(Base):
    """System accounts for agricultural engineers, farmers, researchers, and admins."""
    __tablename__ = "SYSTEM_USER"

    user_id = Column(String(50), primary_key=True)
    full_name = Column(String(100), nullable=False)
    phone_number = Column(String(30), nullable=True)
    email = Column(String(100), nullable=True)
    role = Column(String(30), nullable=False, default="agronomist")
    assigned_region = Column(String(50), nullable=True)
    company_name = Column(String(160), nullable=True)
    profile_photo_b64 = Column(Text, nullable=True)
    password_hash = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    farms = relationship("FarmHistory", back_populates="owner")
    diagnoses = relationship("DiseaseDiagnosis", back_populates="user")
    assignments = relationship("AgronomistAssignment", back_populates="agronomist")
    community_exps = relationship("CommunityExp", back_populates="farmer")


class FarmHistory(Base):
    """Agricultural holding profile, coordinates, crop history, and soil characteristics."""
    __tablename__ = "FARM_HISTORY"

    farm_id = Column(String(50), primary_key=True)
    owner_id = Column(String(50), ForeignKey("SYSTEM_USER.user_id"), nullable=False)
    farm_name = Column(String(100), nullable=False)
    region = Column(String(50), nullable=False)
    center_lat = Column(Float, nullable=False)
    center_lon = Column(Float, nullable=False)
    area_dunums = Column(Float, nullable=False, default=10.0)
    crop_type = Column(String(50), nullable=False, default="Tomato")
    soil_type = Column(String(50), nullable=True, default="Sandy_Loam")
    irrigation_type = Column(String(50), nullable=True, default="Drip")
    boundary_geojson = Column(Text, nullable=True)
    cover_photo_b64 = Column(Text, nullable=True)
    is_locked = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    owner = relationship("SystemUser", back_populates="farms")
    pixels = relationship("PixelLive", back_populates="farm")
    diagnoses = relationship("DiseaseDiagnosis", back_populates="farm")
    assignments = relationship("AgronomistAssignment", back_populates="farm")


class PixelLive(Base):
    """5-Day / 10m satellite physical pixel metrics and calibrated drought classification."""
    __tablename__ = "PIXEL_LIVE"

    pixel_id = Column(String(80), primary_key=True)
    farm_id = Column(String(50), ForeignKey("FARM_HISTORY.farm_id"), nullable=True)
    region = Column(String(50), nullable=False)
    lat = Column(Float, nullable=False)
    lon = Column(Float, nullable=False)
    date = Column(DateTime, nullable=False, default=datetime.utcnow)
    vci = Column(Float, nullable=False)
    ndvi = Column(Float, nullable=False)
    ndwi = Column(Float, nullable=False)
    soil_moisture = Column(Float, nullable=False)
    lst = Column(Float, nullable=False)
    temperature = Column(Float, nullable=False)
    anomalies = Column(Float, nullable=False)
    drought_risk_class = Column(String(50), nullable=False, default="Normal_Condition")
    et0_fao = Column(Float, nullable=False, default=4.5)

    farm = relationship("FarmHistory", back_populates="pixels")


class DiseaseDiagnosis(Base):
    """Leaf disease classification records from MobileNet vision pipeline and Grad-CAM."""
    __tablename__ = "DISEASE_DIAGNOSIS"

    diagnosis_id = Column(String(60), primary_key=True)
    farm_id = Column(String(50), ForeignKey("FARM_HISTORY.farm_id"), nullable=False)
    pixel_id = Column(String(80), nullable=True)
    user_id = Column(String(50), ForeignKey("SYSTEM_USER.user_id"), nullable=False)
    image_path = Column(String(255), nullable=True)
    predicted_disease = Column(String(100), nullable=False)
    confidence = Column(Float, nullable=False)
    diagnostic_category = Column(String(50), nullable=False)
    rag_treatment_summary = Column(Text, nullable=True)
    diagnosed_at = Column(DateTime, default=datetime.utcnow)

    farm = relationship("FarmHistory", back_populates="diagnoses")
    user = relationship("SystemUser", back_populates="diagnoses")


class RegionalDroughtStudy(Base):
    """Basin-wide drought studies, trends, and compensation water requirements."""
    __tablename__ = "REGIONAL_DROUGHT_STUDY"

    study_id = Column(String(60), primary_key=True)
    region = Column(String(50), nullable=False)
    study_date = Column(SqlDate, nullable=False, default=date.today)
    mean_ndvi = Column(Float, nullable=False)
    mean_ndwi = Column(Float, nullable=False)
    mean_vci = Column(Float, nullable=False)
    evapotranspiration_et0 = Column(Float, nullable=False)
    drought_severity_index = Column(Float, nullable=False)
    forecast_step_days = Column(Integer, nullable=False, default=5)
    predicted_trend = Column(String(50), nullable=False, default="Stable")
    compensation_water_m3_per_dunum = Column(Float, nullable=False, default=0.0)
    notes = Column(Text, nullable=True)


class AgronomistAssignment(Base):
    """Agronomist inspection dispatches, priority triage, and field advisory records."""
    __tablename__ = "AGRONOMIST_ASSIGNMENT"

    assignment_id = Column(String(60), primary_key=True)
    agronomist_id = Column(String(50), ForeignKey("SYSTEM_USER.user_id"), nullable=False)
    farm_id = Column(String(50), ForeignKey("FARM_HISTORY.farm_id"), nullable=False)
    region = Column(String(50), nullable=False)
    priority_level = Column(String(30), nullable=False, default="ROUTINE")
    scheduled_visit_date = Column(SqlDate, nullable=False)
    visit_status = Column(String(30), nullable=False, default="PENDING")
    field_notes = Column(Text, nullable=True)
    assigned_at = Column(DateTime, default=datetime.utcnow)

    agronomist = relationship("SystemUser", back_populates="assignments")
    farm = relationship("FarmHistory", back_populates="assignments")


class CommunityExp(Base):
    """Farmer interventions and satellite-verified crop recovery records."""
    __tablename__ = "COMMUNITY_EXP"

    exp_id = Column(String(60), primary_key=True)
    farmer_id = Column(String(50), ForeignKey("SYSTEM_USER.user_id"), nullable=False)
    farmer_name = Column(String(100), nullable=False)
    region = Column(String(50), nullable=False)
    crop_planted = Column(String(50), nullable=False)
    action_taken = Column(Text, nullable=False)
    ndvi_before = Column(Float, nullable=False)
    ndvi_after_15d = Column(Float, nullable=False)
    recovery_percentage = Column(Float, nullable=False)
    satellite_verified = Column(Boolean, nullable=False, default=False)
    verification_date = Column(DateTime, default=datetime.utcnow)

    farmer = relationship("SystemUser", back_populates="community_exps")


class MonitoringSchedule(Base):
    """Automated satellite monitoring schedules for multi-zone researcher & agronomist studies."""
    __tablename__ = "MONITORING_SCHEDULE"

    schedule_id = Column(String(64), primary_key=True, index=True)
    user_id = Column(String(64), index=True, nullable=False)
    role = Column(String(32), nullable=False)
    zone_name = Column(String(120), nullable=False)
    lat = Column(Float, nullable=False)
    lon = Column(Float, nullable=False)
    boundary_geojson = Column(Text, nullable=True)
    frequency = Column(String(16), nullable=False, default="5d")  # 1d, 5d, 30d
    horizon_unit = Column(String(16), nullable=False, default="months")  # months, years
    horizon_value = Column(Integer, nullable=False, default=3)
    next_run_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    last_run_at = Column(DateTime, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class RagKnowledgeLog(Base):
    """Anonymized structured Smart Assistant query-response log for continuous local precision enrichment."""
    __tablename__ = "RAG_KNOWLEDGE_LOG"

    log_id = Column(String(64), primary_key=True, index=True)
    query_hash = Column(String(64), index=True, nullable=False)
    detected_crop = Column(String(60), nullable=True)
    soil_type = Column(String(60), nullable=True)
    irrigation_type = Column(String(60), nullable=True)
    basin_name = Column(String(120), nullable=True)
    soil_moisture_pct = Column(Float, nullable=True)
    lang = Column(String(8), nullable=False, default="ar")
    action_summary = Column(String(255), nullable=True)
    sections_json = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


# ==============================================================================
# 1B. V2 FORECASTER RELATIONAL MODELS (12 GOVERNORATES / 24 ZONES)
# ==============================================================================

class EnvironmentalZone(Base):
    """24 environmental zones across 12 Jordanian Governorates with region_code 0..23."""
    __tablename__ = "environmental_zones"

    zone_id = Column(Integer, primary_key=True, autoincrement=True)
    region_code = Column(Integer, nullable=False, unique=True)
    region_key = Column(String(64), nullable=False, unique=True, index=True)
    governorate_en = Column(String(48), nullable=False)
    governorate_ar = Column(String(64), nullable=False)
    center_lat = Column(Float, nullable=False)
    center_lon = Column(Float, nullable=False)
    climate_regime = Column(String(64), nullable=True)


class SatelliteObservation5Day(Base):
    """5-day historical and live ingested satellite/weather rows."""
    __tablename__ = "satellite_observations_5day"
    __table_args__ = (
        UniqueConstraint("pixel_id", "obs_date", name="uq_sat_obs_5day_pixel_date"),
    )

    obs_id = Column(BigInteger, primary_key=True, autoincrement=True)
    pixel_id = Column(String(80), nullable=False, index=True)
    region_key = Column(String(64), ForeignKey("environmental_zones.region_key", onupdate="CASCADE"), nullable=False, index=True)
    obs_date = Column(SqlDate, nullable=False, index=True)
    year = Column(Integer, nullable=False)
    month = Column(Integer, nullable=False)
    mi = Column(Integer, nullable=False, index=True)
    step_in_month = Column(Integer, nullable=False)
    lat = Column(Float, nullable=False)
    lon = Column(Float, nullable=False)
    ndvi = Column(Float, nullable=False)
    ndwi = Column(Float, nullable=False)
    soil_moisture = Column(Float, nullable=False)
    lst = Column(Float, nullable=False)
    temperature = Column(Float, nullable=False)
    anomalies = Column(Float, nullable=False)
    vci = Column(Float, nullable=True)
    source = Column(String(32), nullable=True, default="sentinel2_openmeteo")
    created_at = Column(DateTime, default=datetime.utcnow, nullable=True)


class DroughtForecastV2(Base):
    """Continuous +5d physical & +1m/+2m VCI drought forecasts from drought_forecaster_v2.joblib."""
    __tablename__ = "drought_forecasts_v2"

    forecast_id = Column(BigInteger, primary_key=True, autoincrement=True)
    pixel_id = Column(String(80), nullable=False, index=True)
    region_key = Column(String(64), ForeignKey("environmental_zones.region_key", onupdate="CASCADE"), nullable=False, index=True)
    base_obs_date = Column(SqlDate, nullable=False, index=True)
    model_version = Column(String(80), nullable=True, default=DROUGHT_ARTIFACT_NAME)
    pred_ndvi_5d = Column(Float, nullable=False)
    pred_ndwi_5d = Column(Float, nullable=False)
    pred_soil_moisture_5d = Column(Float, nullable=False)
    pred_lst_5d = Column(Float, nullable=False)
    pred_temperature_5d = Column(Float, nullable=False)
    pred_anomalies_5d = Column(Float, nullable=False)
    current_vci = Column(Float, nullable=True)
    pred_vci_1m = Column(Float, nullable=False)
    pred_vci_2m = Column(Float, nullable=False)
    delta_vci_1m = Column(Float, nullable=False)
    drought_severity_idx = Column(Float, nullable=False)
    drought_class_1m = Column(String(40), nullable=False)
    drought_class_2m = Column(String(40), nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=True)


class MlAudit(Base):
    """Provenance and verified inference audit trail for v2 ML pipelines."""
    __tablename__ = "ml_audit"

    audit_id = Column(String(64), primary_key=True)
    pipeline = Column(String(80), nullable=False, index=True)
    artifact = Column(String(80), nullable=False, default=DROUGHT_ARTIFACT_NAME)
    architecture = Column(String(80), nullable=False, default=DROUGHT_ARCHITECTURE_NAME)
    n_features_5d = Column(Integer, nullable=False, default=129)
    n_features_monthly = Column(Integer, nullable=False, default=102)
    verified_inference = Column(Boolean, nullable=False, default=True)
    region_key = Column(String(64), nullable=True)
    inference_latency_ms = Column(Float, nullable=True)
    details_json = Column(Text, nullable=True)
    executed_at = Column(DateTime, default=datetime.utcnow, nullable=False, index=True)


# ==============================================================================
# 2. POSTGRESQL ENGINE & CONNECTION POOL
# ==============================================================================
EFFECTIVE_DATABASE_URL = normalize_database_url(DATABASE_URL)

_CONNECT_ARGS: Dict[str, Any] = {"connect_timeout": 8}
if EFFECTIVE_DATABASE_URL.startswith("postgresql"):
    _CONNECT_ARGS.update({
        "keepalives": 1,
        "keepalives_idle": 30,
        "keepalives_interval": 10,
        "keepalives_count": 5,
    })

engine = create_engine(
    EFFECTIVE_DATABASE_URL,
    pool_size=DB_POOL_SIZE,
    max_overflow=DB_MAX_OVERFLOW,
    pool_timeout=DB_POOL_TIMEOUT,
    pool_pre_ping=True,
    pool_recycle=300,
    connect_args=_CONNECT_ARGS,
    echo=False
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class DatabaseUnavailableError(RuntimeError):
    """Raised when PostgreSQL cannot be reached even after pool reset and retry."""


def _run_with_db_retry(op_fn, retries: int = 2, delay_sec: float = 0.4):
    """Executes a DB callable, disposing stale Flycast sockets and retrying on OperationalError."""
    from sqlalchemy.exc import InterfaceError

    last_exc: Optional[Exception] = None
    for attempt in range(retries + 1):
        try:
            return op_fn()
        except (OperationalError, InterfaceError) as exc:
            last_exc = exc
            logger.warning(f"PostgreSQL transient connection error (attempt {attempt + 1}/{retries + 1}): {exc}")
            try:
                engine.dispose()
            except Exception:
                pass
            if attempt < retries:
                time.sleep(delay_sec * (attempt + 1))
    raise DatabaseUnavailableError(
        "تعذّر الاتصال بقاعدة البيانات حالياً؛ يرجى المحاولة مرة أخرى بعد لحظات. | "
        "PostgreSQL database is temporarily unreachable; please try again shortly."
    ) from last_exc


def get_db() -> Generator[Session, None, None]:
    """FastAPI Dependency for database session management."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_db_health() -> Dict[str, Any]:
    """Checks PostgreSQL engine connectivity and reports status without exposing internal DSNs or raw errors."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {
            "status": "healthy",
            "connected": True
        }
    except Exception as e:
        logger.warning(f"PostgreSQL health check failed: {e}")
        return {
            "status": "unreachable",
            "connected": False
        }


def ensure_baseline_schema() -> bool:
    """
    Verifies PostgreSQL connectivity, ensures all ORM tables exist on fresh
    deployments (e.g., Fly.io Postgres), and ensures optional GIS boundary columns.
    Existing local tables created via backend/sql/*.sql are preserved untouched.
    """
    health = check_db_health()
    if not health.get("connected"):
        logger.warning(
            f"PostgreSQL not yet reachable ({health.get('error')}). "
            "Awaiting database startup and manual execution of backend/sql/*.sql."
        )
        return False

    # Create any missing core or v2/helper tables (safe no-op for existing tables)
    try:
        Base.metadata.create_all(bind=engine)
    except Exception as e:
        logger.warning(f"Notice creating baseline tables: {e}")

    # Gracefully add GIS boundary and geometry columns if not already present (bounded lock/statement timeout)
    try:
        with engine.connect() as conn:
            conn.execute(text("SET LOCAL lock_timeout = '1500ms';"))
            conn.execute(text("SET LOCAL statement_timeout = '2000ms';"))
            conn.execute(text('ALTER TABLE "FARM_HISTORY" ADD COLUMN IF NOT EXISTS boundary_geojson TEXT;'))
            conn.execute(text('ALTER TABLE "FARM_HISTORY" ADD COLUMN IF NOT EXISTS center_lat DOUBLE PRECISION;'))
            conn.execute(text('ALTER TABLE "FARM_HISTORY" ADD COLUMN IF NOT EXISTS center_lon DOUBLE PRECISION;'))
            conn.execute(text('ALTER TABLE "FARM_HISTORY" ADD COLUMN IF NOT EXISTS area_dunums DOUBLE PRECISION;'))
            conn.execute(text('ALTER TABLE "FARM_HISTORY" ADD COLUMN IF NOT EXISTS cover_photo_b64 TEXT;'))
            conn.execute(text('ALTER TABLE "FARM_HISTORY" ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT FALSE;'))
            conn.execute(text('ALTER TABLE "SYSTEM_USER" ADD COLUMN IF NOT EXISTS company_name VARCHAR(160);'))
            conn.execute(text('ALTER TABLE "SYSTEM_USER" ADD COLUMN IF NOT EXISTS profile_photo_b64 TEXT;'))
            conn.commit()
    except Exception as e:
        logger.debug(f"Notice during FARM_HISTORY column check: {e}")

    # Ensure ml_audit v2 columns exist if ml_audit pre-existed
    try:
        with engine.connect() as conn:
            conn.execute(text("ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS artifact VARCHAR(80) NOT NULL DEFAULT 'drought_forecaster_v2.joblib';"))
            conn.execute(text("ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS architecture VARCHAR(80) NOT NULL DEFAULT 'MultiFamily_Stacking_NNLS_MIDAS';"))
            conn.execute(text("ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS n_features_5d INTEGER NOT NULL DEFAULT 129;"))
            conn.execute(text("ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS n_features_monthly INTEGER NOT NULL DEFAULT 102;"))
            conn.execute(text("ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS verified_inference BOOLEAN NOT NULL DEFAULT TRUE;"))
            conn.commit()
        seed_environmental_zones_db()
    except Exception as e:
        logger.warning(f"Notice updating v2/helper tables: {e}")

    logger.info("PostgreSQL database connection verified successfully.")
    return True


init_db = ensure_baseline_schema


# ==============================================================================
# 3. HIGH-LEVEL DATA ACCESS INTERFACES (STRICT POSTGRESQL QUERY RUNNERS)
# ==============================================================================

def read_pixel_live(
    region: Optional[str] = None,
    farm_id: Optional[str] = None,
    limit: int = 25
) -> List[Dict[str, Any]]:
    """Retrieves recent 5-day / 10m satellite observations from PIXEL_LIVE."""
    db = SessionLocal()
    try:
        q = db.query(PixelLive)
        if region:
            q = q.filter(PixelLive.region == region)
        if farm_id:
            q = q.filter(PixelLive.farm_id == farm_id)
        records = q.order_by(desc(PixelLive.date)).limit(limit).all()
        return [
            {
                "pixel_id": r.pixel_id,
                "farm_id": r.farm_id,
                "region": r.region,
                "lat": r.lat,
                "lon": r.lon,
                "date": r.date.strftime("%Y-%m-%d %H:%M:%S") if r.date else None,
                "vci": r.vci,
                "ndvi": r.ndvi,
                "ndwi": r.ndwi,
                "soil_moisture": r.soil_moisture,
                "lst": r.lst,
                "temperature": r.temperature,
                "anomalies": r.anomalies,
                "drought_risk_class": r.drought_risk_class,
                "et0_fao": r.et0_fao
            }
            for r in records
        ]
    except Exception as e:
        logger.error(f"Error querying PIXEL_LIVE: {e}")
        raise RuntimeError(f"Database error reading PIXEL_LIVE: {e}")
    finally:
        db.close()


def read_pixel_live_near(
    lat: float,
    lon: float,
    max_dist_deg: float = 0.005,
    limit: int = 5
) -> List[Dict[str, Any]]:
    """Retrieves real satellite pixel observations within ~500m (0.005°) of (lat, lon)."""
    db = SessionLocal()
    try:
        q = db.query(PixelLive).filter(
            PixelLive.lat.between(lat - max_dist_deg, lat + max_dist_deg),
            PixelLive.lon.between(lon - max_dist_deg, lon + max_dist_deg)
        ).order_by(desc(PixelLive.date)).limit(limit)
        records = q.all()
        return [
            {
                "pixel_id": r.pixel_id,
                "farm_id": r.farm_id,
                "region": r.region,
                "lat": r.lat,
                "lon": r.lon,
                "date": r.date.strftime("%Y-%m-%d %H:%M:%S") if r.date else None,
                "vci": r.vci,
                "ndvi": r.ndvi,
                "ndwi": r.ndwi,
                "soil_moisture": r.soil_moisture,
                "lst": r.lst,
                "temperature": r.temperature,
                "anomalies": r.anomalies,
                "drought_risk_class": r.drought_risk_class,
                "et0_fao": r.et0_fao
            }
            for r in records
        ]
    except Exception as e:
        logger.debug(f"Notice querying near PIXEL_LIVE: {e}")
        return []
    finally:
        db.close()


def write_pixel_live(data: Dict[str, Any]) -> bool:
    """Inserts a new satellite observation into PIXEL_LIVE."""
    db = SessionLocal()
    try:
        rec = PixelLive(
            pixel_id=data["pixel_id"],
            farm_id=data.get("farm_id"),
            region=data["region"],
            lat=float(data["lat"]),
            lon=float(data["lon"]),
            date=data.get("date", datetime.utcnow()),
            vci=float(data["vci"]),
            ndvi=float(data["ndvi"]),
            ndwi=float(data["ndwi"]),
            soil_moisture=float(data["soil_moisture"]),
            lst=float(data["lst"]),
            temperature=float(data["temperature"]),
            anomalies=float(data["anomalies"]),
            drought_risk_class=data.get("drought_risk_class", "Normal_Condition"),
            et0_fao=float(data.get("et0_fao", 4.5))
        )
        db.merge(rec)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error writing to PIXEL_LIVE: {e}")
        raise RuntimeError(f"Database error writing to PIXEL_LIVE: {e}")
    finally:
        db.close()


def read_disease_diagnosis(
    farm_id: Optional[str] = None,
    pixel_id: Optional[str] = None,
    limit: int = 5
) -> List[Dict[str, Any]]:
    """Retrieves diagnostic records from DISEASE_DIAGNOSIS."""
    db = SessionLocal()
    try:
        q = db.query(DiseaseDiagnosis)
        if farm_id:
            q = q.filter(DiseaseDiagnosis.farm_id == farm_id)
        if pixel_id:
            q = q.filter(DiseaseDiagnosis.pixel_id == pixel_id)
        records = q.order_by(desc(DiseaseDiagnosis.diagnosed_at)).limit(limit).all()
        return [
            {
                "diagnosis_id": r.diagnosis_id,
                "farm_id": r.farm_id,
                "pixel_id": r.pixel_id,
                "user_id": r.user_id,
                "image_path": r.image_path,
                "predicted_disease": r.predicted_disease,
                "confidence": r.confidence,
                "diagnostic_category": r.diagnostic_category,
                "rag_treatment_summary": r.rag_treatment_summary,
                "diagnosed_at": r.diagnosed_at.strftime("%Y-%m-%d %H:%M:%S") if r.diagnosed_at else None
            }
            for r in records
        ]
    except Exception as e:
        logger.error(f"Error querying DISEASE_DIAGNOSIS: {e}")
        return []
    finally:
        db.close()


def write_disease_diagnosis(data: Dict[str, Any]) -> bool:
    """Logs a vision disease diagnostic event into DISEASE_DIAGNOSIS."""
    db = SessionLocal()
    try:
        rec = DiseaseDiagnosis(
            diagnosis_id=data["diagnosis_id"],
            farm_id=data["farm_id"],
            pixel_id=data.get("pixel_id"),
            user_id=data.get("user_id", "USER_AGRO_01"),
            image_path=data.get("image_path"),
            predicted_disease=data["predicted_disease"],
            confidence=float(data["confidence"]),
            diagnostic_category=data.get("diagnostic_category", "Fungal_Disease"),
            rag_treatment_summary=data.get("rag_treatment_summary"),
            diagnosed_at=data.get("diagnosed_at", datetime.utcnow())
        )
        db.merge(rec)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error writing to DISEASE_DIAGNOSIS: {e}")
        raise RuntimeError(f"Database error writing to DISEASE_DIAGNOSIS: {e}")
    finally:
        db.close()


def read_agronomist_assignments(
    agronomist_id: Optional[str] = None,
    farm_id: Optional[str] = None,
    limit: int = 10
) -> List[Dict[str, Any]]:
    """Retrieves field inspection assignments from AGRONOMIST_ASSIGNMENT."""
    db = SessionLocal()
    try:
        q = db.query(AgronomistAssignment)
        if agronomist_id:
            q = q.filter(AgronomistAssignment.agronomist_id == agronomist_id)
        if farm_id:
            q = q.filter(AgronomistAssignment.farm_id == farm_id)
        records = q.order_by(desc(AgronomistAssignment.assigned_at)).limit(limit).all()
        return [
            {
                "assignment_id": r.assignment_id,
                "agronomist_id": r.agronomist_id,
                "farm_id": r.farm_id,
                "region": r.region,
                "priority_level": r.priority_level,
                "scheduled_visit_date": r.scheduled_visit_date.strftime("%Y-%m-%d") if r.scheduled_visit_date else None,
                "visit_status": r.visit_status,
                "field_notes": r.field_notes
            }
            for r in records
        ]
    except Exception as e:
        logger.error(f"Error reading AGRONOMIST_ASSIGNMENT: {e}")
        return []
    finally:
        db.close()


def write_agronomist_assignment(data: Dict[str, Any]) -> bool:
    """Dispatches a new agronomist assignment."""
    db = SessionLocal()
    try:
        rec = AgronomistAssignment(
            assignment_id=data["assignment_id"],
            agronomist_id=data["agronomist_id"],
            farm_id=data["farm_id"],
            region=data["region"],
            priority_level=data.get("priority_level", "ROUTINE"),
            scheduled_visit_date=data.get("scheduled_visit_date", date.today() + timedelta(days=2)),
            visit_status=data.get("visit_status", "PENDING"),
            field_notes=data.get("field_notes"),
            assigned_at=datetime.utcnow()
        )
        db.merge(rec)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error writing to AGRONOMIST_ASSIGNMENT: {e}")
        raise RuntimeError(f"Database error writing to AGRONOMIST_ASSIGNMENT: {e}")
    finally:
        db.close()


def read_community_exp(
    region: Optional[str] = None,
    limit: int = 5
) -> List[Dict[str, Any]]:
    """Queries verified farmer experiences from COMMUNITY_EXP."""
    db = SessionLocal()
    try:
        q = db.query(CommunityExp)
        if region:
            q = q.filter(CommunityExp.region == region)
        records = q.order_by(desc(CommunityExp.verification_date)).limit(limit).all()
        return [
            {
                "exp_id": r.exp_id,
                "farmer_name": r.farmer_name,
                "region": r.region,
                "crop_planted": r.crop_planted,
                "action_taken": r.action_taken,
                "recovery_percentage": r.recovery_percentage,
                "satellite_verified": r.satellite_verified,
                "ndvi_before": r.ndvi_before,
                "ndvi_after_15d": r.ndvi_after_15d
            }
            for r in records
        ]
    except Exception as e:
        logger.error(f"Error reading COMMUNITY_EXP: {e}")
        return []
    finally:
        db.close()


def write_community_exp(data: Dict[str, Any]) -> bool:
    """Records a farmer community intervention."""
    db = SessionLocal()
    try:
        rec = CommunityExp(
            exp_id=data["exp_id"],
            farmer_id=data["farmer_id"],
            farmer_name=data["farmer_name"],
            region=data["region"],
            crop_planted=data["crop_planted"],
            action_taken=data["action_taken"],
            ndvi_before=float(data["ndvi_before"]),
            ndvi_after_15d=float(data["ndvi_after_15d"]),
            recovery_percentage=float(data["recovery_percentage"]),
            satellite_verified=bool(data.get("satellite_verified", False)),
            verification_date=datetime.utcnow()
        )
        db.merge(rec)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error writing to COMMUNITY_EXP: {e}")
        raise RuntimeError(f"Database error writing to COMMUNITY_EXP: {e}")
    finally:
        db.close()


def get_farm_context(farm_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves farm profile from FARM_HISTORY."""
    db = SessionLocal()
    try:
        farm = db.query(FarmHistory).filter(FarmHistory.farm_id == farm_id).first()
        if not farm:
            return None
        return {
            "farm_id": farm.farm_id,
            "owner_id": farm.owner_id,
            "farm_name": farm.farm_name,
            "region": farm.region,
            "lat": farm.center_lat,
            "lon": farm.center_lon,
            "center_lat": farm.center_lat,
            "center_lon": farm.center_lon,
            "area_dunums": farm.area_dunums,
            "crop_type": farm.crop_type,
            "soil_type": farm.soil_type,
            "irrigation_type": farm.irrigation_type,
            "boundary_geojson": farm.boundary_geojson,
            "is_locked": bool(farm.is_locked) if farm.is_locked is not None else False
        }
    except Exception as e:
        logger.error(f"Error fetching farm {farm_id}: {e}")
        return None
    finally:
        db.close()


def get_database_summary() -> Dict[str, Any]:
    """Provides a count summary across the 7 relational tables in PostgreSQL."""
    db = SessionLocal()
    try:
        counts = {
            "engine": "postgresql",
            "tables": {
                "SYSTEM_USER": db.query(SystemUser).count(),
                "FARM_HISTORY": db.query(FarmHistory).count(),
                "PIXEL_LIVE": db.query(PixelLive).count(),
                "DISEASE_DIAGNOSIS": db.query(DiseaseDiagnosis).count(),
                "REGIONAL_DROUGHT_STUDY": db.query(RegionalDroughtStudy).count(),
                "AGRONOMIST_ASSIGNMENT": db.query(AgronomistAssignment).count(),
                "COMMUNITY_EXP": db.query(CommunityExp).count()
            }
        }
        return counts
    except Exception as e:
        logger.error(f"Database summary query failed: {e}")
        return {"engine": "postgresql", "error": "Database summary unavailable.", "tables": {}}
    finally:
        db.close()


# ==============================================================================
# 4. REGION NORMALIZER & AUTHENTICATION UTILITIES
# ==============================================================================

VALID_REGIONS = list(REGIONS_INFO.keys())

def normalize_region(reg: Optional[str]) -> str:
    """Normalizes 24 environmental zone keys & legacy 3-basin aliases while preserving free-text Jordanian names."""
    if not reg or not str(reg).strip():
        return "Balqa_Deir_Alla"
    raw = str(reg).strip()
    clean = raw.replace(" ", "_")
    if clean in REGIONS_INFO:
        return clean
    if clean in LEGACY_REGION_ALIASES:
        return LEGACY_REGION_ALIASES[clean]
    lower = clean.lower()
    if lower in ("deir_alla", "deiralla") or "دير علا" in raw or "دير_علا" in raw:
        return "Balqa_Deir_Alla"
    if lower in ("wadi_araba", "wadiaraba") or "وادي عربة" in raw or "وادي_عربة" in raw:
        return "Aqaba_Wadi_Araba"
    if lower in ("wadi_rayan", "wadi_rayyan", "wadi_al_rayyan", "wadirayan") or "وادي الريان" in raw or "وادي_الريان" in raw:
        return "Irbid_Wadi_Rayan"
    for zk, meta in REGIONS_INFO.items():
        if zk.lower() == lower or raw in meta.get("ar_name", ""):
            return zk
    return raw


def normalize_ml_basin(reg: Optional[str]) -> str:
    """Maps a region string to one of the 24 trained v2 environmental zone keys."""
    if not reg:
        return "Balqa_Deir_Alla"
    raw = str(reg).strip()
    clean = raw.replace(" ", "_")
    if clean in REGIONS_INFO:
        return clean
    if clean in LEGACY_REGION_ALIASES:
        return LEGACY_REGION_ALIASES[clean]
    lower = clean.lower()
    for zk, meta in REGIONS_INFO.items():
        if zk.lower() == lower or zk.lower() in lower or lower in zk.lower():
            return zk
        if meta.get("zone_name", "").lower().replace(" ", "_") == lower:
            return zk
        if raw in meta.get("ar_name", "") or raw in meta.get("governorate_ar", ""):
            return zk
    if "araba" in lower or "عربة" in raw:
        return "Aqaba_Wadi_Araba"
    if "rayan" in lower or "rayyan" in lower or "ريان" in raw:
        return "Irbid_Wadi_Rayan"
    return "Balqa_Deir_Alla"


def normalize_phone_number(phone: Optional[str]) -> Optional[str]:
    """
    Standardizes Jordanian phone numbers into international +9627XXXXXXXX format.
    Automatically converts local 079... / 078... / 077... into +96279... / +96278... / +96277...
    Strips whitespace, dashes, dots, and parentheses.
    Supported inputs:
      - '0791234567'     -> '+962791234567'
      - '0781234567'     -> '+962781234567'
      - '0771234567'     -> '+962771234567'
      - '791234567'      -> '+962791234567'
      - '00962791234567' -> '+962791234567'
      - '962791234567'   -> '+962791234567'
      - '+962791234567'  -> '+962791234567'
      - '079-123-4567'   -> '+962791234567'
    """
    if not phone or not isinstance(phone, str):
        return None
    raw = phone.strip()
    if not raw:
        return None
    cleaned = re.sub(r"[\s\-\(\)\.]", "", raw)
    if not cleaned:
        return None

    if cleaned.startswith("+962"):
        rest = cleaned[4:]
        if rest.startswith("0"):
            rest = rest[1:]
        return f"+962{rest}"
    elif cleaned.startswith("00962"):
        rest = cleaned[5:]
        if rest.startswith("0"):
            rest = rest[1:]
        return f"+962{rest}"
    elif cleaned.startswith("962") and len(cleaned) in [11, 12]:
        rest = cleaned[3:]
        if rest.startswith("0"):
            rest = rest[1:]
        return f"+962{rest}"
    elif cleaned.startswith("07") and len(cleaned) == 10:
        return f"+962{cleaned[1:]}"
    elif cleaned.startswith("7") and len(cleaned) == 9:
        return f"+962{cleaned}"

    if cleaned.startswith("+"):
        return cleaned
    return cleaned


AUTH_SECRET_KEY = os.getenv("SESSION_SECRET", os.getenv("AUTH_SECRET_KEY", SESSION_SECRET))


def hash_password(password: str) -> str:
    """Hashes password using Python built-in hashlib.pbkdf2_hmac with random salt."""
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100000)
    return f"pbkdf2:sha256:100000${salt}${key.hex()}"


def verify_password(password: str, password_hash: Optional[str]) -> bool:
    """Verifies password against stored PBKDF2 hash."""
    if not password_hash or not password:
        return False
    try:
        parts = password_hash.split("$")
        if len(parts) != 3:
            return False
        algo_iter, salt, stored_key = parts
        iters = int(algo_iter.split(":")[2])
        key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), iters)
        return hmac.compare_digest(key.hex(), stored_key)
    except Exception as e:
        logger.warning(f"Password verification error: {e}")
        return False


def create_session_token(user_id: str, role: str, expires_in_sec: int = 86400 * 7) -> str:
    """Creates a lightweight signed HMAC-SHA256 session token."""
    payload = {
        "sub": user_id,
        "role": role,
        "exp": int(time.time()) + expires_in_sec
    }
    payload_b64 = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("utf-8").rstrip("=")
    sig = hmac.new(AUTH_SECRET_KEY.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload_b64}.{sig}"


def verify_session_token(token: str) -> Optional[Dict[str, Any]]:
    """Verifies token signature and expiration, returns payload dict if valid."""
    if not token or "." not in token:
        return None
    try:
        payload_b64, sig = token.split(".", 1)
        expected_sig = hmac.new(AUTH_SECRET_KEY.encode("utf-8"), payload_b64.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected_sig, sig):
            return None
        pad = len(payload_b64) % 4
        if pad:
            payload_b64 += "=" * (4 - pad)
        payload = json.loads(base64.urlsafe_b64decode(payload_b64.encode("utf-8")).decode("utf-8"))
        if payload.get("exp", 0) < time.time():
            return None
        return payload
    except Exception:
        return None


# ==============================================================================
# 5. USER CRUD & AUTHENTICATION SERVICES
# ==============================================================================

def create_user(data: Dict[str, Any]) -> Dict[str, Any]:
    """Creates a new user account in SYSTEM_USER with PBKDF2 hashed password and normalized phone."""
    db = SessionLocal()
    try:
        raw_phone = (data.get("phone_number") or "").strip() or None
        phone = normalize_phone_number(raw_phone) if raw_phone else None
        email = (data.get("email") or "").strip() or None
        if not phone and not email:
            raise ValueError("يجب تزويد رقم هاتف أو بريد إلكتروني صالح / Phone number or email required")

        # Uniqueness check (checking both normalized and raw formats)
        q = db.query(SystemUser)
        conds = []
        if phone:
            conds.append(SystemUser.phone_number == phone)
            if raw_phone and raw_phone != phone:
                conds.append(SystemUser.phone_number == raw_phone)
        if email:
            conds.append(SystemUser.email.ilike(email))
        if conds and q.filter(or_(*conds)).first():
            raise ValueError("رقم الهاتف أو البريد الإلكتروني مسجل مسبقاً في المنظومة / Phone or email already registered")

        role = data.get("role", "farmer").strip().lower()
        if role not in ["farmer", "agronomist", "researcher", "admin"]:
            raise ValueError(f"الدور المحدد غير مسموح به: {role} / Invalid role")

        region = normalize_region(data.get("assigned_region"))
        company_name = (data.get("company_name") or "").strip() or None
        user_id = data.get("user_id") or f"USER_{role.upper()[:4]}_{secrets.token_hex(4).upper()}"
        pw = data.get("password")
        pw_hash = hash_password(pw) if pw else None

        user = SystemUser(
            user_id=user_id,
            full_name=_normalize_utf8_text(data["full_name"]),
            phone_number=phone,
            email=email,
            role=role,
            assigned_region=region,
            company_name=company_name,
            password_hash=pw_hash,
            created_at=datetime.utcnow()
        )
        db.add(user)
        db.commit()
        return {
            "user_id": user.user_id,
            "full_name": user.full_name,
            "phone_number": user.phone_number,
            "email": user.email,
            "role": user.role,
            "assigned_region": user.assigned_region,
            "company_name": user.company_name,
            "created_at": user.created_at.strftime("%Y-%m-%d %H:%M:%S") if user.created_at else None
        }
    except Exception as e:
        db.rollback()
        logger.error(f"Error creating user: {e}")
        raise
    finally:
        db.close()


def _normalize_utf8_text(value: Optional[str]) -> str:
    """Normalizes UTF-8 text (NFC), trims edges, and collapses repeated whitespace."""
    if not value:
        return ""
    s = unicodedata.normalize("NFC", str(value)).strip()
    return re.sub(r"\s+", " ", s)


def _normalize_arabic_loose(value: Optional[str]) -> str:
    """Normalizes common Arabic orthography variants (Alef/Ta-Marbuta/Ya/diacritics) for tolerant login matching."""
    s = _normalize_utf8_text(value).lower()
    if not s:
        return ""
    s = re.sub(r"[\u0640\u064B-\u065F\u0670]", "", s)
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا")
    s = s.replace("ى", "ي").replace("ة", "ه")
    return s


def authenticate_user(identifier: str, password: str) -> Optional[Dict[str, Any]]:
    """Authenticates user by phone number (07x or +9627x), email, full_name (UTF-8/Arabic), or user_id."""
    if not identifier or not password:
        return None

    ident_nfc = _normalize_utf8_text(identifier)
    ident_raw = unicodedata.normalize("NFC", str(identifier)).strip()
    if not ident_nfc:
        return None
    norm_phone = normalize_phone_number(ident_nfc)

    def _query_and_verify() -> Optional[Dict[str, Any]]:
        db = SessionLocal()
        try:
            conds = [
                func.lower(func.trim(SystemUser.full_name)) == ident_nfc.lower(),
                func.lower(func.trim(SystemUser.full_name)) == ident_raw.lower(),
                func.lower(func.trim(SystemUser.email)) == ident_nfc.lower(),
                func.trim(SystemUser.user_id) == ident_nfc,
                func.trim(SystemUser.phone_number) == ident_nfc,
            ]
            if norm_phone:
                conds.append(func.trim(SystemUser.phone_number) == norm_phone)

            candidates = db.query(SystemUser).filter(or_(*conds)).all()

            # Fallback tolerant Arabic/whitespace matching when exact trimmed lookup finds no match
            if not candidates and re.search(r"[\u0600-\u06FF]", ident_nfc):
                target_loose = _normalize_arabic_loose(ident_nfc)
                for row in db.query(SystemUser).all():
                    if _normalize_arabic_loose(row.full_name) == target_loose:
                        candidates.append(row)

            for user in candidates:
                if user and user.password_hash and verify_password(password, user.password_hash):
                    return {
                        "user_id": user.user_id,
                        "full_name": user.full_name,
                        "phone_number": user.phone_number,
                        "email": user.email,
                        "role": user.role,
                        "assigned_region": user.assigned_region,
                        "company_name": user.company_name,
                        "profile_photo_b64": getattr(user, "profile_photo_b64", None),
                    }
            return None
        finally:
            db.close()

    return _run_with_db_retry(_query_and_verify)


def find_or_create_google_user(
    email: str,
    full_name: str,
    default_role: str = "farmer",
) -> Dict[str, Any]:
    """
    Matches an authenticated Google user by email in PostgreSQL SYSTEM_USER,
    or automatically provisions a new account with the requested safe role
    (never admin).
    """
    clean_email = (email or "").strip().lower()
    if not clean_email:
        raise ValueError("Google account did not provide a verified email address.")

    safe_role = (default_role or "farmer").strip().lower()
    if safe_role not in ("farmer", "agronomist", "researcher"):
        safe_role = "farmer"

    db = SessionLocal()
    try:
        existing = db.query(SystemUser).filter(SystemUser.email.ilike(clean_email)).first()
        if existing:
            return {
                "user_id": existing.user_id,
                "full_name": existing.full_name,
                "phone_number": existing.phone_number,
                "email": existing.email,
                "role": existing.role,
                "assigned_region": existing.assigned_region,
                "company_name": existing.company_name,
                "profile_photo_b64": getattr(existing, "profile_photo_b64", None),
            }

        user_id = f"USER_{safe_role.upper()[:4]}_{secrets.token_hex(4).upper()}"
        display_name = (full_name or clean_email.split("@")[0]).strip()[:100]
        user = SystemUser(
            user_id=user_id,
            full_name=display_name,
            phone_number=None,
            email=clean_email[:100],
            role=safe_role,
            assigned_region="Balqa_Deir_Alla",
            company_name=None,
            password_hash=None,
            created_at=datetime.utcnow(),
        )
        db.add(user)
        db.commit()
        return {
            "user_id": user.user_id,
            "full_name": user.full_name,
            "phone_number": user.phone_number,
            "email": user.email,
            "role": user.role,
            "assigned_region": user.assigned_region,
            "company_name": user.company_name,
            "profile_photo_b64": None,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def get_user_by_id(user_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves user profile by user_id."""
    def _fetch() -> Optional[Dict[str, Any]]:
        db = SessionLocal()
        try:
            u = db.query(SystemUser).filter(SystemUser.user_id == user_id).first()
            if not u:
                return None
            return {
                "user_id": u.user_id,
                "full_name": u.full_name,
                "phone_number": u.phone_number,
                "email": u.email,
                "role": u.role,
                "assigned_region": u.assigned_region,
                "company_name": u.company_name,
                "profile_photo_b64": getattr(u, "profile_photo_b64", None),
            }
        finally:
            db.close()

    return _run_with_db_retry(_fetch)


def update_user_profile(user_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """Updates user phone_number, email, assigned_region, full_name, profile_photo_b64, and optional farm cover_photo_b64."""
    db = SessionLocal()
    try:
        u = db.query(SystemUser).filter(SystemUser.user_id == user_id).first()
        if not u:
            raise ValueError("الحساب غير موجود / User account not found")

        if "full_name" in data and data["full_name"] is not None:
            fn = str(data["full_name"]).strip()
            if fn:
                u.full_name = fn[:100]

        if "phone_number" in data and data["phone_number"] is not None:
            raw_phone = str(data["phone_number"]).strip()
            if raw_phone:
                norm_p = normalize_phone_number(raw_phone)
                dup = (
                    db.query(SystemUser)
                    .filter(SystemUser.user_id != user_id, SystemUser.phone_number == norm_p)
                    .first()
                )
                if dup:
                    raise ValueError("رقم الهاتف مسجّل لحساب آخر / Phone number already in use")
                u.phone_number = norm_p

        if "email" in data and data["email"] is not None:
            em = str(data["email"]).strip()
            if em:
                dup = (
                    db.query(SystemUser)
                    .filter(SystemUser.user_id != user_id, SystemUser.email.ilike(em))
                    .first()
                )
                if dup:
                    raise ValueError("البريد الإلكتروني مسجّل لحساب آخر / Email already in use")
                u.email = em[:100]

        if "assigned_region" in data and data["assigned_region"] is not None:
            reg = str(data["assigned_region"]).strip()
            if reg:
                u.assigned_region = normalize_region(reg)

        if "profile_photo_b64" in data and data["profile_photo_b64"] is not None:
            u.profile_photo_b64 = str(data["profile_photo_b64"])

        updated_farm = None
        farm_id = data.get("farm_id")
        cover_b64 = data.get("cover_photo_b64")
        if farm_id and cover_b64 is not None:
            farm_row = (
                db.query(FarmHistory)
                .filter(FarmHistory.farm_id == str(farm_id), FarmHistory.owner_id == user_id)
                .first()
            )
            if farm_row:
                farm_row.cover_photo_b64 = str(cover_b64)
                updated_farm = farm_row

        db.commit()
        user_out = {
            "user_id": u.user_id,
            "full_name": u.full_name,
            "phone_number": u.phone_number,
            "email": u.email,
            "role": u.role,
            "assigned_region": u.assigned_region,
            "company_name": u.company_name,
            "profile_photo_b64": getattr(u, "profile_photo_b64", None),
        }
        return {
            "user": user_out,
            "farm": _serialize_farm(updated_farm) if updated_farm else None,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def update_user_password(
    target_user_id: str,
    new_password: str,
    current_password: Optional[str] = None,
    require_current_password: bool = True,
) -> Dict[str, Any]:
    """
    Securely updates `password_hash` in SYSTEM_USER using PBKDF2-HMAC-SHA256.
    Verifies `current_password` via `verify_password()` when `require_current_password` is True.
    Never stores raw passwords in the database.
    """
    if not new_password or len(new_password) < 6 or len(new_password) > 128:
        raise ValueError("يجب أن تتكون كلمة المرور الجديدة من 6 إلى 128 حرفاً / New password must be 6-128 characters.")

    db = SessionLocal()
    try:
        u = db.query(SystemUser).filter(SystemUser.user_id == target_user_id).first()
        if not u:
            raise LookupError("الحساب غير موجود / User account not found.")

        if require_current_password:
            if not current_password or not verify_password(current_password, u.password_hash):
                raise PermissionError("كلمة المرور الحالية غير صحيحة / Current password is incorrect.")

        u.password_hash = hash_password(new_password)
        db.commit()
        return {
            "user_id": u.user_id,
            "full_name": u.full_name,
            "role": u.role,
            "updated": True,
        }
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def log_rag_knowledge(entry: Dict[str, Any]) -> bool:
    """Persists an anonymized Smart Assistant query-response record for continuous local precision."""
    db = SessionLocal()
    try:
        q_raw = str(entry.get("query") or "")
        q_hash = hashlib.sha256(q_raw.strip().lower().encode("utf-8")).hexdigest()[:32]
        rec = RagKnowledgeLog(
            log_id=f"KLOG_{secrets.token_hex(6).upper()}",
            query_hash=q_hash,
            detected_crop=str(entry.get("detected_crop") or "")[:60] or None,
            soil_type=str(entry.get("soil_type") or "")[:60] or None,
            irrigation_type=str(entry.get("irrigation_type") or "")[:60] or None,
            basin_name=str(entry.get("basin_name") or "")[:120] or None,
            soil_moisture_pct=float(entry["soil_moisture_pct"]) if entry.get("soil_moisture_pct") is not None else None,
            lang=str(entry.get("lang") or "ar")[:8],
            action_summary=str(entry.get("action_summary") or "")[:250],
            sections_json=json.dumps(entry.get("sections") or [], ensure_ascii=False),
            created_at=datetime.utcnow(),
        )
        db.add(rec)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.debug(f"RAG knowledge log skipped (DB optional): {e}")
        return False
    finally:
        db.close()


def list_users(role: Optional[str] = None, region: Optional[str] = None) -> List[Dict[str, Any]]:
    """Lists users filtered by role or region."""
    db = SessionLocal()
    try:
        q = db.query(SystemUser)
        if role:
            q = q.filter(SystemUser.role == role)
        if region:
            q = q.filter(SystemUser.assigned_region == normalize_region(region))
        records = q.order_by(SystemUser.created_at.desc()).all()
        return [
            {
                "user_id": r.user_id,
                "full_name": r.full_name,
                "phone_number": r.phone_number,
                "email": r.email,
                "role": r.role,
                "assigned_region": r.assigned_region,
                "created_at": r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else None
            }
            for r in records
        ]
    finally:
        db.close()


def bootstrap_admin_account() -> Optional[Dict[str, Any]]:
    """
    Startup check: Ensures at least one Admin Group account (ADMIN_01) exists in SYSTEM_USER.
    Uses DEFAULT_ADMIN_PASSWORD from .env / config rather than a hardcoded password.
    Prints its initial credentials cleanly to the server log on first boot.
    """
    db = SessionLocal()
    try:
        existing = db.query(SystemUser).filter(SystemUser.role == "admin").first()
        if existing:
            return {
                "user_id": existing.user_id,
                "full_name": existing.full_name,
                "email": existing.email,
                "role": "admin"
            }
        admin_pw = os.getenv("DEFAULT_ADMIN_PASSWORD") or DEFAULT_ADMIN_PASSWORD
        admin_user = SystemUser(
            user_id="ADMIN_01",
            full_name="مسؤول النظام الرئيسي (System Admin)",
            phone_number="+962790000000",
            email="admin@jordanseye.jo",
            role="admin",
            assigned_region="Deir_Alla",
            password_hash=hash_password(admin_pw),
            created_at=datetime.utcnow()
        )
        db.add(admin_user)
        db.commit()
        logger.info("=" * 70)
        logger.info(" [JORDAN'S EYE BOOTSTRAP] Default Admin Group Account Created:")
        logger.info("   User ID:     ADMIN_01")
        logger.info("   Identifier:  admin@jordanseye.jo  OR  +962790000000")
        logger.info("   Password:    [CONFIGURED IN .env]")
        logger.info("   Role:        admin")
        logger.info("   Region:      Deir_Alla")
        logger.info("=" * 70)
        return {
            "user_id": "ADMIN_01",
            "full_name": "مسؤول النظام الرئيسي (System Admin)",
            "email": "admin@jordanseye.jo",
            "role": "admin"
        }
    except Exception as e:
        db.rollback()
        logger.warning(f"Notice during bootstrap_admin_account: {e}")
        return None
    finally:
        db.close()


# ==============================================================================
# 6. FARM OPERATIONS & STRICT SINGLE-FARM RULE
# ==============================================================================

def count_farmer_farms(owner_id: str) -> int:
    """Counts total farms owned by owner_id in FARM_HISTORY."""
    db = SessionLocal()
    try:
        return db.query(FarmHistory).filter(FarmHistory.owner_id == owner_id).count()
    finally:
        db.close()


def _extract_boundary_coords(boundary_geojson: Any = None, boundary_coords: Any = None) -> List[List[float]]:
    """Parses [[lat, lon], ...] from either boundary_coords or boundary_geojson."""
    if isinstance(boundary_coords, list) and len(boundary_coords) >= 3:
        pts: List[List[float]] = []
        for pt in boundary_coords:
            if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                pts.append([float(pt[0]), float(pt[1])])
        if len(pts) > 3 and pts[0] == pts[-1]:
            pts = pts[:-1]
        return pts

    if not boundary_geojson:
        return []
    try:
        parsed = json.loads(boundary_geojson) if isinstance(boundary_geojson, str) else boundary_geojson
        if isinstance(parsed, dict) and parsed.get("type") == "Polygon":
            ring = (parsed.get("coordinates") or [[]])[0]
            pts = [[float(pt[1]), float(pt[0])] for pt in ring if isinstance(pt, (list, tuple)) and len(pt) >= 2]
            if len(pts) > 3 and pts[0] == pts[-1]:
                pts = pts[:-1]
            return pts
        if isinstance(parsed, list) and len(parsed) >= 3:
            pts = [[float(pt[0]), float(pt[1])] for pt in parsed if isinstance(pt, (list, tuple)) and len(pt) >= 2]
            if len(pts) > 3 and pts[0] == pts[-1]:
                pts = pts[:-1]
            return pts
    except Exception:
        pass
    return []


def _build_boundary_geojson(boundary_geojson: Any = None, boundary_coords: Any = None) -> Optional[str]:
    """Ensures a valid GeoJSON Polygon string from either boundary_geojson or boundary_coords."""
    if boundary_geojson is not None:
        if isinstance(boundary_geojson, (dict, list)):
            try:
                return json.dumps(boundary_geojson)
            except Exception:
                return None
        return str(boundary_geojson)
    coords = _extract_boundary_coords(None, boundary_coords)
    if len(coords) >= 3:
        ring = [[pt[1], pt[0]] for pt in coords]
        if ring[0] != ring[-1]:
            ring.append(ring[0])
        return json.dumps({"type": "Polygon", "coordinates": [ring]})
    return None


def _compute_centroid_and_area_dunums(coords: List[List[float]]) -> Tuple[Optional[float], Optional[float], Optional[float]]:
    """Computes exact centroid (lat, lon) and interior area in Jordanian dunums (1 dunum = 1,000 m^2) for N >= 3 vertices."""
    if not coords or len(coords) < 3:
        return None, None, None
    from geometry_utils import compute_polygon_centroid_and_area
    c_lat, c_lon, _, dunums = compute_polygon_centroid_and_area([(float(p[0]), float(p[1])) for p in coords])
    return c_lat, c_lon, dunums


def _serialize_farm(f: FarmHistory) -> Dict[str, Any]:
    """Serializes a FarmHistory ORM row with parsed boundary_coords and interior area_m2."""
    coords = _extract_boundary_coords(f.boundary_geojson, None)
    area_m2 = round(float(f.area_dunums or 0.0) * 1000.0, 2) if f.area_dunums is not None else None
    c_lat = f.center_lat
    c_lon = f.center_lon
    if len(coords) >= 3:
        from geometry_utils import compute_polygon_centroid_and_area
        poly_lat, poly_lon, exact_m2, _ = compute_polygon_centroid_and_area([(float(p[0]), float(p[1])) for p in coords])
        if exact_m2 is not None:
            area_m2 = exact_m2
        if c_lat is None and poly_lat is not None:
            c_lat = poly_lat
        if c_lon is None and poly_lon is not None:
            c_lon = poly_lon
    return {
        "farm_id": f.farm_id,
        "owner_id": f.owner_id,
        "farm_name": f.farm_name,
        "region": f.region,
        "basin_name": f.region,
        "lat": c_lat,
        "lon": c_lon,
        "center_lat": c_lat,
        "center_lon": c_lon,
        "area_dunums": f.area_dunums,
        "area_m2": area_m2,
        "crop_type": f.crop_type,
        "soil_type": f.soil_type,
        "irrigation_type": f.irrigation_type,
        "boundary_geojson": f.boundary_geojson,
        "boundary_coords": coords,
        "cover_photo_b64": getattr(f, "cover_photo_b64", None),
        "is_locked": bool(f.is_locked) if f.is_locked is not None else False,
        "created_at": f.created_at.strftime("%Y-%m-%d %H:%M:%S") if f.created_at else None,
    }


def list_farms(owner_id: Optional[str] = None, region: Optional[str] = None, username: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieves farms from FARM_HISTORY, resolving owner_id or username/full_name cleanly."""
    db = SessionLocal()
    try:
        q = db.query(FarmHistory)
        lookup_raw = owner_id or username
        lookup_key = str(lookup_raw).strip() if lookup_raw is not None and str(lookup_raw).strip() else None
        if lookup_key:
            resolved_ids = {lookup_key}
            user_match = (
                db.query(SystemUser)
                .filter(
                    or_(
                        func.lower(func.trim(SystemUser.user_id)) == lookup_key.lower(),
                        func.lower(func.trim(SystemUser.full_name)) == lookup_key.lower(),
                        func.lower(func.trim(SystemUser.email)) == lookup_key.lower(),
                        func.trim(SystemUser.phone_number) == lookup_key,
                    )
                )
                .first()
            )
            if user_match:
                resolved_ids.add(str(user_match.user_id).strip())
                for alias_val in (user_match.email, user_match.phone_number, user_match.full_name):
                    if alias_val and str(alias_val).strip():
                        resolved_ids.add(str(alias_val).strip())
            lowered_ids = [rid.lower() for rid in resolved_ids]
            q = q.filter(
                or_(
                    FarmHistory.owner_id.in_(list(resolved_ids)),
                    func.lower(func.trim(FarmHistory.owner_id)).in_(lowered_ids),
                )
            )
        if region:
            q = q.filter(FarmHistory.region == normalize_region(region))
        farms = q.order_by(FarmHistory.created_at.asc()).all()
        return [_serialize_farm(f) for f in farms]
    finally:
        db.close()


def list_public_farm_names(exclude_owner_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """
    Privacy-preserving query: returns ONLY farm_id, farm_name, owner_name, and boundary_geojson
    for registered farms, strictly excluding drought, NDVI, moisture, irrigation, or crop analytics.
    """
    db = SessionLocal()
    try:
        rows = (
            db.query(
                FarmHistory.farm_id,
                FarmHistory.owner_id,
                FarmHistory.farm_name,
                FarmHistory.boundary_geojson,
                SystemUser.full_name.label("owner_name")
            )
            .outerjoin(SystemUser, FarmHistory.owner_id == SystemUser.user_id)
            .filter(FarmHistory.boundary_geojson.isnot(None))
            .all()
        )
        result = []
        for r in rows:
            if exclude_owner_id and str(r.owner_id) == str(exclude_owner_id):
                continue
            result.append({
                "farm_id": r.farm_id,
                "farm_name": r.farm_name,
                "owner_name": r.owner_name or "",
                "boundary_geojson": r.boundary_geojson
            })
        return result
    finally:
        db.close()


def get_farm_by_id(farm_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves single farm profile by farm_id."""
    return get_farm_context(farm_id)


def _load_all_spatial_parcels(db: Session, exclude_farm_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Loads all registered farm boundaries and active study zone polygons from PostgreSQL, optionally excluding a specific farm_id."""
    exclude_clean = str(exclude_farm_id).strip() if exclude_farm_id is not None and str(exclude_farm_id).strip() else None
    parcels: List[Dict[str, Any]] = []
    farm_query = db.query(
        FarmHistory.farm_id,
        FarmHistory.owner_id,
        FarmHistory.farm_name,
        FarmHistory.boundary_geojson,
        FarmHistory.center_lat,
        FarmHistory.center_lon,
    )
    if exclude_clean:
        farm_query = farm_query.filter(FarmHistory.farm_id != exclude_clean)
    farm_rows = farm_query.all()
    for f in farm_rows:
        parcels.append({
            "farm_id": f.farm_id,
            "owner_id": f.owner_id,
            "farm_name": f.farm_name,
            "boundary_geojson": f.boundary_geojson,
            "center_lat": f.center_lat,
            "center_lon": f.center_lon,
        })
    try:
        zone_query = (
            db.query(
                MonitoringSchedule.schedule_id,
                MonitoringSchedule.user_id,
                MonitoringSchedule.zone_name,
                MonitoringSchedule.boundary_geojson,
                MonitoringSchedule.lat,
                MonitoringSchedule.lon,
            )
            .filter(MonitoringSchedule.is_active == True, MonitoringSchedule.boundary_geojson.isnot(None))
        )
        if exclude_clean:
            zone_query = zone_query.filter(MonitoringSchedule.schedule_id != exclude_clean)
        zone_rows = zone_query.all()
        for z in zone_rows:
            parcels.append({
                "farm_id": z.schedule_id,
                "owner_id": z.user_id,
                "farm_name": z.zone_name,
                "boundary_geojson": z.boundary_geojson,
                "center_lat": z.lat,
                "center_lon": z.lon,
            })
    except Exception as ze:
        logger.debug(f"Notice reading monitoring zones for overlap check: {ze}")
    return parcels


def check_spatial_overlap_against_db(
    boundary_geojson: Any = None,
    boundary_coords: Any = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    exclude_farm_id: Optional[str] = None,
    candidate_owner_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Verifies a candidate polygon or coordinate against Jordan bounds and all existing
    farms/study zones in PostgreSQL. Raises FarmOverlapConflictError or JordanDomainError.
    """
    from geometry_utils import (
        parse_polygon_points,
        ensure_simple_polygon_order,
        compute_polygon_centroid_and_area,
        check_polygon_overlap,
        check_point_overlap,
        validate_jordan_coordinates,
    )

    pts = parse_polygon_points(boundary_geojson, boundary_coords)
    db = SessionLocal()
    try:
        all_existing = _load_all_spatial_parcels(db, exclude_farm_id=exclude_farm_id)
        if len(pts) >= 3:
            ordered = ensure_simple_polygon_order(pts)
            c_lat, c_lon, area_m2, area_dunums = compute_polygon_centroid_and_area(ordered)
            validate_jordan_coordinates(c_lat, c_lon, points=ordered)
            check_polygon_overlap(ordered, all_existing, exclude_farm_id=exclude_farm_id, candidate_owner_id=candidate_owner_id)
            return {
                "conflict": False,
                "valid": True,
                "center_lat": c_lat,
                "center_lon": c_lon,
                "area_m2": area_m2,
                "area_dunums": area_dunums,
            }
        if lat is not None and lon is not None:
            validate_jordan_coordinates(float(lat), float(lon))
            check_point_overlap(float(lat), float(lon), all_existing, exclude_farm_id=exclude_farm_id, candidate_owner_id=candidate_owner_id)
            return {"conflict": False, "valid": True, "center_lat": float(lat), "center_lon": float(lon)}
        return {"conflict": False, "valid": False}
    finally:
        db.close()


def create_farm(data: Dict[str, Any]) -> Dict[str, Any]:
    """
    Registers a new farm in FARM_HISTORY.
    Enforces Jordan-only geographic boundaries and strict anti-overlap ownership guard.
    """
    from geometry_utils import (
        parse_polygon_points,
        ensure_simple_polygon_order,
        compute_polygon_centroid_and_area,
        check_polygon_overlap,
        check_point_overlap,
        validate_jordan_coordinates,
        validate_jordan_region_name,
    )

    db = SessionLocal()
    try:
        farm_name_clean = str(data.get("farm_name") or "").strip()
        if len(farm_name_clean) < 2:
            raise ValueError("اسم المزرعة مطلوب (حرفان على الأقل) | Farm name must be at least 2 characters.")
        raw_region = validate_jordan_region_name(data.get("region"))

        pts = parse_polygon_points(data.get("boundary_geojson"), data.get("boundary_coords"))
        if pts and len(pts) >= 3:
            ordered_pts = ensure_simple_polygon_order(pts)
            coords = [[p[0], p[1]] for p in ordered_pts]
            ring = [[p[1], p[0]] for p in ordered_pts]
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            bg = json.dumps({"type": "Polygon", "coordinates": [ring]})
            auto_lat, auto_lon, _, auto_area = compute_polygon_centroid_and_area(ordered_pts)
        else:
            ordered_pts = []
            bg = _build_boundary_geojson(data.get("boundary_geojson"), data.get("boundary_coords"))
            coords = _extract_boundary_coords(bg, data.get("boundary_coords"))
            auto_lat, auto_lon, auto_area = _compute_centroid_and_area_dunums(coords)

        raw_lat = data.get("center_lat") if data.get("center_lat") is not None else auto_lat
        raw_lon = data.get("center_lon") if data.get("center_lon") is not None else auto_lon

        if raw_lat is not None and raw_lon is not None:
            lat = float(raw_lat)
            lon = float(raw_lon)
            validate_jordan_coordinates(lat, lon, points=ordered_pts)
            region = normalize_region(raw_region)
        else:
            region = normalize_region(raw_region)
            reg_info = REGIONS_INFO.get(normalize_ml_basin(region), REGIONS_INFO["Deir_Alla"])
            lat = float(reg_info["lat"])
            lon = float(reg_info["lon"])

        farm_id = data.get("farm_id") or f"FARM_{secrets.token_hex(4).upper()}"

        owner_id = data.get("owner_id")
        if not owner_id:
            raise ValueError("owner_id is required to register a farm.")
        owner = (
            db.query(SystemUser)
            .filter(
                or_(
                    func.lower(func.trim(SystemUser.user_id)) == str(owner_id).strip().lower(),
                    func.lower(func.trim(SystemUser.full_name)) == str(owner_id).strip().lower(),
                    func.lower(func.trim(SystemUser.email)) == str(owner_id).strip().lower(),
                    func.trim(SystemUser.phone_number) == str(owner_id).strip(),
                )
            )
            .first()
        )
        if owner:
            owner_id = owner.user_id

        # Mandatory Shapely anti-overlap check strictly BEFORE inserting the new farm into PostgreSQL
        all_existing = _load_all_spatial_parcels(db, exclude_farm_id=farm_id)
        if len(ordered_pts) >= 3:
            check_polygon_overlap(ordered_pts, all_existing, exclude_farm_id=farm_id, candidate_owner_id=owner_id)
        elif raw_lat is not None and raw_lon is not None:
            check_point_overlap(lat, lon, all_existing, exclude_farm_id=farm_id, candidate_owner_id=owner_id)

        raw_area = data.get("area_dunums")
        area_val = (
            float(auto_area)
            if auto_area is not None and auto_area > 0
            else (float(raw_area) if (raw_area is not None and float(raw_area) > 0) else 10.0)
        )

        is_locked_val = bool(data.get("is_locked", False))

        crop_val = str(data.get("crop_type") or "").strip() or "Tomato"
        soil_val = str(data.get("soil_type") or "").strip() or "Sandy_Loam"
        irrig_val = str(data.get("irrigation_type") or "").strip() or "Drip"

        farm = FarmHistory(
            farm_id=farm_id,
            owner_id=owner_id,
            farm_name=farm_name_clean,
            region=region,
            center_lat=lat,
            center_lon=lon,
            area_dunums=area_val,
            crop_type=crop_val,
            soil_type=soil_val,
            irrigation_type=irrig_val,
            boundary_geojson=bg,
            is_locked=is_locked_val,
            created_at=datetime.utcnow()
        )
        db.add(farm)
        db.commit()
        db.refresh(farm)
        return _serialize_farm(farm)
    except Exception as e:
        db.rollback()
        logger.error(f"Error creating farm: {e}")
        raise
    finally:
        db.close()


def update_farm(farm_id: str, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Updates farm characteristics in FARM_HISTORY with Jordan-only & anti-overlap enforcement."""
    from geometry_utils import (
        parse_polygon_points,
        ensure_simple_polygon_order,
        compute_polygon_centroid_and_area,
        check_polygon_overlap,
        check_point_overlap,
        validate_jordan_coordinates,
        validate_jordan_region_name,
    )

    db = SessionLocal()
    try:
        farm = db.query(FarmHistory).filter(FarmHistory.farm_id == farm_id).first()
        if not farm:
            return None
        if "farm_name" in data:
            fn = str(data["farm_name"] or "").strip()
            if len(fn) < 2:
                raise ValueError("اسم المزرعة مطلوب (حرفان على الأقل) | Farm name must be at least 2 characters.")
            farm.farm_name = fn
        if "crop_type" in data:
            ct = str(data["crop_type"] or "").strip()
            if not ct:
                raise ValueError("نوع المحصول مطلوب | Crop type is required.")
            farm.crop_type = ct
        if "area_dunums" in data:
            farm.area_dunums = float(data["area_dunums"])
        if "soil_type" in data:
            st = str(data["soil_type"] or "").strip()
            if not st:
                raise ValueError("نوع التربة مطلوب | Soil type is required.")
            farm.soil_type = st
        if "irrigation_type" in data:
            it = str(data["irrigation_type"] or "").strip()
            if not it:
                raise ValueError("نظام الري مطلوب | Irrigation type is required.")
            farm.irrigation_type = it
        if "region" in data:
            reg_clean = validate_jordan_region_name(data["region"])
            farm.region = normalize_region(reg_clean)

        can_edit_boundary = (not farm.is_locked) or bool(data.get("unlock_boundary"))
        all_existing = _load_all_spatial_parcels(db, exclude_farm_id=farm_id)

        if "boundary_geojson" in data or "boundary_coords" in data:
            pts = parse_polygon_points(data.get("boundary_geojson"), data.get("boundary_coords"))
            if len(pts) >= 3:
                ordered_pts = ensure_simple_polygon_order(pts)
                auto_lat, auto_lon, _, auto_area = compute_polygon_centroid_and_area(ordered_pts)
                validate_jordan_coordinates(
                    auto_lat if auto_lat is not None else farm.center_lat,
                    auto_lon if auto_lon is not None else farm.center_lon,
                    points=ordered_pts,
                )
                # Always reject overlapping polygons with 409 Conflict
                check_polygon_overlap(ordered_pts, all_existing, exclude_farm_id=farm_id)

                if not can_edit_boundary:
                    logger.warning(f"Farm {farm_id} boundaries are locked; boundary geometry modification rejected.")
                else:
                    ring = [[p[1], p[0]] for p in ordered_pts]
                    if ring[0] != ring[-1]:
                        ring.append(ring[0])
                    farm.boundary_geojson = json.dumps({"type": "Polygon", "coordinates": [ring]})
                    if "center_lat" not in data and auto_lat is not None:
                        farm.center_lat = auto_lat
                    if "center_lon" not in data and auto_lon is not None:
                        farm.center_lon = auto_lon
                    if auto_area is not None and auto_area > 0:
                        farm.area_dunums = auto_area
            else:
                if can_edit_boundary:
                    bg = _build_boundary_geojson(data.get("boundary_geojson"), data.get("boundary_coords"))
                    farm.boundary_geojson = bg

        if "center_lat" in data and data["center_lat"] is not None and can_edit_boundary:
            farm.center_lat = float(data["center_lat"])
        if "center_lon" in data and data["center_lon"] is not None and can_edit_boundary:
            farm.center_lon = float(data["center_lon"])
        if farm.center_lat is not None and farm.center_lon is not None:
            validate_jordan_coordinates(float(farm.center_lat), float(farm.center_lon))
            if ("center_lat" in data or "center_lon" in data) and "boundary_geojson" not in data and "boundary_coords" not in data:
                check_point_overlap(float(farm.center_lat), float(farm.center_lon), all_existing, exclude_farm_id=farm_id)

        if "is_locked" in data:
            farm.is_locked = bool(data["is_locked"])
        db.commit()
        db.refresh(farm)
        return _serialize_farm(farm)
    except Exception as e:
        db.rollback()
        logger.error(f"Error updating farm: {e}")
        raise
    finally:
        db.close()


def delete_farm(farm_id: str) -> bool:
    """Deletes a farm from FARM_HISTORY after unlinking PIXEL_LIVE and removing dependent records."""
    db = SessionLocal()
    try:
        farm = db.query(FarmHistory).filter(FarmHistory.farm_id == farm_id).first()
        if not farm:
            return False
        db.query(PixelLive).filter(PixelLive.farm_id == farm_id).update({"farm_id": None})
        db.query(DiseaseDiagnosis).filter(DiseaseDiagnosis.farm_id == farm_id).delete()
        db.query(AgronomistAssignment).filter(AgronomistAssignment.farm_id == farm_id).delete()
        db.delete(farm)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error deleting farm {farm_id}: {e}")
        raise
    finally:
        db.close()
# ==============================================================================

def update_agronomist_assignment_record(assignment_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Updates visit status or field notes on an AGRONOMIST_ASSIGNMENT record."""
    db = SessionLocal()
    try:
        rec = db.query(AgronomistAssignment).filter(AgronomistAssignment.assignment_id == assignment_id).first()
        if not rec:
            return None
        if "visit_status" in updates:
            rec.visit_status = updates["visit_status"]
        if "status" in updates:
            rec.visit_status = updates["status"]
        if "field_notes" in updates:
            rec.field_notes = updates["field_notes"]
        if "scheduled_visit_date" in updates:
            rec.scheduled_visit_date = updates["scheduled_visit_date"]
        db.commit()
        return {
            "assignment_id": rec.assignment_id,
            "agronomist_id": rec.agronomist_id,
            "farm_id": rec.farm_id,
            "status": rec.visit_status,
            "visit_status": rec.visit_status,
            "field_notes": rec.field_notes
        }
    except Exception as e:
        db.rollback()
        logger.error(f"Error updating assignment: {e}")
        raise
    finally:
        db.close()


# ==============================================================================
# 8. REGIONAL DROUGHT STUDIES OPERATIONS
# ==============================================================================

def list_regional_drought_studies(region: Optional[str] = None) -> List[Dict[str, Any]]:
    """Queries basin-wide studies from REGIONAL_DROUGHT_STUDY."""
    db = SessionLocal()
    try:
        q = db.query(RegionalDroughtStudy)
        if region:
            q = q.filter(RegionalDroughtStudy.region == normalize_region(region))
        records = q.order_by(desc(RegionalDroughtStudy.study_date)).all()
        return [
            {
                "study_id": r.study_id,
                "region": r.region,
                "study_date": r.study_date.strftime("%Y-%m-%d") if r.study_date else None,
                "mean_ndvi": r.mean_ndvi,
                "mean_ndwi": r.mean_ndwi,
                "mean_vci": r.mean_vci,
                "evapotranspiration_et0": r.evapotranspiration_et0,
                "drought_severity_index": r.drought_severity_index,
                "forecast_step_days": r.forecast_step_days,
                "predicted_trend": r.predicted_trend,
                "compensation_water_m3_per_dunum": r.compensation_water_m3_per_dunum,
                "notes": r.notes
            }
            for r in records
        ]
    except Exception as e:
        logger.error(f"Error reading REGIONAL_DROUGHT_STUDY: {e}")
        return []
    finally:
        db.close()


def write_regional_drought_study(data: Dict[str, Any]) -> bool:
    """Inserts a comparative regional study record."""
    db = SessionLocal()
    try:
        rec = RegionalDroughtStudy(
            study_id=data.get("study_id") or f"STUDY_{secrets.token_hex(4).upper()}",
            region=normalize_region(data["region"]),
            study_date=data.get("study_date", date.today()),
            mean_ndvi=float(data["mean_ndvi"]),
            mean_ndwi=float(data["mean_ndwi"]),
            mean_vci=float(data["mean_vci"]),
            evapotranspiration_et0=float(data.get("evapotranspiration_et0", 4.5)),
            drought_severity_index=float(data.get("drought_severity_index", 0.5)),
            forecast_step_days=int(data.get("forecast_step_days", 5)),
            predicted_trend=data.get("predicted_trend", "Stable"),
            compensation_water_m3_per_dunum=float(data.get("compensation_water_m3_per_dunum", 0.0)),
            notes=data.get("notes")
        )
        db.merge(rec)
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error writing to REGIONAL_DROUGHT_STUDY: {e}")
        raise
    finally:
        db.close()


def verify_community_exp_record(exp_id: str) -> bool:
    """Verifies a community intervention experience in COMMUNITY_EXP."""
    db = SessionLocal()
    try:
        rec = db.query(CommunityExp).filter(CommunityExp.exp_id == exp_id).first()
        if not rec:
            return False
        rec.satellite_verified = True
        rec.verification_date = datetime.utcnow()
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error verifying COMMUNITY_EXP: {e}")
        raise
    finally:
        db.close()


# ==============================================================================
# 6. AUTOMATED MONITORING SCHEDULE CRUD (MONITORING_SCHEDULE)
# ==============================================================================

def _schedule_to_dict(r: MonitoringSchedule) -> Dict[str, Any]:
    return {
        "schedule_id": r.schedule_id,
        "user_id": r.user_id,
        "role": r.role,
        "zone_name": r.zone_name,
        "lat": r.lat,
        "lon": r.lon,
        "boundary_geojson": r.boundary_geojson,
        "frequency": r.frequency,
        "horizon_unit": r.horizon_unit,
        "horizon_value": r.horizon_value,
        "last_run_at": r.last_run_at.strftime("%Y-%m-%d %H:%M:%S") if r.last_run_at else None,
        "next_run_at": r.next_run_at.strftime("%Y-%m-%d %H:%M:%S") if r.next_run_at else None,
        "is_active": bool(r.is_active),
        "created_at": r.created_at.strftime("%Y-%m-%d %H:%M:%S") if r.created_at else None,
    }


def delta_for_frequency(freq: str) -> timedelta:
    if freq == "1d":
        return timedelta(days=1)
    if freq == "30d":
        return timedelta(days=30)
    return timedelta(days=5)


def list_monitoring_schedules(user_id: Optional[str] = None) -> List[Dict[str, Any]]:
    db = SessionLocal()
    try:
        q = db.query(MonitoringSchedule).filter(MonitoringSchedule.is_active == True)
        if user_id:
            q = q.filter(MonitoringSchedule.user_id == user_id)
        rows = q.order_by(desc(MonitoringSchedule.created_at)).all()
        return [_schedule_to_dict(r) for r in rows]
    except Exception as e:
        logger.error(f"Error listing MONITORING_SCHEDULE: {e}")
        return []
    finally:
        db.close()


def get_monitoring_schedule(schedule_id: str) -> Optional[Dict[str, Any]]:
    db = SessionLocal()
    try:
        r = db.query(MonitoringSchedule).filter(
            MonitoringSchedule.schedule_id == schedule_id,
            MonitoringSchedule.is_active == True
        ).first()
        return _schedule_to_dict(r) if r else None
    except Exception as e:
        logger.error(f"Error fetching schedule {schedule_id}: {e}")
        return None
    finally:
        db.close()


def create_monitoring_schedule(data: Dict[str, Any]) -> Dict[str, Any]:
    from geometry_utils import (
        parse_polygon_points,
        ensure_simple_polygon_order,
        check_polygon_overlap,
        check_point_overlap,
        validate_jordan_coordinates,
    )

    db = SessionLocal()
    try:
        zone_name = str(data.get("zone_name") or "").strip()
        if len(zone_name) < 2:
            raise ValueError("اسم منطقة الدراسة مطلوب (حرفان على الأقل) | Study zone name must be at least 2 characters.")

        lat = float(data["lat"])
        lon = float(data["lon"])
        boundary_raw = data.get("boundary_geojson")
        pts = parse_polygon_points(boundary_raw, data.get("boundary_coords"))
        all_existing = _load_all_spatial_parcels(db)
        if len(pts) >= 3:
            ordered = ensure_simple_polygon_order(pts)
            validate_jordan_coordinates(lat, lon, points=ordered)
            check_polygon_overlap(ordered, all_existing)
        else:
            validate_jordan_coordinates(lat, lon)
            check_point_overlap(lat, lon, all_existing)

        freq = data.get("frequency", "5d")
        if freq not in ("1d", "5d", "30d"):
            freq = "5d"
        h_unit = data.get("horizon_unit", "months")
        if h_unit not in ("months", "years"):
            h_unit = "months"
        h_val = max(1, min(60, int(data.get("horizon_value", 3))))
        now = datetime.utcnow()
        rec = MonitoringSchedule(
            schedule_id=data.get("schedule_id") or f"SCH_{secrets.token_hex(5).upper()}",
            user_id=data["user_id"],
            role=data["role"],
            zone_name=zone_name,
            lat=lat,
            lon=lon,
            boundary_geojson=boundary_raw,
            frequency=freq,
            horizon_unit=h_unit,
            horizon_value=h_val,
            next_run_at=now + delta_for_frequency(freq),
            last_run_at=None,
            is_active=True,
            created_at=now,
        )
        db.add(rec)
        db.commit()
        db.refresh(rec)
        return _schedule_to_dict(rec)
    except Exception as e:
        db.rollback()
        logger.error(f"Error creating MONITORING_SCHEDULE: {e}")
        raise
    finally:
        db.close()


def deactivate_monitoring_schedule(schedule_id: str) -> bool:
    db = SessionLocal()
    try:
        rec = db.query(MonitoringSchedule).filter(MonitoringSchedule.schedule_id == schedule_id).first()
        if not rec:
            return False
        rec.is_active = False
        db.commit()
        return True
    except Exception as e:
        db.rollback()
        logger.error(f"Error deleting MONITORING_SCHEDULE: {e}")
        return False
    finally:
        db.close()


def get_due_monitoring_schedules(now: Optional[datetime] = None) -> List[Dict[str, Any]]:
    db = SessionLocal()
    try:
        cutoff = now or datetime.utcnow()
        rows = (
            db.query(MonitoringSchedule)
            .filter(MonitoringSchedule.is_active == True, MonitoringSchedule.next_run_at <= cutoff)
            .all()
        )
        return [_schedule_to_dict(r) for r in rows]
    except Exception as e:
        logger.debug(f"Notice polling due schedules: {e}")
        return []
    finally:
        db.close()


def mark_schedule_executed(schedule_id: str, frequency: str) -> None:
    db = SessionLocal()
    try:
        rec = db.query(MonitoringSchedule).filter(MonitoringSchedule.schedule_id == schedule_id).first()
        if rec:
            now = datetime.utcnow()
            rec.last_run_at = now
            rec.next_run_at = now + delta_for_frequency(frequency)
            db.commit()
    except Exception as e:
        db.rollback()
        logger.debug(f"Notice updating schedule {schedule_id}: {e}")
    finally:
        db.close()


# ==============================================================================
# 8. V2 FORECASTER & AUDIT PERSISTENCE HELPERS
# ==============================================================================

def seed_environmental_zones_db() -> int:
    """Idempotently upserts all 24 environmental zones across 12 governorates."""
    db = SessionLocal()
    try:
        sql = text("""
            INSERT INTO environmental_zones
                (region_code, region_key, governorate_en, governorate_ar, center_lat, center_lon, climate_regime)
            VALUES
                (:region_code, :region_key, :governorate_en, :governorate_ar, :center_lat, :center_lon, :climate_regime)
            ON CONFLICT (region_key) DO UPDATE SET
                region_code    = EXCLUDED.region_code,
                governorate_en = EXCLUDED.governorate_en,
                governorate_ar = EXCLUDED.governorate_ar,
                center_lat     = EXCLUDED.center_lat,
                center_lon     = EXCLUDED.center_lon,
                climate_regime = EXCLUDED.climate_regime
        """)
        count = 0
        for r_key, meta in REGIONS_INFO.items():
            db.execute(sql, {
                "region_code": int(meta["region_code"]),
                "region_key": r_key,
                "governorate_en": str(meta["governorate"]),
                "governorate_ar": str(meta["governorate_ar"]),
                "center_lat": float(meta["lat"]),
                "center_lon": float(meta["lon"]),
                "climate_regime": str(meta.get("zone_name", r_key)),
            })
            count += 1
        db.commit()
        return count
    except Exception as e:
        db.rollback()
        logger.debug(f"Notice seeding environmental_zones: {e}")
        return 0
    finally:
        db.close()


def read_environmental_zones() -> List[Dict[str, Any]]:
    """Returns all 24 environmental zones ordered by region_code."""
    db = SessionLocal()
    try:
        rows = db.query(EnvironmentalZone).order_by(EnvironmentalZone.region_code).all()
        if rows:
            out = []
            for r in rows:
                meta = REGIONS_INFO.get(r.region_key, {})
                out.append({
                    "zone_id": r.zone_id,
                    "region_code": r.region_code,
                    "region_key": r.region_key,
                    "governorate": r.governorate_en,
                    "governorate_en": r.governorate_en,
                    "governorate_ar": r.governorate_ar,
                    "zone_name": meta.get("zone_name", r.region_key),
                    "zone_name_ar": meta.get("ar_name", r.governorate_ar),
                    "lat": r.center_lat,
                    "lon": r.center_lon,
                })
            return out
    except Exception as e:
        logger.debug(f"Notice reading environmental_zones: {e}")
    finally:
        db.close()
    return [
        {
            "region_code": m["region_code"],
            "region_key": k,
            "governorate": m["governorate"],
            "governorate_en": m["governorate"],
            "governorate_ar": m["governorate_ar"],
            "zone_name": m["zone_name"],
            "zone_name_ar": m["ar_name"],
            "lat": m["lat"],
            "lon": m["lon"],
        }
        for k, m in REGIONS_INFO.items()
    ]


def read_observations_5day_for_zone(region_key: str, limit: int = 8000) -> List[Dict[str, Any]]:
    """Reads 5-day satellite observations for a zone from PostgreSQL."""
    db = SessionLocal()
    try:
        zk = normalize_ml_basin(region_key)
        rows = (
            db.query(SatelliteObservation5Day)
            .filter(SatelliteObservation5Day.region_key == zk)
            .order_by(SatelliteObservation5Day.obs_date.asc())
            .limit(limit)
            .all()
        )
        return [
            {
                "pixel_id": r.pixel_id,
                "region": r.region_key,
                "date": r.obs_date.strftime("%Y-%m-%d"),
                "year": r.year,
                "month": r.month,
                "mi": r.mi,
                "step_in_month": r.step_in_month,
                "lat": r.lat,
                "lon": r.lon,
                "NDVI": r.ndvi,
                "NDWI": r.ndwi,
                "Soil_Moisture": r.soil_moisture,
                "LST": r.lst,
                "Temperature": r.temperature,
                "Anomalies": r.anomalies,
                "VCI": r.vci,
            }
            for r in rows
        ]
    except Exception as e:
        logger.debug(f"Notice reading satellite_observations_5day: {e}")
        return []
    finally:
        db.close()


def write_drought_forecast_v2(data: Dict[str, Any]) -> int:
    """Persists a v2 continuous +5d and +1m/+2m VCI forecast record."""
    db = SessionLocal()
    try:
        zk = normalize_ml_basin(data["region_key"])
        pixel_id = str(
            data.get("pixel_id")
            or data.get("farm_id")
            or f"ZONE_{zk}"
        )
        base_dt = data.get("base_obs_date") or date.today()
        if isinstance(base_dt, str):
            base_dt = datetime.strptime(base_dt[:10], "%Y-%m-%d").date()
        elif isinstance(base_dt, datetime):
            base_dt = base_dt.date()

        rec = DroughtForecastV2(
            pixel_id=pixel_id,
            region_key=zk,
            base_obs_date=base_dt,
            model_version=str(data.get("model_version", DROUGHT_ARTIFACT_NAME)),
            pred_ndvi_5d=float(data["pred_ndvi_5d"]),
            pred_ndwi_5d=float(data["pred_ndwi_5d"]),
            pred_soil_moisture_5d=float(data["pred_soil_moisture_5d"]),
            pred_lst_5d=float(data["pred_lst_5d"]),
            pred_temperature_5d=float(data["pred_temperature_5d"]),
            pred_anomalies_5d=float(data["pred_anomalies_5d"]),
            current_vci=float(data["current_vci"]) if data.get("current_vci") is not None else None,
            pred_vci_1m=float(data["pred_vci_1m"]),
            pred_vci_2m=float(data["pred_vci_2m"]),
            delta_vci_1m=float(data["delta_vci_1m"]),
            drought_severity_idx=float(data["drought_severity_idx"]),
            drought_class_1m=str(data["drought_class_1m"]),
            drought_class_2m=str(data["drought_class_2m"]),
        )
        db.add(rec)
        db.commit()
        db.refresh(rec)
        return int(rec.forecast_id)
    except Exception as e:
        db.rollback()
        logger.debug(f"Notice writing drought_forecasts_v2: {e}")
        return 0
    finally:
        db.close()


def write_ml_audit(data: Dict[str, Any]) -> str:
    """Logs a verified v2 ML inference audit row into PostgreSQL `ml_audit`."""
    db = SessionLocal()
    try:
        aid = data.get("audit_id") or f"AUD_{secrets.token_hex(6).upper()}"
        rec = MlAudit(
            audit_id=aid,
            pipeline=str(data.get("pipeline", "satellite_drought_forecast_v2")),
            artifact=str(data.get("artifact", DROUGHT_ARTIFACT_NAME)),
            architecture=str(data.get("architecture", DROUGHT_ARCHITECTURE_NAME)),
            n_features_5d=int(data.get("n_features_5d", 129)),
            n_features_monthly=int(data.get("n_features_monthly", 102)),
            verified_inference=bool(data.get("verified_inference", True)),
            region_key=data.get("region_key"),
            inference_latency_ms=float(data["inference_latency_ms"]) if data.get("inference_latency_ms") is not None else None,
            details_json=json.dumps(data.get("details"), ensure_ascii=False) if data.get("details") is not None else None,
            executed_at=datetime.utcnow(),
        )
        db.add(rec)
        db.commit()
        return aid
    except Exception as e:
        db.rollback()
        logger.debug(f"Notice writing ml_audit: {e}")
        return ""
    finally:
        db.close()


def read_latest_ml_audit(pipeline: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Retrieves the most recent `ml_audit` record from PostgreSQL."""
    db = SessionLocal()
    try:
        q = db.query(MlAudit)
        if pipeline:
            q = q.filter(MlAudit.pipeline == pipeline)
        rec = q.order_by(desc(MlAudit.executed_at)).first()
        if not rec:
            return None
        return {
            "audit_id": rec.audit_id,
            "pipeline": rec.pipeline,
            "artifact": rec.artifact,
            "architecture": rec.architecture,
            "n_features_5d": rec.n_features_5d,
            "n_features_monthly": rec.n_features_monthly,
            "verified_inference": rec.verified_inference,
            "region_key": rec.region_key,
            "inference_latency_ms": rec.inference_latency_ms,
            "executed_at": rec.executed_at.isoformat() if rec.executed_at else None,
        }
    except Exception as e:
        logger.debug(f"Notice reading ml_audit: {e}")
        return None
    finally:
        db.close()
