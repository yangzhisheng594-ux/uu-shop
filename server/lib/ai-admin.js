/**
 * AI 店长运营侧：人工工单、常见问题库、运营看板数据。
 * 所有写操作走 store.mutate（SQLite 事务）；权限校验在 index.js 路由层做。
 */
const crypto = require('crypto');
const { HttpError, badRequest, notFound, conflict } = require('./guard');
const { BUSINESSES, normalizeQuestion } = require('./ai');
const { ensureTicketSeq, isTicketUnread, countUnreadTickets } = require('./ai-ticket-utils');

const BIZ_MAP = Object.fromEntries(BUSINESSES.map((b) => [b.id, b.name]));
const DAY_MS = 86400 * 1000;
const TZ_OFFSET = 8 * 3600 * 1000;

function clean(value, max) {
    return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max);
}

function dayKey(ts) {
    return new Date(ts + TZ_OFFSET).toISOString().slice(0, 10);
}

function startOfToday(now) {
    return Math.floor((now + TZ_OFFSET) / DAY_MS) * DAY_MS - TZ_OFFSET;
}

function createAiAdmin(options) {
    const store = options.store;

    function listTickets(query) {
        const db = store.db;
        const all = Array.isArray(db.aiTickets) ? db.aiTickets : [];
        ensureTicketSeq(db);
        const status = String((query && query.status) || 'open');
        const business = String((query && query.business) || '');
        const viewerId = (query && query.viewerId) || '';
        for (const t of all) {
            if (!t.assigneeAccount && t.assigneeName) t.assigneeAccount = '';
        }
        const countBy = (list) => ({
            pending: list.filter((t) => t.status === 'pending').length,
            processing: list.filter((t) => t.status === 'processing').length,
            resolved: list.filter((t) => t.status === 'resolved').length,
        });
        const counts = countBy(all);
        const scoped = business ? all.filter((t) => t.business === business) : all;
        const filteredCounts = countBy(scoped);
        const unreadCount = countUnreadTickets(all, viewerId);
        let list = scoped;
        if (status === 'open') list = list.filter((t) => t.status === 'pending' || t.status === 'processing');
        else if (status && status !== 'all') list = list.filter((t) => t.status === status);
        list = list.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        return {
            tickets: list.slice(0, 200).map((t) => ({
                id: t.id, seq: t.seq || 0,
                business: t.business, businessName: t.businessName || BIZ_MAP[t.business] || t.business,
                sessionId: t.sessionId, question: t.question, latestQuestion: t.latestQuestion || t.question, aiAnswer: t.aiAnswer, reason: t.reason,
                keyword: t.keyword || '', status: t.status, assigneeId: t.assigneeId || '',
                assigneeName: t.assigneeName || '', assigneeAccount: t.assigneeAccount || '',
                occurrences: t.occurrences || 1, createdAt: t.createdAt, updatedAt: t.updatedAt,
                lastCustomerAt: t.lastCustomerAt || t.createdAt || 0,
                unread: isTicketUnread(t, viewerId),
                resolvedAt: t.resolvedAt || 0, noteCount: Array.isArray(t.notes) ? t.notes.length : 0,
            })),
            total: list.length,
            counts,
            filteredCounts,
            unreadCount,
        };
    }

    function getTicket(id, viewer) {
        const db = store.db;
        ensureTicketSeq(db);
        let ticket = (db.aiTickets || []).find((t) => t.id === id);
        if (!ticket) throw notFound('工单不存在');
        if (viewer && viewer.id && isTicketUnread(ticket, viewer.id)) {
            const now = Date.now();
            store.mutate((d) => {
                const target = (d.aiTickets || []).find((t) => t.id === id);
                if (!target) return;
                if (!target.reads || typeof target.reads !== 'object') target.reads = {};
                target.reads[viewer.id] = now;
            });
            ticket = (store.db.aiTickets || []).find((t) => t.id === id) || ticket;
        }
        const transcript = (store.db.aiChats || [])
            .filter((c) => c.business === ticket.business && c.sessionId === ticket.sessionId)
            .slice()
            .sort((a, b) => a.createdAt - b.createdAt)
            .slice(-60);
        return {
            ticket,
            transcript,
            unreadCount: countUnreadTickets(store.db.aiTickets, viewer && viewer.id),
        };
    }

    function ticketAction(id, action, body, actor) {
        const allowed = ['claim', 'reply', 'note', 'resolve', 'reopen'];
        if (!allowed.includes(action)) throw badRequest('不支持的操作');
        const text = clean(body && (body.text || body.note || body.reply), 1000);
        if ((action === 'reply' || action === 'note') && !text) throw badRequest('请填写处理内容');
        return store.mutate((db) => {
            const ticket = (db.aiTickets || []).find((t) => t.id === id);
            if (!ticket) throw notFound('工单不存在');
            const now = Date.now();
            const account = actor.username || actor.phone || actor.id;
            if (!Array.isArray(ticket.notes)) ticket.notes = [];
            if (!Array.isArray(ticket.events)) ticket.events = [];
            if (action === 'claim') {
                ticket.assigneeId = actor.id;
                ticket.assigneeName = actor.name || account;
                ticket.assigneeAccount = account;
                if (ticket.status === 'pending') ticket.status = 'processing';
                ticket.events.push({ type: 'claim', by: account, at: now });
            } else if (action === 'reply' || action === 'note') {
                if (!ticket.assigneeId) {
                    ticket.assigneeId = actor.id;
                    ticket.assigneeName = actor.name || account;
                    ticket.assigneeAccount = account;
                }
                if (ticket.status === 'pending') ticket.status = 'processing';
                ticket.notes.push({
                    id: 'n_' + now.toString(36) + crypto.randomBytes(2).toString('hex'),
                    type: action,
                    by: actor.id,
                    byName: actor.name || account,
                    byAccount: account,
                    text,
                    at: now,
                });
                if (ticket.notes.length > 100) ticket.notes.shift();
                ticket.events.push({ type: action, by: account, at: now });
            } else if (action === 'resolve') {
                ticket.status = 'resolved';
                ticket.resolvedAt = now;
                ticket.resolvedBy = actor.name || account;
                ticket.events.push({ type: 'resolve', by: account, at: now });
            } else if (action === 'reopen') {
                ticket.status = ticket.assigneeId ? 'processing' : 'pending';
                ticket.resolvedAt = 0;
                ticket.resolvedBy = '';
                ticket.events.push({ type: 'reopen', by: account, at: now });
            }
            ticket.updatedAt = now;
            if (actor && actor.id) {
                if (!ticket.reads || typeof ticket.reads !== 'object') ticket.reads = {};
                ticket.reads[actor.id] = now;
            }
            if (ticket.events.length > 100) ticket.events.shift();
            return ticket;
        });
    }

    function listFaqs(query) {
        const all = Array.isArray(store.db.aiFaqs) ? store.db.aiFaqs : [];
        const business = String((query && query.business) || '');
        let list = all;
        if (business) list = list.filter((f) => f.business === business);
        const bizOrder = Object.fromEntries(BUSINESSES.map((b, i) => [b.id, i]));
        return list.slice().sort((a, b) => (bizOrder[a.business] ?? 99) - (bizOrder[b.business] ?? 99) || (b.updatedAt || 0) - (a.updatedAt || 0)).map((f) => ({
            id: f.id, business: f.business, businessName: BIZ_MAP[f.business] || f.business,
            question: f.question, answer: f.answer, enabled: f.enabled !== false,
            source: f.source || 'manual', updatedAt: f.updatedAt || 0,
        }));
    }

    function saveFaq(input, actor) {
        const business = clean(input.business, 40);
        if (!BIZ_MAP[business]) throw badRequest('未知的 AI 店长业务');
        const question = clean(input.question, 200);
        const answer = clean(input.answer, 2000);
        if (question.length < 2) throw badRequest('问题至少 2 个字');
        if (answer.length < 2) throw badRequest('答案至少 2 个字');
        const id = clean(input.id, 64);
        return store.mutate((db) => {
            if (!Array.isArray(db.aiFaqs)) db.aiFaqs = [];
            const target = normalizeQuestion(question);
            const duplicate = db.aiFaqs.find((f) => f.id !== id && f.business === business && normalizeQuestion(f.question) === target);
            if (duplicate) throw conflict('该业务下已有相同问题');
            const now = Date.now();
            let faq = id ? db.aiFaqs.find((f) => f.id === id) : null;
            if (faq && faq.business !== business) throw badRequest('不能修改 FAQ 所属业务');
            if (faq) {
                faq.question = question;
                faq.answer = answer;
                faq.enabled = input.enabled !== false;
                faq.updatedAt = now;
                faq.updatedBy = (actor && (actor.username || actor.id)) || '';
            } else {
                faq = {
                    id: 'faq_' + now.toString(36) + crypto.randomBytes(2).toString('hex'),
                    business, question, answer,
                    enabled: input.enabled !== false,
                    source: 'manual',
                    createdAt: now,
                    updatedAt: now,
                    createdBy: (actor && (actor.username || actor.id)) || '',
                };
                db.aiFaqs.unshift(faq);
            }
            return faq;
        });
    }

    function deleteFaq(id) {
        const cleanId = clean(id, 64);
        if (!cleanId) throw badRequest('缺少 FAQ id');
        return store.mutate((db) => {
            const before = (db.aiFaqs || []).length;
            db.aiFaqs = (db.aiFaqs || []).filter((f) => f.id !== cleanId);
            if (db.aiFaqs.length === before) throw notFound('FAQ 不存在');
            return { id: cleanId, deleted: true };
        });
    }

    function stats() {
        const db = store.db;
        const now = Date.now();
        const todayStart = startOfToday(now);
        const chats = Array.isArray(db.aiChats) ? db.aiChats : [];
        const tickets = Array.isArray(db.aiTickets) ? db.aiTickets : [];
        const faqs = Array.isArray(db.aiFaqs) ? db.aiFaqs : [];
        const total = chats.length;
        const today = chats.filter((c) => (c.createdAt || 0) >= todayStart).length;
        const handoffCount = chats.filter((c) => c.needHuman).length;
        const todayHandoff = chats.filter((c) => c.needHuman && (c.createdAt || 0) >= todayStart).length;
        const faqHits = chats.filter((c) => c.source === 'faq').length;
        const aiChats = chats.filter((c) => c.source === 'ai' && typeof c.latencyMs === 'number' && c.latencyMs > 0);
        const avgLatencyMs = aiChats.length ? Math.round(aiChats.reduce((s, c) => s + c.latencyMs, 0) / aiChats.length) : 0;
        const byBusiness = BUSINESSES.map((b) => {
            const items = chats.filter((c) => c.business === b.id);
            const lat = items.filter((c) => c.source === 'ai' && c.latencyMs > 0);
            return {
                id: b.id, name: b.name,
                total: items.length,
                today: items.filter((c) => (c.createdAt || 0) >= todayStart).length,
                handoff: items.filter((c) => c.needHuman).length,
                faqHits: items.filter((c) => c.source === 'faq').length,
                pendingTickets: tickets.filter((t) => t.business === b.id && t.status === 'pending').length,
                avgLatencyMs: lat.length ? Math.round(lat.reduce((s, c) => s + c.latencyMs, 0) / lat.length) : 0,
            };
        });
        const days = [];
        for (let i = 6; i >= 0; i--) {
            const key = dayKey(now - i * DAY_MS);
            const items = chats.filter((c) => dayKey(c.createdAt || 0) === key);
            days.push({ date: key, total: items.length, handoff: items.filter((c) => c.needHuman).length });
        }
        return {
            generatedAt: now,
            totals: {
                questions: total,
                today,
                handoffCount,
                todayHandoff,
                handoffRate: total ? Math.round((handoffCount / total) * 1000) / 10 : 0,
                faqHits,
                faqCount: faqs.filter((f) => f.enabled !== false).length,
                pendingTickets: tickets.filter((t) => t.status === 'pending').length,
                processingTickets: tickets.filter((t) => t.status === 'processing').length,
                resolvedTickets: tickets.filter((t) => t.status === 'resolved').length,
                avgLatencyMs,
            },
            byBusiness,
            days,
            recentChats: chats.slice(0, 12).map((c) => ({
                id: c.id, business: c.business, businessName: c.businessName || BIZ_MAP[c.business] || c.business,
                message: c.message, answer: c.answer, source: c.source, needHuman: !!c.needHuman,
                ticketId: c.ticketId || '', createdAt: c.createdAt,
            })),
        };
    }

    return { listTickets, getTicket, ticketAction, listFaqs, saveFaq, deleteFaq, stats };
}

module.exports = { createAiAdmin, BIZ_MAP };