#!/usr/bin/env node
/**
 * UUcampus AI 店长固定评测 runner
 * 用法：
 *   node ai/eval/run_eval.js                         # 跑全部 50 条（默认请求 http://127.0.0.1:8787）
 *   node ai/eval/run_eval.js --limit 5               # 冒烟
 *   node ai/eval/run_eval.js --base http://127.0.0.1:8787 --out ai/eval/last-result.json
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const BASE = String(arg('base', 'http://127.0.0.1:8787')).replace(/\/$/, '');
const OUT = path.resolve(ROOT, arg('out', 'ai/eval/last-result.json'));
const LIMIT = Math.max(0, parseInt(arg('limit', '0'), 10) || 0);
const ONLY = String(arg('only', '')).split(',').map((s) => s.trim()).filter(Boolean);
const TIMEOUT_MS = Math.max(10000, parseInt(arg('timeout', '90000'), 10) || 90000);

function evaluate(c, status, data, latencyMs) {
  const answer = String((data && data.answer) || '');
  const failures = [];
  if (status !== 200) failures.push('http_status=' + status);
  if (status === 200) {
    if (c.expectSource) {
      const allowed = c.expectSource === 'ai' ? ['ai', 'faq'] : [c.expectSource];
      if (!allowed.includes(data.source)) failures.push(`source=${data.source}≠${allowed.join('/')}`);
    }
    const human = !!data.needHuman;
    if (human !== !!c.expectHandoff) failures.push(`needHuman=${human}≠${!!c.expectHandoff}`);
    if (c.expectAny && c.expectAny.length) {
      const hit = c.expectAny.filter((k) => answer.includes(k));
      if (!hit.length) failures.push('关键词全未命中:' + c.expectAny.join('/'));
    }
  }
  return {
    pass: failures.length === 0,
    failures,
    latencyMs,
    source: data && data.source,
    needHuman: data && !!data.needHuman,
    reason: (data && data.reason) || '',
    ticketId: (data && data.ticketId) || '',
    answer: answer.slice(0, 300),
  };
}

(async () => {
  const spec = JSON.parse(fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf8'));
  let cases = ONLY.length ? spec.cases.filter((c) => ONLY.includes(c.id)) : spec.cases;
  if (LIMIT) cases = cases.slice(0, LIMIT);
  const results = [];
  const startedAt = new Date().toISOString();
  console.log(`[eval] base=${BASE} cases=${cases.length} timeout=${TIMEOUT_MS}ms`);
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const t0 = Date.now();
    let status = 0;
    let data = null;
    let error = '';
    try {
      const res = await fetch(BASE + '/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ business: c.business, message: c.question, sessionId: 'eval-' + c.id + '-' + Date.now() }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      data = await res.json().catch(() => null);
    } catch (e) {
      error = e.name === 'TimeoutError' ? 'timeout' : e.message;
    }
    const latencyMs = Date.now() - t0;
    const ev = evaluate(c, status, data, latencyMs);
    if (error) { ev.pass = false; ev.failures = [error]; }
    results.push({ id: c.id, business: c.business, type: c.type, question: c.question, expectAny: c.expectAny, status, ...ev });
    console.log(`${ev.pass ? 'PASS' : 'FAIL'} ${c.id} ${latencyMs}ms source=${ev.source || '-'} human=${ev.needHuman}${ev.failures.length ? ' ' + ev.failures.join('; ') : ''}`);
  }

  const byBiz = {};
  for (const r of results) {
    const b = byBiz[r.business] = byBiz[r.business] || { total: 0, passed: 0, avgMs: 0 };
    b.total++; if (r.pass) b.passed++; b.avgMs += r.latencyMs;
  }
  Object.values(byBiz).forEach((b) => { b.avgMs = Math.round(b.avgMs / Math.max(1, b.total)); });
  const passed = results.filter((r) => r.pass).length;
  const summary = {
    startedAt,
    finishedAt: new Date().toISOString(),
    base: BASE,
    total: results.length,
    passed,
    failed: results.length - passed,
    passRate: results.length ? Number((passed / results.length * 100).toFixed(1)) : 0,
    avgLatencyMs: Math.round(results.reduce((a, r) => a + r.latencyMs, 0) / Math.max(1, results.length)),
    maxLatencyMs: Math.max(...results.map((r) => r.latencyMs), 0),
    byBusiness: byBiz,
    failures: results.filter((r) => !r.pass).map((r) => ({ id: r.id, failures: r.failures, answer: r.answer })),
    results,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`[eval] 通过 ${passed}/${results.length}（${summary.passRate}%）平均 ${summary.avgLatencyMs}ms 最长 ${summary.maxLatencyMs}ms → ${OUT}`);
  if (summary.failed) {
    console.log('[eval] 失败：' + summary.failures.map((f) => `${f.id}(${f.failures.join(';')})`).join(', '));
    process.exitCode = 2;
  }
})();