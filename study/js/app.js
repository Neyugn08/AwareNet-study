// AwareNet study site: one static page that runs the whole session (research_proposal.txt section 4):
// consent -> screener -> baseline -> pre-test -> staged browsing (6 pages; badge/card per arm) ->
// post-test -> message questions -> GFM -> final questions -> submit -> debrief + completion code.
// retest.html runs the optional delayed retest (form Z) with the same code (window.STUDY_MODE).
// Only a COMPLETED session is sent (one row), plus a reason-only row for screen-outs. Nothing
// identifying is collected: no name, email, IP (Apps Script never sees it), user agent or URL.
(function () {
  'use strict';
  const C = window.STUDY_CONFIG;
  const T = window.STUDY_CONTENT;
  const CARDS = window.STUDY_CARDS;
  const MODE = window.STUDY_MODE || 'main';
  const params = new URLSearchParams(location.search);
  const DEV = params.get('dev') === '1';
  const PILOT = params.get('pilot') === '1';
  const STORE_KEY = `awarenet-study-v${C.version}-${MODE}${PILOT ? '-pilot' : ''}${DEV ? '-dev' : ''}`;
  const app = document.getElementById('app');

  // ---------- small helpers ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v; // only ever used with text from content.js
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    }
    return el;
  }
  const now = () => Date.now();
  function randomString(n, alphabet) {
    const bytes = new Uint8Array(n);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  }
  const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
  const makeCode = (prefix) => `${prefix}-${randomString(4, CODE_ALPHABET)}-${randomString(4, CODE_ALPHABET)}`;
  // Seeded RNG so a participant's item order survives a reload and an item's options are the same
  // for everyone.
  function seeded(str) {
    let s = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) { s = Math.imul(s ^ str.charCodeAt(i), 3432918353); s = (s << 13) | (s >>> 19); }
    return function () {
      s = Math.imul(s ^ (s >>> 16), 2246822507); s = Math.imul(s ^ (s >>> 13), 3266489909); s ^= s >>> 16;
      return (s >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rand) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }
  function store(obj) { try { localStorage.setItem(STORE_KEY, JSON.stringify(obj)); } catch (e) { /* private mode: no resume */ } }
  function restore() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; } }
  function clearStore() { try { localStorage.removeItem(STORE_KEY); } catch (e) { /* ignore */ } }

  // One session per browser: set when a session is submitted (main or pilot; not in dev). Catches
  // casual retakes only; the real guard is one payment per phone/MoMo number.
  const DONE_KEY = 'awarenet-study-completed';
  const alreadyDone = () => { try { return !DEV && MODE === 'main' && localStorage.getItem(DONE_KEY) === '1'; } catch (e) { return false; } };
  const markDone = () => { try { if (!DEV) localStorage.setItem(DONE_KEY, '1'); } catch (e) { /* ignore */ } };

  // ---------- state ----------
  let S = restore();
  if (!S || S.v !== C.version) {
    S = { v: C.version, mode: MODE, sessionId: randomString(16, 'abcdefghijklmnopqrstuvwxyz0123456789'), pilot: PILOT, dev: DEV, startedAt: now(), step: 'consent', hiddenMs: 0, reloads: 0, d: {} };
  } else {
    S.reloads = (S.reloads || 0) + 1;
  }
  // Shown "closed" earlier: check again on every visit (the study may have opened since).
  if (S.step === 'closed') { S.step = 'consent'; S.gateOk = false; }
  const save = () => store(S);

  // Time the tab was hidden (exclusion rules use total time; this is reported alongside).
  let hiddenSince = document.visibilityState === 'hidden' ? now() : null;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenSince = now();
    else if (hiddenSince) { S.hiddenMs += now() - hiddenSince; hiddenSince = null; save(); }
  });
  window.addEventListener('beforeunload', (e) => {
    if (!['consent', 'intro', 'done', 'screened_out', 'closed'].includes(S.step)) { e.preventDefault(); e.returnValue = ''; }
  });

  // ---------- page scaffolding ----------
  const MAIN_STEPS = ['consent', 'screener', 'baseline', 'pre_intro', 'pre', 'browse_intro', 'browse', 'post_intro', 'post', 'msg', 'msg_ratings', 'gfm', 'pilot_z', 'final', 'submit', 'done'];
  function go(step) { S.step = step; save(); render(); window.scrollTo(0, 0); }
  function screen(title, ...kids) {
    document.body.classList.remove('browsing');
    app.replaceChildren();
    if (!C.endpoint && !DEV) app.appendChild(h('p', { class: 'err' }, 'Chưa cấu hình endpoint (config.js): dữ liệu sẽ không được gửi đi.'));
    if (DEV) app.appendChild(h('p', { class: 'muted' }, `DEV · arm ${S.arm || '?'} · order ${S.order || '?'} · step ${S.step}`));
    const steps = MODE === 'main' ? MAIN_STEPS : ['intro', 'quiz', 'submit', 'done'];
    const frac = Math.max(0, steps.indexOf(S.step)) / (steps.length - 1);
    app.appendChild(h('div', { class: 'progress' }, h('div', { style: `width:${Math.round(frac * 100)}%` })));
    app.appendChild(h('div', { class: 'box' }, title ? h('h1', {}, title) : null, ...kids));
  }
  function nextButton(label, onClick, enabled = true) {
    const b = h('button', { class: 'btn', type: 'button', onclick: onClick }, label);
    b.disabled = !enabled;
    return b;
  }

  // Radio group: options [{value, label}] -> element; onChange(value). Keeps its own selection
  // highlight so the screen never re-renders under the participant.
  function radios(name, options, current, onChange, html) {
    const wrap = h('div', { role: 'radiogroup' });
    for (const o of options) {
      const input = h('input', { type: 'radio', name, value: String(o.value) });
      input.checked = current === o.value;
      const lab = h('label', { class: `opt${current === o.value ? ' sel' : ''}` }, input, html ? h('span', { html: o.label }) : h('span', {}, o.label));
      input.addEventListener('change', () => {
        wrap.querySelectorAll('.opt').forEach((x) => x.classList.remove('sel'));
        lab.classList.add('sel');
        onChange(o.value);
      });
      wrap.appendChild(lab);
    }
    return wrap;
  }
  function scale(name, n, current, onChange, lowLabel, highLabel) {
    const row = h('div', { class: 'scale', style: `--n:${n}` });
    for (let i = 1; i <= n; i++) {
      const input = h('input', { type: 'radio', name, value: String(i) });
      input.checked = current === i;
      const lab = h('label', { class: current === i ? 'sel' : '' }, input, String(i));
      input.addEventListener('change', () => {
        row.querySelectorAll('label').forEach((x) => x.classList.remove('sel'));
        lab.classList.add('sel');
        onChange(i);
      });
      row.appendChild(lab);
    }
    return h('div', {}, row, h('div', { class: 'scale-ends' }, h('span', {}, `1 = ${lowLabel}`), h('span', {}, `${n} = ${highLabel}`)));
  }
  const question = (label, control, html) => h('div', { class: 'q' }, html ? h('div', { class: 'label', html: label }) : h('div', { class: 'label' }, label), control);

  // ---------- network ----------
  async function postJSON(payload) {
    if (DEV || !C.endpoint) { console.log('[study] would send', payload); return { ok: true, dev: true }; }
    const res = await fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) });
    const body = await res.json();
    if (!body.ok) throw new Error(body.error || 'rejected');
    return body;
  }
  async function allocate() {
    if (DEV) {
      const arm = ['N', 'P', 'C'].includes(params.get('arm')) ? params.get('arm') : ['N', 'P', 'C'][Math.floor(Math.random() * 3)];
      const order = ['XY', 'YX'].includes(params.get('order')) ? params.get('order') : Math.random() < 0.5 ? 'XY' : 'YX';
      return { arm, order, slot: null, source: 'dev' };
    }
    try {
      if (!C.endpoint) throw new Error('no endpoint');
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 10000);
      const res = await fetch(`${C.endpoint}?action=assign&pilot=${S.pilot ? 1 : 0}&session=${S.sessionId}`, { signal: ctl.signal });
      clearTimeout(timer);
      const body = await res.json();
      // Refused on purpose (pilot full / study not open): stop here, no local fallback.
      if (body.ok === false && (body.error === 'full' || body.error === 'closed')) return { closed: body.error };
      if (!body.ok || !['N', 'P', 'C'].includes(body.arm) || !['XY', 'YX'].includes(body.order)) throw new Error('bad allocation');
      return { arm: body.arm, order: body.order, slot: body.slot, source: 'server' };
    } catch (e) {
      // Server unreachable: simple randomisation, flagged so the analysis can report it.
      const r = new Uint8Array(1);
      crypto.getRandomValues(r);
      return { arm: ['N', 'P', 'C'][r[0] % 3], order: r[0] % 2 ? 'XY' : 'YX', slot: null, source: 'local' };
    }
  }

  // ---------- screens ----------
  const R = {};

  R.consent = () => {
    if (alreadyDone()) {
      screen('Bạn đã tham gia khảo sát này',
        h('p', {}, 'Trình duyệt này đã hoàn thành khảo sát trước đó. Mỗi người chỉ tham gia một lần. Cảm ơn bạn!'),
        C.contact ? h('p', { class: 'muted' }, `Nếu đây là nhầm lẫn, vui lòng liên hệ: ${C.contact}`) : null);
      return;
    }
    let agreed = false;
    const btn = nextButton('Bắt đầu', () => go('screener'), false);
    const cb = h('input', { type: 'checkbox', onchange: (e) => { agreed = e.target.checked; btn.disabled = !agreed; } });
    screen('Thông tin về nghiên cứu',
      h('p', {}, h('strong', {}, 'Để nhìn rõ chữ trong ảnh nhất, bạn nên làm khảo sát trên máy tính (laptop). Làm trên điện thoại vẫn ổn nhưng chữ có thể sẽ khó nhìn hơn.')),
      h('p', {}, 'Bạn được mời tham gia một nghiên cứu về cách người trẻ nhìn nhận nội dung quảng cáo và trò chơi trên mạng.'),
      h('h2', {}, 'Bạn sẽ làm gì?'),
      h('ul', {},
        h('li', {}, 'Trả lời một số câu hỏi ngắn về bản thân.'),
        h('li', {}, 'Xem ảnh chụp một số trang web và trả lời câu hỏi về chúng.'),
        h('li', {}, 'Xem 6 trang web mô phỏng, rồi trả lời thêm một số câu hỏi.'),
        h('li', {}, 'Toàn bộ mất khoảng 15 phút. Vui lòng thực hiện khảo sát một mình, làm liền một lượt và chỉ tham gia một lần.')),
      h('p', {}, 'Một số trang và ảnh mô phỏng trang cờ bạc hoặc trò chơi kiểu casino. Tất cả đều là trang giả lập: tên, thương hiệu và địa chỉ web đều là hư cấu, không có đường dẫn nào ra ngoài và bạn không cần nạp tiền hay đăng nhập ở đâu cả.'),
      h('h2', {}, 'Thù lao'),
      h('p', {}, `Bạn sẽ nhận được ${C.paymentText} sau khi hoàn thành nếu bài làm đạt yêu cầu về chất lượng (ví dụ: trả lời nghiêm túc, không làm quá nhanh). Cuối bài bạn sẽ nhận được một mã hoàn thành để điền vào một biểu mẫu nhận thù lao riêng.`),
      h('h2', {}, 'Dữ liệu của bạn'),
      h('ul', {},
        h('li', {}, 'Bài làm không hỏi tên, email hay số điện thoại. Nhà nghiên cứu không ghi lại địa chỉ IP hay thông tin nhận dạng thiết bị của bạn. (Các dịch vụ lưu trữ trang web và dữ liệu là GitHub và Google có thể tự ghi nhận địa chỉ IP theo chính sách riêng của họ.)'),
        h('li', {}, 'Chỉ khi bạn hoàn thành bài, câu trả lời mới được gửi đi và lưu trên Google Sheets của nhà nghiên cứu. Nếu bạn dừng giữa chừng thì sẽ không có thông tin gì được gửi. Riêng trường hợp bạn không thuộc nhóm người tham gia mà nghiên cứu đang tìm, chỉ lý do và các lựa chọn của bạn ở câu hỏi về các hoạt động (không kèm thông tin cá nhân) được ghi lại để thống kê.'),
        h('li', {}, `Sau khi hoàn thành khảo sát, bạn sẽ nhận được một mã hoàn thành ngẫu nhiên dùng để nhận thù lao. Sau ngày ${C.withdrawBy}, mã này bị xóa khỏi dữ liệu; từ đó câu trả lời của bạn hoàn toàn ẩn danh và không thể truy ngược đến bạn.`),
        h('li', {}, 'Kết quả sẽ được dùng cho một bài báo khoa học. Dữ liệu ẩn danh (độ tuổi được gộp theo nhóm, không có câu trả lời dạng văn bản) sẽ được công bố công khai trên OSF (osf.io) để người khác kiểm chứng kết quả.'),
        h('li', {}, 'Số điện thoại (MoMo/ZaloPay, hoặc số tài khoản ngân hàng nếu cần) để nhận thù lao được thu ở một biểu mẫu riêng, chỉ dùng để trả tiền, không bao giờ được ghép với câu trả lời của bạn, và được xóa trong vòng 30 ngày sau lần thanh toán cuối cùng.'),
        C.retestEnabled ? h('li', {}, 'Nếu bạn đồng ý nhận lời mời làm thêm một bài ngắn, biểu mẫu đó sẽ hỏi thêm email của bạn. Email chỉ dùng để gửi lời mời một lần, không được ghép với câu trả lời của bạn, và được xóa cùng lúc với số điện thoại.') : null),
      h('h2', {}, 'Quyền của bạn'),
      h('ul', {},
        h('li', {}, 'Việc tham gia là hoàn toàn tự nguyện. Trước khi hoàn thành, bạn có thể dừng làm khảo sát bất cứ lúc nào mà không cần nêu lý do bằng cách đóng trang này, và sẽ không có gì được gửi đi.'),
        h('li', {}, `Sau khi đã hoàn thành khảo sát, nếu bạn muốn rút lại câu trả lời của mình thì hãy gửi mail kèm mã hoàn thành cho nhà nghiên cứu trước ngày ${C.withdrawBy}, và thông tin tương ứng sẽ bị xóa. Sau ngày này, mã hoàn thành của bạn sẽ không còn được lưu nữa, nên sẽ không thể tìm ra câu trả lời của bạn để xóa.`),
        C.retestEnabled ? h('li', {}, 'Cuối bài, bạn có thể chọn nhận lời mời làm thêm một bài ngắn sau 7–10 ngày. Việc này không bắt buộc, và bạn có thể bỏ qua lời mời bất cứ lúc nào.') : null),
      C.contact ? h('p', {}, `Liên hệ nếu có câu hỏi: ${C.contact}`) : null,
      h('label', { class: 'check' }, cb, h('span', {}, 'Tôi xác nhận đã đọc và hiểu những thông tin ở trên, đồng thời đáp ứng điều kiện về độ tuổi (từ 18 tuổi trở lên) và tự nguyện đồng ý tham gia.')),
      h('div', { class: 'actions' }, btn));
  };

  R.screener = () => {
    const a = { age: null, acts: new Set() };
    const err = h('p', { class: 'err' });
    const ageSel = h('select', { onchange: (e) => { a.age = e.target.value; } },
      h('option', { value: '' }, 'Chọn tuổi'),
      h('option', { value: 'under16' }, 'Dưới 16'),
      ...Array.from({ length: 15 }, (_, i) => h('option', { value: String(16 + i) }, String(16 + i))),
      h('option', { value: 'over30' }, 'Trên 30'));
    const actBoxes = T.activities.map((act) => {
      const cb = h('input', { type: 'checkbox', value: act.id });
      cb.addEventListener('change', () => {
        if (cb.checked) a.acts.add(act.id); else a.acts.delete(act.id);
        if (act.exclusive && cb.checked) actBoxes.forEach((x) => { if (x.cb !== cb) { x.cb.checked = false; a.acts.delete(x.id); } });
        if (!act.exclusive && cb.checked) actBoxes.forEach((x) => { if (x.exclusive) { x.cb.checked = false; a.acts.delete(x.id); } });
      });
      return { id: act.id, exclusive: !!act.exclusive, cb, el: h('label', { class: 'opt' }, cb, h('span', {}, act.label)) };
    });
    screen('Một vài câu hỏi về bạn',
      question('Bạn bao nhiêu tuổi?', ageSel),
      question('Bạn đã từng làm những việc nào sau đây? (chọn tất cả các mục phù hợp)', h('div', {}, actBoxes.map((x) => x.el))),
      err,
      h('div', { class: 'actions' }, nextButton('Tiếp tục', () => {
        if (!a.age) { err.textContent = 'Vui lòng chọn tuổi của bạn.'; return; }
        if (!a.acts.size) { err.textContent = 'Vui lòng chọn ít nhất một mục (hoặc "Chưa từng làm việc nào kể trên").'; return; }
        const ageNum = Number(a.age);
        const acts = [...a.acts];
        let reason = null;
        if (a.age === 'under16' || ageNum < 18) reason = 'under18';
        else if (a.age === 'over30' || ageNum > C.maxAge || ageNum < C.minAge) reason = 'age';
        else if (acts.some((id) => (T.activities.find((x) => x.id === id) || {}).excludes)) reason = 'gambled';
        S.d.screener = { age: a.age === 'over30' ? 31 : ageNum, activities: acts, lottery: acts.includes('lottery'), gameTopup: acts.includes('game_topup') };
        if (reason) {
          S.d.screenoutReason = reason;
          // Since 13/12: the excluding activities ticked are sent with 'gambled' (to describe who is
          // screened out, e.g. family card games only). Nothing beyond the reason for age screen-outs.
          const gambledActs = reason === 'gambled' ? acts.filter((id) => (T.activities.find((x) => x.id === id) || {}).excludes) : undefined;
          postJSON({ type: 'screenout', v: C.version, sessionId: S.sessionId, pilot: S.pilot, reason, activities: gambledActs, at: new Date().toISOString() }).catch(() => {});
          go('screened_out');
        } else go('baseline');
      })));
  };

  R.screened_out = () => screen('Cảm ơn bạn đã quan tâm',
    S.d.screenoutReason === 'under18'
      ? h('p', {}, 'Nghiên cứu này chỉ dành cho người từ 18 tuổi trở lên. Cảm ơn bạn đã dành thời gian!')
      : h('p', {}, 'Rất tiếc, bạn không thuộc nhóm người tham gia mà nghiên cứu này đang tìm. Cảm ơn bạn đã dành thời gian!'),
    h('p', { class: 'muted' }, 'Bạn có thể đóng trang này.'));

  R.baseline = () => {
    const b = { gender: null, field: null, socialCasino: null, adExposure: null, ac1: null };
    const err = h('p', { class: 'err' });
    const freqOpts = T.freq.map((label, i) => ({ value: i, label }));
    screen('Thông tin chung',
      question('Giới tính của bạn (không bắt buộc)', radios('gender', T.genders.map((g) => ({ value: g, label: g })), null, (v) => { b.gender = v; })),
      question('Bạn đang học hoặc đã học ngành gì?', radios('field', T.fields.map((f) => ({ value: f, label: f })), null, (v) => { b.field = v; })),
      question('Bạn có thường chơi game casino xã hội không? (game bài hoặc game quay hũ/slot online dùng xu ảo, không đổi ra tiền thật được)', radios('sc', freqOpts, null, (v) => { b.socialCasino = v; })),
      question('Bạn có thường thấy quảng cáo cờ bạc, cá cược trên mạng không?', radios('ads', freqOpts, null, (v) => { b.adExposure = v; })),
      question('Câu này dùng để kiểm tra sự chú ý. Hãy chọn "Vài lần một tháng".', radios('ac1', freqOpts, null, (v) => { b.ac1 = v; })),
      err,
      h('div', { class: 'actions' }, nextButton('Tiếp tục', async (e) => {
        if (b.field == null || b.socialCasino == null || b.adExposure == null || b.ac1 == null) { err.textContent = 'Vui lòng trả lời các câu hỏi (trừ câu giới tính).'; return; }
        b.ac1Pass = b.ac1 === 2;
        S.d.baseline = b;
        e.target.disabled = true;
        e.target.textContent = 'Đang chuẩn bị…';
        const alloc = await allocate();
        if (alloc.closed) { S.closedReason = alloc.closed; go('closed'); return; }
        S.arm = alloc.arm;
        S.order = alloc.order;
        S.d.alloc = alloc;
        go('pre_intro');
      })));
  };

  // ---------- quiz ----------
  const formOf = (which) => (which === 'pre' ? S.order[0] : which === 'post' ? S.order[1] : 'Z');
  function trickOptions(itemId, trick) {
    const keys = Object.keys(T.trickLabels);
    const rand = seeded(`opts-${itemId}`);
    const others = shuffle(keys.filter((k) => k !== trick), rand);
    const chosen = trick === 'none' ? others.slice(0, 4) : [trick, ...others.slice(0, 3)];
    return shuffle(chosen, rand).map((k) => ({ value: k, label: T.trickLabels[k] })).concat([{ value: 'unsure', label: T.unsureLabel }]);
  }
  function quizIntro(which, onStart) {
    const n = (T.forms[formOf(which)] || []).length;
    const body = which === 'pre'
      ? [h('p', {}, `Bạn sẽ xem ảnh chụp ${n} trang web, ứng dụng hoặc quảng cáo. Với mỗi ảnh, hãy cho biết trang đó có đang dùng chiêu trò để khiến người xem chơi hoặc chi tiêu nhiều hơn không.`),
         h('p', {}, T.quizDefinition, ' ', h('strong', {}, T.quizDefinitionBold)),
         h('p', {}, 'Không có câu hỏi mẹo. Một số trang có dùng chiêu trò, một số thì không. Hãy trả lời theo đánh giá của chính bạn.'),
         h('p', { class: 'muted' }, 'Kéo 2 ngón tay hoặc bấm vào ảnh để phóng to.')]
      : which === 'post'
      ? [h('p', {}, `Tiếp theo là ${n} ảnh mới, cùng cách trả lời như phần đầu. Lần này bạn sẽ được hỏi thêm nội dung trên mỗi trang hấp dẫn bạn đến mức nào.`), h('p', {}, T.quizDefinition, ' ', h('strong', {}, T.quizDefinitionBold))]
      : [h('p', {}, `Phần thêm: ${n} ảnh nữa, cùng cách trả lời.`), h('p', {}, T.quizDefinition, ' ', h('strong', {}, T.quizDefinitionBold))];
    screen(which === 'pre' ? 'Phần 1: Đánh giá trang web' : which === 'post' ? 'Phần 3: Đánh giá thêm trang web' : 'Phần thêm', ...body,
      h('div', { class: 'actions' }, nextButton('Bắt đầu', onStart || (() => go(which)))));
  }
  function quiz(which, onDone) {
    const form = formOf(which);
    const key = `quiz_${which}`;
    if (!S.d[key]) {
      const order = shuffle(T.forms[form].map((x) => x[0]), seeded(`${S.sessionId}-${form}`));
      S.d[key] = { form, order, items: [] };
      save();
    }
    const Q = S.d[key];
    const idx = Q.items.length;
    if (idx >= Q.order.length) { onDone(); return; }
    const id = Q.order[idx];
    const [, slug, trick] = T.forms[form].find((x) => x[0] === id);
    const askTrick = which !== 'pre' || C.trickQuestionInPretest;
    const askAppeal = which === 'post' || (which === 'retest' && C.appealInRetest);
    const ans = { id, pos: idx + 1, yes: null, trick: null, appeal: null, zooms: 0 };
    const shownAt = performance.now();
    const btn = nextButton('Tiếp tục', () => {
      ans.rtMs = Math.round(performance.now() - shownAt);
      Q.items.push(ans);
      save();
      quiz(which, onDone);
      window.scrollTo(0, 0);
    }, false);
    const check = () => { btn.disabled = !(ans.yes !== null && (!ans.yes || !askTrick || ans.trick) && (!askAppeal || ans.appeal)); };
    const trickBlock = askTrick ? question(T.quizTrickQ, radios(`t${idx}`, trickOptions(id, trick), null, (v) => { ans.trick = v; check(); })) : null;
    if (trickBlock) trickBlock.style.display = 'none';
    const img = h('img', { class: 'item-img', src: `quiz/img/${id}_${slug}.png`, alt: `Ảnh ${idx + 1}` });
    img.addEventListener('click', () => { ans.zooms++; openZoom(img.src); });
    screen(null,
      h('p', { class: 'muted' }, `Ảnh ${idx + 1}/${Q.order.length}`),
      img,
      h('p', { class: 'zoom-hint' }, 'Kéo 2 ngón tay hoặc bấm vào ảnh để phóng to.'),
      question(T.quizQ, radios(`y${idx}`, [{ value: true, label: 'Có' }, { value: false, label: 'Không' }], null, (v) => {
        ans.yes = v;
        if (!v) ans.trick = null;
        if (trickBlock) trickBlock.style.display = v ? '' : 'none';
        if (trickBlock && !v) trickBlock.querySelectorAll('input').forEach((x) => { x.checked = false; x.closest('.opt').classList.remove('sel'); });
        check();
      })),
      trickBlock,
      askAppeal ? question(T.quizAppealQ, scale(`a${idx}`, 7, null, (v) => { ans.appeal = v; check(); }, T.appealLow, T.appealHigh)) : null,
      h('div', { class: 'actions' }, btn));
    // Preload the next image.
    if (idx + 1 < Q.order.length) {
      const nextId = Q.order[idx + 1];
      const nextSlug = T.forms[form].find((x) => x[0] === nextId)[1];
      new Image().src = `quiz/img/${nextId}_${nextSlug}.png`;
    }
  }
  function openZoom(src) {
    const close = h('button', { class: 'btn close', type: 'button' }, 'Đóng ✕');
    const layer = h('div', { class: 'zoom', role: 'dialog', 'aria-label': 'Ảnh phóng to' }, close, h('img', { src, alt: '' }));
    close.addEventListener('click', () => layer.remove());
    layer.addEventListener('click', (e) => { if (e.target === layer) layer.remove(); });
    document.body.appendChild(layer);
  }

  R.pre_intro = () => quizIntro('pre');
  R.pre = () => quiz('pre', () => go('browse_intro'));
  R.post_intro = () => quizIntro('post');
  R.post = () => quiz('post', () => go('msg'));
  R.pilot_z = () => {
    if (!S.pilot) { go('final'); return; }
    if (!S.d.quiz_pilotz) { quizIntro('pilotz', () => { quiz('pilotz', () => go('final')); window.scrollTo(0, 0); }); return; }
    quiz('pilotz', () => go('final'));
  };

  // ---------- staged browsing ----------
  R.browse_intro = () => screen('Phần 2: Xem trang web',
    h('p', {}, `Bây giờ bạn sẽ xem ${T.pages.length} trang web mô phỏng, lần lượt từng trang. Hãy xem như khi bạn lướt web bình thường: cuộn xuống, đọc những gì bạn thấy đáng chú ý.`),
    h('p', {}, 'Nút "Tiếp tục" sẽ mở sau một khoảng thời gian ngắn. Sau mỗi trang có một câu hỏi ngắn về nội dung của trang đó.'),
    h('div', { class: 'actions' }, nextButton('Bắt đầu', () => go('browse'))));

  R.browse = () => {
    S.d.browse = S.d.browse || [];
    const i = S.d.browse.length;
    if (i >= T.pages.length) { go('post_intro'); return; }
    const page = T.pages[i];
    if (S.d.browseQ === i) { browseQuestion(page, i); return; }
    const rec = { page: page.id, durMs: 0, maxScroll: 0, msg: null };
    const minMs = (DEV ? C.devPageSeconds : C.minPageSeconds) * 1000;
    let visibleMs = 0;
    let last = performance.now();
    const showBadge = page.flagged && (S.arm === 'P' || S.arm === 'C');
    const m = showBadge ? { arm: S.arm, badgeClosed: false, panelOpen: S.arm === 'C', moreOpen: false, panelOpenMs: 0, hoverMs: 0, taps: 0, moreOpens: 0, panelCloses: 0, panelReopens: 0 } : null;
    let hoverStart = null;

    document.body.classList.add('browsing');
    app.replaceChildren();
    const iframe = h('iframe', { src: page.file, title: 'Trang web mô phỏng' });
    const view = h('div', { class: 'sim-view' }, iframe);
    const timerText = h('span', { class: 'muted' });
    const btn = nextButton('Tiếp tục ›', () => finish(), false);
    app.appendChild(h('div', { class: 'sim' },
      h('div', { class: 'sim-bar' }, h('span', { class: 'nav' }, '← → ↻'), h('div', { class: 'url' }, page.url)),
      view,
      h('div', { class: 'sim-foot' }, h('span', {}, `Trang ${i + 1}/${T.pages.length}`), timerText, btn)));

    iframe.addEventListener('load', () => {
      try {
        const w = iframe.contentWindow;
        const onScroll = () => {
          const d = w.document.documentElement;
          const frac = Math.min(1, (w.scrollY + w.innerHeight) / Math.max(1, d.scrollHeight));
          rec.maxScroll = Math.max(rec.maxScroll, Math.round(frac * 100) / 100);
        };
        w.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
      } catch (e) { /* cross-origin in some local setups: scroll depth not recorded */ }
    });

    // --- the AwareNet badge stack (P and C: badge + the same "how might this page be manipulating
    // you?" strip, so C - P differs only by the explanation; C: strip opens the panel with one card) ---
    let stack = null;
    function renderStack() {
      if (stack) stack.remove();
      stack = null;
      if (!m || m.badgeClosed) return;
      const kids = [];
      const badge = h('div', { class: 'an-badge' }, h('span', { class: 'an-text' }, T.badgeText));
      if (m.arm === 'C') {
        const why = h('button', { type: 'button', class: `an-why${m.panelOpen ? ' open' : ''}`, 'aria-expanded': m.panelOpen ? 'true' : 'false' },
          h('span', { class: 'mark', 'aria-hidden': 'true' }, '?'), h('span', { class: 'lbl' }, T.badgeWhy), h('span', { class: 'chev', 'aria-hidden': 'true' }, m.panelOpen ? '⌄' : '›'));
        why.addEventListener('click', () => {
          tick();
          if (m.panelOpen) m.panelCloses++; else m.panelReopens++;
          m.panelOpen = !m.panelOpen;
          renderStack();
        });
        badge.appendChild(why);
      } else {
        // P: same words and look, but plain text (nothing to open), decided 23/12.
        badge.appendChild(h('div', { class: 'an-why static' }, h('span', { class: 'mark', 'aria-hidden': 'true' }, '?'), h('span', { class: 'lbl' }, T.badgeWhy)));
      }
      const x = h('button', { type: 'button', class: 'an-x', 'aria-label': 'Dismiss' }, '×');
      x.addEventListener('click', () => { tick(); m.badgeClosed = true; endHover(); renderStack(); });
      badge.appendChild(x);
      kids.push(badge);
      if (m.arm === 'C' && m.panelOpen) {
        const card = CARDS[page.card];
        const moreBtn = h('button', { type: 'button', class: 'an-more-btn', 'aria-expanded': m.moreOpen ? 'true' : 'false' }, `${m.moreOpen ? 'Thu gọn' : 'Xem thêm'} ${m.moreOpen ? '⌃' : '›'}`);
        moreBtn.addEventListener('click', () => { if (!m.moreOpen) m.moreOpens++; m.moreOpen = !m.moreOpen; renderStack(); });
        const close = h('button', { type: 'button', class: 'an-close' }, 'Đóng');
        close.addEventListener('click', () => { tick(); m.panelOpen = false; m.panelCloses++; renderStack(); });
        kids.push(h('div', { class: 'an-panel', role: 'region', 'aria-label': T.panelHeading },
          h('div', { class: 'head' }, T.panelHeading),
          h('div', { class: 'an-card', 'data-card-id': card.id },
            h('div', { class: 'series' }, card.series),
            h('div', { class: 'title' }, `${card.icon} ${card.title}`),
            h('div', {}, card.text),
            h('div', { class: 'eff' }, h('span', { 'aria-hidden': 'true' }, '→'), h('span', {}, card.efficacy)),
            h('div', { class: 'more-row' }, moreBtn),
            m.moreOpen ? h('div', { class: 'more' }, card.more) : null,
            m.moreOpen ? h('div', { class: 'src' }, `Nguồn: ${card.source}`) : null),
          h('div', { class: 'btns' }, close)));
      }
      stack = h('div', { class: 'an-stack' }, kids);
      stack.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hoverStart = performance.now(); });
      stack.addEventListener('pointerleave', endHover);
      stack.addEventListener('pointerdown', () => { m.taps++; });
      view.appendChild(stack);
    }
    function endHover() { if (hoverStart != null) { m.hoverMs += performance.now() - hoverStart; hoverStart = null; } }
    renderStack();

    // Visible time only: the timer pauses while the tab is hidden.
    function tick() {
      const t = performance.now();
      if (document.visibilityState === 'visible') {
        visibleMs += t - last;
        if (m && m.panelOpen && !m.badgeClosed) m.panelOpenMs += t - last;
      }
      last = t;
    }
    const interval = setInterval(() => {
      tick();
      const left = Math.ceil((minMs - visibleMs) / 1000);
      if (left > 0) { timerText.textContent = `Có thể tiếp tục sau ${left} giây`; btn.disabled = true; }
      else { timerText.textContent = ''; btn.disabled = false; }
    }, 250);

    function finish() {
      tick();
      clearInterval(interval);
      if (m) { endHover(); m.panelOpenMs = Math.round(m.panelOpenMs); m.hoverMs = Math.round(m.hoverMs); }
      rec.durMs = Math.round(visibleMs);
      rec.msg = m;
      S.d.browsePending = rec;
      S.d.browseQ = i;
      save();
      browseQuestion(page, i);
    }
  };
  function browseQuestion(page, i) {
    let choice = null;
    // Shuffled per participant and page (same order after a reload); choice = index in page.q.options.
    const optOrder = shuffle(page.q.options.map((_, k) => k), seeded(`${S.sessionId}-pq-${page.id}`));
    const shownAt = performance.now();
    const btn = nextButton('Tiếp tục', () => {
      const rec = S.d.browsePending || { page: page.id, reloaded: true };
      rec.q = { choice, correct: choice === page.q.answer, order: optOrder, rtMs: Math.round(performance.now() - shownAt) };
      S.d.browse.push(rec);
      delete S.d.browsePending;
      delete S.d.browseQ;
      save();
      if (S.d.browse.length >= T.pages.length) go('post_intro'); else R.browse();
    }, false);
    screen(null,
      h('p', { class: 'muted' }, `Câu hỏi về trang ${i + 1}/${T.pages.length}`),
      question(page.q.text, radios('pq', optOrder.map((k) => ({ value: k, label: page.q.options[k] })), null, (v) => { choice = v; btn.disabled = false; })),
      h('div', { class: 'actions' }, btn));
  }

  // ---------- message questions (all arms: probe + attention check; P/C: ratings) ----------
  // Screen 1 (all arms): the probe, with no hint about where the message was (a hint would cue the
  // answer and mislead arm N). Screen 2 (P and C only): the ratings, with the hint.
  R.msg = () => {
    const a = { seen: null, probe: null, ac2: null };
    let content = null;
    const err = h('p', { class: 'err' });
    const rand = seeded(`${S.sessionId}-probe`);
    const probeOpts = shuffle(T.probe.o.filter((o) => !o.fixed), rand).concat(T.probe.o.filter((o) => o.fixed));
    const step2 = h('div', { hidden: true }, question(T.probe.q, radios('probe', probeOpts.map((o) => ({ value: o.id, label: o.label })), null, (v) => { content = v; })));
    screen('Một vài câu hỏi về các trang vừa xem',
      question(T.probeSeen.q, radios('seen', T.probeSeen.o.map((o) => ({ value: o.id, label: o.label })), null, (v) => { a.seen = v; step2.hidden = v !== 'yes'; })),
      step2,
      question('Câu này dùng để kiểm tra sự chú ý. Hãy chọn số 2.', scale('ac2', 5, null, (v) => { a.ac2 = v; }, 'Thấp nhất', 'Cao nhất')),
      err,
      h('div', { class: 'actions' }, nextButton('Tiếp tục', () => {
        a.probe = a.seen === 'yes' ? content : a.seen === 'no' ? 'none_seen' : a.seen ? 'dont_remember' : null;
        if (!a.probe || !a.ac2) { err.textContent = 'Vui lòng trả lời tất cả các câu hỏi.'; return; }
        a.ac2Pass = a.ac2 === 2;
        S.d.msg = a;
        go(S.arm === 'P' || S.arm === 'C' ? 'msg_ratings' : 'gfm');
      })));
  };
  R.msg_ratings = () => {
    if (S.arm !== 'P' && S.arm !== 'C') { go('gfm'); return; }
    const ratings = {};
    const order = shuffle(T.ratings, seeded(`${S.sessionId}-ratings`));
    const err = h('p', { class: 'err' });
    screen('Về thông điệp cảnh báo',
      h('p', {}, h('b', {}, T.ratingsHint)),
      h('p', {}, T.ratingsIntro),
      order.map((r) => question(r.label, scale(r.id, 5, null, (v) => { ratings[r.id] = v; }, T.agree5[0], T.agree5[4]))),
      err,
      h('div', { class: 'actions' }, nextButton('Tiếp tục', () => {
        if (T.ratings.some((r) => !ratings[r.id])) { err.textContent = 'Vui lòng trả lời tất cả các câu hỏi.'; return; }
        S.d.msg.ratings = ratings;
        S.d.msg.ratingsOrder = order.map((r) => r.id);
        go('gfm');
      })));
  };

  // ---------- GFM (after the message questions, so it teaches nothing before the post-test) ----------
  R.gfm = () => {
    const ans = {};
    const shownAt = performance.now();
    const err = h('p', { class: 'err' });
    screen('Phần 4: Câu hỏi trắc nghiệm',
      h('p', {}, T.gfmIntro),
      T.gfm.map((it) => question(`${it.n}. ${it.q}`, radios(`g${it.n}`, it.o.map((label, k) => ({ value: 'abcd'[k], label })), null, (v) => { ans[it.n] = v; }), it.html)),
      err,
      h('div', { class: 'actions' }, nextButton('Tiếp tục', () => {
        if (T.gfm.some((it) => !ans[it.n])) { err.textContent = 'Vui lòng trả lời tất cả 10 câu.'; return; }
        S.d.gfm = { answers: ans, rtMs: Math.round(performance.now() - shownAt) };
        go('pilot_z');
      })));
  };

  R.final = () => {
    const a = { honest: null, retest: null, feedback: '' };
    const err = h('p', { class: 'err' });
    screen('Câu hỏi cuối',
      question('Bạn có trả lời nghiêm túc và cẩn thận trong suốt bài không? Câu trả lời này không ảnh hưởng đến việc bạn nhận thù lao.', radios('honest', [{ value: true, label: 'Có, tôi đã trả lời nghiêm túc' }, { value: false, label: 'Không, tôi trả lời cho xong' }], null, (v) => { a.honest = v; })),
      C.retestEnabled ? question(`Sau 7–10 ngày, bạn có muốn làm thêm một bài ngắn (khoảng 5 phút, thù lao ${C.retestPaymentText}) không? Nếu chọn Có, bạn điền thêm email ở biểu mẫu nhận thù lao để nhận lời mời.`,
        radios('retest', [{ value: true, label: 'Có' }, { value: false, label: 'Không' }], null, (v) => { a.retest = v; })) : null,
      S.pilot ? question('(Feedback) Có chỗ nào khó hiểu, lỗi hiển thị hoặc quá dài không? Hãy ghi lại bất cứ điều gì bạn nhận thấy.', h('textarea', { oninput: (e) => { a.feedback = e.target.value.slice(0, 2000); } })) : null,
      err,
      h('div', { class: 'actions' }, nextButton('Hoàn thành', () => {
        if (a.honest === null || (C.retestEnabled && a.retest === null)) { err.textContent = 'Vui lòng trả lời các câu hỏi.'; return; }
        S.d.final = a;
        S.completionCode = S.completionCode || makeCode('AN');
        if (C.retestEnabled && a.retest) S.retestCode = S.retestCode || makeCode('R');
        S.finishedAt = now();
        go('submit');
      })));
  };

  function sessionPayload() {
    const vp = { w: window.innerWidth, h: window.innerHeight, touch: 'ontouchstart' in window || navigator.maxTouchPoints > 0 };
    return {
      type: 'session', v: C.version, sessionId: S.sessionId, pilot: !!S.pilot, arm: S.arm, order: S.order,
      completionCode: S.completionCode, retestCode: S.retestCode || null,
      startedAt: new Date(S.startedAt).toISOString(), finishedAt: new Date(S.finishedAt).toISOString(),
      totalMs: S.finishedAt - S.startedAt, hiddenMs: S.hiddenMs, reloads: S.reloads, viewport: vp,
      minPageSeconds: C.minPageSeconds, data: S.d
    };
  }
  R.submit = () => {
    const status = h('p', {}, 'Đang gửi câu trả lời của bạn…');
    const retry = h('div', { class: 'actions' });
    screen('Đang gửi', status, retry);
    S.submitTries = (S.submitTries || 0) + 1;
    save();
    postJSON(sessionPayload())
      .then(() => { S.submitted = true; markDone(); go('done'); })
      .catch(() => {
        status.textContent = 'Chưa gửi được câu trả lời (có thể do mạng). Vui lòng kiểm tra kết nối rồi bấm "Gửi lại".';
        retry.append(nextButton('Gửi lại', () => R.submit()));
        if (S.submitTries >= 3) {
          retry.append(nextButton('Bỏ qua', () => { S.submitted = false; go('done'); }));
          status.textContent += ' Nếu vẫn không được, bấm "Bỏ qua" để nhận mã và liên hệ nhà nghiên cứu.';
        }
      });
  };

  R.done = () => {
    const payUrl = C.paymentFormUrl ? C.paymentFormUrl.replace('{code}', encodeURIComponent(S.completionCode)) : null;
    screen('Cảm ơn bạn đã hoàn thành!',
      S.submitted === false ? h('p', { class: 'err' }, `Câu trả lời của bạn chưa gửi được. Hãy giữ trang này mở và liên hệ nhà nghiên cứu${C.contact ? ` (${C.contact})` : ''}.`) : null,
      h('p', {}, 'Mã hoàn thành của bạn:'),
      h('p', {}, h('span', { class: 'code' }, S.completionCode)),
      h('p', {}, `Hãy điền mã này vào biểu mẫu nhận thù lao (${C.paymentText}). Bạn sẽ nhận thù lao sau khi bài làm được kiểm tra.`),
      payUrl ? h('p', {}, h('a', { href: payUrl, target: '_blank', rel: 'noopener', class: 'btn' }, 'Mở biểu mẫu nhận thù lao')) : null,
      S.retestCode ? h('div', {},
        h('h2', {}, 'Mã cho bài khảo sát thứ 2 (sau 7–10 ngày)'),
        h('p', {}, h('span', { class: 'code' }, S.retestCode)),
        h('p', {}, 'Hãy chụp màn hình hoặc lưu mã này. Khi nhận lời mời, bạn sẽ cần nhập mã này. Đừng điền mã này vào biểu mẫu nhận thù lao ở trên: nhờ vậy, câu trả lời của bạn không bao giờ gắn với số điện thoại hay email của bạn. Trong biểu mẫu, chỉ cần chọn rằng bạn muốn nhận lời mời và điền email.')) : null,
      h('h2', {}, 'Nghiên cứu này tìm hiểu điều gì?'),
      h('p', {}, 'Nghiên cứu so sánh ba cách cảnh báo khi người dùng gặp nội dung cờ bạc trên mạng:'),
      h('p', {}, '(1) không cảnh báo gì;'),
      h('p', {}, '(2) chỉ hiện một nhãn cảnh báo màu đỏ "Phát hiện nội dung cờ bạc" kèm câu "Trang này có thể đang thao túng bạn thế nào?", không giải thích gì thêm;'),
      h('p', {}, '(3) hiện nhãn đó kèm một thẻ giải thích chiêu trò mà trang đang dùng.'),
      h('p', {}, 'Mỗi người tham gia được chia ngẫu nhiên vào một trong ba nhóm, nên có thể bạn đã thấy nhãn, thấy cả nhãn và thẻ giải thích, hoặc không thấy gì. Chúng tôi muốn biết thẻ giải thích có giúp người trẻ phân biệt nội dung thao túng với nội dung bình thường tốt hơn không.'),
      h('p', {}, 'Tất cả trang và ảnh bạn vừa xem đều là trang mô phỏng, với tên và thương hiệu hư cấu.'),
      h('p', {}, h('b', {}, 'Nghiên cứu này không khuyến khích cờ bạc dưới bất kỳ hình thức nào. '), 'Nhận ra chiêu trò không làm cho cờ bạc trở nên an toàn: về lâu dài nhà cái luôn có lợi thế, nên cách duy nhất chắc chắn không thua là không chơi.'),
      h('p', {}, 'Dưới đây là bốn thẻ giải thích dùng trong nghiên cứu:'),
      ['bonus_wagering', 'losses_disguised_as_wins', 'social_casino', 'gamblers_fallacy'].map((id) => {
        const c = CARDS[id];
        return h('div', { class: 'debrief-card' },
          h('div', { class: 'title' }, `${c.icon} ${c.title}`), h('div', {}, c.text), h('div', { class: 'eff' }, `→ ${c.efficacy}`),
          h('div', { class: 'more' }, c.more), h('div', { class: 'src' }, `Nguồn: ${c.source}`));
      }),
      h('p', {}, 'Một số chiêu trò khác cũng xuất hiện trong các ảnh:'),
      h('ul', {}, T.transferTricks.map(([name, what]) => h('li', {}, h('b', {}, `${name}: `), what))),
      h('p', {}, 'Vui lòng không chia sẻ nội dung nghiên cứu với người khác cho đến hết ngày 07/01/2027, để không ảnh hưởng đến kết quả.'),
      h('h2', {}, 'Nếu bạn hoặc người thân cần hỗ trợ về cờ bạc'),
      h('ul', {}, T.helpResources.map((r) => h('li', {}, r))),
      C.contact ? h('p', {}, `Thông tin liên hệ: ${C.contact}`) : null,
      DEV ? h('details', {}, h('summary', {}, 'DEV: dữ liệu sẽ gửi'), h('pre', { style: 'white-space:pre-wrap;font-size:12px' }, JSON.stringify(sessionPayload(), null, 2))) : null,
      DEV ? h('div', { class: 'actions' }, h('button', { class: 'btn secondary', type: 'button', onclick: () => { clearStore(); location.reload(); } }, 'DEV: làm lại từ đầu')) : null);
  };

  // ---------- delayed retest (retest.html) ----------
  const RT = {};
  RT.intro = () => {
    let code = '';
    const err = h('p', { class: 'err' });
    const input = h('input', { type: 'text', autocomplete: 'off', placeholder: 'R-XXXX-XXXX', style: 'font:inherit;padding:9px 10px;border:1px solid #d1d5db;border-radius:8px;width:100%;max-width:260px;text-transform:uppercase', oninput: (e) => { code = e.target.value; } });
    screen('Bài làm sau 7–10 ngày',
      h('p', {}, `Cảm ơn bạn đã quay lại! Bài này gồm ${T.forms.Z.length} ảnh, mất khoảng 5 phút, cùng cách trả lời như lần trước. Thù lao: ${C.retestPaymentText}.`),
      question('Nhập mã bạn đã lưu ở cuối bài lần trước:', input),
      err,
      h('div', { class: 'actions' }, nextButton('Bắt đầu', () => {
        const clean = code.trim().toUpperCase().replace(/\s+/g, '');
        if (!/^R-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(clean)) { err.textContent = 'Mã chưa đúng dạng R-XXXX-XXXX. Vui lòng kiểm tra lại.'; return; }
        S.retestCode = clean;
        go('quiz');
      })));
  };
  RT.quiz = () => quiz('retest', () => { S.completionCode = S.completionCode || makeCode('RT'); S.finishedAt = now(); go('submit'); });
  RT.submit = () => {
    const status = h('p', {}, 'Đang gửi câu trả lời của bạn…');
    const retry = h('div', { class: 'actions' });
    screen('Đang gửi', status, retry);
    postJSON({ type: 'retest', v: C.version, sessionId: S.sessionId, pilot: !!S.pilot, retestCode: S.retestCode, completionCode: S.completionCode, startedAt: new Date(S.startedAt).toISOString(), finishedAt: new Date(S.finishedAt).toISOString(), totalMs: S.finishedAt - S.startedAt, hiddenMs: S.hiddenMs, data: S.d })
      .then(() => go('done'))
      .catch(() => { status.textContent = 'Chưa gửi được câu trả lời. Vui lòng kiểm tra kết nối rồi bấm "Gửi lại".'; retry.append(nextButton('Gửi lại', () => RT.submit())); });
  };
  RT.done = () => {
    const payUrl = C.retestPaymentFormUrl ? C.retestPaymentFormUrl.replace('{code}', encodeURIComponent(S.completionCode)) : null;
    screen('Cảm ơn bạn!',
      h('p', {}, 'Mã hoàn thành bài làm lại:'),
      h('p', {}, h('span', { class: 'code' }, S.completionCode)),
      h('p', {}, `Điền mã này vào biểu mẫu nhận thù lao (${C.retestPaymentText}).`),
      payUrl ? h('p', {}, h('a', { href: payUrl, target: '_blank', rel: 'noopener', class: 'btn' }, 'Mở biểu mẫu nhận thù lao')) : null);
  };

  // ---------- router ----------
  // ---------- access lock (apps-script/Code.gs: PHASE, PILOT_CAP, RETEST) ----------
  // Checked once, on the first screen, so nobody fills in consent and baseline for nothing. The
  // server enforces the same rule again at allocation and at submission. Dev mode is never locked.
  const part = MODE === 'retest' ? 'retest' : PILOT ? 'pilot' : 'main';
  function closedScreen() {
    const full = S.closedReason === 'full';
    const title = !full ? 'Khảo sát hiện chưa mở' : PILOT ? 'Đợt thử nghiệm đã đủ người' : 'Khảo sát đã đủ người';
    const text = !full ? 'Khảo sát này hiện chưa mở hoặc đã kết thúc. Cảm ơn bạn đã quan tâm!'
      : PILOT ? 'Đợt khảo sát thử nghiệm đã có đủ người tham gia. Cảm ơn bạn đã quan tâm!'
        : 'Khảo sát đã có đủ người tham gia. Cảm ơn bạn đã quan tâm!';
    screen(title,
      h('p', {}, text),
      C.contact ? h('p', { class: 'muted' }, `Thông tin liên hệ: ${C.contact}`) : null);
  }
  async function gate() {
    screen('Đang tải…', h('p', { class: 'muted' }, 'Vui lòng chờ trong giây lát.'));
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(`${C.endpoint}?action=status&part=${part}`, { signal: ctl.signal });
      clearTimeout(timer);
      const body = await res.json();
      if (!body.ok) throw new Error('status');
      if (!body.open) { S.closedReason = body.reason || 'closed'; S.step = 'closed'; save(); render(); return; }
      S.gateOk = true;
      save();
      render();
    } catch (e) {
      screen('Không kết nối được',
        h('p', {}, 'Không kết nối được với máy chủ của khảo sát. Vui lòng kiểm tra mạng rồi thử lại.'),
        h('div', { class: 'actions' }, nextButton('Thử lại', () => gate())));
    }
  }

  function render() {
    if (S.step === 'closed') { closedScreen(); return; }
    if (!DEV && C.endpoint && !S.gateOk && (S.step === 'consent' || S.step === 'intro')) { gate(); return; }
    const table = MODE === 'retest' ? RT : R;
    if (MODE === 'retest' && !table[S.step]) S.step = 'intro';
    (table[S.step] || table.consent || table.intro)();
  }
  if (MODE === 'retest' && S.step === 'consent') S.step = 'intro';
  save();
  render();
})();
