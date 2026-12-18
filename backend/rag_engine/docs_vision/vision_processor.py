"""
Division 1 - Multimodal Image Ingestion & Analysis (`vision_processor.py`)
==========================================================================
Uses `OLLAMA_VISION_MODEL` (qwen2-vl:7b) to convert uploaded/ingested images into
structured Markdown documentation cards before embedding into `docs_multimodal_collection`.

Detects whether an image contains:
  1. Embedded text / infographics -> extracts all text and tables faithfully.
  2. Step-by-step solution diagrams -> structures clean numbered steps.
  3. Plants / agricultural methods -> documents species, symptoms, and farming practices.

Stores the resulting Markdown card alongside `image_url` so the website can render
both the textual explanation and the original visual.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import secrets
from pathlib import Path
from typing import Any, Dict, List, Optional, Union

import requests

from config import OLLAMA_BASE_URL, OLLAMA_VISION_MODEL, RAG_DOCUMENTS_DIR
from rag_engine.docs_vision.ingestor import build_doc_metadata, chunk_markdown
from rag_engine.docs_vision.vector_store import DocsVectorStore, docs_vector_store

logger = logging.getLogger("jordans_eye.rag_engine.vision_processor")

SUPPORTED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}

VALID_IMAGE_MODES = {
    "embedded_text_infographic",
    "solution_steps_diagram",
    "plant_or_farming_method",
}


class VisionProcessor:
    """Multimodal image-to-Markdown processor powered by local Qwen2-VL."""

    def __init__(
        self,
        docs_root: Union[str, Path] = RAG_DOCUMENTS_DIR,
        vision_model: str = OLLAMA_VISION_MODEL,
        ollama_base_url: str = OLLAMA_BASE_URL,
        vector_store: Optional[DocsVectorStore] = None,
    ) -> None:
        self.docs_root = Path(docs_root)
        self.images_dir = self.docs_root / "images"
        self.markdown_dir = self.docs_root / "normalized_md"
        self.vision_model = vision_model
        self.ollama_base_url = ollama_base_url.rstrip("/")
        self.vector_store = vector_store or docs_vector_store

    def _ensure_dirs(self) -> None:
        self.docs_root.mkdir(parents=True, exist_ok=True)
        self.images_dir.mkdir(parents=True, exist_ok=True)
        self.markdown_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _safe_image_filename(original_name: str) -> str:
        ext = Path(original_name).suffix.lower()
        if ext not in SUPPORTED_IMAGE_EXTENSIONS:
            ext = ".png"
        stem = re.sub(r"[^\w\-]+", "_", Path(original_name).stem).strip("_") or "visual"
        token = secrets.token_hex(3)
        return f"{stem}_{token}{ext}"

    def _call_qwen_vl(
        self,
        image_bytes: bytes,
        topic_or_crop: str = "General",
        caption: str = "",
    ) -> Optional[Dict[str, Any]]:
        """
        Invokes local Ollama `qwen2-vl:7b` to classify the image and extract structured Markdown.
        Returns parsed dict or None if Ollama is offline/unavailable.
        """
        b64_img = base64.b64encode(image_bytes).decode("utf-8")
        hint_line = f"Context hint - Topic/Crop: {topic_or_crop}. Caption: {caption}." if (topic_or_crop or caption) else ""

        prompt = (
            "You are a precision agricultural and policy documentation analyst for Jordan's Eye (عين الأردن).\n"
            "Analyze this image carefully and respond ONLY with a valid JSON object matching this exact schema:\n"
            "{\n"
            '  "image_mode": "embedded_text_infographic" | "solution_steps_diagram" | "plant_or_farming_method",\n'
            '  "title": "concise bilingual or Arabic/English title",\n'
            '  "extracted_text": "all text visible inside the image (if any), preserved faithfully",\n'
            '  "steps": ["Step 1 ...", "Step 2 ..."],\n'
            '  "markdown_summary": "clean structured Markdown documentation (headings, bullet points, dosages/rules if present)"\n'
            "}\n\n"
            "Rules:\n"
            "- If the image contains embedded text, decrees, tables, or infographics -> set image_mode='embedded_text_infographic' and extract ALL text accurately.\n"
            "- If the image is a step-by-step solution diagram, workflow, or treatment guide -> set image_mode='solution_steps_diagram' and populate 'steps' in clean sequential order.\n"
            "- If the image shows a plant, leaf symptom, irrigation setup, or farming method -> set image_mode='plant_or_farming_method' and document visual indicators, species/method, and practical steps.\n"
            f"{hint_line}"
        )

        try:
            resp = requests.post(
                f"{self.ollama_base_url}/api/generate",
                json={
                    "model": self.vision_model,
                    "prompt": prompt,
                    "images": [b64_img],
                    "stream": False,
                    "options": {"temperature": 0.1},
                },
                timeout=45,
            )
            if resp.status_code != 200:
                logger.warning(f"Ollama vision returned HTTP {resp.status_code}")
                return None

            raw = str(resp.json().get("response") or "").strip()
            match = re.search(r"\{[\s\S]*\}", raw)
            if not match:
                if raw:
                    return {
                        "image_mode": "plant_or_farming_method",
                        "title": caption or topic_or_crop or "Visual Knowledge Card",
                        "extracted_text": "",
                        "steps": [],
                        "markdown_summary": raw,
                    }
                return None

            parsed = json.loads(match.group(0))
            mode = str(parsed.get("image_mode") or "plant_or_farming_method").strip()
            if mode not in VALID_IMAGE_MODES:
                mode = "plant_or_farming_method"
            steps = [str(s).strip() for s in (parsed.get("steps") or []) if str(s).strip()]
            return {
                "image_mode": mode,
                "title": str(parsed.get("title") or caption or topic_or_crop).strip(),
                "extracted_text": str(parsed.get("extracted_text") or "").strip(),
                "steps": steps,
                "markdown_summary": str(parsed.get("markdown_summary") or "").strip(),
            }
        except Exception as exc:
            logger.warning(f"Ollama vision ({self.vision_model}) unavailable ({exc}); using structured fallback.")
            return None

    @staticmethod
    def _build_fallback_analysis(
        filename: str,
        category: str,
        country: str,
        topic_or_crop: str,
        caption: str,
    ) -> Dict[str, Any]:
        clean_name = Path(filename).stem.replace("_", " ")
        title = caption.strip() or f"{topic_or_crop} - {clean_name}".strip(" -")
        mode = "solution_steps_diagram" if "step" in clean_name.lower() else "plant_or_farming_method"
        if category in {"policies_decisions", "country_reports"}:
            mode = "embedded_text_infographic"

        summary = (
            f"توثيق مرئي مسجل ضمن فئة `{category}` للدولة `{country}` حول موضوع `{topic_or_crop}`.\n"
            + (f"\nالوصف المرفق: {caption.strip()}" if caption.strip() else "")
        )
        return {
            "image_mode": mode,
            "title": title,
            "extracted_text": caption.strip(),
            "steps": [],
            "markdown_summary": summary,
        }

    @staticmethod
    def _format_markdown_card(
        analysis: Dict[str, Any],
        metadata: Dict[str, Any],
    ) -> str:
        lines: List[str] = [
            f"# {analysis['title']}",
            "",
            f"- **Division:** `{metadata['division']}`",
            f"- **Category:** `{metadata['category']}`",
            f"- **Country:** `{metadata['country']}`",
            f"- **Topic / Crop:** `{metadata['topic_or_crop']}`",
            f"- **Source Date:** `{metadata['source_date']}`",
            f"- **Image Mode:** `{analysis['image_mode']}`",
            f"- **Image URL:** `{metadata['image_url']}`",
            "",
            "---",
            "",
        ]
        if analysis.get("extracted_text"):
            lines.extend(["## Extracted Text / النص المستخرج", "", analysis["extracted_text"], ""])
        if analysis.get("steps"):
            lines.extend(["## Solution Steps / خطوات التنفيذ", ""])
            for idx, step in enumerate(analysis["steps"], start=1):
                lines.append(f"{idx}. {step}")
            lines.append("")
        if analysis.get("markdown_summary"):
            lines.extend(["## Documentation Summary / الملخص التوثيقي", "", analysis["markdown_summary"], ""])
        return "\n".join(lines).strip()

    def analyze_image_transient(
        self,
        image_bytes: bytes,
        filename: str = "query_image.png",
        query_hint: str = "",
    ) -> Dict[str, Any]:
        """
        Analyzes an image attached to a live `/api/rag/query` request without indexing it
        permanently into ChromaDB.
        """
        vl_result = self._call_qwen_vl(image_bytes, topic_or_crop="Query Visual", caption=query_hint)
        used = vl_result is not None
        if vl_result is None:
            vl_result = self._build_fallback_analysis(
                filename=filename,
                category="visual_knowledge",
                country="Jordan",
                topic_or_crop=query_hint or "Query Visual",
                caption=query_hint,
            )
        return {"vision_model_used": used, **vl_result}

    def ingest_image(
        self,
        image_bytes: bytes,
        filename: str,
        category: Optional[str] = "plant_guides",
        country: Optional[str] = "Jordan",
        topic_or_crop: Optional[str] = "General",
        source_date: Optional[str] = None,
        caption: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Saves the image, converts it to a structured Markdown card via Qwen2-VL,
        and embeds/indexes it into `docs_multimodal_collection` with `image_url`.
        """
        self._ensure_dirs()
        ext = Path(filename).suffix.lower()
        if ext not in SUPPORTED_IMAGE_EXTENSIONS:
            raise ValueError(
                f"Unsupported image extension '{ext}'. Supported: {sorted(SUPPORTED_IMAGE_EXTENSIONS)}"
            )

        saved_name = self._safe_image_filename(filename)
        saved_path = self.images_dir / saved_name
        saved_path.write_bytes(image_bytes)
        image_url = f"/api/rag/media/{saved_name}"

        eff_topic = (topic_or_crop or "").strip() or "General"
        eff_cat = (category or "").strip() or "plant_guides"
        eff_country = (country or "").strip() or "Jordan"
        eff_caption = (caption or "").strip()

        vl_res = self._call_qwen_vl(image_bytes, topic_or_crop=eff_topic, caption=eff_caption)
        vision_used = vl_res is not None
        if vl_res is None:
            vl_res = self._build_fallback_analysis(
                filename=filename,
                category=eff_cat,
                country=eff_country,
                topic_or_crop=eff_topic,
                caption=eff_caption,
            )

        base_meta = build_doc_metadata(
            category=eff_cat,
            country=eff_country,
            topic_or_crop=eff_topic,
            source_date=source_date,
            source_filename=saved_name,
            doc_type="image_vl",
            image_url=image_url,
            image_mode=vl_res["image_mode"],
            title=vl_res["title"],
        )
        markdown_card = self._format_markdown_card(vl_res, base_meta)

        md_out = self.markdown_dir / f"{Path(saved_name).stem}.md"
        md_out.write_text(markdown_card, encoding="utf-8")

        chunks = chunk_markdown(markdown_card)
        ids: List[str] = []
        metas: List[Dict[str, Any]] = []
        for idx, ch in enumerate(chunks):
            digest = hashlib.md5(ch.encode("utf-8")).hexdigest()[:10]
            ids.append(f"img_{Path(saved_name).stem}_c{idx}_{digest}")
            metas.append(
                build_doc_metadata(
                    category=base_meta["category"],
                    country=base_meta["country"],
                    topic_or_crop=base_meta["topic_or_crop"],
                    source_date=base_meta["source_date"],
                    source_filename=saved_name,
                    doc_type="image_vl",
                    image_url=image_url,
                    image_mode=vl_res["image_mode"],
                    page_number=1,
                    chunk_index=idx,
                    title=vl_res["title"],
                )
            )

        stored = self.vector_store.upsert_chunks(chunks, metas, ids)

        return {
            "status": "success",
            "division": "documentation",
            "image_filename": saved_name,
            "image_url": image_url,
            "image_mode": vl_res["image_mode"],
            "vision_model_used": vision_used,
            "vision_model": self.vision_model,
            "steps_extracted": vl_res.get("steps", []),
            "chunks_stored": stored,
            "collection_total_items": self.vector_store.count(),
            "metadata": base_meta,
            "markdown_card": markdown_card,
        }


vision_processor = VisionProcessor()
