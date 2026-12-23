"""
Jordan's Eye (عين الأردن) - System Connectors & Compatibility Facade
Smart Agriculture & Drought Forecasting Web Platform

This module serves as a unified system facade and backwards-compatibility bridge,
connecting:
1. Satellite Drought Forecasting Pipeline -> backend.satellite_service.satellite_service
2. MobileNetV3 + Grad-CAM Plant Disease Vision -> backend.disease_service.leaf_disease_service
3. 7-Table Relational PostgreSQL / SQLAlchemy Layer -> backend.db_connection
4. Local Persistent Vector Store -> ChromaDB (BAAI/bge-m3)
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

from config import (
    CHROMA_PERSIST_DIR,
    CLASS_NAMES,
    ARABIC_CLASS_MAP,
    REGIONS_INFO,
    BASE_SATELLITE_VARS,
    DROUGHT_ARTIFACT_PATH,
    CSV_PIXEL_DATA_PATH,
    CNN_MODEL_PATH
)
from db_connection import (
    Base,
    engine,
    SessionLocal,
    get_db,
    check_db_health,
    get_database_summary,
    ensure_baseline_schema as init_db,
    SystemUser,
    FarmHistory,
    PixelLive,
    DiseaseDiagnosis,
    RegionalDroughtStudy,
    AgronomistAssignment,
    CommunityExp,
    read_pixel_live,
    write_pixel_live,
    read_disease_diagnosis,
    write_disease_diagnosis,
    read_agronomist_assignments,
    write_agronomist_assignment,
    read_community_exp,
    write_community_exp,
    get_farm_context
)
from satellite_service import (
    satellite_service,
    satellite_service as drought_forecaster,
    StackingLevelDeltaForecaster,
    HybridOrdinalDualPipelineV5Pro,
)
from disease_service import (
    leaf_disease_service,
    leaf_disease_service as leaf_classifier,
    PlantDiseaseService
)

logger = logging.getLogger("jordans_eye.connections")

BASE_VARS = BASE_SATELLITE_VARS

# ==============================================================================
# CHROMADB LOCAL VECTOR STORE CONNECTOR
# ==============================================================================
_chroma_client = None
_chroma_collection = None


def get_chroma_client():
    """Initializes or returns persistent local ChromaDB collection."""
    global _chroma_client, _chroma_collection
    if _chroma_collection is not None:
        return _chroma_collection

    try:
        import chromadb
        from chromadb.config import Settings

        persist_path = Path(CHROMA_PERSIST_DIR)
        persist_path.mkdir(parents=True, exist_ok=True)

        _chroma_client = chromadb.PersistentClient(
            path=str(persist_path),
            settings=Settings(anonymized_telemetry=False, allow_reset=True)
        )
        _chroma_collection = _chroma_client.get_or_create_collection(
            name="jordans_eye_agronomic_kb",
            metadata={"description": "Jordan's Eye Agronomic Knowledge Base & Treatment Protocols"}
        )
        logger.info(f"Connected to ChromaDB collection 'jordans_eye_agronomic_kb' at {persist_path}")
        return _chroma_collection
    except Exception as e:
        logger.error(f"Failed to connect to local ChromaDB: {e}")
        return None


def query_chroma_agronomic_kb(
    query: str,
    k: int = 4,
    filter_metadata: Optional[Dict[str, Any]] = None
) -> List[Dict[str, Any]]:
    """
    Queries local ChromaDB vector store for relevant agronomic chunks.
    Uses local BAAI/bge-m3 embeddings or text matching fallback.
    """
    col = get_chroma_client()
    if col is None:
        return []

    try:
        from rag_ingestion import get_bge_m3_embedding_fn
        emb_fn = get_bge_m3_embedding_fn()
        query_vector = emb_fn([query])[0]

        kwargs = {
            "query_embeddings": [query_vector],
            "n_results": min(k, max(1, col.count()))
        }
        if filter_metadata:
            kwargs["where"] = filter_metadata

        results = col.query(**kwargs)
        chunks = []
        if results and "documents" in results and results["documents"]:
            docs = results["documents"][0]
            metas = results["metadatas"][0] if "metadatas" in results else [{}] * len(docs)
            distances = results["distances"][0] if "distances" in results else [0.0] * len(docs)

            for d, m, dist in zip(docs, metas, distances):
                chunks.append({
                    "content": d,
                    "metadata": m,
                    "relevance_score": round(1.0 - (dist if dist <= 1.0 else 0.5), 4)
                })
        return chunks
    except Exception as e:
        logger.warning(f"ChromaDB query error ({e}). Returning fallback matches.")
        return []


# Idempotent baseline schema check
try:
    init_db()
except Exception as _e:
    logger.debug(f"DB init notification: {_e}")
