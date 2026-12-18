/**
 * AI 运营看板：提问量、转人工率、工单处理、FAQ 命中、各业务与近 7 天趋势。
 */
(function (global) {
  'use strict';
  var API = global.API;
  var esc = global.Utils.escapeHtml;

  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function fmtLatency(ms) {
    if (!ms) return '—';
    return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms';
  }

  function render(container) {
    return Promise.all([
      API.aiStats(),
      API.aiSystem().catch(function () { return null; })
    ]).then(function (res) {
      var data = res[0];
      var system = res[1];
      var gatewayOk = !!(system && system.gateway && system.gateway.ok);
      var t = data.totals || {};
      var openTickets = (Number(t.pendingTickets) || 0) + (Number(t.processingTickets) || 0);
      var cards = [
        ['累计提问', t.questions || 0],
        ['今日提问', t.today || 0],
        ['转人工率', (t.handoffRate || 0) + '%'],
        ['待认领工单', t.pendingTickets || 0],
        ['处理中工单', t.processingTickets || 0],
        ['已解决工单', t.resolvedTickets || 0],
        ['FAQ 预设命中', t.faqHits || 0],
        ['AI 平均耗时', fmtLatency(t.avgLatencyMs)],
      ].map(function (c) {
        return '<div class="stat-card"><div class="stat-label">' + esc(c[0]) + '</div><div class="stat-value">' + esc(c[1]) + '</div></div>';
      }).join('');

      var days = data.days || [];
      var maxDay = Math.max.apply(null, days.map(function (d) { return d.total; }).concat([1]));
      var bars = days.map(function (d) {
        var h = Math.max(4, Math.round((d.total / maxDay) * 100));
        return '<div class="ai-bar-col" title="' + esc(d.date) + ' 提问 ' + esc(d.total) + ' / 转人工 ' + esc(d.handoff) + '">' +
          '<div class="ai-bar-num">' + esc(d.total) + '</div>' +
          '<div class="ai-bar-track"><div class="ai-bar-fill" style="height:' + h + '%"></div></div>' +
          '<div class="ai-bar-date">' + esc(String(d.date).slice(5)) + '</div></div>';
      }).join('');

      var bizRows = (data.byBusiness || []).map(function (b) {
        return '<tr><td>' + esc(b.name) + '</td><td>' + esc(b.total) + '</td><td>' + esc(b.today) + '</td>' +
          '<td>' + esc(b.handoff) + '</td><td>' + esc(b.faqHits) + '</td><td>' + esc(b.pendingTickets) + '</td>' +
          '<td>' + esc(fmtLatency(b.avgLatencyMs)) + '</td></tr>';
      }).join('');

      var recent = (data.recentChats || []).map(function (c) {
        var sourceText = c.source === 'faq' ? '预设' : (c.source === 'handoff' ? '人工转接' : 'AI');
        var needBadge = c.needHuman && c.source !== 'handoff' ? ' · <span class="badge badge-ai-pending">转人工</span>' : '';
        return '<tr><td>' + esc(fmtTime(c.createdAt)) + '</td><td>' + esc(c.businessName) + '</td>' +
          '<td class="faq-q">' + esc(c.message) + '</td><td class="faq-a">' + esc(c.answer) + '</td>' +
          '<td>' + esc(sourceText) + needBadge + '</td></tr>';
      }).join('') || '<tr><td colspan="5"><div class="empty-tip">暂无对话记录</div></td></tr>';

      container.innerHTML =
        '<div class="hero-panel">' +
          '<div class="hero-copy">' +
            '<div class="hero-eyebrow">AI OPERATIONS · 实时运营总览</div>' +
            '<h2>AI 店长运营总览</h2>' +
            '<p>友友校园 10 个校园业务统一接待：常见问题预设秒回，复杂问题交给 AI，退款投诉自动转人工并留痕。</p>' +
            '<div class="hero-chips">' +
              '<span class="hero-chip"><span class="hero-dot"></span>' + (gatewayOk ? '服务运行中' : 'AI 网关离线，问答暂不可用') + '</span>' +
              '<span class="hero-chip">累计提问 ' + esc(t.questions || 0) + '</span>' +
              '<span class="hero-chip">预设命中 ' + esc(t.faqHits || 0) + '</span>' +
              '<span class="hero-chip">待处理工单 ' + esc(openTickets) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="hero-actions">' +
            '<a class="btn hero-primary" href="#ai">测试 AI 店长</a>' +
            '<a class="btn" href="#handoff">人工工单</a>' +
          '</div>' +
        '</div>' +
        '<div class="page-head"><h2>核心指标</h2><span class="page-desc">数据来自平台真实调用记录；转人工率 = 转人工次数 / 总提问 · 刷新时间 ' + esc(fmtTime(Date.now())) + '</span>' +
          '<button type="button" class="btn btn-sm" id="ai-stats-refresh">刷新</button></div>' +
        '<div class="stat-grid">' + cards + '</div>' +
        '<div class="ai-two-col">' +
          '<div class="card"><div class="card-head"><span class="card-title">近 7 天提问量</span></div><div class="card-body"><div class="ai-bars">' + bars + '</div></div></div>' +
          '<div class="card"><div class="card-head"><span class="card-title">各业务表现</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>业务</th><th>提问</th><th>今日</th><th>转人工</th><th>预设命中</th><th>待处理</th><th>平均耗时</th></tr></thead><tbody>' + bizRows + '</tbody></table></div></div>' +
        '</div>' +
        '<div class="card" style="margin-top:16px"><div class="card-head"><span class="card-title">最近对话</span></div>' +
          '<div class="table-wrap"><table class="data-table"><thead><tr><th>时间</th><th>业务</th><th>用户问题</th><th>回答</th><th>来源</th></tr></thead><tbody>' + recent + '</tbody></table></div></div>';

      container.querySelector('#ai-stats-refresh').addEventListener('click', function () { render(container); });
    }).catch(function (error) {
      container.innerHTML = '<div class="card"><div class="card-body">' + global.Utils.errorState('加载失败：' + error.message, 'page') + '</div></div>';
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.aistats = { render: render };
})(window);