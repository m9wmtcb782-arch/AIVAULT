/* Tianheng legal-engine acceptance checklist.
 * This records manual verification only; it does not assert that legal reasoning
 * capabilities are implemented or passed.
 */
(() => {
  const KEY = 'aivault:tianheng:legal-acceptance:v1';
  const items = [
    ['law-version', '能辨識法條版本、生效日期及適用範圍'],
    ['law-text', '能區分法條原文與模型自己的解釋'],
    ['methods', '能提供文義、體系、歷史及目的解釋'],
    ['syllogism', '能建立法律大前提與事實小前提'],
    ['subsumption', '能逐項進行構成要件涵攝'],
    ['counterargument', '能提出相反解釋及不利證據'],
    ['traceability', '能追溯每項法律主張的資料來源'],
    ['uncertainty', '能指出證據不足及尚待人工判斷事項'],
    ['report', '能將法律分析匯出至完整審計報告']
  ];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
  const mount = () => {
    const host = document.getElementById('siafic-dash');
    if (!host || document.getElementById('th-legal-acceptance')) return;
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { saved = {}; }
    const style = document.createElement('style');
    style.textContent = `
      #th-legal-acceptance{margin:14px 0 20px;padding:14px;background:#0b1c2e;border:1px solid #236080;border-radius:10px;color:#d5e8f7}
      #th-legal-acceptance h2{font-size:15px;color:#7ee7ff;margin:0 0 6px}
      #th-legal-acceptance .thla-note{font-size:12px;line-height:1.55;color:#9fbcd0;margin:0 0 12px}
      #th-legal-acceptance .thla-progress{height:8px;background:#142b3d;border-radius:8px;overflow:hidden;margin:8px 0 12px}
      #th-legal-acceptance .thla-progress>span{display:block;height:100%;background:#2dd4bf;width:0;transition:width .15s}
      #th-legal-acceptance .thla-row{display:flex;gap:9px;align-items:flex-start;padding:9px 4px;border-top:1px solid #16344f;font-size:13px;line-height:1.45}
      #th-legal-acceptance input{accent-color:#2dd4bf;width:17px;height:17px;flex:0 0 auto;margin-top:1px}
      #th-legal-acceptance .thla-foot{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:#9fbcd0}
      #th-legal-acceptance button{background:#0d2840;border:1px solid #2a6a9a;color:#d5e8f7;padding:6px 10px;border-radius:6px;cursor:pointer}
      #th-legal-acceptance .thla-status{color:#7ee7ff;font-weight:700}
    `;
    document.head.appendChild(style);
    const section = document.createElement('section');
    section.id = 'th-legal-acceptance';
    section.innerHTML = `
      <h2>法律解釋引擎｜九項驗收需求</h2>
      <p class="thla-note">勾選代表已由使用者／測試人員實際驗證；此清單會儲存在目前瀏覽器。本清單本身不是法律推理引擎，也不會把未測試功能標示為通過。</p>
      <div class="thla-foot"><span id="thla-count" class="thla-status">已驗收 0／9</span><span id="thla-save">尚未變更</span></div>
      <div class="thla-progress" role="progressbar" aria-label="法律引擎驗收進度" aria-valuemin="0" aria-valuemax="9" aria-valuenow="0"><span></span></div>
      <div id="thla-items"></div>
      <div class="thla-foot" style="margin-top:10px"><span>狀態：人工驗收紀錄，非自動測試結果。</span><button type="button" id="thla-reset">清除本機勾選</button></div>
    `;
    host.appendChild(section);
    const list = section.querySelector('#thla-items');
    items.forEach(([id, label]) => {
      const row = document.createElement('label');
      row.className = 'thla-row';
      row.innerHTML = '<input type="checkbox" data-check="' + esc(id) + '"><span>' + esc(label) + '</span>';
      const input = row.querySelector('input');
      input.checked = saved[id] === true;
      input.addEventListener('change', () => {
        saved[id] = input.checked;
        persist();
        render();
      });
      list.appendChild(row);
    });
    function persist() {
      try {
        localStorage.setItem(KEY, JSON.stringify(saved));
        section.querySelector('#thla-save').textContent = '已儲存於本機瀏覽器';
      } catch (_) {
        section.querySelector('#thla-save').textContent = '本機儲存不可用，勾選僅暫存於此頁';
      }
    }
    function render() {
      const count = items.filter(([id]) => saved[id] === true).length;
      section.querySelector('#thla-count').textContent = '已驗收 ' + count + '／' + items.length;
      section.querySelector('.thla-progress > span').style.width = (count / items.length * 100) + '%';
      section.querySelector('.thla-progress').setAttribute('aria-valuenow', String(count));
    }
    section.querySelector('#thla-reset').addEventListener('click', () => {
      if (!window.confirm('確定清除這九項驗收勾選？')) return;
      saved = {};
      section.querySelectorAll('input[type="checkbox"]').forEach((el) => { el.checked = false; });
      persist();
      render();
    });
    render();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
