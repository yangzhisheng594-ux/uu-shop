/**
 * AI 店长页：在 UU优选运营后台里直接和 10 个业务 AI 店长对话。
 * 前端不保存任何模型/应用 Key，只调用同源后端 /api/ai/chat。
 */
(function (global) {
  'use strict';
  var API = global.API;
  var esc = global.Utils.escapeHtml;
  var SESSION_KEY = 'uu-ai-sessions-v1';
  var HISTORY_KEY = 'uu-ai-history-v1';
  var replyTimer = null;
  var QUICK = {
    youxuan: ['UU优选是什么？', '多久能送到？', '我要退款'],
    shejie: ['华农宿舍保洁多少钱？', '要提前多久预约？', '清洁后不满意怎么办？'],
    ujidian: ['U绩点多少钱？', 'U绩点辅导是什么？', '能保证保研或不挂科吗？'],
    zulin: ['UU租赁租什么？', '押金多少、什么时候退？', '能租几天？可以延租吗？'],
    bookcycle: ['华农书循环怎么买书？', '书循环走快递吗？', '书循环要在哪付款？'],
    zhipin: ['狮山直聘是干嘛的？', '学生怎么投递岗位？', '招聘方让我交培训费，靠谱吗？'],
    mcn: ['友友校园能帮商家做什么？', '怎么合作？', '哪些合作不接？'],
    ziliao: ['资料哭是什么？', '资料哭支持哪些设备？', '资料哭的录音会上传吗？'],
    shuba: ['友友书吧在哪？营业到几点？', '书吧能打印吗？', '线报群怎么报单？'],
    youxiao: ['华农宿舍洗衣机怎么报修？', '校园卡丢了怎么办？', '华农成绩查询在哪？'],
  };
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

  function loadHistory() {
    try {
      var raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}');
      if (!raw || typeof raw !== 'object') return {};
      var out = {};
      Object.keys(raw).forEach(function (biz) {
        var list = Array.isArray(raw[biz]) ? raw[biz].filter(function (m) {
          return m && !m.pending && typeof m.text === 'string' &&
            (m.role === 'user' || m.role === 'assistant' || m.role === 'agent' || m.role === 'error');
        }).slice(-30) : [];
        var last = list[list.length - 1];
        if (last && last.role === 'user') list.push({ role: 'error', text: '上次回答中断了，可重新发送一次。' });
        out[biz] = list;
      });
      return out;
    } catch (e) { return {}; }
  }

  function saveHistory() {
    try {
      var out = {};
      Object.keys(state.history).forEach(function (biz) {
        out[biz] = (state.history[biz] || []).filter(function (m) { return !m.pending; }).slice(-30);
      });
      localStorage.setItem(HISTORY_KEY, JSON.stringify(out));
    } catch (e) { /* 忽略 */ }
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
      if (!Object.keys(state.history).length) state.history = loadHistory();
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
      startReplyPolling(container);
    });
  }

  function startReplyPolling(container) {
    if (replyTimer) { clearInterval(replyTimer); replyTimer = null; }
    var timerId = null;
    var inFlight = false;
    var tick = function () {
      if (!container.isConnected) {
        clearInterval(timerId);
        if (replyTimer === timerId) replyTimer = null;
        return;
      }
      var biz = state.business;
      var sessionId = state.sessions[biz] || '';
      if (!biz || !sessionId || inFlight) return;
      inFlight = true;
      API.aiReplies(biz, sessionId).then(function (data) {
        var replies = (data && data.replies) || [];
        if (!replies.length) return;
        var list = state.history[biz] || (state.history[biz] = []);
        var added = false;
        replies.forEach(function (r) {
          if (!r || !r.id || !r.text) return;
          if (list.some(function (m) { return m.replyId === r.id; })) return;
          list.push({ role: 'agent', text: r.text, replyId: r.id });
          added = true;
        });
        if (!added) return;
        saveHistory();
        if (state.business === biz && container.isConnected) {
          paintConversation(container);
          scrollMessages(container);
          if (global.AdminApp && global.AdminApp.toast) global.AdminApp.toast('值班同学回复了');
        }
      }).catch(function () { /* 轮询失败静默，不影响对话 */ }).then(function () {
        inFlight = false;
      });
    };
    timerId = setInterval(tick, 2000);
    replyTimer = timerId;
    tick();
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
    bubble.textContent = (role === 'agent' ? '值班同学：' : '') + text;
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
      var quickList = (biz && QUICK[biz.id]) || [];
      if (quickList.length) {
        var qtitle = document.createElement('div');
        qtitle.className = 'ai-quick-title';
        qtitle.textContent = '点一个示例问题，直接看回答效果';
        box.appendChild(qtitle);
        var qwrap = document.createElement('div');
        qwrap.className = 'ai-quick';
        quickList.forEach(function (q) {
          var qbtn = document.createElement('button');
          qbtn.type = 'button';
          qbtn.className = 'ai-quick-btn';
          qbtn.textContent = q;
          qbtn.setAttribute('data-quick', q);
          qbtn.disabled = state.busy || !biz.enabled;
          qwrap.appendChild(qbtn);
        });
        box.appendChild(qwrap);
      }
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
    var bizId = state.business;
    var history = state.history[bizId] || (state.history[bizId] = []);
    var pendingItem = { role: 'assistant', text: '正在想…', pending: true };
    history.push({ role: 'user', text: text });
    history.push(pendingItem);
    input.value = '';
    saveHistory();
    paintConversation(container);
    var sendBtn = container.querySelector('#ai-send');
    if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = '思考中…'; }

    API.aiChat({
      business: bizId,
      message: text,
      sessionId: state.sessions[bizId] || '',
    }).then(function (data) {
      if (data.sessionId) {
        state.sessions[bizId] = data.sessionId;
        saveSessions();
      }
      pendingItem.pending = false;
      var extra = '';
      if (data.source === 'faq') extra += '\n\n〔预设答案 · 常见问题〕';
      if (data.needHuman) extra += '\n\n〔已转人工' + (data.ticketNo ? ' · 工单 #' + data.ticketNo : '') + '，值班同学会在这里回复你〕';
      pendingItem.text = (data.answer || '（没有返回内容）') + extra;
      if (data.ticketId && global.AdminApp && global.AdminApp.refreshChrome) global.AdminApp.refreshChrome();
    }).catch(function (error) {
      pendingItem.pending = false;
      pendingItem.role = 'error';
      pendingItem.text = '发送失败：' + error.message;
      if (input && container.isConnected && !input.value && !input.disabled) input.value = text;
    }).then(function () {
      saveHistory();
      state.busy = false;
      if (!container.isConnected) return;
      paintConversation(container);
      scrollMessages(container);
      if (sendBtn) {
        var activeBiz = currentBiz();
        sendBtn.textContent = '发送';
        sendBtn.disabled = !(activeBiz && activeBiz.enabled);
      }
      if (input && !input.disabled) input.focus();
    });
  }

  function bind(container) {
    var msgBox = container.querySelector('#ai-messages');
    if (msgBox) msgBox.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.ai-quick-btn') : null;
      if (!btn || state.busy) return;
      var input = container.querySelector('#ai-input');
      if (!input || input.disabled) return;
      input.value = btn.getAttribute('data-quick') || '';
      send(container);
    });
    var tabs = container.querySelector('#ai-bizs');
    if (tabs) {
      tabs.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('.ai-biz') : null;
        if (!btn || btn.disabled || state.busy) return;
        state.business = btn.getAttribute('data-biz');
        paintBizHeader(container);
        paintConversation(container);
        startReplyPolling(container);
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
        if (event.isComposing || event.keyCode === 229) return;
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
        saveHistory();
        paintConversation(container);
      });
    }
  }

  global.Pages = global.Pages || {};
  global.Pages.ai = { render: render };
})(window);