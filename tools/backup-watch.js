/**
 * UU优选 · 定时备份守护（零依赖）
 *
 * 用法：
 *   node tools/backup-watch.js                    # 每 6 小时备份一次
 *   BACKUP_INTERVAL_MS=3600000 node tools/backup-watch.js
 *   BACKUP_DIR=/path/to/网盘同步目录 node tools/backup-watch.js
 *
 * 行为：
 * 1. 启动立即备份一次，确认备份链路可用；
 * 2. 每隔 INTERVAL 备份一次，失败只记日志、不退出；
 * 3. 每 24 小时校验一次最近的备份是否可解析；
 * 4. SIGINT/SIGTERM 优雅退出，退出前再备份一次。
 *
 * 生产建议用进程管理器（pm2 / systemd）拉起，崩溃自动重启。
 */
const { doBackup, doVerify, BACKUP_DIR } = require('./backup');

const INTERVAL = Math.max(60 * 1000, Number(process.env.BACKUP_INTERVAL_MS) || 6 * 3600 * 1000);
const VERIFY_EVERY = 24 * 3600 * 1000;

function pad(n) { return n < 10 ? '0' + n : '' + n; }
function ts() {
    const d = new Date();
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

console.log('[watch] 启动 备份目录=' + BACKUP_DIR + ' 间隔=' + (INTERVAL / 60000) + ' 分钟');

let failures = 0;
function runBackup(reason) {
    console.log('[watch] ' + ts() + ' 触发备份（' + reason + '）');
    const ok = doBackup();
    failures = ok ? 0 : failures + 1;
    if (failures >= 3) {
        console.error('[watch] 连续 ' + failures + ' 次备份失败，请立即检查磁盘与数据源');
    }
}

// 启动即备份
runBackup('启动');

const backupTimer = setInterval(() => runBackup('定时'), INTERVAL);
const verifyTimer = setInterval(() => {
    console.log('[watch] ' + ts() + ' 例行校验备份');
    doVerify();
}, VERIFY_EVERY);

function shutdown(signal) {
    console.log('[watch] 收到 ' + signal + '，退出前最后备份一次');
    clearInterval(backupTimer);
    clearInterval(verifyTimer);
    runBackup('退出前');
    process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
