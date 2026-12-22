#!/usr/bin/env python3
"""
Export rejected/corrected assistant_feedback rows into assistant-data/eval/from_feedback.jsonl.

Security:
- Calls the ADMIN-only central API endpoint GET /v1/staff/assistant/feedback/export (no direct DB bypass).
- Requires an ADMIN bearer token via PARADISE_ADMIN_TOKEN or --token (never printed).
- Writes every exported row with "source": "feedback" and "reviewed": false.
- NEVER auto-adds rows to the official reviewed eval set.
- Applies a second defense-in-depth PII scrub before writing JSONL.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_PATH = ROOT / "eval" / "from_feedback.jsonl"

PHONE_RE = re.compile(r"(?:\+91[\s-]?)?\b[6-9]\d{9}\b|\b\d{10,12}\b")
EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
BOOKING_RE = re.compile(r"\bPCR\d{4,}\b", re.IGNORECASE)
PAY_RE = re.compile(r"\b(?:pay|order|rfnd)_[A-Za-z0-9]{6,}\b")


def scrub(text: str) -> str:
    text = EMAIL_RE.sub("[EMAIL]", text)
    text = BOOKING_RE.sub("[BOOKING_ID]", text)
    text = PAY_RE.sub("[PAYMENT_ID]", text)
    text = PHONE_RE.sub("[PHONE]", text)
    return text.strip()


def main() -> int:
    parser = argparse.ArgumentParser(description="Export rejected/corrected assistant feedback to JSONL.")
    parser.add_argument("--api-url", default=os.environ.get("PARADISE_API_URL", "http://localhost:4000"))
    parser.add_argument("--token", default=os.environ.get("PARADISE_ADMIN_TOKEN", ""))
    parser.add_argument("--output", default=str(OUT_PATH))
    args = parser.parse_args()

    if not args.token:
        print("Error: Provide an ADMIN token via PARADISE_ADMIN_TOKEN env var or --token.", file=sys.stderr)
        return 2

    url = args.api_url.rstrip("/") + "/v1/staff/assistant/feedback/export"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {args.token}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"Export refused (HTTP {e.code}): only ADMIN accounts may export feedback.", file=sys.stderr)
        return 1

    items = payload.get("items", [])
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8") as f:
        for row in items:
            entry = {
                "id": f"FB-{row['id']}",
                "language": row.get("languageGuess", "hinglish"),
                "utterance": scrub(str(row.get("utterance", ""))),
                "expected_tool": row.get("proposedTool"),
                "proposed_input": row.get("proposedInputJson", {}),
                "outcome": row.get("outcome"),
                "user_correction_text": scrub(str(row["userCorrectionText"])) if row.get("userCorrectionText") else None,
                "source": "feedback",
                "reviewed": False,
                "created_at": row.get("createdAt"),
            }
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    print(f"[ok] Exported {len(items)} rejected/corrected feedback candidates -> {out_path} (all reviewed=false)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
