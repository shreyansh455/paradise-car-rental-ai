# legacy/

Earlier prototype code, moved here from the repository root on 20 Nov 2026 (see `PROJECT-DOCUMENTATION/MIGRATION_PLAN.md`). The code is unchanged and **superseded**: new work goes in `backend/` (API) and `services/pricing/` (AI).

| Folder | What it is | Still used? |
|---|---|---|
| `prototype-server/` | Express + Socket.IO + MongoDB server (`server.ts`, port 5000), plus unused `aiRoutes.ts`, `db.ts`, `Booking.ts` | Yes: the website's live socket (`PARADISE-WEB/src/services/socket.ts`) connects to it. Not needed once the website uses the central API (WEB-02) |
| `ai_service/` | Python price-prediction stub (port 8000) | No |
| `Paradise-Car-Rental-AI/ML` | Empty git sub-module pointer; its code was never in this repository | No |

Run the prototype server:

```sh
cd legacy/prototype-server && npm install && npm start
```

Its data features need a local MongoDB.

Delete this folder only with the owner's approval, after WEB-02.
