// 다시 빌드하면 dist 폴더가 지워지므로, 실행 파일 쪽에서 바뀐 설정과 기록을 먼저 가져온다.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'NaverWebtoonUploader-win32-x64');
for (const name of ['config.json', 'uploaded.json']) {
  const src = path.join(out, name);
  const dst = path.join(root, name);
  if (!fs.existsSync(src)) continue;
  if (!fs.existsSync(dst) || fs.statSync(src).mtimeMs > fs.statSync(dst).mtimeMs) {
    fs.copyFileSync(src, dst);
    console.log('kept', name);
  }
}
