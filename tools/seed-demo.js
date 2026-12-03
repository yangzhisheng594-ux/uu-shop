/**
 * 演示数据：造几笔处于不同阶段的订单，供跑腿端预览使用
 * 用法：node tools/seed-demo.js [base]
 */
const BASE = process.argv[2] || 'http://localhost:8787';

async function api(method, path, token, body) {
    const res = await fetch(BASE + path, {
        method,
        headers: Object.assign(
            { 'Content-Type': 'application/json' },
            token ? { Authorization: 'Bearer ' + token } : {}
        ),
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
    if (!res.ok) throw new Error(path + ' -> ' + res.status + ' ' + text);
    return data;
}

const ADDR = [
    { name: '陈晓', phone: '13812345678', detail: '荟园 7 栋 502' },
    { name: '刘婷', phone: '13987654321', detail: '博园 3 栋 201' },
    { name: '王浩', phone: '13700001111', detail: '图书馆南门自习区' },
];

const GOODS = [
    [{ productId: 'water', name: '矿泉水 550ml', price: 2, qty: 2 }, { productId: 'chips', name: '薯片 原味', price: 6, qty: 1 }],
    [{ productId: 'milk', name: '纯牛奶 250ml', price: 6, qty: 2 }],
    [{ productId: 'tissue', name: '抽纸 三层', price: 9, qty: 1 }, { productId: 'pen', name: '中性笔 0.5mm', price: 3, qty: 2 }],
];

async function main() {
    const meta = await api('GET', '/api/meta');
    const windows = meta.windows || [];
    const slots = windows.slice(0, 3);
    const created = [];

    for (let i = 0; i < GOODS.length; i++) {
        const order = await api('POST', '/api/orders', 'token-customer', {
            items: GOODS[i],
            address: ADDR[i],
            slot: slots[i % slots.length],
            remark: i === 0 ? '麻烦放宿舍门口，谢谢' : '',
        });
        created.push(order.order);
    }

    // 单 1：已支付，等代购（跑腿员看不到，用于后台演示）
    await api('POST', '/api/orders/' + created[0].id, 'token-customer', { status: 'purchasing' });

    // 单 2：已支付 → 代购完成，待取货（跑腿端可接）
    await api('POST', '/api/orders/' + created[1].id, 'token-customer', { status: 'purchasing' });
    await api('POST', '/api/orders/assign', 'token-ops', { orderId: created[1].id, userId: 'u_buyer', type: 'buyer' });
    await api('POST', '/api/orders/' + created[1].id, 'token-buyer', { status: 'ready', note: '小票金额 12.00 元' });

    // 单 3：代购完成 → 派跑腿 → 已取货配送中
    await api('POST', '/api/orders/' + created[2].id, 'token-customer', { status: 'purchasing' });
    await api('POST', '/api/orders/assign', 'token-ops', { orderId: created[2].id, userId: 'u_buyer', type: 'buyer' });
    await api('POST', '/api/orders/' + created[2].id, 'token-buyer', { status: 'ready', note: '小票金额 15.00 元' });
    await api('POST', '/api/orders/assign', 'token-ops', { orderId: created[2].id, userId: 'u_runner', type: 'runner' });
    await api('POST', '/api/orders/' + created[2].id, 'token-runner', { status: 'delivering' });

    console.log('演示数据已生成：');
    created.forEach((o, i) => console.log('  ' + o.id + '  ¥' + o.total + '  ' + ADDR[i].detail));
    console.log('\n待取货 1 单（可接任务），配送中 1 单，待代购 1 单');
}

main().catch((e) => { console.error('失败：' + e.message); process.exit(1); });
