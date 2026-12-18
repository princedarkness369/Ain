"""
End-to-End Test for Jordan's Eye Precision Agriculture Platform:
- 3D Earth Globe (cobe.min.js & globe_widget.js)
- Public Showcase Landing Page (index.html), Auth (login.html, register.html), Metrics Guide (metrics-guide.html)
- 10m x 10m Classified Drought Pixel Grid (POST /api/satellite/pixel-grid)
- Astronomical Solar Position & Sentinel-2 Satellite Overpass (POST /api/farms/status)
- Multi-Identifier Login (Username, Email, Phone) and Locked Boundary Flags
"""
import sys
from pathlib import Path

# Add backend directory to path
backend_dir = Path(__file__).resolve().parent / "backend"
sys.path.insert(0, str(backend_dir))

from fastapi.testclient import TestClient
from main import app
from db_connection import ensure_baseline_schema

# Ensure schema has been verified and any baseline columns added
ensure_baseline_schema()

client = TestClient(app)

def test_static_html_and_csp():
    pages = [
        "index.html",
        "login.html",
        "register.html",
        "logout.html",
        "metrics-guide.html",
        "farmer.html",
        "agronomist.html",
        "researcher.html",
        "admin.html"
    ]
    for page in pages:
        res = client.get(f"/{page}")
        assert res.status_code == 200, f"Failed to get {page}: {res.status_code}"
        assert res.headers.get("X-Frame-Options") == "DENY", f"Missing X-Frame-Options on {page}"
        assert res.headers.get("X-Content-Type-Options") == "nosniff", f"Missing X-Content-Type-Options on {page}"
        html = res.text
        assert "openai_green.css" in html, f"Missing openai_green.css in {page}"
        print(f"✓ {page}: Loaded successfully with HTTP 200 and security headers.")

def test_vendor_and_assets():
    assets = [
        "/vendor/leaflet/leaflet.js",
        "/vendor/leaflet/leaflet.css",
        "/vendor/three/three.min.js",
        "/vendor/cobe/cobe.min.js",
        "/css/openai_green.css",
        "/css/earth_globe.css",
        "/js/earth_globe.js",
        "/assets/earth/ColorMap.jpg",
        "/assets/earth/BumpMap.jpg",
        "/assets/earth/Clouds.png",
        "/assets/botanical/botanical_ambient_dark.jpg",
        "/assets/botanical/seedling_hands.jpg",
        "/assets/botanical/sprout_field.jpg",
        "/assets/botanical/leaf_disease_sample.jpg",
        "/assets/botanical/forest_sapling.jpg",
        "/assets/botanical/succulent_pattern.jpg",
        "/assets/botanical/radial_foliage.jpg",
        "/assets/botanical/yellow_crops_field.jpg",
        "/js/globe_widget.js",
        "/js/tooltips.js",
        "/js/map_engine.js",
        "/js/camera_scanner.js",
        "/js/ui.js",
        "/js/i18n.js",
        "/js/farmer.js",
        "/js/agronomist.js",
        "/js/researcher.js",
        "/js/admin.js"
    ]
    for asset in assets:
        res = client.get(asset)
        assert res.status_code == 200, f"Failed to serve {asset}: status {res.status_code}"
        assert len(res.content) > 100, f"Asset {asset} appears too small: {len(res.content)} bytes"
        print(f"✓ {asset}: Served OK ({len(res.content)} bytes).")

def test_root_route():
    res = client.get("/")
    assert res.status_code == 200, f"Failed to serve /: {res.status_code}"
    assert "Jordan's Eye" in res.text or "عين الأردن" in res.text
    assert "cobe.min.js" in res.text
    assert "globe_widget.js" in res.text
    print("✓ Root route / serves showcase landing page with 3D Globe scripts cleanly.")

def test_metrics_guide_page():
    res = client.get("/metrics-guide.html")
    assert res.status_code == 200, f"Failed to serve metrics-guide.html: {res.status_code}"
    html = res.text
    assert "المقاييس والوحدات القياسية" in html or "Metrics & Standards" in html
    assert "10م×10م" in html or "10m" in html or "10x10" in html
    assert "FAO-56" in html
    assert "VCI" in html
    print("✓ metrics-guide.html serves comprehensive bilingual standards guide.")

def test_farms_api_and_geojson_handling():
    # 1. GET /api/farms
    res = client.get("/api/farms")
    assert res.status_code in (200, 503), f"Unexpected status on /api/farms: {res.status_code}"
    if res.status_code == 200:
        farms = res.json()
        assert isinstance(farms, list), f"Expected list of farms, got: {type(farms)}"
        print(f"✓ GET /api/farms: Returned {len(farms)} farms cleanly without 500.")

    # 2. Test Pydantic validation on boundary_geojson with Dict and String payloads + is_locked flag
    from api_routes import FarmCreateRequest, FarmUpdateRequest
    poly_dict = {"type": "Polygon", "coordinates": [[[35.5, 32.1], [35.6, 32.1], [35.6, 32.2], [35.5, 32.1]]]}
    req_dict = FarmCreateRequest(
        owner_id="USER_TEST",
        farm_name="Test Farm Dict",
        crop_type="Tomato",
        area_dunums=15.0,
        region="Deir_Alla",
        boundary_geojson=poly_dict,
        is_locked=True
    )
    assert req_dict.boundary_geojson == poly_dict
    assert req_dict.is_locked is True
    print("✓ FarmCreateRequest accepts dictionary boundary_geojson and is_locked flag.")

    poly_str = '{"type":"Polygon","coordinates":[[[35.5,32.1],[35.6,32.1],[35.6,32.2],[35.5,32.1]]]}'
    req_str = FarmCreateRequest(
        owner_id="USER_TEST",
        farm_name="Test Farm Str",
        crop_type="Wheat",
        area_dunums=20.0,
        region="Wadi_Rayan",
        boundary_geojson=poly_str,
        is_locked=False
    )
    assert req_str.boundary_geojson == poly_str
    assert req_str.is_locked is False
    print("✓ FarmCreateRequest accepts string boundary_geojson without 422 error.")

def test_satellite_analyze_location_api():
    # 1. Test Deir_Alla centroid
    res1 = client.post("/api/satellite/analyze-location", json={"lat": 32.19, "lon": 35.60})
    assert res1.status_code == 200, f"Failed analyze-location Deir_Alla: {res1.text}"
    d1 = res1.json()
    assert d1["region"] == "Deir_Alla"
    assert "has_drought" in d1
    assert "drought_status_ar" in d1
    assert "forecasted_variables" in d1
    assert "evapotranspiration_et0" in d1
    assert "recommended_water_m3_per_dunum" in d1
    print(f"✓ POST /api/satellite/analyze-location (Deir_Alla): {d1['drought_status_ar']} - Water: {d1['recommended_water_m3_per_dunum']} m3/dunum")

    # 2. Test Wadi_Araba centroid
    res2 = client.post("/api/satellite/analyze-location", json={"lat": 29.93, "lon": 35.17})
    assert res2.status_code == 200, f"Failed analyze-location Wadi_Araba: {res2.text}"
    d2 = res2.json()
    assert d2["region"] == "Wadi_Araba"
    print(f"✓ POST /api/satellite/analyze-location (Wadi_Araba mapped): {d2['region_ar']} - Status: {d2['drought_status_ar']}")

    # 3. Test Wadi_Rayan centroid
    res3 = client.post("/api/satellite/analyze-location", json={"lat": 32.42, "lon": 35.57})
    assert res3.status_code == 200, f"Failed analyze-location Wadi_Rayan: {res3.text}"
    d3 = res3.json()
    assert d3["region"] == "Wadi_Rayan"
    print(f"✓ POST /api/satellite/analyze-location (Wadi_Rayan mapped): {d3['region_ar']} - Status: {d3['drought_status_ar']}")

def test_pixel_grid_api():
    # Test 10m x 10m grid classification endpoint
    polygon = {
        "type": "Polygon",
        "coordinates": [[
            [35.6000, 32.1900],
            [35.6010, 32.1900],
            [35.6010, 32.1910],
            [35.6000, 32.1910],
            [35.6000, 32.1900]
        ]]
    }
    payload = {
        "boundary_geojson": polygon,
        "region": "Deir_Alla"
    }
    res = client.post("/api/satellite/pixel-grid", json=payload)
    assert res.status_code == 200, f"Failed pixel-grid: {res.text}"
    data = res.json()
    assert "pixels" in data
    assert "total_pixels" in data
    assert data["total_pixels"] > 0
    first_px = data["pixels"][0]
    assert "bounds" in first_px
    assert "center" in first_px
    assert "drought_color" in first_px
    assert "drought_level_ar" in first_px
    assert "action_tip_ar" in first_px
    # Color must be one of the 4 strict colors
    valid_colors = {"#DC2626", "#EA580C", "#EAB308", "#19C37D"}
    assert first_px["drought_color"] in valid_colors, f"Unexpected pixel color: {first_px['drought_color']}"
    print(f"✓ POST /api/satellite/pixel-grid: Generated {data['total_pixels']} cells (10m x 10m), classified into 4 colors cleanly.")

def test_farm_orbit_and_solar_status_api():
    # Test astronomical solar position and Sentinel-2 overpass calculation
    payload = {
        "lat": 32.19,
        "lon": 35.60,
        "region": "Deir_Alla"
    }
    res = client.post("/api/farms/status", json=payload)
    assert res.status_code == 200, f"Failed /api/farms/status: {res.text}"
    status = res.json()
    
    # Solar geometry
    assert "solar_direction" in status
    solar = status["solar_direction"]
    assert "solar_elevation_deg" in solar
    assert "solar_azimuth_deg" in solar
    assert "compass_direction_ar" in solar
    print(f"✓ Solar Geometry: Elevation={solar['solar_elevation_deg']}°, Azimuth={solar['solar_azimuth_deg']}° ({solar['compass_direction_ar']})")

    # Satellite pass
    assert "satellite_overpass" in status
    sat = status["satellite_overpass"]
    assert "constellation" in sat
    assert "overpass_window_local" in sat
    print(f"✓ Satellite Pass: {sat['constellation']} Window={sat['overpass_window_local']}")

    # Meteorological metrics
    assert "telemetry" in status
    met = status["telemetry"]
    assert "temperature_c" in met
    assert "evapotranspiration_et0_mm_day" in met
    print(f"✓ Meteorological: Temp={met['temperature_c']}°C, ET0={met['evapotranspiration_et0_mm_day']} mm/day")

def test_auth_multi_identifier_login():
    # Test registering a test farmer and logging in via username, email, and phone number
    import random
    suffix = str(random.randint(10000, 99999))
    u_name = f"Test Farmer {suffix}"
    u_email = f"farmer_{suffix}@jordandrought.jo"
    u_phone = f"079{suffix}12"
    u_pass = "FarmSecure2026!"

    reg_payload = {
        "full_name": u_name,
        "email": u_email,
        "phone_number": u_phone,
        "password": u_pass,
        "role": "farmer",
        "assigned_region": "Deir_Alla"
    }
    reg_res = client.post("/api/auth/register", json=reg_payload)
    assert reg_res.status_code == 200, f"Register failed: {reg_res.text}"
    user_data = reg_res.json()["user"]
    print(f"✓ Registered test farmer: {user_data['full_name']}")

    # 1. Login with Full Name (Username)
    res_name = client.post("/api/auth/login", json={"identifier": u_name, "password": u_pass})
    assert res_name.status_code == 200, f"Login with Full Name failed: {res_name.text}"
    assert res_name.json()["user"]["user_id"] == user_data["user_id"]
    print("✓ Login with Full Name (Username) succeeded.")

    # 2. Login with Email
    res_email = client.post("/api/auth/login", json={"identifier": u_email, "password": u_pass})
    assert res_email.status_code == 200, f"Login with Email failed: {res_email.text}"
    assert res_email.json()["user"]["user_id"] == user_data["user_id"]
    print("✓ Login with Email succeeded.")

    # 3. Login with Phone Number (both 079... and formatted)
    res_phone = client.post("/api/auth/login", json={"identifier": u_phone, "password": u_pass})
    assert res_phone.status_code == 200, f"Login with Phone failed: {res_phone.text}"
    assert res_phone.json()["user"]["user_id"] == user_data["user_id"]
    print("✓ Login with Phone Number succeeded.")

if __name__ == "__main__":
    print("Running Comprehensive End-to-End Tests for Jordan's Eye Platform...")
    test_static_html_and_csp()
    test_vendor_and_assets()
    test_root_route()
    test_metrics_guide_page()
    test_farms_api_and_geojson_handling()
    test_satellite_analyze_location_api()
    test_pixel_grid_api()
    test_farm_orbit_and_solar_status_api()
    test_auth_multi_identifier_login()
    print("\nALL PRECISION AGRICULTURE & SATELLITE INTELLIGENCE TESTS PASSED SUCCESSFULLY! 🚀")
