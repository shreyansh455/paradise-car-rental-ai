# Testing

## How to run

```sh
# API: integration tests against a real PostgreSQL database (paradise_test), real HTTP, no mocks of our own code
cd backend && npm test                 # needs .env.test (see .github/workflows/ci.yml for the variables)
npm run typecheck

# Mobile
cd PARADISE-ANDROID && npx tsc --noEmit && npx expo lint && npx jest && npx expo-doctor

# Pricing pipeline
cd services/pricing && .venv/bin/python -m pytest -q
```

CI runs all of these on every push (`.github/workflows/ci.yml`).

## What is covered

### API (`backend/test`, 50 tests)

**Pricing engine (`pricing.test.ts`, 8):** day rounding; GST and deposit; weekend days by Indian date (including a 00:30 IST pickup that is still Thursday in UTC); early-bird + duration discounts; festival events (strongest wins); demand factor bounds; ceiling and floor; cancellation-refund policy at every stage.

**Authentication (`auth.test.ts`, 15):** OTP sign-in creates an account and marks the phone verified; invalid numbers; resend cooldown; lock after five wrong codes (even if the right code follows); replay of a used code; registration requires phone verification and stores only an scrypt hash; email/phone + password; identical message for wrong password and unknown account; lockout after repeated failures; forgot-password resets and signs out every device; reset requests for unknown accounts send nothing; refresh rotation; **re-use of an old refresh token revokes the whole session**; logout; forged and missing tokens; customers blocked from staff endpoints; account deletion erases personal data.

**Bookings and inventory (`bookings.test.ts`, 18):** catalogue filters, sort and pagination; home feed; trip validation; non-image uploads rejected by content; documents encrypted on disk, readable only with `documents:view`, every view audited; booking needs documents; overlapping request refused; turnaround buffer; per-day calendar; **30 simultaneous requests for one car create exactly one booking**; idempotent retries; second unit of a model takes the next customer; customers cannot see others' bookings; approval opens payment and verifies documents; double approval refused; rejection releases the car and asks for re-upload; lapsed review hold is cleared inline; scheduled job expires lapsed payment windows; free cancellation before payment; walk-in and phone bookings obey the same availability and are audited; maintenance blocks; the database constraint rejects overlaps even from raw SQL.

**Payments (`payments.test.ts`, 9)** with a local stand-in for Razorpay's REST API (tests only; production refuses an overridden API base): payment only after approval and for the server's amount; secret never returned; order re-use; forged signature rejected; valid payment captured server-side and confirms; receipt generated; wrong-amount payment rejected; unsigned webhooks rejected, signed ones applied once; failed payment keeps the booking payable; late payment for a re-booked car refunded automatically; cancellation refund; deposit refund minus a documented deduction.

### Mobile (`PARADISE-ANDROID/src/__tests__`, 12 tests)

Rupee formatting with Indian grouping; IST conversions run with the machine set to Los Angeles time (proves dates do not depend on the phone's time zone); countdowns; API client refreshes an expired token once and retries; typed errors with field messages; offline errors; no token sent to public endpoints; clear message when the session cannot be refreshed.

Static checks: TypeScript strict mode, `expo lint` (including React Compiler rules), `expo-doctor` 20/20.

### Pricing service (`services/pricing`, 5 tests)

WAPE metric; model stays off without enough history; activates only when it beats the seasonal baseline on a time-ordered hold-out; stays off on pure noise; multiplier bounds. Synthetic data is used only in these tests.

## Results (20 Nov 2026)

| Suite | Result |
|---|---|
| API integration + unit | 50 / 50 passed |
| API typecheck | passed |
| Mobile unit | 12 / 12 passed |
| Mobile typecheck, lint, expo-doctor | passed (0 problems, 20/20 checks) |
| Android JS bundle (Hermes) | built, 4.7 MB |
| Pricing pipeline | 5 / 5 passed |

## Not covered by automation

- Real SMS, email, Razorpay, FCM and Gemini calls (need production credentials; see OPERATIONS.md).
- End-to-end UI automation on devices (recommended next: Maestro flows for sign-in → book → pay).
- Load testing and a security review by an external tester before launch.
