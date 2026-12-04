const shop = require('../../utils/shop');

Page({
    data: {
        list: [],
        mode: '',
        loading: true,
    },

    onLoad(options) {
        this.setData({ mode: (options && options.mode) || '' });
    },

    onShow() {
        this.refresh();
    },

    refresh() {
        const list = shop.getAddresses();
        this.setData({ list: list, loading: false });
    },

    onTapItem(e) {
        const id = e.currentTarget.dataset.id;
        if (!id) return;
        if (this.data.mode === 'select') {
            shop.setDefaultAddress(id);
            wx.navigateBack();
            return;
        }
        this.goEdit(id);
    },

    goEdit(e) {
        const id = typeof e === 'string' ? e : (e.currentTarget.dataset.id || '');
        const url = id
            ? '/pages/address-edit/address-edit?id=' + encodeURIComponent(id)
            : '/pages/address-edit/address-edit';
        wx.navigateTo({ url: url });
    },

    onAdd() {
        this.goEdit('');
    },

    onSetDefault(e) {
        const id = e.currentTarget.dataset.id;
        if (!id) return;
        shop.setDefaultAddress(id);
        this.refresh();
        wx.showToast({ title: '已设为默认', icon: 'none' });
    },

    onDelete(e) {
        const id = e.currentTarget.dataset.id;
        if (!id) return;
        wx.showModal({
            title: '删除地址',
            content: '删除后不影响已下单的订单。',
            confirmText: '删除',
            confirmColor: '#C0392B',
            success: (res) => {
                if (!res.confirm) return;
                shop.removeAddress(id);
                this.refresh();
            },
        });
    },
});
