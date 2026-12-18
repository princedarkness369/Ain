-- 1. SYSTEM_USER
CREATE TABLE "SYSTEM_USER" (
    user_id          VARCHAR(50) PRIMARY KEY,
    full_name        VARCHAR(100) NOT NULL,
    phone_number     VARCHAR(30),
    email            VARCHAR(100),
    role             VARCHAR(30) NOT NULL DEFAULT 'agronomist',
    assigned_region  VARCHAR(50),
    password_hash    VARCHAR(255),
    created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. FARM_HISTORY
CREATE TABLE "FARM_HISTORY" (
    farm_id          VARCHAR(50) PRIMARY KEY,
    owner_id         VARCHAR(50) NOT NULL REFERENCES "SYSTEM_USER"(user_id),
    farm_name        VARCHAR(100) NOT NULL,
    region           VARCHAR(50) NOT NULL,
    center_lat       DOUBLE PRECISION NOT NULL,
    center_lon       DOUBLE PRECISION NOT NULL,
    area_dunums      DOUBLE PRECISION NOT NULL DEFAULT 10.0,
    crop_type        VARCHAR(50) NOT NULL DEFAULT 'Tomato',
    soil_type        VARCHAR(50) DEFAULT 'Sandy_Loam',
    irrigation_type  VARCHAR(50) DEFAULT 'Drip',
    created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. PIXEL_LIVE
CREATE TABLE "PIXEL_LIVE" (
    pixel_id            VARCHAR(80) PRIMARY KEY,
    farm_id             VARCHAR(50) REFERENCES "FARM_HISTORY"(farm_id),
    region              VARCHAR(50) NOT NULL,
    lat                 DOUBLE PRECISION NOT NULL,
    lon                 DOUBLE PRECISION NOT NULL,
    date                TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    vci                 DOUBLE PRECISION NOT NULL,
    ndvi                DOUBLE PRECISION NOT NULL,
    ndwi                DOUBLE PRECISION NOT NULL,
    soil_moisture       DOUBLE PRECISION NOT NULL,
    lst                 DOUBLE PRECISION NOT NULL,
    temperature         DOUBLE PRECISION NOT NULL,
    anomalies           DOUBLE PRECISION NOT NULL,
    drought_risk_class  VARCHAR(50) NOT NULL DEFAULT 'Normal_Condition',
    et0_fao             DOUBLE PRECISION NOT NULL DEFAULT 4.5
);

-- 4. DISEASE_DIAGNOSIS
CREATE TABLE "DISEASE_DIAGNOSIS" (
    diagnosis_id           VARCHAR(60) PRIMARY KEY,
    farm_id                VARCHAR(50) NOT NULL REFERENCES "FARM_HISTORY"(farm_id),
    pixel_id               VARCHAR(80),
    user_id                VARCHAR(50) NOT NULL REFERENCES "SYSTEM_USER"(user_id),
    image_path             VARCHAR(255),
    predicted_disease      VARCHAR(100) NOT NULL,
    confidence             DOUBLE PRECISION NOT NULL,
    diagnostic_category    VARCHAR(50) NOT NULL,
    rag_treatment_summary  TEXT,
    diagnosed_at           TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 5. REGIONAL_DROUGHT_STUDY
CREATE TABLE "REGIONAL_DROUGHT_STUDY" (
    study_id                         VARCHAR(60) PRIMARY KEY,
    region                           VARCHAR(50) NOT NULL,
    study_date                       DATE NOT NULL DEFAULT CURRENT_DATE,
    mean_ndvi                        DOUBLE PRECISION NOT NULL,
    mean_ndwi                        DOUBLE PRECISION NOT NULL,
    mean_vci                         DOUBLE PRECISION NOT NULL,
    evapotranspiration_et0           DOUBLE PRECISION NOT NULL,
    drought_severity_index           DOUBLE PRECISION NOT NULL,
    forecast_step_days               INTEGER NOT NULL DEFAULT 5,
    predicted_trend                  VARCHAR(50) NOT NULL DEFAULT 'Stable',
    compensation_water_m3_per_dunum  DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    notes                            TEXT
);

-- 6. AGRONOMIST_ASSIGNMENT
CREATE TABLE "AGRONOMIST_ASSIGNMENT" (
    assignment_id         VARCHAR(60) PRIMARY KEY,
    agronomist_id         VARCHAR(50) NOT NULL REFERENCES "SYSTEM_USER"(user_id),
    farm_id               VARCHAR(50) NOT NULL REFERENCES "FARM_HISTORY"(farm_id),
    region                VARCHAR(50) NOT NULL,
    priority_level        VARCHAR(30) NOT NULL DEFAULT 'ROUTINE',
    scheduled_visit_date  DATE NOT NULL,
    visit_status          VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    field_notes           TEXT,
    assigned_at           TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 7. COMMUNITY_EXP
CREATE TABLE "COMMUNITY_EXP" (
    exp_id               VARCHAR(60) PRIMARY KEY,
    farmer_id            VARCHAR(50) NOT NULL REFERENCES "SYSTEM_USER"(user_id),
    farmer_name          VARCHAR(100) NOT NULL,
    region               VARCHAR(50) NOT NULL,
    crop_planted         VARCHAR(50) NOT NULL,
    action_taken         TEXT NOT NULL,
    ndvi_before          DOUBLE PRECISION NOT NULL,
    ndvi_after_15d       DOUBLE PRECISION NOT NULL,
    recovery_percentage  DOUBLE PRECISION NOT NULL,
    satellite_verified   BOOLEAN NOT NULL DEFAULT FALSE,
    verification_date    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);