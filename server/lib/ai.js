/**
 * AI 店长接入层：把 UU优选/友友校园业务统一映射到 Dify 应用。
 *
 * 设计要点：
 * 1. Dify API Key 只存在后端环境变量，前端永远拿不到；
 * 2. 会话映射落盘在 db.aiSessions（conversationId + parentMessageId），重启不丢上下文；
 * 3. 常见问题先走本地预设回复；高风险关键词/AI 不确定时自动转人工并生成工单；
 * 4. 每轮对话写入 db.aiChats，供后台客服工作台和运营看板使用；
 * 5. Dify 未配置/超时/报错时返回可读错误，不把上游细节和密钥透给用户。
 */
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { HttpError, badRequest } = require('./guard');
const { ensureTicketSeq } = require('./ai-ticket-utils');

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

// 命中任意一个就强制转人工，不靠模型自觉
const HANDOFF_KEYWORDS = [
    // 明确要求找人工
    '转人工', '人工客服', '找人工', '要人工', '人工处理', '人工介入', '人工服务',
    '找真人', '真人客服', '要真人', '值班同学', '找值班', '叫值班', '要值班',
    '转客服', '找客服', '客服电话', '联系客服', '给我打电话', '电话联系', '加你微信', '加个微信',
    // 用户要走/挂机/赶时间，不能继续追问、必须转值班接手
    '挂机', '我要走了', '我先走了', '要走了', '先不聊了', '不聊了', '先下了', '要下线',
    '赶时间', '急着要', '急用', '现在就要', '直接帮我买', '直接给我买', '赶紧给我买', '直接下单',
    // 不满、辱骂、投诉、退款等高风险
    '退款', '退钱', '投诉', '举报', '骗子', '诈骗', '报警', '派出所',
    '律师', '起诉', '12315', '维权', '赔偿', '曝光', '差评',
    '垃圾', '傻逼', '他妈', '操你', '什么破', '气死了', '太差', '真差', '做得真差',
    '没人理', '一直不回', '一直重复', '重复发', '听不懂人话',
    '食物中毒', '过敏', '受伤', '丢件', '被偷', '骚扰', '威胁',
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

function cleanText(value, max) {
    return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max);
}

function normalizeQuestion(text) {
    return cleanText(text, 500)
        .toLowerCase()
        .replace(/^(你好|您好|请问|想问下|我想问一下|想问一下|在吗)[，,。.！!？?\s]*/u, '')
        .replace(/[\s\u3000，。？！、,.?!;；:："“”'‘’（）()【】\[\]~～…—\-_/]/gu, '');
}

function detectHandoffKeyword(message) {
    const text = cleanText(message, 2000);
    return HANDOFF_KEYWORDS.find((kw) => text.includes(kw)) || '';
}

function answerFingerprint(text) {
    return cleanText(text, 2000).replace(/[\s\u3000，。？！、,.?!;；:："“”'‘’（）()【】\[\]~～…—\-_/]/gu, '');
}

/** 顾客把手机号发进对话时，AI 回复里只保留脱敏号码，不要把完整手机号反复播报出来。 */
function maskPhones(text) {
    return String(text == null ? '' : text).replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, '$1****$2');
}

/**
 * 模型常把「这个我确认一下，马上让值班同学回你」当口头禅接在正常回答末尾。
 * 只有去掉这些不确定话术后几乎没内容时，才认定整条回答无效并转人工；
 * 否则清掉尾巴，保留前面的实质回答，避免把正常答案误判为转人工。
 */
function normalizeAiAnswer(raw) {
    const text = cleanText(raw, 4000);
    const uncertainRe = /(?:这个我确认一下[，,、\s]*)?(?:马上)?让值班同学回你[。.!！]?|这个我确认一下[。.!！]?|找值班同学确认[。.!！]?|转给?值班同学?[。.!！]?|转人工[。.!！]?/g;
    const stripped = text.replace(uncertainRe, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const meaningful = stripped.replace(/[\s\u3000，。？！、,.?!;；:："“”'‘’（）()【】\[\]~～…—\-_/]/gu, '');
    if (meaningful.length < 16) {
        return { answer: text, uncertain: true, stripped: false };
    }
    return { answer: stripped, uncertain: false, stripped: stripped !== text };
}

function matchFaq(store, business, message) {
    const list = (store && store.db && Array.isArray(store.db.aiFaqs)) ? store.db.aiFaqs : [];
    const target = normalizeQuestion(message);
    if (!target) return null;
    return list.find((f) => f && f.enabled !== false && f.business === business && normalizeQuestion(f.question) === target) || null;
}

function extractSources(data) {
    const raw = (data && data.metadata && Array.isArray(data.metadata.retriever_resources))
        ? data.metadata.retriever_resources
        : (data && Array.isArray(data.retriever_resources) ? data.retriever_resources : []);
    return raw.slice(0, 5).map((s, i) => {
        const item = {
            type: 'dify',
            title: cleanText(s.document_name || s.dataset_name || s.title || ('知识片段 ' + (i + 1)), 120),
            content: cleanText(s.content || '', 240),
        };
        if (typeof s.score === 'number') item.score = Math.round(s.score * 1000) / 1000;
        return item;
    });
}

function newTicketId() {
    return 'T' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
}

function appendChatTurn(db, turn) {
    if (!Array.isArray(db.aiChats)) db.aiChats = [];
    db.aiChats.unshift(turn);
    if (db.aiChats.length > 5000) db.aiChats.length = 5000;
}

function upsertTicket(db, info) {
    if (!Array.isArray(db.aiTickets)) db.aiTickets = [];
    ensureTicketSeq(db);
    const existing = db.aiTickets.find((t) =>
        t && (t.status === 'pending' || t.status === 'processing')
        && t.business === info.business && t.sessionId === info.sessionId);
    if (existing) {
        existing.updatedAt = info.now;
        existing.lastCustomerAt = info.now;
        existing.occurrences = (existing.occurrences || 1) + 1;
        existing.latestQuestion = info.question;
        existing.latestAnswer = info.answer;
        existing.reason = info.reason || existing.reason;
        if (info.sources && info.sources.length && !existing.sources.length) existing.sources = info.sources;
        if (!Array.isArray(existing.events)) existing.events = [];
        existing.events.push({ type: 'repeat', question: info.question, at: info.now });
        if (existing.events.length > 30) existing.events.shift();
        return existing;
    }
    const ticket = {
        id: newTicketId(),
        seq: ensureTicketSeq(db) + 1,
        business: info.business,
        businessName: info.businessName,
        sessionId: info.sessionId,
        conversationId: info.conversationId || '',
        question: info.question,
        aiAnswer: info.answer,
        reason: info.reason || 'manual',
        keyword: info.keyword || '',
        sources: info.sources || [],
        status: 'pending',
        assigneeId: '',
        assigneeName: '',
        assigneeAccount: '',
        notes: [],
        events: [{ type: 'created', reason: info.reason || '', at: info.now }],
        occurrences: 1,
        createdAt: info.now,
        updatedAt: info.now,
        lastCustomerAt: info.now,
        reads: {},
        resolvedAt: 0,
        resolvedBy: '',
    };
    db.aiTickets.unshift(ticket);
    if (db.aiTickets.length > 2000) db.aiTickets.length = 2000;
    return ticket;
}

function notifyTicketWebhook(env, ticket) {
    const url = String((env && env.TICKET_WEBHOOK_URL) || '').trim();
    if (!url || !ticket) return;
    const lines = [
        '【AI 店长转人工】' + (ticket.businessName || ticket.business),
        '工单：' + ticket.id,
        '原因：' + (ticket.reason || 'manual'),
        '用户问题：' + String(ticket.question || '').slice(0, 160),
        '请打开运营后台「人工工单」处理。',
    ];
    const text = lines.join('\n');
    let payload;
    if (/feishu|larksuite/i.test(url)) payload = { msg_type: 'text', content: { text } };
    else if (/qyapi\.weixin|dingtalk/i.test(url)) payload = { msgtype: 'text', text: { content: text } };
    else payload = {
        event: 'ai_ticket_created', text,
        ticket: {
            id: ticket.id, business: ticket.business, businessName: ticket.businessName,
            reason: ticket.reason, question: ticket.question, status: ticket.status, createdAt: ticket.createdAt,
        },
    };
    postJson(url, {}, payload, 5000).then((res) => {
        if (res.status < 200 || res.status >= 300) console.warn('[ai] ticket webhook HTTP ' + res.status);
    }).catch((error) => console.warn('[ai] ticket webhook failed: ' + error.message));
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

    function notifyIfNewTicket(ticketId) {
        if (!ticketId) return;
        const ticket = (store.db.aiTickets || []).find((t) => t.id === ticketId);
        if (ticket && ticket.occurrences === 1 && Array.isArray(ticket.events) && ticket.events.length === 1) {
            notifyTicketWebhook(env, ticket);
        }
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
        const keyword = detectHandoffKeyword(message);

        // 0) 命中转人工关键词：不经过模型，直接建工单并给明确提示，避免 AI 在退款/投诉/挂机时乱答或重复追问
        if (keyword) {
            const reason = 'keyword:' + keyword;
            const ticket = store.mutate((db) => {
                const t = upsertTicket(db, {
                    business: biz.id, businessName: biz.name, sessionId,
                    conversationId: (existing && existing.conversationId) || '',
                    question: message, answer: '', reason, keyword, sources: [], now,
                });
                const ans = '已转人工（工单 #' + t.seq + '），值班同学会在这里回复你；也可以加客服微信 pengyou70956。';
                t.aiAnswer = ans;
                appendChatTurn(db, {
                    id: 'chat_' + now.toString(36) + crypto.randomBytes(2).toString('hex'),
                    business: biz.id,
                    businessName: biz.name,
                    sessionId,
                    conversationId: (existing && existing.conversationId) || '',
                    message,
                    answer: ans,
                    source: 'handoff',
                    needHuman: true,
                    reason,
                    ticketId: t.id,
                    ticketNo: t.seq,
                    sources: [],
                    latencyMs: 0,
                    createdAt: now,
                });
                return t;
            });
            notifyIfNewTicket(ticket && ticket.id);
            return {
                ok: true,
                business: biz.id,
                businessName: biz.name,
                sessionId,
                conversationId: (existing && existing.conversationId) || '',
                answer: ticket.aiAnswer,
                source: 'handoff',
                needHuman: true,
                reason,
                ticketId: ticket.id,
                ticketNo: ticket.seq,
                sources: [],
                usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0 },
                latencyMs: 0,
            };
        }

        // 1) 常见问题预设回复：直接返回，零延迟、零编造
        if (!keyword) {
            const faq = matchFaq(store, biz.id, message);
            if (faq) {
                const sources = [{ type: 'faq', id: faq.id, question: faq.question }];
                const faqUncertain = /这个我确认一下|让值班同学回你|转人工|找值班同学确认|转给值班/.test(faq.answer);
                const faqReason = faqUncertain ? 'faq_uncertain' : '';
                let ticketNo = 0;
                const ticketId = store.mutate((db) => {
                    let ticket = null;
                    if (faqUncertain) {
                        ticket = upsertTicket(db, {
                            business: biz.id, businessName: biz.name, sessionId,
                            conversationId: (existing && existing.conversationId) || '',
                            question: message, answer: faq.answer, reason: faqReason, keyword: '', sources, now,
                        });
                        ticketNo = ticket.seq || 0;
                    }
                    appendChatTurn(db, {
                        id: 'chat_' + now.toString(36) + crypto.randomBytes(2).toString('hex'),
                        business: biz.id,
                        businessName: biz.name,
                        sessionId,
                        conversationId: (existing && existing.conversationId) || '',
                        message,
                        answer: faq.answer,
                        source: 'faq',
                        needHuman: faqUncertain,
                        reason: faqReason,
                        ticketId: ticket ? ticket.id : '',
                        ticketNo: ticket ? (ticket.seq || 0) : 0,
                        sources,
                        latencyMs: 0,
                        createdAt: now,
                    });
                    return ticket ? ticket.id : '';
                });
                notifyIfNewTicket(ticketId);
                return {
                    ok: true,
                    business: biz.id,
                    businessName: biz.name,
                    sessionId,
                    conversationId: (existing && existing.conversationId) || '',
                    answer: faq.answer,
                    source: 'faq',
                    needHuman: faqUncertain,
                    reason: faqReason,
                    ticketId,
                    ticketNo,
                    sources,
                    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0 },
                    latencyMs: 0,
                };
            }
        }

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

        let upstream = null;
        let upstreamError = null;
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
            upstreamError = error;
            console.error('[ai] upstream error', biz.id, input.requestId || '', error && error.message);
        }

        const data = upstream && upstream.json;
        const upstreamOk = !upstreamError && upstream && upstream.status === 200 && data && typeof data.answer === 'string';

        if (!upstreamOk) {
            if (!upstreamError) {
                console.error('[ai] upstream status', biz.id, upstream && upstream.status, input.requestId || '', String((upstream && upstream.raw) || '').slice(0, 200));
            }
            // 命中高风险关键词但模型挂了：也要保证工单落地
            if (keyword) {
                const answer = '这个问题需要值班同学处理，已登记人工工单（编号稍后由值班账号查看），请稍候；也可以加客服微信 pengyou70956。';
                const ticket = store.mutate((db) => {
                    appendChatTurn(db, {
                        id: 'chat_' + now.toString(36) + crypto.randomBytes(2).toString('hex'),
                        business: biz.id,
                        businessName: biz.name,
                        sessionId,
                        conversationId: '',
                        message,
                        answer,
                        source: 'handoff',
                        needHuman: true,
                        reason: 'keyword:' + keyword,
                        ticketId: '',
                        sources: [],
                        latencyMs: 0,
                        createdAt: now,
                    });
                    const t = upsertTicket(db, {
                        business: biz.id, businessName: biz.name, sessionId, conversationId: '',
                        question: message, answer, reason: 'keyword:' + keyword, keyword, sources: [], now,
                    });
                    const turn = db.aiChats[0];
                    if (turn) turn.ticketId = t.id;
                    return t;
                });
                return {
                    ok: true, business: biz.id, businessName: biz.name, sessionId, conversationId: '', answer,
                    source: 'handoff', needHuman: true, reason: 'keyword:' + keyword, ticketId: ticket.id, sources: [],
                    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0 }, latencyMs: 0,
                };
            }
            throw new HttpError(502, 'AI 店长暂时没连上，请稍后再试，或加客服微信 pengyou70956', 'AI_UPSTREAM_ERROR');
        }

        const conversationId = data.conversation_id || (existing && existing.conversationId) || '';
        const parentMessageId = data.id || data.message_id || '';
        const normalized = normalizeAiAnswer(data.answer);
        let answer = maskPhones(normalized.answer);
        const sources = extractSources(data);
        const aiUncertain = normalized.uncertain;
        let reason = aiUncertain ? 'ai_fallback' : '';
        let needHuman = !!reason;
        let source = 'ai';
        // 同一个问题 AI 连续给出几乎一样的回答：不再让顾客原地打转，自动升级为人工工单
        const previousAi = (store.db.aiChats || []).find((c) =>
            c && c.business === biz.id && c.sessionId === sessionId && c.source === 'ai');
        if (!needHuman && previousAi && answerFingerprint(previousAi.answer) === answerFingerprint(answer)) {
            reason = 'loop_repeat';
            needHuman = true;
            source = 'handoff';
            answer = '这个问题已经转给值班同学确认，不用重复发；值班同学会在这里回复你。';
        }

        let ticket = null;
        const ticketId = store.mutate((db) => {
            if (conversationId) {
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
            }
            if (needHuman) {
                ticket = upsertTicket(db, {
                    business: biz.id, businessName: biz.name, sessionId, conversationId,
                    question: message, answer, reason, keyword: '', sources, now,
                });
            }
            appendChatTurn(db, {
                id: 'chat_' + now.toString(36) + crypto.randomBytes(2).toString('hex'),
                business: biz.id,
                businessName: biz.name,
                sessionId,
                conversationId,
                message,
                answer,
                source,
                needHuman,
                reason,
                ticketId: ticket ? ticket.id : '',
                ticketNo: ticket ? (ticket.seq || 0) : 0,
                sources,
                latencyMs: ((data.metadata && data.metadata.usage && data.metadata.usage.latency) || 0) * 1000,
                createdAt: now,
            });
            return ticket ? ticket.id : '';
        });
        notifyIfNewTicket(ticketId);
        const ticketNo = ticket ? (ticket.seq || 0) : 0;

        const usage = (data.metadata && data.metadata.usage) || {};
        return {
            ok: true,
            business: biz.id,
            businessName: biz.name,
            sessionId,
            conversationId,
            answer,
            source,
            needHuman,
            reason,
            ticketId,
            ticketNo,
            sources,
            usage: {
                promptTokens: usage.prompt_tokens || 0,
                completionTokens: usage.completion_tokens || 0,
                totalTokens: usage.total_tokens || 0,
                latencyMs: usage.latency ? Math.round(usage.latency * 1000) : 0,
            },
        };
    }

    function listReplies(input) {
        const biz = BUSINESSES.find((b) => b.id === String((input && input.business) || '').trim());
        if (!biz) throw badRequest('未知的 AI 店长');
        const sessionId = String((input && input.sessionId) || '').trim();
        if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) throw badRequest('sessionId 格式不正确');
        if (!store) return { ok: true, replies: [] };
        const tickets = Array.isArray(store.db.aiTickets) ? store.db.aiTickets : [];
        const all = [];
        for (const t of tickets) {
            if (!t || t.business !== biz.id || t.sessionId !== sessionId) continue;
            for (const n of (Array.isArray(t.notes) ? t.notes : [])) {
                if (!n || n.type !== 'reply' || !n.text) continue;
                all.push({ id: n.id || ('r_' + (n.at || 0)), text: String(n.text).slice(0, 1000), at: n.at || 0 });
            }
        }
        all.sort((a, b) => a.at - b.at);
        // 同一句话连续重复只给顾客看一次，避免重复点击留下多条相同回复
        const replies = [];
        for (const r of all) {
            const prev = replies[replies.length - 1];
            if (prev && prev.text === r.text) continue;
            replies.push(r);
        }
        return { ok: true, replies: replies.slice(-100) };
    }

    return { list, meta, chat, listReplies };
}

module.exports = {
    createAiService, BUSINESSES, HANDOFF_KEYWORDS,
    detectHandoffKeyword, matchFaq, normalizeQuestion, extractSources,
};