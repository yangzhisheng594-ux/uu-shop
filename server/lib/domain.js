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
        next: {
            purchasing: [ROLES.CUSTOMER, ROLES.OPERATOR, ROLES.ADMIN],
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
        next: {
            done: [ROLES.RUNNER, ROLES.OPERATOR, ROLES.ADMIN],
        },
    },
    done: { text: '已完成', next: {} },
    cancelled: { text: '已取消', next: {} },
};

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
    canTransition,
    canViewOrder,
    toCents,
    toYuan,
};
