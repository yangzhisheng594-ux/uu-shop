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

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function todayKey() {
  const n = new Date();
  return n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate());
}

/** 把 "YYYY-MM-DD HH:mm" / "MM-DD" / "今天 MM-DD" 解析成 YYYY-MM-DD */
function dateKey(text) {
  if (typeof text !== 'string' || !text) return '';
  let m = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
  m = text.match(/(\d{1,2})-(\d{1,2})/);
  if (m) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return new Date().getFullYear() + '-' + pad2(month) + '-' + pad2(day);
    }
  }
  return '';
}

/**
 * 判断订单是否计入「今日接单」，口径依次回退：
 * 1. 配送时段日期（slot.date / dateText）等于今天；
 * 2. history 中跑腿接单记录（备注含「接单」或由该跑腿员产生）的日期等于今天；
 * 3. 以上都拿不到日期时，回退到订单创建时间 createdAt。
 */
function isTodayClaim(order) {
  const o = order || {};
  const slot = o.slot || {};
  const slotDay = dateKey(slot.date) || dateKey(slot.dateText);
  if (slotDay && slotDay === todayKey()) return true;
  // 时段日期不在今天时继续往后回退，不直接判否

  const history = Array.isArray(o.history) ? o.history : [];
  const runnerId = o.runnerId || '';
  for (let i = 0; i < history.length; i++) {
    const h = history[i] || {};
    const note = String(h.note || '');
    const byRunner = !!runnerId && h.by === runnerId;
    if (note.indexOf('接单') >= 0 || byRunner) {
      const day = dateKey(h.at);
      if (day) return day === todayKey();
    }
  }

  return isToday(o.createdAt);
}

/** 把后端订单转成卡片/详情共用的展示模型 */
function formatOrder(order, pickupAddress) {
  const o = order || {};
  const addr = o.address || {};
  const status = o.status || '';
  // 后端目前把退款中记在 paymentStatus，状态机中也保留 refunding 状态，两者都识别
  const refunding = status === 'refunding' || (status === 'cancelled' && o.paymentStatus === 'refunding');

  const receiver = addr.name || '收货人待确认';
  const detail = addr.detail || '送达地址待补充';
  const addressLine = addr.detail
    ? (addr.name ? addr.name + ' · ' + addr.detail : addr.detail)
    : receiver;

  return {
    id: o.id || '',
    orderNumber: o.orderNumber || o.id || '',
    status: status,
    statusLabel: refunding ? '退款中' : statusLabel(status),
    refunding: refunding,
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
    finished: status === 'done' || status === 'cancelled' || status === 'refunding',
    remindCount: Number(o.remindCount) || 0,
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
      statusLabel: h.event === 'claim' ? '跑腿接单' : statusLabel(h.status),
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
  isTodayClaim: isTodayClaim,
  formatOrder: formatOrder,
  timeline: timeline
};
