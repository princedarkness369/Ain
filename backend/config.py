"""
Jordan's Eye (عين الأردن) - Centralized Configuration
Smart Agriculture & Drought Forecasting Web Platform
Strict Wiring & Pass-Through Architecture
"""

import base64
import json
import os
import tempfile
from pathlib import Path
from typing import List, Optional
from dotenv import load_dotenv

# ==============================================================================
# BASE DIRECTORIES
# ==============================================================================
BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
MODEL_DS_DIR = PROJECT_ROOT

# Load environment variables from .env if present
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv(BACKEND_DIR / ".env")

# ==============================================================================
# APPLICATION METADATA
# ==============================================================================
APP_NAME = "Jordan's Eye Engine (عين الأردن)"
APP_VERSION = "2.2.0"
APP_DESCRIPTION = (
    "Production Web Backend & ML/RAG Orchestration Layer for Jordan's Eye (عين الأردن). "
    "Strict pass-through routing for trained Multi-Rate Satellite Drought Forecasting models, "
    "trained MobileNetV3 Plant Disease Vision, PostgreSQL 7-Table Database, and Local Qwen RAG."
)

# ==============================================================================
# SECURITY & AUTHENTICATION SECRETS (Loaded from .env)
# ==============================================================================
DEFAULT_ADMIN_PASSWORD = os.getenv("DEFAULT_ADMIN_PASSWORD", "Admin@JordanEye2026!")
_DEV_SESSION_FALLBACK = "je_sec_key_2026_jordan_eye_local_hmac"
SESSION_SECRET = os.getenv(
    "SESSION_SECRET",
    os.getenv("SESSION_SECRET_KEY", _DEV_SESSION_FALLBACK)
)
SESSION_SECRET_KEY = SESSION_SECRET

# Google OAuth 2.0 Configuration (Loaded strictly from .env)
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "").strip()
GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
GOOGLE_REDIRECT_URI = os.getenv("GOOGLE_REDIRECT_URI", "").strip()

# ==============================================================================
# WEB PLATFORM & CORS CONFIGURATION
# ==============================================================================
_DEFAULT_CORS_ORIGINS: List[str] = [
    "https://jordans-eye.fly.dev",
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:8000",
    "http://localhost:8080",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:8000",
    "http://127.0.0.1:8080",
]
_EXTRA_CORS_ORIGINS: List[str] = [
    origin.strip()
    for origin in os.getenv("CORS_EXTRA_ORIGINS", "").split(",")
    if origin.strip()
]
CORS_ORIGINS: List[str] = list(dict.fromkeys(_DEFAULT_CORS_ORIGINS + _EXTRA_CORS_ORIGINS))

# ==============================================================================
# GOOGLE EARTH ENGINE (GEE) KEY RESOLUTION (Fly.io B64 Secret + Local Key File)
# ==============================================================================
GEE_KEY_FILE = os.getenv("GEE_KEY_FILE", "").strip()


def get_gee_key_path() -> Optional[str]:
    """
    Resolves the Google Earth Engine service account JSON key path.
    - On Fly.io: decodes GEE_KEY_JSON_B64 from environment variables into a
      temporary JSON file and returns its path.
    - Locally: falls back to GEE_KEY_FILE (or GOOGLE_APPLICATION_CREDENTIALS).
    """
    key_b64 = os.getenv("GEE_KEY_JSON_B64", "").strip()
    if key_b64:
        try:
            decoded = base64.b64decode(key_b64)
            json.loads(decoded.decode("utf-8"))
            tmp_path = Path(tempfile.gettempdir()) / "jordans_eye_gee_key.json"
            if not tmp_path.exists() or tmp_path.read_bytes() != decoded:
                tmp_path.write_bytes(decoded)
                try:
                    os.chmod(tmp_path, 0o600)
                except OSError:
                    pass
            return str(tmp_path)
        except Exception as exc:
            raise ValueError(f"Invalid GEE_KEY_JSON_B64 environment variable: {exc}") from exc

    local_key = (
        os.getenv("GEE_KEY_FILE", "").strip()
        or GEE_KEY_FILE
        or os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    )
    if not local_key:
        return None
    p = Path(local_key)
    if p.exists():
        return str(p)
    rel = PROJECT_ROOT / local_key
    if rel.exists():
        return str(rel)
    return local_key


def normalize_database_url(url: str) -> str:
    """Normalizes Fly.io/Heroku postgres:// URLs to SQLAlchemy-compatible postgresql://."""
    cleaned = (url or "").strip()
    if cleaned.startswith("postgres://"):
        return "postgresql://" + cleaned[len("postgres://"):]
    return cleaned


# ==============================================================================
# DATABASE CONFIGURATION (PostgreSQL 7-Table Schema)
# ==============================================================================
POSTGRES_URL = normalize_database_url(
    os.getenv(
        "POSTGRES_URL",
        "postgresql://postgres:123456@localhost:5432/jordans_eye_db"
    )
)
DATABASE_URL = normalize_database_url(
    os.getenv("DATABASE_URL") or POSTGRES_URL
)

DB_POOL_SIZE = int(os.getenv("DB_POOL_SIZE", "10"))
DB_MAX_OVERFLOW = int(os.getenv("DB_MAX_OVERFLOW", "20"))
DB_POOL_TIMEOUT = int(os.getenv("DB_POOL_TIMEOUT", "30"))

# ==============================================================================
# LOCAL LLM & EMBEDDING CONFIGURATION (Ollama & HuggingFace)
# ==============================================================================
OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_LLM_MODEL = os.getenv("OLLAMA_LLM_MODEL", "qwen2.5:7b")
OLLAMA_VISION_MODEL = os.getenv("OLLAMA_VISION_MODEL", "qwen2-vl:7b")

EMBEDDING_MODEL_NAME = os.getenv("EMBEDDING_MODEL_NAME", "BAAI/bge-m3")
CHROMA_PERSIST_DIR = os.getenv("CHROMA_PERSIST_DIR", str(BACKEND_DIR / "chroma_db"))
RAG_DOCUMENTS_DIR = os.getenv("RAG_DOCUMENTS_DIR", str(BACKEND_DIR / "rag_documents"))

# ==============================================================================
# ML MODEL ARTIFACT PATHS & RESOLUTION (Fail loudly if missing)
# ==============================================================================
def resolve_file(candidates: List[Path], fallback_name: str) -> Path:
    for candidate in candidates:
        if candidate.exists():
            return candidate.resolve()
    return candidates[0]

DROUGHT_ARTIFACT_CANDIDATES = [
    PROJECT_ROOT / "models" / "jordans_eye_v5pro_gee_30d_all12.joblib",
    PROJECT_ROOT / "jordans_eye_v5pro_gee_30d_all12.joblib",
    BACKEND_DIR / "models" / "jordans_eye_v5pro_gee_30d_all12.joblib",
    Path("jordans_eye_v5pro_gee_30d_all12.joblib"),
]
DROUGHT_ARTIFACT_PATH = resolve_file(DROUGHT_ARTIFACT_CANDIDATES, "jordans_eye_v5pro_gee_30d_all12.joblib")
DROUGHT_ARTIFACT_NAME = "jordans_eye_v5pro_gee_30d_all12.joblib"
DROUGHT_VERSION = "v5pro_causal_gee_30d_all12"
DROUGHT_ARCHITECTURE_NAME = "HybridOrdinalDualPipelineV5Pro (v5-Pro Causal GEE)"

CSV_DIR_CANDIDATES = [
    PROJECT_ROOT / "datasets" / "Jordans_Eye_12Gov_Data-20261211T175201Z-1-001" / "Jordans_Eye_12Gov_Data",
    PROJECT_ROOT / "datasets" / "Jordans_Eye_12Gov_Data",
    BACKEND_DIR / "data" / "Jordans_Eye_12Gov_Data",
]
CSV_DATA_DIR = resolve_file(CSV_DIR_CANDIDATES, "Jordans_Eye_12Gov_Data")

CSV_DATA_CANDIDATES = [
    CSV_DATA_DIR,
    PROJECT_ROOT / "datasets" / "Jordan_3Regions_5Day_10m_FINAL_2022_2026.csv",
    BACKEND_DIR / "data" / "Jordan_3Regions_5Day_10m_FINAL_2022_2026.csv",
]
CSV_PIXEL_DATA_PATH = resolve_file(CSV_DATA_CANDIDATES, "Jordans_Eye_12Gov_Data")

CNN_MODEL_CANDIDATES = [
    PROJECT_ROOT / "models" / "plant_disease_first_best.keras",
    PROJECT_ROOT / "plant_disease_first_best.keras",
    BACKEND_DIR / "models" / "plant_disease_first_best.keras",
    Path("plant_disease_first_best.keras"),
]
CNN_MODEL_PATH = resolve_file(CNN_MODEL_CANDIDATES, "plant_disease_first_best.keras")
PLANT_CLASS_MAPPINGS_PATH = resolve_file(
    [
        PROJECT_ROOT / "models" / "class_mappings.json",
        BACKEND_DIR / "models" / "class_mappings.json",
    ],
    "class_mappings.json",
)

# ==============================================================================
# DOMAIN REGIONAL METADATA (12 Governorates / 24 Environmental Zones)
# Sorted alphabetically by region_key so region_code == 0..23 matches training!
# ==============================================================================
REGIONS_INFO = {
    "Ajloun_Kufranjah": {
        "region_code": 0,
        "governorate": "Ajloun",
        "governorate_ar": "عجلون",
        "zone_name": "Kufranjah",
        "ar_name": "عجلون - كفرنجة",
        "district": "عجلون",
        "lat": 32.28520,
        "lon": 35.68911,
    },
    "Ajloun_Ras_Munif": {
        "region_code": 1,
        "governorate": "Ajloun",
        "governorate_ar": "عجلون",
        "zone_name": "Ras Munif",
        "ar_name": "عجلون - رأس منيف",
        "district": "عجلون",
        "lat": 32.36984,
        "lon": 35.78692,
    },
    "Amman_Muwaqqar": {
        "region_code": 2,
        "governorate": "Amman",
        "governorate_ar": "عمّان",
        "zone_name": "Muwaqqar",
        "ar_name": "عمّان - الموقر",
        "district": "عمّان",
        "lat": 31.81290,
        "lon": 36.12947,
    },
    "Amman_Naour_Hisban": {
        "region_code": 3,
        "governorate": "Amman",
        "governorate_ar": "عمّان",
        "zone_name": "Naour & Hisban",
        "ar_name": "عمّان - ناعور وحسبان",
        "district": "عمّان",
        "lat": 31.82656,
        "lon": 35.80653,
    },
    "Aqaba_Disi_Wadi_Rum": {
        "region_code": 4,
        "governorate": "Aqaba",
        "governorate_ar": "العقبة",
        "zone_name": "Disi & Wadi Rum",
        "ar_name": "العقبة - الديسي ووادي رم",
        "district": "العقبة",
        "lat": 29.63893,
        "lon": 35.53678,
    },
    "Aqaba_Wadi_Araba": {
        "region_code": 5,
        "governorate": "Aqaba",
        "governorate_ar": "العقبة",
        "zone_name": "Wadi Araba",
        "ar_name": "العقبة - وادي عربة",
        "district": "العقبة",
        "lat": 30.15809,
        "lon": 35.21422,
    },
    "Balqa_Deir_Alla": {
        "region_code": 6,
        "governorate": "Balqa",
        "governorate_ar": "البلقاء",
        "zone_name": "Deir Alla",
        "ar_name": "البلقاء - دير علا (الأغوار الوسطى)",
        "district": "البلقاء",
        "lat": 32.18678,
        "lon": 35.59644,
    },
    "Balqa_Salt_Highlands": {
        "region_code": 7,
        "governorate": "Balqa",
        "governorate_ar": "البلقاء",
        "zone_name": "Salt Highlands",
        "ar_name": "البلقاء - مرتفعات السلط",
        "district": "البلقاء",
        "lat": 32.06968,
        "lon": 35.72778,
    },
    "Irbid_Bani_Kinanah": {
        "region_code": 8,
        "governorate": "Irbid",
        "governorate_ar": "إربد",
        "zone_name": "Bani Kinanah",
        "ar_name": "إربد - بني كنانة",
        "district": "إربد",
        "lat": 32.66175,
        "lon": 35.82208,
    },
    "Irbid_Wadi_Rayan": {
        "region_code": 9,
        "governorate": "Irbid",
        "governorate_ar": "إربد",
        "zone_name": "Wadi Rayan",
        "ar_name": "إربد - وادي الريان (الأغوار الشمالية)",
        "district": "إربد",
        "lat": 32.39283,
        "lon": 35.58720,
    },
    "Jerash_Burma": {
        "region_code": 10,
        "governorate": "Jerash",
        "governorate_ar": "جرش",
        "zone_name": "Burma",
        "ar_name": "جرش - برما",
        "district": "جرش",
        "lat": 32.22186,
        "lon": 35.77708,
    },
    "Jerash_Suf": {
        "region_code": 11,
        "governorate": "Jerash",
        "governorate_ar": "جرش",
        "zone_name": "Suf",
        "ar_name": "جرش - سوف",
        "district": "جرش",
        "lat": 32.31438,
        "lon": 35.84819,
    },
    "Karak_Ghor_Safi": {
        "region_code": 12,
        "governorate": "Karak",
        "governorate_ar": "الكرك",
        "zone_name": "Ghor Al-Safi",
        "ar_name": "الكرك - غور الصافي",
        "district": "الكرك",
        "lat": 31.03969,
        "lon": 35.47188,
    },
    "Karak_Rabba_Plains": {
        "region_code": 13,
        "governorate": "Karak",
        "governorate_ar": "الكرك",
        "zone_name": "Rabba Plains",
        "ar_name": "الكرك - سهول الربة",
        "district": "الكرك",
        "lat": 31.28512,
        "lon": 35.73756,
    },
    "Maan_Jafr_Basin": {
        "region_code": 14,
        "governorate": "Maan",
        "governorate_ar": "معان",
        "zone_name": "Jafr Basin",
        "ar_name": "معان - حوض الجفر",
        "district": "معان",
        "lat": 30.30902,
        "lon": 36.15694,
    },
    "Maan_Shoubak": {
        "region_code": 15,
        "governorate": "Maan",
        "governorate_ar": "معان",
        "zone_name": "Shoubak",
        "ar_name": "معان - الشوبك",
        "district": "معان",
        "lat": 30.50855,
        "lon": 35.55148,
    },
    "Madaba_Plains": {
        "region_code": 16,
        "governorate": "Madaba",
        "governorate_ar": "مادبا",
        "zone_name": "Madaba Plains",
        "ar_name": "مادبا - سهول مادبا",
        "district": "مادبا",
        "lat": 31.60524,
        "lon": 35.77981,
    },
    "Madaba_Wadi_Mujib": {
        "region_code": 17,
        "governorate": "Madaba",
        "governorate_ar": "مادبا",
        "zone_name": "Wadi Mujib",
        "ar_name": "مادبا - وادي الموجب",
        "district": "مادبا",
        "lat": 31.50705,
        "lon": 35.60569,
    },
    "Mafraq_Khaldiyah": {
        "region_code": 18,
        "governorate": "Mafraq",
        "governorate_ar": "المفرق",
        "zone_name": "Khaldiyah",
        "ar_name": "المفرق - الخالدية",
        "district": "المفرق",
        "lat": 32.18115,
        "lon": 36.27042,
    },
    "Mafraq_Safawi_Badia": {
        "region_code": 19,
        "governorate": "Mafraq",
        "governorate_ar": "المفرق",
        "zone_name": "Safawi Badia",
        "ar_name": "المفرق - الصفاوي (البادية الشمالية)",
        "district": "المفرق",
        "lat": 32.18087,
        "lon": 37.14020,
    },
    "Tafilah_Dana_Highlands": {
        "region_code": 20,
        "governorate": "Tafilah",
        "governorate_ar": "الطفيلة",
        "zone_name": "Dana Highlands",
        "ar_name": "الطفيلة - مرتفعات ضانا",
        "district": "الطفيلة",
        "lat": 30.71747,
        "lon": 35.61280,
    },
    "Tafilah_Ghor_Fifa": {
        "region_code": 21,
        "governorate": "Tafilah",
        "governorate_ar": "الطفيلة",
        "zone_name": "Ghor Fifa",
        "ar_name": "الطفيلة - غور فيفا",
        "district": "الطفيلة",
        "lat": 30.95287,
        "lon": 35.45179,
    },
    "Zarqa_Azraq_Oasis": {
        "region_code": 22,
        "governorate": "Zarqa",
        "governorate_ar": "الزرقاء",
        "zone_name": "Azraq Oasis",
        "ar_name": "الزرقاء - واحة الأزرق",
        "district": "الزرقاء",
        "lat": 31.84545,
        "lon": 36.82828,
    },
    "Zarqa_Dulail": {
        "region_code": 23,
        "governorate": "Zarqa",
        "governorate_ar": "الزرقاء",
        "zone_name": "Al-Dulail",
        "ar_name": "الزرقاء - الظليل",
        "district": "الزرقاء",
        "lat": 32.12569,
        "lon": 36.29177,
    },
}

REGION_CODE_MAP = {k: v["region_code"] for k, v in REGIONS_INFO.items()}

LEGACY_REGION_ALIASES = {
    "Deir_Alla": "Balqa_Deir_Alla",
    "Wadi_Araba": "Aqaba_Wadi_Araba",
    "Wadi_Rayan": "Irbid_Wadi_Rayan",
}

CLASS_NAMES = [
    "Extreme_Drought",
    "Severe_Drought",
    "Moderate_Drought",
    "Normal_Condition",
    "Optimal_Vegetation"
]

BASE_5D_VARS = [
    "NDVI",
    "NDWI",
    "Soil_Moisture",
    "LST",
    "Temperature",
    "Anomalies"
]

BASE_SATELLITE_VARS = [
    "VCI",
    "NDVI",
    "NDWI",
    "Soil_Moisture",
    "LST",
    "Temperature",
    "Anomalies"
]

ARABIC_CLASS_MAP = {
    "Extreme_Drought": "جفاف شديد جداً (حالة إنذار حرج)",
    "Severe_Drought": "جفاف شديد (تنبيه ميداني عاجل)",
    "Moderate_Drought": "إجهاد مائي متوسط (مراقبة مستمرة)",
    "Normal_Condition": "نمو طبيعي ومعتدل (آمن)",
    "Optimal_Vegetation": "غطاء نباتي ممتاز ومثالي"
}


def classify_vci_drought(vci_value: float) -> dict:
    """
    Deterministic drought classification and severity index derived from continuous VCI [0..100]:
      - VCI < 20  -> Extreme_Drought
      - VCI < 35  -> Severe_Drought
      - VCI < 50  -> Moderate_Drought
      - VCI < 65  -> Normal_Condition
      - VCI >= 65 -> Optimal_Vegetation
    """
    v = max(0.0, min(100.0, float(vci_value)))
    if v < 20.0:
        cls = "Extreme_Drought"
    elif v < 35.0:
        cls = "Severe_Drought"
    elif v < 50.0:
        cls = "Moderate_Drought"
    elif v < 65.0:
        cls = "Normal_Condition"
    else:
        cls = "Optimal_Vegetation"
    return {
        "vci": round(v, 2),
        "severity_index": round(100.0 - v, 2),
        "drought_class": cls,
        "drought_class_ar": ARABIC_CLASS_MAP.get(cls, cls),
    }
