"""
Multi-format clinical document & prescription extractor (PDF, DOCX/DOC, JPEG/PNG photos, TXT)
Supports Hematology, Diabetes/Metabolic, Lipids, Kidney, Liver, Thyroid, Vitamins, Vitals, & Prescriptions.
Never invents missing numerical results.
Maintained by Member 4
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import re
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from pypdf import PdfReader
except ImportError:  # pragma: no cover
    PdfReader = None

try:
    from PIL import Image
    import pytesseract
except ImportError:  # pragma: no cover
    Image = None
    pytesseract = None


IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
TEXT_EXTENSIONS = {".txt", ".csv", ".md"}
DOCX_EXTENSIONS = {".docx"}
LEGACY_DOC_EXTENSIONS = {".doc"}
PDF_EXTENSIONS = {".pdf"}

# Parameter catalog with deterministic reference intervals and unit normalization rules
LAB_PARAMETER_SPECS: Dict[str, Dict[str, Any]] = {
    "hba1c": {
        "name": "HbA1c",
        "category": "diabetes_metabolic",
        "unit": "%",
        "min": 3.0,
        "max": 20.0,
        "refMin": 4.0,
        "refMax": 5.6,
        "criticalHigh": 12.0,
        "patterns": [r"\bhb\s*a1c\b", r"\bglycated\s+hemoglobin\b", r"\ba1c\b"],
    },
    "fastingBloodSugar": {
        "name": "Fasting Blood Glucose",
        "category": "diabetes_metabolic",
        "unit": "mg/dL",
        "min": 30.0,
        "max": 700.0,
        "refMin": 70.0,
        "refMax": 99.0,
        "criticalLow": 50.0,
        "criticalHigh": 400.0,
        "mmolFactor": 18.018,
        "patterns": [
            r"fasting\s*plasma\s*glucose",
            r"fasting\s*blood\s*(?:sugar|glucose)",
            r"fasting\s*glucose",
            r"\bfbs\b",
            r"\bfbg\b",
            r"blood\s*sugar\s*\(?fasting\)?",
        ],
    },
    "postprandialGlucose": {
        "name": "Postprandial Blood Glucose",
        "category": "diabetes_metabolic",
        "unit": "mg/dL",
        "min": 40.0,
        "max": 700.0,
        "refMin": 70.0,
        "refMax": 140.0,
        "criticalHigh": 400.0,
        "mmolFactor": 18.018,
        "patterns": [r"postprandial\s*(?:blood\s*)?(?:sugar|glucose)", r"\bppbs\b", r"\bppbg\b"],
    },
    "totalCholesterol": {
        "name": "Total Cholesterol",
        "category": "lipid_profile",
        "unit": "mg/dL",
        "min": 60.0,
        "max": 600.0,
        "refMin": 0.0,
        "refMax": 199.0,
        "mmolFactor": 38.67,
        "patterns": [r"total\s*cholesterol", r"serum\s*cholesterol", r"cholesterol\s*(?:\(total\))?"],
    },
    "ldl": {
        "name": "LDL Cholesterol",
        "category": "lipid_profile",
        "unit": "mg/dL",
        "min": 20.0,
        "max": 400.0,
        "refMin": 0.0,
        "refMax": 100.0,
        "mmolFactor": 38.67,
        "patterns": [r"\bldl\s*(?:cholesterol)?\b"],
    },
    "hdl": {
        "name": "HDL Cholesterol",
        "category": "lipid_profile",
        "unit": "mg/dL",
        "min": 10.0,
        "max": 150.0,
        "refMin": 40.0,
        "refMax": 100.0,
        "mmolFactor": 38.67,
        "patterns": [r"\bhdl\s*(?:cholesterol)?\b"],
    },
    "triglycerides": {
        "name": "Triglycerides",
        "category": "lipid_profile",
        "unit": "mg/dL",
        "min": 20.0,
        "max": 2000.0,
        "refMin": 0.0,
        "refMax": 149.0,
        "criticalHigh": 1000.0,
        "mmolFactor": 88.57,
        "patterns": [r"\btriglycerides?\b", r"\btgl\b"],
    },
    "creatinine": {
        "name": "Serum Creatinine",
        "category": "kidney_function",
        "unit": "mg/dL",
        "min": 0.2,
        "max": 25.0,
        "refMin": 0.6,
        "refMax": 1.3,
        "criticalHigh": 5.0,
        "patterns": [r"(?:serum\s*)?creatinine(?!\s*ratio)"],
    },
    "egfr": {
        "name": "eGFR",
        "category": "kidney_function",
        "unit": "mL/min/1.73m2",
        "min": 2.0,
        "max": 160.0,
        "refMin": 60.0,
        "refMax": 140.0,
        "criticalLow": 15.0,
        "patterns": [r"\begfr\s*\([^)]+\)", r"\begfr\b", r"estimated\s*gfr"],
    },
    "uacr": {
        "name": "Urine Albumin-Creatinine Ratio (uACR)",
        "category": "kidney_function",
        "unit": "mg/g",
        "min": 0.5,
        "max": 5000.0,
        "refMin": 0.0,
        "refMax": 30.0,
        "patterns": [r"urine\s*albumin[\-\s]*creatinine\s*ratio", r"\buacr\b", r"\bacr\b"],
    },
    "urea": {
        "name": "Blood Urea / BUN",
        "category": "kidney_function",
        "unit": "mg/dL",
        "min": 2.0,
        "max": 250.0,
        "refMin": 7.0,
        "refMax": 25.0,
        "patterns": [r"\bbun\b", r"blood\s*urea(?:\s*nitrogen)?"],
    },
    "uricAcid": {
        "name": "Uric Acid",
        "category": "kidney_function",
        "unit": "mg/dL",
        "min": 1.0,
        "max": 20.0,
        "refMin": 3.5,
        "refMax": 7.2,
        "patterns": [r"uric\s*acid"],
    },
    "potassium": {
        "name": "Serum Potassium",
        "category": "kidney_function",
        "unit": "mEq/L",
        "min": 1.5,
        "max": 9.0,
        "refMin": 3.5,
        "refMax": 5.1,
        "criticalLow": 2.5,
        "criticalHigh": 6.5,
        "patterns": [r"(?:serum\s*)?potassium", r"\bk\+\b"],
    },
    "hemoglobin": {
        "name": "Hemoglobin",
        "category": "hematology",
        "unit": "g/dL",
        "min": 3.0,
        "max": 22.0,
        "refMin": 12.0,
        "refMax": 17.5,
        "criticalLow": 7.0,
        "patterns": [r"\bhemoglobin\b", r"\bhb\b(?![a-z0-9])"],
    },
    "wbc": {
        "name": "WBC Count",
        "category": "hematology",
        "unit": "cells/mcL",
        "min": 500.0,
        "max": 100000.0,
        "refMin": 4000.0,
        "refMax": 11000.0,
        "patterns": [r"\bwbc\b", r"white\s*blood\s*cell"],
    },
    "platelets": {
        "name": "Platelet Count",
        "category": "hematology",
        "unit": "cells/mcL",
        "min": 5000.0,
        "max": 1500000.0,
        "refMin": 150000.0,
        "refMax": 450000.0,
        "criticalLow": 20000.0,
        "patterns": [r"\bplatelets?\b", r"\bplt\b"],
    },
    "alt": {
        "name": "ALT (SGPT)",
        "category": "liver_function",
        "unit": "U/L",
        "min": 2.0,
        "max": 3000.0,
        "refMin": 7.0,
        "refMax": 56.0,
        "patterns": [r"\balt\b", r"\bsgpt\b"],
    },
    "ast": {
        "name": "AST (SGOT)",
        "category": "liver_function",
        "unit": "U/L",
        "min": 2.0,
        "max": 3000.0,
        "refMin": 10.0,
        "refMax": 40.0,
        "patterns": [r"\bast\b", r"\bsgot\b"],
    },
    "bilirubin": {
        "name": "Total Bilirubin",
        "category": "liver_function",
        "unit": "mg/dL",
        "min": 0.1,
        "max": 40.0,
        "refMin": 0.2,
        "refMax": 1.2,
        "patterns": [r"total\s*bilirubin", r"\bbilirubin\b"],
    },
    "tsh": {
        "name": "TSH",
        "category": "thyroid",
        "unit": "mIU/L",
        "min": 0.01,
        "max": 100.0,
        "refMin": 0.4,
        "refMax": 4.5,
        "patterns": [r"\btsh\b", r"thyroid\s*stimulating\s*hormone"],
    },
    "vitaminD": {
        "name": "Vitamin D (25-OH)",
        "category": "vitamins_minerals",
        "unit": "ng/mL",
        "min": 2.0,
        "max": 200.0,
        "refMin": 30.0,
        "refMax": 100.0,
        "patterns": [r"vitamin\s*d(?:\s*25[\-\s]*oh)?", r"\b25[\-\s]*oh\s*vitamin\s*d\b"],
    },
    "vitaminB12": {
        "name": "Vitamin B12",
        "category": "vitamins_minerals",
        "unit": "pg/mL",
        "min": 50.0,
        "max": 3000.0,
        "refMin": 200.0,
        "refMax": 900.0,
        "patterns": [r"vitamin\s*b[\-\s]*12", r"\bb12\b"],
    },
}

KNOWN_MEDICATIONS = [
    ("metformin", "Metformin", "Biguanide"),
    ("glimepiride", "Glimepiride", "Sulfonylurea"),
    ("gliclazide", "Gliclazide", "Sulfonylurea"),
    ("sitagliptin", "Sitagliptin", "DPP-4 Inhibitor"),
    ("empagliflozin", "Empagliflozin", "SGLT2 Inhibitor"),
    ("dapagliflozin", "Dapagliflozin", "SGLT2 Inhibitor"),
    ("insulin", "Insulin", "Insulin"),
    ("amlodipine", "Amlodipine", "Calcium Channel Blocker"),
    ("telmisartan", "Telmisartan", "ARB"),
    ("losartan", "Losartan", "ARB"),
    ("lisinopril", "Lisinopril", "ACE Inhibitor"),
    ("enalapril", "Enalapril", "ACE Inhibitor"),
    ("ramipril", "Ramipril", "ACE Inhibitor"),
    ("atenolol", "Atenolol", "Beta Blocker"),
    ("metoprolol", "Metoprolol", "Beta Blocker"),
    ("atorvastatin", "Atorvastatin", "Statin"),
    ("rosuvastatin", "Rosuvastatin", "Statin"),
    ("simvastatin", "Simvastatin", "Statin"),
    ("aspirin", "Aspirin", "Antiplatelet"),
    ("clopidogrel", "Clopidogrel", "Antiplatelet"),
    ("warfarin", "Warfarin", "Anticoagulant"),
    ("furosemide", "Furosemide", "Loop Diuretic"),
    ("hydrochlorothiazide", "Hydrochlorothiazide", "Thiazide Diuretic"),
    ("levothyroxine", "Levothyroxine", "Thyroid Hormone"),
]

KNOWN_CONDITIONS = [
    (r"\btype\s*2\s*diabetes\b|\bt2dm\b|\bdiabetes\s*mellitus\b", "Type 2 Diabetes"),
    (r"\bprediabetes\b|\bimpaired\s+fasting\s+glucose\b", "Prediabetes"),
    (r"\bhypertension\b|\bhigh\s+blood\s+pressure\b|\bhtn\b", "Hypertension"),
    (r"\bdyslipidemia\b|\bhyperlipidemia\b|\bhigh\s+cholesterol\b", "Dyslipidemia"),
    (r"\bcoronary\s+artery\s+disease\b|\bcad\b|\bischemic\s+heart\b", "Cardiovascular Disease"),
    (r"\bchronic\s+kidney\b|\bckd\b|\bnephropathy\b", "Chronic Kidney Disease"),
    (r"\bhypothyroid", "Hypothyroidism"),
    (r"\banemia\b|\banaemia\b", "Anemia"),
]


class DocumentExtractionError(Exception):
    """Raised when uploaded files cannot be parsed into clinical content."""


def _infer_extension(filename: str, content_type: str = "") -> str:
    ext = Path(filename or "").suffix.lower()
    if ext:
        return ext
    ctype = (content_type or "").lower()
    if "pdf" in ctype:
        return ".pdf"
    if "wordprocessingml" in ctype:
        return ".docx"
    if "msword" in ctype:
        return ".doc"
    if "jpeg" in ctype or "jpg" in ctype:
        return ".jpg"
    if "png" in ctype:
        return ".png"
    if "webp" in ctype:
        return ".webp"
    if "text" in ctype:
        return ".txt"
    return ""


def _infer_mime_type(ext: str, content_type: str = "") -> str:
    if content_type and "/" in content_type and content_type != "application/octet-stream":
        return content_type.split(";")[0].strip().lower()
    mapping = {
        ".pdf": "application/pdf",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".doc": "application/msword",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".bmp": "image/bmp",
        ".txt": "text/plain",
        ".csv": "text/csv",
        ".md": "text/markdown",
    }
    return mapping.get(ext, "application/octet-stream")


def _extract_pdf_pages(data: bytes) -> List[Tuple[int, str]]:
    if PdfReader is None:
        return []
    try:
        reader = PdfReader(io.BytesIO(data))
        pages: List[Tuple[int, str]] = []
        for idx, page in enumerate(reader.pages, start=1):
            page_text = (page.extract_text() or "").strip()
            pages.append((idx, page_text))
        return pages
    except Exception:
        return []


def _extract_text_from_pdf(data: bytes) -> str:
    pages = _extract_pdf_pages(data)
    chunks = [f"[Page {idx}]\n{txt}" for idx, txt in pages if txt]
    return "\n".join(chunks).strip()


def _extract_text_from_docx(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            xml_names = [
                name
                for name in zf.namelist()
                if name == "word/document.xml"
                or name.startswith("word/header")
                or name.startswith("word/footer")
            ]
            if not xml_names:
                return ""
            paragraphs: List[str] = []
            for xml_name in sorted(xml_names):
                root = ET.fromstring(zf.read(xml_name))
                for elem in root.iter():
                    tag = elem.tag.split("}")[-1]
                    if tag == "p":
                        texts = [t.text for t in elem.iter() if t.tag.split("}")[-1] == "t" and t.text]
                        if texts:
                            paragraphs.append("".join(texts).strip())
            return "\n".join(p for p in paragraphs if p).strip()
    except Exception:
        return ""


def _extract_text_from_legacy_doc(data: bytes) -> str:
    ascii_runs = re.findall(rb"[A-Za-z0-9\s.,:/%()\-+]{6,}", data)
    decoded_ascii = " ".join(run.decode("ascii", errors="ignore") for run in ascii_runs)
    try:
        utf16_text = data.decode("utf-16le", errors="ignore")
        utf16_runs = re.findall(r"[A-Za-z0-9.,:/%()\-+\s]{6,}", utf16_text)
        decoded_utf16 = " ".join(utf16_runs)
    except Exception:
        decoded_utf16 = ""
    combined = f"{decoded_ascii}\n{decoded_utf16}".strip()
    return re.sub(r"\s+", " ", combined)


def _extract_text_with_tesseract(data: bytes) -> str:
    if Image is None or pytesseract is None:
        return ""
    try:
        img = Image.open(io.BytesIO(data))
        return (pytesseract.image_to_string(img) or "").strip()
    except Exception:
        return ""


def _bounded_float(value: Any, low: float, high: float) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if low <= num <= high:
        return round(num, 2)
    return None


def classify_observation_status(
    value: float,
    spec: Dict[str, Any],
    ref_min: Optional[float] = None,
    ref_max: Optional[float] = None,
) -> str:
    crit_low = spec.get("criticalLow")
    crit_high = spec.get("criticalHigh")
    if (crit_low is not None and value <= crit_low) or (crit_high is not None and value >= crit_high):
        return "Critical result requiring urgent review"

    low = ref_min if ref_min is not None else spec.get("refMin")
    high = ref_max if ref_max is not None else spec.get("refMax")
    if low is None and high is None:
        return "Inconclusive"
    if low is not None and value < low:
        return "Below reference range"
    if high is not None and value > high:
        return "Above reference range"
    return "Within reference range"


def _parse_document_date(text: str) -> Optional[str]:
    date_patterns = [
        r"(?:report\s*date|collection\s*date|sample\s*date|examination\s*date|visit\s*date|document\s*date|date)\s*[:=\-]?\s*(\d{4}-\d{2}-\d{2})",
        r"(?:report\s*date|collection\s*date|sample\s*date|examination\s*date|visit\s*date|document\s*date|date)\s*[:=\-]?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})",
        r"(?:report\s*date|collection\s*date|sample\s*date|examination\s*date|visit\s*date|document\s*date|date)\s*[:=\-]?\s*(\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4})",
        r"(?:report\s*date|collection\s*date|sample\s*date|examination\s*date|visit\s*date|document\s*date|date)\s*[:=\-]?\s*([A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})",
        r"\b(\d{4}-\d{2}-\d{2})\b",
        r"\b(\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4})\b",
    ]
    for pat in date_patterns:
        match = re.search(pat, text, re.IGNORECASE)
        if not match:
            continue
        raw = match.group(1).strip().replace(",", "")
        for fmt in (
            "%Y-%m-%d",
            "%d/%m/%Y",
            "%m/%d/%Y",
            "%d-%m-%Y",
            "%d/%m/%y",
            "%d %b %Y",
            "%d %B %Y",
            "%b %d %Y",
            "%B %d %Y",
        ):
            try:
                parsed = datetime.strptime(raw, fmt)
                if 1990 <= parsed.year <= 2035:
                    return parsed.strftime("%Y-%m-%d")
            except ValueError:
                continue
    return None


def _parse_document_metadata_fields(text: str, filename: str) -> Dict[str, Any]:
    lower = text.lower()
    category = "lab_report"
    if re.search(r"\bdischarge\s+summary\b", lower):
        category = "discharge_summary"
    elif re.search(r"document\s*type\s*[:=\-]?\s*consultation\s*note|\bclinician\s*follow[\-\s]?up\s*note\b|\bconsultation\s*note\b", lower):
        category = "consultation_note"
    elif re.search(r"document\s*type\s*[:=\-]?\s*ecg|\becg\s+report\b|\belectrocardiogram\b", lower):
        category = "ecg_report"
    elif re.search(r"document\s*type\s*[:=\-]?\s*imaging|\bx-ray\b|\bmri\b|\bct\s+scan\b|\bultrasound\b", lower):
        category = "imaging_report"
    elif re.search(r"document\s*type\s*[:=\-]?\s*prescription|\boutpatient\s*prescription\b|\brx\b|\bprescription\b|\btab\b|\bcap\b|\bonce\s+daily\b|\bbd\b|\bod\b", lower):
        if not re.search(r"\bhba1c\b|\bcholesterol\b|\bcreatinine\b|\begfr\b", lower):
            category = "prescription"
    elif re.search(r"\bconsultation\b|\bprogress\s+note\b", lower):
        category = "consultation_note"

    hosp_match = re.search(
        r"(?:hospital|laboratory|lab|clinic|diagnostic\s*center|center)[ \t]*[:=\-][ \t]*([A-Za-z0-9 &.,'\-]{3,80})",
        text,
        re.IGNORECASE,
    )
    if not hosp_match:
        hosp_match = re.search(
            r"^([A-Za-z0-9 &.,'\-]{2,60}\b(?:hospital|laboratory|diagnostics|clinic|medical\s*center))\b",
            text,
            re.IGNORECASE | re.MULTILINE,
        )
    doc_match = re.search(
        r"(?:prescribing\s*doctor|doctor|physician|consultant)[ \t]*[:=\-][ \t]*(?:dr\.?[ \t]*)?([A-Za-z .'\-]{3,60})",
        text,
        re.IGNORECASE,
    )
    if not doc_match:
        doc_match = re.search(
            r"\bdr\.?[ \t]+([A-Za-z .'\-]{3,50})",
            text,
            re.IGNORECASE,
        )

    return {
        "documentCategory": category,
        "documentDate": _parse_document_date(text),
        "hospitalOrLabName": hosp_match.group(1).strip().splitlines()[0][:80] if hosp_match else "",
        "prescribingDoctor": f"Dr. {doc_match.group(1).strip().splitlines()[0][:60]}" if doc_match else "",
    }


def _extract_medications_detailed(text: str) -> List[Dict[str, Any]]:
    meds: List[Dict[str, Any]] = []
    seen = set()
    lines = text.splitlines()

    for line in lines:
        lower_line = line.lower()
        for needle, label, generic_class in KNOWN_MEDICATIONS:
            if re.search(rf"\b{re.escape(needle)}\b", lower_line):
                strength_match = re.search(r"(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units?))", line, re.IGNORECASE)
                freq_match = re.search(
                    r"\b(once\s+daily|twice\s+daily|three\s+times\s+daily|od|bd|tds|hs|sos|q\d+h|daily|nightly)\b",
                    line,
                    re.IGNORECASE,
                )
                dur_match = re.search(r"(?:for\s+)?(\d+\s*(?:days?|weeks?|months?))", line, re.IGNORECASE)

                key = f"{label.lower()}::{(strength_match.group(1).lower() if strength_match else '')}"
                if key in seen:
                    continue
                seen.add(key)

                meds.append(
                    {
                        "name": label,
                        "genericName": generic_class,
                        "strength": strength_match.group(1).strip() if strength_match else "",
                        "dosage": strength_match.group(1).strip() if strength_match else "",
                        "route": "Oral",
                        "frequency": freq_match.group(1).upper() if freq_match else "",
                        "duration": dur_match.group(1).strip() if dur_match else "",
                        "instructions": line.strip()[:180],
                    }
                )
    return meds


def extract_clinical_metrics_from_text(text: str) -> Dict[str, Any]:
    """
    Deterministic regex + clinical NLP extractor for multi-panel lab reports and prescriptions.
    Never invents missing numerical values.
    """
    if not text or not text.strip():
        return {
            "metrics": {},
            "observations": [],
            "detectedMedications": [],
            "detailedMedications": [],
            "detectedConditions": [],
        }

    normalized = re.sub(r"[ \t]+", " ", text)
    lower_text = normalized.lower()
    metrics: Dict[str, Any] = {}
    observations: List[Dict[str, Any]] = []

    # 1. Extract all structured lab observations line-by-line / pattern-by-pattern
    for param_key, spec in LAB_PARAMETER_SPECS.items():
        found = False
        for pat in spec["patterns"]:
            regex = re.compile(
                rf"(?:{pat})\s*[:=\-]?\s*(\d{{1,6}}(?:\.\d+)?)\s*([a-zA-Z%\/0-9\^]+)?(?:\s*(?:\(|ref[:\s]*)(\d+(?:\.\d+)?)\s*[-–to]+\s*(\d+(?:\.\d+)?)\)?)?",
                re.IGNORECASE,
            )
            match = regex.search(normalized)
            if not match:
                continue

            raw_val = float(match.group(1))
            raw_unit = (match.group(2) or spec["unit"]).strip()
            ref_min = float(match.group(3)) if match.group(3) else spec.get("refMin")
            ref_max = float(match.group(4)) if match.group(4) else spec.get("refMax")

            norm_val = raw_val
            norm_unit = spec["unit"]
            if "mmol/l" in raw_unit.lower() and spec.get("mmolFactor"):
                norm_val = round(raw_val * float(spec["mmolFactor"]), 2)

            if not (spec["min"] <= norm_val <= spec["max"]):
                continue

            status = classify_observation_status(norm_val, spec, ref_min, ref_max)
            ref_text = (
                f"{ref_min} - {ref_max} {norm_unit}"
                if ref_min is not None and ref_max is not None
                else ""
            )

            observations.append(
                {
                    "parameterKey": param_key,
                    "parameterName": spec["name"],
                    "category": spec["category"],
                    "value": raw_val,
                    "unit": raw_unit,
                    "normalizedValue": norm_val,
                    "normalizedUnit": norm_unit,
                    "referenceRangeText": ref_text,
                    "referenceMin": ref_min,
                    "referenceMax": ref_max,
                    "status": status,
                    "confidence": 0.9,
                }
            )
            metrics[param_key] = norm_val
            found = True
            break
        if found:
            continue

    # 2. Blood Pressure (e.g. BP: 138/88, Blood Pressure 142 / 90 mmHg)
    bp_match = re.search(
        r"(?:blood\s*pressure|\bbp\b|\bsbp/dbp\b)\s*[:=\-]?\s*(\d{2,3})\s*/\s*(\d{2,3})",
        lower_text,
    )
    if not bp_match:
        bp_match = re.search(
            r"\b(1\d{2}|[89]\d|2[0-5]\d)\s*/\s*([4-9]\d|1[0-5]\d)\s*(?:mm\s*hg)?\b",
            lower_text,
        )
    if bp_match:
        sbp = _bounded_float(bp_match.group(1), 60, 260)
        dbp = _bounded_float(bp_match.group(2), 40, 160)
        if sbp is not None and dbp is not None and dbp < sbp:
            metrics["systolicBp"] = sbp
            metrics["diastolicBp"] = dbp
            observations.append(
                {
                    "parameterKey": "systolicBp",
                    "parameterName": "Systolic Blood Pressure",
                    "category": "vitals",
                    "value": sbp,
                    "unit": "mmHg",
                    "normalizedValue": sbp,
                    "normalizedUnit": "mmHg",
                    "referenceRangeText": "90 - 120 mmHg",
                    "referenceMin": 90.0,
                    "referenceMax": 120.0,
                    "status": "Critical result requiring urgent review"
                    if sbp >= 180
                    else ("Above reference range" if sbp >= 130 else "Within reference range"),
                    "confidence": 0.92,
                }
            )
            observations.append(
                {
                    "parameterKey": "diastolicBp",
                    "parameterName": "Diastolic Blood Pressure",
                    "category": "vitals",
                    "value": dbp,
                    "unit": "mmHg",
                    "normalizedValue": dbp,
                    "normalizedUnit": "mmHg",
                    "referenceRangeText": "60 - 80 mmHg",
                    "referenceMin": 60.0,
                    "referenceMax": 80.0,
                    "status": "Critical result requiring urgent review"
                    if dbp >= 120
                    else ("Above reference range" if dbp >= 80 else "Within reference range"),
                    "confidence": 0.92,
                }
            )

    # 3. Height, Weight & BMI (extract heightCm and weightKg individually; derive BMI only when both exist)
    wt_match = re.search(r"(?:weight(?:\s*\([^)]*\))?|\bwt\b)\s*[:=\-]?\s*(\d{2,3}(?:\.\d+)?)\s*kg", lower_text)
    ht_match = re.search(r"(?:height(?:\s*\([^)]*\))?|\bht\b)\s*[:=\-]?\s*(\d{2,3}(?:\.\d+)?)\s*cm", lower_text)
    if wt_match:
        wt = _bounded_float(wt_match.group(1), 15, 350)
        if wt is not None:
            metrics["weightKg"] = wt
            observations.append(
                {
                    "parameterKey": "weightKg",
                    "parameterName": "Body Weight",
                    "category": "vitals",
                    "value": wt,
                    "unit": "kg",
                    "normalizedValue": wt,
                    "normalizedUnit": "kg",
                    "referenceRangeText": "",
                    "referenceMin": None,
                    "referenceMax": None,
                    "status": "Within reference range",
                    "confidence": 0.92,
                }
            )
    if ht_match:
        ht = _bounded_float(ht_match.group(1), 50, 260)
        if ht is not None:
            metrics["heightCm"] = ht

    bmi_match = re.search(r"(?:body\s*mass\s*index|\bbmi\b)\s*[:=\-]?\s*(\d{2}(?:\.\d+)?)", lower_text)
    if bmi_match:
        bmi = _bounded_float(bmi_match.group(1), 10, 80)
        if bmi is not None:
            metrics["bmi"] = bmi
    elif "weightKg" in metrics and "heightCm" in metrics:
        ht_m = float(metrics["heightCm"]) / 100.0
        if ht_m > 0.5:
            bmi = _bounded_float(float(metrics["weightKg"]) / (ht_m * ht_m), 10, 80)
            if bmi is not None:
                metrics["bmi"] = round(bmi, 2)

    # Map totalCholesterol -> cholesterol for backward compatibility
    if "totalCholesterol" in metrics and "cholesterol" not in metrics:
        metrics["cholesterol"] = metrics["totalCholesterol"]

    # 4. Age & Gender
    age_match = re.search(r"\bage\s*/\s*sex\s*[:=\-]?\s*(\d{1,3})\s*(?:yrs?|years?)?", lower_text)
    if not age_match:
        age_match = re.search(r"\bage(?:\s+at\s+[a-z]+\s+\d{4})?\b\s*[:=\-]?\s*(\d{1,3})\s*(?:yrs?|years?)?", lower_text)
    if not age_match:
        age_match = re.search(r"\b(\d{1,2})\s*(?:yrs|years\s*old)\b", lower_text)
    if age_match:
        age = _bounded_float(age_match.group(1), 0, 125)
        if age is not None:
            metrics["age"] = int(round(age))

    if re.search(r"\b(?:male|sex\s*[:=]\s*m)\b", lower_text) and not re.search(r"\bfemale\b", lower_text):
        metrics["gender"] = "male"
    elif re.search(r"\b(?:female|sex\s*[:=]\s*f)\b", lower_text):
        metrics["gender"] = "female"

    # 5. Smoking & Family History flags (only set if explicitly stated)
    if re.search(r"(?:smoking|smoker|tobacco)\s*[:=\-]?\s*(?:yes|true|positive|current)", lower_text) or re.search(
        r"\bcurrent\s+smoker\b", lower_text
    ):
        metrics["smoking"] = True
    elif re.search(r"(?:smoking|smoker)\s*[:=\-]?\s*(?:no|false|negative|non-smoker)", lower_text) or re.search(
        r"\b(?:non[\-\s]?smoker|never\s+smoker)\b", lower_text
    ):
        metrics["smoking"] = False

    if re.search(
        r"family\s*history\s*[:=\-]?\s*(?:yes|true|positive)|family\s*history\s*(?:of\s*|father\s*:\s*|mother\s*:\s*|parent\s*:\s*)?(?:type\s*2\s*diabetes|diabetes|hypertension|heart|cardiac)",
        lower_text,
    ):
        metrics["familyHistory"] = True

    detailed_meds = _extract_medications_detailed(normalized)
    detected_medications = [m["name"] for m in detailed_meds]

    detected_conditions: List[str] = []
    for pattern, label in KNOWN_CONDITIONS:
        if re.search(pattern, lower_text) and label not in detected_conditions:
            detected_conditions.append(label)

    return {
        "metrics": metrics,
        "observations": observations,
        "detectedMedications": detected_medications,
        "detailedMedications": detailed_meds,
        "detectedConditions": detected_conditions,
    }


def _call_gemini_document_extractor(
    *,
    inline_parts: List[Dict[str, Any]],
    text_snippets: List[str],
) -> Optional[Dict[str, Any]]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None

    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    endpoint = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model_name}:generateContent?key={api_key}"
    )

    prompt = (
        "You are a clinical medical document parser. Extract ONLY explicitly stated data from the attached "
        "diagnosis report(s) and/or prescription(s). Never invent missing values. Return STRICT JSON:\n"
        "- \"documentDate\": \"YYYY-MM-DD\" or null\n"
        "- \"hospitalOrLabName\": string or null\n"
        "- \"prescribingDoctor\": string or null\n"
        "- \"age\": integer or null\n"
        "- \"gender\": \"male\" | \"female\" | \"other\" | null\n"
        "- \"bmi\": number or null\n"
        "- \"systolicBp\": number or null\n"
        "- \"diastolicBp\": number or null\n"
        "- \"fastingBloodSugar\": number (mg/dL) or null\n"
        "- \"hba1c\": number (%) or null\n"
        "- \"totalCholesterol\": number (mg/dL) or null\n"
        "- \"ldl\": number (mg/dL) or null\n"
        "- \"hdl\": number (mg/dL) or null\n"
        "- \"triglycerides\": number (mg/dL) or null\n"
        "- \"creatinine\": number (mg/dL) or null\n"
        "- \"egfr\": number (mL/min/1.73m2) or null\n"
        "- \"uacr\": number (mg/g) or null\n"
        "- \"hemoglobin\": number (g/dL) or null\n"
        "- \"tsh\": number (mIU/L) or null\n"
        "- \"vitaminD\": number (ng/mL) or null\n"
        "- \"vitaminB12\": number (pg/mL) or null\n"
        "- \"detectedMedications\": array of strings\n"
        "- \"detectedConditions\": array of strings\n"
        "- \"summary\": concise 1-2 sentence clinical summary."
    )

    parts: List[Dict[str, Any]] = [{"text": prompt}]
    for snippet in text_snippets:
        if snippet.strip():
            parts.append({"text": f"Document text:\n{snippet[:12000]}"})
    parts.extend(inline_parts)

    payload = {
        "contents": [{"parts": parts}],
        "generationConfig": {"temperature": 0.1, "responseMimeType": "application/json"},
    }

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        raw_text = (
            body.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "")
        )
        if not raw_text:
            return None
        parsed = json.loads(raw_text)
        return parsed if isinstance(parsed, dict) else None
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError):
        return None


def extract_single_document(
    filename: str,
    content_type: str,
    data: bytes,
    patient_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Extract structured clinical metadata, observations, and medications from ONE document
    without inventing missing clinical values.
    """
    patient_context = patient_context or {}
    gemini_enabled = bool(os.getenv("GEMINI_API_KEY", "").strip())
    ext = _infer_extension(filename, content_type)
    mime_type = _infer_mime_type(ext, content_type)
    checksum = hashlib.sha256(data).hexdigest()

    extracted_text = ""
    inline_parts: List[Dict[str, Any]] = []

    if ext in TEXT_EXTENSIONS:
        try:
            extracted_text = data.decode("utf-8")
        except UnicodeDecodeError:
            extracted_text = data.decode("latin-1", errors="replace")
    elif ext in DOCX_EXTENSIONS:
        extracted_text = _extract_text_from_docx(data)
    elif ext in LEGACY_DOC_EXTENSIONS:
        extracted_text = _extract_text_from_legacy_doc(data)
    elif ext in PDF_EXTENSIONS:
        extracted_text = _extract_text_from_pdf(data)
        if len(extracted_text.strip()) < 30 and gemini_enabled:
            inline_parts.append(
                {
                    "inlineData": {
                        "mimeType": "application/pdf",
                        "data": base64.b64encode(data).decode("ascii"),
                    }
                }
            )
    elif ext in IMAGE_EXTENSIONS:
        if gemini_enabled:
            inline_parts.append(
                {
                    "inlineData": {
                        "mimeType": mime_type if mime_type.startswith("image/") else "image/jpeg",
                        "data": base64.b64encode(data).decode("ascii"),
                    }
                }
            )
        else:
            extracted_text = _extract_text_with_tesseract(data)
    else:
        raise DocumentExtractionError(
            f"Unsupported file format for '{filename}'. Allowed formats: PDF, DOCX, DOC, JPEG, PNG, WEBP, TXT."
        )

    if not extracted_text.strip() and not inline_parts:
        raise DocumentExtractionError(
            f"Could not extract readable clinical text from '{filename}'. "
            "For scanned PDFs or photos, configure GEMINI_API_KEY in ml-service/.env or upload a text-based PDF/DOCX/TXT."
        )

    doc_meta_fields = _parse_document_metadata_fields(extracted_text, filename)
    regex_parsed = extract_clinical_metrics_from_text(extracted_text)
    gemini_parsed = _call_gemini_document_extractor(
        inline_parts=inline_parts,
        text_snippets=[extracted_text] if extracted_text.strip() else [],
    )

    metrics = dict(regex_parsed["metrics"])
    observations = list(regex_parsed["observations"])
    detailed_meds = list(regex_parsed["detailedMedications"])
    detected_medications = list(regex_parsed["detectedMedications"])
    detected_conditions = list(regex_parsed["detectedConditions"])
    summary = ""

    if gemini_parsed:
        if not doc_meta_fields["documentDate"] and isinstance(gemini_parsed.get("documentDate"), str):
            doc_meta_fields["documentDate"] = gemini_parsed["documentDate"][:10]
        if not doc_meta_fields["hospitalOrLabName"] and isinstance(gemini_parsed.get("hospitalOrLabName"), str):
            doc_meta_fields["hospitalOrLabName"] = gemini_parsed["hospitalOrLabName"].strip()[:80]
        if not doc_meta_fields["prescribingDoctor"] and isinstance(gemini_parsed.get("prescribingDoctor"), str):
            doc_meta_fields["prescribingDoctor"] = gemini_parsed["prescribingDoctor"].strip()[:60]

        for key, spec in LAB_PARAMETER_SPECS.items():
            if key not in metrics:
                val = _bounded_float(gemini_parsed.get(key), spec["min"], spec["max"])
                if val is not None:
                    metrics[key] = val
                    observations.append(
                        {
                            "parameterKey": key,
                            "parameterName": spec["name"],
                            "category": spec["category"],
                            "value": val,
                            "unit": spec["unit"],
                            "normalizedValue": val,
                            "normalizedUnit": spec["unit"],
                            "referenceRangeText": f"{spec.get('refMin', '')} - {spec.get('refMax', '')} {spec['unit']}".strip(),
                            "referenceMin": spec.get("refMin"),
                            "referenceMax": spec.get("refMax"),
                            "status": classify_observation_status(val, spec),
                            "confidence": 0.78,
                        }
                    )

        for med in gemini_parsed.get("detectedMedications") or []:
            if isinstance(med, str) and med.strip() and med.strip() not in detected_medications:
                detected_medications.append(med.strip())
                detailed_meds.append(
                    {
                        "name": med.strip(),
                        "genericName": "",
                        "strength": "",
                        "dosage": "",
                        "route": "Oral",
                        "frequency": "",
                        "duration": "",
                        "instructions": "",
                    }
                )

        for cond in gemini_parsed.get("detectedConditions") or []:
            if isinstance(cond, str) and cond.strip() and cond.strip() not in detected_conditions:
                detected_conditions.append(cond.strip())

        if isinstance(gemini_parsed.get("summary"), str):
            summary = gemini_parsed["summary"].strip()

    if not summary:
        summary_parts = []
        if doc_meta_fields["hospitalOrLabName"]:
            summary_parts.append(f"Source: {doc_meta_fields['hospitalOrLabName']}")
        if observations:
            summary_parts.append(f"Extracted {len(observations)} clinical parameter(s)")
        if detailed_meds:
            summary_parts.append(f"Medications: {', '.join(m['name'] for m in detailed_meds[:5])}")
        if detected_conditions:
            summary_parts.append(f"Conditions: {', '.join(detected_conditions[:4])}")
        summary = ". ".join(summary_parts) + "." if summary_parts else "Document parsed."

    needs_manual_verification = len(observations) == 0 and len(detailed_meds) == 0

    return {
        "fileName": filename,
        "mimeType": mime_type,
        "sizeBytes": len(data),
        "checksumSha256": checksum,
        "documentCategory": doc_meta_fields["documentCategory"],
        "documentDate": doc_meta_fields["documentDate"],
        "hospitalOrLabName": doc_meta_fields["hospitalOrLabName"],
        "prescribingDoctor": doc_meta_fields["prescribingDoctor"],
        "rawTextPreview": extracted_text[:4000],
        "metrics": metrics,
        "observations": observations,
        "medications": detailed_meds,
        "detectedConditions": detected_conditions,
        "summary": summary[:500],
        "extractionSource": "gemini-vision" if gemini_parsed else "deterministic-parser",
        "verificationStatus": "requires_manual_verification" if needs_manual_verification else "extracted",
    }


def extract_from_uploaded_files(
    files: List[Tuple[str, str, bytes]],
    patient_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Backward-compatible multi-file wrapper for /predict-from-documents.
    """
    if not files:
        raise DocumentExtractionError("Please upload at least one diagnosis report or prescription file.")

    patient_context = patient_context or {}
    parsed_docs = [
        extract_single_document(fn, ct, data, patient_context) for fn, ct, data in files
    ]

    merged_metrics: Dict[str, Any] = {}
    all_meds: List[str] = []
    all_conds: List[str] = []
    file_summaries: List[Dict[str, Any]] = []

    for doc in parsed_docs:
        file_summaries.append(
            {
                "fileName": doc["fileName"],
                "mimeType": doc["mimeType"],
                "sizeBytes": doc["sizeBytes"],
            }
        )
        for k, v in doc["metrics"].items():
            merged_metrics[k] = v
        for m in doc["medications"]:
            if m["name"] not in all_meds:
                all_meds.append(m["name"])
        for c in doc["detectedConditions"]:
            if c not in all_conds:
                all_conds.append(c)

    resolved_age = patient_context.get("age") if patient_context.get("age") is not None else merged_metrics.get("age")
    resolved_gender = patient_context.get("gender") or merged_metrics.get("gender") or None

    extracted_fields = [
        k
        for k in ("age", "bmi", "systolicBp", "diastolicBp", "fastingBloodSugar", "cholesterol", "smoking", "familyHistory")
        if k in merged_metrics
    ]
    missing_fields = [
        k
        for k in ("age", "bmi", "systolicBp", "diastolicBp", "fastingBloodSugar", "cholesterol")
        if merged_metrics.get(k) is None and (k != "age" or resolved_age is None)
    ]

    final_metrics: Dict[str, Any] = {
        "age": int(resolved_age) if resolved_age is not None else None,
        "gender": resolved_gender,
        "bmi": merged_metrics.get("bmi"),
        "systolicBp": merged_metrics.get("systolicBp"),
        "diastolicBp": merged_metrics.get("diastolicBp"),
        "fastingBloodSugar": merged_metrics.get("fastingBloodSugar"),
        "cholesterol": merged_metrics.get("cholesterol", merged_metrics.get("totalCholesterol")),
        "smoking": merged_metrics.get("smoking") if isinstance(merged_metrics.get("smoking"), bool) else None,
        "familyHistory": merged_metrics.get("familyHistory") if isinstance(merged_metrics.get("familyHistory"), bool) else None,
        "allergies": patient_context.get("allergies") or [],
        "chronicConditions": list(dict.fromkeys(list(patient_context.get("chronicConditions") or []) + all_conds)),
        "detectedMedications": all_meds,
        "detectedConditions": all_conds,
    }

    return {
        "metrics": final_metrics,
        "documents": parsed_docs,
        "documentMetadata": {
            "files": file_summaries,
            "extractedMedications": all_meds[:15],
            "detectedConditions": all_conds[:15],
            "extractedFields": extracted_fields,
            "assumedBaselineFields": missing_fields,
            "summary": " ".join(d["summary"] for d in parsed_docs)[:500],
            "extractionSource": parsed_docs[0]["extractionSource"] if parsed_docs else "deterministic-parser",
        },
    }


def _is_packet_cover_page(text: str) -> bool:
    lower = text.lower()
    has_index = bool(re.search(r"\bdocument\s+index\b|\bpacket\s+\d+\b", lower))
    has_identity = bool(re.search(r"\bpatient\s+identity\b", lower))
    has_explicit_doc_header = bool(re.search(r"\bdocument\s+\d+\s*[–\-:]", lower))
    return (has_index or has_identity) and not has_explicit_doc_header


def _has_document_boundary_header(text: str) -> bool:
    if re.search(r"\bDOCUMENT\s+\d+\s*[–\-:]", text, re.IGNORECASE):
        return True
    if re.search(r"\bDocument\s+type\s*[:=\-]?\s*(?:Laboratory|Prescription|Consultation|Discharge|ECG|Imaging)", text, re.IGNORECASE):
        return True
    return False


def _extract_patient_identity(text: str) -> Dict[str, Any]:
    parsed = extract_clinical_metrics_from_text(text)
    metrics = parsed["metrics"]
    identity: Dict[str, Any] = {}

    name_match = re.search(
        r"(?:^|\n)\s*(?:Patient\s+name|Name)\s*[:=\-]?\s*([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3})(?:\s+Patient\s+ID|\s*\n|$)",
        text,
    )
    if not name_match:
        name_match = re.search(
            r"\bPatient\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\s*(?:\(FICTIONAL\)|Patient\s+ID)",
            text,
        )
    if name_match:
        identity["name"] = name_match.group(1).strip()

    pid_match = re.search(r"Patient\s+ID\b\s*[:=\-]?\s*([A-Z0-9\-]{3,32})", text)
    if pid_match:
        identity["externalPatientId"] = pid_match.group(1).strip()

    dob_match = re.search(r"Date\s+of\s+birth\s*[:=\-]?\s*(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|\d{4}-\d{2}-\d{2})", text, re.IGNORECASE)
    if dob_match:
        raw_dob = dob_match.group(1).strip()
        for fmt in ("%d %b %Y", "%d %B %Y", "%Y-%m-%d"):
            try:
                identity["dateOfBirth"] = datetime.strptime(raw_dob, fmt).strftime("%Y-%m-%d")
                break
            except ValueError:
                continue

    for key in ("age", "gender", "heightCm", "weightKg", "bmi", "smoking", "familyHistory"):
        if key in metrics:
            identity[key] = metrics[key]
    if parsed["detectedConditions"]:
        identity["knownConditions"] = parsed["detectedConditions"]
    return identity


def _build_subdocument_from_text(
    filename: str,
    mime_type: str,
    size_bytes: int,
    checksum: str,
    extracted_text: str,
    page_start: Optional[int] = None,
    page_end: Optional[int] = None,
    inline_parts: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    doc_meta_fields = _parse_document_metadata_fields(extracted_text, filename)
    regex_parsed = extract_clinical_metrics_from_text(extracted_text)
    gemini_parsed = _call_gemini_document_extractor(
        inline_parts=inline_parts or [],
        text_snippets=[extracted_text] if extracted_text.strip() else [],
    )

    metrics = dict(regex_parsed["metrics"])
    observations = list(regex_parsed["observations"])
    if page_start is not None:
        for obs in observations:
            obs["sourcePage"] = page_start

    detailed_meds = list(regex_parsed["detailedMedications"])
    detected_medications = list(regex_parsed["detectedMedications"])
    detected_conditions = list(regex_parsed["detectedConditions"])
    summary = ""

    if gemini_parsed:
        if not doc_meta_fields["documentDate"] and isinstance(gemini_parsed.get("documentDate"), str):
            doc_meta_fields["documentDate"] = gemini_parsed["documentDate"][:10]
        if not doc_meta_fields["hospitalOrLabName"] and isinstance(gemini_parsed.get("hospitalOrLabName"), str):
            doc_meta_fields["hospitalOrLabName"] = gemini_parsed["hospitalOrLabName"].strip()[:80]
        if not doc_meta_fields["prescribingDoctor"] and isinstance(gemini_parsed.get("prescribingDoctor"), str):
            doc_meta_fields["prescribingDoctor"] = gemini_parsed["prescribingDoctor"].strip()[:60]

        for key, spec in LAB_PARAMETER_SPECS.items():
            if key not in metrics:
                val = _bounded_float(gemini_parsed.get(key), spec["min"], spec["max"])
                if val is not None:
                    metrics[key] = val
                    obs_entry = {
                        "parameterKey": key,
                        "parameterName": spec["name"],
                        "category": spec["category"],
                        "value": val,
                        "unit": spec["unit"],
                        "normalizedValue": val,
                        "normalizedUnit": spec["unit"],
                        "referenceRangeText": f"{spec.get('refMin', '')} - {spec.get('refMax', '')} {spec['unit']}".strip(),
                        "referenceMin": spec.get("refMin"),
                        "referenceMax": spec.get("refMax"),
                        "status": classify_observation_status(val, spec),
                        "confidence": 0.78,
                    }
                    if page_start is not None:
                        obs_entry["sourcePage"] = page_start
                    observations.append(obs_entry)

        for med in gemini_parsed.get("detectedMedications") or []:
            if isinstance(med, str) and med.strip() and med.strip() not in detected_medications:
                detected_medications.append(med.strip())
                detailed_meds.append(
                    {
                        "name": med.strip(),
                        "genericName": "",
                        "strength": "",
                        "dosage": "",
                        "route": "Oral",
                        "frequency": "",
                        "duration": "",
                        "instructions": "",
                    }
                )

        for cond in gemini_parsed.get("detectedConditions") or []:
            if isinstance(cond, str) and cond.strip() and cond.strip() not in detected_conditions:
                detected_conditions.append(cond.strip())

        if isinstance(gemini_parsed.get("summary"), str):
            summary = gemini_parsed["summary"].strip()

    if not summary:
        summary_parts = []
        if doc_meta_fields["hospitalOrLabName"]:
            summary_parts.append(f"Source: {doc_meta_fields['hospitalOrLabName']}")
        if observations:
            summary_parts.append(f"Extracted {len(observations)} clinical parameter(s)")
        if detailed_meds:
            summary_parts.append(f"Medications: {', '.join(m['name'] for m in detailed_meds[:5])}")
        if detected_conditions:
            summary_parts.append(f"Conditions: {', '.join(detected_conditions[:4])}")
        summary = ". ".join(summary_parts) + "." if summary_parts else "Document parsed."

    needs_manual_verification = len(observations) == 0 and len(detailed_meds) == 0 and doc_meta_fields["documentCategory"] != "consultation_note"
    page_range = (
        f"p.{page_start}" if page_start is not None and (page_end is None or page_end == page_start)
        else (f"p.{page_start}-{page_end}" if page_start is not None else "")
    )

    return {
        "fileName": filename,
        "mimeType": mime_type,
        "sizeBytes": size_bytes,
        "checksumSha256": checksum,
        "documentCategory": doc_meta_fields["documentCategory"],
        "documentDate": doc_meta_fields["documentDate"],
        "hospitalOrLabName": doc_meta_fields["hospitalOrLabName"],
        "prescribingDoctor": doc_meta_fields["prescribingDoctor"],
        "pageRange": page_range,
        "sourcePageStart": page_start,
        "sourcePageEnd": page_end,
        "rawTextPreview": extracted_text[:4000],
        "metrics": metrics,
        "observations": observations,
        "medications": detailed_meds,
        "detectedConditions": detected_conditions,
        "summary": summary[:500],
        "extractionSource": "gemini-vision" if gemini_parsed else "deterministic-parser",
        "verificationStatus": "requires_manual_verification" if needs_manual_verification else "extracted",
    }


def extract_document_packet(
    filename: str,
    content_type: str,
    data: bytes,
    patient_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Extract one or multiple chronological medical subdocuments from an uploaded file.
    Detects PDF packet document boundaries (headings, document dates, types) rather
    than merging unrelated reports or blindly splitting 1-page-per-document.
    """
    ext = _infer_extension(filename, content_type)
    mime_type = _infer_mime_type(ext, content_type)
    file_checksum = hashlib.sha256(data).hexdigest()

    if ext not in PDF_EXTENSIONS:
        single = extract_single_document(filename, content_type, data, patient_context)
        identity = _extract_patient_identity(single.get("rawTextPreview", ""))
        return {
            "isMultiDocumentPacket": False,
            "packetChecksumSha256": file_checksum,
            "patientIdentity": identity,
            "documentCount": 1,
            "documents": [single],
        }

    pages = _extract_pdf_pages(data)
    non_empty_pages = [(idx, txt) for idx, txt in pages if txt.strip()]
    if not non_empty_pages:
        single = extract_single_document(filename, content_type, data, patient_context)
        return {
            "isMultiDocumentPacket": False,
            "packetChecksumSha256": file_checksum,
            "patientIdentity": {},
            "documentCount": 1,
            "documents": [single],
        }

    patient_identity: Dict[str, Any] = {}
    groups: List[List[Tuple[int, str]]] = []
    current_group: List[Tuple[int, str]] = []

    for page_num, page_text in non_empty_pages:
        if _is_packet_cover_page(page_text) and not current_group:
            patient_identity.update(_extract_patient_identity(page_text))
            continue
        if _has_document_boundary_header(page_text):
            if current_group:
                groups.append(current_group)
            current_group = [(page_num, page_text)]
        else:
            current_group.append((page_num, page_text))

    if current_group:
        groups.append(current_group)

    if not groups:
        groups = [non_empty_pages]

    subdocs: List[Dict[str, Any]] = []
    for idx, grp in enumerate(groups, start=1):
        combined_text = "\n".join(f"[Page {p}]\n{t}" for p, t in grp)
        page_start = grp[0][0]
        page_end = grp[-1][0]
        sub_checksum = (
            file_checksum
            if len(groups) == 1
            else hashlib.sha256(f"{file_checksum}:subdoc:{idx}:{page_start}-{page_end}".encode("utf-8")).hexdigest()
        )
        sub_name = filename if len(groups) == 1 else f"{filename} (Doc {idx}, p.{page_start}" + (f"-{page_end})" if page_end != page_start else ")")
        subdoc = _build_subdocument_from_text(
            filename=sub_name,
            mime_type=mime_type,
            size_bytes=len(data),
            checksum=sub_checksum,
            extracted_text=combined_text,
            page_start=page_start,
            page_end=page_end,
        )
        subdocs.append(subdoc)

        # Merge identity fields observed on subdocuments if missing from cover
        sub_id = _extract_patient_identity(combined_text)
        for k, v in sub_id.items():
            if k not in patient_identity and v is not None:
                patient_identity[k] = v

    return {
        "isMultiDocumentPacket": len(subdocs) > 1,
        "packetChecksumSha256": file_checksum,
        "patientIdentity": patient_identity,
        "documentCount": len(subdocs),
        "documents": subdocs,
    }
