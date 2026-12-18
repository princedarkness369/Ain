import sys
from pathlib import Path

# Add backend to path
sys.path.insert(0, str(Path(__file__).resolve().parent / "backend"))

from api_routes import api_health, api_database_summary, api_ml_rag_ask, api_farm_plan, AskRequest

def run_tests():
    print("1. Calling api_health...", flush=True)
    h = api_health()
    print("Health result:", h["system"], h["version"], flush=True)

    print("2. Calling api_database_summary...", flush=True)
    db = api_database_summary()
    print("Database tables:", db["tables"], flush=True)

    print("3. Calling api_ml_rag_ask...", flush=True)
    req = AskRequest(query="ما هو التنبؤ بالجفاف في وادي الريان وما كمية مياه الري؟", region="Wadi_Rayan")
    ans = api_ml_rag_ask(req)
    print("Ask response tools called:", ans.tools_called, flush=True)
    print("Ask answer snippet:\n", ans.answer[:300], "\n...", flush=True)

    print("4. Calling api_farm_plan...", flush=True)
    plan = api_farm_plan(farm_id="FARM_DEIR_01", region="Deir_Alla", crop_type="Tomato", steps_ahead=1)
    print("Farm plan status:", plan["status"], flush=True)
    print("Drought class:", plan["drought_forecast"]["predicted_drought_class_ar"], flush=True)
    print("Assignment ID:", plan["agronomist_assignment_created"], flush=True)
    print("Prescription snippet:\n", plan["treatment_prescription_arabic"][:300], "\n...", flush=True)
    print("\nALL BACKEND API TESTS COMPLETED SUCCESSFULLY!", flush=True)

if __name__ == "__main__":
    run_tests()
