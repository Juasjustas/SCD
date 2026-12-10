/**
 * Spektras — Google Sheets backend.
 * Paste this into Extensions → Apps Script of your Google Sheet, run `setup` once,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * To update an existing deployment without changing its URL:
 * Deploy → Manage deployments → ✏️ → Version: New version → Deploy.
 *
 * Sheets it writes:
 *   Judesiai  — one row per move (this is the full history)
 *   Dalyviai  — one row per participant (where they stand now = their latest move)
 *
 * Saving holds the script lock only for the write itself (find the end, write, flush), so phones
 * wait in line for a fraction of a second instead of for the whole save. Without that lock,
 * two rows written at the same moment can land in the same place and one is lost.
 */

// Must match LANES in config.js
const LANES = ["Visiškai nesutinku", "Nesutinku", "Labiau nesutinku negu sutinku", "Neutralu",
               "Labiau sutinku negu nesutinku", "Sutinku", "Visiškai sutinku"];

// Columns 5–6 ("Etapas") are kept so older rows still line up; the presentation has one stage.
const H_MOVES = ["Laikas", "Vardas", "Pozicija", "x", "Etapas", "Etapo pavadinimas", "Dalyvio ID", "Judesio ID", "t_ms"];
// Columns 6–7 ("Dabar stovi", "x") are no longer filled: the latest move says where someone stands.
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

function readPeople(moves) {
  const o = {}, at = {};
  moves.forEach(m => { if (!at[m.pid] || m.t >= at[m.pid].t) at[m.pid] = m; });
  rows("Dalyviai").forEach(r => {
    if (!r[0]) return;
    o[r[0]] = { id: r[0], name: r[1], avatar: { color: r[2], hat: r[3] },
      joined: Number(r[7]) || 0, x: at[r[0]] ? at[r[0]].x : null };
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
    const moves = id ? readMoves(id) : [];
    return out({ ok: true, me: readPeople(moves)[id] || null, moves });
  }
  const moves = readMoves();
  return out({ ok: true, now: Date.now(), participants: readPeople(moves), moves });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: "bad json" }); }
  if (b.action === "join") return out(join(b));
  if (b.action === "moves") return out(saveMoves(b.id, Array.isArray(b.moves) ? b.moves.slice(0, 100) : []));
  if (b.action === "move") return out(saveMoves(b.id, [b]));   // phones still running the older page
  if (b.action === "cleartest") return out(clearTest());
  return out({ ok: false, error: "unknown action" });
}

// Deletes rows, first adding spare empty ones if needed: Google refuses to delete every row
// below the header.
function removeRows(sh, start, count) {
  if (sh.getMaxRows() - count <= sh.getFrozenRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  sh.deleteRows(start, count);
}

// The only place rows are added. Everything slow happens before this, outside the lock.
function addRows(sh, values) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(28000)) return false;
  try {
    const start = sh.getLastRow() + 1, short = start + values.length - 1 - sh.getMaxRows();
    if (short > 0) sh.insertRowsAfter(sh.getMaxRows(), short + 200);   // grow the tab before it runs out of rows
    sh.getRange(start, 1, values.length, values[0].length).setValues(values);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return true;
}

function findRow(sh, id) {
  const f = sh.getRange("A:A").createTextFinder(id).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

// A participant's name, remembered so a move doesn't have to search the sheet.
function person(id) {
  const c = cache().get("p" + id);
  if (c) return JSON.parse(c);
  const sh = sheet("Dalyviai"), row = findRow(sh, id);
  if (!row) return null;
  const p = { name: sh.getRange(row, 2).getValue() };
  cache().put("p" + id, JSON.stringify(p), HOURS6);
  return p;
}

function join(b) {
  const id = str(b.id, 64); if (!id) return { ok: false, error: "id" };
  const a = b.avatar || {}, sh = sheet("Dalyviai");
  const vals = [str(b.name, 24) || "Dalyvis", str(a.color, 16), str(a.hat, 16)];
  const row = findRow(sh, id);
  if (row) sh.getRange(row, 2, 1, 3).setValues([vals]);
  else if (!addRows(sh, [[id, ...vals, new Date(), "", "", Date.now()]])) return { ok: false, error: "busy" };
  cache().put("p" + id, JSON.stringify({ name: vals[0] }), HOURS6);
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
  if (!ms.length) return { ok: true, saved: 0 };

  ms.sort((a, b) => a.t - b.t);
  const ok = addRows(sheet("Judesiai"), ms.map(m => [new Date(m.t), p.name, LANES[laneOf(m.x)], m.x, ...STAGE, id, m.mid, m.t]));
  if (!ok) return { ok: false, error: "busy" };
  const put = {}; ms.forEach(m => { if (m.mid) put["m" + m.mid] = "1"; });
  cache().putAll(put, HOURS6);
  return { ok: true, saved: ms.length };
}

// Removes the load test's participants and moves (ids starting with TEST_PREFIX), nothing else.
function clearTest() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, error: "busy" };
  let removed = 0;
  [["Judesiai", 6], ["Dalyviai", 0]].forEach(([name, col]) => {
    const sh = sheet(name), v = sh.getDataRange().getValues();
    for (let r = v.length - 1; r >= 1; r--) {
      if (String(v[r][col]).indexOf(TEST_PREFIX) !== 0) continue;
      let top = r; while (top - 1 >= 1 && String(v[top - 1][col]).indexOf(TEST_PREFIX) === 0) top--;
      removeRows(sh, top + 1, r - top + 1); removed += r - top + 1; r = top;
    }
  });
  lock.releaseLock();
  return { ok: true, removed };
}

// Run this once from the Apps Script editor (choose clearAll at the top, press Run) to empty
// both tabs before the seminar. It keeps the header rows. It cannot be called from the website.
function clearAll() {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);
  try {
    const ids = [];
    ["Judesiai", "Dalyviai"].forEach(name => {
      const sh = sheet(name), last = sh.getLastRow();
      if (name === "Dalyviai" && last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(r => r[0] && ids.push("p" + r[0]));
      if (last > 1) removeRows(sh, 2, last - 1);
    });
    // forget remembered names, so a phone from before rejoins instead of saving moves for nobody
    for (let i = 0; i < ids.length; i += 500) cache().removeAll(ids.slice(i, i + 500));
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
}
