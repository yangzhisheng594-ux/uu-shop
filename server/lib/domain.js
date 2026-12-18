/**
 * 领域规则：订单状态机与权限矩阵
 * 单一事实来源——状态文案、合法流转、角色权限都从这里取，避免多处定义漂移。
 */

const ROLES = {
    CUSTOMER: 'customer',
    BUYER: 'buyer',
    RUNNER: 'runner',
    OPERATOR: 'operator',
    ADMIN: 'admin',
    DUTY: 'duty',
};

/**
 * 状态定义：
 * next: 目标状态 → 允许执行的角色
 * text: 展示文案
 * terminal: 终态
 */
const STATES = {
    unpaid: {
        text: '待付款',
        // purchasing 不再对顾客开放：付款只能走 /api/pay/confirm（演示）或 /api/pay/notify（微信验签）
        // 允许运营/管理员是为了线下收款确认，且只标记 offline-paid，不伪装成在线支付
        next: {
            purchasing: [ROLES.OPERATOR, ROLES.ADMIN],
            cancelled: [ROLES.CUSTOMER, ROLES.OPERATOR, ROLES.ADMIN],
        },
    },
    purchasing: {
        text: '待代购',
        next: {
            ready: [ROLES.BUYER, ROLES.OPERATOR, ROLES.ADMIN],
            cancelled: [ROLES.CUSTOMER, ROLES.OPERATOR, ROLES.ADMIN],
        },
    },
    ready: {
        text: '待取货',
        next: {
            delivering: [ROLES.RUNNER, ROLES.OPERATOR, ROLES.ADMIN],
            cancelled: [ROLES.OPERATOR, ROLES.ADMIN],
        },
    },
    delivering: {
        text: '配送中',
        // 顾客可确认收货（业务必备），跑腿/运营可代确认
        next: {
            done: [ROLES.CUSTOMER, ROLES.RUNNER, ROLES.OPERATOR, ROLES.ADMIN],
        },
    },
    done: { text: '已完成', next: {} },
    refunding: {
        text: '退款中',
        next: { cancelled: [ROLES.OPERATOR, ROLES.ADMIN] },
    },
    cancelled: { text: '已取消', next: {} },
};

/**
 * 拒单规则：代购员/跑腿员把已分配给自己的单退回任务池。
 * 苍穹外卖「拒单」会直接取消订单；本平台是代购配送，退回池子更合理，
 * 已付款订单不受影响，由平台重新派单。
 */
const REJECT_ALLOWED = {
    purchasing: [ROLES.BUYER, ROLES.OPERATOR, ROLES.ADMIN],
    ready: [ROLES.RUNNER, ROLES.OPERATOR, ROLES.ADMIN],
};

/** 用户催单：仅未结束的订单可催，同一单 60 秒内不重复提醒 */
const REMIND_ALLOWED = ['purchasing', 'ready', 'delivering'];

/** 兼容旧接口：状态 → 可流转目标列表 */
const FLOW = Object.keys(STATES).reduce((acc, key) => {
    acc[key] = Object.keys(STATES[key].next);
    return acc;
}, {});

const STATUS_TEXT = Object.keys(STATES).reduce((acc, key) => {
    acc[key] = STATES[key].text;
    return acc;
}, {});

function canTransition(user, order, to) {
    if (!user) return false;
    const current = STATES[order.status];
    if (!current) return false;
    const allowedRoles = current.next[to];
    if (!allowedRoles) return false;

    // 管理员与运营对任意合法流转放行，但仍受状态机约束
    if (user.role === ROLES.ADMIN || user.role === ROLES.OPERATOR) {
        return allowedRoles.indexOf(user.role) >= 0;
    }
    if (allowedRoles.indexOf(user.role) < 0) return false;

    // 非管理角色必须与订单存在归属关系
    if (user.role === ROLES.CUSTOMER) return order.customerId === user.id;
    if (user.role === ROLES.BUYER) return order.buyerId === user.id;
    if (user.role === ROLES.RUNNER) return order.runnerId === user.id;
    return false;
}

function canViewOrder(user, order) {
    if (!user) return false;
    if (user.role === ROLES.ADMIN || user.role === ROLES.OPERATOR) return true;
    if (user.role === ROLES.CUSTOMER) return order.customerId === user.id;
    if (user.role === ROLES.BUYER) {
        return order.buyerId === user.id || (order.status === 'purchasing' && !order.buyerId);
    }
    if (user.role === ROLES.RUNNER) return order.runnerId === user.id;
    return false;
}

/** 金额一律以「分」计算，只在出口转元，避免浮点累计误差 */
function toCents(yuan) {
    const n = Number(yuan);
    if (!isFinite(n)) return 0;
    return Math.round(n * 100);
}

function toYuan(cents) {
    return Math.round(cents) / 100;
}

module.exports = {
    ROLES,
    STATES,
    FLOW,
    STATUS_TEXT,
    REJECT_ALLOWED,
    REMIND_ALLOWED,
    canTransition,
    canViewOrder,
    toCents,
    toYuan,
};
