/**
 * 小程序端 → UU优选后端 AI 店长接口。
 * 不持有任何模型 Key；正式环境把 BASE 换成备案 HTTPS 域名。
 */
// 本地调试默认 127.0.0.1；正式环境在启动时写入备案 HTTPS 域名：wx.setStorageSync('uu_api_base', 'https://api.xxx')
const DEFAULT_BASE = 'http://localhost:8787';
const BASE = (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function' && wx.getStorageSync('uu_api_base')) || DEFAULT_BASE;

function request(method, path, body, timeoutMs) {
    return new Promise((resolve) => {
        if (typeof wx === 'undefined' || typeof wx.request !== 'function') {
            return resolve({ ok: false, status: 0, data: null, error: '当前环境不支持网络请求' });
        }
        try {
            wx.request({
                url: BASE + path,
                method: method,
                header: { 'Content-Type': 'application/json' },
                data: body || {},
                timeout: timeoutMs || 60000,
                success(res) {
                    const data = res.data || {};
                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve({ ok: true, status: res.statusCode, data: data });
                    } else {
                        resolve({ ok: false, status: res.statusCode, data: data, error: data.error || ('请求失败（' + res.statusCode + '）') });
                    }
                },
                fail() {
                    resolve({ ok: false, status: 0, data: null, error: '连不上 AI 店长，请检查网络或稍后再试' });
                },
            });
        } catch (error) {
            resolve({ ok: false, status: 0, data: null, error: '请求异常，请稍后再试' });
        }
    });
}

function meta() {
    return request('GET', '/api/ai/meta', null, 10000);
}

function chat(business, message, sessionId) {
    return request('POST', '/api/ai/chat', {
        business: business,
        message: message,
        sessionId: sessionId || '',
    }, 60000);
}

function replies(business, sessionId) {
    return request('GET', '/api/ai/replies?business=' + encodeURIComponent(business) +
        '&sessionId=' + encodeURIComponent(sessionId), null, 10000);
}

module.exports = { BASE, meta, chat, replies };