const shop = require('../../utils/shop');
const remoteSync = require('../../utils/remote-sync');

const ICONS = {
    unpaid: '/assets/icon/wallet.png',
    purchasing: '/assets/icon/shop.png',
    ready: '/assets/icon/shop.png',
    delivering: '/assets/icon/truck.png',
    refunding: '/assets/icon/wallet.png',
    done: '/assets/icon/check.png',
    cancelled: '/assets/icon/close.png',
};

const STATUS_DESC = {
    unpaid: '待付款。完成支付后，我们按清单去超市采购',
    purchasing: '已付款。正在按清单采购，到配送时段由跑腿送出',
    ready: '商品已采购，跑腿即将上门取货',
    delivering: '商品已采购，跑腿正在送往你的收货地址',
    refunding: '订单已取消，退款正在处理中',
    done: '已送达并完成确认，感谢使用 UU优选',
    cancelled: '订单已取消，没有安排采购和配送',
};

const REMIND_ALLOWED = ['purchasing', 'ready', 'delivering'];
const REMIND_GAP = 60 * 1000;

Page({
    data: {
        order: null,
        statusKey: '',
        canConfirm: false,
        statusText: '',
        statusDesc: '',
        statusIcon: '',
        steps: [],
        paid: false,
        paidBanner: false,
        isRequest: false,
        remindText: '',
        canRemind: false,
        canReorder: false,
    },

    onLoad(options) {
        this.orderId = options.orderId;
        this.setData({ paid: options.paid === '1' });
    },

    onShow() {
        this.refresh();
    },

    refresh() {
        const order = shop.getOrder(this.orderId);
        if (!order) {
            wx.showToast({ title: '订单不存在', icon: 'none' });
            return;
        }

        const key = shop.displayStatus(order);
        const cancelled = key === 'cancelled';
        const refunding = key === 'refunding';
        const closed = cancelled || refunding;
        const done = key === 'done';
        const delivering = key === 'delivering' || done;
        const paid = !!order.paidAt ||
            ['purchasing', 'ready', 'delivering', 'refunding', 'done'].indexOf(key) >= 0;
        const purchased = !!order.purchasedAt || delivering;

        const slot = order.slot || {};
        const slotText = ((slot.dateText || '') + ' ' + (slot.time || '')).trim() || '配送时段待定';

        const raw = [
            {
                title: '提交订单',
                desc: '订单已提交，等待付款',
                time: order.createdText,
                done: true,
            },
            {
                title: '完成支付',
                desc: paid ? '付款成功，可以安排采购' : '待付款',
                time: paid && order.paidAt ? shop.formatTime(order.paidAt) : '',
                done: paid,
            },
            {
                title: '超市代购',
                desc: order.kind === 'request' ? '按需求去超市采购' : '按清单采购商品',
                time: order.purchasedAt ? shop.formatTime(order.purchasedAt) : '',
                done: purchased,
            },
            {
                title: '跑腿配送',
                desc: slotText,
                time: delivering && !done ? '配送中' : '',
                done: delivering,
            },
            {
                title: '确认收货',
                desc: '送达并核对后确认',
                time: order.doneText || (done ? shop.formatTime(order.doneAt) : ''),
                done: done,
            },
        ];

        if (closed) {
            raw.push({
                title: refunding ? '退款处理中' : '订单取消',
                desc: order.cancelReason ? '取消原因：' + order.cancelReason
                    : (refunding ? '已付款订单取消，退款处理中' : '未填写取消原因'),
                time: order.cancelledAt ? shop.formatTime(order.cancelledAt) : '',
                done: false,
                cancelStep: true,
            });
        }

        let activeFound = false;
        const steps = raw.map((s, index) => {
            let step = Object.assign({}, s);
            if (closed && !step.cancelStep) {
                step.desc = index === 0 ? s.desc : '订单已取消，未进行';
                step.time = index === 0 ? s.time : '';
            }
            let active = false;
            if (step.cancelStep && refunding) {
                active = true;
            } else if (!closed && !step.done && !activeFound) {
                active = true;
                activeFound = true;
            }
            step.active = active;
            step.last = index === raw.length - 1;
            step.stateText = step.cancelStep
                ? (refunding ? '退款中' : '已取消')
                : (closed
                    ? (step.done ? '已完成' : '已取消')
                    : (step.done ? '已完成' : (active ? '进行中' : '待进行')));
            return step;
        });

        const isRequest = order.kind === 'request' ||
            (Array.isArray(order.items) && order.items.some((it) => it && it.isRequest));
        const remindAt = Number(order.remindAt);
        const remindText = Number.isFinite(remindAt) && remindAt > 0 ? shop.formatTime(remindAt) : '';

        this.setData({
            order: order,
            statusKey: key,
            canConfirm: shop.canConfirmReceipt(order),
            statusText: shop.STATUS[key] || '待付款',
            statusDesc: STATUS_DESC[key] || '',
            statusIcon: ICONS[key] || '',
            steps: steps,
            isRequest: isRequest,
            paidBanner: paid && !closed,
            remindText: remindText,
            canRemind: REMIND_ALLOWED.indexOf(key) >= 0,
            canReorder: !isRequest && (done || closed),
        });
    },

    pay() {
        if (this.busy) return;
        this.busy = true;
        wx.redirectTo({
            url: '/pages/pay/pay?orderId=' + this.orderId,
            complete: () => { this.busy = false; },
        });
    },

    cancel() {
        if (this.busy) return;
        this.busy = true;
        wx.showActionSheet({
            itemList: shop.CANCEL_REASONS,
            success: (sheet) => {
                const reason = shop.CANCEL_REASONS[sheet.tapIndex] || '';
                wx.showModal({
                    title: '取消订单',
                    content: '取消原因：' + reason + '。取消后不会安排采购和配送，确定取消这笔订单吗？',
                    confirmText: '确定取消',
                    success: (res) => {
                        if (!res.confirm) return;
                        const next = shop.cancelOrder(this.orderId, reason);
                        if (next && next.status === 'cancelled') {
                            wx.showToast({ title: '订单已取消', icon: 'success' });
                            this.refresh();
                        }
                    },
                    complete: () => { this.busy = false; },
                });
            },
            fail: () => { this.busy = false; },
        });
    },

    remind() {
        if (this.busy || !this.data.canRemind) return;
        const order = this.data.order;
        const last = Number(order && order.remindAt);
        if (Number.isFinite(last) && last > 0 && Date.now() - last < REMIND_GAP) {
            wx.showToast({ title: '刚刚催过单，请稍后再试', icon: 'none' });
            return;
        }
        this.busy = true;
        remoteSync.remind(this.orderId, (ok, data, status) => {
            if (ok) {
                const at = (data && Number(data.order && data.order.remindAt)) || Date.now();
                shop.updateOrder(this.orderId, {
                    remindAt: at,
                    remindCount: (data && data.order && Number(data.order.remindCount)) ||
                        ((order.remindCount || 0) + 1),
                });
                wx.showToast({ title: '已催单，我们会尽快处理', icon: 'success' });
                this.refresh();
            } else {
                wx.showToast({
                    title: status === 409 ? '订单状态已变化，无法催单' : '暂时无法催单，请稍后重试',
                    icon: 'none',
                });
            }
            this.busy = false;
        });
    },

    reorder() {
        if (this.busy) return;
        this.busy = true;
        const result = shop.reorder(this.orderId);
        if (result && result.skipped) {
            wx.navigateTo({
                url: '/pages/request/request',
                complete: () => { this.busy = false; },
            });
            return;
        }
        if (!result || result.added === 0) {
            wx.showToast({ title: '该订单没有可再来一单的商品', icon: 'none' });
            this.busy = false;
            return;
        }
        wx.showToast({ title: '已加入购物车', icon: 'success' });
        wx.switchTab({
            url: '/pages/menu/menu',
            complete: () => { this.busy = false; },
        });
    },

    goRequest() {
        if (this.busy) return;
        this.busy = true;
        wx.navigateTo({
            url: '/pages/request/request',
            complete: () => { this.busy = false; },
        });
    },

    confirm() {
        if (this.busy) return;
        this.busy = true;
        wx.showModal({
            title: '确认收货',
            content: '商品已经送到并完成核对了吗？确认后订单将标记为已完成。',
            confirmText: '确认收货',
            success: (res) => {
                if (!res.confirm) return;
                const next = shop.confirmReceipt(this.orderId);
                if (next && next.status === 'done') {
                    wx.showToast({ title: '已确认收货', icon: 'success' });
                    this.refresh();
                }
            },
            complete: () => { this.busy = false; },
        });
    },

    goMenu() {
        if (this.busy) return;
        this.busy = true;
        wx.switchTab({
            url: '/pages/menu/menu',
            complete: () => { this.busy = false; },
        });
    },
});
