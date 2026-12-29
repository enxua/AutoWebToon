// 공개 예약: 하루 정해진 시각(기본 09:00, 18:00)에 맞춰 회차별 예약 일시를 계산하고
// 회차 등록 화면의 "공개 예약"에 입력한다.

const fs = require('fs');
const path = require('path');

// ---------- 시간 계산 ----------

const pad = (n) => String(n).padStart(2, '0');

// 'YYYY-MM-DDTHH:mm' (이 PC의 현지 시각) <-> Date
function parseLocal(str) {
  const m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0);
}

function formatLocal(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function cleanTimes(times) {
  const list = (Array.isArray(times) ? times : String(times || '').split(','))
    .map((t) => String(t).trim())
    .map((t) => t.match(/^(\d{1,2}):(\d{2})$/))
    .filter((m) => m && +m[1] < 24 && +m[2] < 60)
    .map((m) => `${pad(+m[1])}:${m[2]}`);
  const uniq = [...new Set(list)].sort();
  return uniq.length ? uniq : ['09:00', '18:00'];
}

// after 보다 뒤에 오는 가장 가까운 예약 시각
function nextSlot(after, times) {
  const slots = cleanTimes(times);
  for (let day = 0; day < 400; day++) {
    for (const t of slots) {
      const [h, m] = t.split(':').map(Number);
      const c = new Date(after.getFullYear(), after.getMonth(), after.getDate() + day, h, m, 0, 0);
      if (c > after) return c;
    }
  }
  return null;
}

// from~to 회차에 start 부터 차례로 예약 시각을 배정한다.
function plan(from, to, start, times) {
  const out = [];
  let at = parseLocal(start);
  if (!at) return out;
  for (let n = Number(from); n <= Number(to); n++) {
    out.push({ number: n, at: formatLocal(at) });
    at = nextSlot(at, times);
  }
  return out;
}

// ---------- 웹뷰 안에서 실행되는 함수 ----------

// 작품 관리 목록에서 회차 번호, 상태, 공개(예약) 일시를 읽는다.
function pScanList() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const rows = [...document.querySelectorAll('tbody tr, [role=row], ul > li')].filter((r) => {
    const b = r.getBoundingClientRect();
    return b.width > 0 && b.height > 0 && r.children.length >= 4;
  });
  const out = [];
  for (const row of rows) {
    const cells = [...row.children].map((c) => clean(c.textContent));
    const no = cells.slice(0, 2).find((c) => /^\d+$/.test(c));
    if (!no) continue;
    let when = null;
    for (const c of cells.slice(2)) {
      const m = c.match(/(\d{4})\.(\d{2})\.(\d{2})\s*(\d{2}):(\d{2})/);
      if (m) {
        when = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
        break;
      }
    }
    out.push({ number: Number(no), state: cells[3] || '', when });
  }
  return out;
}

// 공개 설정 영역의 구조를 그대로 떠 둔다(예약 입력란 형식 확인용).
function pProbe() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const radio = document.getElementById('WAIT');
  if (!radio) return { found: false };
  let box = radio.parentElement;
  while (box && !(box.querySelector('#SERVICE') && box.querySelector('#ELIMINATE'))) box = box.parentElement;
  for (let i = 0; i < 2 && box && box.parentElement; i++) box = box.parentElement;
  if (!box) return { found: false };
  const controls = [...box.querySelectorAll('input, select, button, [role=button], [role=combobox], [role=listbox]')].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      type: el.type || '',
      id: el.id || '',
      name: el.name || '',
      cls: clean(el.className && el.className.toString()).slice(0, 100),
      value: typeof el.value === 'string' ? el.value.slice(0, 40) : '',
      text: clean(el.textContent).slice(0, 40),
      readOnly: !!el.readOnly,
      disabled: !!el.disabled,
      checked: el.type === 'radio' ? el.checked : undefined,
      visible: r.width > 0 && r.height > 0
    };
  });
  return { found: true, checked: radio.checked, text: clean(box.textContent).slice(0, 300), controls, html: box.outerHTML.slice(0, 12000) };
}

// 예약 입력란의 현재 표시값
function pPickerState() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const d = document.querySelector('[class*="FormPicker__type_date"]');
  const t = document.querySelector('[class*="FormPicker__type_time"]');
  const content = document.querySelector('[class*="FormPicker__picker_content"]');
  return {
    date: d ? clean(d.textContent) : null,
    apm: t ? clean((t.querySelector('[class*="apm"]') || {}).textContent) : null,
    time: t ? clean((t.querySelector('[class*="time_text"]') || {}).textContent) : null,
    dateOpen: d ? d.getAttribute('aria-pressed') === 'true' : false,
    timeOpen: t ? t.getAttribute('aria-pressed') === 'true' : false,
    html: content ? content.outerHTML.slice(0, 15000) : ''
  };
}

// 달력에서 원하는 날짜로 가기 위해 지금 눌러야 할 것 하나를 돌려준다.
function pDateStep({ y, m, d }) {
  const center = (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };
  const cal = document.querySelector('.react-calendar');
  if (!cal || cal.getBoundingClientRect().height === 0) {
    const btn = document.querySelector('[class*="FormPicker__type_date"]');
    return btn ? { act: 'open', pos: center(btn) } : { act: 'fail', why: '날짜 버튼 없음' };
  }
  const abbr = cal.querySelector('abbr[aria-label="' + y + '년 ' + m + '월 ' + d + '일"]');
  const tile = abbr ? abbr.closest('button') : null;
  if (tile && !/neighboringMonth/.test(tile.className)) {
    if (tile.disabled) return { act: 'fail', why: '고를 수 없는 날짜' };
    return { act: 'pick', pos: center(tile) };
  }
  const cur = cal.querySelector(
    '.react-calendar__month-view__days__day:not(.react-calendar__month-view__days__day--neighboringMonth) abbr'
  );
  const mm = cur ? (cur.getAttribute('aria-label') || '').match(/(\d+)년 (\d+)월/) : null;
  if (!mm) return { act: 'fail', why: '달력의 연월을 읽지 못함' };
  const later = y * 12 + m > +mm[1] * 12 + +mm[2];
  const nav = cal.querySelector(
    later ? '.react-calendar__navigation__next-button' : '.react-calendar__navigation__prev-button'
  );
  if (!nav || nav.disabled) return { act: 'fail', why: '달력을 더 넘길 수 없음' };
  return { act: 'nav', pos: center(nav) };
}

// 시간 선택의 시(0번)·분(1번) 숫자칸: 현재 값과 증가/감소 버튼 위치
function pSpin({ index }) {
  const center = (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };
  const item = document.querySelectorAll('[class*="FormPicker__time_item"]')[index];
  if (!item) return null;
  const input = item.querySelector('input');
  const up = item.querySelector('[class*="button_up"]');
  const down = item.querySelector('[class*="button_down"]');
  if (!input || !up || !down) return null;
  return { value: parseInt(input.value, 10), up: center(up), down: center(down) };
}

// 오전/오후 버튼. 이미 눌려 있으면 pressed: true
function pApm({ text }) {
  const btn = [...document.querySelectorAll('[class*="FormPicker__button_time"]')].find(
    (b) => (b.textContent || '').trim() === text
  );
  if (!btn) return null;
  btn.scrollIntoView({ block: 'center' });
  const r = btn.getBoundingClientRect();
  return {
    pressed: btn.getAttribute('aria-pressed') === 'true',
    pos: { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
  };
}

// 시간 선택 목록에서 눌러야 할 항목의 위치를 돌려준다. want: 'open' | 'apm' | 'hour' | 'minute' | 'confirm'
function pTimeStep({ want, h, m }) {
  const clean = (s) => (s || '').replace(/\s+/g, '').trim();
  const center = (el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  };
  const pad = (n) => String(n).padStart(2, '0');
  if (want === 'open') {
    const btn = document.querySelector('[class*="FormPicker__type_time"]');
    return btn ? { pos: center(btn) } : null;
  }
  const box = document.querySelector('[class*="FormPicker__picker_content"]');
  if (!box) return null;
  const hit = (el) => el.closest('button, li, [role=option], label, a') || el;
  const leaves = [...box.querySelectorAll('*')].filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const t = clean(el.textContent);
    return t.length > 0 && t.length <= 8 && ![...el.children].some((c) => clean(c.textContent) === t);
  });
  const h12 = h % 12 || 12;
  const apmText = h < 12 ? '오전' : '오후';

  if (want === 'confirm') {
    const el = leaves.find((e) => ['확인', '적용', '선택', '완료'].includes(clean(e.textContent)));
    return el ? { pos: center(hit(el)) } : null;
  }

  // "오전 09:00" 처럼 한 줄에 다 들어 있는 목록
  const combined = leaves.filter((e) => /\d{1,2}:\d{2}$/.test(clean(e.textContent)));
  if (combined.length >= 4) {
    if (want !== 'hour') return { skip: true };
    const wants = [apmText + pad(h12) + ':' + pad(m), apmText + h12 + ':' + pad(m), pad(h) + ':' + pad(m)];
    const el = combined.find((e) => wants.includes(clean(e.textContent)));
    return el ? { pos: center(hit(el)) } : { missing: 'time ' + wants[0] };
  }

  if (want === 'apm') {
    const el =
      leaves.find((e) => clean(e.textContent) === apmText) ||
      leaves.find((e) => clean(e.textContent) === (h < 12 ? 'AM' : 'PM'));
    return el ? { pos: center(hit(el)) } : { skip: true };
  }

  // 숫자 목록을 묶음(열)별로 나눈다. 앞의 묶음이 시, 뒤의 묶음이 분이다.
  const nums = leaves.filter((e) => /^\d{1,2}(시|분)?$/.test(clean(e.textContent)));
  const colOf = (el) =>
    el.closest('ul, ol, [role=listbox], [class*="list"], [class*="column"], [class*="scroll"], [class*="wheel"]') ||
    (el.parentElement && el.parentElement.parentElement) ||
    el.parentElement;
  const cols = [];
  for (const el of nums) {
    const c = colOf(el);
    let g = cols.find((x) => x.c === c);
    if (!g) cols.push((g = { c, items: [] }));
    g.items.push({ el, v: parseInt(clean(el.textContent), 10) });
  }
  const real = cols.filter((g) => g.items.length >= 2);
  const col = want === 'hour' ? real[0] : real[1];
  if (!col) return want === 'minute' && m === 0 ? { skip: true } : { missing: want + ' 목록', cols: real.length };
  let value = m;
  if (want === 'hour') value = Math.max(...col.items.map((i) => i.v)) > 12 ? h : h12;
  const item = col.items.find((i) => i.v === value);
  return item ? { pos: center(hit(item.el)) } : { missing: want + ' ' + value };
}

// ---------- 등록 ----------

function register(ipcMain, ctx) {
  const { log, sleep, inPage, loadUrl, getConfig, loadEpisode } = ctx;
  let stop = false;

  const run = (fn, arg) =>
    ctx.guest().executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg === undefined ? null : arg)})`, true);

  const times = () => cleanTimes(getConfig().scheduleTimes);

  // 회차 등록 화면에서 공개 예약을 고르고 일시를 넣는다. 확인되지 않으면 예외를 던져 등록을 막는다.
  async function apply(str) {
    const at = parseLocal(str);
    if (!at) throw new Error('예약 일시 형식이 올바르지 않습니다: ' + str);
    if (at <= new Date()) throw new Error('예약 일시가 이미 지난 시각입니다: ' + str.replace('T', ' '));

    const before = await run(pProbe);
    const checked = await inPage(`nw.check('WAIT')`);
    if (!checked) throw new Error('공개 예약을 고르지 못했습니다.');
    await sleep(700);
    const probe = await run(pProbe);
    try {
      fs.writeFileSync(
        path.join(ctx.dataDir, 'diag-schedule.json'),
        JSON.stringify({ want: str, before, probe }, null, 2),
        'utf8'
      );
    } catch {}

    const [date, time] = str.split('T');
    const [yy, mo, dd] = date.split('-').map(Number);
    const [hh, mi] = time.split(':').map(Number);
    const click = async (pos) => {
      const g = ctx.guest();
      g.sendInputEvent({ type: 'mouseMove', x: pos.x, y: pos.y });
      await sleep(40);
      g.sendInputEvent({ type: 'mouseDown', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      g.sendInputEvent({ type: 'mouseUp', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      await sleep(400);
    };
    const saveDiag = async (extra) => {
      try {
        const state = await run(pPickerState);
        fs.writeFileSync(
          path.join(ctx.dataDir, 'diag-schedule.json'),
          JSON.stringify({ want: str, extra, state, probe }, null, 2),
          'utf8'
        );
      } catch {}
    };
    const fail = async (msg, extra) => {
      await saveDiag(extra);
      throw new Error(msg + ' 등록하지 않고 멈췄습니다. (diag-schedule.json 저장)');
    };

    // 날짜: 달력을 넘겨 가며 해당 날짜를 누른다.
    for (let i = 0; i < 20; i++) {
      const st = await run(pPickerState);
      if (st.date === date) break;
      const step = await run(pDateStep, { y: yy, m: mo, d: dd });
      if (!step || step.act === 'fail') {
        await fail('예약 날짜를 고르지 못했습니다' + (step ? ' (' + step.why + ').' : '.'), step);
      }
      await click(step.pos);
    }
    if ((await run(pPickerState)).date !== date) await fail('예약 날짜가 ' + date + ' 로 바뀌지 않았습니다.');

    // 시간: 오전/오후, 시, 분 순서로 누른다.
    const wantApm = hh < 12 ? '오전' : '오후';
    const wantTime = pad(hh % 12 || 12) + ':' + pad(mi);
    const timeOk = (st) => {
      if (!st.apm) return st.time === pad(hh) + ':' + pad(mi);
      return st.time === wantTime && st.apm === wantApm;
    };
    if (!timeOk(await run(pPickerState))) {
      if (!(await run(pPickerState)).timeOpen) {
        const open = await run(pTimeStep, { want: 'open', h: hh, m: mi });
        if (!open) await fail('예약 시간 버튼을 찾지 못했습니다.');
        await click(open.pos);
        await sleep(300);
      }
      await saveDiag('time-open');
      if (await run(pSpin, { index: 0 })) {
        // 숫자칸 + 증가/감소 버튼 형태. 시를 12 너머로 넘기면 오전/오후가 같이 뒤집히므로
        // 시·분을 먼저 맞추고 오전/오후는 맨 마지막에 고른다.
        const pickApm = async () => {
          const apm = await run(pApm, { text: wantApm });
          if (!apm) await fail('오전/오후 버튼을 찾지 못했습니다.');
          if (!apm.pressed) await click(apm.pos);
        };
        // 처음에는 시간이 비어 있어(--:--) 한 번 눌러 값을 만든다.
        await pickApm();
        const spin = async (index, target, mod, label) => {
          let stuck = 0;
          for (let i = 0; i < 70; i++) {
            const st = await run(pSpin, { index });
            if (!st) await fail('예약 ' + label + ' 입력칸을 찾지 못했습니다.');
            if (st.value % mod === target % mod) return;
            const ahead = (((target - st.value) % mod) + mod) % mod;
            await click(ahead <= mod / 2 ? st.up : st.down);
            const after = await run(pSpin, { index });
            stuck = after && after.value === st.value ? stuck + 1 : 0;
            if (stuck >= 3) await fail('예약 ' + label + ' 값이 바뀌지 않습니다.', { index, value: st.value });
          }
          await fail('예약 ' + label + ' 을(를) ' + target + ' 로 맞추지 못했습니다.');
        };
        for (let round = 0; round < 3 && !timeOk(await run(pPickerState)); round++) {
          await spin(0, hh % 12 || 12, 12, '시');
          await spin(1, mi, 60, '분');
          await pickApm();
        }
      } else {
        for (const want of ['apm', 'hour', 'minute']) {
          const step = await run(pTimeStep, { want, h: hh, m: mi });
          if (!step || step.missing) await fail('예약 시간 목록에서 항목을 찾지 못했습니다.', { want, step });
          if (step.skip) continue;
          await click(step.pos);
        }
      }
      if (!timeOk(await run(pPickerState))) {
        const ok = await run(pTimeStep, { want: 'confirm', h: hh, m: mi });
        if (ok && ok.pos) await click(ok.pos);
      }
    }
    const final = await run(pPickerState);
    if (final.date !== date || !timeOk(final)) {
      await fail(
        '예약 일시가 원하는 값과 다릅니다. (화면: ' + final.date + ' ' + (final.apm || '') + ' ' + final.time + ')',
        'verify'
      );
    }
    await saveDiag('done');
    log(`공개 예약: ${str.replace('T', ' ')}`);
  }

  // 작품 관리 목록 첫 쪽(최신순)에서 회차 줄을 읽는다.
  async function scanList() {
    const cfg = getConfig();
    await loadUrl(cfg.manageUrl.replace('{titleId}', cfg.titleId));
    let rows = [];
    for (let i = 0; i < 20 && rows.length === 0; i++) {
      rows = await run(pScanList).catch(() => []);
      if (rows.length === 0) await sleep(500);
    }
    return rows;
  }

  ipcMain.handle('schedule:plan', (_e, { from, to, start }) => plan(from, to || from, start, times()));

  // 작품 관리 목록을 읽어 다음에 올릴 회차와 다음 예약 시각을 알려 준다.
  ipcMain.handle('schedule:next', async () => {
    if (!ctx.guest()) return { ok: false, error: '웹 화면이 아직 준비되지 않았습니다.' };
    if (ctx.isBusy()) return { ok: false, error: '이미 다른 작업이 진행 중입니다.' };
    try {
      const rows = await scanList();
      if (rows.length === 0) return { ok: false, error: '회차 목록을 읽지 못했습니다. 로그인 상태를 확인해 주세요.' };
      const lastNo = Math.max(...rows.map((r) => r.number));
      const dates = rows.map((r) => parseLocal(r.when)).filter(Boolean);
      const lastWhen = dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
      const now = new Date();
      const base = lastWhen && lastWhen > now ? lastWhen : now;
      const next = nextSlot(base, times());
      log(
        `목록 확인: 마지막 회차 ${lastNo}화` +
          (lastWhen ? `, 가장 늦은 공개(예약) ${formatLocal(lastWhen).replace('T', ' ')}` : '') +
          ` → 다음 예약 ${formatLocal(next).replace('T', ' ')}`
      );
      return { ok: true, lastNo, nextNo: lastNo + 1, lastWhen: lastWhen && formatLocal(lastWhen), next: formatLocal(next) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // from~to 회차를 차례로 예약 등록한다. 하나라도 실패하면 거기서 멈춘다.
  ipcMain.handle('batch:start', async (_e, { from, to, start }) => {
    if (!ctx.guest()) return { ok: false, error: '웹 화면이 아직 준비되지 않았습니다.' };
    if (ctx.isBusy()) return { ok: false, error: '이미 다른 작업이 진행 중입니다.' };
    const items = plan(from, to || from, start, times());
    if (items.length === 0) return { ok: false, error: '회차 범위와 시작 일시를 확인해 주세요.' };
    const auto = !!getConfig().autoSubmit;
    // 한 회차만이면 자동 등록을 꺼 둔 채로도 입력까지 해 볼 수 있다.
    if (!auto && items.length > 1) {
      return { ok: false, error: '여러 회차를 이어서 예약하려면 "등록 버튼까지 자동으로 누르기"를 켜야 합니다.' };
    }
    for (const it of items) {
      const ep = loadEpisode(it.number);
      if (!ep) return { ok: false, error: `${it.number}화 폴더가 없습니다. 시작하지 않았습니다.` };
      if (ep.images.length === 0) return { ok: false, error: `${it.number}화 폴더에 원고가 없습니다. 시작하지 않았습니다.` };
    }

    ctx.setBusy(true);
    stop = false;
    const finished = [];
    try {
      for (const it of items) {
        if (stop) throw new Error(`중지했습니다. ${it.number}화부터 남았습니다.`);
        const ep = loadEpisode(it.number);
        // 네이버는 회차 번호를 순서대로 자동 부여한다. 이미 올라간 마지막 회차가 바로 앞 번호가
        // 아니면 다른 번호로 등록되므로, 매 회차 전에 목록을 확인하고 어긋나면 멈춘다.
        const rows = await scanList();
        if (rows.length === 0) throw new Error('회차 목록을 읽지 못해 멈췄습니다. 로그인 상태를 확인해 주세요.');
        const lastNo = Math.max(...rows.map((r) => r.number));
        if (lastNo !== it.number - 1) {
          throw new Error(
            `네이버에 올라간 마지막 회차가 ${lastNo}화입니다. ${it.number}화를 올리면 번호가 어긋나므로 멈췄습니다.`
          );
        }
        log(`--- ${it.number}화 예약 등록 시작 (${it.at.replace('T', ' ')})`);
        const r = await ctx.runUpload({
          number: it.number,
          title: ep.title,
          description: '',
          author: ep.author,
          schedule: it.at
        });
        if (!auto) break;
        if (!r || !r.registered) {
          const check = await scanList();
          const now = check.length ? Math.max(...check.map((x) => x.number)) : 0;
          if (now === it.number) {
            log(`${it.number}화는 목록에서 등록된 것을 확인했습니다.`);
            ctx.markStatus(it.number, `예약 등록 (${it.at.replace('T', ' ')})`);
            finished.push(it.number);
            await sleep(2000);
            continue;
          }
        }
        if (!r || !r.registered) throw new Error(`${it.number}화 등록이 끝났는지 확인되지 않아 멈췄습니다.`);
        finished.push(it.number);
        await sleep(2000);
      }
      if (auto && items.length > 1) {
        log(`${items[0].number}~${items[items.length - 1].number}화 예약 등록을 모두 마쳤습니다.`, 'done');
      }
      return { ok: true, finished };
    } catch (err) {
      log(err.message, 'error');
      return { ok: false, error: err.message, finished };
    } finally {
      ctx.setBusy(false);
    }
  });

  ipcMain.handle('batch:stop', () => {
    stop = true;
    return true;
  });

  return { apply };
}

module.exports = { register, plan, nextSlot, parseLocal, formatLocal, cleanTimes };
