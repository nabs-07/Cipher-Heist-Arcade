-- ============================================================
-- CIPHER HEIST: DETECTIVE ARCADE
-- 03 - FUNCTIONS AND TRIGGERS
-- Business rules that live INSIDE the database (scoring, leaderboard sync, helpers).
-- Database: PostgreSQL 12+   Run order: 01 -> 02 -> 03 -> 04
-- ============================================================

-- (a) every accusation updates the player's case session
CREATE OR REPLACE FUNCTION fn_apply_attempt() RETURNS TRIGGER AS $$
DECLARE
    sess   case_sessions%ROWTYPE;
    wrongs INT;
BEGIN
    SELECT * INTO sess FROM case_sessions
     WHERE player_id = NEW.player_id AND case_id = NEW.case_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF NEW.is_correct THEN
        UPDATE case_sessions
           SET score        = score + NEW.score_awarded,
               status       = 'SOLVED',
               finished_at  = NOW(),
               ever_solved  = TRUE,
               best_score   = GREATEST(best_score, score + NEW.score_awarded),
               best_seconds_taken = CASE WHEN score + NEW.score_awarded >= best_score
                                         THEN NEW.seconds_taken ELSE best_seconds_taken END
         WHERE player_id = NEW.player_id AND case_id = NEW.case_id;
    ELSE
        SELECT COUNT(*) INTO wrongs FROM player_attempts
         WHERE player_id = NEW.player_id AND case_id = NEW.case_id
           AND is_correct = FALSE AND attempted_at >= sess.started_at;

        UPDATE case_sessions
           SET score           = GREATEST(score - 15, 0),
               penalty_seconds = penalty_seconds + 30,
               status          = CASE WHEN wrongs >= 3 THEN 'FAILED' ELSE status END,
               fail_reason     = CASE WHEN wrongs >= 3 THEN 'ACCUSATIONS' ELSE fail_reason END,
               finished_at     = CASE WHEN wrongs >= 3 THEN NOW() ELSE finished_at END
         WHERE player_id = NEW.player_id AND case_id = NEW.case_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_apply_attempt
AFTER INSERT ON player_attempts
FOR EACH ROW EXECUTE FUNCTION fn_apply_attempt();

-- (b) the leaderboard is always the sum of a player's best case scores
CREATE OR REPLACE FUNCTION fn_sync_leaderboard() RETURNS TRIGGER AS $$
BEGIN
    UPDATE leaderboard
       SET total_score  = (SELECT COALESCE(SUM(best_score), 0) FROM case_sessions WHERE player_id = NEW.player_id),
           cases_solved = (SELECT COUNT(*) FROM case_sessions WHERE player_id = NEW.player_id AND ever_solved),
           updated_at   = NOW()
     WHERE player_id = NEW.player_id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sync_leaderboard
AFTER INSERT OR UPDATE OF best_score, ever_solved ON case_sessions
FOR EACH ROW EXECUTE FUNCTION fn_sync_leaderboard();

-- ---------- helper FUNCTIONS ----------
-- Seconds left on the clock for one player's run of one case.
CREATE OR REPLACE FUNCTION fn_seconds_left(p_player INT, p_case INT) RETURNS INT AS $$
    SELECT GREATEST(0, c.time_limit_seconds - cs.penalty_seconds
                       - EXTRACT(EPOCH FROM (COALESCE(cs.finished_at, NOW()) - cs.started_at))::INT)
    FROM case_sessions cs JOIN cases c ON c.case_id = cs.case_id
    WHERE cs.player_id = p_player AND cs.case_id = p_case;
$$ LANGUAGE sql STABLE;

-- Letter grade from a score and the maximum possible score.
CREATE OR REPLACE FUNCTION fn_grade(p_score INT, p_max INT) RETURNS CHAR AS $$
    SELECT CASE WHEN p_max <= 0 THEN 'C'
                WHEN p_score::NUMERIC / p_max >= 0.8 THEN 'S'
                WHEN p_score::NUMERIC / p_max >= 0.6 THEN 'A'
                WHEN p_score::NUMERIC / p_max >= 0.4 THEN 'B'
                ELSE 'C' END;
$$ LANGUAGE sql IMMUTABLE;

-- ---------- STORED PROCEDURE ----------
-- Restarts a case for a player: new clock, no clues/lies/hints, score 0 (best score is kept).
CREATE OR REPLACE PROCEDURE sp_restart_case(p_player INT, p_case INT) AS $$
BEGIN
    UPDATE case_sessions
       SET started_at = NOW(), score = 0, penalty_seconds = 0, status = 'ACTIVE',
           fail_reason = NULL, finished_at = NULL
     WHERE player_id = p_player AND case_id = p_case;
    DELETE FROM clues_unlocked WHERE player_id = p_player AND case_id = p_case;
    DELETE FROM player_contradictions
     WHERE player_id = p_player
       AND contradiction_id IN (SELECT contradiction_id FROM contradictions WHERE case_id = p_case);
    DELETE FROM hints_used
     WHERE player_id = p_player AND hint_id IN (SELECT hint_id FROM hints WHERE case_id = p_case);
END;
$$ LANGUAGE plpgsql;
