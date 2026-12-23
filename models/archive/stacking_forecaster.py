"""
Jordan's Eye (عين الأردن) - Custom Unpickling Module for drought_forecaster_v2.joblib

Because drought_forecaster_v2.joblib was serialized with StackingLevelDeltaForecaster
defined in __main__, joblib.load() inside FastAPI/uvicorn requires this class to be
explicitly registered on sys.modules["__main__"] prior to loading.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any, Dict, Optional, Union

import joblib
import numpy as np


class StackingLevelDeltaForecaster:
    """
    Multi-family stacking regressor combining LightGBM, XGBoost, and CatBoost
    across both Level and Delta targets, blended via NNLS weights.
    """

    def __init__(self, seed: int = 42, use_gpu: bool = False):
        self.seed = seed
        self.use_gpu = use_gpu
        self.weights = np.ones(6) / 6.0
        self.final_lvl: Dict[str, Any] = {}
        self.final_dlt: Dict[str, Any] = {}

    def predict(self, X: Any, cur: Any) -> np.ndarray:
        preds = []
        for name in ["lgb", "xgb", "cb"]:
            preds.append(self.final_lvl[name].predict(X))
            preds.append(cur + self.final_dlt[name].predict(X))
        return np.column_stack(preds) @ self.weights


def register_stacking_forecaster() -> None:
    """Registers StackingLevelDeltaForecaster on sys.modules['__main__'] for joblib unpickling."""
    main_mod = sys.modules.get("__main__")
    if main_mod is not None:
        setattr(main_mod, "StackingLevelDeltaForecaster", StackingLevelDeltaForecaster)


_CACHED_ARTIFACTS: Dict[str, Dict[str, Any]] = {}


def load_drought_forecaster_v2(artifact_path: Union[str, Path]) -> Dict[str, Any]:
    """
    Loads and caches drought_forecaster_v2.joblib after registering
    StackingLevelDeltaForecaster in __main__.
    """
    resolved = str(Path(artifact_path).resolve())
    if resolved in _CACHED_ARTIFACTS:
        return _CACHED_ARTIFACTS[resolved]

    register_stacking_forecaster()
    art = joblib.load(resolved)
    _CACHED_ARTIFACTS[resolved] = art
    return art
