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

from preprocess import (
    compute_clinical_risk_score,
    metrics_to_dataframe,
    score_to_category,
)
from train import DEFAULT_MODEL_PATH, train_model

_MODEL_CACHE: Optional[Dict[str, Any]] = None

ALLOWED_CATEGORIES = {"Low", "Moderate", "High"}


def load_prediction_model(model_path: str | Path = DEFAULT_MODEL_PATH) -> Optional[Dict[str, Any]]:
    """Load the serialized scikit-learn pipeline artifact, training automatically if absent."""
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
    """Identify the dominant cardiometabolic risk domain from clinical vitals and document context."""
    sugar = float(metrics["fastingBloodSugar"])
    sbp = float(metrics["systolicBp"])
    dbp = float(metrics["diastolicBp"])
    chol = float(metrics["cholesterol"])
    bmi = float(metrics["bmi"])

    context_text = " ".join(
        list(metrics.get("detectedConditions") or [])
        + list(metrics.get("chronicConditions") or [])
        + list(metrics.get("detectedMedications") or [])
    ).lower()

    diabetes_signal = (sugar - 95.0) / 30.0 + (bmi - 25.0) / 10.0
    cardio_signal = (sbp - 120.0) / 20.0 + (dbp - 80.0) / 12.0 + (chol - 190.0) / 40.0

    if any(k in context_text for k in ("diabetes", "t2dm", "metformin", "insulin", "glimepiride")):
        diabetes_signal += 1.3
    if any(
        k in context_text
        for k in ("hypertension", "cardio", "amlodipine", "telmisartan", "losartan", "atorvastatin", "aspirin")
    ):
        cardio_signal += 1.3

    if diabetes_signal >= 1.2 and cardio_signal >= 1.2:
        return "Type 2 Diabetes & Cardiovascular Risk"
    if diabetes_signal > cardio_signal and (sugar >= 100 or diabetes_signal >= 1.0):
        return "Type 2 Diabetes & Glycemic Risk"
    if sbp >= 130 or dbp >= 85 or chol >= 200 or cardio_signal >= 1.0:
        return "Hypertension & Cardiovascular Risk"
    return "Cardiometabolic Wellness Profile"


def build_clinical_recommendations(
    metrics: Dict[str, Any], risk_category: str
) -> Dict[str, Any]:
    """Generate evidence-aligned fallback lab tests and a 3/6/12-month monitoring roadmap."""
    sugar = float(metrics["fastingBloodSugar"])
    sbp = float(metrics["systolicBp"])
    dbp = float(metrics["diastolicBp"])
    chol = float(metrics["cholesterol"])
    bmi = float(metrics["bmi"])
    smoking = bool(metrics.get("smoking"))

    tests: List[Dict[str, str]] = []
    if sugar >= 100:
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

    if chol >= 200 or bmi >= 25:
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

    if sbp >= 130 or dbp >= 85:
        tests.append(
            {
                "testName": "Renal Function Panel & Serum Electrolytes",
                "purpose": "Assess kidney function and screen for hypertension-related target-organ strain.",
            }
        )

    if risk_category == "High":
        tests.append(
            {
                "testName": "12-Lead Resting ECG",
                "purpose": "Screen baseline cardiac rhythm and electrical activity for elevated risk.",
            }
        )

    bp_note = (
        "log home blood pressure twice daily and reduce sodium intake"
        if sbp >= 130 or dbp >= 85
        else "check resting blood pressure monthly"
    )
    sugar_note = (
        "monitor fasting glucose weekly and prioritize low-glycemic meals"
        if sugar >= 100
        else "maintain balanced carbohydrate intake and regular meal timing"
    )
    smoke_note = " Enroll in a structured smoking cessation program." if smoking else ""

    if risk_category == "High":
        roadmap = {
            "threeMonth": f"Schedule physician review within 2-4 weeks; {bp_note}, and {sugar_note}.{smoke_note}",
            "sixMonth": "Repeat HbA1c and fasting lipid panel to measure response to treatment and lifestyle adjustments.",
            "oneYear": "Complete comprehensive cardiometabolic evaluation, renal screening, and annual preventive checkup.",
        }
    elif risk_category == "Moderate":
        roadmap = {
            "threeMonth": f"Adopt 150 minutes/week of moderate aerobic activity; {bp_note} and {sugar_note}.{smoke_note}",
            "sixMonth": "Re-evaluate BMI, blood pressure trend, and repeat fasting glucose/lipid screening with your clinician.",
            "oneYear": "Conduct annual comprehensive metabolic panel and update longitudinal disease risk profile.",
        }
    else:
        roadmap = {
            "threeMonth": f"Maintain balanced nutrition, hydration, and regular physical activity; {bp_note}.{smoke_note}",
            "sixMonth": "Review weight, blood pressure, and preventive wellness habits during mid-year check-in.",
            "oneYear": "Complete annual preventive blood panel (fasting glucose and lipid profile) to sustain low risk.",
        }

    return {"suggestedLabTests": tests, "roadmap": roadmap}


def generate_gemini_recommendations(
    metrics: Dict[str, Any],
    disease: str,
    risk_score: float,
    risk_category: str,
) -> Optional[Dict[str, Any]]:
    """
    Optionally call Google Gemini API (when GEMINI_API_KEY is configured) to generate
    tailored diagnostic lab test recommendations and a 3/6/12-month preventive roadmap.
    Returns None when unconfigured or on error so the caller falls back safely.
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
        "Given the patient metrics and ML risk prediction below, return STRICT JSON with two keys:\n"
        "1. \"suggestedLabTests\": array of 2 to 4 objects, each with \"testName\" and \"purpose\" (concise 1-sentence reason).\n"
        "2. \"roadmap\": object with keys \"threeMonth\", \"sixMonth\", \"oneYear\" (each a concise actionable preventive plan).\n"
        "Do not prescribe specific drug dosages; recommend consulting a clinician for High risk.\n\n"
        f"Patient Context: Age={metrics.get('age')}, Gender={metrics.get('gender')}, "
        f"BMI={metrics.get('bmi')}, BP={metrics.get('systolicBp')}/{metrics.get('diastolicBp')} mmHg, "
        f"FastingBloodSugar={metrics.get('fastingBloodSugar')} mg/dL, Cholesterol={metrics.get('cholesterol')} mg/dL, "
        f"Smoking={bool(metrics.get('smoking'))}, FamilyHistory={bool(metrics.get('familyHistory'))}, "
        f"Allergies=[{allergies}], ChronicConditions=[{conditions}], Medications=[{medications}].\n"
        f"ML Prediction: DiseaseFocus={disease}, RiskScore={risk_score}/100, RiskCategory={risk_category}."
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
    Run scikit-learn risk classification + clinical continuous score calibration,
    then enrich lab tests and 3/6/12-month roadmap via Gemini API if configured.
    """
    clinical_score = compute_clinical_risk_score(
        age=float(metrics.get("age", 35)),
        bmi=float(metrics["bmi"]),
        systolic_bp=float(metrics["systolicBp"]),
        diastolic_bp=float(metrics["diastolicBp"]),
        fasting_blood_sugar=float(metrics["fastingBloodSugar"]),
        cholesterol=float(metrics["cholesterol"]),
        smoking=bool(metrics.get("smoking")),
        family_history=bool(metrics.get("familyHistory")),
    )

    model_artifact = load_prediction_model()
    ml_used = False
    risk_score = clinical_score
    risk_category = score_to_category(clinical_score)

    if model_artifact and "pipeline" in model_artifact:
        try:
            pipeline = model_artifact["pipeline"]
            features_df = metrics_to_dataframe(metrics)
            proba = pipeline.predict_proba(features_df)[0]
            classes = list(model_artifact.get("classes") or pipeline.classes_)
            class_probs = {str(cls): float(p) for cls, p in zip(classes, proba)}

            # Expected risk score from model class probabilities (Low=20, Moderate=50, High=82)
            expected_ml_score = (
                class_probs.get("Low", 0.0) * 20.0
                + class_probs.get("Moderate", 0.0) * 50.0
                + class_probs.get("High", 0.0) * 82.0
            )
            blended_score = round(0.65 * expected_ml_score + 0.35 * clinical_score, 1)
            risk_score = float(max(2.0, min(98.0, blended_score)))

            predicted_cls = str(pipeline.predict(features_df)[0])
            risk_category = (
                predicted_cls if predicted_cls in ALLOWED_CATEGORIES else score_to_category(risk_score)
            )
            ml_used = True
        except Exception as exc:
            print(f"[ML Warning] Inference fallback triggered: {type(exc).__name__}")

    # Incorporate documented prescription/condition burden when vitals alone are partially baseline
    doc_conditions = metrics.get("detectedConditions") or []
    doc_meds = metrics.get("detectedMedications") or []
    if doc_conditions or doc_meds:
        clinical_burden_boost = min(18.0, len(doc_conditions) * 6.0 + len(doc_meds) * 2.5)
        risk_score = float(max(2.0, min(98.0, round(risk_score + clinical_burden_boost, 1))))
        risk_category = score_to_category(risk_score)

    disease = determine_primary_disease(metrics)
    gemini_result = generate_gemini_recommendations(metrics, disease, risk_score, risk_category)

    if gemini_result is not None:
        recommendations = gemini_result
        source = "scikit-learn+gemini" if ml_used else "clinical-rules+gemini"
    else:
        recommendations = build_clinical_recommendations(metrics, risk_category)
        source = "scikit-learn+clinical-rules" if ml_used else "clinical-rules"

    return {
        "disease": disease,
        "riskScore": risk_score,
        "riskCategory": risk_category,
        "predictionSource": source,
        "suggestedLabTests": recommendations["suggestedLabTests"],
        "roadmap": recommendations["roadmap"],
    }
