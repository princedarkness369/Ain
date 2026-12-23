# Archived AI Models

This directory stores retired model artifacts replaced by the finalized production models:
- `stacking_forecaster.py`: Old v2 drought stacking unpickler (replaced by `models/jordans_eye_model.py` + `models/jordans_eye_v5pro_gee_30d_all12.joblib`).
- `drought_forecaster_v2.joblib`: Retired v2 drought model artifact (no longer active).
- `plant_disease_model.pt` / `best_model.pt`: Retired PyTorch MobileNetV3 plant disease checkpoint (replaced by `models/plant_disease_first_best.keras` + `models/class_mappings.json`).
