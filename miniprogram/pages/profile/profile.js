const shop = require('../../utils/shop');

Page({
    data: {
        store: shop.STORE,
        windows: [],
        counts: { unpaid: 0, purchasing: 0, delivering: 0, done: 0 },
    },

    onShow() {
        const counts = { unpaid: 0, purchasing: 0, delivering: 0, done: 0 };
        shop.getOrders().forEach((o) => {
            const key = shop.displayStatus(o);
            if (key === 'unpaid' || key === 'purchasing' || key === 'delivering' || key === 'done') {
                counts[key] += 1;
            }
        });
        this.setData({ windows: shop.getWindows(), counts: counts });
    },

    goOrders(event) {
        wx.setStorageSync('uu_orders_filter', event.currentTarget.dataset.filter || 'all');
        wx.switchTab({ url: '/pages/orders/orders' });
    },

    goRequest() {
        wx.navigateTo({ url: '/pages/request/request' });
    },

    goLegal() {
        wx.navigateTo({ url: '/pages/legal/legal' });
    },
});
