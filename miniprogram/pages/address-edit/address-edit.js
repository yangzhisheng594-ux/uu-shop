const shop = require('../../utils/shop');

const TAGS = ['宿舍', '教学楼', '校门口', '其他'];

Page({
    data: {
        id: '',
        isNew: true,
        tags: TAGS,
        form: { name: '', phone: '', detail: '', tag: '', isDefault: false },
        errors: { name: '', phone: '', detail: '' },
        saving: false,
        userPhone: '',
    },

    onLoad(options) {
        const id = (options && options.id) || '';
        const user = shop.getUser();
        if (!id) {
            this.setData({ isNew: true, userPhone: user.phone || '' });
            wx.setNavigationBarTitle({ title: '新增地址' });
            return;
        }
        const list = shop.getAddresses();
        let found = null;
        for (let i = 0; i < list.length; i++) {
            if (list[i].id === id) found = list[i];
        }
        if (!found) {
            wx.showToast({ title: '地址不存在', icon: 'none' });
            setTimeout(() => wx.navigateBack(), 600);
            return;
        }
        this.setData({
            id: id,
            isNew: false,
            form: {
                name: found.name,
                phone: found.phone,
                detail: found.detail,
                tag: found.tag || '',
                isDefault: found.isDefault,
            },
        });
        wx.setNavigationBarTitle({ title: '编辑地址' });
    },

    onInput(e) {
        const field = e.currentTarget.dataset.field;
        const value = e.detail.value || '';
        const patch = {};
        patch['form.' + field] = value;
        patch['errors.' + field] = '';
        this.setData(patch);
    },

    onTag(e) {
        const tag = e.currentTarget.dataset.tag || '';
        this.setData({ 'form.tag': this.data.form.tag === tag ? '' : tag });
    },

    onDefault(e) {
        this.setData({ 'form.isDefault': !!e.detail.value });
    },

    useProfilePhone() {
        if (!this.data.userPhone) return;
        this.setData({ 'form.phone': this.data.userPhone, 'errors.phone': '' });
    },

    validate() {
        const form = this.data.form;
        const errors = { name: '', phone: '', detail: '' };
        let ok = true;

        if (!form.name.trim()) {
            errors.name = '请填写收货人姓名';
            ok = false;
        }
        if (!/^1[3-9]\d{9}$/.test(form.phone.trim())) {
            errors.phone = '手机号格式不正确';
            ok = false;
        }
        if (form.detail.trim().length < 2) {
            errors.detail = '请填写楼栋、房间号等详细地址';
            ok = false;
        }
        this.setData({ errors: errors });
        return ok;
    },

    save() {
        if (this.data.saving) return;
        if (!this.validate()) return;

        this.setData({ saving: true });
        const form = {
            name: this.data.form.name.trim(),
            phone: this.data.form.phone.trim(),
            detail: this.data.form.detail.trim(),
            tag: this.data.form.tag || '',
            isDefault: !!this.data.form.isDefault,
        };

        if (this.data.isNew) {
            shop.addAddress(form);
        } else {
            shop.updateAddress(this.data.id, form);
        }

        // 首次下单的用户：把地址同步成当前默认，结算页可直接带出
        if (!shop.getAddress().detail) {
            shop.saveAddress(form);
        }

        wx.showToast({ title: '已保存', icon: 'success' });
        setTimeout(() => {
            this.setData({ saving: false });
            wx.navigateBack();
        }, 400);
    },
});
