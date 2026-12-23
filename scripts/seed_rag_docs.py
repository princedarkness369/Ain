"""
Seed Script to populate ./rag_documents with authentic Jordanian agronomic protocols.
Creates DOCX and image files with both Arabic and English tables to verify multi-lingual RAG retrieval.
"""

import os
from pathlib import Path
import docx
from PIL import Image, ImageDraw, ImageFont

BASE_DIR = Path(__file__).resolve().parent.parent / "backend"
DOCS_DIR = BASE_DIR / "rag_documents"
DOCS_DIR.mkdir(parents=True, exist_ok=True)


def create_tomato_protocol_docx():
    doc = docx.Document()
    doc.add_heading("دليل وقاية وإدارة محصول الطماطم في وادي الأردن (دير علا والأغوار)", level=1)
    doc.add_paragraph(
        "يعد محصول الطماطم (البندورة) من المحاصيل الاستراتيجية في غور الأردن. "
        "تتأثر الإنتاجية بشكل حاد بالإجهادات المائية والحرارية والأمراض الفطرية والفيروسية."
    )

    doc.add_heading("جدول بروتوكول مكافحة الأمراض الفطرية والجرعات المعتمدة لكل دونم", level=2)
    table = doc.add_table(rows=1, cols=5)
    hdr_cells = table.rows[0].cells
    hdr_cells[0].text = "المرض والمسبب"
    hdr_cells[1].text = "الأعراض البصرية والدلالة الفضائية"
    hdr_cells[2].text = "المبيد الموصى به"
    hdr_cells[3].text = "الجرعة لكل دونم"
    hdr_cells[4].text = "إجراءات الري والتسميد"

    rows_data = [
        (
            "اللفحة المبكرة (Alternaria solani)",
            "بقع دائرية ذات حلقات متداخلة على الأوراق القديمة، انخفاض NDRE < 0.22",
            "مانكوزيب (Mancozeb 80% WP)",
            "250 غرام / دونم رشا",
            "تقليل الري بنسبة 20% والري في الصباح الباكر + 3 كغم يوريا"
        ),
        (
            "اللفحة المتأخرة (Phytophthora infestans)",
            "بقع مائية بنية مسودة، رطوبة عالية، ارتفاع حاد في NDWI يعقبه هبوط سريع في NDVI",
            "ميتالاكسيل + مانكوزيب (Metalaxyl + Mancozeb)",
            "300 غرام / دونم رشا فوريا",
            "إيقاف الري فوراً لمدة 48 ساعة وتهوية الأنفاق الزراعية"
        ),
        (
            "فيروس تجعد واصفرار الأوراق (TYLCV)",
            "اصفرار حواف الأوراق وتجعدها نحو الأعلى، تقزم النبات وتناقل عبر الذبابة البيضاء",
            "مكافحة الناقل الحشري بمركب أسيتامبريد",
            "50 سم3 / دونم رشا",
            "التخلص من النباتات المصابة بشدة وتعزيز التسميد البوتاسي"
        ),
        (
            "العطش والإجهاد المائي الحاد",
            "ذبول مؤقت وقت الظهيرة، تراجع NDWI < 0.10 وانخفاض VCI < 25",
            "لا يوجد مبيد (إجهاد فيزيولوجي)",
            "تطبيق كميات المياه التعويضية (FAO-56)",
            "زيادة مياه الري بمعدل 1.5 إلى 2.5 م3/دونم/يوم والري بالتنقيط المسائي"
        )
    ]

    for item in rows_data:
        row_cells = table.add_row().cells
        for i, val in enumerate(item):
            row_cells[i].text = val

    out_path = DOCS_DIR / "jordan_valley_tomato_protocols.docx"
    doc.save(str(out_path))
    print(f"Created {out_path.name}")


def create_fao56_irrigation_english_docx():
    doc = docx.Document()
    doc.add_heading("FAO-56 Evapotranspiration & Drip Irrigation Guidelines: Jordan Rift Valley", level=1)
    doc.add_paragraph(
        "This technical document provides reference crop evapotranspiration (ET0) baselines, "
        "crop coefficient (Kc) stages, and leaching fraction protocols for arid and semi-arid valleys in Jordan: "
        "Deir Alla (Central Valley), Wadi Araba (Rahma Basin, Southern Valley), and Wadi Al-Rayan (Northern Valley)."
    )

    doc.add_heading("Regional Evapotranspiration and Water Compensation Matrix", level=2)
    table = doc.add_table(rows=1, cols=5)
    hdr = table.rows[0].cells
    hdr[0].text = "Target Region"
    hdr[1].text = "Summer ET0 (mm/day)"
    hdr[2].text = "Winter ET0 (mm/day)"
    hdr[3].text = "Drip Efficiency (Eff)"
    hdr[4].text = "Compensation Rule (m3/dunum/day)"

    data = [
        ("Deir Alla", "6.5 - 7.5", "2.2 - 3.2", "0.90", "ET0 * Kc / 0.90 (+15% during drought alerts)"),
        ("Wadi Araba", "8.5 - 11.5", "3.8 - 5.0", "0.88", "ET0 * Kc / 0.88 (+25% desert leaching fraction)"),
        ("Wadi Al-Rayan", "5.0 - 6.2", "1.8 - 2.8", "0.92", "ET0 * Kc / 0.92 (standard maintenance regime)")
    ]
    for row in data:
        cells = table.add_row().cells
        for i, val in enumerate(row):
            cells[i].text = val

    doc.add_heading("Agronomic Stress Treatment Protocol (English Evidence)", level=2)
    doc.add_paragraph(
        "For severe potato and tomato leaf blight infestations under extreme heat stress in Jordan Valley: "
        "Apply Mancozeb WP at 250 grams per dunum or Azoxystrobin at 60 ml per dunum. "
        "Ensure spray application occurs strictly in early morning hours before canopy ambient temperature exceeds 28°C."
    )

    out_path = DOCS_DIR / "fao56_irrigation_guidelines_english.docx"
    doc.save(str(out_path))
    print(f"Created {out_path.name}")


def create_sample_visual():
    img_path = DOCS_DIR / "sample_tomato_early_blight_symptoms.png"
    img = Image.new("RGB", (600, 400), color=(240, 245, 240))
    d = ImageDraw.Draw(img)
    d.rectangle([20, 20, 580, 380], outline=(40, 120, 40), width=4)
    d.text((40, 50), "Jordan's Eye - Foliar Agronomic Observation", fill=(20, 80, 20))
    d.text((40, 90), "Crop: Tomato (Solanum lycopersicum) - Deir Alla Basin", fill=(0, 0, 0))
    d.text((40, 130), "Observed Symptom: Concentric brown lesions on lower leaves", fill=(160, 40, 40))
    d.text((40, 170), "Confirmed Diagnosis: Early Blight (Alternaria solani)", fill=(180, 20, 20))
    d.text((40, 220), "Prescribed Treatment: Mancozeb 80% WP at 250 g/dunum", fill=(20, 20, 120))
    d.text((40, 260), "Irrigation Adjustment: Reduce morning drip hours by 20%", fill=(20, 20, 120))
    d.text((40, 310), "Jordanian Ministry of Agriculture Standard Reference", fill=(80, 80, 80))
    img.save(str(img_path))
    print(f"Created {img_path.name}")


if __name__ == "__main__":
    create_tomato_protocol_docx()
    create_fao56_irrigation_english_docx()
    create_sample_visual()
    print("Seed agronomic documents generated in ./rag_documents.")

