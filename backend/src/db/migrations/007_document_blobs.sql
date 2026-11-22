-- Optional database storage for encrypted documents (DOCUMENT_STORAGE=database), for hosts whose disk is wiped on
-- restart. The bytes are encrypted by the API (AES-256-GCM) before they are stored, exactly as on disk.
-- Additive: a new table, nothing else changes.

CREATE TABLE IF NOT EXISTS document_blobs (
  key uuid PRIMARY KEY,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
