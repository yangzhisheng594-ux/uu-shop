/**
 * 人工工单工作台：查看 AI 转人工工单、对话记录、认领、填写处理记录、结单/重开。
 */
(function (global) {
  'use strict';
  var API = global.API;
    var esc = global.Utils.escapeHtml;
  var state = {
    status: 'open',
    business: '',
    selectedId: '',
    detail: null,
    meta: null,
    list: null,
    container: null,
    busy: false,
  };

  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function statusText(status) {
    return { pending: '待认领', processing: '处理中', resolved: '已解决' }[status] || status;
  }
  function statusClass(status) {
    return { pending: 'badge-ai-pending', processing: 'badge-ai-processing', resolved: 'badge-ai-resolved' }[status] || 'badge-ai-pending';
  }

  function updateBadge(counts) {
    var badge = document.getElementById('handoff-badge');
    if (!badge || !counts) return;
    var n = (counts.pending || 0) + (counts.processing || 0);
    badge.textContent = String(n);
    badge.className = 'nav-badge' + (n > 0 ? '' : ' hidden');
  }

  function render(container) {
    state.container = container;
    return Promise.all([API.aiMeta(), API.aiTickets(state.status, state.business)]).then(function (res) {
      state.meta = res[0];
      state.list = res[1];
      updateBadge(state.list.counts);
      var businesses = (state.meta && state.meta.businesses) || [];
      var bizOptions = '<option value="">全部业务</option>' + businesses.map(function (b) {
        return '<option value="' + esc(b.id) + '"' + (b.id === state.business ? ' selected' : '') + '>' + esc(b.name) + '</option>';
      }).join('');
      var statusOptions = [
        ['open', '待处理（待认领+处理中）'], ['pending', '待认领'], ['processing', '处理中'],
        ['resolved', '已解决'], ['all', '全部']
      ].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === state.status ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('');

      container.innerHTML =
        '<div class="page-head"><h2>人工工单</h2>' +
          '<span class="page-desc">AI 不确定或命中退款、投诉等关键词时自动转人工；值班账号认领后微信联系用户，并在工单留记录</span></div>' +
        '<div class="toolbar">' +
          '<div class="field-inline"><label>状态</label><select id="ticket-status">' + statusOptions + '</select></div>' +
          '<div class="field-inline"><label>业务</label><select id="ticket-biz">' + bizOptions + '</select></div>' +
          '<button type="button" class="btn btn-sm" id="ticket-refresh">刷新</button>' +
          '<span class="ticket-counts">待认领 ' + esc(state.list.counts.pending) + ' · 处理中 ' + esc(state.list.counts.processing) + ' · 已解决 ' + esc(state.list.counts.resolved) + '</span>' +
        '</div>' +
        '<div class="workbench">' +
          '<div class="card ticket-list-card"><div class="card-head"><span class="card-title">工单列表</span></div><div id="ticket-list" class="ticket-list"></div></div>' +
          '<div class="card ticket-detail-card"><div class="card-head"><span class="card-title">工单详情</span></div><div id="ticket-detail" class="ticket-detail"><div class="empty-tip">选择左侧工单查看对话与处理</div></div></div>' +
        '</div>';

      paintList(container);
      container.querySelector('#ticket-refresh').addEventListener('click', function () { render(container); });
      container.querySelector('#ticket-status').addEventListener('change', function () {
        state.status = this.value;
        state.selectedId = '';
        state.detail = null;
        render(container);
      });
      container.querySelector('#ticket-biz').addEventListener('change', function () {
        state.business = this.value;
        state.selectedId = '';
        state.detail = null;
        render(container);
      });
      if (state.selectedId) loadDetail(container, state.selectedId);
    });
  }

  function paintList(container) {
    var list = (state.list && state.list.tickets) || [];
    var box = container.querySelector('#ticket-list');
    if (!list.length) {
      box.innerHTML = '<div class="empty-tip">当前没有符合条件的工单</div>';
      return;
    }
    box.innerHTML = list.map(function (t) {
      var active = t.id === state.selectedId ? ' active' : '';
      return '<button type="button" class="ticket-item' + active + '" data-ticket="' + esc(t.id) + '">' +
        '<div class="ticket-item-head"><span class="badge ' + statusClass(t.status) + '">' + esc(statusText(t.status)) + '</span>' +
          '<span class="ticket-id">' + esc(t.id) + '</span><span class="ticket-biz">' + esc(t.businessName) + '</span></div>' +
        '<div class="ticket-q">' + esc(t.question || '') + '</div>' +
        '<div class="ticket-meta">' + esc(fmtTime(t.createdAt)) +
          (t.assigneeName ? ' · 负责：' + esc(t.assigneeName) : ' · 未认领') +
          (t.occurrences > 1 ? ' · 重复 ' + esc(t.occurrences) + ' 次' : '') + '</div>' +
        '</button>';
    }).join('');
    box.querySelectorAll('[data-ticket]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.selectedId = btn.getAttribute('data-ticket');
        paintList(container);
        loadDetail(container, state.selectedId);
      });
    });
  }

  function loadDetail(container, id) {
    var box = container.querySelector('#ticket-detail');
    box.innerHTML = '<div class="empty-tip">加载中…</div>';
    return API.aiTicket(id).then(function (data) {
      state.detail = data;
      paintDetail(container);
    }).catch(function (error) {
      box.innerHTML = '<div class="empty-tip">加载失败：' + esc(error.message) + '</div>';
    });
  }

  function paintDetail(container) {
    var data = state.detail;
    var box = container.querySelector('#ticket-detail');
    if (!data || !data.ticket) {
      box.innerHTML = '<div class="empty-tip">选择左侧工单查看对话与处理</div>';
      return;
    }
    var t = data.ticket;
    var transcript = (data.transcript || []).map(function (c) {
      return '<div class="chat-turn">' +
        '<div class="chat-u"><b>用户：</b>' + esc(c.message || '') + '</div>' +
        '<div class="chat-a"><b>AI：</b>' + esc(c.answer || '') +
          '<span class="chat-tag">' + esc(c.source === 'faq' ? '预设' : (c.needHuman ? '已转人工' : 'AI')) + '</span></div>' +
        '</div>';
    }).join('') || '<div class="empty-tip">暂无对话记录</div>';
    var notes = (t.notes || []).map(function (n) {
      return '<div class="ticket-note"><div class="note-head">' + esc(n.byName || n.byAccount || '') + ' · ' + esc(fmtTime(n.at)) +
        (n.type === 'note' ? ' · 备注' : ' · 回复') + '</div><div>' + esc(n.text || '') + '</div></div>';
    }).join('') || '<div class="empty-tip">还没有处理记录</div>';
    var sources = (t.sources || []).map(function (s) {
      return '<span class="source-chip">' + esc(s.title || s.question || s.type || '来源') + '</span>';
    }).join('');
    var isResolved = t.status === 'resolved';
    var mine = global.AdminApp && global.AdminApp.getUser ? global.AdminApp.getUser() : null;
    var isAssignee = mine && t.assigneeId === mine.id;

    box.innerHTML =
      '<div class="ticket-detail-head">' +
        '<div><span class="badge ' + statusClass(t.status) + '">' + esc(statusText(t.status)) + '</span> ' +
          '<b>' + esc(t.id) + '</b> · ' + esc(t.businessName || t.business) + '</div>' +
        '<div class="ticket-meta">' + esc(fmtTime(t.createdAt)) + ' · ' +
          (t.assigneeName ? '负责：' + esc(t.assigneeName) + (isAssignee ? '（我）' : '') : '未认领') + '</div>' +
      '</div>' +
      '<div class="ticket-block"><div class="block-label">用户问题</div><div>' + esc(t.question || '') + '</div></div>' +
      '<div class="ticket-block"><div class="block-label">AI 回答</div><div class="ticket-answer">' + esc(t.aiAnswer || '') + '</div>' +
        (sources ? '<div class="source-row">来源：' + sources + '</div>' : '') + '</div>' +
      '<div class="ticket-block"><div class="block-label">转人工原因</div><div>' + esc(t.reason || '—') + '</div></div>' +
      '<div class="ticket-block"><div class="block-label">对话记录</div><div class="transcript">' + transcript + '</div></div>' +
      (isResolved
        ? '<div class="ticket-actions"><button type="button" class="btn btn-sm" data-action="reopen">重新打开</button></div>'
        : '<div class="ticket-reply-box" id="ticket-reply-box">' +
            '<div class="block-label">回复顾客</div>' +
            '<div class="field"><textarea id="ticket-note-input" rows="3" placeholder="输入要回复给顾客的内容，点击「发送回复」记入工单"></textarea></div>' +
            '<div class="ticket-actions">' +
              (!isAssignee || t.status === 'pending' ? '<button type="button" class="btn btn-primary" data-action="claim">' + (t.status === 'pending' ? '认领并回复' : '转入我处理') + '</button>' : '') +
              '<button type="button" class="btn' + (isAssignee && t.status !== 'pending' ? ' btn-primary' : '') + '" data-action="reply"' + (t.status === 'pending' ? ' disabled' : '') + '>发送回复</button>' +
              '<button type="button" class="btn btn-sm" data-action="note">加内部备注</button>' +
              '<button type="button" class="btn btn-sm btn-danger" data-action="resolve">标记已解决</button>' +
            '</div>' +
            '<div class="ticket-reply-hint">' + (t.status === 'pending' ? '先点「认领并回复」，认领后光标会自动落到输入框；' : '') + '回复会记入工单，顾客微信端请同步在微信发送。</div>' +
          '</div>') +
      '<div class="ticket-block"><div class="block-label">回复与处理记录</div><div class="notes">' + notes + '</div></div>';

    // 认领成功或打开自己处理中的工单：直接聚焦回复框，像聊天窗口一样马上能回
    if (!isResolved && t.status === 'processing' && isAssignee) {
      var input = box.querySelector('#ticket-note-input');
      if (input) {
        input.focus();
        if (input.scrollIntoView) input.scrollIntoView({ block: 'center' });
      }
    }

    box.querySelectorAll('[data-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (state.busy) return;
        var action = btn.getAttribute('data-action');
        var note = box.querySelector('#ticket-note-input');
        var text = note ? note.value.trim() : '';
        if ((action === 'reply' || action === 'note') && !text) {
          global.AdminApp.toast('请先填写处理内容', true);
          if (note) note.focus();
          return;
        }
        var send = function (payload) {
          state.busy = true;
          btn.disabled = true;
          var oldText = btn.textContent;
          if (action === 'reply') btn.textContent = '发送中…';
          doAction(container, t.id, action, payload).then(function (ok) {
            state.busy = false;
            if (!ok) { btn.disabled = false; btn.textContent = oldText; }
          });
        };
        if (action === 'resolve') {
          global.AdminApp.confirm('标记已解决', '确认这条工单已经处理完成？', '确认解决').then(function (ok) {
            if (ok) send({});
          });
          return;
        }
        send(text ? { text: text } : {});
      });
    });
  }

  function doAction(container, id, action, payload) {
    return API.aiTicketAction(id, action, payload).then(function () {
      var msg = action === 'claim' ? '已认领，请直接在回复框输入'
        : action === 'reply' ? '回复已记录'
        : action === 'note' ? '备注已保存'
        : action === 'resolve' ? '工单已解决' : '工单已更新';
      global.AdminApp.toast(msg);
      return render(container).then(function () { return true; });
    }).catch(function (error) {
      global.AdminApp.toast(error.message || '操作失败', true);
      return false;
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.handoff = { render: render };
})(window);