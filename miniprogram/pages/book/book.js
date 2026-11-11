const { services, bookings } = require('../../utils/store');
const { SLOTS, nextDates } = require('../../utils/format');

const PHONE_RE = /^1\d{10}$/;

Page({
    data: {
        loadState: 'loading',
        loadError: '',
        services: [],
        serviceNames: [],
        serviceIndex: 0,
        selectedServiceName: '加载中',
        dateOptions: [],
        dateValues: [],
        dateIndex: 0,
        selectedDateLabel: '',
        slots: SLOTS,
        slotIndex: 0,
        selectedSlot: SLOTS[0],
        contactName: '',
        phone: '',
        remark: '',
        nameError: '',
        phoneError: '',
        formError: '',
        submitting: false,
    },

    onLoad(options) {
        const dates = nextDates(7);
        this.setData({
            dateOptions: dates.map((item) => item.label),
            dateValues: dates.map((item) => item.value),
            selectedDateLabel: dates[0].label,
        });
        this.loadServices(options.serviceId);
    },

    async loadServices(serviceId) {
        const result = await services.list();
        if (result.error) {
            this.setData({ loadState: 'error', loadError: result.error.message || '服务加载失败' });
            return;
        }
        const rows = result.data || [];
        if (rows.length === 0) {
            this.setData({ loadState: 'empty' });
            return;
        }
        let index = rows.findIndex((row) => String(row.id) === String(serviceId));
        if (index < 0) index = 0;
        this.setData({
            loadState: 'ready',
            services: rows,
            serviceNames: rows.map((row) => row.name),
            serviceIndex: index,
            selectedServiceName: rows[index].name,
        });
    },

    onServiceChange(event) {
        const index = Number(event.detail.value);
        this.setData({ serviceIndex: index, selectedServiceName: this.data.serviceNames[index] });
    },

    onDateChange(event) {
        const index = Number(event.detail.value);
        this.setData({ dateIndex: index, selectedDateLabel: this.data.dateOptions[index] });
    },

    onSlotChange(event) {
        const index = Number(event.detail.value);
        this.setData({ slotIndex: index, selectedSlot: this.data.slots[index] });
    },

    onNameInput(event) {
        this.setData({ contactName: event.detail.value, nameError: '' });
    },

    onPhoneInput(event) {
        this.setData({ phone: event.detail.value, phoneError: '' });
    },

    onRemarkInput(event) {
        this.setData({ remark: event.detail.value });
    },

    handleRetry() {
        this.setData({ loadState: 'loading' });
        this.loadServices('');
    },

    goBack() {
        wx.navigateBack({
            fail() {
                wx.switchTab({ url: '/pages/index/index' });
            },
        });
    },

    requireLogin() {
        wx.showModal({
            title: '需要登录',
            content: '提交预约前请先完成微信授权登录',
            confirmText: '去登录',
            success(result) {
                if (result.confirm) wx.switchTab({ url: '/pages/profile/profile' });
            },
        });
    },

    async submit() {
        if (this.data.submitting || this.data.loadState !== 'ready') return;
        const name = String(this.data.contactName || '').trim();
        const phone = String(this.data.phone || '').trim();
        let valid = true;
        const patch = { formError: '' };
        if (!name) {
            patch.nameError = '请填写联系人';
            valid = false;
        }
        if (!PHONE_RE.test(phone)) {
            patch.phoneError = '请输入正确的 11 位手机号';
            valid = false;
        }
        if (!valid) {
            patch.formError = '请先补全标红的必填信息';
            this.setData(patch);
            return;
        }
        this.setData({ ...patch, submitting: true });

        const sessionResult = await getApp().ensureSession();
        if (sessionResult.error || !sessionResult.data) {
            getApp().resetSession();
            this.setData({ submitting: false });
            this.requireLogin();
            return;
        }

        const service = this.data.services[this.data.serviceIndex];
        const created = await bookings.create({
            service_id: service.id,
            service_name: service.name,
            book_date: this.data.dateValues[this.data.dateIndex],
            time_slot: this.data.slots[this.data.slotIndex],
            contact_name: name,
            contact_phone: phone,
            remark: String(this.data.remark || '').trim(),
            status: 'booked',
            owner_name: (sessionResult.data.user && sessionResult.data.user.name) || null,
        });
        this.setData({ submitting: false });
        if (created.error || !created.data) {
            this.setData({ formError: (created.error && created.error.message) || '预约提交失败，请重试' });
            return;
        }
        wx.redirectTo({ url: '/pages/result/result?status=success&id=' + created.data.id });
    },
});
