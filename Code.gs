/**
 * Spektras — Google Sheets backend.
 * Paste this into Extensions → Apps Script of your Google Sheet, run `setup` once,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * To update an existing deployment without changing its URL:
 * Deploy → Manage deployments → ✏️ → Version: New version → Deploy.
 *
 * Sheets it writes:
 *   Judesiai  — one row per move (this is the full history)
 *   Dalyviai  — one row per participant, with where they stand now
 */

// Must match LANES in config.js
const LANES = ["Visiškai nesutinku", "Nesutinku", "Labiau nesutinku negu sutinku", "Neutralu",
               "Labiau sutinku negu nesutinku", "Sutinku", "Visiškai sutinku"];

// Columns 5–6 ("Etapas") are kept so older rows still line up; the presentation has one stage.
const H_MOVES = ["Laikas", "Vardas", "Pozicija", "x", "Etapas", "Etapo pavadinimas", "Dalyvio ID", "Judesio ID", "t_ms"];
const H_PEOPLE = ["Dalyvio ID", "Vardas", "Spalva", "Kepurė", "Prisijungė", "Dabar stovi", "x", "joined_ms"];
const STAGE = [1, "Pradžia"];
const TEST_PREFIX = "loadtest-";   // ids used by the load test; only these can be wiped remotely
const HOURS6 = 21600;

function setup() {
  const ss = SpreadsheetApp.getActive();
  [["Judesiai", H_MOVES], ["Dalyviai", H_PEOPLE]].forEach(([name, head]) => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold");
    sh.setFrozenRows(1);
  });
  ss.getSheetByName("Judesiai").getRange("A:A").setNumberFormat("yyyy-mm-dd hh:mm:ss");
  ss.getSheetByName("Dalyviai").getRange("E:E").setNumberFormat("yyyy-mm-dd hh:mm:ss");
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
const sheet = name => SpreadsheetApp.getActive().getSheetByName(name);
const rows = name => { const v = sheet(name).getDataRange().getValues(); v.shift(); return v; };
const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();
const laneOf = x => Math.min(LANES.length - 1, Math.max(0, Math.floor(x * LANES.length)));
const cache = () => CacheService.getScriptCache();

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
    mid: r[7], pid: r[6], x: Number(r[3]), lane: laneOf(Number(r[3])), t: Number(r[8]) }));
}

function doGet(e) {
  const a = (e.parameter.action || "state");
  if (a === "me") {
    const id = str(e.parameter.id, 64);
    return out({ ok: true, me: readPeople()[id] || null, moves: id ? readMoves(id) : [] });
  }
  return out({ ok: true, now: Date.now(), participants: readPeople(), moves: readMoves() });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: "bad json" }); }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return out({ ok: false, error: "busy" });
  try {
    if (b.action === "join") return out(join(b));
    if (b.action === "moves") return out(saveMoves(b.id, Array.isArray(b.moves) ? b.moves.slice(0, 100) : []));
    if (b.action === "move") return out(saveMoves(b.id, [b]));   // phones still running the older page
    if (b.action === "cleartest") return out(clearTest());
    return out({ ok: false, error: "unknown action" });
  } finally {
    SpreadsheetApp.flush();   // make sure the next request sees these rows before the lock is released
    lock.releaseLock();
  }
}

function findRow(sh, id) {
  const f = sh.getRange("A:A").createTextFinder(id).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

// Where a participant's row is, remembered so a move doesn't have to search the sheet.
function person(id) {
  const sh = sheet("Dalyviai"), c = cache().get("p" + id);
  if (c) {
    const p = JSON.parse(c);
    if (sh.getRange(p.row, 1).getValue() === id) return p;   // rows were not moved or deleted
  }
  const row = findRow(sh, id);
  if (!row) return null;
  const p = { row, name: sh.getRange(row, 2).getValue() };
  cache().put("p" + id, JSON.stringify(p), HOURS6);
  return p;
}

function join(b) {
  const id = str(b.id, 64); if (!id) return { ok: false, error: "id" };
  const a = b.avatar || {}, sh = sheet("Dalyviai");
  const vals = [str(b.name, 24) || "Dalyvis", str(a.color, 16), str(a.hat, 16)];
  let row = findRow(sh, id);
  if (row) sh.getRange(row, 2, 1, 3).setValues([vals]);
  else {
    row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 8).setValues([[id, ...vals, new Date(), "", "", Date.now()]]);
  }
  cache().put("p" + id, JSON.stringify({ row, name: vals[0] }), HOURS6);
  return { ok: true };
}

// Saves one or more moves of one participant with a single write.
function saveMoves(rawId, list) {
  const id = str(rawId, 64), p = id && person(id);
  if (!p) return { ok: false, error: "unknown participant" };
  const now = Date.now(), seen = {};
  let ms = list.map(m => {
    const x = Math.max(0, Math.min(1, Number(m.x))), ct = Number(m.t);
    // keep the phone's time when a move was queued offline, but never a future one
    return { mid: str(m.mid, 64), x, t: ct > now - 6 * 3600000 && ct <= now ? ct : now };
  }).filter(m => isFinite(m.x) && (!m.mid || !seen[m.mid] && (seen[m.mid] = 1)));

  // drop moves already saved (a phone resends when an answer got lost)
  const mids = ms.map(m => m.mid).filter(Boolean);
  if (mids.length) {
    const hit = cache().getAll(mids.map(m => "m" + m));
    ms = ms.filter(m => !m.mid || !hit["m" + m.mid]);
  }
  const mv = sheet("Judesiai"), last = mv.getLastRow();
  if (ms.length && last > 1) {   // the cache can forget; also check the most recent rows
    const n = Math.min(200, last - 1);
    const recent = new Set(mv.getRange(last - n + 1, 8, n, 1).getValues().map(r => r[0]));
    ms = ms.filter(m => !m.mid || !recent.has(m.mid));
  }
  if (!ms.length) return { ok: true, saved: 0 };

  ms.sort((a, b) => a.t - b.t);
  mv.getRange(last + 1, 1, ms.length, H_MOVES.length).setValues(ms.map(m =>
    [new Date(m.t), p.name, LANES[laneOf(m.x)], m.x, ...STAGE, id, m.mid, m.t]));
  const end = ms[ms.length - 1];
  sheet("Dalyviai").getRange(p.row, 6, 1, 2).setValues([[LANES[laneOf(end.x)], end.x]]);
  const put = {}; ms.forEach(m => { if (m.mid) put["m" + m.mid] = "1"; });
  cache().putAll(put, HOURS6);
  return { ok: true, saved: ms.length };
}

// Removes the load test's participants and moves (ids starting with TEST_PREFIX), nothing else.
function clearTest() {
  let removed = 0;
  [["Judesiai", 6], ["Dalyviai", 0]].forEach(([name, col]) => {
    const sh = sheet(name), v = sh.getDataRange().getValues();
    for (let r = v.length - 1; r >= 1; r--) {
      if (String(v[r][col]).indexOf(TEST_PREFIX) !== 0) continue;
      let top = r; while (top - 1 >= 1 && String(v[top - 1][col]).indexOf(TEST_PREFIX) === 0) top--;
      sh.deleteRows(top + 1, r - top + 1); removed += r - top + 1; r = top;
    }
  });
  return { ok: true, removed };
}
