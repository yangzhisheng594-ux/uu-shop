/**
 * 人工工单工作台：只保留最短闭环——看问题、看对话、回复、结单。
 * 认领由第一次回复自动完成；备注、重开等低频能力仍留在后端兜底。
 */
(function (global) {
  'use strict';
  var API = global.API;
  var esc = global.Utils.escapeHtml;
  var displayName = global.Utils.displayName || function (v) { return String(v || ''); };
  var state = {
    status: 'open',
    selectedId: '',
    detail: null,
    list: null,
    container: null,
    busy: false,
    detailSeq: 0,
  };
  var listTimer = null;

  function fmtTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function openCount(res) {
    var c = (res && res.counts) || {};
    return (c.pending || 0) + (c.processing || 0);
  }

  function resolvedCount(res) {
    return ((res && res.counts) || {}).resolved || 0;
  }

  function updateTabCounts(container) {
    var openEl = container.querySelector('[data-count="open"]');
    var resolvedEl = container.querySelector('[data-count="resolved"]');
    if (openEl) openEl.textContent = String(openCount(state.list));
    if (resolvedEl) resolvedEl.textContent = String(resolvedCount(state.list));
  }

  function render(container) {
    state.container = container;
    if (listTimer) { clearInterval(listTimer); listTimer = null; }
    return API.aiTickets(state.status).then(function (res) {
      state.list = res;
      var tickets = res.tickets || [];
      if (!tickets.some(function (t) { return t.id === state.selectedId; })) {
        state.selectedId = tickets.length ? tickets[0].id : '';
        state.detail = null;
      }
      container.innerHTML =
        '<div class="page-head"><h2>人工工单</h2>' +
          '<span class="page-desc">点开直接回复，顾客那边约 2 秒同步；处理完点「标记已解决」</span></div>' +
        '<div class="toolbar">' +
          '<button type="button" class="btn btn-sm' + (state.status === 'open' ? ' btn-primary' : '') + '" data-tab="open">待处理 <span data-count="open">' + openCount(res) + '</span></button>' +
          '<button type="button" class="btn btn-sm' + (state.status === 'resolved' ? ' btn-primary' : '') + '" data-tab="resolved">已解决 <span data-count="resolved">' + resolvedCount(res) + '</span></button>' +
        '</div>' +
        '<div class="workbench">' +
          '<div class="card ticket-list-card"><div class="card-head"><span class="card-title">' + (state.status === 'open' ? '待处理' : '已解决') + '</span></div><div id="ticket-list" class="ticket-list"></div></div>' +
          '<div class="card ticket-detail-card"><div class="card-head"><span class="card-title">工单详情</span></div><div id="ticket-detail" class="ticket-detail"><div class="empty-tip">选择左侧工单查看</div></div></div>' +
        '</div>';

      container.querySelectorAll('[data-tab]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var next = btn.getAttribute('data-tab');
          if (next === state.status) return;
          state.status = next;
          state.selectedId = '';
          state.detail = null;
          render(container);
        });
      });
      paintList(container);
      if (state.selectedId) loadDetail(container, state.selectedId);
      startListPolling(container);
    });
  }

  function startListPolling(container) {
    if (listTimer) { clearInterval(listTimer); listTimer = null; }
    var ticking = false;
    listTimer = setInterval(function () {
      if (!container.isConnected) {
        clearInterval(listTimer);
        listTimer = null;
        return;
      }
      if (document.hidden || state.busy || ticking) return;
      var input = container.querySelector('#ticket-note-input');
      if (input && input.value.trim()) return;
      ticking = true;
      var prevKey = ((state.list && state.list.tickets) || []).map(function (t) {
        return t.id + ':' + t.status + ':' + t.updatedAt;
      }).join('|');
      API.aiTickets(state.status).then(function (res) {
        if (!container.isConnected) return;
        var prevDetailUpdated = state.detail && state.detail.ticket ? (state.detail.ticket.updatedAt || 0) : 0;
        state.list = res;
        updateTabCounts(container);
        var tickets = res.tickets || [];
        var nextKey = tickets.map(function (t) {
          return t.id + ':' + t.status + ':' + t.updatedAt;
        }).join('|');
        if (nextKey !== prevKey) {
          var listBox = container.querySelector('#ticket-list');
          var scrollTop = listBox ? listBox.scrollTop : 0;
          paintList(container);
          if (listBox) listBox.scrollTop = scrollTop;
        }
        var exists = tickets.some(function (t) { return t.id === state.selectedId; });
        if (state.selectedId && !exists) {
          state.selectedId = tickets.length ? tickets[0].id : '';
          state.detail = null;
          paintList(container);
          if (state.selectedId) return loadDetail(container, state.selectedId);
          paintDetail(container);
          return;
        }
        var selected = tickets.find(function (t) { return t.id === state.selectedId; });
        if (state.selectedId && selected && (selected.updatedAt || 0) > prevDetailUpdated) {
          return loadDetail(container, state.selectedId);
        }
      }).catch(function () { /* 静默，下一次轮询再试 */ }).then(function () { ticking = false; });
    }, 5000);
  }

  function paintList(container) {
    var list = (state.list && state.list.tickets) || [];
    var box = container.querySelector('#ticket-list');
    if (!list.length) {
      box.innerHTML = '<div class="empty-tip">' + (state.status === 'open' ? '没有待处理工单' : '没有已解决工单') + '</div>';
      return;
    }
    box.innerHTML = list.map(function (t) {
      var active = t.id === state.selectedId ? ' active' : '';
      return '<button type="button" class="ticket-item' + active + '" data-ticket="' + esc(t.id) + '">' +
        '<div class="ticket-item-head">' +
          '<span class="ticket-no">#' + esc(t.seq || '?') + '</span>' +
          '<span class="ticket-biz">' + esc(t.businessName) + '</span>' +
          '<span class="ticket-time">' + esc(fmtTime(t.updatedAt || t.createdAt)) + '</span>' +
        '</div>' +
        '<div class="ticket-q">' + esc(t.latestQuestion || t.question || '') + '</div>' +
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
    if (!box) return Promise.resolve();
    var seq = ++state.detailSeq;
    box.innerHTML = '<div class="empty-tip">加载中…</div>';
    return API.aiTicket(id).then(function (data) {
      if (seq !== state.detailSeq || state.selectedId !== id) return;
      state.detail = data;
      paintDetail(container);
    }).catch(function (error) {
      if (seq !== state.detailSeq || state.selectedId !== id) return;
      if (box.isConnected) box.innerHTML = '<div class="empty-tip">加载失败：' + esc(error.message) + '</div>';
    });
  }

  function paintDetail(container) {
    var box = container.querySelector('#ticket-detail');
    if (!box) return;
    var data = state.detail;
    if (!data || !data.ticket) {
      box.innerHTML = '<div class="empty-tip">选择左侧工单查看</div>';
      return;
    }
    var t = data.ticket;
    var isResolved = t.status === 'resolved';
    function replyHtml(n, count) {
      return '<div class="chat-turn chat-reply">' +
        '<div class="chat-u"><b>值班同学：</b>' + esc(n.text || '') +
          '<span class="chat-tag">人工回复' + (count > 1 ? ' ×' + count : '') + '</span></div>' +
        '<div class="chat-meta">' + esc(fmtTime(n.at)) + (n.byName ? ' · ' + esc(displayName(n.byName)) : '') + '</div>' +
        '</div>';
    }
    var events = (data.transcript || []).map(function (c) {
      var tag = c.source === 'faq' ? '预设' : (c.needHuman ? '已转人工' : '');
      return {
        at: c.createdAt || 0,
        html: '<div class="chat-turn">' +
          '<div class="chat-u"><b>用户：</b>' + esc(c.message || '') + '</div>' +
          '<div class="chat-a"><b>AI：</b>' + esc(c.answer || '') +
            (tag ? '<span class="chat-tag">' + tag + '</span>' : '') + '</div>' +
          '</div>',
      };
    });
    (t.notes || []).forEach(function (n) {
      if (n.type !== 'reply') return;
      events.push({
        at: n.at || 0,
        kind: 'reply',
        text: n.text || '',
        note: n,
        count: 1,
        html: replyHtml(n, 1),
      });
    });
    events.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    var compact = [];
    events.forEach(function (e) {
      var prev = compact[compact.length - 1];
      if (e.kind === 'reply' && prev && prev.kind === 'reply' && prev.text === e.text) {
        prev.count += 1;
        prev.html = replyHtml(prev.note, prev.count);
      } else {
        compact.push(e);
      }
    });
    var transcript = compact.map(function (e) { return e.html; }).join('') || '<div class="empty-tip">暂无对话记录</div>';

    box.innerHTML =
      '<div class="ticket-detail-head">' +
        '<div class="ticket-title-row">' +
          '<span class="ticket-no">工单 #' + esc(t.seq || '?') + '</span>' +
          '<span class="badge ' + (isResolved ? 'badge-ai-resolved' : 'badge-ai-pending') + '">' + (isResolved ? '已解决' : '待处理') + '</span>' +
          '<span class="ticket-biz">' + esc(t.businessName || t.business) + '</span>' +
          '<span class="ticket-time">' + esc(fmtTime(t.createdAt)) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="ticket-block"><div class="block-label">问题</div><div>' + esc(t.latestQuestion || t.question || '') + '</div></div>' +
      '<div class="ticket-block"><div class="block-label">对话记录</div><div class="transcript">' + transcript + '</div></div>' +
      (isResolved
        ? '<div class="ticket-actions"><button type="button" class="btn btn-sm" data-action="reopen">重新打开</button></div>'
        : '<div class="ticket-reply-box" id="ticket-reply-box">' +
            '<div class="block-label">回复顾客</div>' +
            '<div class="field"><textarea id="ticket-note-input" rows="3" placeholder="输入回复内容，Ctrl+Enter 发送"></textarea></div>' +
            '<div class="ticket-actions">' +
              '<button type="button" class="btn btn-primary" data-action="reply">发送回复</button>' +
              '<button type="button" class="btn" data-action="resolve">标记已解决</button>' +
            '</div>' +
            '<div class="ticket-reply-hint">回复会直接出现在顾客的 AI 店长对话里。</div>' +
          '</div>');

    box.querySelectorAll('[data-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (state.busy) return;
        var action = btn.getAttribute('data-action');
        var note = box.querySelector('#ticket-note-input');
        var text = note ? note.value.trim() : '';
        if (action === 'reply' && !text) {
          global.AdminApp.toast('请输入回复内容', true);
          if (note) note.focus();
          return;
        }
        var run = function () {
          var steps = [];
          var loadingText = '处理中…';
          var doneMsg = '';
          if (action === 'reply') {
            steps.push({ action: 'reply', payload: { text: text } });
            loadingText = '发送中…';
            doneMsg = '已发送，顾客约 2 秒内收到';
          } else if (action === 'resolve') {
            if (text) steps.push({ action: 'reply', payload: { text: text } });
            steps.push({ action: 'resolve' });
            loadingText = text ? '发送并解决…' : '处理中…';
            doneMsg = text ? '已发送并解决' : '已解决';
          } else if (action === 'reopen') {
            steps.push({ action: 'reopen' });
            loadingText = '打开中…';
            doneMsg = '已重新打开';
          } else {
            return;
          }
          var oldText = btn.textContent;
          btn.disabled = true;
          btn.textContent = loadingText;
          state.busy = true;
          runSteps(t.id, steps).then(function () {
            state.busy = false;
            global.AdminApp.toast(doneMsg);
            if (action === 'resolve') {
              state.selectedId = '';
              state.detail = null;
            } else if (action === 'reopen') {
              state.status = 'open';
              state.selectedId = t.id;
              state.detail = null;
            }
            return render(container);
          }).catch(function (error) {
            state.busy = false;
            global.AdminApp.toast(error.message || '操作失败', true);
            if (document.body.contains(btn)) {
              btn.disabled = false;
              btn.textContent = oldText;
            }
          });
        };
        if (action === 'resolve') {
          global.AdminApp.confirm('标记已解决',
            text ? '输入框里还有没发送的回复，确认后先发给顾客再解决。' : '确认这条工单已经处理完？',
            text ? '发送并解决' : '确认解决').then(function (ok) {
            if (ok) run();
          });
          return;
        }
        run();
      });
    });

    var replyInput = box.querySelector('#ticket-note-input');
    if (replyInput) {
      replyInput.addEventListener('keydown', function (event) {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          var replyBtn = box.querySelector('[data-action="reply"]');
          if (replyBtn && !replyBtn.disabled) replyBtn.click();
        }
      });
    }
  }

  function runSteps(id, steps) {
    var index = 0;
    var next = function () {
      if (index >= steps.length) return Promise.resolve();
      var step = steps[index++];
      return API.aiTicketAction(id, step.action, step.payload || {}).then(next);
    };
    return next();
  }

  global.Pages = global.Pages || {};
  global.Pages.handoff = { render: render };
})(window);