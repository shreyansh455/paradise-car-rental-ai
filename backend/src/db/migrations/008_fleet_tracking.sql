-- Fleet GPS tracking (GPS-01). Additive: three new tables, nothing existing changes.
--
-- gps_trackers   one row per physical tracker, mapped to at most one car (vehicle_units), with the latest
--                normalised fix cached on the row so the live map is one indexed read.
-- gps_positions  position history (pruned after GPS_HISTORY_DAYS). Only fixes that passed validation.
-- gps_sync_state the last poll of each provider: success time, last error, failure streak (for back-off).

CREATE TABLE IF NOT EXISTS gps_trackers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider          text NOT NULL CHECK (provider IN ('PINPOINT', 'SIMULATED')),
  device_id         text NOT NULL CHECK (char_length(device_id) BETWEEN 1 AND 64),
  label             text CHECK (char_length(label) <= 80),
  unit_id           uuid UNIQUE REFERENCES vehicle_units(id),
  last_lat          double precision CHECK (last_lat BETWEEN -90 AND 90),
  last_lng          double precision CHECK (last_lng BETWEEN -180 AND 180),
  last_speed_kmh    real CHECK (last_speed_kmh >= 0),
  last_heading      real CHECK (last_heading >= 0 AND last_heading < 360),
  last_ignition     boolean,
  last_fix_at       timestamptz,
  last_received_at  timestamptz,
  device_online     boolean,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, device_id)
);

CREATE TABLE IF NOT EXISTS gps_positions (
  tracker_id  uuid NOT NULL REFERENCES gps_trackers(id) ON DELETE CASCADE,
  fix_at      timestamptz NOT NULL,
  lat         double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng         double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  speed_kmh   real CHECK (speed_kmh >= 0),
  heading     real CHECK (heading >= 0 AND heading < 360),
  ignition    boolean,
  PRIMARY KEY (tracker_id, fix_at)
);

CREATE TABLE IF NOT EXISTS gps_sync_state (
  provider              text PRIMARY KEY,
  last_attempt_at       timestamptz,
  last_success_at       timestamptz,
  last_error            text,
  consecutive_failures  int NOT NULL DEFAULT 0
);
