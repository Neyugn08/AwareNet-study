// Runs apps-script/invites.gs against a fake Google Sheet: node tools/test-invites.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '../apps-script/invites.gs'), 'utf8');

function world({ today, rows, open = true, payUrl = 'https://x', start = '2026-12-23', quota = 100, emailCol = true }) {
  const mails = [], triggers = [];
  const sheet = (name, data) => ({
    data, getName: () => name, getLastRow: () => data.length, setFrozenRows() {},
    getDataRange: () => ({ getValues: () => data }),
    getRange: (r, c, n, m) => ({
      getValues: () => data.slice(r - 1, r - 1 + n).map((x) => x.slice(c - 1, c - 1 + m)),
      setNumberFormat() {}, insertCheckboxes() {}, clear() { data.splice(r - 1, n); },
      setValues(v) { v.forEach((x, i) => { data[r - 1 + i] = data[r - 1 + i] || []; x.forEach((y, j) => { data[r - 1 + i][c - 1 + j] = y; }); }); }
    })
  });
  const head = ['Dấu thời gian', 'Mã hoàn thành khảo sát', 'Số điện thoại', 'Thông tin tài khoản ngân hàng (…sử dụng SĐT)', 'Bạn có muốn nhận lời mời làm thêm một bài khảo sát ngắn …?', ...(emailCol ? ['Email để nhận lời mời'] : [])];
  const sheets = [sheet('Form Responses 1', [head, ...rows.map(([t, p, a, e = '']) => [new Date(t), 'AN-SECR-ET22', p, '', a, e])])];
  const ss = { getSheets: () => sheets, getUrl: () => 'SHEET_URL', getSheetByName: (n) => sheets.find((s) => s.getName() === n) || null, insertSheet: (n) => { const s = sheet(n, []); sheets.push(s); return s; } };
  const clock = { now: today };
  class FakeDate extends Date { constructor(...a) { super(...(a.length ? a : [clock.now])); } }
  const chain = { timeBased: () => chain, everyDays: () => chain, atHour: () => chain, inTimezone: () => chain, create: () => triggers.push('daily') };
  const ctx = {
    Date: FakeDate, SpreadsheetApp: { flush() {}, getActiveSpreadsheet: () => ss },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ScriptApp: { getProjectTriggers: () => [], newTrigger: () => chain },
    MailApp: { getRemainingDailyQuota: () => quota - mails.length, sendEmail: (m) => { if (/^bad@/.test(m.to)) throw new Error('refused'); mails.push(m); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'me' }) },
    Utilities: { formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d) },
    UrlFetchApp: { fetch: (u) => ({ getContentText: () => (u.endsWith('config.js') ? `endpoint: 'https://e', retestPaymentFormUrl: '${payUrl}',` : JSON.stringify({ open })) }) }
  };
  vm.createContext(ctx);
  vm.runInContext(src.replace("START_DATE = ''", `START_DATE = '${start}'`), ctx);
  return { ctx, mails, triggers, clock, invites: () => ss.getSheetByName('Invites').data };
}
const at = (day, time = '08:00') => `2026-12-${day}T${time}:00+07:00`;
const status = (w) => Object.fromEntries(w.invites().slice(1).map((r) => [r[2], r[0]]));

const toMe = (w) => w.mails.filter((m) => m.to === 'me');
const invited = (w) => w.mails.filter((m) => m.to !== 'me').map((m) => m.to);
const row = (w, phone) => w.invites().find((r) => r[2] === phone);

// One person, followed day by day; one email in total, on day 7.
const w = world({ today: at(29), rows: [[at(23, '23:50'), '0912345678', 'Có', ' an@x.vn ']] });
const seen = {};
for (const [d, iso] of [['29/12', at(29)], ['30/12', at(30, '00:05')], ['31/12', at(31)], ['03/01', '2027-01-03T08:00:00+07:00']]) {
  w.clock.now = iso; w.ctx.daily(); seen[d] = [status(w)['0912345678'], invited(w).length];
}
assert.deepStrictEqual(seen, { '29/12': ['waiting', 0], '30/12': ['sent', 1], '31/12': ['sent', 1], '03/01': ['sent', 1] });
assert.deepStrictEqual(invited(w), ['an@x.vn']);
// Missed mornings are caught up to day 10, not after.
for (const [iso, st] of [['2027-01-02T23:59:00+07:00', 'due'], ['2027-01-03T00:01:00+07:00', 'missed']]) {
  const m = world({ today: iso, rows: [[at(23), '0912345678', 'Có', 'an@x.vn']] }); m.ctx.refresh();
  assert.strictEqual(status(m)['0912345678'], st);
}

// Filtering, phone and email formats, repeats, failures, hard close.
const v = world({ today: at(30), rows: [
  [at(20), '0900000001', 'Có', 'pilot@x.vn'],                                    // before START_DATE
  [at(23), '0900000002', 'Không', 'no@x.vn'],
  [at(23), 900000003, 'Có', 'c@x.vn'],                                           // leading 0 lost
  [at(23), '+84 900 000 004', 'Co\u0301', 'not an email'],                       // decomposed accent
  [at(23), '0900000005', 'Có', 'e@x.vn'], [at(25), '0900000005', 'Có', 'e@x.vn'], // sent twice: one email
  [at(23), '0900000006', 'Có', 'f@x.vn'], [at(24), '0900000006', 'Không'],       // changed their mind
  [at(28), '0900000007', 'Có', 'g@x.vn'],
  [at(23), '0900000008', 'Có', 'bad@x.vn']
] });
v.ctx.setup();
assert.strictEqual(v.mails.length, 0, 'setup sends nothing');
assert.strictEqual(v.triggers.length, 1);
v.ctx.daily();
assert.deepStrictEqual(invited(v).sort(), ['c@x.vn', 'e@x.vn']);
v.ctx.refresh();
assert.deepStrictEqual(status(v), { '0900000003': 'sent', '0900000004': 'BY HAND', '0900000005': 'sent', '0900000007': 'waiting', '0900000008': 'due' });
assert.strictEqual(row(v, '0900000004')[4], 'https://zalo.me/0900000004');
assert.strictEqual(row(v, '0900000007')[7], '2027-01-07');
assert.strictEqual(row(v, '0900000007')[5], '');
assert.match(toMe(v)[0].body, /2 invited by email, 1 failed, 0 left .* 1 without/);
assert.ok(!/0900|x\.vn/.test(toMe(v)[0].body), 'no contact details in the summary');
assert.ok(!JSON.stringify(v.invites()).includes('SECR'), 'completion codes must not be copied');
row(v, '0900000004')[1] = true; v.ctx.refresh();
assert.strictEqual(status(v)['0900000004'], 'sent');

// Wording: the author's text; on the last day it says "today", not "before" a date already reached.
assert.strictEqual(v.mails.find((m) => m.to === 'c@x.vn').body, 'Chào bạn! Bạn đã làm khảo sát AwareNet ngày 23/12 và đồng ý nhận lời mời làm thêm một bài khảo sát ngắn (khoảng 5 phút, thù lao 5.000đ). Link: https://neyugn08.github.io/AwareNet-study/retest.html\nBạn hãy hoàn thành khảo sát trước 02/01 nhé. Khi bắt đầu, bạn cần nhập mã R-XXXX-XXXX đã lưu ở cuối bài lần trước (đừng gửi mã đó cho mình qua email, để câu trả lời của bạn không gắn với số điện thoại). Nếu không muốn tham gia nữa, bạn cứ bỏ qua lời mời này, và mình sẽ không gửi lại lời mời. Cảm ơn bạn!');
const last = world({ today: '2027-01-02T08:00:00+07:00', rows: [[at(23), '0900000002', 'Có', 'b@x.vn']] });
last.ctx.daily(); assert.match(last.mails[0].body, /khảo sát trong hôm nay \(02\/01\) nhé/);
const cfg = fs.readFileSync(path.join(__dirname, '../study/js/config.js'), 'utf8');
assert.strictEqual(src.match(/var PAY = '([^']+)'/)[1], cfg.match(/retestPaymentText: '([^']+)'/)[1], 'same pay in the email and on the site');

// Site problems: nobody is emailed. Fixed next day: they are.
const x = world({ today: at(30), open: false, payUrl: '', rows: [[at(23), '0900000002', 'Có', 'b@x.vn']] });
x.ctx.daily(); assert.deepStrictEqual(invited(x), []);
assert.match(toMe(x)[0].body, /retestPaymentFormUrl is empty[\s\S]*retest is closed/);
// Gmail limit: the rest go out the next day; form without the email question: all by hand.
const many = Array.from({ length: 5 }, (_, i) => [at(23), `090000000${i}`, 'Có', `p${i}@x.vn`]);
const q = world({ today: at(30), quota: 4, rows: many });
q.ctx.daily(); assert.strictEqual(invited(q).length, 3); assert.match(toMe(q)[0].body, /2 left for tomorrow/);
const n = world({ today: at(30), emailCol: false, rows: many }); n.ctx.daily(); assert.strictEqual(invited(n).length, 0);
assert.ok(Object.values(status(n)).every((s) => s === 'BY HAND'));
// sendTest reaches only the author; unset START_DATE stops.
const s = world({ today: at(30), rows: many }); s.ctx.sendTest(); assert.deepStrictEqual(s.mails.map((m) => m.to), ['me']);
assert.throws(() => world({ today: at(30), start: '', rows: [] }).ctx.setup(), /START_DATE/);
console.log(s.mails[0].subject + '\n\n' + s.mails[0].body + '\n\nALL PASS');
