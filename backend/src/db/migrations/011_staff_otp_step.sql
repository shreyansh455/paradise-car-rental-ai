-- The staff second step can also be a one-time code sent by SMS or email, like customer sign-in (D-038, the owner's
-- choice for now). Only its HMAC is stored; it lives 5 minutes and allows 5 tries.
ALTER TABLE staff_login_challenges DROP CONSTRAINT IF EXISTS staff_login_challenges_mode_check;
ALTER TABLE staff_login_challenges ADD CONSTRAINT staff_login_challenges_mode_check CHECK (mode IN ('VERIFY', 'ENROLL', 'OTP'));
ALTER TABLE staff_login_challenges ADD COLUMN code_hash text;
