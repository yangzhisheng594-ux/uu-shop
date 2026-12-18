const shop = require('../../utils/shop');

Page({
    data: {
        store: shop.STORE,
        windows: [],
        user: { nickname: '', avatar: '', phone: '' },
        displayName: '未设置昵称',
        addressCount: 0,
        defaultAddress: '',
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

        const user = shop.getUser();
        const list = shop.getAddresses();
        const def = shop.getAddress();
        this.setData({
            windows: shop.getWindows(),
            counts: counts,
            user: user,
            displayName: user.nickname || '未设置昵称',
            addressCount: list.length,
            defaultAddress: def && def.detail ? def.name + ' · ' + def.detail : '',
        });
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

    goAi() {
        wx.navigateTo({ url: '/pages/ai/ai' });
    },

    goUser() {
        wx.navigateTo({ url: '/pages/user/user' });
    },

    goAddress() {
        wx.navigateTo({ url: '/pages/address/address' });
    },
});
