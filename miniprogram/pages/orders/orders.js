const { bookings } = require('../../utils/store');
const { bookingDateText, statusText } = require('../../utils/format');

const FILTERS = [
    { key: 'all', text: '全部' },
    { key: 'booked', text: '待到店' },
    { key: 'cancelled', text: '已取消' },
];

function maskPhone(value) {
    const phone = String(value || '');
    if (phone.length !== 11) return phone;
    return phone.slice(0, 3) + '****' + phone.slice(7);
}

Page({
    data: {
        authState: 'checking',
        viewState: 'loading',
        errorText: '',
        filters: FILTERS,
        filter: 'all',
        allBookings: [],
        visibleBookings: [],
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
        await this.load();
    },

    async load() {
        this.setData({ viewState: 'loading' });
        const result = await bookings.list();
        if (result.error) {
            this.setData({ viewState: 'error', errorText: result.error.message || '预约记录加载失败' });
            return;
        }
        const rows = (result.data || []).map((row) => ({
            id: row.id,
            serviceName: row.service_name,
            dateText: bookingDateText(row.book_date),
            timeSlot: row.time_slot,
            contactName: row.contact_name,
            phoneText: maskPhone(row.contact_phone),
            remark: row.remark || '',
            status: row.status,
            statusText: statusText(row.status),
        }));
        this.setData({ allBookings: rows, viewState: rows.length > 0 ? 'ready' : 'empty' });
        this.applyFilter(rows);
    },

    applyFilter(rows) {
        const source = rows || this.data.allBookings;
        const list = this.data.filter === 'all'
            ? source
            : source.filter((item) => item.status === this.data.filter);
        this.setData({ visibleBookings: list });
    },

    onFilterTap(event) {
        this.setData({ filter: event.currentTarget.dataset.key }, () => this.applyFilter());
    },

    onSignedIn() {
        getApp().resetSession();
        this.restore();
    },

    handleRetry() {
        this.load();
    },

    goIndex() {
        wx.switchTab({ url: '/pages/index/index' });
    },

    onCancel(event) {
        const id = event.currentTarget.dataset.id;
        wx.showModal({
            title: '取消预约',
            content: '确定取消这条预约吗？',
            confirmText: '取消预约',
            success: async (result) => {
                if (!result.confirm) return;
                const updated = await bookings.update(id, { status: 'cancelled' });
                if (updated.error || !updated.data) {
                    wx.showToast({ title: '取消失败，请重试', icon: 'none' });
                    return;
                }
                wx.showToast({ title: '已取消', icon: 'none' });
                this.load();
            },
        });
    },
});
