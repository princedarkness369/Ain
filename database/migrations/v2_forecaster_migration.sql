-- ==============================================================================
-- Jordan's Eye (عين الأردن) - v2 Continuous Drought Forecaster Migration
-- Artifact: drought_forecaster_v2.joblib (12 Governorates / 24 Environmental Zones)
-- Idempotent PostgreSQL Migration (Safe for pgAdmin 4 & psql re-runs)
-- ==============================================================================

-- 1. environmental_zones: 24 environmental zones across 12 governorates (region_code 0..23)
CREATE TABLE IF NOT EXISTS environmental_zones (
    zone_id         SERIAL PRIMARY KEY,
    region_code     SMALLINT NOT NULL UNIQUE,
    region_key      VARCHAR(64) NOT NULL UNIQUE,
    governorate_en  VARCHAR(48) NOT NULL,
    governorate_ar  VARCHAR(64) NOT NULL,
    center_lat      DOUBLE PRECISION NOT NULL,
    center_lon      DOUBLE PRECISION NOT NULL,
    climate_regime  VARCHAR(64) NULL
);

CREATE INDEX IF NOT EXISTS idx_env_zones_governorate ON environmental_zones (governorate_en);
CREATE INDEX IF NOT EXISTS idx_env_zones_lat_lon ON environmental_zones (center_lat, center_lon);

INSERT INTO environmental_zones (region_code, region_key, governorate_en, governorate_ar, center_lat, center_lon, climate_regime)
VALUES
    (0,  'Ajloun_Kufranjah',       'Ajloun',  'عجلون',   32.28520, 35.68911, 'Mediterranean Highlands / Valley Slope'),
    (1,  'Ajloun_Ras_Munif',       'Ajloun',  'عجلون',   32.36984, 35.78692, 'Sub-Humid Mediterranean Forest'),
    (2,  'Amman_Muwaqqar',         'Amman',   'عمّان',   31.81290, 36.12947, 'Semi-Arid Steppe'),
    (3,  'Amman_Naour_Hisban',     'Amman',   'عمّان',   31.82656, 35.80653, 'Mediterranean Upland'),
    (4,  'Aqaba_Disi_Wadi_Rum',    'Aqaba',   'العقبة',  29.63893, 35.53678, 'Hyper-Arid Desert Aquifer'),
    (5,  'Aqaba_Wadi_Araba',       'Aqaba',   'العقبة',  30.15809, 35.21422, 'Hyper-Arid Rift Valley'),
    (6,  'Balqa_Deir_Alla',        'Balqa',   'البلقاء', 32.18678, 35.59644, 'Warm Jordan Valley Irrigated'),
    (7,  'Balqa_Salt_Highlands',   'Balqa',   'البلقاء', 32.06968, 35.72778, 'Mediterranean Highlands'),
    (8,  'Irbid_Bani_Kinanah',     'Irbid',   'إربد',    32.66175, 35.82208, 'Northern Mediterranean Plateau'),
    (9,  'Irbid_Wadi_Rayan',       'Irbid',   'إربد',    32.39283, 35.58720, 'Northern Jordan Valley Irrigated'),
    (10, 'Jerash_Burma',           'Jerash',  'جرش',     32.22186, 35.77708, 'Mediterranean Olive Terraces'),
    (11, 'Jerash_Suf',             'Jerash',  'جرش',     32.31438, 35.84819, 'Mediterranean Upland'),
    (12, 'Karak_Ghor_Safi',        'Karak',   'الكرك',   31.03969, 35.47188, 'Southern Ghor Irrigated'),
    (13, 'Karak_Rabba_Plains',     'Karak',   'الكرك',   31.28512, 35.73756, 'Rainfed Cereal Plains'),
    (14, 'Maan_Jafr_Basin',        'Maan',    'معان',    30.30902, 36.15694, 'Arid Desert Basin'),
    (15, 'Maan_Shoubak',           'Maan',    'معان',    30.50855, 35.55148, 'High-Altitude Semi-Arid'),
    (16, 'Madaba_Plains',          'Madaba',  'مادبا',   31.60524, 35.77981, 'Semi-Arid Rainfed Plains'),
    (17, 'Madaba_Wadi_Mujib',      'Madaba',  'مادبا',   31.50705, 35.60569, 'Rift Escarpment'),
    (18, 'Mafraq_Khaldiyah',       'Mafraq',  'المفرق',  32.18115, 36.27042, 'Irrigated Badia'),
    (19, 'Mafraq_Safawi_Badia',    'Mafraq',  'المفرق',  32.18087, 37.14020, 'Arid Eastern Badia'),
    (20, 'Tafilah_Dana_Highlands', 'Tafilah', 'الطفيلة', 30.71747, 35.61280, 'High-Altitude Semi-Arid'),
    (21, 'Tafilah_Ghor_Fifa',      'Tafilah', 'الطفيلة', 30.95287, 35.45179, 'Southern Ghor Irrigated'),
    (22, 'Zarqa_Azraq_Oasis',      'Zarqa',   'الزرقاء', 31.84545, 36.82828, 'Arid Oasis Basin'),
    (23, 'Zarqa_Dulail',           'Zarqa',   'الزرقاء', 32.12569, 36.29177, 'Semi-Arid Irrigated Basin')
ON CONFLICT (region_key) DO UPDATE SET
    region_code    = EXCLUDED.region_code,
    governorate_en = EXCLUDED.governorate_en,
    governorate_ar = EXCLUDED.governorate_ar,
    center_lat     = EXCLUDED.center_lat,
    center_lon     = EXCLUDED.center_lon,
    climate_regime = EXCLUDED.climate_regime;

-- 2. satellite_observations_5day: historical & live 5-day physical/spectral observations
CREATE TABLE IF NOT EXISTS satellite_observations_5day (
    obs_id          BIGSERIAL PRIMARY KEY,
    pixel_id        VARCHAR(80) NOT NULL,
    region_key      VARCHAR(64) NOT NULL REFERENCES environmental_zones(region_key) ON UPDATE CASCADE,
    obs_date        DATE NOT NULL,
    year            SMALLINT NOT NULL,
    month           SMALLINT NOT NULL,
    mi              INTEGER NOT NULL,
    step_in_month   SMALLINT NOT NULL CHECK (step_in_month BETWEEN 1 AND 6),
    lat             DOUBLE PRECISION NOT NULL,
    lon             DOUBLE PRECISION NOT NULL,
    ndvi            REAL NOT NULL,
    ndwi            REAL NOT NULL,
    soil_moisture   REAL NOT NULL,
    lst             REAL NOT NULL,
    temperature     REAL NOT NULL,
    anomalies       REAL NOT NULL,
    vci             REAL NULL,
    source          VARCHAR(32) NULL DEFAULT 'sentinel2_openmeteo',
    created_at      TIMESTAMPTZ NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_sat_obs_5day_pixel_date UNIQUE (pixel_id, obs_date)
);

CREATE INDEX IF NOT EXISTS idx_sat_obs_5day_region_date ON satellite_observations_5day (region_key, obs_date DESC);
CREATE INDEX IF NOT EXISTS idx_sat_obs_5day_pixel_mi ON satellite_observations_5day (pixel_id, mi);
CREATE INDEX IF NOT EXISTS idx_sat_obs_5day_lat_lon ON satellite_observations_5day (lat, lon);

-- 3. drought_forecasts_v2: continuous +5d and +1m/+2m VCI forecasts
CREATE TABLE IF NOT EXISTS drought_forecasts_v2 (
    forecast_id              BIGSERIAL PRIMARY KEY,
    pixel_id                 VARCHAR(80) NOT NULL,
    region_key               VARCHAR(64) NOT NULL REFERENCES environmental_zones(region_key) ON UPDATE CASCADE,
    base_obs_date            DATE NOT NULL,
    model_version            VARCHAR(80) NULL DEFAULT 'drought_forecaster_v2.joblib',
    pred_ndvi_5d             REAL NOT NULL,
    pred_ndwi_5d             REAL NOT NULL,
    pred_soil_moisture_5d    REAL NOT NULL,
    pred_lst_5d              REAL NOT NULL,
    pred_temperature_5d      REAL NOT NULL,
    pred_anomalies_5d        REAL NOT NULL,
    current_vci              REAL NULL,
    pred_vci_1m              REAL NOT NULL,
    pred_vci_2m              REAL NOT NULL,
    delta_vci_1m             REAL NOT NULL,
    drought_severity_idx     REAL NOT NULL,
    drought_class_1m         VARCHAR(40) NOT NULL,
    drought_class_2m         VARCHAR(40) NOT NULL,
    created_at               TIMESTAMPTZ NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_dfv2_region_date ON drought_forecasts_v2 (region_key, base_obs_date DESC);
CREATE INDEX IF NOT EXISTS idx_dfv2_pixel_date ON drought_forecasts_v2 (pixel_id, base_obs_date DESC);

-- 4. ml_audit: provenance & verified inference audit trail
CREATE TABLE IF NOT EXISTS ml_audit (
    audit_id            VARCHAR(64) PRIMARY KEY,
    pipeline            VARCHAR(80) NOT NULL,
    artifact            VARCHAR(80) NOT NULL DEFAULT 'drought_forecaster_v2.joblib',
    architecture        VARCHAR(80) NOT NULL DEFAULT 'MultiFamily_Stacking_NNLS_MIDAS',
    n_features_5d       INTEGER NOT NULL DEFAULT 129,
    n_features_monthly  INTEGER NOT NULL DEFAULT 102,
    verified_inference  BOOLEAN NOT NULL DEFAULT TRUE,
    region_key          VARCHAR(64) NULL,
    inference_latency_ms DOUBLE PRECISION NULL,
    details_json        TEXT NULL,
    executed_at         TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS artifact VARCHAR(80) NOT NULL DEFAULT 'drought_forecaster_v2.joblib';
ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS architecture VARCHAR(80) NOT NULL DEFAULT 'MultiFamily_Stacking_NNLS_MIDAS';
ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS n_features_5d INTEGER NOT NULL DEFAULT 129;
ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS n_features_monthly INTEGER NOT NULL DEFAULT 102;
ALTER TABLE ml_audit ADD COLUMN IF NOT EXISTS verified_inference BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_ml_audit_executed_at ON ml_audit (executed_at DESC);
