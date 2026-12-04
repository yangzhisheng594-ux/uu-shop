const shop = require('../../utils/shop');

const TABS = [
    { key: 'all', name: '全部' },
    { key: 'unpaid', name: '待付款' },
    { key: 'purchasing', name: '待代购' },
    { key: 'delivering', name: '配送中' },
    { key: 'refunding', name: '退款中' },
    { key: 'done', name: '已完成' },
];

const EMPTY = {
    all: {
        title: '这里还没有订单',
        desc: '可以选常用商品，也可以直接写下想买的东西',
        actions: true,
    },
    unpaid: {
        title: '没有待付款的订单',
        desc: '完成付款后，我们才会安排去超市采购',
        actions: true,
    },
    purchasing: {
        title: '没有待代购的订单',
        desc: '下单付款后，订单会显示在这里',
        actions: true,
    },
    delivering: {
        title: '没有配送中的订单',
        desc: '跑腿取货送出后，订单会显示在这里',
        actions: false,
    },
    refunding: {
        title: '没有退款中的订单',
        desc: '已付款订单取消后，退款进度会显示在这里',
        actions: false,
    },
    done: {
        title: '没有已完成的订单',
        desc: '确认收货后，订单会显示在这里',
        actions: false,
    },
};

Page({
    data: {
        tabs: [],
        tab: 'all',
        orders: [],
        empty: EMPTY.all,
    },

    onShow() {
        const pending = wx.getStorageSync('uu_orders_filter');
        if (pending) {
            wx.removeStorageSync('uu_orders_filter');
            const known = TABS.some((t) => t.key === pending);
            this.setData({ tab: known ? pending : 'all' });
        }
        this.refresh();
    },

    refresh() {
        const all = shop.getOrders().map((o) => {
            const key = shop.displayStatus(o);
            const first = o.items[0] || {};
            const isRequest = o.kind === 'request' || first.isRequest === true;
            const slot = o.slot || {};
            const slotText = (slot.dateText || '') + ' ' + (slot.time || '');
            const place = slotText.trim() || '配送时段待定';
            const spec = first.spec || '';
            return {
                id: o.id,
                orderNumber: o.orderNumber || o.id,
                createdText: o.createdText,
                count: o.count,
                total: o.total,
                firstName: first.name || (isRequest ? '代购需求' : '商品'),
                subText: spec ? spec + ' · ' + place : place,
                image: first.image || '',
                isRequest: isRequest,
                amountLabel: isRequest ? '预估' : '合计',
                statusKey: key,
                statusText: shop.STATUS[key] || '待付款',
                statusTone: key === 'unpaid' || key === 'refunding' ? 'tone-warn'
                    : (key === 'done' || key === 'cancelled' ? 'tone-gray' : 'tone-blue'),
                canCancel: key === 'unpaid',
                canPay: key === 'unpaid',
                canConfirm: key === 'delivering',
                canDetail: key !== 'unpaid',
            };
        });

        const counts = { all: all.length };
        all.forEach((o) => { counts[o.statusKey] = (counts[o.statusKey] || 0) + 1; });
        const tabs = TABS.map((t) => Object.assign({}, t, { count: counts[t.key] || 0 }));

        const tab = this.data.tab;
        const orders = all.filter((o) => tab === 'all' || o.statusKey === tab);
        this.setData({
            tabs: tabs,
            orders: orders,
            empty: EMPTY[tab] || EMPTY.all,
        });
    },

    switchTab(event) {
        const key = event.currentTarget.dataset.key;
        const known = TABS.some((t) => t.key === key);
        if (!known || key === this.data.tab) return;
        this.setData({ tab: key }, () => this.refresh());
    },

    goDetail(event) {
        if (this.navBusy) return;
        this.navBusy = true;
        wx.navigateTo({
            url: '/pages/order-detail/order-detail?orderId=' + event.currentTarget.dataset.id,
            complete: () => { this.navBusy = false; },
        });
    },

    goPay(event) {
        if (this.navBusy) return;
        this.navBusy = true;
        wx.navigateTo({
            url: '/pages/pay/pay?orderId=' + event.currentTarget.dataset.id,
            complete: () => { this.navBusy = false; },
        });
    },

    cancel(event) {
        if (this.busy) return;
        this.busy = true;
        const id = event.currentTarget.dataset.id;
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
                        const next = shop.cancelOrder(id, reason);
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

    confirm(event) {
        if (this.busy) return;
        this.busy = true;
        const id = event.currentTarget.dataset.id;
        wx.showModal({
            title: '确认收货',
            content: '商品已经送到并完成核对了吗？确认后订单将标记为已完成。',
            confirmText: '确认收货',
            success: (res) => {
                if (!res.confirm) return;
                const next = shop.confirmReceipt(id);
                if (next && next.status === 'done') {
                    wx.showToast({ title: '已确认收货', icon: 'success' });
                    this.refresh();
                }
            },
            complete: () => { this.busy = false; },
        });
    },

    goMenu() {
        if (this.navBusy) return;
        this.navBusy = true;
        wx.switchTab({
            url: '/pages/menu/menu',
            complete: () => { this.navBusy = false; },
        });
    },

    goRequest() {
        if (this.navBusy) return;
        this.navBusy = true;
        wx.navigateTo({
            url: '/pages/request/request',
            complete: () => { this.navBusy = false; },
        });
    },
});
