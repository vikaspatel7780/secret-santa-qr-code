CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS members (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  link_token text NOT NULL UNIQUE,
  recipient_id text REFERENCES members(id),
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS event_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  qr_token text NOT NULL,
  assignments_generated boolean NOT NULL DEFAULT false
);
INSERT INTO event_state (id, qr_token) VALUES (true, encode(gen_random_bytes(24), 'hex')) ON CONFLICT (id) DO NOTHING;
