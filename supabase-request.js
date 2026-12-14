/* supabase-request.js - Tab Ajukan Audit (UP3) & Persetujuan Audit (Admin UID) di Web Vercel */
(function () {
  'use strict';
  const CFG = window.EC_SUPABASE || {};
  const KEY_SESI = 'ec_sb_sesi_v1';

  const PIC_MAP = {
    '5223': { nama: 'UP3 SUKOHARJO',  pic: 'rega.syahrul',    picNama: 'Rega',   email: 'regagisjateng@gmail.com' },
    '5215': { nama: 'UP3 PURWOKERTO', pic: 'rega.syahrul',    picNama: 'Rega',   email: 'regagisjateng@gmail.com' },
    '5217': { nama: 'UP3 SEMARANG',   pic: 'rega.syahrul',    picNama: 'Rega',   email: 'regagisjateng@gmail.com' },
    '5221': { nama: 'UP3 CILACAP',    pic: 'rega.syahrul',    picNama: 'Rega',   email: 'regagisjateng@gmail.com' },
    '5211': { nama: 'UP3 KUDUS',      pic: 'wildan.akbar',    picNama: 'Wildan', email: 'wildanpdpj@gmail.com' },
    '5222': { nama: 'UP3 GROBOGAN',   pic: 'wildan.akbar',    picNama: 'Wildan', email: 'wildanpdpj@gmail.com' },
    '5218': { nama: 'UP3 SALATIGA',   pic: 'wildan.akbar',    picNama: 'Wildan', email: 'wildanpdpj@gmail.com' },
    '5214': { nama: 'UP3 MAGELANG',   pic: 'wildan.akbar',    picNama: 'Wildan', email: 'wildanpdpj@gmail.com' },
    '5212': { nama: 'UP3 SURAKARTA',  pic: 'dhimas.pangestu', picNama: 'Dhimas', email: 'dhimaspdpj@gmail.com' },
    '5216': { nama: 'UP3 TEGAL',      pic: 'dhimas.pangestu', picNama: 'Dhimas', email: 'dhimaspdpj@gmail.com' },
    '5220': { nama: 'UP3 PEKALONGAN', pic: 'dhimas.pangestu', picNama: 'Dhimas', email: 'dhimaspdpj@gmail.com' },
    '5219': { nama: 'UP3 KLATEN',     pic: 'dhimas.pangestu', picNama: 'Dhimas', email: 'dhimaspdpj@gmail.com' },
  };
  const ADMIN_USERS = new Set(['rega.syahrul', 'wildan.akbar', 'dhimas.pangestu']);
  const FC_DEF = [
    ['jtr',       'FC JTR',       'Polyline'],
    ['trafo',     'FC Trafo',     'Point'],
    ['gardu',     'FC Gardu',     'Polygon'],
    ['sr',        'FC SR',        'Polyline'],
    ['stltm',     'FC STLTM',     'Polyline'],
    ['app',       'FC APP',       'Point'],
    ['jtm',       'FC JTM',       'Polyline'],
    ['mvcable',   'FC MVCABLE',   'Polyline'],
    ['sw_manual', 'FC Switching', 'Point'],
  ];
  let SKEMA_FC = null;

  function bacaSesi() {
    try { return JSON.parse(localStorage.getItem(KEY_SESI) || 'null'); } catch (e) { return null; }
  }

  function jwtUid(token) {
    try {
      const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4))).sub || '';
    } catch (e) { return ''; }
  }

  async function sbRest(path, init) {
    const s = bacaSesi();
    if (!s || !s.access_token) { location.replace('masuk.html'); throw new Error('Belum login'); }
    const base = CFG.url.replace(/\/+$/, '');
    const res = await fetch(`${base}/rest/v1/${path}`, {
      ...(init || {}),
      headers: {
        apikey: CFG.anonKey,
        Authorization: `Bearer ${s.access_token}`,
        'Content-Type': 'application/json',
        ...((init && init.headers) || {}),
      },
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    if (!res.ok) throw new Error((data && (data.message || data.error || data.hint)) || `HTTP ${res.status}`);
    return data;
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtTgl(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return iso; }
  }

  function badgeStatus(st) {
    const map = {
      MENUNGGU_APPROVE: ['Menunggu Approve', '#FEF3C7', '#92400E'],
      APPROVED: ['Disetujui (Antre 10.4.2.6)', '#DBEAFE', '#1E40AF'],
      PROSES: ['Sedang Diaudit…', '#EDE9FE', '#5B21B6'],
      SELESAI: ['Selesai & Tersinkron', '#DCFCE7', '#166534'],
      DITOLAK: ['Ditolak', '#FEE2E2', '#991B1B'],
      GAGAL: ['Gagal', '#FEE2E2', '#991B1B'],
    };
    const [lbl, bg, fg] = map[st] || [st, '#E2E8F0', '#334155'];
    return `<span style="display:inline-block;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:700;background:${bg};color:${fg}">${esc(lbl)}</span>`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const sesi = bacaSesi();
    if (!sesi) return;
    const uname = String(sesi.user || '').toLowerCase();
    const isAdmin = ADMIN_USERS.has(uname);
    const up3Saya = Array.isArray(sesi.up3) && sesi.up3.length ? String(sesi.up3[0]) : '';

    const nav = document.querySelector('nav.tabs');
    const main = document.querySelector('main') || document.body;
    const viewDash = document.getElementById('view-dashboard');
    if (!nav || !viewDash) return;

    // 1. Tambah tombol menu di sidebar (dengan ikon SVG seragam)
    const btnReq = document.createElement('button');
    btnReq.type = 'button';
    btnReq.id = 'tab-req-audit';
    btnReq.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:17px;height:17px;flex:none"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>${isAdmin ? 'Persetujuan Audit' : 'Ajukan Audit'} <span id="req-badge" class="badge" hidden>0</span>`;
    nav.appendChild(btnReq);

    // 2. Buat tampilan section #view-request
    const sec = document.createElement('section');
    sec.id = 'view-request';
    sec.hidden = true;
    sec.style.cssText = 'max-width:1180px;margin:0 auto;padding:18px 20px 40px';

    const up3Opts = Object.entries(PIC_MAP)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, v]) => `<option value="${k}" ${k === up3Saya ? 'selected' : ''}>${k} · ${v.nama} (PIC: ${v.picNama})</option>`)
      .join('');

    const infoUp3 = up3Saya && PIC_MAP[up3Saya]
      ? `<b>${PIC_MAP[up3Saya].nama} (${up3Saya})</b> · PIC Persetujuan UID: <b>${PIC_MAP[up3Saya].picNama}</b> (${PIC_MAP[up3Saya].email})`
      : 'Pilih UP3 yang ingin diajukan verifikasi.';

    sec.innerHTML = `
      <div class="card" style="margin-bottom:18px">
        <h2><span class="lang">01</span> ${isAdmin ? 'Ajukan / Jalankan Audit UP3' : 'Ajukan Verifikasi Audit ke Tim UID'}</h2>
        <p class="note" style="margin-top:4px">${
          isAdmin
            ? 'Sebagai Admin UID, Anda juga dapat membuat pengajuan atau langsung menyetujui antrean UP3 di bawah (atau lewat tombol Approve di Gmail).'
            : 'Pilih layer yang sudah selesai diperbaiki di PostgreSQL, lalu klik <b>Ajukan Verifikasi</b>. Notifikasi otomatis dikirim ke Gmail PIC UID; begitu disetujui, server 10.4.2.6 langsung menjalankan audit & memperbarui dashboard.'
        }</p>
        <div style="margin:12px 0;padding:10px 14px;border-radius:10px;background:#F1F8FC;border:1px solid #D6E8F3;font-size:13.5px">
          ${isAdmin ? `<label style="display:flex;align-items:center;gap:10px;font-weight:600">Pilih UP3: <select id="req-up3" style="padding:7px 10px;border:1px solid #CBD5E1;border-radius:8px;font:inherit">${up3Opts}</select></label>` : infoUp3}
        </div>
        <div id="req-fc-wrap" style="margin:12px 0">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;flex-wrap:wrap;gap:6px">
            <span style="font-size:13px;font-weight:700;color:#073E63">Sumber data &amp; Tabel PostgreSQL (khusus awalan <code>8_</code>)</span>
            <span id="req-fc-sync" class="note" style="margin:0">Memuat daftar tabel PostgreSQL…</span>
          </div>
          <div class="tablebox wide">
            <table class="tbl tbl-src" id="tbl-req-fc">
              <thead><tr>
                <th>UP3</th><th>Kode</th><th>Sumber (Database)</th>
                <th>FC JTR</th><th>FC Trafo</th><th>FC Gardu</th><th>FC SR</th>
                <th>FC STLTM <span class="note" style="font-weight:400">(opsional)</span></th>
                <th>FC APP</th><th>FC JTM</th>
                <th>FC MVCABLE <span class="note" style="font-weight:400">(opsional)</span></th>
                <th>FC Switching <span class="note" style="font-weight:400">(opsional)</span></th>
              </tr></thead>
              <tbody id="req-fc-tbody"></tbody>
            </table>
          </div>
        </div>
        <fieldset class="lapisan lap-kartu" style="margin:12px 0">
          <legend>Layer yang diajukan</legend>
          <label class="lap"><input id="req-jtm" type="checkbox" checked><span class="lap-ik">TM</span><span class="lap-t"><b>JTM</b><small>MV Cable &amp; Trafo</small></span></label>
          <label class="lap"><input id="req-jtr" type="checkbox" checked><span class="lap-ik">TR</span><span class="lap-t"><b>JTR</b><small>Trafo &amp; Gardu</small></span></label>
          <label class="lap"><input id="req-appsr" type="checkbox" checked><span class="lap-ik">SR</span><span class="lap-t"><b>SR &amp; APP</b><small>Pelanggan</small></span></label>
        </fieldset>
        <label style="display:block;font-size:13px;font-weight:600;color:#334155;margin-top:10px">Catatan untuk PIC UID (opsional)
          <input id="req-catatan" type="text" placeholder="mis. Sudah perbaikan jaringan JTM & update tabel terbaru hari ini" style="width:100%;margin-top:6px;padding:10px 12px;border:1px solid #CBD5E1;border-radius:10px;font:inherit">
        </label>
        <div style="display:flex;align-items:center;gap:12px;margin-top:14px;flex-wrap:wrap">
          <button type="button" id="btn-kirim-req" class="btn-primary">Ajukan Verifikasi Audit</button>
          <span id="req-msg" class="note" style="margin:0"></span>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px">
          <h2 style="margin:0"><span class="lang">02</span> ${isAdmin ? 'Antrean Persetujuan & Riwayat Audit UP3' : 'Status Pengajuan Audit Saya'}</h2>
          <button type="button" id="btn-segarkan-req" class="btn-ghost btn-sm">↻ Muat ulang</button>
        </div>
        <div class="tablebox wide">
          <table class="tbl" id="tbl-req">
            <thead><tr>
              <th>Waktu</th><th>UP3</th><th>Layer</th><th>Catatan</th><th>PIC UID</th><th>Status</th><th>Keterangan / Aksi</th>
            </tr></thead>
            <tbody><tr><td colspan="7" class="kosong">Memuat data pengajuan…</td></tr></tbody>
          </table>
        </div>
      </div>
    `;
    viewDash.parentNode.insertBefore(sec, viewDash.nextSibling);

    // 3b. Muat daftar tabel PostgreSQL terbaru (skema_fc.json) & render dropdown FC per UP3
    const nf0 = new Intl.NumberFormat('id-ID');
    function kodeTerpilih() {
      return isAdmin ? document.getElementById('req-up3').value : up3Saya;
    }
    function renderDropdownFc() {
      const tb = document.getElementById('req-fc-tbody');
      const info = document.getElementById('req-fc-sync');
      if (!tb) return;
      const kode = kodeTerpilih();
      const meta = PIC_MAP[kode] || { nama: `UP3 ${kode}` };
      if (!SKEMA_FC) {
        tb.innerHTML = '<tr><td colspan="12" class="kosong">Daftar tabel akan muncul setelah sync 10.4.2.6 berjalan.</td></tr>';
        if (info) info.textContent = 'Menunggu sync skema_fc.json…';
        return;
      }
      const aktif = (SKEMA_FC.aktif && SKEMA_FC.aktif[kode]) || {};
      const semuaTbl = (SKEMA_FC.tabel && SKEMA_FC.tabel[kode]) || [];
      // Wajib berawalan 8_ saja
      const daftar = semuaTbl.filter((t) => /^8_/i.test(String(t.nama || '').trim()));
      if (info) info.textContent = `Sinkron PostgreSQL (${aktif.skema || kode}): ${SKEMA_FC.diperbarui || 'terbaru'} · ${daftar.length} tabel (8_*)`;

      const selCells = FC_DEF.map(([key, label, tipe]) => {
        const cur = aktif[key] || '';
        const cocok = daftar.filter((t) => !tipe || !t.tipe || t.tipe === tipe);
        const lain = daftar.filter((t) => tipe && t.tipe && t.tipe !== tipe);
        const opt = (t) => `<option value="${esc(t.path)}" ${t.path === cur ? 'selected' : ''}>${esc(String(t.nama || t.path).toUpperCase())}${t.jumlah != null ? ` (${nf0.format(t.jumlah)})` : ''}</option>`;
        let opts = `<option value="">— pilih —</option>`;
        if (cocok.length) opts += `<optgroup label="Bertipe ${tipe}">${cocok.map(opt).join('')}</optgroup>`;
        if (lain.length) opts += `<optgroup label="Tipe lain">${lain.map(opt).join('')}</optgroup>`;
        if (cur && /^8_/i.test(cur.split('.').pop()) && !daftar.some((t) => t.path === cur)) {
          opts += `<option value="${esc(cur)}" selected>${esc(cur.split('.').pop().toUpperCase())}</option>`;
        }
        return `<td><select id="req-fc-${key}" class="fc" aria-label="${esc(label)}">${opts}</select></td>`;
      }).join('');

      tb.innerHTML = `<tr>
        <td><span class="up3-tetap">${esc(meta.nama)}</span></td>
        <td><span class="nama-up3 mono">${esc(kode)}</span></td>
        <td><span class="pg-path"><b>PostgreSQL</b> · ${esc(aktif.skema || kode)}</span></td>
        ${selCells}
      </tr>`;
    }
    async function muatSkemaFc() {
      try {
        const r = await fetch(`data/skema_fc.json?v=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) SKEMA_FC = await r.json();
      } catch (e) {}
      renderDropdownFc();
    }
    if (isAdmin) {
      const selUp3 = document.getElementById('req-up3');
      if (selUp3) selUp3.addEventListener('change', renderDropdownFc);
    }

    // 3. Navigasi tab Dashboard <-> Ajukan/Persetujuan Audit
    const btnDash = nav.querySelector('button[data-view="dashboard"]');
    function bukaReq(aktif) {
      sec.hidden = !aktif;
      viewDash.hidden = aktif;
      if (btnDash) btnDash.setAttribute('aria-current', aktif ? 'false' : 'page');
      btnReq.setAttribute('aria-current', aktif ? 'page' : 'false');
      if (aktif) { muatSkemaFc(); muatDaftar(); }
    }
    btnReq.addEventListener('click', () => bukaReq(true));
    if (btnDash) btnDash.addEventListener('click', () => bukaReq(false));

    // 4. Kirim pengajuan baru
    async function kirimPengajuan() {
      const msg = document.getElementById('req-msg');
      const btn = document.getElementById('btn-kirim-req');
      const kode = isAdmin ? document.getElementById('req-up3').value : up3Saya;
      const meta = PIC_MAP[kode];
      if (!meta) { msg.textContent = 'Kode UP3 tidak valid.'; return; }
      const lap = [
        document.getElementById('req-jtm').checked ? 'JTM' : null,
        document.getElementById('req-jtr').checked ? 'JTR' : null,
        document.getElementById('req-appsr').checked ? 'APPSR' : null,
      ].filter(Boolean);
      if (!lap.length) { msg.textContent = 'Pilih minimal 1 layer.'; return; }
      const s = bacaSesi();
      const uid = jwtUid(s && s.access_token);
      if (!uid) { msg.textContent = 'Sesi tidak valid, silakan login ulang.'; return; }

      const fcPilihan = {};
      for (const [key] of FC_DEF) {
        const elSel = document.getElementById(`req-fc-${key}`);
        if (elSel && elSel.value) fcPilihan[key] = elSel.value;
      }

      btn.disabled = true;
      msg.textContent = 'Mengirim pengajuan ke server…';
      try {
        await sbRest('ec_audit_requests', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify({
            up3_kode: kode,
            up3_nama: meta.nama,
            lapisan: lap,
            fc_pilihan: fcPilihan,
            catatan: document.getElementById('req-catatan').value.trim(),
            pemohon_user: s.user || uname,
            pemohon_nama: s.nama || meta.nama,
            pemohon_uid: uid,
            pic_user: meta.pic,
            pic_email: meta.email,
            status: 'MENUNGGU_APPROVE',
            email_terkirim: false,
          }),
        });
        document.getElementById('req-catatan').value = '';
        msg.textContent = `✓ Pengajuan ${meta.nama} terkirim! Email persetujuan otomatis dikirim ke ${meta.picNama} (${meta.email}).`;
        await muatDaftar();
      } catch (e) {
        msg.textContent = `Gagal mengirim pengajuan: ${e.message}`;
      } finally {
        btn.disabled = false;
      }
    }
    document.getElementById('btn-kirim-req').addEventListener('click', kirimPengajuan);

    // 5. Approve / Tolak langsung di web Vercel (khusus Admin UID)
    async function putuskan(id, aksi) {
      let alasan = null;
      if (aksi === 'DITOLAK') {
        alasan = prompt('Alasan penolakan (opsional):', '') ?? null;
        if (alasan === null) return;
      }
      const s = bacaSesi();
      try {
        await sbRest(`ec_audit_requests?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: aksi,
            diputus_oleh: `${s.user || uname} (via Web)`,
            diputus_pada: new Date().toISOString(),
            alasan_tolak: aksi === 'DITOLAK' ? (alasan.trim() || 'Ditolak oleh Admin UID') : null,
          }),
        });
        await muatDaftar();
      } catch (e) {
        alert('Gagal memperbarui status: ' + e.message);
      }
    }

    // 6. Muat daftar pengajuan
    async function muatDaftar() {
      const tb = document.querySelector('#tbl-req tbody');
      try {
        const rows = await sbRest('ec_audit_requests?select=*&order=created_at.desc&limit=40');
        const pending = (rows || []).filter((r) => r.status === 'MENUNGGU_APPROVE' && (!isAdmin || r.pic_user === uname)).length;
        const badge = document.getElementById('req-badge');
        if (badge) { badge.textContent = String(pending); badge.hidden = pending === 0; }
        if (!rows || !rows.length) {
          tb.innerHTML = '<tr><td colspan="7" class="kosong">Belum ada pengajuan verifikasi.</td></tr>';
          return;
        }
        tb.innerHTML = rows.map((r) => {
          const lap = Array.isArray(r.lapisan) ? r.lapisan.map((x) => x === 'APPSR' ? 'SR & APP' : x).join(', ') : esc(r.lapisan);
          const aksiHtml = (isAdmin && r.status === 'MENUNGGU_APPROVE')
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap">
                 <button type="button" class="btn-primary btn-sm" data-aksi="APPROVED" data-id="${esc(r.id)}" style="padding:5px 10px;font-size:12px">✓ Approve</button>
                 <button type="button" class="btn-ghost btn-sm" data-aksi="DITOLAK" data-id="${esc(r.id)}" style="padding:5px 10px;font-size:12px;color:#B91C1C">✕ Tolak</button>
               </div>`
            : `<span class="note" style="margin:0">${esc(r.ringkasan_hasil || r.alasan_tolak || (r.diputus_oleh ? 'Diputus: ' + r.diputus_oleh : (r.email_terkirim ? 'Email terkirim ke PIC' : 'Menunggu kirim email…')))}</span>`;
          return `<tr>
            <td style="white-space:nowrap">${esc(fmtTgl(r.created_at))}</td>
            <td><b>${esc(r.up3_nama)}</b> <span class="note">(${esc(r.up3_kode)})</span></td>
            <td>${esc(lap)}</td>
            <td>${esc(r.catatan || '—')}</td>
            <td>${esc(r.pic_user)}</td>
            <td>${badgeStatus(r.status)}</td>
            <td>${aksiHtml}</td>
          </tr>`;
        }).join('');
        tb.querySelectorAll('button[data-aksi]').forEach((b) => {
          b.addEventListener('click', () => putuskan(b.dataset.id, b.dataset.aksi));
        });
      } catch (e) {
        tb.innerHTML = `<tr><td colspan="7" class="kosong">Gagal memuat: ${esc(e.message)}</td></tr>`;
      }
    }

    document.getElementById('btn-segarkan-req').addEventListener('click', muatDaftar);
    muatDaftar();
    setInterval(() => { if (!sec.hidden) muatDaftar(); }, 15000);
  });
})();
