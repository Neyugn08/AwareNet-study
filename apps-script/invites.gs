// AwareNet retest invitations, sent automatically by email from the PAYMENT Sheet (the payment form's
// responses). It never sees the study answers, and never asks for or stores the retest code
// (proposal 4.5, 6).
//
// Every morning it emails the retest link, once, to everyone on day 7-10 who said "Có" and gave an
// email address, ticks "Sent" in the "Invites" tab, and emails you a summary (counts only). People
// without a usable email are listed with a ready message and a Zalo link: send those by hand and
// tick "Sent". Do not delete the "Invites" tab before the retest closes: it is the record of who was
// already invited.
//
// Setup (README "Retest invitations"): payment Sheet -> Extensions -> Apps Script -> paste this file ->
// fill START_DATE -> run setup() once and accept the permissions -> run sendTest() and check your inbox.

var START_DATE = '';                 // [FILL] first day of the main study, 'YYYY-MM-DD'; skips pilot rows
var LAST_DAY = '2027-01-07';         // retest hard close, same as analysis.py RETEST_HARD_CLOSE
var FIRST = 7, LAST = 10;            // calendar days after the session, same as RETEST_WINDOW_DAYS
var PAY = '5.000đ';                  // same as config.js retestPaymentText
var SITE = 'https://neyugn08.github.io/AwareNet-study/';
var TZ = 'Asia/Ho_Chi_Minh';
var TAB = 'Invites';
var HEADER = ['Status', 'Sent', 'Phone', 'Email', 'Zalo', 'Message', 'Invite from', 'Last day'];
var SUBJECT = 'Lời mời làm bài khảo sát ngắn AwareNet (khoảng 5 phút)';
var SENDER = 'Khảo sát AwareNet';

function setup() {
  checkSettings_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'daily') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('daily').timeBased().everyDays(1).atHour(8).inTimezone(TZ).create();
  refresh(); // fills the list; sends nothing
}
// Sends you the invitation a participant would get today, and nothing to anyone else.
function sendTest() {
  var today = day_(new Date());
  mail_(me_(), message_({ day: addDays_(today, -FIRST), to: addDays_(today, LAST - FIRST) }));
}
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Retest').addItem('Refresh list (sends nothing)', 'refresh').addToUi();
}
function refresh() { return locked_(refresh_); }
function daily() { locked_(daily_); }

function daily_() {
  var list = refresh_();
  var due = list.filter(function (r) { return r.due; });
  var byHand = due.filter(function (r) { return !r.email; }).length;
  if (!due.length) return;
  var problems = siteProblems_(); // a dead link would waste the only invitation, so nothing is sent
  var done = 0, failed = 0, left = 0;
  if (!problems.length) list.forEach(function (r, i) {
    if (!r.due || !r.email) return;
    if (MailApp.getRemainingDailyQuota() < 2) { left++; return; } // keep one for the summary; goes out tomorrow
    try { mail_(r.email, r.message); } catch (e) { failed++; return; }
    done++;
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB);
    sh.getRange(i + 2, 1, 1, 2).setValues([['sent', true]]);
    SpreadsheetApp.flush(); // recorded at once, so a crash cannot lead to a second invitation
  });
  // Only counts go in the summary: contact details stay in this Sheet.
  MailApp.sendEmail({ to: me_(), subject: 'AwareNet retest: ' + (problems.length ? 'NOTHING SENT, needs fixing' : done + ' invited today'),
    body: (problems.length ? 'Nobody was invited today. Fix this and they go out tomorrow:\n- ' + problems.join('\n- ') + '\n\n' : '') +
      done + ' invited by email, ' + failed + ' failed, ' + left + ' left for tomorrow (Gmail daily limit), ' +
      byHand + ' without a usable email (send by hand from the Invites tab).\n' + SpreadsheetApp.getActiveSpreadsheet().getUrl() });
}

function refresh_() {
  checkSettings_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
  var old = Math.max(sh.getLastRow() - 1, 0), sent = {};
  if (old) sh.getRange(2, 1, old, HEADER.length).getValues().forEach(function (r) {
    if (r[1] === true) sent[phone_(r[2])] = true;
  });
  var list = plan_(responses_(ss), sent, day_(new Date()));
  sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER]);
  sh.setFrozenRows(1);
  // Overwritten in place, never cleared first: the Sent ticks must survive a crash.
  if (list.length) {
    sh.getRange(2, 3, list.length, 6).setNumberFormat('@'); // text, or Sheets drops the leading 0
    sh.getRange(2, 1, list.length, HEADER.length).setValues(list.map(function (r) {
      return [r.status, r.sent, r.phone, r.email, r.zalo, r.message, r.from, r.to];
    }));
    sh.getRange(2, 2, list.length, 1).insertCheckboxes();
  }
  if (old > list.length) sh.getRange(2 + list.length, 1, old - list.length, HEADER.length).clear();
  return list;
}
function locked_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function me_() { return Session.getEffectiveUser().getEmail(); }
function mail_(to, body) { MailApp.sendEmail({ to: to, subject: SUBJECT, body: body, name: SENDER }); }

// rows: [[timestamp, phone, answer, email]] -> one entry per phone number that said "Có".
// The form's timestamp stands in for the session date: the form is filled in after the session, so an
// invitation can be a little late but never too early.
function plan_(rows, sent, today) {
  var people = {};
  rows.forEach(function (r) {
    if (!r[0] || day_(r[0]) < START_DATE) return;
    var phone = phone_(r[1]);
    var p = people[phone] || (people[phone] = { phone: phone, day: day_(r[0]) });
    if (day_(r[0]) < p.day) p.day = day_(r[0]);
    p.email = email_(r[3]) || p.email || '';
    p.yes = String(r[2]).normalize('NFC').trim() === 'Có'; // the latest answer counts
  });
  var rank = { 'BY HAND': 0, 'due': 1, 'waiting': 2, 'sent': 3, 'missed': 4 };
  return Object.keys(people).map(function (k) { return people[k]; }).filter(function (p) { return p.yes; }).map(function (p) {
    p.from = addDays_(p.day, FIRST);
    p.to = addDays_(p.day, LAST) < LAST_DAY ? addDays_(p.day, LAST) : LAST_DAY;
    p.sent = !!sent[p.phone];
    p.status = p.sent ? 'sent' : today > p.to || p.from > p.to ? 'missed' : today < p.from ? 'waiting' : p.email ? 'due' : 'BY HAND';
    p.due = p.status === 'due' || p.status === 'BY HAND';
    // No link or message before day 7, so nobody can be invited too early by mistake.
    p.zalo = p.status === 'BY HAND' ? 'https://zalo.me/' + p.phone : '';
    p.message = p.due ? message_(p) : '';
    return p;
  }).sort(function (a, b) { return rank[a.status] - rank[b.status] || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0); });
}

// Wording by the author, 23/12. p.to itself still counts: "trước" leaves a day to spare.
function message_(p) {
  var by = day_(new Date()) >= p.to ? 'trong hôm nay (' + vn_(p.to) + ')' : 'trước ' + vn_(p.to);
  return 'Chào bạn! Bạn đã làm khảo sát AwareNet ngày ' + vn_(p.day) + ' và đồng ý nhận lời mời làm thêm một bài khảo sát ngắn ' +
    '(khoảng 5 phút, thù lao ' + PAY + '). Link: ' + SITE + 'retest.html\n' +
    'Bạn hãy hoàn thành khảo sát ' + by + ' nhé. Khi bắt đầu, bạn cần nhập mã R-XXXX-XXXX đã lưu ở cuối bài lần trước ' +
    '(đừng gửi mã đó cho mình' + (p.status === 'BY HAND' ? '' : ' qua email') + ', để câu trả lời của bạn không gắn với số điện thoại). ' +
    'Nếu không muốn tham gia nữa, bạn cứ bỏ qua lời mời này, và mình sẽ không gửi lại lời mời. Cảm ơn bạn!';
}

// The form responses tab is found by its questions, so column order does not matter.
function responses_(ss) {
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    if (sheets[i].getName() === TAB || sheets[i].getLastRow() < 1) continue;
    var v = sheets[i].getDataRange().getValues();
    var head = v[0].map(function (h) { return String(h).normalize('NFC').toLowerCase(); });
    var ph = head.findIndex(function (h) { return h.indexOf('số điện thoại') === 0; });
    var inv = head.findIndex(function (h) { return h.indexOf('nhận lời mời') >= 0 && h.indexOf('email') < 0; });
    var em = head.findIndex(function (h) { return h.indexOf('email') >= 0 && h.indexOf('số điện thoại') < 0; });
    if (ph >= 0 && inv >= 0) return v.slice(1).map(function (r) { return [r[0], r[ph], r[inv], em >= 0 ? r[em] : '']; });
  }
  throw new Error('No tab with the questions "Số điện thoại" and "… nhận lời mời …" found.');
}

// Is the retest really open, and can people get paid at the end of it?
function siteProblems_() {
  var out = [];
  try {
    var js = UrlFetchApp.fetch(SITE + 'study/js/config.js').getContentText();
    if (/retestPaymentFormUrl:\s*''/.test(js)) out.push('retestPaymentFormUrl is empty in config.js on the live site.');
    var ep = js.match(/endpoint:\s*'([^']+)'/)[1];
    if (!JSON.parse(UrlFetchApp.fetch(ep + '?action=status&part=retest').getContentText()).open) out.push('The retest is closed: set RETEST = open in the DATA Sheet script properties.');
  } catch (e) {
    out.push('Could not check whether the retest is open: ' + e.message);
  }
  return out;
}

function checkSettings_() {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(START_DATE)) throw new Error("Fill START_DATE first, e.g. '2026-12-24'.");
}
function email_(x) {
  var e = String(x || '').trim();
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(e) ? e : '';
}
function phone_(x) {
  var d = String(x).replace(/\D/g, '');
  if (/^84\d{9}$/.test(d)) d = '0' + d.slice(2);
  if (/^[1-9]\d{8}$/.test(d)) d = '0' + d; // leading 0 lost when the Sheet stored a number
  return d;
}
function day_(t) { return Utilities.formatDate(new Date(t), TZ, 'yyyy-MM-dd'); }
function addDays_(day, n) { return new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
function vn_(day) { return day.slice(8, 10) + '/' + day.slice(5, 7); }
