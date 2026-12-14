/**
 * 告警外发：把 monitor 产生的告警推到 webhook（企业微信/钉钉/飞书机器人通用）
 * 零依赖，使用 Node 18+ 内置 fetch；未配置 URL 时静默忽略，不影响业务。
 *
 * 环境变量：
 *   ALERT_WEBHOOK_URL   机器人 webhook 地址（必填，不填不外发）
 *   ALERT_WEBHOOK_TYPE  格式：generic(默认) / wecom / dingtalk / feishu
 *
 * 注意：webhook URL 属于敏感信息，只能通过环境变量注入，不写入代码或日志。
 */

const TYPE = process.env.ALERT_WEBHOOK_TYPE || 'generic';
const URL = process.env.ALERT_WEBHOOK_URL || '';

function buildPayload(item, type) {
    const kind = type || TYPE;
    const text = '[UU优选告警] ' + item.message + '｜' + item.value + '/' + item.threshold + '｜' + item.at;
    if (kind === 'wecom' || kind === 'dingtalk') {
        return { msgtype: 'text', text: { content: text } };
    }
    if (kind === 'feishu') {
        return { msg_type: 'text', content: { text } };
    }
    // generic：最常见的 { text } 结构
    return { text };
}

function createNotifier() {
    const enabled = !!URL;
    if (enabled) console.log('[boot] 告警外发已启用 type=' + TYPE);

    function send(item) {
        if (!enabled) return;
        const payload = buildPayload(item);
        // 不 await：告警外发绝不能阻塞业务请求
        fetch(URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout ? AbortSignal.timeout(3000) : undefined,
        }).then((res) => {
            if (!res.ok) console.warn('[notifier] webhook 返回 ' + res.status);
        }).catch((error) => {
            console.warn('[notifier] 外发失败：' + (error && error.message));
        });
    }

    return { enabled, send };
}

module.exports = { createNotifier, buildPayload };
