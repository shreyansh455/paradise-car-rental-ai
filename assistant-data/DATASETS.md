# Reference Datasets — Paradise Assistant Data Side

> **Usage rule:** Reference datasets are for **inspiration and offline analysis ONLY**.
> - **Never** paste reference dataset rows into the runtime system prompt.
> - **Never** commit downloaded files in `assistant-data/raw/` (gitignored).
> - **Never** copy share-alike (`CC-BY-SA-4.0`) or restricted/unverified text into this repository.
> - Licenses below were checked directly against GitHub `/license` API, raw `README.md`, and Hugging Face `/api/datasets/...` on **20 Dec 2026**.

| Name | Official URL | Size | Verified License (Source) | What We Use It For | Status |
|---|---|---|---|---|---|
| **Hinglish-TOP** | [github.com/google-research-datasets/Hinglish-TOP-Dataset](https://github.com/google-research-datasets/Hinglish-TOP-Dataset) (mirror: [huggingface.co/datasets/WillHeld/hinglish_top](https://huggingface.co/datasets/WillHeld/hinglish_top)) | ~10.3 MB repo (GitHub `size: 10266 KB`; ~10K human + augmented splits) | **Apache-2.0** (GitHub `/license` API verified `Apache-2.0`; HF mirror lists `license: None`, so use the GitHub release only) | Offline study of Roman-Hindi/English code-switched slot & intent phrasing patterns | **ALLOWED** — downloaded by `scripts/download_reference.py` into `assistant-data/raw/hinglish-top/` |
| **COMI-LINGUA** (arXiv `2503.21670`) | [github.com/lingo-iitgn/COMI-LINGUA](https://github.com/lingo-iitgn/COMI-LINGUA) · [huggingface.co/datasets/LingoIITGN/COMI-LINGUA](https://huggingface.co/datasets/LingoIITGN/COMI-LINGUA) | ~49.2 MB repo (GitHub `size: 49222 KB`; 181,463 annotated instances per README) | **UNVERIFIED (CONFLICT):** GitHub `/license` API & README badge report **`CC-BY-SA-4.0`**, while README bullet text & HF `cardData` report **`cc-by-4.0`** | Offline reference only if license conflict is resolved by authors | **UNVERIFIED — NOT DOWNLOADED** |
| **Schema-Guided Dialogue (DSTC8)** — `RentalCars_*` only | [github.com/google-research-datasets/dstc8-schema-guided-dialogue](https://github.com/google-research-datasets/dstc8-schema-guided-dialogue) | ~51.1 MB full repo (GitHub `size: 51095 KB`); we only care about `RentalCars_*` service schemas/dialogues | **`CC-BY-SA-4.0`** (Share-Alike; verified via GitHub `/license` API) | Offline inspiration for car-rental slot/intent coverage (`RentalCars_*` only). **Do NOT copy text into repo or runtime prompt** | **SHARE-ALIKE — OPT-IN ONLY** (`--include-sgd-rentalcars`, gitignored, offline analysis only) |
| **Salesforce xlam-function-calling-60k** | [huggingface.co/datasets/Salesforce/xlam-function-calling-60k](https://huggingface.co/datasets/Salesforce/xlam-function-calling-60k) | 60,000 rows (HF 10K–100K tier) | **`cc-by-4.0`** (verified via HF API), **`gated: auto`** (requires HF login & accepting terms) | Reference only for tool-call JSON formatting & edge-case patterns | **GATED — NOT DOWNLOADED** (reference only) |
| **AI4Bharat IndicVoices** | [github.com/AI4Bharat/IndicVoices](https://github.com/AI4Bharat/IndicVoices) · [huggingface.co/datasets/ai4bharat/IndicVoices](https://huggingface.co/datasets/ai4bharat/IndicVoices) | Large multi-GB speech corpus (22 scheduled Indian languages) | **`cc-by-4.0`** on HF (`gated: auto`); GitHub `/license` API returned `None` | Future reference **only** if we ever train our own STT model (not planned now) | **GATED / FUTURE ONLY — NOT DOWNLOADED** |

## Safety Checklist
- [x] Every downloaded file goes under `assistant-data/raw/` (gitignored).
- [x] Unverified / conflicted (`COMI-LINGUA`) and gated (`xLAM`, `IndicVoices`) datasets are never auto-downloaded.
- [x] Zero reference rows are copied into `assistant-data/eval/`, `backend/`, `PARADISE-WEB/`, `PARADISE-ANDROID/`, or the runtime prompt.
