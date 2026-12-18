/**
 * 人工工单工作台：查看 AI 转人工工单、对话记录、认领、填写处理记录、结单/重开。
 */
(function (global) {
  'use strict';
  var API = global.API;
  var esc = global.Utils.escapeHtml;
  var displayName = global.Utils.displayName || function (v) { return String(v || ''); };
  var state = {
    status: 'open',
    business: '',
    selectedId: '',
    detail: null,
    meta: null,
    list: null,
    container: null,
    busy: false,
    detailSeq: 0,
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

  function fmtReason(reason) {
    if (!reason) return '—';
    if (reason === 'ai_fallback') return 'AI 回答不确定，需人工确认';
    if (reason === 'faq_uncertain') return '预设答案标注需确认';
    if (reason === 'loop_repeat') return 'AI 连续重复同一回答，自动转人工';
    if (reason.indexOf('keyword:') === 0) return '命中关键词：' + reason.slice(8);
    return reason;
  }

  var listTimer = null;

  function updateBadge(n) {
    var badge = document.getElementById('handoff-badge');
    if (!badge) return;
    var count = Number(n) || 0;
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.className = 'nav-badge' + (count > 0 ? '' : ' hidden');
  }

  function countsText() {
    var c = (state.list && (state.list.filteredCounts || state.list.counts)) || {};
    return (state.business ? '当前业务 · ' : '全部业务 · ') +
      '未读 ' + esc((state.list && state.list.unreadCount) || 0) +
      ' · 待认领 ' + esc(c.pending || 0) +
      ' · 处理中 ' + esc(c.processing || 0) +
      ' · 已解决 ' + esc(c.resolved || 0);
  }

  function updateCounts(container) {
    var el = container.querySelector('.ticket-counts');
    if (el) el.innerHTML = countsText();
  }

  function render(container) {
    state.container = container;
    if (listTimer) { clearInterval(listTimer); listTimer = null; }
    return Promise.all([API.aiMeta(), API.aiTickets(state.status, state.business)]).then(function (res) {
      state.meta = res[0];
      state.list = res[1];
      updateBadge(state.list.unreadCount);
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
          '<span class="page-desc">AI 不确定，或命中退款、投诉、挂机、找人工等关键词时自动转人工；工单按 #编号 排，点开后未读自动清零，回复会同步到顾客 AI 店长页</span></div>' +
        '<div class="toolbar">' +
          '<div class="field-inline"><label>状态</label><select id="ticket-status">' + statusOptions + '</select></div>' +
          '<div class="field-inline"><label>业务</label><select id="ticket-biz">' + bizOptions + '</select></div>' +
          '<button type="button" class="btn btn-sm" id="ticket-refresh">刷新</button>' +
          '<span class="ticket-counts">' + countsText() + '</span>' +
        '</div>' +
        '<div class="workbench">' +
          '<div class="card ticket-list-card"><div class="card-head"><span class="card-title">工单列表</span></div><div id="ticket-list" class="ticket-list"></div></div>' +
          '<div class="card ticket-detail-card"><div class="card-head"><span class="card-title">工单详情</span></div><div id="ticket-detail" class="ticket-detail"><div class="empty-tip">选择左侧工单查看对话与处理</div></div></div>' +
        '</div>';

      if (!state.selectedId && state.list.tickets.length) {
        var firstUnread = state.list.tickets.find(function (t) { return t.unread; });
        state.selectedId = (firstUnread || state.list.tickets[0]).id;
      }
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
      if (input && input.value.trim()) return; // 正在写回复时不打断
      ticking = true;
      var prevKey = ((state.list && state.list.tickets) || []).map(function (t) {
        return t.id + ':' + t.status + ':' + t.updatedAt + ':' + (t.unread ? 1 : 0);
      }).join('|');
      API.aiTickets(state.status, state.business).then(function (res) {
        if (!container.isConnected) return;
        var prevDetailUpdated = state.detail && state.detail.ticket ? (state.detail.ticket.updatedAt || 0) : 0;
        var nextKey = (res.tickets || []).map(function (t) {
          return t.id + ':' + t.status + ':' + t.updatedAt + ':' + (t.unread ? 1 : 0);
        }).join('|');
        state.list = res;
        updateBadge(res.unreadCount);
        updateCounts(container);
        if (nextKey !== prevKey) {
          var listBox = container.querySelector('#ticket-list');
          var scrollTop = listBox ? listBox.scrollTop : 0;
          paintList(container);
          if (listBox) listBox.scrollTop = scrollTop;
        }
        var selected = (res.tickets || []).find(function (t) { return t.id === state.selectedId; });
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
      box.innerHTML = '<div class="empty-tip">当前没有符合条件的工单</div>';
      return;
    }
    box.innerHTML = list.map(function (t) {
      var active = t.id === state.selectedId ? ' active' : '';
      var unread = t.unread ? ' unread' : '';
      return '<button type="button" class="ticket-item' + active + unread + '" data-ticket="' + esc(t.id) + '">' +
        '<div class="ticket-item-head"><span class="ticket-no">工单 #' + esc(t.seq || '?') + '</span>' +
          '<span class="badge ' + statusClass(t.status) + '">' + esc(statusText(t.status)) + '</span>' +
          (t.unread ? '<span class="ticket-unread"><i></i>未读</span>' : '') +
          '<span class="ticket-biz">' + esc(t.businessName) + '</span>' +
          '<span class="ticket-time">' + esc(fmtTime(t.updatedAt || t.createdAt)) + '</span></div>' +
        '<div class="ticket-q">' + esc(t.latestQuestion || t.question || '') + '</div>' +
        '<div class="ticket-meta">' +
          (t.assigneeName ? '负责：' + esc(displayName(t.assigneeName)) : '未认领') +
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
    if (!box) return Promise.resolve();
    var seq = ++state.detailSeq;
    box.innerHTML = '<div class="empty-tip">加载中…</div>';
    return API.aiTicket(id).then(function (data) {
      if (seq !== state.detailSeq || state.selectedId !== id) return;
      state.detail = data;
      if (typeof data.unreadCount === 'number') {
        if (state.list) state.list.unreadCount = data.unreadCount;
        updateBadge(data.unreadCount);
        updateCounts(container);
      }
      if (state.list && state.list.tickets) {
        var item = state.list.tickets.find(function (t) { return t.id === id; });
        if (item && item.unread) {
          item.unread = false;
          paintList(container);
        }
      }
      paintDetail(container);
    }).catch(function (error) {
      if (seq !== state.detailSeq || state.selectedId !== id) return;
      if (box.isConnected) box.innerHTML = '<div class="empty-tip">加载失败：' + esc(error.message) + '</div>';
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
    function replyHtml(n, count) {
      return '<div class="chat-turn chat-reply">' +
        '<div class="chat-u"><b>值班同学：</b>' + esc(n.text || '') +
          '<span class="chat-tag">人工回复' + (count > 1 ? ' ×' + count : '') + '</span></div>' +
        '<div class="chat-meta">' + esc(fmtTime(n.at)) + (n.byName ? ' · ' + esc(displayName(n.byName)) : '') + '</div>' +
        '</div>';
    }
    var events = (data.transcript || []).map(function (c) {
      var html = '<div class="chat-turn">' +
        '<div class="chat-u"><b>用户：</b>' + esc(c.message || '') + '</div>' +
        '<div class="chat-a"><b>AI：</b>' + esc(c.answer || '') +
          '<span class="chat-tag">' + esc(c.source === 'faq' ? '预设' : (c.needHuman ? '已转人工' : 'AI')) + '</span></div>' +
        '</div>';
      return { at: c.createdAt || 0, html: html };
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
    var internalNotes = (t.notes || []).filter(function (n) { return n.type !== 'reply'; });
    var notes = internalNotes.map(function (n) {
      return '<div class="ticket-note"><div class="note-head">' + esc(displayName(n.byName || n.byAccount || '')) + ' · ' + esc(fmtTime(n.at)) +
        ' · 内部备注</div><div>' + esc(n.text || '') + '</div></div>';
    }).join('');
    var sources = (t.sources || []).map(function (s) {
      return '<span class="source-chip">' + esc(s.title || s.question || s.type || '来源') + '</span>';
    }).join('');
    var isResolved = t.status === 'resolved';
    var mine = global.AdminApp && global.AdminApp.getUser ? global.AdminApp.getUser() : null;
    var isAssignee = mine && t.assigneeId === mine.id;

    box.innerHTML =
      '<div class="ticket-detail-head">' +
        '<div class="ticket-title-row"><span class="ticket-no">工单 #' + esc(t.seq || '?') + '</span> ' +
          '<span class="badge ' + statusClass(t.status) + '">' + esc(statusText(t.status)) + '</span> ' +
          '<span class="ticket-biz">' + esc(t.businessName || t.business) + '</span></div>' +
        '<div class="ticket-meta">' + esc(fmtTime(t.createdAt)) + ' · ' +
          (t.assigneeName ? '负责：' + esc(displayName(t.assigneeName)) + (isAssignee ? '（我）' : '') : '未认领') + '</div>' +
      '</div>' +
      '<div class="ticket-block"><div class="block-label">用户问题</div><div>' + esc(t.question || '') + '</div></div>' +
      (t.latestQuestion && t.latestQuestion !== t.question
        ? '<div class="ticket-block"><div class="block-label">最新追问</div><div>' + esc(t.latestQuestion) + '</div></div>' : '') +
      '<div class="ticket-block"><div class="block-label">AI 回答</div><div class="ticket-answer">' + esc(t.aiAnswer || '') + '</div>' +
        (sources ? '<div class="source-row">来源：' + sources + '</div>' : '') + '</div>' +
      '<div class="ticket-block"><div class="block-label">转人工原因</div><div>' + esc(fmtReason(t.reason)) + '</div></div>' +
      '<div class="ticket-block"><div class="block-label">对话记录</div><div class="transcript">' + transcript + '</div></div>' +
      (isResolved
        ? '<div class="ticket-actions"><button type="button" class="btn btn-sm" data-action="reopen">重新打开</button></div>'
        : '<div class="ticket-reply-box" id="ticket-reply-box">' +
            '<div class="block-label">回复顾客</div>' +
            '<div class="field"><textarea id="ticket-note-input" rows="3" placeholder="输入要回复给顾客的内容，点击「发送回复」或按 Ctrl+Enter 发送"></textarea></div>' +
            '<div class="ticket-actions">' +
              (!isAssignee || t.status === 'pending' ? '<button type="button" class="btn btn-primary" data-action="claim">' + (t.status === 'pending' ? '认领并回复' : '转入我处理') + '</button>' : '') +
              '<button type="button" class="btn' + (isAssignee && t.status !== 'pending' ? ' btn-primary' : '') + '" data-action="reply"' + (t.status === 'pending' ? ' disabled' : '') + '>发送回复</button>' +
              '<button type="button" class="btn btn-sm" data-action="note">加内部备注</button>' +
              '<button type="button" class="btn btn-sm btn-danger" data-action="resolve">标记已解决</button>' +
            '</div>' +
            '<div class="ticket-reply-hint">' + (t.status === 'pending' ? '可直接输入内容后点「认领并回复」，会一次完成认领和发送；' : '') + '发送后顾客的 AI 店长页约 2 秒内自动收到；个人微信需另行联系。</div>' +
          '</div>') +
      (notes ? '<div class="ticket-block"><div class="block-label">内部备注（顾客看不到）</div><div class="notes">' + notes + '</div></div>' : '');

    // 认领成功或打开自己处理中的工单：轻微滚动让回复框露出来并聚焦，别把上下文滚走
    if (!isResolved && t.status === 'processing' && isAssignee) {
      var input = box.querySelector('#ticket-note-input');
      if (input) {
        input.focus();
        if (input.scrollIntoView) input.scrollIntoView({ block: 'nearest' });
      }
    }

    box.querySelectorAll('[data-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (state.busy) return;
        var action = btn.getAttribute('data-action');
        var note = box.querySelector('#ticket-note-input');
        var text = note ? note.value.trim() : '';
        if ((action === 'reply' || action === 'note') && !text) {
          global.AdminApp.toast(action === 'reply' ? '请先填写要回复给顾客的内容' : '请先填写内部备注内容', true);
          if (note) note.focus();
          return;
        }
        var run = function () {
          var steps = [];
          var doneMsg = '';
          var loadingText = '处理中…';
          if (action === 'claim') {
            steps.push({ action: 'claim' });
            if (text) steps.push({ action: 'reply', payload: { text: text } });
            doneMsg = text ? '已认领并发送，顾客 AI 店长页约 2 秒内收到' : '已认领，请直接在回复框输入';
            loadingText = text ? '认领并发送…' : '认领中…';
          } else if (action === 'reply') {
            steps.push({ action: 'reply', payload: { text: text } });
            doneMsg = '已发送，顾客 AI 店长页约 2 秒内收到';
            loadingText = '发送中…';
          } else if (action === 'note') {
            steps.push({ action: 'note', payload: { text: text } });
            doneMsg = '内部备注已保存';
            loadingText = '保存中…';
          } else if (action === 'resolve') {
            if (text) steps.push({ action: 'reply', payload: { text: text } });
            steps.push({ action: 'resolve' });
            doneMsg = text ? '已发送并解决工单' : '工单已解决';
            loadingText = text ? '发送并解决…' : '处理中…';
          } else if (action === 'reopen') {
            steps.push({ action: 'reopen' });
            doneMsg = '工单已重新打开';
          } else {
            return;
          }
          var oldText = btn.textContent;
          btn.disabled = true;
          btn.textContent = loadingText;
          doSequence(container, t.id, steps, doneMsg).then(function (ok) {
            state.busy = false;
            if (!ok && document.body.contains(btn)) {
              btn.disabled = false;
              btn.textContent = oldText;
            }
          });
        };
        if (action === 'resolve') {
          var hasText = !!text;
          global.AdminApp.confirm('标记已解决',
            hasText ? '输入框里还有没发送的回复，确认后会先发给顾客，再把工单标记为已解决。' : '确认这条工单已经处理完成？',
            hasText ? '发送并解决' : '确认解决').then(function (ok) {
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
          var claimBtn = box.querySelector('[data-action="claim"]');
          var replyBtn = box.querySelector('[data-action="reply"]');
          if (t.status === 'pending' && claimBtn) claimBtn.click();
          else if (replyBtn && !replyBtn.disabled) replyBtn.click();
        }
      });
    }
  }

  function doSequence(container, id, steps, doneMsg) {
    if (state.busy) return Promise.resolve(false);
    state.busy = true;
    var index = 0;
    var noteEl = container.querySelector('#ticket-note-input');
    var next = function () {
      if (index >= steps.length) {
        global.AdminApp.toast(doneMsg);
        return render(container).then(function () { return true; }).catch(function () { return true; });
      }
      var step = steps[index++];
      return API.aiTicketAction(id, step.action, step.payload || {}).then(function () {
        if ((step.action === 'reply' || step.action === 'note') && noteEl) noteEl.value = '';
        return next();
      });
    };
    return next().catch(function (error) {
      global.AdminApp.toast(error.message || '操作失败', true);
      return false;
    });
  }

  global.Pages = global.Pages || {};
  global.Pages.handoff = { render: render };
})(window);