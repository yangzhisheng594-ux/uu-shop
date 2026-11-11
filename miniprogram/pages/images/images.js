const { services } = require('../../utils/store');
const { syncServiceImages, uploadFromAlbum } = require('../../utils/service-images');

Page({
    data: {
        authState: 'checking',
        viewState: 'loading',
        errorText: '',
        items: [],
        uploadingId: '',
    },

    onShow() {
        this.restore();
    },

    async restore() {
        this.setData({ authState: 'checking' });
        const result = await getApp().ensureSession();
        if (result.error || !result.data) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out', viewState: 'loading' });
            return;
        }
        this.setData({ authState: 'signed-in' });
        await this.load(result.data);
    },

    async load(session) {
        this.setData({ viewState: 'loading' });
        const result = await services.list();
        if (result.error) {
            this.setData({ viewState: 'error', errorText: result.error.message || '服务加载失败' });
            return;
        }
        const rows = result.data || [];
        let urls = {};
        try {
            urls = await syncServiceImages(session, rows);
        } catch (error) {
            // 云端图片读取失败时展示本地占位图，不影响上传入口。
        }
        const items = rows.map((row) => ({
            id: row.id,
            code: row.code,
            name: row.name,
            placeholder: row.placeholder,
            image: urls[row.id] || row.placeholder,
            cloudImage: Boolean(urls[row.id]),
        }));
        this.setData({ items, viewState: items.length > 0 ? 'ready' : 'empty' });
    },

    onSignedIn() {
        getApp().resetSession();
        this.restore();
    },

    handleRetry() {
        this.restore();
    },

    async onUpload(event) {
        if (this.data.uploadingId) return;
        const id = Number(event.currentTarget.dataset.id);
        const target = this.data.items.find((item) => item.id === id);
        if (!target) return;
        const sessionResult = await getApp().ensureSession();
        if (sessionResult.error || !sessionResult.data) {
            getApp().resetSession();
            wx.showToast({ title: '登录已失效，请重新登录', icon: 'none' });
            return;
        }
        this.setData({ uploadingId: id });
        const uploaded = await uploadFromAlbum(sessionResult.data, target);
        this.setData({ uploadingId: '' });
        if (uploaded.error) {
            wx.showToast({ title: uploaded.error.message, icon: 'none' });
            return;
        }
        wx.showToast({ title: '图片已保存到云端', icon: 'none' });
        await this.load(sessionResult.data);
    },
});
