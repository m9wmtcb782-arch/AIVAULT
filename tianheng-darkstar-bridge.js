/* Tianheng -> Dark Star evidence + guarded same-page operator bridge. No backend writes or external calls. */
(function (w) {
  'use strict';
  var STOP = /^(請問|请问|教授|暗星|天衡|為什麼|为什么|怎麼|怎么|如何|是否|能否|可以|請|请|幫我|帮我|說明|说明|解釋|解释|一下|目前|現在|现在|這個|这个|那個|那个|問題|问题|資料|数据|數據|公式|依據|依据|證據|证据|結果|结果|異常|异常|請問一下)$/;
  function clean(v, max) {
    if (v == null) return '';
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v).slice(0, max || 500);
    return '';
  }
  function compact(obj, max) {
    try { return JSON.stringify(obj, function (k, v) {
      if (typeof v === 'string') return v.slice(0, 700);
      if (Array.isArray(v) && v.length > 8) return v.slice(0, 8);
      return v;
    }).slice(0, max || 2600); } catch (_) { return ''; }
  }
  function items125() {
    var d = w.__thbs125;
    return Array.isArray(d) ? d : (d && (d.items || d.indicators)) || [];
  }
  function findingsNow() {
    var out = [], seen = Object.create(null);
    [w.__thbsFindings, w.__thbsLastSim && w.__thbsLastSim.findings, w.__thbsOfficialFindings].forEach(function (arr) {
      if (!Array.isArray(arr)) return;
      arr.forEach(function (f) {
        var key = [f.title, f.fiscal_year, f.agency, f.account, f.kind].join('|');
        if (!seen[key]) { seen[key] = true; out.push(f); }
      });
    });
    return out;
  }
  function words(q) {
    var raw = String(q || '').toLowerCase().split(/[\s，。！？、,.!?；;：:「」『』（）()\[\]【】]+/)
      .map(function (x) { return x.trim(); }).filter(Boolean);
    var out = [], seen = Object.create(null);
    function add(x) {
      x = String(x || '').trim();
      if (x.length < 2 || STOP.test(x) || seen[x]) return;
      seen[x] = true; out.push(x);
    }
    raw.forEach(function (x) {
      add(x);
      if (/[\u4e00-\u9fff]/.test(x)) {
        for (var n = 2; n <= 3; n++) {
          for (var i = 0; i + n <= x.length; i++) add(x.slice(i, i + n));
        }
      }
    });
    return out.slice(0, 80);
  }
  function score(q, hay) {
    var terms = words(q), s = 0;
    terms.forEach(function (t) { if (hay.indexOf(t) >= 0) s += Math.min(5, t.length); });
    if (String(q).indexOf('第七組') >= 0 && /07|國家債務|公債|利息|償債/.test(hay)) s += 8;
    if (String(q).indexOf('第八組') >= 0 && /08|健保|社會保險|國民保障/.test(hay)) s += 8;
    return s;
  }
  function summarizeFinding(f) {
    var ev = Array.isArray(f.evidence) ? f.evidence.slice(0, 3) : [];
    var fig = f.figures || {};
    return {
      title: clean(f.title), status: clean(f.status_tag || f.status), risk: clean(f.risk_level || '未評級'),
      year: clean(f.fiscal_year), agency: clean(f.agency), account: clean(f.account || f.item),
      kind: clean(f.kind), narrative: clean(f.narrative, 1600),
      reported_value: f.reported_value == null ? null : f.reported_value,
      computed_value: f.computed_value == null ? null : f.computed_value,
      difference: f.difference == null ? null : f.difference,
      figures: f.extra || fig, source_id: clean(f.source_id || f.subject_key), official_url: clean(f.official_url), page: clean(f.page),
      formula: f.formula || f.method || f.calculation || null,
      evidence: ev.map(function (e) {
        return { source_id: clean(e.source_id || e.source), source_title: clean(e.title || e.source_title),
          original_filename: clean(e.original_filename), source_sha256: clean(e.source_sha256 || e.content_sha256),
          dataset_page: clean(e.dataset_page), official_url: clean(e.official_url || e.url),
          page: clean(e.page || e.pages), rows: e.rows || null };
      })
    };
  }
  function summarizeIndicator(it) {
    var src = Array.isArray(it.source) ? it.source.slice(0, 3) : (it.source ? [it.source] : []);
    return {
      code: clean(it.code), name: clean(it.name), group: clean(it.group),
      group_name: clean(it.group_name), status: clean(it.status),
      notes: clean(it.notes, 900),
      sources: src.map(function (s) {
        if (typeof s === 'string') return { name: s };
        return { id: clean(s.id), name: clean(s.name), agency: clean(s.agency),
          url: clean(s.url), repo_path: clean(s.repo_path), ingested: s.ingested === true,
          sha256: clean(s.sha256), verified_live_at: clean(s.verified_live_at) };
      }),
      repo_evidence: it.repo_evidence || null
    };
  }
  function selectedYears() {
    return Array.prototype.map.call(w.document.querySelectorAll('#thbs-year-picks input[type=checkbox]:checked'), function (e) { return e.value; });
  }
  function lookup(q) {
    q = clean(q, 500).trim();
    var inds = items125(), findings = findingsNow();
    var terms = words(q);
    var selected = selectedYears();
    var view = (w.document.getElementById('siafic-shell') || {}).getAttribute
      ? w.document.getElementById('siafic-shell').getAttribute('data-view') : '';
    var matchedFindings = findings.map(function (f) {
      var hay = [f.title, f.narrative, f.agency, f.account, f.item, f.fiscal_year, f.kind,
        compact(f.figures, 1000), compact(f.extra, 1400), compact(f.evidence, 1200), f.subject_key, f.official_url].join(' ').toLowerCase();
      return { f: f, s: score(q, hay) };
    }).filter(function (x) { return x.s > 0; }).sort(function (a,b) { return b.s-a.s; });
    var matchedIndicators = inds.map(function (it) {
      var hay = [it.code, it.name, it.group, it.group_name, it.notes, compact(it.source, 1200)].join(' ').toLowerCase();
      return { it: it, s: score(q, hay) };
    }).filter(function (x) { return x.s > 0; }).sort(function (a,b) { return b.s-a.s; });
    var broad = /(所有|全部|整體|總共|有哪些|問題清單|發現清單|125項|八大資料組)/.test(q);
    var officialQuery = /(官方|審計部|歷史查核|每一筆|全部異常|所有異常)/.test(q);
    var chosenFindings = matchedFindings.length ? matchedFindings.slice(0, 12).map(function (x) { return summarizeFinding(x.f); })
      : (officialQuery ? (w.__thbsOfficialFindings || []).slice(0, 25).map(summarizeFinding)
        : (broad ? findings.slice(0, 20).map(summarizeFinding) : []));
    var chosenIndicators = matchedIndicators.length ? matchedIndicators.slice(0, 8).map(function (x) { return summarizeIndicator(x.it); }) : [];
    var counts = { total: inds.length, connected: 0, partial: 0, not_connected: 0 };
    inds.forEach(function (it) {
      var st = String(it.status || '').toUpperCase();
      if (st === 'CONNECTED' || st === 'HAS_DATA' || st === 'AUDITED' || st === 'SOURCE_CONNECTED' || st === 'HAS_SOURCE') counts.connected++;
      else if (st === 'PARTIAL' || st === 'PARTIAL_CONNECTED') counts.partial++;
      else counts.not_connected++;
    });
    var imported = w.__thbsImportedMeta || null;
    var sim = w.__thbsLastSim || null;
    var parts = [
      '【天衡即時資料上下文｜唯讀；只可依據實際載入資料】',
      '本次資料快照用途：提供暗星分析，不代表審計結論已經成立。請依使用者問題比對本次模擬數據、計算及證據；不可將模型風險標記等同違法或弊案。',
      '目前頁面：' + (view || '未取得') + '；使用者勾選年度：' + (selected.length ? selected.join('、') : '未取得／尚未選擇') + '。',
      '正式指標清單讀取筆數：' + counts.total + '；已接官方來源 ' + counts.connected + '；部分接上 ' + counts.partial + '；未接 ' + counts.not_connected + '。這些是指標來源狀態，不等於已完成審計。',
      '目前可取得的問題清單：' + findings.length + ' 則。'
    ];
    if (imported) parts.push('最近匯入資訊：' + compact(imported, 1800));
    else parts.push('最近匯入資訊：頁面尚未公開可核對的匯入摘要。');
    if (sim && sim.riskIndex) parts.push('最近模擬風險指數：' + compact(sim.riskIndex, 900));
    // Include the active Tianheng view so questions such as「這張圖／這個表」have page context.
    try {
      var active = w.document.querySelector('[data-siafic-view="' + view + '"]');
      if (active && !active.hidden) {
        var pageText = String(active.innerText || active.textContent || '').replace(/\\s+/g, ' ').trim();
        if (pageText) parts.push('【目前正在查看的天衡畫面】\\n' + pageText.slice(0, 3600));
      }
      if (Array.isArray(w.__thbsMonthlySeries) && w.__thbsMonthlySeries.length) {
        parts.push('【已載入月度數列】' + w.__thbsMonthlySeries.slice(-24).map(function (x) {
          return x.year + '年' + x.month + '月 ' + x.v;
        }).join('；'));
      }
    } catch (_) {}
    if (chosenFindings.length) parts.push('【與問題相關的天衡發現】\n' + chosenFindings.map(function (x,i) { return (i+1)+'. '+compact(x,3600); }).join('\n'));
    else parts.push('【與問題相關的天衡發現】目前沒有找到可直接匹配的已載入發現。不得將未匹配解讀為「沒有問題」；應告知使用者目前查不到對應案件，請提供案件標題、年度或指標代碼。');
    if (chosenIndicators.length) parts.push('【相關125項指標】\n' + chosenIndicators.map(function (x,i) { return (i+1)+'. '+compact(x,2200); }).join('\n'));
    else parts.push('【相關125項指標】目前沒有找到可直接匹配的指標。');
    var pageNames = {
      dash: '儀表板：查看整體概況、快速動作及持續稽核指標',
      console: '模擬控制台：選擇年度、匯入資料、執行天衡模擬、查看各章結果及匯出 PDF',
      official: '審計部官方數據：查閱官方公開資料、依年度與條件篩選、檢視來源及下載資料目錄',
      issues: '天衡發現問題：查看模擬後產生的問題、風險、推理依據及查核方向',
      monthly: '月度資料與權重模式：查看月度資料並設定分析權重模式',
      history: '歷次報告：查閱已保存的報告紀錄',
      sandbox: '沙盒指揮中心：在隔離沙盒中操作與測試',
      g1: '第一組：教育、研究、人才與補助',
      g2: '第二組：依頁面實際指標清單查閱',
      g3: '第三組：依頁面實際指標清單查閱',
      g4: '第四組：依頁面實際指標清單查閱',
      g5: '第五組：依頁面實際指標清單查閱',
      g6: '第六組：依頁面實際指標清單查閱',
      g7: '第七組：國家債務、公債及利息等指標',
      g8: '第八組：健保及社會保險等指標'
    };
    var visibleControls = [];
    Array.prototype.forEach.call(w.document.querySelectorAll('#siafic-shell button, #siafic-shell input, #siafic-shell select, #siafic-shell a'), function(el) {
      if (el.closest('[hidden]') || el.disabled || el.getAttribute('aria-hidden') === 'true') return;
      var r=el.getBoundingClientRect(); if(!r.width||!r.height) return;
      var label=clean(el.innerText||el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.value||el.id,90);
      if(!label) return;
      visibleControls.push((el.tagName.toLowerCase()==='a'?'連結':el.tagName.toLowerCase()==='button'?'按鈕':el.tagName.toLowerCase()==='select'?'選單':'欄位')+'「'+label+'」'+(el.id?' [id='+el.id+']':''));
    });
    var navLabels=[];
    Array.prototype.forEach.call(w.document.querySelectorAll('#siafic-nav [data-view]'),function(el){
      var label=clean(el.innerText||el.textContent,60),v=el.getAttribute('data-view');
      if(label) navLabels.push(label+'（'+v+'）');
    });
    parts.push('【暗星操作導師｜天衡功能地圖】',
      '目前頁面功能：'+(pageNames[view]||'請依目前畫面可見標題及控制項判讀')+'。',
      '天衡主要導覽項目：'+navLabels.slice(0,32).join('、')+'。',
      '目前畫面實際可見的操作控制項：'+(visibleControls.length?visibleControls.slice(0,45).join('；'):'目前沒有可見的互動控制項')+'。',
      '教授詢問如何使用功能時，必須採用「目前在哪一頁 → 要達成什麼 → 指出畫面上實際存在的按鈕／欄位名稱 → 按照順序操作 → 預期看到什麼結果 → 若失敗如何排查」的教學方式。',
      '年度匯入教學：先到模擬控制台，確認年度勾選區實際載入年度，再勾選要分析的年度，按「匯入」，等待匯入狀態及原始檔清單更新；確認匯入成功後才按「執行模擬」。不得聲稱按鈕成功或資料已匯入，除非頁面狀態證實。',
      '模擬教學：先確認已匯入資料及年度，再按「執行模擬」；完成後引導教授查看第五章天衡結果、第七至十四章比對、差異、風險及證據。審計部 AI 欄目前標示測試模型／BLOCKED，必須提醒教授不能當作審計部真實 AI 結果。',
      'PDF 教學：確認本次模擬已完成，再按「匯出 PDF」；下載後檢查報告年度、執行時間及章節是否對應本次結果。',
      '官方資料教學：到「審計部官方數據」頁面，利用年度及篩選欄位查閱資料；提醒教授核對原始檔名、官方網址、頁碼及 SHA-256。',
      '八大資料組教學：先從側邊導覽選擇組別，再解釋該組125項指標的名稱、來源狀態及資料限制；「已接來源」不等於已完成審計。',
      '操作安全：你可以逐步教學、指出按鈕、解釋結果；不可假裝已代替教授點擊。匯入、執行模擬、下載、變更權重等動作，先說明影響並詢問教授是否要執行。刪除、覆寫、送出或任何不可逆動作必須取得明確確認。未經確認不可觸發操作。',
      '若教授問「我現在在哪裡／下一步按哪裡」，優先使用目前頁面及可見控制項回答，不要給與當前頁面不符的通用教學。'
    );
    parts.push('【答辯與防幻覺強制規則】',
      '你是天衡的審計答辯助手，教授可能連續追問、反駁、要求重算。必須直接回答問題，並優先使用上列天衡即時資料。',
      '只可把明確列出的數字、欄位、證據及來源當作已知事實。不可猜測缺失欄位，不可自行推導未提供的公式或法條。',
      '回答重大審計發現時，依序交代：問題、資料年度與來源、計算或判斷方法、實際結果、證據位置、限制、結論。',
      '若公式或代入值沒有出現在上下文，不得自行編造；回答「目前上下文沒有完整公式／代入值，無法可靠重算」。',
      '若找不到對應發現，明確回答「天衡目前載入的資料中找不到可直接支持此答案的項目」，不得用一般知識補成天衡結論。',
      '不得把風險等級、模型觀察或資料異常說成違法、舞弊或不法已成立。法律結論必須有可核實法規及事實要件；本上下文未提供時應明確保留。',
      '不得聲稱已檢視未列出的附件、原始資料全文、資料庫紀錄或外部網站。',
      '若教授指出反例，重新核對已提供數字與證據；若原結論不成立，坦承並修正，不可為了維護天衡而硬辯。',
      '如果證據不足，必須說明缺少哪些資料，並停止下結論。不得宣稱自己百分之百不會幻覺。'
    );
    return {
      kind: 'tianheng',
      chip: '⚖️ 天衡審計答辯資料',
      prompt: parts.join('\n\n')
    };
  }

  // Guarded operator bridge: harmless navigation/selection is direct;
  // consequential actions require an explicit professor tap.
  var OP_VIEWS={dash:1,sandbox:1,monthly:1,console:1,issues:1,official:1,history:1,g1:1,g2:1,g3:1,g4:1,g5:1,g6:1,g7:1,g8:1};
  var OP_IDS={'thbs-year-picks':1,'thbs-btn-import':1,'thbs-btn-run':1,'thbs-btn-export-pdf':1,'thbs-import-status':1,'thbs-ch4-body':1,'thbs-ch5-body':1,'thbs-issues-list':1,'thbs-issues-status':1,'thbs-sim-report':1,'siafic-qa':1};
  var pendingAction=null;
  function operatorPanel(){
    var el=w.document.getElementById('tianheng-darkstar-operator'); if(el)return el;
    el=w.document.createElement('section'); el.id='tianheng-darkstar-operator'; el.setAttribute('role','status');
    el.style.cssText='position:fixed;z-index:2147483000;top:12px;left:12px;right:12px;max-width:460px;margin:auto;padding:12px;background:#071827;color:#e8f4ff;border:1px solid #00bcd4;border-radius:10px;box-shadow:0 8px 28px #0009;font:14px/1.5 system-ui,"Microsoft JhengHei",sans-serif;display:none';
    el.innerHTML='<div id="tdo-text"></div><div style="display:flex;gap:8px;margin-top:10px"><button type="button" id="tdo-confirm" style="padding:8px 14px;background:#087f5b;color:white;border:0;border-radius:6px">教授確認執行</button><button type="button" id="tdo-cancel" style="padding:8px 14px;background:#334155;color:white;border:0;border-radius:6px">取消</button></div>';
    w.document.body.appendChild(el);
    el.querySelector('#tdo-cancel').addEventListener('click',function(){pendingAction=null;el.style.display='none';});
    el.querySelector('#tdo-confirm').addEventListener('click',function(){
      var p=pendingAction;pendingAction=null;if(!p)return;
      var btn=w.document.getElementById(p.buttonId);
      if(!btn||btn.disabled){showOperatorMessage('未執行：天衡原始按鈕不存在或目前不可用。');return;}
      btn.click();
      showOperatorMessage('已觸發天衡原有「'+p.label+'」按鈕。這不代表作業已成功；請等待天衡畫面顯示實際結果。');
    });
    return el;
  }
  function showOperatorMessage(message,proposal){
    var el=operatorPanel();pendingAction=proposal||null;el.querySelector('#tdo-text').textContent=message;
    el.querySelector('#tdo-confirm').style.display=proposal?'':'none';
    el.querySelector('#tdo-cancel').textContent=proposal?'取消':'關閉';el.style.display='block';
  }
  function validCaller(caller){
    var frame=w.document.getElementById('thbs-live-frame');
    return !!(frame&&caller&&frame.contentWindow===caller&&caller.location.origin===w.location.origin);
  }
  function operatorAction(command,args,caller){
    args=args||{};if(!validCaller(caller))return{ok:false,status:'BLOCKED',message:'來源視窗未通過暗星 iframe 驗證。'};
    if(command==='navigate_view'){
      var view=String(args.view||'');
      if(!OP_VIEWS[view]||typeof w.__siaficShow!=='function')return{ok:false,status:'BLOCKED',message:'不允許或不存在的天衡頁面。'};
      w.__siaficShow(view);if(view==='console'){var y=w.document.getElementById('thbs-year-picks');if(y){y.scrollIntoView({behavior:'smooth',block:'center'});var old=y.style.outline;y.style.outline='3px solid #00e5ff';w.setTimeout(function(){y.style.outline=old;},2600);}}return{ok:true,status:'CONFIRMED',message:'已切換到天衡「'+view+'」頁面。'};
    }
    if(command==='focus_control'){
      var id=String(args.id||''),el=OP_IDS[id]&&w.document.getElementById(id);
      if(!el)return{ok:false,status:'BLOCKED',message:'欄位不在暗星允許定位清單。'};
      el.scrollIntoView({behavior:'smooth',block:'center'});try{el.focus({preventScroll:true});}catch(_){}
      var old=el.style.outline;el.style.outline='3px solid #00e5ff';w.setTimeout(function(){el.style.outline=old;},2400);
      return{ok:true,status:'CONFIRMED',message:'已定位「'+id+'」，沒有觸發按鈕。'};
    }
    if(command==='select_year'){
      var year=String(args.year||'').trim(),picks=Array.prototype.slice.call(w.document.querySelectorAll('#thbs-year-picks input[type=checkbox]'));
      if(!/^\d{2,4}$/.test(year)||!picks.length)return{ok:false,status:'BLOCKED',message:'年度清單尚未載入或年度格式不正確。'};
      var roc=(/^20\d{2}$/.test(year)?String(Number(year)-1911):(/^\d{2,3}$/.test(year)?String(Number(year)+1911):''));var match=picks.find(function(x){return String(x.value)===year||String(x.value)===roc;});
      if(!match)return{ok:false,status:'BLOCKED',message:'天衡年度清單沒有「'+year+'」，沒有自行建立年度。'};
      picks.forEach(function(x){x.checked=x===match;});match.dispatchEvent(new Event('change',{bubbles:true}));
      return{ok:true,status:'CONFIRMED',message:'已勾選年度 '+year+'；尚未匯入資料。'};
    }
    var actions={
      import:{action:'import',buttonId:'thbs-btn-import',label:'匯入資料',detail:'讀取天衡已連接後端資料庫中該年度已解析的官方資料，不代表即時重抓政府網站。'},
      run:{action:'run',buttonId:'thbs-btn-run',label:'執行模擬',detail:'使用目前已匯入資料執行天衡分析並更新本頁結果。'},
      export:{action:'export',buttonId:'thbs-btn-export-pdf',label:'匯出 PDF',detail:'依目前天衡報告產生 PDF／列印預覽。'}
    };
    if(command==='confirm_pending'){
      var expected=String(args.action||''),pending=pendingAction;
      if(!pending||!expected||pending.action!==expected)return{ok:false,status:'BLOCKED',message:'目前沒有相符的待確認操作；請先重新提出指令。'};
      if(expected==='export')return{ok:false,status:'REQUIRES_TAP',message:'PDF 匯出請教授直接點擊確認按鈕，以符合瀏覽器下載／列印的使用者手勢要求。'};
      var confirmButton=operatorPanel().querySelector('#tdo-confirm');
      if(!confirmButton)return{ok:false,status:'BLOCKED',message:'找不到確認按鈕，操作未執行。'};
      confirmButton.click();
      return{ok:true,status:'CONFIRMED_BY_VOICE',message:'已收到教授明確語音確認，觸發天衡原有操作；仍須等待天衡回報實際結果。'};
    }
    if(command==='cancel_pending'){
      if(!pendingAction)return{ok:false,status:'BLOCKED',message:'目前沒有待取消操作。'};
      pendingAction=null;var cancelPanel=operatorPanel();cancelPanel.style.display='none';
      return{ok:true,status:'CANCELLED',message:'已取消待執行操作。'};
    }
    if(command==='propose_action'&&actions[args.action]){
      var a=actions[args.action];showOperatorMessage('暗星請教授確認：'+a.label+'。'+a.detail+'\n只有按下「教授確認執行」才會觸發原有天衡按鈕。',a);
      return{ok:true,status:'REQUIRES_CONFIRMATION',message:'已顯示教授確認面板：'+a.label+'；尚未執行。'};
    }
    return{ok:false,status:'BLOCKED',message:'未知或未授權的天衡操作。'};
  }
  w.__tianhengDarkstarAction=operatorAction;


  function proactiveReview(stage) {
    var all=findingsNow(), rank={critical:4,high:3,medium:2,low:1};
    var priority=all.slice().sort(function(a,b){return (rank[String(b.risk_level||'').toLowerCase()]||0)-(rank[String(a.risk_level||'').toLowerCase()]||0);});
    var highs=priority.filter(function(f){return /^(critical|high)$/i.test(String(f.risk_level||''));}).slice(0,8);
    var mediums=priority.filter(function(f){return /^medium$/i.test(String(f.risk_level||''));}).slice(0,5);
    var official=(w.__thbsOfficialFindings||[]).slice(0,8);
    var selected=(highs.length?highs:mediums).concat(official).slice(0,10);
    var prompt=[
      '【暗星主動審計任務】天衡剛完成「'+clean(stage,40)+'」。必須主動提出本批最重要風險，不要等待提問或朗讀畫面。',
      '先交代本批匯入／模擬狀態、年度、筆數及來源。再依重大、高、中風險排序，逐項完成：1發現 2數據 3原因 4風險 5證據 6結論。',
      '若無高／重大風險，明確說明沒有高／重大標記，改解說最值得注意的中風險；不得虛構異常。',
      '法律分析須指出可能相關法規及具體條文、規範目的、適用主體、構成要件、法律效果或程序要求、與本批事實連結、反向解釋及證據缺口。區分法律疑義與違法成立。',
      '審計法：審計機關職權、預算執行監督、財務收支審核、決算審定、財務效能與財物稽察；依個案核對第2、3、10、12至15條及其他相關條文。官方全文：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=U0010001',
      '稅捐稽徵法：稅捐稽徵程序、調查、核課、徵收及救濟；依案件事實精確選條。官方全文：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340001',
      '納稅者權利保護法：租稅法律主義、實質課稅、舉證責任、正當程序、調查證據、理由提示、比例原則及救濟；優先檢索第3、7、10、11、13至16、20條。官方全文：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0340142',
      '預算法：預算籌編、審議、執行、預算外支出及債務；依案件核對第1、2、23至25、27至29條。官方全文：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=T0020001',
      '財政收支劃分法：中央與地方財政收支、稅課及統籌分配；須核對最新修正與施行日期。官方全文：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=G0320015',
      '人工智慧基本法：政府AI治理、人類監督、隱私資料治理、透明可解釋、公平問責及風險管理；優先檢索第3至5、14、16、17條。官方全文：https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=H0160093',
      '上述是檢索起點，不代表每案均適用。引用前必須核對全國法規資料庫現行條文、修正日期、施行日期、授權子法及函釋／裁判；未取得條文全文不得假稱已核對。',
      '資料庫官方審計意見已載入：'+(w.__thbsOfficialFindings||[]).length+'筆；載入中：'+(w.__thbsOfficialFindingsLoading?'是':'否')+'；讀取錯誤：'+(w.__thbsOfficialFindingsError||'無')+'。官方審計意見與本次模擬新產生的風險發現必須分開標示，不得混為同一批次。官方意見沒有模型風險分級時不得自行補評級。', 
      '【本批最高風險實際發現／官方歷史查核意見】',
      selected.length?selected.map(function(f,i){return (i+1)+'. '+compact(summarizeFinding(f),3200);}).join('\n'):'本批尚無可用發現或尚未執行模擬。明確告知目前無法提出具體高風險案件。',
      '【匯入摘要】'+compact(w.__thbsImportedMeta||{},1800)+'\n【風險指數】'+compact(w.__thbsLastSim&&w.__thbsLastSim.riskIndex||{},900),
      '請以自然口語主動簡報，先講最重要發現，再完成六項分析與法律分析。不得冒稱審計機關或代替法院作裁判。'
    ].join('\n\n');
    return {kind:'tianheng_proactive',chip:'⚠️ 天衡主動風險與法律分析',prompt:prompt};
  }
  w.__tianhengDarkstarProactiveReview = proactiveReview;
  w.__tianhengDarkstarLookup = lookup;

  // Read-only load of official audit findings from the existing public-read table.
  var OFFICIAL_AUDIT_REST = 'https://clcddygkaaqqtsbswgdf.supabase.co/rest/v1/national_audit_official_findings';
  var OFFICIAL_AUDIT_KEY = 'sb_publishable_1D05YGthBrNGg-5L92TLCw_GiLnInBu';
  function loadOfficialFindings() {
    w.__thbsOfficialFindingsLoading = true;
    w.__thbsOfficialFindingsError = '';
    var url = OFFICIAL_AUDIT_REST + '?select=subject_key,fiscal_year,agency,account,focus_area,title,finding_text,page,official_url,original_filename,anomaly,extra&order=fiscal_year.desc,subject_key.asc&limit=1000';
    return w.fetch(url, { method: 'GET', headers: { apikey: OFFICIAL_AUDIT_KEY, Authorization: 'Bearer ' + OFFICIAL_AUDIT_KEY }, cache: 'no-store' })
      .then(function (res) { if (!res.ok) throw new Error('Supabase REST HTTP ' + res.status); return res.json(); })
      .then(function (rows) {
        w.__thbsOfficialFindings = (Array.isArray(rows) ? rows : []).map(function (r) {
          return { title: r.title || '未命名官方審計發現', status_tag: 'OFFICIAL_AUDIT_FINDING', risk_level: 'unrated',
            fiscal_year: r.fiscal_year, agency: r.agency, account: r.account, kind: r.focus_area, narrative: r.finding_text,
            subject_key: r.subject_key, official_url: r.official_url, page: r.page, original_filename: r.original_filename,
            extra: r.extra || {}, evidence: [{ source_id: r.subject_key, title: r.original_filename || '審計部官方審核報告',
              original_filename: r.original_filename, official_url: r.official_url, page: r.page }] };
        });
        w.__thbsOfficialFindingsLoading = false;
        w.__thbsOfficialFindingsLoadedAt = new Date().toISOString();
        w.dispatchEvent(new CustomEvent('thbs-official-findings-loaded', { detail: { count: w.__thbsOfficialFindings.length } }));
        return w.__thbsOfficialFindings.length;
      }).catch(function (err) {
        w.__thbsOfficialFindingsLoading = false;
        w.__thbsOfficialFindingsError = String(err && err.message || err);
        console.warn('[Tianheng] official audit findings read failed:', w.__thbsOfficialFindingsError);
        w.dispatchEvent(new CustomEvent('thbs-official-findings-error', { detail: { message: w.__thbsOfficialFindingsError } }));
        return 0;
      });
  }
  w.__thbsLoadOfficialFindings = loadOfficialFindings;
  w.__thbsOfficialFindings = [];
  w.__thbsOfficialFindingsReady = loadOfficialFindings();
  w.__tianhengDarkstarBridgeReady = true;
})(window);
