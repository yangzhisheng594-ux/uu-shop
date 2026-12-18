/**
 * AI 店长页：在 UU优选运营后台里直接和 10 个业务 AI 店长对话。
 * 前端不保存任何模型/应用 Key，只调用同源后端 /api/ai/chat。
 */
(function (global) {
  'use strict';
  var API = global.API;
  var esc = global.Utils.escapeHtml;
  var SESSION_KEY = 'uu-ai-sessions-v1';
  var state = {
    meta: null,
    business: '',
    sessions: {},
    busy: false,
    history: {},
  };

  function loadSessions() {
    try {
      var raw = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (e) { return {}; }
  }

  function saveSessions() {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(state.sessions)); } catch (e) { /* 忽略 */ }
  }

  function currentBiz() {
    var list = (state.meta && state.meta.businesses) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === state.business) return list[i];
    }
    return list[0] || null;
  }

  function render(container) {
    return API.aiMeta().then(function (meta) {
      state.meta = meta;
      state.sessions = loadSessions();
      if (!state.business) {
        var firstEnabled = (meta.businesses || []).filter(function (b) { return b.enabled; })[0];
        state.business = (firstEnabled || meta.businesses[0] || {}).id || '';
      }

      var tabs = (meta.businesses || []).map(function (b) {
        var active = b.id === state.business ? ' active' : '';
        var off = b.enabled ? '' : ' disabled';
        return '<button type="button" class="ai-biz' + active + off + '" data-biz="' + esc(b.id) + '"' +
          (b.enabled ? '' : ' title="未配置 AI Key"') + '>' + esc(b.name) + '</button>';
      }).join('');

      container.innerHTML =
        '<div class="page-head"><h2>AI 店长</h2>' +
          '<span class="page-desc">' + esc(meta.count || 0) + '/' + esc(meta.businesses.length) + ' 个业务已接入 · 多轮会话由后端保存</span>' +
        '</div>' +
        '<div class="ai-layout">' +
          '<div class="card ai-side"><div class="card-body">' +
            '<div class="ai-side-title">业务</div>' +
            '<div class="ai-bizs" id="ai-bizs">' + tabs + '</div>' +
            '<p class="ai-tip">AI 回答只基于业务资料；查库存、查单、退款等以值班同学为准。</p>' +
          '</div></div>' +
          '<div class="card ai-chat">' +
            '<div class="ai-chat-head">' +
              '<div><div class="ai-chat-name" id="ai-biz-name"></div><div class="ai-chat-intro" id="ai-biz-intro"></div></div>' +
              '<button type="button" class="btn btn-sm" id="ai-reset">新会话</button>' +
            '</div>' +
            '<div class="ai-messages" id="ai-messages" aria-live="polite"></div>' +
            '<form class="ai-form" id="ai-form">' +
              '<textarea id="ai-input" rows="2" maxlength="1000" placeholder="输入问题，Enter 发送，Shift+Enter 换行"></textarea>' +
              '<button type="submit" class="btn btn-primary" id="ai-send">发送</button>' +
            '</form>' +
          '</div>' +
        '</div>';

      bind(container);
      paintConversation(container);
      paintBizHeader(container);
    });
  }

  function paintBizHeader(container) {
    var biz = currentBiz();
    var name = container.querySelector('#ai-biz-name');
    var intro = container.querySelector('#ai-biz-intro');
    var input = container.querySelector('#ai-input');
    var send = container.querySelector('#ai-send');
    if (name) name.textContent = biz ? biz.name + ' · AI 店长' : '暂无 AI 店长';
    if (intro) intro.textContent = biz ? (biz.intro || '') : '';
    if (input && biz) input.disabled = !biz.enabled;
    if (send && biz) send.disabled = !biz.enabled || state.busy;
    var tabs = container.querySelectorAll('.ai-biz');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-biz') === state.business);
    }
  }

  function messageNode(role, text, extraClass) {
    var row = document.createElement('div');
    row.className = 'ai-msg ' + role + (extraClass ? ' ' + extraClass : '');
    var bubble = document.createElement('div');
    bubble.className = 'ai-bubble';
    bubble.textContent = text;
    row.appendChild(bubble);
    return row;
  }

  function paintConversation(container) {
    var box = container.querySelector('#ai-messages');
    if (!box) return;
    box.innerHTML = '';
    var list = state.history[state.business] || [];
    if (!list.length) {
      var biz = currentBiz();
      var hint = document.createElement('div');
      hint.className = 'ai-empty';
      hint.textContent = biz ? '问' + biz.name + ' AI 店长，例如价格、流程、范围、准备什么。' : '暂无可用 AI 店长。';
      box.appendChild(hint);
      return;
    }
    list.forEach(function (item) { box.appendChild(messageNode(item.role, item.text, item.pending ? 'pending' : '')); });
    box.scrollTop = box.scrollHeight;
  }

  function scrollMessages(container) {
    var box = container.querySelector('#ai-messages');
    if (box) box.scrollTop = box.scrollHeight;
  }

  function send(container) {
    if (state.busy) return;
    var biz = currentBiz();
    var input = container.querySelector('#ai-input');
    var text = input ? input.value.trim() : '';
    if (!biz || !biz.enabled) return;
    if (!text) return;
    state.busy = true;
    var history = state.history[state.business] || (state.history[state.business] = []);
    history.push({ role: 'user', text: text });
    history.push({ role: 'assistant', text: '正在想…', pending: true });
    input.value = '';
    paintConversation(container);
    var sendBtn = container.querySelector('#ai-send');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '思考中…'; }

    API.aiChat({
      business: state.business,
      message: text,
      sessionId: state.sessions[state.business] || '',
    }).then(function (data) {
      if (data.sessionId) {
        state.sessions[state.business] = data.sessionId;
        saveSessions();
      }
      var pending = history[history.length - 1];
      if (pending && pending.pending) {
        pending.pending = false;
        var extra = '';
        if (data.source === 'faq') extra += '\n\n〔预设答案 · 常见问题〕';
        if (data.needHuman) extra += '\n\n〔已转人工' + (data.ticketId ? '：' + data.ticketId : '') + '，请到人工工单处理〕';
        pending.text = (data.answer || '（没有返回内容）') + extra;
      }
    }).catch(function (error) {
      var pending = history[history.length - 1];
      if (pending && pending.pending) {
        pending.pending = false;
        pending.role = 'error';
        pending.text = '发送失败：' + error.message;
      }
    }).then(function () {
      state.busy = false;
      if (!container.isConnected) return;
      paintConversation(container);
      scrollMessages(container);
      if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = '发送'; }
      if (input && !input.disabled) input.focus();
    });
  }

  function bind(container) {
    var tabs = container.querySelector('#ai-bizs');
    if (tabs) {
      tabs.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('.ai-biz') : null;
        if (!btn || btn.disabled || state.busy) return;
        state.business = btn.getAttribute('data-biz');
        paintBizHeader(container);
        paintConversation(container);
      });
    }
    var form = container.querySelector('#ai-form');
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        send(container);
      });
    }
    var input = container.querySelector('#ai-input');
    if (input) {
      input.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          send(container);
        }
      });
    }
    var reset = container.querySelector('#ai-reset');
    if (reset) {
      reset.addEventListener('click', function () {
        if (state.busy) return;
        delete state.sessions[state.business];
        saveSessions();
        state.history[state.business] = [];
        paintConversation(container);
      });
    }
  }

  global.Pages = global.Pages || {};
  global.Pages.ai = { render: render };
})(window);