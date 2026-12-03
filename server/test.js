/**
 * UU优选后端集成测试
 * 运行：node server/test.js（自动启动临时端口，结束自动关闭）
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');

const PORT = 8901;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_FILE = path.join(__dirname, 'data', 'db.json');
const BACKUP = DB_FILE + '.test-backup';

function request(method, urlPath, token, body) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : '';
        const headers = { 'Content-Type': 'application/json' };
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
    if (fs.existsSync(DB_FILE)) {
        fs.copyFileSync(DB_FILE, BACKUP);
        fs.unlinkSync(DB_FILE);
    }
    const child = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
        env: Object.assign({}, process.env, { PORT: String(PORT) }),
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
        const paid = await request('POST', '/api/orders/' + oid, 'token-customer', { status: 'purchasing' });
        check('顾客支付进入待代购', () => assert.equal(paid.data.order.status, 'purchasing'));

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
        const claim = await request('POST', '/api/tasks/claim', 'token-runner', { orderId: oid });
        check('跑腿员接单成功', () => assert.equal(claim.data.order.runnerId, 'u_runner'));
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

        console.log('\n通过 ' + passed + ' 项断言');
    } finally {
        child.kill();
        if (fs.existsSync(BACKUP)) {
            fs.copyFileSync(BACKUP, DB_FILE);
            fs.unlinkSync(BACKUP);
        } else if (fs.existsSync(DB_FILE)) {
            fs.unlinkSync(DB_FILE);
        }
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exit(1);
});
