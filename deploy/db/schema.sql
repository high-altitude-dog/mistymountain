-- Misty Mountain Safety: proof-of-concept schema. Idempotent; runs at every API start.

CREATE TABLE IF NOT EXISTS staff (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Z]{4}$'),
  name        text NOT NULL DEFAULT '',
  role        text NOT NULL DEFAULT 'staff' CHECK (role IN ('staff','admin')),
  pin_hash    text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_seen   timestamptz
);

CREATE TABLE IF NOT EXISTS events (
  ref          text PRIMARY KEY,
  short_code   text NOT NULL,
  mountain     char(1) NOT NULL CHECK (mountain IN ('B','W')),
  staff_code   text NOT NULL REFERENCES staff(code),
  started_at   timestamptz NOT NULL,
  entered_later boolean NOT NULL DEFAULT false,
  observations text[] NOT NULL DEFAULT '{}',
  observed     jsonb,            -- {zone} or {lat,lng}
  logged       jsonb,            -- {lat,lng,acc,ts,sats,source}
  guest        jsonb,            -- {cred,by,name,desc}
  pass_number  text,             -- copy of guest.cred for lookups
  severity     int CHECK (severity BETWEEN 0 AND 100),
  outcome      text NOT NULL CHECK (outcome IN ('fb','inc','qs','san')),
  notes        text NOT NULL DEFAULT '',
  audio_path   text,
  received_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_pass ON events(pass_number);
CREATE INDEX IF NOT EXISTS events_started ON events(started_at);

-- Quick Sandbag: one open row per pass. Cleared when the guest passes the Safety Refresher.
CREATE TABLE IF NOT EXISTS sandbag (
  id           bigserial PRIMARY KEY,
  pass_number  text NOT NULL,
  first_ref    text REFERENCES events(ref) ON DELETE SET NULL,
  listed_at    timestamptz NOT NULL DEFAULT now(),
  cleared_at   timestamptz,
  cleared_how  text,             -- 'passed' or 'admin: <reason>'
  cleared_by   text
);
CREATE UNIQUE INDEX IF NOT EXISTS sandbag_open ON sandbag(pass_number) WHERE cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS attempts (
  id           bigserial PRIMARY KEY,
  pass_number  text NOT NULL,
  sandbag_id   bigint REFERENCES sandbag(id) ON DELETE SET NULL,
  started_at   timestamptz NOT NULL,
  finished_at  timestamptz NOT NULL DEFAULT now(),
  language     text NOT NULL,
  score        int NOT NULL,
  total        int NOT NULL,
  passed       boolean NOT NULL,
  answers      jsonb NOT NULL      -- [{id, ok, video?}]
);
CREATE INDEX IF NOT EXISTS attempts_pass ON attempts(pass_number);

CREATE TABLE IF NOT EXISTS questions (
  id           serial PRIMARY KEY,
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('live','paused','draft')),
  topic        text NOT NULL,
  src          text NOT NULL DEFAULT 'wb',
  video        jsonb,
  content      jsonb NOT NULL,     -- {en:{q,a:[correct,w,w,w],e}, fr:{...,vt}, ...}
  author       text NOT NULL DEFAULT 'seed',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text
);

CREATE TABLE IF NOT EXISTS settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS audit (
  id     bigserial PRIMARY KEY,
  at     timestamptz NOT NULL DEFAULT now(),
  who    text,
  action text NOT NULL,
  detail jsonb
);

-- 2026-11-19: account lockout, fixed answer order, guest comments
ALTER TABLE staff ADD COLUMN IF NOT EXISTS failed_count int NOT NULL DEFAULT 0;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS fixed_order boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS comments (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  language    text NOT NULL,
  mode        text NOT NULL,
  attempt_id  bigint REFERENCES attempts(id) ON DELETE SET NULL,
  text        text NOT NULL
);
-- 6.2 demo data: flagged rows, removable in one go, never sent to Lift Access.
ALTER TABLE events   ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
ALTER TABLE sandbag  ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
ALTER TABLE attempts ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false;
-- 4.1 pinned statuses: exam / quiz / both are live and always drawn in that mode.
ALTER TABLE questions DROP CONSTRAINT IF EXISTS questions_status_check;
ALTER TABLE questions ADD CONSTRAINT questions_status_check CHECK (status IN ('live','exam','quiz','both','paused','draft'));
-- 4.2 an uploaded picture or video per question (file on the misty-audio volume under media/).
ALTER TABLE questions ADD COLUMN IF NOT EXISTS media jsonb;
-- 1.10 Next-day hold. A Quick Sandbag pass waits here until its hold starts (00:00 America/Vancouver on the day after
-- the event), then moves to sandbag, which is all Lift Access ever reads. Passing the refresher first closes it here.
CREATE TABLE IF NOT EXISTS sandbag_pending (
  id           bigserial PRIMARY KEY,
  pass_number  text NOT NULL,
  first_ref    text REFERENCES events(ref) ON DELETE SET NULL,
  event_at     timestamptz NOT NULL,
  hold_from    timestamptz NOT NULL,
  added_at     timestamptz NOT NULL DEFAULT now(),
  added_by     text,                 -- staff code (from an event) or admin code (manual add)
  demo         boolean NOT NULL DEFAULT false,
  closed_at    timestamptz,
  closed_how   text,                 -- 'moved to list', 'already on list', 'passed', 'admin: <reason>'
  closed_by    text,
  sandbag_id   bigint REFERENCES sandbag(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS sandbag_pending_open ON sandbag_pending(pass_number) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS sandbag_pending_due ON sandbag_pending(hold_from) WHERE closed_at IS NULL;
ALTER TABLE sandbag ADD COLUMN IF NOT EXISTS hold_from timestamptz;
UPDATE sandbag SET hold_from = listed_at WHERE hold_from IS NULL;   -- existing holds stay held
ALTER TABLE sandbag ALTER COLUMN hold_from SET DEFAULT now();
ALTER TABLE attempts ADD COLUMN IF NOT EXISTS pending_id bigint REFERENCES sandbag_pending(id) ON DELETE SET NULL;
ALTER TABLE attempts ADD COLUMN IF NOT EXISTS held boolean;     -- was the hold already in force when this attempt was sent
-- 1.11: the staff member continued without the offline map (zones only).
ALTER TABLE events ADD COLUMN IF NOT EXISTS map_missing boolean NOT NULL DEFAULT false;
-- 1.9 part 2 Observations: a guest seen, not spoken to (Canvas messages 31, 33, 34). No pass number, severity or outcome.
CREATE TABLE IF NOT EXISTS observations (
  ref          text PRIMARY KEY,                 -- OBS-<CODE>-<ddmmyyyy>-<hhmmss>[-<suffix>]
  staff_code   text NOT NULL,
  mountain     char(1) NOT NULL CHECK (mountain IN ('B','W')),
  seen_at      timestamptz NOT NULL,
  categories   text[] NOT NULL,
  observed     jsonb,                            -- {zone} or {lat,lng}, as events.observed
  guest_desc   jsonb,                            -- as events guest.desc (wear, pat, sex, age inside)
  reported_by  text NOT NULL DEFAULT 'me' CHECK (reported_by IN ('me','safety','other_dept','guest')),
  notes        text,
  logged       jsonb,                            -- GPS at save, as events.logged
  priority     boolean NOT NULL DEFAULT false,
  exit_route   text,
  group_id     text,                             -- Ski out '+1 with last'
  passes       jsonb NOT NULL DEFAULT '[]',      -- [{at, zone, staff}] repeat sightings (merging is part 3)
  fts_tags     jsonb NOT NULL DEFAULT '[]',      -- [{at, staff}] Failure to stop
  hidden_by    text[] NOT NULL DEFAULT '{}',     -- 'Not this run', per staff code
  event_ref    text REFERENCES events(ref) ON DELETE SET NULL,
  event_by     text,
  map_missing  boolean NOT NULL DEFAULT false,
  test         boolean NOT NULL DEFAULT false,
  demo         boolean NOT NULL DEFAULT false,
  received_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS observations_day ON observations(mountain, seen_at DESC);
ALTER TABLE events ADD COLUMN IF NOT EXISTS observation_ref text;
-- 1.9 part 3 Test mode: rows made while it is on are flagged and kept out of statistics, Lift Access, exports and
-- non-test phones; every tap is logged per phone for timing analysis. 'Clear test data' removes all of it.
ALTER TABLE events ADD COLUMN IF NOT EXISTS test boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS testlog (
  id        bigserial PRIMARY KEY,
  phone     text NOT NULL,
  session   text,
  staff     text,
  at        timestamptz NOT NULL,
  screen    text, action text, target text, value text,
  ms_prev   integer, ms_guest integer, guest_seq integer,
  extra     jsonb,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS testlog_phone ON testlog(phone, at);

-- 1.13 (Canvas 46/47): 'Quiz with incentive' merges into Feedback with a quiz / incentive checkbox.
-- Existing 'inc' events become Feedback + quiz_incentive, keeping their severity. To reverse (rows from before 1.13 only):
--   UPDATE events SET outcome='inc', quiz_incentive=false WHERE quiz_incentive AND received_at < '<1.13 deploy time>';
-- The check constraint still allows 'inc', so that reversal needs no schema change.
ALTER TABLE events ADD COLUMN IF NOT EXISTS quiz_incentive boolean NOT NULL DEFAULT false;
UPDATE events SET outcome='fb', quiz_incentive=true WHERE outcome='inc';

-- 4.3: an exam video would not load after 3 tries (shown on the Quick Sandbag List). Additive; no demo flag.
CREATE TABLE IF NOT EXISTS video_failures (id bigserial PRIMARY KEY, pass_number text NOT NULL, question_id int NOT NULL, tries int NOT NULL, sandbag_id bigint REFERENCES sandbag(id) ON DELETE SET NULL, pending_id bigint REFERENCES sandbag_pending(id) ON DELETE SET NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS video_failures_pass ON video_failures(pass_number);

-- 1.15: map download problems reported by staff phones (what failed, on which part, and the phone's network state). Additive; no demo flag.
CREATE TABLE IF NOT EXISTS map_reports (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), staff_code text, phone text, data jsonb NOT NULL);

-- 5.3 Guest survey after the exam and quiz. Anonymous: no pass number, name or IP. mountain is derived server-side from the
-- attempt's sandbag / sandbag_pending row -> its event. One response per (kind, session_id) and per attempt.
CREATE TABLE IF NOT EXISTS survey_responses (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('exam','quiz')),
  session_id  uuid NOT NULL,
  attempt_id  bigint REFERENCES attempts(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  lang        text,
  mountain    char(1) CHECK (mountain IN ('B','W')),
  met_staff   boolean,
  q1 smallint CHECK (q1 BETWEEN 0 AND 10), q2 smallint CHECK (q2 BETWEEN 0 AND 10), q3 smallint CHECK (q3 BETWEEN 0 AND 10),
  q4 smallint CHECK (q4 BETWEEN 0 AND 10), q5 smallint CHECK (q5 BETWEEN 0 AND 10),
  nps smallint CHECK (nps BETWEEN 0 AND 10),
  comment     text CHECK (char_length(comment) <= 1000),
  demo        boolean NOT NULL DEFAULT false,
  UNIQUE (kind, session_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS survey_responses_attempt ON survey_responses(attempt_id) WHERE attempt_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS survey_responses_day ON survey_responses(created_at);
-- The only trace of a skip: how many times the survey was shown per day (America/Vancouver), kind and mountain ('' = unknown).
CREATE TABLE IF NOT EXISTS survey_shown (
  day      date NOT NULL,
  kind     text NOT NULL CHECK (kind IN ('exam','quiz')),
  mountain text NOT NULL DEFAULT '',
  demo     boolean NOT NULL DEFAULT false,
  n        int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, mountain, demo)
);
