/**
 * UU优选 数据层断言测试（Node 环境）。
 * 模拟 wx.storage，直接 require miniprogram/utils/shop.js，不改动小程序源码。
 * 运行：node tools/test_shop.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SHOP_PATH = path.join(__dirname, '..', 'miniprogram', 'utils', 'shop.js');
const KEYS = {
    cart: 'uu_shop_cart_v1',
    orders: 'uu_shop_orders_v1',
    request: 'uu_shop_pending_request',
    seq: 'uu_shop_order_seq_v1',
    address: 'uu_shop_address_v1',
};

let storage = new Map();
let setHook = null;

global.wx = {
    getStorageSync(key) {
        return storage.has(key) ? storage.get(key) : '';
    },
    setStorageSync(key, value) {
        if (setHook) setHook(key, value);
        storage.set(key, value);
    },
    removeStorageSync(key) {
        storage.delete(key);
    },
};

function setRaw(key, value) {
    storage.set(key, value);
}

/** 每组测试重新载入模块，隔离 shop.js 的内存态与失败标记 */
function loadShop() {
    storage = new Map();
    setHook = null;
    delete require.cache[require.resolve(SHOP_PATH)];
    return require(SHOP_PATH);
}

const RealDate = Date;
function withFakeNow(fake, fn) {
    class FakeDate extends RealDate {
        constructor(...args) {
            if (args.length === 0) super(fake.getTime());
            else super(...args);
        }
        static now() {
            return fake.getTime();
        }
    }
    global.Date = FakeDate;
    try {
        fn();
    } finally {
        global.Date = RealDate;
    }
}

let passed = 0;
let failed = 0;

function section(title) {
    console.log('\n' + title);
}

function test(name, fn) {
    try {
        fn();
        passed++;
        console.log('  [通过] ' + name);
    } catch (error) {
        failed++;
        console.log('  [失败] ' + name + ' — ' + (error && error.message ? error.message : error));
    }
}

function ok(condition, message) {
    if (!condition) throw new Error(message || '断言失败');
}

function eq(actual, expected, message) {
    if (actual !== expected) {
        throw new Error((message || '值不相等') + '：实际 ' + JSON.stringify(actual) + '，期望 ' + JSON.stringify(expected));
    }
}

let shop = loadShop();

section('1. 购物车 CRUD 与数量边界');
test('初始购物车为空', () => {
    eq(shop.getCart().length, 0);
    eq(shop.getCartCount(), 0);
    eq(shop.getCartTotal(), 0);
});
test('新增商品并合并同款数量', () => {
    shop.addToCart('water', 2);
    eq(shop.getCart().length, 1);
    eq(shop.getCart()[0].qty, 2);
    eq(shop.getCartTotal(), 4);
    shop.addToCart('water', 3);
    eq(shop.getCart().length, 1);
    eq(shop.getCart()[0].qty, 5);
    eq(shop.getCartTotal(), 10);
});
test('非法商品 ID 不写入购物车', () => {
    const before = JSON.stringify(shop.getCart());
    shop.addToCart('not-exist', 5);
    eq(JSON.stringify(shop.getCart()), before);
});
test('数量 0/负数/非数字回退为 1', () => {
    shop.clearCart(); shop.addToCart('milk', 0); eq(shop.getCart()[0].qty, 1);
    shop.clearCart(); shop.addToCart('milk', -3); eq(shop.getCart()[0].qty, 1);
    shop.clearCart(); shop.addToCart('milk', 'abc'); eq(shop.getCart()[0].qty, 1);
});
test('数量上限 999 且不再增长', () => {
    shop.clearCart(); shop.addToCart('milk', 100000); eq(shop.getCart()[0].qty, 999);
    shop.addToCart('milk', 1); eq(shop.getCart()[0].qty, 999);
});
test('setCartQty 修改数量与删除条目', () => {
    shop.clearCart(); shop.addToCart('milk', 5);
    shop.setCartQty('milk', 3); eq(shop.getCart()[0].qty, 3);
    shop.setCartQty('milk', 0); eq(shop.getCart().length, 0);
});
test('setCartQty 超限截断到 999', () => {
    shop.addToCart('milk', 1); shop.setCartQty('milk', 5000); eq(shop.getCart()[0].qty, 999);
});
test('setCartQty 不存在商品不影响购物车', () => {
    const before = JSON.stringify(shop.getCart());
    shop.setCartQty('nope', 2);
    eq(JSON.stringify(shop.getCart()), before);
});
test('脏购物车重复条目合并、非法商品过滤', () => {
    shop.clearCart();
    setRaw(KEYS.cart, [
        { productId: 'water', qty: 2 },
        { productId: 'water', qty: 3 },
        { productId: 'bogus', qty: 1 },
    ]);
    eq(shop.getCart().length, 1);
    eq(shop.getCart()[0].qty, 5);
});

section('2. 下单清空购物车');
shop = loadShop();
test('结算生成待付款订单并清空购物车', () => {
    shop.addToCart('water', 2);
    const order = shop.createOrder({
        address: { name: '张三', phone: '13800000000', detail: '3栋502' },
        slot: { id: 'noon', date: '06-15', start: 660, end: 720 },
    });
    ok(order && order.id, '未返回订单');
    eq(order.status, 'unpaid');
    eq(order.items.length, 1);
    eq(order.total, 4);
    eq(order.count, 2);
    eq(shop.getCart().length, 0);
    eq(shop.getCartCount(), 0);
    eq(shop.getOrder(order.id).id, order.id);
    eq(shop.getOrders().length, 1);
});
test('空购物车结算返回 null', () => {
    eq(shop.createOrder({}), null);
});

section('3. 立即购买不动购物车');
shop = loadShop();
test('只结算指定商品，购物车保持不变', () => {
    shop.addToCart('water', 2);
    const order = shop.createDirectOrder({ productId: 'milk', qty: 3 });
    ok(order, '未返回订单');
    eq(order.items.length, 1);
    eq(order.items[0].productId, 'milk');
    eq(order.total, 18);
    eq(order.count, 3);
    eq(shop.getCart().length, 1);
    eq(shop.getCart()[0].productId, 'water');
    eq(shop.getCart()[0].qty, 2);
});
test('非法商品立即购买返回 null 且购物车不变', () => {
    eq(shop.createDirectOrder({ productId: 'bogus' }), null);
    eq(shop.getCart().length, 1);
});

section('4. 代购需求单与草稿清理');
shop = loadShop();
test('保存并读取草稿', () => {
    shop.savePendingRequest({ request: '牙膏', budget: '15' });
    eq(shop.getPendingRequest().request, '牙膏');
});
test('创建需求单后草稿被清理', () => {
    const order = shop.createRequestOrder({ request: '牙膏', budget: 15, brand: '', quantity: '2 支' });
    ok(order && order.kind === 'request', '未生成需求单');
    eq(order.items[0].isRequest, true);
    eq(order.items[0].productId, 'request');
    eq(order.items[0].spec, '2 支');
    eq(order.total, 15);
    eq(shop.getPendingRequest(), null);
});
test('空需求内容返回 null', () => {
    eq(shop.createRequestOrder({ request: '   ' }), null);
});
test('预算脏数据兜底为 0 与上限 999999', () => {
    eq(shop.createRequestOrder({ request: 'A', budget: 'abc' }).total, 0);
    eq(shop.createRequestOrder({ request: 'B', budget: 999999999 }).total, 999999);
});

section('5. 支付状态流转');
shop = loadShop();
const payOrder = shop.createDirectOrder({ productId: 'water', qty: 1 });
test('支付后进入待代购并记录支付时间', () => {
    const next = shop.payOrder(payOrder.id);
    eq(next.status, 'purchasing');
    ok(next.paidAt > 0, 'paidAt 未记录');
    eq(shop.getOrder(payOrder.id).status, 'purchasing');
});
test('合法流转表正确', () => {
    ok(shop.isValidTransition('unpaid', 'purchasing'));
    ok(shop.isValidTransition('purchasing', 'delivering'));
    ok(shop.isValidTransition('purchasing', 'done'));
    ok(shop.isValidTransition('delivering', 'done'));
    ok(shop.isValidTransition('unpaid', 'cancelled'));
    eq(shop.isValidTransition('done', 'purchasing'), false);
});
test('getNextStatuses 返回副本，外部修改不影响内部', () => {
    const statuses = shop.getNextStatuses('unpaid');
    statuses.push('done');
    eq(shop.getNextStatuses('unpaid').indexOf('done'), -1);
});

section('6. 非法状态流转被拒');
shop = loadShop();
test('已完成订单不能被再次支付', () => {
    const order = shop.createDirectOrder({ productId: 'water', qty: 1 });
    setRaw(KEYS.orders, [Object.assign({}, order, { status: 'done' })]);
    eq(shop.payOrder(order.id).status, 'done');
    eq(shop.getOrder(order.id).status, 'done');
});
test('已取消订单不能确认收货', () => {
    const order = shop.createDirectOrder({ productId: 'water', qty: 1 });
    setRaw(KEYS.orders, [Object.assign({}, order, { status: 'cancelled' })]);
    eq(shop.confirmReceipt(order.id).status, 'cancelled');
});
test('待付款订单不能直接确认收货', () => {
    const order = shop.createDirectOrder({ productId: 'water', qty: 1 });
    eq(shop.confirmReceipt(order.id).status, 'unpaid');
});
test('不存在的订单操作返回 null', () => {
    eq(shop.payOrder('no-such-id'), null);
    eq(shop.cancelOrder('no-such-id'), null);
});

section('7. 确认收货');
shop = loadShop();
const pad2 = (n) => (n < 10 ? '0' + n : '' + n);
const todayStr = (() => { const d = new Date(); return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); })();
// 已进入配送窗口的时段（start=0 表示今天 00:00 起可配送）
const arrivedSlot = { id: 'noon', label: '午间配送', time: '11:00 - 12:00', start: 0, end: 720, date: todayStr, dayLabel: '今天', dateText: '今天 ' + todayStr };
// 尚未到配送窗口的时段（未来日期）
const futureSlot = Object.assign({}, arrivedSlot, { date: '2099-01-01', dayLabel: '', dateText: '' });

test('支付后确认收货写入完成状态与时间', () => {
    const order = shop.createDirectOrder({ productId: 'water', qty: 1, slot: arrivedSlot });
    shop.payOrder(order.id);
    const done = shop.confirmReceipt(order.id);
    eq(done.status, 'done');
    ok(done.doneAt > 0, 'doneAt 未记录');
    ok(typeof done.doneText === 'string' && done.doneText.length > 0, 'doneText 未记录');
    eq(shop.getOrder(order.id).status, 'done');
});

test('未到配送时段不能提前确认收货（P1-14 反向断言）', () => {
    const order = shop.createDirectOrder({ productId: 'water', qty: 1, slot: futureSlot });
    shop.payOrder(order.id);
    const result = shop.confirmReceipt(order.id);
    eq(result.status, 'purchasing');
    eq(shop.getOrder(order.id).status, 'purchasing');
    eq(shop.canConfirmReceipt(order), false);
});

test('delivering 真实状态恒可确认收货', () => {
    // 直接注入 delivering 状态的订单，验证 canConfirmReceipt 不依赖展示层推算
    const now = Date.now();
    const key = 'uu_shop_orders_v1';
    const list = shop.getOrders();
    list.unshift({ id: 'D-DELIVER-1', status: 'delivering', items: [{ productId: 'water', qty: 1, price: 3, subtotal: 3 }], total: 3, slot: null, paidAt: now, createdAt: now, createdText: '', history: [] });
    wx.setStorageSync(key, list);
    const injected = shop.getOrder('D-DELIVER-1');
    eq(shop.canConfirmReceipt(injected), true);
});

section('8. 取消订单');
shop = loadShop();
test('待付款订单可取消且无后续状态', () => {
    const order = shop.createDirectOrder({ productId: 'water', qty: 1 });
    eq(shop.cancelOrder(order.id).status, 'cancelled');
    eq(shop.getNextStatuses('cancelled').length, 0);
    eq(shop.cancelOrder(order.id).status, 'cancelled');
});

section('9. 配送时段与跨天/跨月/跨年');
shop = loadShop();
test('固定三趟配置合法且唯一', () => {
    const windows = shop.getWindows();
    eq(windows.length, 3);
    eq(new Set(windows.map((w) => w.id)).size, 3);
    ok(windows.every((w) => w.start < w.end));
});
test('凌晨展示今天三趟', () => {
    withFakeNow(new RealDate(2026, 5, 15, 5, 0), () => {
        const options = shop.getDeliveryOptions();
        eq(options.length, 3);
        ok(options.every((o) => o.dayLabel === '今天' && o.date === '06-15'));
    });
});
test('午间之后只剩两趟', () => {
    withFakeNow(new RealDate(2026, 5, 15, 11, 30), () => {
        const options = shop.getDeliveryOptions();
        eq(options.length, 2);
        ok(options.every((o) => o.dayLabel === '今天'));
        eq(options[0].id, 'evening');
    });
});
test('晚间之后只剩夜间一趟', () => {
    withFakeNow(new RealDate(2026, 5, 15, 18, 30), () => {
        const options = shop.getDeliveryOptions();
        eq(options.length, 1);
        eq(options[0].id, 'night');
    });
});
test('夜间之后跨天展示明天三趟', () => {
    withFakeNow(new RealDate(2026, 5, 15, 23, 0), () => {
        const options = shop.getDeliveryOptions();
        eq(options.length, 3);
        ok(options.every((o) => o.dayLabel === '明天' && o.date === '06-16'));
    });
});
test('跨月：1 月 31 日后展示 2 月 1 日', () => {
    withFakeNow(new RealDate(2026, 0, 31, 23, 0), () => {
        eq(shop.getDeliveryOptions()[0].date, '02-01');
    });
});
test('跨年：12 月 31 日后展示 1 月 1 日', () => {
    withFakeNow(new RealDate(2026, 11, 31, 23, 0), () => {
        eq(shop.getDeliveryOptions()[0].date, '01-01');
    });
});
test('到达配送时段后展示配送中', () => {
    withFakeNow(new RealDate(2026, 5, 15, 11, 30), () => {
        const nowOrder = shop.createDirectOrder({
            productId: 'water', qty: 1, slot: { id: 'noon', date: '06-15', start: 660, end: 720 },
        });
        shop.payOrder(nowOrder.id);
        eq(shop.displayStatus(shop.getOrder(nowOrder.id)), 'delivering');
        const laterOrder = shop.createDirectOrder({
            productId: 'water', qty: 1, slot: { id: 'evening', date: '06-15', start: 1080, end: 1140 },
        });
        shop.payOrder(laterOrder.id);
        eq(shop.displayStatus(shop.getOrder(laterOrder.id)), 'purchasing');
    });
});

section('10. 订单 ID 唯一');
shop = loadShop();
test('连续下单 ID 不重复', () => {
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push(shop.createDirectOrder({ productId: 'water', qty: 1 }).id);
    eq(new Set(ids).size, 5);
});
test('同一毫秒下单 ID 不重复', () => {
    withFakeNow(new RealDate(2026, 5, 15, 10, 0, 0, 0), () => {
        const ids = [];
        for (let i = 0; i < 3; i++) ids.push(shop.createDirectOrder({ productId: 'water', qty: 1 }).id);
        eq(new Set(ids).size, 3);
    });
});
test('序号重置后与已有 ID 冲突时自动跳过', () => {
    shop = loadShop(); // 隔离前面测试留下的订单与序号
    withFakeNow(new RealDate(2026, 5, 15, 10, 0, 0, 0), () => {
        const first = shop.createDirectOrder({ productId: 'water', qty: 1 });
        setRaw(KEYS.seq, 0);
        const second = shop.createDirectOrder({ productId: 'water', qty: 1 });
        ok(first.id !== second.id, '重复 ID 未被规避');
        ok(second.id.endsWith('-2'), '未跳过冲突序号：' + second.id);
    });
});

section('11. 脏数据容错');
shop = loadShop();
test('购物车非数组按空处理', () => {
    setRaw(KEYS.cart, 'oops');
    eq(shop.getCart().length, 0);
});
test('购物车非法项过滤、负数与字符串数量规范化', () => {
    setRaw(KEYS.cart, [
        { productId: 'bogus', qty: 9 },
        { productId: 'water', qty: -5 },
        { productId: 'milk', qty: '4' },
    ]);
    const cart = shop.getCart();
    eq(cart.length, 2);
    eq(cart[0].qty, 1);
    eq(cart[1].qty, 4);
});
test('订单非数组按空处理', () => {
    setRaw(KEYS.orders, {});
    eq(shop.getOrders().length, 0);
});
test('订单脏字段规范化：无 ID 过滤、非法状态回退、金额与数量重算', () => {
    setRaw(KEYS.orders, [
        null,
        { items: [{ productId: 'water', qty: -2, price: 'abc' }] },
        { id: 'X1', status: 'unknown', total: -1, count: -3, items: [{ productId: 'water', qty: 2, price: 2 }] },
    ]);
    const orders = shop.getOrders();
    eq(orders.length, 1);
    eq(orders[0].status, 'unpaid');
    eq(orders[0].total, 4);
    eq(orders[0].count, 2);
    eq(orders[0].slot, null);
});
test('地址、草稿与时间脏数据兜底', () => {
    setRaw(KEYS.address, 'not-an-object');
    const address = shop.getAddress();
    eq(address.name, '');
    eq(address.phone, '');
    eq(address.detail, '');
    setRaw(KEYS.request, [1, 2]);
    eq(shop.getPendingRequest(), null);
    eq(shop.formatTime('bad'), '');
});

section('12. 存储异常兜底');
shop = loadShop();
test('写入抛错时购物车保留本会话内存态', () => {
    setHook = () => { throw new Error('QuotaExceededError'); };
    shop.clearCart();
    shop.addToCart('water', 2);
    eq(shop.getCart().length, 1);
    eq(shop.getCart()[0].qty, 2);
    setHook = null;
});
test('订单列表超配额写入时裁剪到 100 条后重试', () => {
    const bulk = [];
    for (let i = 0; i < 105; i++) {
        bulk.push({ id: 'B' + i, status: 'unpaid', items: [], total: 0, count: 0 });
    }
    setRaw(KEYS.orders, bulk);
    let calls = 0;
    setHook = (key) => {
        if (key === KEYS.orders) {
            calls++;
            if (calls === 1) throw new Error('QuotaExceededError');
        }
    };
    const first = shop.getOrders()[0];
    const result = shop.cancelOrder(first.id);
    setHook = null;
    ok(result && result.status === 'cancelled');
    eq(calls, 2);
    eq(storage.get(KEYS.orders).length, 100);
    eq(shop.getOrders().length, 100);
});

section('12.5 用户资料与地址簿');
test('默认用户为空资料', () => {
    const user = shop.getUser();
    eq(user.nickname, '');
    eq(user.avatar, '');
    eq(user.phone, '');
});
test('保存用户资料并回读', () => {
    shop.saveUser({ nickname: '小杨', avatar: '/tmp/a.png', phone: '13800138000' });
    const user = shop.getUser();
    eq(user.nickname, '小杨');
    eq(user.phone, '13800138000');
});
test('新增首个地址自动设为默认', () => {
    const a = shop.addAddress({ name: '张三', phone: '13800138001', detail: '3栋502', tag: '宿舍' });
    ok(a.isDefault === true);
    eq(shop.getAddresses().length, 1);
    eq(shop.getAddress().detail, '3栋502');
});
test('第二个地址不抢占默认', () => {
    const b = shop.addAddress({ name: '李四', phone: '13800138002', detail: '5栋201' });
    eq(b.isDefault, false);
    eq(shop.getAddress().name, '张三');
});
test('切换默认地址', () => {
    const target = shop.getAddresses().find((a) => a.name === '李四');
    shop.setDefaultAddress(target.id);
    eq(shop.getAddress().name, '李四');
});
test('编辑地址', () => {
    const target = shop.getAddresses().find((a) => a.name === '李四');
    const updated = shop.updateAddress(target.id, { detail: '5栋203', tag: '教学楼' });
    eq(updated.detail, '5栋203');
    eq(shop.getAddress().detail, '5栋203');
});
test('删除默认地址后自动补位', () => {
    const list = shop.getAddresses();
    const defId = list.find((a) => a.isDefault).id;
    shop.removeAddress(defId);
    const rest = shop.getAddresses();
    eq(rest.length, 1);
    eq(rest[0].isDefault, true);
});
test('旧接口 saveAddress 同步进地址簿', () => {
    shop.saveAddress({ name: '王五', phone: '13800138003', detail: '7栋101' });
    const list = shop.getAddresses();
    ok(list.some((a) => a.detail === '7栋101'));
    eq(shop.getAddress().detail, '7栋101');
});
test('地址簿上限 20 条', () => {
    for (let i = 0; i < 25; i++) {
        shop.addAddress({ name: '压测' + i, phone: '13900000000', detail: '楼' + i });
    }
    ok(shop.getAddresses().length <= 20);
});

section('12.6 订单增强能力');
shop = loadShop();
test('reorder 把已完成订单商品重新加入购物车', () => {
    shop.clearCart();
    const order = shop.createDirectOrder({ productId: 'water', qty: 2 });
    const result = shop.reorder(order.id);
    ok(result && result.added === 1 && result.skipped === false, 'reorder 未加购');
    eq(shop.getCart().length, 1);
    eq(shop.getCart()[0].productId, 'water');
    eq(shop.getCart()[0].qty, 2);
});
test('reorder 不动需求单', () => {
    shop.clearCart();
    const req = shop.createRequestOrder({ request: '牙膏', budget: 10 });
    const result = shop.reorder(req.id);
    ok(result && result.skipped === true && result.added === 0, '需求单应跳过');
    eq(shop.getCart().length, 0);
    eq(shop.reorder('no-such-id'), null);
});
test('cancelOrder 写入取消原因且兼容旧调用', () => {
    const a = shop.createDirectOrder({ productId: 'water', qty: 1 });
    const cancelled = shop.cancelOrder(a.id, '填错地址');
    eq(cancelled.status, 'cancelled');
    eq(cancelled.cancelReason, '填错地址');
    eq(shop.getOrder(a.id).cancelReason, '填错地址');
    const b = shop.createDirectOrder({ productId: 'milk', qty: 1 });
    eq(shop.cancelOrder(b.id).cancelReason, '');
});
test('旧订单缺订单号等新字段不崩且回退为空', () => {
    setRaw(KEYS.orders, [{ id: 'OLD-1', status: 'done', items: [{ productId: 'water', qty: 1 }] }]);
    const old = shop.getOrder('OLD-1');
    ok(old, '旧订单被过滤');
    eq(old.orderNumber, '');
    eq(old.cancelReason, '');
    eq(old.remindAt, null);
    eq(old.remindCount, 0);
    eq(shop.reorder('OLD-1').added, 1);
});
test('催单时间与次数脏数据容错', () => {
    setRaw(KEYS.orders, [
        { id: 'R1', status: 'purchasing', remindAt: 'abc', remindCount: 'oops' },
        { id: 'R2', status: 'purchasing', remindAt: 1700000000000, remindCount: 2 },
    ]);
    const bad = shop.getOrder('R1');
    eq(bad.remindAt, null);
    eq(bad.remindCount, 0);
    const good = shop.getOrder('R2');
    eq(good.remindAt, 1700000000000);
    eq(good.remindCount, 2);
});
test('退款中状态可识别且允许流转到取消', () => {
    eq(shop.STATUS.refunding, '退款中');
    ok(shop.isValidTransition('refunding', 'cancelled'));
    const order = shop.createDirectOrder({ productId: 'water', qty: 1 });
    setRaw(KEYS.orders, [Object.assign({}, order, { status: 'refunding', paymentStatus: 'refunding' })]);
    eq(shop.getOrder(order.id).status, 'refunding');
    eq(shop.displayStatus(shop.getOrder(order.id)), 'refunding');
});

section('13. 业务文案');
test('shop.js 不含咖啡相关文案', () => {
    const source = fs.readFileSync(SHOP_PATH, 'utf8');
    const forbidden = /咖啡|coffee|latte|espresso|拿铁|美式|卡布奇诺|摩卡|意式浓缩/i;
    ok(!forbidden.test(source), 'shop.js 含咖啡相关文案');
});
test('业务定位为超市代购配送', () => {
    const source = fs.readFileSync(SHOP_PATH, 'utf8');
    ok(source.indexOf('超市代购') >= 0, '缺少超市代购定位');
});

console.log('\n汇总：通过 ' + passed + '，失败 ' + failed + '，共 ' + (passed + failed));
if (failed > 0) process.exit(1);
