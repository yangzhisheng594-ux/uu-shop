/**
 * 三端联调验证：C端下单 → 运营派代购 → 代购完成 → 跑腿接单 → 取货 → 送达 → 后台看板
 * 运行：node tools/e2e.js
 * 会自动启动一个临时后端（端口 8907），结束后自动关闭并清理数据。
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const PORT = 8907;
const BASE = 'http://127.0.0.1:' + PORT;
const ROOT = path.dirname(__dirname);
const DB_FILE = path.join(ROOT, 'server', 'data', 'db.json');
const BACKUP = DB_FILE + '.e2e-backup';

function call(method, urlPath, token, body) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers.Authorization = 'Bearer ' + token;
        if (data) headers['Content-Length'] = Buffer.byteLength(data);
        const req = http.request(BASE + urlPath, { method, headers }, (res) => {
            let raw = '';
            res.on('data', (c) => { raw += c; });
            res.on('end', () => {
                if (!raw) return resolve({ status: res.statusCode, data: null });
                try { resolve({ status: res.statusCode, data: JSON.parse(raw) }); }
                catch (e) { reject(new Error('响应解析失败: ' + raw)); }
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

async function waitReady() {
    for (let i = 0; i < 50; i++) {
        try {
            const r = await call('GET', '/api/meta');
            if (r.status === 200) return;
        } catch (error) { /* 等待启动 */ }
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('后端启动超时');
}

function step(n, text, value) {
    console.log('  ' + n + '. ' + text + (value !== undefined ? ' → ' + value : ''));
}

async function main() {
    if (fs.existsSync(DB_FILE)) {
        fs.copyFileSync(DB_FILE, BACKUP);
        fs.unlinkSync(DB_FILE);
    }
    const child = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
        env: Object.assign({}, process.env, { PORT: String(PORT) }),
        stdio: 'ignore',
    });

    try {
        await waitReady();
        console.log('\n三端联调开始（C端 → 运营 → 代购 → 跑腿 → 看板）\n');

        const order = await call('POST', '/api/orders', 'token-customer', {
            items: [{ productId: 'milk', name: '纯牛奶', price: 6, qty: 2 }],
            address: { name: '王五', phone: '13700137000', detail: '7栋101' },
            remark: '送到楼下',
        });
        const oid = order.data.order.id;
        step(1, 'C端下单', oid + ' / ¥' + order.data.order.total);

        const paid = await call('POST', '/api/orders/' + oid, 'token-customer', { status: 'purchasing' });
        step(2, 'C端支付', paid.data.order.status);

        const assigned = await call('POST', '/api/orders/assign', 'token-ops', {
            orderId: oid, userId: 'u_buyer', type: 'buyer',
        });
        step(3, '运营派代购员', assigned.data.order.buyerId);

        const ready = await call('POST', '/api/orders/' + oid, 'token-buyer', {
            status: 'ready', receipt: '小票 #12345',
        });
        step(4, '代购完成（上传小票）', ready.data.order.status);

        const pool = await call('GET', '/api/tasks/available', 'token-runner');
        step(5, '跑腿端可接任务', pool.data.orders.length + ' 单');

        const claim = await call('POST', '/api/tasks/claim', 'token-runner', { orderId: oid });
        step(6, '跑腿员接单', claim.data.order.runnerId);

        const mine = await call('GET', '/api/orders', 'token-runner');
        step(7, '跑腿端我的配送', mine.data.orders.length + ' 单');

        const delivering = await call('POST', '/api/orders/' + oid, 'token-runner', { status: 'delivering' });
        step(8, '取货出发', delivering.data.order.status);

        const done = await call('POST', '/api/orders/' + oid, 'token-runner', { status: 'done' });
        step(9, '送达完成', done.data.order.status);

        const board = await call('GET', '/api/admin/overview', 'token-admin');
        step(10, '运营看板', '已完成 ' + board.data.counts.done + ' 单 / 营收 ¥' + board.data.revenue + ' / 日志 ' + board.data.logs.length + ' 条');

        const own = await call('GET', '/api/orders/' + oid, 'token-customer');
        step(11, 'C端看到最终状态', own.data.order.status);

        const timeline = own.data.order.history.map((h) => h.event || h.status).join(' → ');
        console.log('\n状态时间线：' + timeline);

        if (own.data.order.status !== 'done') throw new Error('最终状态不是 done');
        console.log('\n三端联调通过');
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
    console.error('\n联调失败：' + error.message);
    process.exit(1);
});
