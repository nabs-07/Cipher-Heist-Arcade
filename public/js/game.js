/* ==========================================================
   CIPHER HEIST - Detective Arcade
   One page, never reloads -> music never restarts.
   The SERVER owns the clock, the score and the solution.
   ========================================================== */
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const S = window.Sound;
    const sfx = S.sfx;

    // ---------- storage / api helpers ----------
    function store(key, value) {
        try {
            if (value === undefined) return localStorage.getItem(key);
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
        } catch (e) { /* storage may be blocked */ }
        return null;
    }

    async function api(path, options) {
        const res = await fetch('/api/game' + path, options);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) {
            const err = new Error((data.message || 'The server did not understand this request') + ' (code ' + res.status + ')');
            err.data = data;
            throw err;
        }
        return data;
    }

    function post(path, body) {
        return api(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
    }

    function esc(text) {
        const d = document.createElement('div');
        d.textContent = text == null ? '' : String(text);
        return d.innerHTML;
    }

    function shortName() { return (state.playerName || 'Rookie').replace(/^detective\s+/i, '') || 'Rookie'; }

    const CHIEF = { gender: 'male', pitch: 0.8, rate: 0.95, alt: false };
    const COVER = [
        ['NABIA', 'images/nabia/nabia-front.png', 'female'],
        ['HASAN', 'images/hasan/hasan-front.jpg', 'male'],
        ['IBAD', 'images/ibad/ibad-front.png', 'male'],
        ['NAQSH', 'images/naqsh/naqsh-front.png', 'female']
    ];

    const state = {
        playerId: null, playerName: '',
        cases: [], player: null,
        caseId: null, g: null, intro: null,
        people: {},                 // suspect_id -> suspect (for faces)
        deadline: 0, total: 0, timer: null, lastSec: null, expiring: false,
        greeted: false, busy: false,
        lastResult: null
    };

    // ---------- small UI helpers ----------
    function voiceOf(s) {
        return { gender: s.voice_gender, pitch: s.voice_pitch, rate: s.voice_rate, alt: s.voice_alt };
    }

    function faceSlot(s, cls) {
        return '<span class="face-slot ' + (cls || '') + '" data-sid="' + s.suspect_id + '"></span>';
    }

    function hydrate(root) {
        root.querySelectorAll('.face-slot').forEach((slot) => {
            const p = state.people[slot.dataset.sid];
            if (!p) return;
            slot.innerHTML = '';
            slot.appendChild(window.Avatar.face(p));
        });
    }

    function setPeople(list) {
        list.forEach((p) => { state.people[p.suspect_id] = Object.assign(state.people[p.suspect_id] || {}, p); });
    }

    function flash(color) {
        const f = $('flash');
        f.style.background = color;
        f.classList.remove('go');
        void f.offsetWidth;
        f.classList.add('go');
    }

    function shake() {
        const p = document.querySelector('.screen.active');
        if (!p) return;
        p.classList.remove('shake-big');
        void p.offsetWidth;
        p.classList.add('shake-big');
    }

    function pop(text, kind) {
        const el = document.createElement('div');
        el.className = 'pop' + (kind ? ' pop-' + kind : '');
        el.textContent = text;
        el.style.left = (35 + Math.random() * 30) + '%';
        el.style.top = (35 + Math.random() * 20) + '%';
        $('popLayer').appendChild(el);
        setTimeout(() => el.remove(), 1400);
    }

    function toast(text, kind) {
        const t = document.createElement('div');
        t.className = 'toast' + (kind ? ' toast-' + kind : '');
        t.textContent = text;
        $('popLayer').appendChild(t);
        setTimeout(() => t.remove(), 2600);
    }

    function fmt(sec) {
        sec = Math.max(0, Math.round(sec));
        return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
    }

    // ---------- screens ----------
    function showScreen(id) {
        document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
        $(id).classList.add('active');
        document.body.classList.toggle('on-title', id === 'screenTitle');
        document.body.classList.toggle('in-play', id === 'screenPlay');
        $('chips').hidden = id === 'screenTitle' || id === 'screenName';
        if (id !== 'screenPlay') clearRush();
        window.scrollTo(0, 0);
    }

    function clearRush() {
        document.body.classList.remove('rush', 'panic');
        $('rushVignette').className = 'rush-vignette';
        S.setTension(0);
    }

    // ---------- modal ----------
    let onModalClose = null;

    function openModal(html, wide) {
        $('modalBody').innerHTML = html;
        document.querySelector('.modal-box').classList.toggle('wide', Boolean(wide));
        $('modal').hidden = false;
        hydrate($('modalBody'));
        $('modal').scrollTop = 0;
    }

    function closeModal() {
        if ($('modal').hidden) return;
        $('modal').hidden = true;
        S.stopSpeaking();
        const cb = onModalClose;
        onModalClose = null;
        if (cb) cb();
    }

    function showProblem(err, retry) {
        const msg = err && err.message ? err.message : String(err);
        openModal(
            '<div class="problem"><h2>UH-OH, DETECTIVE!</h2>' +
            '<p>' + esc(msg) + '</p>' +
            '<p class="small">Check that the black server window is still open and PostgreSQL is running, then try again.</p>' +
            '<div class="row-actions">' +
            (retry ? '<button class="btn btn-blue" id="probRetry" type="button">TRY AGAIN</button>' : '') +
            '<button class="btn btn-ghost" id="probClose" type="button">CLOSE</button></div></div>'
        );
        sfx.nope();
        const c = $('probClose'); if (c) c.onclick = closeModal;
        const r = $('probRetry'); if (r) r.onclick = () => { closeModal(); retry(); };
    }

    // Handles every error from an action. Finished cases jump to the ending.
    async function handleError(err, retry) {
        if (err && err.data && err.data.code === 'ENDED') {
            closeModal();
            await finishCase(null);
            return;
        }
        showProblem(err, retry);
    }

    // ==========================================================
    // TITLE + NAME
    // ==========================================================
    function buildCover() {
        $('coverSuspects').innerHTML = COVER.map(([n, img]) =>
            '<div class="cover-suspect"><div class="photo"><img src="' + img + '" alt="' + n + '"></div><b>' + n + '</b></div>'
        ).join('');
        $('coverSuspects').querySelectorAll('img').forEach((img, i) => {
            img.onerror = function () {
                this.onerror = null;
                const holder = this.parentNode;
                holder.innerHTML = window.Avatar.svg(COVER[i][0], { gender: COVER[i][2] });
            };
        });
    }

    async function submitName() {
        const name = $('nameInput').value.trim();
        if (name.length < 2) {
            $('nameError').textContent = 'Please enter at least 2 letters.';
            sfx.nope();
            return;
        }
        $('nameError').textContent = '';
        $('btnName').disabled = true;
        try {
            const r = await post('/start', { name });
            state.playerId = r.playerId;
            state.playerName = r.playerName;
            store('ch_player', JSON.stringify({ id: r.playerId, name: r.playerName }));
            sfx.gotcha();
            await toCases();
        } catch (e) {
            $('nameError').textContent = e.message;
        } finally {
            $('btnName').disabled = false;
        }
    }

    // ==========================================================
    // CASE SELECT
    // ==========================================================
    const STARS = { Easy: 1, Medium: 2, Hard: 3 };

    async function toCases() {
        stopTimer();
        S.stopSpeaking();
        closeModal();
        showScreen('screenCases');
        sfx.whoosh();
        S.setTension(0);
        $('caseGrid').innerHTML = '<p class="loading">Loading case files…</p>';
        try {
            await loadCases();
        } catch (e) {
            showProblem(e, toCases);
            return;
        }
        greet();
    }

    async function loadCases() {
        const d = await api('/cases/' + state.playerId);
        state.cases = d.cases;
        state.player = d.player;
        renderCases();
    }

    function renderCases() {
        const p = state.player;
        $('csName').textContent = p.player_name;
        $('csScore').textContent = p.total_score;
        const solved = state.cases.filter((c) => c.ever_solved).length;
        $('csSolved').textContent = solved + '/' + state.cases.length;

        $('caseGrid').innerHTML = state.cases.map((c, i) => {
            const stars = STARS[c.difficulty] || 1;
            const pct = c.clue_count ? Math.round((c.clues_found / c.clue_count) * 100) : 0;
            let stamp = '';
            if (c.status === 'ACTIVE') stamp = '<div class="cc-stamp live">IN PROGRESS</div>';
            else if (c.status === 'SOLVED') stamp = '<div class="cc-stamp ok">SOLVED</div>';
            else if (c.status === 'FAILED') stamp = '<div class="cc-stamp bad">UNSOLVED</div>';
            const best = c.best_score > 0 ? '<span class="cc-best">★ BEST ' + c.best_score + '</span>' : '';
            const cta = c.status === 'ACTIVE' ? '▶ RESUME' : c.status ? '📂 OPEN FILE' : '▶ INVESTIGATE';
            return '<button class="case-card" type="button" data-id="' + c.case_id + '" style="--c:' + esc(c.theme_color) + ';--i:' + i + '">' +
                '<div class="cc-tab">CASE #' + (i + 1) + '</div>' + stamp +
                '<div class="cc-icon">' + esc(c.icon) + '</div>' +
                '<h3>' + esc(c.case_title) + '</h3>' +
                '<p class="cc-tag">' + esc(c.tagline) + '</p>' +
                '<div class="cc-meta">' +
                '<span class="diff d' + stars + '">' + '★'.repeat(stars) + '☆'.repeat(3 - stars) + ' ' + esc(c.difficulty).toUpperCase() + '</span>' +
                '<span>⏱ ' + fmt(c.time_limit_seconds) + '</span>' +
                '<span>👥 ' + c.suspect_count + '</span></div>' +
                '<div class="cc-progress" title="Clues found"><i style="width:' + pct + '%"></i></div>' +
                '<div class="cc-foot"><span>🔎 ' + c.clues_found + '/' + c.clue_count + ' clues</span>' + best + '</div>' +
                '<div class="cc-go">' + cta + '</div></button>';
        }).join('');

        $('caseGrid').querySelectorAll('.case-card').forEach((btn) => {
            btn.addEventListener('mouseenter', () => sfx.hover());
            btn.addEventListener('click', () => openCase(Number(btn.dataset.id)));
        });
    }

    async function typeInto(el, text, token) {
        el.textContent = '';
        for (let i = 0; i < text.length; i++) {
            if (token.v !== token.cur) return;
            el.textContent += text.charAt(i);
            await wait(16);
        }
    }

    const chiefToken = { v: 0, cur: 0 };

    async function chiefSay(text) {
        chiefToken.cur = ++chiefToken.v;
        typeInto($('chiefText'), text, chiefToken);
        sfx.pop();
        await S.speak(text, CHIEF);
    }

    function greet() {
        if (state.greeted) {
            $('chiefText').textContent = 'Pick a case, ' + shortName() + '. Every second counts!';
            return;
        }
        state.greeted = true;
        chiefSay('Welcome, ' + shortName() + '! Five cases are open on my desk. Pick one, and remember: the clock never stops!');
    }

    async function openCase(caseId) {
        if (state.busy) return;
        const c = state.cases.find((x) => x.case_id === caseId);
        if (!c) return;
        state.busy = true;
        sfx.click();
        S.stopSpeaking();
        chiefToken.cur = ++chiefToken.v;
        try {
            state.caseId = caseId;
            if (c.status === 'ACTIVE') {
                await post('/case/' + caseId + '/begin', { playerId: state.playerId });
                await loadPlay(true);
            } else if (c.status === 'SOLVED' || c.status === 'FAILED') {
                await finishCase(null, true);
            } else {
                await startIntro(caseId);
            }
        } catch (e) {
            handleError(e, () => openCase(caseId));
        } finally {
            state.busy = false;
        }
    }

    // ==========================================================
    // BRIEFING (before the clock starts)
    // ==========================================================
    let briefLines = [];
    let briefIndex = 0;
    const typeTok = { v: 0, cur: 0 };

    async function startIntro(caseId) {
        const d = await api('/case/' + caseId + '/intro');
        state.intro = d;
        setPeople(d.suspects);
        briefLines = (d.case.briefing || []).map((l) => l.replace(/\{name\}/g, shortName()));
        if (!briefLines.length) briefLines = [d.case.case_description];
        briefIndex = 0;
        document.querySelector('#screenBrief .brief').style.setProperty('--c', d.case.theme_color);
        $('briefLineup').innerHTML = '<div class="lineup-title">' + esc(d.case.icon) + ' ' + esc(d.case.case_title).toUpperCase() +
            ' · THE SUSPECTS</div><div class="lineup-row">' + d.suspects.map((s) =>
                '<div class="lineup-person">' + faceSlot(s) + '<b>' + esc(s.suspect_name.split(' ')[0]) + '</b><small>' + esc(s.occupation) + '</small></div>'
            ).join('') + '</div>';
        hydrate($('briefLineup'));
        showScreen('screenBrief');
        sfx.whoosh();
        await showBriefLine();
    }

    async function showBriefLine() {
        const line = briefLines[briefIndex];
        $('briefCount').textContent = 'PANEL ' + (briefIndex + 1) + ' / ' + briefLines.length;
        $('briefWho').textContent = 'FIELD COMMANDER';
        $('briefImg').src = 'images/detective.png';
        $('briefImg').onerror = function () {
            this.onerror = null;
            this.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(
                '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="360"><rect width="300" height="360" fill="#19c2ff"/>' +
                '<text x="150" y="230" font-size="170" text-anchor="middle">🕵️</text></svg>');
        };
        const bubble = document.querySelector('.bubble.bubble-left');
        bubble.classList.remove('bubble-in');
        void bubble.offsetWidth;
        bubble.classList.add('bubble-in');
        sfx.pop();
        $('btnNext').textContent = briefIndex === briefLines.length - 1 ? 'START THE CLOCK ⏱' : 'NEXT ➜';

        typeTok.cur = ++typeTok.v;
        typeInto($('briefText'), line, typeTok);
        await S.speak(line, CHIEF);
    }

    function nextBrief() {
        sfx.click();
        if (briefIndex >= briefLines.length - 1) {
            S.stopSpeaking();
            typeTok.cur = ++typeTok.v;
            beginCase(state.intro.case.case_id, false);
            return;
        }
        briefIndex++;
        showBriefLine();
    }

    // ==========================================================
    // COUNTDOWN + BEGIN
    // ==========================================================
    async function countdown() {
        const box = $('countdown');
        const num = $('countNum');
        box.hidden = false;
        for (const n of ['3', '2', '1', 'GO!']) {
            num.textContent = n;
            num.classList.remove('count-go');
            void num.offsetWidth;
            num.classList.add('count-go');
            if (n === 'GO!') { sfx.go(); flash('rgba(255,255,255,.8)'); } else sfx.count();
            await wait(n === 'GO!' ? 550 : 750);
        }
        box.hidden = true;
    }

    async function beginCase(caseId, restart) {
        if (state.busy) return;
        state.busy = true;
        try {
            state.caseId = caseId;
            S.stopSpeaking();
            await countdown();
            await post('/case/' + caseId + '/begin', { playerId: state.playerId, restart: restart === true });
            await loadPlay(false);
        } catch (e) {
            handleError(e, () => beginCase(caseId, restart));
        } finally {
            state.busy = false;
        }
    }

    // ==========================================================
    // PLAY SCREEN
    // ==========================================================
    async function fetchState() {
        const g = await api('/case/' + state.caseId + '/state/' + state.playerId);
        setPeople(g.suspects);
        state.g = g;
        return g;
    }

    async function loadPlay(resuming) {
        const g = await fetchState();
        if (g.session.status !== 'ACTIVE') { await finishCase(null); return; }
        state.expiring = false;
        syncClock(g.session.secondsLeft, g.session.timeLimit);
        showScreen('screenPlay');
        document.getElementById('screenPlay').style.setProperty('--c', g.case.theme_color);
        buildDrift(g.case.icon);
        renderPlay();
        startTimer();
        sfx.whoosh();
        if (resuming) toast('BACK ON THE CASE! ' + fmt(g.session.secondsLeft) + ' LEFT', 'warn');
        else { toast('THE CLOCK IS RUNNING!', 'warn'); }
    }

    async function refresh() {
        const g = await fetchState();
        if (g.session.status !== 'ACTIVE') { await finishCase(null); return false; }
        syncClock(g.session.secondsLeft, g.session.timeLimit);
        renderPlay();
        return true;
    }

    function buildDrift(icon) {
        let h = '';
        for (let i = 0; i < 10; i++) {
            h += '<span style="left:' + (Math.random() * 96) + '%;animation-delay:' + (-Math.random() * 16) +
                's;animation-duration:' + (12 + Math.random() * 10) + 's;font-size:' + (28 + Math.random() * 40) + 'px">' + esc(icon) + '</span>';
        }
        $('drift').innerHTML = h;
    }

    function renderPlay() {
        const g = state.g;
        $('arIcon').textContent = g.case.icon;
        $('arTitle').textContent = g.case.case_title;
        $('arSub').textContent = g.case.tagline;
        updateHud();
        renderLocations();
        renderSuspects();
        renderBoard();
        $('btnHint').textContent = g.nextHint ? '💡 HINT (-' + g.nextHint.cost + ')' : '💡 NO MORE HINTS';
        $('btnHint').disabled = !g.nextHint;
    }

    let lastScore = null;
    function updateHud() {
        const g = state.g;
        const sc = $('arScore');
        sc.textContent = g.session.score;
        if (lastScore !== null && lastScore !== g.session.score) {
            sc.classList.remove('bump'); void sc.offsetWidth; sc.classList.add('bump');
        }
        lastScore = g.session.score;
        $('arClues').textContent = g.collected.length + '/' + g.evidence.length;
        $('arLives').textContent = '❤️'.repeat(g.attemptsLeft) + '🖤'.repeat(Math.max(0, 3 - g.attemptsLeft));
    }

    function renderLocations() {
        const g = state.g;
        const got = new Set(g.collected.map((c) => c.evidence_id));
        $('locationGrid').innerHTML = g.locations.map((l, i) => {
            const ev = g.evidence.filter((e) => e.location_id === l.location_id);
            const found = ev.filter((e) => got.has(e.evidence_id)).length;
            const done = ev.length > 0 && found === ev.length;
            return '<button class="loc-card' + (done ? ' done' : '') + '" type="button" data-id="' + l.location_id + '" style="--i:' + i + '">' +
                '<span class="loc-icon">' + esc(l.icon || '🔎') + '</span>' +
                '<b>' + esc(l.location_name) + '</b>' +
                '<small>' + esc(l.location_description) + '</small>' +
                '<span class="loc-count">' + (done ? '✔ SEARCHED' : ev.length ? '🔎 ' + found + '/' + ev.length + ' found' : 'EMPTY') + '</span></button>';
        }).join('');
        $('locationGrid').querySelectorAll('.loc-card').forEach((b) => {
            b.addEventListener('mouseenter', () => sfx.hover());
            b.addEventListener('click', () => searchLocation(Number(b.dataset.id)));
        });
    }

    function suspectBadge(s) {
        const found = state.g.found.filter((f) => f.suspect_id === s.suspect_id);
        if (!found.length) return '';
        if (found.some((f) => f.is_decisive)) return '<span class="badge hot">🔥 CAUGHT LYING!</span>';
        if (found.some((f) => f.points > 0)) return '<span class="badge warm">⚠ SUSPICIOUS</span>';
        return '<span class="badge cool">✔ EXPLAINED</span>';
    }

    function renderSuspects() {
        const g = state.g;
        $('suspectStrip').innerHTML = g.suspects.map((s, i) =>
            '<button class="sus-card" type="button" data-id="' + s.suspect_id + '" style="--i:' + i + '">' +
            '<div class="sus-photo">' + faceSlot(s) + '</div>' +
            '<b>' + esc(s.suspect_name) + '</b><small>' + esc(s.occupation) + '</small>' + suspectBadge(s) + '</button>'
        ).join('');
        hydrate($('suspectStrip'));
        $('suspectStrip').querySelectorAll('.sus-card').forEach((b) => {
            b.addEventListener('mouseenter', () => sfx.hover());
            b.addEventListener('click', () => openSuspect(Number(b.dataset.id)));
        });
    }

    function renderBoard() {
        const g = state.g;
        let h = '';

        h += '<div class="note n-clues"><h3>🔎 CLUES</h3>' + (g.collected.length
            ? g.collected.map((c) => '<div class="clue-tag"><b>' + esc(c.title) + '</b><span>' + esc(c.description) + '</span></div>').join('')
            : '<p class="empty">Nothing yet. Search the crime scene!</p>') + '</div>';

        h += '<div class="note n-time"><h3>🕒 TIMELINE</h3>' + (g.timeline.length
            ? '<div class="tl">' + g.timeline.map((e) =>
                '<div class="tl-row"><span class="tl-time">' + esc(e.time_label) + '</span><span class="tl-dot"></span><div><b>' +
                esc(e.location_name || '') + '</b> ' + esc(e.description) + '</div></div>').join('') + '</div>'
            : '<p class="empty">Clues unlock timeline events.</p>') + '</div>';

        h += '<div class="note n-lies"><h3>🧩 LIES CAUGHT</h3>' + (g.found.length
            ? g.found.map((f) => {
                const s = state.people[f.suspect_id];
                return '<div class="clue-tag lie"><b>' + esc(s ? s.suspect_name : 'Suspect') + (f.points > 0 ? ' · +' + f.points : '') + '</b><span>' + esc(f.explanation) + '</span></div>';
            }).join('')
            : '<p class="empty">Match an alibi with a record to catch a lie.</p>') + '</div>';

        if (g.hintsUsed.length) {
            h += '<div class="note n-hint"><h3>💡 HINTS</h3>' + g.hintsUsed.map((x) =>
                '<div class="clue-tag"><b>HINT ' + x.hint_level + '</b><span>' + esc(x.hint_text) + '</span></div>').join('') + '</div>';
        }
        $('caseBoard').innerHTML = h;
    }

    // ---------- the clock ----------
    function syncClock(secondsLeft, total) {
        state.deadline = performance.now() + secondsLeft * 1000;
        if (total) state.total = total;
    }

    function startTimer() {
        stopTimer();
        state.lastSec = null;
        state.timer = setInterval(tick, 200);
        tick();
    }

    function stopTimer() {
        if (state.timer) clearInterval(state.timer);
        state.timer = null;
    }

    function tick() {
        const left = Math.max(0, Math.ceil((state.deadline - performance.now()) / 1000));
        const total = state.total || 1;
        $('arTime').textContent = fmt(left);
        $('arBar').style.width = Math.max(0, Math.min(100, (left / total) * 100)) + '%';

        const clock = $('arClock');
        clock.classList.toggle('warn', left <= 120 && left > 60);
        clock.classList.toggle('danger', left <= 60 && left > 15);
        clock.classList.toggle('panic', left <= 15);
        document.body.classList.toggle('rush', left <= 60);
        document.body.classList.toggle('panic', left <= 15);
        $('rushVignette').className = 'rush-vignette' + (left <= 15 ? ' panic' : left <= 60 ? ' rush' : '');

        S.setTension(Math.max(0, 1 - left / (total * 0.5)));

        if (left !== state.lastSec) {
            const prev = state.lastSec;
            state.lastSec = left;
            if (prev !== null) secondEffects(left);
        }
        if (left <= 0 && !state.expiring) {
            state.expiring = true;
            timeUp();
        }
    }

    function secondEffects(left) {
        if (left === 120) toast('⏱ TWO MINUTES LEFT!', 'warn');
        if (left === 60) { sfx.siren(); toast('🚨 ONE MINUTE LEFT!', 'bad'); flash('rgba(255,59,48,.5)'); }
        if (left === 30) { sfx.siren(); toast('😱 30 SECONDS!', 'bad'); flash('rgba(255,59,48,.5)'); }
        if (left === 10) { sfx.siren(); toast('💥 10 SECONDS!!', 'bad'); }
        if (left > 0 && left <= 60) {
            if (left % 2) sfx.tick(); else sfx.tock();
        }
        if (left > 0 && left <= 30) sfx.heartbeat();
        if (left > 0 && left <= 10) sfx.beep();
    }

    async function timeUp() {
        stopTimer();
        try {
            const g = await fetchState();
            if (g.session.status === 'ACTIVE') {
                // our clock was a hair early: sync with the server and carry on
                syncClock(g.session.secondsLeft, g.session.timeLimit);
                state.expiring = false;
                renderPlay();
                startTimer();
                return;
            }
        } catch (e) { /* fall through to the ending screen */ }
        closeModal();
        await finishCase(null);
    }

    // ==========================================================
    // SEARCH A LOCATION
    // ==========================================================
    async function searchLocation(locId) {
        const g = state.g;
        const loc = g.locations.find((l) => l.location_id === locId);
        if (!loc) return;
        sfx.click();
        openModal('<div class="search-anim"><div class="lens">🔍</div><h2>SEARCHING…</h2><p>' + esc(loc.location_name) + '</p></div>');
        sfx.scan();
        await wait(1100);
        if ($('modal').hidden) return;
        renderLocationModal(locId);
    }

    function renderLocationModal(locId) {
        const g = state.g;
        const loc = g.locations.find((l) => l.location_id === locId);
        const got = new Map(g.collected.map((c) => [c.evidence_id, c]));
        const items = g.evidence.filter((e) => e.location_id === locId);

        let h = '<h2>' + esc(loc.icon || '') + ' ' + esc(loc.location_name).toUpperCase() + '</h2><p>' + esc(loc.location_description) + '</p>';
        if (!items.length) h += '<p class="empty">Nothing useful here. Try somewhere else!</p>';
        h += items.map((e) => {
            const c = got.get(e.evidence_id);
            if (c) {
                return '<div class="ev-card open"><h3>' + esc(c.title) + '</h3><p>' + esc(c.description) + '</p><span class="ev-pts">+' + c.points + ' ✔ COLLECTED</span></div>';
            }
            return '<button class="ev-card closed" type="button" data-ev="' + e.evidence_id + '"><span class="ev-q">?</span><b>' +
                esc(e.evidence_name) + '</b><small>TAP TO INSPECT</small></button>';
        }).join('');
        openModal(h);
        $('modalBody').querySelectorAll('.ev-card.closed').forEach((b) =>
            b.addEventListener('click', () => collectEvidence(locId, Number(b.dataset.ev), b)));
    }

    async function collectEvidence(locId, evId, btn) {
        btn.disabled = true;
        try {
            const r = await post('/case/' + state.caseId + '/collect', { playerId: state.playerId, evidenceId: evId });
            syncClock(r.secondsLeft);
            const before = state.g.timeline.length;
            await refresh();
            if (state.g.session.status !== 'ACTIVE') return;
            if (r.newlyUnlocked) {
                sfx.collect();
                pop('+' + r.clue.points, 'good');
                flash('rgba(46,213,115,.35)');
                if (state.g.timeline.length > before) setTimeout(() => toast('🕒 NEW TIMELINE EVENT!', 'good'), 500);
            }
            renderLocationModal(locId);
        } catch (e) {
            handleError(e);
        }
    }

    // ==========================================================
    // SUSPECT FILE
    // ==========================================================
    async function openSuspect(sid) {
        const s = state.g.suspects.find((x) => x.suspect_id === sid);
        if (!s) return;
        sfx.click();
        openModal(
            '<div class="dossier">' +
            '<div class="dos-photo" id="dosPhoto">' + faceSlot(s) + '<div class="dos-tag">' + esc(s.occupation).toUpperCase() + '</div></div>' +
            '<div class="dos-info"><h2>' + esc(s.suspect_name) + '</h2>' +
            '<p class="dos-desc">' + esc(s.backstory || s.description) + '</p>' +
            '<p class="dos-quote">“' + esc(s.catchphrase || '...') + '”</p></div></div>' +
            '<div class="alibi-card"><div class="alibi-stamp">ALIBI</div>' +
            '<div class="alibi-time">🕒 ' + esc(s.alibi_time) + (s.claimed_location ? ' · 📍 ' + esc(s.claimed_location) : '') + '</div>' +
            '<p class="alibi-text">“' + esc(s.alibi_statement) + '”</p></div>' +
            '<div class="row-actions"><button id="dosReplay" class="btn btn-blue" type="button">🔊 HEAR IT AGAIN</button></div>'
        );
        const photo = $('dosPhoto');
        const say = async () => {
            photo.classList.add('talking');
            await S.speak(s.alibi_statement, voiceOf(s));
            photo.classList.remove('talking');
        };
        $('dosReplay').onclick = say;
        onModalClose = () => photo.classList.remove('talking');
        await wait(250);
        if (!$('modal').hidden) say();
    }

    // ==========================================================
    // CATCH THE LIE
    // ==========================================================
    function openLab() {
        const g = state.g;
        sfx.click();
        if (!g.timeline.length) {
            toast('SEARCH THE SCENE FIRST!', 'warn');
            sfx.nope();
            return;
        }
        let pickA = null;
        let pickE = null;

        openModal(
            '<h2>🧩 CATCH THE LIE</h2><p>Pick ONE alibi and ONE record that does not fit it. Wrong guesses cost 3 points!</p>' +
            '<div class="lab-grid"><div><h3 class="lab-h">1 · WHO IS LYING?</h3>' +
            g.suspects.map((s) =>
                '<button class="lab-pick alibi" type="button" data-a="' + s.alibi_id + '">' + faceSlot(s, 'tiny') +
                '<div><b>' + esc(s.suspect_name) + '</b><small>“' + esc(s.alibi_statement) + '”</small></div></button>').join('') +
            '</div><div><h3 class="lab-h">2 · WHICH RECORD PROVES IT?</h3>' +
            g.timeline.map((e) =>
                '<button class="lab-pick event" type="button" data-e="' + e.event_id + '"><span class="tl-time">' + esc(e.time_label) +
                '</span><div><b>' + esc(e.location_name || '') + '</b><small>' + esc(e.description) + '</small></div></button>').join('') +
            '</div></div><div class="row-actions"><button id="labGo" class="btn" type="button" disabled>📢 CALL OUT THE LIE!</button></div>',
            true
        );

        const go = $('labGo');
        const sync = () => { go.disabled = !(pickA && pickE); };
        $('modalBody').querySelectorAll('.lab-pick.alibi').forEach((b) => b.addEventListener('click', () => {
            $('modalBody').querySelectorAll('.lab-pick.alibi').forEach((x) => x.classList.remove('sel'));
            b.classList.add('sel'); pickA = Number(b.dataset.a); sfx.click(); sync();
        }));
        $('modalBody').querySelectorAll('.lab-pick.event').forEach((b) => b.addEventListener('click', () => {
            $('modalBody').querySelectorAll('.lab-pick.event').forEach((x) => x.classList.remove('sel'));
            b.classList.add('sel'); pickE = Number(b.dataset.e); sfx.click(); sync();
        }));
        go.addEventListener('click', async () => {
            go.disabled = true;
            try {
                const r = await post('/case/' + state.caseId + '/contradiction', {
                    playerId: state.playerId, caseId: state.caseId, alibiId: pickA, eventId: pickE
                });
                syncClock(r.secondsLeft);
                const alive = await refresh();
                if (!alive) return;
                await showLabResult(r);
            } catch (e) {
                handleError(e);
            }
        });
    }

    async function showLabResult(r) {
        const s = r.suspectId ? state.people[r.suspectId] : null;
        const titles = {
            NONE: ['NO CONTRADICTION', 'bad'], ALREADY: ['ALREADY CAUGHT', 'warn'],
            DECISIVE: ['BUSTED!', 'good'], SUSPICIOUS: ['SUSPICIOUS…', 'warn'], DEAD_END: ['EXPLAINED AWAY', 'cool']
        };
        const [title, kind] = titles[r.result] || ['RESULT', 'warn'];
        let body = '';
        if (r.result === 'NONE') {
            body = '<p class="res-text">Those two do not clash. Nice try, but it cost you ' + r.penalty + ' points.</p>';
        } else {
            body = '<div class="res-person">' + (s ? faceSlot(s, 'big') : '') +
                '<div class="bubble-inline"><p id="resSay"></p></div></div>' +
                '<p class="res-text"><b>THE DETECTIVE\'S NOTE:</b> ' + esc(r.explanation) + '</p>';
        }
        openModal('<div class="res"><div class="stamp-big ' + kind + '">' + title + '</div>' + body +
            (r.points ? '<div class="res-pts">+' + r.points + ' POINTS</div>' : '') +
            '<div class="row-actions"><button id="resAgain" class="btn btn-blue" type="button">TRY ANOTHER</button>' +
            '<button id="resClose" class="btn btn-ghost" type="button">CLOSE</button></div></div>');

        sfx.stamp();
        if (r.result === 'NONE') { sfx.nope(); shake(); }
        else if (r.result === 'DECISIVE') { sfx.gotcha(); flash('rgba(255,214,10,.6)'); }
        else sfx.stinger();
        if (r.points) pop('+' + r.points, 'good');
        $('resClose').onclick = closeModal;
        $('resAgain').onclick = () => { closeModal(); setTimeout(openLab, 50); };

        if (s && r.reaction && $('resSay')) {
            const el = $('resSay');
            const tok = { v: 1, cur: 1 };
            typeInto(el, '“' + r.reaction + '”', tok);
            const holder = document.querySelector('.res-person .face-slot');
            if (holder) holder.classList.add('talking');
            await S.speak(r.reaction, voiceOf(s));
            if (holder) holder.classList.remove('talking');
        }
    }

    // ==========================================================
    // PHONE RECORDS
    // ==========================================================
    function openCalls() {
        const g = state.g;
        sfx.click();
        const byName = {};
        g.suspects.forEach((s) => { byName[s.suspect_name] = s; });
        const face = (n) => byName[n] ? faceSlot(byName[n], 'tiny') : '<span class="face-slot tiny">📱</span>';
        openModal('<h2>📞 PHONE RECORDS</h2><p>Who called whom around the time of the crime?</p>' +
            (g.calls.length ? g.calls.map((c, i) =>
                '<div class="call-row" style="--i:' + i + '"><span class="ring">📞</span><span class="tl-time">' + esc(c.time_label) + '</span>' +
                '<div class="call-who">' + face(c.caller_name) + '<b>' + esc(c.caller_name) + '</b><span>➜</span>' + face(c.receiver_name) + '<b>' + esc(c.receiver_name) + '</b></div>' +
                '<p>“' + esc(c.call_summary) + '”</p></div>').join('') : '<p class="empty">No phone records for this case.</p>'));
        sfx.beep();
    }

    // ==========================================================
    // HINTS
    // ==========================================================
    function openHint() {
        const g = state.g;
        sfx.click();
        if (!g.nextHint) { toast('NO MORE HINTS!', 'warn'); return; }
        openModal('<div class="res"><h2>💡 NEED A HINT?</h2><p>Hint ' + g.nextHint.level + ' costs <b>' + g.nextHint.cost +
            ' points</b>. The clock keeps running!</p><div class="row-actions"><button id="hintBuy" class="btn btn-green" type="button">BUY HINT (-' +
            g.nextHint.cost + ')</button><button id="hintNo" class="btn btn-ghost" type="button">NO THANKS</button></div></div>');
        $('hintNo').onclick = closeModal;
        $('hintBuy').onclick = async () => {
            $('hintBuy').disabled = true;
            try {
                const r = await post('/case/' + state.caseId + '/hint', { playerId: state.playerId });
                syncClock(r.secondsLeft);
                sfx.pop();
                openModal('<div class="res"><div class="stamp-big warn">HINT ' + r.hint.level + '</div><div class="bubble-inline"><p>' +
                    esc(r.hint.text) + '</p></div><div class="row-actions"><button id="hintOk" class="btn" type="button">GOT IT</button></div></div>');
                $('hintOk').onclick = closeModal;
                S.speak(r.hint.text, CHIEF);
                pop('-' + r.hint.cost, 'bad');
                await refresh();
            } catch (e) {
                handleError(e);
            }
        };
    }

    // ==========================================================
    // ACCUSE
    // ==========================================================
    function openAccuse() {
        const g = state.g;
        sfx.click();
        openModal('<h2>⚖️ WHO DID IT?</h2><p>You have <b>' + g.attemptsLeft + '</b> chance(s) left. A wrong accusation costs <b>15 points</b> and <b>30 seconds</b>!</p>' +
            '<div class="accuse-grid">' + g.suspects.map((s) =>
                '<button class="accuse-card" type="button" data-id="' + s.suspect_id + '">' + faceSlot(s) + '<b>' + esc(s.suspect_name) +
                '</b><small>' + esc(s.occupation) + '</small></button>').join('') + '</div>', true);
        $('modalBody').querySelectorAll('.accuse-card').forEach((b) => {
            b.addEventListener('mouseenter', () => sfx.hover());
            b.addEventListener('click', () => confirmAccuse(Number(b.dataset.id)));
        });
    }

    function confirmAccuse(sid) {
        const s = state.g.suspects.find((x) => x.suspect_id === sid);
        sfx.stinger();
        openModal('<div class="res"><div class="stamp-big warn">ARE YOU SURE?</div><div class="res-person">' + faceSlot(s, 'big') +
            '<div class="bubble-inline"><p>You are accusing <b>' + esc(s.suspect_name) + '</b>, the ' + esc(s.occupation.toLowerCase()) + '.</p></div></div>' +
            '<div class="row-actions"><button id="accGo" class="btn" type="button">⚖️ YES, ARREST THEM!</button>' +
            '<button id="accBack" class="btn btn-ghost" type="button">WAIT, GO BACK</button></div></div>');
        $('accBack').onclick = () => { openAccuse(); };
        $('accGo').onclick = () => doAccuse(sid);
    }

    async function doAccuse(sid) {
        $('accGo').disabled = true;
        try {
            const r = await post('/case/' + state.caseId + '/accuse', { playerId: state.playerId, suspectId: sid });
            syncClock(r.secondsLeft);
            if (r.correct) {
                closeModal();
                await finishCase(r);
                return;
            }
            closeModal();
            sfx.nope(); sfx.zap();
            shake();
            flash('rgba(255,59,48,.6)');
            pop('-30s', 'bad');
            toast('❌ ' + r.accusedName.toUpperCase() + ' IS INNOCENT! -15 pts, -30 sec', 'bad');
            if (r.gameOver) { await finishCase(null); return; }
            await refresh();
        } catch (e) {
            handleError(e);
        }
    }

    // ==========================================================
    // THE ENDING
    // ==========================================================
    function confetti() {
        const colors = ['#ffd60a', '#ff3b30', '#19c2ff', '#2ed573', '#ff4fa3', '#fff'];
        let h = '';
        for (let i = 0; i < 90; i++) {
            h += '<i class="cf" style="left:' + (Math.random() * 100) + '%;background:' + colors[i % colors.length] +
                ';animation-delay:' + (Math.random() * 1.2) + 's;animation-duration:' + (2.4 + Math.random() * 2) + 's;--r:' + (Math.random() * 720 - 360) + 'deg"></i>';
        }
        const wrap = document.createElement('div');
        wrap.className = 'cf-wrap';
        wrap.innerHTML = h;
        document.body.appendChild(wrap);
        setTimeout(() => wrap.remove(), 6500);
    }

    // res = the /accuse response when the player just won, otherwise null
    async function finishCase(res, quiet) {
        stopTimer();
        clearRush();
        closeModal();
        let g;
        try { g = await fetchState(); } catch (e) { showProblem(e, () => finishCase(res, quiet)); return; }
        if (g.session.status === 'ACTIVE') { await loadPlay(false); return; }

        const won = g.session.status === 'SOLVED';
        const reveal = g.reveal || {};
        const culprit = state.people[reveal.culpritId] || null;
        const info = res || null;
        const c = g.case;
        const nextCase = nextOpenCase();

        let head, kind;
        if (won) { head = 'CASE CLOSED!'; kind = 'good'; }
        else if (g.session.failReason === 'TIME') { head = "TIME'S UP!"; kind = 'bad'; }
        else { head = 'THE THIEF ESCAPED!'; kind = 'bad'; }

        let stats = '';
        if (won) {
            if (info) {
                stats = '<div class="grade g-' + info.grade + '"><span>' + info.grade + '</span><small>RANK</small></div>' +
                    '<div class="end-stats">' +
                    '<div><span>CASE SCORE</span><b>' + info.caseScore + ' / ' + info.maxScore + '</b></div>' +
                    '<div><span>TIME BONUS</span><b>+' + info.bonus + '</b></div>' +
                    '<div><span>SOLVED IN</span><b>' + fmt(info.secondsTaken) + '</b></div>' +
                    '<div><span>TOTAL SCORE</span><b>' + info.totalScore + '</b></div>' +
                    '<div><span>WORLD RANK</span><b>#' + (info.rank || '-') + '</b></div></div>';
            } else {
                stats = '<div class="end-stats"><div><span>CASE SCORE</span><b>' + g.session.score + '</b></div>' +
                    '<div><span>BEST SCORE</span><b>' + g.session.bestScore + '</b></div></div>';
            }
        } else {
            stats = '<div class="end-stats"><div><span>CASE SCORE</span><b>' + g.session.score + '</b></div>' +
                (g.session.bestScore ? '<div><span>BEST SCORE</span><b>' + g.session.bestScore + '</b></div>' : '') + '</div>';
        }

        const truth = '<div class="truth"><h3>WHAT REALLY HAPPENED</h3>' + g.timeline.map((e) =>
            '<div class="tl-row"><span class="tl-time">' + esc(e.time_label) + '</span><span class="tl-dot"></span><div><b>' +
            esc(e.location_name || '') + '</b> ' + esc(e.description) + '</div></div>').join('') + '</div>';

        $('endBody').innerHTML =
            '<div class="end-case" style="--c:' + esc(c.theme_color) + '">' + esc(c.icon) + ' ' + esc(c.case_title).toUpperCase() + '</div>' +
            '<div class="stamp-end ' + kind + '">' + head + '</div>' +
            '<div class="end-grid"><div class="culprit-box">' +
            (culprit ? '<div class="culprit-photo" id="culpritPhoto">' + faceSlot(culprit) + '<div class="dos-tag red">THE THIEF</div></div>' +
                '<h3>' + esc(culprit.suspect_name) + '</h3><small>' + esc(culprit.occupation) + '</small>' : '') +
            '<div class="bubble-inline"><p id="confession"></p></div></div>' +
            '<div class="end-main">' + stats +
            '<div class="how"><h3>HOW YOU CAN TELL</h3><p>' + esc(reveal.explanation || '') + '</p></div></div></div>' +
            truth +
            '<div class="row-actions end-actions">' +
            (nextCase ? '<button id="endNext" class="btn btn-green" type="button">NEXT CASE ➜</button>' : '') +
            '<button id="endAgain" class="btn btn-blue" type="button">🔁 PLAY AGAIN</button>' +
            '<button id="endCases" class="btn" type="button">📁 ALL CASES</button>' +
            '<button id="endRanks" class="btn btn-ghost" type="button">🏆 RANKS</button></div>';

        showScreen('screenEnd');
        hydrate($('endBody'));
        $('endCases').onclick = () => { sfx.click(); toCases(); };
        $('endAgain').onclick = () => { sfx.click(); S.stopSpeaking(); beginCase(c.case_id, true); };
        $('endRanks').onclick = () => { sfx.click(); showBoard(c.case_id); };
        if ($('endNext')) $('endNext').onclick = () => { sfx.click(); state.caseId = nextCase.case_id; openNextCase(nextCase); };

        if (!quiet) {
            sfx.stamp();
            if (won) { setTimeout(() => { sfx.win(); confetti(); }, 250); } else { setTimeout(() => { sfx.lose(); flash('rgba(0,0,0,.6)'); }, 250); }
        }

        const line = won
            ? (culprit ? 'Fine... you got me, Detective ' + shortName() + '. Well played.' : 'Case closed!')
            : (g.session.failReason === 'TIME' ? 'Ha! Too slow, Detective. By now I am long gone.' : 'Wrong again! The real thief walks free tonight.');
        $('confession').textContent = '“' + line + '”';
        if (culprit && !quiet) {
            setTimeout(async () => {
                const ph = $('culpritPhoto');
                if (ph) ph.classList.add('talking');
                await S.speak(line, voiceOf(culprit));
                if (ph) ph.classList.remove('talking');
            }, won ? 1600 : 1200);
        }
        loadCasesSilently();
    }

    async function loadCasesSilently() {
        try {
            const d = await api('/cases/' + state.playerId);
            state.cases = d.cases;
            state.player = d.player;
        } catch (e) { /* not important */ }
    }

    function nextOpenCase() {
        const list = state.cases;
        const idx = list.findIndex((c) => c.case_id === state.caseId);
        for (let k = 1; k < list.length; k++) {
            const c = list[(idx + k) % list.length];
            if (c.case_id !== state.caseId && !c.ever_solved) return c;
        }
        return null;
    }

    async function openNextCase(c) {
        await loadCasesSilently();
        const fresh = state.cases.find((x) => x.case_id === c.case_id) || c;
        openCase(fresh.case_id);
    }

    // ==========================================================
    // LEADERBOARD
    // ==========================================================
    async function showBoard(caseId) {
        sfx.click();
        const cid = caseId || 0;
        try {
            const d = await api('/leaderboard' + (cid ? '?caseId=' + cid : ''));
            const tabs = '<div class="tabs"><button class="tab' + (!cid ? ' on' : '') + '" data-c="0" type="button">ALL CASES</button>' +
                state.cases.map((c, i) => '<button class="tab' + (cid === c.case_id ? ' on' : '') + '" data-c="' + c.case_id + '" type="button">' + esc(c.icon) + ' #' + (i + 1) + '</button>').join('') + '</div>';
            const rows = d.rows.length ? d.rows.map((r) =>
                '<div class="leader-row"><span class="rk">#' + r.rank + '</span><span class="nm">' + esc(r.player_name) +
                (Number(r.rank) === 1 ? ' 👑' : '') + '</span><span class="sc">' + r.total_score + '</span></div>').join('')
                : '<p class="empty">Nobody has solved this yet. Be the first!</p>';
            openModal('<h2>🏆 TOP DETECTIVES</h2>' + tabs + rows);
            $('modalBody').querySelectorAll('.tab').forEach((t) =>
                t.addEventListener('click', () => showBoard(Number(t.dataset.c))));
        } catch (e) {
            showProblem(e, () => showBoard(cid));
        }
    }

    // ==========================================================
    // LEAVE A CASE (the clock keeps running!)
    // ==========================================================
    function leaveCase() {
        sfx.click();
        openModal('<div class="res"><h2>LEAVE THE SCENE?</h2><p>Your progress is saved, but <b>the clock keeps running</b> while you are away!</p>' +
            '<div class="row-actions"><button id="lvYes" class="btn btn-blue" type="button">BACK TO CASES</button>' +
            '<button id="lvNo" class="btn btn-green" type="button">KEEP INVESTIGATING</button></div></div>');
        $('lvNo').onclick = closeModal;
        $('lvYes').onclick = () => { closeModal(); toCases(); };
    }

    // ==========================================================
    // WIRING
    // ==========================================================
    function syncChips() {
        $('btnMusic').classList.toggle('off', !S.musicOn);
        $('btnVoice').classList.toggle('off', !S.voiceOn);
    }

    function init() {
        buildCover();
        S.arm();
        syncChips();

        const saved = (() => { try { return JSON.parse(store('ch_player') || 'null'); } catch (e) { return null; } })();
        if (saved && saved.id && saved.name) {
            $('btnContinue').hidden = false;
            $('btnContinue').textContent = 'CONTINUE AS ' + saved.name.toUpperCase();
            $('nameInput').value = saved.name;
        }

        $('btnStart').onclick = () => { sfx.click(); S.startMusic(); showScreen('screenName'); $('nameInput').focus(); };
        $('btnContinue').onclick = async () => {
            sfx.click(); S.startMusic();
            state.playerId = saved.id; state.playerName = saved.name;
            await toCases();
        };
        $('btnName').onclick = submitName;
        $('nameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitName(); });

        $('btnNext').onclick = nextBrief;
        $('btnSkip').onclick = () => { sfx.click(); briefIndex = briefLines.length - 1; showBriefLine(); };
        $('btnBriefBack').onclick = () => { sfx.click(); S.stopSpeaking(); typeTok.cur = ++typeTok.v; toCases(); };

        $('btnLab').onclick = openLab;
        $('btnCalls').onclick = openCalls;
        $('btnHint').onclick = openHint;
        $('btnAccuse').onclick = openAccuse;
        $('btnLeave').onclick = leaveCase;

        $('btnBoard').onclick = () => showBoard(state.caseId && document.body.classList.contains('in-play') ? state.caseId : 0);
        $('btnMusic').onclick = () => { S.setMusic(!S.musicOn); syncChips(); };
        $('btnVoice').onclick = () => { S.setVoice(!S.voiceOn); syncChips(); };

        $('modalClose').onclick = closeModal;
        $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
    }

    init();
})();
