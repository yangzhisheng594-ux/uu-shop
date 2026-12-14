/**
 * 轻量运行监控：滑动窗口计数 + 阈值告警（零依赖）
 *
 * 只做三件事：
 * 1. 记录每分钟请求数、4xx/5xx、429 限流次数；
 * 2. 超过阈值时产生一条告警（内存环形缓冲，最多保留 100 条）并 console.warn；
 * 3. 提供 snapshot() 供运营后台读取。
 *
 * 不做外发（邮件/微信），因为那需要密钥与第三方配置；告警先落在日志和后台，
 * 由人来看。需要外接告警平台时，订阅 drainAlerts() 即可。
 */

const WINDOW_MS = 60 * 1000;
const MAX_ALERTS = 100;

function createMonitor(options) {
    const cfg = options || {};
    // 阈值：一分钟内总请求、5xx、429 分别超过多少就告警
    const reqLimit = cfg.requestLimit || 300;
    const errLimit = cfg.errorLimit || 20;
    const rateLimit = cfg.rateLimitHits || 30;
    const onAlert = typeof cfg.onAlert === 'function' ? cfg.onAlert : null;

    let bucketStart = Date.now();
    let counter = { requests: 0, errors4xx: 0, errors5xx: 0, rateLimited: 0 };
    let last = { requests: 0, errors4xx: 0, errors5xx: 0, rateLimited: 0 };
    const alerts = [];

    function rotate(now) {
        if (now - bucketStart < WINDOW_MS) return;
        last = counter;
        counter = { requests: 0, errors4xx: 0, errors5xx: 0, rateLimited: 0 };
        bucketStart = now;
    }

    function pushAlert(type, message, value, threshold) {
        const item = {
            type,
            message,
            value,
            threshold,
            at: new Date().toISOString(),
        };
        alerts.unshift(item);
        if (alerts.length > MAX_ALERTS) alerts.length = MAX_ALERTS;
        console.warn('[alert] ' + message + '（' + value + ' / 阈值 ' + threshold + '）');
        if (onAlert) {
            try { onAlert(item); } catch (e) { /* 告警钩子失败不影响业务 */ }
        }
    }

    /** 每个请求结束时调用一次 */
    function record(status) {
        const now = Date.now();
        rotate(now);
        counter.requests += 1;
        if (status >= 500) {
            counter.errors5xx += 1;
            if (counter.errors5xx === errLimit) pushAlert('5xx', '服务端错误骤增', counter.errors5xx, errLimit);
        } else if (status >= 400) {
            counter.errors4xx += 1;
        }
        if (status === 429) {
            counter.rateLimited += 1;
            if (counter.rateLimited === rateLimit) pushAlert('ratelimit', '限流命中过多，疑似刷接口', counter.rateLimited, rateLimit);
        }
        if (counter.requests === reqLimit) pushAlert('traffic', '请求量异常升高', counter.requests, reqLimit);
    }

    function snapshot() {
        rotate(Date.now());
        return {
            windowSeconds: WINDOW_MS / 1000,
            current: Object.assign({}, counter),
            previous: Object.assign({}, last),
            alerts: alerts.slice(0, 50),
            thresholds: { requestLimit: reqLimit, errorLimit: errLimit, rateLimitHits: rateLimit },
        };
    }

    /** 取走并清空告警，便于接入外部告警平台 */
    function drainAlerts() {
        return alerts.splice(0, alerts.length);
    }

    return { record, snapshot, drainAlerts };
}

module.exports = { createMonitor };
