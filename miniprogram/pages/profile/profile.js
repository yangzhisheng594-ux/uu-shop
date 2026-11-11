const { cloud } = require('../../utils/cloud');

Page({
    data: {
        authState: 'checking',
        displayName: '',
        avatarText: '微',
    },

    onShow() {
        this.restore();
    },

    async restore() {
        this.setData({ authState: 'checking' });
        const result = await getApp().ensureSession();
        const session = result.data;
        if (result.error || !session) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out', displayName: '' });
            return;
        }
        const name = (session.user && session.user.name) || '微信用户';
        this.setData({
            authState: 'signed-in',
            displayName: name,
            avatarText: String(name).charAt(0) || '微',
        });
    },

    onSignedIn() {
        getApp().resetSession();
        this.restore();
    },

    goOrders() {
        wx.switchTab({ url: '/pages/orders/orders' });
    },

    goImages() {
        wx.navigateTo({ url: '/pages/images/images' });
    },

    showStoreInfo() {
        wx.showModal({
            title: 'UU优选 · 商店',
            content: '营业时间 09:00 - 19:00\n地址：华中农业大学校内\n到店方式：按预约时段到店',
            showCancel: false,
            confirmText: '知道了',
        });
    },

    signOut() {
        wx.showModal({
            title: '退出登录',
            content: '退出后需要重新微信授权登录',
            confirmText: '退出',
            success: async (result) => {
                if (!result.confirm) return;
                const signedOut = await cloud.auth.signOut();
                if (signedOut && signedOut.error) {
                    wx.showToast({ title: '退出失败，请重试', icon: 'none' });
                    return;
                }
                getApp().resetSession();
                this.restore();
            },
        });
    },
});
