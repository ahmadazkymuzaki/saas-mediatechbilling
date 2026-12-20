/* Dimuat sinkron di <head>: pasang tema tersimpan sebelum halaman digambar (cegah kedip terang→gelap). */
(function () {
    var t = null;
    try { t = localStorage.getItem('sp-theme'); } catch (_) {}
    if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    // Sidebar superadmin ringkas (ikon saja) — dipasang sebelum digambar agar tidak berkedip
    try { if (localStorage.getItem('sa-sidebar') === 'collapsed') document.documentElement.setAttribute('data-sa-collapsed', ''); } catch (_) {}
})();
