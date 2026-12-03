/**
 * 构建 server/public：把运营后台与跑腿端预览合并进后端目录，
 * 这样一次部署即可同源提供页面 + API（小程序/手机浏览器都能直接访问）。
 * 用法：node tools/build-public.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'server', 'public');

const TARGETS = [
    { from: path.join(ROOT, 'admin-web'), to: path.join(OUT, 'admin') },
    { from: path.join(ROOT, 'runner-preview'), to: path.join(OUT, 'runner') },
];

function copyDir(from, to) {
    fs.rmSync(to, { recursive: true, force: true });
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const src = path.join(from, entry.name);
        const dst = path.join(to, entry.name);
        if (entry.isDirectory()) copyDir(src, dst);
        else if (entry.isFile()) fs.copyFileSync(src, dst);
    }
}

let total = 0;
for (const t of TARGETS) {
    if (!fs.existsSync(t.from)) {
        console.error('缺少目录：' + t.from);
        process.exit(1);
    }
    copyDir(t.from, t.to);
    const count = (function walk(dir) {
        return fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => {
            const p = path.join(dir, e.name);
            return n + (e.isDirectory() ? walk(p) : 1);
        }, 0);
    })(t.to);
    total += count;
    console.log('已复制 ' + path.basename(t.from) + ' → ' + path.relative(ROOT, t.to) + '（' + count + ' 个文件）');
}
console.log('共 ' + total + ' 个文件，输出目录：' + path.relative(ROOT, OUT));
