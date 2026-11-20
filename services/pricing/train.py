"""
Train and evaluate the demand model from the production database.

    DATABASE_URL=postgres://... python train.py

Writes artifacts/model_card.json (always) and artifacts/model.joblib (only when the model passes
evaluation). Run on a schedule (e.g. weekly). Uses only aggregate counts, no personal data.
"""
from __future__ import annotations

import os
from pathlib import Path

import pandas as pd
import psycopg

from pipeline import Thresholds, save, train_and_evaluate

ARTIFACTS = Path(os.environ.get("PRICING_ARTIFACTS", Path(__file__).parent / "artifacts"))

DAILY_SQL = """
WITH days AS (
  SELECT generate_series(
           (SELECT COALESCE(min(created_at), now()) FROM bookings)::date,
           (now() AT TIME ZONE 'Asia/Kolkata')::date - 1, interval '1 day')::date AS day),
cells AS (
  SELECT c.code AS city, v.category, d.day
    FROM cities c CROSS JOIN (SELECT DISTINCT category FROM vehicles) v CROSS JOIN days d),
b AS (
  SELECT bk.pickup_city AS city, v.category, (bk.pickup_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS bookings
    FROM bookings bk JOIN vehicles v ON v.id = bk.vehicle_id
   WHERE bk.status IN ('CONFIRMED', 'ON_RENT', 'COMPLETED')
   GROUP BY 1, 2, 3),
s AS (
  SELECT city_code AS city, (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS searches
    FROM search_events WHERE city_code IS NOT NULL GROUP BY 1, 2),
q AS (
  SELECT pq.pickup_city AS city, v.category, (pq.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*) AS quotes
    FROM price_quotes pq JOIN vehicles v ON v.id = pq.vehicle_id GROUP BY 1, 2, 3),
e AS (
  SELECT d.day, c.code AS city, COALESCE(max(pe.multiplier_bp), 10000) / 10000.0 AS event_multiplier
    FROM days d CROSS JOIN cities c
    LEFT JOIN pricing_events pe ON pe.is_active AND d.day BETWEEN pe.starts_on AND pe.ends_on AND (pe.city_code IS NULL OR pe.city_code = c.code)
   GROUP BY 1, 2)
SELECT cells.city, cells.category, cells.day,
       COALESCE(b.bookings, 0) AS bookings, COALESCE(s.searches, 0) AS searches,
       COALESCE(q.quotes, 0) AS quotes, e.event_multiplier
  FROM cells
  LEFT JOIN b ON b.city = cells.city AND b.category = cells.category AND b.day = cells.day
  LEFT JOIN s ON s.city = cells.city AND s.day = cells.day
  LEFT JOIN q ON q.city = cells.city AND q.category = cells.category AND q.day = cells.day
  JOIN e ON e.city = cells.city AND e.day = cells.day
 ORDER BY 1, 2, 3
"""


def main() -> None:
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        daily = pd.read_sql(DAILY_SQL, conn)
    model, evaluation = train_and_evaluate(daily, Thresholds())
    save(model, evaluation, ARTIFACTS)
    print(("ACTIVE: " if evaluation.active else "INACTIVE: ") + evaluation.reason)


if __name__ == "__main__":
    main()
