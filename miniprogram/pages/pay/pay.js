const shop = require('../../utils/shop');

Page({
    data: {
        order: null,
        isRequest: false,
    },

    onLoad(options) {
        const order = shop.getOrder(options.orderId);
        if (!order) {
            wx.showToast({ title: '订单不存在', icon: 'none' });
            return;
        }
        if (shop.displayStatus(order) !== 'unpaid') {
            wx.showToast({ title: '该订单无需再次支付', icon: 'none' });
            wx.redirectTo({ url: '/pages/order-detail/order-detail?orderId=' + order.id });
            return;
        }
        this.setData({
            order: order,
            isRequest: order.kind === 'request',
        });
    },

    pay() {
        if (this.busy) return;
        const order = this.data.order;
        if (!order) return;
        if (shop.displayStatus(order) !== 'unpaid') {
            wx.showToast({ title: '该订单无需再次支付', icon: 'none' });
            wx.redirectTo({ url: '/pages/order-detail/order-detail?orderId=' + order.id });
            return;
        }
        this.busy = true;
        shop.payOrder(order.id);
        wx.redirectTo({
            url: '/pages/order-detail/order-detail?orderId=' + order.id + '&paid=1',
            complete: () => { this.busy = false; },
        });
    },

    later() {
        if (this.busy) return;
        this.busy = true;
        // 回到订单列表时直接定位到待付款，方便继续支付
        wx.setStorageSync('uu_orders_filter', 'unpaid');
        wx.switchTab({
            url: '/pages/orders/orders',
            complete: () => { this.busy = false; },
        });
    },
});
