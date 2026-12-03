const shop = require('../../utils/shop');

const MAX_QTY = 999;

Page({
    data: {
        product: null,
        qty: 1,
        total: 0,
        windows: [],
        slotTitle: '配送时段',
    },

    onLoad(options) {
        const product = shop.getProduct(options.id);
        if (!product) {
            wx.showToast({ title: '商品不存在', icon: 'none' });
            return;
        }
        const delivery = shop.getDeliveryOptions();
        this.setData({
            product: product,
            total: product.price,
            windows: delivery.map((w) => ({ id: w.id, label: w.label, time: w.time, dateText: w.dateText })),
            slotTitle: delivery.length && delivery[0].dayLabel === '明天' ? '明天配送时段' : '今天配送时段',
        });
        wx.setNavigationBarTitle({ title: product.name });
    },

    changeQty(event) {
        if (!this.data.product) return;
        const delta = Number(event.currentTarget.dataset.delta);
        let qty = this.data.qty + delta;
        if (qty > MAX_QTY) {
            wx.showToast({ title: '单件最多 999 件', icon: 'none', duration: 800 });
            return;
        }
        if (qty < 1) {
            wx.showToast({ title: '至少买 1 件', icon: 'none', duration: 800 });
            return;
        }
        this.setData({ qty: qty, total: qty * this.data.product.price });
        wx.showToast({ title: '已选 ' + qty + ' 件', icon: 'none', duration: 600 });
    },

    addCart() {
        if (!this.data.product) return;
        const id = this.data.product.id;
        const found = shop.getCart().filter((it) => it.productId === id)[0];
        if (found && found.qty >= MAX_QTY) {
            wx.showToast({ title: '单件最多 999 件', icon: 'none' });
            return;
        }
        shop.addToCart(id, this.data.qty);
        wx.showToast({ title: '已加入清单', icon: 'none', duration: 1000 });
    },

    buyNow() {
        if (!this.data.product) return;
        wx.navigateTo({
            url: '/pages/checkout/checkout?buyNow=' + this.data.product.id + '&qty=' + this.data.qty,
        });
    },

    goMenu() {
        wx.switchTab({ url: '/pages/menu/menu' });
    },

    goRequest() {
        wx.navigateTo({ url: '/pages/request/request' });
    },
});
