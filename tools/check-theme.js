/**
 * 主题一致性检查：确认三端只使用 docs/08-视觉系统.md 定义的色值。
 * 用法：node tools/check-theme.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs', '08-视觉系统.md');

const PALETTE = new Set([
  '#FFFFFF', '#4054A8', '#35468D', '#2A3872', '#EEF1FA', '#DCE3F3', '#B9C6E6', '#2E3D78',
  '#161A20', '#4E5664', '#6B7482', '#9AA1AD', '#E7EAEF', '#D6DBE3', '#F5F7FA', '#EFF1F5',
  '#1F7A52', '#E8F4EE', '#C6E3D4', '#9A6700', '#FFF6E6', '#F1DDB2',
  '#C0392B', '#FDEEEC', '#F3C9C4', '#3E6B82', '#EAF1F5', '#C8DCE7',
]);

const TARGETS = ['miniprogram', 'runner-miniprogram', 'admin-web', 'runner-preview'];
const EXTS = /\.(wxss|wxml|css|html|json)$/;
const SKIP = new Set(['node_modules', 'public', 'data', '.git']);

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.isFile() && EXTS.test(entry.name)) out.push(p);
  }
}

let failed = 0;
if (!fs.existsSync(DOCS)) {
  console.error('缺少 docs/08-视觉系统.md');
  process.exit(1);
}

let files = 0;
let colors = 0;
for (const base of TARGETS) {
  const list = [];
  walk(path.join(ROOT, base), list);
  for (const file of list) {
    const text = fs.readFileSync(file, 'utf8');
    const found = text.match(/#[0-9A-Fa-f]{6}/g) || [];
    files++;
    for (const raw of found) {
      colors++;
      const color = raw.toUpperCase();
      if (color === '#FFFFFF') continue;
      if (!PALETTE.has(color)) {
        console.error('非色板色值 ' + raw + ' → ' + path.relative(ROOT, file));
        failed++;
      }
    }
  }
}

if (failed) {
  console.error('主题检查失败：' + failed + ' 处非色板色值');
  process.exit(1);
}
console.log('主题检查通过：' + files + ' 个文件 / ' + colors + ' 处色值，全部在色板内');
