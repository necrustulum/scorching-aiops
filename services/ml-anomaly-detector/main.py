from fastapi import FastAPI
from pydantic import BaseModel
import numpy as np
from sklearn.ensemble import IsolationForest
import joblib
import os

app = FastAPI(title="ML Anomaly Detector")

# Загрузка модели (при старте генерируем синтетическую)
MODEL_PATH = "/app/model.pkl"

class ServiceMetrics(BaseModel):
    service_name: str
    p99_latency: float
    error_rate: float
    cpu_usage: float
    memory_usage: float

class AnomalyResponse(BaseModel):
    service_name: str
    is_anomaly: bool
    anomaly_score: float
    confidence: float

def train_model():
    """Синтетическая тренировка (в проде используй реальные данные)"""
    np.random.seed(42)
    # Нормальные примеры
    X_train = np.random.normal(loc=[150, 0.02, 0.4, 0.5], scale=[30, 0.005, 0.1, 0.1], size=(1000, 4))
    model = IsolationForest(contamination=0.05, random_state=42)
    model.fit(X_train)
    joblib.dump(model, MODEL_PATH)
    return model

if os.path.exists(MODEL_PATH):
    model = joblib.load(MODEL_PATH)
else:
    model = train_model()

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/predict", response_model=AnomalyResponse)
def predict(metrics: ServiceMetrics):
    X = np.array([[
        metrics.p99_latency,
        metrics.error_rate,
        metrics.cpu_usage,
        metrics.memory_usage
    ]])
    
    prediction = model.predict(X)[0]  # -1 = anomaly, 1 = normal
    score = model.score_samples(X)[0]
    
    is_anomaly = prediction == -1
    # confidence = 1 - нормализованный score (чем меньше score, тем больше уверенность в аномалии)
    confidence = min(1.0, max(0.0, 1.0 + score / 0.5))
    
    return AnomalyResponse(
        service_name=metrics.service_name,
        is_anomaly=is_anomaly,
        anomaly_score=float(score),
        confidence=confidence if is_anomaly else 1.0 - confidence
    )

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
