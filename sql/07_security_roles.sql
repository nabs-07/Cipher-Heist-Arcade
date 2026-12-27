-- ============================================================
-- CIPHER HEIST: DETECTIVE ARCADE
-- 07 - SECURITY: a limited database user for the game (optional demo)
-- The game never needs superuser rights. Run as the postgres user.
-- ============================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cipher_game_user') THEN
        CREATE ROLE cipher_game_user LOGIN PASSWORD 'change_me_please';
    END IF;
END $$;

GRANT CONNECT ON DATABASE cipher_heist_arcade TO cipher_game_user;
GRANT USAGE ON SCHEMA public TO cipher_game_user;

-- read-only story tables
GRANT SELECT ON cases, suspects, locations, alibis, evidence, clues, timeline_events,
                contradictions, hints, call_logs TO cipher_game_user;
-- read/write player-progress tables
GRANT SELECT, INSERT, UPDATE, DELETE ON players, leaderboard, case_sessions, clues_unlocked,
                player_contradictions, hints_used, player_attempts TO cipher_game_user;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO cipher_game_user;
GRANT SELECT ON v_suspect_dossier, v_case_catalog, v_leaderboard TO cipher_game_user;
