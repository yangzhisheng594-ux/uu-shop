/**
 * UU优选 统一后端
 * 启动：node server/index.js（PORT 覆盖端口，DEMO_AUTH=0 关闭演示登录）
 *
 * 结构：
 *   lib/store.js   持久化：原子写 + 备份回滚
 *   lib/auth.js    鉴权：opaque 会话 + 哈希存储 + 微信登录
 *   lib/domain.js  领域：状态机与权限矩阵（单一事实来源）
 *   lib/guard.js   基础设施：错误类型、限流、请求解析、日志
 *   index.js       路由装配
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 轻量 .env 加载：零依赖，已有环境变量优先（测试可用 UU_SKIP_DOTENV=1 跳过）
function loadDotEnv(file) {
    if (!fs.existsSync(file)) return;
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
        if (!m || line.trim().startsWith('#') || process.env[m[1]] !== undefined) continue;
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
}
if (process.env.UU_SKIP_DOTENV !== '1') loadDotEnv(path.join(__dirname, '.env'));

const { createStore } = require('./lib/store');
const { createAuth, hashPassword, verifyPassword } = require('./lib/auth');
const domain = require('./lib/domain');
const guard = require('./lib/guard');
const { createMonitor } = require('./lib/monitor');
const { createNotifier } = require('./lib/notifier');
const { createAiService } = require('./lib/ai');
const { createAiAdmin } = require('./lib/ai-admin');

const { ROLES, STATES, FLOW, STATUS_TEXT, REJECT_ALLOWED, REMIND_ALLOWED, canTransition, canViewOrder, toCents, toYuan } = domain;
const { HttpError, badRequest, unauthorized, forbidden, notFound, conflict, readBody, send, accessLog, corsHeaders } = guard;

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 8787;
const IS_PROD = process.env.NODE_ENV === 'production';
// 生产环境强制关闭演示登录与固定令牌，避免任何角色换 token 提权
const DEMO_AUTH = !IS_PROD && process.env.DEMO_AUTH !== '0';

const WINDOWS = [
    { id: 'noon', label: '午间配送', time: '11:00 - 12:00', start: 660, end: 720 },
    { id: 'evening', label: '晚间配送', time: '18:00 - 19:00', start: 1080, end: 1140 },
    { id: 'night', label: '夜间配送', time: '22:00 - 22:30', start: 1320, end: 1350 },
];

const SEED_PRODUCTS = [
    { id: 'water', categoryId: 'drinks', name: '矿泉水', spec: '550ml / 瓶', price: 2, image: '' },
    { id: 'milk', categoryId: 'drinks', name: '纯牛奶', spec: '250ml / 盒', price: 6, image: '' },
    { id: 'tea', categoryId: 'drinks', name: '冰红茶', spec: '500ml / 瓶', price: 4, image: '' },
    { id: 'lemon', categoryId: 'drinks', name: '柠檬茶', spec: '500ml / 瓶', price: 5, image: '' },
    { id: 'chips', categoryId: 'snacks', name: '原味薯片', spec: '70g / 袋', price: 7, image: '' },
    { id: 'chocolate', categoryId: 'snacks', name: '黑巧克力', spec: '60g / 块', price: 9, image: '' },
    { id: 'biscuits', categoryId: 'snacks', name: '苏打饼干', spec: '100g / 包', price: 5, image: '' },
    { id: 'nori', categoryId: 'snacks', name: '即食海苔', spec: '20g / 包', price: 6, image: '' },
    { id: 'bread', categoryId: 'fresh', name: '手撕面包', spec: '当日 / 个', price: 8, image: '' },
    { id: 'riceball', categoryId: 'fresh', name: '饭团', spec: '即食 / 个', price: 6, image: '' },
    { id: 'tissue', categoryId: 'daily', name: '抽纸', spec: '3 层 100 抽', price: 5, image: '' },
    { id: 'pen', categoryId: 'daily', name: '中性笔', spec: '0.5mm 黑色', price: 3, image: '' },
];

const SEED_USERS = [
    { id: 'u_admin', name: '平台管理员', role: ROLES.ADMIN, phone: '13800000000', token: 'token-admin' },
    { id: 'u_ops', name: '运营小周', role: ROLES.OPERATOR, phone: '13800000001', token: 'token-ops' },
    { id: 'u_buyer', name: '代购员小陈', role: ROLES.BUYER, phone: '13800000002', token: 'token-buyer' },
    { id: 'u_runner', name: '跑腿员小李', role: ROLES.RUNNER, phone: '13800000003', token: 'token-runner' },
    { id: 'u_customer', name: '测试顾客', role: ROLES.CUSTOMER, phone: '13900000000', token: 'token-customer' },
];

let FAQ_SEED = [];
try {
    FAQ_SEED = JSON.parse(fs.readFileSync(path.join(ROOT, 'ai-faq-seed.json'), 'utf8'));
    if (!Array.isArray(FAQ_SEED)) FAQ_SEED = [];
} catch (error) {
    FAQ_SEED = [];
}

const store = createStore({
    dataDir: DATA_DIR,
    seed: {
        users: SEED_USERS,
        products: SEED_PRODUCTS,
        orders: [],
        tasks: [],
        logs: [],
        sessions: [],
        idempotency: [],
        aiSessions: [],
        aiChats: [],
        aiTickets: [],
        aiFaqs: FAQ_SEED,
    },
});

// 值班账号：从环境变量注入；未配置密码则不创建，避免默认弱口令
function ensureDutyAccounts() {
    const defs = [
        { account: String(process.env.DUTY_ACCOUNT_1 || '').trim(), password: String(process.env.DUTY_PASSWORD_1 || ''), role: ROLES.DUTY },
        { account: String(process.env.DUTY_ACCOUNT_2 || '').trim(), password: String(process.env.DUTY_PASSWORD_2 || ''), role: ROLES.ADMIN },
    ].filter((d) => d.account && d.password);
    if (!defs.length) return;
    store.mutate((db) => {
        for (const d of defs) {
            const phone = /^1[3-9]\d{9}$/.test(d.account) ? d.account : '';
            const displayName = d.role === ROLES.ADMIN ? '管理员' : (d.role === ROLES.DUTY ? '值班账号' : '运营账号');
            const user = db.users.find((u) => u.username === d.account || (phone && u.phone === phone));
            const passwordHash = hashPassword(d.password);
            if (user) {
                user.username = d.account;
                user.role = d.role;
                user.name = displayName;
                if (phone) user.phone = phone;
                user.passwordHash = passwordHash;
                user.disabled = false;
            } else {
                db.users.push({
                    id: 'u_duty_' + crypto.createHash('sha256').update(d.account).digest('hex').slice(0, 10),
                    name: displayName,
                    username: d.account,
                    phone,
                    role: d.role,
                    passwordHash,
                    createdAt: Date.now(),
                });
            }
        }
    });
}
ensureDutyAccounts();

const authService = createAuth(store);
const limiter = guard.createLimiter();
const notifier = createNotifier();
const monitor = createMonitor({
    requestLimit: Number(process.env.ALERT_REQ_LIMIT) || 300,
    errorLimit: Number(process.env.ALERT_ERR_LIMIT) || 20,
    rateLimitHits: Number(process.env.ALERT_RATELIMIT) || 30,
    onAlert: (item) => notifier.send(item),
});
const aiService = createAiService({ env: process.env, store });
const aiAdmin = createAiAdmin({ store });
const startedAt = Date.now();
const BUILD = 'v1.2.0';

/* ---------------- 工具 ---------------- */

function nowText() {
    const d = new Date();
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function publicUser(u) {
    return {
        id: u.id,
        name: u.name,
        role: u.role,
        phone: u.phone ? String(u.phone).replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2') : '',
    };
}

/** 对外订单号：日期 + 6 位序号，便于客服口头核对（内部 id 仍用于 API） */
function nextOrderNumber(db) {
    const d = new Date();
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    const prefix = String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate());
    const used = {};
    db.orders.forEach((o) => { if (o.orderNumber) used[o.orderNumber] = true; });
    let seq = (db.orderSeq || 0) + 1;
    let number = prefix + String(seq).padStart(6, '0');
    while (used[number]) {
        seq += 1;
        number = prefix + String(seq).padStart(6, '0');
    }
    db.orderSeq = seq;
    return number;
}

function addLog(db, action, detail, actor) {
    db.logs.unshift({
        id: crypto.randomBytes(6).toString('hex'),
        at: nowText(),
        action,
        detail,
        actor: actor || 'system',
    });
    if (db.logs.length > 500) db.logs.length = 500;
}

function deliveryOptions() {
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const available = WINDOWS.filter((w) => minutes < w.start);
    const useTomorrow = available.length === 0;
    const list = useTomorrow ? WINDOWS : available;
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (useTomorrow ? 1 : 0));
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    const date = p(base.getMonth() + 1) + '-' + p(base.getDate());
    return list.map((w) => ({
        id: w.id, label: w.label, time: w.time, start: w.start, end: w.end,
        date, dayLabel: useTomorrow ? '明天' : '今天',
        dateText: (useTomorrow ? '明天' : '今天') + ' ' + date,
    }));
}

/** 需求单单项预估上限：防止客户端写入天价金额污染统计与对账 */
const MAX_REQUEST_ITEM_YUAN = 5000;

/**
 * 服务端定价：客户端金额、isRequest 标记一律不可信。
 * 只有「不在商品表里的自定义条目 + 订单 kind=request」才允许预估价，
 * 且命中商品表的商品永远按服务端价格结算——杜绝 milk 改价成 0.01。
 */
function normalizeItems(db, items, kind) {
    if (!Array.isArray(items)) return [];
    const index = new Map(db.products.map((p) => [p.id, p]));
    const isRequestOrder = kind === 'request';
    return items.map((it) => {
        const product = index.get(it.productId);
        // 命中商品表：强制服务端定价，忽略 isRequest / price / name
        if (product) {
            const qty = Math.min(999, Math.max(1, Math.floor(Number(it.qty) || 1)));
            const priceCents = toCents(product.price);
            return {
                productId: product.id,
                name: product.name,
                spec: product.spec || '',
                image: product.image || '',
                price: toYuan(priceCents),
                qty,
                subtotal: toYuan(priceCents * qty),
                isRequest: false,
            };
        }
        // 非商品表条目：仅需求单允许，且金额有上限
        if (!isRequestOrder) return null;
        const qty = Math.min(99, Math.max(1, Math.floor(Number(it.qty) || 1)));
        const priceCents = Math.min(toCents(MAX_REQUEST_ITEM_YUAN), Math.max(0, toCents(it.price)));
        return {
            productId: 'request',
            name: String(it.name || '代购需求').slice(0, 40),
            spec: String(it.spec || '').slice(0, 40),
            image: '',
            price: toYuan(priceCents),
            qty,
            subtotal: toYuan(priceCents * qty),
            isRequest: true,
        };
    }).filter((it) => it && it.qty > 0);
}

function normalizeAddress(raw) {
    const a = raw || {};
    const name = String(a.name || '').trim().slice(0, 20);
    const phone = String(a.phone || '').trim();
    const detail = String(a.detail || '').trim().slice(0, 120);
    if (!name) throw badRequest('请填写收货人');
    if (!/^1[3-9]\d{9}$/.test(phone)) throw badRequest('手机号格式不正确');
    if (detail.length < 2) throw badRequest('请填写详细送达地址');
    return { name, phone, detail };
}

/**
 * 配送时段只接受服务端白名单生成，客户端仅能传 id。
 * date / dayLabel / dateText 由服务端按当前时间重算，杜绝 1999-01-01 之类的伪造。
 * 若客户端传的 id 已过期（属于今天且已过发车时间），回退到服务端第一个可下单时段。
 */
function normalizeSlot(raw, permitted) {
    const s = raw || {};
    const id = String(s.id || '');
    const options = permitted || deliveryOptions();
    const hit = options.find((w) => w.id === id);
    return Object.assign({}, hit || options[0]);
}

function findOrder(db, id) {
    return db.orders.find((o) => o.id === id) || null;
}

/** 幂等：同一 Idempotency-Key 在 24h 内返回首次结果 */
function withIdempotency(scope, key, handler) {
    if (!key) return { replay: false, payload: handler() };
    const full = scope + ':' + key;
    const now = Date.now();
    const hit = store.db.idempotency.find((r) => r.key === full && r.expiresAt > now);
    if (hit) return { replay: true, payload: hit.payload };
    const payload = handler();
    store.mutate((db) => {
        db.idempotency = db.idempotency.filter((r) => r.expiresAt > now && r.key !== full);
        db.idempotency.unshift({ key: full, payload, expiresAt: now + 24 * 3600 * 1000 });
        if (db.idempotency.length > 2000) db.idempotency.length = 2000;
    });
    return { replay: false, payload };
}

/* ---------------- 鉴权 ---------------- */

/** 取客户端令牌：优先 X-UU-Token（避免被网关注入的 Authorization 覆盖） */
function tokenFrom(req) {
    const custom = req.headers['x-uu-token'];
    if (custom) return String(custom).replace(/^Bearer\s+/i, '').trim();
    const header = req.headers.authorization || '';
    return header.replace(/^Bearer\s+/i, '').trim();
}

function currentUser(req) {
    const token = tokenFrom(req);
    if (!token) return null;
    const user = authService.resolve(token);
    if (user) {
        authService.touch(token);
        return user;
    }
    // 演示态兼容：内置固定 token 直接用常量表，不依赖存储（多实例下也稳定）
    if (DEMO_AUTH) {
        const legacy = SEED_USERS.find((u) => u.token === token);
        if (legacy) return legacy;
    }
    return null;
}

function requireUser(user, req) {
    if (!user) {
        const hasHeader = !!(req && ((req.headers && req.headers['x-uu-token']) || (req.headers && req.headers.authorization)));
        throw new HttpError(401,
            hasHeader ? '登录已失效，请重新登录' : '缺少登录凭证',
            hasHeader ? 'INVALID_TOKEN' : 'NO_TOKEN');
    }
    return user;
}

function requireRole(user, roles, req) {
    requireUser(user, req);
    if (roles.indexOf(user.role) < 0) throw forbidden();
    return user;
}

/* ---------------- 静态资源 ---------------- */

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};

function serveStatic(req, res, pathname) {
    if (!fs.existsSync(PUBLIC_DIR)) return false;
    let rel;
    try {
        rel = decodeURIComponent(pathname);
    } catch (error) {
        return false;
    }
    if (rel === '/' || rel === '') rel = '/admin/';
    if (!path.extname(rel)) {
        const asDir = path.join(PUBLIC_DIR, rel);
        if (fs.existsSync(asDir) && fs.statSync(asDir).isDirectory()) rel += '/';
    }
    if (rel.slice(-1) === '/') rel += 'index.html';

    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (file !== PUBLIC_DIR && file.indexOf(PUBLIC_DIR + path.sep) !== 0) return false;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<meta charset="utf-8"><h3>页面不存在</h3><p>运营后台 <a href="/admin/">/admin/</a> · 跑腿端 <a href="/runner/">/runner/</a></p>');
        return true;
    }
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const stat = fs.statSync(file);
    const etag = '"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
    if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ETag: etag });
        res.end();
        return true;
    }
    res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': stat.size,
        'Cache-Control': ['.html', '.js', '.css'].includes(ext) ? 'no-cache' : 'public, max-age=300',
        ETag: etag,
        'X-Content-Type-Options': 'nosniff',
    });
    res.end(fs.readFileSync(file));
    return true;
}

/* ---------------- 路由 ---------------- */

function probeGateway() {
    return new Promise((resolve) => {
        const port = Number(process.env.GATEWAY_PORT) || 9100;
        const req = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 1500 }, (res) => {
            let raw = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => { raw += chunk; });
            res.on('end', () => {
                try {
                    const data = JSON.parse(raw);
                    resolve({
                        ok: res.statusCode === 200,
                        route: data.route || '',
                        localModel: (data.local && data.local.model) || '',
                        localConfigured: !!(data.local && data.local.configured),
                        cloudConfigured: !!(data.cloud && data.cloud.configured),
                    });
                } catch (error) {
                    resolve({ ok: false, error: 'invalid_response' });
                }
            });
        });
        req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
        req.on('error', (error) => resolve({ ok: false, error: error.message }));
    });
}

async function route(req, res, url, ctx) {
    const pathname = url.pathname;
    const method = req.method;
    const reply = (status, data) => send(res, status, data, Object.assign(
        { 'X-Request-Id': ctx.requestId }, corsHeaders(req)));

    if (method === 'OPTIONS') return reply(200, { ok: true });

    // 健康检查必须在静态资源之前，否则会被静态 404 拦截
    if (method === 'GET' && pathname === '/healthz') {
        return reply(200, {
            ok: true,
            uptime: Math.round((Date.now() - startedAt) / 1000),
            dbWritable: store.canWrite(),
            storeEngine: store.engine,
            demoAuth: DEMO_AUTH,
            wxLogin: authService.wechatConfigured(),
        });
    }

    // 后台前端资源版本：页面切页/定时检查发现落后自动刷新，用户不用手动 Ctrl+R
    if (method === 'GET' && pathname === '/api/client-version') {
        let version = '';
        try {
            const html = fs.readFileSync(path.join(PUBLIC_DIR, 'admin', 'index.html'), 'utf8');
            const m = /app\.js\?v=([A-Za-z0-9_-]+)/.exec(html);
            if (m) version = m[1];
        } catch (e) { /* 读不到返回空版本，前端跳过检查 */ }
        res.setHeader('Cache-Control', 'no-store');
        return reply(200, { version });
    }

    if (pathname.indexOf('/api') !== 0 && method === 'GET' && serveStatic(req, res, pathname)) return;

    const user = currentUser(req);
    ctx.userId = user ? user.id : '';

    /* --- 公共元数据 --- */
    if (method === 'GET' && pathname === '/api/meta') {
        return reply(200, {
            store: { name: 'UU优选', service: '超市代购 · 跑腿送达' },
            windows: WINDOWS,
            options: deliveryOptions(),
            products: store.db.products,
            statusText: STATUS_TEXT,
            flow: FLOW,
            payMode: process.env.WX_PAY_MCHID ? 'wechat' : 'demo',
            build: BUILD,
            demoAuth: DEMO_AUTH,
        });
    }

    /* --- AI 店长：平台统一入口（Dify 在后端转发，API Key 不下发前端） --- */
    if (method === 'GET' && pathname === '/api/ai/meta') {
        return reply(200, aiService.meta());
    }

    if (method === 'GET' && pathname === '/api/ai/replies') {
        return reply(200, aiService.listReplies({
            business: url.searchParams.get('business'),
            sessionId: url.searchParams.get('sessionId'),
        }));
    }

    if (method === 'POST' && pathname === '/api/ai/chat') {
        if (!limiter.hit('ai:' + ctx.ip, 30, 60 * 1000)) {
            throw new HttpError(429, '问得太快了，请稍后再试', 'RATE_LIMITED');
        }
        const body = await readBody(req);
        const result = await aiService.chat({
            business: body.business,
            message: body.message,
            sessionId: body.sessionId,
            ip: ctx.ip,
            userId: ctx.userId,
            requestId: ctx.requestId,
        });
        return reply(200, result);
    }

    /* --- AI 店长运营后台：人工工单 / 常见问题库 / 看板 --- */
    const AI_STAFF = [ROLES.ADMIN, ROLES.OPERATOR, ROLES.DUTY];
    if (method === 'GET' && pathname === '/api/ai/admin/stats') {
        requireRole(user, AI_STAFF, req);
        return reply(200, aiAdmin.stats());
    }
    if (method === 'GET' && pathname === '/api/ai/admin/system') {
        requireRole(user, AI_STAFF, req);
        const stats = aiAdmin.stats();
        const gateway = await probeGateway();
        return reply(200, {
            ok: true,
            service: {
                uptime: Math.round((Date.now() - startedAt) / 1000),
                storeEngine: store.engine,
                dbWritable: store.canWrite(),
                demoAuth: DEMO_AUTH,
            },
            gateway,
            totals: stats.totals,
        });
    }
    if (method === 'GET' && pathname === '/api/ai/admin/tickets') {
        requireRole(user, AI_STAFF, req);
        return reply(200, aiAdmin.listTickets({
            status: url.searchParams.get('status') || 'open',
            business: url.searchParams.get('business') || '',
            viewerId: user && user.id,
        }));
    }
    const aiTicketMatch = pathname.match(/^\/api\/ai\/admin\/tickets\/([A-Za-z0-9_-]+)$/);
    if (aiTicketMatch && method === 'GET') {
        requireRole(user, AI_STAFF, req);
        return reply(200, aiAdmin.getTicket(aiTicketMatch[1], user));
    }
    if (aiTicketMatch && method === 'POST') {
        requireRole(user, AI_STAFF, req);
        const body = await readBody(req);
        const action = String(body.action || '').trim();
        const ticket = aiAdmin.ticketAction(aiTicketMatch[1], action, body, user);
        store.mutate((db) => addLog(db, 'AI工单', ticket.id + ' ' + action, user.name));
        return reply(200, { ok: true, ticket });
    }
    if (method === 'GET' && pathname === '/api/ai/admin/faqs') {
        requireRole(user, AI_STAFF, req);
        return reply(200, { faqs: aiAdmin.listFaqs({ business: url.searchParams.get('business') || '' }) });
    }
    if (method === 'POST' && pathname === '/api/ai/admin/faqs') {
        requireRole(user, AI_STAFF, req);
        const body = await readBody(req);
        const faq = aiAdmin.saveFaq(body, user);
        store.mutate((db) => addLog(db, 'AI常见问题', (body.id ? '更新 ' : '新增 ') + faq.business + ' ' + faq.question, user.name));
        return reply(200, { ok: true, faq });
    }
    if (method === 'POST' && pathname === '/api/ai/admin/faqs/delete') {
        requireRole(user, AI_STAFF, req);
        const body = await readBody(req);
        const result = aiAdmin.deleteFaq(body.id);
        store.mutate((db) => addLog(db, 'AI常见问题', '删除 ' + result.id, user.name));
        return reply(200, Object.assign({ ok: true }, result));
    }

    /* --- 鉴权 --- */
    if (method === 'POST' && pathname === '/api/auth/login') {
        if (!limiter.hit('login:' + ctx.ip, 20, 60 * 1000)) {
            throw new HttpError(429, '登录过于频繁，请稍后再试', 'RATE_LIMITED');
        }
        const body = await readBody(req);
        const account = String(body.account || body.username || body.phone || '').trim();
        const password = String(body.password || '');
        if (account && password) {
            const found = store.db.users.find((u) => !u.disabled
                && ((u.username && u.username === account) || (u.phone && u.phone === account)));
            if (!found || !found.passwordHash || !verifyPassword(password, found.passwordHash)) {
                throw unauthorized('账号或密码不正确');
            }
            if ([ROLES.ADMIN, ROLES.OPERATOR, ROLES.DUTY].indexOf(found.role) < 0) {
                throw forbidden('该账号无后台登录权限');
            }
            const token = authService.issue(found);
            store.mutate((db) => addLog(db, '登录', found.name, found.name));
            return reply(200, { token, user: publicUser(found) });
        }
        if (!DEMO_AUTH) throw new HttpError(501, '演示登录已关闭，请使用账号密码登录或微信登录', 'DEMO_LOGIN_DISABLED');
        const role = Object.keys(ROLES).map((k) => ROLES[k]).indexOf(body.role) >= 0 ? body.role : '';
        const found = store.db.users.find((u) =>
            (body.phone && u.phone === body.phone) || (role && u.role === role));
        if (!found) throw unauthorized('账号不存在');
        const token = authService.issue(found);
        store.mutate((db) => addLog(db, '登录', found.name, found.name));
        return reply(200, { token, user: publicUser(found) });
    }

    if (method === 'POST' && pathname === '/api/auth/wechat') {
        if (!limiter.hit('wxlogin:' + ctx.ip, 30, 60 * 1000)) {
            throw new HttpError(429, '请求过于频繁', 'RATE_LIMITED');
        }
        if (!authService.wechatConfigured()) {
            throw new HttpError(501, '未配置微信登录（WX_APPID / WX_SECRET）', 'WECHAT_NOT_CONFIGURED');
        }
        const body = await readBody(req);
        const code = String(body.code || '').trim();
        if (!code) throw badRequest('缺少登录凭证');
        const session = await authService.code2session(code);
        if (!session.openid) throw unauthorized('微信登录失败');
        const user = authService.upsertWechatUser(session);
        const token = authService.issue(user);
        return reply(200, { token, user: publicUser(user) });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
        const token = tokenFrom(req);
        if (token) authService.revoke(token);
        return reply(200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
        requireUser(user, req);
        return reply(200, { user: publicUser(user) });
    }

    /* --- 订单：创建 --- */
    if (method === 'POST' && pathname === '/api/orders') {
        requireRole(user, [ROLES.CUSTOMER, ROLES.OPERATOR, ROLES.ADMIN], req);
        if (!limiter.hit('order:' + user.id, 30, 60 * 1000)) {
            throw new HttpError(429, '下单过于频繁', 'RATE_LIMITED');
        }
        const body = await readBody(req);
        const idemKey = String(req.headers['idempotency-key'] || body.clientRequestId || '').slice(0, 64);
        const kind = body.kind === 'request' ? 'request' : 'goods';
        const permittedSlots = deliveryOptions();

        // 幂等 scope 带 user.id：不同用户即使用同一 key 也不会串到对方订单
        const result = withIdempotency('order:' + user.id, idemKey, () => {
            const items = normalizeItems(store.db, body.items, kind);
            if (!items.length) throw badRequest('订单没有商品');
            const address = normalizeAddress(body.address);
            const slot = normalizeSlot(body.slot, permittedSlots);
            const clientId = typeof body.id === 'string' && /^UU[A-Za-z0-9]{6,32}$/.test(body.id) ? body.id : '';
            const totalCents = items.reduce((s, it) => s + toCents(it.subtotal), 0);

            const order = {
                id: clientId || 'UU' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase(),
                orderNumber: '',
                createdAt: Date.now(),
                createdText: nowText(),
                items,
                total: toYuan(totalCents),
                count: items.reduce((s, it) => s + it.qty, 0),
                address,
                slot,
                remark: String(body.remark || '').slice(0, 100),
                status: 'unpaid',
                paymentStatus: 'unpaid',
                paymentMode: process.env.WX_PAY_MCHID ? 'wechat' : 'demo',
                kind,
                customerId: user.id,
                paidAt: null, purchasedAt: null, deliveredAt: null, doneAt: null, cancelledAt: null,
                runnerId: null, buyerId: null, receipt: '',
                cancelReason: '', remindAt: null, remindCount: 0,
                history: [{ status: 'unpaid', at: nowText(), by: user.id, note: '' }],
            };

            store.mutate((db) => {
                if (findOrder(db, order.id)) {
                    order.id = 'UU' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString('hex').toUpperCase();
                }
                order.orderNumber = nextOrderNumber(db);
                db.orders.unshift(order);
                addLog(db, '创建订单', order.id + ' ¥' + order.total, user.name);
            });
            return { order };
        });

        return reply(result.replay ? 200 : 201, Object.assign({ replayed: result.replay }, result.payload));
    }

    /* --- 订单：列表 --- */
    if (method === 'GET' && pathname === '/api/orders') {
        requireUser(user, req);
        if (!limiter.hit('list:' + user.id, 300, 60 * 1000)) {
            throw new HttpError(429, '请求过于频繁', 'RATE_LIMITED');
        }
        let list = store.db.orders.slice();
        const status = url.searchParams.get('status');
        if (status && FLOW[status]) list = list.filter((o) => o.status === status);
        if (user.role === ROLES.CUSTOMER) list = list.filter((o) => o.customerId === user.id);
        // 代购员只看自己名下 + 未被领取的待代购单，避免拿到全部顾客的地址与电话
        if (user.role === ROLES.BUYER) {
            list = list.filter((o) => o.buyerId === user.id || (!o.buyerId && o.status === 'purchasing'));
        }
        if (user.role === ROLES.RUNNER) list = list.filter((o) => o.runnerId === user.id);

        const total = list.length;
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
        const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
        const page = list.slice(offset, offset + limit);
        return reply(200, {
            orders: page,
            total,
            limit,
            offset,
            hasMore: offset + page.length < total,
            statusText: STATUS_TEXT,
        });
    }

    /* --- 订单：详情 / 流转 --- */
    if (pathname !== '/api/orders/assign') {
        const orderMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9_-]+)$/);
        if (orderMatch) {
            const orderId = orderMatch[1];

            if (method === 'GET') {
                requireUser(user, req);
                const order = findOrder(store.db, orderId);
                if (!order) throw notFound('订单不存在');
                if (!canViewOrder(user, order)) throw forbidden('无权查看');
                return reply(200, { order });
            }

            if (method === 'POST') {
                requireUser(user, req);
                const body = await readBody(req);
                const to = String(body.status || '');

                const updated = store.mutate((db) => {
                    const order = findOrder(db, orderId);
                    if (!order) throw notFound('订单不存在');
                    const current = STATES[order.status];
                    if (!current || !current.next[to]) {
                        throw conflict('非法状态流转：' + order.status + ' → ' + to);
                    }
                    if (!canTransition(user, order, to)) throw forbidden('当前角色无权执行该操作');

                    order.status = to;
                    order.history.push({
                        status: to,
                        at: nowText(),
                        by: user.id,
                        note: String(body.note || '').slice(0, 60),
                    });
                    if (to === 'purchasing') {
                        // 走到这里说明是运营/管理员操作或受控支付接口已放行，顾客已被 domain 权限拦截
                        order.paidAt = Date.now();
                        order.paymentStatus = order.paymentMode === 'wechat' ? 'paid' : 'demo-paid';
                    }
                    if (to === 'ready') {
                        order.purchasedAt = Date.now();
                        if (body.receipt) order.receipt = String(body.receipt).slice(0, 200);
                    }
                    if (to === 'delivering') order.deliveredAt = Date.now();
                    if (to === 'done') order.doneAt = Date.now();
                    if (to === 'cancelled') {
                        order.cancelledAt = Date.now();
                        order.cancelReason = String(body.reason || body.note || '').slice(0, 100);
                        if (order.paymentStatus !== 'unpaid') order.paymentStatus = 'refunding';
                    }
                    addLog(db, '状态流转', order.id + ' → ' + STATUS_TEXT[to], user.name);
                    return order;
                });
                return reply(200, { order: updated });
            }
        }
    }

    /* --- 用户催单：对应苍穹外卖 reminder，写日志供运营端查看 --- */
    const remindMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9_-]+)\/remind$/);
    if (method === 'POST' && remindMatch) {
        requireRole(user, [ROLES.CUSTOMER, ROLES.OPERATOR, ROLES.ADMIN], req);
        if (!limiter.hit('remind:' + user.id, 10, 60 * 1000)) {
            throw new HttpError(429, '催单过于频繁', 'RATE_LIMITED');
        }
        const updated = store.mutate((db) => {
            const order = findOrder(db, remindMatch[1]);
            if (!order) throw notFound('订单不存在');
            if (!canViewOrder(user, order)) throw forbidden('无权操作');
            if (REMIND_ALLOWED.indexOf(order.status) < 0) throw conflict('订单已结束，无需催单');
            if (order.remindAt && Date.now() - order.remindAt < 60 * 1000) {
                throw conflict('刚刚催过单，请稍后再试');
            }
            order.remindAt = Date.now();
            order.remindCount = (order.remindCount || 0) + 1;
            addLog(db, '客户催单', order.id + ' 第' + order.remindCount + '次', user.name);
            return order;
        });
        return reply(200, { order: updated });
    }

    /* --- 拒单：代购/跑腿员退回任务池 --- */
    if (method === 'POST' && pathname === '/api/tasks/reject') {
        requireRole(user, [ROLES.BUYER, ROLES.RUNNER, ROLES.OPERATOR, ROLES.ADMIN], req);
        const body = await readBody(req);
        const orderId = String(body.orderId || '');
        const reason = String(body.reason || '').slice(0, 60);
        if (!reason) throw badRequest('请填写拒单原因');

        const updated = store.mutate((db) => {
            const order = findOrder(db, orderId);
            if (!order) throw notFound('订单不存在');
            const allowed = REJECT_ALLOWED[order.status] || [];
            if (allowed.indexOf(user.role) < 0) throw conflict('当前状态不可拒单');
            if (user.role === ROLES.BUYER && order.buyerId !== user.id) throw forbidden('无权拒单');
            if (user.role === ROLES.RUNNER && order.runnerId !== user.id) throw forbidden('无权拒单');
            if (user.role === ROLES.BUYER) order.buyerId = null;
            else if (user.role === ROLES.RUNNER) order.runnerId = null;
            else {
                // 运营/管理员拒单：必须实际退回对应指派人，不能只写日志返回 200
                const reassigned = order.status === 'purchasing' ? 'buyerId' : 'runnerId';
                if (!order[reassigned]) throw conflict('该订单当前无指派人可退回');
                order[reassigned] = null;
            }
            order.history.push({
                status: order.status, event: 'reject', at: nowText(), by: user.id,
                note: '拒单：' + reason,
            });
            addLog(db, '拒单', order.id + ' ' + reason, user.name);
            return order;
        });
        return reply(200, { order: updated });
    }

    /* --- 派单 --- */
    if (method === 'POST' && pathname === '/api/orders/assign') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        const body = await readBody(req);
        const orderId = String(body.orderId || '');
        const type = body.type;
        if (type !== 'buyer' && type !== 'runner') throw badRequest('派单类型错误');

        const updated = store.mutate((db) => {
            const order = findOrder(db, orderId);
            const target = db.users.find((u) => u.id === body.userId);
            if (!order || !target) throw notFound('订单或人员不存在');
            const expectRole = type === 'buyer' ? ROLES.BUYER : ROLES.RUNNER;
            if (target.role !== expectRole) throw badRequest('人员角色不匹配');
            // 派单受状态机约束：代购单只在待代购阶段派，跑腿单只在待取货阶段派
            if (type === 'buyer' && order.status !== 'purchasing') {
                throw conflict('仅待代购订单可派代购员');
            }
            if (type === 'runner' && order.status !== 'ready') {
                throw conflict('仅待取货订单可派跑腿员');
            }
            if (type === 'buyer') order.buyerId = target.id;
            else order.runnerId = target.id;
            addLog(db, '派单', order.id + ' → ' + target.name, user.name);
            return order;
        });
        return reply(200, { order: updated });
    }

    /* --- 跑腿任务池 --- */
    if (method === 'GET' && pathname === '/api/tasks/available') {
        requireRole(user, [ROLES.RUNNER], req);
        const list = store.db.orders
            .filter((o) => ['purchasing', 'ready'].indexOf(o.status) >= 0 && !o.runnerId)
            // 任务池只暴露配送所需最小信息：不泄露顾客姓名与手机号（接单后详情接口再按需给出）
            .map((o) => ({
                id: o.id, orderNumber: o.orderNumber, status: o.status, kind: o.kind,
                items: o.items, total: o.total, count: o.count, slot: o.slot,
                createdText: o.createdText, remark: o.remark,
                pickupArea: o.address ? String(o.address.detail || '').slice(0, 6) + '…' : '',
            }));
        return reply(200, { orders: list });
    }

    if (method === 'POST' && pathname === '/api/tasks/claim') {
        requireRole(user, [ROLES.RUNNER], req);
        if (!limiter.hit('claim:' + user.id, 60, 60 * 1000)) {
            throw new HttpError(429, '操作过于频繁', 'RATE_LIMITED');
        }
        const body = await readBody(req);
        const orderId = String(body.orderId || '');
        const updated = store.mutate((db) => {
            const order = findOrder(db, orderId);
            if (!order) throw notFound('订单不存在');
            if (order.runnerId && order.runnerId !== user.id) throw conflict('任务已被接走');
            if (['purchasing', 'ready'].indexOf(order.status) < 0) throw conflict('任务不可接');
            // 同一跑腿员重复接单：幂等返回，不重复写 history / 日志
            if (order.runnerId === user.id) return order;
            order.runnerId = user.id;
            if (!Array.isArray(order.history)) order.history = [];
            // 记录接单事件：跑腿端「今日任务」按接单日统计时依赖此条
            order.history.push({ status: order.status, event: 'claim', at: nowText(), by: user.id, note: '跑腿接单' });
            addLog(db, '跑腿接单', order.id, user.name);
            return order;
        });
        return reply(200, { order: updated });
    }

    /* --- 运营：订单搜索（订单号 / 手机号 / 客户姓名 / 日期） --- */
    if (method === 'GET' && pathname === '/api/admin/search') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        const keyword = String(url.searchParams.get('keyword') || '').trim().toLowerCase().slice(0, 40);
        const status = String(url.searchParams.get('status') || '');
        const date = String(url.searchParams.get('date') || '');
        let list = store.db.orders.slice();
        if (status && STATES[status]) list = list.filter((o) => o.status === status);
        if (date) list = list.filter((o) => (o.createdText || '').slice(0, 10) === date);
        if (keyword) {
            list = list.filter((o) => {
                const fields = [o.id, o.orderNumber, (o.address || {}).phone, (o.address || {}).name]
                    .map((v) => String(v || '').toLowerCase());
                return fields.some((v) => v.indexOf(keyword) >= 0);
            });
        }
        const total = list.length;
        const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 20));
        const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
        return reply(200, {
            orders: list.slice(offset, offset + limit), total, limit, offset,
            hasMore: offset + limit < total,
        });
    }

    /* --- 运营：经营统计（近 N 天，按日聚合） --- */
    if (method === 'GET' && pathname === '/api/admin/statistics') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        const days = Math.min(30, Math.max(1, Number(url.searchParams.get('days')) || 7));
        const byDay = {};
        const byStatus = {};
        Object.keys(STATES).forEach((s) => { byStatus[s] = 0; });
        const today = new Date();
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
            byDay[key] = { orders: 0, revenueCents: 0, done: 0 };
        }
        store.db.orders.forEach((o) => {
            if (STATES[o.status]) byStatus[o.status] += 1;
            const day = String(o.createdText || '').slice(0, 10);
            if (byDay[day] && o.status !== 'cancelled' && o.status !== 'refunding') {
                byDay[day].orders += 1;
                byDay[day].revenueCents += toCents(o.total);
                if (o.status === 'done') byDay[day].done += 1;
            }
        });
        const series = Object.keys(byDay).map((day) => ({
            day, orders: byDay[day].orders,
            revenue: toYuan(byDay[day].revenueCents), done: byDay[day].done,
        }));
        const totalRevenueCents = series.reduce((s, x) => s + toCents(x.revenue), 0);
        return reply(200, {
            days, series, byStatus,
            totalOrders: store.db.orders.length,
            totalRevenue: toYuan(totalRevenueCents),
            reminders: store.db.orders.reduce((s, o) => s + (o.remindCount || 0), 0),
            rejected: store.db.logs.filter((l) => l.action === '拒单').length,
        });
    }

    /* --- 运行告警：滑动窗口计数 + 近期告警事件 --- */
    if (method === 'GET' && pathname === '/api/admin/alerts') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        return reply(200, Object.assign(monitor.snapshot(), { webhookEnabled: notifier.enabled }));
    }

    /* --- 运营看板 --- */
    if (method === 'GET' && pathname === '/api/admin/overview') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        const db = store.db;
        const counts = {};
        Object.keys(STATES).forEach((s) => { counts[s] = db.orders.filter((o) => o.status === s).length; });
        const revenueCents = db.orders
            .filter((o) => o.status !== 'unpaid' && o.status !== 'cancelled')
            .reduce((s, o) => s + toCents(o.total), 0);
        return reply(200, {
            counts,
            revenue: toYuan(revenueCents),
            totalOrders: db.orders.length,
            runners: db.users.filter((u) => u.role === ROLES.RUNNER).map(publicUser),
            buyers: db.users.filter((u) => u.role === ROLES.BUYER).map(publicUser),
            logs: db.logs.slice(0, 20),
            windows: WINDOWS,
            reminders: db.orders.reduce((s, o) => s + (o.remindCount || 0), 0),
            payMode: process.env.WX_PAY_MCHID ? 'wechat' : 'demo',
        });
    }

    if (method === 'GET' && pathname === '/api/admin/users') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        return reply(200, { users: store.db.users.map(publicUser) });
    }

    /* --- 商品维护 --- */
    if (pathname === '/api/admin/products' && method === 'POST') {
        requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN], req);
        const body = await readBody(req);
        const name = String(body.name || '').trim().slice(0, 30);
        const priceCents = toCents(body.price);
        if (!name) throw badRequest('商品名称不能为空');
        if (!isFinite(Number(body.price)) || priceCents < 0) throw badRequest('价格不合法');

        const product = store.mutate((db) => {
            const item = {
                id: body.id ? String(body.id).slice(0, 32) : 'p' + Date.now().toString(36),
                categoryId: String(body.categoryId || 'daily').slice(0, 20),
                name,
                spec: String(body.spec || '').slice(0, 40),
                price: toYuan(priceCents),
                image: String(body.image || '').slice(0, 300),
            };
            const idx = db.products.findIndex((p) => p.id === item.id);
            if (idx >= 0) db.products[idx] = item; else db.products.push(item);
            addLog(db, '维护商品', item.name + ' ¥' + item.price, user.name);
            return item;
        });
        return reply(200, { product });
    }

    /* --- 演示支付确认：顾客本人、本人订单、unpaid 才允许，服务端记录支付态 ---
     * 顾客不再能通过通用状态流转接口把自己订单改成 purchasing（domain 已移除该权限）。
     * 真实支付模式下此接口拒绝，必须走 /api/pay/notify 微信验签回调。
     */
    if (method === 'POST' && pathname === '/api/pay/confirm') {
        requireRole(user, [ROLES.CUSTOMER], req);
        const body = await readBody(req);
        const orderId = String(body.orderId || '');
        const updated = store.mutate((db) => {
            const order = findOrder(db, orderId);
            if (!order) throw notFound('订单不存在');
            if (order.customerId !== user.id) throw forbidden('无权支付该订单');
            if (order.status !== 'unpaid') throw conflict('订单状态不允许支付');
            if (order.paymentMode === 'wechat') {
                throw new HttpError(501, '微信支付须完成真实付款后由系统确认', 'PAY_NOT_CONFIGURED');
            }
            order.status = 'purchasing';
            order.paidAt = Date.now();
            order.paymentStatus = 'demo-paid';
            order.history.push({ status: 'purchasing', at: nowText(), by: user.id, note: '顾客确认支付（演示）' });
            addLog(db, '顾客支付', order.id + ' ¥' + order.total, user.name);
            return order;
        });
        return reply(200, { order: updated });
    }

    /* --- 支付：统一下单与回调（未配置商户号时明确未启用） --- */
    if (method === 'POST' && pathname === '/api/pay/prepay') {
        requireUser(user, req);
        const body = await readBody(req);
        const order = findOrder(store.db, String(body.orderId || ''));
        if (!order) throw notFound('订单不存在');
        if (order.customerId !== user.id) throw forbidden('无权支付该订单');
        if (order.status !== 'unpaid') throw conflict('订单状态不允许支付');
        throw new HttpError(501, '未配置微信支付商户号，当前为演示支付', 'PAY_NOT_CONFIGURED');
    }

    if (method === 'POST' && pathname === '/api/pay/notify') {
        throw new HttpError(501, '微信支付回调尚未接入', 'PAY_NOT_CONFIGURED');
    }

    throw notFound('接口不存在');
}

/* ---------------- 服务入口 ---------------- */

const server = http.createServer((req, res) => {
    const started = Date.now();
    const requestId = req.headers['x-request-id'] || crypto.randomUUID();
    // 默认只信 socket 直连 IP；X-Forwarded-For 可伪造，仅在显式配置可信代理层数时采纳
    const trustProxy = Number(process.env.TRUST_PROXY) || 0;
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const ip = trustProxy > 0 && forwarded.length
        ? (forwarded[Math.max(0, forwarded.length - trustProxy)] || '')
        : (req.socket.remoteAddress || '');
    const ctx = { requestId, ip, userId: '' };

    let url = null;
    try { url = new URL(req.url, 'http://localhost'); } catch (error) { url = null; }

    res.setHeader('X-Request-Id', requestId);

    const finish = (status) => {
        accessLog({
            t: new Date().toISOString(),
            id: requestId,
            m: req.method,
            p: url ? url.pathname : req.url,
            s: status,
            ms: Date.now() - started,
            uid: ctx.userId || '',
            ip: ip.slice(0, 40),
        });
        monitor.record(status);
    };

    if (!url) {
        send(res, 400, { error: '请求格式错误', requestId }, { 'X-Request-Id': requestId });
        return finish(400);
    }

    Promise.resolve(route(req, res, url, ctx))
        .then(() => finish(res.statusCode || 200))
        .catch((error) => {
            const status = error instanceof HttpError ? error.status : 500;
            if (status >= 500) console.error('[error]', requestId, error && error.stack);
            if (!res.headersSent) {
                send(res, status, {
                    error: status >= 500 ? '服务异常，请稍后重试' : error.message,
                    code: error.code || 'ERROR',
                    requestId,
                }, { 'X-Request-Id': requestId });
            }
            finish(status);
        });
});

server.requestTimeout = 120 * 1000;
// 必须大于浏览器空闲连接复用时间（常见 60 秒），否则浏览器复用旧连接发 POST 时会被服务端已关闭的 socket 直接拒绝，表现为间歇性“无法连接后端服务”
server.keepAliveTimeout = 60 * 1000;
server.headersTimeout = 65 * 1000;

server.listen(PORT, '0.0.0.0', () => {
    console.log('[boot] UU优选后端 :' + PORT + ' demoAuth=' + DEMO_AUTH + ' wxLogin=' + authService.wechatConfigured());
    // 启动自检：把"上线会出事"的配置问题在启动时喊出来，而不是等出事
    const warnings = [];
    if (IS_PROD && !process.env.SESSION_SECRET) {
        warnings.push('生产环境未设置 SESSION_SECRET，本次启动已改用随机密钥，重启后所有登录态失效 —— 请配置固定密钥');
    }
    if (IS_PROD && !authService.wechatConfigured()) {
        warnings.push('生产环境未配置微信登录（WX_APPID / WX_SECRET），顾客将无法登录');
    }
    if (!process.env.WX_APPID || !process.env.WX_SECRET) {
        warnings.push('未配置 WX_APPID / WX_SECRET，微信登录不可用（/api/auth/wechat 返回 501）');
    }
    if (!process.env.WX_PAY_MCHID) {
        warnings.push('未配置微信支付商户号，收银台为演示支付，不会真实扣款');
    }
    if (!store.canWrite()) {
        warnings.push('数据目录不可写，订单将无法落盘');
    }
    warnings.forEach((w) => console.warn('[warn] ' + w));
});

function shutdown(signal) {
    console.log('[shutdown] 收到 ' + signal + '，停止接收新请求');
    server.close(() => {
        console.log('[shutdown] 已退出');
        process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
