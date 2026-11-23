-- Every refund needs an admin's approval, and the admin sets the amount (D-037).
-- Cancellations (by the customer or by staff), deposit returns and payment errors (a double or late payment) create
-- a request with a suggested amount. Money moves only when an admin approves it: that creates the row in `refunds`
-- (which `processRefunds` then sends to Razorpay, or which staff settle at the counter for cash payments).
CREATE TABLE refund_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id      uuid NOT NULL REFERENCES bookings(id),
  purpose         text NOT NULL CHECK (purpose IN ('DEPOSIT', 'CANCELLATION', 'ADJUSTMENT')),
  -- What the rules suggest (policy, full refund, deposit minus deduction); the admin may approve a different amount.
  suggested_paise int NOT NULL CHECK (suggested_paise >= 0),
  reason          text NOT NULL,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  requested_by    uuid REFERENCES users(id),
  approved_paise  int CHECK (approved_paise > 0),
  decided_by      uuid REFERENCES users(id),
  decided_at      timestamptz,
  -- Shown to the customer with the decision.
  decision_note   text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'APPROVED') = (approved_paise IS NOT NULL)),
  CHECK ((status = 'PENDING') = (decided_at IS NULL))
);
CREATE INDEX refund_requests_booking_idx ON refund_requests (booking_id);
CREATE INDEX refund_requests_pending_idx ON refund_requests (created_at) WHERE status = 'PENDING';

-- The refunds row an approval created.
ALTER TABLE refunds ADD COLUMN request_id uuid REFERENCES refund_requests(id);
