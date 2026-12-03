/**
 * C 端 → 统一后端 的轻量同步桥
 * 设计原则：
 * 1. 不改动页面调用方式，shop.js 的同步 API 保持不变；
 * 2. 后端不可用（未启动 / 真机 localhost / 无 wx.request）时静默降级，本地流程不受影响；
 * 3. 只在下单与支付时推送，后续流转由运营端和跑腿端在后端完成。
 *
 * 真机联调时把 BASE 改成电脑局域网 IP，例如 http://192.168.1.10:8787
 */
const BASE = 'http://localhost:8787';
const TOKEN = 'token-customer';

function available() {
    return typeof wx !== 'undefined' && typeof wx.request === 'function';
}

function request(method, path, body, callback) {
    if (!available()) return;
    try {
        wx.request({
            url: BASE + path,
            method: method,
            header: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + TOKEN,
            },
            data: body || {},
            timeout: 3000,
            success(res) {
                if (callback) callback(res.statusCode >= 200 && res.statusCode < 300, res.data);
            },
            fail() {
                if (callback) callback(false, null);
            },
        });
    } catch (error) {
        // 同步失败不影响本地流程
    }
}

/** 把本地订单推到后端。用同一个 id，避免两端订单对不上 */
function pushOrder(order, action) {
    if (!order || !order.id) return;
    if (action === 'create') {
        request('POST', '/api/orders', {
            id: order.id,
            items: order.items,
            address: order.address,
            slot: order.slot,
            remark: order.remark,
            kind: order.kind,
        });
        return;
    }
    if (action === 'pay') {
        request('POST', '/api/orders/' + order.id, { status: 'purchasing', note: 'C端支付' });
    }
}

/** 从后端拉取属于当前演示顾客的订单，覆盖本地同 id 订单的状态 */
function pullOrders(callback) {
    request('GET', '/api/orders', null, (ok, data) => {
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
                if (map[remote.id]) {
                    map[remote.id] = Object.assign({}, map[remote.id], {
                        status: remote.status,
                        runnerId: remote.runnerId,
                        history: remote.history,
                    });
                }
            });
            wx.setStorageSync('uu_shop_orders_v1', local.map((o) => map[o.id] || o));
            if (callback) callback(true);
        } catch (error) {
            if (callback) callback(false);
        }
    });
}

module.exports = { pushOrder, pullOrders, request, BASE };
