"""
Clinical Data Validation Layer (Part 5)
Detects impossible values, implausible warnings, and critical thresholds
without silently discarding or inventing clinical measurements.
"""
from typing import Any, Dict, List, Optional

# (min_possible, max_possible, implausible_low, implausible_high, critical_low, critical_high)
CLINICAL_BOUNDS: Dict[str, Dict[str, Optional[float]]] = {
    "systolicBp": {"min": 40, "max": 300, "implausLow": 65, "implausHigh": 240, "critLow": 70, "critHigh": 180},
    "diastolicBp": {"min": 25, "max": 200, "implausLow": 40, "implausHigh": 140, "critLow": 40, "critHigh": 120},
    "fastingBloodSugar": {"min": 15, "max": 1200, "implausLow": 35, "implausHigh": 600, "critLow": 50, "critHigh": 400},
    "hba1c": {"min": 2.0, "max": 25.0, "implausLow": 3.5, "implausHigh": 18.0, "critLow": None, "critHigh": 12.0},
    "bmi": {"min": 8.0, "max": 95.0, "implausLow": 12.0, "implausHigh": 70.0, "critLow": None, "critHigh": None},
    "creatinine": {"min": 0.1, "max": 35.0, "implausLow": 0.25, "implausHigh": 20.0, "critLow": None, "critHigh": 5.0},
    "egfr": {"min": 1.0, "max": 180.0, "implausLow": 3.0, "implausHigh": 150.0, "critLow": 15.0, "critHigh": None},
    "totalCholesterol": {"min": 40, "max": 1200, "implausLow": 70, "implausHigh": 500, "critLow": None, "critHigh": None},
    "ldl": {"min": 10, "max": 800, "implausLow": 20, "implausHigh": 400, "critLow": None, "critHigh": None},
    "hdl": {"min": 5, "max": 180, "implausLow": 12, "implausHigh": 130, "critLow": None, "critHigh": None},
    "triglycerides": {"min": 15, "max": 5000, "implausLow": 25, "implausHigh": 2000, "critLow": None, "critHigh": 1000},
    "uacr": {"min": 0.1, "max": 10000, "implausLow": None, "implausHigh": 5000, "critLow": None, "critHigh": None},
    "potassium": {"min": 1.0, "max": 10.5, "implausLow": 2.0, "implausHigh": 8.0, "critLow": 2.5, "critHigh": 6.5},
    "weightKg": {"min": 10.0, "max": 400.0, "implausLow": 20.0, "implausHigh": 280.0, "critLow": None, "critHigh": None},
    "heightCm": {"min": 45.0, "max": 270.0, "implausLow": 90.0, "implausHigh": 240.0, "critLow": None, "critHigh": None},
}


def validate_clinical_value(param_key: str, value: Optional[float]) -> Dict[str, Any]:
    if value is None:
        return {"flag": "missing", "requiresUrgentReview": False, "warning": None}

    bounds = CLINICAL_BOUNDS.get(param_key)
    if not bounds:
        return {"flag": "valid", "requiresUrgentReview": False, "warning": None}

    if value < bounds["min"] or value > bounds["max"]:
        return {
            "flag": "impossible",
            "requiresUrgentReview": False,
            "warning": f"{param_key} value {value} is outside physiologically possible bounds ({bounds['min']}–{bounds['max']}); verify extraction.",
        }

    crit_low = bounds.get("critLow")
    crit_high = bounds.get("critHigh")
    if (crit_low is not None and value <= crit_low) or (crit_high is not None and value >= crit_high):
        return {
            "flag": "critical",
            "requiresUrgentReview": True,
            "warning": f"Critical {param_key} result ({value}) requires urgent clinical review.",
        }

    imp_low = bounds.get("implausLow")
    imp_high = bounds.get("implausHigh")
    if (imp_low is not None and value < imp_low) or (imp_high is not None and value > imp_high):
        return {
            "flag": "implausible",
            "requiresUrgentReview": False,
            "warning": f"{param_key} value {value} is unusual/implausible; confirm units and extraction accuracy.",
        }

    return {"flag": "valid", "requiresUrgentReview": False, "warning": None}


def validate_observations(observations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    validated = []
    for obs in observations:
        key = obs.get("parameterKey", "")
        val = obs.get("normalizedValue", obs.get("value"))
        check = validate_clinical_value(key, float(val) if isinstance(val, (int, float)) else None)
        entry = dict(obs)
        entry["validationFlag"] = check["flag"]
        if check["requiresUrgentReview"]:
            entry["status"] = "Critical result requiring urgent review"
        if check["warning"]:
            entry["validationWarning"] = check["warning"]
        validated.append(entry)
    return validated
