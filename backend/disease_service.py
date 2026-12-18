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
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

import requests
import torch
import torch.nn as nn
import torch.nn.functional as F
from PIL import Image, ImageOps
from torchvision import models

from config import CNN_MODEL_PATH, OLLAMA_BASE_URL, OLLAMA_VISION_MODEL

logger = logging.getLogger("jordans_eye.disease_vision")


# ==============================================================================
# JORDANIAN CROP & TREE SPECIES REGISTRY
# ==============================================================================
SPECIES_CATALOG: Dict[str, Dict[str, Any]] = {
    "citrus_lemon": {
        "ar": "ورقة ليمون / حمضيات",
        "en": "Lemon / Citrus Leaf",
        "in_disease_subset": False,
        "pv_prefixes": ["Orange"],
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
        "in_disease_subset": False,
        "pv_prefixes": ["Squash"],
    },
    "tomato": {
        "ar": "ورقة بندورة (طماطم)",
        "en": "Tomato Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Tomato"],
    },
    "potato": {
        "ar": "ورقة بطاطا",
        "en": "Potato Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Potato"],
    },
    "pepper": {
        "ar": "ورقة فلفل حلو",
        "en": "Bell Pepper Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Pepper,_bell", "Pepper"],
    },
    "grape": {
        "ar": "ورقة عنب",
        "en": "Grape Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Grape"],
    },
    "peach": {
        "ar": "ورقة دراق",
        "en": "Peach Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Peach"],
    },
    "apple": {
        "ar": "ورقة تفاح",
        "en": "Apple Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Apple"],
    },
    "strawberry": {
        "ar": "ورقة فراولة",
        "en": "Strawberry Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Strawberry"],
    },
    "cherry": {
        "ar": "ورقة كرز",
        "en": "Cherry Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Cherry"],
    },
    "corn": {
        "ar": "ورقة ذرة",
        "en": "Corn (Maize) Leaf",
        "in_disease_subset": True,
        "pv_prefixes": ["Corn_(maize)", "Corn"],
    },
}

PV_PREFIX_TO_SPECIES: Dict[str, str] = {}
for _sp_key, _sp_meta in SPECIES_CATALOG.items():
    for _pref in _sp_meta["pv_prefixes"]:
        PV_PREFIX_TO_SPECIES[_pref.lower()] = _sp_key


DISEASE_AR_MAP: Dict[str, str] = {
    "healthy": "ورقة سليمة وخالية من الأعراض المرضية",
    "early_blight": "الندوة المبكرة (تبقع الأوراق الفطري)",
    "late_blight": "الندوة المتأخرة",
    "bacterial_spot": "التبقع البكتيري",
    "leaf_mold": "عفن الأوراق",
    "septoria_leaf_spot": "تبقع السبتوريا الورقي",
    "spider_mites": "إصابة العنكبوت الأحمر (الحلم)",
    "target_spot": "التبقع الحلقي (Target Spot)",
    "yellow_leaf_curl_virus": "فيروس تجعد واصفرار أوراق البندورة",
    "mosaic_virus": "فيروس الموزاييك",
    "powdery_mildew": "البياض الدقيقي",
    "apple_scab": "جرب التفاح",
    "black_rot": "العفن الأسود",
    "cedar_apple_rust": "صدأ التفاح",
    "esca": "مرض الإسكا (الحصبة السوداء في العنب)",
    "leaf_blight": "لفحة الأوراق",
    "leaf_scorch": "احتراق حواف الأوراق",
    "haunglongbing": "اخضرار الحمضيات / اصفرار العروق",
}


# ==============================================================================
# 1. EXACT MODEL ARCHITECTURE FROM TRAINING NOTEBOOK (plant_disease_colab.ipynb)
# ==============================================================================
class PlantDiseaseNet(nn.Module):
    """Pre-trained backbone + custom head (GAP -> Dropout -> Dense -> Dropout -> Dense)."""

    def __init__(self, backbone: str, num_classes: int, dropout: float = 0.3):
        super().__init__()
        if backbone == "mobilenet_v3_large":
            self.backbone, feat = models.mobilenet_v3_large(weights=None).features, 960
        elif backbone == "efficientnet_b4":
            self.backbone, feat = models.efficientnet_b4(weights=None).features, 1792
        elif backbone == "resnet50":
            self.backbone = nn.Sequential(*list(models.resnet50(weights=None).children())[:-2])
            feat = 2048
        else:
            raise ValueError(f"Unsupported backbone: {backbone}")

        self.head = nn.Sequential(
            nn.AdaptiveAvgPool2d(1),
            nn.Flatten(),
            nn.Dropout(dropout),
            nn.Linear(feat, 512),
            nn.ReLU(inplace=True),
            nn.Dropout(dropout),
            nn.Linear(512, num_classes),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.head(self.backbone(x))


def preprocess_image_tensor(
    img: Image.Image, img_size: int, mean: List[float], std: List[float], device: str
) -> torch.Tensor:
    """Preprocesses input image to normalized PyTorch tensor matching trained checkpoint."""
    resized = img.resize((img_size, img_size)).convert("RGB")
    raw_bytes = resized.tobytes()
    t = torch.tensor(list(raw_bytes), dtype=torch.uint8).view(img_size, img_size, 3)
    t = t.permute(2, 0, 1).float() / 255.0
    mean_t = torch.tensor(mean).view(3, 1, 1)
    std_t = torch.tensor(std).view(3, 1, 1)
    normalized = (t - mean_t) / std_t
    return normalized.unsqueeze(0).to(device)


def _extract_leaf_visual_features(img: Image.Image) -> Dict[str, float]:
    """
    Extracts leaf morphology, color, gloss, and symptom metrics on a 128x128 RGB tensor.
    Used for Stage 1 species disambiguation (e.g. Lemon/Citrus vs Tomato/Peach)
    and Stage 2 chlorosis/spotting evaluation.
    """
    small = img.resize((128, 128)).convert("RGB")
    raw = small.tobytes()
    t = torch.tensor(list(raw), dtype=torch.uint8).view(128, 128, 3).float() / 255.0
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
    Hybrid vision verification via local Ollama (qwen2-vl:7b) with strict 6s timeout.
    Gracefully falls back to standalone CNN if Ollama is offline or times out.
    """
    try:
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
        res = requests.post(f"{OLLAMA_BASE_URL}/api/generate", json=payload, timeout=6.0)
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
    """Translates PlantVillage class name into clean Arabic disease name."""
    parts = pred_label.split("___")
    disease_raw = parts[1].lower() if len(parts) > 1 else pred_label.lower()
    for key, ar_text in DISEASE_AR_MAP.items():
        if key in disease_raw:
            return ar_text
    return disease_raw.replace("_", " ").strip()


# ==============================================================================
# 2. TWO-STAGE SERVICE IMPLEMENTATION
# ==============================================================================
class PlantDiseaseService:
    """Loads best_model.pt and runs Two-Stage Leaf Species + Disease Inference + Grad-CAM."""

    LOW_CONFIDENCE_THRESHOLD = 0.45
    CALIBRATED_CONFIDENCE_THRESHOLD = 0.58
    HIGH_ENTROPY_THRESHOLD = 0.45

    def __init__(self):
        self.model: Optional[PlantDiseaseNet] = None
        self.class_names: List[str] = []
        self.img_size: int = 224
        self.mean: List[float] = [0.485, 0.456, 0.406]
        self.std: List[float] = [0.229, 0.224, 0.225]
        self.val_acc: Optional[float] = None
        self.backbone_name: str = "mobilenet_v3_large"
        self.model_version: str = "unknown"
        self.device: str = "cpu"
        self._load_model()

    def _load_model(self):
        if not CNN_MODEL_PATH.exists():
            raise FileNotFoundError(
                f"CRITICAL: Plant disease model weights not found at '{CNN_MODEL_PATH}'. "
                f"Please ensure best_model.pt or plant_disease_model.pt is present in the workspace."
            )

        logger.info(f"Loading plant disease checkpoint from {CNN_MODEL_PATH}...")
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        ckpt = torch.load(CNN_MODEL_PATH, map_location=self.device)

        self.class_names = ckpt["class_names"]
        backbone_name = ckpt.get("backbone", "mobilenet_v3_large")
        self.backbone_name = backbone_name
        try:
            self.model_version = datetime.fromtimestamp(CNN_MODEL_PATH.stat().st_mtime, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except Exception:
            self.model_version = "unknown"
        dropout = ckpt.get("dropout", 0.3)
        self.img_size = ckpt.get("img_size", 224)
        self.mean = ckpt.get("mean", [0.485, 0.456, 0.406])
        self.std = ckpt.get("std", [0.229, 0.224, 0.225])
        self.val_acc = ckpt.get("val_acc")

        self.model = PlantDiseaseNet(
            backbone=backbone_name,
            num_classes=len(self.class_names),
            dropout=dropout,
        ).to(self.device)

        self.model.load_state_dict(ckpt["model_state"])
        self.model.eval()
        logger.info(
            f"Successfully loaded PlantDiseaseNet ({backbone_name}) with {len(self.class_names)} classes. "
            f"Checkpoint validation accuracy: {self.val_acc}"
        )

    def _generate_gradcam(
        self,
        input_tensor: torch.Tensor,
        orig_img: Image.Image,
        target_idx: int,
    ) -> Optional[str]:
        """Computes Grad-CAM heatmap on the last convolutional feature layer of the backbone."""
        try:
            target_layer = self.model.backbone[-1]
            activations = []
            gradients = []

            def forward_hook(module, inp, out):
                activations.append(out)

            def backward_hook(module, grad_in, grad_out):
                gradients.append(grad_out[0])

            handle_fwd = target_layer.register_forward_hook(forward_hook)
            handle_bwd = target_layer.register_full_backward_hook(backward_hook)

            self.model.zero_grad()
            logits = self.model(input_tensor)
            score = logits[0, target_idx]
            score.backward(retain_graph=True)

            handle_fwd.remove()
            handle_bwd.remove()

            if not activations or not gradients:
                return None

            act = activations[0].detach()
            grad = gradients[0].detach()

            weights = torch.mean(grad, dim=(2, 3), keepdim=True)
            cam = torch.sum(weights * act, dim=1, keepdim=True)
            cam = torch.relu(cam)

            cam_min, cam_max = cam.min(), cam.max()
            if cam_max > cam_min:
                cam = (cam - cam_min) / (cam_max - cam_min)
            else:
                cam = torch.zeros_like(cam)

            orig_w, orig_h = orig_img.size
            cam_resized = F.interpolate(
                cam, size=(orig_h, orig_w), mode="bilinear", align_corners=False
            )[0, 0]

            cam_bytes_tensor = (cam_resized * 255.0).clamp(0, 255).to(torch.uint8)
            flat_bytes = bytes(cam_bytes_tensor.contiguous().view(-1).tolist())

            cam_gray = Image.frombytes("L", (orig_w, orig_h), flat_bytes)
            heatmap_colored = ImageOps.colorize(
                cam_gray, black=(20, 20, 100), white=(255, 30, 0), mid=(255, 180, 0)
            )
            blended = Image.blend(orig_img.convert("RGB"), heatmap_colored, alpha=0.38)

            buf = io.BytesIO()
            blended.save(buf, format="PNG")
            b64_str = base64.b64encode(buf.getvalue()).decode("utf-8")
            return f"data:image/png;base64,{b64_str}"
        except Exception as e:
            logger.warning(f"Grad-CAM visual overlay notice: {e}")
            return None

    def _identify_species_stage1(
        self,
        probs: torch.Tensor,
        vis: Dict[str, float],
        leaf_species_hint: Optional[str] = None,
    ) -> Tuple[str, float, bool]:
        """
        Stage 1: Two-stage Leaf Species & Out-of-Distribution (OOD) Gate.
        Combines optional user species hint, Softmax entropy/margin calibration,
        and leaf morphology/gloss/HSV features so non-PlantVillage leaves
        (e.g. Lemon/Citrus, Olive) never receive a false 98% Tomato label.
        Returns (species_key, species_confidence, ood_triggered).
        """
        if leaf_species_hint and leaf_species_hint in SPECIES_CATALOG:
            return leaf_species_hint, 0.96, (not SPECIES_CATALOG[leaf_species_hint]["in_disease_subset"])

        species_scores: Dict[str, float] = {k: 0.0 for k in SPECIES_CATALOG}

        # 1. Aggregate model class-head probabilities per species
        for idx, cls_name in enumerate(self.class_names):
            pref = cls_name.split("___")[0].lower()
            sp_key = PV_PREFIX_TO_SPECIES.get(pref)
            if sp_key:
                species_scores[sp_key] += float(probs[idx].item())

        # Softmax calibration metrics (entropy & top1-top2 margin)
        num_classes = max(2, len(probs))
        eps_probs = torch.clamp(probs, min=1e-8)
        norm_entropy = float(-(eps_probs * torch.log(eps_probs)).sum().item() / torch.log(torch.tensor(float(num_classes))).item())
        top2 = torch.topk(probs, k=min(2, num_classes)).values
        margin = float((top2[0] - top2[1]).item()) if len(top2) > 1 else float(top2[0].item())
        max_raw_prob = float(probs.max().item())

        # 2. Morphology & color priors for Jordanian orchard & field crops
        ar = vis["aspect_ratio"]
        fill = vis["fill_ratio"]
        comp = vis["compactness"]
        sat = vis["mean_sat"]
        gloss = vis["gloss_ratio"]
        silvery = vis["silvery_ratio"]

        # Citrus / Lemon: broad ovate smooth-margin leaf, waxy/glossy surface, compact shape
        # Note: Softmax can output 95-99% Tomato on OOD Citrus leaves, so morphology gate
        # must fire independently of max_raw_prob when smooth-margin + glossy cues are strong.
        citrus_morph = 0.0
        if 1.12 <= ar <= 2.35 and fill >= 0.48 and comp >= 0.14:
            citrus_morph += 0.42
        if gloss >= 0.025 or (sat >= 0.28 and vis["mean_g"] > vis["mean_r"] * 1.05):
            citrus_morph += 0.35
        if species_scores["citrus_lemon"] >= 0.04:
            citrus_morph += 0.25
        if (norm_entropy > 0.32 or margin < 0.55) and 1.12 <= ar <= 2.35 and fill >= 0.48:
            citrus_morph += 0.20
        species_scores["citrus_lemon"] += citrus_morph

        # Olive: narrow lanceolate + silvery muted green
        olive_morph = 0.0
        if ar >= 2.40 and silvery >= 0.20 and sat < 0.38:
            olive_morph += 0.85
        species_scores["olive"] += olive_morph

        # Cucumber / Cucurbit: broad palmate/cordate leaf with high fill and matte texture
        if ar <= 1.35 and fill >= 0.55 and gloss < 0.02 and species_scores["cucumber"] >= 0.04:
            species_scores["cucumber"] += 0.30

        # Suppress false Tomato/Peach overconfidence when smooth ovate/glossy morphology contradicts lobed Tomato
        ood_triggered = False
        if fill >= 0.50 and comp >= 0.16 and (gloss >= 0.025 or citrus_morph >= 0.65):
            species_scores["tomato"] *= 0.20
            ood_triggered = True
        elif fill >= 0.54 and comp >= 0.18 and max_raw_prob < 0.78:
            species_scores["tomato"] *= 0.45
            ood_triggered = True

        if ar < 2.15 and max_raw_prob < 0.82:
            species_scores["peach"] *= 0.45

        best_species = max(species_scores, key=lambda k: species_scores[k])
        if not SPECIES_CATALOG[best_species]["in_disease_subset"]:
            ood_triggered = True
        total_score = sum(species_scores.values()) or 1.0
        species_conf = min(0.96, max(0.42, species_scores[best_species] / total_score + 0.22))
        return best_species, round(species_conf, 4), ood_triggered

    def _evaluate_health_stage2(
        self,
        species_key: str,
        pred_label: str,
        raw_conf: float,
        vis: Dict[str, float],
    ) -> Dict[str, Any]:
        """
        Stage 2: Evaluates disease & health status.
        If raw_conf < 45% OR species is outside the narrow PlantVillage subset
        (e.g. Citrus/Lemon, Olive, Cucumber), avoids false Tomato/Peach disease labels
        and evaluates visible chlorosis/spotting/nutrient deficiency instead.
        """
        sp_meta = SPECIES_CATALOG.get(species_key, SPECIES_CATALOG["citrus_lemon"])
        in_subset = sp_meta["in_disease_subset"]
        low_conf = raw_conf < self.LOW_CONFIDENCE_THRESHOLD
        pred_species_pref = pred_label.split("___")[0].lower()
        pred_matches_species = PV_PREFIX_TO_SPECIES.get(pred_species_pref) == species_key

        chlorosis = vis["chlorosis_pct"]
        spotting = vis["spotting_pct"]
        healthy_green = vis["healthy_green_pct"]

        if in_subset and not low_conf and pred_matches_species:
            # High-confidence match within trained PlantVillage subset
            category = "Healthy" if "healthy" in pred_label.lower() else "Infected"
            if "bacterial" in pred_label.lower():
                category = "Bacterial_Disease"
            elif "virus" in pred_label.lower() or "viroid" in pred_label.lower():
                category = "Viral_Disease"
            elif any(f in pred_label.lower() for f in ["blight", "spot", "scab", "rust", "mildew", "mold", "rot", "esca", "scorch"]):
                category = "Fungal_Disease"

            disease_ar = _translate_disease_ar(pred_label)
            disease_en = pred_label.replace("___", " - ").replace("_", " ")
            return {
                "predicted_class": pred_label,
                "health_status_ar": disease_ar,
                "health_status_en": disease_en,
                "category": category,
                "confidence": round(raw_conf, 4),
                "confidence_pct": round(raw_conf * 100, 2),
                "low_confidence_guarded": False,
                "is_outside_disease_subset": False,
            }

        # Guarded Stage 2 Evaluation (Outside subset e.g. Lemon/Citrus, or low confidence < 45%)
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
        Runs Two-Stage Plant Leaf Identification with OOD/Non-Leaf Rejection:
          Stage 0 -> Foliage / Green-Channel & Spatial Coherence Non-Leaf Guard
          Stage 1 -> Leaf / Plant Species (نوع الورقة / النبات) + OOD Gate
          Stage 2 -> Hybrid CNN + Optional Qwen2-VL Verification + Calibrated Confidence Guard
          Stage 3 -> Farm Crop & Microclimate Cross-Check
        """
        if self.model is None:
            raise RuntimeError("Plant disease model is not initialized.")

        raw_img_bytes: Optional[bytes] = None
        if isinstance(image_input, Image.Image):
            img = image_input.convert("RGB")
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            raw_img_bytes = buf.getvalue()
        elif isinstance(image_input, (str, Path)):
            raw_img_bytes = Path(image_input).read_bytes()
            img = Image.open(io.BytesIO(raw_img_bytes)).convert("RGB")
        else:
            raw_img_bytes = bytes(image_input)
            img = Image.open(io.BytesIO(raw_img_bytes)).convert("RGB")

        # Visual morphology & symptom extraction (runs first for Non-Leaf OOD guard)
        vis = _extract_leaf_visual_features(img)
        is_non_leaf, non_leaf_reason = _is_non_leaf_image(vis)
        if is_non_leaf:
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
                    "model_name": f"PlantDiseaseNet ({self.backbone_name}) — {CNN_MODEL_PATH.name}",
                    "final_system_decision": "rejected_non_leaf",
                    "executed_at": datetime.now(timezone.utc).isoformat(),
                },
            }

        x = preprocess_image_tensor(img, self.img_size, self.mean, self.std, self.device)

        # Forward pass (timed for ML provenance audit)
        t_start = time.perf_counter()
        logits = self.model(x)
        probs = torch.softmax(logits, dim=1)[0]
        inference_latency_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        idx = int(torch.argmax(probs).item())
        raw_pred_label = self.class_names[idx]
        raw_conf = float(probs[idx].item())

        # Shannon entropy & top1-top2 margin calibration
        num_classes = max(2, len(probs))
        eps_probs = torch.clamp(probs, min=1e-8)
        norm_entropy = float(-(eps_probs * torch.log(eps_probs)).sum().item() / torch.log(torch.tensor(float(num_classes))).item())
        top2 = torch.topk(probs, k=min(2, num_classes)).values
        margin = float((top2[0] - top2[1]).item()) if len(top2) > 1 else float(top2[0].item())

        # Top 3 raw alternatives
        top_vals, top_indices = torch.topk(probs, k=min(3, len(probs)))
        top_k = [
            {
                "class": self.class_names[i],
                "confidence": round(float(v.item()), 4),
                "confidence_pct": round(float(v.item()) * 100, 2),
            }
            for i, v in zip(top_indices.tolist(), top_vals)
        ]

        # Stage 1: Species Identification + OOD Gate
        species_key, species_conf, ood_triggered = self._identify_species_stage1(
            probs, vis, leaf_species_hint=leaf_species_hint
        )
        sp_meta = SPECIES_CATALOG[species_key]

        # Hybrid Vision Verifier (Ollama qwen2-vl:7b with strict 6s timeout, standalone CNN fallback)
        ollama_res = _query_ollama_vision(
            raw_img_bytes, farm_context=farm_context, cnn_hint=raw_pred_label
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
                    "model_name": f"PlantDiseaseNet ({self.backbone_name}) + {OLLAMA_VISION_MODEL}",
                    "final_system_decision": "rejected_non_leaf",
                    "executed_at": datetime.now(timezone.utc).isoformat(),
                },
            }

        # Calibrated confidence & Shannon entropy guard for in-subset predictions
        if (
            sp_meta["in_disease_subset"]
            and raw_conf < self.CALIBRATED_CONFIDENCE_THRESHOLD
            and (norm_entropy > self.HIGH_ENTROPY_THRESHOLD or margin < 0.20)
        ):
            return {
                "status": "inconclusive",
                "rejected": True,
                "rejection_reason": "low_confidence_high_uncertainty",
                "message_ar": "تعذّر الجزم بالتشخيص بسبب انخفاض وضوح الصورة أو ارتفاع التشتت البصري. يرجى رفع صورة قريبة ومضاءة جيداً لورقة نبات واحدة.",
                "message_en": "Diagnosis is inconclusive due to low confidence (< 58%) and high uncertainty. Please upload a close-up, well-lit photo of a single plant leaf.",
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
                    "model_name": f"PlantDiseaseNet ({self.backbone_name}) — {CNN_MODEL_PATH.name}",
                    "final_system_decision": "inconclusive",
                    "executed_at": datetime.now(timezone.utc).isoformat(),
                },
            }

        # Suppress false Tomato/Peach top_k when OOD gate fires
        if ood_triggered and not sp_meta["in_disease_subset"]:
            top_k = [
                {
                    "class": f"{sp_meta['en']}___OOD_Evaluated",
                    "confidence": round(species_conf, 4),
                    "confidence_pct": round(species_conf * 100, 2),
                }
            ]

        # Stage 2: Guarded Disease & Health Evaluation
        stage2 = self._evaluate_health_stage2(species_key, raw_pred_label, raw_conf, vis)

        # Stage 3: Farm Crop & Microclimate Cross-Check
        farm_ctx_eval = _evaluate_farm_microclimate(
            species_key=species_key,
            raw_pred_label=raw_pred_label,
            stage2=stage2,
            vis=vis,
            farm_context=farm_context,
            ollama_res=ollama_res,
        )

        # Grad-CAM Visual Overlay
        gradcam_b64 = None
        if generate_heatmap:
            gradcam_b64 = self._generate_gradcam(x, img, idx)

        combined_ar = f"{sp_meta['ar']} — {stage2['health_status_ar']}"
        combined_en = f"{sp_meta['en']} — {stage2['health_status_en']}"

        # Build transparent Backend Intervention & Provenance Audit
        backend_interventions: List[Dict[str, Any]] = []
        if leaf_species_hint and leaf_species_hint in SPECIES_CATALOG:
            backend_interventions.append({
                "rule_id": "stage1_user_species_hint",
                "source_location": "disease_service.py:_identify_species_stage1",
                "threshold_or_condition": f"leaf_species_hint == '{leaf_species_hint}'",
                "what_changed_en": f"Stage 1 species locked to {sp_meta['en']} (96% confidence) instead of CNN class prefix.",
                "what_changed_ar": f"تم تثبيت نوع الورقة على ({sp_meta['ar']}) بناءً على اختيار المستخدم بدلاً من تصنيف الشبكة العصبية.",
                "reason_en": "Prevents cross-species misattribution when the farmer explicitly specifies the crop.",
                "reason_ar": "يمنع الخلط بين أنواع المحاصيل عندما يحدد المزارع نوع الورقة مسبقاً.",
            })
        elif ood_triggered:
            backend_interventions.append({
                "rule_id": "stage1_ood_morphology_gate",
                "source_location": "disease_service.py:_identify_species_stage1",
                "threshold_or_condition": f"fill_ratio={vis['fill_ratio']:.2f}, gloss={vis['gloss_ratio']:.3f}, ar={vis['aspect_ratio']:.2f}",
                "what_changed_en": f"OOD morphology gate suppressed false PlantVillage Tomato/Peach label and identified species as {sp_meta['en']}.",
                "what_changed_ar": f"بوابة التوزيع الخارجي (OOD) خفضت تصنيف البندورة/الدراق الخاطئ وحددت النوع كـ ({sp_meta['ar']}).",
                "reason_en": "PlantVillage CNN is trained on a narrow subset and can output high softmax confidence on Citrus/Olive leaves.",
                "reason_ar": "نموذج CNN مدرب على مجموعة محدودة وقد يعطي ثقة عالية خاطئة لأوراق الحمضيات أو الزيتون.",
            })

        if stage2["predicted_class"] != raw_pred_label:
            if stage2["is_outside_disease_subset"]:
                cond = f"in_disease_subset == False ({sp_meta['en']})"
            elif stage2["low_confidence_guarded"]:
                cond = f"raw_confidence ({raw_conf:.2f}) < LOW_CONFIDENCE_THRESHOLD ({self.LOW_CONFIDENCE_THRESHOLD})"
            else:
                cond = f"pred_species_mismatch (raw='{raw_pred_label}' vs stage1='{species_key}')"
            backend_interventions.append({
                "rule_id": "stage2_guarded_health_override",
                "source_location": "disease_service.py:_evaluate_health_stage2",
                "threshold_or_condition": cond,
                "what_changed_en": f"Final decision changed from raw CNN '{raw_pred_label}' ({round(raw_conf*100,1)}%) to '{stage2['predicted_class']}' ({stage2['confidence_pct']}%).",
                "what_changed_ar": f"تم تغيير القرار النهائي من مخرج CNN الخام ({raw_pred_label}) إلى ({stage2['health_status_ar']}) بالاعتماد على قياس الاصفرار ({vis['chlorosis_pct']}%) والتبقع ({vis['spotting_pct']}%).",
                "reason_en": "Protects farmers from false disease diagnoses and unnecessary fungicide sprays on out-of-subset or low-confidence leaves.",
                "reason_ar": "يحمي المزارع من تشخيصات مرضية خاطئة ورش مبيدات غير مبرر عند انخفاض الثقة أو خروج الورقة عن نطاق التدريب.",
            })

        ml_status = "VERIFIED ML INFERENCE" if not backend_interventions else "HYBRID (ML + BACKEND OVERRIDE)"
        ml_audit = {
            "pipeline": "leaf_disease_diagnosis",
            "ml_status": ml_status,
            "model_name": f"PlantDiseaseNet ({self.backbone_name}) — {CNN_MODEL_PATH.name}",
            "model_version": f"{self.model_version} (val_acc={round(float(self.val_acc)*100, 2)}%)" if self.val_acc else self.model_version,
            "inference_latency_ms": inference_latency_ms,
            "device": self.device,
            "raw_ml_prediction": {
                "raw_class": raw_pred_label,
                "confidence_score": round(raw_conf, 4),
            },
            "final_system_decision": stage2["predicted_class"],
            "backend_interventions": backend_interventions,
            "pure_ml_message": (
                "Pure ML Decision — No backend rule overrides applied / قرار نقي من نموذج الذكاء الاصطناعي دون أي تدخل برمجي من الباك-إند."
                if not backend_interventions else None
            ),
            "executed_at": datetime.now(timezone.utc).isoformat(),
        }

        return {
            "status": "success",
            "rejected": False,
            "leaf_species_key": species_key,
            "leaf_species_ar": sp_meta["ar"],
            "leaf_species_en": sp_meta["en"],
            "species_confidence": species_conf,
            "species_confidence_pct": round(species_conf * 100, 1),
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


# Global Singleton Instance
leaf_disease_service = PlantDiseaseService()
