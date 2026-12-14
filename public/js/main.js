// VHS engine: renders the current "picture" with tape artifacts, runs the
// on-screen display, the remote, the VCR menu and each channel's controls.
(() => {
    'use strict';

    document.documentElement.classList.add('js');
    const $ = (s, root = document) => root.querySelector(s);
    const $$ = (s, root = document) => [...root.querySelectorAll(s)];
    const page = document.body.dataset.page;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSmall = () => matchMedia('(max-width: 720px)').matches;

    // ======================================================================
    // Picture renderer
    // ======================================================================
    const tv = $('#tv');
    const screen = $('#vhsScreen');
    const sx = screen.getContext('2d');
    const noise = $('#vhsNoise');
    const nx = noise.getContext('2d');
    noise.width = 160; noise.height = 100;
    const noiseImg = nx.createImageData(160, 100);

    let W = 0, H = 0;
    let source = null, fit = 'cover', layers = null;
    let staticUntil = 0, token = 0;
    const cache = new Map();

    function loadImage(src) {
        if (!cache.has(src)) {
            cache.set(src, new Promise((resolve, reject) => {
                const img = new Image();
                img.decoding = 'async';
                img.onload = () => resolve(img);
                img.onerror = reject;
                img.src = src;
            }));
        }
        return cache.get(src);
    }

    // SMPTE-style colour bars, shown for programs with no footage yet
    let bars = null;
    function colourBars() {
        if (bars) return bars;
        const c = document.createElement('canvas'); c.width = 700; c.height = 480;
        const x = c.getContext('2d');
        const top = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
        const mid = ['#0000c0', '#111', '#c000c0', '#111', '#00c0c0', '#111', '#c0c0c0'];
        top.forEach((col, i) => { x.fillStyle = col; x.fillRect(i * 100, 0, 100, 320); });
        mid.forEach((col, i) => { x.fillStyle = col; x.fillRect(i * 100, 320, 100, 40); });
        [['#00214c', 125], ['#fff', 125], ['#32006a', 125], ['#111', 325]].reduce((left, [col, w]) => {
            x.fillStyle = col; x.fillRect(left, 360, w, 120); return left + w;
        }, 0);
        return (bars = c);
    }

    // Pre-split a picture into R, G and B layers at tape resolution, so each
    // frame can offset them (chroma bleed) and jitter them line by line.
    function split(img) {
        const scale = isSmall() ? .5 : .6;
        const w = Math.max(2, Math.round(W * scale)), h = Math.max(2, Math.round(H * scale));
        const base = document.createElement('canvas'); base.width = w; base.height = h;
        const b = base.getContext('2d');
        b.fillStyle = '#000'; b.fillRect(0, 0, w, h);
        const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        const s = fit === 'contain' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih);
        if ('filter' in b) b.filter = 'saturate(1.45) contrast(1.12) blur(.5px)';
        b.drawImage(img, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s);
        return ['#ff0000', '#00ff00', '#0000ff'].map(col => {
            const c = document.createElement('canvas'); c.width = w; c.height = h;
            const x = c.getContext('2d');
            x.drawImage(base, 0, 0);
            x.globalCompositeOperation = 'multiply';
            x.fillStyle = col; x.fillRect(0, 0, w, h);
            return c;
        });
    }

    function resize() {
        const r = tv.getBoundingClientRect();
        W = r.width; H = r.height;
        const dpr = Math.min(window.devicePixelRatio || 1, isSmall() ? 1 : 1.5);
        screen.width = Math.round(W * dpr); screen.height = Math.round(H * dpr);
        sx.setTransform(dpr, 0, 0, dpr, 0, 0);
        if (source) layers = split(source);
        if (reduce) drawFrame(0);
    }

    function drawFrame(t) {
        sx.globalCompositeOperation = 'source-over';
        sx.fillStyle = '#000'; sx.fillRect(0, 0, W, H);
        if (!layers) return;
        const sw = layers[0].width, sh = layers[0].height;
        const slice = isSmall() ? 4 : 3;
        const bandY = ((t * .2) % 1.4 - .2) * H;          // rolling tracking band
        const tear = !reduce && Math.random() < .012 ? 26 : 0; // occasional head-switch tear
        sx.globalCompositeOperation = 'lighter';
        for (let y = 0; y < H; y += slice) {
            let off = 0, band = 0;
            if (!reduce) {
                band = Math.abs(y - bandY) < 40 ? 1 - Math.abs(y - bandY) / 40 : 0;
                off = Math.sin(y * .05 + t * 9) * .7 + band * Math.sin(y * .7 + t * 40) * 12;
                if (y > H - 24) off += 8 + Math.random() * 8;
                if (tear && Math.abs(y - H * .42) < 50) off += tear * Math.random();
            }
            const syy = y / H * sh, shh = slice / H * sh;
            const ab = 2.2 + band * 5;
            sx.drawImage(layers[0], 0, syy, sw, shh, off + ab, y, W, slice);
            sx.drawImage(layers[1], 0, syy, sw, shh, off, y, W, slice);
            sx.drawImage(layers[2], 0, syy, sw, shh, off - ab, y, W, slice);
        }
        sx.globalCompositeOperation = 'source-over';
        if (!reduce) {
            const g = sx.createLinearGradient(0, bandY - 40, 0, bandY + 40);
            g.addColorStop(0, 'rgba(255,255,255,0)');
            g.addColorStop(.5, 'rgba(255,255,255,.06)');
            g.addColorStop(1, 'rgba(255,255,255,0)');
            sx.fillStyle = g; sx.fillRect(0, bandY - 40, W, 80);
        }
    }

    function drawNoise() {
        const d = noiseImg.data;
        for (let i = 0; i < d.length; i += 4) {
            const v = Math.random() * 255;
            d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
        }
        nx.putImageData(noiseImg, 0, 0);
    }

    let last = 0;
    function loop(now) {
        requestAnimationFrame(loop);
        if (now - last < 1000 / 30) return; // 30 frames a second, like NTSC
        last = now;
        drawFrame(now / 1000);
        drawNoise();
        noise.style.opacity = performance.now() < staticUntil ? 1 : .06;
    }

    function burst(seconds) { if (!reduce) staticUntil = Math.max(staticUntil, performance.now() + seconds * 1000); }

    async function setPicture(src, opts = {}) {
        const my = ++token;
        burst(opts.burst ?? .22);
        let img;
        try { img = src === 'bars' ? colourBars() : await loadImage(src); }
        catch { img = colourBars(); }
        if (my !== token) return; // a newer picture was requested meanwhile
        source = img; fit = opts.fit || 'cover';
        layers = split(img);
        if (reduce) drawFrame(0);
    }

    function preload(src) { if (src && src !== 'bars') loadImage(src).catch(() => {}); }

    // ======================================================================
    // On-screen display
    // ======================================================================
    const osdMode = $('#osdMode');
    const PLAY = '<span class="blink">&#9654;</span> PLAY';
    let modeTimer = 0;
    function flashMode(html, ms = 900) {
        osdMode.innerHTML = html;
        clearTimeout(modeTimer);
        modeTimer = setTimeout(() => { osdMode.innerHTML = PLAY; }, ms);
    }

    // the tape counter keeps running across pages, like one long tape
    let tapeStart = +sessionStorage.getItem('vhs-tape-start');
    if (!tapeStart) { tapeStart = Date.now(); sessionStorage.setItem('vhs-tape-start', tapeStart); }
    const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const pad = n => String(n).padStart(2, '0');
    function tickOsd() {
        const s = Math.floor((Date.now() - tapeStart) / 1000);
        $('#osdCounter').textContent = `SP  ${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
        const d = new Date();
        $('#osdDate').textContent = `${MONTHS[d.getMonth()]}.${pad(d.getDate())} ${d.getFullYear()}`;
        $('#osdClock').textContent = `${d.getHours() % 12 || 12}:${pad(d.getMinutes())}${d.getHours() < 12 ? 'AM' : 'PM'}`;
    }

    // ======================================================================
    // Channel changes: static between pages
    // ======================================================================
    document.addEventListener('click', e => {
        const a = e.target.closest('a[href]');
        if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        const url = new URL(a.href, location.href);
        if (url.origin !== location.origin || (url.pathname === location.pathname && url.hash)) return;
        e.preventDefault();
        closeMenu(false);
        flashMode('&#9654;&#9654; CH', 2000);
        burst(1);
        setTimeout(() => { location.href = url.href; }, reduce ? 0 : 280);
    });
    addEventListener('pageshow', () => burst(.45));

    // ======================================================================
    // VCR menu
    // ======================================================================
    const menu = $('#vcrMenu');
    const menuBtn = $('#rcMenu');
    const menuItems = () => $$('.vcr-list a, .vcr-list button', menu);

    function openMenu() {
        menu.hidden = false;
        menuBtn.setAttribute('aria-expanded', 'true');
        burst(.15);
        (menuItems().find(i => i.getAttribute('aria-current') === 'page') || menuItems()[0]).focus();
    }
    function closeMenu(restoreFocus = true) {
        if (menu.hidden) return;
        menu.hidden = true;
        menuBtn.setAttribute('aria-expanded', 'false');
        burst(.12);
        if (restoreFocus) menuBtn.focus();
    }
    menuBtn.addEventListener('click', () => menu.hidden ? openMenu() : closeMenu());
    $('.vcr-exit', menu).addEventListener('click', () => closeMenu());

    menu.addEventListener('keydown', e => {
        const items = menuItems();
        const i = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
        else if (e.key === 'Tab') { // keep focus inside the menu
            if (e.shiftKey && i === 0) { e.preventDefault(); items[items.length - 1].focus(); }
            else if (!e.shiftKey && i === items.length - 1) { e.preventDefault(); items[0].focus(); }
        }
        else if (/^[1-6]$/.test(e.key)) { items[+e.key - 1]?.click(); }
    });

    // ======================================================================
    // Remote + keyboard + swipe, dispatched to the current channel
    // ======================================================================
    const channel = { rew() {}, ff() {}, key() { return false; }, escape() { return false; } };

    $('#rcRew').addEventListener('click', () => channel.rew());
    $('#rcFf').addEventListener('click', () => channel.ff());

    document.addEventListener('keydown', e => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (!menu.hidden) {
            if (e.key === 'Escape' || e.key === 'm' || e.key === 'M') { e.preventDefault(); closeMenu(); }
            return;
        }
        if (e.key === 'Escape') { channel.escape(); return; }
        if (channel.key(e)) { e.preventDefault(); return; }
        if (e.key === 'm' || e.key === 'M') { e.preventDefault(); openMenu(); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); channel.ff(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); channel.rew(); }
    });

    let touch = null;
    tv.addEventListener('touchstart', e => {
        if (e.touches.length !== 1 || e.target.closest('pre, .vcr-menu')) { touch = null; return; }
        touch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    tv.addEventListener('touchend', e => {
        if (!touch) return;
        const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) (dx < 0 ? channel.ff() : channel.rew());
        touch = null;
    }, { passive: true });

    const REW = '&#9664;&#9664; REW', FF = '&#9654;&#9654; FF';

    // ----------------------------------------------------------------------
    // CH 01 — home: the ident plays over a reel of favourite frames
    // ----------------------------------------------------------------------
    function initHome() {
        // The first frame (the portrait) always opens the reel; the rest are
        // shuffled once per page load, so the order holds while you flip
        // through but changes on every reload.
        const items = $$('.playlist li');
        for (let k = items.length - 1; k > 1; k--) {
            const j = 1 + Math.floor(Math.random() * k);
            [items[k], items[j]] = [items[j], items[k]];
        }
        const label = $('#nowPlaying');
        let i = 0, idle = 0;
        function show(n, quiet) {
            i = (n + items.length) % items.length;
            setPicture(items[i].dataset.src, { fit: 'cover', burst: quiet ? .3 : .22 });
            label.textContent = items[i].dataset.title.toUpperCase();
            preload(items[(i + 1) % items.length].dataset.src);
        }
        channel.ff = () => { idle = 0; flashMode(FF); show(i + 1); };
        channel.rew = () => { idle = 0; flashMode(REW); show(i - 1); };
        if (!reduce) setInterval(() => { if (++idle >= 3 && menu.hidden) { idle = 0; show(i + 1, true); } }, 3000);
        show(0);
    }

    // ----------------------------------------------------------------------
    // CH 02 — photography: full-screen playback plus a tape index
    // ----------------------------------------------------------------------
    function initPhotography() {
        const items = $$('.index-grid li');
        const buttons = items.map(li => $('.index-item', li));
        const caption = $('#photoCaption');
        const index = $('#tapeIndex');
        const toggle = $('#indexToggle');
        let i = 0;

        const m = location.hash.match(/^#fr-(\d+)$/);
        if (m && +m[1] < items.length) i = +m[1];

        function show(n) {
            if (!items.length) return;
            i = (n + items.length) % items.length;
            const d = items[i].dataset;
            setPicture(d.src, { fit: 'contain' });
            caption.textContent = `FR ${pad(i)} / ${d.title.toUpperCase()} / ${d.date}`;
            buttons.forEach((b, k) => b.classList.toggle('current', k === i));
            history.replaceState(null, '', `#fr-${pad(i)}`);
            preload(items[(i + 1) % items.length].dataset.src);
            preload(items[(i - 1 + items.length) % items.length].dataset.src);
        }
        function setIndex(open) {
            index.classList.toggle('open', open);
            toggle.setAttribute('aria-expanded', String(open));
            burst(.12);
            if (open) { buttons[i]?.focus({ preventScroll: true }); buttons[i]?.scrollIntoView({ block: 'center' }); }
            else toggle.focus();
        }

        toggle.addEventListener('click', () => setIndex(!index.classList.contains('open')));
        buttons.forEach((b, k) => b.addEventListener('click', () => { show(k); setIndex(false); }));

        channel.ff = () => { flashMode(FF); show(i + 1); };
        channel.rew = () => { flashMode(REW); show(i - 1); };
        channel.escape = () => { if (index.classList.contains('open')) setIndex(false); };
        channel.key = e => {
            if (e.key === 'i' || e.key === 'I') { setIndex(!index.classList.contains('open')); return true; }
            // inside the index, arrows move between thumbnails instead of the tape
            if (index.classList.contains('open') && /^Arrow/.test(e.key)) {
                const cur = buttons.indexOf(document.activeElement);
                if (cur < 0) return false;
                const cols = Math.max(1, Math.round(index.querySelector('.index-grid').clientWidth / buttons[0].clientWidth));
                const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
                const next = buttons[Math.min(buttons.length - 1, Math.max(0, cur + step))];
                next.focus(); next.scrollIntoView({ block: 'nearest' });
                return true;
            }
            return false;
        };
        show(i);
    }

    // ----------------------------------------------------------------------
    // CH 03 — projects: program guide with a blue-screen detail page
    // ----------------------------------------------------------------------
    function initProjects() {
        const programs = $$('.program');
        const rows = programs.map(p => $('.program-row', p));
        const panel = $('#detailPanel');
        let sel = -1;

        function select(n, focus) {
            n = (n + programs.length) % programs.length;
            if (n !== sel) {
                sel = n;
                programs.forEach((p, k) => p.classList.toggle('selected', k === n));
                const pic = programs[n].dataset.picture;
                setPicture(pic, { fit: pic === 'bars' ? 'cover' : 'contain', burst: .15 });
            }
            if (focus) rows[n].focus();
        }
        function openDetail(n) {
            select(n);
            const p = programs[n];
            $('#detailNo').textContent = `PROGRAM ${$('.program-no', p).textContent}`;
            $('#detailTitle').textContent = $('.program-name', p).textContent;
            $('#detailTags').textContent = $('.program-tags', p).textContent;
            $('#detailBody').innerHTML = $('.program-detail', p).innerHTML;
            panel.hidden = false;
            panel.scrollTop = 0;
            burst(.2);
            flashMode('&#9654; WATCH', 1200);
            $('.detail-close', panel).focus();
        }
        function closeDetail() {
            if (panel.hidden) return false;
            panel.hidden = true;
            burst(.12);
            rows[sel].focus();
            return true;
        }

        rows.forEach((r, k) => {
            r.addEventListener('pointerenter', () => select(k));
            r.addEventListener('focus', () => select(k));
            r.addEventListener('click', () => openDetail(k));
        });
        $('.detail-close', panel).addEventListener('click', closeDetail);

        channel.ff = () => { if (panel.hidden) select(sel + 1, true); };
        channel.rew = () => { if (panel.hidden) select(sel - 1, true); };
        channel.escape = closeDetail;
        channel.key = e => {
            if (!panel.hidden) return false;
            if (e.key === 'ArrowDown') { select(sel + 1, true); return true; }
            if (e.key === 'ArrowUp') { select(sel - 1, true); return true; }
            return false;
        };
        select(0);
    }

    // ======================================================================
    // Start the tape
    // ======================================================================
    resize();
    addEventListener('resize', resize);
    tickOsd(); setInterval(tickOsd, 1000);
    if (page === 'photography') initPhotography();
    else if (page === 'projects') initProjects();
    else initHome();

    if (reduce) { drawNoise(); noise.style.opacity = .05; }
    else { burst(.45); requestAnimationFrame(loop); }
})();
