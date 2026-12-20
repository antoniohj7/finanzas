// =====================================================================
// FINANZAS · Frontend (sin compilación: HTML + JS módulos + Chart.js)
// =====================================================================
import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s, r = document) => r.querySelector(s);
const MES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const C = { teal: "#1D9E75", coral: "#D85A30", blue: "#378ADD", purple: "#7F77DD", amber: "#BA7517", gray: "#888780", red: "#E24B4A" };
const TYPE_LABEL = { banco: "Bancos", broker: "Brokers", cripto: "Cripto", efectivo: "Efectivo" };
const ASSET_LABEL = { etf: "ETF", fondo: "Fondo", accion: "Acción", cripto: "Cripto", oro: "Oro", otro: "Otro" };
const FEATURED_BANKS = ["BBVA", "ABANCA", "Abanca"];

const state = { accounts: [], categories: [], holdings: [], connections: [], view: "resumen", period: "12m" };
let charts = [];

// ---------------- utilidades ----------------
const eur = (n, dec = 0) =>
  (n ?? 0).toLocaleString("es-ES", { style: "currency", currency: "EUR", minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: "always" });
const eur2 = (n) => eur(n, 2);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymOf = (d) => String(d).slice(0, 7);
const ymLabel = (ym) => `${MES[+ym.slice(5, 7) - 1]} '${ym.slice(2, 4)}`;
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" }) : "—");

function toast(msg, ms = 3500) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), ms);
}

function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

// Supabase devuelve 1000 filas máx. por consulta: paginamos
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = check(await build().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

async function callFn(body) {
  const { data, error } = await sb.functions.invoke("finanzas", { body });
  if (error) {
    let detail = error.message;
    try { detail = (await error.context.json()).error || detail; } catch (_) {}
    throw new Error(detail);
  }
  return data;
}

function destroyCharts() { charts.forEach((c) => c.destroy()); charts = []; }
function chart(canvas, cfg) {
  cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { boxWidth: 10, font: { size: 11 } } } } }, cfg.options || {});
  const c = new Chart(canvas, cfg);
  charts.push(c);
  return c;
}
const kAxis = { ticks: { callback: (v) => (Math.abs(v) >= 1000 ? (v / 1000).toFixed(0) + "k" : v), font: { size: 10 } }, grid: { color: "#eee" } };

// Diálogo genérico con formulario
function openDialog(title, html, onSubmit, submitLabel = "Guardar") {
  const d = $("#dlg");
  d.innerHTML = `<h3>${esc(title)}</h3><form class="form" method="dialog">${html}
    <div class="actions"><button class="btn" value="cancel" type="button" data-close>Cancelar</button>
    ${onSubmit ? `<button class="btn primary" type="submit">${esc(submitLabel)}</button>` : ""}</div></form>`;
  d.querySelector("[data-close]").onclick = () => d.close();
  const form = d.querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const fd = Object.fromEntries(new FormData(form).entries());
      if ((await onSubmit(fd, form)) !== false) d.close();
    } catch (err) { toast("Error: " + err.message, 6000); }
    btn.disabled = false;
  };
  d.showModal();
  return d;
}

// ---------------- carga de datos base ----------------
async function loadBase() {
  const [accounts, categories, holdings, connections] = await Promise.all([
    sb.from("accounts").select("*").order("type").order("name"),
    sb.from("categories").select("*").order("kind").order("name"),
    sb.from("holdings").select("*").order("name"),
    sb.from("bank_connections").select("*").order("created_at", { ascending: false }),
  ]);
  state.accounts = check(accounts);
  state.categories = check(categories);
  state.holdings = check(holdings);
  state.connections = check(connections);
  if (!state.categories.length) {
    check(await sb.rpc("seed_default_categories"));
    state.categories = check(await sb.from("categories").select("*").order("kind").order("name"));
  }
  const last = state.accounts.map((a) => a.last_synced_at).filter(Boolean).sort().pop();
  $("#syncInfo").textContent = last ? `Última sync: ${new Date(last).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}` : "";
}

const catById = (id) => state.categories.find((c) => c.id === id);
const accById = (id) => state.accounts.find((a) => a.id === id);
const activeAccounts = () => state.accounts.filter((a) => !a.archived);

function holdingValue(h) {
  return h.last_price != null ? Number(h.quantity) * Number(h.last_price) : Number(h.cost_basis);
}
function accountValue(a) {
  const inv = state.holdings.filter((h) => h.account_id === a.id).reduce((s, h) => s + holdingValue(h), 0);
  return Number(a.current_balance || 0) + inv;
}
function networth() {
  let liq = 0, inv = 0;
  for (const a of activeAccounts().filter((a) => a.include_in_networth)) {
    if (a.type === "banco" || a.type === "efectivo") liq += accountValue(a);
    else inv += accountValue(a);
  }
  return { liq, inv, total: liq + inv };
}

// Movimientos que cuentan como ingreso/gasto real (sin transferencias internas)
function isTransfer(t) { return catById(t.category_id)?.kind === "transferencia"; }

// ======================================================================
// VISTA: RESUMEN
// ======================================================================
async function viewResumen(el) {
  const [txs, hist, nw] = await Promise.all([
    fetchAll(() => sb.from("transactions").select("booking_date, amount, category_id").order("booking_date")),
    sb.from("monthly_history").select("*").order("ym"),
    sb.from("networth_snapshots").select("date,total").order("date"),
  ]);
  const history = check(hist);
  const nwRows = check(nw);

  // Agregado mensual: movimientos reales; si un mes no tiene movimientos, se usa el histórico
  const byMonth = {};
  for (const t of txs) {
    if (isTransfer(t)) continue;
    const ym = ymOf(t.booking_date);
    const m = (byMonth[ym] ||= { income: 0, expenses: 0, fromTx: true });
    if (t.amount > 0) m.income += Number(t.amount); else m.expenses += -Number(t.amount);
  }
  for (const h of history) if (!byMonth[h.ym]) byMonth[h.ym] = { income: Number(h.income), expenses: Number(h.expenses), fromTx: false };
  const months = Object.keys(byMonth).sort();
  const years = [...new Set(months.map((m) => m.slice(0, 4)))];

  const curYm = today().slice(0, 7);
  const last12 = months.filter((m) => m <= curYm).slice(-12);
  const inPeriod = state.period === "12m" ? last12 : months.filter((m) => m.startsWith(state.period));
  const sum = inPeriod.reduce((s, m) => ({ i: s.i + byMonth[m].income, e: s.e + byMonth[m].expenses }), { i: 0, e: 0 });
  const saving = sum.i - sum.e;
  const rate = sum.i > 0 ? Math.round((saving / sum.i) * 100) : 0;
  const { liq, inv, total } = networth();
  const invCost = state.holdings.reduce((s, h) => s + Number(h.cost_basis || 0), 0);
  const invGain = state.holdings.reduce((s, h) => s + holdingValue(h), 0) - invCost;

  // Gasto por categoría en el periodo (solo meses con movimientos)
  const periodSet = new Set(inPeriod);
  const catTotals = {};
  for (const t of txs) {
    if (t.amount >= 0 || isTransfer(t) || !periodSet.has(ymOf(t.booking_date))) continue;
    const name = catById(t.category_id)?.name || "Sin categoría";
    catTotals[name] = (catTotals[name] || 0) - Number(t.amount);
  }
  const catList = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);

  el.innerHTML = `
    <div class="row" style="margin-bottom:14px">
      <button class="pill sm ${state.period === "12m" ? "active" : ""}" data-p="12m">Últimos 12 meses</button>
      ${years.map((y) => `<button class="pill sm ${state.period === y ? "active" : ""}" data-p="${y}">${y}</button>`).join("")}
    </div>
    <div class="grid g4" style="margin-bottom:12px">
      <div class="kpi"><div class="l">Patrimonio neto</div><div class="v">${eur(total)}</div><div class="s muted">Liquidez ${eur(liq)} · Inversión ${eur(inv)}</div></div>
      <div class="kpi"><div class="l">Inversiones</div><div class="v">${eur(state.holdings.reduce((s, h) => s + holdingValue(h), 0))}</div>
        <div class="s ${invGain >= 0 ? "pos" : "neg"}">${invGain >= 0 ? "+" : ""}${eur(invGain)} sobre lo aportado</div></div>
      <div class="kpi"><div class="l">Ingresos · Gastos</div><div class="v">${eur(sum.i)}</div><div class="s neg">− ${eur(sum.e)}</div></div>
      <div class="kpi"><div class="l">Ahorro (tasa)</div><div class="v ${saving >= 0 ? "pos" : "neg"}">${eur(saving)}</div>
        <div class="s ${rate >= 25 ? "pos" : rate >= 10 ? "" : "neg"}">${rate}% de los ingresos</div></div>
    </div>
    <div class="card"><h3>Ingresos y gastos por mes</h3><div class="chart"><canvas id="cMonthly"></canvas></div>
      <div class="semaforo" style="margin-top:10px" title="Verde ≥ 500 € ahorrados · ámbar 0–499 € · rojo déficit">
        ${inPeriod.map((m) => { const s = byMonth[m].income - byMonth[m].expenses; return `<span title="${ymLabel(m)}: ${eur(s)}" style="background:${s >= 500 ? C.teal : s >= 0 ? C.amber : C.red}"></span>`; }).join("")}
      </div>
      <p class="hint">Meses en gris claro = datos del dashboard antiguo (sin detalle). Las transferencias internas no cuentan como gasto.</p></div>
    <div class="grid g2">
      <div class="card"><h3>Evolución del patrimonio</h3><div class="chart"><canvas id="cNw"></canvas></div></div>
      <div class="card"><h3>Gastos por categoría</h3>${catList.length ? `<div class="chart tall"><canvas id="cCat"></canvas></div>` : `<p class="muted">Aún no hay movimientos con detalle en este periodo.</p>`}</div>
    </div>`;

  el.querySelectorAll("[data-p]").forEach((b) => (b.onclick = () => { state.period = b.dataset.p; render(); }));

  chart($("#cMonthly"), {
    type: "bar",
    data: {
      labels: inPeriod.map(ymLabel),
      datasets: [
        { label: "Ingresos", data: inPeriod.map((m) => byMonth[m].income), backgroundColor: inPeriod.map((m) => (byMonth[m].fromTx ? C.teal : "#9FD9C4")), borderRadius: 3 },
        { label: "Gastos", data: inPeriod.map((m) => byMonth[m].expenses), backgroundColor: inPeriod.map((m) => (byMonth[m].fromTx ? C.coral : "#EFB7A3")), borderRadius: 3 },
      ],
    },
    options: { scales: { y: kAxis, x: { grid: { display: false }, ticks: { font: { size: 10 } } } } },
  });
  chart($("#cNw"), {
    type: "line",
    data: { labels: nwRows.map((r) => fmtDate(r.date)), datasets: [{ label: "Patrimonio", data: nwRows.map((r) => r.total), borderColor: C.teal, backgroundColor: "rgba(29,158,117,.12)", fill: true, pointRadius: 0, tension: 0.25 }] },
    options: { plugins: { legend: { display: false } }, scales: { y: kAxis, x: { ticks: { maxTicksLimit: 8, font: { size: 10 } }, grid: { display: false } } } },
  });
  if (catList.length) {
    chart($("#cCat"), {
      type: "doughnut",
      data: { labels: catList.map((c) => c[0]), datasets: [{ data: catList.map((c) => Math.round(c[1])), backgroundColor: catList.map((c) => state.categories.find((x) => x.name === c[0])?.color || C.gray) }] },
      options: { cutout: "60%", plugins: { legend: { position: window.innerWidth < 700 ? "bottom" : "right" }, tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${eur(ctx.raw)}` } } } },
    });
  }
}

// ======================================================================
// VISTA: MOVIMIENTOS
// ======================================================================
const txFilter = { month: today().slice(0, 7), account: "", category: "", q: "" };

async function viewMovimientos(el) {
  const catOptions = (sel, empty = "Sin categoría") =>
    `<option value="">${empty}</option>` + ["gasto", "ingreso", "transferencia"].map((k) =>
      `<optgroup label="${k[0].toUpperCase() + k.slice(1)}s">${state.categories.filter((c) => c.kind === k)
        .map((c) => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</optgroup>`).join("");

  el.innerHTML = `
    <div class="row" style="margin-bottom:12px">
      <input type="month" id="fMonth" value="${txFilter.month}">
      <select id="fAcc"><option value="">Todas las cuentas</option>${activeAccounts().map((a) => `<option value="${a.id}" ${a.id === txFilter.account ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>
      <select id="fCat"><option value="">Todas las categorías</option><option value="none" ${txFilter.category === "none" ? "selected" : ""}>— Sin categoría —</option>${state.categories.map((c) => `<option value="${c.id}" ${c.id === txFilter.category ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
      <input type="search" id="fQ" placeholder="Buscar concepto…" value="${esc(txFilter.q)}">
      <button class="btn" id="btnAddTx">+ Movimiento</button>
    </div>
    <div id="txSummary" class="row muted" style="margin-bottom:8px;font-size:12px"></div>
    <div class="tablebox stack stack-tx"><table><thead><tr><th>Fecha</th><th>Concepto</th><th>Cuenta</th><th>Categoría</th><th class="num">Importe</th><th></th></tr></thead><tbody id="txBody"><tr><td colspan="6" class="muted">Cargando…</td></tr></tbody></table></div>`;

  const load = async () => {
    let q = sb.from("transactions").select("*").order("booking_date", { ascending: false }).order("created_at", { ascending: false });
    if (txFilter.month) {
      const [y, m] = txFilter.month.split("-").map(Number);
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      q = q.gte("booking_date", `${txFilter.month}-01`).lte("booking_date", end);
    }
    if (txFilter.account) q = q.eq("account_id", txFilter.account);
    if (txFilter.category === "none") q = q.is("category_id", null);
    else if (txFilter.category) q = q.eq("category_id", txFilter.category);
    if (txFilter.q) q = q.or(`description.ilike.%${txFilter.q.replace(/[,()]/g, " ")}%,counterparty.ilike.%${txFilter.q.replace(/[,()]/g, " ")}%`);
    const rows = check(await q.limit(1000));
    const real = rows.filter((t) => !isTransfer(t));
    const inc = real.filter((t) => t.amount > 0).reduce((s, t) => s + Number(t.amount), 0);
    const exp = real.filter((t) => t.amount < 0).reduce((s, t) => s - Number(t.amount), 0);
    $("#txSummary").innerHTML = `${rows.length} movimientos · <span class="pos">Ingresos ${eur2(inc)}</span> · <span class="neg">Gastos ${eur2(exp)}</span> · Sin categoría: ${rows.filter((t) => !t.category_id).length}`;
    $("#txBody").innerHTML = rows.length ? rows.map((t) => `
      <tr data-id="${t.id}">
        <td style="white-space:nowrap">${fmtDate(t.booking_date)}</td>
        <td><div>${esc(t.description || t.counterparty || "—")}</div>${t.counterparty && t.counterparty !== t.description ? `<div class="muted" style="font-size:11px">${esc(t.counterparty)}</div>` : ""}${t.notes ? `<div class="muted" style="font-size:11px">📝 ${esc(t.notes)}</div>` : ""}</td>
        <td class="muted" style="font-size:12px">${esc(accById(t.account_id)?.name || "")}</td>
        <td><select data-cat>${catOptions(t.category_id)}</select></td>
        <td class="num ${t.amount >= 0 ? "pos" : ""}">${eur2(Number(t.amount))}</td>
        <td class="num"><button class="link" data-rule title="Crear regla para movimientos parecidos">regla</button> · <button class="link" data-edit>editar</button></td>
      </tr>`).join("") : `<tr><td colspan="6" class="muted">No hay movimientos con estos filtros.</td></tr>`;

    $("#txBody").querySelectorAll("tr[data-id]").forEach((tr) => {
      const t = rows.find((r) => r.id === tr.dataset.id);
      tr.querySelector("[data-cat]").onchange = async (e) => {
        try { check(await sb.from("transactions").update({ category_id: e.target.value || null }).eq("id", t.id)); t.category_id = e.target.value || null; toast("Categoría guardada"); }
        catch (err) { toast("Error: " + err.message); }
      };
      tr.querySelector("[data-rule]").onclick = () => ruleDialog(t, load);
      tr.querySelector("[data-edit]").onclick = () => txDialog(t, load);
    });
  };

  $("#fMonth").onchange = (e) => { txFilter.month = e.target.value; load(); };
  $("#fAcc").onchange = (e) => { txFilter.account = e.target.value; load(); };
  $("#fCat").onchange = (e) => { txFilter.category = e.target.value; load(); };
  let deb; $("#fQ").oninput = (e) => { clearTimeout(deb); deb = setTimeout(() => { txFilter.q = e.target.value.trim(); load(); }, 350); };
  $("#btnAddTx").onclick = () => txDialog(null, load);
  await load();

  function ruleDialog(t, after) {
    const guess = (t.counterparty || t.description || "").replace(/\s+/g, " ").trim().slice(0, 30);
    openDialog("Nueva regla de categoría", `
      <p class="hint" style="margin:0">Todos los movimientos cuyo concepto o contraparte contenga este texto se categorizarán solos.</p>
      <label class="f">Si contiene…<input name="pattern" value="${esc(guess)}" required></label>
      <label class="f">Categoría<select name="category_id" required>${catOptions(t.category_id, "Elige…")}</select></label>`,
    async (fd) => {
      check(await sb.from("category_rules").insert({ pattern: fd.pattern.trim(), category_id: fd.category_id }));
      if (!t.category_id) check(await sb.from("transactions").update({ category_id: fd.category_id }).eq("id", t.id));
      const n = check(await sb.rpc("reapply_rules"));
      toast(`Regla creada · ${n} movimientos sin categoría actualizados`);
      after();
    });
  }

  function txDialog(t, after) {
    const accs = activeAccounts();
    openDialog(t ? "Editar movimiento" : "Nuevo movimiento", `
      <div class="grid g2">
        <label class="f">Fecha<input type="date" name="booking_date" value="${t?.booking_date || today()}" required></label>
        <label class="f">Importe (− gasto, + ingreso)<input type="number" step="0.01" name="amount" value="${t?.amount ?? ""}" required></label>
      </div>
      <label class="f">Concepto<input name="description" value="${esc(t?.description || "")}"></label>
      <label class="f">Cuenta<select name="account_id" ${t && t.source === "enablebanking" ? "disabled" : ""}>${accs.map((a) => `<option value="${a.id}" ${a.id === t?.account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
      <label class="f">Categoría<select name="category_id">${catOptions(t?.category_id)}</select></label>
      <label class="f">Notas<input name="notes" value="${esc(t?.notes || "")}"></label>
      ${t && t.source !== "enablebanking" ? `<button type="button" class="btn danger" id="delTx">Borrar movimiento</button>` : ""}`,
    async (fd) => {
      const row = { booking_date: fd.booking_date, amount: parseFloat(fd.amount), description: fd.description || null, category_id: fd.category_id || null, notes: fd.notes || null };
      if (t) {
        if (t.source === "enablebanking") { delete row.amount; delete row.booking_date; }
        check(await sb.from("transactions").update(row).eq("id", t.id));
      } else {
        check(await sb.from("transactions").insert({ ...row, account_id: fd.account_id, source: "manual", external_id: crypto.randomUUID() }));
      }
      toast("Guardado");
      after();
    });
    const del = $("#delTx");
    if (del) del.onclick = async () => {
      if (!confirm("¿Borrar este movimiento? No se puede deshacer.")) return;
      check(await sb.from("transactions").delete().eq("id", t.id));
      $("#dlg").close(); toast("Borrado"); after();
    };
  }
}

// ======================================================================
// VISTA: CUENTAS
// ======================================================================
async function viewCuentas(el) {
  const groups = ["banco", "broker", "cripto", "efectivo"];
  const connBadge = (c) => {
    if (!c) return "";
    const days = c.valid_until ? Math.round((new Date(c.valid_until) - Date.now()) / 86400000) : null;
    if (c.status === "expired" || (days !== null && days < 0)) return `<span class="badge err">Caducada · reconectar</span>`;
    if (c.status === "pending") return `<span class="badge warn">Pendiente</span>`;
    if (days !== null && days < 15) return `<span class="badge warn">Caduca en ${days} días</span>`;
    return `<span class="badge ok">Conectada${days !== null ? ` · ${days} días` : ""}</span>`;
  };
  const { total } = networth();
  el.innerHTML = `
    <div class="row" style="justify-content:space-between;margin-bottom:12px">
      <div><span class="muted">Patrimonio neto</span> <strong style="font-size:18px">${eur(total)}</strong></div>
      <div class="row"><button class="btn primary" id="btnConnect">Conectar banco</button><button class="btn" id="btnNewAcc">+ Cuenta manual</button></div>
    </div>
    ${groups.map((g) => {
      const list = activeAccounts().filter((a) => a.type === g);
      if (!list.length) return "";
      const sum = list.reduce((s, a) => s + accountValue(a), 0);
      return `<div class="card"><h3>${TYPE_LABEL[g]} <span class="muted" style="font-weight:400">· ${eur(sum)}</span></h3>
        ${list.map((a) => {
          const conn = state.connections.find((c) => c.id === a.connection_id);
          return `<div class="acc" data-id="${a.id}">
            <div><div class="n"><span class="dot" style="background:${a.color || C.gray}"></span>${esc(a.name)}</div>
              <div class="sub">${a.source === "enablebanking" ? `Automática ${connBadge(conn)}` : "Manual"}${a.iban ? " · " + esc(a.iban.replace(/(.{4})/g, "$1 ").trim()) : ""}
              ${a.balance_updated_at ? ` · saldo a ${fmtDate(a.balance_updated_at)}` : ""}
              ${conn?.last_error ? `<div class="neg" style="font-size:11px">${esc(conn.last_error)}</div>` : ""}</div></div>
            <div style="text-align:right"><div style="font-weight:600">${eur2(accountValue(a))}</div>
              <button class="link" data-edit>editar</button>${conn && conn.status !== "active" ? ` · <button class="link" data-reconnect>reconectar</button>` : ""}</div>
          </div>`;
        }).join("")}</div>`;
    }).join("")}
    ${state.accounts.some((a) => a.archived) ? `<p class="hint">Cuentas archivadas: ${state.accounts.filter((a) => a.archived).map((a) => esc(a.name)).join(", ")}</p>` : ""}
    <p class="hint">Las cuentas automáticas se sincronizan cada mañana. El consentimiento bancario (PSD2) dura como máximo 180 días: la app te avisa antes de que caduque.</p>`;

  $("#btnConnect").onclick = () => connectDialog();
  $("#btnNewAcc").onclick = () => accountDialog(null);
  el.querySelectorAll(".acc").forEach((row) => {
    const a = accById(row.dataset.id);
    row.querySelector("[data-edit]").onclick = () => accountDialog(a);
    const rc = row.querySelector("[data-reconnect]");
    if (rc) rc.onclick = () => startConnect(state.connections.find((c) => c.id === a.connection_id).aspsp_name);
  });
}

async function connectDialog() {
  const d = openDialog("Conectar banco", `<input type="search" id="bankQ" placeholder="Buscar banco…"><div class="banklist" id="bankList"><p class="muted" style="padding:10px">Cargando bancos de Enable Banking…</p></div>
    <p class="hint">Te llevará a la web de tu banco para autorizar acceso de solo lectura. En modo personal (gratuito) solo funcionan las cuentas que hayas vinculado antes en el panel de Enable Banking.</p>`, null);
  try {
    const banks = await callFn({ action: "aspsps", country: "ES" });
    banks.sort((a, b) => (FEATURED_BANKS.includes(b.name) - FEATURED_BANKS.includes(a.name)) || a.name.localeCompare(b.name));
    const draw = (q = "") => {
      const list = banks.filter((b) => b.name.toLowerCase().includes(q.toLowerCase()));
      $("#bankList", d).innerHTML = list.map((b) => `<div class="bankitem" data-name="${esc(b.name)}">${b.logo ? `<img src="${esc(b.logo)}" alt="">` : ""}<span>${esc(b.name)}</span></div>`).join("") || `<p class="muted" style="padding:10px">Sin resultados</p>`;
      d.querySelectorAll(".bankitem").forEach((it) => (it.onclick = () => startConnect(it.dataset.name)));
    };
    draw();
    $("#bankQ", d).oninput = (e) => draw(e.target.value);
  } catch (e) {
    $("#bankList", d).innerHTML = `<p class="neg" style="padding:10px">${esc(e.message)}</p>`;
  }
}

async function startConnect(name) {
  try {
    toast(`Abriendo ${name}…`);
    const { url } = await callFn({ action: "connect", aspsp_name: name, country: "ES" });
    location.href = url;
  } catch (e) { toast("Error: " + e.message, 7000); }
}

function accountDialog(a) {
  const isEB = a?.source === "enablebanking";
  openDialog(a ? "Editar cuenta" : "Nueva cuenta manual", `
    <label class="f">Nombre<input name="name" value="${esc(a?.name || "")}" required></label>
    <div class="grid g2">
      <label class="f">Tipo<select name="type" ${isEB ? "disabled" : ""}>${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${a?.type === k ? "selected" : ""}>${v.replace(/s$/, "")}</option>`).join("")}</select></label>
      <label class="f">Color<input type="color" name="color" value="${a?.color || "#888780"}"></label>
    </div>
    ${isEB ? "" : `<label class="f">Saldo / efectivo actual (€)<input type="number" step="0.01" name="current_balance" value="${a?.current_balance ?? 0}"></label>
      <p class="hint" style="margin:0">En brokers y cripto pon aquí solo el efectivo sin invertir; las posiciones se añaden en Inversiones.</p>`}
    <label class="row" style="font-size:13px"><input type="checkbox" name="include_in_networth" ${a?.include_in_networth === false ? "" : "checked"}> Cuenta en el patrimonio</label>
    ${a ? `<label class="row" style="font-size:13px"><input type="checkbox" name="archived" ${a.archived ? "checked" : ""}> Archivar (ocultar)</label>` : ""}`,
  async (fd) => {
    const row = { name: fd.name, color: fd.color, include_in_networth: !!fd.include_in_networth };
    if (!isEB) {
      row.type = fd.type;
      const bal = parseFloat(fd.current_balance || 0);
      if (!a || bal !== Number(a.current_balance)) { row.current_balance = bal; row.balance_updated_at = new Date().toISOString(); }
    }
    if (a) row.archived = !!fd.archived;
    const saved = a ? check(await sb.from("accounts").update(row).eq("id", a.id).select().single())
                    : check(await sb.from("accounts").insert({ ...row, source: "manual" }).select().single());
    if (!isEB && row.current_balance !== undefined && (saved.type === "banco" || saved.type === "efectivo")) {
      await sb.from("balance_snapshots").upsert({ account_id: saved.id, date: today(), balance: row.current_balance }, { onConflict: "account_id,date" });
    }
    await callFn({ action: "snapshot" }).catch(() => {});
    toast("Cuenta guardada");
    await loadBase(); render();
  });
}

// ======================================================================
// VISTA: INVERSIONES
// ======================================================================
async function viewInversiones(el) {
  const invAccounts = activeAccounts().filter((a) => a.type === "broker" || a.type === "cripto");
  const totalVal = state.holdings.reduce((s, h) => s + holdingValue(h), 0);
  const totalCost = state.holdings.reduce((s, h) => s + Number(h.cost_basis || 0), 0);
  const gain = totalVal - totalCost;
  const snaps = check(await sb.from("balance_snapshots").select("account_id,date,balance").in("account_id", invAccounts.map((a) => a.id)).order("date"));

  el.innerHTML = `
    <div class="grid g3" style="margin-bottom:12px">
      <div class="kpi"><div class="l">Valor actual</div><div class="v">${eur(totalVal)}</div></div>
      <div class="kpi"><div class="l">Aportado</div><div class="v">${eur(totalCost)}</div></div>
      <div class="kpi"><div class="l">Rentabilidad</div><div class="v ${gain >= 0 ? "pos" : "neg"}">${gain >= 0 ? "+" : ""}${eur(gain)}</div><div class="s ${gain >= 0 ? "pos" : "neg"}">${totalCost ? ((gain / totalCost) * 100).toFixed(1) : 0}%</div></div>
    </div>
    <div class="row" style="margin-bottom:12px">
      <button class="btn primary" id="btnOp">Registrar compra / venta</button>
      <button class="btn" id="btnHolding">+ Posición</button>
      <button class="btn" id="btnPrices">Actualizar precios cripto</button>
    </div>
    <div class="tablebox stack stack-inv" style="margin-bottom:14px"><table><thead><tr><th>Activo</th><th>Plataforma</th><th class="num">Cantidad</th><th class="num">Aportado</th><th class="num">Precio</th><th class="num">Valor</th><th class="num">+/−</th><th></th></tr></thead>
      <tbody>${state.holdings.length ? state.holdings.map((h) => {
        const v = holdingValue(h), g = v - Number(h.cost_basis || 0);
        return `<tr data-id="${h.id}"><td><div>${esc(h.name)}</div><div class="muted" style="font-size:11px">${ASSET_LABEL[h.asset_type] || h.asset_type}${h.isin ? " · " + esc(h.isin) : ""}${h.symbol ? " · " + esc(h.symbol) : ""}</div></td>
          <td class="muted">${esc(accById(h.account_id)?.name || "")}</td>
          <td class="num">${Number(h.quantity).toLocaleString("es-ES", { maximumFractionDigits: 6 })}</td>
          <td class="num">${eur2(Number(h.cost_basis))}</td>
          <td class="num">${h.last_price != null ? eur2(Number(h.last_price)) : "—"}<div class="muted" style="font-size:10px">${h.price_source === "bitvavo" ? "auto" : h.price_updated_at ? fmtDate(h.price_updated_at) : ""}</div></td>
          <td class="num"><strong>${eur2(v)}</strong></td>
          <td class="num ${g >= 0 ? "pos" : "neg"}">${g >= 0 ? "+" : ""}${eur2(g)}</td>
          <td class="num"><button class="link" data-edit>editar</button></td></tr>`;
      }).join("") : `<tr><td colspan="8" class="muted">Aún no hay posiciones. Añádelas a mano o impórtalas desde CSV.</td></tr>`}</tbody></table></div>
    <div class="card"><h3>Evolución por plataforma</h3><div class="chart"><canvas id="cPlat"></canvas></div></div>`;

  $("#btnOp").onclick = () => opDialog();
  $("#btnHolding").onclick = () => holdingDialog(null);
  $("#btnPrices").onclick = async (e) => {
    e.target.disabled = true;
    try { const r = await callFn({ action: "prices" }); toast(`${r.prices} precios actualizados`); await loadBase(); render(); }
    catch (err) { toast("Error: " + err.message); }
    e.target.disabled = false;
  };
  el.querySelectorAll("tr[data-id]").forEach((tr) => (tr.querySelector("[data-edit]").onclick = () => holdingDialog(state.holdings.find((h) => h.id === tr.dataset.id))));

  const dates = [...new Set(snaps.map((s) => s.date))].sort();
  chart($("#cPlat"), {
    type: "line",
    data: {
      labels: dates.map(fmtDate),
      datasets: invAccounts.map((a) => ({
        label: a.name, borderColor: a.color || C.gray, backgroundColor: a.color || C.gray, pointRadius: 0, tension: 0.2, spanGaps: true,
        data: dates.map((d) => snaps.find((s) => s.account_id === a.id && s.date === d)?.balance ?? null),
      })),
    },
    options: { scales: { y: kAxis, x: { ticks: { maxTicksLimit: 8, font: { size: 10 } }, grid: { display: false } } } },
  });
}

function holdingDialog(h) {
  const invAccounts = activeAccounts().filter((a) => a.type === "broker" || a.type === "cripto");
  if (!invAccounts.length) return toast("Primero crea una cuenta manual de tipo Broker o Cripto en Cuentas");
  openDialog(h ? "Editar posición" : "Nueva posición", `
    <label class="f">Nombre<input name="name" value="${esc(h?.name || "")}" placeholder="p.ej. Vanguard Global Stock Index" required></label>
    <div class="grid g2">
      <label class="f">Plataforma<select name="account_id">${invAccounts.map((a) => `<option value="${a.id}" ${a.id === h?.account_id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
      <label class="f">Tipo<select name="asset_type">${Object.entries(ASSET_LABEL).map(([k, v]) => `<option value="${k}" ${h?.asset_type === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="f">ISIN<input name="isin" value="${esc(h?.isin || "")}"></label>
      <label class="f">Símbolo cripto (BTC, ETH…)<input name="symbol" value="${esc(h?.symbol || "")}"></label>
      <label class="f">Cantidad (participaciones)<input type="number" step="any" name="quantity" value="${h?.quantity ?? 0}"></label>
      <label class="f">Total aportado (€)<input type="number" step="0.01" name="cost_basis" value="${h?.cost_basis ?? 0}"></label>
      <label class="f">Precio actual (€)<input type="number" step="any" name="last_price" value="${h?.last_price ?? ""}"></label>
      <label class="f">Precio<select name="price_source"><option value="manual">Manual</option><option value="bitvavo" ${h?.price_source === "bitvavo" ? "selected" : ""}>Automático (cripto)</option></select></label>
    </div>
    <p class="hint" style="margin:0">Fondos y ETF: actualiza el precio (o el valor) de vez en cuando. Cripto en automático se actualiza sola cada día.</p>
    ${h ? `<button type="button" class="btn danger" id="delH">Borrar posición</button>` : ""}`,
  async (fd) => {
    const row = {
      name: fd.name, account_id: fd.account_id, asset_type: fd.asset_type, isin: fd.isin || null, symbol: fd.symbol ? fd.symbol.toUpperCase() : null,
      quantity: parseFloat(fd.quantity || 0), cost_basis: parseFloat(fd.cost_basis || 0), price_source: fd.price_source,
      last_price: fd.last_price === "" ? null : parseFloat(fd.last_price),
    };
    if (!h || row.last_price !== (h.last_price == null ? null : Number(h.last_price))) row.price_updated_at = new Date().toISOString();
    if (h) check(await sb.from("holdings").update(row).eq("id", h.id));
    else check(await sb.from("holdings").insert(row));
    await callFn({ action: "snapshot" }).catch(() => {});
    toast("Posición guardada");
    await loadBase(); render();
  });
  const del = $("#delH");
  if (del) del.onclick = async () => {
    if (!confirm(`¿Borrar la posición ${h.name}?`)) return;
    check(await sb.from("holdings").delete().eq("id", h.id));
    $("#dlg").close(); await loadBase(); render();
  };
}

function opDialog() {
  if (!state.holdings.length) return toast("Primero añade una posición");
  openDialog("Registrar operación", `
    <label class="f">Posición<select name="holding_id">${state.holdings.map((h) => `<option value="${h.id}">${esc(h.name)} · ${esc(accById(h.account_id)?.name || "")}</option>`).join("")}</select></label>
    <div class="grid g2">
      <label class="f">Tipo<select name="type"><option value="compra">Compra / aportación</option><option value="venta">Venta</option><option value="dividendo">Dividendo</option></select></label>
      <label class="f">Fecha<input type="date" name="date" value="${today()}"></label>
      <label class="f">Participaciones<input type="number" step="any" name="quantity"></label>
      <label class="f">Importe total (€)<input type="number" step="0.01" name="amount" required></label>
      <label class="f">Comisión (€)<input type="number" step="0.01" name="fees" value="0"></label>
    </div>`,
  async (fd) => {
    const h = state.holdings.find((x) => x.id === fd.holding_id);
    const qty = parseFloat(fd.quantity || 0), amount = parseFloat(fd.amount), fees = parseFloat(fd.fees || 0);
    check(await sb.from("investment_ops").insert({ account_id: h.account_id, holding_id: h.id, date: fd.date, type: fd.type, quantity: qty || null, price: qty ? amount / qty : null, amount, fees }));
    let { quantity, cost_basis } = { quantity: Number(h.quantity), cost_basis: Number(h.cost_basis) };
    if (fd.type === "compra") { quantity += qty; cost_basis += amount + fees; }
    if (fd.type === "venta" && quantity > 0) { const frac = Math.min(qty / quantity, 1); cost_basis -= cost_basis * frac; quantity -= qty; }
    const upd = { quantity, cost_basis: Math.round(cost_basis * 100) / 100 };
    if (qty && fd.type !== "dividendo" && h.price_source === "manual") { upd.last_price = amount / qty; upd.price_updated_at = new Date().toISOString(); }
    check(await sb.from("holdings").update(upd).eq("id", h.id));
    await callFn({ action: "snapshot" }).catch(() => {});
    toast("Operación registrada");
    await loadBase(); render();
  });
}

// ======================================================================
// VISTA: IMPORTAR CSV
// ======================================================================
function parseNum(v) {
  if (v == null) return NaN;
  let s = String(v).replace(/[€\s]/g, "").replace(/EUR/i, "");
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  return parseFloat(s);
}
function parseDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  const d = new Date(s);
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}
async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function viewImportar(el) {
  el.innerHTML = `
    <div class="card"><h3>Importar CSV</h3>
      <p class="hint" style="margin-top:0">Sirve para el histórico de cualquier banco o broker (Trade Republic, MyInvestor, Bitvavo…). Exporta el CSV desde su web/app, súbelo aquí y dime qué columna es cada cosa.</p>
      <div class="row">
        <select id="impKind"><option value="tx">Movimientos de una cuenta</option><option value="inv">Operaciones de inversión</option></select>
        <select id="impAcc">${activeAccounts().map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
        <input type="file" id="impFile" accept=".csv,.txt">
      </div>
    </div>
    <div id="impMap"></div>`;

  $("#impFile").onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    Papa.parse(file, { header: true, skipEmptyLines: true, complete: (res) => mapping(res.data, res.meta.fields) });
  };

  function mapping(rows, fields) {
    const kind = $("#impKind").value;
    const guess = (...keys) => fields.find((f) => keys.some((k) => f.toLowerCase().includes(k))) || "";
    const sel = (name, label, keys, optional) => `<label class="f">${label}<select name="${name}">${optional ? `<option value="">— no —</option>` : ""}${fields.map((f) => `<option ${f === guess(...keys) ? "selected" : ""}>${esc(f)}</option>`).join("")}</select></label>`;
    const fieldsHtml = kind === "tx"
      ? sel("date", "Fecha", ["fecha", "date", "booking"]) + sel("amount", "Importe", ["importe", "amount", "cantidad", "valor"]) +
        sel("desc", "Concepto", ["concepto", "descrip", "description", "detalle"]) + sel("cp", "Contraparte (opcional)", ["beneficiario", "counterparty", "nombre", "name"], true)
      : sel("date", "Fecha", ["fecha", "date"]) + sel("type", "Tipo de operación", ["tipo", "type", "operaci"]) + sel("name", "Activo (nombre)", ["nombre", "name", "producto", "asset", "instrument"]) +
        sel("isin", "ISIN (opcional)", ["isin"], true) + sel("qty", "Cantidad / participaciones", ["particip", "cantidad", "shares", "quantity", "amount"], true) +
        sel("amount", "Importe total €", ["importe", "total", "valor", "value"]) + sel("fees", "Comisión (opcional)", ["comisi", "fee"], true);

    $("#impMap").innerHTML = `<div class="card"><h3>${rows.length} filas · asigna columnas</h3>
      <form id="mapForm" class="form"><div class="grid g3">${fieldsHtml}</div>
      ${kind === "tx" ? `<label class="row" style="font-size:13px"><input type="checkbox" name="invert"> Los gastos vienen en positivo (invertir signo)</label>` : `<p class="hint" style="margin:0">Se consideran ventas las filas cuyo tipo contenga "venta/sell/sale"; dividendos "divid"; el resto, compras.</p>`}
      <div class="row"><button class="btn" type="button" id="btnPreview">Vista previa</button><button class="btn primary" type="submit">Importar</button></div></form>
      <div id="preview" style="margin-top:10px"></div></div>`;

    const build = (fd) => rows.map((r) => kind === "tx"
      ? { date: parseDate(r[fd.date]), amount: parseNum(r[fd.amount]) * (fd.invert ? -1 : 1), desc: r[fd.desc] || "", cp: fd.cp ? r[fd.cp] : null }
      : { date: parseDate(r[fd.date]), typeRaw: String(r[fd.type] || ""), name: r[fd.name] || r[fd.isin] || "", isin: fd.isin ? r[fd.isin] : null,
          qty: fd.qty ? Math.abs(parseNum(r[fd.qty])) : NaN, amount: Math.abs(parseNum(r[fd.amount])), fees: fd.fees ? Math.abs(parseNum(r[fd.fees])) || 0 : 0 })
      .filter((x) => x.date && Number.isFinite(x.amount));

    const form = $("#mapForm");
    $("#btnPreview").onclick = () => {
      const data = build(Object.fromEntries(new FormData(form).entries()));
      $("#preview").innerHTML = `<p class="hint">${data.length} filas válidas de ${rows.length}. Primeras 8:</p><div class="tablebox"><table><tbody>${data.slice(0, 8).map((x) => `<tr>${Object.values(x).map((v) => `<td>${esc(typeof v === "number" ? v.toLocaleString("es-ES") : v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(form).entries());
      const data = build(fd);
      const accountId = $("#impAcc").value;
      try {
        if (kind === "tx") {
          const recs = [];
          for (const [i, x] of data.entries()) recs.push({ account_id: accountId, booking_date: x.date, amount: Math.round(x.amount * 100) / 100, description: x.desc || x.cp, counterparty: x.cp || null, source: "csv", external_id: "csv-" + (await sha(`${x.date}|${x.amount}|${x.desc}|${i}`)) });
          for (let i = 0; i < recs.length; i += 500) check(await sb.from("transactions").upsert(recs.slice(i, i + 500), { onConflict: "account_id,external_id", ignoreDuplicates: true }));
          toast(`${recs.length} movimientos importados`, 5000);
        } else {
          await importInvestments(accountId, data);
        }
        await loadBase();
        $("#impMap").innerHTML = `<div class="card pos">Importación completada.</div>`;
      } catch (err) { toast("Error: " + err.message, 7000); }
    };
  }
}

async function importInvestments(accountId, data) {
  const holdings = new Map(state.holdings.filter((h) => h.account_id === accountId).map((h) => [h.isin || h.name, { ...h, quantity: Number(h.quantity), cost_basis: Number(h.cost_basis) }]));
  const ops = [];
  data.sort((a, b) => a.date.localeCompare(b.date));
  for (const [i, x] of data.entries()) {
    const t = x.typeRaw.toLowerCase();
    const type = /venta|sell|sale|reembolso/.test(t) ? "venta" : /divid/.test(t) ? "dividendo" : "compra";
    const key = x.isin || x.name;
    if (!key) continue;
    let h = holdings.get(key);
    if (!h) {
      h = check(await sb.from("holdings").insert({ account_id: accountId, name: x.name || x.isin, isin: x.isin || null, asset_type: x.isin ? "fondo" : "otro", quantity: 0, cost_basis: 0 }).select().single());
      h.quantity = 0; h.cost_basis = 0;
      holdings.set(key, h);
    }
    const qty = Number.isFinite(x.qty) ? x.qty : 0;
    if (type === "compra") { h.quantity += qty; h.cost_basis += x.amount + x.fees; if (qty) h.last_price = x.amount / qty; }
    if (type === "venta" && h.quantity > 0) { h.cost_basis -= h.cost_basis * Math.min(qty / h.quantity, 1); h.quantity -= qty; if (qty) h.last_price = x.amount / qty; }
    ops.push({ account_id: accountId, holding_id: h.id, date: x.date, type, quantity: qty || null, price: qty ? x.amount / qty : null, amount: x.amount, fees: x.fees, external_id: "csv-" + (await sha(`${x.date}|${key}|${x.amount}|${qty}|${i}`)) });
  }
  for (let i = 0; i < ops.length; i += 500) check(await sb.from("investment_ops").upsert(ops.slice(i, i + 500), { onConflict: "account_id,external_id", ignoreDuplicates: true }));
  for (const h of holdings.values()) {
    check(await sb.from("holdings").update({ quantity: h.quantity, cost_basis: Math.round(h.cost_basis * 100) / 100, last_price: h.last_price ?? null, price_updated_at: new Date().toISOString() }).eq("id", h.id));
  }
  toast(`${ops.length} operaciones importadas en ${holdings.size} posiciones. Revisa los precios actuales.`, 6000);
}

// ======================================================================
// VISTA: AJUSTES (categorías y reglas)
// ======================================================================
async function viewAjustes(el) {
  const rules = check(await sb.from("category_rules").select("*").order("priority").order("pattern"));
  el.innerHTML = `
    <div class="grid g2">
      <div class="card"><h3>Categorías</h3>
        ${["gasto", "ingreso", "transferencia"].map((k) => `<p class="muted" style="font-size:11px;text-transform:uppercase;margin:10px 0 4px">${k}s</p>` +
          state.categories.filter((c) => c.kind === k).map((c) => `<div class="acc" style="padding:5px 0"><span><span class="dot" style="background:${c.color || C.gray}"></span>${esc(c.name)}${c.is_fixed ? ' <span class="badge">fijo</span>' : ""}</span><button class="link" data-cat="${c.id}">editar</button></div>`).join("")).join("")}
        <button class="btn" id="btnNewCat" style="margin-top:10px">+ Categoría</button>
        <p class="hint">"Transferencia" = movimientos entre tus cuentas o aportaciones a brokers: no cuentan como gasto ni ingreso.</p>
      </div>
      <div class="card"><h3>Reglas automáticas</h3>
        ${rules.length ? rules.map((r) => `<div class="acc" style="padding:5px 0"><span>“${esc(r.pattern)}” → ${esc(catById(r.category_id)?.name || "?")}</span><button class="link" data-delrule="${r.id}">borrar</button></div>`).join("") : `<p class="muted">Crea reglas desde Movimientos → "regla".</p>`}
        <button class="btn" id="btnReapply" style="margin-top:10px">Re-aplicar reglas a lo no categorizado</button>
      </div>
    </div>
    <div class="card mob-only"><h3>Importar datos</h3><p class="hint" style="margin:0 0 10px">Sube un CSV de Trade Republic, MyInvestor, Bitvavo o de cualquier banco.</p><button class="btn" id="btnGoImport">Ir a Importar CSV</button></div>
    <div class="card"><h3>Sesión</h3><button class="btn" id="btnLogout">Cerrar sesión</button></div>`;

  const catDialog = (c) => openDialog(c ? "Editar categoría" : "Nueva categoría", `
    <label class="f">Nombre<input name="name" value="${esc(c?.name || "")}" required></label>
    <div class="grid g2"><label class="f">Tipo<select name="kind">${["gasto", "ingreso", "transferencia"].map((k) => `<option ${c?.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select></label>
    <label class="f">Color<input type="color" name="color" value="${c?.color || "#888780"}"></label></div>
    <label class="row" style="font-size:13px"><input type="checkbox" name="is_fixed" ${c?.is_fixed ? "checked" : ""}> Gasto fijo</label>
    ${c ? `<button type="button" class="btn danger" id="delCat">Borrar categoría</button>` : ""}`,
  async (fd) => {
    const row = { name: fd.name.trim(), kind: fd.kind, color: fd.color, is_fixed: !!fd.is_fixed };
    if (c) check(await sb.from("categories").update(row).eq("id", c.id)); else check(await sb.from("categories").insert(row));
    await loadBase(); render();
  });

  $("#btnNewCat").onclick = () => catDialog(null);
  el.querySelectorAll("[data-cat]").forEach((b) => (b.onclick = () => {
    const c = catById(b.dataset.cat);
    catDialog(c);
    const del = $("#delCat");
    if (del) del.onclick = async () => {
      if (!confirm(`¿Borrar "${c.name}"? Sus movimientos quedarán sin categoría.`)) return;
      check(await sb.from("categories").delete().eq("id", c.id));
      $("#dlg").close(); await loadBase(); render();
    };
  }));
  el.querySelectorAll("[data-delrule]").forEach((b) => (b.onclick = async () => { check(await sb.from("category_rules").delete().eq("id", b.dataset.delrule)); render(); }));
  $("#btnReapply").onclick = async () => { const n = check(await sb.rpc("reapply_rules")); toast(`${n} movimientos categorizados`); };
  $("#btnGoImport").onclick = () => { location.hash = "importar"; };
  $("#btnLogout").onclick = async () => { await sb.auth.signOut(); location.reload(); };
}

// ======================================================================
// Router y arranque
// ======================================================================
const VIEWS = { resumen: viewResumen, movimientos: viewMovimientos, cuentas: viewCuentas, inversiones: viewInversiones, importar: viewImportar, ajustes: viewAjustes };

async function render() {
  const v = (location.hash || "#resumen").slice(1);
  state.view = VIEWS[v] ? v : "resumen";
  document.querySelectorAll("#tabs .pill").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
  destroyCharts();
  const el = $("#view");
  try { await VIEWS[state.view](el); }
  catch (e) { el.innerHTML = `<div class="card neg">Error: ${esc(e.message)}</div>`; console.error(e); }
}

async function start() {
  if (SUPABASE_URL.includes("TU_PROYECTO")) {
    document.body.innerHTML = `<div class="login"><h1>Falta configurar</h1><p>Edita <code>web/config.js</code> con la URL y la clave de tu proyecto de Supabase.</p></div>`;
    return;
  }
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    $("#login").classList.remove("hidden");
    $("#loginForm").onsubmit = async (e) => {
      e.preventDefault();
      const { error } = await sb.auth.signInWithPassword({ email: $("#loginEmail").value, password: $("#loginPass").value });
      if (error) $("#loginErr").textContent = "No se pudo entrar: " + error.message;
      else location.reload();
    };
    return;
  }
  $("#app").classList.remove("hidden");
  document.querySelectorAll("#tabs .pill").forEach((b) => (b.onclick = () => (location.hash = b.dataset.view)));
  window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });
  // Al volver a la app tras un rato en segundo plano, refresca los datos
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 5 * 60 * 1000 && !$("#dlg").open) { try { await loadBase(); await render(); } catch (_) {} }
  });
  $("#btnSync").onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Sincronizando…";
    try {
      const r = await callFn({ action: "sync" });
      toast(`${r.synced} movimientos revisados${r.errors?.length ? " · Avisos: " + r.errors.join(" · ") : ""}`, r.errors?.length ? 8000 : 3500);
      await loadBase(); render();
    } catch (err) { toast("Error: " + err.message, 7000); }
    e.target.disabled = false; e.target.textContent = "Sincronizar";
  };
  await loadBase();
  render();
}

start();
