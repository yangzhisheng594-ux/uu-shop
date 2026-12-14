/**
 * UU优选 · 数据备份工具（零依赖）
 *
 * 用法：
 *   node tools/backup.js                    # 备份到默认目录 .backups/
 *   BACKUP_DIR=/path/to/网盘同步目录 node tools/backup.js
 *   node tools/backup.js --verify           # 校验最近一份备份能否被 JSON.parse 且字段完整
 *   node tools/backup.js --list             # 列出已有备份
 *
 * 设计：
 * 1. 备份的是 server/data/db.json 的一致性快照（先读全量、校验，再写目标）；
 * 2. 目标目录可用 BACKUP_DIR 指向网盘同步目录，实现异地副本；
 * 3. 自动清理超过 KEEP 份的旧备份，避免撑爆磁盘；
 * 4. 校验失败直接非零退出，绝不写出"看起来成功但不能用"的备份。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.dirname(__dirname);
const DB_FILE = path.join(ROOT, 'server', 'data', 'db.json');
const BACKUP_DIR = process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.join(ROOT, '.backups');
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function stamp(d) {
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
        + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

/** 校验快照可用性：必须是合法 JSON，且含订单/用户/商品三个核心数组 */
function verifySnapshot(file) {
    const raw = fs.readFileSync(file, 'utf8');
    const db = JSON.parse(raw);
    if (!db || typeof db !== 'object') throw new Error('数据结构异常');
    const required = ['users', 'orders', 'products'];
    const missing = required.filter((k) => !Array.isArray(db[k]));
    if (missing.length) throw new Error('缺少核心字段：' + missing.join(','));
    return { size: Buffer.byteLength(raw), orders: db.orders.length, hash: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12) };
}

function listBackups() {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR)
        .filter((f) => /^db-\d{8}-\d{6}\.json$/.test(f))
        .sort()
        .map((f) => path.join(BACKUP_DIR, f));
}

function doBackup() {
    if (!fs.existsSync(DB_FILE)) {
        console.error('[backup] 数据文件不存在：' + DB_FILE);
        return false;
    }
    // 先在内存完成校验，失败则完全不落目标目录
    let info;
    try {
        info = verifySnapshot(DB_FILE);
    } catch (error) {
        console.error('[backup] 源数据校验失败，未创建备份：' + error.message);
        return false;
    }
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const target = path.join(BACKUP_DIR, 'db-' + stamp(new Date()) + '.json');
    const raw = fs.readFileSync(DB_FILE);
    const tmp = target + '.tmp';
    try {
        fs.writeFileSync(tmp, raw);
        // 复核刚写出的文件确实可解析
        verifySnapshot(tmp);
        fs.renameSync(tmp, target);
    } catch (error) {
        try { fs.unlinkSync(tmp); } catch (e) { /* 忽略清理失败 */ }
        console.error('[backup] 写出备份失败：' + error.message);
        return false;
    }
    const all = listBackups();
    // 清理旧备份，仅保留最近 KEEP 份
    if (all.length > KEEP) {
        all.slice(0, all.length - KEEP).forEach((f) => {
            try { fs.unlinkSync(f); } catch (e) { /* 忽略清理失败 */ }
        });
    }
    console.log('[backup] 成功 ' + path.basename(target)
        + ' 订单 ' + info.orders + ' 条 / ' + info.size + ' 字节 / sha256:' + info.hash
        + ' → ' + BACKUP_DIR);
    return true;
}

function doVerify() {
    const all = listBackups();
    if (!all.length) {
        console.error('[verify] 没有任何备份');
        return false;
    }
    let lastError = null;
    for (let i = all.length - 1; i >= 0; i--) {
        try {
            const info = verifySnapshot(all[i]);
            console.log('[verify] OK ' + path.basename(all[i]) + ' 订单 ' + info.orders + ' 条');
            return true;
        } catch (error) {
            lastError = error;
            console.error('[verify] 损坏 ' + path.basename(all[i]) + '：' + error.message);
        }
    }
    console.error('[verify] 所有备份都不可用：' + (lastError && lastError.message));
    return false;
}

function doList() {
    const all = listBackups();
    if (!all.length) {
        console.log('[list] 无备份');
        return;
    }
    all.forEach((f) => {
        const stat = fs.statSync(f);
        console.log(path.basename(f) + '  ' + stat.size + ' 字节  ' + stat.mtime.toISOString());
    });
}

// 仅作为命令行直接运行时才执行动作；被 require 时不产生副作用
if (require.main === module) {
    const arg = process.argv[2];
    let ok = true;
    if (arg === '--verify') ok = doVerify();
    else if (arg === '--list') doList();
    else ok = doBackup();
    if (!ok) process.exit(1);
}

module.exports = { verifySnapshot, listBackups, doBackup, doVerify, BACKUP_DIR, DB_FILE };
