// 빌드한 실행 파일 옆에 이 PC의 설정과 업로드 기록을 복사한다.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'NaverWebtoonUploader-win32-x64');
for (const name of ['config.json', 'uploaded.json']) {
  const src = path.join(root, name);
  if (fs.existsSync(src) && fs.existsSync(out)) {
    fs.copyFileSync(src, path.join(out, name));
    console.log('copied', name);
  }
}
