"""
Jordan's Eye (عين الأردن) - Unified Platform Runner
Runs both Frontend & Backend together on http://127.0.0.1:8000
"""
import sys
import os
from pathlib import Path

# Add backend directory to path
ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
sys.path.insert(0, str(BACKEND_DIR))
sys.path.insert(0, str(ROOT_DIR))

import uvicorn

if __name__ == "__main__":
    print("=" * 70)
    print("  Starting Jordan's Eye Platform (عين الأردن)")
    print("  Unified Frontend + Backend Server")
    print("  Web Interface: http://127.0.0.1:8000")
    print("  API Docs:      http://127.0.0.1:8000/docs")
    print("=" * 70)
    uvicorn.run("backend.main:app", host="127.0.0.1", port=8000, reload=True)

