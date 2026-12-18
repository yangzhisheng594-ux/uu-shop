/**
 * 概览页：订单总数、各状态数量、累计营收、最近日志、配送时段
 */
(function (global) {
  'use strict';
  var API = global.API;
  var Utils = global.Utils;
  var esc = Utils.escapeHtml;

  function statCard(label, value, plain) {
    return '<div class="stat-card"><div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value' + (plain ? ' plain' : '') + '">' + esc(value) + '</div></div>';
  }

  function logsTable(logs) {
    var rows = (logs || []).map(function (log) {
      return '<tr>' +
        '<td class="nowrap">' + esc(log.at) + '</td>' +
        '<td class="nowrap">' + esc(Utils.displayName(log.actor)) + '</td>' +
        '<td class="nowrap">' + esc(log.action) + '</td>' +
        '<td>' + esc(log.detail) + '</td>' +
        '</tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="4"><div class="empty-state">暂无操作记录</div></td></tr>';
    return '<div class="table-wrap"><table><thead><tr>' +
      '<th>时间</th><th>操作人</th><th>动作</th><th>详情</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function windowsTable(windows) {
    var rows = (windows || []).map(function (w) {
      return '<tr><td>' + esc(w.label) + '</td><td>' + esc(w.time) + '</td></tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="2"><div class="empty-state">暂无配送时段</div></td></tr>';
    return '<div class="table-wrap"><table><thead><tr>' +
      '<th>时段</th><th>时间</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  function render(container) {
    return API.overview().then(function (data) {
      var counts = data.counts || {};
      var html = '<div class="page-head"><h2>概览</h2><span class="page-desc">平台运营数据一览</span></div>';

      html += '<div class="stat-grid">';
      html += statCard('订单总数', data.totalOrders || 0, true);
      html += statCard('累计营收', Utils.money(data.revenue));
      html += statCard('催单总数', data.reminders || 0, true);
      Object.keys(Utils.STATUS_TEXT).forEach(function (status) {
        html += statCard(Utils.STATUS_TEXT[status], counts[status] || 0, true);
      });
      html += '</div>';

      html += '<div class="form-grid">';
      html += '<div class="card"><div class="card-head"><span class="card-title">最近操作日志</span></div>' +
        logsTable(data.logs) + '</div>';
      html += '<div class="card"><div class="card-head"><span class="card-title">配送时段</span></div>' +
        windowsTable(data.windows) + '</div>';
      html += '</div>';

      container.innerHTML = html;
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.overview = { render: render };
})(window);
