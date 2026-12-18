# الدليل المرجعي الشامل لمعمارية نظام RAG في مشروع «عين الأردن» (Jordan's Eye)

> **الغرض من هذا المستند:** مرجع تقني واضح ودقيق باللغة العربية (مع المصطلحات الإنجليزية الدقيقة بين قوسين) لفهم وشرح معمارية **الاسترجاع المعزز بالمعرفة (Retrieval-Augmented Generation - RAG)** والذكاء الاصطناعي متعدد الأنماط (**Multimodal AI**) في مشروع **عين الأردن (Jordan's Eye)** أثناء المناقشة أو التقييم الهندسي.
> **نطاق التدقيق:** تم إعداد هذا الدليل بعد الفحص الفعلي المباشر لجميع ملفات المستودع (`backend/`، `models/`، `docs/`، `backend/sql/`، `backend/chroma_db/`، وملف `.env`).

---

## القسم الأول: الجرد الدقيق للمكدس التقني (Exact Tech Stack Inventory)

### 1. نماذج الذكاء الاصطناعي والتضمين (AI, Vision & Embedding Models)

| المكون | الاسم الدقيق في المشروع | متغير البيئة / المصدر | الوظيفة الفعلية في النظام |
| :--- | :--- | :--- | :--- |
| **نموذج اللغة التوليدي (LLM)** | `qwen2.5:7b` | `OLLAMA_LLM_MODEL` في `.env` و`backend/config.py` | التوليد اللغوي، صياغة الإجابات العربية الفصحى، وتوجيه/دمج السياق عبر خادم `Ollama` المحلي (`http://localhost:11434`). |
| **نموذج الرؤية متعدد الأنماط (Vision-Language Model)** | `qwen2-vl:7b` | `OLLAMA_VISION_MODEL` في `.env` و`backend/config.py` (و`OLLAMA_VL_MODEL` في `backend/rag_ingestion.py`) | تحليل الصور الزراعية والإنفوجرافيك ومخططات الحلول وتحويلها إلى نصوص منظمة، بالإضافة إلى التحقق البصري المساعد في `backend/disease_service.py` (`_query_ollama_vision`). |
| **نموذج التضمين النصي (Embedding Model)** | `BAAI/bge-m3` | `EMBEDDING_MODEL_NAME` في `.env` و`backend/config.py` | تحويل النصوص العربية والإنجليزية إلى متجهات كثيفة (**Dense Vectors**) بأبعاد `1024` عبر مكتبة `sentence-transformers` مع تطبيع الطول (`normalize_embeddings=True`)، ووجود آلية احتياطية حتمية (**Deterministic Semantic Hashing Fallback**) عند عدم توفر الإنترنت. |
| **نموذج الرؤية لتشخيص أمراض الأوراق (CNN Vision)** | `PlantDiseaseNet` (`MobileNetV3-Large`) | `models/plant_disease_model.pt` و`backend/disease_service.py` | تصنيف أمراض النباتات (`38` فئة من `PlantVillage`) مع توليد خرائط التفسير الحرارية (**Grad-CAM**) عبر `PyTorch` و`torchvision`. |
| **نماذج التنبؤ الفضائي بالجفاف (Satellite ML Ensemble)** | `BlendForecaster` (`M1` + `M2`) و`FusionEnsemble` (`M3`: `CatBoost` + `LightGBM` + `ExtraTrees` + `OrdinalRegressor`) | `models/drought_artifacts.joblib` و`backend/satellite_service.py` | التنبؤ بمتغيرات الجفاف السبعة على مستوى البكسل (`10m × 10m`) وتصنيف الجفاف إلى `5` فئات قياسية بناءً على `188` ميزة زمنية وطيفية. |

### 2. حالة النماذج السابقة أو القديمة (Legacy Llama / SQLite Audit)
عند فحص كامل ملفات المستودع (`.env`، `backend/`، `docs/`، `notebooks/`، `tests/`):
- **نماذج `Llama` السابقة:** لا توجد أي سكربتات أو إعدادات حالية لنماذج `Llama` متبقية في المستودع الحالي (كما لا يوجد سجل `git` في المجلد الحالي لتتبع التعديلات الأقدم)، وقد تم توحيد جميع إعدادات التوليد والرؤية حالياً على **`qwen2.5:7b`** و**`qwen2-vl:7b`** عبر `Ollama`.
- **قاعدة البيانات القديمة (`SQLite`):** يوجد ملف قديم في `backend/jordans_eye.db` (حجمه `61,440` بايت، ومذكور في `backend/README.md` القديم)، بينما يعتمد الخادم الفعلي الآن بالكامل على **PostgreSQL** (`jordans_eye_db`).
- **ملاحظة تدقيقية مهمة في كود الوكيل الحالي (`backend/qwen_rag_agent.py`):** رغم أن مستند `docs/AI_MODELS_ARCHITECTURE.md` يصف بنية ثنائية المراحل (`_stage1_route` + `_stage2_synthesize`)، فإن الكود الفعلي في `backend/qwen_rag_agent.py` قبل إعادة الهيكلة كان يعتمد جزئياً على قوالب ثابتة (`CROP_PROFILES`) مع تعطيل استدعاء `Ollama` (`pass` داخل `if self.llm.check_alive()`)، وكان يفتقر إلى فصل صارم بين **المعرفة الوثائقية/البصرية** و**البيانات المكانية الرقمية**.

### 3. المكتبات وقواعد البيانات المستخدمة (Libraries, Vector Store & PostgreSQL)

- **إطار الويب والواجهات البرمجية (Web & API):** `FastAPI` (`>=0.115.0`)، `Uvicorn`، `Pydantic` (`>=2.8.0`).
- **تنسيق النماذج المحلية (Local LLM Orchestration):** `requests` / `httpx` للاتصال المباشر بـ `Ollama REST API`، مع توفر حزم `langchain`، `langchain-core`، `langchain-community`، `langchain-ollama`، `ollama` في `backend/requirements.txt`.
- **قاعدة بيانات المتجهات (Vector Store):** **`ChromaDB`** (`chromadb>=0.5.5` عبر `PersistentClient`) مخزنة محلياً في `backend/chroma_db/`.
  - تحتوي القاعدة قبل إعادة الهيكلة على مجموعة واحدة باسم `jordans_eye_agronomic_kb` تضم `7` مقاطع مفهرسة (**Chunks**) مستخرجة من الملفات الموجودة في `backend/rag_documents/`:
    1. `fao56_irrigation_guidelines_english.docx` (`3` مقاطع)
    2. `jordan_valley_tomato_protocols.docx` (`3` مقاطع)
    3. `sample_tomato_early_blight_symptoms.png` (`1` مقطع بصري)
- **معالجة الوثائق والصور (Document & Image Parsing):**
  - `PyMuPDF` (`fitz`) لقراءة ملفات `PDF` واستخراج الجداول.
  - `python-docx` لقراءة ملفات `DOCX` وتحويل جداولها إلى جداول `Markdown`.
  - `Pillow` (`PIL`) لمعالجة الصور.
- **المعالجة الجيومكانية (Geospatial Utilities):** `backend/geometry_utils.py` لإسقاط الإحداثيات المترية (`EPSG:32636` / UTM Zone 36N)، التحقق من حدود الأردن (`validate_jordan_coordinates`)، منع تداخل المضلعات (`check_polygon_overlap`)، وتوليد شبكات `10m × 10m` (`generate_metric_10m_grid`).
- **قاعدة البيانات العلائقية (`PostgreSQL` عبر `SQLAlchemy`):** قاعدة `jordans_eye_db` المكونة من **7 جداول أساسية** في `backend/sql/01_schema_tables.sql` بالإضافة إلى **جدولين تشغيليين** في `backend/db_connection.py`:
  1. `SYSTEM_USER`: حسابات المستخدمين والأدوار (`farmer`, `agronomist`, `researcher`, `admin`).
  2. `FARM_HISTORY`: بيانات المزارع، الإحداثيات (`center_lat`, `center_lon`)، المساحة بالدونم (`area_dunums`)، حدود المضلع (`boundary_geojson`)، نوع المحصول، التربة، ونظام الري.
  3. `PIXEL_LIVE`: قراءات الأقمار الصناعية كل 5 أيام بدقة 10م (`vci`, `ndvi`, `ndwi`, `soil_moisture`, `lst`, `temperature`, `anomalies`, `drought_risk_class`, `et0_fao`).
  4. `DISEASE_DIAGNOSIS`: سجلات تشخيص أمراض الأوراق (`predicted_disease`, `confidence`, `diagnostic_category`, `rag_treatment_summary`).
  5. `REGIONAL_DROUGHT_STUDY`: الدراسات الإقليمية للأحواض ومؤشرات شدة الجفاف ومياه التعويض.
  6. `AGRONOMIST_ASSIGNMENT`: مهام وتكليفات المهندسين الزراعيين الميدانية.
  7. `COMMUNITY_EXP`: تجارب المزارعين الموثقة بالأقمار الصناعية (`ndvi_before`, `ndvi_after_15d`, `recovery_percentage`, `satellite_verified`).
  8. `MONITORING_SCHEDULE` *(جدول مساعد)*: جداول الرصد الفضائي الآلي للمناطق والمضلعات.
  9. `RAG_KNOWLEDGE_LOG` *(جدول مساعد)*: سجل مجهول الهوية لاستعلامات وملخصات المساعد الذكي.

---

## القسم الثاني: شرح خط سير العمل خطوة بخطوة (Step-by-Step Pipeline Walkthrough)

يعمل نظام `RAG` في المشروع عبر مرحلتين رئيستين متسلسلتين زمنياً: **مرحلة الفهرسة والاستيعاب (Ingestion Pipeline)** و**مرحلة الاسترجاع والتوليد (Retrieval & Generation Pipeline)**.

### أولاً: مرحلة استيعاب البيانات وفهرستها (Data Ingestion Phase)

1. **مسح واستقبال المصادر (Document & Image Scanning):**
   - في النسخة السابقة (`backend/rag_ingestion.py`)، يتم مسح مجلد `backend/rag_documents/` لقراءة ملفات `.pdf` و`.docx` والصور (`.png`, `.jpg`, `.jpeg`).
   - في البنية المحدثة ذات القسمين، يتم أيضاً استقبال المستندات (`.pdf`, `.docx`, `.txt`, `.md`) والصور مباشرة عبر واجهات الـ API وتوحيدها إلى صيغة **Markdown** قياسية مرفقة ببيانات وصفية صارمة (**Strict Metadata**).
2. **الاستخراج والتحليل متعدد الأنماط (Parsing & Multimodal Extraction):**
   - **ملفات `PDF`:** تُقرأ صفحةً بصفحة عبر `PyMuPDF (fitz)` مع استخراج الجداول (`page.find_tables()`) وتحويلها إلى جداول `Markdown`.
   - **ملفات `DOCX`:** تُستخرج الفقرات والجداول عبر `python-docx` مع تحويل الجداول الزراعية (مثل الجرعات والمبيدات) إلى تنسيق `Markdown` يحافظ على الأعمدة.
   - **الصور والإنفوجرافيك:** تُشفّر الصورة بصيغة `Base64` وتُرسل إلى نموذج **`qwen2-vl:7b`** المحلي عبر `Ollama /api/generate` لتحويل المحتوى البصري (نصوص داخل الصورة، خطوات حل مرقمة، أو صور نباتات وطرق زراعة) إلى بطاقة توثيقية منظمة بصيغة `Markdown` مع الاحتفاظ بمسار الصورة (`image_url`) لعرضها في الموقع.
3. **التقطيع الذكي (Semantic / Structure-Aware Chunking):**
   - يُقسّم النص المستخرج إلى مقاطع بحجم **`chunk_size = 600`** حرف وتداخل **`chunk_overlap = 80`** حرفاً (`chunk_text`) مع مراعاة حدود الفقرات، الجداول، وعلامات الترقيم العربية والإنجليزية (`.`, `؛`, `;`, `؟`, `?`, `\n`).
4. **التضمين المتجهي (Vector Embedding with `BAAI/bge-m3`):**
   - تُمرر المقاطع إلى نموذج **`BAAI/bge-m3`** لتوليد متجه رقمي مُطبّع بطول `1024` بُعد لكل مقطع (قادر على فهم العربية والإنجليزية في نفس الفضاء المتجهي — **Cross-Lingual Semantic Space**).
5. **التخزين الدائم والفهرسة (Persistent Indexing in `ChromaDB`):**
   - تُحفظ المقاطع مع متجهاتها وبياناتها الوصفية (`metadata`) عبر `collection.upsert(...)` داخل `backend/chroma_db/`.

### ثانياً: مرحلة الاسترجاع والتوليد (Retrieval, Context Injection & Generation Phase)

1. **استقبال الاستعلام وتوجيه النية (Query Reception & Intent Routing):**
   - يستقبل النظام سؤال المستخدم (وبشكل اختياري: إحداثيات `lat/lon`، معرف مضلع/مزرعة `polygon_id`/`farm_id`، اسم المنطقة، فلاتر مثل التصنيف أو الدولة، أو صورة مرفقة).
   - يقوم الموجّه (**Router**) بتحديد ما إذا كان السؤال:
     - **وثائقياً/إرشادياً فقط** -> التوجه إلى **القسم 1 (ChromaDB + Vision Docs)**.
     - **مكانياً/رقمياً فقط** (قراءات جفاف، رطوبة تربة، إحداثيات، حدود مزرعة) -> التوجه إلى **القسم 2 (PostgreSQL Spatial Retriever)**.
     - **هجيناً (Hybrid)** -> استدعاء القسمين معاً ودمج النتائج.
2. **الاسترجاع المتجهي الدلالي (Semantic Similarity Search):**
   - يُحوّل نص الاستعلام إلى متجه `1024`-بُعد باستخدام `BAAI/bge-m3`.
   - يُجرى بحث التشابه (**Cosine/L2 Similarity Search**) داخل `ChromaDB` مع إمكانية التصفية بالبيانات الوصفية (`where` metadata filtering حسب `category`, `country`, `topic_or_crop`, `division`) لإرجاع أعلى `k` مقاطع صلةً مع مسارات الصور المرتبطة (`image_url`).
3. **الاسترجاع الجيومكاني المباشر (Deterministic Geospatial Retrieval):**
   - بالتوازي (عند الحاجة)، يستعلم المحرك الجيومكاني مباشرة من **PostgreSQL** عبر استعلامات معلمية آمنة (**Parameterized SQL / ORM Queries**) على جداول `FARM_HISTORY` و`PIXEL_LIVE` و`REGIONAL_DROUGHT_STUDY` و`DISEASE_DIAGNOSIS` باستخدام `lat/lon` أو `polygon_id` أو `region` لإرجاع أرقام حقيقية دقيقة دون أي تدخل تخميني من النموذج اللغوي.
4. **حقن السياق وبناء الموجه (Context Injection & Prompt Engineering):**
   - تُجمع المقاطع الوثائقية المسترجعة (النصوص والصور المرتبطة) + السجلات الجيومكانية الدقيقة (إن وجدت) في قالب موجه منظم (**Structured System + User Prompt**) يُلزم نموذج **`qwen2.5:7b`** بالاعتماد الحصري على السياق المُقدَّم وعدم اختراع أي أرقام أو مصادر.
5. **التوليد النهائي وبناء الاستجابة الموحدة (LLM Generation & Structured Output):**
   - يولّد `qwen2.5:7b` الإجابة النهائية بصيغة منظمة (أو يعمل المسار الحتمي الاحتياطي المنظم عند توقف خادم `Ollama` محلياً لضمان عدم تعطل الخدمة)، وتُرجع الواجهة البرمجية مخرجات JSON قياسية جاهزة للموقع تشمل النص المنسق (`answer_markdown`)، خطوات التنفيذ (`steps`)، المصادر (`sources`)، الصور التوضيحية المرتبطة (`related_images`)، والبيانات الجيومكانية الدقيقة (`geospatial_data`).

---

## القسم الثالث: لماذا انتقلنا إلى معمارية Qwen2.5 + Qwen2-VL ثنائية الأقسام؟ (Architectural Reasoning)

### 1. أسباب التفوق على الأنظمة النصية الأقدم (مثل أنظمة `Llama` النصية التقليدية)
- **دعم اللغة العربية والفصحى العلمية:** تقدم نماذج **`Qwen2.5:7b`** فهماً وتوليداً أدق بكثير للنصوص العربية الزراعية والتقنية مقارنةً بنماذج `Llama` الأقدم ذات التمثيل الإنجليزي الغالب، خاصة عند دمج المصطلحات العلمية (مثل `ET₀`, `NDVI`, `NPK`) مع الصياغة العربية الرصينة.
- **الاسترجاع ثنائي اللغة (`BAAI/bge-m3`):** يسمح بطرح سؤال باللغة العربية واسترجاع أدلة ومراجع مكتوبة باللغة الإنجليزية (مثل جداول `FAO-56` في ملف `fao56_irrigation_guidelines_english.docx`) والعكس تماماً دون الحاجة لمترجم وسيط قبل البحث.
- **القدرة متعددة الأنماط (`qwen2-vl:7b`):** أنظمة `Llama` النصية لا تستطيع قراءة الصور أو الإنفوجرافيك أو مخططات الحلول؛ أما `Qwen2-VL` فيحوّل الصورة مباشرة إلى وثيقة `Markdown` قابلة للبحث الدلالي مع الاحتفاظ بمرجع الصورة الأصلي لعرضه للمستخدم.
- **التشغيل المحلي الكامل والخصوصية (100% Local Sovereignty):** يعمل كل من `qwen2.5:7b` و`qwen2-vl:7b` و`BAAI/bge-m3` و`ChromaDB` محلياً بدون إرسال أي بيانات مزارع أو إحداثيات أو وثائق رسمية إلى واجهات سحابية خارجية (`Zero External LLM APIs`).

### 2. أسباب إعادة الهيكلة إلى نظام مقسم إلى قسمين صارمين (Two-Division Architecture)
كشف تدقيق الكود السابق أن خلط المقاطع النصية غير المهيكلة مع الإحداثيات والقراءات الفضائية الرقمية يسبب مشكلتين هندسيتين:
1. **منع الهلوسة الرقمية والمكانية (Zero Numeric/Spatial Hallucination):** يجب ألا تُفهرس الإحداثيات (`lat`, `lon`) أو حدود المضلعات (`boundary_geojson`) أو قراءات `NDVI` و`Soil_Moisture` كنصوص داخل `ChromaDB`، لأن نماذج اللغة قد تخلط الأرقام أو تقريباً تُرجع قراءة مزرعة أخرى. فصل **القسم الثاني (`geospatial/`)** يضمن استرجاع الأرقام الحقيقية مباشرة من `PostgreSQL` بصيغة `JSON` دقيقة.
2. **قابلية الصيانة والتوسع في المحتوى التوثيقي (Clean Multimodal Knowledge Base):** فصل **القسم الأول (`docs_vision/`)** مع توحيد كافة الملفات والصور إلى `Markdown` ببيانات وصفية موحدة (`division`, `category`, `country`, `topic_or_crop`, `source_date`) يتيح إضافة تقارير دول، قرارات سياسية، طرق زراعة، أو صور نباتات ورسوم بيانية مستقبلاً عبر نقاط API نظيفة ومباشرة دون أي تداخل مع منطق الخرائط أو المصادقة.
