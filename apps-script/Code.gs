// AwareNet study backend: a Google Apps Script web app bound to the DATA Google Sheet.
// Setup (README "Deploy"): Sheet -> Extensions -> Apps Script -> paste this file -> Deploy ->
// New deployment -> Web app, Execute as: Me, Who has access: Anyone -> copy the /exec URL into
// study/js/config.js (endpoint). Re-deploy (Manage deployments -> edit -> New version) after edits.
//
// GET  ?action=assign&pilot=0|1  -> {ok, arm, order, slot}: block randomisation, blocks of 6
//      (3 arms x 2 form orders, shuffled per block); pilot and main have separate sequences.
// POST text/plain JSON            -> {ok} after validation; one row per completed session
//      ("sessions"), per screen-out ("screenouts", reason only) or per retest ("retest").
// Apps Script never sees the participant's IP address, so none is stored.

var COMBOS = [['N', 'XY'], ['N', 'YX'], ['P', 'XY'], ['P', 'YX'], ['C', 'XY'], ['C', 'YX']];
var CELL_LIMIT = 45000; // a Sheets cell holds 50,000 characters; long JSON is split over columns
var MAX_BODY = 200000;

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action !== 'assign') return json_({ ok: false, error: 'unknown action' });
  var pilot = p.pilot === '1';
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var props = PropertiesService.getScriptProperties();
    var qKey = pilot ? 'queue_pilot' : 'queue_main';
    var sKey = pilot ? 'slot_pilot' : 'slot_main';
    var queue = JSON.parse(props.getProperty(qKey) || '[]');
    if (!queue.length) queue = shuffle_(COMBOS.slice());
    var next = queue.shift();
    var slot = Number(props.getProperty(sKey) || '0') + 1;
    props.setProperty(qKey, JSON.stringify(queue));
    props.setProperty(sKey, String(slot));
    sheet_('allocations', ['assignedAt', 'pilot', 'slot', 'arm', 'order']).appendRow([new Date(), pilot, slot, next[0], next[1]]);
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
        var so = sheet_('screenouts', ['receivedAt', 'sessionId', 'pilot', 'reason']);
        if (!seen_(so, d.sessionId)) so.appendRow([new Date(), d.sessionId, !!d.pilot, d.reason]);
        return json_({ ok: true });
      }
      if (d.type === 'session') {
        if (['N', 'P', 'C'].indexOf(d.arm) < 0 || ['XY', 'YX'].indexOf(d.order) < 0) return json_({ ok: false, error: 'arm' });
        if (!/^AN-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(String(d.completionCode))) return json_({ ok: false, error: 'code' });
        if (!d.data || !d.data.quiz_pre || !d.data.quiz_post || !d.data.gfm) return json_({ ok: false, error: 'incomplete' });
        var s = sheet_('sessions', ['receivedAt', 'sessionId', 'pilot', 'arm', 'order', 'completionCode', 'retestCode', 'totalMs', 'json']);
        if (seen_(s, d.sessionId)) return json_({ ok: true, duplicate: true });
        s.appendRow([new Date(), d.sessionId, !!d.pilot, d.arm, d.order, d.completionCode, d.retestCode || '', d.totalMs].concat(chunks_(body)));
        return json_({ ok: true });
      }
      if (d.type === 'retest') {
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
