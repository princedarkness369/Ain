"""
Jordan's Eye (عين الأردن) - Backend Main Application Server
Smart Agriculture & Drought Forecasting Web Platform
"""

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
from fastapi.responses import FileResponse

from config import (
    APP_NAME,
    APP_VERSION,
    APP_DESCRIPTION,
    CORS_ORIGINS
)
from db_connection import ensure_baseline_schema, bootstrap_admin_account
from api_routes import router as api_router, run_due_schedules_once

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
    # Startup hook
    logger.info("Initializing Jordan's Eye Web Platform Engine (عين الأردن)...")
    try:
        ensure_baseline_schema()
        logger.info("Database connection and schema verified.")
        # Bootstrap default admin account if not already present
        bootstrap_admin_account()
    except Exception as e:
        logger.warning(f"Database startup notice: {e}")
    scheduler_task = asyncio.create_task(_satellite_scheduler_loop())
    yield
    # Shutdown hook
    scheduler_task.cancel()
    try:
        await scheduler_task
    except asyncio.CancelledError:
        pass
    logger.info("Shutting down Jordan's Eye Web Platform Engine.")


app = FastAPI(
    title=APP_NAME,
    description=APP_DESCRIPTION,
    version=APP_VERSION,
    lifespan=lifespan
)

# Mandatory Security Headers Middleware (X-Frame-Options: DENY, X-Content-Type-Options: nosniff)
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-XSS-Protection"] = "1; mode=block"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


# Configure CORS specifically for Web Frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount API Router
app.include_router(api_router)


# ==============================================================================
# FRONTEND STATIC MOUNTING & HTML ROUTING
# ==============================================================================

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
        page_path = FRONTEND_DIR / f"{page_name}.html"
        if page_path.exists():
            return FileResponse(page_path)
        raise HTTPException(status_code=404, detail="Page not found")

    @app.get("/{static_file:path}", include_in_schema=False)
    async def serve_root_fallback(static_file: str):
        # Prevent intercepting API routes
        if static_file.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        file_path = FRONTEND_DIR / static_file
        if file_path.is_file() and file_path.exists():
            return FileResponse(file_path)
        raise HTTPException(status_code=404, detail="File not found")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)