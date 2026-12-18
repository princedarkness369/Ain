-- ==============================================================================
-- Jordan's Eye (عين الأردن) - PostgreSQL Indexes & Constraints
-- File: 02_indexes_constraints.sql
-- Description: Clean placeholder for foreign keys, uniqueness, spatial (PostGIS /
--              composite lat-lon), and temporal indexing for high-performance querying.
-- ==============================================================================

-- -----------------------------------------------------------------------------
-- [INSTRUCTIONS FOR USER]:
-- Paste your hand-crafted ALTER TABLE constraints and CREATE INDEX statements below.
-- You can run this file directly via psql after running 01_schema_tables.sql:
--   psql -U postgres -d jordans_eye_db -f backend/sql/02_indexes_constraints.sql
-- -----------------------------------------------------------------------------


-- =============================================================================
-- SECTION 1: FOREIGN KEY CONSTRAINTS
-- Ensure referential integrity across the 7 relational tables:
--   - FARM_HISTORY.owner_id -> SYSTEM_USER.user_id
--   - PIXEL_LIVE.farm_id -> FARM_HISTORY.farm_id
--   - DISEASE_DIAGNOSIS.farm_id -> FARM_HISTORY.farm_id
--   - DISEASE_DIAGNOSIS.user_id -> SYSTEM_USER.user_id
--   - AGRONOMIST_ASSIGNMENT.agronomist_id -> SYSTEM_USER.user_id
--   - AGRONOMIST_ASSIGNMENT.farm_id -> FARM_HISTORY.farm_id
--   - COMMUNITY_EXP.farmer_id -> SYSTEM_USER.user_id
-- =============================================================================

-- >>> [PASTE YOUR "ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 2: TEMPORAL & TIME-SERIES INDEXES
-- Optimize historical time-series queries for drought forecasting and diagnosis:
--   - PIXEL_LIVE on (region, date DESC)
--   - PIXEL_LIVE on (farm_id, date DESC)
--   - DISEASE_DIAGNOSIS on (farm_id, diagnosed_at DESC)
--   - REGIONAL_DROUGHT_STUDY on (region, study_date DESC)
-- =============================================================================

-- >>> [PASTE YOUR "CREATE INDEX idx_... ON ... (date)" STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 3: SPATIAL / GEOGRAPHIC INDEXES
-- Accelerate spatial lookups for farms and 10m Sentinel/Landsat pixel coordinates:
--   - Composite B-Tree or GiST indexes on (lat, lon) / geometry column
--   - Region filtering on (region)
-- =============================================================================

-- >>> [PASTE YOUR SPATIAL / GEOGRAPHIC INDEX STATEMENTS HERE] <<<




-- =============================================================================
-- SECTION 4: OPERATIONAL & STATUS INDEXES
-- Accelerate agronomist assignment filters and community verification queries:
--   - AGRONOMIST_ASSIGNMENT on (agronomist_id, visit_status, scheduled_visit_date)
--   - COMMUNITY_EXP on (region, satellite_verified)
-- =============================================================================

-- >>> [PASTE YOUR OPERATIONAL / STATUS INDEX STATEMENTS HERE] <<<

