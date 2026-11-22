-- Temporary test payments (development only, D-027): a third payment provider, 'DEMO', so test payments are
-- stored apart from real Razorpay and counter payments and can always be told apart (and cleaned up) later.
-- Additive: widens one CHECK constraint.

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check CHECK (provider IN ('RAZORPAY', 'OFFLINE', 'DEMO'));
