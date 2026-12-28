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

// 표준 날짜/시간 입력란이면 값을 직접 넣는다.
function pFillNative({ date, time }) {
  const radio = document.getElementById('WAIT');
  let box = radio ? radio.parentElement : null;
  while (box && !(box.querySelector('#SERVICE') && box.querySelector('#ELIMINATE'))) box = box.parentElement;
  for (let i = 0; i < 2 && box && box.parentElement; i++) box = box.parentElement;
  if (!box) return { ok: false, why: 'no-box' };
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value === v;
  };
  const dl = box.querySelector('input[type="datetime-local"]');
  if (dl) return { ok: set(dl, `${date}T${time}`), how: 'datetime-local' };
  const d = box.querySelector('input[type="date"]');
  const t = box.querySelector('input[type="time"]');
  if (d && t) return { ok: set(d, date) && set(t, time), how: 'date+time' };
  return { ok: false, why: 'unknown-widget' };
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
    const res = await run(pFillNative, { date, time: time.slice(0, 5) });
    if (!res.ok) {
      throw new Error(
        '공개 예약은 골랐지만 일시 입력란의 형식을 아직 알지 못해 입력하지 못했습니다. 등록하지 않고 멈췄습니다. (diag-schedule.json 저장)'
      );
    }
    log(`공개 예약: ${str.replace('T', ' ')}`);
  }

  ipcMain.handle('schedule:plan', (_e, { from, to, start }) => plan(from, to || from, start, times()));

  // 작품 관리 목록을 읽어 다음에 올릴 회차와 다음 예약 시각을 알려 준다.
  ipcMain.handle('schedule:next', async () => {
    if (!ctx.guest()) return { ok: false, error: '웹 화면이 아직 준비되지 않았습니다.' };
    if (ctx.isBusy()) return { ok: false, error: '이미 다른 작업이 진행 중입니다.' };
    const cfg = getConfig();
    try {
      await loadUrl(cfg.manageUrl.replace('{titleId}', cfg.titleId));
      let rows = [];
      for (let i = 0; i < 20 && rows.length === 0; i++) {
        rows = await run(pScanList).catch(() => []);
        if (rows.length === 0) await sleep(500);
      }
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
    if (!getConfig().autoSubmit) {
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
        log(`--- ${it.number}화 예약 등록 시작 (${it.at.replace('T', ' ')})`);
        const r = await ctx.runUpload({
          number: it.number,
          title: ep.title,
          description: '',
          author: ep.author,
          schedule: it.at
        });
        if (!r || !r.registered) throw new Error(`${it.number}화 등록이 끝났는지 확인되지 않아 멈췄습니다.`);
        finished.push(it.number);
        await sleep(2000);
      }
      log(`${items[0].number}~${items[items.length - 1].number}화 예약 등록을 모두 마쳤습니다.`, 'done');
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
