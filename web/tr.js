// =====================================================================
// Importador de Trade Republic (export CSV "transactions") · lógica pura
// =====================================================================
import { stripEmoji, normName } from "./mm.js";

const num = (v) => {
  if (v === "" || v == null) return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : 0;
};
const r2 = (n) => Math.round(n * 100) / 100;

// Código de comercio (MCC) -> categoría / subcategoría de Money Manager
const MCC = {
  5812: ["Entretenimiento", "Comida"], 5814: ["Entretenimiento", "Comida"], 5811: ["Entretenimiento", "Comida"],
  5813: ["Entretenimiento", "Fiesta"],
  5411: ["Casa", "Comida"], 5499: ["Casa", "Comida"], 5422: ["Casa", "Comida"], 5441: ["Casa", "Comida"], 5451: ["Casa", "Comida"], 5462: ["Casa", "Comida"], 5921: ["Casa", "Comida"],
  5200: ["Casa", "Otros"], 5211: ["Casa", "Otros"], 5251: ["Casa", "Otros"], 5712: ["Casa", "Decoración"], 5719: ["Casa", "Decoración"],
  5651: ["Ropa", null], 5311: ["Ropa", null], 5691: ["Ropa", null], 5621: ["Ropa", null], 5699: ["Ropa", null], 5611: ["Ropa", null], 5661: ["Ropa", null], 5631: ["Ropa", null],
  5912: ["Otros", "Farmacia"], 7230: ["Otros", "Peluquero"], 5977: ["Otros", "Cosmética"], 8011: ["Otros", "Salud"], 8021: ["Otros", "Salud"], 8099: ["Otros", "Salud"], 8062: ["Otros", "Salud"], 8043: ["Otros", "Salud"],
  5541: ["Transporte", "Coche"], 5542: ["Transporte", "Coche"], 4784: ["Transporte", "Coche"], 7523: ["Transporte", "Coche"], 7538: ["Transporte", "Coche"], 5533: ["Transporte", "Coche"],
  4121: ["Transporte", "Taxi/Uber"], 4111: ["Transporte", "Metro"], 4112: ["Transporte", "Metro"], 4131: ["Transporte", "Autobús"], 4789: ["Transporte", null],
  7011: ["Viajes", null], 4511: ["Viajes", null], 4722: ["Viajes", null], 7012: ["Viajes", null], 3000: ["Viajes", null],
  7922: ["Entretenimiento", "Ocio"], 7832: ["Entretenimiento", "Ocio"], 7991: ["Entretenimiento", "Ocio"], 7999: ["Entretenimiento", "Ocio"], 7993: ["Entretenimiento", "Ocio"], 8244: ["Entretenimiento", "Ocio"],
  7997: ["Entretenimiento", "Deporte"], 5941: ["Entretenimiento", "Deporte"], 7941: ["Entretenimiento", "Deporte"],
  5815: ["Entretenimiento", "Suscripciones"], 5816: ["Entretenimiento", "Suscripciones"], 5817: ["Entretenimiento", "Suscripciones"], 5818: ["Entretenimiento", "Suscripciones"], 4899: ["Entretenimiento", "Suscripciones"],
  5944: ["Regalos", null], 5947: ["Regalos", null], 5945: ["Regalos", null], 5992: ["Regalos", null],
  7392: ["Trabajo", null], 7372: ["Trabajo", "Claude / IAs"], 5734: ["Trabajo", null], 5045: ["Trabajo", null],
  8220: ["Educación", null], 8299: ["Educación", "Formación online"], 8211: ["Educación", null],
  7311: ["Trabajo", "Publicidad"], 5993: ["Otros", null], 4215: ["Otros", null], 5942: ["Educación", null],
  9399: ["Otros", "Tasas e impuestos"], 9311: ["Otros", "Tasas e impuestos"],
};
export const mccToCategory = (mcc) => MCC[Math.round(num(mcc))] || null;

// "Incoming transfer from NOMBRE (ES12...)" -> NOMBRE
function nameFromDescription(d) {
  const m = String(d || "").match(/(?:from|for)\s+(.+?)(?:\s*\([A-Z]{2}\d{2}[A-Z0-9]+\))?$/i);
  return m ? m[1].trim() : "";
}

export function parseTradeRepublic(rows) {
  if (!rows.length || !("type" in rows[0]) || !("transaction_id" in rows[0])) {
    throw new Error("No parece un export de Trade Republic (faltan las columnas type / transaction_id).");
  }
  // El titular: la contraparte más repetida en transferencias (así detectamos traspasos entre cuentas propias)
  const freq = new Map();
  for (const r of rows) {
    if (!/TRANSFER/.test(r.type)) continue;
    const n = normName(r.counterparty_name || nameFromDescription(r.description));
    if (n) freq.set(n, (freq.get(n) || 0) + 1);
  }
  const holder = [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  const ops = [], cash = [];
  let skipped = 0, impliedCash = 0, from = null, to = null;
  const counts = {};

  for (const r of rows) {
    const type = r.type;
    const date = String(r.date || "").slice(0, 10);
    if (!date || !type) { skipped++; continue; }
    counts[type] = (counts[type] || 0) + 1;
    if (!from || date < from) from = date;
    if (!to || date > to) to = date;
    const amount = num(r.amount), fee = num(r.fee), tax = num(r.tax);
    if (type !== "MIGRATION") impliedCash += amount + fee + tax;
    const id = "tr-" + r.transaction_id;

    if (type === "MIGRATION") continue; // movimiento neto 0 entre depósitos

    if (type === "BUY" || type === "SELL") {
      const assetClass = r.asset_class;
      const nm = String(r.name || r.symbol);
      const assetType = /gold|oro|silver|plata/i.test(nm) ? "oro" : assetClass === "FUND" ? "etf" : "accion";
      ops.push({
        date, ts: String(r.datetime || date), type: type === "BUY" ? "compra" : "venta", isin: r.symbol, name: nm, assetType,
        qty: Math.abs(num(r.shares)), price: num(r.price) || null, amount: Math.abs(amount), fees: Math.abs(fee), externalId: id,
      });
      continue;
    }
    if (type === "DIVIDEND") {
      ops.push({ date, ts: String(r.datetime || date), type: "dividendo", isin: r.symbol, name: String(r.name || r.symbol), assetType: "accion", qty: 0, price: null, amount: r2(amount + tax), fees: 0, externalId: id });
      cash.push({ date, amount: r2(amount + tax), kind: "ingreso", category: "Rendimientos", subcategory: "Dividendos", description: `Dividendo ${r.name || ""}`.trim(), counterparty: "Trade Republic", externalId: id });
      continue;
    }
    if (type === "INTEREST_PAYMENT") {
      cash.push({ date, amount: r2(amount + tax), kind: "ingreso", category: "Rendimientos", subcategory: "Intereses", description: "Intereses Trade Republic", counterparty: "Trade Republic", externalId: id });
      continue;
    }
    if (type === "BENEFITS_SAVEBACK") {
      cash.push({ date, amount: r2(amount + tax), kind: "ingreso", category: "Rendimientos", subcategory: "Saveback", description: `Saveback ${r.name || ""}`.trim(), counterparty: "Trade Republic", externalId: id });
      continue;
    }
    if (type.startsWith("CARD_TRANSACTION")) {
      const m = mccToCategory(r.mcc_code);
      cash.push({ date, amount: r2(amount), kind: "gasto", category: m?.[0] || null, subcategory: m?.[1] || null, description: String(r.name || r.description || "Tarjeta"), counterparty: String(r.name || ""), externalId: id, mcc: r.mcc_code || null, group: "card" });
      continue;
    }
    if (type === "CARD_ORDERING_FEE") {
      cash.push({ date, amount: r2(fee || amount), kind: "gasto", category: "Otros", subcategory: "Comisiones", description: "Tarjeta Trade Republic", counterparty: "Trade Republic", externalId: id });
      continue;
    }
    if (/TRANSFER/.test(type)) {
      const who = String(r.counterparty_name || nameFromDescription(r.description) || "").trim();
      const own = holder && normName(who) === holder;
      if (/bitvavo/i.test(who)) {
        cash.push({ date, amount: r2(amount), kind: "transfer", category: "Aportación inversión", subcategory: null, description: "Envío a Bitvavo", counterparty: "Bitvavo", externalId: id });
      } else if (own || !who) {
        // sin nombre: se trata como traspaso propio (cuentas del mismo titular)
        cash.push({ date, amount: r2(amount), kind: "transfer", category: "Transferencia interna", subcategory: null, description: amount >= 0 ? "Entrada desde otra cuenta propia" : "Salida a otra cuenta propia", counterparty: who || null, externalId: id });
      } else if (amount >= 0) {
        cash.push({ date, amount: r2(amount), kind: "ingreso", category: "Otro", subcategory: null, description: `Transferencia de ${who}`, counterparty: who, externalId: id });
      } else {
        cash.push({ date, amount: r2(amount), kind: "gasto", category: "Otros", subcategory: null, description: `Transferencia a ${who}`, counterparty: who, externalId: id });
      }
      continue;
    }
    skipped++;
  }
  return { ops, cash, skipped, counts, holder, impliedCash: r2(impliedCash), from, to };
}

// Aplica una operación a una posición (coste medio). Modifica h y la devuelve.
export function applyOp(h, op) {
  const qty = op.qty || 0;
  if (op.type === "compra") {
    h.quantity += qty;
    h.cost_basis += op.amount + op.fees;
    if (op.price) h.last_price = op.price; else if (qty) h.last_price = op.amount / qty;
  } else if (op.type === "venta" && h.quantity > 0) {
    const frac = Math.min(qty / h.quantity, 1);
    h.cost_basis -= h.cost_basis * frac;
    h.quantity -= qty;
    if (op.price) h.last_price = op.price; else if (qty) h.last_price = op.amount / qty;
    if (h.quantity < 1e-8) { h.quantity = 0; h.cost_basis = 0; }
  }
  return h;
}

// Calcula las posiciones resultantes de aplicar ops (ya filtradas = nuevas) a las existentes.
// existing: [{isin,name,quantity,cost_basis,last_price,...}]
export function buildPositions(ops, existing) {
  const map = new Map(existing.map((h) => [h.isin || h.name, { ...h, quantity: Number(h.quantity), cost_basis: Number(h.cost_basis), _new: false }]));
  for (const op of [...ops].sort((a, b) => (a.ts || a.date).localeCompare(b.ts || b.date) || a.externalId.localeCompare(b.externalId))) {
    if (op.type === "dividendo") continue;
    const key = op.isin || op.name;
    let h = map.get(key);
    if (!h) { h = { isin: op.isin, name: op.name, asset_type: op.assetType, quantity: 0, cost_basis: 0, last_price: null, _new: true }; map.set(key, h); }
    applyOp(h, op);
  }
  return [...map.values()].map((h) => ({ ...h, quantity: Math.round(h.quantity * 1e8) / 1e8, cost_basis: r2(h.cost_basis) }));
}

export { stripEmoji };
