/**
 * UU优选后端集成测试
 * 运行：node server/test.js（自动启动临时端口，结束自动关闭）
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { spawn } = require('child_process');

const PORT = 8901;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_FILE = path.join(os.tmpdir(), 'uu-test-' + process.pid + '.db');

function request(method, urlPath, token, body, extraHeaders) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : '';
        const headers = Object.assign({ 'Content-Type': 'application/json' }, extraHeaders || {});
        if (token) headers.Authorization = 'Bearer ' + token;
        if (data) headers['Content-Length'] = Buffer.byteLength(data);
        const req = http.request(BASE + urlPath, { method, headers }, (res) => {
            let raw = '';
            res.on('data', (c) => { raw += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, data: JSON.parse(raw) }); }
                catch (e) { reject(new Error('响应解析失败: ' + raw)); }
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

async function waitReady(child) {
    for (let i = 0; i < 40; i++) {
        try {
            const r = await request('GET', '/api/meta', null);
            if (r.status === 200) return;
        } catch (error) { /* 服务未就绪 */ }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('服务启动超时');
}

async function main() {
    const child = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
        env: Object.assign({}, process.env, {
            UU_SKIP_DOTENV: '1',
            PORT: String(PORT),
            DEMO_AUTH: '1',
            SESSION_SECRET: 'test-secret',
            UU_DB_FILE: DB_FILE,
            DUTY_ACCOUNT_1: '',
            DUTY_PASSWORD_1: '',
            DUTY_ACCOUNT_2: '',
            DUTY_PASSWORD_2: '',
        }),
        stdio: 'ignore',
    });
    let passed = 0;
    const check = (name, fn) => {
        try { fn(); passed++; console.log('  [通过] ' + name); }
        catch (error) { console.error('  [失败] ' + name + ': ' + error.message); throw error; }
    };

    try {
        await waitReady(child);
        console.log('\n1. 公共接口与鉴权');
        const meta = await request('GET', '/api/meta', null);
        check('元数据公开可访问', () => assert.equal(meta.status, 200));
        check('每日固定三趟配送', () => assert.equal(meta.data.windows.length, 3));
        const noAuth = await request('GET', '/api/orders', null);
        check('未登录查看订单被拒', () => assert.equal(noAuth.status, 401));
        const me = await request('GET', '/api/auth/me', 'token-admin');
        check('token 可解析用户', () => assert.equal(me.data.user.role, 'admin'));

        console.log('\n2. 下单与角色过滤');
        const created = await request('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'milk', name: '纯牛奶', price: 6, qty: 2 }],
            address: { name: '测试用户', phone: '13800138000', detail: '3栋502' },
        });
        check('顾客下单成功', () => assert.equal(created.status, 201));
        const oid = created.data.order.id;
        const runnerView = await request('GET', '/api/orders', 'token-runner');
        check('跑腿员看不到未派单订单', () => assert.equal(runnerView.data.orders.length, 0));
        const customerView = await request('GET', '/api/orders', 'token-customer');
        check('顾客能看到自己的订单', () => assert.equal(customerView.data.orders.length, 1));

        console.log('\n3. 状态机与权限');
        const skip = await request('POST', '/api/orders/' + oid, 'token-customer', { status: 'done' });
        check('顾客跳状态被拒', () => assert.equal(skip.status, 409));
        // P0-05 反向断言：顾客不能再用通用状态接口把自己订单改成已支付
        const selfPay = await request('POST', '/api/orders/' + oid, 'token-customer', { status: 'purchasing' });
        check('顾客无法通过通用接口自付', () => assert.equal(selfPay.status, 403));
        const paid = await request('POST', '/api/pay/confirm', 'token-customer', { orderId: oid });
        check('顾客经受控支付接口进入待代购', () => assert.equal(paid.data.order.status, 'purchasing'));
        check('支付后写入 paymentStatus', () => assert.equal(paid.data.order.paymentStatus, 'demo-paid'));

        console.log('\n4. 派单与接单');
        const assignBuyer = await request('POST', '/api/orders/assign', 'token-ops', {
            orderId: oid, userId: 'u_buyer', type: 'buyer',
        });
        check('派单给代购员', () => assert.equal(assignBuyer.data.order.buyerId, 'u_buyer'));
        const buyerDenied = await request('POST', '/api/orders/' + oid, 'token-runner', { status: 'ready' });
        check('跑腿员不能做代购动作', () => assert.equal(buyerDenied.status, 403));
        const ready = await request('POST', '/api/orders/' + oid, 'token-buyer', { status: 'ready' });
        check('代购完成进入待取货', () => assert.equal(ready.data.order.status, 'ready'));
        const available = await request('GET', '/api/tasks/available', 'token-runner');
        check('跑腿员看到可接任务', () => assert.equal(available.data.orders.length, 1));
        check('任务池不泄露顾客手机号', () => assert.equal(available.data.orders[0].address, undefined));
        check('任务池不泄露顾客姓名', () => assert.equal(available.data.orders[0].customerId, undefined));
        const claim = await request('POST', '/api/tasks/claim', 'token-runner', { orderId: oid });
        check('跑腿员接单成功', () => assert.equal(claim.data.order.runnerId, 'u_runner'));
        check('接单写入订单历史', () => assert.ok(claim.data.order.history.some((h) => h.note === '跑腿接单')));
        const claimHistoryBefore = claim.data.order.history.filter((h) => h.event === 'claim').length;
        const claimAgain = await request('POST', '/api/tasks/claim', 'token-runner', { orderId: oid });
        check('重复接单幂等不写重复历史', () =>
            assert.equal(claimAgain.data.order.history.filter((h) => h.event === 'claim').length, claimHistoryBefore));
        const mine = await request('GET', '/api/orders', 'token-runner');
        check('接单后出现在我的任务', () => assert.equal(mine.data.orders.length, 1));

        console.log('\n5. 配送流程');
        const deliver = await request('POST', '/api/orders/' + oid, 'token-runner', { status: 'delivering' });
        check('取货进入配送中', () => assert.equal(deliver.data.order.status, 'delivering'));
        const done = await request('POST', '/api/orders/' + oid, 'token-runner', { status: 'done' });
        check('送达完成订单', () => assert.equal(done.data.order.status, 'done'));
        const illegal = await request('POST', '/api/orders/' + oid, 'token-admin', { status: 'purchasing' });
        check('已完成不可重开', () => assert.equal(illegal.status, 409));

        console.log('\n6. 运营看板');
        const overview = await request('GET', '/api/admin/overview', 'token-ops');
        check('运营可看看板', () => assert.equal(overview.status, 200));
        check('看板统计已完成订单', () => assert.ok(overview.data.counts.done >= 1));
        check('看板含跑腿员列表', () => assert.ok(overview.data.runners.length >= 1));
        const opsDenied = await request('GET', '/api/admin/overview', 'token-runner');
        check('跑腿员访问看板被拒', () => assert.equal(opsDenied.status, 403));

        console.log('\n7. 安全与边界');
        // 客户端篡改价格：应被服务端商品表定价覆盖
        const tampered = await request('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'milk', price: 0.01, qty: 1 }],
            address: { name: '价格测试', phone: '13800138000', detail: '1栋101' },
        });
        check('客户端改价无效', () => assert.equal(tampered.data.order.total, 6));
        check('改价单来源仍为服务端商品名', () => assert.equal(tampered.data.order.items[0].name, '纯牛奶'));
        // P0-01 反向断言：商品项伪装 isRequest 也不能用客户端价
        const tamperedReq = await request('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'milk', isRequest: true, price: 0.01, qty: 1 }],
            address: { name: '伪装测试', phone: '13800138000', detail: '5栋505' },
        });
        check('商品项伪装需求单改价无效', () => assert.equal(tamperedReq.data.order.total, 6));
        check('伪装项不残留 isRequest', () => assert.equal(tamperedReq.data.order.items[0].isRequest, false));
        // P1-01 反向断言：伪造时段被服务端白名单覆盖
        const forged = await request('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'water', qty: 1 }],
            address: { name: '时段测试', phone: '13800138000', detail: '6栋606' },
            slot: { id: 'day', date: '1999-01-01', dayLabel: '昨天', dateText: '昨天 1999-01-01' },
        });
        check('伪造时段日期被服务端覆盖', () => assert.notEqual(forged.data.order.slot.date, '1999-01-01'));
        // 未知商品不允许兜底成 0 元单
        const unknown = await request('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'not-exist', price: 0.01, qty: 1 }],
        });
        check('未知商品被拒绝', () => assert.equal(unknown.status, 400));
        // 分页
        const paged = await request('GET', '/api/orders?limit=1', 'token-customer');
        check('分页 limit 生效', () => assert.equal(paged.data.orders.length, 1));
        check('分页返回总数与是否还有', () => {
            assert.equal(paged.data.total, 4); // oid + tampered + tamperedReq + forged
            assert.equal(paged.data.hasMore, true);
            assert.equal(paged.data.limit, 1);
        });
        // 需求单允许自定义预估金额，且不参与商品表校验
        const requestOrder = await request('POST', '/api/orders', 'token-customer', {
            kind: 'request',
            items: [{ productId: 'custom', name: '东方树叶', price: 5, qty: 2, isRequest: true }],
            address: { name: '需求测试', phone: '13800138001', detail: '2栋202' },
        });
        check('代购需求单保留自定义金额', () => assert.equal(requestOrder.data.order.total, 10));
        // 未知接口返回 JSON 404，而不是挂起或 500
        const notFound = await request('GET', '/api/not-exist', 'token-admin');
        check('未知接口返回 404', () => assert.equal(notFound.status, 404));
        // P1-03 反向断言：数组 body 必须被拒为 400，而不是让 body.xxx 抛 500
        const arrayBody = await request('POST', '/api/orders', 'token-customer', [1, 2, 3]);
        check('数组请求体返回 400 而非 500', () => assert.equal(arrayBody.status, 400));

        console.log('\n8. 幂等与健康检查');
        const idemKey = 'idem-' + Date.now();
        const idemBody = {
            items: [{ productId: 'water', qty: 1 }],
            address: { name: '幂等测试', phone: '13800138002', detail: '4栋404' },
        };
        const first = await request('POST', '/api/orders', 'token-customer', idemBody, { 'Idempotency-Key': idemKey });
        const second = await request('POST', '/api/orders', 'token-customer', idemBody, { 'Idempotency-Key': idemKey });
        check('首次幂等下单返回 201', () => assert.equal(first.status, 201));
        check('重复幂等下单返回同一订单', () => assert.equal(second.data.order.id, first.data.order.id));
        check('重复请求被标记为重放', () => assert.equal(second.data.replayed, true));
        // P0-02 反向断言：其他用户复用同一幂等键不能拿到别人的订单
        const crossUser = await request('POST', '/api/orders', 'token-ops', idemBody, { 'Idempotency-Key': idemKey });
        check('跨用户复用幂等键不串单', () => assert.notEqual(crossUser.data.order.id, first.data.order.id));
        check('跨用户下单为全新订单', () => assert.equal(crossUser.status, 201));

        const health = await request('GET', '/healthz', null);
        check('健康检查可用', () => assert.equal(health.status, 200));
        check('健康检查报告数据可写', () => assert.equal(health.data.dbWritable, true));

        // ---- 苍穹外卖对齐能力 ----
        console.log('\n14. 订单号 / 催单 / 拒单 / 搜索 / 统计');
        const newOrder = await request('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'tissue', qty: 2 }],
            address: { name: '赵六', phone: '13600136000', detail: '9栋301' },
        });
        const oid2 = newOrder.data.order.id;
        check('订单有独立订单号', () => assert.match(newOrder.data.order.orderNumber, /^\d{12}$/));

        const remindUnpaid = await request('POST', '/api/orders/' + oid2 + '/remind', 'token-customer', {});
        check('未付款订单不能催单', () => assert.equal(remindUnpaid.status, 409));
        await request('POST', '/api/pay/confirm', 'token-customer', { orderId: oid2 });
        const remind = await request('POST', '/api/orders/' + oid2 + '/remind', 'token-customer', {});
        check('用户可催单', () => assert.equal(remind.data.order.remindCount, 1));
        const remindAgain = await request('POST', '/api/orders/' + oid2 + '/remind', 'token-customer', {});
        check('60 秒内重复催单被拒', () => assert.equal(remindAgain.status, 409));

        const assignB = await request('POST', '/api/orders/assign', 'token-ops', {
            orderId: oid2, userId: 'u_buyer', type: 'buyer',
        });
        check('代购员接单成功', () => assert.equal(assignB.data.order.buyerId, 'u_buyer'));
        const reject = await request('POST', '/api/tasks/reject', 'token-buyer', {
            orderId: oid2, reason: '该商品缺货',
        });
        check('拒单后退回任务池', () => assert.equal(reject.data.order.buyerId, null));
        check('拒单不改变订单状态', () => assert.equal(reject.data.order.status, 'purchasing'));
        const rejectAgain = await request('POST', '/api/tasks/reject', 'token-buyer', {
            orderId: oid2, reason: '再拒一次',
        });
        check('非本人不能重复拒单', () => assert.equal(rejectAgain.status, 403));

        const search = await request('GET', '/api/admin/search?keyword=13600136000', 'token-admin');
        check('按手机号搜索命中', () => assert.ok(search.data.orders.some((o) => o.id === oid2)));
        const searchMiss = await request('GET', '/api/admin/search?keyword=不存在的号码', 'token-admin');
        check('搜索无结果返回空', () => assert.equal(searchMiss.data.orders.length, 0));
        const stat = await request('GET', '/api/admin/statistics?days=7', 'token-admin');
        check('统计返回 7 天序列', () => assert.equal(stat.data.series.length, 7));
        check('统计包含状态分布', () => assert.ok(stat.data.byStatus.unpaid >= 0));
        check('统计包含催单总数', () => assert.ok(stat.data.reminders >= 1));

        const cancelPaid = await request('POST', '/api/orders/' + oid2, 'token-customer', {
            status: 'cancelled', reason: '不需要了',
        });
        check('取消写入原因', () => assert.equal(cancelPaid.data.order.cancelReason, '不需要了'));
        check('已付款取消进入退款中', () => assert.equal(cancelPaid.data.order.paymentStatus, 'refunding'));

        console.log('\n15. 运行监控与告警');
        const alerts = await request('GET', '/api/admin/alerts', 'token-admin');
        check('管理员可查看运行告警', () => assert.equal(alerts.status, 200));
        check('告警含滑动窗口计数', () => assert.ok(alerts.data.current.requests >= 1));
        check('告警含阈值配置', () => assert.ok(alerts.data.thresholds.requestLimit > 0));
        check('告警接口返回外发开关状态', () => assert.equal(typeof alerts.data.webhookEnabled, 'boolean'));
        const alertsDenied = await request('GET', '/api/admin/alerts', 'token-runner');
        check('跑腿员不能查看告警', () => assert.equal(alertsDenied.status, 403));
        // 外发载荷格式：不依赖真实 webhook，只验证各平台消息体结构
        const { buildPayload } = require('./lib/notifier');
        const sample = { message: '测试', value: 5, threshold: 3, at: '2026-01-01T00:00:00Z' };
        check('generic 外发载荷含 text', () => assert.ok(buildPayload(sample, 'generic').text));
        check('wecom 外发载荷格式正确', () => assert.equal(buildPayload(sample, 'wecom').text.content.length > 0, true));
        check('feishu 外发载荷格式正确', () => assert.ok(buildPayload(sample, 'feishu').content));

        console.log('\n通过 ' + passed + ' 项断言');
    } finally {
        child.kill();
        for (const suffix of ['', '-wal', '-shm']) {
            try { if (fs.existsSync(DB_FILE + suffix)) fs.unlinkSync(DB_FILE + suffix); } catch (error) { /* 忽略清理失败 */ }
        }
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exit(1);
});
