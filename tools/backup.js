/**
 * UU优选 · SQLite 数据备份工具（零依赖，Node 22）
 *
 * 用法：
 *   node tools/backup.js                    # 备份到默认目录 .backups/
 *   BACKUP_DIR=/path/to/网盘同步目录 node tools/backup.js
 *   node tools/backup.js --verify           # 校验最近一份备份完整性
 *   node tools/backup.js --list             # 列出已有备份
 *
 * 设计：用 SQLite `VACUUM INTO` 生成一致性快照（在线安全），随后做 integrity_check 与核心表校验。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.dirname(__dirname);
const DB_FILE = process.env.UU_DB_FILE || path.join(ROOT, 'server', 'data', 'uu.db');
const BACKUP_DIR = process.env.BACKUP_DIR
    ? path.resolve(process.env.BACKUP_DIR)
    : path.join(ROOT, '.backups');
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 14);

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function stamp(d) {
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
        + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

/** 校验快照：integral_check ok + 核心集合表存在且可读 */
function verifySnapshot(file) {
    if (!fs.existsSync(file)) throw new Error('备份文件不存在');
    const conn = new DatabaseSync(file, { readOnly: true });
    try {
        const integrity = conn.prepare('PRAGMA integrity_check').get();
        const result = integrity ? Object.values(integrity)[0] : '';
        if (String(result).toLowerCase() !== 'ok') throw new Error('完整性检查失败：' + result);
        const counts = {};
        for (const name of ['users', 'orders', 'products']) {
            const row = conn.prepare(`SELECT COUNT(*) AS n FROM col_${name}`).get();
            counts[name] = row ? Number(row.n) : 0;
            if (counts[name] <= 0 && name !== 'orders') throw new Error('缺少核心数据表：' + name);
        }
        const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12);
        return { size: fs.statSync(file).size, orders: counts.orders, hash };
    } finally {
        conn.close();
    }
}

function listBackups() {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR)
        .filter((f) => /^uu-\d{8}-\d{6}\.db$/.test(f))
        .sort()
        .map((f) => path.join(BACKUP_DIR, f));
}

function doBackup() {
    if (!fs.existsSync(DB_FILE)) {
        console.error('[backup] 数据库不存在：' + DB_FILE + '（请先启动一次后端完成 dev db.json → uu.db 迁移）');
        return false;
    }
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const target = path.join(BACKUP_DIR, 'uu-' + stamp(new Date()) + '.db');
    if (fs.existsSync(target)) fs.unlinkSync(target);
    let info;
    try {
        const conn = new DatabaseSync(DB_FILE);
        try { conn.exec('PRAGMA busy_timeout = 5000'); conn.exec("VACUUM INTO '" + target.replace(/'/g, "''") + "'"); }
        finally { conn.close(); }
        info = verifySnapshot(target);
    } catch (error) {
        try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch (e) { /* 忽略清理失败 */ }
        console.error('[backup] 备份失败：' + error.message);
        return false;
    }
    const all = listBackups();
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

if (require.main === module) {
    const arg = process.argv[2];
    let ok = true;
    if (arg === '--verify') ok = doVerify();
    else if (arg === '--list') ok = doList();
    else ok = doBackup();
    if (!ok) process.exit(1);
}

module.exports = { verifySnapshot, listBackups, doBackup, doVerify, BACKUP_DIR, DB_FILE };