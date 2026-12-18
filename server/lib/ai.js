/**
 * AI 店长接入层：把 UU优选/友友校园业务统一映射到 Dify 应用。
 *
 * 设计要点：
 * 1. Dify API Key 只存在后端环境变量，前端永远拿不到；
 * 2. 会话映射落盘在 db.aiSessions（conversationId + parentMessageId），重启不丢上下文；
 * 3. 走 Node 原生 http/https，不引入第三方依赖；
 * 4. Dify 未配置/超时/报错时返回可读错误，不把上游细节和密钥透给用户。
 */
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { HttpError, badRequest } = require('./guard');

const BUSINESSES = [
    { id: 'youxuan', name: 'UU优选', env: 'AI_KEY_YOUXUAN', intro: '跑腿代购：超市代购、代拿快递、打印件顺路送、预装资料 U 盘' },
    { id: 'shejie', name: '友友舍洁', env: 'AI_KEY_SHEJIE', intro: '宿舍清洁：卫浴组合、整套保洁、洗衣机槽清洗' },
    { id: 'ujidian', name: 'U绩点', env: 'AI_KEY_UJIDIAN', intro: '学业辅导：期末答疑、一对一、保研规划' },
    { id: 'zulin', name: 'UU租赁', env: 'AI_KEY_ZULIN', intro: '设备短租：相机、稳定器、补光灯' },
    { id: 'bookcycle', name: '华农书循环', env: 'AI_KEY_BOOKCYCLE', intro: '二手教材流转：买书、卖书、求购' },
    { id: 'zhipin', name: '狮山直聘', env: 'AI_KEY_ZHIPIN', intro: '华农校招小程序：学生投递、企业招聘合作' },
    { id: 'mcn', name: '校园 MCN', env: 'AI_KEY_MCN', intro: '校园达人合作、商家推广' },
    { id: 'ziliao', name: '资料哭', env: 'AI_KEY_ZILIAO', intro: '离线学习资料库 APP：真题、课件、离线刷题、录音转写' },
    { id: 'shuba', name: '友友书吧', env: 'AI_KEY_SHUBA', intro: '线下书店与打印服务咨询' },
    { id: 'youxiao', name: '狮山U校通', env: 'AI_KEY_YOUXIAO', intro: '华农校园生活信息入口索引' },
];

function postJson(urlStr, headers, body, timeoutMs) {
    return new Promise((resolve, reject) => {
        let target;
        try { target = new URL(urlStr); } catch (error) { reject(new Error('invalid_dify_base')); return; }
        const lib = target.protocol === 'https:' ? https : http;
        const data = Buffer.from(JSON.stringify(body));
        const req = lib.request({
            hostname: target.hostname,
            port: target.port || (target.protocol === 'https:' ? 443 : 80),
            path: target.pathname + target.search,
            method: 'POST',
            headers: Object.assign({
                'Content-Type': 'application/json',
                'Content-Length': data.length,
                Accept: 'application/json',
            }, headers || {}),
        }, (res) => {
            let raw = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
                raw += chunk;
                if (raw.length > 2 * 1024 * 1024) req.destroy(new Error('upstream_too_large'));
            });
            res.on('end', () => resolve({ status: res.statusCode, raw }));
        });
        req.setTimeout(timeoutMs, () => req.destroy(new Error('upstream_timeout')));
        req.on('error', reject);
        req.write(data);
        req.end();
    });
}

function createAiService(options) {
    const env = (options && options.env) || process.env;
    const store = options && options.store;
    const difyBase = String(env.DIFY_API_BASE || 'http://localhost:8080/v1').replace(/\/+$/, '');
    const timeoutMs = Math.max(5000, Number(env.AI_TIMEOUT_MS) || 45000);
    const maxMessageChars = Math.max(100, Math.min(2000, Number(env.AI_MAX_MESSAGE_CHARS) || 1000));

    function keyFor(biz) {
        return String(env[biz.env] || '').trim();
    }

    function list() {
        return BUSINESSES.map((b) => ({
            id: b.id,
            name: b.name,
            intro: b.intro,
            enabled: !!keyFor(b),
        }));
    }

    function meta() {
        const businesses = list();
        return {
            enabled: businesses.some((b) => b.enabled),
            count: businesses.filter((b) => b.enabled).length,
            provider: 'dify',
            businesses,
        };
    }

    function cleanSessionId(raw) {
        const value = String(raw || '').trim();
        if (!value) return crypto.randomBytes(16).toString('hex');
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(value)) throw badRequest('sessionId 格式不正确');
        return value;
    }

    function cleanMessage(raw) {
        const value = String(raw == null ? '' : raw).replace(/\u0000/g, '').trim();
        if (!value) throw badRequest('说点什么吧');
        if (value.length > maxMessageChars) throw badRequest('一次最多说 ' + maxMessageChars + ' 个字');
        return value;
    }

    async function callDify(key, body) {
        const res = await postJson(difyBase + '/chat-messages', {
            Authorization: 'Bearer ' + key,
        }, body, timeoutMs);
        let json = null;
        try { json = JSON.parse(res.raw); } catch (error) { json = null; }
        return { status: res.status, json, raw: res.raw };
    }

    async function chat(input) {
        const biz = BUSINESSES.find((b) => b.id === String(input.business || '').trim());
        if (!biz) throw badRequest('未知的 AI 店长');
        const key = keyFor(biz);
        if (!key) throw new HttpError(503, '这个 AI 店长还没开放', 'AI_NOT_CONFIGURED');
        if (!store) throw new HttpError(500, 'AI 服务未初始化', 'AI_NOT_READY');

        const message = cleanMessage(input.message);
        const sessionId = cleanSessionId(input.sessionId);
        const sessionKey = biz.id + ':' + sessionId;
        const now = Date.now();
        const existing = (store.db.aiSessions || []).find((s) => s.key === sessionKey && now - s.updatedAt < 7 * 86400 * 1000);

        const baseBody = {
            inputs: {},
            query: message,
            response_mode: 'blocking',
            user: 'web-' + sessionId,
        };
        if (existing) {
            baseBody.conversation_id = existing.conversationId;
            baseBody.parent_message_id = existing.parentMessageId;
        }

        let upstream;
        try {
            upstream = await callDify(key, baseBody);
            // 会话在 Dify 侧失效时，丢掉旧映射自动开新会话重试一次
            if (existing && (upstream.status === 400 || upstream.status === 404)) {
                existing.parentMessageId = '';
                const fresh = Object.assign({}, baseBody);
                delete fresh.conversation_id;
                delete fresh.parent_message_id;
                upstream = await callDify(key, fresh);
            }
        } catch (error) {
            console.error('[ai] upstream error', biz.id, input.requestId || '', error && error.message);
            throw new HttpError(502, 'AI 店长暂时没连上，请稍后再试，或加客服微信 pengyou70956', 'AI_UPSTREAM_ERROR');
        }

        const data = upstream.json;
        if (upstream.status !== 200 || !data || typeof data.answer !== 'string') {
            console.error('[ai] upstream status', biz.id, upstream.status, input.requestId || '', String(upstream.raw || '').slice(0, 200));
            throw new HttpError(502, 'AI 店长暂时没连上，请稍后再试，或加客服微信 pengyou70956', 'AI_UPSTREAM_ERROR');
        }

        const conversationId = data.conversation_id || (existing && existing.conversationId) || '';
        const parentMessageId = data.id || data.message_id || '';
        if (conversationId) {
            store.mutate((db) => {
                if (!Array.isArray(db.aiSessions)) db.aiSessions = [];
                db.aiSessions = db.aiSessions.filter((s) => s.key !== sessionKey && now - s.updatedAt < 7 * 86400 * 1000);
                db.aiSessions.unshift({
                    key: sessionKey,
                    business: biz.id,
                    conversationId,
                    parentMessageId,
                    updatedAt: now,
                });
                if (db.aiSessions.length > 2000) db.aiSessions.length = 2000;
            });
        }

        const usage = (data.metadata && data.metadata.usage) || {};
        return {
            ok: true,
            business: biz.id,
            businessName: biz.name,
            sessionId,
            conversationId,
            answer: data.answer.trim(),
            usage: {
                promptTokens: usage.prompt_tokens || 0,
                completionTokens: usage.completion_tokens || 0,
                totalTokens: usage.total_tokens || 0,
                latencyMs: usage.latency ? Math.round(usage.latency * 1000) : 0,
            },
        };
    }

    return { list, meta, chat };
}

module.exports = { createAiService, BUSINESSES };