const shop = require('../../utils/shop');

const ICONS = {
    unpaid: '/assets/icon/wallet.png',
    purchasing: '/assets/icon/shop.png',
    delivering: '/assets/icon/truck.png',
    done: '/assets/icon/check.png',
    cancelled: '/assets/icon/close.png',
};

const STATUS_DESC = {
    unpaid: '待付款。完成支付后，我们按清单去超市采购',
    purchasing: '已付款。正在按清单采购，到配送时段由跑腿送出',
    delivering: '商品已采购，跑腿正在送往你的收货地址',
    done: '已送达并完成确认，感谢使用 UU优选',
    cancelled: '订单已取消，没有安排采购和配送',
};

Page({
    data: {
        order: null,
        statusKey: '',
        statusText: '',
        statusDesc: '',
        statusIcon: '',
        steps: [],
        paid: false,
        isRequest: false,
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
        const done = key === 'done';
        const delivering = key === 'delivering' || done;
        const paid = !!order.paidAt || (key !== 'unpaid' && key !== 'cancelled');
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

        let activeFound = false;
        const steps = raw.map((s, index) => {
            let step = Object.assign({}, s);
            if (cancelled) {
                step.desc = index === 0 ? s.desc : '订单已取消，未进行';
                step.time = index === 0 ? s.time : '';
            }
            let active = false;
            if (!cancelled && !step.done && !activeFound) {
                active = true;
                activeFound = true;
            }
            step.active = active;
            step.last = index === raw.length - 1;
            step.stateText = cancelled
                ? (step.done ? '已完成' : '已取消')
                : (step.done ? '已完成' : (active ? '进行中' : '待进行'));
            return step;
        });

        this.setData({
            order: order,
            statusKey: key,
            statusText: shop.STATUS[key] || '待付款',
            statusDesc: STATUS_DESC[key] || '',
            statusIcon: ICONS[key] || '',
            steps: steps,
            isRequest: order.kind === 'request',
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
        wx.showModal({
            title: '取消订单',
            content: '取消后不会安排超市采购和跑腿配送，确定取消这笔订单吗？',
            confirmText: '确定取消',
            success: (res) => {
                if (!res.confirm) return;
                const next = shop.cancelOrder(this.orderId);
                if (next && next.status === 'cancelled') {
                    wx.showToast({ title: '订单已取消', icon: 'success' });
                    this.refresh();
                }
            },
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
