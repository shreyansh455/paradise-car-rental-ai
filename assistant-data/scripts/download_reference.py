#!/usr/bin/env python3
"""
Download ONLY license-verified, allowed reference datasets into assistant-data/raw/ (gitignored).

Policy:
- Hinglish-TOP (Apache-2.0, google-research-datasets/Hinglish-TOP-Dataset): ALLOWED, downloaded by default.
- DSTC8 Schema-Guided Dialogue RentalCars_* (CC-BY-SA-4.0): SHARE-ALIKE — opt-in only via --include-sgd-rentalcars
  for offline local inspection. NEVER copy share-alike text into the repository or runtime prompt.
- COMI-LINGUA: UNVERIFIED (CC-BY-SA-4.0 vs CC-BY-4.0 conflict) -> REFUSED.
- Salesforce xLAM & AI4Bharat IndicVoices: GATED / reference-only -> REFUSED.
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = ROOT / "raw"

HINGLISH_TOP_ZIP = "https://github.com/google-research-datasets/Hinglish-TOP-Dataset/archive/refs/heads/main.zip"
SGD_TREE_API = "https://api.github.com/repos/google-research-datasets/dstc8-schema-guided-dialogue/git/trees/master?recursive=1"
SGD_RAW_BASE = "https://raw.githubusercontent.com/google-research-datasets/dstc8-schema-guided-dialogue/master/"


def download_bytes(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "paradise-assistant-data/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_hinglish_top(dest: Path) -> None:
    target = dest / "hinglish-top"
    if target.exists() and any(target.iterdir()):
        print(f"[skip] Hinglish-TOP already present at {target}")
        return
    print("[download] Hinglish-TOP (Apache-2.0) ...")
    data = download_bytes(HINGLISH_TOP_ZIP)
    target.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        zf.extractall(target)
    print(f"[ok] Extracted {len(list(target.rglob('*')))} entries into {target}")


def fetch_sgd_rentalcars(dest: Path) -> None:
    target = dest / "sgd-rentalcars"
    target.mkdir(parents=True, exist_ok=True)
    print("[warn] DSTC8 SGD is CC-BY-SA-4.0 (Share-Alike). Offline inspection ONLY; never copy text into repo.")
    print("[download] Scanning DSTC8 SGD tree for RentalCars_* schemas & dialogues ...")
    tree = json.loads(download_bytes(SGD_TREE_API).decode("utf-8"))
    files = [
        item["path"]
        for item in tree.get("tree", [])
        if item.get("type") == "blob"
        and (item["path"].endswith("schema.json") or item["path"].endswith(".json"))
        and ("RentalCars" in item["path"] or item["path"].endswith("schema.json"))
    ]
    kept = 0
    for rel in files:
        if rel.endswith("schema.json"):
            schemas = json.loads(download_bytes(SGD_RAW_BASE + rel).decode("utf-8"))
            rental_only = [s for s in schemas if str(s.get("service_name", "")).startswith("RentalCars_")]
            if not rental_only:
                continue
            out = target / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(rental_only, indent=2), encoding="utf-8")
            kept += 1
        elif "RentalCars" in rel:
            out = target / rel
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(download_bytes(SGD_RAW_BASE + rel))
            kept += 1
    print(f"[ok] Saved {kept} RentalCars_* files into {target}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Download allowed reference datasets into assistant-data/raw/.")
    parser.add_argument("--dry-run", action="store_true", help="Print plan without downloading.")
    parser.add_argument(
        "--include-sgd-rentalcars",
        action="store_true",
        help="Opt in to downloading CC-BY-SA-4.0 RentalCars_* schema/dialogue files into gitignored raw/ (offline analysis only).",
    )
    args = parser.parse_args()

    print(f"Target (gitignored): {RAW_DIR}")
    print("- Hinglish-TOP (Apache-2.0): ALLOWED")
    print("- COMI-LINGUA: REFUSED (UNVERIFIED license conflict: CC-BY-SA-4.0 vs CC-BY-4.0)")
    print("- Salesforce xlam-function-calling-60k: REFUSED (gated: auto, reference only)")
    print("- AI4Bharat IndicVoices: REFUSED (gated: auto, future STT reference only)")
    print(
        f"- DSTC8 SGD RentalCars_* (CC-BY-SA-4.0): {'OPT-IN ENABLED' if args.include_sgd_rentalcars else 'SKIPPED (pass --include-sgd-rentalcars to opt in)'}"
    )

    if args.dry_run:
        return 0

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    fetch_hinglish_top(RAW_DIR)
    if args.include_sgd_rentalcars:
        fetch_sgd_rentalcars(RAW_DIR)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
