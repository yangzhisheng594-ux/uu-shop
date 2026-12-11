/**
 * 请求处理基础设施：错误类型、限流、请求体解析、响应与访问日志
 */
const MAX_BODY = 512 * 1024;
const BODY_TIMEOUT = 10 * 1000;

class HttpError extends Error {
    constructor(status, message, code) {
        super(message);
        this.status = status;
        this.code = code || 'ERROR';
    }
}

function badRequest(message) {
    return new HttpError(400, message, 'BAD_REQUEST');
}
function unauthorized(message) {
    return new HttpError(401, message || '未登录', 'UNAUTHORIZED');
}
function forbidden(message) {
    return new HttpError(403, message || '无权操作', 'FORBIDDEN');
}
function notFound(message) {
    return new HttpError(404, message || '资源不存在', 'NOT_FOUND');
}
function conflict(message) {
    return new HttpError(409, message, 'CONFLICT');
}

/** 固定窗口限流：按 key 计数，超过阈值拒绝 */
function createLimiter() {
    const buckets = new Map();

    function hit(key, limit, windowMs) {
        const now = Date.now();
        let bucket = buckets.get(key);
        if (!bucket || now >= bucket.resetAt) {
            bucket = { count: 0, resetAt: now + windowMs };
            buckets.set(key, bucket);
        }
        bucket.count += 1;
        if (buckets.size > 5000) {
            for (const [k, v] of buckets) {
                if (now >= v.resetAt) buckets.delete(k);
            }
        }
        return bucket.count <= limit;
    }

    return { hit };
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let done = false;

        const timer = setTimeout(() => {
            if (done) return;
            done = true;
            reject(new HttpError(408, '请求超时', 'TIMEOUT'));
            req.destroy();
        }, BODY_TIMEOUT);

        function finish(error, value) {
            if (done) return;
            done = true;
            clearTimeout(timer);
            if (error) reject(error); else resolve(value);
        }

        req.on('data', (chunk) => {
            if (done) return;
            size += chunk.length;
            if (size > MAX_BODY) {
                finish(new HttpError(413, '请求体过大', 'PAYLOAD_TOO_LARGE'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if (!raw) return finish(null, {});
            try {
                const parsed = JSON.parse(raw);
                // null / 数组 / 标量都不是合法请求体，避免后续 body.xxx 触发 500
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    return finish(new HttpError(400, '请求体必须是 JSON 对象', 'INVALID_BODY'));
                }
                finish(null, parsed);
            } catch (error) {
                finish(new HttpError(400, 'JSON 格式错误', 'INVALID_JSON'));
            }
        });
        req.on('aborted', () => finish(new HttpError(400, '请求中断', 'ABORTED')));
        req.on('error', () => finish(new HttpError(400, '请求异常', 'REQUEST_ERROR')));
    });
}

const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'no-referrer',
};

/** 跨源白名单：同源部署不需要 CORS；仅显式配置的 Origin 才放行，杜绝任意站点带 token 调管理接口 */
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
function corsHeaders(req) {
    const origin = req && req.headers && req.headers.origin;
    if (!origin || CORS_ORIGINS.indexOf(origin) < 0) return {};
    return {
        'Access-Control-Allow-Origin': origin,
        Vary: 'Origin',
        'Access-Control-Allow-Credentials': 'true',
    };
}
const CORS_PREFLIGHT = {
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-UU-Token, Idempotency-Key, X-Request-Id',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Request-Id',
};

function send(res, status, data, extraHeaders) {
    const body = JSON.stringify(data);
    res.writeHead(status, Object.assign({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
    }, SECURITY_HEADERS, CORS_PREFLIGHT, extraHeaders || {}));
    res.end(body);
}

/** 一行一条的结构化访问日志，便于直接接采集 */
function accessLog(entry) {
    console.log(JSON.stringify(entry));
}

module.exports = {
    HttpError,
    badRequest,
    unauthorized,
    forbidden,
    notFound,
    conflict,
    createLimiter,
    readBody,
    send,
    accessLog,
    corsHeaders,
    SECURITY_HEADERS,
    MAX_BODY,
};
