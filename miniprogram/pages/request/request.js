const shop = require('../../utils/shop');

// 与 wxml 的 maxlength 保持一致：输入长度限制在前后两端都生效
const LIMITS = {
    request: 30,
    quantity: 20,
    brand: 30,
    budget: 10,
    remark: 100,
};
const MAX_BUDGET = 999999;

Page({
    data: {
        request: '',
        quantity: '',
        brand: '',
        budget: '',
        remark: '',
        remarkLength: 0,
        errors: { request: '', budget: '' },
        submitting: false,
    },

    onLoad() {
        const pending = shop.getPendingRequest();
        if (!pending) return;
        const text = (field) => (typeof pending[field] === 'string' ? pending[field] : '');
        this.setData({
            request: text('request'),
            quantity: text('quantity'),
            brand: text('brand'),
            budget: pending.budget === null || pending.budget === undefined ? '' : String(pending.budget),
            remark: text('remark'),
            remarkLength: text('remark').length,
        });
    },

    onShow() {
        // 从确认订单页返回时可以继续编辑，避免停留在“正在提交”态
        if (this.data.submitting) this.setData({ submitting: false });
    },

    onField(event) {
        const field = event.currentTarget.dataset.field;
        if (!field || !(field in LIMITS)) return;
        const raw = event.detail.value === null || event.detail.value === undefined ? '' : String(event.detail.value);
        const value = raw.slice(0, LIMITS[field]);
        const patch = {};
        patch[field] = value;
        if (field === 'request' || field === 'budget') patch['errors.' + field] = '';
        if (field === 'remark') patch.remarkLength = value.length;
        this.setData(patch);
        // 随时落草稿：中途返回或重新进入页面都能接着填
        this.saveDraft();
    },

    saveDraft() {
        shop.savePendingRequest({
            request: this.data.request,
            quantity: this.data.quantity,
            brand: this.data.brand,
            budget: this.data.budget,
            remark: this.data.remark,
        });
    },

    validate() {
        const errors = { request: '', budget: '' };
        const name = (this.data.request || '').trim();
        const budgetText = (this.data.budget || '').trim();
        const budget = Number(budgetText);
        if (!name) {
            errors.request = '请填写商品名称，方便我们帮你找';
        } else if (name.length > LIMITS.request) {
            errors.request = '商品名称请控制在 30 字以内';
        }
        if (budgetText === '') {
            errors.budget = '请填写预估金额';
        } else if (!Number.isFinite(budget) || budget <= 0) {
            errors.budget = '预估金额需大于 0';
        } else if (budget > MAX_BUDGET) {
            errors.budget = '预估金额请填写 999999 元以内';
        }
        return errors;
    },

    submit() {
        if (this.data.submitting) return;
        const errors = this.validate();
        this.setData({ errors: errors });
        if (errors.request || errors.budget) {
            wx.showToast({ title: errors.request ? '请检查商品名称' : '请检查预估金额', icon: 'none' });
            return;
        }

        this.setData({ submitting: true });
        shop.savePendingRequest({
            request: (this.data.request || '').trim(),
            quantity: (this.data.quantity || '').trim(),
            brand: (this.data.brand || '').trim(),
            budget: Number((this.data.budget || '').trim()),
            remark: (this.data.remark || '').trim(),
        });
        wx.navigateTo({
            url: '/pages/checkout/checkout?request=1',
            complete: () => this.setData({ submitting: false }),
        });
    },
});
