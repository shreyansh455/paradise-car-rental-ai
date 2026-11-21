-- Sign in with Google. Additive only: a nullable column for the Google account id ("sub" claim).
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub text UNIQUE;
