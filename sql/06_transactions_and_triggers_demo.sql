-- ============================================================
-- CIPHER HEIST: DETECTIVE ARCADE
-- 06 - TRANSACTIONS, TRIGGERS, CONSTRAINTS AND LOCKING DEMO
-- Run each numbered block separately in pgAdmin. Everything is rolled
-- back at the end of each block, so your real data stays untouched.
-- ============================================================

-- D1. TRIGGER DEMO: an accusation automatically changes the player's score.
BEGIN;
    INSERT INTO players (player_name) VALUES ('Demo Detective');
    INSERT INTO leaderboard (player_id, total_score, cases_solved)
        SELECT player_id, 0, 0 FROM players WHERE player_name = 'Demo Detective';
    INSERT INTO case_sessions (player_id, case_id)
        SELECT player_id, 1 FROM players WHERE player_name = 'Demo Detective';

    SELECT player_id, case_id, score, penalty_seconds, status
      FROM case_sessions WHERE player_id = (SELECT player_id FROM players WHERE player_name = 'Demo Detective');

    -- a WRONG accusation (suspect 101 is Nabia, the thief is Ibad = 103)
    INSERT INTO player_attempts (player_id, case_id, accused_suspect_id, is_correct, score_awarded, seconds_taken)
        SELECT player_id, 1, 101, FALSE, 0, 60 FROM players WHERE player_name = 'Demo Detective';

    -- the trigger trg_apply_attempt already updated the session: penalty_seconds = 30
    SELECT score, penalty_seconds, status FROM case_sessions
     WHERE player_id = (SELECT player_id FROM players WHERE player_name = 'Demo Detective');

    -- a CORRECT accusation: status becomes SOLVED, and the leaderboard trigger updates the total
    INSERT INTO player_attempts (player_id, case_id, accused_suspect_id, is_correct, score_awarded, seconds_taken)
        SELECT player_id, 1, 103, TRUE, 150, 120 FROM players WHERE player_name = 'Demo Detective';

    SELECT cs.status, cs.score, cs.best_score, l.total_score, l.cases_solved
      FROM case_sessions cs JOIN leaderboard l ON l.player_id = cs.player_id
     WHERE cs.player_id = (SELECT player_id FROM players WHERE player_name = 'Demo Detective');
ROLLBACK;   -- undo everything

-- D2. CONSTRAINT DEMO (each statement is expected to FAIL; run them one by one)
-- a) CHECK: difficulty must be Easy / Medium / Hard
--    INSERT INTO cases (case_id, case_title, case_description, difficulty, solution) VALUES (99, 'x', 'x', 'Impossible', 'x');
-- b) FOREIGN KEY: a suspect needs a real case
--    INSERT INTO suspects (suspect_id, case_id, suspect_name) VALUES (999, 12345, 'Ghost');
-- c) PARTIAL UNIQUE INDEX: a case can only have ONE decisive contradiction
--    UPDATE contradictions SET is_decisive = TRUE WHERE contradiction_id = 102;
-- d) UNIQUE: a player cannot collect the same clue twice
--    (see constraint uq_player_clue on clues_unlocked)

-- D3. ATOMIC TRANSACTION WITH SAVEPOINT
BEGIN;
    SAVEPOINT before_change;
    UPDATE cases SET time_limit_seconds = 300 WHERE case_id = 1;
    SELECT case_id, time_limit_seconds FROM cases WHERE case_id = 1;      -- shows 300
    ROLLBACK TO SAVEPOINT before_change;
    SELECT case_id, time_limit_seconds FROM cases WHERE case_id = 1;      -- back to 900
ROLLBACK;

-- D4. ROW LOCKING (what the game does so two fast clicks cannot cheat):
--     Session A:  BEGIN; SELECT * FROM case_sessions WHERE player_id = 1 AND case_id = 1 FOR UPDATE;
--     Session B:  the same SELECT ... FOR UPDATE waits until session A runs COMMIT or ROLLBACK.

-- D5. STORED PROCEDURE: restart a case for a player (keeps the best score)
-- CALL sp_restart_case(1, 2);
