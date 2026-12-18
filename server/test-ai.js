/**
 * AI 店长接入层测试：用本地 mock Dify 验证转发、会话续接、错误分支与密钥隔离。
 * 运行：node server/test-ai.js
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');

const PORT = 8902;
const MOCK_PORT = 8911;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_FILE = path.join(__dirname, 'data', 'db.json');
const BACKUP = DB_FILE + '.ai-test-backup';

function request(method, urlPath, body) {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : '';
        const headers = { 'Content-Type': 'application/json' };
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
    const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c) => { raw += c; });
        req.on('end', () => {
            const body = JSON.parse(raw || '{}');
            calls.push({ path: req.url, auth: req.headers.authorization, body });
            if (body.query === 'FAIL') {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: 'mock upstream down' }));
                return;
            }
            const cont = body.conversation_id === 'conv-1' && body.parent_message_id === 'msg-1';
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                answer: cont ? 'mock-second' : (body.conversation_id ? 'new-conversation' : 'mock-first'),
                conversation_id: 'conv-1',
                id: 'msg-1',
                metadata: { usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12, latency: 0.5 } },
            }));
        });
    });
    return { server, calls };
}

async function main() {
    if (fs.existsSync(DB_FILE)) fs.copyFileSync(DB_FILE, BACKUP);
    const mock = startMock();
    await new Promise((resolve) => mock.server.listen(MOCK_PORT, '127.0.0.1', resolve));

    const child = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
        env: Object.assign({}, process.env, {
            UU_SKIP_DOTENV: '1',
            PORT: String(PORT),
            DIFY_API_BASE: 'http://127.0.0.1:' + MOCK_PORT + '/v1',
            AI_KEY_YOUXUAN: 'app-test-secret',
            AI_KEY_SHEJIE: '',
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

        console.log('\n通过 ' + passed + ' 项');
    } finally {
        child.kill();
        mock.server.close();
        if (fs.existsSync(BACKUP)) {
            fs.copyFileSync(BACKUP, DB_FILE);
            fs.unlinkSync(BACKUP);
        } else if (fs.existsSync(DB_FILE)) {
            fs.unlinkSync(DB_FILE);
        }
    }
}

main().catch((error) => { console.error(error); process.exit(1); });