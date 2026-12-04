/**
 * 人员页：代购员与跑腿员列表及联系方式
 */
(function (global) {
  'use strict';
  var API = global.API;
  var Utils = global.Utils;
  var esc = Utils.escapeHtml;

  function tableHtml(list, title, emptyText) {
    var rows = list.map(function (user) {
      return '<tr>' +
        '<td>' + esc(user.name) + '</td>' +
        '<td>' + esc(user.phone || '—') + '</td>' +
        '<td class="muted">' + esc(user.id) + '</td>' +
        '</tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="3"><div class="empty-state">' + esc(emptyText) + '</div></td></tr>';
    return '<div class="card mb-16"><div class="card-head">' +
      '<span class="card-title">' + esc(title) + '</span>' +
      '<span class="muted">共 ' + list.length + ' 人</span></div>' +
      '<div class="table-wrap"><table><thead><tr>' +
      '<th>姓名</th><th>联系方式</th><th>账号 ID</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function render(container) {
    return API.users().then(function (data) {
      var users = data.users || [];
      var buyers = users.filter(function (u) { return u.role === 'buyer'; });
      var runners = users.filter(function (u) { return u.role === 'runner'; });
      container.innerHTML = '<div class="page-head"><h2>人员管理</h2>' +
        '<span class="page-desc">配送与代购人员联系方式</span></div>' +
        tableHtml(buyers, '代购员', '暂无代购员') + tableHtml(runners, '跑腿员', '暂无跑腿员');
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.staff = { render: render };
})(window);
