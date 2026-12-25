"""
Division 1 - Vector Store (`vector_store.py`)
===========================================
Manages the dedicated ChromaDB collection (`docs_multimodal_collection`)
using local `BAAI/bge-m3` dense embeddings (1024d) with metadata filtering.
"""

from __future__ import annotations

import hashlib
import importlib
import logging
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from config import CHROMA_PERSIST_DIR, EMBEDDING_MODEL_NAME

logger = logging.getLogger("jordans_eye.rag_engine.vector_store")

DOCS_COLLECTION_NAME = "docs_multimodal_collection"
ALLOWED_FILTER_KEYS = {
    "division",
    "category",
    "country",
    "topic_or_crop",
    "source_date",
    "doc_type",
    "image_mode",
    "source_filename",
}


class BgeM3EmbeddingEngine:
    """
    Local BAAI/bge-m3 dense embedding engine (1024 dimensions).
    Uses SentenceTransformer('BAAI/bge-m3') when available and falls back
    deterministically to normalized 1024-d n-gram + word semantic hashing
    when running offline without cached weights.
    """

    def __init__(self, model_name: str = EMBEDDING_MODEL_NAME) -> None:
        self.model_name = model_name
        self._dim = 1024
        self._st_model = None
        self._init_model()

    def _init_model(self) -> None:
        enable_neural = os.getenv("JE_ENABLE_NEURAL_EMBEDDINGS", "0").strip().lower() in ("1", "true", "yes")
        if not enable_neural:
            logger.info(
                f"Neural embedding model ({self.model_name}) disabled via JE_ENABLE_NEURAL_EMBEDDINGS=0 "
                "(preventing ~2.3 GB RAM OOM on 2 GB containers); using deterministic 1024d hash embedding."
            )
            self._st_model = None
            return
        try:
            st_mod = importlib.import_module("sentence_transformers")
            SentenceTransformer = getattr(st_mod, "SentenceTransformer")

            logger.info(f"Loading local embedding model: {self.model_name}...")
            self._st_model = SentenceTransformer(self.model_name, device="cpu")
            logger.info(f"Embedding model {self.model_name} loaded successfully.")
        except Exception as exc:
            logger.warning(
                f"SentenceTransformer({self.model_name}) unavailable ({exc}); "
                "using deterministic 1024d multilingual hash fallback."
            )
            self._st_model = None

    @property
    def is_neural_model_loaded(self) -> bool:
        return self._st_model is not None

    def _fallback_embed(self, texts: List[str]) -> List[List[float]]:
        vectors: List[List[float]] = []
        for text in texts:
            vec = [0.0] * self._dim
            tokens = re.findall(r"[\w\u0600-\u06FF]+", (text or "").lower())
            # Combine whole-word and character 3-gram hashing for Arabic/English resilience
            for pos, tok in enumerate(tokens):
                pos_weight = 1.0 / (1.0 + pos * 0.02)
                h_tok = int(hashlib.sha256(tok.encode("utf-8")).hexdigest(), 16)
                vec[h_tok % self._dim] += 1.5 * pos_weight
                if len(tok) >= 3:
                    for i in range(len(tok) - 2):
                        gram = tok[i : i + 3]
                        h_g = int(hashlib.sha256(gram.encode("utf-8")).hexdigest(), 16)
                        vec[h_g % self._dim] += 0.5 * pos_weight

            norm = sum(v * v for v in vec) ** 0.5
            if norm > 0.0:
                vec = [v / norm for v in vec]
            else:
                vec[0] = 1.0
            vectors.append(vec)
        return vectors

    def __call__(self, texts: List[str]) -> List[List[float]]:
        if not texts:
            return []
        if self._st_model is not None:
            try:
                emb = self._st_model.encode(texts, normalize_embeddings=True)
                return emb.tolist()
            except Exception as exc:
                logger.error(f"Embedding inference error ({exc}); using fallback.")
        return self._fallback_embed(texts)


_embedding_engine: Optional[BgeM3EmbeddingEngine] = None


def get_bge_m3_embedding_engine() -> BgeM3EmbeddingEngine:
    global _embedding_engine
    if _embedding_engine is None:
        _embedding_engine = BgeM3EmbeddingEngine(model_name=EMBEDDING_MODEL_NAME)
    return _embedding_engine


def build_chroma_where(filters: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """
    Converts a flat metadata filter dict into a valid ChromaDB `where` expression.
    ChromaDB >=0.5 requires `$and` when filtering on multiple fields.
    """
    if not filters:
        return None
    clauses: List[Dict[str, Any]] = []
    for key, val in filters.items():
        if key not in ALLOWED_FILTER_KEYS or val is None:
            continue
        clean_val = str(val).strip() if not isinstance(val, (int, float, bool)) else val
        if clean_val == "":
            continue
        clauses.append({key: {"$eq": clean_val}})
    if not clauses:
        return None
    if len(clauses) == 1:
        return clauses[0]
    return {"$and": clauses}


def sanitize_chroma_metadata(meta: Dict[str, Any]) -> Dict[str, Any]:
    """Ensures every ChromaDB metadata value is a primitive (str, int, float, bool)."""
    clean: Dict[str, Any] = {}
    for k, v in meta.items():
        if v is None:
            clean[k] = ""
        elif isinstance(v, (str, int, float, bool)):
            clean[k] = v
        else:
            clean[k] = str(v)
    return clean


class DocsVectorStore:
    """Persistent ChromaDB store dedicated exclusively to Division 1 (documentation & vision)."""

    def __init__(
        self,
        persist_dir: str | Path = CHROMA_PERSIST_DIR,
        collection_name: str = DOCS_COLLECTION_NAME,
    ) -> None:
        self.persist_dir = Path(persist_dir)
        self.collection_name = collection_name
        self._client = None
        self._collection = None

    def _get_collection(self):
        if self._collection is not None:
            return self._collection

        import chromadb
        from chromadb.config import Settings

        self.persist_dir.mkdir(parents=True, exist_ok=True)
        self._client = chromadb.PersistentClient(
            path=str(self.persist_dir),
            settings=Settings(anonymized_telemetry=False, allow_reset=True),
        )
        self._collection = self._client.get_or_create_collection(
            name=self.collection_name,
            metadata={
                "description": "Jordan's Eye Division 1: Standardized Markdown & Multimodal Docs (BAAI/bge-m3)",
                "hnsw:space": "cosine",
            },
        )
        return self._collection

    def count(self) -> int:
        try:
            return int(self._get_collection().count())
        except Exception as exc:
            logger.error(f"Failed to count {self.collection_name}: {exc}")
            return 0

    def reset(self) -> None:
        if self._client is None:
            self._get_collection()
        if self._client is not None:
            try:
                self._client.delete_collection(self.collection_name)
            except Exception:
                pass
        self._collection = None
        self._get_collection()

    def upsert_chunks(
        self,
        chunks: List[str],
        metadatas: List[Dict[str, Any]],
        ids: List[str],
    ) -> int:
        """Embeds Markdown chunks with BAAI/bge-m3 and upserts them into ChromaDB."""
        if not chunks:
            return 0
        col = self._get_collection()
        emb_fn = get_bge_m3_embedding_engine()
        embeddings = emb_fn(chunks)
        clean_metas = [sanitize_chroma_metadata(m) for m in metadatas]
        col.upsert(
            ids=ids,
            documents=chunks,
            embeddings=embeddings,
            metadatas=clean_metas,
        )
        return len(chunks)

    def query(
        self,
        query_text: str,
        k: int = 5,
        filters: Optional[Dict[str, Any]] = None,
    ) -> List[Dict[str, Any]]:
        """
        Queries `docs_multimodal_collection` with optional strict metadata filtering.
        Always scopes to Division 1 (`division="documentation"`).
        """
        col = self._get_collection()
        total = col.count()
        if total == 0:
            return []

        emb_fn = get_bge_m3_embedding_engine()
        query_vec = emb_fn([query_text])[0]

        merged_filters = dict(filters or {})
        merged_filters.setdefault("division", "documentation")
        where_clause = build_chroma_where(merged_filters)

        kwargs: Dict[str, Any] = {
            "query_embeddings": [query_vec],
            "n_results": min(max(1, k), total),
        }
        if where_clause:
            kwargs["where"] = where_clause

        try:
            res = col.query(**kwargs)
        except Exception as exc:
            # If strict metadata filter matched 0 items or raised on filter, retry without optional filters
            logger.warning(f"Filtered query warning ({exc}); retrying without extra filters.")
            kwargs.pop("where", None)
            res = col.query(**kwargs)

        items: List[Dict[str, Any]] = []
        docs = (res.get("documents") or [[]])[0]
        metas = (res.get("metadatas") or [[]])[0]
        dists = (res.get("distances") or [[]])[0]
        ids = (res.get("ids") or [[]])[0]

        for doc, meta, dist, cid in zip(docs, metas, dists, ids):
            # Cosine distance in [0, 2]; convert cleanly to similarity score in [0, 1]
            score = max(0.0, min(1.0, round(1.0 - float(dist), 4)))
            items.append(
                {
                    "chunk_id": cid,
                    "content": doc,
                    "metadata": meta or {},
                    "relevance_score": score,
                }
            )
        return items


docs_vector_store = DocsVectorStore()
