const $ = (id) => document.getElementById(id);
const view = $('view');
let config = null;
let loadTimer = null;

function addLog({ message, level, time }) {
  const row = document.createElement('div');
  row.className = 'lv-' + (level || 'info');
  const t = document.createElement('time');
  t.textContent = new Date(time || Date.now()).toLocaleTimeString('ko-KR', { hour12: false });
  row.append(t, document.createTextNode(message));
  $('log').append(row);
  $('log').scrollTop = $('log').scrollHeight;
}

function manageUrl() {
  return config.manageUrl.replace('{titleId}', config.titleId);
}

async function refreshList() {
  const list = await window.api.listEpisodes();
  const box = $('episodeList');
  box.textContent = '';
  for (const ep of list) {
    const chip = document.createElement('span');
    chip.className = 'chip' + (ep.status ? ' done' : '');
    chip.textContent = ep.number + '화';
    chip.title = ep.status ? `${ep.status.status} (${ep.status.at.slice(0, 16).replace('T', ' ')})` : ep.name;
    chip.onclick = () => {
      $('number').value = ep.number;
      loadEpisode();
    };
    box.append(chip);
  }
  if (list.length === 0) box.textContent = '숫자가 들어간 회차 폴더가 없습니다.';
}

async function loadEpisode() {
  const n = parseInt($('number').value, 10);
  const info = $('episodeInfo');
  info.className = 'info';
  if (!n) {
    info.textContent = '회차 번호를 입력하면 폴더 내용을 불러옵니다.';
    return;
  }
  const ep = await window.api.loadEpisode(n);
  if (!ep) {
    info.className = 'info bad';
    info.textContent = `${n}화 폴더가 없습니다.`;
    return;
  }
  $('title').value = ep.title;
  $('description').value = ep.description;
  $('author').value = ep.author;
  const lines = [
    `폴더: ${ep.name}`,
    `원고 ${ep.images.length}장` + (ep.images.length ? ` (${ep.images[0]} ~ ${ep.images[ep.images.length - 1]})` : ''),
    `대표 이미지: ${ep.thumbnail || '없음'}`,
    `SNS 이미지: ${ep.sns || '없음'}`
  ];
  if (ep.status) lines.push(`이전 기록: ${ep.status.status}`);
  info.textContent = lines.join('\n');
  info.style.whiteSpace = 'pre-line';
  if (ep.images.length === 0) info.className = 'info bad';
}

async function init() {
  config = await window.api.getConfig();
  $('rootPath').textContent = config.episodesRoot;
  $('autoSubmit').checked = !!config.autoSubmit;
  $('visibility').value = config.visibility || 'keep';
  $('autoAgree').checked = !!config.autoAgree;
  $('visibility').onchange = async () => {
    config = await window.api.setConfig({ visibility: $('visibility').value });
  };
  $('autoAgree').onchange = async () => {
    config = await window.api.setConfig({ autoAgree: $('autoAgree').checked });
  };
  view.src = manageUrl();
  await refreshList();

  window.api.onLog(addLog);

  $('pickRoot').onclick = async () => {
    const next = await window.api.pickRoot();
    if (!next) return;
    config = next;
    $('rootPath').textContent = config.episodesRoot;
    await refreshList();
    loadEpisode();
  };
  $('refresh').onclick = async () => {
    await refreshList();
    loadEpisode();
  };
  $('number').oninput = () => {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(loadEpisode, 250);
  };
  $('autoSubmit').onchange = async () => {
    config = await window.api.setConfig({ autoSubmit: $('autoSubmit').checked });
  };

  $('upload').onclick = async () => {
    const number = parseInt($('number').value, 10);
    if (!number) {
      addLog({ message: '회차 번호를 입력해 주세요.', level: 'warn' });
      return;
    }
    $('upload').disabled = true;
    $('upload').textContent = '진행 중…';
    try {
      await window.api.upload({
        number,
        title: $('title').value.trim(),
        description: $('description').value.trim(),
        author: $('author').value.trim()
      });
    } finally {
      $('upload').disabled = false;
      $('upload').textContent = '업로드';
      refreshList();
    }
  };

  $('diagnose').onclick = () => window.api.diagnose();
  $('goManage').onclick = () => view.loadURL(manageUrl());
  $('back').onclick = () => view.canGoBack() && view.goBack();
  $('reload').onclick = () => view.reload();
  $('url').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    const v = $('url').value.trim();
    if (v) view.loadURL(/^https?:\/\//.test(v) ? v : 'https://' + v);
  };
  const syncUrl = (e) => {
    if (e.isMainFrame === false) return;
    $('url').value = view.getURL();
  };
  view.addEventListener('did-navigate', syncUrl);
  view.addEventListener('did-navigate-in-page', syncUrl);
}

init();
