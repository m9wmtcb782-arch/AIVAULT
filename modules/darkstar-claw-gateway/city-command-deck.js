/* 暗星 Claw 命令發布台（協作城）— 純附加模組
 * 由 aivault-town.html 在載入協作城內容後追加載入；只新增 DOM，不修改協作城既有元素、角色或功能。
 * 對接 DarkStar Claw Gateway（modules/darkstar-claw-gateway，PR #505）HTTP API：
 *   GET /api/status, GET /api/skills, POST /api/goals, GET /api/approvals,
 *   POST /api/approvals/:id, POST /api/heartbeat, GET /api/memory, GET /api/audit
 * 誠實原則：未連上 Gateway 時只顯示離線預覽，絕不假裝命令已送出或已執行。
 * Token 只存在記憶體與 sessionStorage，不寫入 localStorage、不硬編碼。
 */
(function () {
  "use strict";
  if (window.__darkstarClawCommandDeck) return;
  window.__darkstarClawCommandDeck = true;

  var DEFAULT_URL = "http://127.0.0.1:18789";
  var TOKEN_KEY = "darkstarClawDeckToken";
  var URL_KEY = "darkstarClawDeckUrl";
  var state = { connected: false, busy: false, url: DEFAULT_URL, token: "" };

  function ss(get, key, val) {
    try {
      if (get) return sessionStorage.getItem(key);
      if (val === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, val);
    } catch (_) {}
    return null;
  }

  var CSS = [
    "#darkstar-claw-command-deck{position:fixed;inset:0;z-index:2147483000;pointer-events:none;font-family:-apple-system,system-ui,'PingFang TC','Noto Sans TC',sans-serif;color:#e5e7eb}",
    "#darkstar-claw-command-deck *{box-sizing:border-box}",
    ".dscd-launch{position:fixed;right:12px;bottom:calc(env(safe-area-inset-bottom) + 14px);pointer-events:auto;border:1px solid #7c3aed;background:linear-gradient(135deg,#1e1b4b,#312e81);color:#ede9fe;border-radius:999px;padding:10px 16px;font-size:14px;font-weight:700;box-shadow:0 6px 20px rgba(30,27,75,.45);cursor:pointer;min-height:44px}",
    ".dscd-launch[hidden]{display:none}",
    ".dscd-panel{position:fixed;top:calc(env(safe-area-inset-top) + 52px);right:12px;bottom:12px;width:min(560px,calc(100vw - 24px));pointer-events:auto;display:flex;flex-direction:column;background:rgba(13,18,27,.96);border:1px solid #273244;border-radius:18px;box-shadow:0 18px 50px rgba(0,0,0,.55);overflow:hidden;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}",
    ".dscd-panel[hidden]{display:none}",
    ".dscd-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #273244;background:linear-gradient(90deg,#1e1b4b,#0d121b)}",
    ".dscd-head h2{margin:0;font-size:16px;font-weight:800;color:#ede9fe;flex:1}",
    ".dscd-x{border:1px solid #3b4660;background:#111827;color:#e5e7eb;border-radius:999px;width:36px;height:36px;font-size:16px;cursor:pointer}",
    ".dscd-body{overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;padding:12px 14px 18px}",
    ".dscd-sec{border:1px solid #1f2937;border-radius:14px;background:#0a0f17;padding:12px;margin:0 0 12px}",
    ".dscd-sec h3{margin:0 0 8px;font-size:14px;color:#c4b5fd;font-weight:700}",
    ".dscd-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
    ".dscd-field{display:flex;flex-direction:column;gap:4px;flex:1 1 200px;min-width:0;font-size:12px;color:#9ca3af}",
    ".dscd-field input,.dscd-goal{width:100%;border:1px solid #334155;background:#060a12;color:#f1f5f9;border-radius:10px;padding:10px;font-size:16px;min-height:44px}",
    ".dscd-goal{min-height:96px;resize:vertical;font-family:inherit;line-height:1.5}",
    ".dscd-btn{border:1px solid #3b4660;background:#1f2937;color:#f1f5f9;border-radius:10px;padding:10px 14px;font-size:14px;font-weight:700;cursor:pointer;min-height:44px}",
    ".dscd-btn:disabled{opacity:.55;cursor:not-allowed}",
    ".dscd-primary{background:linear-gradient(135deg,#6d28d9,#4f46e5);border-color:#8b5cf6;flex:1 1 200px}",
    ".dscd-ok{background:#065f46;border-color:#10b981}",
    ".dscd-no{background:#7f1d1d;border-color:#ef4444}",
    ".dscd-light{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;padding:4px 10px;border-radius:999px;border:1px solid #334155}",
    ".dscd-dot{width:10px;height:10px;border-radius:50%;background:#6b7280;display:inline-block}",
    ".dscd-light.on .dscd-dot{background:#22c55e;box-shadow:0 0 8px #22c55e}",
    ".dscd-light.off .dscd-dot{background:#f59e0b}",
    ".dscd-note{font-size:12.5px;line-height:1.55;color:#cbd5e1;margin:8px 0 0}",
    ".dscd-warn{color:#fcd34d}",
    ".dscd-chips{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}",
    ".dscd-chip{border:1px solid #4c1d95;background:#1e1b4b;color:#ddd6fe;border-radius:999px;padding:8px 12px;font-size:13px;cursor:pointer;min-height:38px}",
    ".dscd-modes{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 10px}",
    ".dscd-mode{font-size:12px;border:1px solid #334155;border-radius:999px;padding:4px 9px;color:#a7f3d0;background:#052e2b}",
    ".dscd-steps{list-style:none;margin:0;padding:0}",
    ".dscd-steps li{display:flex;gap:8px;align-items:flex-start;padding:7px 0;border-bottom:1px dashed #1f2937;font-size:13px;line-height:1.5}",
    ".dscd-steps li:last-child{border-bottom:0}",
    ".dscd-tag{flex:0 0 auto;font-size:11px;font-weight:800;border-radius:6px;padding:2px 6px;background:#312e81;color:#e0e7ff}",
    ".dscd-pre{white-space:pre-wrap;word-break:break-word;font-size:12.5px;line-height:1.5;background:#060a12;border:1px solid #1f2937;border-radius:10px;padding:8px;margin:6px 0 0;max-height:220px;overflow:auto;color:#d1d5db}",
    ".dscd-card{border:1px solid #92400e;background:#1c1306;border-radius:12px;padding:10px;margin:6px 0}",
    ".dscd-muted{color:#8b95a7;font-size:12.5px}",
    ".dscd-hudchip{border-color:#c4b5fd!important}",
    "@media (max-width:640px){",
    ".dscd-panel{top:auto;left:0;right:0;bottom:0;width:100vw;max-height:88vh;max-height:88dvh;border-radius:18px 18px 0 0;padding-bottom:env(safe-area-inset-bottom)}",
    ".dscd-head{padding:8px 12px}.dscd-body{padding:8px 10px 14px}.dscd-sec{padding:9px 10px;margin-bottom:8px}.dscd-goal{min-height:72px}.dscd-hint{display:none}",
    ".dscd-launch{right:10px;bottom:calc(env(safe-area-inset-bottom) + 12px)}",
    ".dscd-row .dscd-btn{flex:1 1 140px}",
    "}"
  ].join("\n");

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function normalizeUrl(u) {
    u = String(u || "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^\s]+$/i.test(u)) return "";
    return u;
  }

  function api(path, options) {
    var headers = { "content-type": "application/json" };
    if (state.token) headers.authorization = "Bearer " + state.token;
    var opts = Object.assign({ headers: headers, cache: "no-store" }, options || {});
    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    if (ctrl) opts.signal = ctrl.signal;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);
    return fetch(state.url + path, opts).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (_) { data = { raw: t }; }
        return { httpStatus: res.status, ok: res.ok, data: data || {} };
      });
    }).finally(function () { clearTimeout(timer); });
  }

  function boot() {
    if (!document.body) return;
    var mount = document.getElementById("darkstar-claw-command-deck");
    if (!mount) { mount = el("div"); mount.id = "darkstar-claw-command-deck"; document.body.appendChild(mount); }
    if (mount.getAttribute("data-dscd-ready")) return;
    mount.setAttribute("data-dscd-ready", "1");

    var style = el("style"); style.textContent = CSS; mount.appendChild(style);

    var launch = el("button", "dscd-launch", "🖤 暗星命令發布台");
    launch.type = "button"; launch.setAttribute("aria-controls", "dscd-panel");
    mount.appendChild(launch);

    var panel = el("section", "dscd-panel"); panel.id = "dscd-panel";
    panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", "暗星 Claw 命令發布台");
    mount.appendChild(panel);

    var head = el("div", "dscd-head");
    head.appendChild(el("h2", "", "🖤 暗星 Claw 命令發布台"));
    var closeBtn = el("button", "dscd-x", "✕"); closeBtn.type = "button"; closeBtn.setAttribute("aria-label", "關閉");
    head.appendChild(closeBtn); panel.appendChild(head);
    var body = el("div", "dscd-body"); panel.appendChild(body);

    // 1. 連線設定
    var s1 = el("div", "dscd-sec");
    s1.appendChild(el("h3", "", "Gateway 連線設定"));
    var light = el("span", "dscd-light off");
    var dot = el("span", "dscd-dot"); light.appendChild(dot);
    var lightText = el("span", "", "未連線・離線預覽"); light.appendChild(lightText);
    var lr = el("div", "dscd-row"); lr.appendChild(light); s1.appendChild(lr);
    var r1 = el("div", "dscd-row"); r1.style.marginTop = "8px";
    var fUrl = el("label", "dscd-field", "本機或 Tailscale Gateway URL");
    var urlInput = el("input"); urlInput.type = "url"; urlInput.inputMode = "url"; urlInput.autocomplete = "off";
    urlInput.value = ss(true, URL_KEY) || DEFAULT_URL; fUrl.appendChild(urlInput); r1.appendChild(fUrl);
    var fTok = el("label", "dscd-field", "Bearer Token（選填，只存此分頁）");
    var tokInput = el("input"); tokInput.type = "password"; tokInput.autocomplete = "off"; tokInput.placeholder = "未設定可留空";
    tokInput.value = ss(true, TOKEN_KEY) || ""; fTok.appendChild(tokInput); r1.appendChild(fTok);
    s1.appendChild(r1);
    var r2 = el("div", "dscd-row"); r2.style.marginTop = "8px";
    var connectBtn = el("button", "dscd-btn", "🔌 測試連線"); connectBtn.type = "button"; r2.appendChild(connectBtn);
    s1.appendChild(r2);
    var connNote = el("p", "dscd-note dscd-warn", "尚未連線至本機暗星 Gateway（請先啟動 cli.mjs --serve）。目前為離線預覽，發布的命令不會被送出或執行。");
    s1.appendChild(connNote);
    var hint = el("p", "dscd-note dscd-muted dscd-hint", "提示：Gateway 預設埠為 18789（cli.mjs --serve --port 8787 可改用 8787）。從 https 網站連 http://127.0.0.1 可能被瀏覽器的混合內容或跨來源規則擋下。");
    s1.appendChild(hint);
    body.appendChild(s1);

    // 2. 命令發布
    var s2 = el("div", "dscd-sec");
    s2.appendChild(el("h3", "", "命令發布區"));
    var goal = el("textarea", "dscd-goal"); goal.id = "dscd-goal";
    goal.placeholder = "輸入要交給暗星的目標或命令，例如：整理今日待辦與記憶";
    goal.setAttribute("aria-label", "給暗星的目標或命令");
    s2.appendChild(goal);
    var chips = el("div", "dscd-chips");
    ["整理今日待辦與記憶", "檢查算力池節點健康", "盤點本地技能清單"].forEach(function (t) {
      var c = el("button", "dscd-chip", t); c.type = "button";
      c.onclick = function () { goal.value = t; goal.focus(); };
      chips.appendChild(c);
    });
    s2.appendChild(chips);
    var modes = el("div", "dscd-modes");
    modes.appendChild(el("span", "dscd-mode", "免費優先｜嚴禁付費 Fallback"));
    modes.appendChild(el("span", "dscd-mode", "高風險預設詢問"));
    s2.appendChild(modes);
    var r3 = el("div", "dscd-row");
    var sendBtn = el("button", "dscd-btn dscd-primary", "🚀 發布命令給暗星"); sendBtn.type = "button";
    var hbBtn = el("button", "dscd-btn", "💓 觸發自主心跳（Heartbeat）"); hbBtn.type = "button";
    r3.appendChild(sendBtn); r3.appendChild(hbBtn); s2.appendChild(r3);
    body.appendChild(s2);

    // 3. 執行追蹤
    var s3 = el("div", "dscd-sec");
    s3.appendChild(el("h3", "", "即時執行追蹤（Plan → Execute → Verify）"));
    var statusLine = el("p", "dscd-note", "尚未發布任何命令。"); statusLine.style.marginTop = "0";
    s3.appendChild(statusLine);
    var steps = el("ol", "dscd-steps"); s3.appendChild(steps);
    var raw = el("pre", "dscd-pre"); raw.hidden = true; s3.appendChild(raw);
    body.appendChild(s3);

    // 4. 核准
    var s4 = el("div", "dscd-sec");
    s4.appendChild(el("h3", "", "待核准高風險動作"));
    var approvals = el("div"); approvals.appendChild(el("p", "dscd-muted", "連線後顯示等待核准的動作。")); s4.appendChild(approvals);
    body.appendChild(s4);

    // 5. 技能
    var s5 = el("div", "dscd-sec");
    s5.appendChild(el("h3", "", "已載入技能（SKILL.md）"));
    var skills = el("div"); skills.appendChild(el("p", "dscd-muted", "連線後從 Gateway 讀取。")); s5.appendChild(skills);
    body.appendChild(s5);

    // 6. 記憶與稽核
    var s6 = el("div", "dscd-sec");
    s6.appendChild(el("h3", "", "暗星記憶（MEMORY.md）"));
    var memory = el("pre", "dscd-pre", "連線後從 Gateway 讀取。"); s6.appendChild(memory);
    s6.appendChild(el("h3", "", "稽核紀錄")).style.marginTop = "10px";
    var audit = el("pre", "dscd-pre", "連線後從 Gateway 讀取。"); s6.appendChild(audit);
    body.appendChild(s6);

    var sCap = el("div", "dscd-sec");
    sCap.appendChild(el("h3", "", "能力狀態（唯讀）"));
    var caps = el("div", "dscd-row");
    sCap.appendChild(caps);
    var hostGuard = el("div", "dscd-card");
    hostGuard.style.marginTop = "8px";
    var hostGuardTitle = el("p", "dscd-note", "主機保護（Host Guard）");
    hostGuardTitle.style.marginTop = "0";
    hostGuard.appendChild(hostGuardTitle);
    var hostGuardLight = el("span", "dscd-light off");
    var hostGuardDot = el("span", "dscd-dot");
    hostGuardLight.appendChild(hostGuardDot);
    var hostGuardLabel = el("span", "", "未回報");
    hostGuardLight.appendChild(hostGuardLabel);
    hostGuard.appendChild(hostGuardLight);
    var hostGuardMetrics = el("p", "dscd-note dscd-muted", "可用記憶體：未回報｜Swap：未回報｜建議執行緒：未回報");
    hostGuard.appendChild(hostGuardMetrics);
    var hostGuardReasons = el("p", "dscd-note dscd-muted", "");
    hostGuard.appendChild(hostGuardReasons);
    sCap.appendChild(hostGuard);
    body.appendChild(sCap);

    var sSearch = el("div", "dscd-sec");
    sSearch.appendChild(el("h3", "", "檢索記憶"));
    var searchRow = el("div", "dscd-row");
    var searchInput = el("input");
    searchInput.type = "search";
    searchInput.placeholder = "輸入要檢索的記憶";
    searchInput.setAttribute("aria-label", "檢索記憶");
    var searchBtn = el("button", "dscd-btn", "檢索記憶");
    searchBtn.type = "button";
    searchRow.appendChild(searchInput);
    searchRow.appendChild(searchBtn);
    sSearch.appendChild(searchRow);
    var searchOut = el("pre", "dscd-pre", "尚未檢索。");
    sSearch.appendChild(searchOut);
    body.appendChild(sSearch);


    var sSessions = el("div", "dscd-sec");
    sSessions.appendChild(el("h3", "", "工作階段（Sessions）"));
    var activeSessionLine = el("p", "dscd-note", "目前工作階段：default");
    activeSessionLine.style.marginTop = "0";
    sSessions.appendChild(activeSessionLine);
    var sessionPills = el("div", "dscd-chips");
    sSessions.appendChild(sessionPills);
    var sessionSwitchRow = el("div", "dscd-row");
    var sessionInput = el("input");
    sessionInput.type = "text";
    sessionInput.placeholder = "輸入工作階段名稱";
    sessionInput.setAttribute("aria-label", "工作階段名稱");
    sessionInput.maxLength = 64;
    var sessionSwitchBtn = el("button", "dscd-btn", "切換／建立工作階段");
    sessionSwitchBtn.type = "button";
    var sessionRefreshBtn = el("button", "dscd-btn", "重新整理工作階段");
    sessionRefreshBtn.type = "button";
    sessionSwitchRow.appendChild(sessionInput);
    sessionSwitchRow.appendChild(sessionSwitchBtn);
    sessionSwitchRow.appendChild(sessionRefreshBtn);
    sSessions.appendChild(sessionSwitchRow);
    var sessionValidation = el("p", "dscd-note dscd-warn", "");
    sessionValidation.hidden = true;
    sSessions.appendChild(sessionValidation);
    var sessionStatus = el("p", "dscd-note dscd-muted", "尚未讀取工作階段。");
    sSessions.appendChild(sessionStatus);
    var sessionTurns = el("div");
    sSessions.appendChild(sessionTurns);
    body.appendChild(sSessions);


    var sBrief = el("div", "dscd-sec");
    sBrief.appendChild(el("h3", "", "每日簡報（Daily Briefing）"));
    var briefRow = el("div", "dscd-row");
    var briefBtn = el("button", "dscd-btn dscd-primary", "產生今日簡報");
    briefBtn.type = "button";
    var copyBriefBtn = el("button", "dscd-btn", "複製簡報");
    copyBriefBtn.type = "button";
    copyBriefBtn.disabled = true;
    briefRow.appendChild(briefBtn);
    briefRow.appendChild(copyBriefBtn);
    sBrief.appendChild(briefRow);
    var briefStatus = el("p", "dscd-note dscd-muted", "尚未產生今日簡報。");
    sBrief.appendChild(briefStatus);
    var briefPre = el("pre", "dscd-pre dscd-brief", "尚未產生今日簡報。");
    briefPre.style.whiteSpace = "pre-wrap";
    briefPre.style.wordBreak = "break-word";
    briefPre.style.maxHeight = "280px";
    briefPre.style.overflowY = "auto";
    sBrief.appendChild(briefPre);
    body.appendChild(sBrief);

    // 暗星草稿箱（唯讀）
    var sDrafts = el("div", "dscd-sec");
    sDrafts.appendChild(el("h3", "", "暗星草稿箱"));
    var draftsBox = el("div");
    draftsBox.appendChild(el("p", "dscd-muted", "未連線"));
    sDrafts.appendChild(draftsBox);
    body.appendChild(sDrafts);

    function renderDraftsOffline() {
      draftsBox.textContent = "";
      draftsBox.appendChild(el("p", "dscd-muted", "未連線"));
    }

    function loadDrafts() {
      if (!state.connected) { renderDraftsOffline(); return Promise.resolve(); }
      return api("/api/drafts").then(function (r) {
        draftsBox.textContent = "";
        if (r.httpStatus === 401) { draftsBox.appendChild(el("p", "dscd-muted", "Gateway 拒絕授權（401），無法讀取草稿。")); return; }
        if (!r.ok || r.data.ok !== true) { draftsBox.appendChild(el("p", "dscd-muted", "讀取草稿失敗（HTTP " + r.httpStatus + "）。")); return; }
        var list = Array.isArray(r.data.drafts) ? r.data.drafts : [];
        if (!list.length) { draftsBox.appendChild(el("p", "dscd-muted", "目前尚無草稿")); return; }
        list.forEach(function (d) {
          var card = el("div", "dscd-card");
          card.appendChild(el("div", "", d.subject || "（無主旨）"));
          card.appendChild(el("p", "dscd-muted", "收件人：" + (d.to || "（未填）") + "｜" + (d.createdAt || "")));
          card.appendChild(el("pre", "dscd-pre", d.body || ""));
          draftsBox.appendChild(card);
        });
      }).catch(function () { renderDraftsOffline(); });
    }

    // 定時任務（唯讀）
    var sJobs = el("div", "dscd-sec");
    sJobs.appendChild(el("h3", "", "定時任務"));
    var jobsBox = el("div");
    jobsBox.appendChild(el("p", "dscd-muted", "未連線"));
    sJobs.appendChild(jobsBox);
    body.appendChild(sJobs);

    function renderJobsOffline() {
      jobsBox.textContent = "";
      jobsBox.appendChild(el("p", "dscd-muted", "未連線"));
    }

    function loadJobs() {
      if (!state.connected) { renderJobsOffline(); return Promise.resolve(); }
      return api("/api/jobs").then(function (r) {
        jobsBox.textContent = "";
        if (r.httpStatus === 401) { jobsBox.appendChild(el("p", "dscd-muted", "Gateway 拒絕授權（401），無法讀取定時任務。")); return; }
        if (!r.ok || r.data.ok !== true) { jobsBox.appendChild(el("p", "dscd-muted", "讀取定時任務失敗（HTTP " + r.httpStatus + "）。")); return; }
        var list = Array.isArray(r.data.jobs) ? r.data.jobs : [];
        if (!list.length) { jobsBox.appendChild(el("p", "dscd-muted", "目前尚無定時任務")); return; }
        list.forEach(function (job) {
          var card = el("div", "dscd-card");
          card.appendChild(el("div", "", job.name || "（未命名）"));
          card.appendChild(el("span", "dscd-tag", job.enabled === true ? "啟用" : "暫停"));
          card.appendChild(el("p", "dscd-muted", "間隔：" + (job.intervalMinutes ?? "") + " 分鐘｜下次：" + (job.nextRunAt || "（無）") + "｜上次結果：" + (job.lastOutcome || "（尚無）")));
          jobsBox.appendChild(card);
        });
      }).catch(function () { renderJobsOffline(); });
    }

    // 成長統計（唯讀）
    var sGrowth = el("div", "dscd-sec");
    sGrowth.appendChild(el("h3", "", "成長統計"));
    var growthBox = el("p", "dscd-muted", "未連線");
    sGrowth.appendChild(growthBox);
    body.appendChild(sGrowth);

    function renderGrowthOffline() {
      growthBox.textContent = "未連線";
    }

    function loadGrowth() {
      if (!state.connected) { renderGrowthOffline(); return Promise.resolve(); }
      return api("/api/experiences/stats").then(function (r) {
        if (r.httpStatus === 401) { growthBox.textContent = "Gateway 拒絕授權（401），無法讀取成長統計。"; return; }
        if (!r.ok || r.data.ok !== true) { growthBox.textContent = "讀取成長統計失敗（HTTP " + r.httpStatus + "）。"; return; }
        var by = r.data.byOutcome || {};
        var completed = Number(by.COMPLETED || 0);
        var paused = Number(by.PAUSED_QUOTA || 0);
        growthBox.textContent = "累計經驗：" + Number(r.data.total || 0) + "｜完成：" + completed + "｜暫停／額度暫停：" + paused;
      }).catch(function () { renderGrowthOffline(); });
    }

    function setLight(on, text) {
      state.connected = !!on;
      light.className = "dscd-light " + (on ? "on" : "off");
      lightText.textContent = text;
    }

    var CAP_LABELS = { freeCloud: "免費雲端", web: "網頁", githubRead: "GitHub 唯讀", hostRootsCount: "主機目錄", shell: "Shell", mcp: "MCP", browser: "瀏覽器", channels: "通道", email: "受控寄信", emailRead: "唯讀收信" };
    function renderCaps(capabilities, online) {
      caps.textContent = "";
      Object.keys(CAP_LABELS).forEach(function (key) {
        var on = online && capabilities && (key === "hostRootsCount" ? capabilities[key] > 0 : capabilities[key] === true);
        var pill = el("span", "dscd-tag", CAP_LABELS[key] + "：" + (!online ? "未連線" : on ? "開啟" : "關閉"));
        caps.appendChild(pill);
      });
    }
    renderCaps(null, false);


    var activeSessionId = "default";
    var SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

    function showActiveSession() {
      activeSessionLine.textContent = "目前工作階段：" + activeSessionId;
    }

    function sessionsNote(text) {
      sessionStatus.className = "dscd-note dscd-warn";
      sessionStatus.textContent = text;
    }

    function clearSessionTurns() {
      sessionTurns.textContent = "";
    }

    function renderSessionsOffline(reason) {
      sessionPills.textContent = "";
      clearSessionTurns();
      sessionsNote(reason || "工作階段暫時無法讀取。其他面板不受影響。");
    }

    function toolSummary(toolCalls) {
      if (!Array.isArray(toolCalls) || !toolCalls.length) return "工具 0";
      var names = toolCalls.map(function (item) {
        if (typeof item === "string") return item;
        if (item && typeof item === "object") return String(item.tool || item.name || "tool");
        return "tool";
      }).slice(0, 8);
      return "工具 " + toolCalls.length + "：" + names.join("、");
    }

    function renderSessionTurns(entries) {
      clearSessionTurns();
      if (!entries || !entries.length) {
        sessionTurns.appendChild(el("p", "dscd-muted", "這個工作階段還沒有對話紀錄。"));
        return;
      }
      entries.forEach(function (entry) {
        var content = String(entry && entry.content != null ? entry.content : "");
        if (content.length > 160) content = content.slice(0, 160) + "…";
        var line = [
          entry && entry.role ? String(entry.role) : "unknown",
          entry && entry.ts ? String(entry.ts) : "",
          content,
          entry && entry.model_used ? "模型 " + String(entry.model_used) : "",
          toolSummary(entry && entry.tool_calls)
        ].filter(Boolean).join(" · ");
        sessionTurns.appendChild(el("p", "dscd-note", line));
      });
    }

    function renderSessionPills(sessions) {
      sessionPills.textContent = "";
      (sessions || []).forEach(function (item) {
        var id = String(item && item.session_id ? item.session_id : "");
        if (!SESSION_ID_RE.test(id)) return;
        var label = id + " · " + String(item.count == null ? 0 : item.count) + " 則 · " + String(item.last_active_at || "尚無時間");
        var btn = el("button", "dscd-chip", label);
        btn.type = "button";
        if (id === activeSessionId) btn.setAttribute("aria-current", "true");
        btn.onclick = function () {
          activeSessionId = id;
          showActiveSession();
          loadSessions();
        };
        sessionPills.appendChild(btn);
      });
    }

    function loadActiveSession() {
      return api("/api/sessions/" + encodeURIComponent(activeSessionId) + "?limit=20").then(function (r) {
        if (r.httpStatus === 404) {
          clearSessionTurns();
          sessionTurns.appendChild(el("p", "dscd-muted", "這個工作階段尚未建立，送出命令後會出現紀錄。"));
          return;
        }
        if (r.httpStatus === 401) {
          sessionsNote("工作階段讀取被拒絕（401）。其他面板不受影響。");
          return;
        }
        if (!r.ok || !r.data || r.data.ok !== true) {
          sessionsNote("工作階段明細讀取失敗（HTTP " + r.httpStatus + "）。其他面板不受影響。");
          return;
        }
        renderSessionTurns(r.data.entries || []);
      });
    }

    function loadSessions() {
      showActiveSession();
      if (!state.connected) {
        renderSessionsOffline("尚未連線，工作階段清單暫不讀取。其他面板不受影響。");
        return Promise.resolve();
      }
      return api("/api/sessions").then(function (r) {
        if (r.httpStatus === 404) {
          renderSessionsOffline("這個 Gateway 尚未提供工作階段 API（404）。其他面板不受影響。");
          return;
        }
        if (r.httpStatus === 401) {
          renderSessionsOffline("工作階段清單被拒絕（401）。其他面板不受影響。");
          return;
        }
        if (!r.ok || !r.data || r.data.ok !== true) {
          renderSessionsOffline("工作階段清單讀取失敗（HTTP " + r.httpStatus + "）。其他面板不受影響。");
          return;
        }
        sessionStatus.className = "dscd-note dscd-muted";
        sessionStatus.textContent = "已讀取工作階段清單。";
        renderSessionPills(r.data.sessions || []);
        return loadActiveSession();
      }).catch(function () {
        renderSessionsOffline("工作階段連線中斷。其他面板不受影響。");
      });
    }


    var HOST_REASON = { LOW_MEMORY: "記憶體低於 25%", HIGH_SWAP: "Swap 超過 500MB", HIGH_CPU_LOAD: "CPU 負載過高" };

    function renderHostGuardMissing(text) {
      hostGuardLight.className = "dscd-light off";
      hostGuardDot.style.background = "#6b7280";
      hostGuardLabel.textContent = text || "未回報";
      hostGuardMetrics.textContent = "可用記憶體：未回報｜Swap：未回報｜建議執行緒：未回報";
      hostGuardReasons.textContent = "";
    }

    function renderHostGuard(health) {
      if (!health || typeof health !== "object" || !health.action) {
        renderHostGuardMissing("未回報");
        return;
      }
      var action = String(health.action);
      var label = "未回報";
      var color = "#6b7280";
      if (action === "ALLOW") { label = "正常運行"; color = "#22c55e"; hostGuardLight.className = "dscd-light on"; }
      else if (action === "THROTTLE") { label = "自動降載 1 執行緒"; color = "#f59e0b"; hostGuardLight.className = "dscd-light off"; }
      else if (action === "PAUSE") { label = "自動暫停本機推論以防過熱"; color = "#ef4444"; hostGuardLight.className = "dscd-light off"; }
      else { hostGuardLight.className = "dscd-light off"; }
      hostGuardDot.style.background = color;
      hostGuardLabel.textContent = label;
      var metrics = health.metrics && typeof health.metrics === "object" ? health.metrics : {};
      var mem = typeof metrics.free_mem_pct === "number" && isFinite(metrics.free_mem_pct) ? String(metrics.free_mem_pct) + "%" : "未回報";
      var swap = typeof metrics.swap_used_mb === "number" && isFinite(metrics.swap_used_mb) ? String(metrics.swap_used_mb) + " MB" : "未偵測";
      var threads = typeof health.recommended_threads === "number" && isFinite(health.recommended_threads) ? String(health.recommended_threads) : "未回報";
      hostGuardMetrics.textContent = "可用記憶體：" + mem + "｜Swap：" + swap + "｜建議執行緒：" + threads;
      var reasons = Array.isArray(health.reasons) ? health.reasons : [];
      hostGuardReasons.textContent = reasons.length ? "原因：" + reasons.map(function (code) {
        var key = String(code);
        return HOST_REASON[key] || key;
      }).join("、") : "";
    }

    function loadHostGuard(healthFromHealth) {
      if (healthFromHealth && typeof healthFromHealth === "object") {
        renderHostGuard(healthFromHealth);
        return Promise.resolve();
      }
      return api("/api/status").then(function (r) {
        if (!r.ok || !r.data || !r.data.host_health) {
          renderHostGuardMissing("未回報");
          return;
        }
        renderHostGuard(r.data.host_health);
      }).catch(function () {
        renderHostGuardMissing("未回報");
      });
    }

    function offline(reason) {
      renderDraftsOffline();
      renderJobsOffline();
      renderGrowthOffline();
      renderSessionsOffline("尚未連線，工作階段清單暫不讀取。其他面板不受影響。");
      renderCaps(null, false);
      renderHostGuardMissing("未連線");
      setLight(false, "未連線・離線預覽");
      connNote.className = "dscd-note dscd-warn";
      connNote.textContent = "尚未連線至本機暗星 Gateway（請先啟動 cli.mjs --serve）。目前為離線預覽，發布的命令不會被送出或執行。" + (reason ? "（" + reason + "）" : "");
    }

    function addStep(tag, text) {
      var li = el("li"); li.appendChild(el("span", "dscd-tag", tag)); li.appendChild(el("span", "", text)); steps.appendChild(li);
    }

    function showRaw(obj) { raw.hidden = false; raw.textContent = JSON.stringify(obj, null, 2); }

    function renderResult(label, d) {
      steps.textContent = "";
      var st = d.status || d.code || (d.ok ? "OK" : "UNKNOWN");
      statusLine.textContent = label + "：狀態 " + st + (d.provider ? "｜模型來源 " + d.provider : "") + (d.paid_fallback === false ? "｜付費備援：未使用" : "");
      if (d.goal) addStep("目標", d.goal);
      if (d.summary) addStep("Plan", d.summary);
      var ex = Array.isArray(d.executed) ? d.executed : [];
      ex.forEach(function (e, i) {
        addStep("Execute " + (i + 1), (e.tool || "?") + "（" + (e.tier || "-") + "）→ " + (e.ok ? "成功" : "未成功") + (e.code ? "・" + e.code : ""));
        addStep("Verify " + (i + 1), e.verified === true ? "已驗證" : e.verified === false ? "驗證未通過" : "未提供驗證結果");
      });
      if (st === "WAITING_APPROVAL") {
        var p = d.checkpoint && d.checkpoint.pending;
        addStep("等待核准", "高風險動作已暫停" + (p && p.tool ? "：" + p.tool : "") + (d.approvalId ? "（" + d.approvalId + "）" : ""));
      }
      if (st === "PAUSED_QUOTA") addStep("暫停", "模型不可用或免費額度耗盡（" + (d.reason || d.code || "") + "），未切換付費 API。");
      if (d.status === "IDLE_SILENT" || d.heartbeat === "IDLE_SILENT") addStep("Heartbeat", "目前沒有待辦，保持靜默。");
      if (!steps.children.length) addStep("結果", "Gateway 已回應，詳見下方原始回應。");
      showRaw(d);
    }

    function renderApprovals(list) {
      approvals.textContent = "";
      var pend = (list || []).filter(function (a) { return a.status === "WAITING_APPROVAL"; });
      if (!pend.length) { approvals.appendChild(el("p", "dscd-muted", "目前沒有等待核准的動作。")); return; }
      pend.forEach(function (a) {
        var card = el("div", "dscd-card");
        var p = a.checkpoint && a.checkpoint.pending;
        card.appendChild(el("div", "", "⚠️ " + a.id + (p && p.tool ? "・工具：" + p.tool : "") + (p && p.tier ? "（" + p.tier + "）" : "")));
        if (a.checkpoint && a.checkpoint.goal) card.appendChild(el("p", "dscd-muted", "目標：" + a.checkpoint.goal));
        var row = el("div", "dscd-row");
        var ok = el("button", "dscd-btn dscd-ok", "✅ 核准執行"); ok.type = "button";
        var no = el("button", "dscd-btn dscd-no", "🚫 拒絕"); no.type = "button";
        ok.onclick = function () { decide(a.id, "approve"); };
        no.onclick = function () { decide(a.id, "reject"); };
        row.appendChild(ok); row.appendChild(no); card.appendChild(row);
        approvals.appendChild(card);
      });
    }

    function renderDeckState(sk, mem, ents, approvalList) {
      skills.textContent = "";
      if (!sk.length) skills.appendChild(el("p", "dscd-muted", "Gateway 目前沒有載入技能。"));
      sk.forEach(function (s) { skills.appendChild(el("p", "dscd-note", "📘 " + (s.name || s.id || "未命名") + (s.description ? " — " + s.description : ""))); });
      memory.textContent = mem || "（空白）";
      audit.textContent = ents.length ? ents.map(function (e) { return [e.timestamp, e.tool || e.decision, e.outcome || e.status, e.code || ""].filter(Boolean).join(" · "); }).join("\n") : "（空白）";
      renderApprovals(approvalList || []);
    }

    function refresh() {
      if (!state.connected) return Promise.resolve();
      return api("/api/state").then(function (st) {
        if (st.httpStatus === 401) { offline("Token 失效（401）"); return; }
        if (st.ok && st.data && st.data.ok === true) {
          renderDeckState(st.data.skills || [], st.data.memory || "", st.data.entries || [], st.data.approvals || []);
          return;
        }
        return Promise.all([api("/api/skills"), api("/api/memory"), api("/api/audit"), api("/api/approvals")]).then(function (r) {
          renderDeckState(r[0].data.skills || [], r[1].data.memory || "", r[2].data.entries || [], r[3].data.approvals || []);
        });
      }).catch(function () { offline("讀取狀態失敗"); });
    }

    function connect() {
      var u = normalizeUrl(urlInput.value);
      if (!u) { offline("Gateway URL 格式不正確"); return Promise.resolve(false); }
      state.url = u; ss(false, URL_KEY, u);
      state.token = tokInput.value.trim();
      if (state.token) ss(false, TOKEN_KEY, state.token); else ss(false, TOKEN_KEY, null);
      connectBtn.disabled = true;
      return api("/health").then(function (r) {
        if (r.httpStatus === 401) { offline("Gateway 要求 Token 或 Token 不正確（401）"); return false; }
        if (!r.ok || r.data.ok !== true) { offline("Gateway 回應 HTTP " + r.httpStatus); return false; }
        renderCaps(r.data.capabilities || null, true);
        var hostHealthPromise = loadHostGuard(r.data.host_health);
        setLight(true, "已連線・" + (r.data.service || "Gateway"));
        connNote.className = "dscd-note";
        connNote.textContent = "已連線至 " + state.url + (typeof r.data.pendingApprovals === "number" ? "｜待核准 " + r.data.pendingApprovals + " 件" : "");
        return hostHealthPromise.then(function () { return refresh(); }).then(function () { return loadDrafts(); }).then(function () { return loadJobs(); }).then(function () { return loadGrowth(); }).then(function () { return loadSessions(); }).then(function () { return true; });
      }).catch(function () { offline("無法連上 " + state.url); return false; })
        .finally(function () { connectBtn.disabled = false; });
    }

    function requireConn() {
      if (state.connected) return Promise.resolve(true);
      return connect();
    }

    function publish() {
      var g = goal.value.trim();
      if (!g) { statusLine.textContent = "請先輸入要交給暗星的目標或命令。"; return; }
      sendBtn.disabled = true;
      requireConn().then(function (ok) {
        if (!ok) {
          steps.textContent = "";
          statusLine.textContent = "未送出：尚未連線至本機暗星 Gateway，這則命令沒有被發布或執行。";
          addStep("離線", "「" + g + "」僅保留在輸入框，未送出。");
          raw.hidden = true;
          return;
        }
        statusLine.textContent = "已送出，等待暗星規劃與執行…";
        return api("/api/goals", { method: "POST", body: JSON.stringify({ goal: g, session_id: activeSessionId }) }).then(function (r) {
          if (r.httpStatus === 401) { offline("Token 失效（401）"); statusLine.textContent = "未完成：Gateway 拒絕授權（401）。"; return; }
          renderResult("命令回應（HTTP " + r.httpStatus + "）", r.data);
          return refresh().then(function () { return loadSessions(); });
        });
      }).catch(function () { offline("送出時連線中斷"); statusLine.textContent = "未確認：送出時連線中斷，無法確認暗星是否收到命令。"; })
        .finally(function () { sendBtn.disabled = false; });
    }

    function heartbeat() {
      hbBtn.disabled = true;
      requireConn().then(function (ok) {
        if (!ok) { steps.textContent = ""; statusLine.textContent = "未觸發：尚未連線至本機暗星 Gateway。"; addStep("離線", "Heartbeat 未送出。"); return; }
        return api("/api/heartbeat", { method: "POST", body: "{}" }).then(function (r) {
          renderResult("Heartbeat 回應（HTTP " + r.httpStatus + "）", r.data);
          return refresh();
        });
      }).catch(function () { offline("Heartbeat 連線中斷"); })
        .finally(function () { hbBtn.disabled = false; });
    }

    function decide(id, decision) {
      if (!state.connected) { offline(); return; }
      api("/api/approvals/" + encodeURIComponent(id), { method: "POST", body: JSON.stringify({ decision: decision }) }).then(function (r) {
        renderResult((decision === "approve" ? "核准" : "拒絕") + "回應（HTTP " + r.httpStatus + "）", Object.assign({ approvalId: id }, r.data));
        return refresh();
      }).catch(function () { offline("核准操作連線中斷"); });
    }

    function open() { panel.hidden = false; launch.hidden = true; }
    function close() { panel.hidden = true; launch.hidden = false; }
    launch.onclick = open; closeBtn.onclick = close;
    searchBtn.onclick = function () {
      var q = searchInput.value.trim();
      if (!q) { searchOut.textContent = "請先輸入檢索文字。"; return; }
      if (!state.connected) { searchOut.textContent = "尚未連線，無法檢索記憶。"; return; }
      searchBtn.disabled = true;
      api("/api/memory/search?q=" + encodeURIComponent(q)).then(function (r) {
        if (r.httpStatus === 401) { searchOut.textContent = "Gateway 拒絕授權（401）。"; return; }
        if (!r.ok) { searchOut.textContent = "檢索失敗（HTTP " + r.httpStatus + "）。"; return; }
        var rows = r.data.results || [];
        searchOut.textContent = rows.length ? rows.map(function (item) { return (item.id || "") + " · " + (item.snippet || ""); }).join("\n") : "沒有符合的記憶。";
      }).catch(function () { searchOut.textContent = "檢索時連線中斷。"; })
        .finally(function () { searchBtn.disabled = false; });
    };


    var latestBriefingText = "";

    function briefingMessage(text, warn) {
      briefStatus.className = warn ? "dscd-note dscd-warn" : "dscd-note";
      briefStatus.textContent = text;
    }

    function loadBriefing() {
      briefBtn.disabled = true;
      briefingMessage("正在讀取今日簡報…", false);
      return api("/api/briefing?format=md").then(function (r) {
        if (r.httpStatus === 401) {
          briefingMessage("無法讀取每日簡報：Gateway 拒絕授權（401）。其他面板不受影響。", true);
          return;
        }
        if (r.httpStatus === 404) {
          briefingMessage("這個 Gateway 尚未提供每日簡報 API（404）。其他面板不受影響。", true);
          return;
        }
        if (!r.ok) {
          briefingMessage("每日簡報讀取失敗（HTTP " + r.httpStatus + "）。其他面板不受影響。", true);
          return;
        }
        var text = "";
        if (r.data && typeof r.data.raw === "string") text = r.data.raw;
        else if (r.data && typeof r.data.markdown === "string") text = r.data.markdown;
        else if (r.data && r.data.briefing) text = JSON.stringify(r.data.briefing, null, 2);
        if (!text) {
          briefingMessage("每日簡報內容是空的。其他面板不受影響。", true);
          return;
        }
        latestBriefingText = text;
        briefPre.textContent = text;
        copyBriefBtn.disabled = false;
        briefingMessage("已產生今日簡報。", false);
      }).catch(function () {
        briefingMessage("每日簡報連線中斷，或 Gateway 尚未連線。其他面板不受影響。", true);
      }).finally(function () {
        briefBtn.disabled = false;
      });
    }

    function copyBriefing() {
      if (!latestBriefingText) {
        copyBriefBtn.disabled = true;
        briefingMessage("尚未產生每日簡報，請先按「產生今日簡報」。", true);
        return;
      }
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
          briefingMessage("這個瀏覽器無法自動複製。請手動選取下方簡報文字後複製。", true);
          return;
        }
        Promise.resolve(navigator.clipboard.writeText(latestBriefingText)).then(function () {
          briefingMessage("已複製每日簡報", false);
        }).catch(function () {
          briefingMessage("無法自動複製。請手動選取下方簡報文字後複製。", true);
        });
      } catch (_) {
        briefingMessage("無法自動複製。請手動選取下方簡報文字後複製。", true);
      }
    }

    briefBtn.onclick = function () { loadBriefing(); };
    copyBriefBtn.onclick = function () { copyBriefing(); };
    sessionSwitchBtn.onclick = function () {
      var next = sessionInput.value.trim();
      if (!SESSION_ID_RE.test(next)) {
        sessionValidation.hidden = false;
        sessionValidation.textContent = "工作階段名稱只能使用英文字母、數字、底線或連字號，長度 1 到 64。";
        return;
      }
      sessionValidation.hidden = true;
      sessionValidation.textContent = "";
      activeSessionId = next;
      showActiveSession();
      loadSessions();
    };
    sessionRefreshBtn.onclick = function () { loadSessions(); };
    connectBtn.onclick = function () { connect(); };
    sendBtn.onclick = publish; hbBtn.onclick = heartbeat;

    // 協作城 HUD 工具列按鈕（只新增，不改既有按鈕）
    var hud = document.querySelector(".hud");
    if (hud && !document.getElementById("cDarkstarClaw")) {
      var chip = el("span", "chip dscd-hudchip", "🖤 暗星命令");
      chip.id = "cDarkstarClaw"; chip.setAttribute("role", "button"); chip.tabIndex = 0;
      chip.onclick = function () { panel.hidden ? open() : close(); };
      chip.onkeydown = function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); chip.onclick(); } };
      var menu = document.getElementById("cMenu");
      if (menu && menu.parentNode === hud) hud.insertBefore(chip, menu); else hud.appendChild(chip);
    }

    // 預設展開，方便直接看到發布台；?clawDeck=closed 可改為收合
    if (new URLSearchParams(location.search).get("clawDeck") === "closed") close(); else open();
    state.token = tokInput.value.trim();
    connect();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
