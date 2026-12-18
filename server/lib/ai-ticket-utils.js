/**
 * 人工工单的编号与未读状态。
 * - seq：给运营人员看的稳定工单号（工单 #1、#2…），老数据按创建时间补齐；
 * - reads：每个账号最后一次打开/处理该工单的时间，用于计算未读，不再让侧栏角标永远挂着全部处理中工单。
 */
function ensureTicketSeq(db) {
    const list = db && Array.isArray(db.aiTickets) ? db.aiTickets : [];
    let max = 0;
    for (const t of list) {
        if (t && Number.isFinite(t.seq) && t.seq > max) max = t.seq;
    }
    const missing = list
        .filter((t) => t && !Number.isFinite(t.seq))
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    for (const t of missing) t.seq = ++max;
    return max;
}

function ticketActivityAt(ticket) {
    if (!ticket) return 0;
    return Math.max(Number(ticket.createdAt) || 0, Number(ticket.lastCustomerAt) || 0);
}

function isTicketUnread(ticket, userId) {
    if (!ticket || !userId || ticket.status === 'resolved') return false;
    // 旧工单没有 lastCustomerAt：视为历史上已看过，不因升级新版本就重新冒红点；
    // 顾客之后再有新消息时 upsertTicket 会写入 lastCustomerAt，才重新算未读。
    if (!Number.isFinite(Number(ticket.lastCustomerAt))) return false;
    const last = ticketActivityAt(ticket);
    const readAt = (ticket.reads && Number(ticket.reads[userId])) || 0;
    return readAt < last;
}

function countUnreadTickets(tickets, userId) {
    if (!Array.isArray(tickets) || !userId) return 0;
    return tickets.filter((t) => isTicketUnread(t, userId)).length;
}

module.exports = { ensureTicketSeq, ticketActivityAt, isTicketUnread, countUnreadTickets };