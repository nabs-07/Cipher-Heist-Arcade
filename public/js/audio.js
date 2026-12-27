/* ==========================================================
   CIPHER HEIST - sound engine
   * background music (one <audio>, never restarts)
   * synthesized sound effects (no files needed)
   * character voices (Web Speech API) with music ducking
   * "tension": the music speeds up as the clock runs out
   ========================================================== */
(function () {
    'use strict';

    const bgm = document.getElementById('bgm');
    let ctx = null;
    let master = null;
    let musicOn = true;
    let voiceOn = true;
    let sfxOn = true;
    let musicStarted = false;
    let baseVolume = 0.35;
    let speaking = 0;

    function store(key, value) {
        try {
            if (value === undefined) return localStorage.getItem(key);
            localStorage.setItem(key, value);
        } catch (e) { /* storage may be blocked */ }
        return null;
    }

    if (store('ch_music') === '0') musicOn = false;
    if (store('ch_voice') === '0') voiceOn = false;

    function ac() {
        if (!ctx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return null;
            ctx = new AC();
            master = ctx.createGain();
            master.gain.value = 0.9;
            master.connect(ctx.destination);
        }
        if (ctx.state === 'suspended') ctx.resume();
        return ctx;
    }

    // ---------- building blocks ----------
    function tone(freq, dur, opts) {
        if (!sfxOn) return;
        const c = ac(); if (!c) return;
        opts = opts || {};
        const t0 = c.currentTime + (opts.delay || 0);
        const o = c.createOscillator();
        const g = c.createGain();
        o.type = opts.type || 'square';
        o.frequency.setValueAtTime(freq, t0);
        if (opts.slideTo) o.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
        const vol = opts.vol == null ? 0.15 : opts.vol;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        o.connect(g); g.connect(master);
        o.start(t0); o.stop(t0 + dur + 0.05);
    }

    function noise(dur, opts) {
        if (!sfxOn) return;
        const c = ac(); if (!c) return;
        opts = opts || {};
        const t0 = c.currentTime + (opts.delay || 0);
        const len = Math.max(1, Math.floor(c.sampleRate * dur));
        const buf = c.createBuffer(1, len, c.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        const src = c.createBufferSource();
        src.buffer = buf;
        const f = c.createBiquadFilter();
        f.type = opts.filter || 'bandpass';
        f.frequency.setValueAtTime(opts.from || 800, t0);
        if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t0 + dur);
        f.Q.value = opts.q || 1;
        const g = c.createGain();
        const vol = opts.vol == null ? 0.2 : opts.vol;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + Math.min(0.03, dur / 3));
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(f); f.connect(g); g.connect(master);
        src.start(t0); src.stop(t0 + dur + 0.05);
    }

    const N = { C4: 261.6, D4: 293.7, E4: 329.6, F4: 349.2, G4: 392, A4: 440, B4: 493.9, C5: 523.3,
                D5: 587.3, E5: 659.3, G5: 784, C6: 1046.5 };

    // ---------- the sound effects ----------
    const sfx = {
        click() { tone(520, 0.07, { type: 'square', vol: 0.1 }); tone(780, 0.07, { type: 'square', vol: 0.08, delay: 0.05 }); },
        hover() { tone(900, 0.03, { type: 'triangle', vol: 0.04 }); },
        pop() { tone(300, 0.12, { type: 'sine', slideTo: 900, vol: 0.18 }); },
        whoosh() { noise(0.45, { filter: 'bandpass', from: 300, to: 3200, q: 0.8, vol: 0.22 }); },
        swoosh() { noise(0.3, { filter: 'bandpass', from: 2800, to: 400, q: 0.8, vol: 0.18 }); },
        scan() {
            for (let i = 0; i < 6; i++) tone(500 + (i % 2) * 220, 0.08, { type: 'triangle', vol: 0.07, delay: i * 0.12 });
        },
        collect() {
            [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => tone(f, 0.14, { type: 'square', vol: 0.1, delay: i * 0.07 }));
        },
        nope() { tone(180, 0.22, { type: 'sawtooth', slideTo: 90, vol: 0.14 }); tone(130, 0.25, { type: 'sawtooth', vol: 0.1, delay: 0.1 }); },
        stamp() { tone(90, 0.22, { type: 'sine', slideTo: 40, vol: 0.5 }); noise(0.14, { filter: 'lowpass', from: 900, to: 200, vol: 0.35 }); },
        tick() { tone(1200, 0.035, { type: 'square', vol: 0.08 }); },
        tock() { tone(800, 0.04, { type: 'square', vol: 0.08 }); },
        beep() { tone(1000, 0.09, { type: 'square', vol: 0.12 }); },
        heartbeat() {
            tone(60, 0.16, { type: 'sine', slideTo: 38, vol: 0.55 });
            tone(55, 0.18, { type: 'sine', slideTo: 35, vol: 0.45, delay: 0.19 });
        },
        siren() {
            tone(700, 0.35, { type: 'sawtooth', slideTo: 1100, vol: 0.12 });
            tone(1100, 0.35, { type: 'sawtooth', slideTo: 700, vol: 0.12, delay: 0.35 });
        },
        gong() { tone(110, 1.6, { type: 'sine', vol: 0.4 }); tone(220, 1.2, { type: 'triangle', vol: 0.15 }); noise(0.5, { filter: 'lowpass', from: 600, to: 150, vol: 0.2 }); },
        count() { tone(660, 0.18, { type: 'square', vol: 0.14 }); },
        go() { tone(990, 0.5, { type: 'square', vol: 0.16 }); tone(1320, 0.5, { type: 'triangle', vol: 0.1 }); },
        stinger() {
            [N.G4, N.B4, N.D5, N.G5].forEach((f, i) => tone(f, 0.25, { type: 'sawtooth', vol: 0.1, delay: i * 0.06 }));
            noise(0.3, { filter: 'highpass', from: 3000, vol: 0.1 });
        },
        gotcha() {
            tone(220, 0.1, { type: 'sawtooth', vol: 0.18 });
            [N.E5, N.G5, N.C6, N.G5, N.C6].forEach((f, i) => tone(f, 0.16, { type: 'square', vol: 0.11, delay: 0.1 + i * 0.09 }));
        },
        win() {
            const seq = [N.C5, N.E5, N.G5, N.C6, N.G5, N.C6, N.E5, N.C6];
            seq.forEach((f, i) => tone(f, 0.22, { type: 'square', vol: 0.12, delay: i * 0.12 }));
            [N.C4, N.E4, N.G4].forEach((f) => tone(f, 1.1, { type: 'triangle', vol: 0.1, delay: 0.9 }));
        },
        lose() {
            [N.G4, N.E4, N.C4].forEach((f, i) => tone(f, 0.4, { type: 'sawtooth', slideTo: f * 0.85, vol: 0.13, delay: i * 0.28 }));
            tone(70, 1.2, { type: 'sine', vol: 0.4, delay: 0.8 });
        },
        zap() { noise(0.2, { filter: 'highpass', from: 4000, vol: 0.2 }); tone(1500, 0.18, { type: 'sawtooth', slideTo: 200, vol: 0.12 }); }
    };

    // ---------- music ----------
    function startMusic() {
        if (!musicOn || !bgm) return;
        bgm.volume = baseVolume;
        const p = bgm.play();
        if (p && p.then) p.then(() => { musicStarted = true; }).catch(() => { /* needs a click first */ });
    }

    function setMusic(on) {
        musicOn = on;
        store('ch_music', on ? '1' : '0');
        if (!bgm) return;
        if (on) startMusic(); else bgm.pause();
    }

    function setVoice(on) {
        voiceOn = on;
        store('ch_voice', on ? '1' : '0');
        if (!on) stopSpeaking();
    }

    // 0 = calm, 1 = panic. Music plays up to 25% faster and louder.
    function setTension(t) {
        if (!bgm) return;
        t = Math.max(0, Math.min(1, t));
        try { bgm.playbackRate = 1 + 0.25 * t; } catch (e) { /* ignore */ }
        baseVolume = 0.35 + 0.15 * t;
        if (!speaking) bgm.volume = baseVolume;
    }

    // ---------- voices ----------
    let voices = [];
    function loadVoices() {
        if ('speechSynthesis' in window) voices = speechSynthesis.getVoices() || [];
    }
    if ('speechSynthesis' in window) {
        loadVoices();
        speechSynthesis.onvoiceschanged = loadVoices;
    }

    function pickVoice(cfg) {
        const english = voices.filter((v) => /^en/i.test(v.lang));
        const base = english.length ? english : voices;
        // Online voices download audio first = a 2-3 second delay, so prefer local ones.
        const local = base.filter((v) => v.localService && !/online|natural/i.test(v.name));
        const pool = local.length ? local : base;
        if (!pool.length) return null;
        const femaleHint = /female|woman|zira|samantha|susan|hazel|karen|victoria|fiona|aria|jenny|moira|tessa/i;
        const maleHint = /\bmale\b|david|mark|daniel|alex|fred|george|james|guy|ryan|oliver|tom/i;
        const wanted = pool.filter((v) =>
            cfg.gender === 'female' ? femaleHint.test(v.name) : maleHint.test(v.name) && !/female/i.test(v.name));
        const list = wanted.length ? wanted : pool;
        return list[cfg.alt && list.length > 1 ? 1 : 0];
    }

    let token = 0;
    function stopSpeaking() {
        token++;
        speaking = 0;
        if ('speechSynthesis' in window) speechSynthesis.cancel();
        if (bgm) bgm.volume = baseVolume;
    }

    // cfg: { gender:'male'|'female', pitch, rate, alt }
    function speak(text, cfg) {
        return new Promise((resolve) => {
            if (!voiceOn || !('speechSynthesis' in window)) return resolve();
            speechSynthesis.cancel();
            const mine = ++token;
            cfg = cfg || { gender: 'male', pitch: 1, rate: 1 };
            const u = new SpeechSynthesisUtterance(text);
            u.pitch = Number(cfg.pitch) || 1;
            u.rate = Number(cfg.rate) || 1;
            const v = pickVoice(cfg);
            if (v) u.voice = v;
            const done = () => {
                if (mine === token) { speaking = 0; if (bgm) bgm.volume = baseVolume; }
                resolve();
            };
            u.onend = done;
            u.onerror = done;
            speaking = 1;
            if (bgm) bgm.volume = 0.1; // ducking: music gets quiet while someone talks
            setTimeout(() => { if (mine === token) speechSynthesis.speak(u); else resolve(); }, 60);
        });
    }

    // browsers only allow sound after the first tap/click/key
    function arm() {
        const go = () => {
            ac();
            if (musicOn && bgm && bgm.paused) startMusic();
            if (musicStarted) {
                ['pointerdown', 'keydown', 'touchstart'].forEach((e) => window.removeEventListener(e, go, true));
            }
        };
        ['pointerdown', 'keydown', 'touchstart'].forEach((e) => window.addEventListener(e, go, true));
        startMusic(); // works at once if the browser allows autoplay
    }

    window.Sound = {
        sfx: sfx, speak: speak, stopSpeaking: stopSpeaking, startMusic: startMusic, setMusic: setMusic,
        setVoice: setVoice, setTension: setTension, arm: arm,
        get musicOn() { return musicOn; }, get voiceOn() { return voiceOn; }
    };
})();
