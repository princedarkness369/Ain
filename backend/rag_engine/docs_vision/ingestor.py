"""
Division 1 - Standardized Document Ingestion Pipeline (`ingestor.py`)
===================================================================
Accepts documents (.pdf, .docx, .txt, .md), converts and normalizes them into
clean, structured Markdown documentation with strict metadata tags:
  - division: "documentation"
  - category: e.g. "country_reports", "policies_decisions", "farming_methods", "plant_guides"
  - country: e.g. "Jordan"
  - topic_or_crop: string
  - source_date: string (YYYY-MM-DD)
Then chunks and embeds via `BAAI/bge-m3` into `docs_multimodal_collection`.
"""

from __future__ import annotations

import hashlib
import importlib
import logging
import re
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

from config import RAG_DOCUMENTS_DIR
from rag_engine.docs_vision.vector_store import DocsVectorStore, docs_vector_store

logger = logging.getLogger("jordans_eye.rag_engine.ingestor")

SUPPORTED_DOC_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}
DEFAULT_CHUNK_SIZE = 600
DEFAULT_CHUNK_OVERLAP = 80

KNOWN_CATEGORIES = {
    "country_reports",
    "policies_decisions",
    "farming_methods",
    "plant_guides",
    "visual_knowledge",
}


def normalize_category(category: Optional[str]) -> str:
    if not category or not str(category).strip():
        return "farming_methods"
    slug = re.sub(r"[^a-z0-9_]+", "_", str(category).strip().lower()).strip("_")
    return slug or "farming_methods"


def build_doc_metadata(
    category: Optional[str] = None,
    country: Optional[str] = None,
    topic_or_crop: Optional[str] = None,
    source_date: Optional[str] = None,
    source_filename: str = "",
    doc_type: str = "md",
    image_url: str = "",
    image_mode: str = "",
    page_number: int = 1,
    chunk_index: int = 0,
    title: Optional[str] = None,
) -> Dict[str, Any]:
    """Builds the strict Division 1 metadata dictionary for ChromaDB indexing."""
    eff_date = (source_date or "").strip() or date.today().isoformat()
    eff_country = (country or "").strip() or "Jordan"
    eff_topic = (topic_or_crop or "").strip() or "General"
    eff_cat = normalize_category(category)

    return {
        "division": "documentation",
        "category": eff_cat,
        "country": eff_country,
        "topic_or_crop": eff_topic,
        "source_date": eff_date,
        "source_filename": source_filename,
        "title": (title or Path(source_filename).stem or eff_topic).strip(),
        "doc_type": doc_type,
        "image_url": image_url or "",
        "image_mode": image_mode or "",
        "page_number": int(page_number),
        "chunk_index": int(chunk_index),
        "ingested_at": datetime.now(timezone.utc).isoformat(),
    }


def _extract_pdf_to_markdown(file_path: Path) -> List[Tuple[int, str]]:
    """Extracts PDF pages and tables into clean Markdown sections using PyMuPDF."""
    pages: List[Tuple[int, str]] = []
    try:
        fitz = importlib.import_module("fitz")  # PyMuPDF

        doc = fitz.open(str(file_path))
        for idx in range(len(doc)):
            page = doc[idx]
            raw_text = page.get_text("text").strip()
            tables_md: List[str] = []
            try:
                for tab in page.find_tables():
                    rows = tab.extract()
                    if rows and len(rows) > 1:
                        headers = [str(c or "").strip().replace("\n", " ") for c in rows[0]]
                        md_lines = [
                            "| " + " | ".join(headers) + " |",
                            "| " + " | ".join(["---"] * len(headers)) + " |",
                        ]
                        for row in rows[1:]:
                            cells = [str(c or "").strip().replace("\n", " ") for c in row]
                            md_lines.append("| " + " | ".join(cells) + " |")
                        tables_md.append("\n".join(md_lines))
            except Exception:
                pass

            combined = raw_text
            if tables_md:
                combined = (combined + "\n\n" + "\n\n".join(tables_md)).strip()
            if combined:
                pages.append((idx + 1, combined))
        doc.close()
    except ImportError:
        logger.warning("PyMuPDF (fitz) unavailable; reading PDF as plain text fallback.")
        txt = file_path.read_text(encoding="utf-8", errors="ignore").strip()
        if txt:
            pages.append((1, txt))
    return pages


def _extract_docx_to_markdown(file_path: Path) -> List[Tuple[int, str]]:
    """Extracts Word paragraphs, headings, and tables into clean Markdown."""
    import docx

    doc = docx.Document(str(file_path))
    blocks: List[str] = []

    for p in doc.paragraphs:
        txt = p.text.strip()
        if not txt:
            continue
        style_name = (p.style.name or "").lower() if p.style else ""
        if "heading 1" in style_name or "title" in style_name:
            blocks.append(f"# {txt}")
        elif "heading 2" in style_name:
            blocks.append(f"## {txt}")
        elif "heading 3" in style_name:
            blocks.append(f"### {txt}")
        else:
            blocks.append(txt)

    for t_idx, table in enumerate(doc.tables):
        if not table.rows:
            continue
        headers = [c.text.strip().replace("\n", " ") for c in table.rows[0].cells]
        md_lines = [
            f"### Table {t_idx + 1}",
            "| " + " | ".join(headers) + " |",
            "| " + " | ".join(["---"] * len(headers)) + " |",
        ]
        for row in table.rows[1:]:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            md_lines.append("| " + " | ".join(cells) + " |")
        blocks.append("\n".join(md_lines))

    joined = "\n\n".join(blocks).strip()
    return [(1, joined)] if joined else []


def _extract_text_or_md(file_path: Path) -> List[Tuple[int, str]]:
    text = file_path.read_text(encoding="utf-8", errors="ignore").strip()
    return [(1, text)] if text else []


def normalize_to_markdown(
    body_text: str,
    title: str,
    metadata: Dict[str, Any],
) -> str:
    """Wraps extracted content in a standardized Markdown header + clean body."""
    cleaned_body = re.sub(r"\r\n?", "\n", body_text).strip()
    cleaned_body = re.sub(r"\n{3,}", "\n\n", cleaned_body)

    header = "\n".join(
        [
            f"# {title}",
            "",
            f"- **Division:** `{metadata['division']}`",
            f"- **Category:** `{metadata['category']}`",
            f"- **Country:** `{metadata['country']}`",
            f"- **Topic / Crop:** `{metadata['topic_or_crop']}`",
            f"- **Source Date:** `{metadata['source_date']}`",
            f"- **Source File:** `{metadata['source_filename']}`",
            "",
            "---",
            "",
        ]
    )
    return header + cleaned_body


def chunk_markdown(
    text: str,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    chunk_overlap: int = DEFAULT_CHUNK_OVERLAP,
) -> List[str]:
    """
    Splits Markdown cleanly while preserving headings, paragraphs, and tables.
    Supports both Arabic and English sentence punctuation.
    """
    text = (text or "").strip()
    if not text:
        return []
    if len(text) <= chunk_size:
        return [text]

    blocks = re.split(r"(\n\n+)", text)
    chunks: List[str] = []
    buf: List[str] = []
    buf_len = 0

    for block in blocks:
        b_len = len(block)
        if buf_len + b_len <= chunk_size:
            buf.append(block)
            buf_len += b_len
        elif b_len > chunk_size:
            sentences = re.split(r"([.؛;\n!؟\?]+)", block)
            for s in sentences:
                s_len = len(s)
                if buf_len + s_len <= chunk_size:
                    buf.append(s)
                    buf_len += s_len
                else:
                    if buf:
                        chunks.append("".join(buf).strip())
                    overlap = "".join(buf)[-chunk_overlap:] if buf else ""
                    buf = [overlap, s] if overlap else [s]
                    buf_len = len("".join(buf))
        else:
            if buf:
                chunks.append("".join(buf).strip())
            overlap = "".join(buf)[-chunk_overlap:] if buf else ""
            buf = [overlap, block] if overlap else [block]
            buf_len = len("".join(buf))

    if buf:
        tail = "".join(buf).strip()
        if tail:
            chunks.append(tail)

    return [c for c in chunks if len(c) > 15]


class DocumentIngestor:
    """Division 1 standardized document-to-Markdown ingestion orchestrator."""

    def __init__(
        self,
        docs_root: Union[str, Path] = RAG_DOCUMENTS_DIR,
        vector_store: Optional[DocsVectorStore] = None,
    ) -> None:
        self.docs_root = Path(docs_root)
        self.uploads_dir = self.docs_root / "uploads"
        self.markdown_dir = self.docs_root / "normalized_md"
        self.vector_store = vector_store or docs_vector_store

    def _ensure_dirs(self) -> None:
        self.docs_root.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.markdown_dir.mkdir(parents=True, exist_ok=True)

    @staticmethod
    def _safe_filename(filename: str) -> str:
        stem = re.sub(r"[^\w\-.]+", "_", Path(filename).stem).strip("_") or "document"
        ext = Path(filename).suffix.lower()
        return f"{stem}{ext}"

    def ingest_file(
        self,
        file_path: Path,
        category: Optional[str] = None,
        country: Optional[str] = None,
        topic_or_crop: Optional[str] = None,
        source_date: Optional[str] = None,
        title: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Normalizes an existing file on disk to Markdown and indexes it into ChromaDB."""
        self._ensure_dirs()
        ext = file_path.suffix.lower()
        if ext not in SUPPORTED_DOC_EXTENSIONS:
            raise ValueError(
                f"Unsupported document format '{ext}'. Supported: {sorted(SUPPORTED_DOC_EXTENSIONS)}"
            )

        if ext == ".pdf":
            page_records = _extract_pdf_to_markdown(file_path)
        elif ext == ".docx":
            page_records = _extract_docx_to_markdown(file_path)
        else:
            page_records = _extract_text_or_md(file_path)

        if not page_records:
            raise ValueError(f"No readable text content could be extracted from '{file_path.name}'.")

        doc_title = (title or file_path.stem.replace("_", " ")).strip()
        base_meta = build_doc_metadata(
            category=category,
            country=country,
            topic_or_crop=topic_or_crop,
            source_date=source_date,
            source_filename=file_path.name,
            doc_type=ext.lstrip("."),
            title=doc_title,
        )

        all_markdown_pages: List[str] = []
        total_chunks = 0
        for page_num, body_txt in page_records:
            md_doc = (
                normalize_to_markdown(body_txt, title=doc_title, metadata=base_meta)
                if page_num == 1
                else body_txt
            )
            all_markdown_pages.append(md_doc)
            chunks = chunk_markdown(md_doc)
            if not chunks:
                continue

            ids: List[str] = []
            metas: List[Dict[str, Any]] = []
            for idx, ch in enumerate(chunks):
                digest = hashlib.md5(ch.encode("utf-8")).hexdigest()[:10]
                cid = f"doc_{file_path.stem}_p{page_num}_c{idx}_{digest}"
                ids.append(cid)
                metas.append(
                    build_doc_metadata(
                        category=base_meta["category"],
                        country=base_meta["country"],
                        topic_or_crop=base_meta["topic_or_crop"],
                        source_date=base_meta["source_date"],
                        source_filename=file_path.name,
                        doc_type=ext.lstrip("."),
                        page_number=page_num,
                        chunk_index=idx,
                        title=doc_title,
                    )
                )
            total_chunks += self.vector_store.upsert_chunks(chunks, metas, ids)

        full_markdown = "\n\n".join(all_markdown_pages)
        md_out_path = self.markdown_dir / f"{file_path.stem}.md"
        md_out_path.write_text(full_markdown, encoding="utf-8")

        return {
            "status": "success",
            "division": "documentation",
            "filename": file_path.name,
            "markdown_file": md_out_path.name,
            "chunks_stored": total_chunks,
            "collection_total_items": self.vector_store.count(),
            "metadata": base_meta,
            "markdown_preview": full_markdown[:600],
        }

    def ingest_uploaded_bytes(
        self,
        file_bytes: bytes,
        filename: str,
        category: Optional[str] = None,
        country: Optional[str] = None,
        topic_or_crop: Optional[str] = None,
        source_date: Optional[str] = None,
        title: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Persists an uploaded file safely and runs the Markdown normalization + indexing pipeline."""
        self._ensure_dirs()
        safe_name = self._safe_filename(filename)
        ext = Path(safe_name).suffix.lower()
        if ext not in SUPPORTED_DOC_EXTENSIONS:
            raise ValueError(
                f"Unsupported document extension '{ext}'. Supported: {sorted(SUPPORTED_DOC_EXTENSIONS)}"
            )

        dest = self.uploads_dir / safe_name
        dest.write_bytes(file_bytes)
        return self.ingest_file(
            file_path=dest,
            category=category,
            country=country,
            topic_or_crop=topic_or_crop,
            source_date=source_date,
            title=title,
        )


document_ingestor = DocumentIngestor()
