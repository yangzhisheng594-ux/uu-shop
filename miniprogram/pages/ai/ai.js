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
        this.loadMeta();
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
                    if (res.data.needHuman) extra += '〔已转人工，值班同学会通过微信联系你〕';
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