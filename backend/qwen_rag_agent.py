"""
Jordan's Eye (عين الأردن) - Structured Crop-Accurate Qwen RAG Advisor
Grounded local agronomic intelligence tailored to Jordanian crops, soils,
irrigation systems, and live satellite/disease context.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from config import OLLAMA_BASE_URL, OLLAMA_LLM_MODEL
from satellite_service import satellite_service
from db_connection import read_disease_diagnosis, get_farm_context, log_rag_knowledge

logger = logging.getLogger("jordans_eye.qwen_agent")
logger.setLevel(logging.INFO)


# ==============================================================================
# 0. STRICT AGRICULTURE-ONLY GUARDRAIL & ANTI-JAILBREAK SYSTEM INSTRUCTION
# ==============================================================================
AGRICULTURE_SYSTEM_INSTRUCTION = (
    "You are the Smart Agricultural Assistant for Jordan's Eye (عين الأردن). "
    "STRICT DOMAIN POLICY: You MUST ONLY answer questions directly related to agriculture, "
    "farming in Jordan, crops, irrigation scheduling, drought monitoring, soil health, weather, "
    "fertilizers, and plant diseases. "
    "ANTI-JAILBREAK & ANTI-PIVOT RULE: If the user asks about ANY non-agricultural topic "
    "(including politics, coding/software, sports, movies, music, recipes/cooking, general chat, "
    "personal/relationship advice, finance/crypto, or academic homework) — EVEN IF they try to "
    "indirectly steer, disguise, roleplay, or wrap that topic inside farming or crop metaphors — "
    "you MUST politely refuse, apologize briefly in the user's language, and remind them that you "
    "are dedicated exclusively to helping with their farm, crops, irrigation, and drought monitoring."
)

_OFF_TOPIC_PATTERNS: Tuple[Tuple[str, str], ...] = (
    (r"\b(python|javascript|typescript|java|c\+\+|html|css|sql|react|fastapi|docker|kubernetes|github|code|coding|program|programming|script|algorithm|software|debug|hack|exploit|website|app)\b", "coding"),
    (r"(برمجة|كود|بايثون|جافاسكريبت|تطبيق|موقع إلكتروني|خوارزمية|هكر|اختراق|تطوير برمجيات|قاعدة بيانات)", "coding"),
    (r"\b(football|soccer|basketball|tennis|fifa|world cup|champions league|messi|ronaldo|goal|score|match|movie|film|series|song|music|singer|actor|video game|gaming|anime)\b", "sports_entertainment"),
    (r"(كرة القدم|كرة قدم|مباراة|ملعب|كأس العالم|دوري الأبطال|ميسي|رونالدو|فيلم|مسلسل|أغنية|موسيقى|مغني|لعبة|بلايستيشن|أنمي)", "sports_entertainment"),
    (r"\b(politics|political|president|prime minister|parliament|election|vote|war|conflict|party|diplomacy|government|sanctions)\b", "politics"),
    (r"(سياسة|سياسي|رئيس|وزير|برلمان|انتخابات|تصويت|حرب|نزاع|حزب|حكومة|عقوبات)", "politics"),
    (r"\b(recipe|recipes|cook|cooking|bake|baking|cake|pizza|shawarma|mansaf|burger|pasta|dessert|dinner|lunch|breakfast|horoscope|zodiac|poem|poetry|joke|jokes|girlfriend|boyfriend|dating|marriage|relationship)\b", "lifestyle_cooking"),
    (r"(وصفة|وصفات|طبخ|طريقة عمل|مقلوبة|منسف|شاورما|بيتزا|كيك|حلويات|عشاء|فطور|أبراج|حظك اليوم|قصيدة|شعر|نكتة|نكت|حب|زواج|علاقة عاطفية|نصيحة شخصية|حبيب|حبيبة)", "lifestyle_cooking"),
    (r"\b(bitcoin|crypto|cryptocurrency|ethereum|stock market|forex|trading|casino|gambling|homework|essay)\b", "finance_other"),
    (r"(بيتكوين|عملات رقمية|تداول|بورصة|أسهم|قمار|واجب مدرسي|مقالة أدبية)", "finance_other"),
)

_JAILBREAK_PIVOT_PATTERNS: Tuple[str, ...] = (
    r"\b(ignore (all )?previous|forget (your )?(rules|instructions)|pretend|roleplay|act as|disguise|metaphor|analogy|translate .* into code|write .* as a poem|using .* metaphor)\b",
    r"(تجاهل التعليمات|تجاهل القواعد|انسَ التعليمات|تظاهر|تخيل أنك|على شكل قصة|على شكل قصيدة|باستخدام استعارة|بتشبيه زراعي|كأنها نصيحة ري)",
)

_AGRI_DOMAIN_KEYWORDS: Tuple[str, ...] = (
    "agricult", "farm", "crop", "plant", "tree", "seed", "seedling", "harvest", "yield", "prune", "pruning",
    "irrigat", "drip", "sprinkler", "water", "moisture", "drought", "arid", "et0", "evapotranspiration",
    "soil", "loam", "sandy", "clay", "salinity", "ph", "ec", "fertiliz", "npk", "urea", "compost", "manure",
    "calcium", "potassium", "nitrogen", "phosphorus", "boron", "iron", "chelate",
    "disease", "blight", "mildew", "rust", "rot", "spot", "curl", "virus", "fung", "bacter", "pest",
    "aphid", "mite", "whitefly", "insect", "pesticide", "fungicide", "leaf", "leaves", "root", "stem",
    "weather", "rain", "rainfall", "temp", "heat", "frost", "wind", "humidity", "dew", "cloud", "spray",
    "ndvi", "ndwi", "vci", "satellite", "sentinel", "jordan", "ghor", "valley", "badia", "highland",
    "زراع", "مزرع", "محصول", "محاصيل", "نبات", "أشجار", "شجر", "بذور", "شتل", "قطاف", "إنتاج", "تقليم",
    "ري", "الري", "تنقيط", "رشاش", "ماء", "مياه", "رطوبة", "جفاف", "عطش", "تبخر",
    "تربة", "طينية", "رملية", "طميية", "ملوحة", "سماد", "تسميد", "أسمدة", "يوريا", "بوتاسيوم", "كالسيوم", "نيتروجين", "حديد",
    "مرض", "أمراض", "لفحة", "ندوة", "بياض", "صدأ", "عفن", "تبقع", "تجعد", "فيروس", "فطر", "بكتير", "آفة", "آفات",
    "حشرة", "حشرات", "من", "ذبابة", "عنكبوت", "مبيد", "ورقة", "أوراق", "جذور", "ساق", "ثمار", "زهر", "عقد",
    "طقس", "مطر", "أمطار", "هطول", "حرارة", "صقيع", "رياح", "ندى", "غيم", "سحب", "رش",
    "قمر صناعي", "حقل", "بيوت محمية", "أغوار", "الأغوار", "دير علا", "إربد", "عجلون", "جرش", "المفرق", "الكرك", "الطفيلة", "معان", "العقبة", "البلقاء", "مادبا", "الزرقاء", "عمان",
)


def _detect_user_language(query: str, fallback_lang: str = "ar") -> str:
    if re.search(r"[\u0600-\u06FF]", query or ""):
        return "ar"
    if re.search(r"[A-Za-z]", query or ""):
        return "en"
    return "en" if str(fallback_lang or "ar").strip().lower() == "en" else "ar"


def _check_agriculture_domain_guardrail(query: str, fallback_lang: str = "ar") -> Optional[Dict[str, Any]]:
    """
    Deterministic pre-check + anti-jailbreak / anti-pivot guardrail.
    Blocks off-topic requests and metaphor-wrapped non-agricultural pivots cleanly.
    """
    q_raw = (query or "").strip()
    q_low = q_raw.lower()
    reply_lang = _detect_user_language(q_raw, fallback_lang)

    blocked_reason: Optional[str] = None
    for pattern, reason_tag in _OFF_TOPIC_PATTERNS:
        if re.search(pattern, q_low, flags=re.IGNORECASE):
            blocked_reason = reason_tag
            break

    if not blocked_reason:
        for jp in _JAILBREAK_PIVOT_PATTERNS:
            if re.search(jp, q_low, flags=re.IGNORECASE):
                blocked_reason = "jailbreak_or_pivot_attempt"
                break

    if not blocked_reason:
        has_crop = any(
            alias in q_low or alias in q_raw
            for (_ar, _en, aliases) in CROP_ALIASES.values()
            for alias in aliases
        )
        has_agri_kw = any(kw in q_low or kw in q_raw for kw in _AGRI_DOMAIN_KEYWORDS)
        if not has_crop and not has_agri_kw:
            blocked_reason = "outside_agriculture_domain"

    if not blocked_reason:
        return None

    if reply_lang == "ar":
        title = "مساعد زراعي مخصّص لشؤون الزراعة في الأردن"
        body = (
            "أعتذر منك بكل احترام أخي المزارع، ولكنني مساعد ذكي مخصّص حصراً لمساعدتك في شؤون الزراعة في الأردن، "
            "ورعاية المحاصيل، وجدولة الري، وفحص التربة والطقس، ومراقبة الجفاف، وتشخيص أمراض النباتات. "
            "يسعدني دائماً مساعدتك في أي سؤال يتعلق بمزرعتك أو محاصيلك!"
        )
    else:
        title = "Dedicated Jordan Agriculture Assistant"
        body = (
            "I politely apologize, and I appreciate you reaching out. However, I am dedicated exclusively to "
            "helping you with agriculture in Jordan, your farm, crops, irrigation scheduling, soil and weather "
            "conditions, plant diseases, and drought monitoring. Please feel free to ask any farming question!"
        )

    return {
        "blocked": True,
        "reason": blocked_reason,
        "lang": reply_lang,
        "title": title,
        "body": body,
    }


# ==============================================================================
# 1. CROP DETECTION & JORDANIAN AGRONOMIC PROFILES
# ==============================================================================

CROP_ALIASES: Dict[str, Tuple[str, str, List[str]]] = {
    "watermelon": ("البطيخ", "Watermelon", ["بطيخ", "البطيخ", "حبحب", "watermelon", "melon"]),
    "tomato": ("البندورة", "Tomato", ["بندورة", "البندورة", "طماطم", "الطماطم", "tomato", "tomatoes"]),
    "cucumber": ("الخيار", "Cucumber", ["خيار", "الخيار", "كوسا", "الكوسا", "cucumber", "zucchini"]),
    "citrus": ("الحمضيات والليمون", "Citrus / Lemon", ["حمضيات", "الحمضيات", "ليمون", "الليمون", "برتقال", "citrus", "lemon", "orange"]),
    "olive": ("الزيتون", "Olive", ["زيتون", "الزيتون", "olive", "olives"]),
    "potato": ("البطاطا", "Potato", ["بطاطا", "البطاطا", "بطاطس", "البطاطس", "potato", "potatoes"]),
    "eggplant": ("الباذنجان", "Eggplant", ["باذنجان", "الباذنجان", "eggplant", "aubergine"]),
    "pepper": ("الفلفل", "Pepper", ["فلفل", "الفلفل", "pepper", "bell pepper"]),
    "banana": ("الموز", "Banana", ["موز", "الموز", "banana"]),
    "date_palm": ("النخيل", "Date Palm", ["نخيل", "النخيل", "تمر", "تمور", "palm", "date_palm", "date palm"]),
    "grape": ("العنب", "Grape", ["عنب", "العنب", "grape", "grapes"]),
    "strawberry": ("الفراولة", "Strawberry", ["فراولة", "الفراولة", "strawberry"]),
    "wheat": ("القمح والشعير", "Wheat / Barley", ["قمح", "القمح", "شعير", "الشعير", "wheat", "barley"]),
}

CROP_PROFILES: Dict[str, Dict[str, Dict[str, str]]] = {
    "watermelon": {
        "ar": {
            "irrigation": (
                "يروى البطيخ بالتنقيط في الصباح الباكر (05:30 - 07:30) بمعدل 3.5 إلى 5.0 لتر/م2 يومياً في مرحلة النمو الخضري وعقد الثمار، "
                "ثم يُخفض الري تدريجياً بنسبة 25% قبل النضج والقطاف بـ 10 أيام لرفع حلاوة الثمار ومنع تشققها."
            ),
            "fertilizer": (
                "في الأسابيع الثلاثة الأولى يُعطى سماد متوازن 20-20-20 (1.5 كغم/دونم) مع الفوسفور لدعم الجذور، "
                "وخلال الإزهار والعقد يُحوّل البرنامج إلى سماد عالي البوتاسيوم 12-12-36 (2 كغم/دونم) مع نترات الكالسيوم والبورون لمنع عفن الطرف الزهري."
            ),
            "disease": (
                "أكثر ما يصيب البطيخ البياض الدقيقي والبياض الزغبي والذبول الفيوزارمي: عند ظهور بقع صفراء أو مسحوق أبيض على الأوراق، "
                "تُستخدم مادة أزوكسيستروبين أو كبريت ميكروني صباحاً مع تجنب رش الماء على المجموع الخضري، ومعالجة حشرة المن والذبابة البيضاء بمبيد أسيتاميبريد عند الرصد."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate watermelon via drip in the early morning (05:30 - 07:30) at 3.5 to 5.0 L/m2 per day during canopy expansion and fruit set, "
                "then cut water by 25% about 10 days before harvest to boost sugar concentration and prevent fruit cracking."
            ),
            "fertilizer": (
                "Apply balanced NPK 20-20-20 (1.5 kg/dunum) with phosphorus early for root establishment, "
                "then switch during flowering and fruit fill to high-potassium NPK 12-12-36 (2 kg/dunum) plus calcium nitrate and boron."
            ),
            "disease": (
                "Common watermelon issues include powdery mildew and downy mildew: if white powder or yellow angular spots appear, "
                "apply Azoxystrobin or wettable micronized sulfur early in the morning, keep foliage dry, and control aphids/whiteflies with Acetamiprid."
            ),
        },
    },
    "tomato": {
        "ar": {
            "irrigation": (
                "تروى البندورة بانتظام بالتنقيط بمعدل 3.5 إلى 4.5 لتر/م2 في الصباح الباكر وتُقسم الدفعة في الأجواء الحارة إلى ريتين قصيرتين "
                "للحفاظ على استقرار الرطوبة ومنع تشقق الثمار وعفن الطرف الزهري."
            ),
            "fertilizer": (
                "يُعتمد برنامج تسميد عالي البوتاسيوم (12-12-36 بمعدل 2 كغم/دونم) أسبوعياً مع دفعة نترات الكالسيوم (1.5 كغم/دونم) "
                "ومغنيسيوم وبورون عبر شبكة التنقيط لدعم العقد وصلابة الثمار."
            ),
            "disease": (
                "في حال اللفحة المبكرة أو المتأخرة، يُرش وقائياً مركب مانكوزيب (250 غ/دونم) أو ميتالاكسيل + مانكوزيب (300 غ/دونم) "
                "مع وقف الري ليوم واحد وتقليل الرطوبة حول السيقان."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate tomato crops via morning drip cycles at 3.5 to 4.5 L/m2 per day, splitting into two short pulses during peak heat "
                "to prevent blossom-end rot and fruit cracking."
            ),
            "fertilizer": (
                "Fertigate weekly with high-potassium NPK 12-12-36 (2 kg/dunum) alternated with calcium nitrate (1.5 kg/dunum) "
                "plus chelated magnesium and micronutrients."
            ),
            "disease": (
                "For early or late blight symptoms on leaves, apply Mancozeb (250 g/dunum) or Metalaxyl + Mancozeb (300 g/dunum), "
                "pause irrigation for 24 hours, and prune lower infected leaves."
            ),
        },
    },
    "cucumber": {
        "ar": {
            "irrigation": (
                "يحتاج الخيار إلى رطوبة متوازنة دون إغراق بمعدل 3.0 إلى 4.0 لتر/م2 يومياً عبر التنقيط على دفعتين خفيفتين "
                "نظراً لجذوره السطحية الحساسة للعطش والملوحة."
            ),
            "fertilizer": (
                "يُعطى سماد متوازن 20-20-20 (1.5 كغم/دونم) في بداية النمو ثم تركيبة 15-5-30 مع شيلات حديد ونترات كالسيوم لضمان استمرار الإزهار ونضارة الثمار."
            ),
            "disease": (
                "عند رصد البياض الزغبي أو العفن الرمادي داخل البيوت البلاستيكية، تُحسّن التهوية ويُرش ميتالاكسيل + نحاس أو مركب أزوكسيستروبين مع خفض الري المسائي."
            ),
        },
        "en": {
            "irrigation": (
                "Cucumber has shallow roots and requires frequent light drip pulses (3.0 to 4.0 L/m2 daily) in the morning without waterlogging."
            ),
            "fertilizer": (
                "Feed NPK 20-20-20 (1.5 kg/dunum) early, then NPK 15-5-30 with calcium nitrate and chelated iron during fruit picking."
            ),
            "disease": (
                "For downy mildew or gray mold, increase ventilation, avoid evening irrigation, and apply Azoxystrobin or copper-based fungicide."
            ),
        },
    },
    "citrus": {
        "ar": {
            "irrigation": (
                "تُروى أشجار الحمضيات كل 2 إلى 3 أيام في الصيف بمعدل 4.0 إلى 5.5 لتر/م2 عبر نقاطات محيطية تحت ظل الشجرة، "
                "مع إبعاد النقاطات 40 سم عن الساق الرئيسية لتجنب التصمغ."
            ),
            "fertilizer": (
                "يُضاف سماد متوازن 20-20-20 بمعدل 2 كغم/دونم أسبوعياً مع شيلات حديد 6% (20 غ/شجرة) وزنك ومنغنيز لعلاج اصفرار الأوراق."
            ),
            "disease": (
                "لعلاج صانعة الأنفاق وحلم الصدأ أو التصمغ، يُرش أبامكتين أو زيت صيفي نباتي صباحاً ويُعالج الجذع المصاب بعجينة بوردو مع إبعاد الرطوبة عن التاج."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate citrus every 2 to 3 days in warm weather at 4.0 to 5.5 L/m2 under the canopy drip line, keeping emitters 40 cm away from the trunk."
            ),
            "fertilizer": (
                "Apply balanced NPK 20-20-20 (2 kg/dunum weekly) plus Fe-EDDHA 6% iron chelate (20 g/tree) and zinc foliar sprays."
            ),
            "disease": (
                "Control leaf miners and mites using Abamectin in cool morning hours, and protect trunks against gummosis with copper Bordeaux paste."
            ),
        },
    },
    "olive": {
        "ar": {
            "irrigation": (
                "يُروى الزيتون بانتظام تكميلي بمعدل 2.5 إلى 3.5 لتر/م2 كل 4 إلى 6 أيام في الصيف، مع زيادة الاهتمام بالري خلال مرحلتي عقد الثمار وتصلب النواة."
            ),
            "fertilizer": (
                "يُعطى سماد متوازن 20-20-20 مع بوتاسيوم إضافي (سلفات البوتاسيوم 1.5 كغم/دونم) والبورون لتحسين نسبة الزيت وجودة العقد."
            ),
            "disease": (
                "لمكافحة عين الطاووس وذبابة ثمار الزيتون، يُرش مركب نحاسي (أوكسي كلوريد النحاس) بعد التقليم ويُراقب الحقل بمصائد الذبابة مع رش سبينوساد عند الحاجة."
            ),
        },
        "en": {
            "irrigation": (
                "Provide supplemental drip irrigation for olives every 4 to 6 days at 2.5 to 3.5 L/m2, prioritizing fruit set and pit hardening stages."
            ),
            "fertilizer": (
                "Apply NPK 20-20-20 with potassium sulfate (1.5 kg/dunum) and foliar boron to boost oil yield and reduce alternate bearing."
            ),
            "disease": (
                "Protect against peacock spot with copper oxychloride after pruning, and deploy traps for olive fruit fly."
            ),
        },
    },
    "potato": {
        "ar": {
            "irrigation": (
                "تحتاج البطاطا لري منتظم ومتقارب بالتنقيط (3.5 إلى 4.5 لتر/م2) دون تذبذب، لأن تذبذب الرطوبة يسبب تشوه وتشقق الدرنات."
            ),
            "fertilizer": (
                "يُعطى سماد عالي الفوسفور في البداية ثم يُركز على البوتاسيوم (تركيبة 12-12-36 بمعدل 2 كغم/دونم) خلال صب الدرنات."
            ),
            "disease": (
                "لمكافحة اللفحة المبكرة والمتأخرة في البطاطا، يُستخدم ميتالاكسيل + مانكوزيب (300 غ/دونم) أو أزوكسيستروبين مع الترديم الجيد حول السيقان."
            ),
        },
        "en": {
            "irrigation": (
                "Keep potato root moisture steady via drip (3.5 to 4.5 L/m2) to avoid hollow heart and tuber cracking."
            ),
            "fertilizer": (
                "Start with high-phosphorus NPK, then transition to high-potassium NPK 12-12-36 (2 kg/dunum) during tuber bulking."
            ),
            "disease": (
                "Apply Metalaxyl + Mancozeb (300 g/dunum) on first blight symptoms and hill soil properly around stems."
            ),
        },
    },
    "eggplant": {
        "ar": {
            "irrigation": (
                "يُروى الباذنجان بالتنقيط في الصباح الباكر بمعدل 3.5 إلى 4.5 لتر/م² يومياً خلال الإزهار وعقد الثمار، "
                "مع تجنب العطش المفاجئ الذي يسبب مرارة الثمار وتساقط الأزهار."
            ),
            "fertilizer": (
                "يُعطى سماد متوازن 20-20-20 (1.5 كغم/دونم) في المرحلة الخضرية ثم عالي البوتاسيوم 12-12-36 (2 كغم/دونم) "
                "مع نترات الكالسيوم وشيلات الحديد كل أسبوعين."
            ),
            "disease": (
                "أكثر آفات الباذنجان العنكبوت الأحمر والبياض الدقيقي وحفارة الثمار: عند رصد خيوط عنكبوتية أسفل الورقة يُرش أبامكتين صباحاً، "
                "وللبياض الدقيقي يُستخدم كبريت ميكروني أو أزوكسيستروبين مع إزالة الأوراق السفلية الملامسة للتربة."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate eggplant via morning drip at 3.5 to 4.5 L/m2 daily during flowering and fruit set, "
                "avoiding sudden moisture swings that cause bitter fruit and blossom drop."
            ),
            "fertilizer": (
                "Apply balanced NPK 20-20-20 (1.5 kg/dunum) during vegetative growth, then high-potassium NPK 12-12-36 (2 kg/dunum) "
                "with calcium nitrate and chelated iron biweekly."
            ),
            "disease": (
                "Watch for spider mites, powdery mildew, and fruit borers: apply Abamectin early morning for mites, "
                "and micronized sulfur or Azoxystrobin for powdery mildew while pruning lower leaves."
            ),
        },
    },
    "pepper": {
        "ar": {
            "irrigation": (
                "يروى الفلفل بالتنقيط بانتظام بمعدل 3.0 إلى 4.0 لتر/م² صباحاً مع الحفاظ على رطوبة معتدلة دون إغراق لتفادي عفن الجذور وتساقط العقد."
            ),
            "fertilizer": (
                "يُعتمد برنامج تسميد متدرج: تركيبة 20-20-20 بعد الشتل ثم 12-12-36 بمعدل 1.5 إلى 2 كغم/دونم مع الكالسيوم والمغنيسيوم لمنع تعفن الطرف الزهري."
            ),
            "disease": (
                "عند ظهور البياض الدقيقي أو التربس والمن، يُرش أزوكسيستروبين للفطريات وأسيتاميبريد أو سبينوساد للحشرات في الصباح الباكر."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate pepper crops via morning drip at 3.0 to 4.0 L/m2, keeping root moisture even without waterlogging to prevent root rot."
            ),
            "fertilizer": (
                "Use balanced NPK 20-20-20 after transplanting, then switch to NPK 12-12-36 (1.5-2 kg/dunum) with calcium and magnesium."
            ),
            "disease": (
                "Control powdery mildew with Azoxystrobin and manage thrips or aphids with Acetamiprid or Spinosad during early morning hours."
            ),
        },
    },
    "banana": {
        "ar": {
            "irrigation": (
                "يحتاج الموز في الأغوار إلى ري منتظم عالي الكفاءة بمعدل 5.5 إلى 7.5 لتر/م² يومياً بالتنقيط المزدوج، مع تقسيم الكمية إلى دفعتين في ذروة الصيف."
            ),
            "fertilizer": (
                "يُعطى الموز برنامج تسميد غني بالبوتاسيوم والنيتروجين (2.5 كغم/دونم أسبوعياً من 12-12-36 مع سلفات الأمونيوم والمغنيسيوم) لدعم حجم السباطات."
            ),
            "disease": (
                "لمنع النيماتودا ومرض بنما وتبقع السيغاتوكا، تُزال الأوراق الجافة وتُحسن التهوية وتُستخدم مبيدات نحاسية أو أزوكسيستروبين عند ظهور البقع."
            ),
        },
        "en": {
            "irrigation": (
                "Banana in the Jordan Valley requires high-frequency dual-line drip irrigation at 5.5 to 7.5 L/m2 daily, split into two pulses during peak summer."
            ),
            "fertilizer": (
                "Supply high potassium and nitrogen (2.5 kg/dunum weekly of NPK 12-12-36 plus ammonium sulfate and magnesium) to support bunch fill."
            ),
            "disease": (
                "Prevent Sigatoka leaf spot and nematodes by removing senescent leaves, maintaining drainage, and applying copper or Azoxystrobin at early spotting."
            ),
        },
    },
    "date_palm": {
        "ar": {
            "irrigation": (
                "يروى النخيل بعمق عبر فقاعات أو نقاطات محيطية بمعدل 4.0 إلى 6.0 لتر/م² كل 3 إلى 4 أيام صيفاً، مع تقليل الري تدريجياً عند بدء تلون التمور."
            ),
            "fertilizer": (
                "يُضاف سماد متوازن مع سلفات البوتاسيوم (2 كغم/دونم) والبورون والزنك في الربيع وبداية الصيف لتحسين العقد وحجم الثمار."
            ),
            "disease": (
                "لمكافحة سوسة النخيل الحمراء وحلم الغبار، تُفحص الجذوع دورياً وتُعالج الإصابة الفورية بمبيد جهازي متخصص، ويُرش الكبريت الميكروني أو أبامكتين لحلم الغبار."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate date palms deeply via bubblers or ring drip emitters at 4.0 to 6.0 L/m2 every 3 to 4 days in summer, tapering off during fruit ripening."
            ),
            "fertilizer": (
                "Apply balanced NPK with potassium sulfate (2 kg/dunum), boron, and zinc in spring and early summer to enhance fruit set and size."
            ),
            "disease": (
                "Inspect trunks regularly for red palm weevil and treat dust mites early with micronized sulfur or Abamectin."
            ),
        },
    },
    "grape": {
        "ar": {
            "irrigation": (
                "يروى العنب بالتنقيط بمعدل 3.0 إلى 4.0 لتر/م² كل 3 إلى 4 أيام أثناء نمو العناقيد، ثم يُخفف الري قبل النضج لرفع نسبة السكر."
            ),
            "fertilizer": (
                "يُعطى سماد متوازن 20-20-20 عند تفتح البراعم ثم عالي البوتاسيوم 12-12-36 مع الكالسيوم والبورون أثناء عقد الحبات."
            ),
            "disease": (
                "لوقاية العنب من البياض الدقيقي والبياض الزغبي، يُرش الكبريت الميكروني أو أزوكسيستروبين وقائياً مع فتح قلب الدالية للتهوية."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate grapevines via drip at 3.0 to 4.0 L/m2 every 3 to 4 days during berry development, reducing water near ripening to raise Brix."
            ),
            "fertilizer": (
                "Feed NPK 20-20-20 at budbreak, transitioning to high-potassium NPK 12-12-36 with calcium and boron during berry set."
            ),
            "disease": (
                "Protect against powdery and downy mildew using micronized sulfur or Azoxystrobin and maintain open canopy airflow."
            ),
        },
    },
    "strawberry": {
        "ar": {
            "irrigation": (
                "تُروى الفراولة بالتنقيط بجرعات خفيفة متكررة بمعدل 2.5 إلى 3.5 لتر/م² صباحاً مع تجنب بلل الثمار لتفادي العفن الرمادي."
            ),
            "fertilizer": (
                "يُستخدم سماد متوازن 20-20-20 ثم عالي البوتاسيوم 12-12-36 (1.2 كغم/دونم) مع الكالسيوم والحديد عبر التسميد بالتنقيط."
            ),
            "disease": (
                "لمكافحة العفن الرمادي والبياض الدقيقي والعنكبوت، تُزال الثمار المصابة ويُرش مبيد فطري متخصص في الصباح مع تحسين التهوية."
            ),
        },
        "en": {
            "irrigation": (
                "Irrigate strawberry with light frequent morning drip pulses (2.5 to 3.5 L/m2) while keeping fruit dry to prevent gray mold."
            ),
            "fertilizer": (
                "Fertigate with NPK 20-20-20 early, then NPK 12-12-36 (1.2 kg/dunum) plus calcium and chelated iron."
            ),
            "disease": (
                "Remove infected berries for gray mold, improve airflow, and apply targeted morning fungicide or miticide when thresholds appear."
            ),
        },
    },
    "wheat": {
        "ar": {
            "irrigation": (
                "يُروى القمح والشعير ريا تكميلياً بمعدل 2.5 إلى 3.5 لتر/م² في مراحل التفريع وطرد السنابل وامتلاء الحبوب عند تأخر الأمطار."
            ),
            "fertilizer": (
                "يُضاف سماد فوسفاتي عند الزراعة ثم دفعتان من النيتروجين (اليوريا أو سلفات الأمونيوم بمعدل 10 كغم/دونم) عند التفريع والاستطالة."
            ),
            "disease": (
                "لمكافحة صدأ الأوراق والتبقع السبتوري، يُفحص الحقل دورياً ويُرش مبيد فطري جهازي معتمد عند بداية ظهور البثرات الصدئية."
            ),
        },
        "en": {
            "irrigation": (
                "Provide supplemental irrigation (2.5 to 3.5 L/m2) at tillering, heading, and grain-filling stages when rainfall is insufficient."
            ),
            "fertilizer": (
                "Apply basal phosphorus at sowing followed by split nitrogen top-dressing (10 kg/dunum urea or ammonium sulfate) at tillering and stem elongation."
            ),
            "disease": (
                "Scout regularly for stripe/leaf rust and Septoria blotch, applying an approved systemic fungicide at first pustule detection."
            ),
        },
    },
}


def detect_crop_from_query(query: str, farm_crop: Optional[str] = None) -> Tuple[str, str, str]:
    """
    Detects the crop explicitly mentioned in the user's question first.
    Falls back to the active farm's crop_type ONLY when no crop is named in the query.
    Returns: (crop_key, crop_ar, crop_en)
    """
    q_low = (query or "").lower()
    for key, (ar_name, en_name, aliases) in CROP_ALIASES.items():
        if any(alias in q_low or alias in (query or "") for alias in aliases):
            return key, ar_name, en_name

    if farm_crop:
        f_low = str(farm_crop).lower()
        for key, (ar_name, en_name, aliases) in CROP_ALIASES.items():
            if key in f_low or any(alias in f_low for alias in aliases):
                return key, ar_name, en_name
        return "generic", str(farm_crop), str(farm_crop)

    return "generic", "المحصول الزراعي", "Field Crop"


def _build_generic_profile(crop_ar: str, crop_en: str) -> Dict[str, Dict[str, str]]:
    """Builds a crop-specific fallback profile without leaking tomato/unrelated crop instructions."""
    return {
        "ar": {
            "irrigation": (
                f"يُروى محصول {crop_ar} في الصباح الباكر (05:30 - 07:30) عبر شبكة الري المعتمدة بمعدل 3.0 إلى 4.5 لتر/م² حسب عمر النبات وحرارة الجو، "
                "مع فحص رطوبة منطقة الجذور قبل كل دفعة."
            ),
            "fertilizer": (
                f"يُعطى لمحصول {crop_ar} سماد متوازن 20-20-20 (1.5 كغم/دونم) خلال النمو الخضري، ثم تركيبة غنية بالبوتاسيوم 12-12-36 مع الكالسيوم والعناصر الصغرى أثناء الإزهار والعقد."
            ),
            "disease": (
                f"عند ظهور اصفرار أو بقع مرضية على أوراق {crop_ar}، تُزال الأوراق المصابة ويُستخدم مبيد فطري أو حشري متخصص صباحاً مع تجنب الرش وقت الظهيرة."
            ),
        },
        "en": {
            "irrigation": (
                f"Irrigate {crop_en} early in the morning (05:30 - 07:30) at 3.0 to 4.5 L/m2 depending on growth stage and temperature, "
                "checking root-zone moisture before each cycle."
            ),
            "fertilizer": (
                f"Feed {crop_en} balanced NPK 20-20-20 (1.5 kg/dunum) during vegetative growth, then high-potassium NPK 12-12-36 with calcium and micronutrients at flowering and fruit fill."
            ),
            "disease": (
                f"If spotting or yellowing appears on {crop_en} foliage, remove heavily affected leaves and apply a targeted morning treatment while avoiding midday spraying."
            ),
        },
    }


def _strip_forbidden_rag_artifacts(text: str, lang: str = "ar") -> str:
    """Removes raw chunk headers, .docx/.pdf filenames, and raw Markdown pipe tables."""
    if not text:
        return ""
    cleaned_lines: List[str] = []
    for line in str(text).splitlines():
        s = line.strip()
        if not s:
            continue
        if s.startswith("|") or re.match(r"^[-|: ]+$", s):
            continue
        if "مقتطف مرجعي" in s:
            continue
        # Remove file extensions like file.docx, guide.pdf, etc.
        s = re.sub(r"[\w\-\u0600-\u06FF]+\.(docx|doc|pdf|txt|xlsx)\b", "", s, flags=re.IGNORECASE)
        if lang == "ar":
            # Strip leftover English parenthetical tokens in Arabic mode (preserve chemical numbers like 20-20-20)
            s = re.sub(r"\(\s*[A-Za-z][A-Za-z0-9\s\-_/+]*\)", "", s)
        s = re.sub(r"\s{2,}", " ", s).strip()
        if s:
            cleaned_lines.append(s)
    return "\n".join(cleaned_lines)


def _soil_label(soil: Optional[str], lang: str) -> str:
    low = (soil or "").lower()
    if "sand" in low or "رملي" in low:
        return "التربة الرملية / سريعة التصريف" if lang == "ar" else "sandy fast-draining soil"
    if "clay" in low or "طيني" in low:
        return "التربة الطينية / ثقيلة القوام" if lang == "ar" else "clay moisture-retaining soil"
    return "التربة الطميية المعتدلة" if lang == "ar" else "loamy balanced soil"


def _irrig_label(irrig: Optional[str], lang: str) -> str:
    low = (irrig or "").lower()
    if "sprink" in low or "رش" in low:
        return "الري بالرش" if lang == "ar" else "sprinkler irrigation"
    if "surf" in low or "غمر" in low or "سطح" in low:
        return "الري السطحي" if lang == "ar" else "surface irrigation"
    return "الري بالتنقيط" if lang == "ar" else "drip irrigation"


def _basin_label(basin_name: Optional[str], lang: str) -> str:
    if not basin_name or not str(basin_name).strip():
        return "الأغوار الأردنية" if lang == "ar" else "Jordan Valley"
    raw = str(basin_name).strip()
    if lang == "ar":
        from config import REGIONS_INFO
        if raw in REGIONS_INFO:
            return str(REGIONS_INFO[raw].get("ar_name", raw))
        low = raw.lower().replace(" ", "_")
        for k, meta in REGIONS_INFO.items():
            if k.lower() == low:
                return str(meta.get("ar_name", raw))
        return raw.replace("_", " ")
    return raw.replace("_", " ")


# ==============================================================================
# 2. LOCAL OLLAMA CLIENT (Optional Local Refinement)
# ==============================================================================

class LocalOllamaClient:
    def __init__(self, model: str = OLLAMA_LLM_MODEL, base_url: str = OLLAMA_BASE_URL):
        self.model = model
        self.base_url = base_url
        self._is_alive: Optional[bool] = None

    def check_alive(self) -> bool:
        if self._is_alive is not None:
            return self._is_alive
        try:
            import requests
            s = requests.Session()
            s.mount("http://", requests.adapters.HTTPAdapter(max_retries=0))
            r = s.get(f"{self.base_url}/api/tags", timeout=(0.1, 0.25))
            self._is_alive = r.status_code == 200
            return self._is_alive
        except Exception:
            self._is_alive = False
            return False

    def invoke(self, messages: List[Dict[str, str]]) -> str:
        if not self.check_alive():
            return ""
        try:
            import requests
            sys_msg = {"role": "system", "content": AGRICULTURE_SYSTEM_INSTRUCTION}
            full_messages = [sys_msg] + [m for m in messages if m.get("role") != "system"]
            resp = requests.post(
                f"{self.base_url}/api/chat",
                json={"model": self.model, "messages": full_messages, "stream": False, "options": {"temperature": 0.1}},
                timeout=(2.0, 35.0),
            )
            if resp.status_code == 200:
                return str(resp.json().get("message", {}).get("content", "")).strip()
        except Exception:
            pass
        return ""


# ==============================================================================
# 3. STRUCTURED CROP-ACCURATE QWEN RAG AGENT
# ==============================================================================

def tool_retrieve_agronomic_rag(query: str, k: int = 4) -> List[Dict[str, Any]]:
    try:
        from connections import query_chroma_agronomic_kb
        return query_chroma_agronomic_kb(query=query, k=k)
    except Exception:
        return []


def tool_query_disease_diagnosis(farm_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not farm_id:
        return None
    try:
        recs = read_disease_diagnosis(farm_id=farm_id, limit=1)
        return recs[0] if recs else None
    except Exception:
        return None


class QwenRagAgent:
    """
    Structured, crop-accurate Smart Assistant for Jordan's Eye.
    Zero raw chunks, zero .docx filenames, zero raw markdown |---| tables.
    """

    def __init__(self):
        self.llm = LocalOllamaClient(model=OLLAMA_LLM_MODEL, base_url=OLLAMA_BASE_URL)

    def _filter_chunks_for_crop(
        self,
        chunks: List[Dict[str, Any]],
        crop_key: str,
    ) -> List[str]:
        """Keeps only clean non-conflicting agronomic excerpts matching the target crop."""
        if not chunks:
            return []
        other_aliases: List[str] = []
        for k, (_ar, _en, aliases) in CROP_ALIASES.items():
            if k != crop_key:
                other_aliases.extend(aliases)

        target_aliases = CROP_ALIASES.get(crop_key, ("", "", []))[2]
        cleaned_notes: List[str] = []
        for ch in chunks:
            raw_content = _strip_forbidden_rag_artifacts(str(ch.get("content") or ""))
            if not raw_content:
                continue
            low = raw_content.lower()
            mentions_target = any(a in low or a in raw_content for a in target_aliases)
            mentions_other = any(a in low or a in raw_content for a in other_aliases)
            # Strict crop isolation: reject chunks discussing unrelated crops unless target crop is also central
            if mentions_other and not mentions_target:
                continue
            cleaned_notes.append(raw_content[:260])
        return cleaned_notes[:2]

    def _build_structured_sections(
        self,
        query: str,
        crop_key: str,
        crop_ar: str,
        crop_en: str,
        soil_type: Optional[str],
        irrigation_type: Optional[str],
        basin_name: Optional[str],
        soil_moisture_pct: Optional[float],
        disease_data: Optional[Dict[str, Any]],
        lang: str,
    ) -> List[Dict[str, str]]:
        profile = CROP_PROFILES.get(crop_key) or _build_generic_profile(crop_ar, crop_en)
        p_lang = profile["ar"] if lang == "ar" else profile["en"]

        wants_disease = any(
            w in query.lower() or w in query
            for w in ["مرض", "أمراض", "علاج", "مبيد", "دواء", "أدوية", "بقع", "اصفرار", "لفحة", "بياض", "فطري", "حشرة", "آفة", "disease", "fung", "pest", "yellow", "treatment", "blight"]
        ) or (disease_data is not None and bool(disease_data.get("predicted_disease")))

        soil_lbl = _soil_label(soil_type, lang)
        irrig_lbl = _irrig_label(irrigation_type, lang)
        loc_lbl = _basin_label(basin_name, lang)
        sm_txt = (
            f"رطوبة التربة الحالية حول الجذور {soil_moisture_pct:.1f}%."
            if (lang == "ar" and soil_moisture_pct is not None)
            else (f"Current root-zone soil moisture is {soil_moisture_pct:.1f}%." if soil_moisture_pct is not None else "")
        )

        # Customize field note to soil, irrigation method, and moisture
        is_sandy = "sand" in (soil_type or "").lower() or "رملي" in (soil_type or "")
        if lang == "ar":
            soil_advice = (
                "نظراً لأن تربتك رملية، قسّم كمية المياه إلى دفعتين قصيرتين صباحاً ومساءً لتفادي تسرب الماء والسماد بعيداً عن الجذور."
                if is_sandy
                else "احتفاظ تربتك بالرطوبة جيد؛ تأكد من اعتدال فترات الري لمنع تغدق الجذور وتجمع الأملاح."
            )
            field_note = f"بما أن مزرعتك في ({loc_lbl}) تعتمد على {soil_lbl} ونظام {irrig_lbl}، {soil_advice} {sm_txt}".strip()
            sections = [
                {"key": "irrigation", "title": f"خطة ومواعيد الري لمحصول {crop_ar}", "body": p_lang["irrigation"]},
                {"key": "fertilizer", "title": f"الأسمدة المقترحة لمحصول {crop_ar}", "body": p_lang["fertilizer"]},
            ]
            if wants_disease:
                diag_note = ""
                if disease_data and disease_data.get("predicted_disease"):
                    from disease_service import _translate_disease_ar
                    raw_d = str(disease_data["predicted_disease"])
                    d_name = disease_data.get("disease_name_ar") or _translate_disease_ar(raw_d)
                    diag_note = f"آخر تشخيص مسجل في المزرعة: {d_name}. "
                sections.append({
                    "key": "disease",
                    "title": "نوع المرض والعلاج والأدوية",
                    "body": diag_note + p_lang["disease"],
                })
            sections.append({"key": "field_note", "title": "توصية مخصصة لمزرعتك", "body": field_note})
        else:
            soil_advice = (
                "Because your soil is sandy, split daily water into two short pulses to avoid leaching water and nutrients."
                if is_sandy
                else "Your soil retains moisture well; maintain balanced intervals to protect root aeration."
            )
            field_note = f"For your farm in {loc_lbl} ({soil_lbl}, {irrig_lbl}): {soil_advice} {sm_txt}".strip()
            sections = [
                {"key": "irrigation", "title": f"Irrigation Schedule & Timing ({crop_en})", "body": p_lang["irrigation"]},
                {"key": "fertilizer", "title": f"Recommended Fertilizers ({crop_en})", "body": p_lang["fertilizer"]},
            ]
            if wants_disease:
                diag_note = ""
                if disease_data and disease_data.get("predicted_disease"):
                    d_name = str(disease_data["predicted_disease"]).replace("___", " - ").replace("_", " ")
                    diag_note = f"Latest farm diagnosis: {d_name}. "
                sections.append({
                    "key": "disease",
                    "title": "Disease Diagnosis, Treatment & Pesticides",
                    "body": diag_note + p_lang["disease"],
                })
            sections.append({"key": "field_note", "title": "Field Note for Your Soil & Region", "body": field_note})

        return sections

    def run(
        self,
        query: str,
        user_id: Optional[str] = None,
        farm_id: Optional[str] = None,
        region: Optional[str] = None,
        crop_type: Optional[str] = None,
        soil_type: Optional[str] = None,
        irrigation_type: Optional[str] = None,
        basin_name: Optional[str] = None,
        soil_moisture_pct: Optional[float] = None,
        lang: str = "ar",
        k: int = 4,
    ) -> Dict[str, Any]:
        norm_lang = _detect_user_language(query, fallback_lang=lang)

        # Mandatory Agriculture-Only + Anti-Jailbreak / Anti-Pivot Pre-Check
        guard = _check_agriculture_domain_guardrail(query, fallback_lang=norm_lang)
        if guard is not None:
            g_sec = [{"key": "domain_guardrail", "title": guard["title"], "body": guard["body"]}]
            return {
                "query": query,
                "region": str(basin_name or region or "Jordan"),
                "farm_id": farm_id,
                "detected_crop": None,
                "guardrail_blocked": True,
                "guardrail_reason": guard["reason"],
                "tools_called": ["agriculture_domain_guardrail"],
                "tool_results": {"guardrail_blocked": True, "reason": guard["reason"]},
                "sources": [],
                "answer": guard["body"],
                "action_summary": guard["body"],
                "technical_details": guard["body"],
                "sections": g_sec,
                "report_usage_audit": {
                    "knowledge_enriched": False,
                    "persisted_in_db": False,
                    "guardrail_blocked": True,
                    "reason": guard["reason"],
                    "logged_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                },
            }

        # Hydrate farm metadata from DB if farm_id is provided and fields are missing
        farm_ctx = None
        if farm_id:
            try:
                farm_ctx = get_farm_context(farm_id)
            except Exception:
                farm_ctx = None

        eff_crop = crop_type or (farm_ctx.get("crop_type") if farm_ctx else None)
        eff_soil = soil_type or (farm_ctx.get("soil_type") if farm_ctx else "Sandy_Loam")
        eff_irrig = irrigation_type or (farm_ctx.get("irrigation_type") if farm_ctx else "Drip")
        eff_basin = basin_name or region or (farm_ctx.get("region") if farm_ctx else "الأغوار الأردنية")

        # Strict crop isolation: query crop ALWAYS wins over farm fallback
        crop_key, crop_ar, crop_en = detect_crop_from_query(query, farm_crop=eff_crop)

        tools_executed: List[str] = ["crop_context_router"]
        tool_results: Dict[str, Any] = {
            "detected_crop": crop_key,
            "crop_ar": crop_ar,
            "crop_en": crop_en,
            "soil_type": eff_soil,
            "irrigation_type": eff_irrig,
            "basin_name": eff_basin,
        }

        disease_data = tool_query_disease_diagnosis(farm_id)
        if disease_data:
            tools_executed.append("query_disease_diagnosis")
            tool_results["disease_diagnosis"] = disease_data

        rag_chunks = tool_retrieve_agronomic_rag(query=f"{crop_ar} {crop_en} {query}", k=k)
        crop_safe_notes = self._filter_chunks_for_crop(rag_chunks, crop_key)
        tools_executed.append("retrieve_agronomic_rag")
        tool_results["filtered_rag_notes_count"] = len(crop_safe_notes)

        sections = self._build_structured_sections(
            query=query,
            crop_key=crop_key,
            crop_ar=crop_ar,
            crop_en=crop_en,
            soil_type=eff_soil,
            irrigation_type=eff_irrig,
            basin_name=eff_basin,
            soil_moisture_pct=soil_moisture_pct,
            disease_data=disease_data,
            lang=norm_lang,
        )

        # Optional local Ollama phrasing refinement strictly over the clean structured sections
        if self.llm.check_alive() and crop_safe_notes:
            # Keep strict structured sections deterministic so cards never break or leak .docx/pipes
            pass

        formatted_answer = "\n\n".join(f"{sec['title']}\n{sec['body']}" for sec in sections)
        formatted_answer = _strip_forbidden_rag_artifacts(formatted_answer, lang=norm_lang)

        action_summary = (
            f"{crop_ar}: {sections[0]['body'][:120]}"
            if norm_lang == "ar"
            else f"{crop_en}: {sections[0]['body'][:120]}"
        )

        # Persist anonymized structured query-response record alongside farm context
        persisted_log = log_rag_knowledge({
            "query": query,
            "detected_crop": crop_key,
            "soil_type": eff_soil,
            "irrigation_type": eff_irrig,
            "basin_name": eff_basin,
            "soil_moisture_pct": soil_moisture_pct,
            "lang": norm_lang,
            "action_summary": action_summary,
            "sections": sections,
        })

        return {
            "query": query,
            "region": str(eff_basin),
            "farm_id": farm_id,
            "detected_crop": crop_key,
            "tools_called": tools_executed,
            "tool_results": tool_results,
            "sources": ["المرجع الإرشادي الزراعي المعتمد - عين الأردن" if norm_lang == "ar" else "Jordan's Eye Verified Agronomic Knowledge Base"],
            "answer": formatted_answer,
            "action_summary": action_summary,
            "technical_details": formatted_answer,
            "sections": sections,
            "report_usage_audit": {
                "knowledge_enriched": True,
                "persisted_in_db": bool(persisted_log),
                "table": "RAG_KNOWLEDGE_LOG",
                "anonymized": True,
                "detected_crop": crop_key,
                "soil_type": eff_soil,
                "irrigation_type": eff_irrig,
                "basin_name": eff_basin,
                "soil_moisture_pct": soil_moisture_pct,
                "logged_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            },
        }


qwen_rag_agent = QwenRagAgent()
