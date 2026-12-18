/**
 * AI 店长接入层测试：用本地 mock Dify 验证转发、会话续接、错误分支与密钥隔离。
 * 运行：node server/test-ai.js
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');
const { spawn } = require('child_process');

const PORT = 8902;
const MOCK_PORT = 8911;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_FILE = path.join(os.tmpdir(), 'uu-test-ai-' + process.pid + '.db');

function request(method, urlPath, body, token) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : '';
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['X-UU-Token'] = token;
        if (data) headers['Content-Length'] = Buffer.byteLength(data);
        const req = http.request(BASE + urlPath, { method, headers }, (res) => {
            let raw = '';
            res.on('data', (c) => { raw += c; });
            res.on('end', () => {
                try { resolve({ status: res.statusCode, data: JSON.parse(raw), raw }); }
                catch (error) { reject(new Error('响应解析失败: ' + raw)); }
            });
        });
        req.on('error', reject);
        if (data) req.write(data);
        req.end();
    });
}

async function waitReady() {
    for (let i = 0; i < 40; i++) {
        try {
            const r = await request('GET', '/api/meta');
            if (r.status === 200) return;
        } catch (error) { /* not ready */ }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('服务启动超时');
}

function startMock() {
    const calls = [];
    const webhooks = [];
    const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            const body = JSON.parse(raw || '{}');
            if (req.url === '/webhook') {
                webhooks.push(body);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ errcode: 0 }));
                return;
            }
            calls.push({ path: req.url, auth: req.headers.authorization, body });
            if (body.query === 'FAIL') {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: 'mock upstream down' }));
                return;
            }
            const cont = body.conversation_id === 'conv-1' && body.parent_message_id === 'msg-1';
            const answer = body.query === 'FALLBACK'
                ? '这个我确认一下，马上让值班同学回你'
                : (body.query === 'APPFALLBACK'
                    ? '查成绩去教务系统，具体入口以教务处通知为准。 这个我确认一下，马上让值班同学回你。'
                    : (body.query === 'LOOP'
                        ? '好的，我这边看到你的需求了，请继续补充一下具体信息，我再帮你安排。'
                        : (String(body.query).indexOf('手机号') !== -1
                            ? '收到，收货手机号 15194468376，我这边记下了，稍后安排配送。'
                            : (cont ? 'mock-second' : (body.conversation_id ? 'new-conversation' : 'mock-first')))));
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                answer: answer,
                conversation_id: 'conv-1',
                id: 'msg-1',
                metadata: { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, latency: 0.5 } },
            }));
        });
    });
    return { server, calls, webhooks };
}

async function main() {
    const mock = startMock();
    await new Promise((resolve) => mock.server.listen(MOCK_PORT, '127.0.0.1', resolve));

    const child = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
        env: Object.assign({}, process.env, {
            UU_SKIP_DOTENV: '1',
            PORT: String(PORT),
            DEMO_AUTH: '0',
            SESSION_SECRET: 'test-secret-ai',
            UU_DB_FILE: DB_FILE,
            DIFY_API_BASE: 'http://127.0.0.1:' + MOCK_PORT + '/v1',
            TICKET_WEBHOOK_URL: 'http://127.0.0.1:' + MOCK_PORT + '/webhook',
            AI_KEY_YOUXUAN: 'app-test-secret',
            AI_KEY_SHEJIE: '',
            DUTY_ACCOUNT_1: '09757',
            DUTY_PASSWORD_1: 'test-pass-09757',
            DUTY_ACCOUNT_2: '15194468376',
            DUTY_PASSWORD_2: 'test-pass-8376',
        }),
        stdio: 'ignore',
    });

    let passed = 0;
    const check = (name, fn) => {
        try { fn(); passed++; console.log('  [通过] ' + name); }
        catch (error) { console.error('  [失败] ' + name + ': ' + error.message); throw error; }
    };

    try {
        await waitReady();
        console.log('\nAI 店长接入层');

        const meta = await request('GET', '/api/ai/meta');
        check('AI 元数据公开可访问', () => assert.equal(meta.status, 200));
        check('共登记 10 个 AI 店长', () => assert.equal(meta.data.businesses.length, 10));
        check('只把已配置 Key 的店长标为 enabled', () => assert.equal(meta.data.count, 1));
        check('元数据不返回任何 Key', () => assert.equal(meta.raw.indexOf('app-test-secret'), -1));

        const first = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '你好' });
        check('首次对话 200', () => assert.equal(first.status, 200));
        check('首次回答正确', () => assert.equal(first.data.answer, 'mock-first'));
        check('返回 sessionId 供多轮使用', () => assert.ok(first.data.sessionId && first.data.sessionId.length >= 8));
        check('转发到 Dify 并带上应用 Key', () => {
            assert.equal(mock.calls[0].path, '/v1/chat-messages');
            assert.equal(mock.calls[0].auth, 'Bearer app-test-secret');
            assert.equal(mock.calls[0].body.response_mode, 'blocking');
        });

        const second = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '继续', sessionId: first.data.sessionId });
        check('第二轮继续同一会话', () => assert.equal(second.data.answer, 'mock-second'));
        check('第二轮带上 conversation_id 和 parent_message_id', () => {
            const b = mock.calls[1].body;
            assert.equal(b.conversation_id, 'conv-1');
            assert.equal(b.parent_message_id, 'msg-1');
        });

        const phoneRes = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '手机号 15194468376', sessionId: 'phone-test-1' });
        check('AI 回复不重复播报完整手机号', () => {
            assert.equal(phoneRes.status, 200);
            assert.ok(phoneRes.data.answer.includes('151****8376'));
            assert.ok(!phoneRes.data.answer.includes('15194468376'));
        });

        const badBiz = await request('POST', '/api/ai/chat', { business: 'nope', message: '你好' });
        check('未知店长返回 400', () => assert.equal(badBiz.status, 400));

        const empty = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '   ' });
        check('空消息返回 400', () => assert.equal(empty.status, 400));

        const disabled = await request('POST', '/api/ai/chat', { business: 'shejie', message: '你好' });
        check('未配置 Key 的店长返回 503', () => assert.equal(disabled.status, 503));

        const failed = await request('POST', '/api/ai/chat', { business: 'youxuan', message: 'FAIL' });
        check('上游故障返回 502 且不泄露内部信息', () => {
            assert.equal(failed.status, 502);
            assert.equal(failed.data.code, 'AI_UPSTREAM_ERROR');
            assert.equal(failed.raw.indexOf('mock upstream down'), -1);
            assert.equal(failed.raw.indexOf('app-test-secret'), -1);
        });

        console.log('\n值班账号与演示鉴权关闭');
        const demoMe = await request('GET', '/api/auth/me', null, 'token-admin');
        check('DEMO_AUTH=0 时固定 token 失效', () => assert.equal(demoMe.status, 401));
        const badLogin = await request('POST', '/api/auth/login', { account: '09757', password: 'wrong' });
        check('密码错误被拒', () => assert.equal(badLogin.status, 401));
        const dutyLogin = await request('POST', '/api/auth/login', { account: '09757', password: 'test-pass-09757' });
        check('值班账号 09757 可登录', () => assert.equal(dutyLogin.status, 200));
        check('09757 是 duty 角色', () => assert.equal(dutyLogin.data.user.role, 'duty'));
        const dutyToken = dutyLogin.data.token;
        const ownerLogin = await request('POST', '/api/auth/login', { account: '15194468376', password: 'test-pass-8376' });
        check('手机号账号可登录且为 admin', () => {
            assert.equal(ownerLogin.status, 200);
            assert.equal(ownerLogin.data.user.role, 'admin');
        });
        const dutyOverview = await request('GET', '/api/admin/overview', null, dutyToken);
        check('duty 不能访问订单运营看板', () => assert.equal(dutyOverview.status, 403));

        console.log('\n常见问题预设与转人工');
        const callsBeforeFaq = mock.calls.length;
        const faqRes = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '配送范围多大？', sessionId: 'faqtest-1' });
        check('FAQ 命中预设答案', () => {
            assert.equal(faqRes.status, 200);
            assert.equal(faqRes.data.source, 'faq');
            assert.ok(faqRes.data.answer.includes('宿舍区'));
            assert.equal(faqRes.data.needHuman, false);
            assert.equal(faqRes.data.sources[0].type, 'faq');
        });
        check('FAQ 命中不调用 Dify', () => assert.equal(mock.calls.length, callsBeforeFaq));

        const kwRes = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '我要退款', sessionId: 'handoff-test-1' });
        check('退款关键词强制转人工并建工单', () => {
            assert.equal(kwRes.status, 200);
            assert.equal(kwRes.data.needHuman, true);
            assert.equal(kwRes.data.reason, 'keyword:退款');
            assert.ok(kwRes.data.ticketId);
            assert.ok(Number(kwRes.data.ticketNo) > 0);
            assert.ok(kwRes.data.answer.includes('工单 #' + kwRes.data.ticketNo));
        });
        const leaveRes = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '我要走了，我挂机了', sessionId: 'handoff-leave-1' });
        check('用户说要走了/挂机立即转人工，不再追问', () => {
            assert.equal(leaveRes.status, 200);
            assert.equal(leaveRes.data.needHuman, true);
            assert.equal(leaveRes.data.reason, 'keyword:挂机');
            assert.ok(leaveRes.data.ticketId);
        });
        const callsBeforeLoop = mock.calls.length;
        const loop1 = await request('POST', '/api/ai/chat', { business: 'youxuan', message: 'LOOP', sessionId: 'loop-test-1' });
        const loop2 = await request('POST', '/api/ai/chat', { business: 'youxuan', message: 'LOOP', sessionId: 'loop-test-1' });
        check('AI 连续重复同一回答自动升级人工', () => {
            assert.equal(loop1.data.needHuman, false);
            assert.equal(loop2.data.needHuman, true);
            assert.equal(loop2.data.reason, 'loop_repeat');
            assert.ok(loop2.data.ticketId);
            assert.ok(mock.calls.length === callsBeforeLoop + 2);
        });
        const ticketId = kwRes.data.ticketId;
        await new Promise((resolve) => setTimeout(resolve, 200));
        check('新工单会推送到值班 webhook', () => {
            assert.ok(mock.webhooks.some((w) => w.text && w.text.includes(ticketId) && w.text.includes('UU优选')));
        });
        const systemRes = await request('GET', '/api/ai/admin/system', null, dutyToken);
        check('系统状态接口返回存储与网关探测', () => {
            assert.equal(systemRes.status, 200);
            assert.equal(systemRes.data.service.storeEngine, 'sqlite');
            assert.equal(typeof systemRes.data.gateway.ok, 'boolean');
        });
        const fallbackRes = await request('POST', '/api/ai/chat', { business: 'youxuan', message: 'FALLBACK', sessionId: 'handoff-test-2' });
        check('AI 不确定回答自动转人工', () => {
            assert.equal(fallbackRes.data.needHuman, true);
            assert.equal(fallbackRes.data.reason, 'ai_fallback');
            assert.ok(fallbackRes.data.ticketId);
        });
        const appendedRes = await request('POST', '/api/ai/chat', { business: 'youxuan', message: 'APPFALLBACK', sessionId: 'handoff-test-3' });
        check('正常回答末尾附带确认话术不透支转人工并清掉尾巴', () => {
            assert.equal(appendedRes.data.needHuman, false);
            assert.equal(appendedRes.data.reason, '');
            assert.ok(!appendedRes.data.ticketId);
            assert.ok(appendedRes.data.answer.includes('教务系统'));
            assert.ok(!appendedRes.data.answer.includes('这个我确认一下'));
        });
        const again = await request('POST', '/api/ai/chat', { business: 'youxuan', message: '还是不退款就投诉', sessionId: 'handoff-test-1' });
        check('同一会话重复触发复用未结工单', () => assert.equal(again.data.ticketId, ticketId));

        const tickets = await request('GET', '/api/ai/admin/tickets?status=open', null, dutyToken);
        check('值班账号可查看工单列表', () => {
            assert.equal(tickets.status, 200);
            const item = tickets.data.tickets.find((t) => t.id === ticketId);
            assert.ok(item);
            assert.ok(tickets.data.counts.pending >= 2);
            assert.ok(item.seq > 0);
            assert.equal(item.unread, true);
            assert.ok(tickets.data.unreadCount >= 2);
        });
        const unreadBefore = tickets.data.unreadCount;
        const detail = await request('GET', '/api/ai/admin/tickets/' + ticketId, null, dutyToken);
        check('工单详情带会话记录', () => {
            assert.equal(detail.status, 200);
            assert.ok(detail.data.transcript.length >= 2);
            assert.equal(detail.data.unreadCount, unreadBefore - 1);
        });
        const ticketsAfterRead = await request('GET', '/api/ai/admin/tickets?status=open', null, dutyToken);
        check('点开工单后未读自动清零', () => {
            const item = ticketsAfterRead.data.tickets.find((t) => t.id === ticketId);
            assert.equal(item.unread, false);
            assert.equal(ticketsAfterRead.data.unreadCount, unreadBefore - 1);
        });
        const claim = await request('POST', '/api/ai/admin/tickets/' + ticketId, { action: 'claim' }, dutyToken);
        check('值班账号认领工单', () => {
            assert.equal(claim.status, 200);
            assert.equal(claim.data.ticket.status, 'processing');
            assert.equal(claim.data.ticket.assigneeAccount, '09757');
        });
        const reply = await request('POST', '/api/ai/admin/tickets/' + ticketId, { action: 'reply', text: '已微信联系用户处理退款' }, dutyToken);
        check('工单记录回复内容', () => {
            assert.equal(reply.status, 200);
            assert.equal(reply.data.ticket.notes.length, 1);
            assert.equal(reply.data.ticket.notes[0].text, '已微信联系用户处理退款');
        });
        const liveReplies = await request('GET', '/api/ai/replies?business=youxuan&sessionId=handoff-test-1');
        check('人工回复同步给顾客会话接口', () => {
            assert.equal(liveReplies.status, 200);
            const item = liveReplies.data.replies.find((r) => r.text === '已微信联系用户处理退款');
            assert.ok(item);
            assert.equal(item.byName, undefined);
        });
        const resolved = await request('POST', '/api/ai/admin/tickets/' + ticketId, { action: 'resolve' }, dutyToken);
        check('工单可标记已解决', () => assert.equal(resolved.data.ticket.status, 'resolved'));
        const stats = await request('GET', '/api/ai/admin/stats', null, dutyToken);
        check('AI 看板统计到提问与转人工', () => {
            assert.equal(stats.status, 200);
            assert.ok(stats.data.totals.questions >= 5);
            assert.ok(stats.data.totals.handoffCount >= 2);
            assert.ok(stats.data.totals.resolvedTickets >= 1);
        });

        console.log('\n常见问题库管理');
        const faqList = await request('GET', '/api/ai/admin/faqs', null, dutyToken);
        check('值班账号可看常见问题库', () => {
            assert.equal(faqList.status, 200);
            assert.ok(faqList.data.faqs.length >= 90);
        });
        const faqCreate = await request('POST', '/api/ai/admin/faqs', {
            business: 'youxuan', question: '能送女生宿舍楼下吗？', answer: '可以送到下单时选择的宿舍区点位。',
        }, dutyToken);
        check('新增常见问题成功', () => assert.equal(faqCreate.status, 200));
        const faqDup = await request('POST', '/api/ai/admin/faqs', {
            business: 'youxuan', question: '能送女生宿舍楼下吗', answer: '重复',
        }, dutyToken);
        check('同业务重复问题被拒', () => assert.equal(faqDup.status, 409));
        const faqDel = await request('POST', '/api/ai/admin/faqs/delete', { id: faqCreate.data.faq.id }, dutyToken);
        check('删除常见问题成功', () => assert.equal(faqDel.status, 200));

        console.log('\n通过 ' + passed + ' 项');
    } finally {
        child.kill();
        mock.server.close();
        for (const suffix of ['', '-wal', '-shm']) {
            try { if (fs.existsSync(DB_FILE + suffix)) fs.unlinkSync(DB_FILE + suffix); } catch (error) { /* 忽略清理失败 */ }
        }
    }
}

main().catch((error) => { console.error(error); process.exit(1); });