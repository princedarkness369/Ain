-- ==============================================================================
-- Jordan's Eye (عين الأردن) - Initial Test Dataset Seeding
-- File: 03_seed_test_data.sql
-- Description: Clean placeholder for hand-written initial test records,
--              representative Jordan Valley farms, baseline pixels, and accounts.
-- ==============================================================================

-- -----------------------------------------------------------------------------
-- [INSTRUCTIONS FOR USER]:
-- Paste your hand-crafted INSERT statements below to populate your test database.
-- You can run this file directly via psql after running tables and index scripts:
--   psql -U postgres -d jordans_eye_db -f backend/sql/03_seed_test_data.sql
-- -----------------------------------------------------------------------------


-- =============================================================================
-- SECTION 1: SEED SYSTEM USERS
-- Suggested initial accounts:
--   - Agronomist: Eng. Ahmad Al-Adwan (Deir Alla regional center)
--   - Farmer 1: Abu Mohammad (Deir Alla tomato farmer)
--   - Farmer 2: Wadi Araba Date Palm / Potato grower
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO SYSTEM_USER (...)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 2: SEED FARM HOLDINGS (FARM_HISTORY)
-- Suggested initial farms:
--   - FARM_DEIR_01: Deir Alla Basin 4 (Tomato, 25 dunums, Drip irrigation)
--   - FARM_ARABA_01: Rahma Basin Model Farm (Potato/Dates, 60 dunums, Drip irrigation)
--   - FARM_RAYAN_01: Wadi Rayan Citrus Grove (Citrus, 35 dunums, Drip irrigation)
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO FARM_HISTORY (...)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 3: SEED BASELINE SATELLITE PIXELS (PIXEL_LIVE)
-- Initial satellite observations (VCI, NDVI, NDWI, Soil Moisture, LST, Temp, Anomalies)
-- across Deir Alla, Wadi Araba, and Wadi Rayan.
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO PIXEL_LIVE (...)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 4: SEED SAMPLE LEAF DIAGNOSES (DISEASE_DIAGNOSIS)
-- Initial diagnostic history for testing RAG retrieval and agronomist handoffs.
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO DISEASE_DIAGNOSIS (...)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 5: SEED REGIONAL DROUGHT STUDIES (REGIONAL_DROUGHT_STUDY)
-- Aggregated baseline studies for Deir Alla, Wadi Araba, and Wadi Rayan basins.
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO REGIONAL_DROUGHT_STUDY (...)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 6: SEED AGRONOMIST ASSIGNMENTS (AGRONOMIST_ASSIGNMENT)
-- Pending/Routine field visits for high-stress zones.
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO AGRONOMIST_ASSIGNMENT (...)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 7: SEED COMMUNITY EXPERIENCES (COMMUNITY_EXP)
-- Field-verified farmer interventions (e.g., Abu Mohammad's early blight & irrigation recovery).
-- =============================================================================

-- >>> [PASTE YOUR "INSERT INTO COMMUNITY_EXP (...)" STATEMENTS HERE] <<<

