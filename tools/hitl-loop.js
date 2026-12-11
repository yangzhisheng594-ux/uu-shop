/**
 * UU优选 · HITL QA 循环
 *
 * 职责：运行确定性检测 → 生成候选问题队列 → 等待人工批准修复 → 重新检测。
 * 边界：本脚本不会自动修改业务代码；所有修复必须由人工写入 approvals 文件。
 *
 * 用法：
 *   node tools/hitl-loop.js scan
 *   node tools/hitl-loop.js apply
 *   node tools/hitl-loop.js watch --max-rounds 20 --interval 30
 *
 * approvals 文件：tools/qa-approvals.json
 * [
 *   {
 *     "id": "B001",
 *     "approvedBy": "yzs",
 *     "patch": "tools/patches/B001.fix.json"
 *   }
 * ]
 *
 * patch 文件：
 * {
 *   "file": "miniprogram/utils/shop.js",
 *   "from": "旧片段（必须唯一）",
 *   "to": "新片段"
 * }
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const REPORT = path.join(__dirname, 'qa-report.json');
const APPROVALS = path.join(__dirname, 'qa-approvals.json');
const BACKUP_DIR = path.join(__dirname, 'qa-backups');

const CHECKS = [
    { name: 'config', cmd: 'node', args: ['--check', 'miniprogram/app.js'] },
    { name: 'shop-data', cmd: 'node', args: ['tools/test_shop.js'] },
    { name: 'server-api', cmd: 'node', args: ['server/test.js'] },
    { name: 'static', cmd: 'python', args: ['tools/validate.py'] },
    { name: 'theme', cmd: 'node', args: ['tools/check-theme.js'] },
    { name: 'fingerprint', cmd: 'node', args: [skillScript('scan-fingerprints.js'), ROOT, '--json'] },
    { name: 'dead-fields', cmd: 'node', args: [skillScript('check-dead-fields.js'), ROOT] },
];

function skillScript(name) {
    const home = process.env.HOME || process.env.USERPROFILE || '';
    return path.join(home, '.workbuddy', 'skills', 'miniprogram-security-audit', 'scripts', name);
}

function run(cmd, args) {
    const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    return {
        cmd: [cmd].concat(args).join(' '),
        status: r.status === null ? 'error' : r.status,
        signal: r.signal || null,
        stdout: (r.stdout || '').slice(-20000),
        stderr: (r.stderr || '').slice(-20000),
        error: r.error ? r.error.message : '',
    };
}

function readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

function now() { return new Date().toISOString(); }

function scan() {
    const results = CHECKS.map((check) => {
        const r = run(check.cmd, check.args);
        r.name = check.name;
        r.ok = r.status === 0;
        return r;
    });
    const report = {
        generatedAt: now(),
        gitHead: run('git', ['rev-parse', '--short', 'HEAD']).stdout.trim(),
        failures: results.filter((r) => !r.ok).map((r) => ({
            check: r.name,
            status: r.status,
            error: r.error,
            stdoutTail: r.stdout.split('\n').slice(-30).join('\n'),
            stderrTail: r.stderr.split('\n').slice(-30).join('\n'),
        })),
        checks: results.map((r) => ({ name: r.name, status: r.status, ok: r.ok, cmd: r.cmd })),
    };
    writeJson(REPORT, report);
    return report;
}

function fail(message) {
    console.error('[hitl] ' + message);
    process.exit(1);
}

function applyApproved() {
    const approvals = readJson(APPROVALS, []);
    if (!Array.isArray(approvals) || approvals.length === 0) {
        console.log('[hitl] 没有已批准修复（tools/qa-approvals.json 为空或不存在）');
        return false;
    }

    let applied = 0;
    for (const approval of approvals) {
        if (!approval || !approval.approvedBy || !approval.patch) {
            console.log('[hitl] 跳过无效批准项：缺少 approvedBy 或 patch');
            continue;
        }
        const patchPath = path.resolve(ROOT, approval.patch);
        const patch = readJson(patchPath, null);
        if (!patch || typeof patch.file !== 'string' || typeof patch.from !== 'string' || typeof patch.to !== 'string') {
            console.log('[hitl] 跳过无效补丁：' + approval.patch);
            continue;
        }

        const target = path.resolve(ROOT, patch.file);
        if (!target.startsWith(ROOT + path.sep)) fail('补丁路径越界：' + patch.file);
        if (!fs.existsSync(target)) fail('补丁目标不存在：' + patch.file);

        const original = fs.readFileSync(target, 'utf8');
        const occurrences = original.split(patch.from).length - 1;
        if (occurrences !== 1) fail('补丁片段必须唯一，实际出现 ' + occurrences + ' 次：' + patch.file);

        const stamp = Date.now();
        const backup = path.join(BACKUP_DIR, (approval.id || 'patch') + '-' + stamp + '-' + path.basename(target));
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.writeFileSync(backup, original, 'utf8');

        fs.writeFileSync(target, original.replace(patch.from, patch.to), 'utf8');
        const report = scan();
        if (report.failures.length > 0) {
            fs.writeFileSync(target, original, 'utf8');
            fail('补丁 ' + (approval.id || 'unknown') + ' 未通过检测，已回滚；见 tools/qa-report.json');
        }

        applied += 1;
        console.log('[hitl] 已应用并验证：' + (approval.id || approval.patch) + '，备份：' + path.relative(ROOT, backup));
    }

    const remaining = approvals.filter((a) => !a || !a.approvedBy || !a.patch);
    writeJson(APPROVALS, remaining);
    return applied > 0;
}

function watch(maxRounds, intervalMs) {
    let round = 0;
    while (round < maxRounds) {
        round += 1;
        console.log('\n[hitl] === 第 ' + round + '/' + maxRounds + ' 轮 ===');
        const report = scan();
        console.log('[hitl] 检测失败：' + report.failures.length + ' / ' + report.checks.length);
        report.failures.forEach((f) => console.log('  - ' + f.check + ' (' + f.status + ')'));
        if (report.failures.length === 0) {
            console.log('[hitl] 当前门禁全绿，等待下一轮');
        } else {
            applyApproved();
        }
        if (round < maxRounds && intervalMs > 0) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, intervalMs);
        }
    }
}

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    if (i < 0) return fallback;
    return process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

const mode = process.argv[2] || 'scan';
if (mode === 'scan') {
    const report = scan();
    console.log('[hitl] 检测失败：' + report.failures.length + ' / ' + report.checks.length);
    console.log('[hitl] 报告：' + path.relative(ROOT, REPORT));
    process.exit(report.failures.length ? 1 : 0);
} else if (mode === 'apply') {
    applyApproved();
} else if (mode === 'watch') {
    watch(Number(arg('--max-rounds', '20')), Number(arg('--interval', '30')) * 1000);
} else {
    fail('未知模式：' + mode + '（可用：scan / apply / watch）');
}
