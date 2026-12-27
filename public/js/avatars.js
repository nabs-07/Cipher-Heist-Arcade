/* ==========================================================
   CIPHER HEIST - procedural comic avatars
   Every suspect without a photo gets a unique cartoon face,
   generated from their name (same name = same face, always).
   ========================================================== */
(function () {
    'use strict';

    function hash(str) {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return h >>> 0;
    }

    function rng(seed) {
        let a = seed;
        return function () {
            a |= 0; a = (a + 0x6D2B79F5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    const SKIN = ['#f6d3b3', '#e8b98c', '#d39a6a', '#b97a4b', '#8d5a36', '#6b4226'];
    const HAIR = ['#1b1b1b', '#2c1a10', '#4a2c17', '#7a4a21', '#a8a8a8', '#3a1d5c'];
    const CLOTH = ['#ff3b30', '#19c2ff', '#ff4fa3', '#2ed573', '#ff9f1a', '#7c5cff', '#121212', '#e84393'];
    const BG = ['#ffd60a', '#19c2ff', '#ff9ad5', '#9be86c', '#ffb86b', '#b9a7ff'];

    function pick(r, list) { return list[Math.floor(r() * list.length)]; }

    function hatFor(role) {
        const t = (role || '').toLowerCase();
        if (/chef|caterer|cook/.test(t)) return 'chef';
        if (/conductor|guard|porter|captain|security/.test(t)) return 'cap';
        if (/groundskeeper|gardener/.test(t)) return 'straw';
        return '';
    }

    function svg(name, opts) {
        opts = opts || {};
        const r = rng(hash(String(name)));
        const female = opts.gender === 'female';
        const skin = pick(r, SKIN);
        const hair = pick(r, HAIR);
        const cloth = pick(r, CLOTH);
        const bg = opts.bg || pick(r, BG);
        const hat = hatFor(opts.role);
        const glasses = r() < 0.38;
        const stache = !female && r() < 0.4;
        const beard = !female && !stache && r() < 0.3;
        const hairStyle = female ? pick(r, ['long', 'bob', 'bun', 'scarf']) : pick(r, ['short', 'side', 'curly', 'short']);
        const tie = !female && r() < 0.5;
        const earrings = female && r() < 0.6;

        let hairBack = '';
        let hairFront = '';

        if (hairStyle === 'long') {
            hairBack = '<path d="M46 118 C40 40 160 40 154 118 L158 190 L42 190 Z" fill="' + hair + '"/>';
            hairFront = '<path d="M54 92 C60 52 140 52 146 92 C130 74 76 74 54 92 Z" fill="' + hair + '"/>';
        } else if (hairStyle === 'bob') {
            hairBack = '<path d="M48 116 C42 44 158 44 152 116 L150 150 L50 150 Z" fill="' + hair + '"/>';
            hairFront = '<path d="M52 94 C58 50 142 50 148 94 C130 70 74 70 52 94 Z" fill="' + hair + '"/>';
        } else if (hairStyle === 'bun') {
            hairBack = '<circle cx="100" cy="36" r="20" fill="' + hair + '"/>';
            hairFront = '<path d="M54 94 C58 52 142 52 146 94 C130 72 74 72 54 94 Z" fill="' + hair + '"/>';
        } else if (hairStyle === 'scarf') {
            hairBack = '<path d="M44 124 C38 36 162 36 156 124 L150 168 L50 168 Z" fill="' + cloth + '"/>';
            hairFront = '<path d="M60 96 C66 66 134 66 140 96 L140 104 C120 90 80 90 60 104 Z" fill="' + cloth + '"/>';
        } else if (hairStyle === 'curly') {
            hairBack = '';
            hairFront = '<g fill="' + hair + '"><circle cx="64" cy="78" r="17"/><circle cx="84" cy="64" r="18"/><circle cx="108" cy="62" r="18"/><circle cx="130" cy="72" r="17"/><circle cx="140" cy="92" r="12"/><circle cx="58" cy="96" r="12"/></g>';
        } else if (hairStyle === 'side') {
            hairFront = '<path d="M54 98 C54 48 146 46 148 96 C138 80 112 66 80 72 C64 76 58 86 54 98 Z" fill="' + hair + '"/>';
        } else {
            hairFront = '<path d="M54 96 C54 52 146 52 146 96 C132 74 70 74 54 96 Z" fill="' + hair + '"/>';
        }

        let hatSvg = '';
        if (hat === 'chef') {
            hatSvg = '<g><rect x="62" y="62" width="76" height="18" rx="3" fill="#fff" stroke="#121212" stroke-width="3"/>' +
                '<circle cx="74" cy="48" r="17" fill="#fff" stroke="#121212" stroke-width="3"/><circle cx="100" cy="40" r="20" fill="#fff" stroke="#121212" stroke-width="3"/>' +
                '<circle cx="126" cy="48" r="17" fill="#fff" stroke="#121212" stroke-width="3"/><rect x="63" y="63" width="74" height="16" fill="#fff"/></g>';
        } else if (hat === 'cap') {
            hatSvg = '<g><path d="M56 84 C56 46 144 46 144 84 Z" fill="' + cloth + '" stroke="#121212" stroke-width="3"/>' +
                '<path d="M52 84 L168 84 C168 92 146 96 52 92 Z" fill="' + cloth + '" stroke="#121212" stroke-width="3"/>' +
                '<circle cx="100" cy="66" r="7" fill="#ffd60a" stroke="#121212" stroke-width="2"/></g>';
        } else if (hat === 'straw') {
            hatSvg = '<g><ellipse cx="100" cy="82" rx="68" ry="12" fill="#e5c06a" stroke="#121212" stroke-width="3"/>' +
                '<path d="M64 82 C64 40 136 40 136 82 Z" fill="#e5c06a" stroke="#121212" stroke-width="3"/>' +
                '<rect x="64" y="70" width="72" height="8" fill="#b5651d"/></g>';
        }

        const stripe = '<path d="M96 168 L100 182 L104 168 Z" fill="#fff"/>';
        const tieSvg = tie ? '<path d="M95 170 L105 170 L108 200 L100 210 L92 200 Z" fill="#ff3b30" stroke="#121212" stroke-width="2"/>' : '';

        return '<svg class="av-svg" viewBox="0 0 200 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="' + String(name).replace(/"/g, '') + '">' +
            '<defs><radialGradient id="g' + hash(name) + '" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="' + bg + '"/></radialGradient></defs>' +
            '<rect width="200" height="240" fill="url(#g' + hash(name) + ')"/>' +
            '<g opacity=".18" fill="#121212"><circle cx="20" cy="30" r="3"/><circle cx="40" cy="30" r="3"/><circle cx="60" cy="30" r="3"/><circle cx="160" cy="210" r="3"/><circle cx="180" cy="210" r="3"/><circle cx="170" cy="190" r="3"/></g>' +
            hairBack +
            // body
            '<path d="M18 240 C20 188 56 168 100 168 C144 168 180 188 182 240 Z" fill="' + cloth + '" stroke="#121212" stroke-width="4"/>' +
            '<path d="M82 168 L100 192 L118 168 Z" fill="#fff" stroke="#121212" stroke-width="3"/>' +
            tieSvg + stripe +
            // neck
            '<rect x="86" y="140" width="28" height="34" rx="8" fill="' + skin + '" stroke="#121212" stroke-width="3"/>' +
            // ears
            '<circle cx="54" cy="112" r="10" fill="' + skin + '" stroke="#121212" stroke-width="3"/><circle cx="146" cy="112" r="10" fill="' + skin + '" stroke="#121212" stroke-width="3"/>' +
            (earrings ? '<circle cx="54" cy="126" r="4" fill="#ffd60a" stroke="#121212" stroke-width="2"/><circle cx="146" cy="126" r="4" fill="#ffd60a" stroke="#121212" stroke-width="2"/>' : '') +
            // head
            '<ellipse cx="100" cy="110" rx="48" ry="56" fill="' + skin + '" stroke="#121212" stroke-width="4"/>' +
            hairFront +
            // brows
            '<path class="av-brow" d="M68 96 Q78 88 90 95" stroke="#121212" stroke-width="5" fill="none" stroke-linecap="round"/>' +
            '<path class="av-brow" d="M110 95 Q122 88 132 96" stroke="#121212" stroke-width="5" fill="none" stroke-linecap="round"/>' +
            // eyes
            '<g class="av-eyes"><ellipse cx="79" cy="110" rx="9" ry="11" fill="#fff" stroke="#121212" stroke-width="3"/><circle class="av-pupil" cx="81" cy="112" r="5" fill="#121212"/>' +
            '<ellipse cx="121" cy="110" rx="9" ry="11" fill="#fff" stroke="#121212" stroke-width="3"/><circle class="av-pupil" cx="123" cy="112" r="5" fill="#121212"/></g>' +
            (glasses ? '<g fill="none" stroke="#121212" stroke-width="4"><circle cx="79" cy="110" r="15"/><circle cx="121" cy="110" r="15"/><path d="M94 108 H106"/></g>' : '') +
            // nose
            '<path d="M100 114 Q95 130 102 131" stroke="#121212" stroke-width="3" fill="none" stroke-linecap="round" opacity=".7"/>' +
            (beard ? '<path d="M56 124 C60 168 140 168 144 124 C132 146 68 146 56 124 Z" fill="' + hair + '" stroke="#121212" stroke-width="3"/>' : '') +
            (stache ? '<path d="M76 138 C88 128 112 128 124 138 C112 146 88 146 76 138 Z" fill="' + hair + '" stroke="#121212" stroke-width="3"/>' : '') +
            // mouth (animated when .talking)
            '<ellipse class="av-mouth" cx="100" cy="' + (stache ? 150 : 146) + '" rx="13" ry="6" fill="#7a1f1f" stroke="#121212" stroke-width="3"/>' +
            hatSvg +
            '</svg>';
    }

    // Returns the HTML for a face: a real photo when there is one, otherwise a cartoon.
    function face(person) {
        const fallback = svg(person.suspect_name || person.name, {
            gender: person.voice_gender, role: person.occupation
        });
        if (person.portrait) {
            const holder = document.createElement('div');
            holder.className = 'av-photo-wrap';
            const img = document.createElement('img');
            img.className = 'av-photo';
            img.alt = person.suspect_name || '';
            img.src = person.portrait;
            img.onerror = function () { holder.innerHTML = fallback; };
            holder.appendChild(img);
            return holder;
        }
        const d = document.createElement('div');
        d.className = 'av-photo-wrap';
        d.innerHTML = fallback;
        return d;
    }

    window.Avatar = { svg: svg, face: face };
})();
