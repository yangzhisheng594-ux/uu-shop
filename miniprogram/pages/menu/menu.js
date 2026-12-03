const shop = require('../../utils/shop');

const MAX_QTY = 999;

Page({
    data: {
        store: shop.STORE,
        categories: [],
        currentCat: 'drinks',
        currentCatName: '饮料',
        products: [],
        cartItems: [],
        cartCount: 0,
        cartTotal: 0,
        showCart: false,
    },

    onLoad() {
        this.setData({ categories: shop.CATEGORIES });
    },

    onShow() {
        let pending = '';
        try {
            pending = wx.getStorageSync('uu_menu_category') || '';
        } catch (error) {
            pending = '';
        }
        if (pending) {
            try {
                wx.removeStorageSync('uu_menu_category');
            } catch (error) {
                // 存储不可用时忽略，本次分类仍然生效
            }
            this.setData({ currentCat: pending });
        }
        this.refresh();
    },

    refresh() {
        const qtyMap = {};
        shop.getCart().forEach((it) => { qtyMap[it.productId] = it.qty; });
        const cat = this.data.currentCat;
        const name = (shop.CATEGORIES.filter((c) => c.id === cat)[0] || { name: '' }).name;
        const products = shop.PRODUCTS
            .filter((p) => p.categoryId === cat)
            .map((p) => Object.assign({}, p, { qty: qtyMap[p.id] || 0 }));
        this.setData({
            currentCatName: name,
            products: products,
            cartItems: shop.getCartDetail(),
            cartCount: shop.getCartCount(),
            cartTotal: shop.getCartTotal(),
        });
    },

    switchCat(event) {
        this.setData({ currentCat: event.currentTarget.dataset.id, showCart: false }, () => this.refresh());
    },

    add(event) {
        const id = event.currentTarget.dataset.id;
        const found = shop.getCart().filter((it) => it.productId === id)[0];
        if (found && found.qty >= MAX_QTY) {
            wx.showToast({ title: '单件最多 999 件', icon: 'none', duration: 800 });
            return;
        }
        shop.addToCart(id, 1);
        this.refresh();
        wx.showToast({ title: '已加 1 件', icon: 'none', duration: 800 });
    },

    minus(event) {
        const ds = event.currentTarget.dataset;
        const raw = Number(ds.qty);
        const nextQty = (Number.isFinite(raw) ? raw : 1) - 1;
        shop.setCartQty(ds.id, nextQty);
        this.refresh();
        if (this.data.cartCount === 0 && this.data.showCart) {
            this.setData({ showCart: false });
        }
        wx.showToast({
            title: nextQty <= 0 ? '已移出清单' : '已减 1 件',
            icon: 'none',
            duration: 800,
        });
    },

    toggleCart() {
        if (this.data.cartCount === 0) {
            wx.showToast({ title: '清单还是空的，先选几样吧', icon: 'none' });
            return;
        }
        this.setData({ showCart: !this.data.showCart });
    },

    closeCart() {
        this.setData({ showCart: false });
    },

    clearCart() {
        shop.clearCart();
        this.setData({ showCart: false }, () => this.refresh());
        wx.showToast({ title: '清单已清空', icon: 'none', duration: 800 });
    },

    goProduct(event) {
        wx.navigateTo({ url: '/pages/product/product?id=' + event.currentTarget.dataset.id });
    },

    goRequest() {
        wx.navigateTo({ url: '/pages/request/request' });
    },

    goCheckout() {
        if (this.data.cartCount === 0) {
            wx.showToast({ title: '请先选商品', icon: 'none' });
            return;
        }
        wx.navigateTo({ url: '/pages/checkout/checkout' });
    },
});
