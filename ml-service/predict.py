"""
Prediction, Gemini AI recommendation enrichment, and inference helper
Maintained by Member 4 (member-4-ml-roadmap)
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional
import urllib.error
import urllib.request

import joblib

from train import DEFAULT_MODEL_PATH, train_model

_MODEL_CACHE: Optional[Dict[str, Any]] = None


def load_prediction_model(model_path: str | Path = DEFAULT_MODEL_PATH) -> Optional[Dict[str, Any]]:
    """Load the serialized scikit-learn pipeline artifact if present."""
    global _MODEL_CACHE
    if _MODEL_CACHE is not None:
        return _MODEL_CACHE

    resolved_path = Path(model_path)
    if not resolved_path.exists():
        try:
            _MODEL_CACHE = train_model(model_path=resolved_path)
            return _MODEL_CACHE
        except Exception as exc:
            print(f"[ML Warning] Failed to auto-train model: {type(exc).__name__}")
            return None

    try:
        _MODEL_CACHE = joblib.load(resolved_path)
        return _MODEL_CACHE
    except Exception as exc:
        print(f"[ML Warning] Failed to load model artifact: {type(exc).__name__}")
        return None


def determine_primary_disease(metrics: Dict[str, Any]) -> str:
    """Identify the primary clinical domain from verified vitals and document context without inventing missing values."""
    sugar = float(metrics["fastingBloodSugar"]) if metrics.get("fastingBloodSugar") is not None else None
    sbp = float(metrics["systolicBp"]) if metrics.get("systolicBp") is not None else None
    dbp = float(metrics["diastolicBp"]) if metrics.get("diastolicBp") is not None else None
    chol = float(metrics["cholesterol"]) if metrics.get("cholesterol") is not None else None
    bmi = float(metrics["bmi"]) if metrics.get("bmi") is not None else None

    context_text = " ".join(
        list(metrics.get("detectedConditions") or [])
        + list(metrics.get("chronicConditions") or [])
        + list(metrics.get("detectedMedications") or [])
    ).lower()

    diabetes_signal = 0.0
    if sugar is not None:
        diabetes_signal += (sugar - 95.0) / 30.0
    if bmi is not None:
        diabetes_signal += (bmi - 25.0) / 10.0

    cardio_signal = 0.0
    if sbp is not None:
        cardio_signal += (sbp - 120.0) / 20.0
    if dbp is not None:
        cardio_signal += (dbp - 80.0) / 12.0
    if chol is not None:
        cardio_signal += (chol - 190.0) / 40.0

    if any(k in context_text for k in ("diabetes", "t2dm", "metformin", "insulin", "glimepiride")):
        diabetes_signal += 1.3
    if any(
        k in context_text
        for k in ("hypertension", "cardio", "amlodipine", "telmisartan", "losartan", "atorvastatin", "aspirin")
    ):
        cardio_signal += 1.3

    if diabetes_signal >= 1.2 and cardio_signal >= 1.2:
        return "Type 2 Diabetes & Cardiovascular Risk"
    if diabetes_signal > cardio_signal and ((sugar is not None and sugar >= 100) or diabetes_signal >= 1.0):
        return "Type 2 Diabetes & Glycemic Risk"
    if (sbp is not None and sbp >= 130) or (dbp is not None and dbp >= 85) or (chol is not None and chol >= 200) or cardio_signal >= 1.0:
        return "Hypertension & Cardiovascular Risk"
    return "General Preventive Health Assessment"


def build_clinical_recommendations(
    metrics: Dict[str, Any], _risk_category: str = "Structured Assessment"
) -> Dict[str, Any]:
    """Generate evidence-aligned fallback lab tests and monitoring steps from verified non-null metrics."""
    sugar = float(metrics["fastingBloodSugar"]) if metrics.get("fastingBloodSugar") is not None else None
    sbp = float(metrics["systolicBp"]) if metrics.get("systolicBp") is not None else None
    dbp = float(metrics["diastolicBp"]) if metrics.get("diastolicBp") is not None else None
    chol = float(metrics["cholesterol"]) if metrics.get("cholesterol") is not None else None
    bmi = float(metrics["bmi"]) if metrics.get("bmi") is not None else None
    smoking = metrics.get("smoking") is True

    tests: List[Dict[str, str]] = []
    if sugar is not None and sugar >= 100:
        tests.append(
            {
                "testName": "HbA1c (Glycated Hemoglobin)",
                "purpose": "Evaluate 3-month average blood glucose control given elevated fasting glucose.",
            }
        )
    else:
        tests.append(
            {
                "testName": "Fasting Blood Glucose & HbA1c Baseline",
                "purpose": "Confirm baseline glycemic stability during routine preventive screening.",
            }
        )

    if (chol is not None and chol >= 200) or (bmi is not None and bmi >= 25):
        tests.append(
            {
                "testName": "Complete Lipid Profile (LDL, HDL, Triglycerides)",
                "purpose": "Quantify atherogenic lipid fractions to guide dietary or medical lipid control.",
            }
        )
    else:
        tests.append(
            {
                "testName": "Standard Lipid Panel",
                "purpose": "Monitor cholesterol balance as part of preventive cardiovascular care.",
            }
        )

    if (sbp is not None and sbp >= 130) or (dbp is not None and dbp >= 85):
        tests.append(
            {
                "testName": "Renal Function Panel & Serum Electrolytes",
                "purpose": "Assess kidney function and screen for hypertension-related target-organ strain.",
            }
        )

    bp_note = (
        "log home blood pressure twice daily and reduce sodium intake"
        if (sbp is not None and sbp >= 130) or (dbp is not None and dbp >= 85)
        else "check resting blood pressure during clinic visits"
    )
    sugar_note = (
        "monitor fasting glucose weekly and prioritize low-glycemic meals"
        if sugar is not None and sugar >= 100
        else "maintain balanced carbohydrate intake and regular meal timing"
    )
    smoke_note = " Enroll in a structured smoking cessation program." if smoking else ""

    roadmap = {
        "threeMonth": f"Review verified findings with your clinician; {bp_note}, and {sugar_note}.{smoke_note}",
        "sixMonth": "Re-evaluate longitudinal laboratory trends and preventive care targets with your healthcare provider.",
        "oneYear": "Complete annual comprehensive preventive health review and recalculate eligible risk models.",
    }

    return {"suggestedLabTests": tests, "roadmap": roadmap}


def generate_gemini_recommendations(
    metrics: Dict[str, Any],
    disease: str,
    risk_score: Any,
    risk_category: str,
) -> Optional[Dict[str, Any]]:
    """
    Optionally call Google Gemini API (when GEMINI_API_KEY is configured) to generate
    tailored diagnostic lab test recommendations and a preventive roadmap.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None

    model_name = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    endpoint = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model_name}:generateContent?key={api_key}"
    )

    allergies = ", ".join(metrics.get("allergies") or []) or "None reported"
    conditions = ", ".join(metrics.get("chronicConditions") or []) or "None reported"
    medications = ", ".join(metrics.get("detectedMedications") or []) or "None reported"

    prompt = (
        "You are a clinical preventive-health decision-support assistant. "
        "Given the verified patient metrics below (note: 'None' means unavailable — never invent missing numbers), "
        "return STRICT JSON with two keys:\n"
        "1. \"suggestedLabTests\": array of 2 to 4 objects, each with \"testName\" and \"purpose\" (concise 1-sentence reason).\n"
        "2. \"roadmap\": object with keys \"threeMonth\", \"sixMonth\", \"oneYear\" (each a concise actionable preventive plan).\n"
        "Do not prescribe specific drug dosages.\n\n"
        f"Patient Context: Age={metrics.get('age')}, Gender={metrics.get('gender')}, "
        f"BMI={metrics.get('bmi')}, BP={metrics.get('systolicBp')}/{metrics.get('diastolicBp')} mmHg, "
        f"FastingBloodSugar={metrics.get('fastingBloodSugar')} mg/dL, Cholesterol={metrics.get('cholesterol')} mg/dL, "
        f"Smoking={metrics.get('smoking')}, FamilyHistory={metrics.get('familyHistory')}, "
        f"Allergies=[{allergies}], ChronicConditions=[{conditions}], Medications=[{medications}].\n"
        f"Domain Focus: {disease}, Assessment Type: {risk_category}."
    )

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
        },
    }

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        text = (
            body.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "")
        )
        if not text:
            return None

        parsed = json.loads(text)
        tests = parsed.get("suggestedLabTests")
        roadmap = parsed.get("roadmap")

        if (
            not isinstance(tests, list)
            or len(tests) == 0
            or not all(
                isinstance(t, dict)
                and isinstance(t.get("testName"), str)
                and isinstance(t.get("purpose"), str)
                for t in tests
            )
        ):
            return None

        if not isinstance(roadmap, dict) or not all(
            isinstance(roadmap.get(k), str) and roadmap.get(k).strip()
            for k in ("threeMonth", "sixMonth", "oneYear")
        ):
            return None

        return {
            "suggestedLabTests": [
                {"testName": t["testName"].strip(), "purpose": t["purpose"].strip()}
                for t in tests[:5]
            ],
            "roadmap": {
                "threeMonth": roadmap["threeMonth"].strip(),
                "sixMonth": roadmap["sixMonth"].strip(),
                "oneYear": roadmap["oneYear"].strip(),
            },
        }
    except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError) as exc:
        print(f"[Gemini Fallback] Using clinical guideline fallback ({type(exc).__name__})")
        return None


def predict_disease_risk(metrics: Dict[str, Any]) -> Dict[str, Any]:
    """
    Generate structured clinical assessment and guideline-aligned recommendations
    without fabricating unvalidated numerical risk percentages or substituting missing defaults.
    """
    disease = determine_primary_disease(metrics)
    risk_category = "Structured Assessment"
    risk_score = None

    gemini_result = generate_gemini_recommendations(metrics, disease, "N/A", risk_category)
    if gemini_result is not None:
        recommendations = gemini_result
        source = "clinical-structured+gemini"
    else:
        recommendations = build_clinical_recommendations(metrics, risk_category)
        source = "clinical-structured-rules"

    return {
        "disease": disease,
        "riskScore": risk_score,
        "riskCategory": risk_category,
        "predictionSource": source,
        "suggestedLabTests": recommendations["suggestedLabTests"],
        "roadmap": recommendations["roadmap"],
    }
