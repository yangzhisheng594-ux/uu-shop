/**
 * UU优选 统一后端 · 零依赖 Node http 服务
 * 启动：node server/index.js   默认端口 8787，可用 PORT 环境变量覆盖
 * 数据：server/data/db.json，所有写操作经角色鉴权与状态机校验
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PORT = Number(process.env.PORT) || 8787;

const ROLES = {
    CUSTOMER: 'customer',
    BUYER: 'buyer',
    RUNNER: 'runner',
    OPERATOR: 'operator',
    ADMIN: 'admin',
};

// 合法状态流转：unpaid→purchasing→ready→delivering→done，另有 cancelled
const FLOW = {
    unpaid: ['purchasing', 'cancelled'],
    purchasing: ['ready', 'cancelled'],
    ready: ['delivering', 'cancelled'],
    delivering: ['done'],
    done: [],
    cancelled: [],
};

const STATUS_TEXT = {
    unpaid: '待付款',
    purchasing: '待代购',
    ready: '待取货',
    delivering: '配送中',
    done: '已完成',
    cancelled: '已取消',
};

const WINDOWS = [
    { id: 'noon', label: '午间配送', time: '11:00 - 12:00', start: 660, end: 720 },
    { id: 'evening', label: '晚间配送', time: '18:00 - 19:00', start: 1080, end: 1140 },
    { id: 'night', label: '夜间配送', time: '22:00 - 22:30', start: 1320, end: 1350 },
];

const PRODUCTS = [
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

function nowText() {
    const d = new Date();
    const p = (n) => (n < 10 ? '0' + n : '' + n);
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function defaultDb() {
    return {
        seq: 1,
        users: [
            { id: 'u_admin', name: '平台管理员', role: ROLES.ADMIN, phone: '13800000000', token: 'token-admin' },
            { id: 'u_ops', name: '运营小周', role: ROLES.OPERATOR, phone: '13800000001', token: 'token-ops' },
            { id: 'u_buyer', name: '代购员小陈', role: ROLES.BUYER, phone: '13800000002', token: 'token-buyer' },
            { id: 'u_runner', name: '跑腿员小李', role: ROLES.RUNNER, phone: '13800000003', token: 'token-runner' },
            { id: 'u_customer', name: '测试顾客', role: ROLES.CUSTOMER, phone: '13900000000', token: 'token-customer' },
        ],
        orders: [],
        tasks: [],
        logs: [],
    };
}

function loadDb() {
    try {
        if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
        if (!fs.existsSync(DB_FILE)) {
            const db = defaultDb();
            fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
            return db;
        }
        const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
        if (!Array.isArray(db.users) || !Array.isArray(db.orders)) return defaultDb();
        if (!Array.isArray(db.tasks)) db.tasks = [];
        if (!Array.isArray(db.logs)) db.logs = [];
        if (!db.seq) db.seq = 1;
        return db;
    } catch (error) {
        return defaultDb();
    }
}

let db = loadDb();

function saveDb() {
    try {
        fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
        return true;
    } catch (error) {
        return false;
    }
}

function nextOrderId() {
    const id = 'UU' + Date.now().toString().slice(-8) + String(db.seq).padStart(3, '0');
    db.seq += 1;
    return id;
}

function hash(text) {
    return crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 12);
}

function addLog(action, detail, actor) {
    db.logs.unshift({ id: hash(Date.now() + Math.random()), at: nowText(), action, detail, actor: actor || 'system' });
    if (db.logs.length > 200) db.logs.length = 200;
}

function send(res, status, data) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    });
    res.end(body);
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 1024 * 512) reject(new Error('请求体过大'));
        });
        req.on('end', () => {
            if (!raw) return resolve({});
            try { resolve(JSON.parse(raw)); } catch (error) { reject(new Error('JSON 格式错误')); }
        });
    });
}

function auth(req) {
    const header = req.headers.authorization || '';
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) return null;
    return db.users.find((u) => u.token === token) || null;
}

function requireRole(user, roles) {
    return !!user && roles.indexOf(user.role) >= 0;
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
        date: date, dayLabel: useTomorrow ? '明天' : '今天',
        dateText: (useTomorrow ? '明天' : '今天') + ' ' + date,
    }));
}

function money(n) { return Math.round(Number(n) * 100) / 100; }

function normalizeItems(items) {
    if (!Array.isArray(items)) return [];
    return items.map((it) => {
        const product = PRODUCTS.find((p) => p.id === it.productId);
        const qty = Math.min(999, Math.max(1, Math.floor(Number(it.qty) || 1)));
        const price = it.price !== undefined ? money(it.price) : (product ? product.price : 0);
        return {
            productId: it.productId || 'custom',
            name: it.name || (product ? product.name : '商品'),
            spec: it.spec || (product ? product.spec : ''),
            image: it.image || (product ? product.image : ''),
            price, qty, subtotal: money(price * qty),
            isRequest: !!it.isRequest,
        };
    }).filter((it) => it.qty > 0);
}

function route(req, res, url) {
    const pathname = url.pathname;
    const method = req.method;
    const user = auth(req);

    if (method === 'OPTIONS') return send(res, 200, { ok: true });

    // 公共元数据
    if (method === 'GET' && pathname === '/api/meta') {
        return send(res, 200, {
            store: { name: 'UU优选', service: '超市代购 · 跑腿送达' },
            windows: WINDOWS, options: deliveryOptions(), products: PRODUCTS,
            statusText: STATUS_TEXT, flow: FLOW,
        });
    }

    // 登录：演示态用固定 token，生产应接微信登录
    if (method === 'POST' && pathname === '/api/auth/login') {
        return readBody(req).then((body) => {
            const found = db.users.find((u) => (u.phone && u.phone === body.phone) || u.role === body.role);
            if (!found) return send(res, 401, { error: '账号不存在' });
            return send(res, 200, { token: found.token, user: publicUser(found) });
        }).catch((e) => send(res, 400, { error: e.message }));
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
        if (!user) return send(res, 401, { error: '未登录' });
        return send(res, 200, { user: publicUser(user) });
    }

    // C 端：创建订单（顾客）
    if (method === 'POST' && pathname === '/api/orders') {
        if (!requireRole(user, [ROLES.CUSTOMER, ROLES.OPERATOR, ROLES.ADMIN])) {
            return send(res, 403, { error: '无权下单' });
        }
        return readBody(req).then((body) => {
            const items = normalizeItems(body.items);
            if (!items.length) return send(res, 400, { error: '订单没有商品' });
            const slot = body.slot || deliveryOptions()[0];
            const clientId = typeof body.id === 'string' && /^UU[A-Za-z0-9]{6,32}$/.test(body.id) ? body.id : '';
            const order = {
                id: clientId && !db.orders.some((o) => o.id === clientId) ? clientId : nextOrderId(),
                createdAt: Date.now(), createdText: nowText(),
                items, total: money(items.reduce((s, i) => s + i.subtotal, 0)),
                count: items.reduce((s, i) => s + i.qty, 0),
                address: body.address || {}, slot, remark: body.remark || '',
                status: 'unpaid', kind: body.kind === 'request' ? 'request' : 'goods',
                customerId: user.id, paidAt: null, purchasedAt: null,
                deliveredAt: null, doneAt: null, runnerId: null, buyerId: null,
                receipt: '', history: [{ status: 'unpaid', at: nowText(), by: user.id }],
            };
            db.orders.unshift(order);
            addLog('创建订单', order.id, user.name);
            saveDb();
            return send(res, 201, { order });
        }).catch((e) => send(res, 400, { error: e.message }));
    }

    // 订单列表：按角色过滤
    if (method === 'GET' && pathname === '/api/orders') {
        if (!user) return send(res, 401, { error: '未登录' });
        let list = db.orders.slice();
        const status = url.searchParams.get('status');
        if (status && FLOW[status]) list = list.filter((o) => o.status === status);
        if (user.role === ROLES.CUSTOMER) list = list.filter((o) => o.customerId === user.id);
        if (user.role === ROLES.BUYER) list = list.filter((o) => o.buyerId === user.id || o.status === 'purchasing');
        if (user.role === ROLES.RUNNER) list = list.filter((o) => o.runnerId === user.id);
        return send(res, 200, { orders: list, statusText: STATUS_TEXT });
    }

    // 订单详情
    const orderMatch = pathname === '/api/orders/assign'
        ? null
        : pathname.match(/^\/api\/orders\/([A-Za-z0-9_-]+)$/);
    if (method === 'GET' && orderMatch) {
        if (!user) return send(res, 401, { error: '未登录' });
        const order = db.orders.find((o) => o.id === orderMatch[1]);
        if (!order) return send(res, 404, { error: '订单不存在' });
        if (user.role === ROLES.CUSTOMER && order.customerId !== user.id) {
            return send(res, 403, { error: '无权查看' });
        }
        return send(res, 200, { order });
    }

    // 订单状态流转：统一入口
    if (method === 'POST' && orderMatch) {
        if (!user) return send(res, 401, { error: '未登录' });
        return readBody(req).then((body) => {
            const order = db.orders.find((o) => o.id === orderMatch[1]);
            if (!order) return send(res, 404, { error: '订单不存在' });
            const to = body.status;
            if (!FLOW[order.status] || FLOW[order.status].indexOf(to) < 0) {
                return send(res, 409, { error: '非法状态流转：' + order.status + ' → ' + to });
            }
            const allowed = canTransition(user, order, to);
            if (!allowed) return send(res, 403, { error: '当前角色无权执行该操作' });

            order.status = to;
            order.history.push({ status: to, at: nowText(), by: user.id, note: body.note || '' });
            if (to === 'purchasing') order.paidAt = Date.now();
            if (to === 'ready') { order.purchasedAt = Date.now(); order.receipt = body.receipt || order.receipt; }
            if (to === 'delivering') order.deliveredAt = Date.now();
            if (to === 'done') order.doneAt = Date.now();
            if (to === 'cancelled') order.cancelledAt = Date.now();
            addLog('状态流转', order.id + ' → ' + STATUS_TEXT[to], user.name);
            saveDb();
            return send(res, 200, { order });
        }).catch((e) => send(res, 400, { error: e.message }));
    }

    // 派单：后台把订单指派给代购员或跑腿员
    if (method === 'POST' && pathname === '/api/orders/assign') {
        if (!requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN])) return send(res, 403, { error: '无权派单' });
        return readBody(req).then((body) => {
            const order = db.orders.find((o) => o.id === body.orderId);
            const target = db.users.find((u) => u.id === body.userId);
            if (!order || !target) return send(res, 404, { error: '订单或人员不存在' });
            if (body.type === 'buyer') order.buyerId = target.id;
            else if (body.type === 'runner') order.runnerId = target.id;
            else return send(res, 400, { error: '派单类型错误' });
            addLog('派单', order.id + ' → ' + target.name, user.name);
            saveDb();
            return send(res, 200, { order });
        }).catch((e) => send(res, 400, { error: e.message }));
    }

    // 跑腿员可接任务池：已付款且未分配跑腿员
    if (method === 'GET' && pathname === '/api/tasks/available') {
        if (!requireRole(user, [ROLES.RUNNER])) return send(res, 403, { error: '仅跑腿员可查看' });
        const list = db.orders.filter((o) => ['purchasing', 'ready'].indexOf(o.status) >= 0 && !o.runnerId);
        return send(res, 200, { orders: list });
    }

    if (method === 'POST' && pathname === '/api/tasks/claim') {
        if (!requireRole(user, [ROLES.RUNNER])) return send(res, 403, { error: '仅跑腿员可接单' });
        return readBody(req).then((body) => {
            const order = db.orders.find((o) => o.id === body.orderId);
            if (!order) return send(res, 404, { error: '订单不存在' });
            if (order.runnerId && order.runnerId !== user.id) return send(res, 409, { error: '任务已被接走' });
            if (['purchasing', 'ready'].indexOf(order.status) < 0) return send(res, 409, { error: '任务不可接' });
            order.runnerId = user.id;
            addLog('跑腿接单', order.id, user.name);
            saveDb();
            return send(res, 200, { order });
        }).catch((e) => send(res, 400, { error: e.message }));
    }

    // 运营看板
    if (method === 'GET' && pathname === '/api/admin/overview') {
        if (!requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN])) return send(res, 403, { error: '无权访问' });
        const counts = {};
        Object.keys(FLOW).forEach((s) => { counts[s] = db.orders.filter((o) => o.status === s).length; });
        const revenue = db.orders.filter((o) => o.status !== 'unpaid' && o.status !== 'cancelled')
            .reduce((s, o) => s + o.total, 0);
        return send(res, 200, {
            counts, revenue: money(revenue), totalOrders: db.orders.length,
            runners: db.users.filter((u) => u.role === ROLES.RUNNER).map(publicUser),
            buyers: db.users.filter((u) => u.role === ROLES.BUYER).map(publicUser),
            logs: db.logs.slice(0, 20), windows: WINDOWS,
        });
    }

    // 人员列表
    if (method === 'GET' && pathname === '/api/admin/users') {
        if (!requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN])) return send(res, 403, { error: '无权访问' });
        return send(res, 200, { users: db.users.map(publicUser) });
    }

    // 商品维护（运营/admin）
    if (pathname === '/api/admin/products' && method === 'POST') {
        if (!requireRole(user, [ROLES.OPERATOR, ROLES.ADMIN])) return send(res, 403, { error: '无权维护商品' });
        return readBody(req).then((body) => {
            const item = {
                id: body.id || 'p' + Date.now(),
                categoryId: body.categoryId || 'daily',
                name: String(body.name || '').slice(0, 30),
                spec: String(body.spec || '').slice(0, 40),
                price: money(body.price), image: body.image || '',
            };
            if (!item.name || !Number.isFinite(item.price) || item.price < 0) return send(res, 400, { error: '商品信息不完整' });
            const idx = PRODUCTS.findIndex((p) => p.id === item.id);
            if (idx >= 0) PRODUCTS[idx] = item; else PRODUCTS.push(item);
            addLog('维护商品', item.name, user.name);
            saveDb();
            return send(res, 200, { product: item });
        }).catch((e) => send(res, 400, { error: e.message }));
    }

    return send(res, 404, { error: '接口不存在' });
}

function publicUser(u) {
    return { id: u.id, name: u.name, role: u.role, phone: u.phone };
}

function canTransition(user, order, to) {
    if (user.role === ROLES.ADMIN || user.role === ROLES.OPERATOR) return true;
    if (user.role === ROLES.CUSTOMER) {
        return order.customerId === user.id && (to === 'purchasing' || to === 'cancelled');
    }
    if (user.role === ROLES.BUYER) {
        return order.buyerId === user.id && to === 'ready';
    }
    if (user.role === ROLES.RUNNER) {
        return order.runnerId === user.id && (to === 'delivering' || to === 'done');
    }
    return false;
}

const server = http.createServer((req, res) => {
    try {
        const url = new URL(req.url, 'http://localhost');
        Promise.resolve(route(req, res, url)).catch((error) => {
            send(res, 500, { error: error.message || '服务异常' });
        });
    } catch (error) {
        send(res, 400, { error: '请求格式错误' });
    }
});

server.listen(PORT, '0.0.0.0', () => {
    console.log('UU优选后端启动：http://localhost:' + PORT);
    console.log('演示 token：token-admin / token-ops / token-buyer / token-runner / token-customer');
});
