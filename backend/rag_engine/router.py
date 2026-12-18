"""
Unified Intent & Query Router (`router.py`)
=========================================
Inspects incoming requests (text query, optional coordinates/polygon/region,
optional uploaded image, optional metadata filters) and routes them cleanly to:
  - Division 1 (`docs_vision`): Standardized Markdown & Vision Knowledge Base
  - Division 2 (`geospatial`): Strict PostgreSQL Spatial & Telemetry Engine
  - Hybrid Merge: Combines both divisions cleanly when needed

Returns the unified website JSON schema:
  {
    "answer_markdown": str,
    "steps": list,
    "sources": list,
    "related_images": list,
    "geospatial_data": dict | null
  }
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

import requests

from config import OLLAMA_BASE_URL, OLLAMA_LLM_MODEL
from rag_engine.docs_vision.vector_store import DocsVectorStore, docs_vector_store
from rag_engine.docs_vision.vision_processor import VisionProcessor, vision_processor
from rag_engine.geospatial.spatial_retriever import SpatialRetriever, spatial_retriever

logger = logging.getLogger("jordans_eye.rag_engine.router")

GEOSPATIAL_KEYWORDS = {
    "ndvi", "vci", "ndwi", "et0", "lst", "soil_moisture", "soil moisture",
    "pixel", "polygon", "lat", "lon", "coordinates", "weather", "temperature",
    "drought", "area", "dunum", "satellite", "forecast", "telemetry",
    "احداثيات", "إحداثيات", "مضلع", "مساحة", "دونم", "جفاف", "رطوبة",
    "حرارة", "تبخر", "قمر صناعي", "فضائي", "طقس", "مؤشر", "قراءة", "قراءات",
}

DOCUMENTATION_KEYWORDS = {
    "policy", "policies", "decision", "decisions", "report", "reports",
    "guide", "guides", "method", "methods", "how", "steps", "treatment",
    "fertilizer", "pesticide", "disease", "blight", "mildew", "planting",
    "crop", "irrigation", "recommendation", "document", "protocol",
    "قرار", "قرارات", "سياسة", "سياسات", "تقرير", "تقارير", "دليل",
    "طريقة", "طرق", "كيف", "خطوات", "علاج", "مبيد", "سماد", "مرض",
    "أمراض", "لفحة", "بياض", "زراعة", "إرشاد", "توصية", "وثيقة", "بروتوكول",
}

REGION_QUERY_ALIASES: List[Tuple[str, List[str]]] = [
    ("Deir_Alla", ["deir alla", "deir_alla", "دير علا", "دير_علا", "الأغوار الوسطى"]),
    ("Wadi_Araba", ["wadi araba", "wadi_araba", "وادي عربة", "وادي_عربة", "رحمة"]),
    ("Wadi_Rayan", ["wadi rayan", "wadi_rayan", "wadi al-rayan", "وادي الريان", "وادي_الريان"]),
]


def _detect_implicit_region(query: str) -> Optional[str]:
    q_low = (query or "").lower()
    for canonical, aliases in REGION_QUERY_ALIASES:
        if any(a in q_low or a in (query or "") for a in aliases):
            return canonical
    return None


def classify_route(
    query: str,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    polygon_id: Optional[str] = None,
    region: Optional[str] = None,
    has_image: bool = False,
) -> Tuple[str, Optional[str]]:
    """
    Determines routing mode (`documentation_only`, `geospatial_only`, or `hybrid`)
    and resolves any implicit region mentioned in the query.
    """
    q_low = (query or "").lower()
    implicit_region = _detect_implicit_region(query)
    eff_region = region or implicit_region

    has_spatial_inputs = (lat is not None and lon is not None) or bool(polygon_id) or bool(eff_region)
    geo_intent = any(kw in q_low or kw in (query or "") for kw in GEOSPATIAL_KEYWORDS)
    doc_intent = any(kw in q_low or kw in (query or "") for kw in DOCUMENTATION_KEYWORDS) or has_image

    if has_spatial_inputs and geo_intent and not doc_intent:
        return "geospatial_only", eff_region
    if has_spatial_inputs and (doc_intent or geo_intent or (lat is not None and lon is not None) or bool(polygon_id)):
        return "hybrid", eff_region
    if not has_spatial_inputs and geo_intent and not doc_intent:
        # Pure numerical query without coordinates/polygon -> check docs too in hybrid fallback
        return "documentation_only", eff_region
    return "documentation_only", eff_region


def _extract_steps_from_markdown(md_text: str, max_steps: int = 10) -> List[str]:
    """Extracts clean numbered or bulleted actionable steps from Markdown text."""
    steps: List[str] = []
    seen = set()
    for line in (md_text or "").splitlines():
        s = line.strip()
        m = re.match(r"^(?:\d+[.)]|[-*])\s+(.+)$", s)
        if not m:
            continue
        item = m.group(1).strip()
        # Skip metadata bullets like "**Division:** ..."
        if re.match(r"^\*\*(Division|Category|Country|Topic / Crop|Source Date|Source File|Image Mode|Image URL):\*\*", item, re.IGNORECASE):
            continue
        if len(item) < 6:
            continue
        if item not in seen:
            seen.add(item)
            steps.append(item)
        if len(steps) >= max_steps:
            break
    return steps


def _strip_doc_metadata_header(chunk_text: str) -> str:
    """Removes standardized Markdown front-matter bullets before rendering body excerpts."""
    lines = []
    skip_prefixes = (
        "- **Division:**",
        "- **Category:**",
        "- **Country:**",
        "- **Topic / Crop:**",
        "- **Source Date:**",
        "- **Source File:**",
        "- **Image Mode:**",
        "- **Image URL:**",
    )
    for line in (chunk_text or "").splitlines():
        s = line.strip()
        if s == "---" or any(s.startswith(p) for p in skip_prefixes):
            continue
        lines.append(line)
    return "\n".join(lines).strip()


class UnifiedRagRouter:
    """Orchestrates routing between Division 1 (Docs/Vision) and Division 2 (Geospatial)."""

    def __init__(
        self,
        vector_store: Optional[DocsVectorStore] = None,
        vision_proc: Optional[VisionProcessor] = None,
        spatial_ret: Optional[SpatialRetriever] = None,
        llm_model: str = OLLAMA_LLM_MODEL,
        ollama_base_url: str = OLLAMA_BASE_URL,
    ) -> None:
        self.vector_store = vector_store or docs_vector_store
        self.vision_processor = vision_proc or vision_processor
        self.spatial_retriever = spatial_ret or spatial_retriever
        self.llm_model = llm_model
        self.ollama_base_url = ollama_base_url.rstrip("/")

    def _call_qwen_llm(
        self,
        query: str,
        lang: str,
        doc_chunks: List[Dict[str, Any]],
        vision_analysis: Optional[Dict[str, Any]],
        geospatial_data: Optional[Dict[str, Any]],
    ) -> Optional[Dict[str, Any]]:
        """
        Synthesizes final Markdown answer and extracted steps using `qwen2.5:7b`
        strictly grounded in the retrieved Division 1 & Division 2 context.
        """
        lang_instruction = (
            "Respond in clear, formal Arabic (العربية الفصحى) using clean Markdown."
            if lang == "ar"
            else "Respond in clear, professional English using clean Markdown."
        )

        doc_context_parts: List[str] = []
        for idx, ch in enumerate(doc_chunks, start=1):
            meta = ch.get("metadata") or {}
            doc_context_parts.append(
                f"[Doc {idx} | source={meta.get('source_filename', 'unknown')} | "
                f"category={meta.get('category', '')} | country={meta.get('country', '')} | "
                f"topic={meta.get('topic_or_crop', '')} | date={meta.get('source_date', '')}]\n"
                f"{_strip_doc_metadata_header(ch.get('content', ''))}"
            )

        vision_block = (
            json.dumps(vision_analysis, ensure_ascii=False)
            if vision_analysis
            else "None"
        )
        geo_block = (
            json.dumps(geospatial_data, ensure_ascii=False)
            if geospatial_data
            else "None"
        )
        docs_block = "\n\n".join(doc_context_parts) if doc_context_parts else "None"

        system_prompt = (
            "You are the Senior AI Agricultural & Geospatial Advisor for Jordan's Eye (عين الأردن).\n"
            f"{lang_instruction}\n"
            "STRICT GROUNDING RULES:\n"
            "1. Use ONLY the facts, recommendations, and numbers provided in DOCUMENTATION_CONTEXT, VISION_INPUT, and GEOSPATIAL_DATA.\n"
            "2. NEVER invent coordinates, satellite numbers, dates, dosages, or policy statements.\n"
            "3. Respond ONLY with a valid JSON object matching:\n"
            '   {"answer_markdown": "...", "steps": ["step 1", "step 2"]}'
        )
        user_prompt = (
            f"USER_QUERY: {query}\n\n"
            f"DOCUMENTATION_CONTEXT (Division 1):\n{docs_block}\n\n"
            f"VISION_INPUT (Uploaded Query Image Analysis):\n{vision_block}\n\n"
            f"GEOSPATIAL_DATA (Division 2 Exact PostgreSQL Records):\n{geo_block}"
        )

        try:
            resp = requests.post(
                f"{self.ollama_base_url}/api/chat",
                json={
                    "model": self.llm_model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "stream": False,
                    "options": {"temperature": 0.1},
                },
                timeout=(1.5, 35.0),
            )
            if resp.status_code != 200:
                return None

            raw = str(resp.json().get("message", {}).get("content", "")).strip()
            match = re.search(r"\{[\s\S]*\}", raw)
            if match:
                parsed = json.loads(match.group(0))
                ans_md = str(parsed.get("answer_markdown") or "").strip()
                steps = [str(s).strip() for s in (parsed.get("steps") or []) if str(s).strip()]
                if ans_md:
                    return {"answer_markdown": ans_md, "steps": steps}
            if raw:
                return {"answer_markdown": raw, "steps": _extract_steps_from_markdown(raw)}
            return None
        except Exception as exc:
            logger.info(f"Ollama LLM ({self.llm_model}) unavailable ({exc}); using deterministic grounded synthesizer.")
            return None

    @staticmethod
    def _format_geospatial_markdown(geo: Dict[str, Any], lang: str) -> str:
        lines: List[str] = []
        poly = geo.get("polygon")
        latest = geo.get("latest_weather_and_satellite")
        studies = geo.get("regional_drought_studies") or []
        reg_meta = geo.get("region_metadata") or {}

        if lang == "ar":
            lines.append("## البيانات الجيومكانية والقراءات الفضائية (PostgreSQL)")
            if reg_meta.get("ar_name"):
                lines.append(f"- **المنطقة / الحوض:** {reg_meta['ar_name']} (`{reg_meta.get('region_key')}`)")
            if poly:
                lines.append(
                    f"- **المزرعة / المضلع (`{poly.get('polygon_id')}`):** {poly.get('farm_name', '')} "
                    f"| المحصول: `{poly.get('crop_type')}` | التربة: `{poly.get('soil_type')}` "
                    f"| الري: `{poly.get('irrigation_type')}` | المساحة: `{poly.get('area_dunums')}` دونم"
                )
            if latest:
                lines.append(
                    f"- **أحدث رصد فضائي وطقسي (`{latest.get('date')}`):** "
                    f"تصنيف الجفاف: `{latest.get('drought_risk_class')}` | "
                    f"NDVI: `{latest.get('ndvi')}` | VCI: `{latest.get('vci')}` | NDWI: `{latest.get('ndwi')}` | "
                    f"رطوبة التربة: `{latest.get('soil_moisture')}` | الحرارة: `{latest.get('temperature')}°C` | "
                    f"LST: `{latest.get('lst')}°C` | ET0: `{latest.get('et0_fao')} mm/day`"
                )
            if studies:
                st = studies[0]
                lines.append(
                    f"- **الدراسة الإقليمية (`{st.get('study_date')}`):** "
                    f"متوسط NDVI: `{st.get('mean_ndvi')}` | شدة الجفاف: `{st.get('drought_severity_index')}` | "
                    f"الاتجاه المتوقع: `{st.get('predicted_trend')}` | "
                    f"مياه التعويض: `{st.get('compensation_water_m3_per_dunum')} م³/دونم`"
                )
            if not poly and not latest and not studies:
                lines.append("- لا توجد سجلات مكانية مطابقة في قاعدة البيانات للإحداثيات أو المضلع المحدد.")
        else:
            lines.append("## Geospatial & Satellite Telemetry (PostgreSQL)")
            if reg_meta.get("region_key"):
                lines.append(f"- **Region / Basin:** `{reg_meta['region_key']}`")
            if poly:
                lines.append(
                    f"- **Polygon / Farm (`{poly.get('polygon_id')}`):** {poly.get('farm_name', '')} "
                    f"| Crop: `{poly.get('crop_type')}` | Soil: `{poly.get('soil_type')}` "
                    f"| Irrigation: `{poly.get('irrigation_type')}` | Area: `{poly.get('area_dunums')}` dunums"
                )
            if latest:
                lines.append(
                    f"- **Latest Satellite & Weather (`{latest.get('date')}`):** "
                    f"Risk: `{latest.get('drought_risk_class')}` | "
                    f"NDVI: `{latest.get('ndvi')}` | VCI: `{latest.get('vci')}` | NDWI: `{latest.get('ndwi')}` | "
                    f"Soil Moisture: `{latest.get('soil_moisture')}` | Temp: `{latest.get('temperature')}°C` | "
                    f"LST: `{latest.get('lst')}°C` | ET0: `{latest.get('et0_fao')} mm/day`"
                )
            if studies:
                st = studies[0]
                lines.append(
                    f"- **Regional Drought Study (`{st.get('study_date')}`):** "
                    f"Mean NDVI: `{st.get('mean_ndvi')}` | Severity Index: `{st.get('drought_severity_index')}` | "
                    f"Trend: `{st.get('predicted_trend')}` | "
                    f"Compensation Water: `{st.get('compensation_water_m3_per_dunum')} m3/dunum`"
                )
            if not poly and not latest and not studies:
                lines.append("- No matching geospatial records were found in PostgreSQL for the supplied parameters.")

        return "\n".join(lines)

    def _deterministic_synthesize(
        self,
        query: str,
        lang: str,
        doc_chunks: List[Dict[str, Any]],
        vision_analysis: Optional[Dict[str, Any]],
        geospatial_data: Optional[Dict[str, Any]],
    ) -> Dict[str, Any]:
        parts: List[str] = []
        steps: List[str] = []

        if vision_analysis:
            title = vision_analysis.get("title") or ("تحليل الصورة المرفقة" if lang == "ar" else "Uploaded Image Analysis")
            v_steps = vision_analysis.get("steps") or []
            v_summary = vision_analysis.get("markdown_summary") or vision_analysis.get("extracted_text") or ""
            parts.append(f"## {title}\n\n{v_summary}".strip())
            steps.extend(v_steps)

        if doc_chunks:
            parts.append("## المراجع والوثائق المسترجعة" if lang == "ar" else "## Retrieved Knowledge Base Documentation")
            for ch in doc_chunks:
                meta = ch.get("metadata") or {}
                src = meta.get("source_filename") or meta.get("title") or "Document"
                cat = meta.get("category") or ""
                body = _strip_doc_metadata_header(ch.get("content") or "")
                if body:
                    parts.append(f"### {src} (`{cat}`)\n\n{body}")
                    steps.extend(_extract_steps_from_markdown(body, max_steps=5))

        if geospatial_data:
            parts.append(self._format_geospatial_markdown(geospatial_data, lang))

        if not parts:
            empty_msg = (
                "لم يتم العثور على وثائق مطابقة في قاعدة المعرفة أو سجلات مكانية لهذا الاستعلام. يمكنك رفع تقارير أو صور عبر نقاط الإدخال المخصصة لتغذية النظام."
                if lang == "ar"
                else "No matching documentation chunks or geospatial records were found for this query. Upload documents or images to index new knowledge."
            )
            return {"answer_markdown": empty_msg, "steps": []}

        # Deduplicate steps preserving order
        dedup_steps: List[str] = []
        seen = set()
        for st in steps:
            if st not in seen:
                seen.add(st)
                dedup_steps.append(st)

        return {
            "answer_markdown": "\n\n".join(parts).strip(),
            "steps": dedup_steps[:10],
        }

    def query(
        self,
        query: str,
        lat: Optional[float] = None,
        lon: Optional[float] = None,
        polygon_id: Optional[str] = None,
        region: Optional[str] = None,
        category: Optional[str] = None,
        country: Optional[str] = None,
        topic_or_crop: Optional[str] = None,
        image_bytes: Optional[bytes] = None,
        image_filename: Optional[str] = None,
        lang: str = "ar",
        top_k: int = 5,
    ) -> Dict[str, Any]:
        """
        Executes unified routing across Division 1 and Division 2 and returns:
        {
          "answer_markdown": str,
          "steps": list,
          "sources": list,
          "related_images": list,
          "geospatial_data": dict | null
        }
        """
        norm_lang = "en" if str(lang or "ar").strip().lower() == "en" else "ar"
        has_image = bool(image_bytes)
        route_mode, eff_region = classify_route(
            query=query,
            lat=lat,
            lon=lon,
            polygon_id=polygon_id,
            region=region,
            has_image=has_image,
        )

        vision_analysis: Optional[Dict[str, Any]] = None
        search_query = query
        if has_image and image_bytes:
            vision_analysis = self.vision_processor.analyze_image_transient(
                image_bytes=image_bytes,
                filename=image_filename or "query_image.png",
                query_hint=query,
            )
            extra = " ".join(
                filter(
                    None,
                    [
                        vision_analysis.get("title", ""),
                        vision_analysis.get("extracted_text", ""),
                        vision_analysis.get("markdown_summary", "")[:240],
                    ],
                )
            )
            if extra:
                search_query = f"{query} {extra}".strip()

        doc_chunks: List[Dict[str, Any]] = []
        if route_mode in {"documentation_only", "hybrid"}:
            filters = {
                "division": "documentation",
                "category": category,
                "country": country,
                "topic_or_crop": topic_or_crop,
            }
            doc_chunks = self.vector_store.query(
                query_text=search_query,
                k=top_k,
                filters=filters,
            )

        geospatial_data: Optional[Dict[str, Any]] = None
        if route_mode in {"geospatial_only", "hybrid"}:
            geospatial_data = self.spatial_retriever.retrieve(
                lat=lat,
                lon=lon,
                polygon_id=polygon_id,
                region=eff_region,
            )

        # Synthesize response with local Qwen2.5 (or deterministic grounded fallback)
        synthesized = self._call_qwen_llm(
            query=query,
            lang=norm_lang,
            doc_chunks=doc_chunks,
            vision_analysis=vision_analysis,
            geospatial_data=geospatial_data,
        )
        if synthesized is None:
            synthesized = self._deterministic_synthesize(
                query=query,
                lang=norm_lang,
                doc_chunks=doc_chunks,
                vision_analysis=vision_analysis,
                geospatial_data=geospatial_data,
            )

        # Build clean deduplicated sources & related_images lists
        sources: List[Dict[str, Any]] = []
        seen_sources = set()
        related_images: List[Dict[str, Any]] = []
        seen_images = set()

        for ch in doc_chunks:
            meta = ch.get("metadata") or {}
            src_name = meta.get("source_filename") or meta.get("title") or ch.get("chunk_id")
            src_key = (src_name, meta.get("category", ""), meta.get("source_date", ""))
            if src_key not in seen_sources:
                seen_sources.add(src_key)
                sources.append(
                    {
                        "division": "documentation",
                        "source": src_name,
                        "title": meta.get("title", src_name),
                        "category": meta.get("category", ""),
                        "country": meta.get("country", ""),
                        "topic_or_crop": meta.get("topic_or_crop", ""),
                        "source_date": meta.get("source_date", ""),
                        "relevance_score": ch.get("relevance_score", 0.0),
                    }
                )

            img_url = (meta.get("image_url") or "").strip()
            if img_url and img_url not in seen_images:
                seen_images.add(img_url)
                related_images.append(
                    {
                        "image_url": img_url,
                        "title": meta.get("title", src_name),
                        "category": meta.get("category", ""),
                        "topic_or_crop": meta.get("topic_or_crop", ""),
                        "image_mode": meta.get("image_mode", ""),
                    }
                )

        if geospatial_data and not geospatial_data.get("error"):
            sources.append(
                {
                    "division": "geospatial",
                    "source": "postgresql_direct",
                    "tables_queried": geospatial_data.get("tables_queried", []),
                }
            )

        steps = synthesized.get("steps") or _extract_steps_from_markdown(synthesized.get("answer_markdown", ""))

        return {
            "answer_markdown": synthesized.get("answer_markdown", ""),
            "steps": steps,
            "sources": sources,
            "related_images": related_images,
            "geospatial_data": geospatial_data,
        }


unified_rag_router = UnifiedRagRouter()
