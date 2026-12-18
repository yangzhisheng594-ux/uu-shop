/**
 * 持久层：SQLite（Node 22 内置 node:sqlite，零额外依赖）+ 事务写入
 *
 * 设计取舍：
 * 1. 业务对象仍保持原数组结构，集合按行存进 SQLite 表，避免大改所有业务路由；
 * 2. 每次 mutate() 在单个 SQLite 事务里重写变更后的集合，失败整体回滚；
 * 3. 首次启动若存在旧 db.json 会自动迁移进 uu.db，旧文件保留不删；
 * 4. WAL 模式 + synchronous=NORMAL，读写不互相阻塞，备份用 tools/backup.js（VACUUM INTO）。
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const COLLECTIONS = [
    'users', 'products', 'orders', 'sessions', 'idempotency', 'tasks', 'logs',
    'aiSessions', 'aiChats', 'aiTickets', 'aiFaqs',
];

function createStore(options) {
    const dataDir = options.dataDir;
    const seed = options.seed;
    const legacyFile = path.join(dataDir, 'db.json');
    const dbFile = options.dbFile || process.env.UU_DB_FILE || path.join(dataDir, 'uu.db');
    const allowLegacyMigration = !options.dbFile && !process.env.UU_DB_FILE;

    function ensureDir() {
        const dir = path.dirname(dbFile);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    }

    function normalize(value) {
        const db = value;
        if (!Array.isArray(db.users) || !Array.isArray(db.orders)) throw new Error('数据字段缺失');
        if (!Array.isArray(db.products) || db.products.length === 0) db.products = JSON.parse(JSON.stringify(seed.products || []));
        if (!Array.isArray(db.sessions)) db.sessions = [];
        if (!Array.isArray(db.idempotency)) db.idempotency = [];
        if (!Array.isArray(db.tasks)) db.tasks = [];
        if (!Array.isArray(db.logs)) db.logs = [];
        if (!Array.isArray(db.aiSessions)) db.aiSessions = [];
        if (!Array.isArray(db.aiChats)) db.aiChats = [];
        if (!Array.isArray(db.aiTickets)) db.aiTickets = [];
        if (!Array.isArray(db.aiFaqs)) db.aiFaqs = JSON.parse(JSON.stringify(seed.aiFaqs || []));
        return db;
    }

    function readLegacyJson() {
        const raw = fs.readFileSync(legacyFile, 'utf8');
        const value = JSON.parse(raw);
        if (!value || typeof value !== 'object') throw new Error('数据结构异常');
        return value;
    }

    ensureDir();
    const conn = new DatabaseSync(dbFile);
    conn.exec('PRAGMA journal_mode = WAL');
    conn.exec('PRAGMA synchronous = NORMAL');
    conn.exec('PRAGMA busy_timeout = 5000');
    conn.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    for (const name of COLLECTIONS) {
        conn.exec(`CREATE TABLE IF NOT EXISTS col_${name} (pos INTEGER PRIMARY KEY, doc TEXT NOT NULL)`);
    }

    const hasMeta = () => {
        const row = conn.prepare("SELECT value FROM meta WHERE key = 'initialized'").get();
        return !!row;
    };

    function save(db) {
        conn.exec('BEGIN IMMEDIATE');
        try {
            for (const name of COLLECTIONS) {
                conn.exec(`DELETE FROM col_${name}`);
                const rows = Array.isArray(db[name]) ? db[name] : [];
                const stmt = conn.prepare(`INSERT INTO col_${name} (pos, doc) VALUES (?, ?)`);
                for (let i = 0; i < rows.length; i++) stmt.run(i, JSON.stringify(rows[i]));
            }
            const metaStmt = conn.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
            for (const key of Object.keys(db)) {
                if (COLLECTIONS.includes(key)) continue;
                metaStmt.run(key, JSON.stringify(db[key]));
            }
            metaStmt.run('initialized', '1');
            conn.exec('COMMIT');
        } catch (error) {
            try { conn.exec('ROLLBACK'); } catch (rollbackError) { /* 忽略回滚失败 */ }
            throw error;
        }
    }

    function loadFromSqlite() {
        const db = {};
        for (const name of COLLECTIONS) {
            const rows = conn.prepare(`SELECT doc FROM col_${name} ORDER BY pos`).all();
            db[name] = rows.map((row) => JSON.parse(row.doc));
        }
        const metaRows = conn.prepare('SELECT key, value FROM meta').all();
        for (const row of metaRows) {
            if (row.key === 'initialized') continue;
            try { db[row.key] = JSON.parse(row.value); } catch (error) { /* 忽略坏 meta */ }
        }
        return normalize(db);
    }

    function load() {
        if (hasMeta()) return loadFromSqlite();
        if (allowLegacyMigration && fs.existsSync(legacyFile)) {
            try {
                const legacy = normalize(readLegacyJson());
                save(legacy);
                console.log('[store] 已从 db.json 迁移到 SQLite：' + dbFile + '（旧文件保留）');
                return legacy;
            } catch (error) {
                throw new Error('db.json 读取失败且无法迁移到 SQLite：' + error.message);
            }
        }
        const fresh = normalize(JSON.parse(JSON.stringify(seed)));
        save(fresh);
        return fresh;
    }

    let db = load();

    return {
        get db() {
            return db;
        },
        /** 同步事务：成功写入 SQLite，失败回滚内存与数据库 */
        mutate(fn) {
            const snapshot = JSON.stringify(db);
            let result;
            try {
                result = fn(db);
                save(db);
                return result;
            } catch (error) {
                db = JSON.parse(snapshot);
                throw error;
            }
        },
        reload() {
            db = loadFromSqlite();
            return db;
        },
        /** 健康检查用：探测 SQLite 是否可写 */
        canWrite() {
            try {
                conn.exec('BEGIN IMMEDIATE');
                conn.exec('ROLLBACK');
                return true;
            } catch (error) {
                return false;
            }
        },
        close() {
            try { conn.close(); } catch (error) { /* 忽略关闭失败 */ }
        },
        file: dbFile,
        engine: 'sqlite',
    };
}

module.exports = { createStore, COLLECTIONS };