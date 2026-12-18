/**
 * 持久层：JSON 文件 + 原子写 + 备份回滚
 * 设计要点：
 * 1. 写入走「临时文件 → fsync → rename」，避免进程中断导致半文件；
 * 2. 每次落盘前保留一份 .bak，启动时主文件损坏自动回退；
 * 3. mutate() 同步执行，Node 单线程下天然串行，失败回滚内存快照。
 * 生产环境应替换为 SQLite / PostgreSQL，本层已把存储细节隔离在文件内。
 */
const fs = require('fs');
const path = require('path');

function createStore(options) {
    const dataDir = options.dataDir;
    const seed = options.seed;
    const file = path.join(dataDir, 'db.json');
    const tmp = file + '.tmp';
    const bak = file + '.bak';

    function ensureDir() {
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    }

    function readJson(target) {
        const raw = fs.readFileSync(target, 'utf8');
        const value = JSON.parse(raw);
        if (!value || typeof value !== 'object') throw new Error('数据结构异常');
        return value;
    }

    function normalize(value) {
        const db = value;
        if (!Array.isArray(db.users) || !Array.isArray(db.orders)) throw new Error('数据字段缺失');
        if (!Array.isArray(db.products) || db.products.length === 0) db.products = seed.products;
        if (!Array.isArray(db.sessions)) db.sessions = [];
        if (!Array.isArray(db.idempotency)) db.idempotency = [];
        if (!Array.isArray(db.tasks)) db.tasks = [];
        if (!Array.isArray(db.logs)) db.logs = [];
        if (!Array.isArray(db.aiSessions)) db.aiSessions = [];
        return db;
    }

    function load() {
        ensureDir();
        if (fs.existsSync(file)) {
            try {
                return normalize(readJson(file));
            } catch (error) {
                // 主文件损坏：尝试备份，再退回种子数据
                if (fs.existsSync(bak)) {
                    try {
                        const restored = normalize(readJson(bak));
                        fs.copyFileSync(bak, file);
                        console.warn('[store] db.json 损坏，已从备份恢复');
                        return restored;
                    } catch (backupError) {
                        // 主备文件都损坏：绝不静默重建种子（会凭空抹掉全部历史订单）
                        throw new Error('数据文件与其备份均损坏，拒绝启动以避免丢失历史订单');
                    }
                } else {
                    throw new Error('db.json 损坏且无可用备份，拒绝启动以避免丢失历史订单');
                }
            }
        }
        const fresh = normalize(JSON.parse(JSON.stringify(seed)));
        write(fresh);
        return fresh;
    }

    function write(value) {
        const body = JSON.stringify(value, null, 2);
        const fd = fs.openSync(tmp, 'w');
        try {
            fs.writeSync(fd, body);
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
        if (fs.existsSync(file)) fs.copyFileSync(file, bak);
        fs.renameSync(tmp, file);
    }

    let db = load();

    return {
        get db() {
            return db;
        },
        /** 同步事务：成功落盘，失败回滚内存 */
        mutate(fn) {
            const snapshot = JSON.stringify(db);
            let result;
            try {
                result = fn(db);
                write(db);
                return result;
            } catch (error) {
                db = JSON.parse(snapshot);
                throw error;
            }
        },
        reload() {
            db = load();
            return db;
        },
        /** 健康检查用：探测数据目录是否可写 */
        canWrite() {
            try {
                ensureDir();
                const probe = path.join(dataDir, '.writable');
                fs.writeFileSync(probe, 'ok');
                fs.unlinkSync(probe);
                return true;
            } catch (error) {
                return false;
            }
        },
        file,
    };
}

module.exports = { createStore };
