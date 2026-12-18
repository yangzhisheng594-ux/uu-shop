/**
 * 鉴权：opaque 会话令牌 + 哈希存储 + 过期控制
 * - 令牌只在签发时返回一次，库里只存 sha256，泄库也无法直接冒用；
 * - 会话有效期默认 7 天，滑动续期上限 30 天；
 * - 微信登录走 code2session，未配置 WX_APPID / WX_SECRET 时明确返回未启用，不静默降级。
 */
const crypto = require('crypto');

const SESSION_TTL = 7 * 24 * 3600 * 1000;
const SESSION_MAX_TTL = 30 * 24 * 3600 * 1000;

/**
 * 无状态签名令牌：payload.signature
 * 多实例/无服务器环境必须用这个，否则 A 实例签发的会话 B 实例不认。
 * 会话表仅用于「主动登出」的撤销名单。
 */
// 生产环境禁止使用公开默认值：未配置密钥时每次启动随机生成，旧签名令牌全部失效，
// 攻击者无法用仓库里的默认字符串伪造 admin 令牌。
const IS_PROD = process.env.NODE_ENV === 'production';
const SECRET = process.env.SESSION_SECRET
    || (IS_PROD ? require('crypto').randomBytes(32).toString('hex') : 'uu-dev-secret-change-me');

function sha256(text) {
    return crypto.createHash('sha256').update(String(text)).digest('hex');
}

/** 值班/管理员账号密码：scrypt 加盐哈希，库内不存明文 */
function hashPassword(password, salt) {
    const useSalt = salt || crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(String(password), useSalt, 32).toString('hex');
    return `scrypt$${useSalt}$${hash}`;
}

function verifyPassword(password, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    try {
        const expected = Buffer.from(parts[2], 'hex');
        const actual = crypto.scryptSync(String(password || ''), parts[1], expected.length);
        return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch (error) {
        return false;
    }
}

function hmac(text) {
    return crypto.createHmac('sha256', SECRET).update(String(text)).digest('base64url');
}

function signToken(user, ttl) {
    const subject = typeof user === 'string' ? { id: user } : (user || {});
    const payload = Buffer.from(JSON.stringify({
        u: subject.id,
        r: subject.role || '',
        n: subject.name || '',
        e: Date.now() + (ttl || SESSION_TTL),
    })).toString('base64url');
    return payload + '.' + hmac(payload);
}

function verifyToken(token) {
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const payload = token.slice(0, dot);
    const signature = token.slice(dot + 1);
    const expected = hmac(payload);
    if (signature.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        if (!data || !data.u || !data.e || data.e <= Date.now()) return null;
        return data;
    } catch (error) {
        return null;
    }
}

function createAuth(store) {
    /**
     * 演示账号常量表：不依赖存储文件，也不依赖调用方是否传参。
     * 目的：任何部署形态下，内置 token 都能被解析出来（DEMO_AUTH=0 时整体关闭）。
     */
    const DEMO_USERS = [
        { id: 'u_admin', name: '平台管理员', role: 'admin', phone: '13800000000', token: 'token-admin' },
        { id: 'u_ops', name: '运营小周', role: 'operator', phone: '13800000001', token: 'token-ops' },
        { id: 'u_buyer', name: '代购员小陈', role: 'buyer', phone: '13800000002', token: 'token-buyer' },
        { id: 'u_runner', name: '跑腿员小李', role: 'runner', phone: '13800000003', token: 'token-runner' },
        { id: 'u_customer', name: '测试顾客', role: 'customer', phone: '13900000000', token: 'token-customer' },
    ];
    // 生产环境强制关闭演示登录，即使环境变量误设为 1 也不生效
    const DEMO_AUTH = process.env.NODE_ENV !== 'production' && process.env.DEMO_AUTH !== '0';

    function prune(db) {
        const now = Date.now();
        db.sessions = db.sessions.filter((s) => s.expiresAt > now);
    }

    function issue(userOrId) {
        const subject = typeof userOrId === 'string' ? { id: userOrId } : (userOrId || {});
        const userId = subject.id;
        const token = signToken(subject);
        const now = Date.now();
        store.mutate((db) => {
            prune(db);
            // 会话表只用于登出撤销，不做鉴权依据
            db.sessions.push({
                hash: sha256(token),
                userId,
                createdAt: now,
                expiresAt: now + SESSION_TTL,
            });
            if (db.sessions.length > 5000) {
                db.sessions = db.sessions.slice(-2000);
            }
        });
        return token;
    }

    function resolve(token) {
        if (!token) return null;

        // 0. 演示固定令牌：常量表直接命中，不依赖存储与调用方
        if (DEMO_AUTH) {
            const demo = DEMO_USERS.find((u) => u.token === token);
            if (demo) return demo;
        }

        // 1. 无状态签名令牌：不依赖本机存储，多实例通用
        const signed = verifyToken(token);
        if (signed) {
            const revoked = store.db.sessions.find((s) => s.hash === sha256(token) && s.revoked);
            if (revoked) return null;
            let user = store.db.users.find((u) => u.id === signed.u);
            if (!user && signed.r) {
                // 存储重建/多实例时按签名内容还原最小用户，避免掉登录
                user = { id: signed.u, name: signed.n || '用户', role: signed.r, phone: '' };
            }
            if (!user || user.disabled) return null;
            return user;
        }

        // 2. 兼容：旧会话表里的哈希令牌
        const hash = sha256(token);
        const session = store.db.sessions.find((s) => s.hash === hash && !s.revoked);
        if (!session || session.expiresAt <= Date.now()) return null;
        const user = store.db.users.find((u) => u.id === session.userId);
        if (!user || user.disabled) return null;
        return user;
    }

    function revoke(token) {
        const hash = sha256(token);
        store.mutate((db) => {
            const session = db.sessions.find((s) => s.hash === hash);
            if (session) session.revoked = true;
        });
    }

    /** 滑动续期：签名令牌无法续期，由客户端在过期前重新登录；此处仅维护撤销记录清理 */
    function touch() {
        // no-op：无状态令牌的续期交给客户端重新登录
    }

    function wechatConfigured() {
        return !!(process.env.WX_APPID && process.env.WX_SECRET);
    }

    async function code2session(code) {
        const appid = process.env.WX_APPID;
        const secret = process.env.WX_SECRET;
        const url = 'https://api.weixin.qq.com/sns/jscode2session?appid=' + encodeURIComponent(appid)
            + '&secret=' + encodeURIComponent(secret)
            + '&js_code=' + encodeURIComponent(code)
            + '&grant_type=authorization_code';
        const res = await fetch(url, { method: 'GET' });
        const data = await res.json();
        if (data.errcode) {
            const error = new Error('微信登录失败：' + (data.errmsg || data.errcode));
            error.status = 401;
            throw error;
        }
        return data;
    }

    /** 用 openid 找到或创建顾客账号 */
    function upsertWechatUser(profile) {
        const openid = profile.openid;
        return store.mutate((db) => {
            let user = db.users.find((u) => u.openid === openid);
            if (!user) {
                user = {
                    id: 'u_wx_' + sha256(openid).slice(0, 10),
                    name: '顾客' + sha256(openid).slice(0, 4),
                    role: 'customer',
                    openid,
                    phone: '',
                    createdAt: Date.now(),
                };
                db.users.push(user);
            }
            return user;
        });
    }

    return { issue, resolve, revoke, touch, wechatConfigured, code2session, upsertWechatUser, sha256 };
}

module.exports = { createAuth, sha256, hashPassword, verifyPassword, SESSION_TTL };
