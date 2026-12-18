const shop = require('../../utils/shop');

const CAT_ICONS = {
    drinks: '/assets/icon/cat-drinks.png',
    snacks: '/assets/icon/cat-snacks.png',
    fresh: '/assets/icon/cat-fresh.png',
    daily: '/assets/icon/cat-daily.png',
};

const MAX_QTY = 999;

Page({
    data: {
        store: shop.STORE,
        windows: [],
        slotTitle: '今天配送时间',
        slotDate: '',
        slotNotice: '',
        categories: [],
        products: [],
        keyword: '',
        searching: false,
        cartCount: 0,
        cartTotal: 0,
    },

    onLoad() {
        this.setData({
            categories: shop.CATEGORIES.map((c) => ({
                id: c.id,
                name: c.name,
                icon: CAT_ICONS[c.id],
            })),
        });
    },

    onShow() {
        this.refresh();
    },

    refresh() {
        const now = new Date();
        const minutes = now.getHours() * 60 + now.getMinutes();
        const options = shop.getDeliveryOptions();
        const useTomorrow = options.length > 0 && options[0].dayLabel === '明天';

        let nextFound = false;
        let active = null;
        const windows = shop.getWindows().map((w, i) => {
            const option = options[i] || {};
            let state;
            let next = false;
            if (useTomorrow) {
                state = '明日可选';
            } else if (minutes >= w.end) {
                state = '已发出';
            } else if (minutes >= w.start) {
                state = '配送中';
                active = w;
            } else if (!nextFound) {
                state = '即将发出';
                next = true;
                nextFound = true;
            } else {
                state = '待配送';
            }
            return {
                id: w.id,
                label: w.label,
                time: w.time,
                state: state,
                next: next,
                dateText: option.dateText || '',
            };
        });

        let slotNotice = '';
        if (useTomorrow) {
            slotNotice = '今天三趟都已发出，下单请选明天配送';
        } else if (nextFound) {
            slotNotice = '今天还有时段可选，下单后按所选时段送达';
        } else if (active) {
            slotNotice = active.label + '正在配送，后续时段仍可下单';
        } else {
            slotNotice = '今天时段已安排完，下单可约明天配送';
        }

        const keyword = (this.data.keyword || '').trim();
        const products = keyword ? shop.searchProducts(keyword) : shop.PRODUCTS.slice(0, 6);
        this.setData({
            windows: windows,
            slotTitle: useTomorrow ? '明天配送时间' : '今天配送时间',
            slotDate: options.length ? options[0].dateText : '',
            slotNotice: slotNotice,
            products: products,
            searching: !!keyword,
            cartCount: shop.getCartCount(),
            cartTotal: shop.getCartTotal(),
        });
    },

    onSearch(event) {
        this.setData({ keyword: event.detail.value }, () => this.refresh());
    },

    clearSearch() {
        this.setData({ keyword: '' }, () => this.refresh());
    },

    goMenu() {
        wx.switchTab({ url: '/pages/menu/menu' });
    },

    goCategory(event) {
        wx.setStorageSync('uu_menu_category', event.currentTarget.dataset.id);
        wx.switchTab({ url: '/pages/menu/menu' });
    },

    goProduct(event) {
        wx.navigateTo({ url: '/pages/product/product?id=' + event.currentTarget.dataset.id });
    },

    goRequest() {
        wx.navigateTo({ url: '/pages/request/request' });
    },

    goAi() {
        wx.navigateTo({ url: '/pages/ai/ai' });
    },

    addCart(event) {
        const id = event.currentTarget.dataset.id;
        const found = shop.getCart().filter((it) => it.productId === id)[0];
        if (found && found.qty >= MAX_QTY) {
            wx.showToast({ title: '单件最多 999 件', icon: 'none' });
            return;
        }
        shop.addToCart(id, 1);
        wx.showToast({ title: '已加入清单', icon: 'none', duration: 1000 });
        this.refresh();
    },

    goCheckout() {
        if (this.data.cartCount === 0) {
            wx.showToast({ title: '请先选商品', icon: 'none' });
            return;
        }
        wx.navigateTo({ url: '/pages/checkout/checkout' });
    },
});
