/* Tianheng -> Dark Star evidence bridge. Read-only: no backend writes, no external calls. */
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
    [w.__thbsFindings, w.__thbsLastSim && w.__thbsLastSim.findings].forEach(function (arr) {
      if (!Array.isArray(arr)) return;
      arr.forEach(function (f) {
        var key = [f.title, f.fiscal_year, f.agency, f.account, f.kind].join('|');
        if (!seen[key]) { seen[key] = true; out.push(f); }
      });
    });
    return out;
  }
  function words(q) {
    return String(q || '').toLowerCase().split(/[\s，。！？、,.!?；;：:「」『』（）()\[\]【】]+/)
      .map(function (x) { return x.trim(); }).filter(function (x) { return x.length >= 2 && !STOP.test(x); });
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
      title: clean(f.title), status: clean(f.status_tag || f.status), risk: clean(f.risk_level),
      year: clean(f.fiscal_year), agency: clean(f.agency), account: clean(f.account || f.item),
      kind: clean(f.kind), narrative: clean(f.narrative, 1600),
      reported_value: f.reported_value == null ? null : f.reported_value,
      computed_value: f.computed_value == null ? null : f.computed_value,
      difference: f.difference == null ? null : f.difference,
      figures: fig,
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
        compact(f.figures, 1000), compact(f.evidence, 1200)].join(' ').toLowerCase();
      return { f: f, s: score(q, hay) };
    }).filter(function (x) { return x.s > 0; }).sort(function (a,b) { return b.s-a.s; });
    var matchedIndicators = inds.map(function (it) {
      var hay = [it.code, it.name, it.group, it.group_name, it.notes, compact(it.source, 1200)].join(' ').toLowerCase();
      return { it: it, s: score(q, hay) };
    }).filter(function (x) { return x.s > 0; }).sort(function (a,b) { return b.s-a.s; });
    var broad = /(所有|全部|整體|總共|有哪些|問題清單|發現清單|125項|八大資料組)/.test(q);
    var chosenFindings = matchedFindings.length ? matchedFindings.slice(0, 7).map(function (x) { return summarizeFinding(x.f); })
      : (broad ? findings.slice(0, 10).map(summarizeFinding) : []);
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
      '【天衡即時資料上下文｜唯讀】',
      '目前頁面：' + (view || '未取得') + '；使用者勾選年度：' + (selected.length ? selected.join('、') : '未取得／尚未選擇') + '。',
      '正式指標清單讀取筆數：' + counts.total + '；已接官方來源 ' + counts.connected + '；部分接上 ' + counts.partial + '；未接 ' + counts.not_connected + '。這些是指標來源狀態，不等於已完成審計。',
      '目前可取得的問題清單：' + findings.length + ' 則。'
    ];
    if (imported) parts.push('最近匯入資訊：' + compact(imported, 1800));
    else parts.push('最近匯入資訊：頁面尚未公開可核對的匯入摘要。');
    if (sim && sim.riskIndex) parts.push('最近模擬風險指數：' + compact(sim.riskIndex, 900));
    if (chosenFindings.length) parts.push('【與問題相關的天衡發現】\n' + chosenFindings.map(function (x,i) { return (i+1)+'. '+compact(x,3600); }).join('\n'));
    else parts.push('【與問題相關的天衡發現】目前沒有找到可直接匹配的已載入發現。不得將未匹配解讀為「沒有問題」；應告知使用者目前查不到對應案件，請提供案件標題、年度或指標代碼。');
    if (chosenIndicators.length) parts.push('【相關125項指標】\n' + chosenIndicators.map(function (x,i) { return (i+1)+'. '+compact(x,2200); }).join('\n'));
    else parts.push('【相關125項指標】目前沒有找到可直接匹配的指標。');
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
    parts.push('【暗星同步教學輸出規格｜文字、手寫、公式、圖形必須融合】',
      '請先以繁體中文自然語言完整回答教授，不可只輸出 JSON。講解中遇到重要概念、公式或因果關係時，最後另附一個 fenced JSON code block，內容必須是 { "lesson_payload": { "speak": true, "clear": false, "blocks": [...] } }，供頁面逐段同步呈現；不要把 JSON 當作口語答案朗讀。',
      'lesson_payload.blocks 格式：{"type":"text|formula|diagram|pause", "text":"本段說明或標籤", "narration":"與本段同步朗讀的繁體中文", "strokes":[{"d":"SVG path data", "x":0, "y":0, "scale":1, "color":"#f5f0dc", "strokeWidth":3.8, "duration":180}], "holdMs":0}。',
      '每個 block 依照老師講解順序排列；文字放在 text block，公式符號放在 formula block，箭頭、流程、座標圖放在 diagram block。narration 與該 block 的筆畫會同時播放。',
      'text block 可以提供 text 而將 strokes 留空；頁面會使用免費 hanzi-writer-data 2.0.1 筆順中線資料，把支援的繁體中文字逐筆寫出，未收錄字元會明確回報。這是標準字形筆順，不冒充個人自由手寫。',
      '公式的數學符號、箭頭、流程、座標圖仍須提供實際 SVG path 筆畫；中文或數字可由頁面字形筆順引擎補畫。SVG 座標使用目前瀏覽器視窗座標系（左上角 0,0），筆跡直接疊在天衡原始數據上；允許重疊。',
      '若無法可靠產生某段的真實筆畫，該段 strokes 必須留空，不可捏造路徑或宣稱已經畫出；仍可用 narration 解說並標示該段尚無手寫筆畫。',
      '公式必須先核對天衡上下文中的公式與數值；資料不足時不可自行編造數字、法條或審計結論。教學圖只能表達已知關係，不能把推測畫成已證實事實。',
      '一般文字回答與 lesson_payload 必須內容一致。lesson_payload 只供視覺與語音同步呈現，不得取代完整文字答案。'
    );
    return {
      kind: 'tianheng',
      chip: '⚖️ 天衡審計答辯資料',
      prompt: parts.join('\n\n')
    };
  }
  function presentLesson(answer) {
    if (typeof answer === 'string') {
      try { answer = JSON.parse(answer); } catch (_) { return false; }
    }
    var payload = answer && (answer.lesson_payload || answer.lesson || answer.teaching);
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch (_) { return false; }
    }
    if (!payload || !Array.isArray(payload.blocks) || !payload.blocks.length) return false;
    w.dispatchEvent(new CustomEvent('aivault:darkstar-lesson', { detail: payload }));
    return true;
  }
  w.__tianhengDarkstarLookup = lookup;
  w.__tianhengDarkstarPresentLesson = presentLesson;
  w.__tianhengDarkstarBridgeReady = true;
})(window);
