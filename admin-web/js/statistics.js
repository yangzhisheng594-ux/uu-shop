/**
 * 经营统计页：近 N 天订单量、销售额与状态分布（调用 /api/admin/statistics）
 */
(function (global) {
  'use strict';
  var API = global.API;
  var Utils = global.Utils;
  var esc = Utils.escapeHtml;

  var DAYS = [7, 14, 30];
  var state = { days: 7, container: null };

  function statCard(label, value, plain) {
    return '<div class="stat-card"><div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value' + (plain ? ' plain' : '') + '">' + esc(value) + '</div></div>';
  }

  // 纯 CSS 横向条形图：同一指标内按最大值归一化，无渐变无外部库
  function bar(value, max, text) {
    var width = max > 0 ? Math.max(0, Math.min(100, Math.round(value / max * 100))) : 0;
    return '<div class="bar-cell"><span class="bar-num">' + esc(text) + '</span>' +
      '<span class="bar-track"><span class="bar-fill" style="width:' + width + '%"></span></span></div>';
  }

  function dailyTable(series) {
    var maxOrders = 0;
    var maxRevenue = 0;
    series.forEach(function (item) {
      maxOrders = Math.max(maxOrders, Number(item.orders) || 0);
      maxRevenue = Math.max(maxRevenue, Number(item.revenue) || 0);
    });
    var hasData = series.some(function (item) {
      return (Number(item.orders) || 0) > 0 || (Number(item.revenue) || 0) > 0;
    });
    var rows = series.map(function (item) {
      var orders = Number(item.orders) || 0;
      var revenue = Number(item.revenue) || 0;
      return '<tr><td class="nowrap">' + esc(item.day) + '</td>' +
        '<td>' + bar(orders, maxOrders, String(orders)) + '</td>' +
        '<td>' + esc(Number(item.done) || 0) + '</td>' +
        '<td>' + bar(revenue, maxRevenue, Utils.money(revenue)) + '</td></tr>';
    }).join('');
    if (!hasData) {
      rows = '<tr><td colspan="4"><div class="empty-state">所选时间范围内暂无订单数据，请切换天数或先产生订单</div></td></tr>';
    }
    return '<div class="card mb-16"><div class="card-head"><span class="card-title">每日订单与销售额</span>' +
      '<span class="muted">近 ' + esc(state.days) + ' 天</span></div>' +
      '<div class="table-wrap"><table><thead><tr>' +
      '<th>日期</th><th>订单量</th><th>完成数</th><th>销售额</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function statusTable(byStatus) {
    var keys = Object.keys(Utils.STATUS_TEXT);
    var total = keys.reduce(function (sum, key) {
      return sum + (Number(byStatus[key]) || 0);
    }, 0);
    var rows = keys.map(function (key) {
      var count = Number(byStatus[key]) || 0;
      return '<tr><td>' + esc(Utils.STATUS_TEXT[key]) + '</td>' +
        '<td>' + bar(count, total, String(count)) + '</td></tr>';
    }).join('');
    if (!total) {
      rows = '<tr><td colspan="2"><div class="empty-state">暂无订单状态数据</div></td></tr>';
    }
    return '<div class="card"><div class="card-head"><span class="card-title">订单状态分布</span>' +
      '<span class="muted">共 ' + total + ' 笔</span></div>' +
      '<div class="table-wrap"><table><thead><tr><th>状态</th><th>订单数</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function render(container) {
    state.container = container;
    return API.statistics(state.days).then(function (data) {
      var series = data.series || [];
      var byStatus = data.byStatus || {};
      state.days = Number(data.days) || state.days;

      var html = '<div class="page-head"><h2>经营统计</h2>' +
        '<span class="page-desc">按日汇总订单与营收</span></div>';
      html += '<div class="card mb-16"><div class="card-body"><div class="range-switch">' +
        DAYS.map(function (days) {
          return '<button type="button" class="btn btn-sm' + (state.days === days ? ' active' : '') +
            '" data-days="' + days + '">近 ' + days + ' 天</button>';
        }).join('') +
        '</div></div></div>';

      html += '<div class="stat-grid">';
      html += statCard('累计营收', Utils.money(data.totalRevenue));
      html += statCard('订单总数', Number(data.totalOrders) || 0, true);
      html += statCard('催单总数', Number(data.reminders) || 0, true);
      html += statCard('拒单数', Number(data.rejected) || 0, true);
      html += '</div>';

      html += dailyTable(series);
      html += statusTable(byStatus);
      container.innerHTML = html;

      var buttons = container.querySelectorAll('[data-days]');
      for (var i = 0; i < buttons.length; i++) {
        buttons[i].addEventListener('click', function () {
          state.days = Number(this.getAttribute('data-days'));
          render(state.container).catch(function (error) {
            global.AdminApp.toast('统计加载失败：' + error.message, true);
          });
        });
      }
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.statistics = { render: render };
})(window);
