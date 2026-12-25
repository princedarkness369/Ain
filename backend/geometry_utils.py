"""
Jordan's Eye - N-Point Polygon Geometry, Area Calculation, Jordan Domain Validation,
and Strict Anti-Overlap Ownership Guard.
"""

from __future__ import annotations

import json
import math
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

try:
    from shapely.geometry import Point as ShapelyPoint, Polygon as ShapelyPolygon
    from shapely.validation import make_valid as shapely_make_valid
    _SHAPELY_AVAILABLE = True
except Exception:
    ShapelyPoint = None  # type: ignore
    ShapelyPolygon = None  # type: ignore
    shapely_make_valid = None  # type: ignore
    _SHAPELY_AVAILABLE = False

METERS_PER_DEG_LAT = 111320.0
MIN_ADJACENT_CLEARANCE_METERS = 5.0
OVERLAP_AREA_RATIO_THRESHOLD = 0.005  # 0.5%

JORDAN_BOUNDS_ERR_AR = "النظام مخصص حصراً للأراضي الزراعية داخل المملكة الأردنية الهاشمية."
JORDAN_BOUNDS_ERR_EN = "This system is dedicated exclusively to agricultural lands within Jordan."
JORDAN_BOUNDS_ERR_DETAIL = f"{JORDAN_BOUNDS_ERR_AR} | {JORDAN_BOUNDS_ERR_EN}"

OVERLAP_CONFLICT_AR = (
    "تتعارض الحدود المحددة مع ملكية مزرعة مسجلة مسبقاً (مزرعة مسجلة). "
    "تم إلغاء الطلب والتحديد بالكامل."
)
OVERLAP_CONFLICT_EN = (
    "The selected boundaries conflict with an already registered farm. "
    "The request and selection have been completely cancelled."
)
OVERLAP_CONFLICT_DETAIL = f"{OVERLAP_CONFLICT_AR} | {OVERLAP_CONFLICT_EN}"


def build_overlap_messages(
    conflicting_farm_name: Optional[str] = None,
    is_own_farm: bool = False,
) -> Tuple[str, str, str]:
    """Builds standardized bilingual overlap error messages naming the conflicting farm."""
    clean_name = (conflicting_farm_name or "").strip()
    ar_name = clean_name or "مزرعة مسجلة"
    en_name = clean_name or "existing farm"
    if is_own_farm:
        msg_ar = (
            f"هذه الحدود تتطابق أو تتداخل مع مزرعتك المسجلة مسبقاً ({ar_name}). "
            "يمكنك تحديد مزرعتك الحالية أو استخدام خيار «تعديل حدود المزرعة» بدلاً من إعادة رسمها."
        )
        msg_en = (
            f"The selected boundaries overlap with your own already registered farm ({en_name}). "
            "Select your existing farm or use Edit Farm Boundaries instead of redrawing."
        )
    else:
        msg_ar = f"تتعارض الحدود المحددة مع ملكية مزرعة مسجلة مسبقاً ({ar_name}). تم إلغاء الطلب والتحديد بالكامل."
        msg_en = (
            f"The selected boundaries conflict with an already registered farm ({en_name}). "
            "The request and selection have been completely cancelled."
        )
    return msg_ar, msg_en, f"{msg_ar} | {msg_en}"


class JordanDomainError(ValueError):
    """Raised when coordinates or polygon vertices fall outside Jordan."""

    def __init__(self, message: str = JORDAN_BOUNDS_ERR_DETAIL):
        super().__init__(message)
        self.message_ar = JORDAN_BOUNDS_ERR_AR
        self.message_en = JORDAN_BOUNDS_ERR_EN


class FarmOverlapConflictError(ValueError):
    """Raised with HTTP 409 when a submitted farm polygon overlaps or touches an existing farm."""

    def __init__(
        self,
        message: Optional[str] = None,
        conflicting_farm_id: Optional[str] = None,
        conflicting_farm_name: Optional[str] = None,
        reason: str = "overlap",
        overlap_pct: Optional[float] = None,
        is_own_farm: bool = False,
    ):
        msg_ar, msg_en, default_detail = build_overlap_messages(conflicting_farm_name, is_own_farm=is_own_farm)
        super().__init__(message or default_detail)
        self.conflicting_farm_id = conflicting_farm_id
        self.conflicting_farm_name = conflicting_farm_name
        self.reason = reason
        self.overlap_pct = overlap_pct
        self.is_own_farm = bool(is_own_farm)
        self.message_ar = msg_ar
        self.message_en = msg_en


def parse_polygon_points(
    boundary_geojson: Any = None,
    boundary_coords: Any = None,
) -> List[Tuple[float, float]]:
    """
    Normalizes boundary_coords or boundary_geojson into an open list of (lat, lon) tuples.
    Supports any N >= 3 vertices (4, 5, 7, 8, ...).
    """
    pts: List[Tuple[float, float]] = []

    if isinstance(boundary_coords, (list, tuple)) and len(boundary_coords) >= 3:
        for pt in boundary_coords:
            if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                pts.append((float(pt[0]), float(pt[1])))
            elif isinstance(pt, dict) and "lat" in pt and ("lon" in pt or "lng" in pt):
                pts.append((float(pt["lat"]), float(pt.get("lon", pt.get("lng")))))
    elif boundary_geojson is not None:
        parsed = boundary_geojson
        if isinstance(boundary_geojson, str):
            raw_str = boundary_geojson.strip()
            if not raw_str:
                return []
            try:
                parsed = json.loads(raw_str)
            except Exception:
                return []

        if isinstance(parsed, dict):
            if parsed.get("type") == "FeatureCollection" and parsed.get("features"):
                parsed = (parsed["features"][0] or {}).get("geometry") or {}
            elif parsed.get("type") == "Feature":
                parsed = parsed.get("geometry") or {}

            if parsed.get("type") == "Polygon" and parsed.get("coordinates"):
                ring = parsed["coordinates"][0] or []
                pts = [
                    (float(c[1]), float(c[0]))
                    for c in ring
                    if isinstance(c, (list, tuple)) and len(c) >= 2
                ]
            elif parsed.get("type") == "MultiPolygon" and parsed.get("coordinates"):
                ring = (parsed["coordinates"][0] or [[]])[0] or []
                pts = [
                    (float(c[1]), float(c[0]))
                    for c in ring
                    if isinstance(c, (list, tuple)) and len(c) >= 2
                ]
        elif isinstance(parsed, list) and len(parsed) >= 3:
            for pt in parsed:
                if isinstance(pt, (list, tuple)) and len(pt) >= 2:
                    p0, p1 = float(pt[0]), float(pt[1])
                    if 28.0 <= p0 <= 34.5 and 34.0 <= p1 <= 40.5:
                        pts.append((p0, p1))
                    elif 34.0 <= p0 <= 40.5 and 28.0 <= p1 <= 34.5:
                        pts.append((p1, p0))
                    else:
                        pts.append((p0, p1))

    if len(pts) > 3 and abs(pts[0][0] - pts[-1][0]) < 1e-9 and abs(pts[0][1] - pts[-1][1]) < 1e-9:
        pts = pts[:-1]
    return pts


def _to_local_xy(
    lat: float,
    lon: float,
    ref_lat: float,
    ref_lon: float,
) -> Tuple[float, float]:
    cos_lat = max(0.2, math.cos(math.radians(ref_lat)))
    x = (lon - ref_lon) * METERS_PER_DEG_LAT * cos_lat
    y = (lat - ref_lat) * METERS_PER_DEG_LAT
    return x, y


def _polygon_to_xy(
    points: Sequence[Tuple[float, float]],
    ref_lat: float,
    ref_lon: float,
) -> List[Tuple[float, float]]:
    return [_to_local_xy(lat, lon, ref_lat, ref_lon) for lat, lon in points]


def _orientation(
    ax: float, ay: float,
    bx: float, by: float,
    cx: float, cy: float,
    eps: float = 1e-9,
) -> int:
    val = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if abs(val) <= eps:
        return 0
    return 1 if val > 0 else -1


def _on_segment(
    px: float, py: float,
    ax: float, ay: float,
    bx: float, by: float,
    eps: float = 1e-9,
) -> bool:
    return (
        min(ax, bx) - eps <= px <= max(ax, bx) + eps
        and min(ay, by) - eps <= py <= max(ay, by) + eps
    )


def segments_intersect_or_touch(
    a1: Tuple[float, float],
    a2: Tuple[float, float],
    b1: Tuple[float, float],
    b2: Tuple[float, float],
) -> bool:
    """Returns True if closed segment [a1, a2] intersects or touches [b1, b2]."""
    ax1, ay1 = a1
    ax2, ay2 = a2
    bx1, by1 = b1
    bx2, by2 = b2

    if max(ax1, ax2) < min(bx1, bx2) - 1e-9 or max(bx1, bx2) < min(ax1, ax2) - 1e-9:
        return False
    if max(ay1, ay2) < min(by1, by2) - 1e-9 or max(by1, by2) < min(ay1, ay2) - 1e-9:
        return False

    o1 = _orientation(ax1, ay1, ax2, ay2, bx1, by1)
    o2 = _orientation(ax1, ay1, ax2, ay2, bx2, by2)
    o3 = _orientation(bx1, by1, bx2, by2, ax1, ay1)
    o4 = _orientation(bx1, by1, bx2, by2, ax2, ay2)

    if o1 != o2 and o3 != o4:
        return True
    if o1 == 0 and _on_segment(bx1, by1, ax1, ay1, ax2, ay2):
        return True
    if o2 == 0 and _on_segment(bx2, by2, ax1, ay1, ax2, ay2):
        return True
    if o3 == 0 and _on_segment(ax1, ay1, bx1, by1, bx2, by2):
        return True
    if o4 == 0 and _on_segment(ax2, ay2, bx1, by1, bx2, by2):
        return True
    return False


def _is_self_intersecting(poly_xy: Sequence[Tuple[float, float]]) -> bool:
    n = len(poly_xy)
    if n < 4:
        return False
    for i in range(n):
        a1 = poly_xy[i]
        a2 = poly_xy[(i + 1) % n]
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            b1 = poly_xy[j]
            b2 = poly_xy[(j + 1) % n]
            if segments_intersect_or_touch(a1, a2, b1, b2):
                return True
    return False


def ensure_simple_polygon_order(
    points: Sequence[Tuple[float, float]],
) -> List[Tuple[float, float]]:
    """
    Preserves user-drawn vertex order for any valid simple (convex or concave) N-point polygon.
    Only sorts by polar angle around centroid if the raw vertex sequence self-intersects.
    """
    pts = list(points)
    if len(pts) < 4:
        return pts
    c_lat = sum(p[0] for p in pts) / len(pts)
    c_lon = sum(p[1] for p in pts) / len(pts)
    poly_xy = _polygon_to_xy(pts, c_lat, c_lon)
    if not _is_self_intersecting(poly_xy):
        return pts
    return sorted(pts, key=lambda p: math.atan2(p[0] - c_lat, p[1] - c_lon))


def compute_polygon_centroid_and_area(
    points: Sequence[Tuple[float, float]],
) -> Tuple[Optional[float], Optional[float], Optional[float], Optional[float]]:
    """
    Computes exact polygon centroid (lat, lon) and interior area in square meters
    and Jordanian dunums (1 dunum = 1,000 m^2) for any N >= 3 polygon.
    """
    if not points or len(points) < 3:
        return None, None, None, None
    ordered = ensure_simple_polygon_order(points)
    n = len(ordered)
    c_lat = sum(p[0] for p in ordered) / n
    c_lon = sum(p[1] for p in ordered) / n

    xy = _polygon_to_xy(ordered, c_lat, c_lon)
    shoelace_2 = 0.0
    cx_num = 0.0
    cy_num = 0.0
    for i in range(n):
        x0, y0 = xy[i]
        x1, y1 = xy[(i + 1) % n]
        cross = x0 * y1 - x1 * y0
        shoelace_2 += cross
        cx_num += (x0 + x1) * cross
        cy_num += (y0 + y1) * cross

    area_m2 = abs(shoelace_2) * 0.5
    if abs(shoelace_2) > 1e-6:
        cx_m = cx_num / (3.0 * shoelace_2)
        cy_m = cy_num / (3.0 * shoelace_2)
        cos_lat = max(0.2, math.cos(math.radians(c_lat)))
        centroid_lat = c_lat + (cy_m / METERS_PER_DEG_LAT)
        centroid_lon = c_lon + (cx_m / (METERS_PER_DEG_LAT * cos_lat))
    else:
        centroid_lat, centroid_lon = c_lat, c_lon

    dunums = round(area_m2 / 1000.0, 3)
    return (
        round(centroid_lat, 6),
        round(centroid_lon, 6),
        round(area_m2, 2),
        dunums if dunums > 0 else None,
    )


def point_in_polygon_xy(
    px: float,
    py: float,
    poly_xy: Sequence[Tuple[float, float]],
) -> bool:
    """Ray-casting point-in-polygon check in 2D metric coordinates."""
    n = len(poly_xy)
    if n < 3:
        return False
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = poly_xy[i]
        xj, yj = poly_xy[j]
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / ((yj - yi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def point_to_segment_distance_m(
    px: float, py: float,
    ax: float, ay: float,
    bx: float, by: float,
) -> float:
    """Euclidean distance in meters from point (px, py) to segment [a, b]."""
    dx = bx - ax
    dy = by - ay
    len_sq = dx * dx + dy * dy
    if len_sq <= 1e-12:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len_sq))
    proj_x = ax + t * dx
    proj_y = ay + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def _build_valid_shapely_polygon(xy_pts: Sequence[Tuple[float, float]]):
    """Constructs a valid Shapely Polygon from 2D metric coordinates."""
    if not _SHAPELY_AVAILABLE or len(xy_pts) < 3:
        return None
    poly = ShapelyPolygon(xy_pts)
    if not poly.is_valid:
        poly = shapely_make_valid(poly)
    if poly.is_empty:
        return None
    if poly.geom_type in ("MultiPolygon", "GeometryCollection"):
        polys = [g for g in getattr(poly, "geoms", []) if g.geom_type == "Polygon" and g.area > 0]
        if not polys:
            return None
        poly = max(polys, key=lambda g: g.area)
    if poly.geom_type != "Polygon" or poly.area <= 0:
        return None
    return poly


def _is_same_owner(candidate_owner_id: Optional[str], existing_owner_id: Optional[str]) -> bool:
    c = str(candidate_owner_id or "").strip().lower()
    e = str(existing_owner_id or "").strip().lower()
    return bool(c and e and c == e)


def check_polygon_overlap(
    new_points: Sequence[Tuple[float, float]],
    existing_farms: Sequence[Dict[str, Any]],
    exclude_farm_id: Optional[str] = None,
    min_clearance_m: float = MIN_ADJACENT_CLEARANCE_METERS,
    overlap_threshold_ratio: float = OVERLAP_AREA_RATIO_THRESHOLD,
    candidate_owner_id: Optional[str] = None,
) -> None:
    """
    Validates a candidate N-point polygon against all existing registered farms and zones
    using Shapely geometric intersection (overlap area > 0.5%, shared interior points,
    boundary intersections, and minimum 5m clearance).
    Raises FarmOverlapConflictError on violation.
    """
    ordered_new = ensure_simple_polygon_order(new_points)
    if len(ordered_new) < 3:
        return

    ref_lat = sum(p[0] for p in ordered_new) / len(ordered_new)
    ref_lon = sum(p[1] for p in ordered_new) / len(ordered_new)
    new_xy = _polygon_to_xy(ordered_new, ref_lat, ref_lon)
    new_cx, new_cy = (
        sum(p[0] for p in new_xy) / len(new_xy),
        sum(p[1] for p in new_xy) / len(new_xy),
    )
    new_shp = _build_valid_shapely_polygon(new_xy)

    new_min_x = min(p[0] for p in new_xy)
    new_max_x = max(p[0] for p in new_xy)
    new_min_y = min(p[1] for p in new_xy)
    new_max_y = max(p[1] for p in new_xy)
    exclude_id_norm = str(exclude_farm_id).strip() if exclude_farm_id is not None and str(exclude_farm_id).strip() else None

    for existing in existing_farms:
        ex_id = existing.get("farm_id") or existing.get("schedule_id")
        if exclude_id_norm and ex_id and str(ex_id).strip() == exclude_id_norm:
            continue

        ex_name = (existing.get("farm_name") or existing.get("zone_name") or ex_id or "").strip() or str(ex_id or "مزرعة مسجلة")
        is_own = _is_same_owner(candidate_owner_id, existing.get("owner_id"))
        _, _, conflict_detail = build_overlap_messages(ex_name, is_own_farm=is_own)

        ex_pts = parse_polygon_points(
            existing.get("boundary_geojson"),
            existing.get("boundary_coords"),
        )
        if len(ex_pts) < 3:
            c_lat = existing.get("center_lat") if existing.get("center_lat") is not None else existing.get("lat")
            c_lon = existing.get("center_lon") if existing.get("center_lon") is not None else existing.get("lon")
            if c_lat is not None and c_lon is not None:
                px, py = _to_local_xy(float(c_lat), float(c_lon), ref_lat, ref_lon)
                if new_shp is not None:
                    if new_shp.distance(ShapelyPoint(px, py)) < min_clearance_m:
                        raise FarmOverlapConflictError(
                            conflict_detail,
                            conflicting_farm_id=str(ex_id) if ex_id else None,
                            conflicting_farm_name=ex_name,
                            reason="same_owner_overlap" if is_own else "contains_existing_farm_center",
                            overlap_pct=100.0,
                            is_own_farm=is_own,
                        )
                elif point_in_polygon_xy(px, py, new_xy):
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "contains_existing_farm_center",
                        overlap_pct=100.0,
                        is_own_farm=is_own,
                    )
            continue

        ordered_ex = ensure_simple_polygon_order(ex_pts)
        ex_xy = _polygon_to_xy(ordered_ex, ref_lat, ref_lon)

        # Fast metric AABB pre-filter (with clearance margin)
        ex_min_x = min(p[0] for p in ex_xy)
        ex_max_x = max(p[0] for p in ex_xy)
        ex_min_y = min(p[1] for p in ex_xy)
        ex_max_y = max(p[1] for p in ex_xy)
        if (
            new_max_x + min_clearance_m < ex_min_x
            or ex_max_x + min_clearance_m < new_min_x
            or new_max_y + min_clearance_m < ex_min_y
            or ex_max_y + min_clearance_m < new_min_y
        ):
            continue

        # Primary Shapely geometric intersection & shared interior check
        if new_shp is not None:
            ex_shp = _build_valid_shapely_polygon(ex_xy)
            if ex_shp is not None:
                inter = new_shp.intersection(ex_shp)
                inter_area = float(inter.area) if not inter.is_empty else 0.0
                min_area = min(float(new_shp.area), float(ex_shp.area))
                overlap_ratio = (inter_area / min_area) if min_area > 0 else 0.0
                overlap_pct = round(min(100.0, overlap_ratio * 100.0), 2)

                if inter_area > 0.0 and (overlap_ratio > overlap_threshold_ratio or inter_area > 1.0):
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "shapely_polygon_intersection",
                        overlap_pct=overlap_pct,
                        is_own_farm=is_own,
                    )

                if new_shp.intersects(ex_shp):
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "shared_interior_or_boundary_intersection",
                        overlap_pct=overlap_pct,
                        is_own_farm=is_own,
                    )

                if new_shp.distance(ex_shp) < min_clearance_m:
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "boundary_within_5m_clearance",
                        overlap_pct=overlap_pct,
                        is_own_farm=is_own,
                    )

        # Fallback metric checks (also runs if shapely polygon collapsed)
        n_new = len(new_xy)
        n_ex = len(ex_xy)
        for px, py in new_xy:
            for j in range(n_ex):
                ax, ay = ex_xy[j]
                bx, by = ex_xy[(j + 1) % n_ex]
                if point_to_segment_distance_m(px, py, ax, ay, bx, by) < min_clearance_m:
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "vertex_or_edge_within_5m",
                        is_own_farm=is_own,
                    )

        for px, py in ex_xy:
            for i in range(n_new):
                ax, ay = new_xy[i]
                bx, by = new_xy[(i + 1) % n_new]
                if point_to_segment_distance_m(px, py, ax, ay, bx, by) < min_clearance_m:
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "existing_vertex_within_5m",
                        is_own_farm=is_own,
                    )

        if point_in_polygon_xy(new_cx, new_cy, ex_xy) or any(
            point_in_polygon_xy(px, py, ex_xy) for px, py in new_xy
        ):
            raise FarmOverlapConflictError(
                conflict_detail,
                conflicting_farm_id=str(ex_id) if ex_id else None,
                conflicting_farm_name=ex_name,
                reason="same_owner_overlap" if is_own else "new_vertex_inside_existing_farm",
                is_own_farm=is_own,
            )

        ex_cx = sum(p[0] for p in ex_xy) / n_ex
        ex_cy = sum(p[1] for p in ex_xy) / n_ex
        if point_in_polygon_xy(ex_cx, ex_cy, new_xy) or any(
            point_in_polygon_xy(px, py, new_xy) for px, py in ex_xy
        ):
            raise FarmOverlapConflictError(
                conflict_detail,
                conflicting_farm_id=str(ex_id) if ex_id else None,
                conflicting_farm_name=ex_name,
                reason="same_owner_overlap" if is_own else "existing_vertex_inside_new_farm",
                is_own_farm=is_own,
            )

        for i in range(n_new):
            a1 = new_xy[i]
            a2 = new_xy[(i + 1) % n_new]
            for j in range(n_ex):
                b1 = ex_xy[j]
                b2 = ex_xy[(j + 1) % n_ex]
                if segments_intersect_or_touch(a1, a2, b1, b2):
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "edge_crossing_overlap",
                        is_own_farm=is_own,
                    )


def check_point_overlap(
    lat: float,
    lon: float,
    existing_farms: Sequence[Dict[str, Any]],
    exclude_farm_id: Optional[str] = None,
    min_clearance_m: float = MIN_ADJACENT_CLEARANCE_METERS,
    candidate_owner_id: Optional[str] = None,
) -> None:
    """Checks if a single (lat, lon) coordinate falls inside or within 5m of any existing farm polygon."""
    exclude_id_norm = str(exclude_farm_id).strip() if exclude_farm_id is not None and str(exclude_farm_id).strip() else None
    for existing in existing_farms:
        ex_id = existing.get("farm_id") or existing.get("schedule_id")
        if exclude_id_norm and ex_id and str(ex_id).strip() == exclude_id_norm:
            continue
        ex_name = (existing.get("farm_name") or existing.get("zone_name") or ex_id or "").strip() or str(ex_id or "مزرعة مسجلة")
        is_own = _is_same_owner(candidate_owner_id, existing.get("owner_id"))
        _, _, conflict_detail = build_overlap_messages(ex_name, is_own_farm=is_own)
        ex_pts = parse_polygon_points(
            existing.get("boundary_geojson"),
            existing.get("boundary_coords"),
        )
        if len(ex_pts) < 3:
            c_lat = existing.get("center_lat") if existing.get("center_lat") is not None else existing.get("lat")
            c_lon = existing.get("center_lon") if existing.get("center_lon") is not None else existing.get("lon")
            if c_lat is not None and c_lon is not None:
                dx, dy = _to_local_xy(float(c_lat), float(c_lon), float(lat), float(lon))
                if math.hypot(dx, dy) < min_clearance_m:
                    raise FarmOverlapConflictError(
                        conflict_detail,
                        conflicting_farm_id=str(ex_id) if ex_id else None,
                        conflicting_farm_name=ex_name,
                        reason="same_owner_overlap" if is_own else "point_matches_existing_farm",
                        is_own_farm=is_own,
                    )
            continue
        ordered_ex = ensure_simple_polygon_order(ex_pts)
        ex_xy = _polygon_to_xy(ordered_ex, float(lat), float(lon))
        ex_shp = _build_valid_shapely_polygon(ex_xy)
        if ex_shp is not None:
            if ex_shp.distance(ShapelyPoint(0.0, 0.0)) < min_clearance_m:
                raise FarmOverlapConflictError(
                    conflict_detail,
                    conflicting_farm_id=str(ex_id) if ex_id else None,
                    conflicting_farm_name=ex_name,
                    reason="same_owner_overlap" if is_own else "point_inside_existing_farm",
                    is_own_farm=is_own,
                )
        elif point_in_polygon_xy(0.0, 0.0, ex_xy):
            raise FarmOverlapConflictError(
                conflict_detail,
                conflicting_farm_id=str(ex_id) if ex_id else None,
                conflicting_farm_name=ex_name,
                reason="same_owner_overlap" if is_own else "point_inside_existing_farm",
                is_own_farm=is_own,
            )


NON_JORDAN_REGION_TOKENS = {
    "egypt", "cairo", "alexandria", "giza", "syria", "damascus", "aleppo",
    "saudi", "riyadh", "jeddah", "iraq", "baghdad", "basra", "lebanon", "beirut",
    "palestine", "gaza", "jerusalem", "ramallah", "turkey", "ankara", "istanbul",
    "uae", "dubai", "abu dhabi", "qatar", "doha", "kuwait", "oman", "yemen",
    "usa", "uk", "london", "paris", "france", "germany", "berlin", "spain",
    "مصر", "القاهرة", "الاسكندرية", "الإسكندرية", "سوريا", "دمشق", "حلب",
    "السعودية", "الرياض", "جدة", "العراق", "بغداد", "لبنان", "بيروت",
    "تركيا", "الإمارات", "دبي", "قطر", "الدوحة", "الكويت", "عمان_مسقط", "اليمن",
}


def validate_jordan_region_name(region: Optional[str]) -> str:
    """Validates that the provided region/basin name is non-empty and within Jordan."""
    raw = (region or "").strip()
    if len(raw) < 2:
        raise ValueError("اسم المنطقة / الحوض الزراعي مطلوب (حرفان على الأقل) | Region / Agricultural Basin is required.")
    low = raw.lower()
    for bad in NON_JORDAN_REGION_TOKENS:
        if bad in low:
            raise JordanDomainError(JORDAN_BOUNDS_ERR_DETAIL)
    return raw


def validate_jordan_coordinates(
    lat: Optional[float],
    lon: Optional[float],
    points: Optional[Sequence[Tuple[float, float]]] = None,
) -> None:
    """
    Validates that (lat, lon) and every vertex in `points` lie strictly inside Jordan
    (lat: 29.18..33.38, lon: 34.95..39.30 + national border polygon).
    Raises JordanDomainError otherwise.
    """
    from satellite_service import is_within_jordan_domain

    if lat is not None and lon is not None:
        if not is_within_jordan_domain(float(lat), float(lon)):
            raise JordanDomainError(JORDAN_BOUNDS_ERR_DETAIL)

    if points:
        for plat, plon in points:
            if not is_within_jordan_domain(float(plat), float(plon)):
                raise JordanDomainError(JORDAN_BOUNDS_ERR_DETAIL)


_UTM36N_FORWARD = None
_UTM36N_INVERSE = None
_PYPROJ_CHECKED = False


def _get_utm36n_transformers():
    """Returns cached (to_utm36n, to_wgs84) pyproj Transformers if pyproj is installed."""
    global _UTM36N_FORWARD, _UTM36N_INVERSE, _PYPROJ_CHECKED
    if not _PYPROJ_CHECKED:
        _PYPROJ_CHECKED = True
        try:
            from pyproj import Transformer  # type: ignore

            _UTM36N_FORWARD = Transformer.from_crs("EPSG:4326", "EPSG:32636", always_xy=True)
            _UTM36N_INVERSE = Transformer.from_crs("EPSG:32636", "EPSG:4326", always_xy=True)
        except Exception:
            _UTM36N_FORWARD = None
            _UTM36N_INVERSE = None
    return _UTM36N_FORWARD, _UTM36N_INVERSE


def _from_local_xy(
    x: float,
    y: float,
    ref_lat: float,
    ref_lon: float,
) -> Tuple[float, float]:
    cos_lat = max(0.2, math.cos(math.radians(ref_lat)))
    lat = ref_lat + (y / METERS_PER_DEG_LAT)
    lon = ref_lon + (x / (METERS_PER_DEG_LAT * cos_lat))
    return lat, lon


def _vectorized_points_in_polygon(
    cx_flat: "Any",
    cy_flat: "Any",
    poly_xy: Sequence[Tuple[float, float]],
) -> "Any":
    """Fast ray-casting point-in-polygon mask over flat coordinate arrays."""
    import numpy as np

    n = len(poly_xy)
    inside = np.zeros(len(cx_flat), dtype=bool)
    px = np.asarray(cx_flat, dtype=np.float64)
    py = np.asarray(cy_flat, dtype=np.float64)
    j = n - 1
    for i in range(n):
        xi, yi = poly_xy[i]
        xj, yj = poly_xy[j]
        cond_y = (yi > py) != (yj > py)
        denom = (yj - yi) if abs(yj - yi) > 1e-12 else 1e-12
        x_int = (xj - xi) * (py - yi) / denom + xi
        inside ^= cond_y & (px < x_int)
        j = i
    return inside


def generate_metric_10m_grid(
    points: Sequence[Tuple[float, float]],
    step_meters: float = 10.0,
    max_cells: int = 2500,
) -> Dict[str, Any]:
    """
    Subdivides an N-point Jordan farm polygon into true 10m x 10m (100 m^2) squares
    in Jordan Metric Projection (EPSG:32636 / UTM Zone 36N, with accurate latitude-cosine
    metric fallback when pyproj is unavailable).

    Maintains strict 10.0m x 10.0m square dimensions up to `max_cells` (default 2500,
    supporting ~100-250 dunum parcels at full 10m resolution). Only auto-scales step size
    if a massive research polygon would exceed `max_cells`.
    """
    import numpy as np

    if not points or len(points) < 3:
        return {
            "cells": [],
            "cell_size_meters": 10,
            "cell_area_m2": 100,
            "total_cells": 0,
            "estimated_dunums": 0.0,
            "area_m2": 0.0,
            "projection": "EPSG:32636",
        }

    ordered = ensure_simple_polygon_order(points)
    c_lat, c_lon, area_m2_est, dunums_est = compute_polygon_centroid_and_area(ordered)
    ref_lat = float(c_lat) if c_lat is not None else sum(p[0] for p in ordered) / len(ordered)
    ref_lon = float(c_lon) if c_lon is not None else sum(p[1] for p in ordered) / len(ordered)

    fwd, inv = _get_utm36n_transformers()
    use_utm = fwd is not None and inv is not None
    if use_utm:
        poly_xy = [fwd.transform(lon, lat) for lat, lon in ordered]
        cx_ref, cy_ref = fwd.transform(ref_lon, ref_lat)
        projection_name = "EPSG:32636"
    else:
        poly_xy = _polygon_to_xy(ordered, ref_lat, ref_lon)
        cx_ref, cy_ref = 0.0, 0.0
        projection_name = "EPSG:32636_metric_fallback"

    # Compute exact shoelace area in metric coordinates
    n_verts = len(poly_xy)
    shoelace_2 = 0.0
    for i in range(n_verts):
        x0, y0 = poly_xy[i]
        x1, y1 = poly_xy[(i + 1) % n_verts]
        shoelace_2 += x0 * y1 - x1 * y0
    metric_area_m2 = abs(shoelace_2) * 0.5
    if metric_area_m2 <= 0.0 and area_m2_est:
        metric_area_m2 = float(area_m2_est)

    estimated_dunums = round(metric_area_m2 / 1000.0, 3)

    min_x = min(p[0] for p in poly_xy)
    max_x = max(p[0] for p in poly_xy)
    min_y = min(p[1] for p in poly_xy)
    max_y = max(p[1] for p in poly_xy)

    base_step = max(10.0, float(step_meters or 10.0))
    cell_cap = max(1, int(max_cells))

    # Keep strictly 10.0m x 10.0m up to 2,500 cells; only auto-scale for massive polygons (>250 dunums)
    if metric_area_m2 / (base_step * base_step) > cell_cap * 1.15:
        cell_m = max(base_step, math.ceil(math.sqrt(metric_area_m2 / cell_cap) * 10.0) / 10.0)
    else:
        cell_m = base_step

    selected_indices: List[Tuple[float, float]] = []
    for _attempt in range(6):
        span_x = max(1e-6, max_x - min_x)
        span_y = max(1e-6, max_y - min_y)
        nx = max(1, int(math.ceil(span_x / cell_m)))
        ny = max(1, int(math.ceil(span_y / cell_m)))

        xs = min_x + (np.arange(nx, dtype=np.float64) + 0.5) * cell_m
        ys = min_y + (np.arange(ny, dtype=np.float64) + 0.5) * cell_m
        grid_x, grid_y = np.meshgrid(xs, ys)
        flat_cx = grid_x.ravel()
        flat_cy = grid_y.ravel()

        mask = _vectorized_points_in_polygon(flat_cx, flat_cy, poly_xy)
        hit_cx = flat_cx[mask]
        hit_cy = flat_cy[mask]

        if len(hit_cx) <= cell_cap:
            selected_indices = list(zip(hit_cx.tolist(), hit_cy.tolist()))
            break

        # Scale step up gently if actual interior cells exceeded ceiling
        scale_factor = math.sqrt(len(hit_cx) / cell_cap) * 1.03
        cell_m = round(max(cell_m + 0.5, cell_m * scale_factor), 2)
    else:
        selected_indices = list(zip(hit_cx[:cell_cap].tolist(), hit_cy[:cell_cap].tolist()))

    if not selected_indices:
        selected_indices = [(cx_ref, cy_ref)]

    half_m = cell_m * 0.5
    cx_arr = np.array([p[0] for p in selected_indices], dtype=np.float64)
    cy_arr = np.array([p[1] for p in selected_indices], dtype=np.float64)
    x0_arr = cx_arr - half_m
    x1_arr = cx_arr + half_m
    y0_arr = cy_arr - half_m
    y1_arr = cy_arr + half_m

    if use_utm:
        min_lons, min_lats = inv.transform(x0_arr, y0_arr)
        max_lons, max_lats = inv.transform(x1_arr, y1_arr)
        c_lons, c_lats = inv.transform(cx_arr, cy_arr)
    else:
        cos_lat = max(0.2, math.cos(math.radians(ref_lat)))
        lon_scale = METERS_PER_DEG_LAT * cos_lat
        min_lats = ref_lat + y0_arr / METERS_PER_DEG_LAT
        max_lats = ref_lat + y1_arr / METERS_PER_DEG_LAT
        c_lats = ref_lat + cy_arr / METERS_PER_DEG_LAT
        min_lons = ref_lon + x0_arr / lon_scale
        max_lons = ref_lon + x1_arr / lon_scale
        c_lons = ref_lon + cx_arr / lon_scale

    cells = [
        {
            "min_lat": float(min_lats[k]),
            "max_lat": float(max_lats[k]),
            "min_lon": float(min_lons[k]),
            "max_lon": float(max_lons[k]),
            "center_lat": float(c_lats[k]),
            "center_lon": float(c_lons[k]),
        }
        for k in range(len(selected_indices))
    ]

    is_exact_int = abs(cell_m - round(cell_m)) < 1e-6
    cell_size_out: Union[int, float] = int(round(cell_m)) if is_exact_int else round(cell_m, 2)
    area_per_cell = cell_m * cell_m
    cell_area_out: Union[int, float] = int(round(area_per_cell)) if abs(area_per_cell - round(area_per_cell)) < 1e-6 else round(area_per_cell, 2)

    return {
        "cells": cells,
        "cell_size_meters": cell_size_out,
        "cell_area_m2": cell_area_out,
        "total_cells": len(cells),
        "estimated_dunums": estimated_dunums,
        "area_m2": round(metric_area_m2, 2),
        "center_lat": round(ref_lat, 6),
        "center_lon": round(ref_lon, 6),
        "projection": projection_name,
    }
