"""
Jordan's Eye (عين الأردن) - Modular Two-Division Multimodal RAG Engine
=====================================================================

Division 1 (`docs_vision`):
    Standardized Markdown documentation & multimodal image knowledge base
    embedded via BAAI/bge-m3 into ChromaDB (`docs_multimodal_collection`).

Division 2 (`geospatial`):
    Strict PostgreSQL-only geospatial & telemetry retriever (coordinates,
    polygon boundaries, weather metrics, and numerical drought records).

Unified Router (`router.py`):
    Intent & Query Router dispatching to Division 1, Division 2, or Hybrid merge.
"""

from rag_engine.router import UnifiedRagRouter, unified_rag_router

__all__ = ["UnifiedRagRouter", "unified_rag_router"]
