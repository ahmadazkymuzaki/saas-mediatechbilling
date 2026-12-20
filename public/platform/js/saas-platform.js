/* MediaTech Billing — perilaku halaman platform SaaS (tanpa inline script: aman untuk CSP ketat). */
(function () {
    'use strict';

    // ---- Tema light/dark ----
    var root = document.documentElement;
    function applyTheme(t) {
        root.setAttribute('data-theme', t);
        try { localStorage.setItem('sp-theme', t); } catch (_) {}
        document.querySelectorAll('[data-theme-toggle] i').forEach(function (i) {
            i.className = t === 'dark' ? 'bi bi-sun' : 'bi bi-moon-stars';
        });
    }
    var saved = null;
    try { saved = localStorage.getItem('sp-theme'); } catch (_) {}
    applyTheme(saved || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    document.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-theme-toggle]');
        if (btn) applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
        var menu = e.target.closest('[data-menu-toggle]');
        if (menu) {
            var links = document.getElementById(menu.getAttribute('aria-controls'));
            if (links) {
                var open = links.classList.toggle('is-open');
                menu.setAttribute('aria-expanded', open ? 'true' : 'false');
            }
        }
    });

    // ---- Laci menu superadmin (mobile): tutup dengan Escape atau saat kembali ke layar lebar ----
    function closeSaDrawer() {
        var side = document.getElementById('sa-side');
        if (!side || !side.classList.contains('is-open')) return;
        side.classList.remove('is-open');
        document.querySelectorAll('[data-menu-toggle][aria-controls="sa-side"]').forEach(function (b) { b.setAttribute('aria-expanded', 'false'); b.focus({ preventScroll: true }); });
    }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSaDrawer(); });
    document.addEventListener('click', function (e) { if (e.target.closest('[data-sa-drawer-close]')) closeSaDrawer(); });
    if (window.matchMedia) {
        var wideMq = window.matchMedia('(min-width: 901px)');
        var onWide = function (m) { if (m.matches) closeSaDrawer(); };
        if (wideMq.addEventListener) wideMq.addEventListener('change', onWide); else if (wideMq.addListener) wideMq.addListener(onWide);
    }

    // ---- Sidebar superadmin: ciutkan jadi ikon saja (pilihan disimpan di browser) ----
    function syncSidebarBtn() {
        var collapsed = root.hasAttribute('data-sa-collapsed');
        document.querySelectorAll('[data-sa-collapse]').forEach(function (b) {
            var label = collapsed ? 'Lebarkan sidebar' : 'Ciutkan sidebar';
            b.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
            b.setAttribute('aria-label', label);
            b.setAttribute('title', label);
        });
    }
    document.addEventListener('click', function (e) {
        if (!e.target.closest('[data-sa-collapse]')) return;
        var collapsed = !root.hasAttribute('data-sa-collapsed');
        if (collapsed) root.setAttribute('data-sa-collapsed', ''); else root.removeAttribute('data-sa-collapsed');
        try { localStorage.setItem('sa-sidebar', collapsed ? 'collapsed' : 'expanded'); } catch (_) {}
        syncSidebarBtn();
    });
    syncSidebarBtn();

    // ---- Tab preview dashboard ----
    document.querySelectorAll('[data-tabs]').forEach(function (group) {
        var tabs = group.querySelectorAll('[role="tab"]');
        tabs.forEach(function (tab) {
            tab.addEventListener('click', function () {
                tabs.forEach(function (t) {
                    var sel = t === tab;
                    t.setAttribute('aria-selected', sel ? 'true' : 'false');
                    t.tabIndex = sel ? 0 : -1;
                    var panel = document.getElementById(t.getAttribute('aria-controls'));
                    if (panel) panel.hidden = !sel;
                });
            });
            tab.addEventListener('keydown', function (e) {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                var list = Array.prototype.slice.call(tabs);
                var i = list.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
                var next = list[(i + list.length) % list.length];
                next.focus();
                next.click();
            });
        });
    });

    // ---- Toggle harga bulanan / tahunan ----
    var fmt = new Intl.NumberFormat('id-ID');
    function setCycle(cycle) {
        document.querySelectorAll('[data-cycle-btn]').forEach(function (b) {
            b.setAttribute('aria-pressed', b.getAttribute('data-cycle-btn') === cycle ? 'true' : 'false');
        });
        document.querySelectorAll('[data-price]').forEach(function (el) {
            var monthly = Number(el.getAttribute('data-monthly') || 0);
            var yearly = Number(el.getAttribute('data-yearly') || 0);
            var value = cycle === 'yearly' ? Math.round(yearly / 12) : monthly;
            el.textContent = value > 0 ? 'Rp' + fmt.format(value) : 'Gratis';
        });
        document.querySelectorAll('[data-price-note]').forEach(function (el) {
            var yearly = Number(el.getAttribute('data-yearly') || 0);
            el.textContent = cycle === 'yearly' && yearly > 0 ? 'Ditagih Rp' + fmt.format(yearly) + ' per tahun' : 'Ditagih bulanan, bisa berhenti kapan saja';
        });
        document.querySelectorAll('[data-plan-link]').forEach(function (a) {
            var url = new URL(a.getAttribute('href'), window.location.origin);
            url.searchParams.set('cycle', cycle);
            a.setAttribute('href', url.pathname + url.search);
        });
        var cycleInput = document.querySelector('input[name="billingCycle"][value="' + cycle + '"]');
        if (cycleInput) cycleInput.checked = true;
    }
    document.querySelectorAll('[data-cycle-btn]').forEach(function (b) {
        b.addEventListener('click', function () { setCycle(b.getAttribute('data-cycle-btn')); });
    });
    if (document.querySelector('[data-cycle-btn]')) setCycle('monthly');

    // ---- Cek ketersediaan subdomain (registrasi) ----
    var slugInput = document.querySelector('[data-slug-input]');
    if (slugInput) {
        var status = document.querySelector('[data-slug-status]');
        var preview = document.querySelector('[data-slug-preview]');
        var nameInput = document.querySelector('[data-slug-source]');
        var timer = null;
        var touched = slugInput.value.length > 0;
        var base = slugInput.getAttribute('data-base-domain') || '';
        function toSlug(s) {
            return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 32);
        }
        function show(msg, ok) {
            status.textContent = msg;
            status.className = 'sp-slug-status ' + (ok === true ? 'is-ok' : ok === false ? 'is-bad' : '');
        }
        function check() {
            var v = slugInput.value.trim().toLowerCase();
            if (preview) preview.textContent = (v || 'nama-isp') + (base ? '.' + base : '');
            if (!v) { show('', null); return; }
            show('Memeriksa…', null);
            fetch('/api/saas/check-slug?slug=' + encodeURIComponent(v), { headers: { Accept: 'application/json' } })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (slugInput.value.trim().toLowerCase() !== v) return;
                    if (d.available) show('✓ Tersedia', true);
                    else show(d.reason || 'Tidak tersedia', false);
                })
                .catch(function () { show('Tidak dapat memeriksa saat ini', null); });
        }
        slugInput.addEventListener('input', function () {
            touched = true;
            slugInput.value = slugInput.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
            clearTimeout(timer);
            timer = setTimeout(check, 350);
        });
        if (nameInput) {
            nameInput.addEventListener('input', function () {
                if (touched) return;
                slugInput.value = toSlug(nameInput.value);
                clearTimeout(timer);
                timer = setTimeout(check, 450);
            });
        }
        if (slugInput.value) check();
    }

    // ---- Tampilkan/sembunyikan password ----
    document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
        btn.addEventListener('click', function () {
            var input = document.getElementById(btn.getAttribute('data-toggle-password'));
            if (!input) return;
            var show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.setAttribute('aria-label', show ? 'Sembunyikan password' : 'Tampilkan password');
            var i = btn.querySelector('i');
            if (i) i.className = show ? 'bi bi-eye-slash' : 'bi bi-eye';
        });
    });

    // ---- Form: cegah kirim ganda + konfirmasi aksi berisiko ----
    document.querySelectorAll('form').forEach(function (form) {
        form.addEventListener('submit', function (e) {
            var msg = form.getAttribute('data-confirm');
            if (msg && !window.confirm(msg)) { e.preventDefault(); return; }
            var btn = form.querySelector('[type="submit"][data-loading-text]');
            if (btn) {
                btn.disabled = true;
                btn.classList.add('is-loading');
                btn.textContent = btn.getAttribute('data-loading-text');
            }
        });
    });

    // ---- Tooltip grafik: elemen [data-tip="Judul|Nilai"] ----
    var tip = null;
    function showTip(el) {
        if (!tip) { tip = document.createElement('div'); tip.className = 'sp-tip'; tip.setAttribute('role', 'status'); document.body.appendChild(tip); }
        var parts = String(el.getAttribute('data-tip') || '').split('|');
        tip.innerHTML = '';
        var head = document.createElement('div'); head.textContent = parts[0] || '';
        var val = document.createElement('b'); val.textContent = parts[1] || '';
        tip.appendChild(head); tip.appendChild(val);
        var r = el.getBoundingClientRect();
        tip.style.left = (r.left + r.width / 2) + 'px';
        tip.style.top = Math.max(8, r.top + 8) + 'px';
        tip.hidden = false;
    }
    function hideTip() { if (tip) tip.hidden = true; }
    document.addEventListener('mouseover', function (e) { var el = e.target.closest && e.target.closest('[data-tip]'); if (el) showTip(el); });
    document.addEventListener('mouseout', function (e) { if (e.target.closest && e.target.closest('[data-tip]')) hideTip(); });
    document.addEventListener('focusin', function (e) { var el = e.target.closest && e.target.closest('[data-tip]'); if (el) showTip(el); else hideTip(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideTip(); });

    // ---- Salin teks (instruksi DNS, dsb.) ----
    document.addEventListener('click', function (e) {
        var c = e.target.closest('[data-copy]');
        if (!c || !navigator.clipboard) return;
        navigator.clipboard.writeText(c.getAttribute('data-copy')).then(function () {
            var old = c.textContent;
            c.textContent = 'Disalin';
            setTimeout(function () { c.textContent = old; }, 1200);
        });
    });
})();
