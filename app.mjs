const get = (id) => document.getElementById(id);
let config;
let token;
const pct = new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("id-ID");

function setStatus(value) { get("status").textContent = value; }
function loginIdentifier(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9-]{2,31}$/.test(username)) {
    throw new Error("Username harus 3–32 karakter, diawali huruf, dan hanya berisi huruf, angka, atau tanda hubung.");
  }
  return username + "@audit-up3.invalid";
}
function score(rows) {
  const n = rows.reduce((sum, row) => sum + row.result.jml_aset, 0);
  const bad = rows.reduce((sum, row) => sum + row.result.aset_bermasalah, 0);
  return n > 0 ? (n - bad) / n : null;
}
function node(tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
}
async function request(route, payload) {
  const response = await fetch(config.url + route, {
    headers: { apikey: config.publishableKey, ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(payload ? { "Content-Type": "application/json" } : {}) },
    ...(payload ? { method: "POST", body: JSON.stringify(payload) } : {}),
  });
  if (!response.ok) throw new Error("Permintaan ditolak (HTTP " + response.status + ").");
  return response.json();
}
function showDetails(unit, layerRows) {
  get("detail-title").textContent = unit.name;
  const contents = [];
  for (const row of layerRows) {
    const d = row.result;
    contents.push(node("h3", row.layer + " · " + row.audit_date));
    contents.push(node("p", number.format(d.jml_aset) + " aset · " + number.format(d.aset_bermasalah)
      + " bermasalah · " + number.format(d.jml_temuan) + " temuan · rule " + row.version.slice(0, 10)));
    const list = document.createElement("ul");
    for (const [rule, n] of Object.entries(d.rules).sort(([a], [b]) => a.localeCompare(b, "id", { numeric: true }))) {
      list.append(node("li", rule + " · " + number.format(n)));
    }
    contents.push(list);
    const feeders = document.createElement("details");
    feeders.append(node("summary", "Rekap penyulang"));
    const feederList = document.createElement("ul");
    for (const [name, [total, bad]] of Object.entries(d.penyulang).sort()) {
      feederList.append(node("li", name + " · " + number.format(bad) + " / " + number.format(total) + " bermasalah"));
    }
    feeders.append(feederList);
    contents.push(feeders);
  }
  get("detail-body").replaceChildren(...contents);
  get("detail").hidden = false;
}
async function load() {
  const [units, layers] = await Promise.all([
    request("/rest/v1/ec_units?select=up3,name&order=up3"),
    request("/rest/v1/ec_latest_layers?select=up3,layer,audit_date,result,version"),
  ]);
  const rows = units.map((unit) => {
    const scope = layers.filter((row) => row.up3 === unit.up3);
    const tr = document.createElement("tr");
    const name = node("button", unit.name);
    name.className = "unit";
    name.onclick = () => showDetails(unit, scope);
    const label = document.createElement("th");
    label.append(name);
    tr.append(label);
    const available = [];
    for (const group of [["JTM"], ["JTR"], ["SR", "APP"]]) {
      const entries = scope.filter((row) => group.includes(row.layer));
      const value = score(entries);
      const td = node("td", value === null ? "—" : pct.format(value));
      if (value !== null) {
        available.push(value);
        const relevantDates = [...new Set(entries.map((row) => row.audit_date))].sort();
        td.append(node("small", relevantDates.join(" / ")));
      }
      tr.append(td);
    }
    tr.append(node("td", available.length ? pct.format(available.reduce((a, b) => a + b, 0) / available.length) : "—"));
    return tr;
  });
  get("rows").replaceChildren(...rows);
  get("detail").hidden = true;
  setStatus(units.length ? "Dashboard diperbarui." : "Akun ini belum memiliki akses ke unit.");
}
get("login").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  setStatus("Masuk…");
  try {
    const session = await request("/auth/v1/token?grant_type=password",
      { email: loginIdentifier(fields.get("username")), password: fields.get("password") });
    token = session.access_token;
    await load();
    form.hidden = true;
    get("dashboard").hidden = false;
  } catch (error) { token = undefined; setStatus(error.message); }
  finally { form.elements.password.value = ""; }
});
get("refresh").onclick = () => load().catch((error) => setStatus(error.message));
get("logout").onclick = () => {
  token = undefined;
  get("rows").replaceChildren();
  get("detail-body").replaceChildren();
  get("dashboard").hidden = true;
  get("login").hidden = false;
  setStatus("Keluar.");
};
try {
  ({ config } = await import("./config.js"));
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url) || !config.publishableKey.startsWith("sb_publishable_")) throw new Error();
} catch {
  get("login").hidden = true;
  setStatus("Portal belum terhubung ke project Supabase.");
}
