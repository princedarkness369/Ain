FROM python:3.10-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app:/app/backend \
    PORT=8080 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    TORCH_NUM_THREADS=2 \
    TOKENIZERS_PARALLELISM=false \
    JE_ENABLE_NEURAL_EMBEDDINGS=0

WORKDIR /app

# System dependencies for LightGBM/XGBoost (libgomp1), OpenCV/Keras (libgl1, libglib2.0-0),
# and PostgreSQL/C extensions (libpq-dev, build-essential)
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    libgl1 \
    libglib2.0-0 \
    libpq-dev \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

# Install CPU PyTorch first (keeps image lean on Fly.io), then project requirements + earthengine-api
COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r requirements.txt earthengine-api

# Copy backend, trained ML models, and built frontends
COPY backend/ ./backend/
COPY models/ ./models/
COPY frontend/ ./frontend/
COPY frontend-react/dist/ ./frontend-react/dist/

EXPOSE 8080

# Single Uvicorn worker prevents duplicating PyTorch/Keras + GBDT models in 2 GB RAM
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--timeout-keep-alive", "75"]


