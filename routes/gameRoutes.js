const express = require('express');
const router = express.Router();
const pool = require('../config/db');

const MAX_WRONG = 3;          // accusations allowed per run
const SOLVE_REWARD = 100;     // base points for catching the thief
const SPEED_BONUS_MAX = 100;  // extra points for time left on the clock
const WRONG_ACCUSE_PENALTY = 15;
const WRONG_ACCUSE_SECONDS = 30;
const CALLOUT_PENALTY = 3;

function toId(value) {
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : null;
}

function fail(res, status, message, extra) {
    return res.status(status).json(Object.assign({ success: false, message }, extra || {}));
}

// ------------------------------------------------------------------
// SESSION HELPERS
// A "session" = one player's run of one case. The SERVER owns the clock.
// ------------------------------------------------------------------
const SESSION_SQL = `
    SELECT cs.player_id, cs.case_id, cs.status, cs.fail_reason, cs.score, cs.penalty_seconds,
           cs.best_score, cs.ever_solved,
           c.time_limit_seconds AS time_limit,
           EXTRACT(EPOCH FROM (NOW() - cs.started_at))::int AS elapsed
    FROM case_sessions cs
    JOIN cases c ON c.case_id = cs.case_id
    WHERE cs.player_id = $1 AND cs.case_id = $2`;

function withClock(row) {
    if (!row) return null;
    row.secondsLeft = Math.max(0, row.time_limit - row.elapsed - row.penalty_seconds);
    return row;
}

// Loads a session; if the clock ran out while it was ACTIVE, marks it FAILED.
async function loadSession(db, playerId, caseId, lock) {
    const r = await db.query(SESSION_SQL + (lock ? ' FOR UPDATE OF cs' : ''), [playerId, caseId]);
    const s = withClock(r.rows[0]);
    if (s && s.status === 'ACTIVE' && s.secondsLeft <= 0) {
        await db.query(
            `UPDATE case_sessions SET status = 'FAILED', fail_reason = 'TIME', finished_at = NOW()
             WHERE player_id = $1 AND case_id = $2 AND status = 'ACTIVE'`,
            [playerId, caseId]
        );
        s.status = 'FAILED';
        s.fail_reason = 'TIME';
    }
    return s;
}

function endedPayload(s) {
    return { code: 'ENDED', status: s.status, failReason: s.fail_reason };
}

async function ensureCase(db, caseId) {
    const r = await db.query(`SELECT case_id FROM cases WHERE case_id = $1 AND is_active`, [caseId]);
    return r.rows.length > 0;
}

// ==========================================
// START / RESUME A PLAYER
// ==========================================
router.post('/start', async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 30);
    if (name.length < 2) {
        return fail(res, 400, 'Enter a detective name (at least 2 letters).');
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let result = await client.query(
            `SELECT player_id, player_name FROM players
             WHERE LOWER(player_name) = LOWER($1) ORDER BY player_id LIMIT 1`,
            [name]
        );
        let player = result.rows[0];
        const returning = Boolean(player);

        if (!player) {
            result = await client.query(
                `INSERT INTO players (player_name) VALUES ($1) RETURNING player_id, player_name`,
                [name]
            );
            player = result.rows[0];
        }
        await client.query(
            `INSERT INTO leaderboard (player_id, total_score, cases_solved)
             VALUES ($1, 0, 0) ON CONFLICT (player_id) DO NOTHING`,
            [player.player_id]
        );
        await client.query('COMMIT');
        res.json({ success: true, playerId: player.player_id, playerName: player.player_name, returning });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Start error:', error.message);
        fail(res, 500, 'Could not start.');
    } finally {
        client.release();
    }
});

// ==========================================
// CASE SELECT: every case + this player's progress
// ==========================================
router.get('/cases/:playerId', async (req, res) => {
    const playerId = toId(req.params.playerId);
    if (!playerId) return fail(res, 400, 'Invalid player.');

    try {
        // time out any run whose clock already ran out
        await pool.query(
            `UPDATE case_sessions cs SET status = 'FAILED', fail_reason = 'TIME', finished_at = NOW()
             FROM cases c
             WHERE c.case_id = cs.case_id AND cs.player_id = $1 AND cs.status = 'ACTIVE'
               AND EXTRACT(EPOCH FROM (NOW() - cs.started_at)) + cs.penalty_seconds >= c.time_limit_seconds`,
            [playerId]
        );

        const [cases, me] = await Promise.all([
            pool.query(
                `SELECT c.case_id, c.case_title, c.tagline, c.case_description, c.difficulty, c.icon,
                        c.theme_color, c.time_limit_seconds, v.suspect_count::int AS suspect_count, v.clue_count::int AS clue_count, v.max_score::int AS max_score,
                        cs.status, cs.score, cs.best_score, COALESCE(cs.ever_solved, FALSE) AS ever_solved,
                        (SELECT COUNT(*)::int FROM clues_unlocked cu
                          WHERE cu.player_id = $1 AND cu.case_id = c.case_id) AS clues_found
                 FROM cases c
                 JOIN v_case_catalog v ON v.case_id = c.case_id
                 LEFT JOIN case_sessions cs ON cs.case_id = c.case_id AND cs.player_id = $1
                 WHERE c.is_active
                 ORDER BY c.sort_order, c.case_id`,
                [playerId]
            ),
            pool.query(
                `SELECT p.player_name, COALESCE(l.total_score, 0) AS total_score,
                        COALESCE(l.cases_solved, 0) AS cases_solved
                 FROM players p LEFT JOIN leaderboard l ON l.player_id = p.player_id
                 WHERE p.player_id = $1`,
                [playerId]
            )
        ]);
        if (me.rows.length === 0) return fail(res, 404, 'Player not found.');
        res.json({ success: true, cases: cases.rows, player: me.rows[0] });
    } catch (error) {
        console.error('Cases error:', error.message);
        fail(res, 500, 'Could not load the cases.');
    }
});

// ==========================================
// INTRO: briefing + line-up shown BEFORE the clock starts
// ==========================================
router.get('/case/:caseId/intro', async (req, res) => {
    const caseId = toId(req.params.caseId);
    if (!caseId) return fail(res, 400, 'Invalid case.');
    try {
        const [c, sus] = await Promise.all([
            pool.query(
                `SELECT case_id, case_title, tagline, case_description, difficulty, icon, theme_color,
                        briefing, time_limit_seconds FROM cases WHERE case_id = $1 AND is_active`, [caseId]),
            pool.query(
                `SELECT suspect_id, suspect_name, occupation, voice_gender, portrait
                 FROM suspects WHERE case_id = $1 ORDER BY suspect_id`, [caseId])
        ]);
        if (c.rows.length === 0) return fail(res, 404, 'Case not found.');
        res.json({ success: true, case: c.rows[0], suspects: sus.rows });
    } catch (error) {
        console.error('Intro error:', error.message);
        fail(res, 500, 'Could not open the case file.');
    }
});

// ==========================================
// BEGIN (or resume / restart) A CASE
// ==========================================
router.post('/case/:caseId/begin', async (req, res) => {
    const caseId = toId(req.params.caseId);
    const playerId = toId(req.body.playerId);
    const restart = req.body.restart === true;
    if (!caseId || !playerId) return fail(res, 400, 'Invalid request.');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (!(await ensureCase(client, caseId))) {
            await client.query('ROLLBACK');
            return fail(res, 404, 'Case not found.');
        }

        const created = await client.query(
            `INSERT INTO case_sessions (player_id, case_id)
             SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM players WHERE player_id = $1)
             ON CONFLICT (player_id, case_id) DO NOTHING RETURNING player_id`,
            [playerId, caseId]
        );

        let s = await loadSession(client, playerId, caseId, true);
        if (!s) {
            await client.query('ROLLBACK');
            return fail(res, 404, 'Player not found.');
        }

        let fresh = created.rows.length > 0;
        if (restart && s.status !== 'ACTIVE') {
            await client.query(
                `UPDATE case_sessions
                 SET started_at = NOW(), score = 0, penalty_seconds = 0, status = 'ACTIVE',
                     fail_reason = NULL, finished_at = NULL
                 WHERE player_id = $1 AND case_id = $2`,
                [playerId, caseId]
            );
            await client.query(`DELETE FROM clues_unlocked WHERE player_id = $1 AND case_id = $2`, [playerId, caseId]);
            await client.query(
                `DELETE FROM player_contradictions WHERE player_id = $1
                   AND contradiction_id IN (SELECT contradiction_id FROM contradictions WHERE case_id = $2)`,
                [playerId, caseId]
            );
            await client.query(
                `DELETE FROM hints_used WHERE player_id = $1
                   AND hint_id IN (SELECT hint_id FROM hints WHERE case_id = $2)`,
                [playerId, caseId]
            );
            s = await loadSession(client, playerId, caseId, false);
            fresh = true;
        }

        await client.query('COMMIT');
        res.json({ success: true, status: s.status, fresh, secondsLeft: s.secondsLeft });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Begin error:', error.message);
        fail(res, 500, 'Could not open the case file.');
    } finally {
        client.release();
    }
});

// ==========================================
// STATE: everything the game screen needs.
// The solution and red-herring flags are never sent while playing.
// ==========================================
const TIMELINE_ALL = `
    SELECT te.event_id, to_char(te.event_time, 'HH12:MI AM') AS time_label,
           l.location_name, te.event_type, te.description,
           s.suspect_name
    FROM timeline_events te
    LEFT JOIN locations l ON l.location_id = te.location_id
    LEFT JOIN suspects s ON s.suspect_id = te.suspect_id
    WHERE te.case_id = $1 `;

router.get('/case/:caseId/state/:playerId', async (req, res) => {
    const caseId = toId(req.params.caseId);
    const playerId = toId(req.params.playerId);
    if (!caseId || !playerId) return fail(res, 400, 'Invalid request.');

    try {
        const caseRow = await pool.query(
            `SELECT case_id, case_title, tagline, case_description, difficulty, icon, theme_color,
                    briefing, time_limit_seconds
             FROM cases WHERE case_id = $1 AND is_active`,
            [caseId]
        );
        if (caseRow.rows.length === 0) return fail(res, 404, 'Case not found.');

        const s = await loadSession(pool, playerId, caseId, false);
        if (!s) return fail(res, 404, 'You have not opened this case yet.');
        const finished = s.status !== 'ACTIVE';

        const [suspects, locations, evidence, collected, timeline, found, hintsUsed, nextHint,
               attempts, calls] = await Promise.all([
            pool.query(
                `SELECT d.suspect_id, d.alibi_id, d.suspect_name, d.occupation, d.description,
                        s.backstory, s.catchphrase, s.voice_gender, s.voice_pitch::float AS voice_pitch,
                        s.voice_rate::float AS voice_rate, s.voice_alt, s.portrait,
                        d.alibi_statement, d.alibi_time, d.claimed_location
                 FROM v_suspect_dossier d JOIN suspects s ON s.suspect_id = d.suspect_id
                 WHERE d.case_id = $1 ORDER BY d.suspect_id`,
                [caseId]
            ),
            pool.query(
                `SELECT location_id, location_name, location_description, icon
                 FROM locations WHERE case_id = $1 ORDER BY location_id`,
                [caseId]
            ),
            pool.query(
                `SELECT e.evidence_id, e.location_id, e.evidence_name
                 FROM evidence e JOIN clues c ON c.evidence_id = e.evidence_id
                 WHERE e.case_id = $1 ORDER BY e.evidence_id`,
                [caseId]
            ),
            pool.query(
                `SELECT c.clue_key, c.title, c.description, c.points, c.evidence_id
                 FROM clues_unlocked cu JOIN clues c ON c.clue_key = cu.clue_key
                 WHERE cu.player_id = $1 AND cu.case_id = $2 ORDER BY cu.unlocked_at, cu.unlock_id`,
                [playerId, caseId]
            ),
            // A timeline event is only visible once its clue is on the player's board.
            pool.query(
                TIMELINE_ALL + (finished ? '' : `
                  AND (te.evidence_id IS NULL OR EXISTS (
                        SELECT 1 FROM clues_unlocked cu JOIN clues c ON c.clue_key = cu.clue_key
                        WHERE cu.player_id = $2 AND c.evidence_id = te.evidence_id))`) +
                ' ORDER BY te.event_time',
                finished ? [caseId] : [caseId, playerId]
            ),
            pool.query(
                `SELECT c.contradiction_id, c.suspect_id, c.explanation, c.points, c.is_decisive
                 FROM player_contradictions pc JOIN contradictions c ON c.contradiction_id = pc.contradiction_id
                 WHERE pc.player_id = $1 AND c.case_id = $2 ORDER BY pc.found_at`,
                [playerId, caseId]
            ),
            pool.query(
                `SELECT h.hint_level, h.hint_text FROM hints_used hu JOIN hints h ON h.hint_id = hu.hint_id
                 WHERE hu.player_id = $1 AND h.case_id = $2 ORDER BY h.hint_level`,
                [playerId, caseId]
            ),
            pool.query(
                `SELECT hint_level, point_cost FROM hints
                 WHERE case_id = $1 AND hint_id NOT IN (SELECT hint_id FROM hints_used WHERE player_id = $2)
                 ORDER BY hint_level, hint_id LIMIT 1`,
                [caseId, playerId]
            ),
            pool.query(
                `SELECT COUNT(*)::int AS wrong FROM player_attempts pa
                 JOIN case_sessions cs ON cs.player_id = pa.player_id AND cs.case_id = pa.case_id
                 WHERE pa.player_id = $1 AND pa.case_id = $2 AND NOT pa.is_correct
                   AND pa.attempted_at >= cs.started_at`,
                [playerId, caseId]
            ),
            pool.query(
                `SELECT call_id, to_char(call_time, 'HH12:MI AM') AS time_label, caller_name,
                        receiver_name, call_summary
                 FROM call_logs WHERE case_id = $1 ORDER BY call_time`,
                [caseId]
            )
        ]);

        const wrong = attempts.rows[0].wrong;
        let reveal = null;

        if (finished) {
            const [culprit, decisive, cat] = await Promise.all([
                pool.query(
                    `SELECT s.suspect_id, s.suspect_name FROM cases c
                     JOIN suspects s ON s.case_id = c.case_id AND s.suspect_name = c.solution
                     WHERE c.case_id = $1`,
                    [caseId]
                ),
                pool.query(
                    `SELECT explanation FROM contradictions WHERE case_id = $1 AND is_decisive`,
                    [caseId]
                ),
                pool.query(`SELECT max_score::int AS max_score FROM v_case_catalog WHERE case_id = $1`, [caseId])
            ]);
            reveal = {
                culpritId: culprit.rows[0] ? culprit.rows[0].suspect_id : null,
                culprit: culprit.rows[0] ? culprit.rows[0].suspect_name : null,
                explanation: decisive.rows[0] ? decisive.rows[0].explanation : null,
                maxScore: cat.rows[0] ? cat.rows[0].max_score : 0
            };
        }

        res.json({
            success: true,
            case: caseRow.rows[0],
            session: {
                status: s.status, failReason: s.fail_reason, score: s.score, secondsLeft: s.secondsLeft,
                timeLimit: s.time_limit, penaltySeconds: s.penalty_seconds, bestScore: s.best_score
            },
            suspects: suspects.rows,
            locations: locations.rows,
            evidence: evidence.rows,
            collected: collected.rows,
            timeline: timeline.rows,
            found: found.rows,
            hintsUsed: hintsUsed.rows,
            nextHint: nextHint.rows[0]
                ? { level: nextHint.rows[0].hint_level, cost: nextHint.rows[0].point_cost } : null,
            attemptsLeft: Math.max(0, MAX_WRONG - wrong),
            calls: calls.rows,
            reveal
        });
    } catch (error) {
        console.error('State error:', error.message);
        fail(res, 500, 'Could not load the case.');
    }
});

// ==========================================
// COLLECT A CLUE (once per player, enforced by the database)
// ==========================================
router.post('/case/:caseId/collect', async (req, res) => {
    const caseId = toId(req.params.caseId);
    const playerId = toId(req.body.playerId);
    const evidenceId = toId(req.body.evidenceId);
    if (!caseId || !playerId || !evidenceId) return fail(res, 400, 'Invalid request.');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const s = await loadSession(client, playerId, caseId, true);
        if (!s) { await client.query('ROLLBACK'); return fail(res, 404, 'Open the case first.'); }
        if (s.status !== 'ACTIVE') {
            await client.query('COMMIT');
            return fail(res, 409, 'Time is up for this case.', endedPayload(s));
        }

        const clueResult = await client.query(
            `SELECT clue_key, title, description, points FROM clues WHERE evidence_id = $1 AND case_id = $2`,
            [evidenceId, caseId]
        );
        if (clueResult.rows.length === 0) {
            await client.query('ROLLBACK');
            return fail(res, 404, 'Nothing useful to collect here.');
        }
        const clue = clueResult.rows[0];

        const inserted = await client.query(
            `INSERT INTO clues_unlocked (player_id, case_id, clue_description, clue_key, unlocked_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT ON CONSTRAINT uq_player_clue DO NOTHING RETURNING unlock_id`,
            [playerId, caseId, clue.description, clue.clue_key]
        );
        const newlyUnlocked = inserted.rows.length > 0;

        let score = s.score;
        if (newlyUnlocked) {
            const u = await client.query(
                `UPDATE case_sessions SET score = score + $3 WHERE player_id = $1 AND case_id = $2 RETURNING score`,
                [playerId, caseId, clue.points]
            );
            score = u.rows[0].score;
        }
        await client.query('COMMIT');
        res.json({ success: true, newlyUnlocked, clue, score, secondsLeft: s.secondsLeft });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Collect error:', error.message);
        fail(res, 500, 'Could not record the clue.');
    } finally {
        client.release();
    }
});

// ==========================================
// CATCH THE LIE: alibi + timeline event. The database decides with a JOIN.
// ==========================================
router.post('/case/:caseId/contradiction', async (req, res) => {
    const caseId = toId(req.params.caseId);
    const playerId = toId(req.body.playerId);
    const alibiId = toId(req.body.alibiId);
    const eventId = toId(req.body.eventId);
    if (!caseId || !playerId || !alibiId || !eventId) return fail(res, 400, 'Invalid request.');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const s = await loadSession(client, playerId, caseId, true);
        if (!s) { await client.query('ROLLBACK'); return fail(res, 404, 'Open the case first.'); }
        if (s.status !== 'ACTIVE') {
            await client.query('COMMIT');
            return fail(res, 409, 'Time is up for this case.', endedPayload(s));
        }

        const visible = await client.query(
            `SELECT 1 FROM timeline_events te
             WHERE te.event_id = $1 AND te.case_id = $2
               AND (te.evidence_id IS NULL OR EXISTS (
                    SELECT 1 FROM clues_unlocked cu JOIN clues c ON c.clue_key = cu.clue_key
                    WHERE cu.player_id = $3 AND c.evidence_id = te.evidence_id))`,
            [eventId, caseId, playerId]
        );
        if (visible.rows.length === 0) {
            await client.query('ROLLBACK');
            return fail(res, 400, 'You have not discovered that event yet.');
        }

        const match = await client.query(
            `SELECT c.contradiction_id, c.explanation, c.is_decisive, c.points, c.suspect_reaction,
                    s.suspect_id, s.suspect_name
             FROM contradictions c JOIN suspects s ON s.suspect_id = c.suspect_id
             WHERE c.case_id = $1 AND c.alibi_id = $2 AND c.event_id = $3`,
            [caseId, alibiId, eventId]
        );

        let payload;
        let delta = 0;

        if (match.rows.length === 0) {
            delta = -CALLOUT_PENALTY;
            payload = { result: 'NONE', penalty: CALLOUT_PENALTY };
        } else {
            const m = match.rows[0];
            const inserted = await client.query(
                `INSERT INTO player_contradictions (player_id, contradiction_id)
                 VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING contradiction_id`,
                [playerId, m.contradiction_id]
            );
            const isNew = inserted.rows.length > 0;
            if (isNew) delta = m.points;
            payload = {
                result: !isNew ? 'ALREADY' : m.is_decisive ? 'DECISIVE' : m.points > 0 ? 'SUSPICIOUS' : 'DEAD_END',
                suspectId: m.suspect_id,
                suspectName: m.suspect_name,
                explanation: m.explanation,
                reaction: m.suspect_reaction,
                points: isNew ? m.points : 0
            };
        }

        const u = await client.query(
            `UPDATE case_sessions SET score = GREATEST(score + $3, 0)
             WHERE player_id = $1 AND case_id = $2 RETURNING score`,
            [playerId, caseId, delta]
        );
        await client.query('COMMIT');
        res.json(Object.assign({ success: true, score: u.rows[0].score, secondsLeft: s.secondsLeft }, payload));
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Contradiction error:', error.message);
        fail(res, 500, 'Could not check that.');
    } finally {
        client.release();
    }
});

// ==========================================
// HINTS (cost points)
// ==========================================
router.post('/case/:caseId/hint', async (req, res) => {
    const caseId = toId(req.params.caseId);
    const playerId = toId(req.body.playerId);
    if (!caseId || !playerId) return fail(res, 400, 'Invalid request.');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const s = await loadSession(client, playerId, caseId, true);
        if (!s) { await client.query('ROLLBACK'); return fail(res, 404, 'Open the case first.'); }
        if (s.status !== 'ACTIVE') {
            await client.query('COMMIT');
            return fail(res, 409, 'Time is up for this case.', endedPayload(s));
        }

        const next = await client.query(
            `SELECT hint_id, hint_level, hint_text, point_cost FROM hints
             WHERE case_id = $1 AND hint_id NOT IN (SELECT hint_id FROM hints_used WHERE player_id = $2)
             ORDER BY hint_level, hint_id LIMIT 1`,
            [caseId, playerId]
        );
        if (next.rows.length === 0) {
            await client.query('ROLLBACK');
            return fail(res, 404, 'No more hints. You have them all!');
        }
        const h = next.rows[0];
        await client.query(
            `INSERT INTO hints_used (player_id, hint_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [playerId, h.hint_id]
        );
        const u = await client.query(
            `UPDATE case_sessions SET score = GREATEST(score - $3, 0)
             WHERE player_id = $1 AND case_id = $2 RETURNING score`,
            [playerId, caseId, h.point_cost]
        );
        const following = await client.query(
            `SELECT hint_level, point_cost FROM hints
             WHERE case_id = $1 AND hint_id NOT IN (SELECT hint_id FROM hints_used WHERE player_id = $2)
             ORDER BY hint_level, hint_id LIMIT 1`,
            [caseId, playerId]
        );
        await client.query('COMMIT');
        res.json({
            success: true,
            hint: { level: h.hint_level, text: h.hint_text, cost: h.point_cost },
            score: u.rows[0].score,
            secondsLeft: s.secondsLeft,
            nextHint: following.rows[0]
                ? { level: following.rows[0].hint_level, cost: following.rows[0].point_cost } : null
        });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Hint error:', error.message);
        fail(res, 500, 'Could not get a hint.');
    } finally {
        client.release();
    }
});

// ==========================================
// ACCUSE: the server compares with cases.solution.
// The TRIGGER trg_apply_attempt updates the case session and the leaderboard.
// ==========================================
function gradeFor(score, max) {
    const p = max > 0 ? score / max : 0;
    return p >= 0.8 ? 'S' : p >= 0.6 ? 'A' : p >= 0.4 ? 'B' : 'C';
}

router.post('/case/:caseId/accuse', async (req, res) => {
    const caseId = toId(req.params.caseId);
    const playerId = toId(req.body.playerId);
    const suspectId = toId(req.body.suspectId);
    if (!caseId || !playerId || !suspectId) return fail(res, 400, 'Invalid request.');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        // the lock means two fast clicks cannot sneak in an extra accusation
        const s = await loadSession(client, playerId, caseId, true);
        if (!s) { await client.query('ROLLBACK'); return fail(res, 404, 'Open the case first.'); }
        if (s.status !== 'ACTIVE') {
            await client.query('COMMIT');
            return fail(res, 409, 'This case is already finished.', endedPayload(s));
        }

        const check = await client.query(
            `SELECT s.suspect_name, (s.suspect_name = c.solution) AS is_thief
             FROM suspects s JOIN cases c ON c.case_id = s.case_id
             WHERE s.suspect_id = $1 AND c.case_id = $2`,
            [suspectId, caseId]
        );
        if (check.rows.length === 0) {
            await client.query('ROLLBACK');
            return fail(res, 400, 'That is not a suspect in this case.');
        }
        const accused = check.rows[0];

        const bonus = accused.is_thief
            ? Math.floor(SPEED_BONUS_MAX * s.secondsLeft / s.time_limit) : 0;
        const awarded = accused.is_thief ? SOLVE_REWARD + bonus : 0;

        await client.query(
            `INSERT INTO player_attempts
                (player_id, case_id, accused_suspect_id, is_correct, attempted_at, score_awarded, seconds_taken)
             VALUES ($1, $2, $3, $4, NOW(), $5, $6)`,
            [playerId, caseId, suspectId, accused.is_thief, awarded, s.elapsed]
        );

        const after = await loadSession(client, playerId, caseId, false);
        const wrong = (await client.query(
            `SELECT COUNT(*)::int AS n FROM player_attempts pa
             JOIN case_sessions cs ON cs.player_id = pa.player_id AND cs.case_id = pa.case_id
             WHERE pa.player_id = $1 AND pa.case_id = $2 AND NOT pa.is_correct AND pa.attempted_at >= cs.started_at`,
            [playerId, caseId]
        )).rows[0].n;

        let extra = {};
        if (accused.is_thief) {
            const cat = await client.query(`SELECT max_score::int AS max_score FROM v_case_catalog WHERE case_id = $1`, [caseId]);
            const rank = await client.query(
                `SELECT rank FROM v_leaderboard v JOIN players p ON p.player_name = v.player_name
                 WHERE p.player_id = $1 LIMIT 1`, [playerId]);
            const total = await client.query(`SELECT total_score FROM leaderboard WHERE player_id = $1`, [playerId]);
            extra = {
                culprit: accused.suspect_name,
                scoreAwarded: awarded,
                bonus,
                secondsTaken: s.elapsed,
                caseScore: after.score,
                maxScore: cat.rows[0].max_score,
                grade: gradeFor(after.score, cat.rows[0].max_score),
                totalScore: total.rows[0] ? total.rows[0].total_score : 0,
                rank: rank.rows[0] ? Number(rank.rows[0].rank) : null
            };
        }
        await client.query('COMMIT');

        res.json(Object.assign({
            success: true,
            correct: accused.is_thief,
            accusedName: accused.suspect_name,
            penalty: WRONG_ACCUSE_PENALTY,
            penaltySeconds: WRONG_ACCUSE_SECONDS,
            attemptsLeft: Math.max(0, MAX_WRONG - wrong),
            gameOver: after.status === 'FAILED',
            score: after.score,
            secondsLeft: after.secondsLeft
        }, extra));
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Accuse error:', error.message);
        fail(res, 500, 'Could not process the accusation.');
    } finally {
        client.release();
    }
});

// ==========================================
// LEADERBOARD (window function RANK) - global, or per case
// ==========================================
router.get('/leaderboard', async (req, res) => {
    const caseId = toId(req.query.caseId);
    try {
        let result;
        if (caseId) {
            result = await pool.query(
                `SELECT p.player_name, cs.best_score AS total_score, 1 AS cases_solved,
                        RANK() OVER (ORDER BY cs.best_score DESC, cs.best_seconds_taken ASC) AS rank
                 FROM case_sessions cs JOIN players p ON p.player_id = cs.player_id
                 WHERE cs.case_id = $1 AND cs.ever_solved
                 ORDER BY rank, p.player_name LIMIT 10`,
                [caseId]
            );
        } else {
            result = await pool.query(
                `SELECT player_name, total_score, cases_solved, rank
                 FROM v_leaderboard ORDER BY rank, player_name LIMIT 10`
            );
        }
        res.json({ success: true, rows: result.rows });
    } catch (error) {
        console.error('Leaderboard error:', error.message);
        fail(res, 500, 'Could not load the leaderboard.');
    }
});

module.exports = router;
