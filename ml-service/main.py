"""
FastAPI Microservice Entrypoint for Disease Risk Prediction & Document Analysis
Maintained by Member 4 (Branch: member-4-ml-roadmap)
"""
from contextlib import asynccontextmanager
import json
import os
from typing import List, Optional, Tuple

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

from document_extractor import (
    DocumentExtractionError,
    extract_document_packet,
    extract_from_uploaded_files,
    extract_single_document,
)
from five_year_risk import evaluate_five_year_progression
from predict import load_prediction_model, predict_disease_risk

load_dotenv()

MAX_UPLOAD_FILES = 5
MAX_FILE_BYTES = 10 * 1024 * 1024  # 10 MB per file


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Preload or auto-train scikit-learn artifact on startup for low-latency inference
    load_prediction_model()
    yield


app = FastAPI(
    title="Smart Prescription Disease Risk Predictor - ML Service",
    version="1.2.0",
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


@app.post("/extract-document")
async def extract_clinical_document(
    file: UploadFile = File(...),
    patientContext: Optional[str] = Form(default=None),
):
    """
    Extract structured metadata, multi-panel observations, and medications from a single
    clinical document without inventing missing numerical results.
    """
    parsed_context = {}
    if patientContext:
        try:
            loaded = json.loads(patientContext)
            if isinstance(loaded, dict):
                parsed_context = loaded
        except json.JSONDecodeError:
            parsed_context = {}

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="Uploaded file exceeds the 10 MB limit.")

    try:
        return extract_single_document(
            file.filename or "document",
            file.content_type or "",
            content,
            parsed_context,
        )
    except DocumentExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/extract-packet")
async def extract_clinical_document_packet(
    file: UploadFile = File(...),
    patientContext: Optional[str] = Form(default=None),
):
    """
    Extract one or multiple chronological subdocuments from a clinical document or multi-document PDF packet.
    """
    parsed_context = {}
    if patientContext:
        try:
            loaded = json.loads(patientContext)
            if isinstance(loaded, dict):
                parsed_context = loaded
        except json.JSONDecodeError:
            parsed_context = {}

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(status_code=400, detail="Uploaded file exceeds the 10 MB limit.")

    try:
        return extract_document_packet(
            file.filename or "document",
            file.content_type or "",
            content,
            parsed_context,
        )
    except DocumentExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/five-year-risk")
def five_year_risk_assessment(patient_state: dict):
    """
    Evaluate 5-year disease progression models with strict eligibility and missing-data rules.
    """
    return evaluate_five_year_progression(patient_state or {})


@app.post("/predict-from-documents")
async def predict_risk_from_documents(
    files: List[UploadFile] = File(...),
    patientContext: Optional[str] = Form(default=None),
):
    """
    Extract clinical vitals, medications, and diagnoses from uploaded
    PDF, DOCX/DOC, JPEG/PNG photos, or TXT files, then run ML risk prediction.
    """
    if not files or len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Upload between 1 and {MAX_UPLOAD_FILES} clinical document files.",
        )

    parsed_context = {}
    if patientContext:
        try:
            loaded = json.loads(patientContext)
            if isinstance(loaded, dict):
                parsed_context = loaded
        except json.JSONDecodeError:
            parsed_context = {}

    file_tuples: List[Tuple[str, str, bytes]] = []
    for upload in files:
        content = await upload.read()
        if not content:
            raise HTTPException(
                status_code=400,
                detail=f"Uploaded file '{upload.filename or 'file'}' is empty.",
            )
        if len(content) > MAX_FILE_BYTES:
            raise HTTPException(
                status_code=400,
                detail=f"Uploaded file '{upload.filename or 'file'}' exceeds the 10 MB limit.",
            )
        file_tuples.append(
            (upload.filename or "document", upload.content_type or "", content)
        )

    try:
        extracted = extract_from_uploaded_files(file_tuples, parsed_context)
    except DocumentExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    metrics = extracted["metrics"]
    prediction = predict_disease_risk(metrics)

    return {
        **prediction,
        "extractedMetrics": {
            "age": metrics["age"],
            "gender": metrics["gender"],
            "bmi": metrics["bmi"],
            "systolicBp": metrics["systolicBp"],
            "diastolicBp": metrics["diastolicBp"],
            "fastingBloodSugar": metrics["fastingBloodSugar"],
            "cholesterol": metrics["cholesterol"],
            "smoking": bool(metrics.get("smoking")),
            "familyHistory": bool(metrics.get("familyHistory")),
        },
        "documentMetadata": extracted["documentMetadata"],
    }


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
