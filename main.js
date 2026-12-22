const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const LOG_PATH = path.join(__dirname, 'uploaded.json');
const DIAG_PATH = path.join(__dirname, 'diagnose.json');
const RUN_LOG_PATH = path.join(__dirname, 'run.log');

const DEFAULTS = {
  titleId: '859271',
  manageUrl: 'https://comic.naver.com/creators/manage/article?titleId={titleId}',
  // 회차 등록 화면 주소를 알면 여기에 적는다. 비워 두면 관리 페이지에서 버튼을 찾아 누른다.
  writeUrl: 'https://comic.naver.com/creators/manage/article/new?titleId={titleId}',
  episodesRoot: path.join(__dirname, 'episodes'),
  autoSubmit: false,
  // 공개 설정: SERVICE(공개), ELIMINATE(비공개), keep(건드리지 않음). 공개 예약은 날짜가 필요해 직접 고른다.
  visibility: 'SERVICE',
  autoAgree: true,
  keywords: {
    newEpisodeButton: ['신규 회차 등록', '신규 회차', '신규 등록', '신규', '회차 등록', '새 회차', '회차 올리기', '회차 추가', '원고 등록'],
    title: ['회차명', '회차 제목', '제목'],
    description: ['설명', '소개', '줄거리'],
    author: ['작가의 말', '작가의말'],
    manuscriptFile: ['원고', '컷', '본문', '이미지'],
    thumbnailFile: ['대표 이미지', '대표이미지', '썸네일'],
    snsFile: ['SNS', '공유 이미지'],
    cropConfirm: ['적용'],
    // '=' 로 시작하면 글자가 정확히 같은 버튼만 고른다.
    uploadDone: ['=닫기', '=확인'],
    submit: ['등록', '등록하기', '발행', '올리기']
  },
  // 자동 탐색이 틀릴 때 CSS 선택자를 직접 적는다. 적힌 항목은 키워드보다 우선한다.
  selectors: {
    newEpisodeButton: '',
    title: '#articleSubtitle',
    description: '',
    author: '#articleAuthorWords',
    manuscriptFile: '#work',
    thumbnailFile: '#IMAGE_202_120',
    snsFile: '#IMAGE_600_315',
    cropConfirm: '',
    uploadDone: '',
    submit: ''
  }
};

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
const THUMB_RE = /^(thumb|thumbnail|썸네일|cover|표지)/i;
const SNS_RE = /^sns/i;
const INFO_FILE = '업로드정보.md';

// 업로드정보.md 에서 "## 제목" 아래 본문을 꺼낸다.
function readInfoSection(dir, headings) {
  const p = path.join(dir, INFO_FILE);
  if (!fs.existsSync(p)) return '';
  const lines = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const out = [];
  let on = false;
  for (const line of lines) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      if (on) break;
      on = headings.includes(h[1]);
      continue;
    }
    if (on) out.push(line);
  }
  return out.join('\n').trim();
}

let win = null;
let guest = null;
let busy = false;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function getConfig() {
  const saved = readJson(CONFIG_PATH, {});
  return {
    ...DEFAULTS,
    ...saved,
    keywords: { ...DEFAULTS.keywords, ...(saved.keywords || {}) },
    selectors: { ...DEFAULTS.selectors, ...(saved.selectors || {}) }
  };
}

function saveConfig(patch) {
  const next = { ...getConfig(), ...patch };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function log(message, level = 'info') {
  try {
    fs.appendFileSync(RUN_LOG_PATH, `${new Date().toLocaleString('ko-KR')} [${level}] ${message}\n`, 'utf8');
  } catch {}
  if (win && !win.isDestroyed()) win.webContents.send('log', { message, level, time: Date.now() });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 회차 폴더 ----------

function episodeNumberOf(name) {
  const m = name.match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

function listEpisodeDirs() {
  const root = getConfig().episodesRoot;
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && episodeNumberOf(d.name) !== null)
    .map((d) => ({ number: episodeNumberOf(d.name), name: d.name, dir: path.join(root, d.name) }))
    .sort((a, b) => a.number - b.number);
}

function readText(dir, file) {
  const p = path.join(dir, file);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '').trim() : '';
}

function loadEpisode(number) {
  const found = listEpisodeDirs().find((e) => e.number === Number(number));
  if (!found) return null;
  const sub = path.join(found.dir, 'upload');
  const dir = fs.existsSync(sub) ? sub : found.dir;
  const files = fs
    .readdirSync(dir)
    .filter((f) => IMAGE_EXT.has(path.extname(f).toLowerCase()))
    .sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const thumbName = files.find((f) => THUMB_RE.test(f)) || null;
  const snsName = files.find((f) => SNS_RE.test(f)) || null;
  const images = files.filter((f) => f !== thumbName && f !== snsName);
  const text = (file, headings) => readText(dir, file) || readInfoSection(dir, headings);
  const history = readJson(LOG_PATH, {});
  return {
    number: found.number,
    name: found.name,
    dir,
    images: images.map((f) => path.join(dir, f)),
    thumbnail: thumbName ? path.join(dir, thumbName) : null,
    sns: snsName ? path.join(dir, snsName) : null,
    title: text('title.txt', ['회차명', '회차 제목', '제목']),
    description: text('description.txt', ['설명', '회차 설명']),
    author: text('author.txt', ['작가의 말', '작가의말']),
    status: history[found.number] || null
  };
}

// 화면에서 고친 항목만 txt 로 남긴다. 업로드정보.md 는 건드리지 않는다.
function saveEpisodeTexts(ep, next) {
  const files = { title: 'title.txt', description: 'description.txt', author: 'author.txt' };
  for (const key of Object.keys(files)) {
    if ((next[key] || '') !== (ep[key] || '')) {
      fs.writeFileSync(path.join(ep.dir, files[key]), next[key] || '', 'utf8');
    }
  }
}

function markStatus(number, status) {
  const history = readJson(LOG_PATH, {});
  history[number] = { status, at: new Date().toISOString() };
  fs.writeFileSync(LOG_PATH, JSON.stringify(history, null, 2), 'utf8');
}

// ---------- 웹뷰 안에서 실행되는 도우미 ----------

const HELPERS = `
const nw = {
  visible(el) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  },
  own(el) {
    const parts = [el.placeholder, el.getAttribute('aria-label'), el.name, el.id, el.title];
    if (el.id) {
      const lb = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lb) parts.push(lb.textContent);
    }
    const wrap = el.closest('label');
    if (wrap) parts.push(wrap.textContent);
    return parts.filter(Boolean).join(' ');
  },
  around(el, depth) {
    const out = [];
    let p = el.parentElement;
    for (let i = 0; i < depth && p; i++, p = p.parentElement) {
      const t = (p.textContent || '').replace(/\\s+/g, ' ').trim();
      if (t.length > 0 && t.length < 200) out.push(t);
    }
    return out;
  },
  score(el, kws, depth) {
    const own = nw.own(el);
    if (kws.some((k) => own.includes(k))) return 10;
    const ar = nw.around(el, depth);
    for (let i = 0; i < ar.length; i++) {
      if (kws.some((k) => ar[i].includes(k))) return 8 - i;
    }
    return 0;
  },
  best(list, kws, depth) {
    let top = null, topScore = 0;
    for (const el of list) {
      if (el.dataset.nwUsed) continue;
      const s = nw.score(el, kws, depth);
      if (s > topScore) { top = el; topScore = s; }
    }
    return top;
  },
  field(kws, sel) {
    if (sel) return document.querySelector(sel);
    const list = [...document.querySelectorAll(
      'input[type=text], input:not([type]), textarea, [contenteditable=""], [contenteditable=true]'
    )].filter(nw.visible);
    return nw.best(list, kws, 4);
  },
  fill(kws, sel, text) {
    const el = nw.field(kws, sel);
    if (!el) return false;
    el.dataset.nwUsed = '1';
    el.scrollIntoView({ block: 'center' });
    el.focus();
    if (el.isContentEditable) {
      document.execCommand('selectAll', false, null);
      document.execCommand('insertText', false, text);
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.blur();
    return true;
  },
  markFile(kind, kws, sel) {
    document.querySelectorAll('[data-nw-target="' + kind + '"]').forEach((e) => e.removeAttribute('data-nw-target'));
    const all = [...document.querySelectorAll('input[type=file]')];
    let el = sel ? document.querySelector(sel) : nw.best(all, kws, 6);
    if (!el && !sel) {
      const multi = all.filter((e) => e.multiple);
      if (kind === 'manuscript') el = multi[0] || (all.length === 1 ? all[0] : null);
      if (kind === 'thumbnail' && all.length === 2 && multi.length === 1) el = all.find((e) => !e.multiple);
    }
    if (!el) return null;
    el.setAttribute('data-nw-target', kind);
    if (kind !== 'manuscript') el.dataset.nwUsed = '1';
    return { multiple: !!el.multiple, accept: el.accept || '' };
  },
  button(kws, sel) {
    if (sel) return document.querySelector(sel);
    const list = [...document.querySelectorAll('button, a, [role=button], input[type=submit], input[type=button]')]
      .filter(nw.visible);
    const text = (e) => (e.value || e.textContent || '').replace(/\\s+/g, ' ').trim();
    for (const k of kws) {
      const exact = list.find((e) => text(e) === k.replace(/^=/, ''));
      if (exact) return exact;
    }
    const soft = kws.filter((k) => !k.startsWith('='));
    const loose = list
      .filter((e) => soft.some((k) => text(e).includes(k)) && text(e).length < 20)
      .sort((a, b) => text(a).length - text(b).length);
    return loose[0] || null;
  },
  check(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    if (!el.checked) {
      const lb = document.querySelector('label[for="' + CSS.escape(id) + '"]');
      (lb || el).click();
      if (!el.checked) el.click();
    }
    return el.checked;
  },
  rect(kws, sel) {
    const el = nw.button(kws, sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  },
  click(kws, sel) {
    const el = nw.button(kws, sel);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    el.click();
    return (el.value || el.textContent || '').trim();
  },
  dump() {
    const cut = (s, n) => (s || '').replace(/\\s+/g, ' ').trim().slice(0, n);
    const row = (el) => ({
      tag: el.tagName.toLowerCase(),
      type: el.type || '',
      id: el.id || '',
      name: el.name || '',
      cls: cut(el.className && el.className.toString(), 120),
      placeholder: el.placeholder || '',
      multiple: !!el.multiple,
      accept: el.accept || '',
      text: cut(el.value && el.tagName !== 'TEXTAREA' && el.type !== 'text' ? el.value : el.textContent, 60),
      visible: nw.visible(el),
      files: el.type === 'file' && el.files ? el.files.length : undefined,
      value: el.type !== 'file' && typeof el.value === 'string' ? cut(el.value, 40) : undefined,
      around: nw.around(el, 4).map((t) => cut(t, 80))
    });
    return {
      url: location.href,
      title: document.title,
      frames: document.querySelectorAll('iframe').length,
      fields: [...document.querySelectorAll('input, textarea, select, [contenteditable=""], [contenteditable=true]')].map(row),
      buttons: [...document.querySelectorAll('button, a[role=button], [role=button], input[type=submit]')]
        .filter(nw.visible).map(row)
    };
  }
};
`;

function inPage(expr) {
  return guest.executeJavaScript(`(() => { ${HELPERS}; return (${expr}); })()`, true);
}

async function loadUrl(url) {
  try {
    await guest.loadURL(url);
  } catch (err) {
    // 리다이렉트로 끊기는 경우는 정상 흐름이다.
    if (!/ERR_ABORTED/.test(String(err))) throw err;
  }
  await sleep(1500);
}

async function waitFor(expr, timeoutMs, stepMs = 500) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await inPage(expr).catch(() => null);
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
}

async function setFiles(kind, files) {
  const dbg = guest.debugger;
  const attachedHere = !dbg.isAttached();
  if (attachedHere) dbg.attach('1.3');
  try {
    const { result } = await dbg.sendCommand('Runtime.evaluate', {
      expression: `document.querySelector('[data-nw-target="${kind}"]')`
    });
    if (!result || !result.objectId) throw new Error('파일 입력란을 다시 찾지 못했습니다.');
    await dbg.sendCommand('DOM.setFileInputFiles', { files, objectId: result.objectId });
  } finally {
    if (attachedHere) dbg.detach();
  }
}

// 화면에 뜬 버튼을 실제 마우스 입력으로 누르고, 사라질 때까지 기다린다.
async function pressUntilGone(kws, sel, appearMs) {
  const q = `nw.rect(${JSON.stringify(kws)}, ${JSON.stringify(sel)})`;
  const first = await waitFor(q, appearMs, 300);
  if (!first) return 'none';
  for (let i = 0; i < 4; i++) {
    const pos = await inPage(q);
    if (!pos) return 'closed';
    if (i < 2) {
      guest.sendInputEvent({ type: 'mouseMove', x: pos.x, y: pos.y });
      guest.sendInputEvent({ type: 'mouseDown', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      guest.sendInputEvent({ type: 'mouseUp', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    } else {
      await inPage(`nw.click(${JSON.stringify(kws)}, ${JSON.stringify(sel)})`);
    }
    await sleep(1200);
  }
  return (await inPage(q)) ? 'stuck' : 'closed';
}

async function saveDump() {
  try {
    fs.writeFileSync(DIAG_PATH, JSON.stringify(await inPage('nw.dump()'), null, 2), 'utf8');
  } catch {}
}

function assertLoggedIn() {
  const url = guest.getURL();
  if (/nid\.naver\.com/.test(url)) {
    throw new Error('네이버 로그인이 필요합니다. 오른쪽 화면에서 로그인한 뒤 다시 눌러 주세요.');
  }
}

// ---------- 업로드 ----------

async function runUpload({ number, title, description, author }) {
  const cfg = getConfig();
  const kw = cfg.keywords;
  const sel = cfg.selectors;
  const ep = loadEpisode(number);
  if (!ep) throw new Error(`${number}화 폴더가 없습니다. (${cfg.episodesRoot})`);
  if (ep.images.length === 0) throw new Error(`${ep.name} 폴더에 원고 이미지가 없습니다.`);

  saveEpisodeTexts(ep, { title, description, author });
  log(`${ep.number}화 준비: 원고 ${ep.images.length}장, 대표 이미지 ${ep.thumbnail ? '있음' : '없음'}, SNS 이미지 ${ep.sns ? '있음' : '없음'}`);

  const fill = (key) => `nw.fill(${JSON.stringify(kw[key])}, ${JSON.stringify(sel[key])}, `;
  const markFile = (kind, key) =>
    `nw.markFile(${JSON.stringify(kind)}, ${JSON.stringify(kw[key])}, ${JSON.stringify(sel[key])})`;

  if (cfg.writeUrl) {
    await loadUrl(cfg.writeUrl.replace('{titleId}', cfg.titleId));
    assertLoggedIn();
  } else {
    await loadUrl(cfg.manageUrl.replace('{titleId}', cfg.titleId));
    assertLoggedIn();
    const clicked = await waitFor(
      `nw.click(${JSON.stringify(kw.newEpisodeButton)}, ${JSON.stringify(sel.newEpisodeButton)})`,
      10000
    );
    if (!clicked) {
      throw new Error('회차 등록 버튼을 찾지 못했습니다. "화면 구조 저장"을 누른 뒤 config.json을 조정해야 합니다.');
    }
    log(`"${clicked}" 버튼을 눌렀습니다.`);
    await sleep(1500);
  }

  const manuscript = await waitFor(markFile('manuscript', 'manuscriptFile'), 20000);
  if (!manuscript) {
    throw new Error('원고 파일 입력란을 찾지 못했습니다. 회차 등록 화면에서 "화면 구조 저장"을 눌러 주세요.');
  }

  if (title) {
    const ok = await inPage(fill('title') + JSON.stringify(title) + ')');
    log(ok ? '제목 입력' : '제목 입력란을 찾지 못했습니다.', ok ? 'info' : 'warn');
  }

  for (const [kind, key, file, label] of [
    ['thumbnail', 'thumbnailFile', ep.thumbnail, '대표 이미지'],
    ['sns', 'snsFile', ep.sns, 'SNS 이미지']
  ]) {
    if (!file) continue;
    const found = await inPage(markFile(kind, key));
    if (found) {
      await setFiles(kind, [file]);
      // 첨부 직후 뜨는 "이미지 맞춤 설정" 창은 적용을 눌러 닫는다.
      const crop = await pressUntilGone(kw.cropConfirm, sel.cropConfirm, 8000);
      if (crop === 'stuck') throw new Error(label + ' 맞춤 설정 창이 닫히지 않았습니다.');
      log(label + ' 첨부' + (crop === 'closed' ? ', 맞춤 설정 적용' : ' (맞춤 설정 창 없음)'));
      await sleep(1000);
    } else {
      log(label + ' 입력란을 찾지 못했습니다.', 'warn');
    }
  }

  if (manuscript.multiple) {
    await inPage(markFile('manuscript', 'manuscriptFile'));
    await setFiles('manuscript', ep.images);
  } else {
    // 한 번에 한 장만 받는 입력란이면 순서대로 넣는다.
    for (const file of ep.images) {
      const again = await waitFor(markFile('manuscript', 'manuscriptFile'), 10000);
      if (!again) throw new Error('원고 입력란이 사라졌습니다: ' + path.basename(file));
      await setFiles('manuscript', [file]);
      await sleep(1500);
    }
  }
  log(`원고 ${ep.images.length}장 첨부, 전송 대기 중`);
  // 전송이 끝나면 뜨는 "이미지를 업로드했어요" 창을 닫는다.
  const done = await pressUntilGone(kw.uploadDone, sel.uploadDone, 30000 + ep.images.length * 6000);
  if (done === 'stuck') throw new Error('원고 업로드 완료 창이 닫히지 않았습니다.');
  log(done === 'closed' ? '원고 전송 완료, 안내 창 닫음' : '원고 전송 완료 창이 뜨지 않았습니다. 화면에서 원고를 확인해 주세요.', done === 'closed' ? 'info' : 'warn');
  await sleep(800);

  if (description) {
    const ok = await inPage(fill('description') + JSON.stringify(description) + ')');
    log(ok ? '설명 입력' : '설명 입력란을 찾지 못했습니다.', ok ? 'info' : 'warn');
  }
  if (author) {
    const ok = await inPage(fill('author') + JSON.stringify(author) + ')');
    log(ok ? '작가의 말 입력' : '작가의 말 입력란을 찾지 못했습니다.', ok ? 'info' : 'warn');
  }

  if (cfg.visibility && cfg.visibility !== 'keep') {
    const name = { SERVICE: '공개', ELIMINATE: '비공개' }[cfg.visibility] || cfg.visibility;
    const ok = await inPage(`nw.check(${JSON.stringify(cfg.visibility)})`);
    log(ok ? `공개 설정: ${name}` : '공개 설정을 고르지 못했습니다.', ok ? 'info' : 'warn');
  }
  if (cfg.autoAgree) {
    const ok = await inPage(`nw.check('agree')`);
    log(ok ? '가이드라인 동의 체크' : '가이드라인 동의 체크를 하지 못했습니다.', ok ? 'info' : 'warn');
  }

  if (!cfg.autoSubmit) {
    markStatus(ep.number, '입력 완료(등록 대기)');
    log(`${ep.number}화 입력을 마쳤습니다. 오른쪽 화면을 확인하고 등록 버튼을 직접 눌러 주세요.`, 'done');
    return;
  }

  const submitted = await inPage(`nw.click(${JSON.stringify(kw.submit)}, ${JSON.stringify(sel.submit)})`);
  if (!submitted) throw new Error('등록 버튼을 찾지 못했습니다. 화면에서 직접 눌러 주세요.');
  markStatus(ep.number, '등록 버튼 누름');
  log(`"${submitted}" 버튼을 눌렀습니다. 확인 창이 뜨면 화면에서 마무리해 주세요.`, 'done');
}

// ---------- IPC ----------

ipcMain.handle('config:get', () => getConfig());
ipcMain.handle('config:set', (_e, patch) => saveConfig(patch));

ipcMain.handle('root:pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  return saveConfig({ episodesRoot: r.filePaths[0] });
});

ipcMain.handle('episode:list', () => {
  const history = readJson(LOG_PATH, {});
  return listEpisodeDirs().map((e) => ({ number: e.number, name: e.name, status: history[e.number] || null }));
});

ipcMain.handle('episode:load', (_e, number) => {
  const ep = loadEpisode(number);
  if (!ep) return null;
  return {
    ...ep,
    images: ep.images.map((f) => path.basename(f)),
    thumbnail: ep.thumbnail && path.basename(ep.thumbnail),
    sns: ep.sns && path.basename(ep.sns)
  };
});

ipcMain.handle('upload:start', async (_e, payload) => {
  if (!guest) return { ok: false, error: '웹 화면이 아직 준비되지 않았습니다.' };
  if (busy) return { ok: false, error: '이미 작업 중입니다.' };
  busy = true;
  try {
    log('--- ' + payload.number + '화 시작');
    await runUpload(payload);
    return { ok: true };
  } catch (err) {
    log(err.message, 'error');
    return { ok: false, error: err.message };
  } finally {
    await saveDump();
    busy = false;
  }
});

ipcMain.handle('diagnose', async () => {
  if (!guest) return { ok: false, error: '웹 화면이 아직 준비되지 않았습니다.' };
  const data = await inPage('nw.dump()');
  fs.writeFileSync(DIAG_PATH, JSON.stringify(data, null, 2), 'utf8');
  log(`화면 구조를 저장했습니다: ${DIAG_PATH}`);
  return { ok: true, path: DIAG_PATH };
});

// ---------- 창 ----------

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 950,
    title: '네이버 웹툰 회차 업로드',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });
  win.setMenuBarVisibility(false);
  win.webContents.on('did-attach-webview', (_e, wc) => {
    guest = wc;
    wc.setWindowOpenHandler(({ url }) => {
      // 새 창으로 뜨는 링크는 같은 화면에서 연다.
      wc.loadURL(url).catch(() => {});
      return { action: 'deny' };
    });
  });
  win.loadFile('index.html');
}

app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|naver-webtoon-uploader)\/\S+/g, '');

app.whenReady().then(() => {
  const cfg = getConfig();
  if (!fs.existsSync(cfg.episodesRoot)) {
    try {
      fs.mkdirSync(cfg.episodesRoot, { recursive: true });
    } catch {}
  }
  createWindow();
});

app.on('window-all-closed', () => app.quit());
