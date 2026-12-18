/**
 * UUCAMPUS 模型网关（零依赖 Node）
 *
 * 作用：Dify 只认一个 OpenAI 兼容地址；网关负责在本地 llama-server 与云端大模型之间路由。
 * - AI_ROUTE=auto（默认）：有云端 Key 先走云端，超时/报错/401 自动回落本地，并短时熔断坏 Key；
 * - AI_ROUTE=local：先走本地，本地挂了且有云端 Key 再兜底云端；
 * - 无云端 Key 时就是本地直通，行为与之前一致。
 * 支持流式（SSE）与非流式 /v1/chat/completions，Dify 的阻塞/流式输出都能用。
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

function loadEnvFile(file) {
    if (!fs.existsSync(file)) return;
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split(/\r?\n/)) {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
        if (!m || line.trim().startsWith('#')) continue;
        if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
}

loadEnvFile(path.join(__dirname, '..', 'server', '.env'));
loadEnvFile(path.join(__dirname, '..', 'server', 'gateway.env'));

function trimBase(value) {
    return String(value || '').replace(/\/+$/, '');
}

const cfg = (() => {
    const route = String(process.env.AI_ROUTE || 'auto').toLowerCase();
    let cloudKey = String(process.env.CLOUD_API_KEY || '').trim();
    let cloudBase = trimBase(process.env.CLOUD_BASE_URL);
    let cloudModel = String(process.env.CLOUD_MODEL || '').trim();

    if (!cloudKey && route !== 'local') {
        const deepseek = String(process.env.DEEPSEEK_API_KEY || '').trim();
        const dashscope = String(process.env.DASHSCOPE_API_KEY || '').trim();
        const openai = String(process.env.OPENAI_API_KEY || '').trim();
        if (dashscope) {
            cloudKey = dashscope;
            cloudBase = cloudBase || 'https://dashscope.aliyuncs.com/compatible-mode/v1';
            cloudModel = cloudModel || 'qwen-plus';
        } else if (deepseek) {
            cloudKey = deepseek;
            cloudBase = cloudBase || 'https://api.deepseek.com/v1';
            cloudModel = cloudModel || 'deepseek-chat';
        } else if (openai) {
            cloudKey = openai;
            cloudBase = cloudBase || 'https://api.openai.com/v1';
            cloudModel = cloudModel || 'gpt-4o-mini';
        }
    }
    if (cloudKey && !cloudBase) cloudBase = 'https://api.deepseek.com/v1';
    if (cloudKey && !cloudModel) cloudModel = 'deepseek-chat';

    return {
        port: Number(process.env.GATEWAY_PORT) || 9100,
        host: process.env.GATEWAY_HOST || '0.0.0.0',
        route: route === 'local' ? 'local' : 'auto',
        gatewayKey: String(process.env.GATEWAY_API_KEY || '').trim(),
        localBase: trimBase(process.env.LOCAL_BASE_URL || 'http://127.0.0.1:61438/v1'),
        localKey: String(process.env.LOCAL_API_KEY || '').trim(),
        localModel: String(process.env.LOCAL_MODEL || 'Huihui-Qwen3.5-9B-abliterated.Q4_K_M').trim(),
        localTimeoutMs: Math.max(3000, Number(process.env.LOCAL_TIMEOUT_MS) || 60000),
        cloudBase,
        cloudKey,
        cloudModel,
        cloudTimeoutMs: Math.max(3000, Number(process.env.CLOUD_TIMEOUT_MS) || 25000),
    };
})();

let cloudBlockedUntil = 0;
let lastCloudError = '';
let requestSeq = 0;

function log(entry) {
    console.log(JSON.stringify(Object.assign({ ts: new Date().toISOString(), svc: 'model-gateway' }, entry)));
}

function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', (chunk) => {
            size += chunk.length;
            if (size > limit) { reject(new Error('body_too_large')); req.destroy(); return; }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

function sendJson(res, status, payload, extraHeaders) {
    if (res.headersSent) return;
    const body = Buffer.from(JSON.stringify(payload));
    res.writeHead(status, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
    }, extraHeaders || {}));
    res.end(body);
}

/**
 * 转发一次 chat/completions。成功（2xx）即把响应头与 body 原样写回；
 * 失败（网络/超时/非 2xx）抛出 { status, snippet }，由调用方决定是否换下一个 provider。
 */
function proxyChat(provider, bodyObj, incomingReq, res) {
    return new Promise((resolve, reject) => {
        const base = provider === 'cloud' ? cfg.cloudBase : cfg.localBase;
        const key = provider === 'cloud' ? cfg.cloudKey : cfg.localKey;
        const model = provider === 'cloud' ? cfg.cloudModel : cfg.localModel;
        const timeoutMs = provider === 'cloud' ? cfg.cloudTimeoutMs : cfg.localTimeoutMs;
        let target;
        try { target = new URL(base + '/chat/completions'); }
        catch (error) { reject({ status: 0, snippet: 'invalid_base_url' }); return; }

        const payload = Object.assign({}, bodyObj, { model });
        const data = Buffer.from(JSON.stringify(payload));
        const lib = target.protocol === 'https:' ? https : http;
        const headers = {
            'Content-Type': 'application/json',
            'Content-Length': data.length,
            'Accept': incomingReq.headers.accept || 'application/json',
        };
        if (key) headers.Authorization = 'Bearer ' + key;
        if (provider === 'cloud' && process.env.CLOUD_EXTRA_HEADERS) {
            try {
                Object.assign(headers, JSON.parse(process.env.CLOUD_EXTRA_HEADERS));
            } catch (error) { /* 忽略坏 JSON */ }
        }

        let finished = false;
        const upReq = lib.request({
            hostname: target.hostname,
            port: target.port || (target.protocol === 'https:' ? 443 : 80),
            path: target.pathname + target.search,
            method: 'POST',
            headers,
        }, (upRes) => {
            const ok = upRes.statusCode >= 200 && upRes.statusCode < 300;
            if (!ok) {
                let snippet = '';
                upRes.setEncoding('utf8');
                upRes.on('data', (chunk) => { if (snippet.length < 500) snippet += chunk; });
                upRes.on('end', () => {
                    if (finished) return;
                    finished = true;
                    res.removeListener('close', onClose);
                    reject({ status: upRes.statusCode, snippet: snippet.slice(0, 500) });
                });
                upRes.on('error', () => { if (!finished) { finished = true; reject({ status: 0, snippet: 'upstream_stream_error' }); } });
                return;
            }
            if (finished) { upRes.resume(); return; }
            finished = true;
            res.removeListener('close', onClose);
            const outHeaders = { 'X-UU-Route': provider };
            if (upRes.headers['content-type']) outHeaders['Content-Type'] = upRes.headers['content-type'];
            if (upRes.headers['cache-control']) outHeaders['Cache-Control'] = upRes.headers['cache-control'];
            res.writeHead(upRes.statusCode, outHeaders);
            upRes.pipe(res);
            upRes.on('end', () => resolve({ status: upRes.statusCode }));
            upRes.on('error', () => resolve({ status: upRes.statusCode, truncated: true }));
        });

        function onClose() {
            if (!res.writableEnded) upReq.destroy(new Error('client_closed'));
        }
        res.once('close', onClose);

        upReq.setTimeout(timeoutMs, () => upReq.destroy(new Error('timeout_after_' + timeoutMs + 'ms')));
        upReq.on('error', (error) => {
            if (finished) return;
            finished = true;
            res.removeListener('close', onClose);
            reject({ status: 0, snippet: String(error && error.message || 'network_error') });
        });
        upReq.end(data);
    });
}

function providerConfigured(provider) {
    return provider === 'local' ? !!cfg.localBase : !!cfg.cloudKey;
}

async function handleChat(req, res, rawBody) {
    const id = ++requestSeq;
    const started = Date.now();
    let body;
    try {
        body = JSON.parse(rawBody || '{}');
    } catch (error) {
        sendJson(res, 400, { error: { message: 'invalid json body', type: 'invalid_request_error' } });
        return;
    }
    if (!body || typeof body !== 'object') {
        sendJson(res, 400, { error: { message: 'invalid body', type: 'invalid_request_error' } });
        return;
    }

    const cloudReady = providerConfigured('cloud') && Date.now() >= cloudBlockedUntil;
    const order = cfg.route === 'local'
        ? (['local', 'cloud'].filter(providerConfigured))
        : (cloudReady ? ['cloud', 'local'].filter(providerConfigured) : ['local']);

    const failures = [];
    for (let i = 0; i < order.length; i++) {
        const provider = order[i];
        // 被熔断的云端即使作为后手也跳过
        if (provider === 'cloud' && Date.now() < cloudBlockedUntil) continue;
        try {
            await proxyChat(provider, body, req, res);
            log({
                id, path: '/v1/chat/completions', route: cfg.route, provider,
                requestedModel: body.model || '', model: provider === 'cloud' ? cfg.cloudModel : cfg.localModel,
                stream: !!body.stream, status: res.statusCode, ms: Date.now() - started,
                fallback: failures.length > 0, failures,
            });
            return;
        } catch (error) {
            const status = error && error.status || 0;
            const snippet = String(error && error.snippet || '').slice(0, 300);
            failures.push({ provider, status, snippet });
            if (provider === 'cloud') {
                lastCloudError = 'status=' + status + ' ' + snippet;
                // 401/403 是坏 Key，熔断 5 分钟；超时/5xx 熔断 30 秒
                cloudBlockedUntil = Date.now() + ((status === 401 || status === 403) ? 5 * 60 * 1000 : 30 * 1000);
            }
            log({ id, level: 'warn', path: '/v1/chat/completions', provider, status, ms: Date.now() - started, snippet });
        }
    }

    if (!res.headersSent && !res.writableEnded) {
        sendJson(res, 502, {
            error: {
                message: '全部模型通道都不可用（本地与云端均失败）',
                type: 'gateway_error',
                failures: failures.map((f) => ({ provider: f.provider, status: f.status })),
            },
        });
    }
}

function authOk(req) {
    if (!cfg.gatewayKey) return true;
    const header = String(req.headers.authorization || '');
    return header === 'Bearer ' + cfg.gatewayKey;
}

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/health')) {
        sendJson(res, 200, {
            ok: true,
            route: cfg.route,
            local: { base: cfg.localBase, model: cfg.localModel, configured: !!cfg.localBase },
            cloud: {
                configured: !!cfg.cloudKey,
                base: cfg.cloudBase,
                model: cfg.cloudModel,
                blockedUntil: cloudBlockedUntil > Date.now() ? new Date(cloudBlockedUntil).toISOString() : null,
                lastError: lastCloudError || null,
            },
        });
        return;
    }
    if (!authOk(req)) {
        sendJson(res, 401, { error: { message: 'unauthorized gateway key', type: 'authentication_error' } });
        return;
    }
    if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/models')) {
        const now = Math.floor(Date.now() / 1000);
        sendJson(res, 200, {
            object: 'list',
            data: [
                { id: cfg.localModel, object: 'model', created: now, owned_by: 'uucampus-local' },
                { id: 'uucampus-auto', object: 'model', created: now, owned_by: 'uucampus-gateway' },
            ],
        });
        return;
    }
    if (req.method === 'POST' && (url.pathname === '/v1/chat/completions' || url.pathname === '/chat/completions')) {
        readBody(req, 2 * 1024 * 1024).then((raw) => handleChat(req, res, raw)).catch((error) => {
            sendJson(res, 400, { error: { message: String(error && error.message || 'bad request'), type: 'invalid_request_error' } });
        });
        return;
    }
    sendJson(res, 404, { error: { message: 'not found', type: 'invalid_request_error' } });
});

server.requestTimeout = 0;
server.headersTimeout = 30000;
server.listen(cfg.port, cfg.host, () => {
    log({
        event: 'listen', host: cfg.host, port: cfg.port, route: cfg.route,
        localModel: cfg.localModel, localBase: cfg.localBase,
        cloudConfigured: !!cfg.cloudKey, cloudBase: cfg.cloudKey ? cfg.cloudBase : null,
        cloudModel: cfg.cloudKey ? cfg.cloudModel : null,
    });
});