// =====================================================================
// Importador de Money Manager (export .xlsx) · lógica pura, sin DOM
// Se usa desde app.js y se prueba con Node.
// =====================================================================

// Quita emojis y símbolos pictográficos ("Regalos 🎁" -> "Regalos")
export function stripEmoji(s) {
  return String(s ?? "")
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u20e3]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Para comparar nombres: minúsculas, sin acentos ni espacios ni signos
export function normName(s) {
  return stripEmoji(s)
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^cuenta\s+/, "")
    .replace(/[^a-z0-9]/g, "");
}

// "Cuenta BBVA" -> "BBVA"
export function cleanAccountName(s) {
  const t = stripEmoji(s).replace(/^cuenta\s+/i, "").trim();
  return t || stripEmoji(s) || String(s ?? "");
}

export function guessAccountType(name) {
  const n = normName(name);
  if (/investor|broker|traderepublic|degiro|etoro|indexa|interactive|selfbank|fondo/.test(n)) return "broker";
  if (/binance|bitvavo|coinbase|kraken|cripto|crypto|bitcoin|bit2me/.test(n)) return "cripto";
  if (/efectivo|cash|cartera|metalico/.test(n)) return "efectivo";
  return "banco";
}

const ACCOUNT_COLORS = ["#378ADD", "#1D9E75", "#7F77DD", "#BA7517", "#D85A30", "#D4537E", "#639922", "#85B7EB"];
const EXPENSE_COLORS = ["#378ADD", "#7F77DD", "#BA7517", "#D4537E", "#639922", "#D85A30", "#085041", "#85B7EB", "#E24B4A", "#5F5E5A", "#B4B2A9", "#888780"];
const INCOME_COLORS = ["#1D9E75", "#0F6E56", "#5DCAA5", "#639922", "#9FD9C4", "#085041"];
export const accountColor = (i) => ACCOUNT_COLORS[i % ACCOUNT_COLORS.length];

// ---------- fechas ----------
// Excel guarda la fecha como nº de días desde 1899-12-30 (la hora es la fracción).
// Convertimos a "segundos" tomando la hora local tal cual (sin zonas horarias).
function toSeconds(v) {
  if (typeof v === "number" && Number.isFinite(v)) {
    if (v > 1000 && v < 100000) return Math.round((v - 25569) * 86400);
    return null;
  }
  if (v instanceof Date && !isNaN(v)) {
    return Math.round(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), v.getHours(), v.getMinutes(), v.getSeconds()) / 1000);
  }
  const s = String(v ?? "").trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +m[5] || 0, +(m[6] || 0)) / 1000);
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return Math.round(Date.UTC(y, +m[2] - 1, +m[1], +(m[4] || 0), +m[5] || 0, +(m[6] || 0)) / 1000);
  }
  return null;
}
const dateOf = (secs) => new Date(secs * 1000).toISOString().slice(0, 10);

function toNum(v) {
  if (typeof v === "number") return v;
  let s = String(v ?? "").replace(/[€\s]/g, "").replace(/EUR/i, "");
  if (!s) return NaN;
  if (s.includes(",") && s.includes(".")) s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (s.includes(",")) s = s.replace(",", ".");
  return parseFloat(s);
}

// ---------- lectura de filas ----------
const H = {
  date: ["segunun periodo", "segununperiodo", "periodo", "period", "fecha", "date"],
  account: ["cuentas", "cuenta", "accounts", "account"],
  category: ["categoria", "category"],
  sub: ["subcategorias", "subcategoria", "subcategory", "subcategories"],
  note: ["nota", "note", "notes"],
  eur: ["eur"],
  type: ["ingreso/gasto", "ingresogasto", "income/expense", "incomeexpense", "tipo", "type"],
  tag: ["etiqueta", "tag"],
  desc: ["descripcion", "description"],
  amount: ["importe", "amount"],
};
const hn = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "");

// rows: array de arrays (primera fila = cabecera), tal cual sale de SheetJS con {header:1, raw:true}
export function parseMoneyManager(rows) {
  const warnings = [];
  const headerIdx = rows.findIndex((r) => Array.isArray(r) && r.some((c) => H.type.includes(hn(c))));
  if (headerIdx < 0) throw new Error("No parece un export de Money Manager: no encuentro la columna \"Ingreso/Gasto\".");
  const head = rows[headerIdx].map(hn);
  const col = {};
  for (const [k, names] of Object.entries(H)) col[k] = head.findIndex((h) => names.includes(h)); // primera coincidencia
  if (col.type < 0 || col.account < 0 || col.category < 0 || (col.eur < 0 && col.amount < 0)) {
    throw new Error("Faltan columnas en el archivo (cuentas, categoría, importe o tipo).");
  }
  if (col.date < 0) col.date = 0; // en Money Manager la fecha es la primera columna

  const records = [];
  const seen = new Map();
  let skipped = 0;
  for (const r of rows.slice(headerIdx + 1)) {
    if (!r || r.every((c) => c === "" || c == null)) continue;
    const secs = toSeconds(r[col.date]);
    const typeRaw = hn(r[col.type]);
    let amount = col.eur >= 0 ? toNum(r[col.eur]) : NaN;
    if (!Number.isFinite(amount) && col.amount >= 0) amount = toNum(r[col.amount]);
    const accountRaw = String(r[col.account] ?? "").trim();
    if (secs == null || !Number.isFinite(amount) || !accountRaw) { skipped++; continue; }

    let kind, sign;
    if (/dinerogastado|transfer.?out|transferencia.?salida/.test(typeRaw)) { kind = "transfer"; sign = -1; }
    else if (/dineroingresado|transfer.?in|transferencia.?entrada/.test(typeRaw)) { kind = "transfer"; sign = 1; }
    else if (/gasto|expense/.test(typeRaw)) { kind = "gasto"; sign = -1; }
    else if (/ingreso|income/.test(typeRaw)) { kind = "ingreso"; sign = 1; }
    else { skipped++; continue; }

    const catRaw = String(r[col.category] ?? "").trim();
    const note = String(r[col.note] ?? "").trim();
    const subRaw = col.sub >= 0 ? stripEmoji(r[col.sub]) : "";
    const extra = [col.tag >= 0 ? r[col.tag] : "", col.desc >= 0 ? r[col.desc] : ""].map((x) => String(x ?? "").trim()).filter(Boolean).join(" · ");

    // Clave estable para no duplicar al reimportar: segundo exacto + cuenta + nº de ocurrencia
    const base = `${secs}-${normName(accountRaw)}`;
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);

    records.push({
      date: dateOf(secs),
      secs,
      accountRaw,
      kind,
      amount: Math.round(Math.abs(amount) * sign * 100) / 100,
      // En traspasos, Money Manager pone en "Categoría" la cuenta de la otra punta
      counterRaw: kind === "transfer" ? catRaw : "",
      categoryRaw: kind === "transfer" ? "" : catRaw,
      category: kind === "transfer" ? "" : stripEmoji(catRaw) || "Otros",
      subcategory: subRaw || null,
      note,
      notes: extra || null,
      externalId: `mm-${base}-${n}`,
    });
  }
  return { records, skipped, warnings };
}

// ---------- cuentas ----------
// Devuelve, para cada cuenta del archivo, a qué cuenta existente se parece (o null = crear)
export function planAccounts(records, existingAccounts) {
  const counts = new Map();
  for (const r of records) counts.set(r.accountRaw, (counts.get(r.accountRaw) || 0) + 1);
  // cuentas que solo aparecen como "otra punta" de un traspaso también cuentan
  for (const r of records) if (r.counterRaw && !counts.has(r.counterRaw)) counts.set(r.counterRaw, 0);
  let i = 0;
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([raw, rows]) => {
    const n = normName(raw);
    const match = existingAccounts.find((a) => !a.archived && (normName(a.name) === n || normName(a.institution) === n));
    return { raw, rows, matchId: match?.id ?? null, newName: cleanAccountName(raw), newType: guessAccountType(raw), color: accountColor(i++) };
  });
}

// ---------- categorías ----------
// Decide el nombre final de cada categoría y cuáles hay que crear.
// Si una categoría existe con otro tipo (gasto/ingreso), se crea "Nombre (ingreso)".
export function planCategories(records, existingCategories) {
  const byNorm = new Map(existingCategories.map((c) => [normName(c.name), c]));
  const names = new Map(); // "kind|Nombre" -> nombre final
  const toCreate = new Map();
  let ie = 0, ii = 0;
  for (const r of records) {
    if (r.kind === "transfer") continue;
    const key = `${r.kind}|${r.category}`;
    if (names.has(key)) continue;
    let final = r.category;
    const ex = byNorm.get(normName(final));
    if (ex && ex.kind !== r.kind) {
      final = `${r.category} (${r.kind})`;
    }
    const ex2 = byNorm.get(normName(final));
    if (!ex2 && !toCreate.has(normName(final))) {
      toCreate.set(normName(final), { name: final, kind: r.kind, color: r.kind === "ingreso" ? INCOME_COLORS[ii++ % INCOME_COLORS.length] : EXPENSE_COLORS[ie++ % EXPENSE_COLORS.length] });
    }
    names.set(key, ex2?.name || final);
  }
  return { names, toCreate: [...toCreate.values()] };
}

// Traspaso hacia/desde broker o cripto = aportación; el resto = transferencia interna
export function transferCategoryName(rec, typeOfRaw) {
  const inv = (t) => t === "broker" || t === "cripto";
  return inv(typeOfRaw(rec.accountRaw)) || inv(typeOfRaw(rec.counterRaw)) ? "Aportación inversión" : "Transferencia interna";
}

export function summarize(records) {
  const s = { rows: records.length, income: 0, expenses: 0, transfers: 0, from: null, to: null };
  for (const r of records) {
    if (r.kind === "ingreso") s.income += r.amount;
    else if (r.kind === "gasto") s.expenses -= r.amount;
    else s.transfers++;
    if (!s.from || r.date < s.from) s.from = r.date;
    if (!s.to || r.date > s.to) s.to = r.date;
  }
  s.income = Math.round(s.income * 100) / 100;
  s.expenses = Math.round(s.expenses * 100) / 100;
  return s;
}
