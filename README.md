<div align="center">

# عين الأردن — Jordan's Eye

### Intelligent Satellite Drought Forecasting, Precision Agritech, Computer Vision & Local Agronomic RAG Platform

**Bachelor's Graduation Project — The University of Jordan (الجامعة الأردنية)**

[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14%2B-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Flutter](https://img.shields.io/badge/Flutter-Mobile%20App-02569B?logo=flutter&logoColor=white)](https://flutter.dev/)
[![ML Stack](https://img.shields.io/badge/ML-LightGBM%20%7C%20XGBoost%20%7C%20CatBoost-10A37F)](#2-machine-learning--computer-vision-models)
[![PyTorch](https://img.shields.io/badge/Vision-MobileNetV3%20%2B%20Grad--CAM-EE4C2C?logo=pytorch&logoColor=white)](#plant-disease-vision-engine)
[![Local RAG](https://img.shields.io/badge/Local%20AI-Ollama%20Qwen2.5%20%2B%20ChromaDB-156D36)](#local-multimodal-rag--reports-studio)

</div>

---

## Abstract

**Jordan's Eye (عين الأردن)** is a full-stack smart agriculture, hydrological decision-support, and drought early-warning platform engineered for **Jordan's diverse agricultural landscapes across all 12 Governorates and 24 Environmental Zones** (`region_code` `0..23`). Built as a Bachelor's Graduation Project at **The University of Jordan (الجامعة الأردنية)**, the system bridges earth observation, multi-family time-series machine learning, deep learning plant pathology, and privacy-preserving local Generative AI into a unified Web, API, and Flutter mobile ecosystem.

Unlike generic classification wrappers, Jordan's Eye runs a continuous dual-horizon stacking pipeline (`drought_forecaster_v2.joblib`) alongside a `MobileNetV3-Large` + `Grad-CAM` computer-vision leaf analyzer, a `ChromaDB` + `Ollama` (`qwen2.5:7b` / `qwen2-vl:7b`) retrieval-augmented agronomic advisor, an automated multi-zone telemetry scheduler, and a bilingual Arabic/English **Executive PDF Reports Studio** covering **5-day tactical (`5d`)** and **multi-month (`1m`–`12m`)** plans tailored with crop `FAO-56` water budgets and fertilizer prescriptions.

---

## Table of Contents

1. [System Architecture](#1-system-architecture)
2. [Machine Learning & Computer Vision Models](#2-machine-learning--computer-vision-models)
3. [Local Multimodal RAG & Reports Studio](#3-local-multimodal-rag--reports-studio)
4. [Platform Modules & User Roles](#4-platform-modules--user-roles)
5. [Repository Structure](#5-repository-structure)
6. [Setup & Installation Guide](#6-setup--installation-guide)
7. [Verification & Testing](#7-verification--testing)
8. [Academic Context — The University of Jordan](#8-academic-context--the-university-of-jordan)

---

## 1. System Architecture

Jordan's Eye follows a **Same-Origin Unified Architecture** served by `FastAPI` (`backend/main.py`) alongside a cross-platform **Flutter** companion client (`mobile_app/`):

```mermaid
flowchart LR
    A["Satellite & Weather Telemetry<br/>12-Gov 5-Day Dataset · Esri Imagery · Open-Meteo"] --> B["Causal Feature & MIDAS Pipeline<br/>129 (5-Day) & 102 (Monthly) Features"]
    F["Field Inputs & Camera<br/>Leaf Photos · Soil/Water PDFs · Fertilizer Profile"] --> C1["PlantDiseaseNet<br/>MobileNetV3 + Grad-CAM"]
    F --> C2["Local Multimodal RAG<br/>ChromaDB + BAAI/bge-m3 + Ollama Qwen"]

    B --> M["drought_forecaster_v2.joblib<br/>StackingLevelDeltaForecaster<br/>LightGBM + XGBoost + CatBoost (NNLS)"]
    M --> API["FastAPI Backend (/api/*)<br/>Auth · Telemetry · Forecasts · Studio PDF"]
    C1 --> API
    C2 --> API

    API <--> DB[("PostgreSQL<br/>7-Table Core Schema +<br/>v2 Zones, 5-Day Obs & Audit")]
    API --> WEB["Bilingual Web Platform (frontend/)<br/>Farmer · Agronomist · Researcher · Admin · Studio"]
    API --> MOB["Flutter Mobile App (mobile_app/)<br/>Field Maps · Scanner · AI Advisor · Reports"]
```

### Coverage: 12 Governorates / 24 Environmental Zones
All forecasting models, spatial coordinate lookups, and monitoring schedules operate uniformly across **24 canonical environmental zones** sorted across all **12 Jordanian Governorates**:
- **Northern Highlands & Valley:** Irbid (`Bani_Kinanah`, `Wadi_Rayan`), Ajloun (`Kufranjah`, `Ras_Munif`), Jerash (`Burma`, `Suf`), Mafraq (`Khaldiyah`, `Safawi_Badia`).
- **Central Basins & Rift Valley:** Balqa (`Deir_Alla`, `Salt_Highlands`), Amman (`Muwaqqar`, `Naour_Hisban`), Zarqa (`Azraq_Oasis`, `Dulail`), Madaba (`Plains`, `Wadi_Mujib`).
- **Southern Plains, Highlands & Arava:** Karak (`Ghor_Safi`, `Rabba_Plains`), Tafilah (`Dana_Highlands`, `Ghor_Fifa`), Maan (`Jafr_Basin`, `Shoubak`), Aqaba (`Disi_Wadi_Rum`, `Wadi_Araba`).

---

## 2. Machine Learning & Computer Vision Models

### Continuous Drought Forecaster (`models/drought_forecaster_v2.joblib`)
Defined in [models/stacking_forecaster.py](models/stacking_forecaster.py) and executed in [backend/satellite_service.py](backend/satellite_service.py), `StackingLevelDeltaForecaster` combines **Level** ($f_{\text{lvl}}(X)$) and **Delta** ($y_{\text{cur}} + f_{\text{dlt}}(X)$) predictions across three gradient-boosting families (**LightGBM**, **XGBoost**, and **CatBoost**) blended via Non-Negative Least Squares (`NNLS`) weights:

1. **Track A (`m2_5day`) — 5-Day Physical & Spectral Regression (`129` Causal Features):**
   Predicts `+5d` continuous trajectories for `NDVI`, `NDWI`, `Soil_Moisture`, `LST`, `Temperature`, and `Anomalies` using causal VCI cloud-dropout despiking, 5-day lags, velocity/acceleration, rolling moments, expanding monthly climatology, regional same-date pooling, physical interactions (`NDWI_x_SM`, `NDVI_x_SM`, `LST_minus_Temp`), and cyclical encodings.
2. **Track B (`m1_monthly`) — Multi-Horizon Monthly VCI Outlook (`102` MIDAS Features):**
   Aggregates intra-month steps (`s1..s6`), end-of-month snapshots (`_eom`), and rolling `+5d` predictions to forecast `+1m` and `+2m` continuous `VCI` scores clamped to `[0, 100]`.
3. **Deterministic Severity & Classification:**
   - `drought_severity_idx = round(100.0 - VCI, 2)`
   - Categories: `Extreme_Drought` (`< 20`), `Severe_Drought` (`< 35`), `Moderate_Drought` (`< 50`), `Normal_Condition` (`< 65`), `Optimal_Vegetation` (`>= 65`).

#### Verified Model Benchmark Metrics (Saved inside `drought_forecaster_v2.joblib`)

| Horizon | Target Variable | Model RMSE | Persistence RMSE | Skill Gain (%) | $R^2$ (%) |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **5-Day (`+5d`)** | `NDVI` | `0.0410` | `0.0455` | `+9.93%` | `94.64%` |
| **5-Day (`+5d`)** | `NDWI` | `0.0344` | `0.0377` | `+8.74%` | `92.29%` |
| **5-Day (`+5d`)** | `Soil_Moisture` | `0.0296` | `0.0272` | `-8.87%` | `90.67%` |
| **5-Day (`+5d`)** | `LST` | `2.8719` | `2.7112` | `-5.93%` | `91.93%` |
| **5-Day (`+5d`)** | `Temperature` | `1.8617` | `2.2075` | `+15.67%` | `92.23%` |
| **5-Day (`+5d`)** | `Anomalies` | `0.4463` | `0.4968` | `+10.16%` | `84.74%` |
| **Monthly (`+1m`)** | `VCI` | `12.6090` | `20.0505` | `+37.11%` | `81.97%` |
| **Monthly (`+2m`)** | `VCI` | `19.4107` | `31.5769` | `+38.53%` | `57.56%` |

<a id="plant-disease-vision-engine"></a>
### Plant Disease Vision Engine (`models/plant_disease_model.pt`)
Implemented in [backend/disease_service.py](backend/disease_service.py):
- **Architecture:** Custom `PlantDiseaseNet` built on `MobileNetV3-Large` (`960`-channel feature backbone + `Dropout(0.3)` + `Linear(960, 512)` head) across **38 crop & pathology classes**.
- **Explainability (`Grad-CAM`):** Extracts gradients from the final convolutional layer and blends a spatial attention heatmap (`alpha = 0.38`) onto the leaf image so farmers and agronomists see the exact infected zone.

---

<a id="local-multimodal-rag--reports-studio"></a>
## 3. Local Multimodal RAG & Reports Studio

- **Offline-Capable Knowledge Engine ([backend/qwen_rag_agent.py](backend/qwen_rag_agent.py), [backend/rag_ingestion.py](backend/rag_ingestion.py)):**
  Ingests `.pdf`, `.docx`, `.txt`, `.md`, and field inspection images (`.png`, `.jpg`, `.jpeg`, `.webp`) into a local `ChromaDB` vector collection (`BAAI/bge-m3` embeddings with deterministic fallback) paired with local `Ollama` (`qwen2.5:7b` & `qwen2-vl:7b`) and grounded in verified `COMMUNITY_EXP` satellite outcomes. *(See [docs/RAG_ARCHITECTURE_EXPLAINED.md](docs/RAG_ARCHITECTURE_EXPLAINED.md) for full details.)*
- **Interactive Web Reports & Documentation Studio (`frontend/index.html#reports-studio`):**
  - Accessible directly on desktop and mobile phones (`360px`–`430px` responsive layout, native share sheet / PDF export).
  - Generates **5-day (`5d`)** or **multi-month (`1m`, `2m`, `3m`, `6m`, `12m`)** agronomic schedules.
  - Supports customized fertilizer selection (`NPK_Balanced`, `High_Potassium`, `Calcium_Nitrate`, `Urea_Nitrogen`, `Humic_Fulvic`, `Organic_Compost`, `Custom`), custom dosage overrides, FAO-56 water allocation (`m3/dunum`), live JSON previews (`POST /api/reports/studio/preview`), and bilingual **PDF generation (`POST /api/reports/studio/pdf`)** via `fpdf2` + `arabic_reshaper` + `python-bidi` ([backend/pdf_report_service.py](backend/pdf_report_service.py)).

---

## 4. Platform Modules & User Roles

| Surface / Portal | Target Audience | Key Capabilities |
| :--- | :--- | :--- |
| **Landing & Reports Studio** (`index.html`) | All Visitors & Field Teams | 3D interactive globe, 12-governorate ecological showcase, mobile showcase, instant 5-day/monthly PDF Reports Studio & RAG document uploader. |
| **Farmer Workspace** (`farmer.html`) | Farmers & Landholders | Multi-farm switcher, `10m × 10m` Leaflet pixel grid, polygon boundary locking, live `ET₀` compensation irrigation, leaf camera diagnostics, & PDF export. |
| **Agronomist Portal** (`agronomist.html`) | Agronomists & Advisors | Field assignment management, inspection report authoring, leaf pathology + Grad-CAM audit, and monthly multi-zone scheduler. |
| **Researcher Observatory** (`researcher.html`) | Researchers & Institutions | Cross-governorate basin comparison, forecasting laboratory, `GeoJSON`/CSV scientific exports, and multi-year zone scheduling. |
| **Admin Governance** (`admin.html`) | System Administrators | User/role governance (`HMAC-SHA256` + `PBKDF2`), ML audit provenance inspection (`/api/audit/summary`), and platform telemetry health. |
| **Flutter Mobile App** (`mobile_app/`) | Field Mobile Users (Android/iOS) | Interactive `flutter_map` field explorer, leaf camera scanner, farm manager, push notifications, offline/online API sync, and `AIAdvisorSheet`. |

---

## 5. Repository Structure

```text
Ain (Jordan's Eye)/
├── backend/
│   ├── main.py                     # FastAPI application entrypoint & automated background scheduler
│   ├── api_routes.py               # REST endpoints: Auth, Farms, Satellite v2, RAG, Disease, Studio PDF
│   ├── config.py                   # Centralized settings & environment configuration
│   ├── db_connection.py            # SQLAlchemy ORM & PostgreSQL relational queries
│   ├── satellite_service.py        # Stacking v2 feature pipeline, live weather/Esri calibration & inference
│   ├── disease_service.py          # PyTorch MobileNetV3 plant pathology + Grad-CAM service
│   ├── qwen_rag_agent.py           # Two-stage local Ollama Qwen + ChromaDB RAG advisory agent
│   ├── rag_ingestion.py            # PDF / DOCX / Image ingestion into ChromaDB
│   ├── pdf_report_service.py       # Bilingual Arabic/English PDF generator (fpdf2 + RTL shaping)
│   ├── geometry_utils.py           # Geospatial polygon validation & 10m pixel grid utilities
│   ├── rag_documents/              # Seed agronomic references & sample leaf images
│   └── sql/                        # 01_schema_tables.sql, 02_indexes_constraints.sql, 03_seed_test_data.sql
├── database/
│   └── migrations/
│       └── v2_forecaster_migration.sql  # Idempotent PostgreSQL migration for 24 zones, 5d obs & v2 audit
├── datasets/
│   └── Jordans_Eye_12Gov_Data-20261211T175201Z-1-001/
│       └── Jordans_Eye_12Gov_Data/   # 12 Governorate 5-day Earth-observation CSV datasets (2022–2026)
├── docs/
│   ├── AI_MODELS_ARCHITECTURE.md   # Detailed ML, Computer Vision & RAG specification
│   └── RAG_ARCHITECTURE_EXPLAINED.md # Deep dive into local multimodal RAG engineering
├── frontend/
│   ├── index.html, farmer.html, agronomist.html, researcher.html, admin.html, metrics-guide.html, login.html, register.html
│   ├── css/                        # Design tokens, responsive themes, & WCAG light/dark palettes
│   ├── js/                         # Modular vanilla JS controllers, Leaflet map engine, & AR/EN i18n
│   └── vendor/                     # Self-hosted Leaflet, Globe.gl, Cobe, & Three.js bundles
├── mobile_app/
│   ├── lib/                        # Flutter screens (map, diagnosis, farms, auth, profile) & AI advisor widgets
│   └── pubspec.yaml                # Flutter SDK & package dependencies
├── models/
│   ├── stacking_forecaster.py      # Custom unpickling class (`StackingLevelDeltaForecaster`) & loader
│   ├── drought_forecaster_v2.joblib # Multi-family NNLS + MIDAS v2 drought forecasting artifact (19.1 MB)
│   └── plant_disease_model.pt      # Trained MobileNetV3 38-class leaf disease checkpoint (13.5 MB)
├── notebooks/
│   ├── eye1.ipynb                  # Drought forecasting training & evaluation notebook
│   └── plant_disease_colab.ipynb   # Plant disease vision training notebook
├── tests/
│   ├── test_forecaster_v2_integration.py  # End-to-end v2 artifact, causal pipeline & FastAPI checks
│   ├── test_endpoints.py           # Core API route verification
│   └── test_e2e_frontend_map.py    # Frontend & map integration tests
├── .env.example                    # Environment template (copy to `.env` before running)
├── requirements.txt                # Python backend dependencies
└── scripts/
    └── run.py                      # Unified platform launcher (Backend + Static Frontend)
```

---

## 6. Setup & Installation Guide

### Prerequisites
- **Python** `3.10+`
- **PostgreSQL** `14+` (`psql` or `pgAdmin 4`)
- **Flutter SDK** `3.19+` / Dart `>=3.3.0 <4.0.0` *(optional, only needed to build `mobile_app/`)*
- **Ollama** *(optional, for local LLM synthesis with `qwen2.5:7b` and `qwen2-vl:7b`; deterministic agronomic fallbacks operate offline automatically)*

### Step 1: Clone & Configure Environment
```bash
git clone https://github.com/princedarkness369/Ain.git
cd Ain

# Copy environment template and configure local DB/secrets
cp .env.example .env
```
*(On Windows PowerShell: `Copy-Item .env.example .env`)*

### Step 2: Initialize PostgreSQL Database
Create `jordans_eye_db` and run the schema scripts and v2 migration in order:
```sql
CREATE DATABASE jordans_eye_db;
```
```bash
psql -U postgres -d jordans_eye_db -f backend/sql/01_schema_tables.sql
psql -U postgres -d jordans_eye_db -f backend/sql/02_indexes_constraints.sql
psql -U postgres -d jordans_eye_db -f backend/sql/03_seed_test_data.sql
psql -U postgres -d jordans_eye_db -f database/migrations/v2_forecaster_migration.sql
```

### Step 3: Install Python Dependencies
```bash
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# Linux / macOS:
# source .venv/bin/activate

pip install -r requirements.txt
```

### Step 4: Launch the Unified Platform
```bash
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
*(Or execute `python scripts/run.py`.)*

Open in browser:
- **Main Portal & Reports Studio:** `http://127.0.0.1:8000/`
- **Interactive API Docs (Swagger UI):** `http://127.0.0.1:8000/docs`
- **Subsystem Health Check:** `http://127.0.0.1:8000/api/health`

### Step 5: Run Flutter Mobile Client *(Optional)*
```bash
cd mobile_app
flutter pub get
flutter run
```

---

## 7. Verification & Testing

Run the end-to-end `drought_forecaster_v2.joblib` and FastAPI integration test suite from the project root:
```bash
python tests/test_forecaster_v2_integration.py
python tests/test_modular_backend.py
```

---

## 8. Academic Context — The University of Jordan

- **Institution:** **The University of Jordan (الجامعة الأردنية)**, Amman, Jordan
- **Project Type:** Bachelor's Senior Graduation Project
- **Repository:** [github.com/princedarkness369/Ain](https://github.com/princedarkness369/Ain)
- **Domain:** Precision Agriculture, Hydrological & Drought Intelligence, Remote Sensing ML, Applied Computer Vision, and Localized RAG Systems.
