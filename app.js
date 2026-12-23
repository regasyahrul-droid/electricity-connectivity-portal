/* Audit Jaringan Distribusi - dashboard, peta temuan, dan menjalankan audit.
 *
 * Data (folder data/, ditulis audit_web_core.py):
 *   meta.json, runs.json, penyulang.csv, rule.csv, kode_ditemukan.csv,
 *   referensi_kode.csv, temuan/<layer>-<up3>.geojson
 * API (hanya bila dibuka lewat server_audit.py):
 *   /api/info, /api/config, /api/cek, /api/audit, /api/status, /api/stop
 */
(() => {
  'use strict';

  // Mode statis (dashboard + peta tanpa server, mis. Cloudflare Pages): diaktifkan oleh window.EC_STATIS di index.html
  const STATIS = !!window.EC_STATIS;
  const AMBANG = 80;
  const VERSI_SERVER_MIN = 3;
  let LAYER = 'JTR';
  const LAYER_INFO = {
    JTM: { nama: 'JTM', unit: 'ruas JTM', Unit: 'Ruas', bad: 'Ruas bermasalah', kol: 'Ruas' },
    JTR: { nama: 'JTR', unit: 'ruas JTR', Unit: 'Ruas', bad: 'Ruas bermasalah', kol: 'Ruas' },
    SR: { nama: 'SR', unit: 'SR', Unit: 'SR', bad: 'SR bermasalah', kol: 'SR' },
    APP: { nama: 'APP', unit: 'APP', Unit: 'APP', bad: 'APP bermasalah', kol: 'APP' },
  };
  const URUT_LAYER = ['JTM', 'JTR', 'SR', 'APP'];
  const LI = () => LAYER_INFO[LAYER] || LAYER_INFO.JTR;
  const KAT_WARNA = { Topologi: '#B42318', Geometri: '#D97706', Atribut: '#0E7490', Elektris: '#7C3AED' };
  const KAT_URUT = ['Topologi', 'Geometri', 'Atribut', 'Elektris'];
  const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const BLN_PANJANG = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  // Minggu ke-k dalam bulan: tgl 1-7 = Minggu 1, 8-14 = Minggu 2, ... 29-akhir = Minggu 5.
  const pad2 = (n) => String(n).padStart(2, '0');
  const hariDlmBulan = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  function mingguDari(tgl) {
    const [y, m, d] = String(tgl).slice(0, 10).split('-').map(Number);
    return { y, m, k: Math.ceil(d / 7) };
  }
  const kunciMinggu = (w) => `${w.y}-${pad2(w.m)}-M${w.k}`;
  const dariKunci = (key) => { const [y, m, k] = key.match(/(\d+)-(\d+)-M(\d+)/).slice(1).map(Number); return { y, m, k }; };
  const awalMinggu = (w) => `${w.y}-${pad2(w.m)}-${pad2((w.k - 1) * 7 + 1)}`;
  const akhirMinggu = (w) => `${w.y}-${pad2(w.m)}-${pad2(Math.min(w.k * 7, hariDlmBulan(w.y, w.m)))}`;
  const labelMinggu = (w) => `Minggu ${w.k} ${BLN_PANJANG[w.m - 1]}${w.y !== new Date().getFullYear() ? ' ' + w.y : ''}`;
  const labelMingguS = (w) => `M${w.k} ${BLN[w.m - 1]}`;
  function mingguSebelum(w) {
    if (w.k > 1) return { y: w.y, m: w.m, k: w.k - 1 };
    const y = w.m === 1 ? w.y - 1 : w.y, m = w.m === 1 ? 12 : w.m - 1;
    return { y, m, k: Math.ceil(hariDlmBulan(y, m) / 7) };
  }
  function deretMinggu(tanggal) {      // semua minggu dari minggu audit pertama s.d. terakhir (berurutan, tanpa lompat)
    if (!tanggal.length) return [];
    const urut = [...tanggal].sort();
    const akhir = kunciMinggu(mingguDari(urut.at(-1)));
    const out = [];
    let w = mingguDari(urut[0]);
    for (let i = 0; i < 300; i += 1) {
      out.push(kunciMinggu(w));
      if (kunciMinggu(w) === akhir) break;
      w = w.k < Math.ceil(hariDlmBulan(w.y, w.m) / 7) ? { ...w, k: w.k + 1 } : { y: w.m === 12 ? w.y + 1 : w.y, m: w.m === 12 ? 1 : w.m + 1, k: 1 };
    }
    return out;
  }
  const MAKS_DAFTAR = 300;

  const nf1 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nf0 = new Intl.NumberFormat('id-ID');
  const pct = new Intl.NumberFormat('id-ID', { style: 'percent', maximumFractionDigits: 0 });
  const fTgl = (s) => { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${+d} ${BLN[+m - 1]} ${y}`; };
  const fTglS = (s) => { const [, m, d] = String(s).slice(0, 10).split('-'); return `${+d} ${BLN[+m - 1]}`; };
  const fDelta = (x) => (x == null || Number.isNaN(x) ? '—' : (x > 0 ? '+' : '') + nf1.format(x));
  const warnaKat = (k) => KAT_WARNA[k] || '#4A5565';
  const ruleNum = (r) => parseInt(String(r).replace(/\D/g, ''), 10) || 0;
  const hariIni = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

  const $ = (s) => document.querySelector(s);
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'style') Object.assign(n.style, v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return n;
  }

  const S = {
    meta: null, runs: [], pen: [], rule: [], adaData: false,
    tglRun: [], last: null, prev: null, runsUp3: new Map(), penBy: new Map(), ruleBy: new Map(), semuaUp3: [],
    view: 'dashboard', up3: null, sortK: 'skor', sortAsc: true, cari: '', penUp3: null,
    map: null, mapUp3: null, mapPen: '', ruleOn: null, geo: null, geoTgl: null,
    lyrRuas: null, lyrTitik: null, markers: new Map(), selId: null, cache: new Map(), fit: false,
    api: null, cfg: null, cekHasil: {}, pilih: new Set(), job: null, nLog: 0, poll: null, kotor: false,
  };

  // ======================= ambil data =======================
  async function ambil(path) {
    const r = await fetch(`${path}${path.includes('?') ? '&' : '?'}v=${Date.now()}`);
    if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status}`), { status: r.status });
    return r;
  }
  const ambilJSON = async (p) => (await ambil(p)).json();
  async function ambilTeks(p) { try { return await (await ambil(p)).text(); } catch (e) { return ''; } }

  function bacaTabel(teks) {
    teks = String(teks || '').replace(/^\uFEFF/, '');
    if (!teks.trim()) return [];
    const b1 = teks.split(/\r?\n/, 1)[0];
    const hit = (c) => b1.split(c).length - 1;
    const pemisah = hit('\t') > hit(',') && hit('\t') > hit(';') ? '\t' : hit(';') > hit(',') ? ';' : ',';
    return d3.dsvFormat(pemisah).parse(teks, (r) => {
      const o = {};
      for (const [k, v] of Object.entries(r)) o[String(k).trim().toLowerCase()] = String(v ?? '').trim();
      return o;
    });
  }

  // ---------- terjemahan kode UP3 / ULP / PENYULANG ----------
  const NAMA = new Map();
  const jenisBaku = (j) => { const u = String(j || '').trim().toUpperCase(); return u.startsWith('PENY') || u === 'FEEDER' ? 'PENYULANG' : u; };
  const nm = (jenis, kode) => (kode && NAMA.get(`${jenis}|${kode}`)) || kode || '';
  const nmUp3 = (k) => nm('UP3', k);
  const nmUlp = (k) => nm('ULP', k);
  const nmPen = (k) => nm('PENYULANG', k);
  const nmLengkap = (jenis, kode) => { const n = nm(jenis, kode); return n && n !== kode ? `${n} (${kode})` : (kode || ''); };
  const judulUp3 = (k) => { const n = nmUp3(k); return /^UP3\b/i.test(n) ? n : `UP3 ${n}`; };
  function isiNama(rows, kolom) {
    let n = 0;
    for (const r of rows) if (r.kode && r[kolom]) { NAMA.set(`${jenisBaku(r.jenis)}|${r.kode}`, r[kolom]); n += 1; }
    return n;
  }

  // ---------- info rule: penjelasan, bukan kode ----------
  const infoRule = (kode) => (S.meta?.rules || []).find((r) => (r.layer || LAYER) === LAYER && r.rule === kode)
    || { rule: kode, kategori: 'Topologi', judul: kode, deskripsi: '', field: '' };
  const judulRule = (kode) => infoRule(kode).judul || infoRule(kode).deskripsi || kode;

  // Daftar UP3 tetap (web/data/daftar_up3.csv): sumber dropdown Kode UP3.
  async function muatDaftarUp3() {
    S.daftarUp3 = bacaTabel(await ambilTeks('data/daftar_up3.csv'))
      .map((r) => ({ kode: String(r.kode || '').trim(), nama: String(r.nama || '').trim() }))
      .filter((r) => r.nama || r.kode);
  }

  async function muatData() {
    const [meta, runs, penT, ruleT, kodeGdb, referensi] = await Promise.all([
      ambilJSON('data/meta.json').catch(() => null), ambilJSON('data/runs.json').catch(() => []),
      ambilTeks('data/penyulang.csv'), ambilTeks('data/rule.csv'),
      ambilTeks('data/kode_ditemukan.csv'), ambilTeks('data/referensi_kode.csv'),
    ]);
    await muatDaftarUp3();
    NAMA.clear();
    if (S.cfg) for (const u of S.cfg.up3 || []) if (u.kode && u.nama) NAMA.set(`UP3|${u.kode}`, u.nama);
    isiNama(bacaTabel(kodeGdb), 'nama_gdb');
    isiNama(bacaTabel(referensi), 'nama');
    for (const d of S.daftarUp3) if (d.kode && d.nama) NAMA.set(`UP3|${d.kode}`, d.nama);
    S.cache.clear();
    S.geo = null;
    S.adaData = !!meta;
    if (!meta) return;
    // format v1 (khusus JTR, kolom ruas) tetap terbaca
    S.meta = { ...meta, temuan: meta.temuan || (meta.up3 || []).map((d) => ({ ...d, layer: LAYER, tanggal_run: meta.tanggal_run })) };
    S.runs = runs;
    S.penAll = bacaTabel(penT).map((r) => ({
      ...r, layer: r.layer || 'JTR',
      jml_aset: +(r.jml_aset ?? r.jml_ruas), aset_bermasalah: +(r.aset_bermasalah ?? r.ruas_bermasalah), skor: +r.skor,
    }));
    S.ruleAll = bacaTabel(ruleT).map((r) => ({ ...r, layer: r.layer || 'JTR', jml_masalah: +r.jml_masalah }));
    S.layerAda = URUT_LAYER.filter((l) => S.penAll.some((r) => r.layer === l));
    muatLinkSheets();
    if (S.layerAda.length && !S.layerAda.includes(LAYER)) LAYER = S.layerAda[0];
    pakaiLayer();
  }

  // link Google Sheets (ditulis kirim_sheets.py setelah audit; hanya link + waktu kirim terakhir)
  async function muatLinkSheets() {
    const a = $('#sheets-link');
    if (!a) return;
    try {
      const j = await ambilJSON(`data/sheets.json?t=${Date.now()}`);
      if (!j || !/^https:\/\/docs\.google\.com\//.test(j.link || '')) { a.hidden = true; return; }
      a.href = j.link;
      const t = String(j.diperbarui || '');
      $('#sheets-waktu').textContent = t ? `diperbarui ${fTgl(t.slice(0, 10))} ${t.slice(11, 16).replace(':', '.')}` : '';
      a.title = `Spreadsheet Google: Dashboard, Klasemen, dan kualitas per penyulang tiap UP3. Terupdate otomatis setiap audit selesai.${j.periode ? ' Kondisi per ' + j.periode + '.' : ''}`;
      a.hidden = false;
    } catch (e) { a.hidden = true; }
  }

  function pakaiLayer() {
    S.pen = (S.penAll || []).filter((r) => r.layer === LAYER);
    S.rule = (S.ruleAll || []).filter((r) => r.layer === LAYER);
    siapkanIndeks();
    terapkanLabel();
  }

  function terapkanLabel() {
    const li = LI();
    document.querySelectorAll('.lb-skor').forEach((n) => { n.textContent = `Skor ${li.nama}`; });
    document.querySelectorAll('.lb-bad').forEach((n) => { n.textContent = li.bad; });
    document.querySelectorAll('.lb-unit').forEach((n) => { n.textContent = li.unit; });
    document.querySelectorAll('.lb-kol').forEach((n) => { n.textContent = li.kol; });
    $('#def-note').textContent = `Skor = persentase ${li.unit} yang lolos semua pengecekan. Satu ${li.unit} bisa punya lebih dari satu masalah. Tiap UP3 memakai hasil audit terakhirnya.`
      + (LAYER !== 'JTR' ? ` Penyulang ${li.nama} diturunkan dari JTR yang menyuplai.` : '');
    for (const id of ['#seg-layer', '#seg-layer-peta']) {
      const box = $(id);
      if (!box) continue;
      const ada = S.layerAda || [];
      box.replaceChildren(...(ada.length > 1 ? URUT_LAYER.map((l) => el('button', {
        type: 'button', 'aria-pressed': String(l === LAYER), disabled: ada.includes(l) ? null : true,
        title: ada.includes(l) ? `Tampilkan hasil audit ${l}` : `Belum ada hasil audit ${l}`,
        onclick: () => gantiLayer(l),
      }, l)) : []));
    }
  }

  function gantiLayer(l) {
    if (l === LAYER) return;
    LAYER = l;
    S.up3 = S.up3 && S.runsUp3.has(S.up3) ? S.up3 : null;
    pakaiLayer();
    gambarHeader();
    gambarDashboard();
    S.geo = null;
    if (S.jar && !S.jar.ubah) { S.jar.on = new Set(DEF_JAR[LAYER] || []); jadwalJaringan(); }
    if (S.view === 'peta') muatUp3(S.mapUp3 || S.up3);
  }

  function siapkanIndeks() {
    S.penBy = d3.group(S.pen, (r) => `${r.tanggal_run}|${r.up3}`);
    S.ruleBy = d3.group(S.rule, (r) => `${r.tanggal_run}|${r.up3}`);
    S.runsUp3 = new Map();
    for (const r of S.pen) {
      const a = S.runsUp3.get(r.up3) || new Set();
      a.add(r.tanggal_run);
      S.runsUp3.set(r.up3, a);
    }
    for (const [u, set] of S.runsUp3) S.runsUp3.set(u, [...set].sort());
    S.semuaUp3 = [...S.runsUp3.keys()].sort((a, b) => nmUp3(a).localeCompare(nmUp3(b), 'id'));
    S.tglRun = [...new Set(S.pen.map((r) => r.tanggal_run))].sort();
    S.last = S.tglRun.at(-1) || null;
    S.prev = S.tglRun.length > 1 ? S.tglRun.at(-2) : null;
    if (S.up3 && !S.runsUp3.has(S.up3)) S.up3 = null;
  }

  // ======================= agregasi (as-of per UP3) =======================
  // Tiap UP3 diaudit di tanggalnya sendiri. Kondisi UID pada tanggal T = hasil
  // audit terakhir tiap UP3 yang tanggalnya <= T.
  function tglAsof(up3, tgl) {
    let r = null;
    for (const d of S.runsUp3.get(up3) || []) if (d <= tgl) r = d;
    return r;
  }
  const daftarUp3 = () => S.semuaUp3;
  function dariRun(peta, tgl, up3) {
    return (up3 ? [up3] : S.semuaUp3).flatMap((u) => { const d = tglAsof(u, tgl); return d ? peta.get(`${d}|${u}`) || [] : []; });
  }
  const penRun = (tgl, up3) => dariRun(S.penBy, tgl, up3);
  const ruleRun = (tgl, up3) => dariRun(S.ruleBy, tgl, up3);
  const terakhirUp3 = (u) => (S.runsUp3.get(u) || []).at(-1);
  const sebelumUp3 = (u) => (S.runsUp3.get(u) || []).at(-2);
  const agregat = (rows) => {
    const n = d3.sum(rows, (r) => r.jml_aset), bad = d3.sum(rows, (r) => r.aset_bermasalah);
    return { n, bad, skor: n ? Math.round(1000 * (1 - bad / n)) / 10 : null };
  };

  // ======================= tooltip =======================
  const tip = $('#tip');
  function tampilTip(ev, judul, baris) {
    tip.replaceChildren(el('div', { class: 't' }, judul), ...baris.map((b) => el('div', {}, b)));
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.min(ev.clientX + 14, innerWidth - w - 8) + 'px';
    tip.style.top = Math.min(ev.clientY + 14, innerHeight - h - 8) + 'px';
  }
  const sembunyiTip = () => { tip.hidden = true; };

  // ======================= header =======================
  function gambarHeader() {
    if (!S.adaData || !S.last) { $('#run-info').textContent = 'Belum ada hasil audit'; return; }
    $('#run-info').textContent = `Audit terbaru ${fTgl(S.last)} · ${nf0.format(S.semuaUp3.length)} UP3 · ${nf0.format(S.tglRun.length)} tanggal audit tersimpan`;
  }

  // ======================= dashboard =======================
  // ======================= ringkasan per UP3 (TM / TR / Overall) =======================
  const nf2 = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function ringkasLayer(layer, up3, w, mingguan = false) {
    const tgl = [...new Set((S.penAll || []).filter((r) => r.layer === layer && r.up3 === up3).map((r) => r.tanggal_run))].sort();
    const asof = (batas) => { let r = null; for (const t of tgl) if (t <= batas) r = t; return r; };
    const ambilRun = (t) => {
      if (!t) return null;
      const rows = S.penAll.filter((r) => r.layer === layer && r.up3 === up3 && r.tanggal_run === t);
      const km = rows.some((r) => r.panjang_km !== '' && r.panjang_km != null) ? d3.sum(rows, (r) => +r.panjang_km || 0) : null;
      return { t, n: d3.sum(rows, (r) => r.jml_aset), bad: d3.sum(rows, (r) => r.aset_bermasalah), km };
    };
    if (!w) return { now: ambilRun(tgl.at(-1)), prev: ambilRun(tgl.at(-2)) };
    if (mingguan) {
      // progres per minggu: hanya audit yang dijalankan di minggu terpilih; tren dibanding kondisi sebelum minggu itu
      const t1m = asof(akhirMinggu(w));
      const jalan = t1m && t1m >= awalMinggu(w) ? t1m : null;
      return { now: ambilRun(jalan), prev: jalan ? ambilRun(asof(akhirMinggu(mingguSebelum(w)))) : null, baru: !!jalan };
    }
    const t1 = asof(akhirMinggu(w)), t0 = asof(akhirMinggu(mingguSebelum(w)));
    return { now: ambilRun(t1), prev: ambilRun(t0), baru: !!t1 && t1 >= awalMinggu(w) };
  }
  const persen = (x) => (x && x.n ? 100 * (1 - x.bad / x.n) : null);
  const gabung = (...xs) => {
    const ada = xs.filter(Boolean);
    if (!ada.length) return null;
    return { n: d3.sum(ada, (x) => x.n), bad: d3.sum(ada, (x) => x.bad) };
  };

  function daftarMingguAudit() {
    const tgl = [...new Set((S.penAll || []).map((r) => r.tanggal_run))];
    // progres per minggu: minggu berjalan selalu ada walau belum ada audit (mulai dari kosong)
    if (rkModeAktif() === 'mingguan' && tgl.length) tgl.push(hariIni());
    return deretMinggu(tgl);
  }
  function mingguAktif() {
    const ada = daftarMingguAudit();
    if (!S.rkMinggu || !ada.includes(S.rkMinggu)) S.rkMinggu = ada.at(-1) || null;
    return S.rkMinggu ? dariKunci(S.rkMinggu) : null;
  }

  function rkModeAktif() {
    if (!S.rkMode) { try { S.rkMode = localStorage.getItem('rkMode') || 'kumulatif'; } catch (e) { S.rkMode = 'kumulatif'; } }
    return S.rkMode === 'mingguan' ? 'mingguan' : 'kumulatif';
  }
  function dataRingkasan(mode = rkModeAktif(), wPaksa = null) {
    const w = wPaksa || mingguAktif();
    const mg = mode === 'mingguan' && !!w;
    const kodeData = [...new Set((S.penAll || []).map((r) => r.up3))];
    const daftar = [...(S.daftarUp3 || []).filter((d) => d.kode)];
    for (const k of kodeData) if (!daftar.some((d) => d.kode === k)) daftar.push({ kode: k, nama: nmUp3(k) });
    daftar.sort((a, b) => a.kode.localeCompare(b.kode, 'id', { numeric: true }));
    const baris = daftar.map((d) => {
      const jtm = ringkasLayer('JTM', d.kode, w, mg), jtr = ringkasLayer('JTR', d.kode, w, mg);
      const sr = ringkasLayer('SR', d.kode, w, mg), app = ringkasLayer('APP', d.kode, w, mg);
      const srapp = gabung(sr.now, app.now);
      const srappPrev = (sr.prev || app.prev) ? gabung(sr.prev || sr.now, app.prev || app.now) : null;
      const selisih = (a, b) => (a && b ? { d: persen(a) - persen(b), bad: a.bad - b.bad, dari: b.bad, ke: a.bad } : null);
      const r = {
        kode: d.kode, nama: d.nama || nmUp3(d.kode),
        jtm_km: jtm.now?.km ?? null, jtm: persen(jtm.now), jtm_t: selisih(jtm.now, jtm.prev),
        jtr_km: jtr.now?.km ?? null, jtr: persen(jtr.now), jtr_t: selisih(jtr.now, jtr.prev),
        app_n: app.now?.n ?? null, sr_km: sr.now?.km ?? null,
        srapp: persen(srapp), srapp_t: selisih(srapp, srappPrev),
        baru: [jtm.baru, jtr.baru, sr.baru, app.baru].some(Boolean),
        _jtm: jtm.now, _jtr: jtr.now, _srapp: srapp, _jtmP: jtm.prev, _jtrP: jtr.prev, _srappP: srappPrev,
        tgl: [jtm.now?.t, jtr.now?.t, sr.now?.t, app.now?.t].filter(Boolean).sort().at(-1) || null,
      };
      const isi = [r.jtm, r.jtr, r.srapp].filter((v) => v != null);
      r.overall = isi.length ? d3.mean(isi) : null;
      return r;
    });
    const tot = {
      kode: 'TOTAL', nama: 'UID Jawa Tengah',
      jtm_km: d3.sum(baris, (r) => r.jtm_km || 0) || null, jtr_km: d3.sum(baris, (r) => r.jtr_km || 0) || null,
      sr_km: d3.sum(baris, (r) => r.sr_km || 0) || null, app_n: d3.sum(baris, (r) => r.app_n || 0) || null,
      jtm: persen(gabung(...baris.map((r) => r._jtm))), jtr: persen(gabung(...baris.map((r) => r._jtr))),
      srapp: persen(gabung(...baris.map((r) => r._srapp))),
    };
    const totT = (now, prev) => {
      const a = gabung(...baris.map(now)), b = gabung(...baris.map(prev));
      return a && b ? { d: persen(a) - persen(b), bad: a.bad - b.bad, dari: b.bad, ke: a.bad } : null;
    };
    tot.jtm_t = totT((r) => r._jtm, (r) => r._jtmP || r._jtm);
    tot.jtr_t = totT((r) => r._jtr, (r) => r._jtrP || r._jtr);
    tot.srapp_t = totT((r) => r._srapp, (r) => r._srappP || r._srapp);
    const isi = [tot.jtm, tot.jtr, tot.srapp].filter((v) => v != null);
    tot.overall = isi.length ? d3.mean(isi) : null;
    for (const r of [...baris, tot]) {
      const p = [r.jtm_t, r.jtr_t, r.srapp_t];
      const lama = [r.jtm, r.jtr, r.srapp].map((v, i) => (v == null ? null : p[i] ? v - p[i].d : v)).filter((v) => v != null);
      r.overall_d = r.overall != null && lama.length && p.some(Boolean) ? r.overall - d3.mean(lama) : null;
    }
    return { baris, tot, w, mode: mg ? 'mingguan' : 'kumulatif' };
  }

  const pita = (v) => (v == null ? '' : v < 35 ? 'b1' : v < 50 ? 'b2' : v < 80 ? 'b3' : 'b4');
  function selPersen(v, belumMg = false) {
    if (v == null && belumMg) return el('td', { class: 'r p na', title: 'Belum dijalankan di minggu ini' }, el('span', { class: 'pil-belum kecil' }, 'belum'));
    return el('td', { class: `r p ${pita(v)}${v == null ? ' na' : ''}` }, v == null ? '—' : el('span', { class: 'pil' }, `${nf2.format(v)}%`));
  }
  function selTren(t) {
    if (!t || t.d == null || Number.isNaN(t.d)) return el('td', { class: 'r na', title: 'Belum ada data minggu sebelumnya' }, '—');
    const d = t.d;
    const kls = d > 0.005 ? 'tr-up' : d < -0.005 ? 'tr-dn' : 'tr-eq';
    const ikon = d > 0.005 ? '▲' : d < -0.005 ? '▼' : '→';
    const sel = t.bad == null ? '' : t.bad < 0 ? `${nf0.format(-t.bad)} beres` : t.bad > 0 ? `+${nf0.format(t.bad)} masalah` : 'tetap';
    return el('td', {
      class: `r p ${kls}`,
      title: t.bad == null ? '' : `Aset bermasalah ${nf0.format(t.dari)} → ${nf0.format(t.ke)} (${t.bad <= 0 ? 'berkurang' : 'bertambah'} ${nf0.format(Math.abs(t.bad))})`,
    }, el('div', {}, `${ikon} ${nf2.format(Math.abs(d))}%`), el('div', { class: 'sub-tren' }, sel));
  }
  const selAngka = (v, f) => el('td', { class: `r p${v == null ? ' na' : ''}` }, v == null ? '—' : f(v));

  function gambarRingkasan() {
    const mode = rkModeAktif();
    const { baris, tot } = dataRingkasan(mode);
    const mg = mode === 'mingguan';
    document.querySelectorAll('.rk-mode button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === mode)));
    const adaJtm = baris.some((r) => r.jtm != null);
    // kartu ringkas di atas selalu kondisi terakhir (kumulatif), apa pun tampilan tabelnya
    const kum = mg ? dataRingkasan('kumulatif') : { baris, tot };
    {
      const { baris, tot } = kum;
      const sudah = baris.filter((r) => r.jtm != null || r.jtr != null || r.srapp != null);
      const grp = ['_jtm', '_jtr', '_srapp'].map((k) => gabung(...baris.map((r) => r[k]))).filter(Boolean);
      const nBad = d3.sum(grp, (x) => x.bad), nAll = d3.sum(grp, (x) => x.n);
      $('#hk-overall').textContent = tot.overall == null ? '—' : `${nf1.format(tot.overall)}%`;
      $('#hk-overall-s').textContent = tot.overall_d == null ? 'rata-rata JTM · JTR · SR-APP'
        : `${tot.overall_d >= 0 ? '▲' : '▼'} ${nf2.format(Math.abs(tot.overall_d))}% dari minggu lalu`;
      $('#hk-overall-s').className = `hk-s ${tot.overall_d == null ? '' : tot.overall_d >= 0 ? 'naik' : 'turun'}`;
      $('#hk-up3').textContent = `${sudah.length}/${baris.length}`;
      $('#hk-up3-s').textContent = `${baris.length - sudah.length} UP3 belum diaudit`;
      $('#hk-bad').textContent = nf0.format(nBad || 0);
      $('#hk-bad-s').textContent = nAll ? `dari ${nf0.format(nAll)} aset diperiksa` : 'belum ada audit';
    }
    $('#rk-note').textContent = (mg
      ? 'Progres per minggu: hanya audit yang dijalankan di minggu terpilih. UP3/layer yang belum dijalankan minggu ini kosong dan tidak ikut TOTAL. Tren dibanding kondisi sebelum minggu ini. Kartu di atas tetap kondisi terakhir. '
      : 'Persentase aset yang lolos semua pengecekan, kondisi per akhir minggu terpilih (audit terakhir tiap UP3 s.d. minggu itu). ')
      + 'Overall = rata-rata JTM %, JTR %, dan SR-APP % yang sudah diaudit. Baris TOTAL = kondisi riil UID: JTM/JTR/SR-APP dihitung dari total aset & aset bermasalah se-UID (bukan rata-rata persentase UP3), lalu Overall TOTAL = rata-rata ketiganya.'
      + (adaJtm || mg ? '' : ' Audit JTM belum tersedia, jadi Overall sementara dari JTR & SR-APP.');
    const belum = (r) => r.jtm == null && r.jtr == null && r.srapp == null;
    {
      const pr = $('#rk-progres');
      if (mg) {
        const nUp3 = baris.filter((r) => !belum(r)).length;
        const nL = (k) => baris.filter((r) => r[k] != null).length;
        const nSr = baris.filter((r) => r.sr_km != null).length, nApp = baris.filter((r) => r.app_n != null).length;
        pr.replaceChildren(`Sudah dijalankan minggu ini: ${nUp3} dari ${baris.length} UP3`,
          ...[['JTM', nL('jtm')], ['JTR', nL('jtr')], ['SR', nSr], ['APP', nApp]].map(([k, n]) => el('span', {}, `${k} ${n}`)));
        pr.hidden = false;
      } else pr.hidden = true;
    }
    $('#rk-tabel tbody').replaceChildren(...baris.map((r) => (belum(r) ? el('tr', { class: 'belum', title: mg ? 'Belum ada audit yang dijalankan untuk UP3 ini di minggu terpilih' : 'Belum ada audit untuk UP3 ini' },
      el('td', { class: 'mono' }, r.kode), el('td', {}, r.nama),
      el('td', { colspan: 13, class: 'belum-sel' }, el('span', { class: 'pil-belum' }, mg ? 'Belum dijalankan minggu ini' : 'Belum diaudit'))) : el('tr', {
      'aria-selected': String(S.up3 === r.kode),
      class: r.tgl && !r.baru && !mg ? 'lama' : null,
      title: r.tgl ? `Audit terakhir ${fTgl(r.tgl)}${r.baru ? '' : ' (tidak diaudit ulang minggu ini)'}. Klik untuk detail UP3.` : 'Belum diaudit',
      onclick: () => { if (r.jtr != null || r.srapp != null) { setUp3(S.up3 === r.kode ? null : r.kode); } },
    },
    el('td', { class: 'mono' }, r.kode), el('td', {}, r.nama),
    selAngka(r.jtm_km, nf2.format), selPersen(r.jtm, mg), selTren(r.jtm_t),
    selAngka(r.jtr_km, nf2.format), selPersen(r.jtr, mg), selTren(r.jtr_t),
    selAngka(r.app_n, nf0.format), selAngka(r.sr_km, nf2.format), selPersen(r.srapp, mg), selTren(r.srapp_t),
    selPersen(r.overall), selTren(r.overall_d == null ? null : { d: r.overall_d })))));
    $('#rk-tabel tfoot').replaceChildren(el('tr', {},
      el('td', {}, 'TOTAL'), el('td', {}, tot.nama),
      selAngka(tot.jtm_km, nf2.format), selPersen(tot.jtm), selTren(tot.jtm_t),
      selAngka(tot.jtr_km, nf2.format), selPersen(tot.jtr), selTren(tot.jtr_t),
      selAngka(tot.app_n, nf0.format), selAngka(tot.sr_km, nf2.format), selPersen(tot.srapp), selTren(tot.srapp_t),
      selPersen(tot.overall), selTren(tot.overall_d == null ? null : { d: tot.overall_d })));
    // pilihan minggu
    const sel = $('#rk-minggu');
    const daftarMg = daftarMingguAudit();
    sel.replaceChildren(...daftarMg.slice().reverse().map((k) => {
      const w = dariKunci(k);
      return el('option', { value: k }, `${labelMinggu(w)} (${+awalMinggu(w).slice(8)}–${+akhirMinggu(w).slice(8)} ${BLN[w.m - 1]})`);
    }));
    sel.value = S.rkMinggu || '';
    const w = dariKunci(S.rkMinggu || daftarMg.at(-1));
    $('#rk-banding').textContent = daftarMg.length ? `Tren dibanding ${labelMinggu(mingguSebelum(w))}` : '';
    S.rkData = { baris, tot, mode };
    try { gambarKlasemen(); } catch (e) { console.warn('klasemen', e); }
  }

  // ======================= klasemen overall UP3 (Zona Akselerasi: 3 terbawah) =======================
  const KL_ZONA = 3;
  const FINIS_BATAS = 99.995; // tampil 100,00% di ketiga layer (JTM, JTR, SR-APP)

  function waktuFinis100(kode, batasTgl) {
    const buatMap = new Map();
    for (const r of (S.runs || [])) {
      if (String(r.up3) !== String(kode)) continue;
      const ly = r.layer || LAYER;
      const k = `${r.tanggal_run}|${ly}`;
      const rawJam = String(r.dibuat || '');
      const ts = rawJam.includes('T') ? rawJam : `${r.tanggal_run}T${rawJam || '23:59:59'}`;
      if (!buatMap.has(k) || ts < buatMap.get(k)) buatMap.set(k, ts);
    }
    const perEv = new Map();
    for (const p of (S.penAll || [])) {
      if (String(p.up3) !== String(kode)) continue;
      if (batasTgl && p.tanggal_run > batasTgl) continue;
      const k = `${p.tanggal_run}|${p.layer}`;
      let e = perEv.get(k);
      if (!e) {
        e = { t: p.tanggal_run, layer: p.layer, ts: buatMap.get(k) || `${p.tanggal_run}T23:59:59`, n: 0, bad: 0 };
        perEv.set(k, e);
      }
      e.n += p.jml_aset;
      e.bad += p.aset_bermasalah;
    }
    const urutan = [...perEv.values()].sort((a, b) => a.ts.localeCompare(b.ts));
    const st = { JTM: null, JTR: null, SR: null, APP: null };
    let finis = null;
    for (const ev of urutan) {
      if (!(ev.layer in st)) continue;
      st[ev.layer] = { n: ev.n, bad: ev.bad };
      const jtm = persen(st.JTM), jtr = persen(st.JTR), srapp = persen(gabung(st.SR, st.APP));
      const penuh = jtm != null && jtr != null && srapp != null
        && jtm >= FINIS_BATAS && jtr >= FINIS_BATAS && srapp >= FINIS_BATAS;
      if (penuh && !finis) finis = ev.ts;
      else if (!penuh) finis = null;
    }
    return finis;
  }

  function dataKlasemen(w) {
    const urut = (baris, wU) => {
      const bTgl = wU ? akhirMinggu(wU) : null;
      return baris.filter((r) => r.overall != null).map((r) => {
        const penuh = r.jtm != null && r.jtr != null && r.srapp != null
          && r.jtm >= FINIS_BATAS && r.jtr >= FINIS_BATAS && r.srapp >= FINIS_BATAS;
        return { ...r, finis100: penuh ? waktuFinis100(r.kode, bTgl) : null };
      }).sort((a, b) => {
        if (a.finis100 && b.finis100) {
          return a.finis100.localeCompare(b.finis100) || b.overall - a.overall || a.kode.localeCompare(b.kode, 'id', { numeric: true });
        }
        if (a.finis100) return -1;
        if (b.finis100) return 1;
        return b.overall - a.overall || a.kode.localeCompare(b.kode, 'id', { numeric: true });
      });
    };
    const kini = dataRingkasan('kumulatif', w);
    const peringkat = urut(kini.baris, w);
    let posLalu = null;
    if (w) {
      try {
        const wPrev = mingguSebelum(w);
        const lalu = urut(dataRingkasan('kumulatif', wPrev).baris, wPrev);
        if (lalu.length) posLalu = new Map(lalu.map((r, i) => [r.kode, i + 1]));
      } catch (e) { posLalu = null; }
    }
    const belum = kini.baris.filter((r) => r.overall == null);
    const n = peringkat.length;
    const rows = peringkat.map((r, i) => {
      const pos = i + 1;
      const layer = [['JTM', r.jtm], ['JTR', r.jtr], ['SR-APP', r.srapp]];
      const kurang = layer.filter(([, v]) => v == null).map(([k]) => k);
      const lalu = posLalu ? posLalu.get(r.kode) : null;
      return { ...r, pos, zona: n > KL_ZONA && pos > n - KL_ZONA, nLayer: 3 - kurang.length, kurang,
        gerak: lalu == null ? null : lalu - pos };
    });
    return { rows, belum, tot: kini.tot, adaLalu: !!posLalu };
  }

  function gambarKlasemen() {
    const tb = $('#kl-tabel tbody');
    if (!tb) return;
    const w = mingguAktif();
    const { rows, belum } = dataKlasemen(w);
    S.klData = { rows, belum, w };
    const opt = $('#rk-minggu')?.selectedOptions?.[0];
    const zona = rows.filter((r) => r.zona);
    const tdk = rows.filter((r) => r.nLayer < 3).length;
    $('#kl-note').textContent = `Kondisi per ${opt ? opt.textContent : fTgl(hariIni())} (audit terakhir tiap UP3 s.d. minggu itu, mengikuti pilihan Periode di atas). `
      + 'Peringkat dari Overall = rata-rata JTM %, JTR %, dan SR-APP %; makin tinggi makin baik. '
      + (rows.length > KL_ZONA ? `${KL_ZONA} UP3 terbawah masuk Zona Akselerasi.` : `Zona Akselerasi (${KL_ZONA} terbawah) muncul setelah lebih dari ${KL_ZONA} UP3 diaudit.`);
    const pr = $('#kl-peringatan');
    const pesan = [];
    if (tdk) pesan.push(`${tdk} UP3 belum lengkap 3 layer, jadi Overall-nya hanya dari layer yang sudah diaudit dan belum sepenuhnya sebanding.`);
    if (belum.length) pesan.push(`${belum.length} UP3 belum diaudit sama sekali dan belum masuk klasemen.`);
    pr.textContent = pesan.join(' '); pr.hidden = !pesan.length;
    const gerak = (g) => {
      if (g == null) return el('td', { class: 'r na kl-gerak', title: 'Belum ada peringkat minggu sebelumnya' }, '—');
      if (g === 0) return el('td', { class: 'r kl-gerak tr-eq', title: 'Peringkat sama dengan minggu sebelumnya' }, '=');
      return el('td', { class: `r kl-gerak ${g > 0 ? 'tr-up' : 'tr-dn'}`, title: `${g > 0 ? 'Naik' : 'Turun'} ${Math.abs(g)} peringkat dari minggu sebelumnya` },
        `${g > 0 ? '▲' : '▼'} ${Math.abs(g)}`);
    };
    const barOverall = (v) => el('td', { class: 'kl-ov' }, el('div', { class: 'kl-bar' },
      el('span', { class: 'trk' }, el('span', { class: 'fl', style: { width: `${Math.max(0, Math.min(100, v))}%`, background: RK_WARNA[pita(v)].bar } })),
      el('span', { class: `pil-ov ${pita(v)}` }, `${nf2.format(v)}%`)));
    const status = (r) => {
      const isi = [];
      if (r.finis100) {
        const tglF = String(r.finis100).slice(0, 10);
        const jamF = String(r.finis100).slice(11, 16);
        isi.push(el('span', {
          class: 'kl-tag',
          style: { background: '#DCFCE7', color: '#166534', borderColor: '#BBF7D0' },
          title: `Mencapai 100% di semua layer pada ${fTgl(tglF)}${jamF ? ` pukul ${jamF}` : ''}`,
        }, `Selesai 100% · ${fTgl(tglF).replace(/ \d{4}$/, '')}${jamF ? ` ${jamF}` : ''}`));
      }
      if (r.zona) isi.push(el('span', { class: 'kl-tag' }, 'Zona Akselerasi'));
      if (r.nLayer < 3) isi.push(el('span', { class: 'kl-tag warn', title: `Belum diaudit: ${r.kurang.join(', ')}` }, `${r.nLayer}/3 layer`));
      return el('td', {}, ...isi);
    };
    const first = zona.length ? zona[0].kode : null;
    tb.replaceChildren(...rows.map((r) => el('tr', {
      class: [r.zona ? 'zona' : '', r.kode === first ? 'zona-awal' : ''].filter(Boolean).join(' ') || null,
      'aria-selected': String(S.up3 === r.kode),
      title: `${r.nama}${r.tgl ? ` · audit terakhir ${fTgl(r.tgl)}` : ''}. Klik untuk detail UP3.`,
      onclick: () => { if (r.jtr != null || r.srapp != null) setUp3(S.up3 === r.kode ? null : r.kode); },
    },
    el('td', { class: 'r kl-pos' }, String(r.pos)), gerak(r.gerak),
    el('td', {}, el('div', { class: 'kl-nama' }, r.nama), el('div', { class: 'kl-kode mono' }, r.kode)),
    barOverall(r.overall), selPersen(r.jtm), selPersen(r.jtr), selPersen(r.srapp),
    selTren(r.overall_d == null ? null : { d: r.overall_d }), status(r))),
    ...belum.map((r) => el('tr', { class: 'belum' }, el('td', { class: 'r' }, '—'), el('td', {}),
      el('td', {}, el('div', { class: 'kl-nama' }, r.nama), el('div', { class: 'kl-kode mono' }, r.kode)),
      el('td', { colspan: 6, class: 'belum-sel' }, el('span', { class: 'pil-belum' }, 'Belum diaudit · belum masuk klasemen')))));
    if (!rows.length && !belum.length) tb.replaceChildren(el('tr', {}, el('td', { colspan: 9, class: 'kosong' }, 'Belum ada hasil audit.')));
    const z = $('#kl-zona');
    if (zona.length) {
      z.replaceChildren(el('b', {}, 'Zona Akselerasi: '), zona.map((r) => `${r.nama} (${nf2.format(r.overall)}%)`).join(' · '));
      z.hidden = false;
    } else z.hidden = true;
  }

  function klInfo() {
    if (!S.klData) gambarKlasemen();
    const { rows, belum } = S.klData;
    const opt = $('#rk-minggu')?.selectedOptions?.[0];
    let tag = hariIni();
    try { if (S.rkMinggu) { const w = dariKunci(S.rkMinggu); tag = `${labelMinggu(w)}${labelMinggu(w).match(/\d{4}$/) ? '' : ' ' + w.y}`; } } catch (e) { /* pakai tanggal */ }
    const catatan = [];
    const tdk = rows.filter((r) => r.nLayer < 3);
    if (tdk.length) catatan.push(`UP3 bertanda "2/3 layer" atau "1/3 layer" belum diaudit lengkap; Overall-nya hanya dari layer yang sudah diaudit.`);
    if (belum.length) catatan.push(`${belum.map((r) => r.nama).join(', ')} belum diaudit dan belum masuk klasemen.`);
    return { rows, belum, periode: opt ? opt.textContent : fTgl(hariIni()), catatan,
      nama: (ext) => `Klasemen_Overall_UP3_UID_Jateng_${tag.replace(/[^\w-]+/g, '_')}.${ext}` };
  }

  // Judul kolom tabel gambar unduhan: pita biru tua, teks putih tebal & besar, semua rata tengah.
  function judulKolom(g, K, xs, X0, y, HK, F, kotak) {
    const x1 = X0, x2 = xs.at(-1), t = HK - 8;
    kotak(x1, y + 2, x2 - x1, t, 12); g.fillStyle = '#0B3954'; g.fill();
    g.fillStyle = '#E0A800'; g.fillRect(x1 + 12, y + 2 + t - 3, x2 - x1 - 24, 3);
    K.forEach(([teksK], i) => {
      if (!teksK) return;
      g.save(); g.font = `800 19px ${F}`; g.fillStyle = '#FFFFFF'; g.textAlign = 'center';
      if ('letterSpacing' in g) g.letterSpacing = '0.5px';
      let tx = teksK; const mx = xs[i + 1] - xs[i] - 10;
      while (tx.length > 3 && g.measureText(tx).width > mx) tx = tx.slice(0, -2) + '…';
      g.fillText(tx, (xs[i] + xs[i + 1]) / 2, y + 2 + t / 2 + 1); g.restore();
    });
  }

  async function unduhKlasemenPng() {
    const { rows, belum, periode, catatan, nama } = klInfo();
    const F = "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif";
    try { await Promise.all(['400', '500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 20px 'Plus Jakarta Sans'`))); } catch (e) { /* font cadangan */ }
    let logo = null; try { logo = await muatGambar('img/logo_pln.png'); } catch (e) { /* tanpa logo */ }
    const zona = rows.filter((r) => r.zona);
    const K = [['#', 70, 'c'], ['Gerak', 90, 'c'], ['UP3', 270, 'l'], ['Overall', 400, 'l'], ['JTM %', 165, 'c'], ['JTR %', 165, 'c'],
      ['SR-APP %', 165, 'c'], ['Tren', 135, 'c'], ['Status', 230, 'l']];
    const W = 1920, PAD = 56, KP = 26, X0 = PAD + KP;
    const tbW = K.reduce((a, k) => a + k[1], 0);
    const RH = 70, HK = 62, kepala = 150, PITA = zona.length ? 34 : 0, ZB = zona.length ? 86 : 0;
    const tinggiTabel = HK + RH * (rows.length + belum.length) + PITA + 20;
    const H = 44 + (kepala - 40) + ZB + tinggiTabel + 10 + 30 + 30 * Math.max(1, catatan.length) + 64;
    const skala = 2;
    const cv = document.createElement('canvas'); cv.width = W * skala; cv.height = Math.round(H * skala);
    const g = cv.getContext('2d'); g.scale(skala, skala); g.textBaseline = 'middle';
    const kotak = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    const teks = (t, x, y, f, warna, rata = 'left') => { g.font = f; g.fillStyle = warna; g.textAlign = rata; g.fillText(t, x, y); };
    g.fillStyle = '#EEF3F8'; g.fillRect(0, 0, W, H);
    let y = 44, xT = PAD;
    if (logo) { const lh = 84, lw = logo.width * lh / logo.height; g.drawImage(logo, PAD, y, lw, lh); xT = PAD + lw + 26; }
    teks('Klasemen Overall Kualitas Data GIS per UP3', xT, y + 26, `800 38px ${F}`, '#0B3954');
    teks('Electricity Connectivity · PLN UID Jawa Tengah · peringkat dari rata-rata JTM %, JTR %, dan SR-APP %', xT, y + 66, `500 19px ${F}`, '#4D6178');
    teks('Kondisi per', W - PAD, y + 14, `500 17px ${F}`, '#4D6178', 'right');
    teks(periode, W - PAD, y + 44, `700 25px ${F}`, '#0B3954', 'right');
    y += kepala - 40;
    if (zona.length) {
      const zh = 62;
      kotak(PAD, y, W - 2 * PAD, zh, 16); g.fillStyle = '#FFF6ED'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#FDCB9E'; g.stroke();
      teks(`ZONA AKSELERASI · ${zona.length} UP3 terbawah`, PAD + 24, y + zh / 2, `800 18px ${F}`, '#B54708');
      g.font = `800 18px ${F}`; let zx = PAD + 24 + g.measureText(`ZONA AKSELERASI · ${zona.length} UP3 terbawah`).width + 24;
      for (const r of zona) {
        const t = `${r.pos}. ${r.nama}  ${nf2.format(r.overall)}%`; g.font = `700 17px ${F}`; const tw = g.measureText(t).width + 32;
        kotak(zx, y + (zh - 38) / 2, tw, 38, 19); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#FDCB9E'; g.stroke();
        teks(t, zx + 16, y + zh / 2 + 1, `700 17px ${F}`, '#93370D'); zx += tw + 12;
      }
      y += ZB;
    }
    const kx = PAD, kw = W - 2 * PAD, ky = y, kh = tinggiTabel + 10;
    g.save(); g.shadowColor = 'rgba(11,57,84,.10)'; g.shadowBlur = 30; g.shadowOffsetY = 10; kotak(kx, ky, kw, kh, 22); g.fillStyle = '#fff'; g.fill(); g.restore();
    const sk = (kw - 2 * KP) / tbW;
    const xs = []; { let x = X0; for (const k of K) { xs.push(x); x += k[1] * sk; } xs.push(x); }
    const lebar = (i) => K[i][1] * sk;
    y = ky + 14;
    judulKolom(g, K, xs, X0, y, HK, F, kotak);
    y += HK;
    const pil = (v, i, yb, besar) => {
      const cx = (xs[i] + xs[i + 1]) / 2;
      if (v == null) { teks('—', cx, yb + RH / 2, `500 19px ${F}`, '#A6B2C0', 'center'); return; }
      const c = RK_WARNA[pita(v)], ph = 38, pw = Math.min(lebar(i) - 24, 128);
      kotak(cx - pw / 2, yb + (RH - ph) / 2, pw, ph, ph / 2); g.fillStyle = c.bg; g.fill(); g.lineWidth = 1.5; g.strokeStyle = c.bd; g.stroke();
      teks(`${nf2.format(v)}%`, cx, yb + RH / 2 + 1, `${besar ? 800 : 700} 18.5px ${F}`, c.fg, 'center');
    };
    const tag = (t, x, yb, bg, bd, fg) => {
      g.font = `700 14px ${F}`; const tw = g.measureText(t).width + 22;
      kotak(x, yb + (RH - 28) / 2, tw, 28, 14); g.fillStyle = bg; g.fill(); g.lineWidth = 1.2; g.strokeStyle = bd; g.stroke();
      teks(t, x + 11, yb + RH / 2 + 1, `700 14px ${F}`, fg); return tw + 8;
    };
    const nm = (t, i, f) => { g.font = f; while (t.length > 4 && g.measureText(t).width > lebar(i) - 24) t = t.slice(0, -2) + '…'; return t; };
    rows.forEach((r) => {
      if (r.zona && r === zona[0]) {
        g.save(); g.setLineDash([8, 6]); g.strokeStyle = '#F79009'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(X0, y + PITA / 2); g.lineTo(xs.at(-1), y + PITA / 2); g.stroke(); g.restore();
        g.font = `800 14px ${F}`; const lt = 'ZONA AKSELERASI', lw = g.measureText(lt).width + 28;
        kotak((X0 + xs.at(-1)) / 2 - lw / 2, y + PITA / 2 - 13, lw, 26, 13); g.fillStyle = '#F79009'; g.fill();
        teks(lt, (X0 + xs.at(-1)) / 2, y + PITA / 2 + 1, `800 14px ${F}`, '#fff', 'center');
        y += PITA;
      }
      const yb = y;
      if (r.zona) { g.fillStyle = '#FFF8F1'; g.fillRect(X0, yb, xs.at(-1) - X0, RH); }
      const atas = r.pos <= 3;
      if (atas) {
        const warna = ['#D4A017', '#9AA5B1', '#B87333'][r.pos - 1];
        g.beginPath(); g.arc((xs[0] + xs[1]) / 2, yb + RH / 2, 19, 0, Math.PI * 2); g.fillStyle = warna; g.fill();
        teks(String(r.pos), (xs[0] + xs[1]) / 2, yb + RH / 2 + 1, `800 19px ${F}`, '#fff', 'center');
      } else teks(String(r.pos), (xs[0] + xs[1]) / 2, yb + RH / 2, `800 22px ${F}`, r.zona ? '#B54708' : '#0B3954', 'center');
      const gk = r.gerak;
      teks(gk == null ? '—' : gk === 0 ? '=' : `${gk > 0 ? '▲' : '▼'} ${Math.abs(gk)}`, (xs[1] + xs[2]) / 2, yb + RH / 2, `700 17px ${F}`,
        gk == null ? '#A6B2C0' : gk > 0 ? '#1E8E4E' : gk < 0 ? '#C0362C' : '#6A7C90', 'center');
      teks(nm(r.nama, 2, `700 19px ${F}`), xs[2] + 14, yb + RH / 2 - 10, `700 19px ${F}`, '#14243A');
      teks(r.kode, xs[2] + 14, yb + RH / 2 + 14, `500 14px ${F}`, '#8796A8');
      {
        const c = RK_WARNA[pita(r.overall)], pw = 124, ph = 40, px = xs[4] - 14 - pw;
        const bx = xs[3] + 14, bw = px - bx - 16, bh = 14, by = yb + RH / 2 - bh / 2;
        kotak(bx, by, bw, bh, 7); g.fillStyle = '#E8EDF3'; g.fill();
        kotak(bx, by, Math.max(bh, bw * Math.min(100, r.overall) / 100), bh, 7); g.fillStyle = c.bar; g.fill();
        kotak(px, yb + (RH - ph) / 2, pw, ph, ph / 2); g.fillStyle = c.bg; g.fill(); g.lineWidth = 1.5; g.strokeStyle = c.bd; g.stroke();
        teks(`${nf2.format(r.overall)}%`, px + pw / 2, yb + RH / 2 + 1, `800 19px ${F}`, c.fg, 'center');
      }
      pil(r.jtm, 4, yb); pil(r.jtr, 5, yb); pil(r.srapp, 6, yb);
      {
        const d = r.overall_d, cx = (xs[7] + xs[8]) / 2;
        if (d == null || Number.isNaN(d)) teks('—', cx, yb + RH / 2, `500 17px ${F}`, '#A6B2C0', 'center');
        else { const nk = d > 0.005, tr = d < -0.005; teks(`${nk ? '▲' : tr ? '▼' : '→'} ${nf2.format(Math.abs(d))}%`, cx, yb + RH / 2, `700 16px ${F}`, nk ? '#1E8E4E' : tr ? '#C0362C' : '#6A7C90', 'center'); }
      }
      let sx = xs[8] + 12;
      if (r.zona) sx += tag('Zona Akselerasi', sx, yb, '#FEF0E1', '#FDCB9E', '#B54708');
      if (r.nLayer < 3) tag(`${r.nLayer}/3 layer`, sx, yb, '#FFF1D2', '#F3D28B', '#8A5A00');
      g.fillStyle = r.zona ? '#FBE3CC' : '#E8EDF3'; g.fillRect(X0, yb + RH - 1, xs.at(-1) - X0, 1);
      y += RH;
    });
    for (const r of belum) {
      const yb = y;
      teks('—', (xs[0] + xs[1]) / 2, yb + RH / 2, `600 20px ${F}`, '#A6B2C0', 'center');
      teks(nm(r.nama, 2, `600 19px ${F}`), xs[2] + 14, yb + RH / 2 - 10, `600 19px ${F}`, '#6A7C90');
      teks(r.kode, xs[2] + 14, yb + RH / 2 + 14, `500 14px ${F}`, '#A6B2C0');
      const cx = (xs[3] + xs.at(-1)) / 2, pw = 360, ph = 34;
      kotak(cx - pw / 2, yb + (RH - ph) / 2, pw, ph, ph / 2); g.fillStyle = '#F1F4F8'; g.fill();
      g.setLineDash([5, 4]); g.lineWidth = 1.5; g.strokeStyle = '#C3CDD8'; g.stroke(); g.setLineDash([]);
      teks('Belum diaudit · belum masuk klasemen', cx, yb + RH / 2, `500 16px ${F}`, '#6A7C90', 'center');
      g.fillStyle = '#E8EDF3'; g.fillRect(X0, yb + RH - 1, xs.at(-1) - X0, 1);
      y += RH;
    }
    y = ky + kh + 30;
    let lx = PAD;
    teks('Keterangan skor:', lx, y, `700 16px ${F}`, '#14243A'); g.font = `700 16px ${F}`; lx += g.measureText('Keterangan skor:').width + 18;
    for (const [b, t] of [['b4', '≥ 80%'], ['b3', '50–80%'], ['b2', '35–50%'], ['b1', '< 35%']]) {
      kotak(lx, y - 8, 16, 16, 5); g.fillStyle = RK_WARNA[b].bar; g.fill(); lx += 24;
      teks(t, lx, y, `500 16px ${F}`, '#4D6178'); g.font = `500 16px ${F}`; lx += g.measureText(t).width + 22;
    }
    teks('Gerak = perubahan peringkat dari minggu sebelumnya · Tren = perubahan Overall', W - PAD, y, `500 16px ${F}`, '#4D6178', 'right');
    catatan.forEach((c, i) => teks(`* ${c}`, PAD, y + 30 * (i + 1), `500 15px ${F}`, '#8A5A00'));
    const skr = new Date();
    teks(`Sumber: web Electricity Connectivity · diunduh ${fTgl(hariIni())} ${String(skr.getHours()).padStart(2, '0')}.${String(skr.getMinutes()).padStart(2, '0')}`,
      PAD, y + 30 * (catatan.length + 1) + 6, `500 14px ${F}`, '#8796A8');
    const blob = await new Promise((ok, gagal) => cv.toBlob((b) => (b ? ok(b) : gagal(new Error('canvas kosong'))), 'image/png'));
    rkSimpan(blob, nama('png'));
  }

  async function unduhKlasemenXlsx() {
    if (!window.ExcelJS) {
      await muatSkrip(['https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js',
        'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js']);
    }
    const { rows, belum, periode, catatan, nama } = klInfo();
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'Electricity Connectivity'; wb.created = new Date();
    const ws = wb.addWorksheet('Klasemen Overall', {
      views: [{ state: 'frozen', ySplit: 6, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, printTitlesRow: '6:6' },
      headerFooter: { oddFooter: '&L&8Electricity Connectivity · PLN UID Jawa Tengah&R&8Halaman &P dari &N' },
    });
    const N = 12;
    ws.columns = [10, 9, 9, 24, 12, 11, 11, 11, 11, 12, 20, 13].map((w) => ({ width: w }));
    const hex = (h) => ({ argb: 'FF' + h.replace('#', '').toUpperCase() });
    const isi = (c, h) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: hex(h) }; };
    const garis = (h, st = 'thin') => ({ style: st, color: hex(h) });
    const FONT = 'Calibri';
    for (let r = 1; r <= 3; r++) ws.mergeCells(r, 2, r, N);
    ws.getCell(1, 2).value = 'Klasemen Overall Kualitas Data GIS per UP3';
    ws.getCell(1, 2).font = { name: FONT, size: 18, bold: true, color: hex('#0B3954') };
    ws.getCell(2, 2).value = 'Electricity Connectivity · PLN UID Jawa Tengah · peringkat dari rata-rata JTM %, JTR %, dan SR-APP %';
    ws.getCell(2, 2).font = { name: FONT, size: 11, color: hex('#4D6178') };
    ws.getCell(3, 2).value = `Kondisi per ${periode}`;
    ws.getCell(3, 2).font = { name: FONT, size: 11, bold: true, color: hex('#0B3954') };
    ws.getRow(1).height = 30; ws.getRow(2).height = 18; ws.getRow(3).height = 18;
    for (let r = 1; r <= 3; r++) ws.getCell(r, 2).alignment = { vertical: 'middle', indent: 1 };
    try {
      const b = await (await fetch('img/logo_pln.png')).blob();
      const url = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); });
      ws.addImage(wb.addImage({ base64: url, extension: 'png' }), { tl: { col: 0.2, row: 0.15 }, ext: { width: 44, height: 64 } });
    } catch (e) { /* tanpa logo */ }
    const zona = rows.filter((r) => r.zona);
    ws.mergeCells(4, 2, 4, N);
    const zc = ws.getCell(4, 2);
    zc.value = zona.length ? `ZONA AKSELERASI (${zona.length} terbawah): ${zona.map((r) => `${r.pos}. ${r.nama} (${nf2.format(r.overall)}%)`).join('   ·   ')}` : 'Zona Akselerasi muncul setelah lebih dari 3 UP3 diaudit.';
    zc.font = { name: FONT, size: 11, bold: true, color: hex('#B54708') }; isi(zc, '#FFF6ED');
    zc.alignment = { vertical: 'middle', indent: 1 }; zc.border = { top: garis('#FDCB9E'), bottom: garis('#FDCB9E'), left: garis('#FDCB9E'), right: garis('#FDCB9E') };
    ws.getRow(4).height = 24; ws.getRow(5).height = 8;
    const judul = ['Peringkat', 'Gerak', 'Kode', 'UP3', 'Overall %', 'JTM %', 'JTR %', 'SR-APP %', 'Tren Overall', 'Layer diaudit', 'Status', 'Audit terakhir'];
    judul.forEach((t, i) => {
      const c = ws.getCell(6, i + 1); c.value = t;
      c.font = { name: FONT, size: 12, bold: true, color: hex('#FFFFFF') }; isi(c, i === 4 ? '#8A6400' : '#0B3954');
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = { bottom: garis('#E0A800', 'medium'), left: garis('#2A5A7A'), right: garis('#2A5A7A') };
    });
    ws.getRow(6).height = 34;
    let rIdx = 7;
    const persenSel = (c, v, tebal) => {
      if (v == null) { c.value = '—'; c.font = { name: FONT, size: 10.5, color: hex('#A6B2C0') }; c.alignment = { horizontal: 'center', vertical: 'middle' }; return; }
      const w = RK_WARNA[pita(v)];
      c.value = v / 100; c.numFmt = '0.00%'; isi(c, w.bg);
      c.font = { name: FONT, size: tebal ? 11.5 : 10.5, bold: true, color: hex(w.fg) };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
      c.border = { ...c.border, left: garis('#FFFFFF', 'medium'), right: garis('#FFFFFF', 'medium') };
    };
    rows.forEach((r) => {
      const row = ws.getRow(rIdx); row.height = 24;
      const latar = r.zona ? '#FFF8F1' : null;
      for (let k = 1; k <= N; k++) {
        const c = row.getCell(k);
        c.font = { name: FONT, size: 10.5, color: hex('#14243A') }; c.alignment = { vertical: 'middle', horizontal: 'center' };
        c.border = { bottom: garis(r.zona ? '#FAD7B5' : '#E3E9F0') };
        if (r === zona[0]) c.border = { ...c.border, top: garis('#F79009', 'mediumDashed') };
        if (latar) isi(c, latar);
      }
      const pos = row.getCell(1); pos.value = r.pos;
      pos.font = { name: FONT, size: 13, bold: true, color: hex(r.zona ? '#B54708' : '#0B3954') };
      if (r.pos <= 3) { isi(pos, ['#F6E7B0', '#E3E7EC', '#F1D9C4'][r.pos - 1]); }
      const gk = row.getCell(2);
      gk.value = r.gerak == null ? '—' : r.gerak === 0 ? '=' : `${r.gerak > 0 ? '▲' : '▼'} ${Math.abs(r.gerak)}`;
      gk.font = { name: FONT, size: 10.5, bold: true, color: hex(r.gerak == null ? '#A6B2C0' : r.gerak > 0 ? '#1E8E4E' : r.gerak < 0 ? '#C0362C' : '#6A7C90') };
      row.getCell(3).value = r.kode; row.getCell(3).font = { name: FONT, size: 10, color: hex('#6A7C90') };
      const nmc = row.getCell(4); nmc.value = r.nama; nmc.font = { name: FONT, size: 10.5, bold: true, color: hex('#14243A') }; nmc.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      persenSel(row.getCell(5), r.overall, true); persenSel(row.getCell(6), r.jtm); persenSel(row.getCell(7), r.jtr); persenSel(row.getCell(8), r.srapp);
      const tr = row.getCell(9);
      if (r.overall_d == null) { tr.value = '—'; tr.font = { name: FONT, size: 10, color: hex('#A6B2C0') }; }
      else { tr.value = r.overall_d / 100; tr.numFmt = '"▲ "0.00%;"▼ "0.00%;"→ "0.00%'; tr.font = { name: FONT, size: 10, bold: true, color: hex(r.overall_d > 0.005 ? '#1E8E4E' : r.overall_d < -0.005 ? '#C0362C' : '#6A7C90') }; }
      const ly = row.getCell(10); ly.value = `${r.nLayer}/3`;
      if (r.nLayer < 3) { ly.font = { name: FONT, size: 10.5, bold: true, color: hex('#8A5A00') }; isi(ly, '#FFF1D2'); ly.note = `Belum diaudit: ${r.kurang.join(', ')}`; }
      const st = row.getCell(11); st.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      st.value = [r.zona ? 'Zona Akselerasi' : '', r.nLayer < 3 ? `belum: ${r.kurang.join(', ')}` : ''].filter(Boolean).join(' · ');
      st.font = { name: FONT, size: 10, bold: r.zona, color: hex(r.zona ? '#B54708' : '#8A5A00') };
      const tg = row.getCell(12); tg.value = r.tgl ? fTgl(r.tgl) : ''; tg.font = { name: FONT, size: 10, color: hex('#6A7C90') };
      rIdx++;
    });
    for (const r of belum) {
      const row = ws.getRow(rIdx); row.height = 22;
      row.getCell(1).value = '—'; row.getCell(3).value = r.kode; row.getCell(4).value = r.nama;
      ws.mergeCells(rIdx, 5, rIdx, N);
      row.getCell(5).value = 'Belum diaudit · belum masuk klasemen';
      for (let k = 1; k <= N; k++) {
        const c = row.getCell(k); c.font = { name: FONT, size: 10, italic: k === 5, color: hex('#8796A8') };
        c.alignment = { vertical: 'middle', horizontal: k === 4 ? 'left' : 'center', indent: k === 4 ? 1 : 0 }; isi(c, '#F6F8FB');
        c.border = { bottom: garis('#E3E9F0') };
      }
      rIdx++;
    }
    rIdx += 1;
    ws.getCell(rIdx, 1).value = 'Keterangan skor:'; ws.getCell(rIdx, 1).font = { name: FONT, size: 10, bold: true };
    [['b4', '≥ 80%'], ['b3', '50–80%'], ['b2', '35–50%'], ['b1', '< 35%']].forEach(([b, t], i) => {
      const c = ws.getCell(rIdx, 5 + i); c.value = t; isi(c, RK_WARNA[b].bg);
      c.font = { name: FONT, size: 10, bold: true, color: hex(RK_WARNA[b].fg) }; c.alignment = { horizontal: 'center' };
    });
    const ket = ['Peringkat dari Overall = rata-rata JTM %, JTR %, dan SR-APP % yang sudah diaudit; makin tinggi makin baik. 3 UP3 terbawah masuk Zona Akselerasi.',
      'Gerak = perubahan peringkat dibanding minggu sebelumnya (▲ naik, ▼ turun, = tetap). Tren Overall = selisih persentase dibanding minggu sebelumnya.',
      ...catatan, `Sumber: web Electricity Connectivity · diunduh ${fTgl(hariIni())} ${new Date().toTimeString().slice(0, 5)}`];
    for (const t of ket) {
      rIdx++; ws.mergeCells(rIdx, 1, rIdx, N);
      const c = ws.getCell(rIdx, 1); c.value = t; c.font = { name: FONT, size: 9.5, color: hex('#4D6178') };
    }
    ws.pageSetup.printArea = `A1:L${rIdx}`;
    const buf = await wb.xlsx.writeBuffer();
    rkSimpan(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), nama('xlsx'));
  }

  function unduhKlasemen() {
    const { rows, belum, w } = S.klData || {};
    if (!rows) return;
    const f = (v) => (v == null ? '' : Number(v).toFixed(2).replace('.', ','));
    const kolom = ['Peringkat', 'Gerak peringkat', 'Kode UP3', 'UP3', 'Overall %', 'JTM %', 'JTR %', 'SR-APP %', 'Jumlah layer diaudit', 'Layer belum diaudit', 'Tren Overall (%)', 'Status', 'Audit terakhir'];
    const isi = rows.map((r) => [r.pos, r.gerak == null ? '' : r.gerak, r.kode, r.nama, f(r.overall), f(r.jtm), f(r.jtr), f(r.srapp), r.nLayer, r.kurang.join(', '),
      f(r.overall_d), r.zona ? 'Zona Akselerasi' : '', r.tgl || '']);
    for (const r of belum) isi.push(['', '', r.kode, r.nama, '', '', '', '', 0, 'JTM, JTR, SR-APP', '', 'Belum diaudit', '']);
    const csv = '\uFEFF' + [kolom, ...isi].map((b) => b.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `klasemen_overall_up3_${S.rkMinggu || hariIni()}.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  function unduhRingkasan() {
    const { baris, tot } = S.rkData || dataRingkasan();
    const f = (v, d = 2) => (v == null ? '' : Number(v).toFixed(d).replace('.', ','));
    const kolom = ['Kode UP3', 'UP3', 'JTM (kms)', 'JTM %', 'Tren JTM (%)', 'Selisih aset bermasalah JTM', 'JTR (kms)', 'JTR %', 'Tren JTR (%)', 'Selisih aset bermasalah JTR',
      'APP (buah)', 'SR (kms)', 'SR-APP %', 'Tren SR-APP (%)', 'Selisih aset bermasalah SR-APP', 'Overall %', 'Tren Overall (%)'];
    const dd = (t) => (t ? f(t.d) : ''), db = (t) => (t && t.bad != null ? t.bad : '');
    const isi = [...baris, tot].map((r) => [r.kode, r.nama, f(r.jtm_km), f(r.jtm), dd(r.jtm_t), db(r.jtm_t), f(r.jtr_km), f(r.jtr), dd(r.jtr_t), db(r.jtr_t),
      r.app_n == null ? '' : r.app_n, f(r.sr_km), f(r.srapp), dd(r.srapp_t), db(r.srapp_t), f(r.overall), f(r.overall_d)]);
    const csv = '\uFEFF' + [kolom, ...isi].map((b) => b.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `konektivitas_up3_${S.rkMinggu || hariIni()}.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  // ---------- unduh tabel konektivitas per UP3: gambar HD (PNG) & Excel berformat ----------
  const RK_WARNA = {
    b1: { bg: '#FDE5E5', fg: '#B42318', bd: '#F5B8B4', bar: '#E5534B' },
    b2: { bg: '#FFF1D2', fg: '#8A5A00', bd: '#F3D28B', bar: '#F0B429' },
    b3: { bg: '#E6F5EA', fg: '#2B7A47', bd: '#B5DFC1', bar: '#5DBB7A' },
    b4: { bg: '#CFEFD9', fg: '#14622F', bd: '#8FD1A6', bar: '#2E9E57' },
  };
  function rkInfo() {
    const d = S.rkData || dataRingkasan();
    const opt = $('#rk-minggu')?.selectedOptions?.[0];
    const mingguan = (d.mode || rkModeAktif()) === 'mingguan';
    return { ...d, mingguan, periode: opt ? opt.textContent : fTgl(hariIni()), banding: $('#rk-banding')?.textContent || '' };
  }
  function rkNamaFile(ext) {
    let tag = hariIni();
    try { if (S.rkMinggu) { const w = dariKunci(S.rkMinggu); tag = `${labelMinggu(w)}${labelMinggu(w).match(/\d{4}$/) ? '' : ' ' + w.y}`; } } catch (e) { /* pakai tanggal */ }
    return `${rkModeAktif() === 'mingguan' ? 'Progres_Audit' : 'Konektivitas_GIS'}_per_UP3_UID_Jateng_${tag.replace(/[^\w-]+/g, '_')}.${ext}`;
  }
  function rkSimpan(blob, nama) {
    const a = el('a', { href: URL.createObjectURL(blob), download: nama });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function rkJalan(btn, label, fn, stSel = '#rk-unduh-st') {
    const st = $(stSel);
    btn.disabled = true; st.className = 'rk-unduh-st'; st.textContent = `Menyiapkan ${label}…`;
    try { await fn(); st.textContent = `${label} terunduh`; setTimeout(() => { if (st.textContent === `${label} terunduh`) st.textContent = ''; }, 4000); }
    catch (e) { console.error(e); st.className = 'rk-unduh-st gagal'; st.textContent = `${label} gagal: ${e.message || e}`; }
    finally { btn.disabled = false; }
  }
  function muatGambar(src) {
    return new Promise((ok, gagal) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => gagal(new Error('logo tidak termuat')); i.src = src; });
  }

  async function unduhRingkasanPng() {
    const { baris, tot, periode, banding, mingguan } = rkInfo();
    const F = "'Plus Jakarta Sans', 'Segoe UI', Arial, sans-serif";
    try { await Promise.all(['400', '500', '600', '700', '800'].map((w) => document.fonts.load(`${w} 20px 'Plus Jakarta Sans'`))); } catch (e) { /* pakai font cadangan */ }
    let logo = null; try { logo = await muatGambar('img/logo_pln.png'); } catch (e) { /* tanpa logo */ }
    const ada = (r) => r.jtm != null || r.jtr != null || r.srapp != null;
    const adaTren = [...baris, tot].some((r) => [r.jtm_t, r.jtr_t, r.srapp_t].some((t) => t && t.d != null) || r.overall_d != null);
    // kolom: [judul, lebar, rata, jenis]
    const K = [['Kode', 92, 'l'], ['UP3', 236, 'l'], ['JTM (kms)', 150, 'r'], ['JTM %', 170, 'c'], ['JTR (kms)', 150, 'r'], ['JTR %', 170, 'c'],
      ['APP (buah)', 150, 'r'], ['SR (kms)', 150, 'r'], ['SR-APP %', 170, 'c'], ['Overall %', 170, 'c'], ['', 148, 'l']];
    const W = 1920, PAD = 56, KP = 26, X0 = PAD + KP;
    const tbW = K.reduce((a, k) => a + k[1], 0);
    const RH = adaTren ? 80 : 60, HG = 44, HK = 60, kepala = 150;
    const tinggiTabel = HG + HK + RH * (baris.length + 1) + 14;
    const H = 44 + (kepala - 40) + tinggiTabel + 10 + 30 + 34 + 34;
    const skala = 2;
    const cv = document.createElement('canvas'); cv.width = W * skala; cv.height = Math.round(H * skala);
    const g = cv.getContext('2d'); g.scale(skala, skala); g.textBaseline = 'middle';
    const kotak = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    const teks = (t, x, y, f, warna, rata = 'left') => { g.font = f; g.fillStyle = warna; g.textAlign = rata; g.fillText(t, x, y); };
    // latar
    g.fillStyle = '#EEF3F8'; g.fillRect(0, 0, W, H);
    // kepala
    let y = 44;
    let xT = PAD;
    if (logo) { const lh = 84, lw = logo.width * lh / logo.height; g.drawImage(logo, PAD, y, lw, lh); xT = PAD + lw + 26; }
    teks(mingguan ? 'Progres Audit Data GIS per UP3' : 'Konektivitas Data GIS Jaringan Distribusi per UP3', xT, y + 26, `800 38px ${F}`, '#0B3954');
    teks(mingguan ? 'Electricity Connectivity · PLN UID Jawa Tengah · hanya audit yang dijalankan di minggu ini' : 'Electricity Connectivity · PLN UID Jawa Tengah · persentase aset yang lolos semua pengecekan audit', xT, y + 66, `500 19px ${F}`, '#4D6178');
    teks(mingguan ? 'Progres' : 'Kondisi per', W - PAD, y + 14, `500 17px ${F}`, '#4D6178', 'right');
    teks(periode, W - PAD, y + 44, `700 25px ${F}`, '#0B3954', 'right');
    if (banding && adaTren) teks(`Tren: ${banding.replace(/^Tren /, '')}`, W - PAD, y + 74, `500 16px ${F}`, '#4D6178', 'right');
    y += kepala - 40;
    // kartu
    const kx = PAD, kw = W - 2 * PAD, ky = y, kh = tinggiTabel + 10;
    g.save(); g.shadowColor = 'rgba(11,57,84,.10)'; g.shadowBlur = 30; g.shadowOffsetY = 10; kotak(kx, ky, kw, kh, 22); g.fillStyle = '#fff'; g.fill(); g.restore();
    const sk = (kw - 2 * KP) / tbW; // sesuaikan lebar kolom dengan kartu
    const xs = []; { let x = X0; for (const k of K) { xs.push(x); x += k[1] * sk; } xs.push(x); }
    const lebar = (i) => K[i][1] * sk;
    y = ky + 14;
    // baris grup
    const grup = [[2, 3, 'TM', '#DCEBFA', '#1F5A96', '#2C6FB5'], [4, 8, 'TR', '#DFF2E4', '#22704A', '#2E8B57'], [9, 10, 'OVERALL', '#FFF1C9', '#8A6400', '#E0A800']];
    for (const [a, b, t, bg, fg, bd] of grup) {
      const x1 = xs[a] + 3, x2 = xs[b + 1] - 3;
      g.fillStyle = bg; g.fillRect(x1, y, x2 - x1, HG - 4); g.fillStyle = bd; g.fillRect(x1, y + HG - 7, x2 - x1, 3);
      g.save(); g.font = `700 15px ${F}`; g.fillStyle = fg; g.textAlign = 'center';
      if ('letterSpacing' in g) g.letterSpacing = '2px';
      g.fillText(t, (x1 + x2) / 2, y + (HG - 6) / 2); g.restore();
    }
    y += HG;
    // judul kolom
    judulKolom(g, K, xs, X0, y, HK, F, kotak);
    y += HK;
    const pil = (v, t, i, yb, bold) => {
      const cx = (xs[i] + xs[i + 1]) / 2;
      if (v == null) { teks(mingguan && i !== 9 ? 'belum' : '—', cx, yb + RH / 2, `500 ${mingguan && i !== 9 ? 15 : 19}px ${F}`, '#A6B2C0', 'center'); return; }
      const c = RK_WARNA[pita(v)];
      const ph = 38, pw = Math.min(lebar(i) - 24, 128), py = yb + (adaTren ? 12 : (RH - ph) / 2);
      kotak(cx - pw / 2, py, pw, ph, ph / 2); g.fillStyle = c.bg; g.fill(); g.lineWidth = 1.5; g.strokeStyle = c.bd; g.stroke();
      teks(`${nf2.format(v)}%`, cx, py + ph / 2 + 1, `${bold ? 800 : 700} 18.5px ${F}`, c.fg, 'center');
      if (adaTren) {
        const d = t?.d;
        if (d == null || Number.isNaN(d)) teks('—', cx, py + ph + 15, `500 13.5px ${F}`, '#A6B2C0', 'center');
        else {
          const naik = d > 0.005, turun = d < -0.005;
          teks(`${naik ? '▲' : turun ? '▼' : '→'} ${nf2.format(Math.abs(d))}%`, cx, py + ph + 15, `700 13.5px ${F}`, naik ? '#1E8E4E' : turun ? '#C0362C' : '#6A7C90', 'center');
        }
      }
    };
    const angka = (v, f, i, yb, warna) => {
      if (v == null) { teks('—', (xs[i] + xs[i + 1]) / 2, yb + RH / 2, `500 19px ${F}`, '#A6B2C0', 'center'); return; }
      teks(f(v), xs[i + 1] - 14, yb + RH / 2, `500 19px ${F}`, warna, 'right');
    };
    const isiBaris = (r, total) => {
      const yb = y;
      if (total) { kotak(X0 - 6, yb + 4, xs.at(-1) - X0 + 12, RH - 8, 14); g.fillStyle = '#E4EEF8'; g.fill(); }
      const warnaAngka = total ? '#0B3954' : '#2A3B50';
      teks(total ? 'TOTAL' : r.kode, xs[0] + 14, yb + RH / 2, `${total ? 800 : 500} 18px ${F}`, total ? '#0B3954' : '#6A7C90');
      let nm = r.nama || ''; g.font = `${total ? 800 : 600} 19px ${F}`;
      while (nm.length > 4 && g.measureText(nm).width > lebar(1) - 20) nm = nm.slice(0, -2) + '…';
      teks(nm, xs[1] + 14, yb + RH / 2, g.font, total ? '#0B3954' : '#14243A');
      if (!total && !ada(r)) {
        const cx = (xs[2] + xs.at(-1)) / 2, pw = mingguan ? 290 : 170, ph = 34;
        kotak(cx - pw / 2, yb + (RH - ph) / 2, pw, ph, ph / 2); g.fillStyle = '#F1F4F8'; g.fill();
        g.setLineDash([5, 4]); g.lineWidth = 1.5; g.strokeStyle = '#C3CDD8'; g.stroke(); g.setLineDash([]);
        teks(mingguan ? 'Belum dijalankan minggu ini' : 'Belum diaudit', cx, yb + RH / 2, `500 16px ${F}`, '#6A7C90', 'center');
      } else {
        angka(r.jtm_km, nf2.format, 2, yb, warnaAngka); pil(r.jtm, r.jtm_t, 3, yb, total);
        angka(r.jtr_km, nf2.format, 4, yb, warnaAngka); pil(r.jtr, r.jtr_t, 5, yb, total);
        angka(r.app_n, nf0.format, 6, yb, warnaAngka); angka(r.sr_km, nf2.format, 7, yb, warnaAngka);
        pil(r.srapp, r.srapp_t, 8, yb, total); pil(r.overall, r.overall_d == null ? null : { d: r.overall_d }, 9, yb, total);
        if (r.overall != null) {
          const bx = xs[10] + 6, bw = lebar(10) - 18, bh = 12, by = yb + RH / 2 - bh / 2;
          kotak(bx, by, bw, bh, 6); g.fillStyle = '#E8EDF3'; g.fill();
          const fw = Math.max(bh, bw * Math.min(100, r.overall) / 100);
          kotak(bx, by, fw, bh, 6); g.fillStyle = RK_WARNA[pita(r.overall)].bar; g.fill();
        }
      }
      if (!total) { g.fillStyle = '#E8EDF3'; g.fillRect(X0, yb + RH - 1, xs.at(-1) - X0, 1); }
      y += RH;
    };
    for (const r of baris) isiBaris(r, false);
    y += 4; isiBaris(tot, true);
    // kaki
    y = ky + kh + 30;
    let lx = PAD;
    teks('Keterangan skor:', lx, y, `700 16px ${F}`, '#14243A'); g.font = `700 16px ${F}`; lx += g.measureText('Keterangan skor:').width + 18;
    for (const [b, t] of [['b4', '≥ 80%'], ['b3', '50–80%'], ['b2', '35–50%'], ['b1', '< 35%']]) {
      kotak(lx, y - 8, 16, 16, 5); g.fillStyle = RK_WARNA[b].bar; g.fill(); lx += 24;
      teks(t, lx, y, `500 16px ${F}`, '#4D6178'); g.font = `500 16px ${F}`; lx += g.measureText(t).width + 22;
    }
    if (adaTren) { teks('▲▼ = tren dibanding minggu sebelumnya', lx + 8, y, `500 16px ${F}`, '#4D6178'); }
    teks(mingguan ? 'Overall = rata-rata layer yang dijalankan minggu ini · TOTAL hanya dari yang sudah dijalankan' : 'Overall = rata-rata JTM %, JTR %, dan SR-APP % yang sudah diaudit · "—" = layer belum diaudit', W - PAD, y, `500 16px ${F}`, '#4D6178', 'right');
    const skr = new Date();
    teks(`Sumber: web Electricity Connectivity · diunduh ${fTgl(hariIni())} ${String(skr.getHours()).padStart(2, '0')}.${String(skr.getMinutes()).padStart(2, '0')}`,
      PAD, y + 34, `500 14px ${F}`, '#8796A8');
    const blob = await new Promise((ok, gagal) => cv.toBlob((b) => (b ? ok(b) : gagal(new Error('canvas kosong'))), 'image/png'));
    rkSimpan(blob, rkNamaFile('png'));
  }

  function muatSkrip(daftar) {
    return daftar.reduce((p, src) => p.catch(() => new Promise((ok, gagal) => {
      const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); gagal(new Error('pustaka Excel tidak bisa dimuat (cek internet)')); };
      document.head.append(s);
    })), Promise.reject(new Error('mulai')));
  }

  async function unduhRingkasanXlsx() {
    if (!window.ExcelJS) {
      await muatSkrip(['https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js',
        'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js']);
    }
    const { baris, tot, periode, banding, mingguan } = rkInfo();
    const wb = new window.ExcelJS.Workbook();
    wb.creator = 'Electricity Connectivity'; wb.created = new Date();
    const ws = wb.addWorksheet('Konektivitas UP3', {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 6, showGridLines: false, zoomScale: 100 }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
        margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, printTitlesRow: '5:6' },
      headerFooter: { oddFooter: '&L&8Electricity Connectivity · PLN UID Jawa Tengah&R&8Halaman &P dari &N' },
    });
    const N = 14;
    ws.columns = [9, 24, 12, 11, 11, 12, 11, 11, 12, 12, 11, 11, 11, 11].map((w) => ({ width: w }));
    const hex = (h) => ({ argb: 'FF' + h.replace('#', '').toUpperCase() });
    const isi = (c, h) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: hex(h) }; };
    const garis = (h, st = 'thin') => ({ style: st, color: hex(h) });
    const FONT = 'Calibri';
    // judul
    ws.mergeCells(1, 2, 1, N); ws.mergeCells(2, 2, 2, N); ws.mergeCells(3, 2, 3, N);
    ws.getCell(1, 2).value = mingguan ? 'Progres Audit Data GIS per UP3' : 'Konektivitas Data GIS Jaringan Distribusi per UP3';
    ws.getCell(1, 2).font = { name: FONT, size: 18, bold: true, color: hex('#0B3954') };
    ws.getCell(2, 2).value = 'Electricity Connectivity · PLN UID Jawa Tengah · persentase aset yang lolos semua pengecekan audit';
    ws.getCell(2, 2).font = { name: FONT, size: 11, color: hex('#4D6178') };
    ws.getCell(3, 2).value = `${mingguan ? 'Progres (hanya audit yang dijalankan di minggu ini)' : 'Kondisi per'} ${periode}${banding ? ' · ' + banding : ''}`;
    ws.getCell(3, 2).font = { name: FONT, size: 11, bold: true, color: hex('#0B3954') };
    ws.getRow(1).height = 30; ws.getRow(2).height = 18; ws.getRow(3).height = 18; ws.getRow(4).height = 8;
    for (let r = 1; r <= 3; r++) ws.getCell(r, 2).alignment = { vertical: 'middle', indent: 1 };
    try {
      const b = await (await fetch('img/logo_pln.png')).blob();
      const url = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); });
      ws.addImage(wb.addImage({ base64: url, extension: 'png' }), { tl: { col: 0.2, row: 0.15 }, ext: { width: 44, height: 64 } });
    } catch (e) { /* tanpa logo */ }
    // kepala tabel
    const grup = [[3, 5, 'TM', '#DCEBFA', '#1F5A96', '#2C6FB5'], [6, 12, 'TR', '#DFF2E4', '#22704A', '#2E8B57'], [13, 14, 'OVERALL', '#FFF1C9', '#8A6400', '#E0A800']];
    for (const [a, b, t, bg, fg, bd] of grup) {
      ws.mergeCells(5, a, 5, b);
      const c = ws.getCell(5, a); c.value = t;
      c.font = { name: FONT, size: 10, bold: true, color: hex(fg) }; c.alignment = { horizontal: 'center', vertical: 'middle' };
      for (let k = a; k <= b; k++) { const x = ws.getCell(5, k); isi(x, bg); x.border = { bottom: garis(bd, 'medium') }; }
    }
    ws.getRow(5).height = 20;
    const judul = ['Kode', 'UP3', 'JTM (kms)', 'JTM %', 'Tren', 'JTR (kms)', 'JTR %', 'Tren', 'APP (buah)', 'SR (kms)', 'SR-APP %', 'Tren', '%', 'Tren'];
    judul.forEach((t, i) => {
      const c = ws.getCell(6, i + 1); c.value = t;
      c.font = { name: FONT, size: 12, bold: true, color: hex('#FFFFFF') }; isi(c, '#0B3954');
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = { bottom: garis('#E0A800', 'medium'), left: garis('#2A5A7A'), right: garis('#2A5A7A') };
    });
    ws.getRow(6).height = 34;
    const FMT_TREN = '"▲ "0.00%;"▼ "0.00%;"→ "0.00%';
    let rIdx = 7;
    const tulisBaris = (r, total) => {
      const row = ws.getRow(rIdx); row.height = 22;
      const tr = (t) => (t && t.d != null && !Number.isNaN(t.d) ? t.d / 100 : null);
      const nilai = [total ? 'TOTAL' : r.kode, r.nama, r.jtm_km, r.jtm, tr(r.jtm_t), r.jtr_km, r.jtr, tr(r.jtr_t),
        r.app_n, r.sr_km, r.srapp, tr(r.srapp_t), r.overall, r.overall_d == null ? null : r.overall_d / 100];
      const jenis = ['t', 't', 'km', 'p', 'tr', 'km', 'p', 'tr', 'n', 'km', 'p', 'tr', 'p', 'tr'];
      const belum = !total && r.jtm == null && r.jtr == null && r.srapp == null;
      nilai.forEach((v, i) => {
        const c = row.getCell(i + 1);
        c.font = { name: FONT, size: 10.5, bold: total, color: hex(total ? '#0B3954' : i === 0 ? '#6A7C90' : '#14243A') };
        c.alignment = { vertical: 'middle', horizontal: i < 2 ? 'left' : jenis[i] === 'km' || jenis[i] === 'n' ? 'right' : 'center', indent: i < 2 ? 1 : 0 };
        c.border = total ? { top: garis('#0B3954', 'medium'), bottom: garis('#0B3954', 'medium') } : { bottom: garis('#E3E9F0') };
        if (total) isi(c, '#E4EEF8');
        if (belum && i >= 2) return;
        if (i < 2) { c.value = v ?? ''; if (i === 1 && !total) c.font = { ...c.font, bold: true }; return; }
        if (v == null) { c.value = mingguan && jenis[i] === 'p' && i !== 12 ? 'belum' : '—'; c.font = { ...c.font, color: hex('#A6B2C0') }; c.alignment = { ...c.alignment, horizontal: 'center' }; return; }
        if (jenis[i] === 'km') { c.value = +v; c.numFmt = '#,##0.00'; }
        else if (jenis[i] === 'n') { c.value = +v; c.numFmt = '#,##0'; }
        else if (jenis[i] === 'tr') {
          c.value = +v; c.numFmt = FMT_TREN;
          c.font = { ...c.font, size: 9.5, bold: true, color: hex(v > 0.00005 ? '#1E8E4E' : v < -0.00005 ? '#C0362C' : '#6A7C90') };
        }
        else {
          const w = RK_WARNA[pita(v)];
          c.value = v / 100; c.numFmt = '0.00%'; isi(c, w.bg);
          c.font = { ...c.font, bold: true, color: hex(w.fg) };
          c.border = { ...c.border, left: garis('#FFFFFF', 'medium'), right: garis('#FFFFFF', 'medium') };
        }
      });
      if (belum) {
        ws.mergeCells(rIdx, 3, rIdx, N);
        const c = row.getCell(3); c.value = mingguan ? 'Belum dijalankan minggu ini' : 'Belum diaudit';
        c.font = { name: FONT, size: 10, italic: true, color: hex('#6A7C90') }; c.alignment = { horizontal: 'center', vertical: 'middle' }; isi(c, '#F6F8FB');
      }
      rIdx++;
    };
    for (const r of baris) tulisBaris(r, false);
    tulisBaris(tot, true);
    // keterangan
    rIdx += 1;
    ws.getCell(rIdx, 1).value = 'Keterangan skor:'; ws.getCell(rIdx, 1).font = { name: FONT, size: 10, bold: true };
    [['b4', '≥ 80%'], ['b3', '50–80%'], ['b2', '35–50%'], ['b1', '< 35%']].forEach(([b, t], i) => {
      const c = ws.getCell(rIdx, 3 + i); c.value = t; isi(c, RK_WARNA[b].bg);
      c.font = { name: FONT, size: 10, bold: true, color: hex(RK_WARNA[b].fg) }; c.alignment = { horizontal: 'center' };
    });
    const catat = ['Overall = rata-rata JTM %, JTR %, dan SR-APP % yang sudah diaudit. "—" = layer belum diaudit.',
      'Tren = selisih persentase dibanding minggu sebelumnya (▲ naik, ▼ turun). Tiap UP3 memakai audit terakhirnya s.d. minggu terpilih.',
      `Sumber: web Electricity Connectivity · diunduh ${fTgl(hariIni())} ${new Date().toTimeString().slice(0, 5)}`];
    for (const t of catat) {
      rIdx++; ws.mergeCells(rIdx, 1, rIdx, N);
      const c = ws.getCell(rIdx, 1); c.value = t; c.font = { name: FONT, size: 9.5, color: hex('#4D6178') };
    }
    ws.pageSetup.printArea = `A1:N${rIdx}`;
    const buf = await wb.xlsx.writeBuffer();
    rkSimpan(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), rkNamaFile('xlsx'));
  }

  function gambarDashboard() {
    if (!S.adaData || !S.last) {
      // kosongkan semua panel (mis. sesudah reset) supaya angka lama tidak tertinggal
      $('#scope-title').textContent = 'Belum ada hasil audit';
      const kosong = (t) => el('div', { class: 'kosong' }, t);
      for (const id of ['#k-skor', '#k-bermasalah', '#k-kritis', '#k-rule', '#k-pen', '#k-ruas', '#k-delta']) { const n = $(id); if (n) n.textContent = '—'; }
      for (const id of ['#k-delta-ket', '#k-rule-sub', '#tren-note', '#legend-kat']) { const n = $(id); if (n) n.textContent = ''; }
      $('#rank-up3').replaceChildren(kosong('Jalankan audit dari tab "Jalankan audit".'));
      for (const id of ['#tren', '#bar-rule']) { const n = $(id); if (n) n.replaceChildren(kosong('Belum ada data.')); }
      $('#tbl-note').textContent = 'Belum ada hasil audit.';
      $('#tbl-pen tbody').replaceChildren(el('tr', {}, el('td', { colspan: 7, class: 'kosong' }, 'Belum ada hasil audit.')));
      try { gambarRingkasan(); } catch (e) { console.warn('ringkasan kosong', e); }
      return;
    }
    gambarRingkasan(); gambarScope(); gambarTiles(); gambarRank(); gambarTren(); gambarRule(); gambarTabel();
  }

  function setUp3(up3) { S.up3 = up3 || null; gambarDashboard(); }

  function gambarScope() {
    $('#scope-title').textContent = 'Electricity Connectivity';   // judul utama = makna pengecekan (konektivitas jaringan)
    const rb = $('#rb-title');
    if (rb) rb.replaceChildren(!S.up3 ? 'UID Jawa Tengah' : judulUp3(S.up3), el('span', { class: 'rb-lyr' }, LI().nama));
    const sel = $('#sel-up3');
    sel.replaceChildren(el('option', { value: '' }, 'Semua UP3'), ...daftarUp3().map((u) => el('option', { value: u }, nmLengkap('UP3', u))));
    sel.value = S.up3 || '';
    $('#btn-clear-up3').hidden = !S.up3;
    if (S.up3) $('#btn-clear-up3').textContent = `${judulUp3(S.up3)} ×`;
  }

  function gambarTiles() {
    let now, before, ket;
    const w0 = mingguSebelum(mingguDari(S.up3 ? terakhirUp3(S.up3) || S.last : S.last));
    const batas = akhirMinggu(w0);
    const up3s = S.up3 ? [S.up3] : [...new Set(penRun(S.last).map((r) => r.up3))];
    const kini = [], lalu = [];
    let adaLalu = false;
    for (const u of up3s) {
      const rNow = penRun(S.last, u), rLalu = penRun(batas, u);
      kini.push(...rNow);
      if (rLalu.length) adaLalu = true;
      lalu.push(...(rLalu.length ? rLalu : rNow));   // UP3 yang belum diaudit minggu lalu dianggap tetap
    }
    now = agregat(kini);
    before = adaLalu ? agregat(lalu) : null;
    ket = before ? `dari ${labelMinggu(w0)}` : 'belum ada data minggu lalu';
    $('#k-skor').textContent = now.skor == null ? '—' : nf1.format(now.skor);
    const d = before && before.skor != null && now.skor != null ? Math.round(10 * (now.skor - before.skor)) / 10 : null;
    const kd = $('#k-delta');
    kd.textContent = d == null ? '' : fDelta(d);
    kd.className = d == null ? '' : d >= 0 ? 'pos' : 'neg';
    $('#k-delta-ket').textContent = ket;
    $('#k-bermasalah').textContent = nf0.format(now.bad);
    $('#k-ruas').textContent = nf0.format(now.n);
    const rows = S.up3 ? S.penBy.get(`${terakhirUp3(S.up3)}|${S.up3}`) || [] : penRun(S.last);
    $('#k-kritis').textContent = nf0.format(rows.filter((r) => r.skor < AMBANG).length);
    $('#k-pen').textContent = nf0.format(rows.length);
    const perRule = d3.rollups(ruleRun(S.last, S.up3), (v) => d3.sum(v, (r) => r.jml_masalah), (r) => r.rule).sort((a, b) => b[1] - a[1]);
    if (perRule.length) {
      const [kode, n] = perRule[0];
      $('#k-rule').textContent = judulRule(kode);
      $('#k-rule').title = `${kode} · ${infoRule(kode).deskripsi || ''}`;
      $('#k-rule-sub').textContent = `${nf0.format(n)} ${LI().unit} (${pct.format(now.bad ? n / now.bad : 0)} dari ${LI().unit} bermasalah)`;
    } else {
      $('#k-rule').textContent = 'Tidak ada';
      $('#k-rule-sub').textContent = `semua ${LI().unit} lolos pengecekan`;
    }
  }

  function gambarRank() {
    const box = $('#rank-up3');
    const data = daftarUp3().map((u) => {
      const t1 = terakhirUp3(u), t0 = sebelumUp3(u);
      const a = agregat(S.penBy.get(`${t1}|${u}`) || []);
      const p = t0 ? agregat(S.penBy.get(`${t0}|${u}`) || []).skor : null;
      return { u, t1, ...a, delta: p == null ? null : Math.round(10 * (a.skor - p)) / 10 };
    }).sort((a, b) => a.skor - b.skor);
    box.replaceChildren(...data.map((d) => el('button', {
      type: 'button', 'aria-pressed': String(S.up3 === d.u), title: `${nmLengkap('UP3', d.u)} · audit ${fTgl(d.t1)}`,
      onclick: () => setUp3(S.up3 === d.u ? null : d.u),
    },
    el('span', { class: 'nama' }, nmUp3(d.u)),
    el('span', { class: 'track' }, el('span', { class: 'fill' + (d.skor < AMBANG ? ' krit' : ''), style: { width: `${d.skor}%` } })),
    el('span', { class: 'num mono' }, nf1.format(d.skor)),
    el('span', { class: 'num mono ' + (d.delta == null ? '' : d.delta >= 0 ? 'pos' : 'neg') }, d.delta == null ? '' : fDelta(d.delta)))));
  }

  function gambarTren() {
    const box = $('#tren');
    if (!S.adaData || !S.last || $('#view-dashboard').hidden) return;
    box.replaceChildren();
    const MG = deretMinggu(S.tglRun);
    const nilai = (k, up3) => { const rows = penRun(akhirMinggu(dariKunci(k)), up3); return rows.length ? agregat(rows).skor : null; };
    const seri = [{ nama: 'UID Jawa Tengah', warna: '#0A6FA8', titik: MG.map((t) => ({ t, v: nilai(t) })) }];
    if (S.up3) seri.push({ nama: nmUp3(S.up3), warna: '#D97706', titik: MG.map((t) => ({ t, v: nilai(t, S.up3) })) });
    for (const s of seri) s.titik = s.titik.filter((d) => d.v != null);
    $('#tren-note').textContent = MG.length < 2
      ? 'Baru satu minggu audit. Garis tren muncul setelah audit dijalankan lagi di minggu berikutnya.'
      : (S.up3 ? `Skor per akhir minggu: UID dan ${judulUp3(S.up3)}.` : 'Skor UID per akhir minggu (bisa ikut turun/naik saat ada UP3 yang baru pertama diaudit). Pilih UP3 untuk membandingkan.');
    const W = Math.max(280, box.clientWidth), H = 240, mt = 12, mb = 26, ml = 36;
    const semua = seri.flatMap((s) => s.titik.map((d) => d.v));
    if (!semua.length) return;
    const lo = Math.max(0, Math.floor((d3.min(semua) - 5) / 10) * 10);
    const svg = d3.select(box).append('svg').attr('width', '100%').attr('height', H).attr('viewBox', `0 0 ${W} ${H}`);
    const lebar = seri.map((s) => { const n = svg.append('text').style('font-weight', 700).style('font-size', '12px').text(`${s.nama} ${nf1.format(s.titik.at(-1).v)}`); const w = n.node().getComputedTextLength(); n.remove(); return w; });
    const mr = d3.max(lebar) + 18;
    const x = d3.scalePoint(MG, [ml + 8, W - mr]).padding(MG.length < 2 ? 0.5 : 0);
    const y = d3.scaleLinear([lo, 100], [H - mb, mt]);
    svg.append('g').selectAll('line').data(y.ticks(5)).join('line')
      .attr('x1', ml).attr('x2', W - mr + 4).attr('y1', (t) => y(t)).attr('y2', (t) => y(t)).attr('stroke', '#E3E8EE').attr('stroke-dasharray', '3 4');
    const defs = svg.append('defs');
    svg.append('g').selectAll('text').data(y.ticks(5)).join('text')
      .attr('x', ml - 6).attr('y', (t) => y(t)).attr('dy', '0.32em').attr('text-anchor', 'end').text((t) => t);
    const step = Math.ceil(MG.length / Math.max(1, Math.floor((W - ml - mr) / 64)));
    svg.append('g').selectAll('text').data(MG.filter((_, i) => i % step === 0 || i === MG.length - 1)).join('text')
      .attr('x', (t) => x(t)).attr('y', H - 8).attr('text-anchor', 'middle').text((k) => labelMingguS(dariKunci(k)));
    const line = d3.line().x((d) => x(d.t)).y((d) => y(d.v));
    const ujung = [];
    seri.forEach((s, i) => {
      const id = `gr-tren-${i}`;
      const g = defs.append('linearGradient').attr('id', id).attr('x1', 0).attr('x2', 0).attr('y1', 0).attr('y2', 1);
      g.append('stop').attr('offset', '0%').attr('stop-color', s.warna).attr('stop-opacity', i ? 0.12 : 0.18);
      g.append('stop').attr('offset', '100%').attr('stop-color', s.warna).attr('stop-opacity', 0);
      if (s.titik.length > 1) {
        svg.append('path').attr('d', d3.area().x((d) => x(d.t)).y0(H - mb).y1((d) => y(d.v)).curve(d3.curveMonotoneX)(s.titik))
          .attr('fill', `url(#${id})`);
      }
    });
    for (const s of seri) {
      svg.append('path').attr('d', line.curve(d3.curveMonotoneX)(s.titik)).attr('fill', 'none').attr('stroke', s.warna)
        .attr('stroke-width', 2.5).attr('stroke-linecap', 'round').attr('stroke-linejoin', 'round');
      svg.append('g').selectAll('circle').data(s.titik).join('circle')
        .attr('cx', (d) => x(d.t)).attr('cy', (d) => y(d.v)).attr('r', 4).attr('fill', '#fff').attr('stroke', s.warna).attr('stroke-width', 2.2)
        .on('mousemove', (ev, d) => tampilTip(ev, labelMinggu(dariKunci(d.t)), [`${s.nama}: ${nf1.format(d.v)}`]))
        .on('mouseleave', sembunyiTip);
      ujung.push({ s, y: y(s.titik.at(-1).v), v: s.titik.at(-1).v });
    }
    if (ujung.length === 2 && Math.abs(ujung[0].y - ujung[1].y) < 14) {
      const m = (ujung[0].y + ujung[1].y) / 2, atas = ujung[0].y <= ujung[1].y ? 0 : 1;
      ujung[atas].y = m - 7; ujung[1 - atas].y = m + 7;
    }
    for (const u of ujung) {
      svg.append('text').attr('x', W - mr + 8).attr('y', u.y).attr('dy', '0.32em').style('fill', u.s.warna)
        .style('font-weight', 700).style('font-size', '12px').text(`${u.s.nama} ${nf1.format(u.v)}`);
    }
  }

  function gambarRule() {
    $('#legend-kat').replaceChildren(...KAT_URUT.map((k) => el('span', {}, el('span', { class: 'sw', style: { background: warnaKat(k) } }), k)));
    const box = $('#bar-rule');
    const data = d3.rollups(ruleRun(S.last, S.up3), (v) => d3.sum(v, (r) => r.jml_masalah), (r) => r.rule)
      .map(([rule, n]) => ({ rule, n, ...infoRule(rule) })).sort((a, b) => b.n - a.n || ruleNum(a.rule) - ruleNum(b.rule));
    if (!data.length) { box.replaceChildren(el('div', { class: 'kosong' }, `Tidak ada ${LI().unit} bermasalah.`)); return; }
    const maks = d3.max(data, (d) => d.n);
    box.replaceChildren(...data.map((d) => el('div', {
      class: 'rule-row',
      onmousemove: (ev) => tampilTip(ev, `${d.kategori} · kolom ${d.field || d.rule}`, [d.deskripsi || d.judul]),
      onmouseleave: sembunyiTip,
    },
    el('span', { class: 'judul' }, d.judul || d.rule, el('span', { class: 'kode' }, d.rule)),
    el('span', { class: 'num mono' }, nf0.format(d.n)),
    el('span', { class: 'track' }, el('span', { class: 'fill', style: { width: `${(100 * d.n) / maks}%`, background: warnaKat(d.kategori) } })))));
  }

  // UP3 yang ditampilkan di tabel penyulang: ikut pilihan UP3 dashboard, atau dropdown di kartu penyulang.
  function penUp3() {
    if (S.up3) return S.up3;
    return S.semuaUp3.includes(S.penUp3) ? S.penUp3 : S.semuaUp3[0];
  }
  function barisTabel() {
    const sumber = penUp3() ? [penUp3()] : [];
    const prev = new Map(), utama = new Map(), rows = [];
    for (const u of sumber) {
      const t1 = terakhirUp3(u), t0 = sebelumUp3(u);
      if (t0) for (const r of S.penBy.get(`${t0}|${u}`) || []) prev.set(`${u}|${r.penyulang}`, r.skor);
      for (const r of S.ruleBy.get(`${t1}|${u}`) || []) {
        const k = `${u}|${r.penyulang}`, x = utama.get(k);
        if (!x || r.jml_masalah > x.n) utama.set(k, { rule: r.rule, n: r.jml_masalah });
      }
      rows.push(...(S.penBy.get(`${t1}|${u}`) || []));
    }
    const q = S.cari.trim().toLowerCase();
    const hasil = rows.map((r) => {
      const k = `${r.up3}|${r.penyulang}`, p = prev.get(k);
      return { ...r, delta: p == null ? null : Math.round(10 * (r.skor - p)) / 10, rule_utama: utama.get(k)?.rule || '' };
    }).filter((r) => !q || `${r.penyulang} ${nmPen(r.penyulang)} ${r.ulp} ${nmUlp(r.ulp)} ${r.up3} ${nmUp3(r.up3)}`.toLowerCase().includes(q));
    const angka = !['penyulang', 'ulp', 'rule_utama'].includes(S.sortK);
    const tampil = (r, k) => (k === 'penyulang' ? nmPen(r.penyulang) : k === 'ulp' ? nmUlp(r.ulp) : k === 'rule_utama' ? judulRule(r.rule_utama) : r[k]);
    hasil.sort((a, b) => {
      const va = tampil(a, S.sortK), vb = tampil(b, S.sortK);
      const c = angka ? (va ?? -Infinity) - (vb ?? -Infinity) : String(va).localeCompare(String(vb), 'id');
      return S.sortAsc ? c : -c;
    });
    return hasil;
  }

  function gambarTabel() {
    const pilih = penUp3();
    const sel = $('#pen-up3');
    if (sel) {
      sel.replaceChildren(...S.semuaUp3.map((u) => el('option', { value: u }, judulUp3(u))));
      sel.value = pilih || '';
      sel.disabled = !!S.up3 || S.semuaUp3.length < 2;
      sel.title = S.up3 ? 'Mengikuti UP3 yang dipilih di atas' : 'Pilih UP3';
    }
    const rows = barisTabel();
    document.querySelectorAll('#tbl-pen th').forEach((th) => {
      const b = th.querySelector('button');
      if (b && b.dataset.k === S.sortK) th.setAttribute('aria-sort', S.sortAsc ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    const semua = pilih ? (S.penBy.get(`${terakhirUp3(pilih)}|${pilih}`) || []) : [];
    const aset = d3.sum(semua, (r) => r.jml_aset), bm = d3.sum(semua, (r) => r.aset_bermasalah);
    const krit = semua.filter((r) => r.skor < AMBANG).length;
    $('#tbl-note').textContent = pilih
      ? `${judulUp3(pilih)} · skor ${nf1.format(aset ? (100 * (aset - bm)) / aset : 100)} · ${nf0.format(semua.length)} penyulang, ${nf0.format(krit)} di bawah ${AMBANG}${S.cari.trim() ? ` · ${nf0.format(rows.length)} cocok dengan pencarian` : ''}. Audit terakhir.`
      : 'Belum ada hasil audit.';
    const tb = $('#tbl-pen tbody');
    if (!rows.length) { tb.replaceChildren(el('tr', {}, el('td', { colspan: 7, class: 'kosong' }, 'Tidak ada penyulang yang cocok.'))); return; }
    tb.replaceChildren(...rows.map((r) => el('tr', {},
      el('td', {}, nmPen(r.penyulang),
        el('div', { class: 'note', style: { margin: 0 } },
          [nmPen(r.penyulang) !== r.penyulang ? r.penyulang : null, r.ulp ? nmUlp(r.ulp) : null].filter(Boolean).join(' · '))),
      el('td', {}, el('div', { class: 'cellbar' },
        el('span', { class: 'mono', style: { minWidth: '3rem' } }, nf1.format(r.skor)),
        el('span', { class: 'track' }, el('span', { class: 'fill' + (r.skor < AMBANG ? ' krit' : ''), style: { width: `${r.skor}%` } })))),
      el('td', { class: 'r mono ' + (r.delta == null ? '' : r.delta >= 0 ? 'pos' : 'neg') }, r.delta == null ? '—' : fDelta(r.delta)),
      el('td', { class: 'r mono' }, nf0.format(r.aset_bermasalah)),
      el('td', { class: 'r mono hn' }, nf0.format(r.jml_aset)),
      el('td', { class: 'hn mu', title: r.rule_utama ? `${r.rule_utama} · ${infoRule(r.rule_utama).deskripsi || ''}` : '' },
        r.rule_utama ? judulRule(r.rule_utama) : '—'),
      el('td', {}, r.aset_bermasalah ? el('button', { type: 'button', class: 'btn-map', onclick: () => bukaPeta(r.up3, r.penyulang) }, 'Peta') : null))));
  }
  $('#pen-up3')?.addEventListener('change', (e) => { S.penUp3 = e.target.value; gambarTabel(); });

  // ======================= peta =======================
  function initPeta() {
    if (S.map) return;
    S.map = L.map('map', { preferCanvas: true }).setView([-7.2, 110.2], 8);
    const osm = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 20, maxNativeZoom: 19, attribution: 'Tiles &copy; Esri',
    }).addTo(S.map);
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagery &copy; Esri',
    });
    S.basemap = { jalan: osm, satelit: sat, aktif: 'jalan' };
    S.map.createPane('jarPoligon').style.zIndex = 330;
    S.map.createPane('jaringan').style.zIndex = 350;
    S.jarRender = L.canvas({ pane: 'jaringan', padding: 0.2 });
    S.jarRenderPoli = L.canvas({ pane: 'jarPoligon', padding: 0.2 });
    L.control.scale({ imperial: false }).addTo(S.map);
    S.map.on('moveend', jadwalJaringan);
    S.map.on('moveend', gambarPanah);
    S.map.on('zoomend', gambarContents);
    gambarContents();
    $('#map-legend').replaceChildren(el('b', {}, 'Kategori masalah'),
      ...KAT_URUT.map((k) => el('span', {}, el('span', { class: 'sw', style: { background: warnaKat(k) } }), k)),
      el('span', { class: 'note', style: { margin: '2px 0 0' } }, 'Garis = ruas bermasalah, titik = lokasi temuan'),
      el('b', { style: { marginTop: '4px' } }, 'Arah aliran (JTR & JTM, skala ≥ 17)'),
      el('span', {}, el('span', { class: 'lg-ik' }, '➤'), 'arah aliran (JTR dari trafo, JTM dari pangkal penyulang)'),
      el('span', {}, el('span', { class: 'lg-ik dua' }, '⇄'), 'dua arah / penutup loop'),
      el('span', {}, el('span', { class: 'lg-garis cin' }), 'lingkaran loop R49'),
      el('span', {}, el('span', { class: 'lg-temu' }), 'temu antar LOCATION (tidak dinilai)'));
  }

  async function bukaPeta(up3, pen) {
    S.mapPen = pen || '';
    setView('peta', false);
    await muatUp3(up3);
  }

  const BATAS_TITIK_PETA = 100000;
  async function muatPotongan() {
    const d = S.pecah.penyulang.find((x) => x.pen === S.pecahPen);
    if (!d) return;
    S.mapPen = d.pen;
    $('#list-note').textContent = `Memuat temuan penyulang ${nmPen(d.pen) || '(tanpa penyulang)'}…`;
    let geo = S.cache.get(d.file);
    if (!geo) {
      try {
        // statis: potongan besar dibagi beberapa file (<25 MB per file Cloudflare), digabung lagi di sini
        const bagian = await Promise.all((d.files || [d.file]).map((f) => ambilJSON('data/' + f)));
        geo = bagian.length === 1 ? bagian[0] : { type: 'FeatureCollection', features: bagian.flatMap((b) => b.features || []) };
      } catch (e) { $('#list-note').textContent = `Gagal memuat temuan penyulang: ${e.message}`; return; }
      if (S.cache.size > 12) S.cache.delete(S.cache.keys().next().value);
      S.cache.set(d.file, geo);
    }
    S.geo = geo;
    S.ruleOn = null; S.selId = null; S.fit = true;
    if (S.jar && S.jar.up3 !== S.mapUp3) resetJaringan();
    gambarPeta();
    const info = `UP3 ini punya ${nf0.format(S.pecah.total)} temuan di ${S.pecah.penyulang.length} penyulang – peta menampilkan per penyulang (ganti di pilihan Penyulang).`;
    const ket = $('#list-note').textContent;
    $('#list-note').textContent = ket ? `${info} ${ket}` : info;
  }

  async function muatUp3(up3) {
    const daftar = (S.meta?.temuan || []).filter((d) => (d.layer || LAYER) === LAYER && (d.jml_titik > 0 || d.up3 === up3))
      .sort((a, b) => nmUp3(a.up3).localeCompare(nmUp3(b.up3), 'id'));
    if (!daftar.length) {
      $('#list-note').textContent = S.adaData ? 'Tidak ada temuan pada audit terakhir.' : 'Belum ada hasil audit.';
      $('#list-temuan').replaceChildren(); $('#filter-rule').replaceChildren();
      return;
    }
    const pilih = daftar.find((d) => d.up3 === up3) || daftar.slice().sort((a, b) => b.jml_titik - a.jml_titik)[0];
    S.mapUp3 = pilih.up3;
    const sel = $('#map-up3');
    sel.replaceChildren(...daftar.map((d) => el('option', { value: d.up3 }, `${nmUp3(d.up3)} (${nf0.format(d.jml_titik)})`)));
    sel.value = S.mapUp3;
    $('#list-note').textContent = 'Memuat temuan…';
    S.pecah = null;
    // Temuan sangat banyak (mis. SR ratusan ribu titik, file ratusan MB): browser tidak sanggup memuat
    // sekaligus, jadi peta memuat per penyulang dari potongan yang disiapkan server.
    if (((pilih.jml_titik || 0) > BATAS_TITIK_PETA && S.api) || (STATIS && pilih.statis_index)) {
      $('#list-note').textContent = 'Temuan sangat banyak – menyiapkan potongan per penyulang (pertama kali bisa 1–2 menit)…';
      let idx;
      try { idx = STATIS ? await ambilJSON('data/' + pilih.statis_index) : await api(`/api/temuan_pecah?file=${encodeURIComponent(pilih.file)}`); } catch (e) { $('#list-note').textContent = `Gagal menyiapkan temuan: ${e.message}`; return; }
      S.pecah = { ...idx, file: pilih.file };
      const ada = idx.penyulang.find((d) => d.pen && d.pen === S.mapPen) || idx.penyulang.find((d) => d.pen) || idx.penyulang[0];
      S.pecahPen = ada ? ada.pen : '';
      const sp = $('#map-pen');
      sp.replaceChildren(el('option', { value: '', disabled: '' }, `Semua (${nf0.format(idx.total)} temuan – terlalu banyak, pilih penyulang)`),
        ...idx.penyulang.slice().sort((a, b) => nmPen(a.pen).localeCompare(nmPen(b.pen), 'id'))
          .map((d) => el('option', { value: d.pen || '__KOSONG__' }, `${d.pen ? nmLengkap('PENYULANG', d.pen) : '(tanpa penyulang)'} · ${nf0.format(d.n)}`)));
      sp.value = S.pecahPen || '__KOSONG__';
      S.geoTgl = pilih.tanggal_run;
      await muatPotongan();
      return;
    }
    let geo = S.cache.get(pilih.file);
    if (!geo) {
      try { geo = await ambilJSON('data/' + pilih.file); } catch (e) { $('#list-note').textContent = `Gagal memuat ${pilih.file}: ${e.message}`; return; }
      S.cache.set(pilih.file, geo);
    }
    S.geo = geo;
    S.geoTgl = pilih.tanggal_run;
    const pens = [...new Set(geo.features.map((f) => f.properties.penyulang))].sort((a, b) => nmPen(a).localeCompare(nmPen(b), 'id'));
    if (S.mapPen && !pens.includes(S.mapPen)) S.mapPen = '';
    const sp = $('#map-pen');
    sp.replaceChildren(el('option', { value: '' }, 'Semua'), ...pens.map((p) => el('option', { value: p }, nmLengkap('PENYULANG', p))));
    sp.value = S.mapPen;
    S.ruleOn = null; S.selId = null; S.fit = true;
    if (S.jar && S.jar.up3 !== S.mapUp3) resetJaringan();
    gambarPeta();
  }

  const adalahTm = (p) => typeof p.oid === 'string' && p.oid.startsWith('TM-');
  const teksTm = (t) => String(t || '').replace(/\bSR\b/g, 'STLTM').replace(/\bJTR\b/g, 'JTM');
  const judulFitur = (p) => { const j = p.judul || judulRule(p.rule); return adalahTm(p) ? teksTm(j) : j; };

  // ---------- Contents peta (seperti panel Contents ArcGIS Pro) ----------
  const JAR = {
    APP: { nama: 'APP', z: 16, tipe: 'titik', gaya: { radius: 2.8, color: '#0B6E68', weight: 1, fillColor: '#19B5AA', fillOpacity: 1 } },
    TRAFO: { nama: 'Trafo', z: 13, tipe: 'titik', gaya: { radius: 4.5, color: '#7A4A00', weight: 1.2, fillColor: '#F5A623', fillOpacity: 1 } },
    SR: { nama: 'SR', z: 16, tipe: 'garis', gaya: { color: '#64748B', weight: 1.1, opacity: 0.9 } },
    JTR: { nama: 'JTR', z: 14, tipe: 'garis', gaya: { color: '#1F6FEB', weight: 1.8, opacity: 0.95 } },
    GARDU: { nama: 'Gardu', z: 15, tipe: 'poligon', gaya: { color: '#B7791F', weight: 1, fillColor: '#F6C766', fillOpacity: 0.3 } },
    MVCABLE: { nama: 'MVCABLE', z: 11, tipe: 'garis', gaya: { color: '#7B2CBF', weight: 3, dashArray: '6 4', opacity: 0.95 } },
    JTM: { nama: 'JTM', z: 11, tipe: 'garis', gaya: { color: '#E11D48', weight: 2.4, opacity: 0.95 } },
  };
  const URUT_JAR = ['APP', 'TRAFO', 'SR', 'JTR', 'GARDU', 'MVCABLE', 'JTM'];
  const DEF_JAR = { JTM: ['JTM', 'MVCABLE', 'TRAFO'], JTR: ['JTR', 'TRAFO', 'GARDU'], SR: ['SR', 'JTR', 'APP'], APP: ['APP', 'SR', 'JTR'] };
  function stJar() {
    if (!S.jar) S.jar = { on: new Set(DEF_JAR[LAYER] || []), ubah: false, lyr: {}, key: {}, st: {}, ctrl: {}, up3: S.mapUp3, buka: true };
    return S.jar;
  }
  function simbol(def) {
    const g = def.gaya;
    const svg = (isi) => { const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); n.setAttribute('viewBox', '0 0 22 14'); n.setAttribute('class', 'ct-sym'); n.innerHTML = isi; return n; };
    if (def.tipe === 'titik') return svg(`<circle cx="11" cy="7" r="${Math.min(5, g.radius + 1)}" fill="${g.fillColor}" stroke="${g.color}" stroke-width="1"/>`);
    if (def.tipe === 'poligon') return svg(`<rect x="4" y="2" width="14" height="10" rx="1.5" fill="${g.fillColor}" fill-opacity=".6" stroke="${g.color}"/>`);
    return svg(`<line x1="2" y1="7" x2="20" y2="7" stroke="${g.color}" stroke-width="${Math.max(1.5, g.weight)}" ${g.dashArray ? `stroke-dasharray="${g.dashArray.replace(' ', ',')}"` : ''} stroke-linecap="round"/>`);
  }
  function resetJaringan() {
    const j = stJar();
    for (const k of Object.keys(j.lyr)) { if (j.lyr[k]) S.map.removeLayer(j.lyr[k]); }
    for (const c of Object.values(j.ctrl)) c?.abort();
    j.lyr = {}; j.key = {}; j.st = {}; j.ctrl = {}; j.fitur = {}; j.up3 = S.mapUp3;
    jadwalJaringan();
  }
  function jadwalJaringan() {
    clearTimeout(S.jarTimer);
    S.jarTimer = setTimeout(muatJaringan, 350);
  }
  function popupJar(lapis, p) {
    const baris = Object.entries(p).filter(([k]) => k !== 'oid');
    if ((lapis === 'JTR' || lapis === 'JTM') && S.aliran) {
      const al = ALIRAN(lapis);
      const k = al?.kunci === 'id' ? (p.ID ?? p.id) : p.oid;
      const a = al && k != null ? al.arah[String(k)] : undefined;
      baris.unshift(['ARAH ALIRAN', a === undefined ? `belum ada (audit ${lapis} ulang)` : arahTeks(a, lapis)]);
    }
    return `<div class="pop"><b>${JAR[lapis].nama}</b> <span class="note">OID ${p.oid}</span>${baris.length ? '<table>' + baris.map(([k, v]) =>
      `<tr><th>${k}</th><td>${String(v).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</td></tr>`).join('') + '</table>' : ''}</div>`;
  }
  async function muatJaringan() {
    if (STATIS) return;
    if (!S.map || S.view !== 'peta' || !S.mapUp3) return;
    const j = stJar();
    if (j.up3 !== S.mapUp3) { resetJaringan(); return; }
    const z = S.map.getZoom();
    const b = S.map.getBounds().pad(0.15);
    const bbox = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v, i) => (i < 2 ? Math.floor(v * 1000) : Math.ceil(v * 1000)) / 1000);
    for (const lapis of URUT_JAR) {
      const def = JAR[lapis];
      if (!j.on.has(lapis) || z < def.z) {
        if (j.lyr[lapis]) { S.map.removeLayer(j.lyr[lapis]); j.lyr[lapis] = null; }
        j.ctrl[lapis]?.abort(); j.key[lapis] = null;
        j.st[lapis] = j.on.has(lapis) ? { t: 'skala' } : null;
        continue;
      }
      const key = `${S.mapUp3}|${lapis}|${bbox.join(',')}`;
      if (j.key[lapis] === key) continue;
      const lamaKey = j.key[lapis];
      if (lamaKey && j.lyr[lapis] && j.bbox?.[lapis]) {   // kotak baru masih di dalam kotak lama yang lengkap -> tidak perlu muat
        const [w, s0, e, n] = j.bbox[lapis];
        if (!j.st[lapis]?.terpotong && bbox[0] >= w && bbox[1] >= s0 && bbox[2] <= e && bbox[3] <= n) continue;
      }
      j.ctrl[lapis]?.abort();
      const ctrl = new AbortController();
      j.ctrl[lapis] = ctrl;
      j.key[lapis] = key;
      j.st[lapis] = { t: 'muat' };
      gambarContents();
      (async () => {
        try {
          const r = await fetch(`api/jaringan?up3=${encodeURIComponent(S.mapUp3)}&lapis=${lapis}&bbox=${bbox.join(',')}&batas=${lapis === 'SR' || lapis === 'APP' ? 20000 : 15000}`, { signal: ctrl.signal });
          const d = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
          if (ctrl.signal.aborted) return;
          if (d.error) { j.st[lapis] = { t: d.tidak_ada ? 'tidak_ada' : 'error', pesan: d.error }; j.key[lapis] = null; gambarContents(); return; }
          if (j.lyr[lapis]) S.map.removeLayer(j.lyr[lapis]);
          j.lyr[lapis] = L.geoJSON(d, {
            renderer: def.tipe === 'poligon' ? S.jarRenderPoli : S.jarRender,
            pane: def.tipe === 'poligon' ? 'jarPoligon' : 'jaringan',
            style: () => def.gaya,
            pointToLayer: (f, ll) => L.circleMarker(ll, { ...def.gaya, renderer: S.jarRender, pane: 'jaringan' }),
            onEachFeature: (f, lyr) => lyr.bindPopup(() => popupJar(lapis, f.properties), { maxWidth: 340 }),
          }).addTo(S.map);
          j.bbox = j.bbox || {};
          j.bbox[lapis] = bbox;
          j.fitur = j.fitur || {};
          j.fitur[lapis] = d.features;
          if (lapis === 'JTR' || lapis === 'JTM') setTimeout(gambarPanah, 0);
          j.st[lapis] = { t: 'ok', n: d.jumlah ?? d.features.length, terpotong: d.terpotong };
        } catch (e) {
          if (e.name === 'AbortError') return;
          j.st[lapis] = { t: 'error', pesan: e.message }; j.key[lapis] = null;
        }
        gambarContents();
      })();
    }
    gambarContents();
  }
  function gambarContents() {
    const box = $('#contents');
    if (!box || !S.map) return;
    const j = stJar();
    const z = S.map.getZoom();
    const cb = (on, fn) => { const c = el('input', { type: 'checkbox', onchange: (e) => fn(e.target.checked) }); c.checked = on; return c; };
    const ketJar = (lapis) => {
      const st = j.st[lapis];
      if (!j.on.has(lapis)) return '';
      if (z < JAR[lapis].z) return `perbesar peta (skala ≥ ${JAR[lapis].z})`;
      if (!st || st.t === 'muat') return 'memuat…';
      if (st.t === 'ok') return st.terpotong ? `${nf0.format(st.n)}+ · perbesar utk semua` : `${nf0.format(st.n)} fitur`;
      if (st.t === 'tidak_ada') return 'tidak ada di data UP3 ini';
      return st.pesan || 'gagal';
    };
    const kelasJar = (lapis) => { const st = j.st[lapis]; return st?.t === 'error' ? 'gagal' : st?.t === 'muat' ? 'muat' : ''; };
    const temuanLi = LI();
    const isi = [
      el('div', { class: 'ct-grup' }, `Temuan audit ${temuanLi.nama}`),
      el('label', { class: 'ct-row' }, cb(S.tampilTitik !== false, (v) => { S.tampilTitik = v; v ? S.lyrTitik?.addTo(S.map) : S.lyrTitik && S.map.removeLayer(S.lyrTitik); gambarContents(); }),
        (() => { const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); n.setAttribute('viewBox', '0 0 22 14'); n.setAttribute('class', 'ct-sym'); n.innerHTML = `<circle cx="7" cy="7" r="4.5" fill="${KAT_WARNA.Topologi}" stroke="#fff" stroke-width="1.5"/><circle cx="15" cy="7" r="4.5" fill="${KAT_WARNA.Atribut}" stroke="#fff" stroke-width="1.5"/>`; return n; })(),
        el('span', { class: 'ct-n' }, 'Titik temuan')),
      el('label', { class: 'ct-row' }, cb(S.tampilRuas !== false, (v) => { S.tampilRuas = v; v ? S.lyrRuas?.addTo(S.map) : S.lyrRuas && S.map.removeLayer(S.lyrRuas); gambarContents(); }),
        simbol({ tipe: 'garis', gaya: { color: KAT_WARNA.Geometri, weight: 4 } }), el('span', { class: 'ct-n' }, `${temuanLi.Unit} bermasalah`)),
      ...(S.adaAliran || ALIRAN('JTR') || ALIRAN('JTM') ? [el('label', { class: `ct-row ${z < 17 ? 'redup' : ''}` }, cb(S.tampilArah !== false, (v) => { S.tampilArah = v; gambarPanah(); gambarContents(); }),
        el('span', { class: 'ct-sym lg-ik' }, '➤'), el('span', { class: 'ct-n' }, 'Arah aliran'), el('small', { class: 'ct-ket' }, z < 17 ? 'perbesar peta (skala ≥ 17)' : ''))] : []),
      ...(LAYER === 'JTR' || LAYER === 'JTM' ? [el('label', { class: `ct-row ${z < 18 ? 'redup' : ''}` }, cb(S.tampilLabel !== false, (v) => { S.tampilLabel = v; gambarPanah(); gambarContents(); }),
        el('span', { class: 'ct-sym lg-lb' }, 'Aa'), el('span', { class: 'ct-n' }, 'Label ID & LOCATION'), el('small', { class: 'ct-ket' }, z < 18 ? 'perbesar peta (skala ≥ 18)' : ''))] : []),
      ...(S.infoN ? [el('label', { class: 'ct-row' }, cb(S.tampilInfo !== false, (v) => { S.tampilInfo = v; gambarPeta(); }),
        el('span', { class: 'ct-sym lg-temu' }), el('span', { class: 'ct-n' }, S.infoR49 !== false ? 'Temu antar LOCATION (R49, tidak dinilai)' : 'Keterangan (tidak dinilai)'), el('small', { class: 'ct-ket' }, nf0.format(S.infoN)))] : []),
      ...(STATIS ? [] : [el('div', { class: 'ct-grup' }, `Jaringan · ${S.mapUp3 ? nmUp3(S.mapUp3) : '—'}`)]),
      ...(STATIS ? [] : URUT_JAR).map((lapis) => el('label', { class: `ct-row ${j.on.has(lapis) && z < JAR[lapis].z ? 'redup' : ''} ${kelasJar(lapis)}`, title: j.st[lapis]?.pesan || '' },
        cb(j.on.has(lapis), (v) => { v ? j.on.add(lapis) : j.on.delete(lapis); j.ubah = true; muatJaringan(); }),
        simbol(JAR[lapis]), el('span', { class: 'ct-n' }, JAR[lapis].nama),
        el('small', { class: 'ct-ket' }, ketJar(lapis)))),
      el('div', { class: 'ct-grup' }, 'Peta dasar'),
      ...[['jalan', 'Peta jalan'], ['satelit', 'Citra satelit'], ['kosong', 'Tanpa peta dasar']].map(([k, t]) => {
        const r = el('input', { type: 'radio', name: 'ct-basemap', onchange: () => {
          for (const [nm, lyr] of Object.entries(S.basemap)) if (nm !== 'aktif' && lyr) S.map.removeLayer(lyr);
          if (S.basemap[k]) S.basemap[k].addTo(S.map);
          S.basemap.aktif = k; gambarContents();
        } });
        r.checked = S.basemap.aktif === k;
        return el('label', { class: 'ct-row' }, r, el('span', { class: 'ct-n' }, t));
      }),
    ];
    box.classList.toggle('tutup', !j.buka);
    box.replaceChildren(
      el('button', { type: 'button', class: 'ct-head', 'aria-expanded': String(j.buka), onclick: () => { j.buka = !j.buka; gambarContents(); } },
        el('span', { class: 'ct-ik', 'aria-hidden': 'true' }, '☰'), el('b', {}, 'Contents'), el('span', { class: 'ct-z' }, `skala ${z}`)),
      j.buka ? el('div', { class: 'ct-isi' }, ...isi) : null);
  }

  // ---------- unduh laporan temuan (Excel & PDF, dibuat di browser) ----------
  const LIB_UNDUH = {
    xlsx: ['https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'],
    jspdf: ['https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'],
    autotable: ['https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.2/dist/jspdf.plugin.autotable.min.js'],
  };
  const MAKS_PDF = 3000;
  function muatSkrip(daftar) {
    return new Promise((ok, gagal) => {
      const coba = (i) => {
        if (i >= daftar.length) { gagal(new Error('pustaka tidak bisa dimuat (cek koneksi internet)')); return; }
        const sc = document.createElement('script');
        sc.src = daftar[i]; sc.async = true;
        sc.onload = () => ok(); sc.onerror = () => { sc.remove(); coba(i + 1); };
        document.head.append(sc);
      };
      coba(0);
    });
  }
  async function siapLib(jenis) {
    if (jenis === 'xlsx' && !window.XLSX) await muatSkrip(LIB_UNDUH.xlsx);
    if (jenis === 'pdf') {
      if (!window.jspdf) await muatSkrip(LIB_UNDUH.jspdf);
      if (!window.jspdf?.jsPDF?.API?.autoTable) await muatSkrip(LIB_UNDUH.autotable);
    }
  }
  function dataUnduh() {
    const u = S.unduh || { titik: [], on: new Set() };
    const titik = u.titik.filter((f) => !u.on || u.on.has(f.properties.rule))
      .slice().sort((a, b) => nmPen(a.properties.penyulang).localeCompare(nmPen(b.properties.penyulang), 'id')
        || ruleNum(a.properties.rule) - ruleNum(b.properties.rule) || (a.properties.oid - b.properties.oid));
    const li = LI();
    const perRule = d3.rollups(titik, (v) => ({ n: v.length, aset: new Set(v.map((f) => f.properties.oid)).size }), (f) => f.properties.rule)
      .map(([r, x]) => ({ rule: r, judul: judulRule(r), kategori: infoRule(r).kategori || '', ...x }))
      .sort((a, b) => KAT_URUT.indexOf(a.kategori) - KAT_URUT.indexOf(b.kategori) || ruleNum(a.rule) - ruleNum(b.rule));
    const perPen = d3.rollups(titik, (v) => ({ n: v.length, aset: new Set(v.map((f) => f.properties.oid)).size,
      top: d3.rollups(v, (w) => w.length, (f) => f.properties.rule).sort((a, b) => b[1] - a[1])[0] }), (f) => f.properties.penyulang)
      .map(([p, x]) => ({ pen: p, ...x })).sort((a, b) => b.n - a.n);
    const run = (S.runs || []).filter((r) => (r.layer || 'JTR') === LAYER && String(r.up3) === String(S.mapUp3))
      .sort((a, b) => String(a.tanggal_run).localeCompare(String(b.tanggal_run))).at(-1);
    return {
      titik, perRule, perPen, li, run,
      up3: judulUp3(S.mapUp3), kodeUp3: S.mapUp3, pen: S.mapPen ? nmLengkap('PENYULANG', S.mapPen) : 'Semua penyulang',
      tgl: S.geoTgl, dibuat: new Date(),
      filterRule: u.on && u.titik.length && u.on.size < new Set(u.titik.map((f) => f.properties.rule)).size,
    };
  }
  const namaBerkas = (d, ext) => `Temuan_${LAYER}_${String(d.up3).replace(/[^A-Za-z0-9]+/g, '_')}${S.mapPen ? '_' + String(S.mapPen).replace(/[^A-Za-z0-9]+/g, '_') : ''}_${d.tgl || 'audit'}.${ext}`;
  const fmtBuat = (t) => t.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
  const koord = (f) => f.geometry?.coordinates || [null, null];
  // ---- cakupan unduhan: semua layer UP3 ini, atau hanya yang tampil di peta ----
  const cakupanUnduh = () => (STATIS ? 'tampil' : ($('#unduh-cakupan')?.value || 'semua'));
  function layerUp3(up3) {
    const ada = new Set((S.meta?.temuan || []).filter((t) => String(t.up3) === String(up3)).map((t) => t.layer || 'JTR'));
    for (const r of S.runs || []) if (String(r.up3) === String(up3)) ada.add(r.layer || 'JTR');
    return URUT_LAYER.filter((l) => ada.has(l));
  }
  function rulesTerfilter() {
    const u = S.unduh;
    if (!u?.on || !u.titik.length) return [];
    const semua = new Set(u.titik.map((f) => f.properties.rule));
    return u.on.size < semua.size ? [...u.on] : [];
  }
  function infoUnduh() {
    const sem = cakupanUnduh() === 'semua';
    const lay = sem ? layerUp3(S.mapUp3) : [LAYER];
    const d = S.unduh ? dataUnduh() : null;
    $('#unduh-ket').textContent = sem ? `Laporan ${judulUp3(S.mapUp3)}` : `Unduh ${nf0.format(d?.titik.length || 0)} temuan yang tampil`;
    $('#unduh-ket').title = sem ? `Layer: ${lay.join(', ')}` : `${d?.up3 || ''} · ${d?.pen || ''}${d?.filterRule ? ' · sebagian jenis masalah' : ''}`;
    const kosong = !S.mapUp3 || !lay.length || (!sem && !d?.titik.length);
    $('#btn-xlsx').disabled = kosong; $('#btn-pdf').disabled = kosong;
    const g = $('#btn-gdb'); if (g) g.disabled = !S.mapUp3 || !layerUp3(S.mapUp3).length;
  }
  $('#unduh-cakupan')?.addEventListener('change', infoUnduh);

  function pemicuUnduh(url, nama) {
    const a = el('a', { href: url, download: nama || '' });
    document.body.append(a); a.click(); a.remove();
  }

  // ---------- Excel: dibuat server (lengkap, bergaya, header/footer cetak) ----------
  async function unduhExcel() {
    const st = $('#unduh-st');
    const sem = cakupanUnduh() === 'semua';
    const badan = sem ? { up3: S.mapUp3, layer: 'SEMUA' }
      : { up3: S.mapUp3, layer: LAYER, pen: S.mapPen || '', rules: rulesTerfilter() };
    const besar = (sem ? layerUp3(S.mapUp3) : [LAYER]).some((l) => l === 'SR' || l === 'APP');
    st.textContent = `Menyiapkan Excel di server${besar ? ' (SR/APP bisa 1–3 menit)' : ''}…`;
    $('#btn-xlsx').disabled = true;
    const t0 = Date.now();
    const jam = setInterval(() => { st.textContent = `Menyiapkan Excel… ${Math.round((Date.now() - t0) / 1000)} dtk`; }, 1000);
    try {
      let r;
      try {
        if (STATIS) throw new TypeError('statis');
        const res = await fetch('api/siapkan_excel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(badan) });
        r = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        if (!res.ok && (res.status === 404 || /Tidak dikenal/.test(r.error || ''))) r = { lokal: true };
        else if (!res.ok) throw new Error(r.error || `HTTP ${res.status}`);
      } catch (e) {
        if (e instanceof TypeError) r = { lokal: true }; else throw e;
      }
      if (r.lokal) {
        if (sem) throw new Error('laporan semua layer butuh server audit (jalankan_web.bat).');
        clearInterval(jam);
        await unduhExcelLokal();
        return;
      }
      pemicuUnduh(r.url, r.nama);
      st.textContent = `Excel siap: ${nf0.format(r.total || 0)} temuan${r.dipakai_ulang ? ' (berkas yang sudah ada)' : ''}.`;
    } catch (e) {
      st.textContent = `Gagal membuat Excel: ${e.message}`;
    } finally {
      clearInterval(jam);
      infoUnduh();
    }
  }

  // cadangan tanpa server: Excel sederhana dari temuan yang tampil (dibuat di browser)
  async function unduhExcelLokal() {
    const st = $('#unduh-st');
    st.textContent = 'Menyiapkan Excel (tanpa server)…';
    await siapLib('xlsx');
    const d = dataUnduh();
    const X = window.XLSX;
    const wb = X.utils.book_new();
    const kol = ['No', 'UP3', 'ULP', 'Penyulang', 'LOCATION', 'DESCRIPTION', 'OID', 'Kode', 'Jenis masalah', 'Kategori', 'Keterangan', 'Latitude', 'Longitude'];
    const det = [[`Laporan Temuan Audit ${d.li.nama} — ${d.up3} — ${d.pen}`], [`Electricity Connectivity · PLN UID Jawa Tengah · tanggal audit ${d.tgl || '-'} · dibuat ${fmtBuat(d.dibuat)}`], [], kol];
    d.titik.forEach((f, i) => {
      const p = f.properties; const [lon, lat] = koord(f);
      det.push([i + 1, nmUp3(p.up3), p.ulp, nmPen(p.penyulang), p.location || '', p.description || '', p.oid, p.rule,
        p.judul || judulRule(p.rule), p.kategori, p.keterangan || '', lat, lon]);
    });
    const ws = X.utils.aoa_to_sheet(det);
    ws['!cols'] = [6, 18, 8, 16, 22, 22, 9, 7, 46, 10, 70, 11, 11].map((w) => ({ wch: w }));
    ws['!autofilter'] = { ref: `A4:M${det.length}` };
    X.utils.book_append_sheet(wb, ws, 'Temuan');
    X.writeFile(wb, namaBerkas(d, 'xlsx'), { compression: true });
    st.textContent = `Excel dibuat di browser: ${nf0.format(d.titik.length)} temuan (format lengkap butuh server).`;
  }

  async function logoDataUrl() {
    try {
      const img = new Image();
      img.src = 'img/logo_pln.png';
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return { url: c.toDataURL('image/png'), r: img.naturalWidth / img.naturalHeight };
    } catch (e) { return null; }
  }

  // ---------- PDF: ringkasan + pedoman perbaikan (manual book) ----------
  let PEDOMAN = null;
  async function muatPedoman() {
    if (!PEDOMAN) {
      try { PEDOMAN = await ambilJSON('pedoman_perbaikan.json'); } catch (e) { PEDOMAN = { umum: [], rule: [] }; }
    }
    return PEDOMAN;
  }
  const NAMA_LAYER = { JTM: 'Jaringan Tegangan Menengah', JTR: 'Jaringan Tegangan Rendah', SR: 'Sambungan Rumah (STL TR)', APP: 'APP / Pelanggan' };
  const UNIT_LAYER = { JTM: 'ruas', JTR: 'ruas', SR: 'SR', APP: 'APP' };
  const PRIOR_KAT = { Topologi: 1, Geometri: 2, Atribut: 3, Elektris: 4 };
  const rgb = (hex) => { const h = String(hex || '#4A5565').replace('#', ''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
  const pdfTeks = (s) => String(s ?? '').replace(/[→⇒]/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/²/g, '2').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, '...');

  function ringkasPdf(up3, layer, pen, rulesSaja) {
    const tglMeta = (S.meta?.temuan || []).find((t) => (t.layer || 'JTR') === layer && String(t.up3) === String(up3))?.tanggal_run;
    const tgl = tglMeta || d3.max((S.penAll || []).filter((r) => r.layer === layer && String(r.up3) === String(up3)), (r) => r.tanggal_run);
    if (!tgl) return null;
    const pens = (S.penAll || []).filter((r) => r.layer === layer && String(r.up3) === String(up3) && r.tanggal_run === tgl);
    const ruleRows = (S.ruleAll || []).filter((r) => r.layer === layer && String(r.up3) === String(up3) && r.tanggal_run === tgl
      && (!pen || r.penyulang === pen) && (!rulesSaja?.length || rulesSaja.includes(r.rule)));
    const run = (S.runs || []).find((r) => (r.layer || 'JTR') === layer && String(r.up3) === String(up3) && r.tanggal_run === tgl) || {};
    let jml = run.jml_aset, bad = run.aset_bermasalah, skor = run.skor;
    if (pen) {
      const p = pens.find((r) => r.penyulang === pen);
      jml = p?.jml_aset ?? 0; bad = p?.aset_bermasalah ?? 0; skor = p?.skor;
    }
    const perRule = d3.rollups(ruleRows, (v) => d3.sum(v, (r) => r.jml_masalah), (r) => r.rule)
      .map(([rule, n]) => {
        const info = (S.meta?.rules || []).find((x) => (x.layer || 'JTR') === layer && x.rule === rule) || {};
        return { rule, n, judul: info.judul || rule, kategori: info.kategori || '', field: info.field || '' };
      })
      .sort((a, b) => (PRIOR_KAT[a.kategori] || 9) - (PRIOR_KAT[b.kategori] || 9) || b.n - a.n);
    const utama = d3.rollup(ruleRows, (v) => d3.greatest(v, (r) => r.jml_masalah)?.rule, (r) => r.penyulang);
    const penBuruk = pens.filter((r) => r.aset_bermasalah > 0 && (!pen || r.penyulang === pen))
      .sort((a, b) => a.skor - b.skor || b.aset_bermasalah - a.aset_bermasalah).slice(0, 10)
      .map((r) => ({ ...r, utama: utama.get(r.penyulang) || '' }));
    return { layer, tgl, jml, bad, skor, perRule, penBuruk, nPen: pens.length };
  }

  async function unduhPdf() {
    const st = $('#unduh-st');
    st.textContent = 'Menyiapkan PDF…';
    try {
      await siapLib('pdf');
      const ped = await muatPedoman();
      const sem = cakupanUnduh() === 'semua';
      const up3 = S.mapUp3;
      const pen = sem ? '' : (S.mapPen || '');
      const rulesSaja = sem ? [] : rulesTerfilter();
      const layers = (sem ? layerUp3(up3) : [LAYER]);
      const data = layers.map((l) => ringkasPdf(up3, l, pen, rulesSaja)).filter(Boolean);
      if (!data.length) throw new Error('belum ada hasil audit untuk UP3 ini');
      const katalog = new Map((ped.rule || []).map((r) => [`${r.layer}|${r.kode}`, r]));
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
      const M = 14, LB = W - 2 * M;
      const biru = [10, 111, 168], tua = [15, 46, 71], abu = [90, 104, 122];
      const logo = await logoDataUrl();
      const dibuat = new Date();
      const judulDok = 'Laporan Ringkas & Pedoman Perbaikan Data GIS';
      const cakupan = sem ? `Semua layer (${layers.join(', ')})` : `${LAYER}${pen ? ' · penyulang ' + nmLengkap('PENYULANG', pen) : ''}${rulesSaja.length ? ' · rule ' + rulesSaja.join(', ') : ''}`;
      let y = 0;
      const halamanBaru = () => { doc.addPage(); y = 20; };
      const butuh = (h) => { if (y + h > H - 16) halamanBaru(); };
      const tulis = (teks, { size = 9.5, bold = false, warna = tua, x = M, lebar = LB, jarak = 1.35 } = {}) => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...warna);
        const baris = doc.splitTextToSize(pdfTeks(teks), lebar);
        const tinggi = baris.length * size * 0.3528 * jarak;
        butuh(tinggi);
        doc.text(baris, x, y + size * 0.3528);
        y += tinggi;
        return tinggi;
      };
      const judulSeksi = (teks) => {
        butuh(16);
        y += 3;
        doc.setFillColor(...biru); doc.rect(M, y, 2.2, 7, 'F');
        tulis(teks, { size: 13, bold: true, x: M + 5 });
        y += 2;
      };

      // ---- kop halaman 1 ----
      doc.setFillColor(...biru); doc.rect(0, 0, W, 34, 'F');
      doc.setFillColor(255, 200, 0); doc.rect(0, 34, W, 1.4, 'F');
      if (logo) { doc.setFillColor(255, 255, 255); doc.roundedRect(M, 7, 18 * logo.r + 3, 20, 2, 2, 'F'); doc.addImage(logo.url, 'PNG', M + 1.5, 8, 18 * logo.r, 18); }
      const x0 = logo ? M + 18 * logo.r + 8 : M;
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(judulDok, x0, 15);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5);
      doc.text(pdfTeks(`${judulUp3(up3)} · ${cakupan}`), x0, 22);
      doc.setFontSize(8.5); doc.text(`Electricity Connectivity · PLN UID Jawa Tengah · dibuat ${fmtBuat(dibuat)}`, x0, 28);
      y = 42;

      // ---- kartu skor per layer ----
      const nK = data.length, gap = 4, wK = (LB - gap * (nK - 1)) / nK;
      data.forEach((d, i) => {
        const x = M + i * (wK + gap);
        const warna = d.skor == null ? abu : d.skor < 80 ? [180, 35, 24] : d.skor < 95 ? [180, 83, 9] : [30, 122, 70];
        doc.setFillColor(243, 247, 251); doc.roundedRect(x, y, wK, 30, 2, 2, 'F');
        doc.setFillColor(...warna); doc.rect(x, y, 1.6, 30, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...tua); doc.text(d.layer, x + 5, y + 6.5);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(...abu);
        doc.text(doc.splitTextToSize(NAMA_LAYER[d.layer], wK - 8)[0], x + 5, y + 10.5);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...warna);
        doc.text(d.skor != null ? `${nf1.format(d.skor)}%` : '–', x + 5, y + 20);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.2); doc.setTextColor(...abu);
        doc.text(doc.splitTextToSize(`${nf0.format(d.bad || 0)} dari ${nf0.format(d.jml || 0)} ${UNIT_LAYER[d.layer]} bermasalah`, wK - 8)[0], x + 5, y + 24.5);
        doc.text(`audit ${fTgl(d.tgl)}`, x + 5, y + 28);
      });
      y += 36;
      tulis('Skor = persentase aset yang lolos semua pengecekan pada audit terakhir. Merah < 80%, oranye < 95%, hijau >= 95%.', { size: 7.8, warna: abu });
      y += 2;

      // ---- prioritas perbaikan (gabungan semua layer) ----
      const gayaTabel = { fontSize: 8, cellPadding: 1.5, textColor: [34, 55, 75], lineColor: [226, 232, 240], lineWidth: 0.1 };
      const kepala = { fillColor: tua, textColor: 255, fontStyle: 'bold', fontSize: 8 };
      const selHal = [];
      const semuaRule = data.flatMap((d) => d.perRule.map((r) => ({ ...r, layer: d.layer, persen: d.jml ? (100 * r.n) / d.jml : null })));
      judulSeksi('Prioritas perbaikan');
      tulis('Urut kategori (Topologi -> Geometri -> Atribut -> Elektris), lalu jumlah aset terdampak. Perbaikan topologi sering ikut menghapus temuan lain.', { size: 8, warna: abu });
      y += 1;
      doc.autoTable({
        startY: y, margin: { left: M, right: M, top: 20, bottom: 16 },
        head: [['Layer', 'Kode', 'Jenis masalah', 'Kategori', 'Aset', '% aset', 'Hal.']],
        body: semuaRule.slice(0, 40).map((r) => [r.layer, r.rule, pdfTeks(r.judul), r.kategori, nf0.format(r.n), r.persen != null ? `${nf1.format(r.persen)}%` : '', '']),
        headStyles: kepala, styles: gayaTabel, alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: { 0: { cellWidth: 12, fontStyle: 'bold' }, 1: { cellWidth: 12, fontStyle: 'bold' }, 3: { cellWidth: 20 },
          4: { cellWidth: 18, halign: 'right' }, 5: { cellWidth: 15, halign: 'right' }, 6: { cellWidth: 11, halign: 'center' } },
        didParseCell: (h) => { if (h.section === 'body' && h.column.index === 3) h.cell.styles.textColor = rgb(KAT_WARNA[h.cell.raw]); },
        didDrawCell: (h) => {
          if (h.section !== 'body' || h.column.index !== 6) return;
          const r = semuaRule[h.row.index];
          selHal.push({ kunci: `${r.layer}|${r.rule}`, page: doc.getCurrentPageInfo().pageNumber, x: h.cell.x, y: h.cell.y, w: h.cell.width, h: h.cell.height });
        },
      });
      y = doc.lastAutoTable.finalY + 4;
      if (semuaRule.length > 40) tulis(`+${semuaRule.length - 40} jenis masalah lain (lihat Excel).`, { size: 7.8, warna: abu });
      if (!semuaRule.length) tulis('Tidak ada temuan pada cakupan ini.', { size: 9 });

      // ---- penyulang yang perlu perhatian ----
      for (const d of data) {
        if (!d.penBuruk.length) continue;
        butuh(30);
        judulSeksi(`Penyulang perlu perhatian · ${d.layer}`);
        doc.autoTable({
          startY: y, margin: { left: M, right: M, top: 20, bottom: 16 },
          head: [['Penyulang', 'ULP', 'Skor', `${UNIT_LAYER[d.layer]} bermasalah`, 'Masalah utama']],
          body: d.penBuruk.map((r) => [pdfTeks(nmLengkap('PENYULANG', r.penyulang)), pdfTeks(nmUlp(r.ulp)), `${nf1.format(r.skor)}%`,
            `${nf0.format(r.aset_bermasalah)} / ${nf0.format(r.jml_aset)}`,
            r.utama ? pdfTeks(`${r.utama} ${((S.meta?.rules || []).find((x) => (x.layer || 'JTR') === d.layer && x.rule === r.utama) || {}).judul || ''}`) : '']),
          headStyles: kepala, styles: gayaTabel, alternateRowStyles: { fillColor: [248, 250, 252] },
          columnStyles: { 0: { cellWidth: 34 }, 1: { cellWidth: 34 }, 2: { cellWidth: 14, halign: 'right' }, 3: { cellWidth: 26, halign: 'right' } },
        });
        y = doc.lastAutoTable.finalY + 4;
      }

      // ---- pedoman perbaikan ----
      halamanBaru();
      doc.setFillColor(...tua); doc.rect(0, 10, W, 16, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(255, 255, 255);
      doc.text('PEDOMAN PERBAIKAN', M, 20.5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text('Manual perbaikan data per jenis temuan', W - M, 20.5, { align: 'right' });
      y = 32;
      judulSeksi('Alur kerja perbaikan');
      (ped.umum || []).forEach((t, i) => {
        butuh(10);
        doc.setFillColor(...biru); doc.circle(M + 2.6, y + 2.3, 2.4, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(255, 255, 255); doc.text(String(i + 1), M + 2.6, y + 3.3, { align: 'center' });
        tulis(t, { size: 9, x: M + 8, lebar: LB - 8 });
        y += 1.8;
      });
      const halRule = new Map();
      for (const d of data) {
        halamanBaru();
        judulSeksi(`${d.layer} — ${NAMA_LAYER[d.layer]}`);
        tulis(`Audit ${fTgl(d.tgl)} · skor ${d.skor != null ? nf1.format(d.skor) + '%' : '-'} · ${nf0.format(d.bad || 0)} dari ${nf0.format(d.jml || 0)} ${UNIT_LAYER[d.layer]} bermasalah.`, { size: 8.5, warna: abu });
        y += 2;
        const adaTemuan = d.perRule;
        if (!adaTemuan.length) tulis('Tidak ada temuan pada layer ini.', { size: 9 });
        for (const r of adaTemuan) {
          const k = katalog.get(`${d.layer}|${r.rule}`) || { arti: r.judul, sebab: '', langkah: [], kolom: '', kolom_db: '' };
          const warna = rgb(KAT_WARNA[r.kategori]);
          butuh(34);
          halRule.set(`${d.layer}|${r.rule}`, doc.getNumberOfPages());
          const yAwal = y;
          // judul blok
          doc.setFillColor(...warna); doc.roundedRect(M, y, 14, 6.5, 1.2, 1.2, 'F');
          doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(255, 255, 255); doc.text(r.rule, M + 7, y + 4.5, { align: 'center' });
          doc.setTextColor(...tua); doc.setFontSize(10.5);
          const judulBaris = doc.splitTextToSize(pdfTeks(r.judul), LB - 60);
          doc.text(judulBaris, M + 17, y + 4.6);
          doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...warna);
          doc.text(`${nf0.format(r.n)} ${UNIT_LAYER[d.layer]}${d.jml ? ` (${nf1.format((100 * r.n) / d.jml)}%)` : ''}`, W - M, y + 4.5, { align: 'right' });
          doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...abu);
          doc.text(r.kategori, W - M, y + 8.3, { align: 'right' });
          y += Math.max(9, judulBaris.length * 4.6 + 3);
          const label = (lbl, isi) => {
            if (!isi) return;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(8.3); doc.setTextColor(...abu);
            butuh(5); doc.text(lbl, M + 4, y + 3);
            tulis(isi, { size: 8.8, x: M + 34, lebar: LB - 34 });
            y += 1.2;
          };
          label('Artinya', k.arti);
          label('Penyebab umum', k.sebab);
          if (k.langkah?.length) {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(8.3); doc.setTextColor(...abu);
            butuh(5); doc.text('Langkah perbaikan', M + 4, y + 3);
            k.langkah.forEach((s, i) => {
              doc.setFont('helvetica', 'bold'); doc.setFontSize(8.8); doc.setTextColor(...biru);
              butuh(5); doc.text(`${i + 1}.`, M + 34, y + 3.1);
              tulis(s, { size: 8.8, x: M + 39, lebar: LB - 39 });
              y += 0.6;
            });
            y += 0.8;
          }
          label('Atribut terkait', k.kolom);
          label('Kolom database', k.kolom_db ? `${k.kolom_db} (berisi keterangan temuan; kosong = lolos)` : '');
          // garis pemisah
          doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.3); doc.line(M, y + 1.5, W - M, y + 1.5);
          if (doc.getNumberOfPages() === halRule.get(`${d.layer}|${r.rule}`)) { doc.setFillColor(...warna); doc.rect(M - 3, yAwal, 0.9, y - yAwal, 'F'); }
          y += 5;
        }
        // rule lain yang dicek tanpa temuan
        const dicek = (S.meta?.rules || []).filter((x) => (x.layer || 'JTR') === d.layer && !adaTemuan.some((r) => r.rule === x.rule));
        if (dicek.length && !rulesSaja.length) {
          butuh(20);
          tulis('Pengecekan lain pada layer ini (tidak ada temuan):', { size: 8.5, bold: true, warna: abu });
          doc.autoTable({
            startY: y + 1, margin: { left: M, right: M, top: 20, bottom: 16 },
            body: dicek.sort((a, b) => ruleNum(a.rule) - ruleNum(b.rule)).map((x) => [x.rule, pdfTeks(x.judul), 'Lolos']),
            styles: { ...gayaTabel, fontSize: 7.6, textColor: abu }, columnStyles: { 0: { cellWidth: 12, fontStyle: 'bold' }, 2: { cellWidth: 14, textColor: [30, 122, 70] } },
          });
          y = doc.lastAutoTable.finalY + 4;
        }
      }

      // nomor halaman pedoman di kolom "Hal." tabel prioritas
      for (const c of selHal) {
        const hal = halRule.get(c.kunci);
        if (!hal) continue;
        doc.setPage(c.page);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...biru);
        doc.text(String(hal), c.x + c.w / 2, c.y + c.h / 2 + 1.2, { align: 'center' });
        doc.link(c.x, c.y, c.w, c.h, { pageNumber: hal });
      }
      // kepala & kaki halaman
      const n = doc.getNumberOfPages();
      for (let i = 1; i <= n; i++) {
        doc.setPage(i);
        if (i > 1) {
          doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...abu);
          doc.text(pdfTeks(`${judulDok} · ${judulUp3(up3)}`), M, 8);
          doc.text(pdfTeks(cakupan), W - M, 8, { align: 'right' });
          doc.setDrawColor(226, 232, 240); doc.line(M, 9.5, W - M, 9.5);
        }
        doc.setDrawColor(226, 232, 240); doc.line(M, H - 11, W - M, H - 11);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(120, 130, 145);
        doc.text('Electricity Connectivity · PLN UID Jawa Tengah', M, H - 6.5);
        doc.text(`Halaman ${i} dari ${n}`, W - M, H - 6.5, { align: 'right' });
      }
      const nama = `Pedoman_Perbaikan_${String(judulUp3(up3)).replace(/[^A-Za-z0-9]+/g, '_')}_${sem ? 'SEMUA_LAYER' : LAYER}${pen ? '_' + pen.replace(/[^A-Za-z0-9]+/g, '_') : ''}_${data.map((d) => d.tgl).sort().at(-1)}.pdf`;
      doc.save(nama);
      st.textContent = `PDF dibuat: ringkasan ${data.length} layer + pedoman ${semuaRule.length} jenis temuan (${n} halaman).`;
    } catch (e) {
      st.textContent = `Gagal membuat PDF: ${e.message}`;
    }
  }
  // ---------- GDB: titik & garis bermasalah + keterangan, seluruh layer UP3 (dibuat server lewat arcpy) ----------
  // Diunduh lewat alamat yang dibuka LANGSUNG saat tombol diklik (frame tersembunyi), sehingga Chrome
  // menyimpannya ke folder Downloads sebagai unduhan biasa, berapa lama pun server menyiapkannya.
  // Isi GDB: temuan saja (cepat) atau lengkap = semua feature + status audit (diingat per browser)
  const KUNCI_ISI_GDB = 'ec_jateng_isi_gdb';
  function gdbLengkap() { return $('#gdb-isi-lengkap')?.checked || false; }
  function aturIsiGdb() {
    const l = gdbLengkap();
    try { localStorage.setItem(KUNCI_ISI_GDB, l ? 'lengkap' : 'temuan'); } catch (e) { /* abaikan */ }
    const sub = $('#btn-gdb small'); if (sub) sub.textContent = l ? 'Semua feature' : 'Titik & garis';
    const sub2 = $('#btn-gdb-semua small'); if (sub2) sub2.textContent = l ? '1 zip · semua feature per UP3' : '1 file zip · satu GDB per UP3';
    $('#btn-gdb')?.setAttribute('title', l
      ? 'GDB lengkap: SEMUA feature JTM, JTR, SR, APP (+ MVCABLE, Trafo, Gardu) dengan kolom AUDIT_STATUS (LOLOS / BERMASALAH), rule & keterangan. Dibuat otomatis setiap audit.'
      : 'GDB: titik & garis bermasalah seluruh layer UP3 ini, dengan kode rule dan keterangan kesalahan (buka di ArcGIS / QGIS)');
  }
  try { if (localStorage.getItem(KUNCI_ISI_GDB) === 'lengkap' && $('#gdb-isi-lengkap')) $('#gdb-isi-lengkap').checked = true; } catch (e) { /* abaikan */ }
  document.querySelectorAll('input[name="gdb-isi"]').forEach((r) => r.addEventListener('change', aturIsiGdb));
  aturIsiGdb();

  function unduhGdb() {
    const st = $('#unduh-st');
    if (!S.mapUp3) return;
    const besar = layerUp3(S.mapUp3).some((l) => l === 'SR' || l === 'APP');
    const lengkap = gdbLengkap();
    let f = $('#frame-unduh');
    if (!f) { f = el('iframe', { id: 'frame-unduh', title: 'unduhan', style: { display: 'none' } }); document.body.append(f); }
    const t0 = Date.now();
    const tulis = () => {
      st.textContent = `Menyiapkan GDB ${lengkap ? 'lengkap (semua feature + status) ' : ''}${judulUp3(S.mapUp3)}${lengkap ? '' : besar ? ' (SR/APP bisa beberapa menit)' : ''}… ${Math.round((Date.now() - t0) / 1000)} dtk. ` +
        'Setelah siap, file langsung masuk ke folder Downloads (lihat ikon unduhan Chrome).';
    };
    tulis();
    clearInterval(S.jamGdb);
    S.jamGdb = setInterval(tulis, 1000);
    setTimeout(() => clearInterval(S.jamGdb), 4 * 3600 * 1000);
    // frame hanya "selesai dimuat" bila server mengirim pesan galat (unduhan tidak memicu load)
    f.onload = () => {
      let t = '';
      try { t = f.contentDocument?.body?.innerText || ''; } catch (e) { t = ''; }
      if (!t) return;
      clearInterval(S.jamGdb);
      let pesan = t;
      try { pesan = JSON.parse(t).error || t; } catch (e) { /* teks biasa */ }
      st.textContent = `Gagal membuat GDB: ${String(pesan).slice(0, 300)}`;
    };
    const tanda = String(Date.now());
    const nama = judulUp3(S.mapUp3);
    const cek = setInterval(() => {
      if (!document.cookie.split('; ').includes(`gdb_siap=${tanda}`)) return;
      clearInterval(cek); clearInterval(S.jamGdb);
      st.textContent = `GDB ${lengkap ? 'lengkap ' : ''}${nama} sudah diunduh ke folder Downloads (${Math.round((Date.now() - t0) / 1000)} dtk).` +
        (lengkap ? ' Buka README di dalam zip untuk cek jumlah aset vs hasil audit.' : '');
    }, 1000);
    setTimeout(() => clearInterval(cek), 4 * 3600 * 1000);
    f.src = `api/unduh_gdb?up3=${encodeURIComponent(S.mapUp3)}&tanda=${tanda}${lengkap ? '&lengkap=1' : ''}`;
  }
  // GDB semua UP3: satu zip, isinya satu folder .gdb per UP3. Progres per UP3 dibaca dari server.
  function unduhGdbSemua() {
    const st = $('#unduh-st');
    const btn = $('#btn-gdb-semua');
    let f = $('#frame-unduh-semua');
    if (!f) { f = el('iframe', { id: 'frame-unduh-semua', title: 'unduhan GDB semua UP3', style: { display: 'none' } }); document.body.append(f); }
    const t0 = Date.now();
    const tanda = String(Date.now());
    const lengkap = gdbLengkap();
    btn.disabled = true;
    const lama = (d) => { const m = Math.floor(d / 60), x = d % 60; return m ? `${m} mnt ${x} dtk` : `${x} dtk`; };
    let prog = {};
    const tulis = () => {
      const dtk = Math.round((Date.now() - t0) / 1000);
      const bagian = prog.tahap === 'gabung' ? 'Menggabungkan jadi satu zip'
        : prog.n ? `UP3 ${prog.i} dari ${prog.n} · ${prog.nama || ''}` : 'Memulai…';
      const pct = prog.tahap === 'gabung' ? 100 : prog.n ? Math.round(((prog.i - 1) / prog.n) * 100) : 0;
      st.replaceChildren(
        el('div', { class: 'unduh-prog-teks' }, el('b', {}, bagian), el('span', {}, lama(dtk))),
        el('div', { class: 'unduh-prog' }, el('span', { style: { width: `${pct}%` } })),
        el('div', { class: 'unduh-prog-ket' }, lengkap
          ? 'GDB lengkap yang sudah dibuat saat audit dikemas jadi satu zip; UP3 yang belum punya dicatat di README.'
          : 'GDB yang sudah ada dipakai ulang; file masuk ke Downloads setelah siap.'));
    };
    const selesai = (teks) => { clearInterval(jam); clearInterval(cek); btn.disabled = false; st.textContent = teks; };
    const jam = setInterval(async () => {
      try { prog = await (await fetch('api/gdb_progres', { cache: 'no-store' })).json(); } catch (e) { /* abaikan */ }
      if (document.cookie.split('; ').includes(`gdb_siap=${tanda}`)) return;
      tulis();
    }, 2000);
    tulis();
    const cek = setInterval(() => {
      if (!document.cookie.split('; ').includes(`gdb_siap=${tanda}`)) return;
      selesai(`GDB ${lengkap ? 'lengkap ' : ''}semua UP3${prog.n ? ` (${prog.n} UP3)` : ''} sudah diunduh ke folder Downloads (${lama(Math.round((Date.now() - t0) / 1000))}).`);
    }, 1000);
    f.onload = () => {
      let t = '';
      try { t = f.contentDocument?.body?.innerText || ''; } catch (e) { t = ''; }
      if (!t) return;
      let pesan = t;
      try { pesan = JSON.parse(t).error || t; } catch (e) { /* teks biasa */ }
      selesai(`Gagal membuat GDB semua UP3: ${String(pesan).slice(0, 300)}`);
    };
    f.src = `api/unduh_gdb?up3=semua&tanda=${tanda}${lengkap ? '&lengkap=1' : ''}`;
  }
  $('#btn-gdb-semua')?.addEventListener('click', unduhGdbSemua);
  $('#btn-gdb')?.addEventListener('click', unduhGdb);
  $('#btn-xlsx').addEventListener('click', unduhExcel);
  $('#btn-pdf').addEventListener('click', unduhPdf);

  // ---------- parameter pengecekan: layer input & kolom yang dipakai tiap cek ----------
  const PARAM = {
    JTR: {
      layer: [['JTR', 'diperiksa'], ['Trafo', 'titik pangkal, LOCATION & kapasitas gardu'], ['Gardu', 'acuan LOCATION'],
        ['SR & APP', 'beban pelanggan (daya kontrak) utk KHA & jatuh tegangan']],
      cek: {
        R1: [['JTR', 'Trafo', 'Gardu'], ['LOCATION']], R29: [['JTR'], []], R30: [['JTR', 'Trafo'], []],
        R35: [['JTR', 'Trafo'], ['LOCATION']], R42: [['JTR'], ['PENYULANG', 'LOCATION']], R43: [['JTR', 'Trafo'], []],
        R31: [['JTR', 'Trafo'], []], R34: [['JTR'], ['DESCRIPTION']], R27: [['JTR', 'Gardu'], ['LOCATION']],
        R44: [['JTR'], ['Shape_Length']], R45: [['JTR'], ['TYPE_JTR']], R46: [['JTR'], ['UKURAN_PENGHANTAR_TR']],
        R47: [['JTR', 'Trafo'], ['FASA', 'POSISI_FASA', 'LOCATION']],
        R48: [['JTR'], ['STATUS', 'BAHAN_KONDUKTOR', 'HANTARAN_NETRAL', 'SIRKUIT', 'VOLTAGE_LEVEL', '…']],
        R49: [['JTR', 'Trafo'], ['LOCATION']], R50: [['JTR', 'SR', 'APP', 'Trafo'], ['TYPE_JTR', 'UKURAN_PENGHANTAR_TR', 'DAYA_KONTRAK', 'POSISI_FASA', 'KAPASITAS_TRAFO']],
        R51: [['JTR', 'SR', 'APP', 'Trafo'], ['TYPE_JTR', 'UKURAN_PENGHANTAR_TR', 'FASA', 'DAYA_KONTRAK', 'Shape_Length']],
        R52: [['JTR', 'Trafo'], ['UKURAN_PENGHANTAR_TR']],
      },
    },
    SR: {
      layer: [['SR', 'diperiksa'], ['JTR', 'sumber sambungan'], ['APP', 'ujung sambungan'], ['Trafo / Gardu', 'pengisi penyulang lewat LOCATION']],
      cek: {
        S1: [['SR', 'JTR'], []], S2: [['SR', 'APP'], []], S3: [['SR', 'JTR', 'APP'], []], S4: [['SR'], []],
        S5: [['SR'], ['Shape_Length']], S6: [['SR', 'JTR'], ['LOCATION']],
        S7: [['SR', 'APP'], ['Shape_Length']], S8: [['SR', 'APP'], ['ID_PELANGGAN']],
        S9: [['SR'], ['JENIS_STLTR', 'UKURAN_PENGHANTAR_TR']], S10: [['SR', 'JTR'], ['FASA', 'POSISI_FASA']],
        S11: [['SR'], ['TYPE_STL', 'STATUS', 'BAHAN_KONDUKTOR', 'HANTARAN_NETRAL', '…']],
      },
    },
    APP: {
      layer: [['APP', 'diperiksa'], ['SR', 'penyambung'], ['JTR', 'asal penyulang'], ['Trafo / Gardu', 'pengisi penyulang lewat LOCATION']],
      cek: {
        A1: [['APP', 'SR'], []], A2: [['APP'], ['FASA']], A3: [['APP', 'SR'], ['LOCATION']],
        A4: [['APP'], ['ID_PELANGGAN']], A5: [['APP'], ['ID_PELANGGAN']], A6: [['APP'], ['DAYA_KONTRAK']],
        A7: [['APP'], ['DAYA_KONTRAK', 'FASA', 'POSISI_FASA']], A8: [['APP', 'SR', 'JTR'], ['FASA', 'POSISI_FASA']],
        A9: [['APP', 'SR', 'JTR'], ['POSISI_FASA', 'LOCATION']],
        A10: [['APP'], ['AMPERE_MCB', 'BOX_APP', 'JENIS_LAYANAN', 'MERK_kWh', 'STATUS', '…']],
      },
    },
    JTM: {
      layer: [['JTM', 'diperiksa'], ['MVCABLE', 'pangkal (root) dari GI'], ['Trafo', 'beban hilir (KHA)'],
        ['Switching / Jointing / Terminasi / GI', 'penghubung konektivitas (bila ada)']],
      cek: {
        M1: [['JTM', 'MVCABLE'], []], M2: [['JTM', 'MVCABLE'], []], M3: [['JTM'], []], M4: [['JTM', 'MVCABLE'], []],
        M5: [['JTM'], []], M6: [['JTM'], []], M7: [['JTM'], ['Shape_Length']], M8: [['JTM'], ['DESCRIPTION']],
        M9: [['JTM'], ['DESCRIPTION']], M10: [['JTM'], ['PANJANG_HANTARAN']], M11: [['JTM'], ['JENIS_JTM']],
        M12: [['JTM'], ['UKURAN_PENGHANTAR_TM']], M13: [['JTM'], ['FASA']], M14: [['JTM'], ['POSISI_FASA']],
        M15: [['JTM'], ['FASA', 'POSISI_FASA']], M16: [['JTM'], ['FASA']], M17: [['JTM'], ['UKURAN_PENGHANTAR_TM']],
        M18: [['JTM', 'Trafo'], ['JENIS_JTM', 'UKURAN_PENGHANTAR_TM', 'KAPASITAS_TRAFO']],
      },
    },
  };

  function gambarParameter(titik) {
    const box = $('#param-isi');
    if (!box) return;
    const def = PARAM[LAYER];
    const rules = (S.meta?.rules || []).filter((r) => (r.layer || LAYER) === LAYER)
      .sort((a, b) => KAT_URUT.indexOf(a.kategori) - KAT_URUT.indexOf(b.kategori) || ruleNum(a.rule) - ruleNum(b.rule));
    const jml = d3.rollup(titik, (v) => v.length, (f) => f.properties.rule);
    const run = (S.runs || []).filter((r) => (r.layer || 'JTR') === LAYER && String(r.up3) === String(S.mapUp3))
      .sort((a, b) => String(a.tanggal_run).localeCompare(String(b.tanggal_run))).at(-1);
    const lolos = rules.filter((r) => !jml.get(r.rule)).length;
    $('#param-ring').textContent = `${def ? def.layer.length + ' layer · ' : ''}${rules.length} cek · ${lolos} lolos`;
    const atur = [];
    if (run?.mode) atur.push(`mode sentuhan ${run.mode}`);
    if (LAYER === 'JTR' && run?.radius_r43_m != null) atur.push(`radius sambungan ujung ${nf1.format(run.radius_r43_m)} m`);
    if (LAYER === 'JTR') atur.push('segmen mikro < 0,5 m', 'domain atribut SKDIR 449 (TYPE_JTR NFA2X-T/NYFGbY/A3C/BCC, penampang 10–240 mm²)',
      'beban = daya kontrak × 0,5 (maks 80% kVA trafo)', 'jatuh tegangan ≤ 15%', 'KHA & R/X: library_konduktor.json');
    if (LAYER === 'SR') atur.push('SR pendek < 1 m', 'SR panjang > 100 m', 'ID pelanggan 12 digit', 'domain atribut SKDIR 449 (JENIS_STLTR NFA2X-T/NYFGBY/CU)');
    if (LAYER === 'APP') atur.push('ID pelanggan 12 digit', 'daya kontrak sesuai domain SKDIR 449', '≥ 10.600 VA = 3 fasa', '≤ 5.500 VA = 1 fasa', 'domain atribut SKDIR 449');
    if (LAYER === 'JTM') atur.push('segmen pendek < 3 m', 'selisih panjang > 50%', 'snap 0,5 m', 'KHA per jenis & penampang kabel (SINCAL PLNStandardLib v22.5)');
    if (run?.tanggal_run) atur.push(`audit ${run.tanggal_run}`);
    box.replaceChildren(
      def ? el('div', { class: 'prm-sub' }, 'Layer yang dipakai') : null,
      def ? el('ul', { class: 'prm-layer' }, ...def.layer.map(([n, peran], i) =>
        el('li', { class: i === 0 ? 'utama' : '' }, el('b', {}, n), el('span', {}, peran)))) : null,
      atur.length ? el('div', { class: 'prm-atur' }, atur.join(' · ')) : null,
      el('div', { class: 'prm-sub' }, `Pengecekan (${rules.length})`),
      el('ul', { class: 'prm-cek' }, ...rules.map((r) => {
        const n = jml.get(r.rule) || 0;
        const [lyr, kol] = def?.cek?.[r.rule] || [[], []];
        return el('li', { class: n ? 'ada' : 'lolos', title: r.deskripsi || r.judul },
          el('span', { class: 'prm-kode', style: { borderColor: warnaKat(r.kategori), color: warnaKat(r.kategori) } }, r.rule),
          el('div', { class: 'prm-teks' },
            el('span', {}, r.judul || r.rule),
            (lyr.length || kol.length) ? el('div', { class: 'prm-tag' },
              ...lyr.map((x) => el('i', { class: 'lyr' }, x)), ...kol.map((x) => el('i', { class: 'kol' }, x))) : null),
          el('span', { class: 'prm-n' }, n ? nf0.format(n) : '✓'));
      })),
      el('p', { class: 'note prm-ket' }, el('i', { class: 'lyr' }, 'layer'), ' dibandingkan · ', el('i', { class: 'kol' }, 'kolom'),
        ' yang dibaca · ✓ = tidak ada temuan', S.mapPen ? ` di penyulang ${nmPen(S.mapPen)}` : '', '.'));
  }

  function gambarCek(titik) {
    const hit = d3.rollups(titik, (v) => v.length, (f) => f.properties.rule).sort((a, b) => b[1] - a[1] || ruleNum(a[0]) - ruleNum(b[0]));
    if (!S.ruleOn) S.ruleOn = new Set(hit.map(([r]) => r));
    $('#filter-rule').replaceChildren(...hit.map(([r, n]) => {
      const info = infoRule(r);
      const cb = el('input', { type: 'checkbox', value: r, onchange: (e) => { e.target.checked ? S.ruleOn.add(r) : S.ruleOn.delete(r); gambarPeta(); } });
      cb.checked = S.ruleOn.has(r);
      return el('label', { title: `${r} · ${info.deskripsi || ''}` }, cb,
        el('span', { class: 'sw', style: { background: warnaKat(info.kategori), margin: '3px 0 0', flex: 'none' } }),
        el('span', {}, judulRule(r)), el('span', { class: 'n' }, nf0.format(n)));
    }));
  }

  function gambarPeta() {
    initPeta();
    const fs = S.geo ? S.geo.features.filter((f) => !S.mapPen || f.properties.penyulang === S.mapPen) : [];
    const titik = fs.filter((f) => f.properties.jenis === 'titik');
    gambarCek(titik);
    gambarParameter(titik);
    S.unduh = { titik, on: S.ruleOn };
    infoUnduh();
    const on = S.ruleOn;
    const titikOn = titik.filter((f) => on.has(f.properties.rule));
    const ruasOn = fs.filter((f) => f.properties.jenis === 'ruas' && f.properties.rules.split(', ').some((r) => on.has(r)));
    if (S.lyrRuas) S.map.removeLayer(S.lyrRuas);
    if (S.lyrTitik) S.map.removeLayer(S.lyrTitik);
    S.markers.clear();
    S.lyrRuas = L.geoJSON({ type: 'FeatureCollection', features: ruasOn }, {
      style: (f) => ({ color: warnaKat(f.properties.kategori), weight: 4, opacity: 0.75 }),
      onEachFeature: (f, lyr) => lyr.bindPopup(() => popupRuas(f.properties), { maxWidth: 360 }),
    });
    if (S.tampilRuas !== false) S.lyrRuas.addTo(S.map);
    S.lyrTitik = L.geoJSON({ type: 'FeatureCollection', features: titikOn }, {
      pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 7, color: '#FFFFFF', weight: 2, fillColor: warnaKat(f.properties.kategori), fillOpacity: 1 }),
      onEachFeature: (f, lyr) => {
        lyr.bindPopup(() => popupTitik(f.properties, lyr.getLatLng()), { maxWidth: 360 });
        lyr.on('click', () => { S.selId = f.properties.id; tandaiDaftar(); });
        S.markers.set(f.properties.id, lyr);
      },
    });
    if (S.tampilTitik !== false) S.lyrTitik.addTo(S.map);
    gambarAliran(fs, on, ruasOn);
    muatAliran();
    gambarContents();
    S.titikTampil = titikOn;
    $('#m-tampil').textContent = nf0.format(titikOn.length);
    $('#m-total').textContent = `dari ${nf0.format(titik.length)} temuan di ${S.mapPen ? nmPen(S.mapPen) : judulUp3(S.mapUp3)} · audit ${fTgl(S.geoTgl)}`;
    gambarDaftar(titikOn);
    if (S.fit) {
      S.fit = false;
      const b = L.featureGroup([S.lyrRuas, S.lyrTitik]).getBounds();
      if (b.isValid()) S.map.fitBounds(b, { padding: [30, 30], maxZoom: 18 });
    }
  }

  function gambarDaftar(titikOn) {
    const urut = titikOn.slice().sort((a, b) => nmPen(a.properties.penyulang).localeCompare(nmPen(b.properties.penyulang), 'id') || ruleNum(a.properties.rule) - ruleNum(b.properties.rule));
    $('#list-temuan').replaceChildren(...urut.slice(0, MAKS_DAFTAR).map((f) => {
      const p = f.properties;
      return el('button', { type: 'button', 'data-id': p.id, 'aria-pressed': String(S.selId === p.id), onclick: () => pilihTemuan(p.id) },
        el('span', { class: 'dot', style: { background: warnaKat(p.kategori), color: warnaKat(p.kategori) } }),
        el('span', {},
          el('div', { class: 't1' }, judulFitur(p)),
          el('div', { class: 't2' }, `${nmPen(p.penyulang)} · OID ${p.oid}`)));
    }));
    $('#list-note').textContent = urut.length > MAKS_DAFTAR
      ? `Menampilkan ${MAKS_DAFTAR} dari ${nf0.format(urut.length)} temuan. Pilih penyulang untuk mempersempit.`
      : (urut.length ? '' : 'Tidak ada temuan untuk filter ini.');
  }

  function tandaiDaftar() {
    document.querySelectorAll('#list-temuan button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === S.selId)));
  }

  function pilihTemuan(id) {
    const m = S.markers.get(id);
    if (!m) return;
    S.selId = id; tandaiDaftar();
    S.map.setView(m.getLatLng(), Math.max(S.map.getZoom(), 18));
    m.openPopup();
  }

  const dl = (pasangan) => el('dl', { class: 'pp-dl' }, ...pasangan.filter(([, v]) => v !== '' && v != null).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))]));

  function tombolSalin(oid) {
    const b = el('button', { type: 'button' }, 'Salin query OID');
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(`OBJECTID = ${oid}`); b.textContent = 'Tersalin'; } catch (e) { b.textContent = `OBJECTID = ${oid}`; }
    });
    return b;
  }

  function popupTitik(p, ll) {
    const lat = ll.lat.toFixed(7), lon = ll.lng.toFixed(7);
    const info = infoRule(p.rule);
    return el('div', {},
      el('div', { class: 'pp-head' }, `${p.layer || LAYER}${adalahTm(p) ? ' · STLTM (pelanggan TM)' : ''} · ${p.kategori}`),
      el('div', { class: 'pp-title' }, judulFitur(p)),
      el('p', { class: 'pp-ket' }, p.keterangan),
      info.deskripsi ? el('p', { class: 'pp-rule' }, `Aturan: ${info.deskripsi}`) : null,
      dl([['Penyulang', nmLengkap('PENYULANG', p.penyulang)], ['ULP', nmLengkap('ULP', p.ulp)], ['UP3', nmLengkap('UP3', p.up3)],
        ['OID', p.oid], ['LOCATION', p.location], ['DESCRIPTION', p.description],
        ['Arah aliran', arahTeks(arahFitur(p), p.layer || LAYER)], ['Kolom di GDB', p.field || info.field || p.rule], ['Koordinat', `${lat}, ${lon}`]]),
      rincianCincin(p),
      catatanHulu(p),
      el('div', { class: 'pp-act' },
        el('a', { href: `https://www.google.com/maps?q=${lat},${lon}`, target: '_blank', rel: 'noopener' }, 'Google Maps'),
        tombolSalin(p.oid)));
  }

  function popupRuas(p) {
    const daftar = String(p.rules || '').split(', ').filter(Boolean);
    return el('div', {},
      el('div', { class: 'pp-head' }, adalahTm(p) ? 'STLTM (pelanggan TM) bermasalah' : `Ruas ${p.layer || LAYER} bermasalah`),
      el('div', { class: 'pp-title' }, nmPen(p.penyulang)),
      el('ul', { class: 'pp-list' }, ...daftar.map((r) => el('li', {}, adalahTm(p) ? teksTm(judulRule(r)) : judulRule(r)))),
      dl([['OID', p.oid], ['ULP', nmLengkap('ULP', p.ulp)], ['LOCATION', p.location], ['DESCRIPTION', p.description], ['Arah aliran', arahTeks(arahFitur(p), p.layer || LAYER)]]),
      catatanHulu(p),
      el('div', { class: 'pp-act' }, tombolSalin(p.oid)));
  }

  function catatanHulu(p) {
    return p.isi_hulu
      ? el('p', { class: 'pp-rule' }, `${p.isi_hulu[0].toUpperCase()}${p.isi_hulu.slice(1)} kosong di GDB, ditampilkan dari Trafo/Gardu dengan LOCATION yang sama.`)
      : null;
  }

  // ======================= arah aliran & detail R49 di peta =======================
  const ARAH_TEKS = {
    1: 'searah urutan digitasi (dari trafo LOCATION-nya)', '-1': 'berlawanan urutan digitasi (dari trafo LOCATION-nya)',
    2: 'dua arah: aliran dari dua sisi bertemu di ruas ini (khas loop)', 0: 'tak tentu: ruas penutup lingkaran',
    x: 'tidak terjangkau dari trafo LOCATION-nya (tidak ada jalur ke trafo dgn LOCATION sama)',
  };
  const arahTeks = (a, lapis) => {
    if (a == null || a === '') return '';
    if (lapis === 'JTM') return ({ 1: 'searah urutan digitasi (dari pangkal penyulang)', '-1': 'berlawanan urutan digitasi (dari pangkal penyulang)', 2: 'dua arah: aliran dari dua sisi bertemu (loop)', 0: 'tak tentu: ruas penutup lingkaran', x: 'tidak terjangkau dari pangkal penyulang (MVCABLE/GI) dgn PENYULANG sama' })[String(a)] || String(a);
    return ARAH_TEKS[String(a)] || String(a);
  };
  const WARNA_LOC = ['#1D9E75', '#378ADD', '#D85A30', '#7F77DD', '#BA7517', '#D4537E', '#0F6E56', '#185FA5'];
  const warnaLoc = (loc) => { let h = 0; for (const c of String(loc || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return WARNA_LOC[h % WARNA_LOC.length]; };
  const adaPeran = (p, r) => (p.peran || []).includes(r);

  function gambarAliran(fs, on, ruasOn) {
    for (const k of ['lyrKonteks', 'lyrInfo', 'lyrSorot']) if (S[k]) { S.map.removeLayer(S[k]); S[k] = null; }
    const r49 = on.has('R49');
    const info = fs.filter((f) => f.properties.jenis === 'info');
    const kont = fs.filter((f) => {
      const p = f.properties;
      if (p.jenis !== 'konteks') return false;
      return (r49 && adaPeran(p, 'cincin')) || (S.tampilInfo !== false && adaPeran(p, 'temu'));
    });
    S.infoN = info.length;
    S.infoR49 = info.every((f) => f.properties.rule === 'R49');
    S.adaAliran = fs.some((f) => f.properties.arah != null);
    S.lyrKonteks = L.geoJSON({ type: 'FeatureCollection', features: kont }, {
      style: (f) => {
        const p = f.properties, cin = adaPeran(p, 'cincin');
        return { color: cin ? '#E24B4A' : warnaLoc(p.location), weight: cin ? 5 : 4, opacity: 0.9, dashArray: cin ? '8 6' : null };
      },
      onEachFeature: (f, lyr) => lyr.bindPopup(() => popupKonteks(f.properties), { maxWidth: 380 }),
    }).addTo(S.map);
    if (S.tampilInfo !== false && info.length) {
      S.lyrInfo = L.geoJSON({ type: 'FeatureCollection', features: info }, {
        pointToLayer: (f, ll) => L.marker(ll, { keyboard: false, icon: L.divIcon({ className: f.properties.tingkat === 'warning' ? 'ik-temu ik-warn' : 'ik-temu', html: '<span></span>', iconSize: [18, 18] }) }),
        onEachFeature: (f, lyr) => lyr.bindPopup(() => popupInfo(f.properties, lyr.getLatLng()), { maxWidth: 400 }),
      }).addTo(S.map);
    }
    const sudah = new Set();
    S.garisArah = [];
    for (const f of [...kont, ...(S.tampilRuas !== false ? ruasOn : [])]) {
      const k = f.properties.oid;
      if (sudah.has(k)) continue;
      sudah.add(k); S.garisArah.push(f);
    }
    gambarPanah();
  }

  async function muatAliran() {
    if (STATIS || !S.mapUp3) { S.aliran = null; return; }
    if (S.aliran?.up3 === S.mapUp3) return;
    const up3 = S.mapUp3;
    S.aliran = { up3, JTR: null, JTM: null };
    await Promise.all(['JTR', 'JTM'].map(async (lapis) => {
      try {
        const d = await ambilJSON(`data/aliran/${lapis.toLowerCase()}-${encodeURIComponent(up3)}.json?t=${Date.now()}`);
        if (S.aliran?.up3 === up3) S.aliran[lapis] = { arah: d.arah || {}, kunci: d.kunci || 'oid' };
      } catch (e) { /* belum ada: audit ulang layer itu dgn mesin terbaru */ }
    }));
    gambarPanah(); gambarContents();
  }
  const ALIRAN = (lapis) => S.aliran?.[lapis] || null;
  function arahFitur(p) {
    if (p.arah != null) return p.arah;
    const al = ALIRAN(p.layer || LAYER);
    if (!al) return undefined;
    const k = al.kunci === 'id' ? p.id_server : p.oid;
    return k != null ? al.arah[String(k)] : undefined;
  }

  function itemGaris() {
    // garis yang diberi panah/label: temuan + pendukung, lalu lapisan jaringan JTR/JTM yang tampil
    const hasil = [], sudah = new Set();
    for (const f of S.garisArah || []) {
      const p = f.properties, lp = p.layer || LAYER;
      sudah.add(`${lp}|${ALIRAN(lp)?.kunci === 'id' && p.id_server != null ? p.id_server : p.oid}`);
      hasil.push({ f, arah: arahFitur(p), oid: p.id_server ?? p.oid, idLabel: p.id_server != null ? 'ID' : 'OID', loc: p.location, warna: adaPeran(p, 'cincin') ? '#E24B4A' : p.jenis === 'konteks' ? warnaLoc(p.location) : warnaKat(p.kategori), cin: adaPeran(p, 'cincin') });
    }
    const j = S.jar;
    for (const lapis of ['JTR', 'JTM']) {
      if (!j?.lyr?.[lapis] || !j.fitur?.[lapis]) continue;
      for (const f of j.fitur[lapis]) {
        const pr = f.properties, id = pr.ID ?? pr.id;
        const al = ALIRAN(lapis);
        const kunci = al?.kunci === 'id' ? id : pr.oid;
        if (kunci != null && sudah.has(`${lapis}|${kunci}`)) continue;
        const a = al && kunci != null ? al.arah[String(kunci)] : undefined;
        hasil.push({ f, arah: a, oid: id ?? pr.oid, idLabel: id != null ? 'ID' : 'OID', loc: pr.LOCATION, warna: JAR[lapis].gaya.color, jar: lapis });
      }
    }
    return hasil;
  }

  function gambarPanah() {
    if (!S.map) return;
    if (S.lyrPanah) { S.map.removeLayer(S.lyrPanah); S.lyrPanah = null; }
    const z = S.map.getZoom();
    if (z < 17) return;
    const daftar = itemGaris();
    if (!daftar.length) return;
    const bb = S.map.getBounds().pad(0.1);
    const mk = [];
    if (S.tampilArah !== false) {
      let n = 0;
      luar: for (const it of daftar) {
        const a = it.arah;
        if (a == null || a === 'x') continue;
        const g = it.f.geometry;
        const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        const dua = a === 2 || a === 0;
        for (const part of parts) {
          for (let i = 0; i < part.length - 1; i += 1) {
            const A = L.latLng(part[i][1], part[i][0]), B = L.latLng(part[i + 1][1], part[i + 1][0]);
            const M = L.latLng((A.lat + B.lat) / 2, (A.lng + B.lng) / 2);
            if (!bb.contains(M)) continue;
            const pa = S.map.latLngToLayerPoint(A), pb = S.map.latLngToLayerPoint(B);
            if (pa.distanceTo(pb) < 28) continue;
            let deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
            if (a === -1) deg += 180;
            const kelas = dua ? 'dua' : it.cin ? 'cin' : it.jar === 'JTM' ? 'jar jtm' : it.jar ? 'jar' : '';
            mk.push(L.marker(M, { interactive: false, keyboard: false,
              icon: L.divIcon({ className: `ik-panah ${kelas}`, iconSize: [20, 20], html: `<span style="transform:rotate(${deg.toFixed(1)}deg)">${dua ? '⇄' : '➤'}</span>` }) }));
            n += 1;
            if (n >= 2500) break luar;
          }
        }
      }
    }
    if (S.tampilLabel !== false && z >= 18) {
      const teks = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      let n = 0;
      for (const it of daftar) {
        const g = it.f.geometry;
        const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        const part = parts.reduce((a, b) => (b.length > a.length ? b : a), parts[0] || []);
        if (part.length < 2) continue;
        const i = Math.floor((part.length - 1) / 2);
        const M = L.latLng((part[i][1] + part[i + 1][1]) / 2, (part[i][0] + part[i + 1][0]) / 2);
        if (!bb.contains(M)) continue;
        mk.push(L.marker(M, { interactive: false, keyboard: false,
          icon: L.divIcon({ className: `lb-jtr${it.jar ? ' jar' : ''}`, iconSize: null,
            html: `<span style="border-color:${it.warna}"><b>${it.jar ? `${it.jar} ` : ''}${it.idLabel || 'OID'} ${teks(it.oid)}</b>${teks(it.loc || '(LOCATION kosong)')}</span>` }) }));
        n += 1;
        if (n >= 400) break;
      }
    }
    S.lyrPanah = L.layerGroup(mk).addTo(S.map);
  }

  function sorotOid(oids) {
    if (S.lyrSorot) { S.map.removeLayer(S.lyrSorot); S.lyrSorot = null; }
    const set = new Set(oids.map(String));
    const fs = (S.geo?.features || []).filter((f) => (f.properties.jenis === 'konteks' || f.properties.jenis === 'ruas') && set.has(String(f.properties.oid)));
    if (!fs.length) return;
    S.lyrSorot = L.geoJSON({ type: 'FeatureCollection', features: fs }, { interactive: false, style: () => ({ color: '#FFD23F', weight: 11, opacity: 0.55 }) }).addTo(S.map);
    S.lyrSorot.bringToBack();
    const b = S.lyrSorot.getBounds();
    if (b.isValid()) S.map.fitBounds(b, { padding: [60, 60], maxZoom: 19 });
  }

  function popupKonteks(p) {
    const cin = adaPeran(p, 'cincin'), temu = adaPeran(p, 'temu');
    return el('div', {},
      el('div', { class: 'pp-head' }, `Ruas ${p.layer || LAYER} pendukung (bukan temuan)`),
      el('div', { class: 'pp-title' }, p.location || '(LOCATION kosong)'),
      cin ? el('p', { class: 'pp-ket' }, 'Bagian dari lingkaran (loop) di jaringan satu LOCATION. Ruas yang ditandai salah R49 adalah penutup lingkarannya; garis merah putus-putus = seluruh lingkaran.') : null,
      temu ? el('p', { class: 'pp-ket' }, 'Ruas ini bertemu JTR LOCATION lain di satu titik/tiang (keterangan, tidak dinilai). Panah = arah aliran dari trafo LOCATION-nya sendiri.') : null,
      dl([['Arah aliran', arahTeks(p.arah)], ['OID', p.oid], ['Penyulang', nmLengkap('PENYULANG', p.penyulang)], ['ULP', nmLengkap('ULP', p.ulp)], ['DESCRIPTION', p.description]]),
      el('div', { class: 'pp-act' }, tombolSalin(p.oid)));
  }

  function arahKeTitik(oid, a, ll) {
    if (a === 'x') return 'tidak terjangkau dari trafo LOCATION-nya';
    if (a === 2 || a === 0) return 'dua arah / tak tentu (cek loop)';
    const f = (S.geo?.features || []).find((x) => x.properties.oid === oid && (x.properties.jenis === 'konteks' || x.properties.jenis === 'ruas'));
    if (!f || (a !== 1 && a !== -1)) return arahTeks(a);
    const g = f.geometry, parts = g.type === 'LineString' ? [g.coordinates] : g.coordinates;
    const awal = parts[0][0], akhir = parts[parts.length - 1][parts[parts.length - 1].length - 1];
    const d = (c) => (c[1] - ll.lat) ** 2 + (c[0] - ll.lng) ** 2;
    const diAkhir = d(akhir) <= d(awal);
    return (a === 1) === diAkhir ? 'menuju titik ini ➤●' : 'keluar dari titik ini ●➤';
  }

  function popupInfo(p, ll) {
    const lat = ll.lat.toFixed(7), lon = ll.lng.toFixed(7);
    if (p.rule !== 'R49') {   // keterangan umum (mis. APP daya di luar SKDIR 449): ditandai, tidak dinilai
      return el('div', {},
        el('div', { class: 'pp-head' }, `${p.layer || ''} ${p.rule || ''} · keterangan · tidak dinilai`),
        el('div', { class: 'pp-title' }, p.judul || 'Keterangan'),
        el('p', { class: 'pp-ket' }, p.keterangan || ''),
        el('table', { class: 'pp-tab' },
          ...[['ID', p.id_server ?? p.oid], ['DESCRIPTION', p.description], ['LOCATION', p.location], ['Penyulang', p.penyulang]]
            .filter(([, v]) => v != null && v !== '').map(([k, v]) => el('tr', {}, el('th', {}, k), el('td', {}, String(v))))),
        el('div', { class: 'pp-act' },
          el('a', { href: `https://www.google.com/maps?q=${lat},${lon}`, target: '_blank', rel: 'noopener' }, 'Google Maps')));
    }
    const ruas = p.ruas || [];
    const sorot = el('button', { type: 'button' }, 'Sorot ruas yang bertemu');
    sorot.addEventListener('click', () => sorotOid(ruas));
    return el('div', {},
      el('div', { class: 'pp-head' }, 'R49 · keterangan · tidak dinilai'),
      el('div', { class: 'pp-title' }, p.judul || 'Titik temu JTR antar LOCATION'),
      el('p', { class: 'pp-ket' }, p.keterangan),
      el('table', { class: 'pp-tab' },
        el('tr', {}, el('th', {}, 'OID'), el('th', {}, 'LOCATION'), el('th', {}, 'Arah aliran')),
        ...ruas.map((o, i) => el('tr', {},
          el('td', {}, String(o)),
          el('td', {}, el('span', { class: 'sw', style: { background: warnaLoc((p.loc_ruas || [])[i]) } }), (p.loc_ruas || [])[i] || ''),
          el('td', {}, arahKeTitik(o, (p.arah_ruas || [])[i], ll))))),
      el('p', { class: 'pp-rule' }, 'Cara membaca: tiap warna = satu LOCATION; panah = arah aliran dari trafonya masing-masing (perbesar peta). Normalnya semua "menuju titik ini" (ujung jaringan bertemu di tiang). Aman bila kabel di titik ini tidak dijumper.'),
      el('div', { class: 'pp-act' },
        el('a', { href: `https://www.google.com/maps?q=${lat},${lon}`, target: '_blank', rel: 'noopener' }, 'Google Maps'),
        sorot));
  }

  function rincianCincin(p) {
    if (p.rule !== 'R49' || !p.cincin?.length) return null;
    const b = el('button', { type: 'button' }, 'Sorot seluruh lingkaran');
    b.addEventListener('click', () => sorotOid(p.cincin));
    return el('div', { class: 'pp-cincin' },
      el('p', { class: 'pp-ket' }, `Lingkaran terbentuk dari ${p.cincin.length} ruas dengan LOCATION yang sama. Ruas ini (OID ${p.oid}) adalah penutupnya: kedua ujungnya sudah teraliri dari trafo lewat jalur lain, jadi arah alirannya tidak jelas.`),
      el('p', { class: 'pp-rule' }, `Urutan ruas: ${p.cincin.join(' → ')}`),
      el('div', { class: 'pp-act' }, b));
  }

  // ======================= jalankan audit =======================
  async function api(path, body) {
    const url = String(path || '').replace(/^\/+/, '');
    const r = await fetch(url, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.perlu_login) { S.api && (S.api.peran = 'viewer'); aturAkses(); bukaMasuk(); }
      throw new Error(j.error || `${r.status}`);
    }
    return j;
  }

  // ---------- hak akses: viewer vs tim verifikator (UID penuh atau per-UP3) ----------
  const bisaAudit = () => !!S.api && (S.api.peran ? S.api.peran === 'verifikator' : true);
  const adalahAdminUid = () => bisaAudit() && (S.api?.admin_uid !== false);
  function aturAkses() {
    const verif = bisaAudit();
    $('#tab-audit').hidden = !verif;
    const akun = $('#akun');
    const pakaiLogin = !!S.api && (S.api.login_aktif || S.api.mode === 'akun');
    akun.hidden = !pakaiLogin;
    $('#btn-masuk').hidden = verif;
    $('#akun-info').hidden = !(verif && S.api?.mode === 'akun');
    $('#akun-nama').textContent = S.api?.nama || '';
    if (!verif && S.view === 'audit') setView('dashboard');
  }
  function bukaMasuk() {
    location.href = 'masuk.html';
  }
  $('#btn-masuk').addEventListener('click', bukaMasuk);
  $('#btn-keluar').addEventListener('click', async () => {
    try { await fetch('api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* abaikan */ }
    await cekServer();
    aturAkses();
  });

  const KUNCI_PILIH = 'ec_jateng_pilih_up3';
  function simpanPilihan() {
    try { localStorage.setItem(KUNCI_PILIH, JSON.stringify([...S.pilih])); } catch (e) { /* abaikan */ }
  }

  async function cekServer() {
    if (STATIS) { S.api = null; return false; }
    try {
      const info = await api('/api/info');
      S.api = info;
      S.cfg = info.config;
      // Pilihan UP3 diingat per browser; tanpa simpanan -> semua dipilih.
      S.pilih.clear();
      let simpan = null;
      try { simpan = JSON.parse(localStorage.getItem(KUNCI_PILIH) || 'null'); } catch (e) { simpan = null; }
      const adaKode = new Set((S.cfg.up3 || []).map((u) => String(u.kode)));
      if (S.api.admin_uid === false) {
        for (const k of adaKode) S.pilih.add(k);
      } else if (Array.isArray(simpan)) simpan.filter((k) => adaKode.has(String(k))).forEach((k) => S.pilih.add(String(k)));
      else for (const k of adaKode) S.pilih.add(k);
      return true;
    } catch (e) {
      S.api = null;
      return false;
    }
  }

  function terakhirAuditUp3(kode) {
    const r = S.runs.filter((x) => String(x.up3) === String(kode) && (x.layer || LAYER) === LAYER)
      .sort((a, b) => (a.tanggal_run + (a.dibuat || '')).localeCompare(b.tanggal_run + (b.dibuat || ''))).at(-1);
    return r ? `${fTgl(r.tanggal_run)} · skor ${nf1.format(r.skor)}` : 'belum pernah';
  }

  function gambarAudit() {
    const ada = !!S.api;
    $('#audit-tanpa-server').hidden = ada;
    $('#audit-tanpa-arcpy').hidden = !ada || S.api.arcpy;
    document.querySelectorAll('#view-audit button, #view-audit input, #view-audit select').forEach((n) => { n.disabled = !ada; });
    if (!ada) return;
    const cfg = S.cfg;
    $('#fc-jtr').value = cfg.nama_fc?.JTR || 'JTR';
    $('#fc-trafo').value = cfg.nama_fc?.TRAFO || 'TRAFO';
    $('#fc-gardu').value = cfg.nama_fc?.GARDU || 'GARDU';
    const o = cfg.opsi || {};
    $('#o-mode').value = String(o.mode || 'INTERSECT').toUpperCase().startsWith('MUTLAK') ? 'MUTLAK 0' : 'INTERSECT';
    $('#o-radius').value = o.radius_m ?? 0.5;
    $('#o-flow').checked = o.cek_flow !== false;
    $('#o-tulis').checked = o.tulis_gdb !== false;
    const lap = o.lapisan || ['JTR'];
    $('#o-lap-jtr').checked = lap.includes('JTR');
    $('#o-lap-appsr').checked = lap.includes('APPSR');
    $('#o-lap-jtm').checked = lap.includes('JTM');
    $('#fc-jtm').value = cfg.nama_fc?.JTM || 'JTM';
    $('#fc-mvcable').value = cfg.nama_fc?.MVCABLE || 'MVCABLE';
    $('#fc-sr').value = cfg.nama_fc?.SR || 'SR';
    $('#fc-app').value = cfg.nama_fc?.APP || 'APP';
    if (!$('#o-tanggal').value) $('#o-tanggal').value = hariIni();
    const admin = adalahAdminUid();
    const bawaanBox = document.querySelector('.bawaan-box');
    if (bawaanBox) bawaanBox.hidden = !admin;
    if ($('#btn-simpan')) $('#btn-simpan').hidden = false;
    if ($('#btn-tambah')) $('#btn-tambah').hidden = !admin;
    gambarModeSumber();
    gambarSumber();
    perbaruiTombol();
    if (modePg()) hubungkanPg(false);
    else if (admin) muatFc((cfg.up3 || []).map((u) => u.gdb), true);
    if (!admin) {
      $('#src-note').textContent = 'Akun UP3: Anda dapat memilih tabel/FC UP3 Anda, klik Simpan bila mengubah tabel, lalu pilih layer & klik "Jalankan audit".';
    }
  }

  // ---------- sumber PostgreSQL (skema per UP3) ----------
  const modePg = () => true;   // semua input dari server PostgreSQL
  const skemaDari = (path) => { const b = String(path || '').replace(/^pgql:/i, '').split(/[\\/]/).pop().split('.'); return b.length >= 2 ? b[b.length - 2] : ''; };
  const PG = { daftar: null, status: '', memuat: false };

  function gambarModeSumber() {
    const pg = modePg() && adalahAdminUid();
    $('#pg-panel').hidden = !pg;
    if (pg) gambarPgPanel();
  }

  async function muatDaftarKoneksi() {
    let label = '';
    try { const r = await api('/api/koneksi'); PG.daftar = r.sde || []; PG.folder = r.folder; label = r.label || ''; PG.terhubung = !!r.terhubung; } catch (e) { PG.daftar = []; }
    const sel = $('#pg-sde');
    const kini = S.cfg.postgres?.sde || PG.daftar[0] || '';
    // mesin PostGIS: satu koneksi langsung (label = database @ host); nilai tetap path .sde web lama (hanya penanda)
    sel.replaceChildren(el('option', { value: kini }, PG.terhubung ? label : 'belum terhubung – klik "Koneksi database…"'));
    sel.value = kini;
  }

  function gambarPgPanel() {
    $('#pg-status').textContent = PG.status || '';
    gambarMasalahPg();
    const daftar = $('#pg-skema');
    const sk = PG.skema || [];
    daftar.replaceChildren(...sk.filter((x) => x.kode).map((x) => {
      const ada = !x.ganda_dari && (S.cfg.up3 || []).some((u) => String(u.kode) === String(x.kode) && u.skema === x.skema);
      const ok = x.fc.filter((f) => f.baca !== 'gagal');
      const gagal = x.fc.filter((f) => f.baca === 'gagal');
      const ql = x.fc.filter((f) => f.baca === 'query_layer');
      const otomatis = new Set((x.masalah || []).filter((m) => m.otomatis).map((m) => m.tabel.toLowerCase()));
      const takLihat = (x.tak_terlihat || []).filter((t) => !otomatis.has(String(t).toLowerCase()));
      const kosong = !ok.length;
      const masalah = kosong || x.ganda_dari || gagal.length || takLihat.length;
      const ket = [
        x.ganda_dari ? `Dilewati: kode sama dengan ${x.ganda_dari}` : `${ok.length} tabel terbaca: ${ok.map((f) => `${f.nama.split('.').pop()}${f.baca === 'kosong' ? ' (0 baris)' : f.baca === 'query_layer' ? ' (otomatis lewat query layer)' : ''}`).join(', ') || '-'}`,
        gagal.length ? `Gagal dibuka (${gagal.length}):\n${gagal.map((f) => `- ${f.nama.split('.').pop()}: ${f.galat || ''}`).join('\n')}` : '',
        takLihat.length ? `Ada di database tapi tidak terlihat ArcGIS (${takLihat.length}): ${takLihat.join(', ')}\n(cek hak SELECT, kolom ID integer unik, tipe geometri)` : '',
      ].filter(Boolean).join('\n\n');
      const nama = nmUp3(x.kode);
      const tanda = masalah ? `⚠ ${ok.length} tabel${gagal.length + takLihat.length ? `, ${gagal.length + takLihat.length} bermasalah` : ''}` : `${ok.length} tabel${ql.length ? ` (${ql.length} otomatis)` : ''}`;
      return el('span', { class: `pg-chip${ada ? ' ok' : ''}${masalah ? ' kosong' : ''}`, title: ket, tabindex: '0' },
        el('b', {}, x.skema), ` → ${nama && nama !== x.kode ? nama : (x.unit || x.kode).toUpperCase()} · ${tanda}`);
    }));
  }

  // Daftar tabel yang tidak bisa dibaca ArcGIS + alasannya (padahal di QGIS terbaca) + saran SQL.
  function gambarMasalahPg() {
    const wadah = $('#pg-masalah');
    const daftar = (PG.skema || []).filter((x) => x.kode && !x.ganda_dari).flatMap((x) => (x.masalah || []).map((m) => ({ ...m, skema: x.skema })));
    if (!daftar.length) { wadah.replaceChildren(); return; }
    const beres = daftar.filter((m) => m.otomatis).length;
    const sisa = daftar.length - beres;
    const semuaSql = daftar.filter((m) => !m.otomatis).flatMap((m) => m.sql || []).filter((v, i, a) => a.indexOf(v) === i);
    const st = el('span', { class: 'note' }, '');
    const salin = el('button', { type: 'button', class: 'btn-ghost', onclick: async () => {
      try { await navigator.clipboard.writeText(semuaSql.join('\n')); st.textContent = 'Tersalin.'; } catch (e) { st.textContent = 'Gagal menyalin; blok teksnya manual.'; }
    } }, 'Salin semua saran SQL');
    const baris = daftar.map((m) => el('tr', {},
      el('td', {}, el('b', {}, m.skema), '.', m.tabel, el('div', { class: 'note' }, m.jenis), m.geom ? el('div', { class: 'note' }, m.geom) : ''),
      el('td', {}, (m.alasan && m.alasan.length)
        ? el('ul', {}, ...m.alasan.map((a) => el('li', {}, a)))
        : el('span', {}, 'Penyebab belum terdeteksi otomatis.'),
        m.galat ? el('div', { class: 'note pg-galat' }, `Pesan ArcGIS: ${m.galat}`) : '',
        m.otomatis ? el('div', { class: 'pg-beres' }, `✓ Sudah ditangani otomatis – dibaca lewat query layer, database tidak diubah (${m.otomatis}).`)
          : m.otomatis_gagal ? el('div', { class: 'pg-belum' }, `✗ Tidak bisa ditangani otomatis: ${m.otomatis_gagal}.`) : ''),
      el('td', {}, (m.sql && m.sql.length) ? el('pre', { class: 'pg-sql' }, (m.otomatis ? ['-- opsional: hanya bila ingin ArcGIS membacanya langsung'] : []).concat(m.sql).join('\n')) : '–')));
    wadah.replaceChildren(el('details', { class: `pg-masalah-box${sisa ? '' : ' beres'}`, open: sisa ? '' : null },
      el('summary', {}, sisa ? `⚠ ${daftar.length} tabel ditolak ArcGIS: ${beres} sudah dibaca otomatis, ${sisa} perlu tindakan`
        : `✓ ${daftar.length} tabel ditolak ArcGIS, semuanya sudah dibaca otomatis – rincian`),
      el('p', { class: 'note' }, 'QGIS lebih longgar: tabel tanpa primary key, geometri campur, atau SRID 0 tetap ia tampilkan, ArcGIS menolaknya. Web ini membacanya otomatis lewat query layer (SELECT saja, database TIDAK diubah) lalu menyalinnya ke koneksi\\cache_pg.gdb untuk audit. Untuk tabel ini hasil audit tidak ditulis ke kolom qc_* database. Saran SQL hanya untuk yang tidak bisa otomatis, dan tidak dijalankan oleh web.'),
      semuaSql.length ? el('div', { class: 'pg-masalah-aksi' }, salin, st) : '',
      el('div', { class: 'tabel-gulir' }, el('table', { class: 'pg-masalah-tabel' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Tabel'), el('th', {}, 'Kenapa'), el('th', {}, 'Saran perbaikan (SQL)'))),
        el('tbody', {}, ...baris)))));
  }

  async function hubungkanPg(paksa) {
    if (!PG.daftar) await muatDaftarKoneksi();
    const sde = $('#pg-sde').value || S.cfg.postgres?.sde;
    if (!sde) { PG.status = 'Daftar UP3 web lama tidak terbaca (config.json di folder AUDIT_WEB).'; gambarPgPanel(); return; }
    if (!PG.terhubung) {
      PG.status = 'Belum terhubung ke database. Isi form koneksi di bawah (sekali saja; sandi disimpan terenkripsi di PC ini).';
      gambarPgPanel(); bukaFormPg(true); return;
    }
    if (!paksa && PG.sde === sde && PG.skema) { gambarPgPanel(); return; }
    PG.memuat = true; PG.status = paksa ? 'Membaca ulang database: skema & tabel…' : 'Memuat daftar skema…'; gambarPgPanel();
    $('#btn-pg').disabled = true;
    try {
      const r = await api('/api/pg_skema', { sde, paksa: !!paksa });
      PG.sde = sde; PG.skema = r.skema || [];
      const bisa = (x) => (x.fc || []).filter((f) => f.baca !== 'gagal');
      const semua = PG.skema.filter((x) => !x.ganda_dari).flatMap(bisa);
      FC.set(kunciGdb(sde), { status: 'ok', fc: semua });
      // UP3 otomatis dari skema yang namanya memuat kode UP3 (mis. Klaten_5219 -> 5219)
      const lama = new Map((S.cfg.up3 || []).map((u) => [String(u.kode), u]));
      const baru = [];
      for (const x of PG.skema) {
        if (!x.kode || x.ganda_dari || !bisa(x).length) continue;
        const d = (S.daftarUp3 || []).find((y) => String(y.kode) === String(x.kode));
        const unitBesar = x.unit ? x.unit.replace(/_/g, ' ').toUpperCase() : '';
        const namaSkema = !unitBesar ? '' : /^(UP3|ULP|UID|UP2D|UPT)\b/.test(unitBesar) ? unitBesar : `UP3 ${unitBesar}`;
        const u = lama.get(String(x.kode)) || { kode: x.kode, nama: d?.nama || namaSkema };
        if (!u.nama) u.nama = d?.nama || namaSkema;
        if (u.gdb !== sde || u.skema !== x.skema) { for (const j of Object.keys(JENIS_FC)) u[j] = ''; }
        u.gdb = sde; u.skema = x.skema;
        baru.push(u);
        // UP3 yang baru muncul dari skema TIDAK dicentang otomatis; pilihan yang sudah ada dipertahankan.
        if (!lama.size && !S.pilih.size) S.pilih.add(String(x.kode));
        else if (!lama.has(String(x.kode))) PG.baru = [...(PG.baru || []), u.nama || x.kode];
      }
      const berubah = JSON.stringify(baru.map((u) => [u.kode, u.skema])) !== JSON.stringify((S.cfg.up3 || []).map((u) => [u.kode, u.skema]))
        || (S.cfg.postgres?.sde || '') !== sde;
      if (!baru.length && (S.cfg.up3 || []).length) {
        throw new Error('tidak ada skema unit_kode yang terbaca; daftar UP3 lama tidak diubah');
      }
      S.cfg.up3 = baru;
      S.cfg.postgres = { ...(S.cfg.postgres || {}), sde };
      isiTebakan();
      const n = baru.length;
      const unitBaru = PG.baru || []; PG.baru = [];
      const kosong = r.skema_unit_kosong || [];
      const ganda = PG.skema.filter((x) => x.ganda_dari).map((x) => `${x.skema} (kode sama dengan ${x.ganda_dari})`);
      PG.status = n ? `Terhubung: ${sde.split(/[\\/]/).pop()} · ${n} skema unit_kode terbaca${r.jumlah_skema_db != null ? ` dari ${r.jumlah_skema_db} skema di database` : ''}. Feature class dipilih otomatis.`
          + (r.tabel_terbaca != null ? ` Uji baca: ${r.tabel_terbaca} tabel terbaca${r.tabel_gagal ? `, ${r.tabel_gagal} gagal dibuka (lihat daftar ⚠ di bawah)` : ''}.` : '')
          + (kosong.length ? ` Perhatian: ${kosong.length} skema tanpa tabel spasial terbaca (${kosong.join(', ')}) – cek hak akses user.` : '')
          + (ganda.length ? ` Dilewati: ${ganda.join(', ')}.` : '')
          + (unitBaru.length ? ` UP3 baru ditemukan (belum dicentang): ${unitBaru.join(', ')}.` : '')
          + (r.dari_simpanan ? ` (Daftar hasil baca ${r.dari_simpanan}; klik Hubungkan ulang bila ada tabel/skema baru.)` : '')
          + (!r.dari_simpanan && r.durasi_dtk != null ? ` (dibaca ${nf1.format(r.durasi_dtk)} dtk)` : '')
        : 'Terhubung, tapi belum ada skema bernama unit_kode (mis. klaten_5219).';
      if (berubah) S.kotor = true;
      if (S.kotor && n) await simpanConfig(true);
    } catch (e) {
      PG.status = `Gagal terhubung: ${e.message}`;
    } finally {
      PG.memuat = false; $('#btn-pg').disabled = false;
      gambarPgPanel(); gambarSumber(); perbaruiTombol();
    }
  }

  async function gantiSumber(ke) {
    if ((ke === 'postgres') === modePg()) return;
    if (ke === 'postgres') {
      S.cfg.up3_gdb = S.cfg.up3 || [];
      S.cfg.up3 = [];
      S.cfg.sumber = 'postgres';
    } else {
      S.cfg.up3 = S.cfg.up3_gdb || [];
      S.cfg.sumber = 'gdb';
    }
    S.kotor = true;
    gambarModeSumber(); gambarSumber(); perbaruiTombol();
    if (ke === 'postgres') { await muatDaftarKoneksi(); await hubungkanPg(true); }
    else { await simpanConfig(true); muatFc((S.cfg.up3 || []).map((u) => u.gdb), true); }
  }
    $('#btn-pg').addEventListener('click', () => hubungkanPg(true));
  $('#pg-sde').addEventListener('change', () => hubungkanPg(false));

  // ---------- konektor PostgreSQL baru (ala DBeaver) ----------
  function bukaFormPg(buka) {
    const f = $('#pg-form');
    f.hidden = !buka;
    $('#btn-pg-baru').setAttribute('aria-expanded', String(buka));
    if (buka) {
      $('#pgf-st').textContent = '';
      api('/api/mesin').then((m) => {   // isi otomatis nilai terakhir (tanpa sandi)
        const i = m.isian || {};
        if (!$('#pgf-host').value) $('#pgf-host').value = i.host || '10.4.2.6';
        if (i.port) $('#pgf-port').value = i.port;
        if (!$('#pgf-db').value) $('#pgf-db').value = i.database || '';
        if (!$('#pgf-user').value) $('#pgf-user').value = i.user || '';
        ($('#pgf-host').value && $('#pgf-db').value && $('#pgf-user').value ? $('#pgf-pass') : $('#pgf-host')).focus();
      }).catch(() => $('#pgf-host').focus());
    }
    else $('#pgf-pass').value = '';
  }
  function dataFormPg() {
    const v = (id) => $(id).value.trim();
    const host = v('#pgf-host'), db = v('#pgf-db');
    const nama = v('#pgf-nama') || `${db}_${host}`.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60);
    return { nama, host, port: v('#pgf-port') || '5432', database: db, user: v('#pgf-user'),
      password: $('#pgf-pass').value, timpa: $('#pgf-timpa').checked };
  }
  function stFormPg(teks, jenis) {
    const st = $('#pgf-st'); st.textContent = teks; st.className = `pg-form-st note${jenis ? ` ${jenis}` : ''}`;
  }
  async function kirimFormPg(simpan) {
    const d = dataFormPg();
    const kurang = [['host', 'Host'], ['database', 'Database'], ['user', 'Username'], ['password', 'Password']].find(([k]) => !d[k]);
    if (kurang) { stFormPg(`Isi ${kurang[1]} dulu.`, 'gagal'); return; }
    const tombol = ['#pgf-tes', '#pgf-simpan'].map((x) => $(x));
    tombol.forEach((b) => { b.disabled = true; });
    stFormPg(simpan ? 'Menguji & menyimpan koneksi…' : 'Menguji koneksi…');
    try {
      const r = await api('/api/koneksi_baru', { ...d, simpan });
      const ket = `${r.versi || 'PostgreSQL'}${r.jumlah_skema != null ? ` · ${r.jumlah_skema} skema` : ''}`;
      if (!simpan) { stFormPg(`Berhasil terhubung: ${ket}`, 'ok'); return; }
      bukaFormPg(false);
      PG.daftar = null; PG.sde = null; await muatDaftarKoneksi();
      PG.status = `Terhubung: ${r.koneksi || d.database} (${ket})${r.sandi_disimpan ? '' : ' – sandi hanya diingat sampai web ditutup'}. Membaca skema…`; gambarPgPanel();
      await hubungkanPg(true);
    } catch (e) {
      stFormPg(e.message, 'gagal');
    } finally {
      tombol.forEach((b) => { b.disabled = false; });
    }
  }
  async function hapusKoneksiPg() {
    const sde = $('#pg-sde').value;
    if (!sde) return;
    const nama = sde.split(/[\\/]/).pop();
    void nama;
    if (!window.confirm('Putuskan koneksi dan hapus sandi yang tersimpan di PC ini? Data di database tidak terpengaruh.')) return;
    try {
      await api('/api/koneksi_hapus', { sde });
      PG.status = 'Koneksi diputus & sandi tersimpan dihapus. Isi "Koneksi database…" untuk tersambung lagi.'; PG.skema = null; PG.sde = null;
      PG.daftar = null; await muatDaftarKoneksi();
    } catch (e) { PG.status = `Gagal menghapus: ${e.message}`; }
    gambarPgPanel();
  }
  $('#btn-pg-baru').addEventListener('click', () => bukaFormPg($('#pg-form').hidden));
  $('#pgf-batal').addEventListener('click', () => bukaFormPg(false));
  $('#pgf-tes').addEventListener('click', () => kirimFormPg(false));
  $('#pg-form').addEventListener('submit', (e) => { e.preventDefault(); kirimFormPg(true); });
  $('#btn-pg-hapus').addEventListener('click', hapusKoneksiPg);

  function inputSel(u, k, cls, ph) {
    return el('input', {
      type: 'text', class: cls, value: u[k] ?? '', placeholder: ph || '', 'aria-label': k,
      oninput: (e) => {
        const lama = String(u[k] ?? '');
        u[k] = e.target.value.trim();
        if (k === 'kode' && (S.pilih.has(lama) || lama === '')) { S.pilih.delete(lama); if (u.kode) S.pilih.add(u.kode); }
        S.kotor = true; perbaruiTombol();
      },
    });
  }

  // ---------- pilihan feature class dari isi GDB ----------
  const FC = new Map();            // path gdb (huruf kecil) -> {status:'muat'|'ok'|'gagal', fc:[], error}
  const kunciGdb = (g) => String(g || '').trim().toLowerCase();
  const JENIS_FC = {
    jtm: { label: 'JTM', tipe: 'garis', pola: [/^JTM$/i, /^JTM[_\s]|[_\s]JTM$|JTM/i, /TEGANGAN.?MENENGAH|MV.?LINE|SUTM|SKTM/i] },
    mvcable: { label: 'MVCABLE', tipe: 'garis', pola: [/^MVCABLE$/i, /MV.?CABLE/i] },
    sw_manual: { label: 'Switching', tipe: 'titik', pola: [/^SWITCHING.?MANUAL$/i, /SWITCHING.?MANUAL/i, /^SWITCH(ING)?$/i, /SWITCH/i] },
    jtr: { label: 'JTR', tipe: 'garis', pola: [/^JTR$/i, /JTR/i, /LV.?CABLE|LVCABLE|TEGANGAN.?RENDAH|LV.?LINE/i] },
    trafo: { label: 'Trafo', tipe: 'titik', pola: [/^TRAFO$/i, /TRAFO|TRANSFORM|^TRF/i, /GARDU.?DIST|DIST.*TRF/i] },
    gardu: { label: 'Gardu', tipe: 'poligon', pola: [/^GARDU$/i, /GARDU/i, /SUBSTATION|^GD/i] },
    sr: { label: 'SR', tipe: 'garis', pola: [/^SR$/i, /^STL$|STLTR|STL_TR/i, /^SR[_\s]|[_\s]SR$|[_\s]SR[_\s]/i, /SAMBUNGAN.?RUMAH|SERVICE/i] },
    stltm: { label: 'STLTM', tipe: 'garis', pola: [/^(8_|MAS8_)?STLTM$/i, /STLTM|STL_TM/i] },
    app: { label: 'APP', tipe: 'titik', pola: [/^APP$/i, /APP_TR/i, /PELANGGAN|^APP[_\s]|[_\s]APP$/i, /METER|CUSTOMER|SERVICE.?POINT/i] },
  };

  // PostgreSQL: hanya tabel berawalan mas8_ atau 8_ yang dipakai verifikasi
  const RE_VERIFIKASI = /^(mas8_|8_)/i;
  const namaTabel = (f) => String(f.nama || f.path).replace(/^pgql:/i, '').split(/[\\/]/).pop().split('.').pop();
  const tabelVerifikasi = (f) => RE_VERIFIKASI.test(namaTabel(f));
  const fcSkema = (u, info) => (u.skema
    ? info.fc.filter((f) => skemaDari(f.path).toLowerCase() === String(u.skema).toLowerCase() && tabelVerifikasi(f))
    : info.fc);

  function tebakFc(daftar, jenis, kode) {
    const j = JENIS_FC[jenis];
    let calon = daftar.filter((f) => f.tipe === j.tipe || f.tipe === 'lain');
    const reKode = kode ? new RegExp(`(^|\\D)${String(kode).replace(/\D/g, '')}(\\D|$)`) : null;
    const milik = reKode ? calon.filter((f) => reKode.test(String(f.path))) : [];
    if (milik.length) calon = milik;          // mis. verifikasi.Klaten_5219.MAS8_JTM untuk UP3 5219
    const inti = (f) => namaTabel(f).replace(/^(MAS\d+_|8_)/i, '');
    for (const p of j.pola) {
      const kena = calon.filter((f) => p.test(inti(f))).sort((a, b) => (b.jumlah || 0) - (a.jumlah || 0));
      if (kena.length) return kena[0].path;
    }
    return '';
  }

  async function muatFc(daftarGdb, isiOtomatis) {
    const perlu = [...new Set(daftarGdb.filter(Boolean))].filter((g) => !FC.has(kunciGdb(g)) || FC.get(kunciGdb(g)).status === 'gagal');
    if (!perlu.length) { if (isiOtomatis) isiTebakan(); gambarSumber(); return; }
    for (const g of perlu) FC.set(kunciGdb(g), { status: 'muat', fc: [] });
    gambarSumber();
    $('#src-note').textContent = `Membaca isi ${perlu.length} GDB… (memuat arcpy, bisa 10–30 detik)`;
    try {
      const r = await api('/api/daftar_fc', { gdb: perlu });
      for (const g of perlu) {
        const h = r.gdb?.[g];
        FC.set(kunciGdb(g), h && !h.error ? { status: 'ok', fc: h.fc, up3: h.up3 || null } : { status: 'gagal', fc: [], error: h?.error || 'tidak terbaca' });
      }
      const gagal = perlu.filter((g) => FC.get(kunciGdb(g)).status === 'gagal');
      $('#src-note').textContent = gagal.length
        ? `GDB tidak terbaca: ${gagal.map((g) => `${g} (${FC.get(kunciGdb(g)).error})`).join('; ')}`
        : 'Isi GDB terbaca. Feature class yang masih kosong dipilih otomatis; periksa lalu Simpan.';
    } catch (e) {
      for (const g of perlu) FC.set(kunciGdb(g), { status: 'gagal', fc: [], error: e.message });
      $('#src-note').textContent = /Tidak dikenal|404/.test(e.message)
        ? 'Isi GDB belum bisa dibaca karena server masih versi lama: tutup jendela hitam server, jalankan ulang jalankan_web.bat, lalu Ctrl + F5.'
        : `Gagal membaca isi GDB: ${e.message}. Nama FC masih bisa diketik manual, atau klik ↻ untuk mencoba lagi.`;
    }
    if (isiOtomatis) isiTebakan();
    gambarSumber(); perbaruiTombol();
  }

  function isiTebakan() {
    for (const u of S.cfg.up3 || []) {
      const info = FC.get(kunciGdb(u.gdb));
      if (!info || info.status !== 'ok') continue;
      for (const jenis of Object.keys(JENIS_FC)) {
        const ada = fcSkema(u, info).some((f) => f.path === u[jenis]);
        if (!u[jenis] || !ada) {
          const t = tebakFc(fcSkema(u, info), jenis, u.kode);
          if (t && t !== u[jenis]) { u[jenis] = t; S.kotor = true; }
          else if (!t && u[jenis] && u.skema) { u[jenis] = ''; S.kotor = true; }   // pilihan lama bukan tabel mas8_/8_
        }
      }
    }
  }

  function pilihFc(u, jenis) {
    const j = JENIS_FC[jenis];
    const info = FC.get(kunciGdb(u.gdb));
    if (!u.gdb) return el('select', { class: 'fc', disabled: true, 'aria-label': `FC ${j.label}` }, el('option', {}, 'pilih GDB dulu'));
    if (!info || info.status === 'muat') {
      return el('select', { class: 'fc', disabled: true, 'aria-label': `FC ${j.label}` }, el('option', {}, info ? 'membaca GDB…' : '—'));
    }
    if (info.status === 'gagal') {
      return el('div', { class: 'path-wrap' },
        inputSel(u, jenis, 'fc', `nama FC ${j.label}`),
        el('button', { type: 'button', class: 'pilih', title: `Gagal membaca GDB: ${info.error || ''}. Klik untuk mencoba lagi.`, 'aria-label': 'Baca ulang isi GDB',
          onclick: () => { FC.delete(kunciGdb(u.gdb)); muatFc([u.gdb], true); } }, '↻'));
    }
    const daftarFc = fcSkema(u, info);
    const cocok = daftarFc.filter((f) => f.tipe === j.tipe);
    const lain = daftarFc.filter((f) => f.tipe !== j.tipe);
    const opsi = (f) => el('option', { value: f.path, title: f.path }, `${u.skema ? f.path.split('.').pop().toUpperCase() : f.path}${f.jumlah != null ? ` (${nf0.format(f.jumlah)})` : ''}`);
    const sel = el('select', {
      class: 'fc', 'aria-label': `FC ${j.label} untuk UP3 ${u.kode || ''}`, title: `Feature class ${j.label} (${j.tipe})`,
      onchange: (e) => { u[jenis] = e.target.value; S.kotor = true; perbaruiTombol(); },
    },
    el('option', { value: '' }, '— pilih —'),
    cocok.length ? el('optgroup', { label: `Bertipe ${j.tipe}` }, ...cocok.map(opsi)) : null,
    lain.length ? el('optgroup', { label: 'Tipe lain' }, ...lain.map(opsi)) : null);
    sel.value = daftarFc.some((f) => f.path === u[jenis]) ? u[jenis] : '';
    if (u[jenis] && !sel.value) {
      sel.append(el('option', { value: u[jenis] }, `${u[jenis]} (${u.skema ? 'bukan tabel mas8_/8_ di skema ini' : 'tidak ada di GDB'})`));
      sel.value = u[jenis];
    }
    return sel;
  }

  // ---------- pilihan UP3 (kode -> nama otomatis) ----------
  function pilihUp3(u) {
    // UP3 yang sudah terdaftar: tulisan tetap (daftar UP3 tidak berubah); dropdown hanya untuk baris baru
    const ada = (S.daftarUp3 || []).find((d) => d.kode && d.kode === String(u.kode || ''));
    if (ada) return el('span', { class: 'up3-tetap', title: `${ada.nama} · kode ${ada.kode}` }, ada.nama || ada.kode);
    const terpakai = new Set((S.cfg.up3 || []).filter((x) => x !== u).map((x) => String(x.kode)));
    const sel = el('select', {
      class: 'kode-up3', 'aria-label': 'Pilih UP3', title: 'Pilih UP3 dari daftar',
      onchange: (e) => {
        const lama = String(u.kode || '');
        const d = S.daftarUp3[+e.target.value];
        if (!d) return;
        S.pilih.delete(lama);
        u.kode = d.kode; u.nama = d.nama;
        if (u.kode) S.pilih.add(u.kode);
        S.kotor = true; gambarSumber(); perbaruiTombol();
      },
    },
    el('option', { value: '' }, '— pilih UP3 —'),
    ...(S.daftarUp3 || []).map((d, i) => el('option', {
      value: String(i),
      disabled: !d.kode || terpakai.has(d.kode) ? true : null,
    }, `${d.nama || '(tanpa nama)'} · ${d.kode || 'kode belum diisi'}${terpakai.has(d.kode) ? ' (sudah ada)' : ''}`)));
    const idx = (S.daftarUp3 || []).findIndex((d) => d.kode && d.kode === String(u.kode));
    if (idx >= 0) sel.value = String(idx);
    else if (u.kode) {
      sel.append(el('option', { value: '__x' }, `${u.nama || u.kode} · ${u.kode} (tidak ada di daftar)`));
      sel.value = '__x';
    }
    return sel;
  }

  function namaUp3(u) {
    return el('span', { class: 'nama-up3 mono' }, u.kode || '—');
  }

  function gambarSumber() {
    const tb = $('#tbl-src tbody');
    const up3 = S.cfg.up3 || [];
    const bawaan = S.cfg.nama_fc || {};
    if (!up3.length) {
      tb.replaceChildren(el('tr', {}, el('td', { colspan: 16, class: 'kosong' }, 'Belum ada UP3. Klik "+ Tambah UP3".')));
    } else {
      // urut kode UP3 seperti di dashboard (5211, 5212, ...); baris baru tanpa kode di paling bawah
      const urut = up3.slice().sort((a, b) => (String(a.kode || '') || '\uffff').localeCompare(String(b.kode || '') || '\uffff', 'id', { numeric: true }));
      tb.replaceChildren(...urut.map((u) => {
        const kode = String(u.kode || '');
        const cb = el('input', { type: 'checkbox', 'aria-label': `Pilih UP3 ${kode}`, onchange: (e) => {
          const k = String(u.kode || '');
          if (k) { e.target.checked ? S.pilih.add(k) : S.pilih.delete(k); }
          perbaruiTombol();
        } });
        cb.checked = !kode || S.pilih.has(kode);
        const cek = S.cekHasil[kode];
        const admin = adalahAdminUid();
        const selFc = (jenis) => pilihFc(u, jenis);
        return el('tr', {},
          el('td', {}, cb),
          el('td', {}, pilihUp3(u)),
          el('td', {}, namaUp3(u)),
          el('td', {}, u.skema ? el('span', { class: 'pg-path', title: `${u.gdb || ''}\nskema ${u.skema}` }, el('b', {}, 'PostgreSQL'), ` · ${u.skema}`) : el('div', { class: 'path-wrap', onfocusout: (e) => { if (e.target.classList.contains('path') && u.gdb && !FC.has(kunciGdb(u.gdb))) muatFc([u.gdb], true); } }, inputSel(u, 'gdb', 'path', 'klik Telusuri… untuk memilih GDB'),
            el('button', { type: 'button', class: 'pilih', title: 'Buka File Explorer untuk memilih folder .gdb', onclick: () => pilihNative(u) }, 'Telusuri…'),
            el('button', { type: 'button', class: 'pilih', title: 'Pilih file koneksi PostgreSQL (.sde) atau GeoPackage (.gpkg)', onclick: () => pilihNativeDb(u) }, 'DB…'))),
          el('td', {}, selFc('jtr')),
          el('td', {}, selFc('trafo')),
          el('td', {}, selFc('gardu')),
          el('td', {}, selFc('sr')),
          el('td', {}, selFc('stltm')),
          el('td', {}, selFc('app')),
          el('td', {}, selFc('jtm')),
          el('td', {}, selFc('mvcable')),
          el('td', {}, selFc('sw_manual')),
          el('td', {}, cek ? el('div', { class: `cek ${cek.kelas}` }, cek.teks) : el('span', { class: 'note' }, '—')),
          el('td', { class: 'note', style: { margin: 0, whiteSpace: 'nowrap' } }, terakhirAuditUp3(kode)),
          el('td', {}, admin ? el('button', { type: 'button', class: 'hapus', 'aria-label': `Hapus UP3 ${kode}`, title: 'Hapus baris', onclick: () => {
            S.cfg.up3.splice(S.cfg.up3.indexOf(u), 1); S.pilih.delete(String(u.kode || '')); S.kotor = true; gambarSumber(); perbaruiTombol();
          } }, '×') : null));
      }));
    }
    $('#pilih-semua').checked = up3.length > 0 && up3.every((u) => S.pilih.has(String(u.kode)));
  }

  function bacaOpsi() {
    return {
      mode: $('#o-mode').value,
      radius_m: parseFloat($('#o-radius').value) || 0.5,
      cek_flow: $('#o-flow').checked,
      tulis_gdb: $('#o-tulis').checked,
      lapisan: [$('#o-lap-jtm').checked ? 'JTM' : null, $('#o-lap-jtr').checked ? 'JTR' : null, $('#o-lap-appsr').checked ? 'APPSR' : null].filter(Boolean),
    };
  }

  function perbaruiTombol() {
    if (!S.api) return;
    simpanPilihan();
    const jalan = !!(S.job && S.job.berjalan);
    const terpilih = (S.cfg.up3 || []).filter((u) => S.pilih.has(String(u.kode))).length;
    const b = $('#btn-jalan');
    const lap = [$('#o-lap-jtm').checked ? 'JTM' : null, $('#o-lap-jtr').checked ? 'JTR' : null, $('#o-lap-appsr').checked ? 'SR & APP' : null].filter(Boolean);
    // saat audit lain berjalan tombol tetap aktif: permintaan masuk antrean (beberapa verifikator bisa bergantian)
    b.disabled = !terpilih || !S.api.arcpy || !lap.length;
    b.textContent = !lap.length ? 'Pilih layer yang diaudit'
      : jalan ? `Antrekan audit ${lap.join(' + ')} (${terpilih} UP3)` : `Jalankan audit ${lap.join(' + ')} (${terpilih} UP3)`;
    $('#btn-stop').hidden = !jalan;
    $('#btn-cek').disabled = jalan || !terpilih;
    $('#btn-simpan').textContent = S.kotor ? 'Simpan *' : 'Simpan';
    $('#tab-badge').hidden = !jalan;
    const set = (id, teks, kls) => { const c = $(id); if (!c) return; c.querySelector('b').textContent = teks; c.dataset.st = kls; };
    set('#ah-server', S.api.arcpy ? 'PostGIS siap' : 'pustaka kurang', S.api.arcpy ? 'ok' : 'bad');
    set('#ah-up3', `${terpilih} dari ${(S.cfg.up3 || []).length}`, terpilih ? 'ok' : 'warn');
    set('#ah-layer', lap.length ? lap.join(' · ') : 'belum dipilih', lap.length ? 'ok' : 'warn');
    set('#ah-status', jalan ? 'Audit berjalan' : 'Siap', jalan ? 'run' : 'ok');
    document.body.classList.toggle('audit-jalan', jalan);
    const ks = $('#konsol-st'); if (ks) ks.textContent = jalan ? 'BERJALAN' : 'SIAGA';
  }

  async function simpanConfig(diam) {
    const cfg = {
      up3: (S.cfg.up3 || []).map((u) => ({ kode: String(u.kode || '').trim(), nama: (u.nama || '').trim(), gdb: (u.gdb || '').trim(),
        jtr: (u.jtr || '').trim(), trafo: (u.trafo || '').trim(), gardu: (u.gardu || '').trim(),
        sr: (u.sr || '').trim(), stltm: (u.stltm || '').trim(), app: (u.app || '').trim(), jtm: (u.jtm || '').trim(), mvcable: (u.mvcable || '').trim(),
        sw_manual: (u.sw_manual || '').trim(),
        ...(u.skema ? { skema: u.skema } : {}) })),
      sumber: modePg() ? 'postgres' : 'gdb',
      postgres: S.cfg.postgres || {},
      up3_gdb: modePg() ? (S.cfg.up3_gdb || []) : [],
      nama_fc: { JTR: $('#fc-jtr').value.trim() || 'JTR', TRAFO: $('#fc-trafo').value.trim() || 'TRAFO', GARDU: $('#fc-gardu').value.trim() || 'GARDU',
        SR: $('#fc-sr').value.trim() || 'SR', APP: $('#fc-app').value.trim() || 'APP',
        JTM: $('#fc-jtm').value.trim() || 'JTM', MVCABLE: $('#fc-mvcable').value.trim() || 'MVCABLE' },
      opsi: bacaOpsi(),
    };
    try {
      const r = await api('/api/config', cfg);
      S.cfg = r.config; S.kotor = false;
      for (const u of S.cfg.up3) if (u.kode && u.nama) NAMA.set(`UP3|${u.kode}`, u.nama);
      if (!diam) $('#src-note').textContent = 'Pengaturan tersimpan.';
      perbaruiTombol();
      return true;
    } catch (e) {
      $('#src-note').textContent = `Gagal menyimpan: ${e.message}`;
      return false;
    }
  }

  function ringkasCek(r) {
    if (!r.gdb_ada) return { kelas: 'bad', teks: 'GDB tidak ditemukan' };
    const kurang = Object.entries(r.fc).filter(([, v]) => !v.path).map(([k]) => k);
    if (kurang.length) {
      const ada = Object.values(r.fc).find((v) => v.ada)?.ada || [];
      return { kelas: 'bad', teks: `Tidak ketemu: ${kurang.join(', ')}.${ada.length ? ' Yang ada di GDB: ' + ada.slice(0, 12).join(', ') + (ada.length > 12 ? ', …' : '') : ''}` };
    }
    const err = Object.entries(r.fc).filter(([, v]) => v.error).map(([k, v]) => `${k}: ${v.error}`);
    if (err.length) return { kelas: 'bad', teks: err.join('; ') };
    const jml = Object.entries(r.fc).map(([k, v]) => `${k === 'TRAFO' ? 'Trafo' : k === 'GARDU' ? 'Gardu' : k} ${nf0.format(v.jumlah)}`).join(' · ');
    const peringatan = [];
    if ((r.fc.JTR.kolom_kurang || []).length) peringatan.push(`JTR tanpa kolom ${r.fc.JTR.kolom_kurang.join('/')}`);
    const kunci = Object.entries(r.fc).filter(([, v]) => v.terkunci).map(([k]) => k);
    if (kunci.length) peringatan.push(`${kunci.join(', ')} sedang terkunci (tutup di ArcGIS Pro)`);
    return peringatan.length ? { kelas: 'warn', teks: `${jml}. ${peringatan.join('; ')}` } : { kelas: 'ok', teks: jml };
  }

  async function jalankanCek() {
    if (S.kotor && !(await simpanConfig(true))) return;
    const kode = (S.cfg.up3 || []).map((u) => String(u.kode)).filter((k) => k && S.pilih.has(k));
    $('#src-note').textContent = `Mengecek ${kode.length} UP3… (memuat arcpy, bisa 10–30 detik)`;
    $('#btn-cek').disabled = true;
    try {
      const r = await api('/api/cek', { up3: kode, tulis_gdb: $('#o-tulis').checked });
      for (const c of r.cek || []) S.cekHasil[String(c.kode)] = ringkasCek(c);
      $('#src-note').textContent = 'Cek selesai.';
    } catch (e) {
      $('#src-note').textContent = `Cek gagal: ${e.message}`;
    }
    gambarSumber(); perbaruiTombol();
  }

  // FC wajib per layer audit (sama dengan audit_cli.py)
  const FC_WAJIB = { JTR: ['jtr', 'trafo', 'gardu'], APPSR: ['jtr', 'sr', 'app'], JTM: ['jtm', 'trafo'] };
  function fcKurang(u, lapisan) {
    const perlu = [...new Set(lapisan.flatMap((l) => FC_WAJIB[l] || []))];
    return perlu.filter((j) => !String(u[j] || '').trim()).map((j) => JENIS_FC[j]?.label || j);
  }

  async function jalankanAudit() {
    if (S.kotor && !(await simpanConfig(true))) return;
    const opsi = bacaOpsi();
    const dipilih = (S.cfg.up3 || []).filter((u) => S.pilih.has(String(u.kode)));
    const lewati = modePg() ? dipilih.map((u) => ({ u, kurang: fcKurang(u, opsi.lapisan || []) })).filter((x) => x.kurang.length) : [];
    const kode = dipilih.filter((u) => !lewati.some((x) => x.u === u)).map((u) => String(u.kode));
    const ketLewati = lewati.length ? `Dilewati karena feature class belum lengkap: ${lewati.map((x) => `${x.u.nama || x.u.kode} (${x.kurang.join(', ')})`).join('; ')}.` : '';
    if (!kode.length) { $('#jalan-note').textContent = ketLewati || 'Pilih minimal satu UP3.'; return; }
    try {
      const r = await api('/api/audit', { up3: kode, opsi, tanggal: $('#o-tanggal').value || hariIni() });
      if (r && r.antre) {   // audit verifikator lain masih berjalan: permintaan ini masuk antrean & jalan otomatis
        $('#jalan-note').textContent = `Audit lain sedang berjalan${r.berjalan_oleh ? ` (oleh ${r.berjalan_oleh})` : ''}. `
          + `Permintaan Anda masuk antrean ke-${r.antre} dan akan berjalan otomatis setelahnya. ${ketLewati}`;
        mulaiPoll();
        return;
      }
      S.nLog = 0;
      $('#log').replaceChildren();
      $('#jalan-note').textContent = ketLewati;
      mulaiPoll();
    } catch (e) {
      $('#jalan-note').textContent = `Tidak bisa memulai: ${e.message}`;
    }
  }

  function tambahLog(baris) {
    const box = $('#log');
    const bawah = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    for (const t of baris) {
      const kelas = /\bERROR\b/.test(t) ? 'e' : /\bWARN\b/.test(t) ? 'w' : /Selesai:/.test(t) ? 'ok' : '';
      box.append(el('span', { class: kelas }, t.replace(/\] (INFO|WARN|ERROR) /, '] ') + '\n'));
    }
    if (bawah) box.scrollTop = box.scrollHeight;
  }

  const LABEL_TAHAP = { SIAP: 'menyiapkan data', JTR: 'audit JTR', APPSR: 'audit SR & APP', JTM: 'audit JTM' };
  function fmtDurasi(dtk) {
    dtk = Math.max(0, Math.round(dtk || 0));
    if (dtk < 60) return `${dtk} dtk`;
    const m = Math.round(dtk / 60);
    if (m < 60) return `${m} mnt`;
    return `${Math.floor(m / 60)} j ${m % 60} mnt`;
  }
  function gambarBarProgres(j) {
    const box = $('#pbar');
    const pr = j.progres;
    if (!pr) { box.hidden = true; return; }
    box.hidden = false;
    const persen = j.berjalan ? pr.persen : 100;
    $('#pbar-persen').textContent = `${nf1.format(persen)}%`;
    $('#pbar-isi').style.width = `${persen}%`;
    $('#pbar-trek').setAttribute('aria-valuenow', String(Math.round(persen)));
    box.classList.toggle('jalan', !!j.berjalan);
    if (j.berjalan) {
      const t = pr.tahap;
      const urutan = (j.daftar || []).indexOf(t?.up3) + 1;
      $('#pbar-tahap').textContent = t ? `${nmUp3(t.up3)}${j.daftar.length > 1 ? ` (${urutan}/${j.daftar.length})` : ''} · ${LABEL_TAHAP[t.tahap] || t.tahap} · ${fmtDurasi(t.jalan_dtk)}` : 'memulai…';
      $('#pbar-sisa').textContent = `sisa ± ${fmtDurasi(pr.sisa_dtk)}${pr.perkiraan ? ' (perkiraan awal)' : ''}`;
      $('#pbar-sisa').title = pr.perkiraan ? 'Belum ada riwayat durasi untuk sebagian UP3/layer; perkiraan makin tepat setelah audit berikutnya.' : 'Dari riwayat durasi audit sebelumnya.';
    } else {
      $('#pbar-tahap').textContent = j.dihentikan ? 'dihentikan' : 'selesai';
      $('#pbar-sisa').textContent = `total ${fmtDurasi(j.durasi)}`;
      $('#pbar-sisa').title = '';
    }
  }

  function gambarProgres(j) {
    gambarBarProgres(j);
    $('#prog-up3').replaceChildren(...(j.daftar || []).map((k) => {
      const st = j.status[k], h = j.hasil?.[k];
      return el('span', { class: st, title: h ? Object.entries(h.lapisan || { JTR: h }).map(([l, d]) => `${l}: skor ${d.skor}, ${d.aset_bermasalah} bermasalah`).join(' | ') : st },
        `${nmUp3(k)} · ${st}${h && h.skor != null ? ` · ${nf1.format(h.skor)}` : ''}`);
    }));
  }

  function mulaiPoll() {
    clearTimeout(S.poll);
    const langkah = async () => {
      let j;
      try { j = await api(`/api/status?dari=${S.nLog}`); } catch (e) { S.poll = setTimeout(langkah, 3000); return; }
      if (!j.id) return;
      if (S.job?.id !== j.id && S.nLog) { S.nLog = 0; $('#log').replaceChildren(); j = await api('/api/status?dari=0'); }
      S.job = j;
      tambahLog(j.log || []);
      S.nLog = j.n_log;
      gambarProgres(j);
      perbaruiTombol();
      const sig = `${j.id}|${JSON.stringify(j.status)}`;
      if (sig !== S.riwSig) { S.riwSig = sig; muatRiwayat(); }
      // audit verifikator lain yang berjalan bersamaan & antrean (audit bisa berbarengan, maks. 2)
      const infoLain = [
        ...(j.audit_lain || []).map((x) => `${x.oleh || '-'} sedang mengaudit ${x.up3.map(nmUp3).join(', ')}`),
        ...((j.antrean || []).length ? [`antrean: ${j.antrean.map((x) => `${x.oleh || '-'} (${x.up3.map(nmUp3).join(', ')})`).join('; ')}`] : []),
      ].join(' · ');
      if (j.berjalan) {
        $('#jalan-note').textContent = `Berjalan ${Math.round(j.durasi)} dtk${j.sekarang ? ' · sedang ' + nmUp3(j.sekarang) : ''}${j.oleh ? ' · oleh ' + j.oleh : ''}${infoLain ? ' — ' + infoLain : ''}`;
        S.poll = setTimeout(langkah, 1200);
      } else if (j.antre_saya) {
        $('#jalan-note').textContent = `Audit Anda menunggu di antrean (${j.antre_saya}) dan akan mulai otomatis.${infoLain ? ' — ' + infoLain : ''}`;
        S.poll = setTimeout(langkah, 2000);
      } else {
        const ok = Object.values(j.status).filter((s) => s === 'selesai').length;
        $('#jalan-note').textContent = `Selesai dalam ${Math.round(j.durasi)} dtk: ${ok} dari ${j.daftar.length} UP3 berhasil.${ok ? ' Dashboard & peta sudah diperbarui.' : ''}`;
        if (ok) await segarkan();
        muatRiwayat();
      }
    };
    langkah();
  }

  // ---------- riwayat audit per UP3 ----------
  const RIW = { data: [], buka: null, memuat: false };
  const LABEL_STATUS = { selesai: 'Berhasil', gagal: 'Gagal', terputus: 'Terputus', dibatalkan: 'Dibatalkan', berjalan: 'Berjalan' };
  const KET_STATUS = {
    terputus: 'Log berhenti di tengah jalan: server/komputer dimatikan atau jendela server ditutup saat audit berjalan.',
    dibatalkan: 'Dihentikan lewat tombol Hentikan.',
  };
  function fmtWaktu(t) {
    const [tg, jam] = String(t || '').split(' ');
    const [y, m, d] = (tg || '').split('-').map(Number);
    if (!y) return t || '—';
    return `${d} ${BLN_PANJANG[m - 1].slice(0, 3)}${y !== new Date().getFullYear() ? ' ' + y : ''} · ${(jam || '').slice(0, 5)}`;
  }
  async function muatRiwayat() {
    if (!bisaAudit() || RIW.memuat) return;
    RIW.memuat = true;
    try {
      const r = await api('/api/riwayat');
      RIW.data = r.riwayat || [];
    } catch (e) {
      RIW.data = [];
      $('#riw-tbl tbody').replaceChildren(el('tr', {}, el('td', { colspan: 7, class: 'kosong' },
        /Tidak dikenal|404/.test(e.message) ? 'Server masih versi lama. Tutup jendela server lalu jalankan ulang jalankan_web.bat.' : `Riwayat tidak terbaca: ${e.message}`)));
      return;
    } finally { RIW.memuat = false; }
    const sel = $('#riw-up3');
    const kini = sel.value;
    const kode = [...new Set(RIW.data.map((e) => e.up3))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
    sel.replaceChildren(el('option', { value: '' }, 'Semua UP3'), ...kode.map((k) => el('option', { value: k }, nmUp3(k))));
    sel.value = kode.includes(kini) ? kini : '';
    gambarRiwayat();
  }
  function ringkasHasil(e) {
    if (e.status === 'selesai' || (e.status !== 'gagal' && Object.keys(e.skor || {}).length)) {
      const sk = Object.entries(e.skor || {}).map(([l, v]) => `${l} ${nf1.format(v.skor)}%`).join(' · ');
      return { teks: (sk || 'selesai') + (e.n_warn ? ` · ${e.n_warn} peringatan` : ''), judul: (e.warn || []).join('\n') };
    }
    const tahap = e.tahap_gagal_nama ? `Gagal di ${e.tahap_gagal_nama}` : 'Gagal';
    const err = (e.error || [])[0];
    if (e.status === 'gagal') {
      const sebagian = Object.keys(e.skor || {}).length ? ` (yang sudah selesai: ${Object.entries(e.skor).map(([l, v]) => `${l} ${nf1.format(v.skor)}%`).join(', ')})` : '';
      return { teks: `${tahap}${err ? ': ' + err : ''}${sebagian}`, judul: (e.error || []).join('\n') };
    }
    if (e.status === 'berjalan') return { teks: 'Sedang berjalan…', judul: '' };
    return { teks: `${KET_STATUS[e.status] || ''}${e.tahap_gagal_nama ? ' Terakhir di ' + e.tahap_gagal_nama + '.' : ''}`, judul: '' };
  }
  function gambarRiwayat() {
    const fUp3 = $('#riw-up3').value, fSt = $('#riw-status').value;
    // status terakhir per UP3
    const terakhir = new Map();
    for (const e of RIW.data) if (!terakhir.has(e.up3)) terakhir.set(e.up3, e);
    const urutK = [...terakhir.keys()].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
    $('#riw-terakhir').replaceChildren(...urutK.map((k) => {
      const e = terakhir.get(k);
      return el('button', {
        type: 'button', class: `riw-unit st-${e.status}${fUp3 === k ? ' aktif' : ''}`,
        title: `${nmUp3(k)} · audit terakhir ${fmtWaktu(e.mulai)} · ${LABEL_STATUS[e.status] || e.status}`,
        onclick: () => { $('#riw-up3').value = fUp3 === k ? '' : k; gambarRiwayat(); },
      }, el('span', { class: 'riw-led' }), el('b', {}, nmUp3(k).replace(/^UP3\s+/i, '')), el('small', {}, `${LABEL_STATUS[e.status] || e.status} · ${fmtWaktu(e.mulai)}`));
    }));
    const baris = RIW.data.filter((e) => (!fUp3 || e.up3 === fUp3)
      && (!fSt || (fSt === 'masalah' ? ['gagal', 'terputus', 'dibatalkan'].includes(e.status) : e.status === fSt)));
    const tb = $('#riw-tbl tbody');
    if (!baris.length) {
      tb.replaceChildren(el('tr', {}, el('td', { colspan: 7, class: 'kosong' }, RIW.data.length ? 'Tidak ada riwayat yang cocok dengan filter.' : 'Belum ada riwayat audit.')));
      return;
    }
    const isi = [];
    for (const e of baris.slice(0, 200)) {
      const id = `${e.job}|${e.up3}`;
      const h = ringkasHasil(e);
      const tr = el('tr', {
        class: `riw-baris${RIW.buka === id ? ' buka' : ''}`, tabindex: 0, 'aria-expanded': String(RIW.buka === id),
        onclick: () => bukaLog(e), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); bukaLog(e); } },
      },
      el('td', { class: 'riw-waktu' }, fmtWaktu(e.mulai)),
      el('td', {}, nmUp3(e.up3)),
      el('td', { class: 'riw-lap' }, (e.lapisan || '—').replace(/APPSR/g, 'SR & APP')),
      el('td', {}, el('span', { class: `riw-st st-${e.status}` }, LABEL_STATUS[e.status] || e.status)),
      el('td', { class: 'r' }, fmtDurasi(e.durasi_dtk)),
      el('td', { class: `riw-hasil${e.status === 'gagal' ? ' gagal' : ''}`, title: h.judul || h.teks }, h.teks),
      el('td', { class: 'riw-oleh' }, e.oleh || '—'));
      isi.push(tr);
      if (RIW.buka === id) {
        isi.push(el('tr', { class: 'riw-log-baris' }, el('td', { colspan: 7 },
          el('div', { class: 'riw-unduh' },
            el('span', { class: 'note' }, `${nmUp3(e.up3)} · ${fmtWaktu(e.mulai)}:`),
            el('a', { class: 'btn-ghost btn-sm', href: `api/unduh_laporan?up3=${encodeURIComponent(e.up3)}&tanggal=${encodeURIComponent(e.tanggal_run || 'terakhir')}`,
              title: 'Laporan Hasil Audit (Excel): skor tiap layer & persentase lolos setiap rule' }, 'Unduh laporan hasil audit (Excel)')),
          el('pre', { class: 'log riw-log', id: 'riw-log' }, 'Memuat log…'))));
      }
    }
    tb.replaceChildren(...isi);
    if (RIW.buka && RIW.logTeks && $('#riw-log')) tampilLogRiwayat();
  }
  function tampilLogRiwayat() {
    const box = $('#riw-log');
    if (!box) return;
    box.replaceChildren(...RIW.logTeks.map((t) => {
      const kelas = /\bERROR\b/.test(t) ? 'e' : /\bWARN\b/.test(t) ? 'w' : /Selesai|Status UP3: selesai/.test(t) ? 'ok' : '';
      return el('span', { class: kelas }, t.replace(/\] (INFO|WARN|ERROR) /, '] ') + '\n');
    }));
    const err = box.querySelector('.e');
    if (err) box.scrollTop = Math.max(0, err.offsetTop - 40); else box.scrollTop = box.scrollHeight;
  }
  async function bukaLog(e) {
    const id = `${e.job}|${e.up3}`;
    if (RIW.buka === id) { RIW.buka = null; RIW.logTeks = null; gambarRiwayat(); return; }
    RIW.buka = id; RIW.logTeks = null;
    gambarRiwayat();
    try {
      const r = await api(`/api/riwayat_log?job=${encodeURIComponent(e.job)}&up3=${encodeURIComponent(e.up3)}`);
      if (RIW.buka !== id) return;
      RIW.logTeks = r.log || [];
    } catch (err) {
      RIW.logTeks = [`Log tidak bisa dibuka: ${err.message}`];
    }
    tampilLogRiwayat();
  }
  $('#riw-up3').addEventListener('change', gambarRiwayat);
  $('#riw-status').addEventListener('change', gambarRiwayat);
  $('#riw-muat').addEventListener('click', muatRiwayat);

  // ---------- reset minggu terakhir ----------
  const RESET = { info: null };
  async function muatReset() {
    muatHapus();
    muatDeploy();
    const box = $('#reset-box');
    if (!adalahAdminUid()) { box.hidden = true; return; }
    try {
      const r = await api('/api/reset_info', {});
      RESET.info = r.info;
      box.hidden = !r.info && !r.ada_cadangan;
      $('#btn-reset').hidden = !r.info;
      $('#btn-pulih').hidden = !r.ada_cadangan;
      if (r.info) {
        const i = r.info;
        $('#reset-ket').textContent = `${labelMinggu(dariKunci(i.minggu))} · ${i.jml_run} hasil audit (${i.layer.join(', ')}) · ${i.up3.map(nmUp3).join(', ')}. Hapus untuk mengulang audit minggu ini dari awal.`;
        $('#btn-reset').textContent = `Reset ${labelMinggu(dariKunci(i.minggu))}`;
      } else {
        $('#reset-ket').textContent = 'Belum ada hasil audit.';
      }
    } catch (e) { box.hidden = true; }
  }
  $('#btn-reset').addEventListener('click', async () => {
    const i = RESET.info;
    if (!i) return;
    const lbl = labelMinggu(dariKunci(i.minggu));
    if (!confirm(`Hapus semua hasil audit ${lbl}?\n\n${i.jml_run} hasil (${i.layer.join(', ')}) untuk ${i.up3.map(nmUp3).join(', ')}, tanggal ${i.tanggal.join(', ')}.\nSkor dashboard minggu ini dan temuan di peta ikut terhapus. UP3 yang punya hasil minggu sebelumnya akan kembali memakai skor lama, TAPI peta temuannya kosong sampai UP3 itu diaudit ulang.\n\nData disalin dulu ke folder cadangan, jadi masih bisa dibatalkan.`)) return;
    $('#btn-reset').disabled = true;
    try {
      await api('/api/reset_minggu', { minggu: i.minggu });
      $('#jalan-note').textContent = `${lbl} sudah direset. Jalankan audit lagi untuk mengisi minggu ini.`;
      segarkan().catch(() => {});
    } catch (e) {
      $('#jalan-note').textContent = `Reset gagal: ${e.message}`;
    } finally { $('#btn-reset').disabled = false; muatReset(); }
  });
  $('#btn-pulih').addEventListener('click', async () => {
    if (!confirm('Kembalikan data dari reset terakhir? Hasil audit yang dijalankan sesudah reset untuk minggu itu akan tertimpa data lama.')) return;
    $('#btn-pulih').disabled = true;
    try {
      const r = await api('/api/pulihkan_reset', {});
      $('#jalan-note').textContent = `Reset dibatalkan${r.info?.minggu ? ': ' + labelMinggu(dariKunci(r.info.minggu)) + ' kembali' : ''}.`;
      segarkan().catch(() => {});
    } catch (e) {
      $('#jalan-note').textContent = `Gagal membatalkan reset: ${e.message}`;
    } finally { $('#btn-pulih').disabled = false; muatReset(); }
  });

  // ---------- deploy kode web ke server (deploy_server.py) ----------
  const DEP = { info: null };
  function gambarDeploy(i) {
    DEP.info = i;
    $('#dep-tujuan').value = i.tujuan || '';
    const n = (i.berubah?.length || 0) + (i.baru?.length || 0);
    const akhir = i.terakhir ? ` Deploy terakhir: ${String(i.terakhir.waktu || '').replace('T', ' ')} oleh ${i.terakhir.oleh || '-'}${i.terakhir.rollback_dari ? ' (rollback)' : ''}.` : '';
    $('#dep-ket').textContent = (i.siap ? (n ? `${n} file siap dikirim (${i.berubah.length} berubah, ${i.baru.length} baru).` : 'Server sudah sama dengan web ini.') : (i.pesan || '—')) + akhir;
    $('#btn-deploy').disabled = !i.siap || !n;
    $('#btn-dep-rollback').hidden = !(i.cadangan || []).length;
    const daftar = [...(i.berubah || []).map((f) => `${f} (berubah)`), ...(i.baru || []).map((f) => `${f} (baru)`)];
    $('#dep-rinci').hidden = !daftar.length;
    $('#dep-daftar').replaceChildren(...daftar.slice(0, 300).map((t) => el('li', {}, t)));
  }
  async function muatDeploy() {
    const box = $('#deploy-box');
    if (!adalahAdminUid()) { box.hidden = true; return; }
    try { box.hidden = false; gambarDeploy((await api('/api/deploy_info', {})).info); } catch (e) { box.hidden = true; }
  }
  $('#btn-dep-simpan').addEventListener('click', async () => {
    $('#btn-dep-simpan').disabled = true; $('#dep-ket').textContent = 'Memeriksa folder server...';
    try { gambarDeploy((await api('/api/deploy_atur', { tujuan: $('#dep-tujuan').value.trim() })).info); }
    catch (e) { $('#dep-ket').textContent = `Gagal: ${e.message}`; } finally { $('#btn-dep-simpan').disabled = false; }
  });
  $('#btn-deploy').addEventListener('click', async () => {
    const i = DEP.info; if (!i) return;
    const n = (i.berubah?.length || 0) + (i.baru?.length || 0);
    if (!confirm(`Kirim ${n} file kode ke server?\n\n${i.tujuan}\n\nFile lama di server dicadangkan dulu (bisa dibatalkan). Data audit, sandi, akun, dan config server tidak diubah. Server memuat ulang sendiri setelah audit yang berjalan selesai.`)) return;
    $('#btn-deploy').disabled = true; $('#dep-ket').textContent = 'Mengirim ke server...';
    try {
      const h = (await api('/api/deploy', {})).hasil;
      $('#jalan-note').textContent = `Deploy selesai: ${h.berubah.length} file diperbarui, ${h.baru.length} file baru${h.cadangan ? ` (cadangan ${h.cadangan})` : ''}. Server memuat ulang otomatis.`;
    } catch (e) { $('#jalan-note').textContent = `Deploy gagal: ${e.message}`; } finally { muatDeploy(); }
  });
  $('#btn-dep-rollback').addEventListener('click', async () => {
    const nama = (DEP.info?.cadangan || [])[0];
    if (!nama || !confirm(`Kembalikan file server ke kondisi sebelum deploy ${nama}?`)) return;
    try {
      const h = (await api('/api/deploy_rollback', { nama })).hasil;
      $('#jalan-note').textContent = `Deploy dibatalkan: ${h.jumlah_file} file dikembalikan dari cadangan ${h.rollback_dari}. Server memuat ulang otomatis.`;
    } catch (e) { $('#jalan-note').textContent = `Gagal membatalkan deploy: ${e.message}`; } finally { muatDeploy(); }
  });

  // ---------- hapus hasil audit per aset (UP3 x layer x tanggal) ----------
  const HPS = { daftar: [], info: null };
  async function muatHapus() {
    const box = $('#hapus-box');
    if (!adalahAdminUid()) { box.hidden = true; return; }
    try {
      HPS.daftar = (await api('/api/daftar_audit', {})).audit || [];
    } catch (e) { box.hidden = true; return; }
    box.hidden = !HPS.daftar.length;
    const up3 = $('#hps-up3'), lama = up3.value;
    const kode = [...new Set(HPS.daftar.map((d) => d.up3))].sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
    up3.replaceChildren(...kode.map((k) => el('option', { value: k }, `${k} · ${nmUp3(k)}`)));
    if (kode.includes(lama)) up3.value = lama;
    isiHapusLayer();
  }
  function isiHapusLayer() {
    const ly = $('#hps-layer'), lama = ly.value;
    const ada = ['JTM', 'JTR', 'SR', 'APP'].filter((l) => HPS.daftar.some((d) => d.up3 === $('#hps-up3').value && d.layer === l));
    ly.replaceChildren(...ada.map((l) => el('option', { value: l }, l)));
    if (ada.includes(lama)) ly.value = lama;
    isiHapusTgl();
  }
  function isiHapusTgl() {
    const tg = $('#hps-tgl'), lama = tg.value;
    const ada = HPS.daftar.filter((d) => d.up3 === $('#hps-up3').value && d.layer === $('#hps-layer').value);
    tg.replaceChildren(...ada.map((d) => el('option', { value: d.tanggal },
      `${fTgl(d.tanggal)} · skor ${d.skor == null ? '—' : nf1.format(d.skor) + '%'}`)));
    if (ada.some((d) => d.tanggal === lama)) tg.value = lama;
    tutupRincianHapus();
  }
  function tutupRincianHapus() { HPS.info = null; $('#hps-rincian').hidden = true; $('#hps-rincian').replaceChildren(); }
  $('#hps-up3').addEventListener('change', isiHapusLayer);
  $('#hps-layer').addEventListener('change', isiHapusTgl);
  $('#hps-tgl').addEventListener('change', tutupRincianHapus);
  $('#btn-hps-cek').addEventListener('click', async () => {
    const pilih = { up3: $('#hps-up3').value, layer: $('#hps-layer').value, tanggal: $('#hps-tgl').value };
    if (!pilih.up3 || !pilih.layer || !pilih.tanggal) return;
    const box = $('#hps-rincian');
    box.hidden = false; box.replaceChildren(el('p', {}, 'Mengidentifikasi data yang akan terhapus…'));
    try {
      const i = (await api('/api/hapus_info', pilih)).info;
      HPS.info = i;
      const nama = `${i.layer} ${nmUp3(i.up3)} (${i.up3}) tanggal ${fTgl(i.tanggal)}`;
      const sesudah = i.kembali_ke
        ? `Tabel Konektivitas kembali memakai audit ${i.layer} tanggal ${fTgl(i.kembali_ke)} untuk UP3 ini${i.terbaru ? '' : ' (audit sesudahnya tetap ada)'}.`
        : (i.audit_lain.length ? `Masih ada audit ${i.layer} lain untuk UP3 ini: ${i.audit_lain.map(fTgl).join(', ')}.`
          : `UP3 ini tidak punya audit ${i.layer} lagi; kolom ${i.layer} akan kosong sampai diaudit ulang.`);
      box.replaceChildren(
        el('h4', {}, `Identifikasi: hapus hasil audit ${nama}`),
        el('p', {}, `Skor ${i.skor == null ? '—' : nf1.format(i.skor) + '%'} · ${nf0.format(i.jml_aset || 0)} aset · ${nf0.format(i.aset_bermasalah || 0)} bermasalah · dijalankan ${i.dibuat ? i.dibuat.replace('T', ' ') : '-'}`),
        el('b', {}, 'Yang akan dihapus dari web:'),
        el('ul', {},
          el('li', {}, `${i.jml_run} catatan hasil audit (riwayat skor ${labelMinggu(dariKunci(i.minggu))})`),
          el('li', {}, `${nf0.format(i.jml_penyulang)} baris skor penyulang (${nf0.format(i.jml_penyulang_unik)} penyulang)`),
          el('li', {}, `${nf0.format(i.jml_baris_rule)} baris rekap per rule`),
          el('li', {}, i.file_temuan ? `Temuan di peta: ${nf0.format(i.jml_titik_peta || 0)} titik (${i.file_temuan.replace('temuan/', '')}). Peta ${i.layer} UP3 ini kosong sampai diaudit ulang.`
            : 'Temuan di peta: tidak ada yang terhapus (peta sedang menampilkan audit tanggal lain).')),
        el('b', {}, 'Sesudah dihapus:'), el('ul', {}, el('li', {}, sesudah)),
        el('p', { class: 'aman' }, 'Tidak disentuh: rules & logika audit, kolom qc_* di tabel server, data GIS asli, dan audit UP3/layer/tanggal lain. Data yang dihapus dicadangkan dulu dan bisa dikembalikan lewat tombol "Batalkan reset terakhir".'),
        el('p', { class: 'gagal', id: 'hps-galat', hidden: true }),
        el('div', { class: 'ctl' },
          el('button', { type: 'button', class: 'btn-ghost btn-bahaya', id: 'btn-hps' }, `Hapus hasil audit ${i.layer} ${fTgl(i.tanggal)}`),
          el('button', { type: 'button', class: 'btn-ghost', onclick: tutupRincianHapus }, 'Batal')));
      $('#btn-hps').addEventListener('click', jalankanHapus);
      if (S.job && S.job.berjalan) {
        $('#hps-galat').hidden = false;
        $('#hps-galat').textContent = 'Audit sedang berjalan. Hapus baru bisa dilakukan setelah audit selesai (supaya tidak bentrok dengan data yang sedang ditulis). Klik "Periksa dulu" lagi setelah audit selesai.';
        $('#btn-hps').disabled = true;
      }
    } catch (e) {
      box.replaceChildren(el('p', { class: 'gagal' }, `Tidak bisa mengidentifikasi: ${e.message}`));
    }
  });
  async function jalankanHapus() {
    const i = HPS.info;
    if (!i) return;
    if (!confirm(`Yakin hapus hasil audit ${i.layer} ${nmUp3(i.up3)} tanggal ${fTgl(i.tanggal)}?\n\nRincian sudah ditampilkan. Data dicadangkan dan bisa dikembalikan lewat "Batalkan reset terakhir".`)) return;
    const b = $('#btn-hps'); b.disabled = true; b.textContent = 'Menghapus…';
    try {
      await api('/api/hapus_audit', { up3: i.up3, layer: i.layer, tanggal: i.tanggal });
      $('#jalan-note').textContent = `Hasil audit ${i.layer} ${nmUp3(i.up3)} tanggal ${fTgl(i.tanggal)} sudah dihapus dari web (cadangan tersimpan).`;
      tutupRincianHapus();
      segarkan().catch(() => {});
    } catch (e) {
      b.disabled = false; b.textContent = 'Coba hapus lagi';
      $('#jalan-note').textContent = `Hapus gagal: ${e.message}`;
      const g = $('#hps-galat');
      if (g) { g.hidden = false; g.textContent = `Hapus GAGAL, tidak ada data yang dihapus: ${e.message}`; }
    } finally { muatReset(); }
  }

  // ---------- panel Laporan Hasil Audit (Excel persentase per rule) ----------
  const LAP = { data: null };
  const AMBANG_BAIK = 95;
  async function muatLaporan() {
    try {
      if (STATIS) {   // dashboard statis: laporan Excel sudah disiapkan saat ekspor (audit terakhir tiap UP3)
        const j = await ambilJSON('data/laporan/pilihan.json');
        LAP.data = (j.up3 || []).filter((u) => u.file);
        LAP.semua = j.semua;
      } else {
        const res = await fetch('api/laporan_pilihan', { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        LAP.data = (await res.json()).up3 || [];
      }
    } catch (e) { LAP.data = null; }
    const panel = $('#lap-panel');
    panel.hidden = !LAP.data || !LAP.data.length;
    if (panel.hidden) return;
    const sel = $('#lap-up3'), kini = sel.value;
    sel.replaceChildren(el('option', { value: '' }, 'Semua UP3 (rekap + per UP3)'),
      ...LAP.data.map((u) => el('option', { value: u.kode }, u.nama)));
    sel.value = LAP.data.some((u) => u.kode === kini) ? kini : (S.up3 && LAP.data.some((u) => u.kode === S.up3) ? S.up3 : '');
    isiTglLaporan();
  }
  function isiTglLaporan() {
    const u = (LAP.data || []).find((x) => x.kode === $('#lap-up3').value);
    const tgl = $('#lap-tgl');
    if (!u || STATIS) {
      tgl.replaceChildren(el('option', { value: 'terakhir' }, u ? 'Terakhir (tiap layer)' : 'Terakhir tiap UP3'));
      tgl.disabled = true;
    } else {
      tgl.disabled = false;
      tgl.replaceChildren(el('option', { value: 'terakhir' }, 'Terakhir (tiap layer)'),
        ...u.audit.map((a) => el('option', { value: a.tanggal }, `${fmtTgl(a.tanggal)} · ${Object.keys(a.skor).join(', ')}`)));
    }
    gambarSkorLaporan();
  }
  function fmtTgl(t) {
    const [y, m, d] = String(t).split('-').map(Number);
    return y ? `${d} ${BLN_PANJANG[m - 1]} ${y}` : t;
  }
  function gambarSkorLaporan() {
    const box = $('#lap-skor');
    const u = (LAP.data || []).find((x) => x.kode === $('#lap-up3').value);
    if (!u) {
      box.replaceChildren(el('span', { class: 'note', style: { margin: 0 } },
        `${LAP.data.length} UP3 · sheet pertama berisi rekap skor semua UP3, lalu satu sheet laporan per UP3.`));
      return;
    }
    const t = $('#lap-tgl').value;
    const skor = {};
    if (t === 'terakhir') { for (const a of [...u.audit].reverse()) Object.assign(skor, a.skor); } else Object.assign(skor, (u.audit.find((a) => a.tanggal === t) || {}).skor);
    box.replaceChildren(...['JTM', 'JTR', 'SR', 'APP'].map((l) => {
      const v = skor[l];
      const kls = v == null ? 'kosong' : v >= AMBANG_BAIK ? 'baik' : v >= AMBANG ? 'cukup' : 'kritis';
      return el('div', { class: `lap-chip ${kls}`, title: v == null ? 'Belum diaudit pada pilihan ini' : `Skor ${l}` },
        el('b', {}, l), el('span', {}, v == null ? '—' : `${nf1.format(v)}%`));
    }));
  }
  function unduhLaporan() {
    const up3 = $('#lap-up3').value, tgl = $('#lap-tgl').value || 'terakhir';
    const st = $('#lap-st');
    if (STATIS) {
      const d = up3 ? (LAP.data || []).find((x) => x.kode === up3) : LAP.semua;
      if (!d || !d.file) { st.textContent = 'Laporan untuk pilihan ini belum tersedia.'; return; }
      pemicuUnduh('data/' + d.file + '?v=' + Date.now(), d.nama_file || '');
      st.textContent = 'Laporan diunduh ke folder Downloads.';
      return;
    }
    let f = $('#frame-lap');
    if (!f) { f = el('iframe', { id: 'frame-lap', title: 'unduhan laporan', style: { display: 'none' } }); document.body.append(f); }
    const tanda = String(Date.now());
    st.textContent = 'Menyiapkan laporan…';
    $('#lap-unduh').disabled = true;
    const selesai = (teks) => { clearInterval(cek); $('#lap-unduh').disabled = false; st.textContent = teks; };
    const cek = setInterval(() => {
      if (document.cookie.split('; ').includes(`lap_siap=${tanda}`)) selesai('Laporan sudah diunduh ke folder Downloads.');
    }, 500);
    setTimeout(() => { if ($('#lap-unduh').disabled) selesai(''); }, 120000);
    f.onload = () => {
      let t = '';
      try { t = f.contentDocument?.body?.innerText || ''; } catch (e) { t = ''; }
      if (!t) return;
      let pesan = t;
      try { pesan = JSON.parse(t).error || t; } catch (e) { /* teks biasa */ }
      selesai(`Gagal: ${String(pesan).slice(0, 200)}`);
    };
    f.src = `api/unduh_laporan?up3=${encodeURIComponent(up3)}&tanggal=${encodeURIComponent(tgl)}&tanda=${tanda}`;
  }
  $('#lap-up3').addEventListener('change', isiTglLaporan);
  $('#lap-tgl').addEventListener('change', gambarSkorLaporan);
  $('#lap-unduh').addEventListener('click', unduhLaporan);

  async function segarkan() {
    muatLaporan();
    await muatData();
    gambarHeader();
    gambarDashboard();
    if (S.view === 'peta') await muatUp3(S.mapUp3 || S.up3);
    if (S.api) gambarSumber();
    if (S.view === 'audit') muatReset();
  }

  // ======================= pilih folder / GDB =======================
  // Browser tidak boleh membaca path di komputer, jadi isi folder diminta ke server lokal.
  const DLG = { mode: 'gdb', baris: null, path: '', induk: null, tahap: 'jelajah', hasil: [] };
  const ingatPath = (p) => { try { localStorage.setItem('audit_folder_terakhir', p); } catch (e) { /* abaikan */ } };
  const pathTerakhir = () => { try { return localStorage.getItem('audit_folder_terakhir') || ''; } catch (e) { return ''; } };
  const folderInduk = (p) => String(p || '').replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '');

  // Cocokkan nama file GDB ke daftar UP3 (kode atau nama), mis. UP3_KLATEN.gdb -> KLATEN.
  function cocokDaftar(path) {
    const nama = String(path).split(/[\\/]/).pop().replace(/\.gdb$/i, '').toUpperCase();
    const kata = ` ${nama.replace(/[^A-Z0-9]+/g, ' ')} `;
    return S.daftarUp3.find((d) => d.kode && new RegExp(`(^|\\D)${d.kode}(\\D|$)`).test(nama))
      || S.daftarUp3.find((d) => d.kode && d.nama && kata.includes(` ${d.nama.toUpperCase().replace(/^UP3\s+/, '').replace(/[^A-Z0-9]+/g, ' ').trim()} `))
      || null;
  }

  function tebakUp3(path) {
    const nama = String(path).split(/[\\/]/).pop().replace(/\.gdb$/i, '');
    const m = nama.match(/(?<!\d)(\d{4,5})(?!\d)/);
    let sisa = nama.replace(/(?<!\d)\d{4,5}(?!\d)/g, ' ').replace(/[_\-.]+/g, ' ').trim().replace(/\s+/g, ' ').toUpperCase();
    if (sisa && !sisa.startsWith('UP3')) sisa = `UP3 ${sisa}`;
    return { kode: m ? m[1] : nama.toUpperCase(), nama: sisa === 'UP3' ? '' : sisa };
  }

  function bukaFolder(mode, baris) {
    Object.assign(DLG, { mode, baris, tahap: 'jelajah', hasil: [] });
    $('#dlg-judul').textContent = mode === 'gdb' ? `Pilih GDB${baris && baris.kode ? ' untuk UP3 ' + nmUp3(baris.kode) : ''}` : 'Tambah UP3 dari folder';
    $('#dlg-ket').textContent = mode === 'gdb'
      ? 'Buka folder sampai terlihat GDB-nya (ditandai ◆), lalu klik GDB tersebut.'
      : 'Buka folder yang berisi GDB per UP3, lalu klik "Cari GDB di folder ini". Subfolder sampai 2 tingkat ikut dicari.';
    $('#dlg-ok').hidden = mode !== 'scan';
    $('#dlg-ok').textContent = 'Cari GDB di folder ini';
    $('#dlg-hasil').hidden = true;
    $('#dlg-list').hidden = false;
    $('#dlg-folder').showModal();
    keFolder(baris && baris.gdb ? folderInduk(baris.gdb) : pathTerakhir());
  }

  async function keFolder(path) {
    $('#dlg-status').textContent = 'Memuat…';
    let r;
    try { r = await api(`/api/jelajah?path=${encodeURIComponent(path || '')}`); } catch (e) {
      if (path) return keFolder('');
      $('#dlg-status').textContent = e.message;
      return;
    }
    DLG.path = r.path; DLG.induk = r.induk;
    $('#dlg-path').textContent = r.path || 'Pilih drive';
    $('#dlg-naik').disabled = r.induk == null;
    $('#dlg-ok').disabled = !r.path;
    const nGdb = r.folder.filter((f) => f.gdb).length;
    $('#dlg-status').textContent = r.path ? `${nf0.format(r.folder.length - nGdb)} folder · ${nf0.format(nGdb)} GDB` : '';
    const pilihMode = DLG.mode === 'gdb';
    $('#dlg-list').replaceChildren(...(r.folder.length ? r.folder.map((f) => el('button', {
      type: 'button',
      onclick: () => (f.gdb ? (pilihMode ? pilihGdb(f.path) : null) : keFolder(f.path)),
      'aria-disabled': f.gdb && !pilihMode ? 'true' : null,
    },
    el('span', { class: 'ik', 'aria-hidden': 'true' }, f.gdb ? '◆' : '▸'),
    el('span', { class: f.gdb ? 'gdb' : '' }, f.nama),
    f.gdb ? el('span', { class: 'aksi' }, pilihMode ? (dipakai(f.path) ? `sudah dipakai UP3 ${dipakai(f.path)}` : 'Pilih') : 'GDB') : null)) : [el('div', { class: 'kosong' }, 'Tidak ada subfolder di sini.')]));
  }

  function dipakai(path) {
    const u = (S.cfg.up3 || []).find((x) => x !== DLG.baris && String(x.gdb || '').toLowerCase() === String(path).toLowerCase());
    return u ? u.kode : '';
  }

  function pilihGdb(path, dariExplorer) {
    const u = DLG.baris;
    if (!u) return;
    u.gdb = path;
    const cocok = cocokDaftar(path);
    const dipakai = new Set((S.cfg.up3 || []).filter((x) => x !== u).map((x) => String(x.kode)));
    if (!u.kode && cocok && !dipakai.has(cocok.kode)) { u.kode = cocok.kode; u.nama = cocok.nama; S.pilih.add(cocok.kode); }
    ingatPath(folderInduk(path));
    S.kotor = true;
    if (!dariExplorer) $('#dlg-folder').close();
    gambarSumber(); perbaruiTombol();
    muatFc([path], true);
  }

  async function cariGdbDiFolder() {
    if (DLG.tahap === 'hasil') return tambahHasil();
    $('#dlg-status').textContent = 'Mencari GDB…';
    let r;
    try { r = await api(`/api/cari_gdb?path=${encodeURIComponent(DLG.path)}`); } catch (e) { $('#dlg-status').textContent = e.message; return; }
    ingatPath(DLG.path);
    const adaGdb = new Set((S.cfg.up3 || []).map((u) => String(u.gdb || '').toLowerCase()));
    const adaKode = new Set((S.cfg.up3 || []).map((u) => String(u.kode || '')));
    DLG.hasil = r.gdb.map((g) => {
      const c = cocokDaftar(g.gdb);
      const kode = c ? c.kode : '';
      return { ...g, kode, nama: c ? c.nama : '', sudah: adaGdb.has(g.gdb.toLowerCase()), dobel: !!kode && adaKode.has(kode) };
    });
    DLG.tahap = 'hasil';
    $('#dlg-list').hidden = true;
    const box = $('#dlg-hasil');
    box.hidden = false;
    if (!DLG.hasil.length) {
      box.replaceChildren(el('div', { class: 'kosong' }, 'Tidak ada GDB di folder ini. Klik Batal lalu pilih folder lain.'));
      $('#dlg-ok').hidden = true;
      return;
    }
    box.replaceChildren(...DLG.hasil.map((g, i) => {
      const cb = el('input', { type: 'checkbox', onchange: (e) => { g.pakai = e.target.checked; hitungHasil(); } });
      g.pakai = !g.sudah;
      cb.checked = g.pakai;
      cb.disabled = g.sudah;
      const pilih = el('select', { class: 'kode-up3', 'aria-label': `UP3 untuk GDB baris ${i + 1}`, onchange: (e) => {
        const d = S.daftarUp3[+e.target.value]; g.kode = d ? d.kode : ''; g.nama = d ? d.nama : ''; hitungHasil();
      } }, el('option', { value: '' }, '— pilih UP3 —'),
      ...S.daftarUp3.map((d, j) => el('option', { value: String(j), disabled: d.kode ? null : true }, `${d.nama} · ${d.kode || 'kode belum diisi'}`)));
      const j0 = S.daftarUp3.findIndex((d) => d.kode && d.kode === g.kode);
      if (j0 >= 0) pilih.value = String(j0);
      return el('label', {}, cb, pilih,
        el('span', {}, el('div', { class: 'p' }, g.gdb),
          g.sudah ? el('div', { class: 'note', style: { margin: 0 } }, 'sudah terdaftar') :
            g.dobel ? el('div', { class: 'note', style: { margin: 0, color: '#9A5B00' } }, `UP3 ${g.kode} sudah ada: path GDB-nya akan diganti dengan ini`) : null));
    }));
    hitungHasil();
  }

  function hitungHasil() {
    const n = DLG.hasil.filter((g) => g.pakai && !g.sudah && g.kode).length;
    $('#dlg-ok').hidden = false;
    $('#dlg-ok').disabled = !n;
    $('#dlg-ok').textContent = `Pakai ${n} GDB`;
    $('#dlg-status').textContent = `${nf0.format(DLG.hasil.length)} GDB ditemukan. Pilih UP3 untuk tiap GDB (yang namanya cocok sudah terpilih).`;
  }

  function tambahHasil() {
    S.cfg.up3 = S.cfg.up3 || [];
    let n = 0, ganti = 0;
    for (const g of DLG.hasil) {
      if (!g.pakai || g.sudah || !g.kode) continue;
      const ada = S.cfg.up3.find((u) => String(u.kode) === g.kode);
      if (ada) { ada.gdb = g.gdb; if (!ada.nama && g.nama) ada.nama = g.nama; ganti += 1; }
      else { S.cfg.up3.push({ kode: g.kode, nama: g.nama, gdb: g.gdb, jtr: '', trafo: '', gardu: '' }); n += 1; }
      S.pilih.add(g.kode);
    }
    S.kotor = true;
    $('#dlg-folder').close();
    gambarSumber(); perbaruiTombol();
    $('#src-note').textContent = `${n} UP3 ditambahkan${ganti ? `, ${ganti} path GDB diperbarui` : ''}.`;
    muatFc(DLG.hasil.filter((g) => g.pakai && !g.sudah).map((g) => g.gdb), true);
  }

  // Jendela File Explorer asli (dibuka server di komputer ini). Bila gagal,
  // jatuh ke penjelajah folder di dalam web.
  async function explorer(judul, awal, mode) {
    try {
      const r = await api('/api/dialog_folder', { judul, awal: awal || pathTerakhir(), mode });
      return r.batal ? { batal: true } : { path: r.path };
    } catch (e) {
      return { gagal: e.message };
    }
  }

  async function pilihNativeDb(u) {
    $('#src-note').textContent = 'Jendela File Explorer terbuka. Pilih file koneksi database (.sde) atau GeoPackage (.gpkg).';
    const r = await explorer(`Pilih koneksi database / GeoPackage${u.kode ? ' untuk UP3 ' + nmUp3(u.kode) : ''}`, u.gdb ? folderInduk(u.gdb) : '', 'file');
    if (r.batal) { $('#src-note').textContent = 'Pemilihan dibatalkan.'; return; }
    if (r.gagal) { $('#src-note').textContent = `File Explorer tidak bisa dibuka: ${r.gagal}. Path .sde/.gpkg bisa diketik langsung di kolom Path.`; return; }
    DLG.baris = u;
    pilihGdb(r.path, true);
    $('#src-note').textContent = /\.sde$/i.test(r.path)
      ? 'Koneksi database dipilih. Feature class dibaca dari database (bisa agak lama); hasil audit tidak ditulis ke tabel database.'
      : 'GeoPackage dipilih. Feature class dibaca dari file.';
  }

  async function pilihNative(u) {
    $('#src-note').textContent = 'Jendela File Explorer terbuka. Pilih folder .gdb lalu klik "Select Folder" (bisa tertutup jendela browser).';
    const r = await explorer(`Pilih GDB${u.kode ? ' untuk UP3 ' + nmUp3(u.kode) : ''}`, u.gdb ? folderInduk(u.gdb) : '');
    if (r.batal) { $('#src-note').textContent = 'Pemilihan dibatalkan.'; return; }
    if (r.gagal) { $('#src-note').textContent = 'File Explorer tidak bisa dibuka, memakai penjelajah di web.'; bukaFolder('gdb', u); return; }
    if (!/\.gdb$/i.test(r.path) && !confirm(`Folder yang dipilih bukan .gdb:\n${r.path}\n\nTetap pakai?`)) {
      $('#src-note').textContent = 'Dibatalkan. Pilih folder yang namanya berakhiran .gdb.';
      return;
    }
    DLG.baris = u;
    pilihGdb(r.path, true);
  }

  async function scanNative() {
    $('#src-note').textContent = 'Jendela File Explorer terbuka. Pilih folder yang berisi GDB per UP3.';
    const r = await explorer('Pilih folder yang berisi GDB per UP3', '');
    if (r.batal) { $('#src-note').textContent = 'Pemilihan dibatalkan.'; return; }
    if (r.gagal) { $('#src-note').textContent = ''; bukaFolder('scan', null); return; }
    $('#src-note').textContent = '';
    Object.assign(DLG, { mode: 'scan', baris: null, tahap: 'jelajah', hasil: [], path: r.path, induk: folderInduk(r.path) });
    $('#dlg-judul').textContent = 'Tambah UP3 dari folder';
    $('#dlg-ket').textContent = 'Periksa kode & nama UP3 hasil tebakan dari nama file, lalu klik Pakai.';
    $('#dlg-path').textContent = r.path;
    $('#dlg-list').hidden = true;
    $('#dlg-folder').showModal();
    await cariGdbDiFolder();
  }

  $('#btn-scan')?.addEventListener('click', scanNative);
  $('#dlg-tutup').addEventListener('click', () => $('#dlg-folder').close());
  $('#dlg-batal').addEventListener('click', () => $('#dlg-folder').close());
  $('#dlg-drive').addEventListener('click', () => { DLG.tahap = 'jelajah'; $('#dlg-hasil').hidden = true; $('#dlg-list').hidden = false; $('#dlg-ok').hidden = DLG.mode !== 'scan'; $('#dlg-ok').textContent = 'Cari GDB di folder ini'; keFolder(''); });
  $('#dlg-naik').addEventListener('click', () => { DLG.tahap = 'jelajah'; $('#dlg-hasil').hidden = true; $('#dlg-list').hidden = false; $('#dlg-ok').hidden = DLG.mode !== 'scan'; $('#dlg-ok').textContent = 'Cari GDB di folder ini'; keFolder(DLG.induk || ''); });
  $('#dlg-ok').addEventListener('click', cariGdbDiFolder);

  // ======================= perbandingan mesin ArcGIS vs PostGIS =======================
  const BD = { siap: false };
  async function muatBanding() {
    if (!BD.siap) {
      BD.siap = true;
      const sel = $('#bd-up3');
      sel.replaceChildren(...(S.daftarUp3 || []).filter((d) => d.kode).map((d) => el('option', { value: d.kode }, `${d.kode} · ${d.nama}`)));
      if (S.up3 && [...sel.options].some((o) => o.value === String(S.up3))) sel.value = String(S.up3);
      $('#bd-cek').addEventListener('click', bandingkan);
      $('#bd-impor').addEventListener('click', imporLama);
      pantauImpor(false);
      try {
        const m = await api('/api/mesin');
        const at = (m.aturan || []).filter((x) => x.status !== 'tidak_ada_di_lama');
        const beda = at.filter((x) => x.status !== 'sama').map((x) => x.file);
        $('#bd-asal').textContent = m.pembanding + (m.pembanding_ada ? '' : ' (folder tidak ditemukan!)')
          + (at.length ? (beda.length ? ` · ⚠ file aturan belum sama: ${beda.join(', ')} (disamakan otomatis saat audit berikutnya)`
            : ` · ✓ ${at.length} file rules & logika identik dengan web lama`) : '');
      } catch (e) { /* abaikan */ }
    }
    muatRingkasBanding();
  }
  const bdTgl = (r) => (r ? `${fTgl(r.tanggal_run)}${r.dibuat ? ' · ' + String(r.dibuat).slice(11, 16) : ''}` : '—');
  function kartuMesin(judul, r) {
    if (!r) return el('div', {}, el('h4', {}, judul), el('b', {}, '—'), el('small', {}, 'Belum ada audit'));
    return el('div', {}, el('h4', {}, judul), el('b', {}, r.skor == null ? '—' : `${nf2.format(r.skor)}%`),
      el('small', {}, `Audit ${bdTgl(r)}`),
      el('small', {}, `${nf0.format(r.jml_aset || 0)} aset · ${nf0.format(r.aset_bermasalah || 0)} bermasalah · ${nf0.format(r.jml_temuan || 0)} titik temuan`),
      r.durasi_dtk != null ? el('small', {}, `Durasi ${nf0.format(Math.round(r.durasi_dtk))} dtk`) : '');
  }
  function daftarContoh(judul, xs, n) {
    if (!n) return null;
    return el('div', { class: 'bd-detail' }, el('b', {}, `${judul} (${nf0.format(n)}${xs.length < n ? `, ${xs.length} pertama` : ''})`),
      el('ul', {}, ...xs.map((x) => el('li', {}, el('code', {}, x.kunci), ' ', x.penyulang ? `[${x.penyulang}] ` : '',
        x.location || '', x.description ? ` · ${x.description}` : '', x.keterangan ? ` — ${x.keterangan}` : ''))));
  }
  async function bandingkan() {
    const up3 = $('#bd-up3').value, layer = $('#bd-layer').value;
    const st = $('#bd-st'), out = $('#bd-hasil');
    st.textContent = 'Membandingkan…'; out.replaceChildren();
    try {
      const h = await api(`/api/banding?up3=${encodeURIComponent(up3)}&layer=${encodeURIComponent(layer)}`);
      st.textContent = '';
      const status = h.status === 'SAMA' ? el('div', { class: 'bd-status sama' }, '✓ SAMA 100% — setiap aset & rule identik')
        : h.status === 'BEDA' ? el('div', { class: 'bd-status beda' }, `✗ BEDA — ${nf0.format(h.total_beda || 0)} pasangan aset-rule berbeda`)
          : el('div', { class: 'bd-status belum' }, 'Belum bisa dibandingkan');
      const kartu = el('div', { class: 'bd-mesin' }, kartuMesin('Mesin ArcGIS (web lama)', h.lama), kartuMesin('Mesin PostGIS (web ini)', h.baru));
      const cat = (h.catatan || []).length ? el('ul', { class: 'bd-catatan' }, ...h.catatan.map((c) => el('li', {}, c))) : '';
      const rows = [];
      for (const r of h.rules || []) {
        const beda = r.hanya_lama || r.hanya_baru;
        rows.push(el('tr', { class: beda ? 'beda' : null },
          el('td', {}, el('b', {}, r.rule), r.judul ? el('div', { class: 'note' }, r.judul) : ''),
          el('td', { class: 'r' }, nf0.format(r.lama)), el('td', { class: 'r' }, nf0.format(r.baru)), el('td', { class: 'r' }, nf0.format(r.sama)),
          el('td', { class: 'r' }, r.hanya_lama ? el('span', { class: 'x' }, nf0.format(r.hanya_lama)) : '0'),
          el('td', { class: 'r' }, r.hanya_baru ? el('span', { class: 'x' }, nf0.format(r.hanya_baru)) : '0'),
          el('td', {}, beda ? el('span', { class: 'x' }, 'BEDA') : el('span', { class: 'ok' }, 'SAMA'),
            r.ket_beda ? el('div', { class: 'note' }, `${nf0.format(r.ket_beda)} keterangan beda`) : '')));
        if (beda || r.ket_beda) {
          rows.push(el('tr', {}, el('td', { colspan: 7 },
            daftarContoh('Hanya ditemukan mesin ArcGIS', r.contoh_hanya_lama || [], r.hanya_lama) || '',
            daftarContoh('Hanya ditemukan mesin PostGIS', r.contoh_hanya_baru || [], r.hanya_baru) || '',
            r.ket_beda ? el('div', { class: 'bd-detail' }, el('b', {}, 'Keterangan berbeda'),
              el('ul', {}, ...(r.contoh_ket_beda || []).map((x) => el('li', {}, el('code', {}, x.kunci), ` ArcGIS: ${x.lama} | PostGIS: ${x.baru}`)))) : '')));
        }
      }
      const tabel = (h.rules || []).length ? el('table', { class: 'bd-tabel' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Rule'), el('th', { class: 'r' }, 'Temuan ArcGIS'), el('th', { class: 'r' }, 'Temuan PostGIS'),
          el('th', { class: 'r' }, 'Sama'), el('th', { class: 'r' }, 'Hanya ArcGIS'), el('th', { class: 'r' }, 'Hanya PostGIS'), el('th', {}, 'Status'))),
        el('tbody', {}, ...rows)) : (h.status === 'SAMA' ? el('p', { class: 'note' }, 'Kedua mesin sama-sama tidak menemukan masalah.') : '');
      out.replaceChildren(status, kartu, cat, tabel);
    } catch (e) {
      st.textContent = `Gagal: ${e.message}`;
    }
  }
  // Salin hasil audit web lama (ArcGIS) ke dashboard web ini; hasil mesin PostGIS tidak ditimpa
  async function imporLama() {
    if (!window.confirm('Salin hasil audit web lama ke dashboard web ini?\n\n'
      + '• Web lama hanya dibaca.\n• UP3/layer yang sudah diaudit mesin PostGIS TIDAK ditimpa.\n'
      + '• Hasil salinan tidak ikut dibandingkan di halaman ini.\n\nFile temuan besar (SR/APP) bisa makan beberapa menit.')) return;
    try { await api('/api/impor_lama', {}); pantauImpor(true); } catch (e) { tulisImpor('Gagal: ' + e.message, true); }
  }
  function tulisImpor(t, merah) {
    const st = $('#bd-impor-st'); st.hidden = !t; st.textContent = t || ''; st.style.color = merah ? 'var(--bad, #c0392b)' : '';
  }
  async function pantauImpor(aktif) {
    let d;
    try { d = await api('/api/impor_lama'); } catch (e) { return; }
    const btn = $('#bd-impor');
    btn.disabled = !!d.berjalan;
    if (d.berjalan) {
      tulisImpor('Menyalin hasil web lama… ' + ((d.log || []).slice(-1)[0] || ''));
      setTimeout(() => pantauImpor(true), 2000);
      return;
    }
    if (d.error) { tulisImpor('Gagal menyalin: ' + d.error, true); return; }
    if (d.hasil && aktif) {
      const h = d.hasil;
      tulisImpor(`Selesai: ${h.run_disalin} run & ${h.file} file temuan (${h.mb} MB) disalin dari web lama`
        + (h.dilewati_milik_pg && h.dilewati_milik_pg.length ? `; tidak ditimpa (hasil PostGIS): ${h.dilewati_milik_pg.join(', ')}` : '')
        + '. Buka Dashboard untuk melihatnya.');
      try { if (typeof muatData === 'function') muatData(); } catch (e) { /* abaikan */ }
    }
  }

  async function muatRingkasBanding() {
    const box = $('#bd-ringkas');
    try {
      const d = await api('/api/banding_ringkas');
      const xs = d.ringkas || [];
      if (xs.length && !BD.pilih) {   // pilih otomatis UP3 pertama yang sudah diaudit mesin PostGIS
        BD.pilih = true; $('#bd-up3').value = xs[0].up3; $('#bd-layer').value = xs[0].layer; bandingkan();
      }
      if (!xs.length) { box.replaceChildren(el('p', { class: 'note' }, 'Belum ada audit dari mesin PostGIS. Jalankan audit di tab Jalankan audit.')); return; }
      box.replaceChildren(el('table', { class: 'bd-tabel' },
        el('thead', {}, el('tr', {}, el('th', {}, 'UP3'), el('th', {}, 'Layer'), el('th', {}, 'Audit ArcGIS'), el('th', {}, 'Audit PostGIS'),
          el('th', { class: 'r' }, 'Skor ArcGIS'), el('th', { class: 'r' }, 'Skor PostGIS'), el('th', {}, 'Status'))),
        el('tbody', {}, ...xs.map((x) => el('tr', { class: x.status === 'BEDA' ? 'beda' : null, style: { cursor: 'pointer' },
          title: 'Klik untuk rincian', onclick: () => { $('#bd-up3').value = x.up3; $('#bd-layer').value = x.layer; bandingkan(); window.scrollTo({ top: 0, behavior: 'smooth' }); } },
        el('td', {}, `${x.up3} · ${nmUp3(x.up3)}`), el('td', {}, x.layer), el('td', {}, bdTgl(x.lama)), el('td', {}, bdTgl(x.baru)),
        el('td', { class: 'r' }, x.lama?.skor == null ? '—' : `${nf2.format(x.lama.skor)}%`),
        el('td', { class: 'r' }, x.baru?.skor == null ? '—' : `${nf2.format(x.baru.skor)}%`),
        el('td', {}, x.status === 'SAMA' ? el('span', { class: 'ok' }, 'SAMA 100%') : x.status === 'BEDA'
          ? el('span', { class: 'x' }, `BEDA ${nf0.format(x.total_beda || 0)} (${(x.rule_beda || []).join(', ')})`) : el('span', { class: 'note' }, 'belum lengkap'),
        (x.catatan || []).length ? el('div', { class: 'note' }, x.catatan[0]) : ''))))));
    } catch (e) {
      box.replaceChildren(el('p', { class: 'note' }, `Gagal memuat: ${e.message}`));
    }
  }

  // ======================= view & event =======================
  function setView(v, muatOtomatis = true) {
    if (v === 'audit' && !bisaAudit()) { bukaMasuk(); return; }
    S.view = v;
    document.body.dataset.view = v;
    document.querySelectorAll('.tabs button').forEach((b) => {
      if (b.dataset.view === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    for (const n of ['dashboard', 'peta', 'audit', 'banding']) $(`#view-${n}`).hidden = v !== n;
    if (v === 'banding') muatBanding();
    history.replaceState(null, '', v === 'dashboard' ? '#' : `#${v}`);
    if (v === 'audit') { muatReset(); muatRiwayat(); }
    if (v === 'peta') {
      initPeta();
      setTimeout(() => { S.map.invalidateSize(); jadwalJaringan(); }, 0);
      if (muatOtomatis && !S.geo) muatUp3(S.up3);
    }
    if (v === 'audit') gambarAudit();
    if (v === 'dashboard') gambarTren();
  }

  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  // layar lebar: navigasi di samping (tidak memakan tinggi layar); layar kecil: bilah atas
  const ukurHeader = () => document.documentElement.style.setProperty('--top-h',
    window.matchMedia('(min-width:1000px)').matches ? '0px' : `${Math.ceil($('.top').getBoundingClientRect().height)}px`);
  ukurHeader();
  window.addEventListener('resize', ukurHeader);
  // header dashboard ringkas: muncul melayang di atas begitu header besar ter-scroll keluar layar
  // (header besar tidak berubah ukuran, jadi halaman tidak melompat-lompat)
  const mini = el('div', { class: 'hero-mini', 'aria-hidden': 'true' },
    el('div', { class: 'hm-judul' }, el('span', { class: 'hm-k' }, 'PLN UID Jawa Tengah · kualitas data GIS'), el('span', { class: 'hm-t' }, 'Electricity Connectivity')),
    el('div', { class: 'hm-kpi' },
      el('span', {}, 'Overall UID', el('b', { 'data-dari': '#hk-overall' }, '—')),
      el('span', {}, 'UP3 diaudit', el('b', { 'data-dari': '#hk-up3' }, '—')),
      el('span', {}, 'Aset bermasalah', el('b', { 'data-dari': '#hk-bad' }, '—'))),
    el('button', { type: 'button', class: 'hm-atas', title: 'Kembali ke atas', onclick: () => window.scrollTo({ top: 0, behavior: 'smooth' }) }, '↑'));
  document.body.append(mini);
  const isiMini = () => mini.querySelectorAll('[data-dari]').forEach((b) => { b.textContent = $(b.dataset.dari)?.textContent || '—'; });
  const hero = $('#view-dashboard .scope-bar');
  if (hero && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      const tampil = !e.isIntersecting && e.boundingClientRect.top < 0;
      if (tampil) isiMini();
      mini.classList.toggle('tampil', tampil);
      document.body.classList.toggle('ada-hero-mini', tampil);
    }, { threshold: 0, rootMargin: '-60px 0px 0px 0px' }).observe(hero);
  }
  const tandaView = () => document.body.classList.toggle('lihat-dashboard', !$('#view-dashboard').hidden);
  new MutationObserver(tandaView).observe($('#view-dashboard'), { attributes: true, attributeFilter: ['hidden'] });
  tandaView();
  if (document.fonts) document.fonts.ready.then(ukurHeader);
  $('#sel-up3').addEventListener('change', (e) => setUp3(e.target.value));
  $('#btn-clear-up3').addEventListener('click', () => setUp3(null));
  $('#rk-unduh').addEventListener('click', unduhRingkasan);
  $('#rk-png').addEventListener('click', (e) => rkJalan(e.currentTarget, 'Gambar HD', unduhRingkasanPng));
  $('#rk-xlsx').addEventListener('click', (e) => rkJalan(e.currentTarget, 'Excel', unduhRingkasanXlsx));
  $('#kl-csv')?.addEventListener('click', unduhKlasemen);
  $('#kl-png')?.addEventListener('click', (e) => rkJalan(e.currentTarget, 'Gambar HD', unduhKlasemenPng, '#kl-unduh-st'));
  $('#kl-xlsx')?.addEventListener('click', (e) => rkJalan(e.currentTarget, 'Excel', unduhKlasemenXlsx, '#kl-unduh-st'));
  $('#rk-minggu').addEventListener('change', (e) => { S.rkMinggu = e.target.value; gambarRingkasan(); });
  document.querySelectorAll('.rk-mode button').forEach((b) => b.addEventListener('click', () => {
    if (S.rkMode !== b.dataset.m) S.rkMinggu = null; // pindah tampilan: mulai dari minggu terbaru (minggu berjalan untuk progres)
    S.rkMode = b.dataset.m; try { localStorage.setItem('rkMode', S.rkMode); } catch (e) { /* abaikan */ }
    gambarRingkasan();
  }));
  $('#cari-pen').addEventListener('input', (e) => { S.cari = e.target.value; gambarTabel(); });
  document.querySelectorAll('#tbl-pen th button').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.k;
    if (S.sortK === k) S.sortAsc = !S.sortAsc;
    else { S.sortK = k; S.sortAsc = !['aset_bermasalah', 'jml_aset'].includes(k); }
    gambarTabel();
  }));
  $('#map-up3').addEventListener('change', (e) => { S.mapPen = ''; muatUp3(e.target.value); });
  $('#map-pen').addEventListener('change', (e) => {
    S.mapPen = e.target.value; S.ruleOn = null; S.fit = true;
    if (S.pecah) { S.pecahPen = e.target.value === '__KOSONG__' ? '' : e.target.value; muatPotongan(); } else gambarPeta();
  });
  $('#btn-tambah')?.addEventListener('click', () => {
    S.cfg.up3 = S.cfg.up3 || [];
    S.cfg.up3.push({ kode: '', nama: '', gdb: '', jtr: '', trafo: '', gardu: '' });
    S.kotor = true; gambarSumber(); perbaruiTombol();
    const inp = document.querySelectorAll('#tbl-src tbody input.kode');
    inp[inp.length - 1]?.focus();
  });
  $('#btn-simpan').addEventListener('click', () => simpanConfig(false));
  $('#btn-cek').addEventListener('click', jalankanCek);
  $('#btn-jalan').addEventListener('click', jalankanAudit);
  $('#btn-stop').addEventListener('click', async () => { $('#btn-stop').disabled = true; try { await api('/api/stop', {}); } catch (e) { /* abaikan */ } });
  $('#pilih-semua').addEventListener('change', (e) => {
    for (const u of S.cfg.up3 || []) e.target.checked ? S.pilih.add(String(u.kode)) : S.pilih.delete(String(u.kode));
    gambarSumber(); perbaruiTombol();
  });
  for (const id of ['#fc-jtr', '#fc-trafo', '#fc-gardu', '#fc-sr', '#fc-app', '#o-mode', '#o-radius', '#o-flow', '#o-tulis', '#o-lap-jtr', '#o-lap-appsr', '#o-lap-jtm', '#fc-jtm', '#fc-mvcable']) {
    $(id).addEventListener('change', () => { S.kotor = true; perbaruiTombol(); });
  }
  addEventListener('beforeunload', (e) => { if (S.kotor) { e.preventDefault(); e.returnValue = ''; } });
  let tunda;
  addEventListener('resize', () => { clearTimeout(tunda); tunda = setTimeout(() => { if (S.adaData && S.view === 'dashboard') gambarTren(); }, 150); });

  async function mulai() {
    if (location.protocol === 'file:') {
      const p = $('#pesan'); p.hidden = false;
      p.textContent = 'Halaman ini dibuka langsung dari file. Jalankan jalankan_web.bat di folder utama, lalu buka http://localhost:8701 (web UID Jawa Tengah).';
      return;
    }
    await cekServer();
    if (S.api && (S.api.versi || 0) < VERSI_SERVER_MIN) {
      const p = $('#pesan'); p.hidden = false;
      p.textContent = 'Server audit masih versi lama. Tutup jendela hitam server, jalankan ulang jalankan_web.bat, lalu tekan Ctrl + F5. Sebelum itu, membaca isi GDB dan beberapa fitur lain tidak berfungsi.';
    }
    try { await muatData(); } catch (e) {
      const p = $('#pesan'); p.hidden = false; p.textContent = `Data audit tidak terbaca: ${e.message}`;
    }
    document.querySelectorAll('.ambang').forEach((n) => { n.textContent = AMBANG; });
    gambarHeader();
    gambarDashboard();
    muatLaporan();
    const awal = location.hash.replace('#', '');
    aturAkses();
    if (!S.adaData && bisaAudit()) setView('audit');
    else if (awal === 'peta' || (awal === 'audit' && bisaAudit())) setView(awal);
    else if (awal === 'audit' && S.api?.login_aktif) bukaMasuk();
    if (bisaAudit() && S.api.berjalan) mulaiPoll();
    pantauPembaruan();
  }

  // Muat ulang otomatis: bila file web berubah atau server baru saja restart,
  // halaman dimuat ulang sendiri (kecuali ada isian sumber data yang belum disimpan).
  function pantauPembaruan() {
    let dasar = null;
    let ditunda = false;
    const cek = async () => {
      if (STATIS) return;
      try {
        const r = await fetch(`api/versi?v=${Date.now()}`);
        if (r.ok) {
          const v = await r.json();
          const sidik = `${v.boot}|${v.web}`;
          if (dasar == null) dasar = sidik;
          else if (sidik !== dasar) {
            if (!S.kotor) { location.reload(); return; }
            if (!ditunda) {
              ditunda = true;
              const p = $('#pesan'); p.hidden = false;
              p.textContent = 'Ada pembaruan web. Klik Simpan dulu; halaman akan dimuat ulang otomatis setelah tersimpan.';
            }
          }
          if (ditunda && !S.kotor) { location.reload(); return; }
        }
      } catch (e) { /* server sedang restart: coba lagi */ }
      setTimeout(cek, 2500);
    };
    cek();
  }
  mulai();
})();
