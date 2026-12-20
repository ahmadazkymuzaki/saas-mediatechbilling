/* MediaTech Billing — parallax & interaksi halaman publik platform (landing, harga, auth).
 * Tanpa inline script (aman untuk CSP nonce ketat di "/"). Hanya transform/opacity yang dianimasikan,
 * semua lewat requestAnimationFrame + translate3d, dan mati total bila prefers-reduced-motion. */
(function () {
    'use strict';

    var mql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var reduce = !!(mql && mql.matches);
    var finePointer = window.matchMedia ? window.matchMedia('(pointer: fine)').matches : false;
    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

    // ---- Navbar: bayangan saat halaman digulir ----
    var nav = document.querySelector('[data-px-nav]');
    function syncNav() { if (nav) nav.classList.toggle('is-scrolled', window.scrollY > 8); }
    syncNav();

    // ---- Parallax gulir: [data-parallax-speed] di dalam [data-parallax-scene] ----
    var layers = Array.prototype.slice.call(document.querySelectorAll('[data-parallax-speed]'));
    var active = [];
    var queued = false;
    function paint() {
        queued = false;
        var vh = window.innerHeight;
        var factor = window.innerWidth < 768 ? 0.35 : 1; // mobile: parallax disederhanakan
        for (var i = 0; i < active.length; i++) {
            var el = active[i];
            var scene = el.__pxScene;
            var r = scene.getBoundingClientRect();
            var delta = (r.top + r.height / 2) - vh / 2;
            var y = clamp(delta * el.__pxSpeed * factor, -140, 140);
            el.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
        }
    }
    function queue() { if (!queued) { queued = true; window.requestAnimationFrame(paint); } }

    if (!reduce && layers.length && 'IntersectionObserver' in window) {
        var byScene = new Map();
        layers.forEach(function (el) {
            el.__pxSpeed = parseFloat(el.getAttribute('data-parallax-speed')) || 0;
            el.__pxScene = el.closest('[data-parallax-scene]') || el.parentElement;
            if (!byScene.has(el.__pxScene)) byScene.set(el.__pxScene, []);
            byScene.get(el.__pxScene).push(el);
        });
        var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (en) {
                var list = byScene.get(en.target) || [];
                list.forEach(function (el) {
                    var idx = active.indexOf(el);
                    if (en.isIntersecting && idx === -1) active.push(el);
                    if (!en.isIntersecting && idx !== -1) active.splice(idx, 1);
                });
            });
            queue();
        }, { rootMargin: '160px 0px' });
        byScene.forEach(function (_, scene) { io.observe(scene); });
        window.addEventListener('resize', queue, { passive: true });
    }

    window.addEventListener('scroll', function () { syncNav(); if (active.length) queue(); }, { passive: true });

    // ---- Parallax pointer (panel kiri halaman auth): [data-depth] di dalam [data-pointer-scene] ----
    if (!reduce && finePointer) {
        document.querySelectorAll('[data-pointer-scene]').forEach(function (scene) {
            var items = Array.prototype.slice.call(scene.querySelectorAll('[data-depth]'));
            if (!items.length) return;
            var tx = 0, ty = 0, cx = 0, cy = 0, sy = 0, raf = 0;
            var depths = items.map(function (it) { return (parseFloat(it.getAttribute('data-depth')) || 0) * 225; }); // 0.08 → ±18px
            function loop() {
                cx += (tx - cx) * 0.085;
                cy += (ty - cy) * 0.085;
                for (var i = 0; i < items.length; i++) {
                    var k = depths[i];
                    items[i].style.transform = 'translate3d(' + (cx * k).toFixed(2) + 'px,' + (cy * k - sy * k * 0.5).toFixed(2) + 'px,0)';
                }
                raf = (Math.abs(tx - cx) > 0.001 || Math.abs(ty - cy) > 0.001) ? window.requestAnimationFrame(loop) : 0;
            }
            function kick() { if (!raf) raf = window.requestAnimationFrame(loop); }
            window.addEventListener('pointermove', function (e) {
                var r = scene.getBoundingClientRect();
                if (r.width === 0) return;
                tx = clamp(((e.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
                ty = clamp(((e.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
                kick();
            }, { passive: true });
            document.addEventListener('pointerleave', function () { tx = 0; ty = 0; kick(); });
            window.addEventListener('scroll', function () { sy = clamp(window.scrollY / 700, 0, 1); kick(); }, { passive: true });
        });
    }

    // ---- Scroll-spy navbar: a[data-spy][href*="#"] ----
    var spyLinks = Array.prototype.slice.call(document.querySelectorAll('[data-spy]'));
    if (spyLinks.length && 'IntersectionObserver' in window) {
        var targets = {};
        spyLinks.forEach(function (a) {
            var id = (a.getAttribute('href') || '').split('#')[1];
            if (id && document.getElementById(id)) (targets[id] = targets[id] || []).push(a);
        });
        var spy = new IntersectionObserver(function (entries) {
            entries.forEach(function (en) {
                if (!en.isIntersecting) return;
                spyLinks.forEach(function (a) { a.classList.remove('is-active'); a.removeAttribute('aria-current'); });
                (targets[en.target.id] || []).forEach(function (a) { a.classList.add('is-active'); a.setAttribute('aria-current', 'location'); });
            });
        }, { rootMargin: '-42% 0px -52% 0px' });
        Object.keys(targets).forEach(function (id) { spy.observe(document.getElementById(id)); });
        // Section tanpa tautan sendiri ikut menyorot tautan induknya: <section data-spy-for="modul">
        document.querySelectorAll('[data-spy-for]').forEach(function (sec) {
            var id = sec.getAttribute('data-spy-for');
            if (!targets[id]) return;
            if (!sec.id) sec.id = 'spy-' + id;
            targets[sec.id] = targets[id];
            spy.observe(sec);
        });
    }

    // Tutup menu mobile setelah tautan dipilih
    document.addEventListener('click', function (e) {
        var link = e.target.closest && e.target.closest('.px-nav-links a');
        if (!link) return;
        var menu = document.querySelector('[data-menu-toggle]');
        var links = document.getElementById('px-nav-links');
        if (links && links.classList.contains('is-open')) {
            links.classList.remove('is-open');
            if (menu) menu.setAttribute('aria-expanded', 'false');
        }
    });

    // ---- Tombol buka/tutup bagian form (mis. "Punya kode promo?") ----
    document.querySelectorAll('[data-reveal]').forEach(function (btn) {
        var target = document.getElementById(btn.getAttribute('aria-controls'));
        if (!target) return;
        btn.addEventListener('click', function () {
            var open = target.hidden;
            target.hidden = !open;
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (open) { var f = target.querySelector('input'); if (f) f.focus(); }
        });
    });

    // ---- Pratinjau kartu workspace (register): nama ISP, subdomain, status cek, paket ----
    var pvName = document.querySelector('[data-preview-name]');
    var pvSlug = document.querySelector('[data-preview-slug]');
    var pvStatus = document.querySelector('[data-preview-status]');
    var pvPlan = document.querySelector('[data-preview-plan]');
    var nameInput = document.getElementById('companyName');
    var slugInput = document.querySelector('[data-slug-input]');
    function syncPreview() {
        if (pvName && nameInput) pvName.textContent = nameInput.value.trim() || 'Nama ISP Anda';
        if (pvSlug && slugInput) pvSlug.textContent = (slugInput.value.trim() || 'nama-isp') + '.' + (slugInput.getAttribute('data-base-domain') || '');
    }
    if (pvName || pvSlug) {
        // setTimeout: saas-platform.js mengisi slug otomatis dari nama ISP pada event yang sama
        if (nameInput) nameInput.addEventListener('input', function () { window.setTimeout(syncPreview, 0); });
        if (slugInput) slugInput.addEventListener('input', syncPreview);
        syncPreview();
    }
    var slugStatus = document.querySelector('[data-slug-status]');
    if (pvStatus && slugStatus && 'MutationObserver' in window) {
        var mirror = function () {
            var ok = slugStatus.classList.contains('is-ok');
            var bad = slugStatus.classList.contains('is-bad');
            pvStatus.textContent = ok ? 'SUBDOMAIN TERSEDIA' : bad ? 'SUBDOMAIN TIDAK TERSEDIA' : (slugStatus.textContent ? 'MEMERIKSA…' : 'MENUNGGU SUBDOMAIN');
            pvStatus.setAttribute('data-state', ok ? 'ok' : bad ? 'bad' : 'idle');
        };
        new MutationObserver(mirror).observe(slugStatus, { attributes: true, childList: true, characterData: true, subtree: true });
        mirror();
    }
    if (pvPlan) {
        var syncPlan = function () {
            var p = document.querySelector('input[name="planCode"]:checked');
            var c = document.querySelector('input[name="billingCycle"]:checked');
            var label = p ? (p.getAttribute('data-plan-name') || p.value) : '—';
            pvPlan.textContent = label + ' · ' + (c && c.value === 'yearly' ? 'Tahunan' : 'Bulanan');
        };
        document.querySelectorAll('input[name="planCode"], input[name="billingCycle"]').forEach(function (r) { r.addEventListener('change', syncPlan); });
        syncPlan();
    }
})();
