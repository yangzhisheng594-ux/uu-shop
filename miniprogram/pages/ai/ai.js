const ai = require('../../utils/ai');

const SESSION_KEY = 'uu_ai_sessions_v1';

Page({
    data: {
        businesses: [],
        business: '',
        bizName: '',
        bizIntro: '',
        bizEnabled: false,
        messages: [],
        draft: '',
        sending: false,
        scrollTo: '',
    },

    onLoad() {
        this.seq = 0;
        this.messagesByBiz = {};
        this.sessions = this.readSessions();
        this.seenReplies = {};
        this.polling = false;
        this.replyTimer = null;
        this.loadMeta();
    },

    onShow() {
        this.startPolling();
    },

    onHide() {
        this.stopPolling();
    },

    onUnload() {
        this.stopPolling();
    },

    startPolling() {
        this.stopPolling();
        this.replyTimer = setInterval(() => this.pollReplies(), 2000);
        this.pollReplies();
    },

    stopPolling() {
        if (this.replyTimer) {
            clearInterval(this.replyTimer);
            this.replyTimer = null;
        }
    },

    pollReplies() {
        const bizId = this.data.business;
        const sessionId = bizId ? (this.sessions[bizId] || '') : '';
        if (!bizId || !sessionId || this.polling) return;
        this.polling = true;
        ai.replies(bizId, sessionId).then((res) => {
            this.polling = false;
            if (!res.ok) return;
            const list = (res.data && res.data.replies) || [];
            if (!list.length) return;
            const messages = (this.messagesByBiz[bizId] || []).slice();
            let added = false;
            list.forEach((r) => {
                if (!r || !r.id || !r.text) return;
                const key = bizId + ':' + r.id;
                if (this.seenReplies[key]) return;
                this.seenReplies[key] = true;
                messages.push({ id: 'r' + r.id, role: 'agent', text: '值班同学：' + r.text });
                added = true;
            });
            if (!added) return;
            this.messagesByBiz[bizId] = messages;
            if (this.data.business === bizId) {
                this.setData({ messages: messages, scrollTo: 'm' + messages[messages.length - 1].id });
            }
        }).catch(() => {
            this.polling = false;
        });
    },

    readSessions() {
        try {
            const raw = wx.getStorageSync(SESSION_KEY);
            return raw && typeof raw === 'object' ? raw : {};
        } catch (error) {
            return {};
        }
    },

    saveSessions() {
        try { wx.setStorageSync(SESSION_KEY, this.sessions); } catch (error) { /* 忽略 */ }
    },

    loadMeta() {
        ai.meta().then((res) => {
            if (!res.ok) {
                this.setData({
                    businesses: [],
                    business: '',
                    bizName: 'AI 店长',
                    bizIntro: res.error || 'AI 店长暂时没连上',
                    bizEnabled: false,
                    messages: [],
                });
                return;
            }
            const list = (res.data && res.data.businesses) || [];
            const first = list.filter((b) => b.enabled)[0] || list[0] || { id: '', name: '', intro: '', enabled: false };
            this.setData({
                businesses: list,
                business: first.id,
                bizName: first.name || 'AI 店长',
                bizIntro: first.intro || '',
                bizEnabled: !!first.enabled,
                messages: [],
            });
        });
    },

    selectBiz(event) {
        if (this.data.sending) return;
        const id = event.currentTarget.dataset.id;
        const biz = (this.data.businesses || []).filter((b) => b.id === id)[0];
        if (!biz || id === this.data.business) return;
        this.setData({
            business: biz.id,
            bizName: biz.name,
            bizIntro: biz.intro || '',
            bizEnabled: !!biz.enabled,
            messages: this.messagesByBiz[biz.id] || [],
            scrollTo: '',
        });
        this.pollReplies();
    },

    onInput(event) {
        this.setData({ draft: event.detail.value });
    },

    pushMessage(message) {
        const list = (this.messagesByBiz[this.data.business] || []).slice();
        list.push(message);
        this.messagesByBiz[this.data.business] = list;
        this.setData({ messages: list, scrollTo: 'm' + message.id });
        return list;
    },

    send() {
        const text = String(this.data.draft || '').trim();
        if (!text || this.data.sending) return;
        if (!this.data.bizEnabled) {
            wx.showToast({ title: '这个 AI 店长还没开放', icon: 'none' });
            return;
        }
        const bizId = this.data.business;
        this.setData({ draft: '', sending: true });
        this.pushMessage({ id: ++this.seq, role: 'user', text: text });
        this.pushMessage({ id: ++this.seq, role: 'assistant', text: '正在想…' });
        const pendingId = this.seq;
        const sessionId = this.sessions[bizId] || '';

        ai.chat(bizId, text, sessionId).then((res) => {
            const list = (this.messagesByBiz[bizId] || []).slice();
            const idx = list.map((m) => m.id).indexOf(pendingId);
            if (res.ok && res.data) {
                if (res.data.sessionId) {
                    this.sessions[bizId] = res.data.sessionId;
                    this.saveSessions();
                }
                if (idx >= 0) {
                    var extra = '';
                    if (res.data.source === 'faq') extra += '〔预设答案〕';
                    if (res.data.needHuman) extra += '〔已转人工' + (res.data.ticketNo ? ' · 工单 #' + res.data.ticketNo : '') + '，值班同学会在这里回复你〕';
                    list[idx] = { id: pendingId, role: 'assistant', text: (res.data.answer || '（没有返回内容）') + (extra ? '\n\n' + extra : '') };
                }
            } else if (idx >= 0) {
                list[idx] = { id: pendingId, role: 'assistant', text: '发送失败：' + (res.error || '请稍后再试'), error: true };
            }
            this.messagesByBiz[bizId] = list;
            if (this.data.business === bizId) {
                this.setData({ messages: list, scrollTo: 'm' + pendingId });
            }
        }).then(() => {
            this.setData({ sending: false });
        });
    },
});