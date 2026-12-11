/**
 * C 端 → 统一后端 同步桥（本地优先 + 失败重试队列）
 *
 * 设计：
 * 1. 页面调用方式不变，shop.js 的同步 API 保持原样；
 * 2. 每次同步带 clientRequestId，服务端按幂等键去重，重放不会产生重复订单；
 * 3. 网络失败不丢数据：进本地队列，按指数退避重试，下次启动继续；
 * 4. 后端不可用（未启动 / 域名未配置）时静默降级，本地流程不受影响。
 *
 * 正式环境把 BASE 换成备案域名下的 HTTPS 地址。
 */
const BASE = 'http://localhost:8787';
const TOKEN = 'token-customer';
const QUEUE_KEY = 'uu_sync_queue_v1';
const MAX_ATTEMPTS = 6;

function available() {
    return typeof wx !== 'undefined' && typeof wx.request === 'function';
}

function send(method, path, body, headers) {
    return new Promise((resolve) => {
        if (!available()) return resolve({ ok: false, data: null });
        try {
            wx.request({
                url: BASE + path,
                method: method,
                header: Object.assign({
                    'Content-Type': 'application/json',
                    'X-UU-Token': TOKEN,
                }, headers || {}),
                data: body || {},
                timeout: 5000,
                success(res) {
                    resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: res.data });
                },
                fail() {
                    resolve({ ok: false, status: 0, data: null });
                },
            });
        } catch (error) {
            resolve({ ok: false, status: 0, data: null });
        }
    });
}

function request(method, path, body, callback) {
    send(method, path, body).then((res) => {
        if (callback) callback(res.ok, res.data, res.status || 0);
    });
}

function readQueue() {
    try {
        const raw = wx.getStorageSync(QUEUE_KEY);
        return Array.isArray(raw) ? raw : [];
    } catch (error) {
        return [];
    }
}

function writeQueue(list) {
    try {
        wx.setStorageSync(QUEUE_KEY, list.slice(0, 50));
    } catch (error) {
        // 存储不可用时不阻断业务流程
    }
}

function enqueue(job) {
    const list = readQueue();
    if (list.some((j) => j.key === job.key)) return;
    list.push(job);
    writeQueue(list);
}

function dequeue(key) {
    writeQueue(readQueue().filter((j) => j.key !== key));
}

function jobFromOrder(order, action) {
    if (action === 'create') {
        return {
            key: 'create:' + order.id,
            kind: 'create',
            orderId: order.id,
            payload: {
                id: order.id,
                items: order.items,
                address: order.address,
                slot: order.slot,
                remark: order.remark,
                kind: order.kind,
                clientRequestId: order.id,
            },
            attempts: 0,
            nextAt: 0,
        };
    }
    if (action === 'cancel') {
        return {
            key: 'cancel:' + order.id,
            kind: 'cancel',
            orderId: order.id,
            payload: { status: 'cancelled', reason: order.cancelReason || '' },
            attempts: 0,
            nextAt: 0,
        };
    }
    if (action === 'done') {
        return {
            key: 'done:' + order.id,
            kind: 'done',
            orderId: order.id,
            payload: { status: 'done', note: 'C端确认收货' },
            attempts: 0,
            nextAt: 0,
        };
    }
    return {
        key: 'pay:' + order.id,
        kind: 'pay',
        orderId: order.id,
        // 顾客不再用通用状态接口自付，改走服务端受控支付确认
        payload: { orderId: order.id },
        attempts: 0,
        nextAt: 0,
    };
}

function execJob(job) {
    if (job.kind === 'create') {
        return send('POST', '/api/orders', job.payload, { 'Idempotency-Key': job.orderId });
    }
    if (job.kind === 'pay') {
        return send('POST', '/api/pay/confirm', job.payload);
    }
    return send('POST', '/api/orders/' + encodeURIComponent(job.orderId), job.payload);
}

function retryLater(job) {
    const attempts = (job.attempts || 0) + 1;
    // 业务错误（4xx 且非 429）不重试，避免死循环
    if (job.lastStatus >= 400 && job.lastStatus < 500 && job.lastStatus !== 429) return false;
    if (attempts >= MAX_ATTEMPTS) return false;
    job.attempts = attempts;
    job.nextAt = Date.now() + Math.min(300000, 2000 * Math.pow(2, attempts - 1));
    return true;
}

/** 把本地订单推到后端；失败入队，稍后自动重试 */
function pushOrder(order, action) {
    if (!order || !order.id) return;
    const job = jobFromOrder(order, action);
    execJob(job).then((res) => {
        if (res.ok) return;
        job.lastStatus = res.status;
        if (retryLater(job)) enqueue(job);
    });
}

/**
 * 用户催单：立即请求后端，结果通过回调交给页面。
 * 失败不入重试队列——催单是一次性动作，不能在没有确认成功时假装成功。
 */
function remind(orderId, callback) {
    if (!orderId) {
        if (callback) callback(false, null, 0);
        return;
    }
    request('POST', '/api/orders/' + encodeURIComponent(orderId) + '/remind', {}, (ok, data, status) => {
        if (callback) callback(ok, data, status);
    });
}

/** 重放队列，返回成功条数 */
function flush(callback) {
    if (!available()) {
        if (callback) callback(0);
        return;
    }
    const queue = readQueue().filter((j) => (j.nextAt || 0) <= Date.now());
    if (!queue.length) {
        if (callback) callback(0);
        return;
    }
    let done = 0;
    let index = 0;

    function next() {
        if (index >= queue.length) {
            if (callback) callback(done);
            return;
        }
        const job = queue[index++];
        execJob(job).then((res) => {
            if (res.ok) {
                done += 1;
                dequeue(job.key);
            } else {
                job.lastStatus = res.status;
                if (retryLater(job)) {
                    const list = readQueue();
                    const idx = list.findIndex((j) => j.key === job.key);
                    if (idx >= 0) {
                        list[idx] = job;
                        writeQueue(list);
                    }
                } else {
                    // 服务端明确拒绝（如订单已存在且状态不符），出队避免堆积
                    dequeue(job.key);
                }
            }
            next();
        });
    }

    next();
}

/** 订单状态进度序：只用更靠后的状态覆盖本地，避免后端滞后状态把本地 done 打回 delivering */
const STATUS_RANK = {
    unpaid: 0, refunding: 1, cancelled: 1, purchasing: 2,
    ready: 3, delivering: 4, done: 5,
};
function rankOf(status) {
    return STATUS_RANK[status] === undefined ? -1 : STATUS_RANK[status];
}

/** 从后端拉取当前顾客的订单，覆盖本地同 id 订单的状态 */
function pullOrders(callback) {
    request('GET', '/api/orders?limit=50', null, (ok, data) => {
        if (!ok || !data || !Array.isArray(data.orders)) {
            if (callback) callback(false);
            return;
        }
        try {
            const raw = wx.getStorageSync('uu_shop_orders_v1');
            const local = Array.isArray(raw) ? raw : [];
            const map = {};
            local.forEach((o) => { map[o.id] = o; });
            data.orders.forEach((remote) => {
                // 已付款订单取消后后端记 paymentStatus=refunding，C 端按退款中展示
                const remoteStatus = remote.status === 'cancelled' && remote.paymentStatus === 'refunding'
                    ? 'refunding' : remote.status;
                if (!map[remote.id]) {
                    // 远端有、本地无：换设备/清缓存后补入，避免订单在 C 端凭空消失
                    map[remote.id] = Object.assign({}, remote, { status: remoteStatus });
                    return;
                }
                const localStatus = map[remote.id].status;
                // 只在远端状态更靠后时更新 status；本地已确认收货不能被后端滞后的 delivering 覆盖
                const nextStatus = rankOf(remoteStatus) > rankOf(localStatus) ? remoteStatus : localStatus;
                map[remote.id] = Object.assign({}, map[remote.id], {
                    status: nextStatus,
                    runnerId: remote.runnerId,
                    history: remote.history,
                    orderNumber: remote.orderNumber || map[remote.id].orderNumber || '',
                    paymentStatus: remote.paymentStatus || '',
                    cancelReason: remote.cancelReason || map[remote.id].cancelReason || '',
                    cancelledAt: remote.cancelledAt || map[remote.id].cancelledAt || null,
                    remindAt: remote.remindAt || map[remote.id].remindAt || null,
                    remindCount: remote.remindCount || 0,
                });
            });
            wx.setStorageSync('uu_shop_orders_v1', local.map((o) => map[o.id] || o));
            if (callback) callback(true);
        } catch (error) {
            if (callback) callback(false);
        }
    });
}

module.exports = { pushOrder, pullOrders, flush, remind, request, BASE, QUEUE_KEY };
