# -*- coding: utf-8 -*-
"""
jordans_eye_model.py
====================
Importable stacking model module for Jordan's Eye drought forecaster (v5-Pro).
"""
from __future__ import annotations

import logging
import shutil
import subprocess
import time
import warnings
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd
from scipy.optimize import nnls

log = logging.getLogger("jordans_eye.model")

BASE_MODEL_NAMES: Tuple[str, ...] = (
    "LGBM_lvl", "LGBM_dlt", "XGB_lvl", "XGB_dlt", "CB_lvl", "CB_dlt",
)
_FAMILY_KEY = {"LGBM": "lgbm", "XGB": "xgb", "CB": "cb"}

DROUGHT_LABELS_5: Tuple[str, ...] = (
    "Extreme_Drought",    # VCI < 20
    "Severe_Drought",     # 20 <= VCI < 35
    "Moderate_Drought",   # 35 <= VCI < 50
    "Normal_Condition",   # 50 <= VCI < 65
    "Optimal_Vegetation", # VCI >= 65
)
DROUGHT_LABELS_3: Tuple[str, ...] = (
    "Severe_Alert",       # VCI < 35
    "Moderate_Watch",     # 35 <= VCI < 50
    "Normal_Healthy",     # VCI >= 50
)
DROUGHT_EDGES_5: Tuple[float, ...] = (20.0, 35.0, 50.0, 65.0)
DROUGHT_EDGES_3: Tuple[float, ...] = (35.0, 50.0)


def detect_gpu() -> bool:
    if shutil.which("nvidia-smi") is None:
        return False
    try:
        r = subprocess.run(["nvidia-smi", "-L"], capture_output=True, text=True, timeout=20)
        return r.returncode == 0 and "GPU" in r.stdout
    except Exception:
        return False


def vci_to_severity(vci) -> np.ndarray:
    v = np.asarray(vci, dtype=np.float64)
    return 100.0 - np.clip(v, 0.0, 100.0)


def vci_to_class(vci) -> np.ndarray:
    v = np.asarray(vci, dtype=np.float64)
    finite = np.isfinite(v)
    labels = np.array(DROUGHT_LABELS_5 + ("Unknown",), dtype=object)
    idx = np.digitize(np.where(finite, v, 0.0), DROUGHT_EDGES_5)
    idx = np.where(finite, idx, len(DROUGHT_LABELS_5))
    return labels[idx]


class StackingLevelDeltaForecaster:
    def __init__(
        self,
        name: str = "target",
        models: Sequence[str] = ("lgbm", "xgb", "cb"),
        use_gpu: Optional[bool] = None,
        n_estimators: int = 2000,
        learning_rate: float = 0.025,
        early_stopping_rounds: int = 120,
        val_group_frac: float = 0.2,
        refit_full: bool = True,
        light: bool = False,
        light_estimators: int = 300,
        max_depth: int = 8,
        num_leaves: int = 90,
        random_state: int = 42,
        verbose: bool = True,
    ):
        self.name = name
        self.models = tuple(str(m).lower() for m in models)
        bad = set(self.models) - set(_FAMILY_KEY.values())
        if bad:
            raise ValueError(f"Unknown model families: {sorted(bad)}")
        self.use_gpu = detect_gpu() if use_gpu is None else bool(use_gpu)
        self.n_estimators = int(n_estimators)
        self.learning_rate = float(learning_rate)
        self.early_stopping_rounds = int(early_stopping_rounds)
        self.val_group_frac = float(val_group_frac)
        self.refit_full = bool(refit_full)
        self.light = bool(light)
        self.light_estimators = int(light_estimators)
        self.max_depth = int(max_depth)
        self.num_leaves = int(num_leaves)
        self.random_state = int(random_state)
        self.verbose = bool(verbose)

        self._xgb_gpu = self.use_gpu
        self._cb_gpu = self.use_gpu

        self.models_: Dict[str, object] = {}
        self.weights_: Dict[str, float] = {n: 0.0 for n in BASE_MODEL_NAMES}
        self.best_iters_: Dict[str, int] = {}
        self.val_rmse_: Dict[str, float] = {}
        self.feature_names_: List[str] = []
        self.expected_n_features: int = 0
        self.fitted_: bool = False

    def _active_names(self) -> List[str]:
        return [n for n in BASE_MODEL_NAMES if _FAMILY_KEY[n.split("_")[0]] in self.models]

    @staticmethod
    def _to_numpy(X: pd.DataFrame) -> np.ndarray:
        arr = X.to_numpy(dtype=np.float32, copy=True)
        arr[~np.isfinite(arr)] = np.nan
        return arr

    def _prepare_predict(self, X) -> np.ndarray:
        if not self.fitted_:
            raise RuntimeError("Model is not fitted.")
        if isinstance(X, pd.DataFrame):
            if X.columns.duplicated().any():
                raise ValueError("Duplicate column names in prediction frame.")
            missing = [c for c in self.feature_names_ if c not in X.columns]
            if missing:
                warnings.warn(f"{len(missing)} features missing at predict-time -> NaN (first: {missing[:5]})")
            X = X.reindex(columns=self.feature_names_)
            return self._to_numpy(X)
        arr = np.asarray(X, dtype=np.float32)
        if arr.ndim != 2 or arr.shape[1] != self.expected_n_features:
            raise ValueError(f"Expected {self.expected_n_features} features, got shape {arr.shape}")
        arr = arr.copy()
        arr[~np.isfinite(arr)] = np.nan
        return arr

    def _split(self, n: int, groups: Optional[np.ndarray]) -> Tuple[np.ndarray, np.ndarray]:
        rng = np.random.RandomState(self.random_state)
        va = None
        if groups is not None:
            ug = np.unique(groups)
            if len(ug) >= 3:
                ug = ug.copy()
                rng.shuffle(ug)
                n_val = int(np.clip(round(self.val_group_frac * len(ug)), 1, len(ug) - 1))
                va = np.isin(groups, ug[:n_val])
        if va is None or va.sum() < 50 or (~va).sum() < 50:
            va = rng.rand(n) < 0.2
        return ~va, va

    @staticmethod
    def _nnls_weights(P: np.ndarray, y: np.ndarray) -> np.ndarray:
        k = P.shape[1]
        try:
            w, _ = nnls(P, y)
        except Exception as exc:
            log.warning("NNLS failed (%s) -> equal weights", exc)
            return np.ones(k) / k
        s = float(w.sum())
        if (not np.isfinite(s)) or s <= 1e-12:
            return np.ones(k) / k
        return w / s

    def _fit_lgbm(self, Xtr, ytr, Xva, yva, n_est):
        import lightgbm as lgb
        m = lgb.LGBMRegressor(
            n_estimators=n_est, learning_rate=self.learning_rate,
            num_leaves=self.num_leaves, max_depth=-1, min_child_samples=50,
            subsample=0.8, subsample_freq=1, colsample_bytree=0.7,
            reg_lambda=3.0, n_jobs=-1, random_state=self.random_state, verbose=-1,
        )
        if Xva is not None:
            m.fit(Xtr, ytr, eval_set=[(Xva, yva)], eval_metric="l2",
                  callbacks=[lgb.early_stopping(self.early_stopping_rounds, verbose=False)])
            bi = int(getattr(m, "best_iteration_", 0) or n_est)
        else:
            m.fit(Xtr, ytr)
            bi = n_est
        return m, bi

    def _fit_xgb(self, Xtr, ytr, Xva, yva, n_est):
        import xgboost as xgb
        devices = (["cuda"] if self._xgb_gpu else []) + ["cpu"]
        for dev in devices:
            try:
                m = xgb.XGBRegressor(
                    n_estimators=n_est, learning_rate=self.learning_rate,
                    max_depth=self.max_depth, min_child_weight=5,
                    subsample=0.8, colsample_bytree=0.7, reg_lambda=3.0,
                    tree_method="hist", device=dev, n_jobs=-1,
                    random_state=self.random_state, verbosity=0, eval_metric="rmse",
                    early_stopping_rounds=(self.early_stopping_rounds if Xva is not None else None),
                )
                if Xva is not None:
                    m.fit(Xtr, ytr, eval_set=[(Xva, yva)], verbose=False)
                    bi = int(getattr(m, "best_iteration", n_est - 1)) + 1
                else:
                    m.fit(Xtr, ytr, verbose=False)
                    bi = n_est
                try:
                    m.get_booster().set_param({"device": "cpu"})
                except Exception:
                    pass
                return m, bi
            except Exception as exc:
                if dev == "cuda":
                    log.warning("[%s] XGBoost GPU failed (%s) -> CPU fallback", self.name, exc)
                    self._xgb_gpu = False
                    continue
                raise
        raise RuntimeError("XGBoost could not be fitted.")

    def _fit_cb(self, Xtr, ytr, Xva, yva, n_est):
        from catboost import CatBoostRegressor
        tasks = (["GPU"] if self._cb_gpu else []) + ["CPU"]
        for task in tasks:
            try:
                kw = dict(
                    iterations=n_est, learning_rate=min(0.15, self.learning_rate * 2.0),
                    depth=min(self.max_depth, 8), l2_leaf_reg=3.0, loss_function="RMSE",
                    random_seed=self.random_state, verbose=0, allow_writing_files=False,
                    task_type=task,
                )
                if task == "GPU":
                    kw["border_count"] = 128
                else:
                    kw["thread_count"] = -1
                if Xva is not None:
                    kw["early_stopping_rounds"] = self.early_stopping_rounds
                m = CatBoostRegressor(**kw)
                if Xva is not None:
                    m.fit(Xtr, ytr, eval_set=(Xva, yva), use_best_model=True)
                    bi = int(m.get_best_iteration()) + 1
                else:
                    m.fit(Xtr, ytr)
                    bi = n_est
                return m, bi
            except Exception as exc:
                if task == "GPU":
                    log.warning("[%s] CatBoost GPU failed (%s) -> CPU fallback", self.name, exc)
                    self._cb_gpu = False
                    continue
                raise
        raise RuntimeError("CatBoost could not be fitted.")

    def _fit_one(self, name, Xtr, ytr, Xva, yva, n_est):
        fam = name.split("_")[0]
        if fam == "LGBM":
            return self._fit_lgbm(Xtr, ytr, Xva, yva, n_est)
        if fam == "XGB":
            return self._fit_xgb(Xtr, ytr, Xva, yva, n_est)
        return self._fit_cb(Xtr, ytr, Xva, yva, n_est)

    def fit(self, X: pd.DataFrame, y, cur, groups=None) -> "StackingLevelDeltaForecaster":
        if not isinstance(X, pd.DataFrame):
            raise TypeError("X must be a pandas DataFrame (column names are stored).")
        if X.columns.duplicated().any():
            dups = X.columns[X.columns.duplicated()].tolist()
            raise ValueError(f"Duplicate column names: {dups[:10]}")
        self.feature_names_ = [str(c) for c in X.columns]
        self.expected_n_features = len(self.feature_names_)

        Xn = self._to_numpy(X)
        y = np.asarray(y, dtype=np.float64)
        cur = np.asarray(cur, dtype=np.float64)
        ok = np.isfinite(y) & np.isfinite(cur)
        if groups is not None:
            groups = np.asarray(groups)[ok]
        Xn, y, cur = Xn[ok], y[ok], cur[ok]
        if len(y) < 100:
            raise ValueError(f"[{self.name}] only {len(y)} usable rows.")

        active = self._active_names()
        t0 = time.time()
        self.models_, self.best_iters_, self.val_rmse_ = {}, {}, {}
        self.weights_ = {n: 0.0 for n in BASE_MODEL_NAMES}

        def tgt_of(nm):
            return y if nm.endswith("lvl") else (y - cur)

        if self.light:
            for nm in active:
                m, bi = self._fit_one(nm, Xn, tgt_of(nm), None, None, self.light_estimators)
                self.models_[nm] = m
                self.best_iters_[nm] = bi
            for nm in active:
                self.weights_[nm] = 1.0 / len(active)
            self.fitted_ = True
            return self

        tr, va = self._split(len(y), groups)
        P = np.zeros((int(va.sum()), len(active)), dtype=np.float64)
        trial: Dict[str, object] = {}
        for j, nm in enumerate(active):
            tg = tgt_of(nm)
            m, bi = self._fit_one(nm, Xn[tr], tg[tr], Xn[va], tg[va], self.n_estimators)
            pv = m.predict(Xn[va]).astype(np.float64)
            P[:, j] = pv if nm.endswith("lvl") else cur[va] + pv
            trial[nm] = m
            self.best_iters_[nm] = int(bi)
            self.val_rmse_[nm] = float(np.sqrt(np.mean((P[:, j] - y[va]) ** 2)))
        w = self._nnls_weights(P, y[va])
        for j, nm in enumerate(active):
            self.weights_[nm] = float(w[j])

        if self.refit_full:
            for nm in active:
                n_ref = max(50, int(round(self.best_iters_[nm] * 1.15)))
                m, _ = self._fit_one(nm, Xn, tgt_of(nm), None, None, n_ref)
                self.models_[nm] = m
        else:
            self.models_ = trial
        self.fitted_ = True

        if self.verbose:
            wtxt = ", ".join(f"{k}={v:.3f}" for k, v in self.weights_.items() if v > 0)
            log.info("[%s] fitted %d rows x %d feats in %.1fs | weights: %s",
                     self.name, len(y), self.expected_n_features, time.time() - t0, wtxt)
        return self

    def predict_components(self, X, cur) -> pd.DataFrame:
        Xn = self._prepare_predict(X)
        cur = np.asarray(cur, dtype=np.float64)
        out = {}
        for nm in BASE_MODEL_NAMES:
            if nm not in self.models_:
                continue
            p = self.models_[nm].predict(Xn).astype(np.float64)
            out[nm] = p if nm.endswith("lvl") else cur + p
        return pd.DataFrame(out)

    def predict(self, X, cur) -> np.ndarray:
        comp = self.predict_components(X, cur)
        w = np.array([self.weights_[c] for c in comp.columns], dtype=np.float64)
        P = comp.to_numpy()
        valid = np.isfinite(P)
        num = np.where(valid, P, 0.0) @ w
        den = valid @ w
        return np.where(den > 1e-12, num / np.where(den > 1e-12, den, 1.0), np.nan)

    def weights_table(self) -> pd.Series:
        return pd.Series(self.weights_, name=self.name)


class TriBinaryEnsemble:
    """Three-family binary classifier ensemble (LGBM + XGB + CatBoost) for ordinal thresholds."""

    def __init__(self, seed: int = 42, use_gpu: bool = False):
        self.seed = int(seed)
        self.use_gpu = bool(use_gpu)
        self.models_: List[object] = []
        self.const_prob_: Optional[float] = None

    def predict_proba(self, X) -> np.ndarray:
        n = len(X)
        if getattr(self, "const_prob_", None) is not None:
            return np.full(n, float(self.const_prob_), dtype=np.float64)
        arr = np.asarray(X, dtype=np.float32)
        arr = np.where(np.isfinite(arr), arr, np.nan)
        preds = []
        for m in self.models_:
            pr = m.predict_proba(arr)
            if pr.ndim == 2 and pr.shape[1] >= 2:
                preds.append(pr[:, 1].astype(np.float64))
            else:
                preds.append(np.asarray(pr, dtype=np.float64).ravel())
        if not preds:
            return np.full(n, 0.5, dtype=np.float64)
        return np.clip(np.mean(np.column_stack(preds), axis=1), 0.0, 1.0)


_DEFAULT_CONTEXT_COLS: Tuple[str, ...] = (
    "month_sin", "month_cos", "elevation", "slope",
    "land_cover", "is_cropland", "is_bare_desert", "is_shrub_grass",
)

_DEFAULT_ORD_EXTRA_COLS: Tuple[str, ...] = (
    "VCI", "VCI_diff1", "VCI_diff3", "VCI_rmean6", "VCI_rstd6", "VCI_zscore12",
    "VCI_trend_3_12", "VCI_pos_in_range6", "vci_anom_vs_clim", "is_cloud_gap",
    "NDVI", "NDVI_anom12", "NDWI", "Soil_Moisture", "Soil_Moisture_anom12",
    "LST", "LST_anom12", "Temperature", "Anomalies",
    "Rain_sum_15d", "Rain_sum_30d", "Rain_sum_60d", "Rain_sum_90d",
    "dry_spell_days", "Rain_ratio_30_90", "VPD_mean_15d", "VPD_mean_30d",
    "PET_sum_30d", "WaterBal_30d", "WaterBal_ratio",
    "elevation", "slope", "land_cover", "is_cropland", "is_bare_desert", "is_shrub_grass",
)


class HybridOrdinalDualPipelineV5Pro:
    """
    Finalized v5-Pro Causal (GEE) Dual-Track + Meta-Regressor + Ordinal Classifier Pipeline.
    Exposes `predict_all(df)` returning DataFrame with:
      vci_m1, vci_m2, vci_meta, drought_severity, class_5_ordinal,
      alert_3_level, prob_severe_drought_%
    """

    def __init__(self, seed: int = 42, train_cfg: Optional[dict] = None, n_inner_splits: int = 3):
        self.seed = int(seed)
        self.train_cfg = train_cfg or {}
        self.n_inner_splits = int(n_inner_splits)
        self.nnls_w_: np.ndarray = np.array([0.5, 0.5], dtype=np.float64)
        self.meta_reg_ = None
        self.sigma_oof_: float = 13.0
        self.ord_clfs_: List[TriBinaryEnsemble] = []
        self.best_lambda_: float = 1.0
        self.mult5_: np.ndarray = np.ones(5, dtype=np.float64)
        self.mult3_: np.ndarray = np.ones(3, dtype=np.float64)
        self.bin35_thr_: float = 0.54
        self.m1_: Optional[StackingLevelDeltaForecaster] = None
        self.m2_: Optional[StackingLevelDeltaForecaster] = None
        self.context_cols_: List[str] = list(_DEFAULT_CONTEXT_COLS)
        self.ord_extra_cols_: List[str] = list(_DEFAULT_ORD_EXTRA_COLS)

    @staticmethod
    def _extract_matrix(df: pd.DataFrame, cols: Sequence[str]) -> np.ndarray:
        sub = df.reindex(columns=list(cols))
        arr = sub.to_numpy(dtype=np.float32, copy=True)
        arr[~np.isfinite(arr)] = np.nan
        return arr

    def predict_all(self, df: pd.DataFrame) -> pd.DataFrame:
        if not isinstance(df, pd.DataFrame) or df.empty:
            raise ValueError("Input df must be a non-empty pandas DataFrame.")
        if self.m1_ is None or self.m2_ is None or self.meta_reg_ is None:
            raise RuntimeError("HybridOrdinalDualPipelineV5Pro is not fitted/loaded.")

        cur = pd.to_numeric(df["VCI"], errors="coerce").to_numpy(dtype=np.float64)
        vci_m1 = np.clip(self.m1_.predict(df, cur), 0.0, 100.0)
        vci_m2 = np.clip(self.m2_.predict(df, cur), 0.0, 100.0)

        w = np.asarray(self.nnls_w_, dtype=np.float64)
        if len(w) != 2 or not np.isfinite(w).all() or w.sum() <= 1e-12:
            w = np.array([0.5, 0.5], dtype=np.float64)
        else:
            w = w / w.sum()
        vci_nnls = np.clip(w[0] * vci_m1 + w[1] * vci_m2, 0.0, 100.0)

        ctx_cols = getattr(self, "context_cols_", None) or list(_DEFAULT_CONTEXT_COLS)
        X_ctx = self._extract_matrix(df, ctx_cols)
        X_meta = np.column_stack([
            vci_m1.astype(np.float32),
            vci_m2.astype(np.float32),
            (vci_m1 - vci_m2).astype(np.float32),
            np.abs(vci_m1 - vci_m2).astype(np.float32),
            vci_nnls.astype(np.float32),
            X_ctx,
        ])
        vci_meta = np.clip(np.asarray(self.meta_reg_.predict(X_meta), dtype=np.float64), 0.0, 100.0)

        ord_cols = getattr(self, "ord_extra_cols_", None) or list(_DEFAULT_ORD_EXTRA_COLS)
        X_ord_extra = self._extract_matrix(df, ord_cols)
        msin = pd.to_numeric(df["month_sin"], errors="coerce").to_numpy(dtype=np.float32) if "month_sin" in df.columns else np.zeros(len(df), dtype=np.float32)
        mcos = pd.to_numeric(df["month_cos"], errors="coerce").to_numpy(dtype=np.float32) if "month_cos" in df.columns else np.zeros(len(df), dtype=np.float32)
        X_ord = np.column_stack([
            vci_m1.astype(np.float32),
            vci_m2.astype(np.float32),
            vci_meta.astype(np.float32),
            np.abs(vci_m1 - vci_m2).astype(np.float32),
            msin,
            mcos,
            X_ord_extra,
        ])

        # Cumulative exceedance probabilities P(VCI >= edge_k) for edges (20, 35, 50, 65)
        p_ge_list = [oc.predict_proba(X_ord) for oc in self.ord_clfs_]
        p_ge = np.column_stack(p_ge_list)
        # Enforce monotonic non-increasing cumulative exceedance across edges
        p_ge = np.minimum.accumulate(np.clip(p_ge, 0.0, 1.0), axis=1)

        p_ord_5 = np.column_stack([
            1.0 - p_ge[:, 0],
            np.maximum(0.0, p_ge[:, 0] - p_ge[:, 1]),
            np.maximum(0.0, p_ge[:, 1] - p_ge[:, 2]),
            np.maximum(0.0, p_ge[:, 2] - p_ge[:, 3]),
            p_ge[:, 3],
        ])
        p_ord_5 = np.maximum(p_ord_5, 0.0)
        p_ord_5_sum = p_ord_5.sum(axis=1, keepdims=True)
        p_ord_5 = np.where(p_ord_5_sum > 1e-12, p_ord_5 / np.where(p_ord_5_sum > 1e-12, p_ord_5_sum, 1.0), 0.2)

        # Gaussian regression CDF probabilities around vci_meta
        from scipy.special import ndtr
        sigma = max(1e-3, float(getattr(self, "sigma_oof_", 13.0)))
        edges = np.array(DROUGHT_EDGES_5, dtype=np.float64)
        cdf = ndtr((edges[None, :] - vci_meta[:, None]) / sigma)
        p_reg_5 = np.column_stack([
            cdf[:, 0],
            np.maximum(0.0, cdf[:, 1] - cdf[:, 0]),
            np.maximum(0.0, cdf[:, 2] - cdf[:, 1]),
            np.maximum(0.0, cdf[:, 3] - cdf[:, 2]),
            np.maximum(0.0, 1.0 - cdf[:, 3]),
        ])

        lam = float(np.clip(getattr(self, "best_lambda_", 1.0), 0.0, 1.0))
        p_blend_5 = lam * p_ord_5 + (1.0 - lam) * p_reg_5
        mult5 = np.asarray(getattr(self, "mult5_", np.ones(5)), dtype=np.float64)
        p5_adj = p_blend_5 * mult5[None, :]
        p5_sum = p5_adj.sum(axis=1, keepdims=True)
        p5_final = np.where(p5_sum > 1e-12, p5_adj / np.where(p5_sum > 1e-12, p5_sum, 1.0), 0.2)

        cls5_idx = np.argmax(p5_final, axis=1)
        class_5_ordinal = [DROUGHT_LABELS_5[int(i)] for i in cls5_idx]

        # 3-level alert probabilities & calibrated threshold
        p3_raw = np.column_stack([
            p_blend_5[:, 0] + p_blend_5[:, 1],
            p_blend_5[:, 2],
            p_blend_5[:, 3] + p_blend_5[:, 4],
        ])
        mult3 = np.asarray(getattr(self, "mult3_", np.ones(3)), dtype=np.float64)
        p3_adj = p3_raw * mult3[None, :]
        p3_sum = p3_adj.sum(axis=1, keepdims=True)
        p3_final = np.where(p3_sum > 1e-12, p3_adj / np.where(p3_sum > 1e-12, p3_sum, 1.0), 1.0 / 3.0)

        prob_severe_arr = np.clip(p3_raw[:, 0], 0.0, 1.0)
        thr35 = float(getattr(self, "bin35_thr_", 0.54))
        alert_3_level: List[str] = []
        for i in range(len(df)):
            if prob_severe_arr[i] >= thr35:
                alert_3_level.append(DROUGHT_LABELS_3[0])  # Severe_Alert
            else:
                # Choose between Moderate_Watch (idx 1) and Normal_Healthy (idx 2)
                alert_3_level.append(DROUGHT_LABELS_3[1] if p3_final[i, 1] >= p3_final[i, 2] else DROUGHT_LABELS_3[2])

        severity = vci_to_severity(vci_meta)

        return pd.DataFrame({
            "vci_m1": np.round(vci_m1, 2),
            "vci_m2": np.round(vci_m2, 2),
            "vci_nnls": np.round(vci_nnls, 2),
            "vci_meta": np.round(vci_meta, 2),
            "drought_severity": np.round(severity, 2),
            "class_5_ordinal": class_5_ordinal,
            "alert_3_level": alert_3_level,
            "prob_severe_drought_%": np.round(prob_severe_arr * 100.0, 2),
            "prob_extreme_drought_%": np.round(p5_final[:, 0] * 100.0, 2),
            "prob_severe_only_%": np.round(p5_final[:, 1] * 100.0, 2),
            "prob_moderate_drought_%": np.round(p5_final[:, 2] * 100.0, 2),
            "prob_normal_%": np.round(p5_final[:, 3] * 100.0, 2),
            "prob_optimal_%": np.round(p5_final[:, 4] * 100.0, 2),
        }, index=df.index)


def compute_vci_climatology_features(
    df: pd.DataFrame,
    climatology_by_month: Dict[int, float],
    climatology_global_mean: float,
) -> pd.DataFrame:
    """Computes `vci_month_clim` and `vci_anom_vs_clim` from the artifact's climatology lookup."""
    out = df.copy()
    months = pd.to_numeric(out["month"], errors="coerce").fillna(1).astype(int)
    clim = months.map(lambda m: float(climatology_by_month.get(int(m), climatology_by_month.get(str(int(m)), climatology_global_mean))))
    vci_vals = pd.to_numeric(out["VCI"], errors="coerce")
    out["vci_month_clim"] = clim.astype(float)
    out["vci_anom_vs_clim"] = (vci_vals - out["vci_month_clim"]).astype(float)
    return out


def register_v5pro_classes() -> None:
    """Registers pickled __main__ and module-alias classes before joblib.load(...) regardless of entrypoint."""
    import sys
    mod = sys.modules.get(__name__)
    if mod is not None:
        sys.modules.setdefault("jordans_eye_model", mod)
        sys.modules.setdefault("models.jordans_eye_model", mod)
    main_mod = sys.modules.get("__main__")
    if main_mod is not None:
        for cls in (StackingLevelDeltaForecaster, TriBinaryEnsemble, HybridOrdinalDualPipelineV5Pro):
            setattr(main_mod, cls.__name__, cls)


def load_v5pro_artifact(artifact_path) -> Dict[str, Any]:
    """Imports/registers v5-Pro classes and loads the joblib artifact cleanly."""
    import joblib
    register_v5pro_classes()
    art = joblib.load(artifact_path)
    if isinstance(art, dict) and "pipeline" in art and art["pipeline"] is not None:
        pipe = art["pipeline"]
        if art.get("context_cols"):
            pipe.context_cols_ = list(art["context_cols"])
        if art.get("ord_extra_cols"):
            pipe.ord_extra_cols_ = list(art["ord_extra_cols"])
    return art


register_v5pro_classes()
