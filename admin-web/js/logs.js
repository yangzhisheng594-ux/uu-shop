/**
 * 运营日志页：谁在何时做了什么
 */
(function (global) {
  'use strict';
  var API = global.API;
  var Utils = global.Utils;
  var esc = Utils.escapeHtml;

  function render(container) {
    return API.overview().then(function (data) {
      var logs = data.logs || [];
      var rows = logs.map(function (log) {
        return '<tr>' +
          '<td class="nowrap">' + esc(log.at) + '</td>' +
          '<td class="nowrap">' + esc(Utils.displayName(log.actor)) + '</td>' +
          '<td class="nowrap">' + esc(log.action) + '</td>' +
          '<td>' + esc(log.detail) + '</td>' +
          '</tr>';
      }).join('');
      if (!rows) rows = '<tr><td colspan="4"><div class="empty-state">暂无操作记录</div></td></tr>';

      container.innerHTML = '<div class="page-head"><h2>运营日志</h2>' +
        '<span class="page-desc">最近 ' + logs.length + ' 条操作记录</span></div>' +
        '<div class="card"><div class="table-wrap"><table><thead><tr>' +
        '<th>时间</th><th>操作人</th><th>动作</th><th>详情</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.logs = { render: render };
})(window);
