/**
 * UU优选 · 超市代购配送
 * 用户下单或直接提需求 → 我们到超市代购 → 跑腿送到指定地点。
 * 商品图留空，页面用占位块；后续上传图片后填入 image 字段即可自动显示。
 * 数据全部基于 wx.storage，接后端时只替换本文件的读写实现。
 */

const CART_KEY = 'uu_shop_cart_v1';
const ORDER_KEY = 'uu_shop_orders_v1';
const ADDRESS_KEY = 'uu_shop_address_v1';
const ADDRESS_BOOK_KEY = 'uu_shop_address_book_v1';
const USER_KEY = 'uu_shop_user_v1';
const REQUEST_KEY = 'uu_shop_pending_request';
const SEQ_KEY = 'uu_shop_order_seq_v1';

// 输入上限：防止脏数据把金额/数量撑爆
const MAX_QTY = 999;
const MAX_PRICE = 999999;
const MAX_BUDGET = 999999;
const MAX_STORED_ORDERS = 100;

const STORE = {
    name: 'UU优选',
    service: '超市代购 · 跑腿送达',
    address: '华中农业大学校内 · 代购点',
    notice: '付款后我们前往超市采购，再交给跑腿送出',
};

// 每天固定三趟配送，不提供自选时间
const WINDOWS = [
    { id: 'noon', label: '午间配送', time: '11:00 - 12:00', start: 11 * 60, end: 12 * 60 },
    { id: 'evening', label: '晚间配送', time: '18:00 - 19:00', start: 18 * 60, end: 19 * 60 },
    { id: 'night', label: '夜间配送', time: '22:00 - 22:30', start: 22 * 60, end: 22 * 60 + 30 },
];

const CATEGORIES = [
    { id: 'drinks', name: '饮料' },
    { id: 'snacks', name: '零食' },
    { id: 'fresh', name: '鲜食' },
    { id: 'daily', name: '日用' },
];

// 常用清单：超市里常见的日常小东西。image 留空 => 页面显示占位块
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

const STATUS = {
    unpaid: '待付款',
    purchasing: '待代购',
    ready: '待取货',
    delivering: '配送中',
    refunding: '退款中',
    done: '已完成',
    cancelled: '已取消',
};

// 合法的订单状态流转：非法跳转一律忽略，不静默写入
const STATUS_FLOW = {
    unpaid: ['purchasing', 'cancelled'],
    purchasing: ['ready', 'delivering', 'done', 'cancelled'],
    ready: ['delivering', 'done'],
    delivering: ['done'],
    refunding: ['cancelled'],
    done: [],
    cancelled: [],
};

// 取消原因选项，供订单列表/详情的弹窗复用
const CANCEL_REASONS = ['不想要了', '填错地址', '改买别的', '其他'];

// 存储不可用（超配额/被禁用）时保留本会话内存态，保证页面流程不中断
const memoryStore = {};
const failedKeys = {};

// 后端同步桥：后端不可用时静默降级，不影响本地流程
let remoteSync = null;
try {
    remoteSync = require('./remote-sync');
} catch (error) {
    remoteSync = null;
}
function syncToRemote(order, action) {
    if (!remoteSync || !remoteSync.pushOrder) return;
    try { remoteSync.pushOrder(order, action); } catch (error) { /* 同步失败不阻断本地 */ }
}

function read(key, fallback) {
    let value;
    let broken = false;
    try {
        value = wx.getStorageSync(key);
    } catch (error) {
        value = undefined;
        broken = true;
    }
    const hasMemory = Object.prototype.hasOwnProperty.call(memoryStore, key);
    // 写入失败过的 key 以本会话内存态为准，避免读到旧值
    if (broken || failedKeys[key] || value === '' || value === null || value === undefined) {
        return hasMemory ? memoryStore[key] : fallback;
    }
    return value;
}

function write(key, value) {
    memoryStore[key] = value;
    try {
        wx.setStorageSync(key, value);
        delete failedKeys[key];
        return value;
    } catch (error) {
        failedKeys[key] = true;
        // 订单列表超配额时，保留最近若干条后重试
        if (key === ORDER_KEY && Array.isArray(value) && value.length > MAX_STORED_ORDERS) {
            const trimmed = value.slice(0, MAX_STORED_ORDERS);
            memoryStore[key] = trimmed;
            try {
                wx.setStorageSync(key, trimmed);
                delete failedKeys[key];
                return trimmed;
            } catch (ignored) {
                // 仍失败则仅保留内存态
            }
        }
    }
    return value;
}

function pad(n) {
    return n < 10 ? '0' + n : '' + n;
}

function formatTime(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
        ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

function toNumber(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function safeNumber(value, fallback) {
    const n = toNumber(value);
    return n === null ? fallback : n;
}

function safePrice(value) {
    const n = toNumber(value);
    if (n === null || n < 0) return 0;
    return Math.min(MAX_PRICE, Math.round(n * 100) / 100);
}

function safeQty(value, fallback) {
    const n = toNumber(value);
    if (n === null || n <= 0) return fallback;
    return Math.min(MAX_QTY, Math.floor(n));
}

function safeTimestamp(value, fallback) {
    const n = toNumber(value);
    if (n === null || n < 0) return fallback;
    return n;
}

function safeCounter(value) {
    const n = toNumber(value);
    if (n === null || n < 0) return 0;
    return Math.floor(n);
}

function money(n) {
    return Math.round(n * 100) / 100;
}

function normalizeAddress(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = Object.assign({}, src);
    out.name = typeof src.name === 'string' ? src.name : '';
    out.phone = typeof src.phone === 'string' ? src.phone : '';
    out.detail = typeof src.detail === 'string' ? src.detail : '';
    return out;
}

function normalizeRequest(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = Object.assign({}, raw);
    if (out.request !== null && out.request !== undefined && typeof out.request !== 'string') {
        out.request = String(out.request);
    }
    return out;
}

function normalizeSlot(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = Object.assign({}, raw);
    out.start = safeNumber(raw.start, 0);
    out.end = safeNumber(raw.end, 0);
    out.date = typeof raw.date === 'string' ? raw.date : '';
    if (typeof raw.id !== 'string') out.id = '';
    if (typeof raw.label !== 'string') out.label = '';
    if (typeof raw.time !== 'string') out.time = '';
    return out;
}

function normalizeCartItem(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const p = getProduct(raw.productId);
    if (!p) return null;
    return { productId: p.id, qty: safeQty(raw.qty, 1) };
}

function normalizeOrderItem(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const p = getProduct(raw.productId);
    const productId = typeof raw.productId === 'string' && raw.productId ? raw.productId : (p ? p.id : 'request');
    const price = safePrice(raw.price !== null && raw.price !== undefined ? raw.price : (p ? p.price : 0));
    const qty = safeQty(raw.qty, 1);
    const isRequest = raw.isRequest === true || productId === 'request';
    return {
        productId: productId,
        name: typeof raw.name === 'string' && raw.name ? raw.name : (p ? p.name : '代购需求'),
        spec: typeof raw.spec === 'string' ? raw.spec : '',
        image: typeof raw.image === 'string' ? raw.image : '',
        price: price,
        qty: qty,
        subtotal: safePrice(raw.subtotal !== null && raw.subtotal !== undefined ? raw.subtotal : price * qty),
        isRequest: isRequest,
    };
}

function normalizeOrder(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!id) return null;
    const items = Array.isArray(raw.items) ? raw.items.map(normalizeOrderItem).filter(Boolean) : [];
    const subtotalSum = money(items.reduce((sum, it) => sum + it.subtotal, 0));
    const qtySum = items.reduce((sum, it) => sum + it.qty, 0);
    const totalRaw = toNumber(raw.total);
    const countRaw = toNumber(raw.count);
    const createdAt = safeTimestamp(raw.createdAt, 0);
    const status = STATUS[raw.status] ? raw.status : 'unpaid';
    const numberRaw = raw.orderNumber;
    const orderNumber = (typeof numberRaw === 'string' ||
        (typeof numberRaw === 'number' && Number.isFinite(numberRaw)))
        ? String(numberRaw).slice(0, 32) : '';
    return {
        id: id,
        orderNumber: orderNumber,
        cancelReason: typeof raw.cancelReason === 'string' ? raw.cancelReason.slice(0, 100) : '',
        remindAt: raw.remindAt === null || raw.remindAt === undefined ? null : safeTimestamp(raw.remindAt, null),
        remindCount: safeCounter(raw.remindCount),
        cancelledAt: raw.cancelledAt === null || raw.cancelledAt === undefined ? null : safeTimestamp(raw.cancelledAt, null),
        paymentStatus: typeof raw.paymentStatus === 'string' ? raw.paymentStatus.slice(0, 20) : '',
        createdAt: createdAt,
        createdText: typeof raw.createdText === 'string' && raw.createdText
            ? raw.createdText
            : (createdAt > 0 ? formatTime(createdAt) : ''),
        items: items,
        total: totalRaw !== null && totalRaw >= 0 ? safePrice(totalRaw) : subtotalSum,
        count: countRaw !== null && countRaw > 0 ? Math.min(MAX_QTY, Math.floor(countRaw)) : qtySum,
        address: normalizeAddress(raw.address),
        slot: normalizeSlot(raw.slot),
        remark: typeof raw.remark === 'string' ? raw.remark : '',
        status: status,
        kind: raw.kind === 'request' ? 'request' : 'goods',
        paidAt: raw.paidAt === null || raw.paidAt === undefined ? null : safeTimestamp(raw.paidAt, null),
        purchasedAt: raw.purchasedAt === null || raw.purchasedAt === undefined ? null : safeTimestamp(raw.purchasedAt, null),
        doneAt: raw.doneAt === null || raw.doneAt === undefined ? null : safeTimestamp(raw.doneAt, null),
        doneText: typeof raw.doneText === 'string' ? raw.doneText : '',
    };
}

function getProduct(id) {
    for (let i = 0; i < PRODUCTS.length; i++) {
        if (PRODUCTS[i].id === id) return PRODUCTS[i];
    }
    return null;
}

function searchProducts(keyword) {
    const k = (typeof keyword === 'string' ? keyword : '').trim().toLowerCase();
    if (!k) return PRODUCTS.slice();
    return PRODUCTS.filter((p) => (p.name + p.spec).toLowerCase().indexOf(k) >= 0);
}

// ---------------------------------------------------------------- 购物车
function getCart() {
    const raw = read(CART_KEY, []);
    if (!Array.isArray(raw)) return [];
    const index = {};
    const result = [];
    for (let i = 0; i < raw.length; i++) {
        const item = normalizeCartItem(raw[i]);
        if (!item) continue;
        if (index[item.productId] !== undefined) {
            const target = result[index[item.productId]];
            target.qty = Math.min(MAX_QTY, target.qty + item.qty);
        } else {
            index[item.productId] = result.length;
            result.push(item);
        }
    }
    return result;
}

function getCartDetail() {
    return getCart().map((it) => {
        const p = getProduct(it.productId);
        const price = safePrice(p.price);
        return {
            productId: p.id,
            name: p.name,
            spec: p.spec,
            image: p.image,
            price: price,
            qty: it.qty,
            subtotal: money(price * it.qty),
            isRequest: false,
        };
    });
}

function getCartCount() {
    return getCart().reduce((sum, it) => sum + it.qty, 0);
}

function getCartTotal() {
    return money(getCartDetail().reduce((sum, it) => sum + it.subtotal, 0));
}

function addToCart(productId, qty) {
    if (!getProduct(productId)) return getCart();
    const n = safeQty(qty, 1);
    const cart = getCart();
    const found = cart.filter((it) => it.productId === productId)[0];
    if (found) {
        found.qty = Math.min(MAX_QTY, safeQty(found.qty, 1) + n);
    } else {
        cart.push({ productId: productId, qty: n });
    }
    return write(CART_KEY, cart);
}

function setCartQty(productId, qty) {
    const n = toNumber(qty);
    let cart = getCart();
    if (n === null || n <= 0) {
        cart = cart.filter((it) => it.productId !== productId);
    } else {
        const capped = Math.min(MAX_QTY, Math.floor(n));
        cart = cart.map((it) => (it.productId === productId ? { productId: it.productId, qty: capped } : it));
    }
    return write(CART_KEY, cart);
}

function clearCart() {
    return write(CART_KEY, []);
}

// ---------------------------------------------------------------- 代购需求
function getPendingRequest() {
    return normalizeRequest(read(REQUEST_KEY, null));
}

function savePendingRequest(request) {
    return write(REQUEST_KEY, normalizeRequest(request));
}

function clearPendingRequest() {
    return write(REQUEST_KEY, null);
}

// ---------------------------------------------------------------- 配送时段
function getWindows() {
    return WINDOWS.map((w) => ({ id: w.id, label: w.label, time: w.time, start: w.start, end: w.end }));
}

/** 今天尚未发出的车次；今天全发出则给出明天三趟 */
function getDeliveryOptions() {
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const available = WINDOWS.filter((w) => minutes < w.start);
    const useTomorrow = available.length === 0;
    const list = useTomorrow ? WINDOWS : available;
    // Date 构造时 date+1 会自动跨天/跨月/跨年
    const base = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (useTomorrow ? 1 : 0));
    const date = pad(base.getMonth() + 1) + '-' + pad(base.getDate());
    return list.map((w) => ({
        id: w.id,
        label: w.label,
        time: w.time,
        start: w.start,
        end: w.end,
        date: date,
        dayLabel: useTomorrow ? '明天' : '今天',
        dateText: (useTomorrow ? '明天' : '今天') + ' ' + date,
    }));
}

// ---------------------------------------------------------------- 用户资料
function getUser() {
    const raw = read(USER_KEY, {});
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
        nickname: typeof src.nickname === 'string' ? src.nickname : '',
        avatar: typeof src.avatar === 'string' ? src.avatar : '',
        phone: typeof src.phone === 'string' ? src.phone : '',
    };
}

function saveUser(patch) {
    const src = patch && typeof patch === 'object' ? patch : {};
    const current = getUser();
    const next = {
        nickname: String(src.nickname !== undefined ? src.nickname : current.nickname).slice(0, 20),
        avatar: String(src.avatar !== undefined ? src.avatar : current.avatar).slice(0, 300),
        phone: String(src.phone !== undefined ? src.phone : current.phone).slice(0, 11),
    };
    write(USER_KEY, next);
    return next;
}

// ---------------------------------------------------------------- 收货地址簿
function normalizeAddressItem(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const base = normalizeAddress(src);
    return {
        id: typeof src.id === 'string' && src.id ? src.id : newAddressId(),
        name: base.name,
        phone: base.phone,
        detail: base.detail,
        tag: typeof src.tag === 'string' ? src.tag.slice(0, 6) : '',
        isDefault: !!src.isDefault,
    };
}

function newAddressId() {
    return 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1000);
}

function getAddresses() {
    const raw = read(ADDRESS_BOOK_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeAddressItem).filter((a) => a.name || a.phone || a.detail);
}

function persistAddresses(list) {
    const clean = Array.isArray(list) ? list.slice(0, 20) : [];
    write(ADDRESS_BOOK_KEY, clean);
    return clean;
}

function addAddress(address) {
    const src = address && typeof address === 'object' ? address : {};
    const list = getAddresses();
    const item = normalizeAddressItem(Object.assign({}, src, {
        id: newAddressId(),
        isDefault: list.length === 0 ? true : !!src.isDefault,
    }));
    if (item.isDefault) list.forEach((a) => { a.isDefault = false; });
    list.unshift(item);
    persistAddresses(list);
    return item;
}

function updateAddress(id, patch) {
    const list = getAddresses();
    let idx = -1;
    for (let i = 0; i < list.length; i++) {
        if (list[i].id === id) idx = i;
    }
    if (idx < 0) return null;
    const merged = normalizeAddressItem(Object.assign({}, list[idx], patch || {}, { id: id }));
    if (merged.isDefault) list.forEach((a) => { a.isDefault = false; });
    list[idx] = merged;
    persistAddresses(list);
    return merged;
}

function removeAddress(id) {
    const list = getAddresses().filter((a) => a.id !== id);
    if (list.length > 0 && !list.some((a) => a.isDefault)) list[0].isDefault = true;
    return persistAddresses(list);
}

function setDefaultAddress(id) {
    const list = getAddresses();
    list.forEach((a) => { a.isDefault = a.id === id; });
    return persistAddresses(list);
}

/** 兼容旧接口：返回当前默认地址 */
function getAddress() {
    const list = getAddresses();
    for (let i = 0; i < list.length; i++) {
        if (list[i].isDefault) {
            return { id: list[i].id, name: list[i].name, phone: list[i].phone, detail: list[i].detail };
        }
    }
    if (list.length > 0) {
        return { id: list[0].id, name: list[0].name, phone: list[0].phone, detail: list[0].detail };
    }
    return normalizeAddress(read(ADDRESS_KEY, {}));
}

/** 兼容旧接口：写入并同步进地址簿（同内容去重） */
function saveAddress(address) {
    const a = normalizeAddress(address);
    write(ADDRESS_KEY, a);
    const list = getAddresses();
    let hit = null;
    for (let i = 0; i < list.length; i++) {
        if (list[i].name === a.name && list[i].phone === a.phone && list[i].detail === a.detail) {
            hit = list[i];
        }
    }
    if (hit) setDefaultAddress(hit.id);
    else addAddress({ name: a.name, phone: a.phone, detail: a.detail, isDefault: true });
    return a;
}

// ---------------------------------------------------------------- 订单
function getOrders() {
    const raw = read(ORDER_KEY, []);
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeOrder).filter(Boolean);
}

function getOrder(id) {
    const orders = getOrders();
    for (let i = 0; i < orders.length; i++) {
        if (orders[i].id === id) return orders[i];
    }
    return null;
}

/** 递增序列 + 时间戳；同时校验已存在订单，确保同毫秒并发不碰撞 */
function nextOrderId() {
    let seq = safeCounter(read(SEQ_KEY, 0));
    const stamp = formatTime(Date.now()).replace(/[-: ]/g, '');
    const used = {};
    getOrders().forEach((o) => { used[o.id] = true; });
    let id;
    do {
        seq += 1;
        id = 'UU' + stamp + '-' + seq;
    } while (used[id]);
    write(SEQ_KEY, seq);
    return id;
}

function buildOrder(items, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const now = Date.now();
    const safeItems = Array.isArray(items) ? items.map(normalizeOrderItem).filter(Boolean) : [];
    const order = {
        id: nextOrderId(),
        // 12 位订单号由后端生成并回写；本地单暂缺，页面回退 id
        orderNumber: '',
        cancelReason: '',
        remindAt: null,
        remindCount: 0,
        cancelledAt: null,
        paymentStatus: 'unpaid',
        createdAt: now,
        createdText: formatTime(now),
        items: safeItems,
        total: money(safeItems.reduce((sum, it) => sum + it.subtotal, 0)),
        count: safeItems.reduce((sum, it) => sum + it.qty, 0),
        address: normalizeAddress(opts.address),
        slot: normalizeSlot(opts.slot),
        remark: typeof opts.remark === 'string' ? opts.remark : '',
        status: 'unpaid',
        kind: opts.kind === 'request' ? 'request' : 'goods',
        paidAt: null,
        purchasedAt: null,
        doneAt: null,
        doneText: '',
    };
    const orders = getOrders();
    orders.unshift(order);
    write(ORDER_KEY, orders);
    return order;
}

/** 常用清单结算，成功后清空购物车 */
function createOrder(options) {
    const items = getCartDetail();
    if (items.length === 0) return null;
    const order = buildOrder(items, options);
    clearCart();
    syncToRemote(order, 'create');
    return order;
}

/** 商品详情「立即购买」：只结算该商品，不动购物车其他商品 */
function createDirectOrder(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const p = getProduct(opts.productId);
    if (!p) return null;
    const qty = safeQty(opts.qty, 1);
    const price = safePrice(p.price);
    const items = [{
        productId: p.id, name: p.name, spec: p.spec, image: p.image,
        price: price, qty: qty, subtotal: money(price * qty), isRequest: false,
    }];
    const order = buildOrder(items, opts);
    if (order) syncToRemote(order, 'create');
    return order;
}

/** 自定义代购需求单：用户写下想买的东西与预估价 */
function createRequestOrder(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const name = typeof opts.request === 'string' ? opts.request.trim() : '';
    if (!name) return null;
    const budgetRaw = toNumber(opts.budget);
    const budget = budgetRaw !== null && budgetRaw > 0
        ? Math.min(MAX_BUDGET, money(budgetRaw))
        : 0;
    const brand = typeof opts.brand === 'string' ? opts.brand.trim() : '';
    const qtyText = typeof opts.quantity === 'string'
        ? opts.quantity.trim()
        : (opts.quantity !== null && opts.quantity !== undefined ? String(opts.quantity) : '');
    const items = [{
        productId: 'request',
        name: name,
        spec: [brand, qtyText].filter(Boolean).join(' · ') || '代购需求',
        image: '',
        price: budget,
        qty: 1,
        subtotal: budget,
        isRequest: true,
    }];
    const order = buildOrder(items, {
        address: opts.address,
        slot: opts.slot,
        remark: opts.remark,
        kind: 'request',
    });
    clearPendingRequest();
    if (order) syncToRemote(order, 'create');
    return order;
}

function isValidTransition(from, to) {
    if (!STATUS[from] || !STATUS[to]) return false;
    const next = STATUS_FLOW[from];
    return Array.isArray(next) && next.indexOf(to) >= 0;
}

function getNextStatuses(status) {
    return STATUS_FLOW[status] ? STATUS_FLOW[status].slice() : [];
}

function payOrder(id) {
    const order = updateOrder(id, { status: 'purchasing', paidAt: Date.now() });
    syncToRemote(order, 'pay');
    return order;
}

function markPurchased(id) {
    return updateOrder(id, { purchasedAt: Date.now() });
}

/** 兼容旧调用：不传 reason 时写入空串 */
function cancelOrder(id, reason) {
    const text = typeof reason === 'string' ? reason.slice(0, 100) : '';
    const order = updateOrder(id, { status: 'cancelled', cancelReason: text, cancelledAt: Date.now() });
    if (order && order.status === 'cancelled') syncToRemote(order, 'cancel');
    return order;
}

/**
 * 再来一单：把已完成/已取消订单里的商品重新加入购物车。
 * 需求单（含旧订单里的需求条目）跳过，不写入购物车。
 * 返回 { added, skipped }；订单不存在返回 null。
 */
function reorder(orderId) {
    const order = getOrder(orderId);
    if (!order) return null;
    if (order.kind === 'request') return { added: 0, skipped: true };
    const items = (Array.isArray(order.items) ? order.items : []).filter((it) =>
        it && !it.isRequest && it.productId !== 'request' && getProduct(it.productId));
    items.forEach((it) => addToCart(it.productId, it.qty));
    return { added: items.length, skipped: false };
}

/**
 * 确认收货：只有真实已进入配送时段（或后端已置 delivering）才允许。
 * 防止用户到点看到「配送中」展示态就把实际还没取货的订单提前确认掉。
 */
function canConfirmReceipt(order) {
    if (!order) return false;
    if (order.status === 'delivering' || order.status === 'done') return true;
    if (order.status !== 'purchasing' && order.status !== 'ready') return false;
    const d = new Date();
    const minutes = d.getHours() * 60 + d.getMinutes();
    const today = pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    return !!(order.slot && order.slot.date === today && minutes >= order.slot.start);
}

function confirmReceipt(id) {
    const order = getOrder(id);
    if (!canConfirmReceipt(order)) return order || null;
    const now = Date.now();
    const next = updateOrder(id, { status: 'done', doneAt: now, doneText: formatTime(now) });
    if (next && next.status === 'done') syncToRemote(next, 'done');
    return next;
}

function updateOrder(id, patch) {
    const orders = getOrders();
    let index = -1;
    for (let i = 0; i < orders.length; i++) {
        if (orders[i].id === id) { index = i; break; }
    }
    if (index < 0) return null;
    const current = orders[index];
    const next = patch && typeof patch === 'object' && !Array.isArray(patch)
        ? Object.assign({}, patch)
        : {};
    // 非法状态流转：返回原订单且不落库，避免静默接受
    if (Object.prototype.hasOwnProperty.call(next, 'status') &&
        !isValidTransition(current.status, next.status)) {
        return current;
    }
    const updated = normalizeOrder(Object.assign({}, current, next));
    if (!updated) return current;
    orders[index] = updated;
    write(ORDER_KEY, orders);
    return updated;
}

/** 待代购订单进入配送时段后呈现「配送中」，无需商家端操作 */
function displayStatus(order) {
    if (!order) return '';
    if (order.status !== 'purchasing') return order.status;
    const now = new Date();
    const minutes = now.getHours() * 60 + now.getMinutes();
    const today = pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    if (order.slot && order.slot.date === today && minutes >= order.slot.start) {
        return 'delivering';
    }
    return 'purchasing';
}

module.exports = {
    STORE,
    CATEGORIES,
    PRODUCTS,
    STATUS,
    CANCEL_REASONS,
    formatTime,
    getWindows,
    getDeliveryOptions,
    getProduct,
    searchProducts,
    getCart,
    getCartDetail,
    getCartCount,
    getCartTotal,
    addToCart,
    setCartQty,
    clearCart,
    getPendingRequest,
    savePendingRequest,
    clearPendingRequest,
    getUser,
    saveUser,
    getAddress,
    saveAddress,
    getAddresses,
    addAddress,
    updateAddress,
    removeAddress,
    setDefaultAddress,
    getOrders,
    getOrder,
    createOrder,
    createDirectOrder,
    createRequestOrder,
    reorder,
    payOrder,
    markPurchased,
    cancelOrder,
    confirmReceipt,
    canConfirmReceipt,
    displayStatus,
    isValidTransition,
    getNextStatuses,
};
