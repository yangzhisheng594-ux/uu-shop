const shop = require('../../utils/shop');

Page({
    data: {
        user: { nickname: '', avatar: '', phone: '' },
        avatarPreview: '',
        addressCount: 0,
        defaultAddress: '',
        saving: false,
    },

    onLoad() {
        this.refresh();
        this.refreshAddress();
    },

    onShow() {
        // 从地址簿返回时只刷新地址，避免覆盖正在编辑的昵称
        if (this.loaded) this.refreshAddress();
        this.loaded = true;
    },

    refresh() {
        const user = shop.getUser();
        this.setData({
            user: user,
            avatarPreview: user.avatar || '',
        });
    },

    refreshAddress() {
        const list = shop.getAddresses();
        const def = shop.getAddress();
        this.setData({
            addressCount: list.length,
            defaultAddress: def && def.detail ? def.name + ' · ' + def.detail : '',
        });
    },

    goAddress() {
        wx.navigateTo({ url: '/pages/address/address' });
    },

    onChooseAvatar(e) {
        const temp = e.detail && e.detail.avatarUrl;
        if (!temp) return;
        // 临时文件会被清理，落到小程序本地目录长期使用
        let avatar = temp;
        try {
            const fs = wx.getFileSystemManager();
            const dest = wx.env.USER_DATA_PATH + '/avatar_' + Date.now() + '.png';
            fs.copyFileSync(temp, dest);
            avatar = dest;
        } catch (error) {
            // 复制失败时先用临时路径，本次会话内可见
        }
        this.setData({ 'user.avatar': avatar, avatarPreview: avatar });
    },

    onNickname(e) {
        this.setData({ 'user.nickname': (e.detail.value || '').slice(0, 20) });
    },

    onPhone(e) {
        this.setData({ 'user.phone': (e.detail.value || '').replace(/\D/g, '').slice(0, 11) });
    },

    save() {
        if (this.data.saving) return;
        const nickname = (this.data.user.nickname || '').trim();
        const phone = (this.data.user.phone || '').trim();
        if (!nickname) {
            wx.showToast({ title: '请填写昵称', icon: 'none' });
            return;
        }
        if (phone && !/^1[3-9]\d{9}$/.test(phone)) {
            wx.showToast({ title: '手机号格式不对', icon: 'none' });
            return;
        }
        this.setData({ saving: true });
        shop.saveUser({ nickname, avatar: this.data.user.avatar || '', phone });
        wx.showToast({ title: '已保存', icon: 'success' });
        setTimeout(() => {
            this.setData({ saving: false });
            wx.navigateBack();
        }, 500);
    },
});
