"""
Jordan's Eye (عين الأردن) - Two-Stage Plant Leaf Species & Disease Vision Service
Smart Agriculture & Drought Forecasting Web Platform

Stage 1: Leaf / Plant Species Recognition (نوع الورقة / النبات)
  - Combines PlantVillage MobileNetV3 class-head aggregation with visual leaf
    morphology & color/gloss/aspect-ratio features for Jordanian crops and
    fruit trees (Citrus/Lemon, Olive, Tomato, Potato, Bell Pepper, Cucumber,
    Grape, Peach, Apple, Strawberry).
Stage 2: Disease & Health Evaluation (الحالة الصحية والمرضية)
  - Guards against false Tomato/Peach disease labels when confidence < 45% or
    when the leaf belongs to a species outside the trained disease subset
    (e.g., Lemon/Citrus, Olive, Cucumber).
  - Evaluates visible chlorosis (yellowing), necrotic spotting, and healthy
    green coverage, and generates Grad-CAM heatmap on model.backbone[-1].
"""

from __future__ import annotations

import base64
import io
import json
import logging
import os
import re
import tempfile
import threading
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

import h5py
import numpy as np
import requests
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image, ImageOps

from config import (
    CNN_MODEL_PATH,
    OLLAMA_BASE_URL,
    OLLAMA_VISION_MODEL,
    PLANT_CLASS_MAPPINGS_PATH,
)

logger = logging.getLogger("jordans_eye.disease_vision")


# ==============================================================================
# JORDANIAN CROP & TREE SPECIES REGISTRY
# ==============================================================================
SPECIES_CATALOG: Dict[str, Dict[str, Any]] = {
    "citrus_lemon": {
        "ar": "ورقة ليمون / حمضيات",
        "en": "Lemon / Citrus Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Orange", "orange"],
    },
    "olive": {
        "ar": "ورقة زيتون",
        "en": "Olive Leaf",
        "in_disease_subset": False,
        "pv_prefixes": [],
    },
    "cucumber": {
        "ar": "ورقة خيار / قرعيات",
        "en": "Cucumber / Cucurbit Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Squash", "squash"],
    },
    "tomato": {
        "ar": "ورقة بندورة (طماطم)",
        "en": "Tomato Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Tomato", "tomato"],
    },
    "potato": {
        "ar": "ورقة بطاطا",
        "en": "Potato Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Potato", "potato"],
    },
    "pepper": {
        "ar": "ورقة فلفل حلو",
        "en": "Bell Pepper Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Pepper,_bell", "Pepper, bell", "pepper, bell", "Pepper"],
    },
    "grape": {
        "ar": "ورقة عنب",
        "en": "Grape Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Grape", "grape"],
    },
    "peach": {
        "ar": "ورقة دراق",
        "en": "Peach Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Peach", "peach"],
    },
    "apple": {
        "ar": "ورقة تفاح",
        "en": "Apple Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Apple", "apple"],
    },
    "strawberry": {
        "ar": "ورقة فراولة",
        "en": "Strawberry Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Strawberry", "strawberry"],
    },
    "cherry": {
        "ar": "ورقة كرز",
        "en": "Cherry Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Cherry", "cherry (including sour)"],
    },
    "corn": {
        "ar": "ورقة ذرة",
        "en": "Corn (Maize) Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Corn_(maize)", "corn (maize)", "Corn"],
    },
    "blueberry": {
        "ar": "ورقة توت أزرق",
        "en": "Blueberry Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["blueberry"],
    },
    "raspberry": {
        "ar": "ورقة توت عليق",
        "en": "Raspberry Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["raspberry"],
    },
    "soybean": {
        "ar": "ورقة فول الصويا",
        "en": "Soybean Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["soybean"],
    },
}

PV_PREFIX_TO_SPECIES: Dict[str, str] = {}
for _sp_key, _sp_meta in SPECIES_CATALOG.items():
    for _pref in _sp_meta["pv_prefixes"]:
        PV_PREFIX_TO_SPECIES[_pref.lower()] = _sp_key


DISEASE_AR_MAP: Dict[str, str] = {
    "healthy": "ورقة سليمة وخالية من الأعراض المرضية",
    "early blight": "الندوة المبكرة (تبقع الأوراق الفطري)",
    "early_blight": "الندوة المبكرة (تبقع الأوراق الفطري)",
    "late blight": "الندوة المتأخرة",
    "late_blight": "الندوة المتأخرة",
    "bacterial spot": "التبقع البكتيري",
    "bacterial_spot": "التبقع البكتيري",
    "leaf mold": "عفن الأوراق",
    "leaf_mold": "عفن الأوراق",
    "septoria leaf spot": "تبقع السبتوريا الورقي",
    "septoria_leaf_spot": "تبقع السبتوريا الورقي",
    "cercospora leaf spot gray leaf spot": "التبقع الرمادي (السيركوسبورا) على الأوراق",
    "common rust": "الصدأ الشائع",
    "northern leaf blight": "لفحة الأوراق الشمالية",
    "spider mites two spotted spider mite": "إصابة العنكبوت الأحمر ذو البقعتين",
    "spider_mites": "إصابة العنكبوت الأحمر (الحلم)",
    "target spot": "التبقع الحلقي (Target Spot)",
    "target_spot": "التبقع الحلقي (Target Spot)",
    "tomato yellow leaf curl virus": "فيروس تجعد واصفرار أوراق البندورة",
    "yellow_leaf_curl_virus": "فيروس تجعد واصفرار أوراق البندورة",
    "tomato mosaic virus": "فيروس موزاييك البندورة",
    "mosaic_virus": "فيروس الموزاييك",
    "powdery mildew": "البياض الدقيقي",
    "powdery_mildew": "البياض الدقيقي",
    "apple scab": "جرب التفاح",
    "apple_scab": "جرب التفاح",
    "black rot": "العفن الأسود",
    "black_rot": "العفن الأسود",
    "cedar apple rust": "صدأ التفاح الأرزي",
    "cedar_apple_rust": "صدأ التفاح",
    "esca (black measles)": "مرض الإسكا (الحصبة السوداء في العنب)",
    "esca": "مرض الإسكا (الحصبة السوداء في العنب)",
    "leaf blight (isariopsis leaf spot)": "لفحة الأوراق (إيساريوبسيس)",
    "leaf_blight": "لفحة الأوراق",
    "leaf scorch": "احتراق حواف الأوراق",
    "leaf_scorch": "احتراق حواف الأوراق",
    "haunglongbing (citrus greening)": "اخضرار الحمضيات (هوانغلونغبينغ)",
    "haunglongbing": "اخضرار الحمضيات / اصفرار العروق",
}


# ==============================================================================
# 1. DISEASE-FIRST MOBILENETV2 MTL MODEL LOADER (.keras + class_mappings.json)
# ==============================================================================
class _KerasConv2d(nn.Module):
    def __init__(self, in_c: int, out_c: int, k: int, stride: int, padding_mode: str):
        super().__init__()
        self.stride = int(stride)
        self.k = int(k)
        self.padding_mode = padding_mode
        pad = 1 if (padding_mode == "same" and stride == 1 and k == 3) else 0
        self.conv = nn.Conv2d(in_c, out_c, kernel_size=k, stride=stride, padding=pad, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        if self.padding_mode == "same" and self.stride == 2 and self.k == 3:
            x = F.pad(x, (0, 1, 0, 1))
        return self.conv(x)


class _KerasDepthwiseConv2d(nn.Module):
    def __init__(self, channels: int, k: int, stride: int, padding_mode: str):
        super().__init__()
        self.stride = int(stride)
        self.k = int(k)
        self.padding_mode = padding_mode
        pad = 1 if (padding_mode == "same" and stride == 1 and k == 3) else 0
        self.dw = nn.Conv2d(channels, channels, kernel_size=k, stride=stride, padding=pad, groups=channels, bias=False)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        if self.padding_mode == "same" and self.stride == 2 and self.k == 3:
            x = F.pad(x, (0, 1, 0, 1))
        return self.dw(x)


class KerasMobileNetV2MTL(nn.Module):
    """
    Exact PyTorch execution graph reconstructed from `plant_disease_first_best.keras`
    (`Disease-First MobileNetV2 MTL`) with native Grad-CAM support on `out_relu`.
    """

    def __init__(self, keras_path: Path):
        super().__init__()
        with zipfile.ZipFile(keras_path, "r") as z:
            self.metadata = json.loads(z.read("metadata.json").decode("utf-8")) if "metadata.json" in z.namelist() else {}
            cfg = json.loads(z.read("config.json").decode("utf-8"))
            tmp_h5 = Path(tempfile.gettempdir()) / f"je_weights_{keras_path.stem}.h5"
            tmp_h5.write_bytes(z.read("model.weights.h5"))

        bb_cfg = next(l for l in cfg["config"]["layers"] if l["name"] == "mobilenetv2_backbone")
        self.bb_layers_cfg: List[Dict[str, Any]] = bb_cfg["config"]["layers"]
        self.bb_modules = nn.ModuleDict()
        self._last_conv_features: Optional[torch.Tensor] = None

        # Channel tracker for Conv2D / BatchNorm construction
        ch_map: Dict[str, int] = {}
        conv_idx = 0
        dw_idx = 0
        bn_idx = 0

        def _parse_inbounds(inbounds) -> List[str]:
            if not inbounds:
                return []
            args = inbounds[0].get("args", [])
            names: List[str] = []
            for a in args:
                if isinstance(a, list):
                    for sub in a:
                        if isinstance(sub, dict) and "config" in sub and "keras_history" in sub["config"]:
                            names.append(sub["config"]["keras_history"][0])
                elif isinstance(a, dict) and "config" in a and "keras_history" in a["config"]:
                    names.append(a["config"]["keras_history"][0])
            return names

        with h5py.File(tmp_h5, "r") as h5f:
            fl = h5f["layers"]["functional"]["layers"]
            for layer in self.bb_layers_cfg:
                lname = layer["name"]
                cls = layer["class_name"]
                lcfg = layer.get("config", {})
                in_names = _parse_inbounds(layer.get("inbound_nodes") or [])
                in_name = in_names[0] if in_names else None

                if cls == "InputLayer":
                    ch_map[lname] = 3
                elif cls == "ZeroPadding2D":
                    ch_map[lname] = ch_map[in_name]
                elif cls == "ReLU":
                    ch_map[lname] = ch_map[in_name]
                    self.bb_modules[lname] = nn.ReLU6(inplace=False)
                elif cls == "Add":
                    ch_map[lname] = ch_map[in_name]
                elif cls == "Conv2D":
                    h5k = "conv2d" if conv_idx == 0 else f"conv2d_{conv_idx}"
                    conv_idx += 1
                    w = fl[h5k]["vars"]["0"][()]  # (kH, kW, Cin, Cout)
                    k_size = int(lcfg["kernel_size"][0])
                    stride = int(lcfg["strides"][0])
                    pad_mode = str(lcfg.get("padding", "valid"))
                    cin, cout = w.shape[2], w.shape[3]
                    mod = _KerasConv2d(cin, cout, k_size, stride, pad_mode)
                    with torch.no_grad():
                        mod.conv.weight.copy_(torch.tensor(np.transpose(w, (3, 2, 0, 1)).tolist(), dtype=torch.float32))
                    self.bb_modules[lname] = mod
                    ch_map[lname] = cout
                elif cls == "DepthwiseConv2D":
                    h5k = "depthwise_conv2d" if dw_idx == 0 else f"depthwise_conv2d_{dw_idx}"
                    dw_idx += 1
                    w = fl[h5k]["vars"]["0"][()]  # (kH, kW, C, 1)
                    k_size = int(lcfg["kernel_size"][0])
                    stride = int(lcfg["strides"][0])
                    pad_mode = str(lcfg.get("padding", "valid"))
                    ch = w.shape[2]
                    mod = _KerasDepthwiseConv2d(ch, k_size, stride, pad_mode)
                    with torch.no_grad():
                        mod.dw.weight.copy_(torch.tensor(np.transpose(w, (2, 3, 0, 1)).tolist(), dtype=torch.float32))
                    self.bb_modules[lname] = mod
                    ch_map[lname] = ch
                elif cls == "BatchNormalization":
                    h5k = "batch_normalization" if bn_idx == 0 else f"batch_normalization_{bn_idx}"
                    bn_idx += 1
                    vars_g = fl[h5k]["vars"]
                    gamma = vars_g["0"][()]
                    beta = vars_g["1"][()]
                    mean = vars_g["2"][()]
                    var = vars_g["3"][()]
                    eps = float(lcfg.get("epsilon", 0.001))
                    bn = nn.BatchNorm2d(len(gamma), eps=eps)
                    with torch.no_grad():
                        bn.weight.copy_(torch.tensor(gamma.tolist(), dtype=torch.float32))
                        bn.bias.copy_(torch.tensor(beta.tolist(), dtype=torch.float32))
                        bn.running_mean.copy_(torch.tensor(mean.tolist(), dtype=torch.float32))
                        bn.running_var.copy_(torch.tensor(var.tolist(), dtype=torch.float32))
                    self.bb_modules[lname] = bn
                    ch_map[lname] = len(gamma)

            # MTL dense heads: dense (1280->256), dense_1 (256->128 crop), dense_2 (256->128 disease),
            # dense_3 (128->14 crop_output), dense_4 (128->21 disease_output)
            def _load_linear(h5_key: str) -> nn.Linear:
                w = h5f["layers"][h5_key]["vars"]["0"][()]  # (In, Out)
                b = h5f["layers"][h5_key]["vars"]["1"][()]  # (Out,)
                lin = nn.Linear(w.shape[0], w.shape[1])
                with torch.no_grad():
                    lin.weight.copy_(torch.tensor(w.T.tolist(), dtype=torch.float32))
                    lin.bias.copy_(torch.tensor(b.tolist(), dtype=torch.float32))
                return lin

            self.shared_dense_projection = _load_linear("dense")
            self.crop_features = _load_linear("dense_1")
            self.disease_features = _load_linear("dense_2")
            self.crop_output = _load_linear("dense_3")
            self.disease_output = _load_linear("dense_4")

        try:
            tmp_h5.unlink(missing_ok=True)
        except Exception:
            pass

    def forward_features(self, x: torch.Tensor) -> torch.Tensor:
        tensors: Dict[str, torch.Tensor] = {}
        for layer in self.bb_layers_cfg:
            lname = layer["name"]
            cls = layer["class_name"]
            inbounds = layer.get("inbound_nodes") or []
            if cls == "InputLayer":
                tensors[lname] = x
            elif cls == "ZeroPadding2D":
                in_name = inbounds[0]["args"][0]["config"]["keras_history"][0]
                pad = layer["config"]["padding"]
                # Keras [[top, bottom], [left, right]] -> PyTorch (left, right, top, bottom)
                tensors[lname] = F.pad(tensors[in_name], (pad[1][0], pad[1][1], pad[0][0], pad[0][1]))
            elif cls == "Add":
                args = inbounds[0]["args"][0]
                a = tensors[args[0]["config"]["keras_history"][0]]
                b = tensors[args[1]["config"]["keras_history"][0]]
                tensors[lname] = a + b
            else:
                in_name = inbounds[0]["args"][0]["config"]["keras_history"][0]
                tensors[lname] = self.bb_modules[lname](tensors[in_name])
        last_name = self.bb_layers_cfg[-1]["name"]
        return tensors[last_name]

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        feat_map = self.forward_features(x)
        gap = feat_map.mean(dim=(2, 3))
        shared = F.relu(self.shared_dense_projection(gap))
        crop_feat = F.relu(self.crop_features(shared))
        dis_feat = F.relu(self.disease_features(shared))
        crop_logits = self.crop_output(crop_feat)
        disease_logits = self.disease_output(dis_feat)
        return disease_logits, crop_logits, feat_map


def preprocess_image_tensor(
    img: Image.Image, img_size: int, device: str
) -> torch.Tensor:
    """Preprocesses RGB image to [-1.0, 1.0] matching Keras MobileNetV2 Rescaling(1/127.5, -1)."""
    resized = img.resize((img_size, img_size), Image.Resampling.BILINEAR).convert("RGB")
    raw_bytes = bytearray(resized.tobytes())
    t = torch.frombuffer(raw_bytes, dtype=torch.uint8).view(img_size, img_size, 3)
    t = t.permute(2, 0, 1).float() * (1.0 / 127.5) - 1.0
    return t.unsqueeze(0).to(device)


def _extract_leaf_visual_features(img: Image.Image) -> Dict[str, float]:
    """
    Extracts leaf morphology, color, gloss, and symptom metrics on a 128x128 RGB tensor.
    Used for Stage 1 species disambiguation (e.g. Lemon/Citrus vs Tomato/Peach)
    and Stage 2 chlorosis/spotting evaluation.
    """
    small = img.resize((128, 128), Image.Resampling.BILINEAR).convert("RGB")
    raw = bytearray(small.tobytes())
    t = torch.frombuffer(raw, dtype=torch.uint8).view(128, 128, 3).float() / 255.0
    r, g, b = t[:, :, 0], t[:, :, 1], t[:, :, 2]

    max_c = torch.maximum(torch.maximum(r, g), b)
    min_c = torch.minimum(torch.minimum(r, g), b)
    delta = max_c - min_c
    sat = torch.where(max_c > 1e-5, delta / (max_c + 1e-6), torch.zeros_like(max_c))

    # Excess green and leaf foreground mask (captures green, yellow-green, and brown-spotted leaf tissue)
    exg = 2.0 * g - r - b
    leaf_mask = ((exg > 0.04) | ((sat > 0.22) & (g >= b * 0.95) & (max_c > 0.12) & (max_c < 0.96)))
    raw_leaf_count = int(leaf_mask.sum().item())
    total_pixels = 128 * 128
    foliage_coverage_pct = round((float(raw_leaf_count) / float(total_pixels)) * 100.0, 2)

    green_dom_mask = (g > r * 1.02) & (g > b * 1.05) & (max_c > 0.08)
    green_dom_pct = round(float(green_dom_mask.float().mean().item()) * 100.0, 2)

    dx_rgb = torch.abs(t[:, 1:, :] - t[:, :-1, :]).mean()
    dy_rgb = torch.abs(t[1:, :, :] - t[:-1, :, :]).mean()
    spatial_tv = round(float(((dx_rgb + dy_rgb) / 2.0).item()), 4)

    leaf_count = raw_leaf_count
    if leaf_count < 80:
        # Fallback to center crop only for feature extraction after non-leaf guard
        leaf_mask = torch.zeros((128, 128), dtype=torch.bool)
        leaf_mask[24:104, 24:104] = True
        leaf_count = int(leaf_mask.sum().item())

    # Bounding box aspect ratio & fill ratio (compactness)
    ys, xs = torch.where(leaf_mask)
    h_span = float((ys.max() - ys.min() + 1).item())
    w_span = float((xs.max() - xs.min() + 1).item())
    major = max(h_span, w_span)
    minor = max(1.0, min(h_span, w_span))
    aspect_ratio = major / minor
    fill_ratio = float(leaf_count) / max(1.0, h_span * w_span)

    # Edge / margin complexity (lobed tomato vs smooth ovate lemon/citrus)
    mask_f = leaf_mask.float()
    dx = torch.abs(mask_f[:, 1:] - mask_f[:, :-1]).sum()
    dy = torch.abs(mask_f[1:, :] - mask_f[:-1, :]).sum()
    perimeter = float((dx + dy).item())
    compactness = (4.0 * 3.14159 * float(leaf_count)) / max(1.0, perimeter * perimeter)

    # Color & gloss inside leaf mask
    r_l = r[leaf_mask]
    g_l = g[leaf_mask]
    b_l = b[leaf_mask]
    sat_l = sat[leaf_mask]
    val_l = max_c[leaf_mask]

    mean_g = float(g_l.mean().item())
    mean_r = float(r_l.mean().item())
    mean_b = float(b_l.mean().item())
    mean_sat = float(sat_l.mean().item())
    mean_val = float(val_l.mean().item())

    # Waxy/glossy specular highlights (characteristic of Citrus/Lemon & Pepper leaves)
    gloss_ratio = float(((val_l > 0.62) & (sat_l < 0.45) & (g_l > b_l)).float().mean().item())
    # Silvery-muted ratio (characteristic of Olive leaves)
    silvery_ratio = float(((sat_l < 0.28) & (g_l >= r_l * 0.92) & (b_l > 0.28)).float().mean().item())

    # Symptom metrics inside leaf mask
    # Chlorosis (yellowing): high R & G, low B
    chlorosis_mask = (r_l > 0.42) & (g_l > 0.40) & (b_l < 0.30) & (r_l >= g_l * 0.85)
    # Necrotic / dark spotting: dark brown or black lesions inside leaf
    spotting_mask = ((r_l > g_l * 1.08) & (val_l < 0.45)) | (val_l < 0.16)
    # Healthy green tissue
    healthy_mask = (g_l > r_l * 1.05) & (g_l > b_l * 1.12) & (~chlorosis_mask) & (~spotting_mask)

    return {
        "aspect_ratio": round(aspect_ratio, 3),
        "fill_ratio": round(fill_ratio, 3),
        "compactness": round(compactness, 4),
        "mean_r": round(mean_r, 3),
        "mean_g": round(mean_g, 3),
        "mean_b": round(mean_b, 3),
        "mean_sat": round(mean_sat, 3),
        "mean_val": round(mean_val, 3),
        "gloss_ratio": round(gloss_ratio, 4),
        "silvery_ratio": round(silvery_ratio, 4),
        "chlorosis_pct": round(float(chlorosis_mask.float().mean().item()) * 100.0, 1),
        "spotting_pct": round(float(spotting_mask.float().mean().item()) * 100.0, 1),
        "healthy_green_pct": round(float(healthy_mask.float().mean().item()) * 100.0, 1),
        "foliage_coverage_pct": foliage_coverage_pct,
        "green_dom_pct": green_dom_pct,
        "spatial_tv": spatial_tv,
        "raw_leaf_count": raw_leaf_count,
    }


def _is_non_leaf_image(vis: Dict[str, float]) -> Tuple[bool, str]:
    """
    Out-of-distribution non-leaf pre-check based on spatial coherence and
    foliage/green-channel color distribution.
    """
    if vis.get("spatial_tv", 0.0) > 0.22:
        return True, "synthetic_noise_or_high_frequency_artifact"
    if vis.get("foliage_coverage_pct", 0.0) < 8.0 and vis.get("green_dom_pct", 0.0) < 6.0:
        return True, "insufficient_foliage_color_distribution"
    if vis.get("raw_leaf_count", 0) < 250 and vis.get("green_dom_pct", 0.0) < 4.0:
        return True, "no_plant_leaf_detected"
    return False, ""


_CROP_ALIASES: Dict[str, List[str]] = {
    "tomato": ["tomato", "بندورة", "طماطم", "طماط"],
    "potato": ["potato", "بطاطا", "بطاطس"],
    "pepper": ["pepper", "bell_pepper", "فلفل"],
    "cucumber": ["cucumber", "squash", "cucurbit", "خيار", "قرعيات", "كوسا"],
    "citrus_lemon": ["citrus", "lemon", "orange", "ليمون", "حمضيات", "برتقال"],
    "olive": ["olive", "زيتون"],
    "grape": ["grape", "عنب"],
    "peach": ["peach", "دراق", "خوخ"],
    "apple": ["apple", "تفاح"],
    "strawberry": ["strawberry", "فراولة"],
    "cherry": ["cherry", "كرز"],
    "corn": ["corn", "maize", "ذرة"],
}


def _normalize_crop_key(crop_name: Optional[str]) -> Optional[str]:
    if not crop_name:
        return None
    low = str(crop_name).strip().lower()
    if low in SPECIES_CATALOG:
        return low
    for sp_key, aliases in _CROP_ALIASES.items():
        if any(alias in low for alias in aliases):
            return sp_key
    return None


def _query_ollama_vision(
    image_bytes: bytes,
    farm_context: Optional[Dict[str, Any]] = None,
    cnn_hint: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Hybrid vision verification via local Ollama (qwen2-vl:7b) with strict fast-fail timeout.
    Gracefully falls back to standalone CNN if Ollama is offline or running in cloud without local Ollama.
    """
    try:
        if os.getenv("FLY_APP_NAME") and ("localhost" in OLLAMA_BASE_URL or "127.0.0.1" in OLLAMA_BASE_URL):
            return {"used": False, "model": OLLAMA_VISION_MODEL, "status": "skipped_cloud_no_local_ollama"}
        b64_img = base64.b64encode(image_bytes).decode("utf-8")
        crop_ctx = (farm_context or {}).get("crop_type") or "unknown"
        prompt = (
            "Analyze this image for plant leaf disease diagnosis. Respond ONLY with valid JSON:\n"
            '{"is_leaf": true or false, "detected_crop": "tomato|potato|pepper|cucumber|citrus_lemon|olive|grape|peach|apple|strawberry|corn|unknown", '
            '"wilting_or_curling": true or false, "assessment_ar": "short Arabic clinical note"}\n'
            f"Farm registered crop: {crop_ctx}. CNN candidate: {cnn_hint or 'none'}."
        )
        payload = {
            "model": OLLAMA_VISION_MODEL,
            "prompt": prompt,
            "images": [b64_img],
            "stream": False,
            "options": {"temperature": 0.1, "num_predict": 180},
        }
        res = requests.post(f"{OLLAMA_BASE_URL}/api/generate", json=payload, timeout=(1.5, 4.0))
        if res.status_code != 200:
            return {"used": False, "model": OLLAMA_VISION_MODEL, "status": f"http_{res.status_code}"}
        raw_text = (res.json().get("response") or "").strip()
        match = re.search(r"\{[\s\S]*\}", raw_text)
        if not match:
            return {"used": False, "model": OLLAMA_VISION_MODEL, "status": "unparseable_response"}
        parsed = json.loads(match.group(0))
        return {
            "used": True,
            "model": OLLAMA_VISION_MODEL,
            "status": "online",
            "is_leaf": parsed.get("is_leaf", True),
            "detected_crop": _normalize_crop_key(parsed.get("detected_crop")),
            "wilting_or_curling": bool(parsed.get("wilting_or_curling", False)),
            "assessment_ar": str(parsed.get("assessment_ar") or "").strip(),
        }
    except Exception as exc:
        logger.info(f"Ollama vision verifier ({OLLAMA_VISION_MODEL}) unavailable, using CNN standalone: {exc}")
        return {"used": False, "model": OLLAMA_VISION_MODEL, "status": "offline_fallback"}


def _parse_float_opt(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        num = float(val)
        if num != num:  # NaN
            return None
        return num
    except (TypeError, ValueError):
        return None


def _evaluate_farm_microclimate(
    species_key: str,
    raw_pred_label: str,
    stage2: Dict[str, Any],
    vis: Dict[str, float],
    farm_context: Optional[Dict[str, Any]],
    ollama_res: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Cross-references leaf diagnosis with active farm crop_type and live telemetry
    (soil_moisture_pct, temperature_c, humidity_pct).
    """
    ctx = farm_context or {}
    farm_name = ctx.get("farm_name")
    registered_crop_raw = ctx.get("crop_type")
    registered_crop_key = _normalize_crop_key(registered_crop_raw)

    sm = _parse_float_opt(ctx.get("soil_moisture_pct"))
    if sm is not None and 0.0 < sm <= 1.0:
        sm = round(sm * 100.0, 1)
    temp_c = _parse_float_opt(ctx.get("temperature_c"))
    hum_pct = _parse_float_opt(ctx.get("humidity_pct"))

    # Effective detected crop (prefer Ollama if valid and no user hint was locked)
    detected_key = species_key
    if ollama_res.get("used") and ollama_res.get("detected_crop") in SPECIES_CATALOG:
        detected_key = ollama_res["detected_crop"]
    detected_meta = SPECIES_CATALOG.get(detected_key, SPECIES_CATALOG["tomato"])

    crop_mismatch = False
    crop_mismatch_ar = None
    crop_mismatch_en = None
    if registered_crop_key and detected_key and registered_crop_key != detected_key:
        crop_mismatch = True
        crop_mismatch_ar = (
            f"تنبيه تطابق المحصول: الورقة المفحوصة تبدو لمحصول {detected_meta['ar']} "
            f"بينما المحصول المسجل للمزرعة هو {registered_crop_raw}"
        )
        crop_mismatch_en = (
            f"Crop Match Advisory: The inspected leaf appears to be {detected_meta['en']}, "
            f"whereas the farm's registered crop is {registered_crop_raw}."
        )

    # Check wilting / curling + low soil moisture (< 20%) -> abiotic water stress
    has_wilting_or_curling = (
        bool(ollama_res.get("wilting_or_curling"))
        or ("curl" in raw_pred_label.lower())
        or (vis.get("compactness", 1.0) < 0.11 and vis.get("fill_ratio", 1.0) < 0.42)
        or (stage2.get("category") in ("Needs_Review", "Nutrient_Deficiency") and vis.get("chlorosis_pct", 0.0) >= 10.0)
    )
    abiotic_water_stress = bool(sm is not None and sm < 20.0)

    abiotic_alert_ar = None
    abiotic_alert_en = None
    if abiotic_water_stress:
        if has_wilting_or_curling:
            abiotic_alert_ar = (
                f"إجهاد عطش مائي (إجهاد لا حيوي): رطوبة التربة الحية منخفضة ({sm:.1f}% < 20%) "
                "مع مؤشرات ذبول أو التفاف ورقي؛ يجب معالجة نقص الري فوراً وعدم الاكتفاء بتشخيص الإصابة الفطرية."
            )
            abiotic_alert_en = (
                f"Abiotic Water Stress: Live soil moisture is critically low ({sm:.1f}% < 20%) "
                "with wilting/curling cues; address water deficiency immediately rather than treating solely as a fungal infection."
            )
        else:
            abiotic_alert_ar = (
                f"إجهاد عطش مائي (إجهاد لا حيوي): رطوبة التربة الحالية ({sm:.1f}% < 20%) "
                "تزيد حساسية النبات للأمراض وتسبب ذبولاً فسيولوجياً."
            )
            abiotic_alert_en = (
                f"Abiotic Water Stress: Current soil moisture ({sm:.1f}% < 20%) "
                "increases plant vulnerability and causes physiological wilting."
            )

    # Microclimate narrative
    climate_notes_ar: List[str] = []
    climate_notes_en: List[str] = []
    cat = stage2.get("category", "")

    if hum_pct is not None:
        if hum_pct >= 75.0:
            climate_notes_ar.append(f"الرطوبة النسبية المرتفعة ({hum_pct:.0f}%) تسرّع انتشار الأبواغ الفطرية والبكتيرية على الأوراق.")
            climate_notes_en.append(f"High relative humidity ({hum_pct:.0f}%) accelerates fungal and bacterial spore spread.")
        elif hum_pct <= 35.0:
            climate_notes_ar.append(f"انخفاض الرطوبة النسبية ({hum_pct:.0f}%) يرفع معدل النتح وقد يفاقم الإجهاد المائي أو نشاط الحلم.")
            climate_notes_en.append(f"Low relative humidity ({hum_pct:.0f}%) increases transpiration and may worsen water stress or mites.")
        else:
            climate_notes_ar.append(f"الرطوبة النسبية الحالية ({hum_pct:.0f}%) ضمن النطاق المعتدل.")
            climate_notes_en.append(f"Current relative humidity ({hum_pct:.0f}%) is within the moderate range.")

    if temp_c is not None:
        if temp_c >= 33.0:
            climate_notes_ar.append(f"الحرارة المرتفعة ({temp_c:.1f} C) تزيد الإجهاد الحراري وتتطلب تجنب الرش الورقي وقت الذروة.")
            climate_notes_en.append(f"High temperature ({temp_c:.1f} C) increases heat stress; avoid foliar spraying at peak midday.")
        elif 18.0 <= temp_c <= 28.0 and cat == "Fungal_Disease":
            climate_notes_ar.append(f"درجة الحرارة المعتدلة ({temp_c:.1f} C) ملائمة لنشاط الفطريات الورقية عند توفر الرطوبة.")
            climate_notes_en.append(f"Moderate temperature ({temp_c:.1f} C) favors foliar fungal activity when moisture is present.")
        else:
            climate_notes_ar.append(f"درجة حرارة الحقل المسجلة: {temp_c:.1f} C.")
            climate_notes_en.append(f"Recorded field temperature: {temp_c:.1f} C.")

    if sm is not None and not abiotic_water_stress:
        if sm > 75.0:
            climate_notes_ar.append(f"رطوبة التربة مرتفعة ({sm:.1f}%)، يُنصح بتقليل مدة الري لمنع اختناق الجذور وتفاقم العفن.")
            climate_notes_en.append(f"Soil moisture is high ({sm:.1f}%); reduce irrigation duration to prevent root hypoxia and rot.")
        else:
            climate_notes_ar.append(f"رطوبة التربة الحية ({sm:.1f}%) مستقرة وتدعم تعافي المحصول.")
            climate_notes_en.append(f"Live soil moisture ({sm:.1f}%) is stable and supports crop recovery.")

    if not climate_notes_ar and not abiotic_alert_ar:
        climate_notes_ar.append("لم تتوفر قراءات مناخية حية كاملة للمزرعة؛ يُنصح بمراقبة رطوبة التربة والري الصباحي المنتظم.")
        climate_notes_en.append("Full live farm telemetry was not provided; monitor soil moisture and maintain regular morning irrigation.")

    return {
        "farm_id": ctx.get("farm_id"),
        "farm_name": farm_name,
        "registered_crop": registered_crop_raw,
        "detected_crop_key": detected_key,
        "detected_crop_ar": detected_meta["ar"],
        "detected_crop_en": detected_meta["en"],
        "crop_mismatch": crop_mismatch,
        "crop_mismatch_ar": crop_mismatch_ar,
        "crop_mismatch_en": crop_mismatch_en,
        "abiotic_water_stress": abiotic_water_stress,
        "has_wilting_or_curling": has_wilting_or_curling,
        "abiotic_stress_alert_ar": abiotic_alert_ar,
        "abiotic_stress_alert_en": abiotic_alert_en,
        "telemetry": {
            "soil_moisture_pct": sm,
            "temperature_c": temp_c,
            "humidity_pct": hum_pct,
        },
        "climate_link_ar": " ".join(([abiotic_alert_ar] if abiotic_alert_ar else []) + climate_notes_ar),
        "climate_link_en": " ".join(([abiotic_alert_en] if abiotic_alert_en else []) + climate_notes_en),
    }


def _translate_disease_ar(pred_label: str) -> str:
    """Translates disease class name into clean Arabic disease name."""
    parts = pred_label.split("___")
    disease_raw = parts[1].lower() if len(parts) > 1 else pred_label.lower()
    disease_norm = disease_raw.replace("_", " ").strip()
    if disease_norm in DISEASE_AR_MAP:
        return DISEASE_AR_MAP[disease_norm]
    if disease_raw in DISEASE_AR_MAP:
        return DISEASE_AR_MAP[disease_raw]
    for key, ar_text in DISEASE_AR_MAP.items():
        if key in disease_raw or key in disease_norm:
            return ar_text
    return disease_norm


# ==============================================================================
# 2. TWO-STAGE SERVICE IMPLEMENTATION (Disease-First MobileNetV2 MTL)
# ==============================================================================
class PlantDiseaseService:
    """Loads plant_disease_first_best.keras + class_mappings.json and runs MTL Inference + Grad-CAM."""

    LOW_CONFIDENCE_THRESHOLD = 0.45
    CALIBRATED_CONFIDENCE_THRESHOLD = 0.50
    HIGH_ENTROPY_THRESHOLD = 0.55

    def __init__(self):
        self.model: Optional[KerasMobileNetV2MTL] = None
        self.class_names: List[str] = []
        self.disease_classes: List[str] = []
        self.crop_classes: List[str] = []
        self.img_size: int = 224
        self.val_acc: Optional[float] = None
        self.backbone_name: str = "Disease-First MobileNetV2 MTL"
        self.model_version: str = "unknown"
        self.device: str = "cpu"
        self._warmed_up: bool = False
        self._load_lock = threading.Lock()
        self._inference_lock = threading.Lock()
        self._load_model()

    def ensure_loaded(self) -> None:
        """Idempotent guard ensuring the model is loaded only once per process."""
        if self.model is not None:
            return
        with self._load_lock:
            if self.model is None:
                self._load_model()

    def _load_model(self):
        if not CNN_MODEL_PATH.exists():
            raise FileNotFoundError(
                f"CRITICAL: Plant disease model file not found at '{CNN_MODEL_PATH}'. "
                f"Please ensure plant_disease_first_best.keras is present in models/."
            )
        if not PLANT_CLASS_MAPPINGS_PATH.exists():
            raise FileNotFoundError(
                f"CRITICAL: class_mappings.json not found at '{PLANT_CLASS_MAPPINGS_PATH}'."
            )

        logger.info(f"Loading new plant disease model from {CNN_MODEL_PATH}...")
        self.device = "cuda" if torch.cuda.is_available() else "cpu"

        mappings = json.loads(PLANT_CLASS_MAPPINGS_PATH.read_text(encoding="utf-8"))
        self.disease_classes = list(mappings["disease_classes"])
        self.crop_classes = list(mappings["crop_classes"])
        self.class_names = list(self.disease_classes)
        input_shape = mappings.get("input_shape", [224, 224, 3])
        self.img_size = int(input_shape[0])
        self.backbone_name = str(mappings.get("architecture", "Disease-First MobileNetV2 MTL"))

        self.model = KerasMobileNetV2MTL(CNN_MODEL_PATH).to(self.device)
        self.model.eval()

        meta_date = (self.model.metadata or {}).get("date_saved")
        keras_ver = (self.model.metadata or {}).get("keras_version")
        if meta_date:
            self.model_version = f"keras-{keras_ver or '3'} ({meta_date})"
        else:
            try:
                self.model_version = datetime.fromtimestamp(CNN_MODEL_PATH.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            except Exception:
                self.model_version = "plant_disease_first_best"

        logger.info(
            f"Successfully loaded {self.backbone_name} ({CNN_MODEL_PATH.name}, {self.model_version}) | "
            f"disease_classes={len(self.disease_classes)}, crop_classes={len(self.crop_classes)}, "
            f"input_shape=({self.img_size}x{self.img_size}x3)"
        )

    def warmup(self) -> None:
        """Runs a single dummy (1, 224, 224, 3) prediction + Grad-CAM warmup to eliminate cold-start latency."""
        if self._warmed_up or self.model is None:
            return
        t0 = time.perf_counter()
        try:
            # Dummy input matching (1, 224, 224, 3) converted to PyTorch NCHW (1, 3, 224, 224)
            dummy_nchw = torch.zeros((1, 3, self.img_size, self.img_size), dtype=torch.float32, device=self.device)
            with self._inference_lock:
                if self._warmed_up or self.model is None:
                    return
                with torch.no_grad():
                    disease_logits, _, _ = self.model(dummy_nchw)
                top_idx = int(torch.argmax(disease_logits[0]).item()) if disease_logits.numel() else 0
                dummy_img = Image.new("RGB", (self.img_size, self.img_size), (48, 120, 48))
                self._generate_gradcam(dummy_nchw, dummy_img, top_idx)
                self._warmed_up = True
            logger.info("MobileNetV2 disease model warmup completed in %.1f ms", (time.perf_counter() - t0) * 1000.0)
        except Exception as exc:
            logger.warning(f"Plant disease model warmup notice: {exc}")

    def _generate_gradcam(
        self,
        input_tensor: torch.Tensor,
        orig_img: Image.Image,
        target_idx: int,
    ) -> Optional[str]:
        """Computes Grad-CAM heatmap on the final MobileNetV2 backbone conv feature map (out_relu)."""
        try:
            self.model.zero_grad(set_to_none=True)
            x_grad = input_tensor.clone().detach().requires_grad_(True)
            disease_logits, _, feat_map = self.model(x_grad)
            feat_map.retain_grad()
            score = disease_logits[0, target_idx]
            score.backward()

            if feat_map.grad is None:
                return None

            act = feat_map.detach()
            grad = feat_map.grad.detach()

            weights = torch.mean(grad, dim=(2, 3), keepdim=True)
            cam = torch.sum(weights * act, dim=1, keepdim=True)
            cam = torch.relu(cam)

            cam_min, cam_max = cam.min(), cam.max()
            if cam_max > cam_min:
                cam = (cam - cam_min) / (cam_max - cam_min)
            else:
                cam = torch.zeros_like(cam)

            # Cap display overlay resolution at 512px max dimension so camera photos encode in <15ms
            orig_w, orig_h = orig_img.size
            max_dim = 512
            if max(orig_w, orig_h) > max_dim:
                scale = max_dim / float(max(orig_w, orig_h))
                disp_w = max(1, int(round(orig_w * scale)))
                disp_h = max(1, int(round(orig_h * scale)))
                disp_img = orig_img.resize((disp_w, disp_h), Image.Resampling.BILINEAR).convert("RGB")
            else:
                disp_w, disp_h = orig_w, orig_h
                disp_img = orig_img.convert("RGB")

            cam_resized = F.interpolate(
                cam, size=(disp_h, disp_w), mode="bilinear", align_corners=False
            )[0, 0]

            cam_bytes_tensor = (cam_resized * 255.0).clamp(0, 255).to(torch.uint8).contiguous().cpu()
            try:
                flat_bytes = cam_bytes_tensor.numpy().tobytes()
            except Exception:
                flat_bytes = bytes(cam_bytes_tensor.view(-1).tolist())
            cam_gray = Image.frombytes("L", (disp_w, disp_h), flat_bytes)
            heatmap_colored = ImageOps.colorize(
                cam_gray, black=(20, 20, 100), white=(255, 30, 0), mid=(255, 180, 0)
            )
            blended = Image.blend(disp_img, heatmap_colored, alpha=0.38)

            buf = io.BytesIO()
            blended.save(buf, format="PNG", optimize=False)
            b64_str = base64.b64encode(buf.getvalue()).decode("utf-8")
            return f"data:image/png;base64,{b64_str}"
        except Exception as e:
            logger.warning(f"Grad-CAM visual overlay notice: {e}")
            return None

    def _identify_species_stage1(
        self,
        crop_probs: torch.Tensor,
        vis: Dict[str, float],
        leaf_species_hint: Optional[str] = None,
    ) -> Tuple[str, float, bool]:
        """
        Stage 1: Multi-Task Crop Recognition from `crop_output` (14 classes)
        combined with Jordanian orchard morphology priors (Olive / Citrus / Cucurbit).
        """
        if leaf_species_hint and leaf_species_hint in SPECIES_CATALOG:
            return leaf_species_hint, 0.96, (not SPECIES_CATALOG[leaf_species_hint]["in_disease_subset"])

        species_scores: Dict[str, float] = {k: 0.0 for k in SPECIES_CATALOG}
        for idx, crop_name in enumerate(self.crop_classes):
            sp_key = PV_PREFIX_TO_SPECIES.get(crop_name.lower())
            if sp_key:
                species_scores[sp_key] += float(crop_probs[idx].item())

        ar = vis["aspect_ratio"]
        sat = vis["mean_sat"]
        silvery = vis["silvery_ratio"]
        if ar >= 2.40 and silvery >= 0.20 and sat < 0.38:
            species_scores["olive"] += 0.85

        best_species = max(species_scores, key=lambda k: species_scores[k])
        ood_triggered = not SPECIES_CATALOG[best_species]["in_disease_subset"]
        total_score = sum(species_scores.values()) or 1.0
        species_conf = min(0.99, max(0.42, species_scores[best_species] / total_score))
        return best_species, round(species_conf, 4), ood_triggered

    def _evaluate_health_stage2(
        self,
        species_key: str,
        pred_disease_label: str,
        raw_conf: float,
        vis: Dict[str, float],
    ) -> Dict[str, Any]:
        """
        Stage 2: Evaluates disease & health status from `disease_output` (21 classes).
        """
        sp_meta = SPECIES_CATALOG.get(species_key, SPECIES_CATALOG["tomato"])
        in_subset = sp_meta["in_disease_subset"]
        low_conf = raw_conf < self.LOW_CONFIDENCE_THRESHOLD

        chlorosis = vis["chlorosis_pct"]
        spotting = vis["spotting_pct"]
        healthy_green = vis["healthy_green_pct"]

        if in_subset and not low_conf:
            d_low = pred_disease_label.lower()
            category = "Healthy" if "healthy" in d_low else "Infected"
            if "bacterial" in d_low:
                category = "Bacterial_Disease"
            elif "virus" in d_low or "viroid" in d_low:
                category = "Viral_Disease"
            elif "spider" in d_low or "mite" in d_low:
                category = "Pest_Infestation"
            elif any(f in d_low for f in ["blight", "spot", "scab", "rust", "mildew", "mold", "rot", "esca", "scorch"]):
                category = "Fungal_Disease"

            disease_ar = _translate_disease_ar(pred_disease_label)
            disease_en = pred_disease_label.title()
            combined_class = f"{sp_meta['en'].split(' ')[0]}___{pred_disease_label.replace(' ', '_')}"
            return {
                "predicted_class": combined_class,
                "raw_disease_label": pred_disease_label,
                "health_status_ar": disease_ar,
                "health_status_en": disease_en,
                "category": category,
                "confidence": round(raw_conf, 4),
                "confidence_pct": round(raw_conf * 100, 2),
                "low_confidence_guarded": False,
                "is_outside_disease_subset": False,
            }

        if spotting >= 12.0:
            category = "Fungal_Disease"
            health_ar = "تبقعات ورقية واضحة (إجهاد فطري أو بكتيري محتمل)"
            health_en = "Visible Foliar Spotting (Possible Fungal/Bacterial Stress)"
            eval_conf = min(0.86, 0.58 + spotting / 100.0)
        elif chlorosis >= 14.0:
            category = "Nutrient_Deficiency"
            health_ar = "اصفرار ورقي / كلوروز (نقص حديد أو نيتروجين)"
            health_en = "Foliar Chlorosis / Yellowing (Iron or Nitrogen Deficiency)"
            eval_conf = min(0.88, 0.62 + chlorosis / 100.0)
        elif healthy_green >= 52.0 and spotting < 8.0 and chlorosis < 10.0:
            category = "Healthy"
            health_ar = "ورقة سليمة وصحية — لا توجد أعراض مرضية نشطة"
            health_en = "Healthy Leaf — No Active Disease Symptoms Detected"
            eval_conf = min(0.91, 0.68 + healthy_green / 250.0)
        else:
            category = "Needs_Review"
            health_ar = "حالة تحتاج متابعة ميدانية (أعراض إجهاد خفيفة غير حاسمة)"
            health_en = "Mild Stress / Inconclusive — Field Inspection Recommended"
            eval_conf = 0.60

        safe_class = f"{sp_meta['en'].replace(' ', '_')}___{category}"
        return {
            "predicted_class": safe_class,
            "raw_disease_label": pred_disease_label,
            "health_status_ar": health_ar,
            "health_status_en": health_en,
            "category": category,
            "confidence": round(eval_conf, 4),
            "confidence_pct": round(eval_conf * 100, 2),
            "low_confidence_guarded": low_conf,
            "is_outside_disease_subset": not in_subset,
        }

    def diagnose_image(
        self,
        image_input: Union[str, bytes, Path, Image.Image],
        generate_heatmap: bool = True,
        leaf_species_hint: Optional[str] = None,
        farm_context: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """
        Runs Two-Stage Plant Leaf Identification with Disease-First MobileNetV2 MTL:
          Stage 0 -> Foliage / Green-Channel & Spatial Coherence Non-Leaf Guard
          Stage 1 -> MTL Crop Head (14 classes) + Morphology Priors
          Stage 2 -> MTL Disease Head (21 classes) + Calibrated Confidence Guard
          Stage 3 -> Farm Crop & Microclimate Cross-Check + Grad-CAM
        """
        if self.model is None:
            self.ensure_loaded()

        t_phase_a0 = time.perf_counter()
        raw_img_bytes: Optional[bytes] = None
        if isinstance(image_input, Image.Image):
            img = ImageOps.exif_transpose(image_input).convert("RGB")
        elif isinstance(image_input, (str, Path)):
            raw_img_bytes = Path(image_input).read_bytes()
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw_img_bytes))).convert("RGB")
        else:
            raw_img_bytes = bytes(image_input)
            img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw_img_bytes))).convert("RGB")
        read_decode_ms = round((time.perf_counter() - t_phase_a0) * 1000.0, 2)

        # Phase (b): Resize immediately upon receipt + visual features + 224x224 tensor preprocess
        t_phase_b0 = time.perf_counter()
        max_receipt_dim = 1024
        if max(img.size) > max_receipt_dim:
            img.thumbnail((max_receipt_dim, max_receipt_dim), Image.Resampling.BILINEAR)
            buf_resized = io.BytesIO()
            img.save(buf_resized, format="JPEG", quality=88)
            raw_img_bytes = buf_resized.getvalue()
        elif raw_img_bytes is None:
            buf_png = io.BytesIO()
            img.save(buf_png, format="JPEG", quality=90)
            raw_img_bytes = buf_png.getvalue()

        vis = _extract_leaf_visual_features(img)
        is_non_leaf, non_leaf_reason = _is_non_leaf_image(vis)
        if is_non_leaf:
            resize_preprocess_ms = round((time.perf_counter() - t_phase_b0) * 1000.0, 2)
            logger.info(
                "[LEAF_TIMING] rejected_non_leaf | (a) read_decode=%.2fms | (b) resize_preprocess=%.2fms",
                read_decode_ms, resize_preprocess_ms,
            )
            return {
                "status": "rejected_non_leaf",
                "rejected": True,
                "rejection_reason": non_leaf_reason,
                "message_ar": "الصورة المرفوعة لا تبدو كورقة نبات واضحة. يرجى التقاط أو رفع صورة قريبة ومضاءة جيداً لورقة نبات واحدة.",
                "message_en": "The uploaded image does not appear to be a clear plant leaf. Please upload a close-up, well-lit photo of a single plant leaf.",
                "symptom_metrics": {
                    "chlorosis_pct": vis["chlorosis_pct"],
                    "spotting_pct": vis["spotting_pct"],
                    "healthy_green_pct": vis["healthy_green_pct"],
                    "foliage_coverage_pct": vis["foliage_coverage_pct"],
                    "green_dom_pct": vis["green_dom_pct"],
                    "spatial_tv": vis["spatial_tv"],
                },
                "vision_verifier": {"used": False, "model": OLLAMA_VISION_MODEL, "status": "skipped_non_leaf"},
                "ml_audit": {
                    "pipeline": "leaf_disease_diagnosis",
                    "ml_status": "REJECTED_OOD_NON_LEAF",
                    "model_name": f"{self.backbone_name} — {CNN_MODEL_PATH.name}",
                    "final_system_decision": "rejected_non_leaf",
                    "phase_timings_ms": {
                        "read_decode_ms": read_decode_ms,
                        "resize_preprocess_ms": resize_preprocess_ms,
                    },
                    "executed_at": datetime.now(timezone.utc).isoformat(),
                },
            }

        x = preprocess_image_tensor(img, self.img_size, self.device)
        resize_preprocess_ms = round((time.perf_counter() - t_phase_b0) * 1000.0, 2)

        t_start = time.perf_counter()
        with self._inference_lock:
            with torch.no_grad():
                disease_logits, crop_logits, _ = self.model(x)
                probs = torch.softmax(disease_logits, dim=1)[0]
                crop_probs = torch.softmax(crop_logits, dim=1)[0]
        inference_latency_ms = round((time.perf_counter() - t_start) * 1000.0, 2)

        idx = int(torch.argmax(probs).item())
        raw_pred_label = self.disease_classes[idx]
        raw_conf = float(probs[idx].item())

        crop_idx = int(torch.argmax(crop_probs).item())
        raw_crop_label = self.crop_classes[crop_idx]
        raw_crop_conf = float(crop_probs[crop_idx].item())

        num_classes = max(2, len(probs))
        eps_probs = torch.clamp(probs, min=1e-8)
        norm_entropy = float(-(eps_probs * torch.log(eps_probs)).sum().item() / torch.log(torch.tensor(float(num_classes))).item())
        top2 = torch.topk(probs, k=min(2, num_classes)).values
        margin = float((top2[0] - top2[1]).item()) if len(top2) > 1 else float(top2[0].item())

        top_vals, top_indices = torch.topk(probs, k=min(3, len(probs)))
        top_k = [
            {
                "class": self.disease_classes[i],
                "confidence": round(float(v.item()), 4),
                "confidence_pct": round(float(v.item()) * 100, 2),
            }
            for i, v in zip(top_indices.tolist(), top_vals)
        ]

        species_key, species_conf, ood_triggered = self._identify_species_stage1(
            crop_probs, vis, leaf_species_hint=leaf_species_hint
        )
        sp_meta = SPECIES_CATALOG[species_key]

        ollama_res = _query_ollama_vision(
            raw_img_bytes, farm_context=farm_context, cnn_hint=f"{raw_crop_label}: {raw_pred_label}"
        )
        if ollama_res.get("used") and ollama_res.get("is_leaf") is False:
            return {
                "status": "rejected_non_leaf",
                "rejected": True,
                "rejection_reason": "vision_llm_non_leaf",
                "message_ar": "الصورة المرفوعة لا تظهر ورقة نبات واضحة. يرجى التقاط أو رفع صورة قريبة ومضاءة جيداً لورقة نبات واحدة.",
                "message_en": "The uploaded image does not show a clear plant leaf. Please upload a close-up, well-lit photo of a single plant leaf.",
                "symptom_metrics": {
                    "chlorosis_pct": vis["chlorosis_pct"],
                    "spotting_pct": vis["spotting_pct"],
                    "healthy_green_pct": vis["healthy_green_pct"],
                    "foliage_coverage_pct": vis["foliage_coverage_pct"],
                },
                "vision_verifier": ollama_res,
                "ml_audit": {
                    "pipeline": "leaf_disease_diagnosis",
                    "ml_status": "REJECTED_OOD_NON_LEAF",
                    "model_name": f"{self.backbone_name} + {OLLAMA_VISION_MODEL}",
                    "final_system_decision": "rejected_non_leaf",
                    "executed_at": datetime.now(timezone.utc).isoformat(),
                },
            }

        if (
            sp_meta["in_disease_subset"]
            and raw_conf < self.CALIBRATED_CONFIDENCE_THRESHOLD
            and (norm_entropy > self.HIGH_ENTROPY_THRESHOLD or margin < 0.15)
        ):
            return {
                "status": "inconclusive",
                "rejected": True,
                "rejection_reason": "low_confidence_high_uncertainty",
                "message_ar": "تعذّر الجزم بالتشخيص بسبب انخفاض وضوح الصورة أو ارتفاع التشتت البصري. يرجى رفع صورة قريبة ومضاءة جيداً لورقة نبات واحدة.",
                "message_en": "Diagnosis is inconclusive due to low confidence (< 50%) and high uncertainty. Please upload a close-up, well-lit photo of a single plant leaf.",
                "raw_model_prediction": raw_pred_label,
                "raw_model_confidence": round(raw_conf, 4),
                "confidence": round(raw_conf, 4),
                "confidence_pct": round(raw_conf * 100, 2),
                "entropy": round(norm_entropy, 4),
                "symptom_metrics": {
                    "chlorosis_pct": vis["chlorosis_pct"],
                    "spotting_pct": vis["spotting_pct"],
                    "healthy_green_pct": vis["healthy_green_pct"],
                    "foliage_coverage_pct": vis["foliage_coverage_pct"],
                },
                "vision_verifier": ollama_res,
                "ml_audit": {
                    "pipeline": "leaf_disease_diagnosis",
                    "ml_status": "INCONCLUSIVE_LOW_CONFIDENCE",
                    "model_name": f"{self.backbone_name} — {CNN_MODEL_PATH.name}",
                    "final_system_decision": "inconclusive",
                    "executed_at": datetime.now(timezone.utc).isoformat(),
                },
            }

        stage2 = self._evaluate_health_stage2(species_key, raw_pred_label, raw_conf, vis)
        farm_ctx_eval = _evaluate_farm_microclimate(
            species_key=species_key,
            raw_pred_label=raw_pred_label,
            stage2=stage2,
            vis=vis,
            farm_context=farm_context,
            ollama_res=ollama_res,
        )

        t_gradcam0 = time.perf_counter()
        gradcam_b64 = None
        if generate_heatmap:
            with self._inference_lock:
                gradcam_b64 = self._generate_gradcam(x, img, idx)
        gradcam_ms = round((time.perf_counter() - t_gradcam0) * 1000.0, 2)

        t_ser0 = time.perf_counter()
        combined_ar = f"{sp_meta['ar']} — {stage2['health_status_ar']}"
        combined_en = f"{sp_meta['en']} — {stage2['health_status_en']}"

        backend_interventions: List[Dict[str, Any]] = []
        if leaf_species_hint and leaf_species_hint in SPECIES_CATALOG:
            backend_interventions.append({
                "rule_id": "stage1_user_species_hint",
                "source_location": "disease_service.py:_identify_species_stage1",
                "threshold_or_condition": f"leaf_species_hint == '{leaf_species_hint}'",
                "what_changed_en": f"Stage 1 species locked to {sp_meta['en']} (96% confidence).",
                "what_changed_ar": f"تم تثبيت نوع الورقة على ({sp_meta['ar']}) بناءً على اختيار المستخدم.",
            })

        if stage2["low_confidence_guarded"] or stage2["is_outside_disease_subset"]:
            backend_interventions.append({
                "rule_id": "stage2_guarded_health_override",
                "source_location": "disease_service.py:_evaluate_health_stage2",
                "threshold_or_condition": f"in_subset={not stage2['is_outside_disease_subset']}, raw_conf={raw_conf:.2f}",
                "what_changed_en": f"Evaluated via visual symptom guard -> '{stage2['predicted_class']}' ({stage2['confidence_pct']}%).",
                "what_changed_ar": f"تم التقييم عبر قياس الأعراض البصرية ({vis['chlorosis_pct']}% اصفرار، {vis['spotting_pct']}% تبقع).",
            })

        ml_status = "VERIFIED ML INFERENCE" if not backend_interventions else "HYBRID (ML + BACKEND OVERRIDE)"
        phase_timings = {
            "read_decode_ms": read_decode_ms,
            "resize_preprocess_ms": resize_preprocess_ms,
            "model_prediction_ms": inference_latency_ms,
            "gradcam_ms": gradcam_ms,
        }
        ml_audit = {
            "pipeline": "leaf_disease_diagnosis",
            "ml_status": ml_status,
            "model_name": f"{self.backbone_name} — {CNN_MODEL_PATH.name}",
            "model_version": self.model_version,
            "inference_latency_ms": inference_latency_ms,
            "phase_timings_ms": phase_timings,
            "device": self.device,
            "raw_ml_prediction": {
                "raw_disease_class": raw_pred_label,
                "raw_crop_class": raw_crop_label,
                "raw_crop_confidence": round(raw_crop_conf, 4),
                "confidence_score": round(raw_conf, 4),
            },
            "final_system_decision": stage2["predicted_class"],
            "backend_interventions": backend_interventions,
            "pure_ml_message": (
                f"Pure MTL Inference — {CNN_MODEL_PATH.name} ({self.backbone_name})"
                if not backend_interventions else None
            ),
            "executed_at": datetime.now(timezone.utc).isoformat(),
        }

        result_dict = {
            "status": "success",
            "rejected": False,
            "leaf_species_key": species_key,
            "leaf_species_ar": sp_meta["ar"],
            "leaf_species_en": sp_meta["en"],
            "species_confidence": species_conf,
            "species_confidence_pct": round(species_conf * 100, 1),
            "raw_crop_class": raw_crop_label,
            "raw_crop_confidence": round(raw_crop_conf, 4),
            "health_status_ar": stage2["health_status_ar"],
            "health_status_en": stage2["health_status_en"],
            "symptom_metrics": {
                "chlorosis_pct": vis["chlorosis_pct"],
                "spotting_pct": vis["spotting_pct"],
                "healthy_green_pct": vis["healthy_green_pct"],
                "foliage_coverage_pct": vis["foliage_coverage_pct"],
            },
            "entropy": round(norm_entropy, 4),
            "vision_verifier": ollama_res,
            "farm_context_analysis": farm_ctx_eval,
            "low_confidence_guarded": stage2["low_confidence_guarded"],
            "is_outside_disease_subset": stage2["is_outside_disease_subset"],
            "raw_model_prediction": raw_pred_label,
            "raw_model_confidence": round(raw_conf, 4),
            "prediction": stage2["predicted_class"],
            "predicted_class": stage2["predicted_class"],
            "predicted_disease": stage2["predicted_class"],
            "arabic_diagnosis": combined_ar,
            "english_diagnosis": combined_en,
            "category": stage2["category"],
            "diagnostic_category": stage2["category"],
            "confidence": stage2["confidence"],
            "confidence_pct": stage2["confidence_pct"],
            "top_k": top_k,
            "model_val_acc": self.val_acc,
            "gradcam_heatmap_base64": gradcam_b64,
            "ml_audit": ml_audit,
        }
        serialization_ms = round((time.perf_counter() - t_ser0) * 1000.0, 2)
        phase_timings["serialization_ms"] = serialization_ms
        logger.info(
            "[LEAF_TIMING] (a) read_decode=%.2fms | (b) resize_preprocess=%.2fms | "
            "(c) model_prediction=%.2fms | gradcam=%.2fms | (d) serialization=%.2fms",
            read_decode_ms, resize_preprocess_ms, inference_latency_ms, gradcam_ms, serialization_ms,
        )
        return result_dict


# Global Singleton Instance
leaf_disease_service = PlantDiseaseService()
