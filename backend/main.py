"""
Jordan's Eye (عين الأردن) - Backend Main Application Server
Smart Agriculture & Drought Forecasting Web Platform
"""

import os
import sys
import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

# Ensure backend directory is in sys.path regardless of execution working directory
_backend_dir = str(Path(__file__).resolve().parent)
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from fastapi import FastAPI, Request, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse

from config import (
    APP_NAME,
    APP_VERSION,
    APP_DESCRIPTION,
    CORS_ORIGINS,
    PROJECT_ROOT,
    SESSION_SECRET,
    _DEV_SESSION_FALLBACK,
)
# Ensure models/jordans_eye_model.py is imported before any joblib.load(...)
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
import models.jordans_eye_model  # noqa: E402,F401

from db_connection import ensure_baseline_schema, bootstrap_admin_account
from api_routes import router as api_router, run_due_schedules_once
from satellite_service import satellite_service
from disease_service import leaf_disease_service

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("jordans_eye.main")

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"


async def _satellite_scheduler_loop():
    """Lightweight background loop executing due satellite telemetry captures."""
    while True:
        await asyncio.sleep(60)
        try:
            executed = await asyncio.to_thread(run_due_schedules_once)
            if executed:
                logger.info(f"Automated satellite scheduler captured {executed} zone reading(s) into PIXEL_LIVE.")
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.debug(f"Scheduler loop notice: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup hook: bound CPU threads & verify singleton models loaded once
    try:
        import torch
        torch_threads = int(os.getenv("TORCH_NUM_THREADS", "2"))
        torch.set_num_threads(max(1, torch_threads))
    except Exception:
        pass

    leaf_disease_service.ensure_loaded()
    logger.info("Initializing Jordan's Eye Web Platform Engine (عين الأردن)...")
    logger.info(
        "Active Drought Model: %s | version=%s | architecture=%s",
        satellite_service.artifact_meta.get("artifact_name"),
        satellite_service.artifact_meta.get("version"),
        satellite_service.artifact_meta.get("architecture"),
    )
    logger.info(
        "Active Plant Disease Model: %s | version=%s | disease_classes=%d | crop_classes=%d",
        leaf_disease_service.backbone_name,
        leaf_disease_service.model_version,
        len(leaf_disease_service.disease_classes),
        len(leaf_disease_service.crop_classes),
    )
    if os.getenv("FLY_APP_NAME") and SESSION_SECRET == _DEV_SESSION_FALLBACK:
        logger.critical(
            "SECURITY WARNING: SESSION_SECRET is using the development fallback in a Fly.io environment. "
            "Set a strong SESSION_SECRET via `fly secrets set`."
        )
    try:
        ensure_baseline_schema()
        logger.info("Database connection and schema verified.")
        # Bootstrap default admin account if not already present
        bootstrap_admin_account()
    except Exception as e:
        logger.warning(f"Database startup notice: {e}")
    scheduler_task = asyncio.create_task(_satellite_scheduler_loop())
    warmup_task = asyncio.create_task(asyncio.to_thread(leaf_disease_service.warmup))
    yield
    # Shutdown hook
    for bg_task in (scheduler_task, warmup_task):
        bg_task.cancel()
        try:
            await bg_task
        except asyncio.CancelledError:
            pass
    logger.info("Shutting down Jordan's Eye Web Platform Engine.")


app = FastAPI(
    title=APP_NAME,
    description=APP_DESCRIPTION,
    version=APP_VERSION,
    lifespan=lifespan
)

_ALLOWED_STATIC_EXTS = {
    ".html", ".css", ".js", ".mjs", ".map",
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".ico",
    ".woff", ".woff2", ".ttf", ".otf",
    ".mtl", ".obj",
}

_CSP_HEADER = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline' https://accounts.google.com https://apis.google.com; "
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src 'self' https://fonts.gstatic.com data:; "
    "img-src 'self' data: blob: https:; "
    "connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com "
    "https://api.open-meteo.com https://api.bigdatacloud.net https://earthengine.googleapis.com "
    "https://*.tile.openstreetmap.org https://server.arcgisonline.com; "
    "frame-src 'self' https://accounts.google.com; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self' https://accounts.google.com"
)


# Mandatory Security Headers Middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "geolocation=(self), camera=(self), microphone=()"
    response.headers["Content-Security-Policy"] = _CSP_HEADER
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
    if proto == "https":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled exception on {request.method} {request.url.path}: {exc}", exc_info=True)
    return JSONResponse(status_code=500, content={"detail": "Internal server error."})


# Configure CORS for Web Frontend and local Flutter web dev ports
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount API Router
app.include_router(api_router)


# ==============================================================================
# FRONTEND STATIC MOUNTING & HTML ROUTING
# ==============================================================================

def _resolve_safe_frontend_file(rel_path: str) -> Path:
    """Resolves a relative path strictly inside FRONTEND_DIR, blocking dotfiles and traversal."""
    cleaned = (rel_path or "").lstrip("/").replace("\\", "/")
    parts = [p for p in cleaned.split("/") if p]
    if not parts or any(p in (".", "..") or p.startswith(".") for p in parts):
        raise HTTPException(status_code=404, detail="File not found")
    frontend_root = FRONTEND_DIR.resolve()
    candidate = (frontend_root / "/".join(parts)).resolve()
    if not candidate.is_relative_to(frontend_root) or not candidate.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return candidate


if FRONTEND_DIR.exists():
    css_dir = FRONTEND_DIR / "css"
    if css_dir.exists():
        app.mount("/css", StaticFiles(directory=str(css_dir)), name="css")

    js_dir = FRONTEND_DIR / "js"
    if js_dir.exists():
        app.mount("/js", StaticFiles(directory=str(js_dir)), name="js")

    vendor_dir = FRONTEND_DIR / "vendor"
    if vendor_dir.exists():
        app.mount("/vendor", StaticFiles(directory=str(vendor_dir)), name="vendor")

    assets_dir = FRONTEND_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/", include_in_schema=False)
    async def serve_index():
        index_file = FRONTEND_DIR / "index.html"
        if index_file.exists():
            return FileResponse(index_file)
        return {"system": APP_NAME, "status": "Frontend not found"}

    @app.get("/{page_name}.html", include_in_schema=False)
    async def serve_html_page(page_name: str):
        page_path = _resolve_safe_frontend_file(f"{page_name}.html")
        return FileResponse(page_path)

    @app.get("/{static_file:path}", include_in_schema=False)
    async def serve_root_fallback(static_file: str):
        # Prevent intercepting API routes
        if static_file.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        file_path = _resolve_safe_frontend_file(static_file)
        if file_path.suffix.lower() not in _ALLOWED_STATIC_EXTS:
            raise HTTPException(status_code=404, detail="File not found")
        return FileResponse(file_path)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)