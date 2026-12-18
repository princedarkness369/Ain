"""
Division 1: Professional Documentation & Multimodal Knowledge Base (`docs_vision`).
Handles document normalization to Markdown, Qwen2-VL multimodal image-to-Markdown
processing, and BAAI/bge-m3 ChromaDB vector indexing (`docs_multimodal_collection`).
"""

from rag_engine.docs_vision.vector_store import (
    DOCS_COLLECTION_NAME,
    DocsVectorStore,
    docs_vector_store,
    get_bge_m3_embedding_engine,
)
from rag_engine.docs_vision.ingestor import (
    DocumentIngestor,
    document_ingestor,
    chunk_markdown,
    build_doc_metadata,
)
from rag_engine.docs_vision.vision_processor import (
    VisionProcessor,
    vision_processor,
)

__all__ = [
    "DOCS_COLLECTION_NAME",
    "DocsVectorStore",
    "docs_vector_store",
    "get_bge_m3_embedding_engine",
    "DocumentIngestor",
    "document_ingestor",
    "chunk_markdown",
    "build_doc_metadata",
    "VisionProcessor",
    "vision_processor",
]
