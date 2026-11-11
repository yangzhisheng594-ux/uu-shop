const { services } = require('../../utils/store');
const { syncServiceImages } = require('../../utils/service-images');

Page({
    data: {
        authState: 'checking',
        viewState: 'loading',
        errorText: '',
        services: [],
        rawServices: [],
    },

    onShow() {
        this.restore();
    },

    async restore() {
        this.setData({ authState: 'checking' });
        const result = await getApp().ensureSession();
        const session = result.data;
        let signedIn = false;
        if (result.error || !session) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out' });
        } else {
            signedIn = true;
            this.setData({ authState: 'signed-in' });
        }
        await this.loadServices();
        if (signedIn) this.loadImages(session);
    },

    async loadServices() {
        this.setData({ viewState: 'loading' });
        const result = await services.list();
        if (result.error) {
            this.setData({
                viewState: 'error',
                errorText: result.error.message || '服务加载失败，请检查网络',
            });
            return;
        }
        const rows = result.data || [];
        const list = rows.map((row) => ({
            id: row.id,
            code: row.code,
            name: row.name,
            summary: row.summary,
            duration: row.duration_min + ' 分钟',
            placeholder: row.placeholder,
            image: row.placeholder,
        }));
        this.setData({
            rawServices: rows,
            services: list,
            viewState: list.length > 0 ? 'ready' : 'empty',
        });
    },

    async loadImages(session) {
        try {
            const urls = await syncServiceImages(session, this.data.rawServices);
            if (!urls || Object.keys(urls).length === 0) return;
            const list = this.data.services.map((item) => ({
                ...item,
                image: urls[item.id] || item.image,
            }));
            this.setData({ services: list });
        } catch (error) {
            // 云端图片不可用时保留本地占位图，不影响预约主流程。
        }
    },

    onSignedIn() {
        getApp().resetSession();
        this.restore();
    },

    handleRetry() {
        this.loadServices();
    },

    goProfile() {
        wx.switchTab({ url: '/pages/profile/profile' });
    },

    goBook(event) {
        if (this.data.authState !== 'signed-in') {
            wx.showModal({
                title: '需要登录',
                content: '预约前请先完成微信授权登录',
                confirmText: '去登录',
                success(result) {
                    if (result.confirm) wx.switchTab({ url: '/pages/profile/profile' });
                },
            });
            return;
        }
        wx.navigateTo({ url: '/pages/book/book?serviceId=' + event.currentTarget.dataset.id });
    },
});
