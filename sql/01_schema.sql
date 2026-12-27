-- ============================================================
-- CIPHER HEIST: DETECTIVE ARCADE
-- 01 - SCHEMA (DDL)
-- Tables, primary/foreign keys, CHECK/UNIQUE constraints and indexes.
-- Database: PostgreSQL 12+   Run order: 01 -> 02 -> 03 -> 04
-- ============================================================


-- ---------- PLAYERS ----------
CREATE TABLE players (
    player_id   SERIAL PRIMARY KEY,
    player_name VARCHAR(50) NOT NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_players_name ON players (LOWER(player_name));

-- ---------- CASES AND THEIR STORY ----------
CREATE TABLE cases (
    case_id            INT PRIMARY KEY,
    case_title         VARCHAR(100) NOT NULL,
    case_description   TEXT NOT NULL,
    difficulty         VARCHAR(20) NOT NULL CHECK (difficulty IN ('Easy', 'Medium', 'Hard')),
    solution           VARCHAR(100) NOT NULL,           -- never sent to the browser
    is_active          BOOLEAN NOT NULL DEFAULT TRUE,
    tagline            VARCHAR(160),
    briefing           TEXT[],
    time_limit_seconds INT NOT NULL DEFAULT 900 CHECK (time_limit_seconds BETWEEN 120 AND 3600),
    icon               VARCHAR(8) DEFAULT '🔍',
    theme_color        VARCHAR(9) DEFAULT '#ffd60a',
    sort_order         INT NOT NULL DEFAULT 0
);

CREATE TABLE suspects (
    suspect_id   INT PRIMARY KEY,
    case_id      INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    suspect_name VARCHAR(100) NOT NULL,
    occupation   VARCHAR(100),
    description  TEXT,
    backstory    TEXT,
    catchphrase  TEXT,
    voice_gender VARCHAR(6) NOT NULL DEFAULT 'male' CHECK (voice_gender IN ('male', 'female')),
    voice_pitch  NUMERIC(3,2) NOT NULL DEFAULT 1.00,
    voice_rate   NUMERIC(3,2) NOT NULL DEFAULT 1.00,
    voice_alt    BOOLEAN NOT NULL DEFAULT FALSE,
    portrait     VARCHAR(160)
);

CREATE TABLE locations (
    location_id          INT PRIMARY KEY,
    case_id              INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    location_name        VARCHAR(100) NOT NULL,
    location_description TEXT,
    icon                 VARCHAR(8) DEFAULT '🔎'
);

CREATE TABLE alibis (
    alibi_id            INT PRIMARY KEY,
    suspect_id          INT NOT NULL REFERENCES suspects(suspect_id) ON DELETE CASCADE,
    alibi_statement     TEXT NOT NULL,
    alibi_time          VARCHAR(50),
    is_verified         BOOLEAN DEFAULT FALSE,
    claimed_location_id INT REFERENCES locations(location_id)
);

CREATE TABLE evidence (
    evidence_id          INT PRIMARY KEY,
    case_id              INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    location_id          INT REFERENCES locations(location_id),
    evidence_name        VARCHAR(100) NOT NULL,
    evidence_description TEXT,
    is_important         BOOLEAN DEFAULT FALSE
);

CREATE TABLE clues (
    clue_key       VARCHAR(30) PRIMARY KEY,
    case_id        INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    title          VARCHAR(80) NOT NULL,
    description    TEXT NOT NULL,
    evidence_id    INT REFERENCES evidence(evidence_id),
    points         INT NOT NULL DEFAULT 0 CHECK (points >= 0),
    is_red_herring BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE timeline_events (
    event_id    INT PRIMARY KEY,
    case_id     INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    event_time  TIMESTAMP NOT NULL,
    location_id INT REFERENCES locations(location_id),
    suspect_id  INT REFERENCES suspects(suspect_id),
    event_type  VARCHAR(20) NOT NULL CHECK (event_type IN ('ACCESS', 'CAMERA', 'MAINTENANCE', 'OBSERVATION')),
    description TEXT NOT NULL,
    evidence_id INT REFERENCES evidence(evidence_id)
);

-- A contradiction = one suspect's alibi that a recorded event disproves.
CREATE TABLE contradictions (
    contradiction_id INT PRIMARY KEY,
    case_id          INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    suspect_id       INT NOT NULL REFERENCES suspects(suspect_id),
    alibi_id         INT NOT NULL REFERENCES alibis(alibi_id),
    event_id         INT NOT NULL REFERENCES timeline_events(event_id),
    explanation      TEXT NOT NULL,
    is_decisive      BOOLEAN NOT NULL DEFAULT FALSE,
    points           INT NOT NULL DEFAULT 0 CHECK (points >= 0),
    suspect_reaction TEXT NOT NULL
);
-- exactly one decisive contradiction per case
CREATE UNIQUE INDEX uq_one_decisive_per_case ON contradictions(case_id) WHERE is_decisive;

CREATE TABLE hints (
    hint_id    INT PRIMARY KEY,
    case_id    INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    hint_text  TEXT NOT NULL,
    hint_level INT NOT NULL CHECK (hint_level BETWEEN 1 AND 3),
    point_cost INT NOT NULL DEFAULT 0
);

CREATE TABLE call_logs (
    call_id             INT PRIMARY KEY,
    case_id             INT NOT NULL REFERENCES cases(case_id) ON DELETE CASCADE,
    caller_name         VARCHAR(100) NOT NULL,
    receiver_name       VARCHAR(100) NOT NULL,
    call_time           TIMESTAMP,
    call_summary        TEXT,
    caller_suspect_id   INT REFERENCES suspects(suspect_id),
    receiver_suspect_id INT REFERENCES suspects(suspect_id)
);

-- ---------- PLAYER PROGRESS ----------
CREATE TABLE leaderboard (
    leaderboard_id SERIAL PRIMARY KEY,
    player_id      INT NOT NULL UNIQUE REFERENCES players(player_id) ON DELETE CASCADE,
    total_score    INT NOT NULL DEFAULT 0 CHECK (total_score >= 0),
    cases_solved   INT NOT NULL DEFAULT 0,
    updated_at     TIMESTAMP NOT NULL DEFAULT NOW()
);

-- one running (or finished) attempt of one case; the SERVER owns the clock
CREATE TABLE case_sessions (
    player_id          INT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    case_id            INT NOT NULL REFERENCES cases(case_id),
    started_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    score              INT NOT NULL DEFAULT 0,
    penalty_seconds    INT NOT NULL DEFAULT 0,
    status             VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SOLVED', 'FAILED')),
    fail_reason        VARCHAR(12),
    finished_at        TIMESTAMPTZ,
    best_score         INT NOT NULL DEFAULT 0,
    best_seconds_taken INT,
    ever_solved        BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (player_id, case_id)
);

CREATE TABLE clues_unlocked (
    unlock_id        SERIAL PRIMARY KEY,
    player_id        INT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    case_id          INT NOT NULL REFERENCES cases(case_id),
    clue_key         VARCHAR(30) NOT NULL REFERENCES clues(clue_key),
    clue_description TEXT NOT NULL,
    unlocked_at      TIMESTAMP NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_player_clue UNIQUE (player_id, case_id, clue_key)
);

CREATE TABLE player_contradictions (
    player_id        INT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    contradiction_id INT NOT NULL REFERENCES contradictions(contradiction_id),
    found_at         TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (player_id, contradiction_id)
);

CREATE TABLE hints_used (
    player_id INT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    hint_id   INT NOT NULL REFERENCES hints(hint_id),
    used_at   TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (player_id, hint_id)
);

CREATE TABLE player_attempts (
    attempt_id         SERIAL PRIMARY KEY,
    player_id          INT NOT NULL REFERENCES players(player_id) ON DELETE CASCADE,
    case_id            INT NOT NULL REFERENCES cases(case_id),
    accused_suspect_id INT REFERENCES suspects(suspect_id),
    is_correct         BOOLEAN NOT NULL,
    attempted_at       TIMESTAMP NOT NULL DEFAULT NOW(),
    score_awarded      INT NOT NULL DEFAULT 0 CHECK (score_awarded >= 0),
    seconds_taken      INT
);

-- ---------- INDEXES ----------
CREATE INDEX idx_suspects_case     ON suspects(case_id);
CREATE INDEX idx_locations_case    ON locations(case_id);
CREATE INDEX idx_evidence_case     ON evidence(case_id);
CREATE INDEX idx_clues_case        ON clues(case_id);
CREATE INDEX idx_clues_evidence    ON clues(evidence_id);
CREATE INDEX idx_timeline_case     ON timeline_events(case_id, event_time);
CREATE INDEX idx_timeline_evidence ON timeline_events(evidence_id);
CREATE INDEX idx_contra_case       ON contradictions(case_id);
CREATE INDEX idx_hints_case        ON hints(case_id);
CREATE INDEX idx_calls_case_time   ON call_logs(case_id, call_time);
CREATE INDEX idx_sessions_player   ON case_sessions(player_id);
CREATE INDEX idx_unlocked_player   ON clues_unlocked(player_id, case_id);
CREATE INDEX idx_attempts_player   ON player_attempts(player_id, case_id);
