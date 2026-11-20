"""
Demand model for Paradise dynamic pricing.

The model predicts daily confirmed demand (bookings by pickup day) per city and car category from
real history: past bookings, searches and quotes, weekday, month and festival calendar.

It is only switched on when it has enough real history AND beats a seasonal-naive baseline
(same weekday over the previous four weeks) on a time-ordered hold-out set. Otherwise the API
prices with its published rules alone. Synthetic data is used only in tests of this pipeline.
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

FEATURES = ["weekday", "month", "is_weekend", "event_multiplier", "searches_7d", "quotes_7d", "bookings_lag_7", "bookings_lag_14", "bookings_mean_28", "city_code", "category_code"]


@dataclass
class Thresholds:
    min_history_days: int = 180
    min_bookings: int = 300
    holdout_fraction: float = 0.2
    # Model must cut the baseline's error by at least this share to be used.
    min_improvement: float = 0.10


@dataclass
class Evaluation:
    active: bool
    reason: str
    history_days: int
    bookings: int
    model_wape: float | None
    baseline_wape: float | None
    trained_at: str
    model_version: str


def wape(actual: np.ndarray, predicted: np.ndarray) -> float:
    total = float(np.abs(actual).sum())
    return float(np.abs(actual - predicted).sum() / total) if total > 0 else float("inf")


def build_features(daily: pd.DataFrame) -> pd.DataFrame:
    """daily: columns city, category, day (date), bookings, searches, quotes, event_multiplier."""
    df = daily.sort_values(["city", "category", "day"]).copy()
    df["day"] = pd.to_datetime(df["day"]).astype("datetime64[ns]")
    df["weekday"] = df["day"].dt.weekday
    df["month"] = df["day"].dt.month
    df["is_weekend"] = df["weekday"].isin([4, 5, 6]).astype(int)
    g = df.groupby(["city", "category"], sort=False)
    df["bookings_lag_7"] = g["bookings"].shift(7)
    df["bookings_lag_14"] = g["bookings"].shift(14)
    df["bookings_mean_28"] = g["bookings"].transform(lambda s: s.shift(1).rolling(28, min_periods=7).mean())
    df["searches_7d"] = g["searches"].transform(lambda s: s.shift(1).rolling(7, min_periods=1).sum())
    df["quotes_7d"] = g["quotes"].transform(lambda s: s.shift(1).rolling(7, min_periods=1).sum())
    # Seasonal-naive baseline: same weekday, previous four weeks.
    df["baseline"] = g["bookings"].transform(lambda s: pd.concat([s.shift(7 * k) for k in range(1, 5)], axis=1).mean(axis=1))
    df["city_code"] = df["city"].astype("category").cat.codes
    df["category_code"] = df["category"].astype("category").cat.codes
    return df.dropna(subset=["bookings_lag_14", "bookings_mean_28", "baseline"])


def train_and_evaluate(daily: pd.DataFrame, thresholds: Thresholds = Thresholds()) -> tuple[HistGradientBoostingRegressor | None, Evaluation]:
    now = datetime.now(timezone.utc).isoformat()
    version = f"demand-{datetime.now(timezone.utc):%Y%m%d%H%M}"
    history_days = int(daily["day"].nunique()) if len(daily) else 0
    bookings = int(daily["bookings"].sum()) if len(daily) else 0

    def inactive(reason: str, m=None, b=None):
        return None, Evaluation(False, reason, history_days, bookings, m, b, now, version)

    if history_days < thresholds.min_history_days or bookings < thresholds.min_bookings:
        return inactive(f"Not enough real history yet ({history_days} days, {bookings} bookings; need {thresholds.min_history_days} days and {thresholds.min_bookings} bookings).")

    df = build_features(daily)
    days = np.sort(df["day"].unique())
    cutoff = days[int(len(days) * (1 - thresholds.holdout_fraction))]
    train, test = df[df["day"] < cutoff], df[df["day"] >= cutoff]
    if len(train) < 50 or len(test) < 20:
        return inactive("Not enough rows for a reliable time-based evaluation.")

    model = HistGradientBoostingRegressor(loss="poisson", max_iter=300, learning_rate=0.05, max_leaf_nodes=15, random_state=7)
    model.fit(train[FEATURES], train["bookings"])
    pred = np.clip(model.predict(test[FEATURES]), 0, None)
    m, b = wape(test["bookings"].to_numpy(), pred), wape(test["bookings"].to_numpy(), test["baseline"].to_numpy())
    if not (m <= b * (1 - thresholds.min_improvement)):
        return inactive(f"Model did not beat the baseline on recent data (model WAPE {m:.3f}, baseline {b:.3f}).", m, b)

    model.fit(df[FEATURES], df["bookings"])  # refit on all history for serving
    return model, Evaluation(True, f"Beats the seasonal baseline on recent data (WAPE {m:.3f} vs {b:.3f}).", history_days, bookings, m, b, now, version)


def demand_multiplier(predicted: float, typical: float, sensitivity: float = 0.25, lo: float = 0.9, hi: float = 1.2) -> float:
    """Maps predicted demand relative to typical demand to a bounded price multiplier."""
    if typical <= 0:
        return 1.0
    return float(min(hi, max(lo, 1.0 + sensitivity * (predicted / typical - 1.0))))


def save(model, evaluation: Evaluation, directory: Path) -> None:
    import joblib

    directory.mkdir(parents=True, exist_ok=True)
    if model is not None:
        joblib.dump(model, directory / "model.joblib")
    (directory / "model_card.json").write_text(json.dumps(asdict(evaluation), indent=2))


def load(directory: Path):
    import joblib

    card = directory / "model_card.json"
    if not card.exists():
        return None, None
    evaluation = Evaluation(**json.loads(card.read_text()))
    model = joblib.load(directory / "model.joblib") if evaluation.active and (directory / "model.joblib").exists() else None
    return model, evaluation


def to_day(d: str | date) -> date:
    return d if isinstance(d, date) else date.fromisoformat(d)
