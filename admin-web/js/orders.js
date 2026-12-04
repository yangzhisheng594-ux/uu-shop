/**
 * 订单管理页：筛选、列表、详情展开、派单与状态流转
 */
(function (global) {
  'use strict';
  var API = global.API;
  var Utils = global.Utils;
  var esc = Utils.escapeHtml;
  var STATUS_TEXT = Utils.STATUS_TEXT;
  var FLOW = Utils.FLOW;

  var state = {
    status: '',
    expandedId: null,
    container: null,
    orders: [],
    users: [],
    counts: {},
    totalOrders: null
  };

  // 派单与订单阶段的对应关系：代购员在待代购阶段介入，跑腿员在待取货/配送中阶段介入
  var ASSIGN_STATUS = {
    buyer: ['purchasing'],
    runner: ['ready', 'delivering']
  };

  var TABS = [
    { key: '', label: '全部' },
    { key: 'unpaid', label: STATUS_TEXT.unpaid },
    { key: 'purchasing', label: STATUS_TEXT.purchasing },
    { key: 'ready', label: STATUS_TEXT.ready },
    { key: 'delivering', label: STATUS_TEXT.delivering },
    { key: 'done', label: STATUS_TEXT.done },
    { key: 'cancelled', label: STATUS_TEXT.cancelled }
  ];

  function userName(id) {
    var user = findUser(id);
    return user ? user.name : (id || '—');
  }

  function findUser(id) {
    for (var i = 0; i < state.users.length; i++) {
      if (state.users[i].id === id) return state.users[i];
    }
    return null;
  }

  function findOrder(id) {
    for (var i = 0; i < state.orders.length; i++) {
      if (state.orders[i].id === id) return state.orders[i];
    }
    return null;
  }

  function renderTabs() {
    var allCount = state.totalOrders;
    if (allCount === null || allCount === undefined) {
      allCount = 0;
      Object.keys(state.counts).forEach(function (key) { allCount += state.counts[key] || 0; });
    }
    var html = '<div class="tabs">';
    TABS.forEach(function (tab) {
      var count = tab.key ? (state.counts[tab.key] || 0) : allCount;
      html += '<button type="button" class="tab' + (state.status === tab.key ? ' active' : '') +
        '" data-status="' + esc(tab.key) + '">' + esc(tab.label) +
        '<span class="tab-count">' + count + '</span></button>';
    });
    return html + '</div>';
  }

  function renderTable(orders) {
    var rows = orders.map(function (order) {
      return '<tr class="clickable" data-order-id="' + esc(order.id) + '">' +
        '<td class="nowrap">' + esc(order.id) + '</td>' +
        '<td class="nowrap">' + esc(order.createdText || '—') + '</td>' +
        '<td>' + esc(userName(order.customerId)) + '</td>' +
        '<td class="nowrap">' + esc(Utils.money(order.total)) + '</td>' +
        '<td>' + Utils.statusBadge(order.status) + '</td>' +
        '<td>' + esc(order.buyerId ? userName(order.buyerId) : '—') + '</td>' +
        '<td>' + esc(order.runnerId ? userName(order.runnerId) : '—') + '</td>' +
        '<td class="nowrap"><button type="button" class="btn-link" data-detail="' + esc(order.id) + '">详情</button></td>' +
        '</tr>';
    }).join('');
    if (!rows) rows = '<tr><td colspan="8"><div class="empty-state">当前筛选下暂无订单</div></td></tr>';
    return '<div class="card"><div class="table-wrap"><table><thead><tr>' +
      '<th>订单号</th><th>下单时间</th><th>客户</th><th>金额</th>' +
      '<th>状态</th><th>代购员</th><th>跑腿员</th><th>操作</th>' +
      '</tr></thead><tbody>' + rows + '</tbody></table></div></div>';
  }

  function slotText(slot) {
    if (!slot) return '—';
    var parts = [];
    if (slot.dateText) parts.push(slot.dateText);
    if (slot.label) parts.push(slot.label);
    if (slot.time) parts.push(slot.time);
    return parts.length ? parts.join(' · ') : '—';
  }

  function addressText(address) {
    if (!address || typeof address !== 'object') return '—';
    var keys = ['name', 'receiver', 'contact', 'phone', 'detail', 'address', 'region'];
    var parts = [];
    keys.forEach(function (key) {
      if (address[key]) parts.push(String(address[key]));
    });
    return parts.length ? parts.join('，') : '—';
  }

  function itemsHtml(items) {
    if (!items || !items.length) return '<li>暂无商品</li>';
    return items.map(function (item) {
      return '<li>' + esc(item.name || '商品') +
        (item.spec ? '（' + esc(item.spec) + '）' : '') +
        ' × ' + esc(item.qty || 1) +
        '　' + esc(Utils.money(item.price)) +
        (item.isRequest ? '　<span class="muted">需求</span>' : '') +
        '</li>';
    }).join('');
  }

  function timelineHtml(history) {
    if (!history || !history.length) return '<li>暂无记录</li>';
    return history.map(function (entry) {
      var label = entry.event === 'claim' ? '<span class="badge badge-pickup">跑腿接单</span>' : Utils.statusBadge(entry.status);
      return '<li>' + label + '　' + esc(entry.at || '—') +
        '　<span class="muted">操作人：' + esc(userName(entry.by)) + '</span>' +
        (entry.note ? '<div class="timeline-note">' + esc(entry.note) + '</div>' : '') +
        '</li>';
    }).join('');
  }

  function peopleOptions(type, selected) {
    var label = type === 'buyer' ? '选择代购员' : '选择跑腿员';
    var html = '<option value="">' + label + '</option>';
    state.users.forEach(function (user) {
      if (user.role !== type) return;
      html += '<option value="' + esc(user.id) + '"' + (user.id === selected ? ' selected' : '') + '>' +
        esc(user.name) + '</option>';
    });
    return html;
  }

  function assignHtml(order) {
    var finished = order.status === 'done' || order.status === 'cancelled';
    var disabled = finished ? ' disabled' : '';
    return '<div class="assign-row">' +
      '<select data-select="buyer"' + disabled + '>' + peopleOptions('buyer', order.buyerId) + '</select>' +
      '<button type="button" class="btn btn-sm" data-action="assign-buyer" data-id="' + esc(order.id) + '"' + disabled +
      '>派代购员</button>' +
      '</div>' +
      '<div class="assign-row">' +
      '<select data-select="runner"' + disabled + '>' + peopleOptions('runner', order.runnerId) + '</select>' +
      '<button type="button" class="btn btn-sm" data-action="assign-runner" data-id="' + esc(order.id) + '"' + disabled +
      '>派跑腿员</button>' +
      '</div>';
  }

  function transitionsHtml(order) {
    var allowed = FLOW[order.status] || [];
    var html = '<div class="transition-list">';
    Object.keys(STATUS_TEXT).forEach(function (target) {
      var legal = allowed.indexOf(target) >= 0;
      var cls = target === 'cancelled' ? 'btn btn-danger btn-sm' : 'btn btn-sm';
      var label = target === 'cancelled' ? '取消订单' : '推进至' + STATUS_TEXT[target];
      html += '<button type="button" class="' + cls + '" data-action="transition"' +
        ' data-to="' + esc(target) + '" data-id="' + esc(order.id) + '"' +
        (legal ? '' : ' disabled') + '>' + esc(label) + '</button>';
    });
    html += '</div>';
    if (!allowed.length) html += '<div class="detail-line muted">当前状态已结束，无可执行操作</div>';
    return html;
  }

  function detailHtml(order) {
    var html = '<div class="detail-grid">';
    html += '<div class="detail-block"><h4>基本信息</h4><div class="detail-line">' +
      '订单号：' + esc(order.id) + '<br>' +
      '类型：' + esc(order.kind === 'request' ? '需求清单' : '商品订单') + '<br>' +
      '下单时间：' + esc(order.createdText || '—') + '<br>' +
      '配送时段：' + esc(slotText(order.slot)) + '<br>' +
      '客户：' + esc(userName(order.customerId)) + '<br>' +
      '备注：' + esc(order.remark || '—') +
      '</div></div>';
    html += '<div class="detail-block"><h4>收货地址</h4><div class="detail-line">' +
      esc(addressText(order.address)) + '</div></div>';
    html += '<div class="detail-block"><h4>商品 / 需求清单</h4><ul class="item-list">' +
      itemsHtml(order.items) + '</ul></div>';
    html += '<div class="detail-block"><h4>状态时间线</h4><ul class="timeline">' +
      timelineHtml(order.history) + '</ul></div>';
    html += '</div>';
    html += '<div class="detail-block" style="margin-top:18px"><h4>订单操作</h4>' +
      assignHtml(order) + transitionsHtml(order) + '</div>';
    return html;
  }

  function removeDetails() {
    var rows = document.querySelectorAll('tr.detail-row');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].parentNode) rows[i].parentNode.removeChild(rows[i]);
    }
  }

  function toggleDetail(tr, force) {
    var id = tr.getAttribute('data-order-id');
    var wasOpen = state.expandedId === id;
    removeDetails();

    if (!force && wasOpen) {
      state.expandedId = null;
      return;
    }

    state.expandedId = id;
    var detailRow = document.createElement('tr');
    detailRow.className = 'detail-row';
    detailRow.id = 'detail-' + id;
    var td = document.createElement('td');
    td.colSpan = 8;
    td.innerHTML = '<div class="skeleton-page" aria-hidden="true">' +
      '<div class="skeleton skeleton-title"></div>' +
      '<div class="skeleton skeleton-line" style="width:78%"></div>' +
      '<div class="skeleton skeleton-line" style="width:62%"></div>' +
      '<div class="skeleton skeleton-line" style="width:85%"></div>' +
      '</div>';
    detailRow.appendChild(td);
    tr.parentNode.insertBefore(detailRow, tr.nextSibling);

    API.order(id).then(function (data) {
      td.innerHTML = detailHtml(data.order);
      bindDetailEvents(td, data.order);
    }).catch(function (error) {
      td.innerHTML = Utils.errorState('详情加载失败：' + error.message, 'detail');
    });
  }

  function doAssign(orderId, type, td, button) {
    var select = td.querySelector('[data-select="' + type + '"]');
    var userId = select ? select.value : '';
    var label = type === 'buyer' ? '代购员' : '跑腿员';
    if (!userId) {
      global.AdminApp.toast('请先选择' + label, true);
      return;
    }

    // 人员角色与订单阶段双重校验，避免派错人
    var person = findUser(userId);
    if (!person || person.role !== type) {
      global.AdminApp.toast('所选人员不是' + label + '，请重新选择', true);
      return;
    }
    var order = findOrder(orderId);
    if (!order) {
      global.AdminApp.toast('订单信息已失效，请刷新后重试', true);
      return;
    }
    var allowed = ASSIGN_STATUS[type] || [];
    if (allowed.indexOf(order.status) < 0) {
      var phases = allowed.map(function (status) { return STATUS_TEXT[status]; }).join('或');
      global.AdminApp.toast('当前状态「' + STATUS_TEXT[order.status] + '」不能派' + label +
        '，仅「' + phases + '」的订单可派' + label, true);
      return;
    }

    global.AdminApp.confirm('派单确认',
      '确认将订单 ' + orderId + ' 指派给「' + person.name + '」担任' + label + '？',
      '确认派单').then(function (ok) {
      if (!ok) return;
      return Utils.busy(button, function () {
        return API.assign(orderId, userId, type);
      }).then(function () {
        global.AdminApp.toast('派单成功');
        state.expandedId = orderId;
        return render(state.container);
      }).catch(function (error) {
        global.AdminApp.toast('派单失败：' + error.message, true);
      });
    });
  }

  function doTransition(orderId, target, order, button) {
    var danger = target === 'cancelled';
    var message = danger
      ? '确认取消订单 ' + orderId + '？取消后不可恢复。'
      : '确认将订单 ' + orderId + ' 从「' + STATUS_TEXT[order.status] +
        '」推进至「' + STATUS_TEXT[target] + '」？';

    global.AdminApp.confirm(danger ? '取消订单' : '状态流转', message,
      danger ? '确认取消' : '确认推进', danger).then(function (ok) {
      if (!ok) return;
      return Utils.busy(button, function () {
        return API.transition(orderId, target);
      }).then(function () {
        global.AdminApp.toast('状态已更新');
        state.expandedId = orderId;
        return render(state.container);
      }).catch(function (error) {
        global.AdminApp.toast('操作失败：' + error.message, true);
      });
    });
  }

  function bindDetailEvents(td, order) {
    td.addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('[data-action]') : null;
      if (!button || button.disabled) return;
      var action = button.getAttribute('data-action');
      var orderId = button.getAttribute('data-id');
      if (action === 'assign-buyer') doAssign(orderId, 'buyer', td, button);
      else if (action === 'assign-runner') doAssign(orderId, 'runner', td, button);
      else if (action === 'transition') doTransition(orderId, button.getAttribute('data-to'), order, button);
    });
  }

  function bindListEvents(container) {
    var tabs = container.querySelectorAll('[data-status]');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () {
        state.status = this.getAttribute('data-status');
        state.expandedId = null;
        render(state.container);
      });
    }

    var rows = container.querySelectorAll('tr[data-order-id]');
    for (var j = 0; j < rows.length; j++) {
      rows[j].addEventListener('click', function (event) {
        if (event.target.closest('button, select, input, a')) return;
        toggleDetail(this);
      });
    }

    var detailButtons = container.querySelectorAll('[data-detail]');
    for (var k = 0; k < detailButtons.length; k++) {
      detailButtons[k].addEventListener('click', function (event) {
        event.stopPropagation();
        toggleDetail(this.closest('tr[data-order-id]'));
      });
    }
  }

  function render(container) {
    state.container = container;
    // counts 来自现有概览接口，不引入新接口；列表只用于渲染当前筛选结果
    return Promise.all([API.orders(state.status), API.users(), API.overview()]).then(function (results) {
      state.orders = results[0].orders || [];
      state.users = results[1].users || [];
      state.counts = results[2].counts || {};
      state.totalOrders = results[2].totalOrders;
      container.innerHTML = '<div class="page-head"><h2>订单管理</h2>' +
        '<span class="page-desc">共 ' + state.orders.length + ' 笔订单</span></div>' +
        '<div class="card mb-16">' + renderTabs() + '</div>' +
        renderTable(state.orders);
      bindListEvents(container);

      if (state.expandedId) {
        var tr = container.querySelector('tr[data-order-id="' + state.expandedId + '"]');
        if (tr) toggleDetail(tr, true);
        else state.expandedId = null;
      }
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.orders = { render: render };
})(window);
