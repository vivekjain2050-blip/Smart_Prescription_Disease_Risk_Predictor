"""
Model training pipeline
Maintained by Member 4 (member-4-ml-roadmap)
"""
from pathlib import Path
import joblib
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, classification_report
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from preprocess import (
    FEATURE_COLUMNS,
    RISK_LABELS,
    clean_data,
    generate_synthetic_clinical_dataset,
)

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_MODEL_PATH = BASE_DIR / "models" / "risk_model.joblib"
DEFAULT_DATASET_PATH = BASE_DIR / "dataset" / "synthetic_health_risk.csv"


def train_model(
    model_path: str | Path = DEFAULT_MODEL_PATH,
    dataset_path: str | Path = DEFAULT_DATASET_PATH,
):
    """Train the disease risk classifier on synthetic clinical data and save artifacts."""
    model_file = Path(model_path)
    dataset_file = Path(dataset_path)
    model_file.parent.mkdir(parents=True, exist_ok=True)
    dataset_file.parent.mkdir(parents=True, exist_ok=True)

    df = generate_synthetic_clinical_dataset(n_samples=2500, random_state=42)
    df = clean_data(df)
    df.to_csv(dataset_file, index=False)

    X = df[FEATURE_COLUMNS]
    y = df["riskCategory"]

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    pipeline = Pipeline(
        steps=[
            ("scaler", StandardScaler()),
            (
                "classifier",
                RandomForestClassifier(
                    n_estimators=140,
                    max_depth=12,
                    min_samples_leaf=3,
                    random_state=42,
                    n_jobs=-1,
                ),
            ),
        ]
    )
    pipeline.fit(X_train, y_train)

    y_pred = pipeline.predict(X_test)
    accuracy = accuracy_score(y_test, y_pred)

    artifact = {
        "pipeline": pipeline,
        "feature_columns": FEATURE_COLUMNS,
        "classes": list(pipeline.classes_) if hasattr(pipeline, "classes_") else RISK_LABELS,
        "accuracy": round(float(accuracy), 4),
    }
    joblib.dump(artifact, model_file)

    print(f"[ML Train] Saved trained model to {model_file} (test accuracy: {accuracy:.4f})")
    print(classification_report(y_test, y_pred, zero_division=0))
    return artifact


if __name__ == "__main__":
    train_model()
