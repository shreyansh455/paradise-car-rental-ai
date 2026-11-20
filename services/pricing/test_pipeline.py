"""
Pipeline tests. These use SYNTHETIC data purely to check the mechanics (feature building,
time-based evaluation and the activation gate). Synthetic data is never used to train the
model that serves prices; train.py reads only real history from the database.
"""
import numpy as np
import pandas as pd

from pipeline import Thresholds, demand_multiplier, train_and_evaluate, wape


def synthetic(days: int, signal: bool, seed: int = 1) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    start = pd.Timestamp("2025-01-01")
    # Festival days from the admin calendar: demand jumps on them. A same-weekday baseline cannot
    # anticipate these, a model that reads the calendar can; that is the value being tested.
    event_days = set(rng.choice(days, size=days // 8, replace=False).tolist())
    for city in ["BHILAI", "DURG"]:
        for cat in ["SUV", "Hatchback"]:
            for i in range(days):
                day = start + pd.Timedelta(days=i)
                event = signal and i in event_days
                rate = 2.0 + (2.0 if signal and day.weekday() in (4, 5, 6) else 0.0) + (8.0 if event else 0.0)
                rows.append({"city": city, "category": cat, "day": day.date(), "bookings": rng.poisson(rate), "searches": rng.poisson(rate * 6), "quotes": rng.poisson(rate * 3), "event_multiplier": 1.3 if event else 1.0})
    return pd.DataFrame(rows)


def test_wape():
    assert wape(np.array([10, 10]), np.array([8, 12])) == 0.2


def test_stays_off_without_enough_history():
    model, ev = train_and_evaluate(synthetic(60, signal=True))
    assert model is None and not ev.active and "Not enough real history" in ev.reason


def test_activates_only_when_it_beats_the_baseline():
    model, ev = train_and_evaluate(synthetic(400, signal=True), Thresholds(min_bookings=100))
    assert ev.active, ev.reason
    assert model is not None and ev.model_wape < ev.baseline_wape


def test_stays_off_when_demand_is_pure_noise():
    model, ev = train_and_evaluate(synthetic(400, signal=False, seed=3), Thresholds(min_bookings=100, min_improvement=0.25))
    assert not ev.active and model is None


def test_multiplier_is_bounded():
    assert demand_multiplier(100, 1) == 1.2
    assert demand_multiplier(0, 10) == 0.9
    assert demand_multiplier(10, 10) == 1.0
