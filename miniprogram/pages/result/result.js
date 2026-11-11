Page({
    data: {
        success: true,
        bookingId: '',
    },

    onLoad(options) {
        this.setData({
            success: options.status === 'success',
            bookingId: options.id || '',
        });
    },

    goHome() {
        wx.reLaunch({ url: '/pages/index/index' });
    },

    goOrders() {
        wx.switchTab({ url: '/pages/orders/orders' });
    },

    goBook() {
        wx.redirectTo({ url: '/pages/book/book' });
    },
});
