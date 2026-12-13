// AwareNet study backend: a Google Apps Script web app bound to the DATA Google Sheet.
// Setup (README "Deploy"): Sheet -> Extensions -> Apps Script -> paste this file -> Deploy ->
// New deployment -> Web app, Execute as: Me, Who has access: Anyone -> copy the /exec URL into
// study/js/config.js (endpoint). Re-deploy (Manage deployments -> edit -> New version) after edits.
//
// GET  ?action=assign&pilot=0|1&session=  -> {ok, arm, order, slot}: block randomisation, blocks of 6
//      (3 arms x 2 form orders, shuffled per block); pilot and main have separate sequences.
//      Refused with {ok:false, error:'full'|'closed'} when that part of the study is not open.
// GET  ?action=status&part=pilot|main|retest -> {ok, open, reason}: checked on the first screen.
// POST text/plain JSON            -> {ok} after validation; one row per completed session
//      ("sessions"), per screen-out ("screenouts", reason only) or per retest ("retest").
// Apps Script never sees the participant's IP address, so none is stored.
//
// WHAT IS OPEN is set in Project Settings -> Script properties (no re-deploy needed):
//   PHASE      'pilot' (default if missing) | 'main' | 'closed'
//                pilot : pilot link open up to PILOT_CAP people; main link closed
//                main  : main link open up to MAIN_CAP people; pilot link closed
//                closed: no new starts; sessions already in progress can still be submitted
//   PILOT_CAP  number of pilot participants (default 15). A place is taken by a COMPLETED pilot
//              session, or held for RESERVE_MIN minutes by someone who has started (past the
//              screener) but not finished yet; places of people who give up free up after that.
//   MAIN_CAP   number of main-study participants (default 175, for ~150 valid), counted as
//              PILOT_CAP. It counts COMPLETED sessions, not VALID ones (validity needs the
//              exclusion rules): raise it after checking exclusions if fewer than 150 are valid.
//   RETEST     'open' to accept the delayed retest (retest.html); anything else = closed.
// Delete test rows (pilot = TRUE) from "sessions" before the pilot: they count as completed.

var COMBOS = [['N', 'XY'], ['N', 'YX'], ['P', 'XY'], ['P', 'YX'], ['C', 'XY'], ['C', 'YX']];
var CELL_LIMIT = 45000; // a Sheets cell holds 50,000 characters; long JSON is split over columns
var MAX_BODY = 200000;
var RESERVE_MIN = 90;

function phase_() { return PropertiesService.getScriptProperties().getProperty('PHASE') || 'pilot'; }
function cap_(pilot) {
  var p = PropertiesService.getScriptProperties();
  return Number(pilot ? p.getProperty('PILOT_CAP') || '15' : p.getProperty('MAIN_CAP') || '175');
}

// Places taken (pilot or main) = completed sessions + starts in the last RESERVE_MIN minutes
// that have not been submitted yet.
function taken_(pilot) {
  var done = {};
  var s = sheet_('sessions', ['receivedAt', 'sessionId', 'pilot', 'arm', 'order', 'completionCode', 'retestCode', 'totalMs', 'json']);
  if (s.getLastRow() > 1) s.getRange(2, 2, s.getLastRow() - 1, 2).getValues().forEach(function (r) { if (r[1] === pilot) done[r[0]] = true; });
  var n = Object.keys(done).length;
  var a = allocSheet_();
  var since = Date.now() - RESERVE_MIN * 60000;
  if (a.getLastRow() > 1) a.getRange(2, 1, a.getLastRow() - 1, 6).getValues().forEach(function (r) {
    if (r[1] === pilot && r[5] && !done[r[5]] && new Date(r[0]).getTime() >= since) n++;
  });
  return n;
}
function allocSheet_() {
  var a = sheet_('allocations', ['assignedAt', 'pilot', 'slot', 'arm', 'order', 'sessionId']);
  if (a.getRange(1, 6).getValue() === '') a.getRange(1, 6).setValue('sessionId'); // sheets made before 12/12
  return a;
}
// Is this part open for a NEW participant? -> {open, reason}
function openFor_(part) {
  var phase = phase_();
  if (part === 'retest') return { open: PropertiesService.getScriptProperties().getProperty('RETEST') === 'open', reason: 'closed' };
  if (part === 'pilot') {
    if (phase !== 'pilot') return { open: false, reason: 'closed' };
    return taken_(true) < cap_(true) ? { open: true } : { open: false, reason: 'full' };
  }
  if (phase !== 'main') return { open: false, reason: 'closed' };
  return taken_(false) < cap_(false) ? { open: true } : { open: false, reason: 'full' };
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'status') {
    var part = ['pilot', 'main', 'retest'].indexOf(p.part) >= 0 ? p.part : 'main';
    var st = openFor_(part);
    return json_({ ok: true, open: st.open, reason: st.reason || null });
  }
  if (p.action !== 'assign') return json_({ ok: false, error: 'unknown action' });
  var pilot = p.pilot === '1';
  // Named 'session', not 'sid': Google rejects a long 'sid' parameter with HTTP 400 before the
  // script runs (found 13/12: every pilot allocation fell back to local randomisation).
  var sid = /^[a-z0-9]{16}$/.test(String(p.session)) ? String(p.session) : '';
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // The same session asking again (e.g. a reload) keeps its place and is not refused.
    var a = allocSheet_();
    if (sid && a.getLastRow() > 1) {
      var hit = a.getRange('F:F').createTextFinder(sid).matchEntireCell(true).findNext();
      if (hit) {
        var row = a.getRange(hit.getRow(), 1, 1, 6).getValues()[0];
        return json_({ ok: true, arm: row[3], order: row[4], slot: row[2] });
      }
    }
    var st = openFor_(pilot ? 'pilot' : 'main');
    if (!st.open) return json_({ ok: false, error: st.reason });
    var props = PropertiesService.getScriptProperties();
    var qKey = pilot ? 'queue_pilot' : 'queue_main';
    var sKey = pilot ? 'slot_pilot' : 'slot_main';
    var queue = JSON.parse(props.getProperty(qKey) || '[]');
    if (!queue.length) queue = shuffle_(COMBOS.slice());
    var next = queue.shift();
    var slot = Number(props.getProperty(sKey) || '0') + 1;
    props.setProperty(qKey, JSON.stringify(queue));
    props.setProperty(sKey, String(slot));
    a.appendRow([new Date(), pilot, slot, next[0], next[1], sid]);
    return json_({ ok: true, arm: next[0], order: next[1], slot: slot });
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  try {
    var body = e && e.postData && e.postData.contents;
    if (!body || body.length > MAX_BODY) return json_({ ok: false, error: 'size' });
    var d = JSON.parse(body);
    if (d.v !== 1 || !/^[a-z0-9]{16}$/.test(String(d.sessionId))) return json_({ ok: false, error: 'shape' });
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (d.type === 'screenout') {
        if (['under18', 'age', 'gambled'].indexOf(d.reason) < 0) return json_({ ok: false, error: 'reason' });
        var so = sheet_('screenouts', ['receivedAt', 'sessionId', 'pilot', 'reason', 'activities']);
        if (so.getRange(1, 5).getValue() === '') so.getRange(1, 5).setValue('activities'); // sheets made before 13/12
        // Gambling activities ticked (reason 'gambled' only), checked against the screener ids.
        var ACTS = ['bet_online', 'casino', 'sports_bet', 'doi_thuong', 'cards_money'];
        var acts = d.reason === 'gambled' && Array.isArray(d.activities) ? d.activities.filter(function (x) { return ACTS.indexOf(x) >= 0; }).join(' ') : '';
        if (!seen_(so, d.sessionId)) so.appendRow([new Date(), d.sessionId, !!d.pilot, d.reason, acts]);
        return json_({ ok: true });
      }
      if (d.type === 'session') {
        // While only the pilot is open, a main-study session cannot exist legitimately (its
        // allocation would have been refused), so it is not stored. Pilot sessions are always
        // accepted, so someone who started before the cap was reached never loses their work.
        if (!d.pilot && phase_() === 'pilot') return json_({ ok: false, error: 'closed' });
        if (['N', 'P', 'C'].indexOf(d.arm) < 0 || ['XY', 'YX'].indexOf(d.order) < 0) return json_({ ok: false, error: 'arm' });
        if (!/^AN-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(String(d.completionCode))) return json_({ ok: false, error: 'code' });
        if (!d.data || !d.data.quiz_pre || !d.data.quiz_post || !d.data.gfm) return json_({ ok: false, error: 'incomplete' });
        var s = sheet_('sessions', ['receivedAt', 'sessionId', 'pilot', 'arm', 'order', 'completionCode', 'retestCode', 'totalMs', 'json']);
        if (seen_(s, d.sessionId)) return json_({ ok: true, duplicate: true });
        s.appendRow([new Date(), d.sessionId, !!d.pilot, d.arm, d.order, d.completionCode, d.retestCode || '', d.totalMs].concat(chunks_(body)));
        return json_({ ok: true });
      }
      if (d.type === 'retest') {
        if (!openFor_('retest').open) return json_({ ok: false, error: 'closed' });
        if (!/^R-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(String(d.retestCode))) return json_({ ok: false, error: 'code' });
        if (!d.data || !d.data.quiz_retest) return json_({ ok: false, error: 'incomplete' });
        var r = sheet_('retest', ['receivedAt', 'sessionId', 'pilot', 'retestCode', 'completionCode', 'codeKnown', 'totalMs', 'json']);
        if (seen_(r, d.sessionId)) return json_({ ok: true, duplicate: true });
        var known = !!sheet_('sessions', []).createTextFinder(d.retestCode).matchEntireCell(true).findNext();
        r.appendRow([new Date(), d.sessionId, !!d.pilot, d.retestCode, d.completionCode, known, d.totalMs].concat(chunks_(body)));
        return json_({ ok: true });
      }
      return json_({ ok: false, error: 'type' });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: 'parse' });
  }
}

function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    if (header.length) sh.appendRow(header);
  }
  return sh;
}
function seen_(sh, sessionId) {
  return !!sh.getRange('B:B').createTextFinder(sessionId).matchEntireCell(true).findNext();
}
function chunks_(text) {
  var out = [];
  // The leading apostrophe stores each piece as plain text (a piece starting with =, + or a digit
  // would otherwise be parsed as a formula or number); Sheets does not return the apostrophe.
  for (var i = 0; i < text.length; i += CELL_LIMIT) out.push("'" + text.slice(i, i + CELL_LIMIT));
  return out;
}
function shuffle_(a) {
  for (var i = a.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
