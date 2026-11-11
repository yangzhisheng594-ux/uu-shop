const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const SLOTS = [
    '09:00 - 10:00',
    '10:00 - 11:00',
    '11:00 - 12:00',
    '13:00 - 14:00',
    '14:00 - 15:00',
    '15:00 - 16:00',
    '16:00 - 17:00',
    '17:00 - 18:00',
    '18:00 - 19:00',
];

function pad(value) {
    return value < 10 ? '0' + value : '' + value;
}

function dateValue(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

function dateLabel(value) {
    const parts = value.split('-');
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    const date = new Date(Number(parts[0]), month - 1, day);
    return month + '月' + day + '日 ' + WEEK[date.getDay()];
}

function nextDates(count) {
    const base = new Date();
    const list = [];
    for (let i = 0; i < count; i += 1) {
        const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        const value = dateValue(date);
        list.push({ value, label: dateLabel(value) });
    }
    return list;
}

function bookingDateText(value) {
    return dateLabel(value);
}

function statusText(status) {
    if (status === 'cancelled') return '已取消';
    if (status === 'done') return '已完成';
    return '待到店';
}

module.exports = { SLOTS, nextDates, bookingDateText, dateLabel, statusText };
