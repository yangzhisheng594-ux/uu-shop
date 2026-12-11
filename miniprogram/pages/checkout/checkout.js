const shop = require('../../utils/shop');

const PHONE_RE = /^1[3-9]\d{9}$/;
const LIMITS = { name: 20, phone: 11, detail: 60, remark: 50 };
const MAX_QTY = 999;

function emptyErrors() {
    return { name: '', phone: '', detail: '', slot: '' };
}

Page({
    data: {
        items: [],
        total: 0,
        count: 0,
        address: { name: '', phone: '', detail: '' },
        errors: emptyErrors(),
        slots: [],
        slotIndex: 0,
        remark: '',
        isRequest: false,
        submitting: false,
        countText: '',
        submitLabel: '',
    },

    onLoad(options) {
        this.buyNow = options.buyNow || '';
        const qty = Number(options.qty);
        this.buyQty = Number.isFinite(qty) && qty > 0 ? Math.min(MAX_QTY, Math.floor(qty)) : 1;
        this.isRequest = options.request === '1';
    },

    onShow() {
        // 三种来源各自组装清单，互不回退：需求单缺失时回到需求页，立即购买失效时显示空态
        let items;
        if (this.isRequest) {
            const req = shop.getPendingRequest();
            if (!req || !req.request) {
                wx.redirectTo({ url: '/pages/request/request' });
                return;
            }
            const budget = Number(req.budget);
            const price = Number.isFinite(budget) && budget > 0 ? budget : 0;
            items = [{
                productId: 'request',
                name: req.request,
                spec: [req.brand, req.quantity].filter(Boolean).join(' · ') || '代购需求',
                image: '',
                price: price,
                qty: 1,
                subtotal: price,
                isRequest: true,
            }];
        } else if (this.buyNow) {
            const p = shop.getProduct(this.buyNow);
            items = p ? [{
                productId: p.id,
                name: p.name,
                spec: p.spec,
                image: p.image,
                price: p.price,
                qty: this.buyQty,
                subtotal: p.price * this.buyQty,
                isRequest: false,
            }] : [];
        } else {
            items = shop.getCartDetail();
        }

        const slots = shop.getDeliveryOptions();
        const count = items.reduce((sum, it) => sum + it.qty, 0);
        // 返回本页时保留已选时段（按 id 重新定位），避免选完地址回来时段被重置
        const selected = this.data.slots && this.data.slots[this.data.slotIndex];
        let slotIndex = slots.length > 0 ? 0 : -1;
        if (selected) {
            const keep = slots.findIndex((s) => s.id === selected.id);
            if (keep >= 0) slotIndex = keep;
        }
        this.setData({
            items: items,
            total: items.reduce((sum, it) => sum + it.subtotal, 0),
            count: count,
            countText: this.isRequest ? '1 项需求' : '共 ' + count + ' 件',
            address: shop.getAddress(),
            slots: slots,
            slotIndex: slotIndex,
            isRequest: this.isRequest,
            errors: emptyErrors(),
            submitting: false,
            submitLabel: this.isRequest ? '提交需求单' : '提交订单',
        });
    },

    onField(event) {
        const field = event.currentTarget.dataset.field;
        if (!field || !(field in LIMITS)) return;
        const raw = event.detail.value === null || event.detail.value === undefined ? '' : String(event.detail.value);
        // 手机号只接受数字，避免输入字母/符号后再校验报错；先过滤再截断，粘贴带符号的号码也能正确落下 11 位
        let value = field === 'phone' ? raw.replace(/\D/g, '') : raw;
        value = value.slice(0, LIMITS[field]);
        const patch = {};
        patch['address.' + field] = value;
        patch['errors.' + field] = '';
        this.setData(patch);
    },

    goAddress() {
        wx.navigateTo({ url: '/pages/address/address?mode=select' });
    },

    onRemark(event) {
        const raw = event.detail.value === null || event.detail.value === undefined ? '' : String(event.detail.value);
        this.setData({ remark: raw.slice(0, LIMITS.remark) });
    },

    selectSlot(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (!Number.isInteger(index) || index < 0 || index >= this.data.slots.length) return;
        this.setData({ slotIndex: index, 'errors.slot': '' });
    },

    validate() {
        const a = this.data.address;
        const errors = emptyErrors();
        const name = (a.name || '').trim();
        const phone = (a.phone || '').trim();
        const detail = (a.detail || '').trim();
        if (!name) errors.name = '请填写收货人姓名';
        if (!phone) errors.phone = '请填写手机号';
        else if (!PHONE_RE.test(phone)) errors.phone = '请填写 11 位中国大陆手机号';
        if (!detail) errors.detail = '请填写送达地址，便于跑腿找到你';
        if (!this.data.slots[this.data.slotIndex]) errors.slot = '请选择一个配送时段';
        return errors;
    },

    submit() {
        if (this.data.submitting) return;
        const errors = this.validate();
        this.setData({ errors: errors });
        if (errors.name || errors.phone || errors.detail || errors.slot) {
            wx.showToast({ title: '请检查标出的信息', icon: 'none' });
            return;
        }
        if (this.data.items.length === 0) {
            wx.showToast({ title: '请先选择要结算的内容', icon: 'none' });
            return;
        }

        this.setData({ submitting: true, submitLabel: '正在提交…' });
        const a = this.data.address;
        const address = {
            name: (a.name || '').trim(),
            phone: (a.phone || '').trim(),
            detail: (a.detail || '').trim(),
        };
        shop.saveAddress(address);
        const slotData = { address: address, slot: this.data.slots[this.data.slotIndex], remark: this.data.remark.trim() };
        let order = null;
        if (this.isRequest) {
            const req = shop.getPendingRequest();
            order = shop.createRequestOrder(Object.assign({}, req, slotData));
        } else if (this.buyNow) {
            order = shop.createDirectOrder(Object.assign({ productId: this.buyNow, qty: this.buyQty }, slotData));
        } else {
            order = shop.createOrder(slotData);
        }

        if (!order) {
            this.setData({ submitting: false });
            wx.showToast({ title: '订单创建失败，请重试', icon: 'none' });
            return;
        }
        wx.redirectTo({
            url: '/pages/pay/pay?orderId=' + order.id,
            complete: () => this.setData({ submitting: false }),
        });
    },

    goMenu() {
        wx.switchTab({ url: '/pages/menu/menu' });
    },

    goRequest() {
        wx.redirectTo({ url: '/pages/request/request' });
    },
});
