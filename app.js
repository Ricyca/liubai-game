/* 《留白》前端 — 无框架单页应用 */
(function () {
  'use strict';

  const DOMAIN_NAMES = { career: '事业', relation: '关系', creation: '创作', public: '公共' };
  const ROLE_NAMES = { linwan: '林晚', chenmo: '陈默', surui: '苏芮', zhouming: '周明', akai: '阿凯', wangayi: '王阿姨' };

  const app = {
    view: null, code: null, pid: null, es: null, busy: false, connection: 'idle',
    landMsg: null, joinCode: '', lastName: '',
    lastSnapshotAt: 0, lastDataTime: 0, pollMode: false, pollInFlight: false,
    ui: { help: false, sheet: null, bottomShown: false, useAI: false },
  };
  window.app = app;

  const $app = document.getElementById('app');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let toastTimer = null;
  function toast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 降级 */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  /* ───────────── 会话 ───────────── */

  function seatKey(code) { return 'liubai_seat_' + code; }
  function loadSeat(code) { try { return localStorage.getItem(seatKey(code)); } catch (e) { return null; } }
  function saveSeat(code, pid) { try { localStorage.setItem(seatKey(code), pid); } catch (e) { /* 忽略 */ } }

  function startSession(code, pid) {
    app.code = code; app.pid = pid; app.view = null; app.connection = 'connecting';
    app.lastSnapshotAt = Date.now(); app.lastDataTime = 0; app.pollMode = false; app.pollInFlight = false;
    saveSeat(code, pid);
    const url = new URL(location.href);
    url.searchParams.set('room', code);
    history.replaceState(null, '', url.toString());
    if (app.es) { try { app.es.close(); } catch (e) {} }
    const es = new EventSource('/api/events?code=' + encodeURIComponent(code) + '&pid=' + encodeURIComponent(pid));
    app.es = es;
    es.onopen = () => { app.connection = 'online'; if (app.view) render(); };
    es.onmessage = (e) => {
      let data;
      try { data = JSON.parse(e.data); } catch (err) { return; }
      if (data && data.type === 'snapshot') {
        app.lastSnapshotAt = Date.now();
        app.pollMode = false; // SSE 有数据了，停掉轮询兜底
        onSnapshot(data);
      }
    };
    es.onerror = async () => {
      if (app.es !== es) return;
      app.connection = 'reconnecting';
      if (!app.view) render();
      // 如果座位已失效（服务器重启且无持久化 / 房间过期），回到首页
      try {
        const r = await fetch('/api/room?code=' + encodeURIComponent(code) + '&pid=' + encodeURIComponent(pid));
        if (r.status === 404) {
          try { es.close(); } catch (e) {}
          if (app.es === es) leaveToLanding('这个房间已失效了，可以重新创建一个。');
        }
      } catch (e) { /* 离线，等自动重连 */ }
    };
    render();
  }

  function onSnapshot(data) {
    if (!data || data.evicted || data.type !== 'snapshot') return;
    if (data.time && app.lastDataTime && data.time < app.lastDataTime) return; // 丢弃迟到的旧快照
    app.lastDataTime = data.time || Date.now();
    app.lastSnapshotAt = Date.now();
    app.view = data;
    app.connection = 'online';
    app.busy = false;
    render();
  }

  function leaveToLanding(msg) {
    if (app.es) { try { app.es.close(); } catch (e) {} }
    app.es = null; app.view = null; app.code = null; app.pid = null;
    app.lastSnapshotAt = 0; app.lastDataTime = 0; app.pollMode = false; app.pollInFlight = false;
    app.ui.help = false; app.ui.sheet = null; app.ui.bottomShown = false;
    app.landMsg = msg || null;
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(null, '', url.toString());
    renderLanding();
  }

  async function api(path, body) {
    try {
      const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      let j = {};
      try { j = await r.json(); } catch (e) {}
      if (!r.ok || j.error) { toast(j.error || '操作失败'); return null; }
      return j;
    } catch (e) { toast('网络出错了，再试一次'); return null; }
  }

  async function op(name, fields) {
    if (app.busy) return null;
    app.busy = true;
    const r = await api('/api/action', Object.assign({ code: app.code, pid: app.pid, op: name }, fields || {}));
    if (r) {
      if (app.ui.sheet) app.ui.sheet = null;
      // 等下一次 snapshot 把 busy 复位；保底 3 秒
      setTimeout(() => { app.busy = false; }, 3000);
      if (app.view) render();
    } else {
      app.busy = false;
    }
    return r;
  }

  /* ───────────── 首页 ───────────── */

  function landingHTML() {
    const joinCode = app.joinCode || '';
    return `
    <div class="landing">
      <div class="land-hero">
        <div class="land-eyebrow">AI 时代的人生存游戏</div>
        <h1 class="land-title">留白</h1>
        <p class="land-tag">AI 什么都能替你做，<br>除了做人。</p>
      </div>
      <div class="land-card">
        <label class="field-label" for="nameInput">你的名字</label>
        <input id="nameInput" class="input" maxlength="10" autocomplete="off" placeholder="给自己起个名字" value="${esc(app.lastName || '')}">
        <button class="btn btn-primary btn-lg btn-block" onclick="app.createRoom()">创建房间</button>
        <div class="land-or"><span>已经有房间码？</span></div>
        <div class="join-row">
          <input id="codeInput" class="input code-input" maxlength="4" autocapitalize="characters" autocomplete="off" placeholder="房间码" value="${esc(joinCode)}" oninput="this.value=this.value.toUpperCase()">
          <button class="btn btn-ghost" onclick="app.joinRoom()">加入房间</button>
        </div>
        ${app.landMsg ? `<p class="land-msg">${esc(app.landMsg)}</p>` : ''}
        <p class="land-note">3—5 人 · 各用手机 · 一局约 60 分钟</p>
      </div>
      <div class="land-help">
        <button class="text-btn" onclick="app.openHelp()">第一次玩？先看 30 秒玩法 →</button>
      </div>
      <div class="land-foot">
        <p class="land-quote">“赢家不是任务最多的人，而是最像人的人。”</p>
        <p class="land-credit">留白 · LIUBAI ｜ 概念设计 v2.0</p>
      </div>
      ${app.ui.help ? helpHTML() : ''}
    </div>`;
  }

  function renderLanding() {
    $app.innerHTML = landingHTML();
  }

  app.createRoom = async function () {
    if (app.busy) return;
    const el = document.getElementById('nameInput');
    const name = el ? el.value.trim() : '';
    if (!name) { toast('先给自己起个名字'); if (el) el.focus(); return; }
    app.busy = true;
    const r = await api('/api/create', { name });
    app.busy = false;
    if (r && r.code) { app.lastName = name; app.landMsg = null; startSession(r.code, r.playerId); }
  };

  app.joinRoom = async function () {
    if (app.busy) return;
    const nameEl = document.getElementById('nameInput');
    const codeEl = document.getElementById('codeInput');
    const name = nameEl ? nameEl.value.trim() : '';
    const code = codeEl ? codeEl.value.trim().toUpperCase() : '';
    if (!name) { toast('先给自己起个名字'); if (nameEl) nameEl.focus(); return; }
    if (!code) { toast('请输入房间码'); if (codeEl) codeEl.focus(); return; }
    app.busy = true;
    const r = await api('/api/join', { name, code });
    app.busy = false;
    if (r && r.code) { app.lastName = name; app.landMsg = null; startSession(r.code, r.playerId); }
  };

  /* ───────────── 通用组件 ───────────── */

  function topbar(right) {
    return `
    <header class="topbar">
      <div class="brand"><span class="brand-cn">留白</span><span class="brand-en">LIUBAI</span></div>
      <div class="top-right">${right || ''}<button class="icon-btn" onclick="app.openHelp()" aria-label="玩法说明">?</button></div>
    </header>`;
  }

  function kickerLine(text) { return `<div class="kicker">${esc(text)}</div>`; }

  function phaseTracker(g) {
    const order = ['event', 'tide', 'action', 'settlement'];
    const idx = g.phase === 'event' ? 0 : g.phase === 'tide' ? 1 : g.phase === 'action' ? 2 : 3;
    const names = ['时代事件', 'AI 潮涨', '玩家行动', '结算'];
    return `<div class="phase-track">${names.map((n, i) => `
      <div class="pt ${i === idx ? 'active' : ''} ${i < idx ? 'done' : ''}"><i></i><span>${n}</span></div>`).join('')}</div>`;
  }

  function cityPanel(g) {
    return `
    <section class="city">
      <div class="city-top">
        <div class="conc">
          <div class="conc-label">人类浓度</div>
          <div class="conc-num"><b>${g.concentration}</b><i>/10</i></div>
        </div>
        <div class="ai-total"><span>AI 总值</span><b>${g.aiTotal}</b></div>
      </div>
      <div class="conc-bar"><div class="conc-fill" style="width:${g.concentration * 10}%"></div></div>
      <div class="tracks">
        ${g.ai.map(d => `
          <div class="track ${d.flooded ? 'flooded' : ''} ${d.value >= 5 && !d.flooded ? 'critical' : ''}">
            <div class="track-head">
              <span class="track-name">${esc(d.name)}</span>
              <span class="track-flags">${d.guard ? '<span class="badge guard">护栏</span>' : ''}${d.flooded ? '<span class="badge flood">淹没</span>' : (d.value >= 5 ? '<span class="badge warn">临界</span>' : '')}</span>
            </div>
            <div class="pips">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= d.value ? 'on' : ''}"></i>`).join('')}</div>
          </div>`).join('')}
      </div>
    </section>`;
  }

  function statusStrip(g) {
    const bits = [];
    if (g.platform) bits.push(`<button class="platform-chip" onclick="app.openSheet('platform')"><span class="pc-label">AI 平台</span><b>${esc(g.platform.name)}</b><span class="pc-tag">${esc(g.platform.tag)}</span><span class="pc-more">规则 ›</span></button>`);
    else bits.push(`<div></div>`);
    if (g.winter) bits.push(`<span class="flag-chip cold">AI 寒冬生效中 · AI 代做人味 −1</span>`);
    if (g.aiFrozen) bits.push(`<span class="flag-chip cold">本轮 AI 停止生效</span>`);
    if (g.actionPenalty) bits.push(`<span class="flag-chip">本轮行动 −${g.actionPenalty}</span>`);
    return `<div class="status-strip">${bits.join('')}</div>`;
  }

  /* ───────────── 提示区：决定 / 投票 / 轮次 ───────────── */

  function decisionHTML(g) {
    const d = g.decision;
    const opts = d.iAmWaiting && d.options ? d.options : [];
    return `
    <section class="prompt prompt-decision">
      <div class="kicker">需要你选择</div>
      <h2 class="prompt-q">${esc(d.question)}</h2>
      ${d.iAmWaiting ? `<div class="choice-list">${opts.map(o => `
        <button class="choice-btn" onclick="app.decide('${esc(o.value)}')"><b>${esc(o.label)}</b>${o.hint ? `<span>${esc(o.hint)}</span>` : ''}</button>`).join('')}</div>`
        : `<p class="waiting">等待 ${d.waitingNames.map(esc).join('、')} 选择…</p>`}
    </section>`;
  }

  function voteHTML(g) {
    const v = g.vote, ev = g.event;
    if (!ev) return '';
    let body = '';
    if (v.stage === 'open') {
      if (v.myChoice) {
        body = `<div class="voted-tag">你已投给 <b>${v.myChoice === 'A' ? 'A' : 'B'}</b>${v.myAI ? '（AI 代投）' : ''}</div>
                <p class="waiting">等待其他人投票 · ${v.votedCount} / ${v.total}</p>`;
      } else {
        body = `
        <div class="vote-opts">
          <button class="vote-btn" onclick="app.vote('A')"><span class="vt">A</span><span class="vt-text">${esc(ev.optionA)}</span></button>
          <button class="vote-btn" onclick="app.vote('B')"><span class="vt">B</span><span class="vt-text">${esc(ev.optionB)}</span></button>
        </div>
        ${v.canUseAI ? `<label class="ai-vote"><input type="checkbox" ${app.ui.useAI ? 'checked' : ''} onchange="app.ui.useAI=this.checked"><span>让 AI 替我投票 <em>（民意平台：本轮你的亲自任务 −1 人味）</em></span></label>` : ''}
        <p class="hint center">已投 ${v.votedCount} / ${v.total} 人 · 同时亮牌，不记名过程</p>`;
      }
    } else if (v.stage === 'tie') {
      body = `
        <div class="tie-counts"><span class="tie-a">A · ${v.counts.A}</span><span class="tie-vs">平</span><span class="tie-b">B · ${v.counts.B}</span></div>
        <p class="waiting">平票。由${v.tieDecider.isMe ? '<b>你</b>' : `<b>${esc(v.tieDecider.name)}</b>`}来决定这一票。</p>
        ${v.tieDecider.isMe ? `<div class="vote-opts">
          <button class="vote-btn" onclick="app.tie('A')"><span class="vt">A</span><span class="vt-text">${esc(ev.optionA)}</span></button>
          <button class="vote-btn" onclick="app.tie('B')"><span class="vt">B</span><span class="vt-text">${esc(ev.optionB)}</span></button>
        </div>` : ''}`;
    } else {
      body = `<div class="vote-result"><span class="vr-kicker">全桌选择</span><b>${v.chosen === 'A' ? 'A' : 'B'}</b><span>${esc(v.counts ? `A ${v.counts.A} · B ${v.counts.B}` : '')}</span></div>`;
    }
    return `
    <section class="prompt prompt-vote">
      <div class="kicker">公共事件 · 全桌投票</div>
      <h2 class="prompt-q">《${esc(ev.title)}》</h2>
      <p class="scene">${esc(ev.scene)}</p>
      ${body}
    </section>`;
  }

  function turnHTML(g, v) {
    if (g.phase !== 'action') return '';
    if (g.canAct) {
      return `<section class="turn-banner mine"><span class="turn-dot"></span><div><b>轮到你了</b><span>还剩 ${g.myActions} 个行动 · 先看看下面的人生清单</span></div></section>`;
    }
    if (g.turn) {
      return `<section class="turn-banner"><span class="turn-dot"></span><div><b>等待 ${esc(g.turn.name)} 行动</b><span>还剩 ${g.turn.remaining} 个行动</span></div>${v.isHost ? '<button class="link-btn" onclick="app.hostSkip()">房主：跳过 TA 的剩余行动</button>' : ''}</section>`;
    }
    return '';
  }

  function eventCardHTML(g) {
    const ev = g.event;
    if (!ev) return '';
    return `
    <section class="event-card ${ev.kind} ${ev.resolved ? 'resolved' : ''}">
      <div class="card-kicker"><span>${esc(ev.kindName)}</span>${ev.resolved ? '<em>已结算</em>' : ''}</div>
      <h3>《${esc(ev.title)}》</h3>
      <p class="scene">${esc(ev.scene)}</p>
      ${ev.kind === 'public'
        ? `<div class="ab-lines"><div class="ab-line"><span class="ab-tag">A</span><p>${esc(ev.optionA)}</p></div><div class="ab-line"><span class="ab-tag b">B</span><p>${esc(ev.optionB)}</p></div></div>`
        : `<p class="event-effect">${esc(ev.text || '')}</p>`}
    </section>`;
  }

  function tideCardHTML(g) {
    const t = g.tide;
    if (!t) return '';
    return `
    <section class="tide-card">
      <div class="card-kicker"><span>本轮潮汐</span></div>
      <div class="tide-row"><h3>《${esc(t.title)}》</h3><span class="tide-rise">${t.domainNames.map(esc).join(' · ')} 各 +1</span></div>
      <p class="tide-text">${esc(t.text)}</p>
      ${g.peekTide ? `<div class="peek-reveal">👁 ${esc(g.peekTide.by)} 用「守护」看到了它 · 人类浓度 −1</div>` : ''}
    </section>`;
  }

  /* ───────────── 我的面板 / 任务卡 ───────────── */

  function myPanelHTML(g) {
    const m = g.me;
    const shown = app.ui.bottomShown || m.violated;
    return `
    <section class="panel me-panel">
      <div class="me-id">
        <div class="kicker">你扮演</div>
        <h2 class="me-role">${esc(m.role.name)} <small>${esc(m.role.title)}</small></h2>
        <p class="ability">${esc(m.role.ability)}</p>
      </div>
      <div class="stats">
        <div class="stat hum"><span>人性</span><div><b>${m.humanity}</b><i>/6</i></div></div>
        <div class="stat rel"><span>关系</span><div><b>${m.relations}</b><i>/5</i></div></div>
        <div class="stat flav"><span>人味</span><div><b>${m.flavor}</b></div></div>
        <div class="stat blank"><span>留白</span><div><b>${m.blank}</b><i>个</i></div></div>
      </div>
      ${m.hollow ? `<div class="warn-inline">你现在是空心人：每轮只有 1 个行动，且不能亲自做任务。等别人用「连接」把你恢复至 2 人性。</div>` : ''}
      <button class="bottomline ${m.violated ? 'broken' : ''} ${shown ? 'shown' : ''}" onclick="app.toggleBottom()">
        ${shown ? `
          <span class="bl-kicker">${m.violated ? '底线已破' : '你的底线'} · ${esc(m.bottomLine.domainName)}</span>
          <b class="bl-name">「${esc(m.bottomLine.name)}」</b>
          <span class="bl-motto">${esc(m.bottomLine.motto)}</span>
          ${m.violated ? `<span class="bl-trigger">${esc(m.bottomLine.trigger)}</span>` : '<span class="bl-tip">在这${esc(m.bottomLine.domainName)}领域让 AI 代做 → 违线 −2 人味；守住 +2</span>'}
        ` : `
          <span class="bl-hidden"><b>底线卡</b><small>只有你能看 · 轻触翻开</small></span>
        `}
      </button>
      ${m.peek ? `<div class="peek-box">〔提问〕下一张潮汐是 <b>《${esc(m.peek.title)}》</b>：${m.peek.domains.map(d => DOMAIN_NAMES[d]).join('、')} 各 +1。${esc(m.peek.text)}</div>` : ''}
    </section>`;
  }

  function taskCardHTML(g, t, opts) {
    opts = opts || {};
    const draft = !!opts.draft;
    const card = t.card;
    const done = t.done;
    const miaoFirst = g.platform && g.platform.id === 'miaohui' && g.me && !g.me.flags.miaohui;
    const aiCostNow = miaoFirst ? 0 : t.aiActions;
    let actions = '';
    if (draft) {
      actions = `<button class="btn btn-ghost btn-block" onclick="app.discard('${t.uid}')">弃掉这张</button>`;
    } else if (g.canAct && !done) {
      actions = `
        <div class="task-actions">
          <button class="btn btn-self" onclick="app.doTask('self','${t.uid}')">亲自${t.progress > 0 ? '继续' : '做'} · ${t.selfRemaining} 行动${t.selfRelations ? ' + ' + t.selfRelations + ' 关系' : ''}</button>
          <button class="btn btn-ai" onclick="app.doTask('ai','${t.uid}')">AI 代做 · ${aiCostNow === 0 ? '0 行动' : aiCostNow + ' 行动'}</button>
        </div>`;
    }
    return `
    <article class="task-card domain-${card.domain} ${done ? 'done' : ''} ${t.flooded ? 'flooded' : ''}">
      <div class="task-top">
        <span class="domain-pill">${esc(card.domainName)}</span>
        <span class="tier-pill">${esc(card.tierName)}</span>
        ${t.flooded ? '<span class="badge flood">已淹没</span>' : ''}
        ${done ? `<span class="done-stamp ${t.doneMode === 'self' ? 'self' : 'ai'}">已完成 · ${t.doneMode === 'self' ? '亲自' : 'AI 代做'}</span>` : ''}
      </div>
      <h3 class="task-name">${esc(card.name)}</h3>
      <p class="task-flavor">${esc(card.flavor)}</p>
      ${(!done && t.progress > 0) ? `<div class="progress-line"><span>已投入 ${t.progress} / ${t.selfActionsTotal} 行动</span><div class="progress-bar"><i style="width:${Math.round(t.progress / t.selfActionsTotal * 100)}%"></i></div></div>` : ''}
      <div class="paths">
        <div class="path self">
          <div class="path-head"><span class="path-tag">亲自</span><span class="path-cost">${t.selfRemaining} 行动${t.selfRelations ? ' + ' + t.selfRelations + ' 关系' : ''}</span></div>
          <div class="path-effect">+${t.selfFlavor} 人味${t.selfHumanity ? ' · 人性 +' + t.selfHumanity : ''}${t.selfConcentration ? ' · 浓度 +' + t.selfConcentration : ''}</div>
        </div>
        <div class="path ai">
          <div class="path-head"><span class="path-tag">AI 代做</span><span class="path-cost">${aiCostNow} 行动</span></div>
          <div class="path-effect">+${t.aiFlavor} 人味 · ${esc(card.domainName)} AI +${t.aiAI} · 人性 −${t.aiHumanity}</div>
        </div>
      </div>
      ${actions}
    </article>`;
  }

  /* ───────────── 其他行动 ───────────── */

  function moreActionsHTML(g) {
    if (g.phase !== 'action' && !g.canPeekTide) return '';
    const dis = g.canAct ? '' : 'disabled';
    const m = g.me;
    return `
    <section class="panel more-panel">
      <h2 class="section-title">其他行动</h2>
      <p class="hint">${g.canAct ? '每个行动消耗 1 个行动点；抵抗和换题还要 1 个关系。' : (g.phase === 'action' ? '还没轮到你。' : '')}</p>
      <div class="more-grid">
        <button class="more-btn" ${dis} onclick="app.openSheet('connect')"><b>连接</b><span>1 行动 · 关系 +1，救人</span></button>
        <button class="more-btn" ${dis} onclick="app.openSheet('resist')"><b>抵抗</b><span>1 行动 + 1 关系</span></button>
        <button class="more-btn" ${dis} onclick="app.blank()"><b>留白</b><span>1 行动 · 人性 +1</span></button>
        <button class="more-btn" ${dis} onclick="app.openSheet('swap')"><b>换题</b><span>1 行动 + 1 关系</span></button>
        ${g.platform && g.platform.id === 'banban' ? `<button class="more-btn special" ${dis || (m.flags.companion ? 'disabled' : '')} onclick="app.companion()"><b>AI 陪伴</b><span>伴伴 · 1 行动 · 人性 +1</span></button>` : ''}
        ${g.canPeekTide ? `<button class="more-btn special" onclick="app.peekTide()"><b>守护 · 看潮汐</b><span>看下一张 · 浓度 −1</span></button>` : ''}
      </div>
    </section>`;
  }

  /* ───────────── 同桌 / 日志 ───────────── */

  function othersHTML(g) {
    const others = g.players.filter(p => !p.isMe);
    if (!others.length) return '';
    return `
    <section class="others">
      <h2 class="section-title">同桌的人</h2>
      <div class="others-list">
        ${others.map(p => `
        <div class="player-card ${p.hollow ? 'hollow' : ''} ${p.online ? '' : 'offline'} ${g.turn && g.turn.pid === p.id ? 'acting' : ''}">
          <div class="pc-head"><b>${esc(p.name)}</b>${p.hollow ? '<span class="badge hollow">空心人</span>' : ''}${p.violated ? '<span class="badge broken">底线已破</span>' : ''}${p.online ? '' : '<span class="offline-tag">离线</span>'}</div>
          <div class="pc-role">${esc(p.roleName)} · ${esc(p.roleTitle)}</div>
          <div class="pc-stats"><span>人性 <b>${p.humanity}</b></span><span>关系 <b>${p.relations}</b></span><span>人味 <b>${p.flavor}</b></span><span>留白 <b>${p.blank}</b></span></div>
          <ul class="pc-tasks">${p.tasks.map(t => `<li class="${t.done ? 'done ' + t.doneMode : ''}">${t.done ? (t.doneMode === 'self' ? '✓' : '⚡') : '·'} ${esc(t.name)}</li>`).join('')}</ul>
          <div class="pc-ability">${esc(p.roleAbility)}</div>
        </div>`).join('')}
      </div>
    </section>`;
  }

  function logHTML(g) {
    const items = g.log.slice().reverse();
    if (!items.length) return '';
    return `
    <section class="logbox">
      <h2 class="section-title">这一局</h2>
      <ul class="loglist">
        ${items.map(l => `<li class="log ${esc(l.kind)}">${esc(l.text)}</li>`).join('')}
      </ul>
    </section>`;
  }

  /* ───────────── 对局页面 ───────────── */

  function gameHTML(v) {
    const g = v.game;
    return `
    ${topbar(`<span class="conn-dot ${app.connection === 'online' ? 'on' : ''}" title="连接状态"></span>`)}
    <div class="wrap game">
      ${app.connection !== 'online' ? `<div class="reconnect-bar">正在重新连接…</div>` : ''}
      <div class="round-line"><span class="kicker">第 ${g.round} / ${g.roundsTotal} 轮</span>${phaseTracker(g)}</div>
      ${cityPanel(g)}
      ${statusStrip(g)}
      ${g.decision ? decisionHTML(g) : ''}
      ${g.vote && g.event && !g.event.resolved ? voteHTML(g) : ''}
      ${turnHTML(g, v)}
      ${eventCardHTML(g)}
      ${tideCardHTML(g)}
      ${myPanelHTML(g)}
      <section class="my-tasks">
        <div class="section-head"><h2 class="section-title">我的人生清单</h2><span class="hint">3 张 · 同一张只能完成一次</span></div>
        ${g.me.tasks.map(t => taskCardHTML(g, t)).join('')}
      </section>
      ${moreActionsHTML(g)}
      ${othersHTML(g)}
      ${logHTML(g)}
      <div class="game-foot">留白 · AI 什么都能替你做，除了做人。</div>
    </div>
    ${app.ui.sheet ? sheetHTML(g) : ''}`;
  }

  function draftHTML(v) {
    const g = v.game;
    const me = g.me;
    const doneCount = g.players.filter(p => p.tasks.length === 3).length;
    return `
    ${topbar('')}
    <div class="wrap draft">
      <section class="draft-head">
        <div class="kicker">开局 · 选人生清单</div>
        <h1>留下 3 张，<br>这就是你的人生清单</h1>
        <p>每人抽 4 张人生任务。选一张放回牌堆底，剩下 3 张陪你过完这一局。</p>
      </section>
      ${me.tasks.length === 4
        ? `<p class="hint center">从下面 4 张里，弃掉 1 张</p><div class="draft-list">${me.tasks.map(t => taskCardHTML(g, t, { draft: true })).join('')}</div>`
        : `<section class="waiting-card"><div class="kicker">已选定</div><h2>你的人生清单</h2><p>${doneCount} / ${g.players.length} 人已选好</p><div class="draft-list">${me.tasks.map(t => taskCardHTML(g, t, {})).join('')}</div><ul class="draft-status">${g.players.map(p => `<li class="${p.tasks.length === 3 ? 'ok' : ''}">${esc(p.name)}${p.tasks.length === 3 ? ' ✓ 已选定' : ' … 还在选'}</li>`).join('')}</ul></section>`}
    </div>
    ${app.ui.help ? helpHTML() : ''}`;
  }

  /* ───────────── 结算页 ───────────── */

  function resultRow(s, r) {
    return `
    <div class="result-row ${r.winners.includes(s.pid) ? 'winner' : ''}">
      <div class="rr-top">
        <div><b>${esc(s.name)}</b><span class="rr-role">${esc(ROLE_NAMES[s.roleId] || '')}</span></div>
        <div class="rr-total">${s.total}<small>分</small></div>
      </div>
      <div class="rr-break">
        <span>人味 ${s.flavor}</span><span>人性 ${s.humanity}</span><span>留白 ${s.blankPts}${s.blankToken > 5 ? '（满）' : ''}</span><span>底线 ${s.linePts > 0 ? '+2' : '−2'}</span><span>清单 ${s.listPts > 0 ? '+3' : s.listPts < 0 ? '−3' : '0'}</span><span>浓度 ${s.concMod > 0 ? '+1' : s.concMod < 0 ? '−1' : '0'}</span>
      </div>
      ${!s.eligible ? `<div class="rr-ineligible">不满足获胜条件：${s.hollow ? '空心人' : '人性低于 2'}</div>` : ''}
    </div>`;
  }

  function resultHTML(v) {
    const g = v.game, r = g.result;
    const scored = r.kind === 'scored';
    const winners = r.scores.filter(s => r.winners.includes(s.pid));
    return `
    ${topbar('')}
    <div class="wrap result">
      <section class="ending-card ${scored ? '' : 'fail'}">
        <div class="ending-kicker">${scored ? '终局' : '终局 · 立即结束'}</div>
        <h1 class="ending-title">${esc(r.ending.title)}</h1>
        <p class="ending-desc">${esc(r.ending.desc)}</p>
        <div class="ending-meta"><span>人类浓度 ${r.concentration}</span><span>AI 总值 ${r.aiTotal}</span><span>第 ${r.round} / ${r.roundsTotal} 轮</span></div>
      </section>
      ${scored
        ? (winners.length
          ? `<div class="winner-banner">${winners.map(s => esc(s.name)).join('、')} 获胜</div>`
          : `<div class="winner-banner none">没有人满足获胜条件（需人性 ≥2，且不是空心人）</div>`)
        : `<div class="winner-banner none">${r.kind === 'allHollow' ? '所有人同时空洞——没有人获胜' : '城市失守——没有人获胜'}</div>`}
      <section class="panel result-panel">
        <h2 class="section-title">每个人的“人味”</h2>
        ${r.scores.map(s => resultRow(s, r)).join('')}
        <p class="hint">计分：人味 + 人性 + 留白（≤5）+ 底线（±2）+ 人生清单（全亲自 +3 / 全 AI −3）+ 浓度修正（≥9 +1，≤3 −1）。</p>
      </section>
      <div class="result-actions">
        ${v.isHost ? `<button class="btn btn-primary btn-lg btn-block" onclick="app.rematch()">再来一局</button>` : `<p class="waiting">等待房主再开一局…</p>`}
        <button class="btn btn-ghost btn-block" onclick="app.exportResult()">复制战报</button>
        <button class="btn btn-text btn-block" onclick="app.leave()">离开房间</button>
      </div>
      ${app.ui.help ? helpHTML() : ''}
    </div>`;
  }

  /* ───────────── 大厅 ───────────── */

  function lobbyHTML(v) {
    const L = v.lobby;
    const me = L.players.find(p => p.isMe);
    return `
    ${topbar('')}
    <div class="wrap lobby">
      <section class="room-hero">
        <div class="kicker">房间码 · 告诉同学</div>
        <div class="room-code">${esc(v.code)}</div>
        <div class="room-tools">
          <button class="btn btn-ghost btn-sm" onclick="app.copyCode()">复制房间码</button>
          <button class="btn btn-ghost btn-sm" onclick="app.copyLink()">复制邀请链接</button>
        </div>
        <p class="room-count"><b>${L.players.length}</b> / 5 人在座${L.players.length < 3 ? ` · 还差 ${3 - L.players.length} 人开局` : ''}</p>
      </section>

      <section class="panel">
        <h2 class="section-title">在座的人</h2>
        <ul class="lobby-players">
          ${L.players.map(p => `
          <li class="${p.online ? '' : 'offline'}">
            <span class="online-dot ${p.online ? 'on' : ''}"></span>
            <span class="lp-name">${esc(p.name)}</span>
            ${p.isMe ? '<span class="tag you">你</span>' : ''}${p.isHost ? '<span class="tag host">房主</span>' : ''}
            ${p.roleTitle ? `<span class="lp-role">${esc(p.roleName)} · ${esc(p.roleTitle)}</span>` : '<span class="lp-role muted">还没选角色</span>'}
            ${(v.isHost && !p.isMe) ? `<button class="x-btn" onclick="app.kick('${p.id}')" aria-label="移出">×</button>` : ''}
          </li>`).join('')}
        </ul>
        ${L.players.length < 3 ? '<p class="hint">至少 3 人才能开始。把链接发给同学吧。</p>' : ''}
      </section>

      <section class="panel">
        <h2 class="section-title">选一个“人”</h2>
        <p class="hint">每个角色是一种面对 AI 的姿态。${me && me.roleId ? `你已选 <b>${esc(me.roleName)}</b>，可以改。` : '选一个人——或者交给随机。'}</p>
        <div class="role-grid">
          ${L.roles.map(r => `
          <button class="role-opt ${r.takenByMe ? 'selected' : ''}" ${(r.takenBy && !r.takenByMe) ? 'disabled' : ''} onclick="app.chooseRole('${r.id}')">
            <div class="ro-head"><b>${esc(r.name)}</b><span>${esc(r.title)}</span></div>
            <div class="ro-ability">${esc(r.ability)}</div>
            <div class="ro-foot">${r.takenByMe ? '✓ 你已选' : (r.takenBy ? '已被 ' + esc(r.takenBy) + ' 选走' : esc(r.play))}</div>
          </button>`).join('')}
        </div>
        <button class="btn btn-ghost btn-sm" onclick="app.randomRole()">随机一个</button>
      </section>

      <section class="panel">
        <h2 class="section-title">本局设置</h2>
        <div class="seg">
          <button class="${L.rounds === 6 ? 'on' : ''}" ${v.isHost ? '' : 'disabled'} onclick="app.setRounds(6)">标准 · 6 轮<small>约 60—75 分钟</small></button>
          <button class="${L.rounds === 4 ? 'on' : ''}" ${v.isHost ? '' : 'disabled'} onclick="app.setRounds(4)">体验 · 4 轮<small>约 40 分钟</small></button>
        </div>
        ${v.isHost
          ? `<button class="btn btn-primary btn-lg btn-block" ${L.canStart ? '' : 'disabled'} onclick="app.startGame()">${L.canStart ? '开始游戏' : '还差人（至少 3 人）'}</button><p class="hint center">没选角色的人会自动分配；开局时揭晓本局的 AI 平台。</p>`
          : `<p class="waiting">等待房主开始游戏…</p>`}
      </section>
      <p class="lobby-foot">开局后每人抽 4 张人生任务、留下 3 张；秘密抽 1 张底线卡。AI 平台在开局时揭晓。</p>
    </div>
    ${app.ui.help ? helpHTML() : ''}`;
  }

  /* ───────────── 底部抽屉（行动选择） ───────────── */

  function sheetHTML(g) {
    const s = app.ui.sheet;
    if (!s) return '';
    let title = '', body = '';
    if (s.type === 'connect') {
      const blocked = g.platform.id === 'banban' && g.me.flags.companion;
      title = '连接一个人';
      const targets = g.players.filter(p => !p.isMe);
      body = `
        <p class="sheet-hint">花 1 个行动。双方各 +1 关系（上限 5）；两人中人性较低的那个 +1 人性；空心人恢复至 2 人性。</p>
        ${blocked ? '<div class="warn-inline">本轮你已经用过「伴伴」AI 陪伴，不能使用“连接”。</div>' : ''}
        <div class="choice-list">
          ${targets.map(p => `<button class="target-btn" ${blocked ? 'disabled' : ''} onclick="app.playPayload({type:'connect',targetId:'${p.id}'})">
            <b>${esc(p.name)}</b>${p.hollow ? '<span class="badge hollow">空心人</span>' : ''}
            <span>人性 ${p.humanity} · 关系 ${p.relations} · ${esc(p.roleTitle)}</span>
          </button>`).join('')}
        </div>`;
    } else if (s.type === 'resist') {
      title = '抵抗：用 1 行动 + 1 关系';
      const d = g.ai;
      body = `
        <p class="sheet-hint">三选一。用社交资本换公共空间。</p>
        <div class="resist-block"><div class="rb-head">移除 1 个 AI</div>
          <div class="resist-opts">${d.map(x => `<button class="resist-btn" ${x.flooded || x.value <= 0 ? 'disabled' : ''} onclick="app.playPayload({type:'resist',kind:'remove',domain:'${x.key}'})"><b>${esc(x.name)}</b><span>${x.flooded ? '已淹没' : 'AI ' + x.value}</span></button>`).join('')}</div>
        </div>
        <div class="resist-block"><div class="rb-head">放 1 个护栏 <em>抵消该领域下一次 AI 增加</em></div>
          <div class="resist-opts">${d.map(x => `<button class="resist-btn" ${x.flooded || x.guard ? 'disabled' : ''} onclick="app.playPayload({type:'resist',kind:'guard',domain:'${x.key}'})"><b>${esc(x.name)}</b><span>${x.flooded ? '已淹没' : x.guard ? '已有护栏' : '可放'}</span></button>`).join('')}</div>
        </div>
        <button class="choice-btn" onclick="app.playPayload({type:'resist',kind:'conc'})"><b>人类浓度 +1</b><span>立即让城市喘一口气</span></button>`;
    } else if (s.type === 'swap') {
      title = '换题';
      const eligible = g.me.tasks.filter(t => !t.done && t.progress === 0);
      body = `
        <p class="sheet-hint">花 1 行动 + 1 关系：弃掉一张未开始的任务，抽一张新的。已投入行动的任务不能换。</p>
        <div class="choice-list">
          ${eligible.length ? eligible.map(t => `<button class="target-btn" onclick="app.playPayload({type:'swap',uid:'${t.uid}'})"><b>${esc(t.card.name)}</b><span>${esc(t.card.domainName)} · ${esc(t.card.tierName)}</span></button>`).join('') : '<p class="waiting">没有可以换的任务了。</p>'}
        </div>`;
    } else if (s.type === 'aiConfirm') {
      const t = g.me.tasks.find(x => x.uid === s.uid);
      if (!t) return '';
      title = '让 AI 代做《' + t.card.name + '》';
      body = `
        <p class="sheet-hint">陈默的「抗算法」：每轮第一次 AI 代做，可以弃 1 个关系，抵消这次的人性损失。</p>
        <div class="confirm-box">
          <div><span>这一次 AI 代做</span><b>+${t.aiFlavor} 人味 · ${esc(t.card.domainName)} AI +${t.aiAI} · 人性 −${t.aiHumanity}</b></div>
        </div>
        <div class="choice-list">
          <button class="choice-btn" onclick="app.aiWithOffset('${t.uid}', true)"><b>弃 1 关系，抵消人性损失</b><span>关系 ${g.me.relations} → ${g.me.relations - 1}；人性不变</span></button>
          <button class="choice-btn" onclick="app.aiWithOffset('${t.uid}', false)"><b>不抵消，正常承受</b><span>人性 −${t.aiHumanity}</span></button>
        </div>`;
    } else if (s.type === 'platform') {
      title = g.platform.name + ' · ' + g.platform.tag;
      body = `
        <div class="platform-detail">
          <div class="pd-row"><span class="pd-label">诱惑</span><p>${esc(g.platform.lure)}</p></div>
          <div class="pd-row"><span class="pd-label">代价</span><p>${esc(g.platform.cost)}</p></div>
        </div>
        <p class="sheet-hint">六张平台卡，六种“方便”的面孔。它们必须真的有用，否则选择没有重量。</p>`;
    }
    return `
    <div class="sheet-backdrop" onclick="app.closeSheet()">
      <div class="sheet" onclick="event.stopPropagation()">
        <div class="sheet-head"><h3>${esc(title)}</h3><button class="modal-x" onclick="app.closeSheet()" aria-label="关闭">×</button></div>
        <div class="sheet-body">${body}</div>
      </div>
    </div>`;
  }

  /* ───────────── 帮助 ───────────── */

  function helpHTML() {
    return `
    <div class="overlay" onclick="app.closeHelp()">
      <div class="modal help" onclick="event.stopPropagation()">
        <button class="modal-x" onclick="app.closeHelp()" aria-label="关闭">×</button>
        <div class="kicker">玩法速览</div>
        <h2 class="modal-title">30 秒看懂《留白》</h2>
        <p class="help-lead">3—5 人 · 每人一个“人” · 一份只属于你的人生清单（3 张任务）· 6 轮（体验版 4 轮）。<br><b>赢家不是任务最多的人，而是最像人的人。</b></p>
        <div class="help-block">
          <h4>每轮四步</h4>
          <ol class="help-list">
            <li><b>时代事件</b>：翻 1 张事件卡。公共事件全桌投票（同时亮牌，平票由人性最低者裁决）；日常事件立即结算。</li>
            <li><b>AI 潮涨</b>：翻 1 张潮汐卡，两个领域各 +1 AI。到 5 格只是“临界”——<b>本轮结算时仍在 5 格才真正淹没</b>。</li>
            <li><b>玩家行动</b>：从首玩家起，顺时针，每人 2 个行动。</li>
            <li><b>结算</b>：① 淹没 → ② 反噬 → ③ 空心 → ④ 终局。</li>
          </ol>
        </div>
        <div class="help-block">
          <h4>六个行动</h4>
          <table class="help-table">
            <tr><td><b>亲自做任务</b></td><td>按任务卡支付行动与关系，得人味与人性。</td></tr>
            <tr><td><b>AI 代做</b></td><td>更快，得人味少；目标领域 +1 AI、人性 −1（大事 −2）。</td></tr>
            <tr><td><b>连接</b></td><td>1 行动：双方各 +1 关系；人性较低者 +1 人性；空心人恢复至 2。</td></tr>
            <tr><td><b>抵抗</b></td><td>1 行动 + 1 关系：移 1 AI／浓度 +1／放 1 护栅。</td></tr>
            <tr><td><b>留白</b></td><td>1 行动，什么也不做：人性 +1（上限 6），留白标记 +1（最多计 5 分）。</td></tr>
            <tr><td><b>换题</b></td><td>1 行动 + 1 关系：弃 1 张任务抽 1 张新的。</td></tr>
          </table>
        </div>
        <div class="help-block">
          <h4>三档任务</h4>
          <table class="help-table">
            <tr><td><b>小事</b></td><td>亲自 1 行动 → 2 人味　｜　AI 1 行动 → 1 人味、+1 AI、人性 −1</td></tr>
            <tr><td><b>正事</b></td><td>亲自 2 行动 +1 关系 → 3 人味、人性 +1　｜　AI 1 行动 → 1 人味、+1 AI、人性 −1</td></tr>
            <tr><td><b>大事</b></td><td>亲自 3 行动 +2 关系 → 5 人味、人性 +2、浓度 +1　｜　AI 2 行动 → 2 人味、+2 AI、人性 −2</td></tr>
          </table>
        </div>
        <div class="help-block">
          <h4>会输吗？</h4>
          <p class="help-p">人性归零 → 成为<b>空心人</b>（每轮只有 1 个行动，不能亲自做任务；被「连接」可恢复至 2 人性）。<br>领域淹没 → 人类浓度 −2，该领域本局不可恢复。<br><b>人类浓度归零，或全员同时空心 → 全体失败。</b></p>
        </div>
        <div class="help-block">
          <h4>怎么赢</h4>
          <p class="help-p">总分 = 人味 + 人性（每点 1）+ 留白（每标记 1，上限 5）+ 底线（守住 +2／破了 −2）+ 人生清单（3 张全亲自 +3／全 AI −3）+ 浓度修正（≥9 全体 +1 人味；≤3 全体 −1）。</p>
          <p class="help-p">最高分获胜，但必须 <b>人性 ≥2 且不是空心人</b>。平局依次比人性、留白数量。</p>
        </div>
        <details class="help-details">
          <summary>电子版细则（设计案未明说处，点开看）</summary>
          <ul class="help-rules">
            <li>大事亲自需要 3 行动，而每轮只有 2 个：多出的行动可以<b>跨轮累计进度</b>，进度会保留；关系在完成时支付。</li>
            <li>护栏抵消该领域<b>下一次任意数值</b>的 AI 增加；每个领域最多 1 个。已淹没的领域不能放护栏、不能移除 AI、AI 锁定 5。</li>
            <li>淹没领域的 AI 代做，人性损失固定为 <b>−2</b>（覆盖档位）；亲自做任务行动 +1。</li>
            <li>连接时若双方人性相同：<b>两人各 +1 人性</b>。被连接的空心人恢复至 2 并解除空心。</li>
            <li>「全民」：每轮开始所有玩家 +1 关系，潮汐阶段额外 +1 AI 计入关系领域。</li>
            <li>「民意」的 AI 代投会随机选 A 或 B；使用后，你本轮亲自完成的每个任务少 1 人味。</li>
            <li>「守护」的查看是公开的，全桌都能看到下一张潮汐；每轮一次，不消耗行动。</li>
            <li>王阿姨的「热饭」不解除空心状态；只有「连接」可以救人。</li>
            <li>反噬抽几张由<b>触发时</b>的 AI 总值决定（≥12 抽 1，≥16 抽 2）；牌堆抽完会洗回。</li>
            <li>《比赛判罚》《校园讲座》两张事件已为线上改写（申诉成功取消本次事业 AI +1；讲座条件改为亲自完成过公共任务）。</li>
            <li>首玩家＝房主，每轮顺时针传递；3 人局人类浓度 +1。城市卡 / 成就卡 v1 未启用。</li>
            <li>投票平局：若最低人性并列 → 由首玩家裁决。</li>
          </ul>
        </details>
        <button class="btn btn-primary btn-block" onclick="app.closeHelp()">知道了，开始玩</button>
      </div>
    </div>`;
  }

  /* ───────────── 渲染 ───────────── */

  function render() {
    const v = app.view;
    if (!v) { renderLanding(); return; }
    const sy = window.scrollY || 0;
    if (v.status === 'lobby') {
      $app.innerHTML = lobbyHTML(v);
    } else if (v.game) {
      const g = v.game;
      if (g.phase === 'ended' && g.result) $app.innerHTML = resultHTML(v);
      else if (g.phase === 'draft') $app.innerHTML = draftHTML(v);
      else $app.innerHTML = gameHTML(v);
    } else {
      $app.innerHTML = lobbyHTML(v);
    }
    window.scrollTo(0, sy);
  }

  /* ───────────── 动作 ───────────── */

  app.openHelp = function () { app.ui.help = true; if (app.view) render(); else renderLanding(); };
  app.closeHelp = function () { app.ui.help = false; if (app.view) render(); else renderLanding(); };
  app.toggleBottom = function () { app.ui.bottomShown = !app.ui.bottomShown; render(); };
  app.openSheet = function (type) { app.ui.sheet = { type }; render(); };
  app.closeSheet = function () { app.ui.sheet = null; render(); };

  app.copyCode = async function () { if (await copyText(app.view.code)) toast('房间码已复制：' + app.view.code); else toast('复制失败，请手动记下房间码'); };
  app.copyLink = async function () { const link = location.origin + '/?room=' + app.view.code; if (await copyText(link)) toast('邀请链接已复制，发给同学吧'); else toast('复制失败：' + link); };

  app.chooseRole = function (rid) { op('chooseRole', { roleId: rid }); };
  app.randomRole = function () { op('randomRole'); };
  app.setRounds = function (n) { op('setRounds', { rounds: n }); };
  app.kick = function (targetId) { op('kick', { targetId }); };
  app.startGame = function () { op('start'); };
  app.rematch = function () { op('rematch'); };

  app.discard = function (uid) { op('draft', { uid }); };
  app.vote = function (option) {
    const useAI = !!app.ui.useAI;
    app.ui.useAI = false;
    op('vote', { option, useAI });
  };
  app.tie = function (option) { op('tie', { option }); };
  app.decide = function (value) { op('decide', { value }); };
  app.playPayload = function (payload) { op('play', { payload }); };

  app.doTask = function (mode, uid) {
    const g = app.view && app.view.game;
    if (!g) return;
    if (mode === 'ai') {
      const m = g.me;
      if (m.role.id === 'chenmo' && !m.flags.chenmo && m.relations >= 1) {
        app.ui.sheet = { type: 'aiConfirm', uid };
        render();
        return;
      }
    }
    op('play', { payload: { type: mode, uid } });
  };
  app.aiWithOffset = function (uid, offset) { op('play', { payload: { type: 'ai', uid, offsetWithRelation: !!offset } }); };
  app.blank = function () { op('play', { payload: { type: 'blank' } }); };
  app.companion = function () { op('play', { payload: { type: 'companion' } }); };
  app.peekTide = function () { op('peek'); };
  app.hostSkip = function () { op('hostSkip'); };

  app.leave = function () {
    try { localStorage.removeItem(seatKey(app.code)); } catch (e) {}
    leaveToLanding(null);
  };

  app.exportResult = async function () {
    const v = app.view;
    if (!v || !v.game || !v.game.result) return;
    const r = v.game.result;
    const lines = [];
    lines.push('《留白》战报 · 房间 ' + v.code);
    lines.push('结局：' + r.ending.title + ' —— ' + r.ending.desc);
    lines.push('人类浓度 ' + r.concentration + ' ｜ AI 总值 ' + r.aiTotal + ' ｜ ' + r.round + '/' + r.roundsTotal + ' 轮');
    if (r.kind === 'scored') {
      const ws = r.scores.filter(s => r.winners.includes(s.pid)).map(s => s.name);
      lines.push(ws.length ? '获胜：' + ws.join('、') : '没有人满足获胜条件');
    } else {
      lines.push('全体失败');
    }
    lines.push('');
    for (const s of r.scores) {
      lines.push(`${s.name}：${s.total} 分（人味 ${s.flavor} · 人性 ${s.humanity} · 留白 ${s.blankPts} · 底线 ${s.linePts > 0 ? '+2' : '-2'} · 清单 ${s.listPts > 0 ? '+3' : s.listPts < 0 ? '-3' : '0'} · 浓度 ${s.concMod > 0 ? '+1' : s.concMod < 0 ? '-1' : '0'}）${s.eligible ? '' : ' · 不满足获胜条件'}`);
    }
    lines.push('');
    lines.push('赢家不是任务最多的人，而是最像人的人。');
    if (await copyText(lines.join('\n'))) toast('战报已复制');
    else toast('复制失败');
  };

  /* ───────────── 启动 ───────────── */

  function boot() {
    try { app.lastName = localStorage.getItem('liubai_name') || ''; } catch (e) {}
    const params = new URLSearchParams(location.search);
    const room = (params.get('room') || '').trim().toUpperCase();
    if (room) {
      app.joinCode = room;
      const pid = loadSeat(room);
      if (pid) { startSession(room, pid); return; }
    }
    renderLanding();
  }

  // 名称持久化
  document.addEventListener('input', (e) => {
    if (e.target && e.target.id === 'nameInput') {
      app.lastName = e.target.value;
      try { localStorage.setItem('liubai_name', app.lastName); } catch (err) {}
    }
  });

  window.addEventListener('beforeunload', () => { /* EventSource 会被自动关闭 */ });

  // 同步兜底：有些隧道/代理会缓冲 SSE（例如 Cloudflare quick tunnel）。
  // 如果 2.5 秒内没收到任何 SSE 快照，自动改为每 1.1 秒轮询 /api/room；SSE 恢复后再停。
  setInterval(async () => {
    if (!app.code || !app.pid) return;
    if (!app.pollMode) {
      if (Date.now() - app.lastSnapshotAt > 2500) app.pollMode = true;
      else return;
    }
    if (app.pollInFlight) return;
    app.pollInFlight = true;
    const code = app.code, pid = app.pid;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch('/api/room?code=' + encodeURIComponent(code) + '&pid=' + encodeURIComponent(pid), { signal: ctl.signal });
      if (r.ok) {
        const data = await r.json();
        if (app.code === code && app.pid === pid && data && data.type === 'snapshot') onSnapshot(data);
      } else if (r.status === 404 && app.code === code) {
        leaveToLanding('这个房间已失效了，可以重新创建一个。');
      }
    } catch (e) { /* 网络抖动，下一拍再试 */ }
    clearTimeout(timer);
    app.pollInFlight = false;
  }, 1100);

  boot();
})();
