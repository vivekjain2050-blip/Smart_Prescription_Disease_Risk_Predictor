"""
FastAPI Microservice Entrypoint for Disease Risk Prediction
Maintained by Member 4 (Branch: member-4-ml-roadmap)
"""
from contextlib import asynccontextmanager
import os
from typing import List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI
from pydantic import BaseModel, Field

from predict import load_prediction_model, predict_disease_risk

load_dotenv()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Preload or auto-train scikit-learn artifact on startup for low-latency inference
    load_prediction_model()
    yield


app = FastAPI(
    title="Smart Prescription Disease Risk Predictor - ML Service",
    version="1.1.0",
    lifespan=lifespan,
)


class HealthMetricsInput(BaseModel):
    age: int = Field(ge=0, le=125)
    gender: Optional[str] = "other"
    bmi: float = Field(ge=10, le=80)
    systolicBp: float = Field(ge=60, le=260)
    diastolicBp: float = Field(ge=40, le=160)
    fastingBloodSugar: float = Field(ge=40, le=600)
    cholesterol: float = Field(ge=80, le=600)
    smoking: Optional[bool] = False
    familyHistory: Optional[bool] = False
    allergies: Optional[List[str]] = None
    chronicConditions: Optional[List[str]] = None


@app.get("/")
def health_check():
    model_loaded = load_prediction_model() is not None
    gemini_enabled = bool(os.getenv("GEMINI_API_KEY", "").strip())
    return {
        "service": "ml-service",
        "status": "online",
        "modelLoaded": model_loaded,
        "geminiEnabled": gemini_enabled,
        "message": "Disease Risk Prediction Service is healthy",
    }


@app.post("/predict")
def predict_risk(metrics: HealthMetricsInput):
    """
    Predict disease risk score & category using trained scikit-learn model,
    enriched with Gemini API recommendations when GEMINI_API_KEY is configured.
    """
    return predict_disease_risk(metrics.model_dump())


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
