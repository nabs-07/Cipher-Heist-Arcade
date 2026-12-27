-- ============================================================
-- CIPHER HEIST: DETECTIVE ARCADE
-- 05 - DEMO QUERIES  (run one at a time in pgAdmin to show your teacher)
-- Not run by the game. Covers joins, aggregates, subqueries, CTEs,
-- window functions, set operations, views, functions and EXPLAIN.
-- ============================================================

-- Q1. Simple SELECT + ORDER BY: all cases, easiest first
SELECT case_id, case_title, difficulty, time_limit_seconds / 60 AS minutes
FROM cases
ORDER BY sort_order;

-- Q2. INNER JOIN: every suspect with their case and alibi
SELECT c.case_title, s.suspect_name, s.occupation, a.alibi_statement, l.location_name AS claimed_location
FROM suspects s
JOIN cases c      ON c.case_id = s.case_id
JOIN alibis a     ON a.suspect_id = s.suspect_id
LEFT JOIN locations l ON l.location_id = a.claimed_location_id
ORDER BY c.sort_order, s.suspect_id;

-- Q3. GROUP BY + aggregates: size of every case
SELECT c.case_title,
       COUNT(DISTINCT s.suspect_id) AS suspects,
       COUNT(DISTINCT k.clue_key)   AS clues,
       SUM(DISTINCT k.points)       AS distinct_clue_point_values
FROM cases c
LEFT JOIN suspects s ON s.case_id = c.case_id
LEFT JOIN clues k    ON k.case_id = c.case_id
GROUP BY c.case_id, c.case_title
ORDER BY c.case_id;

-- Q4. HAVING: cases whose clues are worth more than 50 points in total
SELECT c.case_title, SUM(k.points) AS total_clue_points
FROM cases c JOIN clues k ON k.case_id = c.case_id
GROUP BY c.case_id, c.case_title
HAVING SUM(k.points) > 50
ORDER BY total_clue_points DESC;

-- Q5. Subquery (IN): clues that are red herrings
SELECT clue_key, title FROM clues
WHERE evidence_id IN (SELECT evidence_id FROM evidence WHERE is_important = FALSE);

-- Q6. Correlated subquery: suspects who have at least one provable lie
SELECT s.suspect_name, s.occupation
FROM suspects s
WHERE EXISTS (SELECT 1 FROM contradictions x WHERE x.suspect_id = s.suspect_id);

-- Q7. The decisive lie of every case, joined to the event that proves it
SELECT c.case_title, s.suspect_name, te.event_time, te.description AS proof, x.points
FROM contradictions x
JOIN cases c            ON c.case_id = x.case_id
JOIN suspects s         ON s.suspect_id = x.suspect_id
JOIN timeline_events te ON te.event_id = x.event_id
WHERE x.is_decisive
ORDER BY c.case_id;

-- Q8. Maximum possible score per case (uses the view v_case_catalog)
SELECT c.case_title, v.clue_count, v.max_score
FROM v_case_catalog v JOIN cases c ON c.case_id = v.case_id
ORDER BY v.max_score DESC;

-- Q9. Window function RANK(): global leaderboard (view v_leaderboard)
SELECT rank, player_name, total_score, cases_solved
FROM v_leaderboard
ORDER BY rank, player_name;

-- Q10. Window function ROW_NUMBER() + PARTITION BY: timeline order inside each case
SELECT c.case_title,
       ROW_NUMBER() OVER (PARTITION BY te.case_id ORDER BY te.event_time) AS step,
       to_char(te.event_time, 'HH12:MI AM') AS at_time,
       te.description
FROM timeline_events te JOIN cases c ON c.case_id = te.case_id
ORDER BY te.case_id, step;

-- Q11. Window function LAG(): minutes between consecutive events of case 2
SELECT to_char(event_time, 'HH24:MI') AS at_time,
       description,
       EXTRACT(EPOCH FROM (event_time - LAG(event_time) OVER (ORDER BY event_time))) / 60 AS minutes_since_previous
FROM timeline_events
WHERE case_id = 2
ORDER BY event_time;

-- Q12. CTE (WITH): players' progress per case
WITH progress AS (
    SELECT cs.player_id, cs.case_id, cs.status, cs.best_score,
           (SELECT COUNT(*) FROM clues_unlocked cu
             WHERE cu.player_id = cs.player_id AND cu.case_id = cs.case_id) AS clues_found
    FROM case_sessions cs
)
SELECT p.player_name, c.case_title, pr.status, pr.clues_found, pr.best_score
FROM progress pr
JOIN players p ON p.player_id = pr.player_id
JOIN cases c   ON c.case_id = pr.case_id
ORDER BY p.player_name, c.case_id;

-- Q13. Set operation UNION: every named person in the database (suspects + players)
SELECT suspect_name AS person_name, 'suspect' AS kind FROM suspects
UNION
SELECT player_name, 'player' FROM players
ORDER BY kind, person_name;

-- Q14. string_agg: all suspects of each case on one line
SELECT c.case_title, string_agg(s.suspect_name, ', ' ORDER BY s.suspect_id) AS suspects
FROM cases c JOIN suspects s ON s.case_id = c.case_id
GROUP BY c.case_id, c.case_title
ORDER BY c.case_id;

-- Q15. Self-check: exactly ONE decisive contradiction per case (should return 5 rows of 1)
SELECT case_id, COUNT(*) AS decisive_count FROM contradictions WHERE is_decisive GROUP BY case_id ORDER BY case_id;

-- Q16. Calling the user-defined functions
SELECT fn_grade(275, 330) AS grade_for_275_of_330, fn_grade(100, 330) AS grade_for_100_of_330;

-- Q17. EXPLAIN: show the index being used to fetch a case's timeline
EXPLAIN ANALYZE
SELECT * FROM timeline_events WHERE case_id = 2 ORDER BY event_time;

-- Q18. Phone records with both people's names resolved by foreign keys
SELECT c.case_title, to_char(cl.call_time, 'HH12:MI AM') AS at_time,
       caller.suspect_name AS caller, receiver.suspect_name AS receiver, cl.call_summary
FROM call_logs cl
JOIN cases c        ON c.case_id = cl.case_id
JOIN suspects caller   ON caller.suspect_id = cl.caller_suspect_id
JOIN suspects receiver ON receiver.suspect_id = cl.receiver_suspect_id
ORDER BY cl.case_id, cl.call_time;
