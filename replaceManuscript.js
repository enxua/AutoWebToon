// 이미 올린 회차의 원고 이미지만 새 파일로 바꿔 넣는다.
// 회차명, 대표/SNS 이미지, 작가의 말, 공개 설정은 건드리지 않는다.

const fs = require('fs');
const path = require('path');

const ITEM_SEL = '[class*="FormUpload__upload_item"]';

// ---------- 웹뷰 안에서 실행되는 함수 ----------

function pQuietDialogs() {
  window.confirm = () => true;
  window.alert = () => {};
  return true;
}

// 수정 화면 상태: 회차 번호, 회차명, 원고 장수
function pFormInfo({ itemSel }) {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  let episodeNo = null;
  const label = [...document.querySelectorAll('label, dt, th, strong, span, div, p')].find(
    (el) => el.children.length === 0 && clean(el.textContent) === '회차 번호'
  );
  if (label) {
    let box = label.parentElement;
    for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
      const input = [...box.querySelectorAll('input')].find((e) => /^\d+$/.test(e.value || ''));
      if (input) {
        episodeNo = input.value;
        break;
      }
      const rest = clean(box.textContent).replace('회차 번호', '');
      const m = rest.match(/^\s*(\d+)/);
      if (m) {
        episodeNo = m[1];
        break;
      }
    }
  }
  const sub = document.querySelector('#articleSubtitle');
  return {
    url: location.href,
    episodeNo,
    subtitle: sub ? sub.value : null,
    hasFileInput: !!document.querySelector('#work'),
    items: document.querySelectorAll(itemSel).length
  };
}

function pFirstItemRect({ itemSel, jsClick }) {
  const el = document.querySelector(itemSel);
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  if (jsClick) el.click();
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

// 원고 목록 영역 안의 삭제 버튼
function pDeleteRect({ itemSel }) {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const anchor = document.querySelector(itemSel) || document.querySelector('#work');
  let box = anchor ? anchor.parentElement : null;
  let btn = null;
  for (let i = 0; i < 8 && box && !btn; i++, box = box.parentElement) {
    const inside = [...box.querySelectorAll('button')];
    // 저장·취소가 함께 들어오는 범위면 회차 삭제 버튼이 섞이므로 거기서 멈춘다.
    if (inside.some((b) => ['저장', '취소'].includes(clean(b.textContent)))) break;
    btn = inside.find((b) => visible(b) && clean(b.textContent) === '삭제');
  }
  if (!btn) return null;
  btn.scrollIntoView({ block: 'center' });
  const r = btn.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

// 화면 맨 아래의 저장 버튼. 글자가 정확히 "저장"인 것만 고른다.
// 바로 옆의 "삭제"는 회차 자체를 지우는 버튼이라 절대 고르지 않는다.
function pSaveRect() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const el = [...document.querySelectorAll('button')].filter((b) => visible(b) && clean(b.textContent) === '저장').pop();
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(r.left + r.width / 2),
    y: Math.round(r.top + r.height / 2),
    text: clean(el.textContent),
    disabled: !!el.disabled
  };
}

// 떠 있는 안내 창의 글자와 확인 버튼 위치
function pDialog() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const btn = [...document.querySelectorAll('button')].find(
    (b) => visible(b) && ['확인', '닫기'].includes(clean(b.textContent))
  );
  if (!btn) return null;
  let box = btn.parentElement;
  for (let i = 0; i < 3 && box && clean(box.textContent).length < 8; i++) box = box.parentElement;
  const r = btn.getBoundingClientRect();
  return {
    x: Math.round(r.left + r.width / 2),
    y: Math.round(r.top + r.height / 2),
    text: clean(box ? box.textContent : '').slice(0, 120)
  };
}

// ---------- 본 처리 ----------

function register(ipcMain, ctx) {
  const { log, sleep, inPage, waitFor, setFiles, pressUntilGone, loadUrl, getConfig, loadEpisode, markStatus } = ctx;
  let stop = false;

  const run = (fn, arg) =>
    ctx.guest().executeJavaScript(`(${fn.toString()})(${JSON.stringify(arg === undefined ? null : arg)})`, true);

  async function click(pos) {
    const g = ctx.guest();
    g.sendInputEvent({ type: 'mouseMove', x: pos.x, y: pos.y });
    await sleep(40);
    g.sendInputEvent({ type: 'mouseDown', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    g.sendInputEvent({ type: 'mouseUp', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
  }

  async function dump(name, extra) {
    try {
      const page = await inPage('nw.dump()');
      fs.writeFileSync(path.join(ctx.dataDir, `diag-${name}.json`), JSON.stringify({ extra, page }, null, 2), 'utf8');
    } catch {}
  }

  async function poll(fn, arg, test, timeoutMs, stepMs = 400) {
    const end = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < end) {
      last = await run(fn, arg).catch(() => null);
      if (last && test(last)) return last;
      await sleep(stepMs);
    }
    return null;
  }

  async function openEditForm(number, cfg) {
    const tpl = cfg.editUrl || 'https://comic.naver.com/creators/manage/article/edit?titleId={titleId}&no={no}';
    await loadUrl(tpl.replace('{titleId}', cfg.titleId).replace('{no}', String(number)));
    if (/nid\.naver\.com/.test(ctx.guest().getURL())) {
      throw new Error('네이버 로그인이 필요합니다. 오른쪽 화면에서 로그인한 뒤 다시 눌러 주세요.');
    }
    const form = await poll(pFormInfo, { itemSel: ITEM_SEL }, (f) => f.hasFileInput && f.items > 0 && !!f.subtitle, 20000);
    if (!form) {
      await dump('replace-form', await run(pFormInfo, { itemSel: ITEM_SEL }).catch(() => null));
      throw new Error(`${number}화 수정 화면이 열리지 않았거나 기존 원고가 보이지 않습니다. (diag-replace-form.json 저장)`);
    }
    await sleep(800);
    return run(pFormInfo, { itemSel: ITEM_SEL });
  }

  async function closeDialogIfAny(waitMs) {
    const d = await poll(pDialog, null, () => true, waitMs, 200);
    if (!d) return null;
    await click(d);
    await sleep(500);
    return d.text;
  }

  async function deleteAllItems(startCount) {
    let count = startCount;
    let misses = 0;
    while (count > 0) {
      if (stop) throw new Error('중지했습니다. 이 회차는 저장하지 않았습니다.');
      // 선택 → 삭제. 안 지워지면 누르는 방식을 바꿔 가며 다시 시도한다.
      if (misses !== 1) {
        const item = await run(pFirstItemRect, { itemSel: ITEM_SEL, jsClick: misses >= 3 });
        if (!item) break;
        if (misses < 3) await click(item);
        await sleep(250);
      }
      const del = await run(pDeleteRect, { itemSel: ITEM_SEL });
      if (!del) throw new Error('원고 삭제 버튼을 찾지 못했습니다.');
      await click(del);
      await sleep(450);
      await closeDialogIfAny(500);

      const now = (await run(pFormInfo, { itemSel: ITEM_SEL })).items;
      if (now < count) {
        count = now;
        misses = 0;
      } else if (++misses > 4) {
        throw new Error(`기존 원고가 지워지지 않습니다. (${count}장 남음)`);
      }
    }
  }

  async function replaceOne(number, autoSave) {
    const cfg = getConfig();
    const ep = loadEpisode(number);
    if (!ep) throw new Error(`${number}화 폴더가 없습니다.`);
    if (ep.images.length === 0) throw new Error(`${ep.name} 폴더에 원고 이미지가 없습니다.`);

    log(`--- ${number}화 원고 교체 시작 (새 원고 ${ep.images.length}장)`);
    const form = await openEditForm(number, cfg);
    await run(pQuietDialogs);
    await dump('replace-form', form);

    if (form.episodeNo !== null && Number(form.episodeNo) !== Number(number)) {
      throw new Error(`열린 화면이 ${form.episodeNo}화입니다. ${number}화가 아니어서 중단했습니다.`);
    }
    if (form.episodeNo === null) {
      if (autoSave) throw new Error('수정 화면에서 회차 번호를 확인하지 못해 자동 저장을 중단했습니다.');
      log('수정 화면에서 회차 번호를 읽지 못했습니다. 화면에서 직접 확인해 주세요.', 'warn');
    }
    log(`수정 화면 확인: ${form.episodeNo || '?'}화 "${form.subtitle || ''}", 기존 원고 ${form.items}장`);

    await deleteAllItems(form.items);
    log(`기존 원고 ${form.items}장 삭제`);

    const kw = cfg.keywords;
    const sel = cfg.selectors;
    const marked = await inPage(
      `nw.markFile('manuscript', ${JSON.stringify(kw.manuscriptFile)}, ${JSON.stringify(sel.manuscriptFile)})`
    );
    if (!marked) throw new Error('원고 파일 입력란을 찾지 못했습니다.');
    await setFiles('manuscript', ep.images);
    const done = await pressUntilGone(kw.uploadDone, sel.uploadDone, 30000 + ep.images.length * 6000);
    if (done === 'stuck') throw new Error('원고 업로드 완료 창이 닫히지 않았습니다.');

    const after = await poll(pFormInfo, { itemSel: ITEM_SEL }, (f) => f.items === ep.images.length, 15000);
    if (!after) {
      const now = await run(pFormInfo, { itemSel: ITEM_SEL });
      await dump('replace-form', now);
      throw new Error(`새 원고 장수가 맞지 않습니다. (화면 ${now.items}장 / 폴더 ${ep.images.length}장) 저장하지 않았습니다.`);
    }
    log(`새 원고 ${ep.images.length}장 올림`);

    if (cfg.autoAgree) await inPage(`nw.check('agree')`);

    if (!autoSave) {
      await dump('replace-form', await run(pSaveRect));
      log(`${number}화 원고를 바꿔 넣었습니다. 화면에서 확인하고 저장 버튼을 직접 눌러 주세요.`, 'done');
      return;
    }

    const save = await run(pSaveRect);
    if (!save) throw new Error('저장 버튼을 찾지 못했습니다.');
    if (save.text !== '저장') throw new Error('저장 버튼이 아닌 것이 잡혀 중단했습니다: ' + save.text);
    if (save.disabled) throw new Error(`저장 버튼("${save.text}")이 비활성 상태입니다.`);
    const editUrl = ctx.guest().getURL();
    await click(save);

    let saved = false;
    const end = Date.now() + 30000;
    while (Date.now() < end) {
      await sleep(500);
      if (ctx.guest().getURL() !== editUrl) {
        saved = true;
        break;
      }
      const text = await closeDialogIfAny(300);
      if (text) log(`안내 창: ${text}`);
    }
    if (!saved) {
      await dump('replace-form', await run(pSaveRect).catch(() => null));
      throw new Error(`"${save.text}" 버튼을 눌렀지만 저장이 끝났는지 확인되지 않았습니다. 화면을 확인해 주세요.`);
    }
    await closeDialogIfAny(1500);
    markStatus(number, '원고 교체 저장');
    log(`${number}화 원고 교체 저장 완료`, 'done');
  }

  ipcMain.handle('replace:start', async (_e, { from, to, autoSave }) => {
    if (!ctx.guest()) return { ok: false, error: '웹 화면이 아직 준비되지 않았습니다.' };
    if (ctx.isBusy()) return { ok: false, error: '이미 다른 작업이 진행 중입니다.' };
    const a = Number(from);
    const b = Number(to) || a;
    if (!a || b < a) return { ok: false, error: '회차 범위를 확인해 주세요.' };
    if (b > a && !autoSave) return { ok: false, error: '여러 회차를 이어서 하려면 자동 저장을 켜야 합니다.' };

    ctx.setBusy(true);
    stop = false;
    const finished = [];
    try {
      for (let n = a; n <= b; n++) {
        if (stop) throw new Error(`중지했습니다. ${n}화부터 남았습니다.`);
        await replaceOne(n, !!autoSave);
        finished.push(n);
        if (n < b) await sleep(2000);
      }
      if (b > a) log(`${a}~${b}화 원고 교체를 모두 마쳤습니다.`, 'done');
      return { ok: true, finished };
    } catch (err) {
      log(err.message, 'error');
      return { ok: false, error: err.message, finished };
    } finally {
      ctx.setBusy(false);
    }
  });

  ipcMain.handle('replace:stop', () => {
    stop = true;
    return true;
  });
}

module.exports = { register };
