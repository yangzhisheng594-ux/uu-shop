/**
 * 鉴权：opaque 会话令牌 + 哈希存储 + 过期控制
 * - 令牌只在签发时返回一次，库里只存 sha256，泄库也无法直接冒用；
 * - 会话有效期默认 7 天，滑动续期上限 30 天；
 * - 微信登录走 code2session，未配置 WX_APPID / WX_SECRET 时明确返回未启用，不静默降级。
 */
const crypto = require('crypto');

const SESSION_TTL = 7 * 24 * 3600 * 1000;
const SESSION_MAX_TTL = 30 * 24 * 3600 * 1000;

function sha256(text) {
    return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function createAuth(store) {
    function prune(db) {
        const now = Date.now();
        db.sessions = db.sessions.filter((s) => s.expiresAt > now);
    }

    function issue(userId) {
        const token = crypto.randomBytes(32).toString('base64url');
        const now = Date.now();
        store.mutate((db) => {
            prune(db);
            db.sessions.push({
                hash: sha256(token),
                userId,
                createdAt: now,
                expiresAt: now + SESSION_TTL,
            });
            // 单用户会话上限，避免无限增长
            const mine = db.sessions.filter((s) => s.userId === userId);
            if (mine.length > 10) {
                const drop = mine.sort((a, b) => a.createdAt - b.createdAt).slice(0, mine.length - 10);
                const dropHashes = drop.map((s) => s.hash);
                db.sessions = db.sessions.filter((s) => dropHashes.indexOf(s.hash) < 0);
            }
        });
        return token;
    }

    function resolve(token) {
        if (!token) return null;
        const hash = sha256(token);
        const db = store.db;
        const session = db.sessions.find((s) => s.hash === hash);
        if (!session) return null;
        if (session.expiresAt <= Date.now()) return null;
        const user = db.users.find((u) => u.id === session.userId);
        if (!user || user.disabled) return null;
        return user;
    }

    function revoke(token) {
        const hash = sha256(token);
        store.mutate((db) => {
            db.sessions = db.sessions.filter((s) => s.hash !== hash);
        });
    }

    /** 滑动续期：剩余不足一半时延长，最多到 MAX_TTL */
    function touch(token) {
        const hash = sha256(token);
        const session = store.db.sessions.find((s) => s.hash === hash);
        if (!session) return;
        const now = Date.now();
        if (session.expiresAt - now > SESSION_TTL / 2) return;
        const next = Math.min(now + SESSION_TTL, session.createdAt + SESSION_MAX_TTL);
        if (next <= session.expiresAt) return;
        store.mutate((db) => {
            const target = db.sessions.find((s) => s.hash === hash);
            if (target) target.expiresAt = next;
        });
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

module.exports = { createAuth, sha256, SESSION_TTL };
