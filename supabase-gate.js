/* supabase-gate.js - Gerbang login Supabase Auth + proxy fetch data/ ke Private Storage Bucket */
(function () {
  'use strict';
  const CFG = window.EC_SUPABASE || {};
  const KEY_SESI = 'ec_sb_sesi_v1';
  window.EC_STATIS = true;

  function bacaSesi() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY_SESI) || 'null');
      return s && s.access_token ? s : null;
    } catch (e) {
      return null;
    }
  }

  function simpanSesi(s) {
    try {
      if (s) localStorage.setItem(KEY_SESI, JSON.stringify(s));
      else localStorage.removeItem(KEY_SESI);
    } catch (e) {}
  }

  const sesiAwal = bacaSesi();
  const sekarang = Math.floor(Date.now() / 1000);
  if (!sesiAwal || !CFG.url || CFG.url.includes('GANTI-PROJECT-ID')) {
    if (!location.pathname.endsWith('masuk.html')) {
      location.replace('masuk.html');
    }
    return;
  }

  // Jika token sudah kadaluarsa, coba refresh secara sinkron sebelum memuat data atau arahkan ke login
  const _asliFetch = window.fetch.bind(window);
  let _refreshPromise = null;

  async function pastikanToken() {
    const s = bacaSesi();
    if (!s) { location.replace('masuk.html'); throw new Error('Belum login'); }
    const now = Math.floor(Date.now() / 1000);
    if ((s.expires_at || 0) - 60 > now) return s.access_token;
    if (!s.refresh_token) { simpanSesi(null); location.replace('masuk.html'); throw new Error('Sesi berakhir'); }
    if (!_refreshPromise) {
      _refreshPromise = _asliFetch(`${CFG.url.replace(/\/+$/, '')}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: CFG.anonKey },
        body: JSON.stringify({ refresh_token: s.refresh_token }),
      }).then(async (r) => {
        if (!r.ok) throw new Error('Refresh gagal');
        const j = await r.json();
        const baru = {
          access_token: j.access_token,
          refresh_token: j.refresh_token || s.refresh_token,
          expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
          user: j.user?.user_metadata?.username || s.user,
          nama: j.user?.user_metadata?.nama || s.nama,
          up3: j.user?.user_metadata?.up3 || s.up3 || [],
        };
        simpanSesi(baru);
        return baru.access_token;
      }).catch(() => {
        simpanSesi(null);
        location.replace('masuk.html');
        throw new Error('Sesi berakhir');
      }).finally(() => { _refreshPromise = null; });
    }
    return _refreshPromise;
  }

  // Intercept semua fetch('data/...') -> arahkan ke Supabase Private Storage Bucket memakai JWT sesi
  window.fetch = async function (input, init) {
    const urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    const m = urlStr.match(/^(?:\.\/)?data\/([^?#]+)(?:\?.*)?$/);
    if (m) {
      const token = await pastikanToken();
      const objPath = m[1].replace(/^\/+/, '');
      const base = CFG.url.replace(/\/+$/, '');
      const target = `${base}/storage/v1/object/authenticated/${encodeURIComponent(CFG.bucket || 'ec-dashboard')}/${objPath}`;
      const headers = new Headers((init && init.headers) || {});
      headers.set('apikey', CFG.anonKey);
      headers.set('Authorization', `Bearer ${token}`);
      const res = await _asliFetch(target, { ...(init || {}), headers, cache: 'no-store' });
      if (res.status === 401 || res.status === 403) {
        simpanSesi(null);
        location.replace('masuk.html');
      }
      return res;
    }
    return _asliFetch(input, init);
  };

  // Unduh laporan Excel (link <a href="data/laporan/...">) melalui fetch ber-autentikasi -> Blob
  document.addEventListener('click', async (ev) => {
    const a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
    if (!a) return;
    const href = a.getAttribute('href') || '';
    if (!/^(?:\.\/)?data\//.test(href)) return;
    ev.preventDefault();
    try {
      const r = await window.fetch(href);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      const u = URL.createObjectURL(blob);
      const tmp = document.createElement('a');
      tmp.href = u;
      tmp.download = a.getAttribute('download') || href.split('/').pop().split('?')[0];
      document.body.appendChild(tmp);
      tmp.click();
      tmp.remove();
      setTimeout(() => URL.revokeObjectURL(u), 5000);
    } catch (e) {
      alert('Gagal mengunduh file: ' + e.message);
    }
  });

  // Tampilkan nama akun & tombol Keluar di header
  document.addEventListener('DOMContentLoaded', () => {
    const s = bacaSesi();
    if (!s) return;
    const akun = document.getElementById('akun');
    const info = document.getElementById('akun-info');
    const nama = document.getElementById('akun-nama');
    const keluar = document.getElementById('btn-keluar');
    if (akun) akun.hidden = false;
    if (info) info.hidden = false;
    if (nama) {
      const isiNama = () => {
        const cur = bacaSesi();
        const lbl = (cur && (cur.nama || cur.user)) || '';
        if (lbl && nama.textContent !== lbl) nama.textContent = lbl;
      };
      isiNama();
      new MutationObserver(isiNama).observe(nama, { childList: true, characterData: true, subtree: true });
      window.addEventListener('load', isiNama);
      window.addEventListener('storage', (ev) => {
        if (ev.key === KEY_SESI) location.reload();
      });
    }
    if (keluar) {
      keluar.addEventListener('click', async (ev) => {
        ev.stopImmediatePropagation();
        try {
          await _asliFetch(`${CFG.url.replace(/\/+$/, '')}/auth/v1/logout`, {
            method: 'POST',
            headers: { apikey: CFG.anonKey, Authorization: `Bearer ${s.access_token}` },
          });
        } catch (e) {}
        simpanSesi(null);
        location.replace('masuk.html');
      }, true);
    }
  });

  // Jika token sudah lewat saat halaman dibuka, langsung cek refresh
  if ((sesiAwal.expires_at || 0) <= sekarang) {
    pastikanToken().catch(() => {});
  }
})();
