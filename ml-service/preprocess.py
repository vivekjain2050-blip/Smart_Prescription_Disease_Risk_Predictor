"""
Dataset preprocessing & synthetic clinical dataset generator
Maintained by Member 4 (member-4-ml-roadmap)
"""
from typing import Dict, List
import numpy as np
import pandas as pd

FEATURE_COLUMNS: List[str] = [
    "age",
    "gender_encoded",
    "bmi",
    "systolicBp",
    "diastolicBp",
    "fastingBloodSugar",
    "cholesterol",
    "smoking",
    "familyHistory",
]

RISK_LABELS: List[str] = ["Low", "Moderate", "High"]

GENDER_ENCODING: Dict[str, int] = {
    "male": 1,
    "female": 0,
    "other": 2,
}


def encode_gender(gender: str | None) -> int:
    """Encode gender string into a deterministic numeric feature."""
    if not gender or not isinstance(gender, str):
        return GENDER_ENCODING["other"]
    return GENDER_ENCODING.get(gender.strip().lower(), GENDER_ENCODING["other"])


def clean_data(df: pd.DataFrame) -> pd.DataFrame:
    """Preprocess and clean the raw disease dataset."""
    cleaned = df.dropna().copy()
    if "gender" in cleaned.columns and "gender_encoded" not in cleaned.columns:
        cleaned["gender_encoded"] = cleaned["gender"].map(encode_gender)
    for col in ("smoking", "familyHistory"):
        if col in cleaned.columns:
            cleaned[col] = cleaned[col].astype(int)
    return cleaned


def metrics_to_dataframe(metrics: Dict) -> pd.DataFrame:
    """Convert a validated HealthMetricsInput payload dict into a single-row model DataFrame."""
    row = {
        "age": float(metrics.get("age", 35)),
        "gender_encoded": float(encode_gender(metrics.get("gender"))),
        "bmi": float(metrics["bmi"]),
        "systolicBp": float(metrics["systolicBp"]),
        "diastolicBp": float(metrics["diastolicBp"]),
        "fastingBloodSugar": float(metrics["fastingBloodSugar"]),
        "cholesterol": float(metrics["cholesterol"]),
        "smoking": float(1 if metrics.get("smoking") else 0),
        "familyHistory": float(1 if metrics.get("familyHistory") else 0),
    }
    return pd.DataFrame([row], columns=FEATURE_COLUMNS)


def compute_clinical_risk_score(
    *,
    age: float,
    bmi: float,
    systolic_bp: float,
    diastolic_bp: float,
    fasting_blood_sugar: float,
    cholesterol: float,
    smoking: bool,
    family_history: bool,
) -> float:
    """
    Calculate a continuous 0-100 cardiometabolic & diabetes risk index
    using established clinical risk thresholds (ADA / AHA style ranges).
    """
    score = 8.0

    # Age contribution
    if age >= 65:
        score += 18.0
    elif age >= 50:
        score += 13.0
    elif age >= 35:
        score += 6.0

    # Fasting blood sugar (mg/dL): normal < 100, prediabetes 100-125, diabetes >= 126
    if fasting_blood_sugar >= 160:
        score += 28.0
    elif fasting_blood_sugar >= 126:
        score += 22.0
    elif fasting_blood_sugar >= 100:
        score += 12.0

    # Blood pressure (mmHg): normal < 120/80, elevated 120-129/<80, stage 1 130-139/80-89, stage 2 >= 140/90
    if systolic_bp >= 160 or diastolic_bp >= 100:
        score += 24.0
    elif systolic_bp >= 140 or diastolic_bp >= 90:
        score += 18.0
    elif systolic_bp >= 130 or diastolic_bp >= 80:
        score += 10.0
    elif systolic_bp >= 120:
        score += 4.0

    # BMI: overweight 25-29.9, obese >= 30
    if bmi >= 35:
        score += 14.0
    elif bmi >= 30:
        score += 11.0
    elif bmi >= 25:
        score += 6.0

    # Total cholesterol (mg/dL): borderline 200-239, high >= 240
    if cholesterol >= 240:
        score += 14.0
    elif cholesterol >= 200:
        score += 8.0

    if smoking:
        score += 10.0
    if family_history:
        score += 8.0

    return float(max(2.0, min(98.0, round(score, 1))))


def score_to_category(risk_score: float) -> str:
    if risk_score >= 65.0:
        return "High"
    if risk_score >= 35.0:
        return "Moderate"
    return "Low"


def generate_synthetic_clinical_dataset(
    n_samples: int = 2500, random_state: int = 42
) -> pd.DataFrame:
    """
    Generate a reproducible synthetic clinical dataset for training the
    cardiometabolic & Type 2 diabetes risk classifier without requiring external data downloads.
    """
    rng = np.random.default_rng(random_state)

    ages = rng.integers(18, 86, size=n_samples)
    genders = rng.choice(["male", "female", "other"], size=n_samples, p=[0.48, 0.48, 0.04])
    bmis = np.clip(rng.normal(26.5, 5.2, size=n_samples), 16.0, 48.0).round(1)
    systolic_bps = np.clip(
        112 + (ages - 30) * 0.45 + (bmis - 24) * 0.9 + rng.normal(0, 12, size=n_samples),
        88,
        210,
    ).round(0)
    diastolic_bps = np.clip(
        systolic_bps * 0.62 + rng.normal(0, 6, size=n_samples),
        55,
        130,
    ).round(0)
    fasting_sugars = np.clip(
        88 + (bmis - 23) * 1.6 + (ages - 30) * 0.35 + rng.normal(0, 22, size=n_samples),
        65,
        320,
    ).round(0)
    cholesterols = np.clip(
        175 + (ages - 30) * 0.55 + (bmis - 24) * 1.5 + rng.normal(0, 28, size=n_samples),
        110,
        360,
    ).round(0)
    smoking = rng.choice([0, 1], size=n_samples, p=[0.78, 0.22])
    family_history = rng.choice([0, 1], size=n_samples, p=[0.68, 0.32])

    risk_categories: List[str] = []
    risk_scores: List[float] = []

    for i in range(n_samples):
        base_score = compute_clinical_risk_score(
            age=float(ages[i]),
            bmi=float(bmis[i]),
            systolic_bp=float(systolic_bps[i]),
            diastolic_bp=float(diastolic_bps[i]),
            fasting_blood_sugar=float(fasting_sugars[i]),
            cholesterol=float(cholesterols[i]),
            smoking=bool(smoking[i]),
            family_history=bool(family_history[i]),
        )
        noisy_score = float(max(2.0, min(98.0, base_score + rng.normal(0, 2.5))))
        risk_scores.append(round(noisy_score, 1))
        risk_categories.append(score_to_category(noisy_score))

    df = pd.DataFrame(
        {
            "age": ages,
            "gender": genders,
            "gender_encoded": [encode_gender(g) for g in genders],
            "bmi": bmis,
            "systolicBp": systolic_bps,
            "diastolicBp": diastolic_bps,
            "fastingBloodSugar": fasting_sugars,
            "cholesterol": cholesterols,
            "smoking": smoking,
            "familyHistory": family_history,
            "riskScore": risk_scores,
            "riskCategory": risk_categories,
        }
    )
    return clean_data(df)
