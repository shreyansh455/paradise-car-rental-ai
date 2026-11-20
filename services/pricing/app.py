"""
Paradise pricing service: serves a bounded demand multiplier to the API.

    uvicorn app:app --host 127.0.0.1 --port 8100

Internal only: bind to localhost or a private network, never the public internet.
The API calls POST /v1/demand-factor and falls back to rules-only pricing on any error.
"""
from __future__ import annotations

import os
from datetime import timedelta
from pathlib import Path

import pandas as pd
from fastapi import FastAPI
from pydantic import BaseModel, Field

from pipeline import FEATURES, demand_multiplier, load, to_day

ARTIFACTS = Path(os.environ.get("PRICING_ARTIFACTS", Path(__file__).parent / "artifacts"))
app = FastAPI(title="Paradise pricing", docs_url=None, redoc_url=None)
_model, _card = load(ARTIFACTS)


class DemandRequest(BaseModel):
    vehicle_id: str = Field(max_length=64)
    category: str = Field(max_length=20)
    city: str = Field(max_length=32)
    pickup_date: str
    drop_date: str


@app.get("/health")
def health():
    return {"ok": True, "model_active": bool(_card and _card.active)}


@app.post("/v1/demand-factor")
def demand_factor(req: DemandRequest):
    if _model is None or _card is None or not _card.active:
        return {"active": False, "multiplier": 1.0, "note": _card.reason if _card else "Demand model has not been trained yet; prices use published rules only."}

    start, end = to_day(req.pickup_date), to_day(req.drop_date)
    days = [start + timedelta(days=i) for i in range(max(1, (end - start).days))][:30]
    rows = pd.DataFrame(
        {
            "weekday": [d.weekday() for d in days],
            "month": [d.month for d in days],
            "is_weekend": [int(d.weekday() in (4, 5, 6)) for d in days],
            "event_multiplier": 1.0,
            "searches_7d": 0.0,
            "quotes_7d": 0.0,
            "bookings_lag_7": 0.0,
            "bookings_lag_14": 0.0,
            "bookings_mean_28": 0.0,
            "city_code": 0,
            "category_code": 0,
        }
    )[FEATURES]
    # Typical demand is the model's own average across the week, so the factor reflects relative pressure.
    predicted = float(_model.predict(rows).mean())
    typical_rows = rows.iloc[[0]].loc[[0] * 7].reset_index(drop=True)
    typical_rows["weekday"] = list(range(7))
    typical_rows["is_weekend"] = [int(w in (4, 5, 6)) for w in range(7)]
    typical = float(_model.predict(typical_rows[FEATURES]).mean())
    return {"active": True, "multiplier": round(demand_multiplier(predicted, typical), 4), "note": f"Demand model {_card.model_version}: {_card.reason}"}
