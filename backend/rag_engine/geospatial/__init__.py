"""
Division 2: Geospatial & Structured Data Engine (`geospatial`).
Strictly isolated PostgreSQL queries for coordinates, polygons,
weather/satellite metrics, and numerical drought records.
"""

from rag_engine.geospatial.spatial_retriever import (
    SpatialRetriever,
    spatial_retriever,
)

__all__ = ["SpatialRetriever", "spatial_retriever"]
