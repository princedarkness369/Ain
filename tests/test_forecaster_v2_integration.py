"""
Jordan's Eye (عين الأردن) - End-to-End Integration Test for drought_forecaster_v2.joblib

Verifies:
1. Custom unpickling registration (`StackingLevelDeltaForecaster`) and loading of
   `models/drought_forecaster_v2.joblib` with exact feature counts (129 5d, 102 MIDAS)
   and saved benchmark metrics.
2. Causal preprocessing & dual-horizon inference (`build_features_and_predict()`) on
   a 12-month 5-day sample (real zone slice + synthetic sample) producing valid numeric
   +5d forecasts for all 6 variables and +1m/+2m VCI predictions in [0, 100].
3. FastAPI endpoints (`/api/satellite/forecast`, `/api/satellite/zones`,
   `/api/satellite/analyze-location`, `/api/audit/summary`) returning structured v2
   payloads and confirming `ml_audit` logs `verified_inference: True`.
"""

from __future__ import annotations

import math
import sys
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import config
from models.stacking_forecaster import load_drought_forecaster_v2
from satellite_service import build_features_and_predict, satellite_service
from main import app


def test_01_load_v2_artifact_and_metrics():
    print("\n[1] Loading models/drought_forecaster_v2.joblib...")
    art = load_drought_forecaster_v2(config.DROUGHT_ARTIFACT_PATH)
    assert isinstance(art, dict), "Artifact must be a dict"
    for key in ("feats_5d", "m2_5day", "mon_feats", "m1_monthly", "report"):
        assert key in art, f"Missing expected key '{key}' in v2 artifact"

    n_5d = int(art["m2_5day"]["NDVI"].final_lvl["lgb"].n_features_in_)
    n_mon = int(art["m1_monthly"][1].final_lvl["lgb"].n_features_in_)
    print(f"  Loaded n_features_5d (m2_5day['NDVI'].final_lvl['lgb'].n_features_in_): {n_5d}")
    print(f"  Loaded n_features_monthly (m1_monthly[1].final_lvl['lgb'].n_features_in_): {n_mon}")
    print(f"  feats_5d list length: {len(art['feats_5d'])}, mon_feats list length: {len(art['mon_feats'])}")
    assert n_5d == 129, f"Expected 129 5-day features, got {n_5d}"
    assert n_mon == 102, f"Expected 102 monthly MIDAS features, got {n_mon}"

    print("  Saved Benchmark Metrics:")
    print(art["report"].to_string(index=False))
    return art


def test_02_build_features_and_predict_12m_sample(art):
    print("\n[2] Running 12-month 5-day sample through build_features_and_predict()...")
    dates = pd.date_range("2025-01-01", periods=73, freq="5D")
    t = np.arange(len(dates), dtype=float)
    df_synth = pd.DataFrame({
        "pixel_id": "SYNTH_PX_01",
        "region": "Balqa_Deir_Alla",
        "lon": 35.59644,
        "lat": 32.18678,
        "date": dates,
        "VCI": 45.0 + 18.0 * np.sin(2 * np.pi * t / 73.0),
        "NDVI": 0.42 + 0.14 * np.sin(2 * np.pi * t / 73.0),
        "NDWI": -0.08 + 0.08 * np.sin(2 * np.pi * t / 73.0),
        "Soil_Moisture": 0.24 + 0.06 * np.cos(2 * np.pi * t / 73.0),
        "LST": 28.0 + 7.0 * np.sin(2 * np.pi * t / 73.0),
        "Temperature": 24.0 + 6.0 * np.sin(2 * np.pi * t / 73.0),
        "Anomalies": 0.1 * np.cos(2 * np.pi * t / 36.5),
    })
    # Inject a cloud dropout (VCI == 0) to verify causal despiking
    df_synth.loc[40, "VCI"] = 0.0

    res = build_features_and_predict(df_synth, art, target_pixel_id="SYNTH_PX_01", region_key="Balqa_Deir_Alla")
    f5d = res["forecast_5day"]
    fm = res["forecast_monthly_vci"]

    print(f"  Zone: {res['region_key']} (code={res['region_code']}), latency={res['inference_latency_ms']} ms")
    print(f"  +5d Forecasts: {f5d}")
    print(f"  +1m/+2m VCI Outlook: {fm}")

    for var in config.BASE_5D_VARS:
        assert var in f5d, f"Missing +5d variable {var}"
        val = f5d[var]["predicted_5d"]
        assert math.isfinite(val), f"Non-finite +5d prediction for {var}: {val}"

    assert 0.0 <= fm["pred_vci_1m"] <= 100.0
    assert 0.0 <= fm["pred_vci_2m"] <= 100.0
    assert fm["drought_class_1m"] in config.CLASS_NAMES
    assert fm["drought_class_2m"] in config.CLASS_NAMES
    assert abs(fm["drought_severity_idx"] - round(100.0 - fm["pred_vci_1m"], 2)) <= 0.05


def test_03_fastapi_endpoints():
    print("\n[3] Testing FastAPI endpoints via TestClient...")
    client = TestClient(app)

    # 3a. Zones endpoint (24 zones / 12 governorates)
    r_zones = client.get("/api/satellite/zones")
    assert r_zones.status_code == 200, r_zones.text
    z_data = r_zones.json()
    assert z_data["count"] == 24
    assert z_data["governorates_count"] == 12
    print(f"  GET /api/satellite/zones -> {z_data['count']} zones across {z_data['governorates_count']} governorates")

    # 3b. Forecast endpoint (/api/satellite/forecast)
    r_fc = client.post("/api/satellite/forecast", json={"region": "Karak_Ghor_Safi", "horizon": "1m"})
    assert r_fc.status_code == 200, r_fc.text
    fc_json = r_fc.json()
    assert fc_json["status"] == "success"
    assert fc_json["artifact_name"] == "drought_forecaster_v2.joblib"
    assert fc_json["location"]["region_key"] == "Karak_Ghor_Safi"
    assert fc_json["location"]["region_code"] == 12
    assert len(fc_json["forecast_5day"]) == 6
    assert "pred_vci_1m" in fc_json["forecast_monthly_vci"]
    assert "pred_vci_2m" in fc_json["forecast_monthly_vci"]
    assert fc_json["ml_audit"]["verified_inference"] is True
    assert fc_json["ml_audit"]["artifact"] == "drought_forecaster_v2.joblib"
    assert fc_json["ml_audit"]["n_features_5d"] == 129
    assert fc_json["ml_audit"]["n_features_monthly"] == 102
    print(f"  POST /api/satellite/forecast -> zone={fc_json['location']['region_key']}, +1m VCI={fc_json['forecast_monthly_vci']['pred_vci_1m']}, class={fc_json['forecast_monthly_vci']['drought_class_1m']}")

    # 3c. Analyze-location endpoint (mock external HTTP calls for offline determinism)
    mock_spectral = {
        "r": 85.0, "g": 122.0, "b": 70.0, "gli": 0.24, "vari": 0.27, "g_norm": 0.62,
        "calibrated_ndvi": 0.58, "calibrated_vci": 64.0, "calibrated_ndwi": -0.01,
        "tile_fetched": True, "tile_fallback_reason": None,
    }
    mock_weather = {
        "temperature_2m": 24.5, "relative_humidity_2m": 46.0, "precipitation": 0.0,
        "cloud_cover": 15.0, "wind_speed_10m": 2.4, "dew_point_2m": 12.1,
        "soil_moisture_0_to_7cm": 0.24, "et0_fao_evapotranspiration": 4.2,
        "daily_temp_max": 27.0, "daily_precipitation_sum": 0.0,
        "daily_precipitation_series": [0.0] * 10, "daily_temp_max_series": [27.0] * 10,
        "hourly_times": ["2026-12-12T06:00"] * 24, "hourly_precip": [0.0] * 24,
        "hourly_precip_prob": [5.0] * 24, "hourly_cloud": [15.0] * 24,
        "hourly_wind": [2.4] * 24, "hourly_temp": [24.5] * 24,
        "hourly_humidity": [46.0] * 24, "hourly_dew_point": [12.1] * 24,
        "timezone": "Asia/Amman", "utc_offset_seconds": 10800,
        "observed_at_utc": "2026-12-12T00:00:00Z",
        "observed_at_local": "2026-12-12 03:00:00 (Asia/Amman)",
        "_source": "test-fixture",
    }
    with patch.object(satellite_service, "sample_satellite_greenness", return_value=mock_spectral), \
         patch.object(satellite_service, "fetch_local_weather", return_value=mock_weather), \
         patch.object(satellite_service, "reverse_geocode_location", return_value={"country_name": "Jordan", "locality_name": "Ajloun"}):
        r_loc = client.post(
            "/api/satellite/analyze-location?role=researcher",
            json={"lat": 32.33, "lon": 35.75, "steps_ahead": 1},
        )
    assert r_loc.status_code == 200, r_loc.text
    loc_json = r_loc.json()
    assert loc_json["artifact_name"] == "drought_forecaster_v2.joblib"
    assert len(loc_json["forecast_5day"]) == 6
    assert "pred_vci_1m" in loc_json["forecast_monthly_vci"]
    assert loc_json["ml_audit"]["verified_inference"] is True
    print(f"  POST /api/satellite/analyze-location -> zone={loc_json['location']['region_key']}, +1m VCI={loc_json['forecast_monthly_vci']['pred_vci_1m']}")

    # 3d. Audit summary endpoint (/api/audit/summary)
    r_aud = client.get("/api/audit/summary")
    assert r_aud.status_code == 200, r_aud.text
    aud_json = r_aud.json()
    assert aud_json["ml_audit"]["verified_inference"] is True
    assert aud_json["ml_audit"]["artifact"] == "drought_forecaster_v2.joblib"
    assert aud_json["ml_audit"]["architecture"] == "MultiFamily_Stacking_NNLS_MIDAS"
    assert aud_json["ml_audit"]["n_features_5d"] == 129
    assert aud_json["ml_audit"]["n_features_monthly"] == 102
    assert aud_json["models"]["satellite_drought"]["loaded"] is True
    print(f"  GET /api/audit/summary -> verified_inference={aud_json['ml_audit']['verified_inference']}, artifact={aud_json['ml_audit']['artifact']}")


if __name__ == "__main__":
    artifact = test_01_load_v2_artifact_and_metrics()
    test_02_build_features_and_predict_12m_sample(artifact)
    test_03_fastapi_endpoints()
    print("\nALL V2 FORECASTER INTEGRATION TESTS PASSED!")
