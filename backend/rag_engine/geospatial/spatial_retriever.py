"""
Division 2 - Geospatial & Structured Data Engine (`spatial_retriever.py`)
========================================================================
Strict separation from unstructured text chunks:
  - Queries PostgreSQL directly with parameterized SQL / SQLAlchemy queries.
  - Handles coordinates (`lat`, `lon`), `polygon_id` (mapped to `FARM_HISTORY.farm_id`),
    and `region` names.
  - Returns exact structured JSON records without LLM hallucination.
"""

from __future__ import annotations

import json
import logging
import math
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text

from config import REGIONS_INFO
from db_connection import SessionLocal, normalize_region
from geometry_utils import (
    compute_polygon_centroid_and_area,
    parse_polygon_points,
    point_in_polygon_xy,
    _polygon_to_xy,
    _to_local_xy,
)
from satellite_service import is_within_jordan_domain

logger = logging.getLogger("jordans_eye.rag_engine.spatial_retriever")


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2.0 * r * math.asin(min(1.0, math.sqrt(a))), 3)


def _nearest_basin(lat: float, lon: float) -> str:
    best_basin = "Deir_Alla"
    best_dist = float("inf")
    for basin, meta in REGIONS_INFO.items():
        d = _haversine_km(lat, lon, float(meta["lat"]), float(meta["lon"]))
        if d < best_dist:
            best_dist = d
            best_basin = basin
    return best_basin


def _serialize_dt(val: Any) -> Optional[str]:
    if val is None:
        return None
    if hasattr(val, "strftime"):
        return val.strftime("%Y-%m-%d %H:%M:%S")
    return str(val)


def _serialize_date(val: Any) -> Optional[str]:
    if val is None:
        return None
    if hasattr(val, "strftime"):
        return val.strftime("%Y-%m-%d")
    return str(val)


class SpatialRetriever:
    """
    Deterministic PostgreSQL Geospatial Retriever (Division 2).
    Never reads from ChromaDB or calls any generative model.
    """

    def _query_farm_by_polygon_id(self, db, polygon_id: str) -> Optional[Dict[str, Any]]:
        row = db.execute(
            text(
                """
                SELECT farm_id, owner_id, farm_name, region, center_lat, center_lon,
                       area_dunums, crop_type, soil_type, irrigation_type,
                       boundary_geojson, is_locked, created_at
                FROM "FARM_HISTORY"
                WHERE farm_id = :polygon_id
                LIMIT 1
                """
            ),
            {"polygon_id": polygon_id},
        ).mappings().first()

        if not row:
            return None

        pts = parse_polygon_points(boundary_geojson=row["boundary_geojson"])
        c_lat, c_lon, area_m2, dunums = compute_polygon_centroid_and_area(pts) if len(pts) >= 3 else (None, None, None, None)
        return {
            "polygon_id": row["farm_id"],
            "farm_id": row["farm_id"],
            "farm_name": row["farm_name"],
            "region": row["region"],
            "center_lat": float(row["center_lat"]),
            "center_lon": float(row["center_lon"]),
            "area_dunums": float(row["area_dunums"]) if row["area_dunums"] is not None else dunums,
            "area_m2": area_m2,
            "crop_type": row["crop_type"],
            "soil_type": row["soil_type"],
            "irrigation_type": row["irrigation_type"],
            "is_locked": bool(row["is_locked"]) if row["is_locked"] is not None else False,
            "vertex_count": len(pts),
            "boundary_coords": [[p[0], p[1]] for p in pts],
            "created_at": _serialize_dt(row["created_at"]),
        }

    def _find_farms_near_coords(
        self,
        db,
        lat: float,
        lon: float,
        search_deg: float = 0.08,
        limit: int = 5,
    ) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]]]:
        """Finds any polygon containing (lat, lon) and nearest registered farms."""
        rows = db.execute(
            text(
                """
                SELECT farm_id, owner_id, farm_name, region, center_lat, center_lon,
                       area_dunums, crop_type, soil_type, irrigation_type,
                       boundary_geojson, is_locked, created_at
                FROM "FARM_HISTORY"
                WHERE center_lat BETWEEN :min_lat AND :max_lat
                  AND center_lon BETWEEN :min_lon AND :max_lon
                """
            ),
            {
                "min_lat": lat - search_deg,
                "max_lat": lat + search_deg,
                "min_lon": lon - search_deg,
                "max_lon": lon + search_deg,
            },
        ).mappings().all()

        containing_farm: Optional[Dict[str, Any]] = None
        nearest: List[Dict[str, Any]] = []

        for row in rows:
            dist_km = _haversine_km(lat, lon, float(row["center_lat"]), float(row["center_lon"]))
            pts = parse_polygon_points(boundary_geojson=row["boundary_geojson"])
            inside = False
            if len(pts) >= 3:
                poly_xy = _polygon_to_xy(pts, lat, lon)
                px, py = _to_local_xy(lat, lon, lat, lon)
                inside = point_in_polygon_xy(px, py, poly_xy)

            item = {
                "polygon_id": row["farm_id"],
                "farm_id": row["farm_id"],
                "farm_name": row["farm_name"],
                "region": row["region"],
                "center_lat": float(row["center_lat"]),
                "center_lon": float(row["center_lon"]),
                "area_dunums": float(row["area_dunums"]) if row["area_dunums"] is not None else None,
                "crop_type": row["crop_type"],
                "soil_type": row["soil_type"],
                "irrigation_type": row["irrigation_type"],
                "distance_km": dist_km,
                "contains_point": inside,
            }
            if inside and containing_farm is None:
                containing_farm = item
            nearest.append(item)

        nearest.sort(key=lambda x: x["distance_km"])
        return containing_farm, nearest[:limit]

    def _query_pixels_by_farm_or_coords(
        self,
        db,
        farm_id: Optional[str] = None,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        region: Optional[str] = None,
        radius_deg: float = 0.02,
        limit: int = 10,
    ) -> List[Dict[str, Any]]:
        if farm_id:
            rows = db.execute(
                text(
                    """
                    SELECT pixel_id, farm_id, region, lat, lon, date, vci, ndvi, ndwi,
                           soil_moisture, lst, temperature, anomalies, drought_risk_class, et0_fao
                    FROM "PIXEL_LIVE"
                    WHERE farm_id = :farm_id
                    ORDER BY date DESC
                    LIMIT :lim
                    """
                ),
                {"farm_id": farm_id, "lim": limit},
            ).mappings().all()
            if rows:
                return [self._serialize_pixel(r) for r in rows]

        if lat is not None and lon is not None:
            rows = db.execute(
                text(
                    """
                    SELECT pixel_id, farm_id, region, lat, lon, date, vci, ndvi, ndwi,
                           soil_moisture, lst, temperature, anomalies, drought_risk_class, et0_fao
                    FROM "PIXEL_LIVE"
                    WHERE lat BETWEEN :min_lat AND :max_lat
                      AND lon BETWEEN :min_lon AND :max_lon
                    ORDER BY date DESC
                    LIMIT :lim
                    """
                ),
                {
                    "min_lat": lat - radius_deg,
                    "max_lat": lat + radius_deg,
                    "min_lon": lon - radius_deg,
                    "max_lon": lon + radius_deg,
                    "lim": limit,
                },
            ).mappings().all()
            if rows:
                return [self._serialize_pixel(r) for r in rows]

        if region:
            rows = db.execute(
                text(
                    """
                    SELECT pixel_id, farm_id, region, lat, lon, date, vci, ndvi, ndwi,
                           soil_moisture, lst, temperature, anomalies, drought_risk_class, et0_fao
                    FROM "PIXEL_LIVE"
                    WHERE region = :region
                    ORDER BY date DESC
                    LIMIT :lim
                    """
                ),
                {"region": region, "lim": limit},
            ).mappings().all()
            return [self._serialize_pixel(r) for r in rows]

        return []

    @staticmethod
    def _serialize_pixel(r: Any) -> Dict[str, Any]:
        return {
            "pixel_id": r["pixel_id"],
            "farm_id": r["farm_id"],
            "region": r["region"],
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
            "date": _serialize_dt(r["date"]),
            "vci": float(r["vci"]),
            "ndvi": float(r["ndvi"]),
            "ndwi": float(r["ndwi"]),
            "soil_moisture": float(r["soil_moisture"]),
            "lst": float(r["lst"]),
            "temperature": float(r["temperature"]),
            "anomalies": float(r["anomalies"]),
            "drought_risk_class": r["drought_risk_class"],
            "et0_fao": float(r["et0_fao"]),
        }

    def _query_regional_studies(self, db, region: str, limit: int = 3) -> List[Dict[str, Any]]:
        rows = db.execute(
            text(
                """
                SELECT study_id, region, study_date, mean_ndvi, mean_ndwi, mean_vci,
                       evapotranspiration_et0, drought_severity_index, forecast_step_days,
                       predicted_trend, compensation_water_m3_per_dunum, notes
                FROM "REGIONAL_DROUGHT_STUDY"
                WHERE region = :region
                ORDER BY study_date DESC
                LIMIT :lim
                """
            ),
            {"region": region, "lim": limit},
        ).mappings().all()

        return [
            {
                "study_id": r["study_id"],
                "region": r["region"],
                "study_date": _serialize_date(r["study_date"]),
                "mean_ndvi": float(r["mean_ndvi"]),
                "mean_ndwi": float(r["mean_ndwi"]),
                "mean_vci": float(r["mean_vci"]),
                "evapotranspiration_et0": float(r["evapotranspiration_et0"]),
                "drought_severity_index": float(r["drought_severity_index"]),
                "forecast_step_days": int(r["forecast_step_days"]),
                "predicted_trend": r["predicted_trend"],
                "compensation_water_m3_per_dunum": float(r["compensation_water_m3_per_dunum"]),
                "notes": r["notes"],
            }
            for r in rows
        ]

    def _query_recent_diagnoses(self, db, farm_id: str, limit: int = 3) -> List[Dict[str, Any]]:
        rows = db.execute(
            text(
                """
                SELECT diagnosis_id, farm_id, pixel_id, predicted_disease,
                       confidence, diagnostic_category, diagnosed_at
                FROM "DISEASE_DIAGNOSIS"
                WHERE farm_id = :farm_id
                ORDER BY diagnosed_at DESC
                LIMIT :lim
                """
            ),
            {"farm_id": farm_id, "lim": limit},
        ).mappings().all()

        return [
            {
                "diagnosis_id": r["diagnosis_id"],
                "farm_id": r["farm_id"],
                "pixel_id": r["pixel_id"],
                "predicted_disease": r["predicted_disease"],
                "confidence": float(r["confidence"]),
                "diagnostic_category": r["diagnostic_category"],
                "diagnosed_at": _serialize_dt(r["diagnosed_at"]),
            }
            for r in rows
        ]

    def retrieve(
        self,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        polygon_id: Optional[str] = None,
        region: Optional[str] = None,
        limit: int = 10,
    ) -> Optional[Dict[str, Any]]:
        """
        Executes strict parameterized PostgreSQL geospatial retrieval.
        Returns `None` if no spatial selector (lat/lon, polygon_id, or region) was given.
        """
        has_coords = lat is not None and lon is not None
        has_poly = bool(polygon_id and str(polygon_id).strip())
        has_region = bool(region and str(region).strip())

        if not (has_coords or has_poly or has_region):
            return None

        eff_region: Optional[str] = normalize_region(region) if has_region else None
        in_jordan = is_within_jordan_domain(float(lat), float(lon)) if has_coords else True

        db = SessionLocal()
        tables_queried: List[str] = []
        try:
            polygon_record: Optional[Dict[str, Any]] = None
            containing_farm: Optional[Dict[str, Any]] = None
            nearby_farms: List[Dict[str, Any]] = []
            diagnoses: List[Dict[str, Any]] = []

            if has_poly:
                tables_queried.append("FARM_HISTORY")
                polygon_record = self._query_farm_by_polygon_id(db, str(polygon_id).strip())
                if polygon_record:
                    if not eff_region:
                        eff_region = polygon_record["region"]
                    if not has_coords:
                        lat = polygon_record["center_lat"]
                        lon = polygon_record["center_lon"]
                        has_coords = True
                    tables_queried.append("DISEASE_DIAGNOSIS")
                    diagnoses = self._query_recent_diagnoses(db, polygon_record["farm_id"], limit=3)

            if has_coords:
                if "FARM_HISTORY" not in tables_queried:
                    tables_queried.append("FARM_HISTORY")
                containing_farm, nearby_farms = self._find_farms_near_coords(
                    db, float(lat), float(lon), limit=5
                )
                if not eff_region:
                    eff_region = (
                        containing_farm["region"]
                        if containing_farm
                        else (nearby_farms[0]["region"] if nearby_farms else _nearest_basin(float(lat), float(lon)))
                    )

            tables_queried.append("PIXEL_LIVE")
            pixels = self._query_pixels_by_farm_or_coords(
                db,
                farm_id=polygon_record["farm_id"] if polygon_record else (containing_farm["farm_id"] if containing_farm else None),
                lat=float(lat) if has_coords else None,
                lon=float(lon) if has_coords else None,
                region=eff_region,
                limit=limit,
            )

            regional_studies: List[Dict[str, Any]] = []
            if eff_region:
                tables_queried.append("REGIONAL_DROUGHT_STUDY")
                regional_studies = self._query_regional_studies(db, eff_region, limit=3)

            latest_pixel = pixels[0] if pixels else None
            region_meta = REGIONS_INFO.get(eff_region or "", {})

            return {
                "division": "geospatial",
                "source": "postgresql_direct",
                "tables_queried": tables_queried,
                "query_parameters": {
                    "lat": float(lat) if has_coords else None,
                    "lon": float(lon) if has_coords else None,
                    "polygon_id": str(polygon_id).strip() if has_poly else None,
                    "region": eff_region,
                    "within_jordan_domain": in_jordan,
                },
                "region_metadata": {
                    "region_key": eff_region,
                    "ar_name": region_meta.get("ar_name"),
                    "district": region_meta.get("district"),
                    "reference_lat": region_meta.get("lat"),
                    "reference_lon": region_meta.get("lon"),
                } if eff_region else None,
                "polygon": polygon_record or containing_farm,
                "nearby_polygons": nearby_farms,
                "latest_weather_and_satellite": latest_pixel,
                "satellite_observations_count": len(pixels),
                "satellite_observations": pixels,
                "regional_drought_studies": regional_studies,
                "recent_farm_diagnoses": diagnoses,
            }
        except Exception as exc:
            logger.error(f"PostgreSQL geospatial query error: {exc}")
            return {
                "division": "geospatial",
                "source": "postgresql_direct",
                "error": str(exc),
                "query_parameters": {
                    "lat": float(lat) if has_coords else None,
                    "lon": float(lon) if has_coords else None,
                    "polygon_id": str(polygon_id).strip() if has_poly else None,
                    "region": eff_region,
                    "within_jordan_domain": in_jordan,
                },
            }
        finally:
            db.close()


spatial_retriever = SpatialRetriever()
