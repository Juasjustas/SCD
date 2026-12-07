/**
 * Spektras — Google Sheets backend.
 * Paste this into Extensions → Apps Script of your Google Sheet, run `setup` once,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *
 * Sheets it writes:
 *   Judesiai  — one row per move (this is the full history)
 *   Dalyviai  — one row per participant, with where they stand now
 *   Etapai    — one row each time the presenter starts a new stage
 */

// Must match LANES in config.js
const LANES = ["Visiškai nesutinku", "Nesutinku", "Labiau nesutinku negu sutinku", "Neutralu",
               "Labiau sutinku negu nesutinku", "Sutinku", "Visiškai sutinku"];
// The presenter opens results.html?raktas=<this> to get the "next stage" button.
const ADMIN_KEY = "pakeisk-mane";

const H_MOVES = ["Laikas", "Vardas", "Pozicija", "x", "Etapas", "Etapo pavadinimas", "Dalyvio ID", "Judesio ID", "t_ms"];
const H_PEOPLE = ["Dalyvio ID", "Vardas", "Spalva", "Kepurė", "Prisijungė", "Dabar stovi", "x", "joined_ms"];
const H_STAGES = ["Laikas", "Etapas", "Pavadinimas", "t_ms"];

function setup() {
  const ss = SpreadsheetApp.getActive();
  [["Judesiai", H_MOVES], ["Dalyviai", H_PEOPLE], ["Etapai", H_STAGES]].forEach(([name, head]) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold");
    sh.setFrozenRows(1);
  });
  const st = ss.getSheetByName("Etapai");
  if (st.getLastRow() < 2) st.appendRow([new Date(), 1, "Pradžia", Date.now()]);
  ss.getSheetByName("Judesiai").getRange("A:A").setNumberFormat("yyyy-mm-dd hh:mm:ss");
  ss.getSheetByName("Dalyviai").getRange("E:E").setNumberFormat("yyyy-mm-dd hh:mm:ss");
  ss.getSheetByName("Etapai").getRange("A:A").setNumberFormat("yyyy-mm-dd hh:mm:ss");
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
const sheet = name => SpreadsheetApp.getActive().getSheetByName(name);
const rows = name => { const v = sheet(name).getDataRange().getValues(); v.shift(); return v; };
const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();
const laneOf = x => Math.min(LANES.length - 1, Math.max(0, Math.floor(x * LANES.length)));

function currentStage() {
  const c = CacheService.getScriptCache().get("stage");
  if (c) return JSON.parse(c);
  const sh = sheet("Etapai"), last = sh.getLastRow();
  const s = last < 2 ? { n: 1, label: "Pradžia" } : (r => ({ n: r[1], label: r[2] }))(sh.getRange(last, 1, 1, 4).getValues()[0]);
  CacheService.getScriptCache().put("stage", JSON.stringify(s), 21600);
  return s;
}

function readPeople() {
  const o = {};
  rows("Dalyviai").forEach(r => {
    if (!r[0]) return;
    o[r[0]] = { id: r[0], name: r[1], avatar: { color: r[2], hat: r[3] },
      joined: Number(r[7]) || 0, x: r[6] === "" ? null : Number(r[6]) };
  });
  return o;
}
function readMoves(pid) {
  return rows("Judesiai").filter(r => r[6] && (!pid || r[6] === pid)).map(r => ({
    mid: r[7], pid: r[6], x: Number(r[3]), lane: laneOf(Number(r[3])), t: Number(r[8]), stage: r[4], stageLabel: r[5] }));
}

function doGet(e) {
  const a = (e.parameter.action || "state");
  if (a === "me") {
    const id = str(e.parameter.id, 64);
    return out({ ok: true, me: readPeople()[id] || null, moves: id ? readMoves(id) : [], stage: currentStage() });
  }
  if (a === "stage") return out({ ok: true, stage: currentStage() });
  const stages = rows("Etapai").map(r => ({ n: r[1], label: r[2], t: Number(r[3]) }));
  return out({ ok: true, now: Date.now(), participants: readPeople(), moves: readMoves(), stage: currentStage(), stages });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: "bad json" }); }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return out({ ok: false, error: "busy" });
  try {
    if (b.action === "join") return out(join(b));
    if (b.action === "move") return out(move(b));
    if (b.action === "stage") return out(stage(b));
    return out({ ok: false, error: "unknown action" });
  } finally { lock.releaseLock(); }
}

function findRow(sh, id) {
  const f = sh.getRange("A:A").createTextFinder(id).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

function join(b) {
  const id = str(b.id, 64); if (!id) return { ok: false, error: "id" };
  const a = b.avatar || {}, sh = sheet("Dalyviai"), row = findRow(sh, id);
  const vals = [str(b.name, 24) || "Dalyvis", str(a.color, 16), str(a.hat, 16)];
  if (row) sh.getRange(row, 2, 1, 3).setValues([vals]);
  else sh.appendRow([id, ...vals, new Date(), "", "", Date.now()]);
  return { ok: true };
}

function move(b) {
  const id = str(b.id, 64), mid = str(b.mid, 64);
  const people = sheet("Dalyviai"), row = findRow(people, id);
  if (!row) return { ok: false, error: "unknown participant" };
  const cache = CacheService.getScriptCache();
  if (mid && cache.get("m" + mid)) return { ok: true, dup: true };
  const mv = sheet("Judesiai"), last = mv.getLastRow();
  if (mid && last > 1) {   // cache can forget; also check the most recent rows
    const n = Math.min(400, last - 1);
    if (mv.getRange(last - n + 1, 8, n, 1).getValues().some(r => r[0] === mid)) return { ok: true, dup: true };
  }
  const x = Math.max(0, Math.min(1, Number(b.x)));
  if (!isFinite(x)) return { ok: false, error: "x" };
  const now = Date.now(), ct = Number(b.t);
  // keep the phone's time when a move was queued offline, but never a future one
  const t = ct > now - 6 * 3600000 && ct <= now ? ct : now;
  const s = currentStage(), name = people.getRange(row, 2).getValue(), lane = LANES[laneOf(x)];
  mv.appendRow([new Date(t), name, lane, x, s.n, s.label, id, mid, t]);
  people.getRange(row, 6, 1, 2).setValues([[lane, x]]);
  if (mid) cache.put("m" + mid, "1", 21600);
  return { ok: true };
}

function stage(b) {
  if (b.key !== ADMIN_KEY) return { ok: false, error: "key" };
  const n = Number(b.n) || 1, label = str(b.label, 60) || ("Etapas " + n);
  sheet("Etapai").appendRow([new Date(), n, label, Date.now()]);
  CacheService.getScriptCache().put("stage", JSON.stringify({ n, label }), 21600);
  return { ok: true, stage: { n, label } };
}
