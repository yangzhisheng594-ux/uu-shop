/**
 * UU优选 · 跑腿端展示格式化
 * 只展示配送所需信息，不向跑腿员暴露商品明细。
 */

const api = require('./api.js');

function money(value) {
  const n = Number(value);
  return (isFinite(n) ? n : 0).toFixed(2);
}

function statusLabel(status) {
  return api.STATUS_TEXT[status] || status || '状态未知';
}

function slotText(slot) {
  const s = slot || {};
  const time = s.time || s.label || '时段待定';
  const date = s.dateText || (s.dayLabel && s.time ? s.dayLabel + ' ' + s.time : '');
  return date ? date + ' · ' + time : time;
}

function isToday(ts) {
  if (!ts) return false;
  const d = new Date(Number(ts));
  const n = new Date();
  return d.getFullYear() === n.getFullYear() &&
    d.getMonth() === n.getMonth() &&
    d.getDate() === n.getDate();
}

/** 把后端订单转成卡片/详情共用的展示模型 */
function formatOrder(order, pickupAddress) {
  const o = order || {};
  const addr = o.address || {};
  const status = o.status || '';

  const receiver = addr.name || '收货人待确认';
  const detail = addr.detail || '送达地址待补充';
  const addressLine = addr.detail
    ? (addr.name ? addr.name + ' · ' + addr.detail : addr.detail)
    : receiver;

  return {
    id: o.id || '',
    status: status,
    statusLabel: statusLabel(status),
    pickup: pickupAddress || api.PICKUP_ADDRESS,
    receiver: receiver,
    phone: addr.phone || '',
    address: detail,
    addressLine: addressLine,
    slot: slotText(o.slot),
    amount: money(o.total),
    count: Number(o.count) || 0,
    remark: o.remark || '',
    createdText: o.createdText || '',
    needWait: status === 'purchasing',
    canPickup: status === 'ready',
    canDeliver: status === 'delivering',
    finished: status === 'done' || status === 'cancelled',
    runnerId: o.runnerId || ''
  };
}

function timeline(history) {
  if (!Array.isArray(history)) return [];
  return history.map(function (item, index) {
    const h = item || {};
    const at = h.at || '';
    return {
      key: 'step-' + index,
      statusLabel: statusLabel(h.status),
      at: at,
      atNote: at && h.note ? at + ' · ' + h.note : at,
      note: h.note || ''
    };
  });
}

module.exports = {
  money: money,
  statusLabel: statusLabel,
  slotText: slotText,
  isToday: isToday,
  formatOrder: formatOrder,
  timeline: timeline
};
