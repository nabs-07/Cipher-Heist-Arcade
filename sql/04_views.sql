-- ============================================================
-- CIPHER HEIST: DETECTIVE ARCADE
-- 04 - VIEWS
-- Reusable read-only queries (never expose the hidden solution).
-- Database: PostgreSQL 12+   Run order: 01 -> 02 -> 03 -> 04
-- ============================================================

-- suspect + alibi + claimed location (never exposes cases.solution)
CREATE VIEW v_suspect_dossier AS
SELECT s.suspect_id, s.case_id, s.suspect_name, s.occupation, s.description,
       a.alibi_id, a.alibi_statement, a.alibi_time, l.location_name AS claimed_location
FROM suspects s
LEFT JOIN alibis a    ON a.suspect_id = s.suspect_id
LEFT JOIN locations l ON l.location_id = a.claimed_location_id;

-- how big each case is and the best score possible
CREATE VIEW v_case_catalog AS
SELECT c.case_id,
       (SELECT COUNT(*) FROM suspects s WHERE s.case_id = c.case_id) AS suspect_count,
       (SELECT COUNT(*) FROM clues k WHERE k.case_id = c.case_id)    AS clue_count,
       (SELECT COALESCE(SUM(k.points), 0) FROM clues k WHERE k.case_id = c.case_id)
     + (SELECT COALESCE(SUM(x.points), 0) FROM contradictions x WHERE x.case_id = c.case_id)
     + 200                                                           AS max_score
FROM cases c;

-- the global leaderboard ranked with a window function
CREATE VIEW v_leaderboard AS
SELECT p.player_name, l.total_score, l.cases_solved,
       RANK() OVER (ORDER BY l.total_score DESC, l.cases_solved DESC) AS rank
FROM leaderboard l JOIN players p ON p.player_id = l.player_id;
