<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
<title>AI 翻譯器</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Noto Sans TC", sans-serif;
  background: #f2f2f7;
  color: #000;
  min-height: 100dvh;
  padding-bottom: 100px;
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  background: #f2f2f7;
  position: sticky;
  top: 0;
  z-index: 10;
}
.icon-btn {
  width: 36px; height: 36px;
  border-radius: 50%;
  background: #e5e5ea;
  border: none;
  display: grid;
  place-items: center;
  font-size: 16px;
  cursor: pointer;
}
.title { font-size: 17px; font-weight: 600; }
.pro {
  background: #007aff;
  color: #fff;
  padding: 6px 16px;
  border-radius: 20px;
  font-size: 14px;
  font-weight: 600;
  border: none;
}
.interpreter-panel {
  margin: 0 16px 12px; padding: 14px 16px; border-radius: 16px;
  background: #eaf3ff; border: 1px solid #cfe2ff;
}
.interpreter-head { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.interpreter-title { font-size:15px; font-weight:650; }
.interpreter-desc { margin-top:6px; color:#53657d; font-size:12px; line-height:1.5; }
.interpreter-state { margin-top:8px; font-size:13px; color:#245b9e; }
.interpreter-start {
  border:0; border-radius:20px; padding:9px 15px; background:#007aff;
  color:#fff; font-size:14px; font-weight:600; white-space:nowrap;
}
.interpreter-start.active { background:#ff3b30; }
.lang-bar {
  margin: 6px 16px 10px;
  background: #e5e5ea;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  font-size: 15px;
  font-weight: 500;
}
.lang-name { cursor: pointer; padding: 4px 6px; border-radius: 8px; }
.lang-name:active { background: #d1d1d6; }
.swap { color: #007aff; font-size: 18px; cursor: pointer; }
.input-card {
  margin: 0 16px;
  background: #fff;
  border-radius: 18px;
  padding: 16px;
  min-height: 200px;
  display: flex;
  flex-direction: column;
  box-shadow: 0 1px 4px rgba(0,0,0,0.05);
}
.lang-label { font-size: 13px; color: #8e8e93; margin-bottom: 6px; }
textarea {
  width: 100%;
  border: none;
  outline: none;
  resize: none;
  font-size: 20px;
  font-family: inherit;
  min-height: 80px;
  background: transparent;
  color: #000;
  flex: 1;
}
textarea::placeholder { color: #c7c7cc; font-size: 28px; font-weight: 400; }
.paste-btn {
  background: #e5f1ff;
  color: #007aff;
  border: none;
  padding: 8px 14px;
  border-radius: 20px;
  font-size: 14px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  align-self: flex-start;
  margin-top: 8px;
}
.card-bottom {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 12px;
}
.model-chip {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #f2f2f7;
  border-radius: 20px;
  padding: 6px 12px;
  font-size: 13px;
  cursor: pointer;
}
.grid-btn {
  width: 36px; height: 36px;
  border-radius: 50%;
  background: #f2f2f7;
  border: none;
  display: grid;
  place-items: center;
  font-size: 16px;
  cursor: pointer;
}
.output-card {
  margin: 10px 16px;
  background: #fff;
  border-radius: 18px;
  padding: 16px;
  min-height: 80px;
  box-shadow: 0 1px 4px rgba(0,0,0,0.05);
}
.output-text { font-size: 18px; line-height: 1.5; white-space: pre-wrap; }
.offline-row {
  margin: 10px 16px;
  background: #fff;
  border-radius: 14px;
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-shadow: 0 1px 4px rgba(0,0,0,0.04);
}
.action-row {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 28px;
  margin: 18px 0 8px;
}
.circle-btn {
  width: 56px; height: 56px;
  border-radius: 50%;
  background: #fff;
  border: none;
  display: grid;
  place-items: center;
  font-size: 22px;
  box-shadow: 0 2px 8px rgba(0,0,0,0.08);
  cursor: pointer;
}
.mic-big {
  width: 72px; height: 72px;
  background: #007aff;
  color: #fff;
  font-size: 30px;
  box-shadow: 0 4px 16px rgba(0,122,255,0.35);
}
.mic-big.listening { background: #ff3b30; }
.bottom-bar {
  position: fixed;
  bottom: 0; left: 0; right: 0;
  background: #fff;
  border-radius: 24px 24px 0 0;
  padding: 10px 16px 28px;
  display: flex;
  justify-content: space-around;
  box-shadow: 0 -2px 12px rgba(0,0,0,0.06);
}
.tab {
  background: none;
  border: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  font-size: 10px;
  color: #8e8e93;
  cursor: pointer;
}
.tab.active { color: #007aff; }
.tab-icon { font-size: 22px; margin-bottom: 2px; }
.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.4);
  display: none;
  align-items: flex-end;
  z-index: 100;
}
.modal-overlay.show { display: flex; }
.modal {
  background: #f2f2f7;
  width: 100%;
  border-radius: 20px 20px 0 0;
  padding: 16px 16px 40px;
  max-height: 85dvh;
  overflow: auto;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
.model-list { background: #fff; border-radius: 16px; overflow: hidden; }
.model-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid #e5e5ea;
  cursor: pointer;
}
.model-item:last-child { border-bottom: none; }
.model-item.selected { background: #f0f7ff; }
.model-icon {
  width: 36px; height: 36px;
  border-radius: 10px;
  background: #f2f2f7;
  display: grid;
  place-items: center;
  font-size: 16px;
  flex-shrink: 0;
}
.model-name { font-weight: 600; font-size: 15px; }
.model-desc { font-size: 12px; color: #8e8e93; }
.pro-badge {
  background: #007aff;
  color: #fff;
  font-size: 10px;
  padding: 2px 6px;
  border-radius: 6px;
  margin-left: 6px;
  font-weight: 600;
}
.pro-max { background: #5856d6; }
.toggle {
  width: 51px; height: 31px;
  background: #e5e5ea;
  border-radius: 16px;
  position: relative;
  cursor: pointer;
}
.toggle.on { background: #34c759; }
.toggle::after {
  content: "";
  position: absolute;
  width: 27px; height: 27px;
  background: #fff;
  border-radius: 50%;
  top: 2px; left: 2px;
  transition: 0.2s;
  box-shadow: 0 2px 4px rgba(0,0,0,0.2);
}
.toggle.on::after { left: 22px; }
.speak-btn { background: none; border: none; font-size: 20px; cursor: pointer; margin-left: 8px; }
.status { font-size: 12px; color: #8e8e93; margin-top: 4px; }
.user-info {
  margin: 6px 16px;
  background: #fff;
  border-radius: 14px;
  padding: 10px 16px;
  font-size: 13px;
  color: #333;
  display: flex;
  justify-content: space-between;
  align-items: center;
  box-shadow: 0 1px 3px rgba(0,0,0,0.04);
}
.user-id { font-size: 12px; color: #8e8e93; }
.lang-picker-top { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.lang-tab {
  flex: 1;
  text-align: center;
  padding: 10px 12px;
  border-radius: 20px;
  background: #e5e5ea;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}
.lang-tab.active { background: #fff; color: #007aff; }
.lang-search {
  width: 100%;
  padding: 10px 14px;
  border: none;
  border-radius: 12px;
  background: #fff;
  font-size: 16px;
  margin-bottom: 12px;
  outline: none;
}
.lang-section-title { font-size: 13px; color: #8e8e93; margin: 12px 0 6px 4px; font-weight: 500; }
.lang-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: #fff;
  border-bottom: 1px solid #e5e5ea;
  cursor: pointer;
  font-size: 16px;
}
.lang-item:first-child { border-radius: 14px 14px 0 0; }
.lang-item:last-child { border-bottom: none; border-radius: 0 0 14px 14px; }
.lang-item.selected { color: #007aff; font-weight: 600; }
.lang-list { background: #fff; border-radius: 14px; overflow: hidden; margin-bottom: 8px; }
.dl-icon { color: #007aff; font-size: 18px; }
.dl-icon.done { color: #34c759; }
.pack-note { font-size: 12px; color: #8e8e93; margin: 8px 4px 0; }
</style>
</head>
<body>

<header>
  <button class="icon-btn" onclick="location.reload()">⏱</button>
  <div class="title">AI 翻譯器</div>
  <button class="pro">Pro</button>
  <button class="icon-btn" onclick="showSettings()">⚙</button>
</header>

<div class="user-info" id="userInfo" style="display:none;">
  <span>👤 <span id="userName">已登入</span></span>
  <span class="user-id" id="userId"></span>
</div>

<div class="lang-bar">
  <span class="lang-name" id="langFrom" onclick="openLangPicker('from')">繁體中文（台灣）</span>
  <span class="swap" onclick="swapLang()">⇄</span>
  <span class="lang-name" id="langTo" onclick="openLangPicker('to')">英語（英國）</span>
</div>

<div class="interpreter-panel">
  <div class="interpreter-head">
    <div>
      <div class="interpreter-title">雙向即時口譯</div>
      <div class="interpreter-desc">固定使用上方兩種語言，採輪流接話：每句辨識完成後翻譯並播放，再切換下一方語言。本版不做聲紋辨識或同時多人辨識。</div>
    </div>
    <button class="interpreter-start" id="interpreterBtn" type="button" onclick="toggleInterpreter()">開始口譯</button>
  </div>
  <div class="interpreter-state" id="interpreterState" aria-live="polite">目前未啟動</div>
  <div class="interpreter-desc">語音辨識可能由瀏覽器供應商的服務處理；請勿口述機密資料。雲端翻譯亦依現有後端路由處理。</div>
</div>

<section class="interpreter-panel" id="geminiInterpreterPanel" style="background:#eefaf2;border-color:#bde8ca;">
  <div class="interpreter-head">
    <div>
      <div class="interpreter-title">Gemini 真人即時口譯（新引擎）</div>
      <div class="interpreter-desc">連續語音對語音翻譯，盡可能保留說話者語氣、速度與音高。使用雙向音訊工作階段，不使用瀏覽器逐句語音辨識。</div>
    </div>
    <div style="display:flex;gap:8px;flex-shrink:0;">
      <button class="interpreter-start" id="geminiInterpreterStart" type="button">開始</button>
      <button class="interpreter-start active" id="geminiInterpreterStop" type="button" disabled>停止</button>
    </div>
  </div>
  <label style="display:flex;gap:8px;align-items:flex-start;margin-top:12px;font-size:12px;line-height:1.5;color:#53657d;">
    <input id="geminiInterpreterConsent" type="checkbox" style="margin-top:2px;">
    我了解 Gemini 免費層級的音訊內容可能用於改善 Google 產品；不會輸入機密、個資或敏感談話。
  </label>
  <div class="interpreter-state" id="geminiInterpreterState" aria-live="polite">尚未啟動。</div>
  <div id="geminiInterpreterTranscript" style="margin-top:10px;max-height:220px;overflow:auto;background:#fff;border-radius:10px;padding:10px;font-size:13px;line-height:1.5;"></div>
  <div class="interpreter-desc">免費層級有使用配額，不保證無限供應。未確認免費層級設定前，後端預設拒絕連線；不會改用付費服務。翻譯播放期間會短暫抑制麥克風收音以降低回音。</div>
</section>
<div class="input-card">
  <div class="lang-label" id="inputLangLabel">繁體中文（台灣）</div>
  <textarea id="inputText" placeholder="輸入文字" oninput="onInput()"></textarea>
  <button class="paste-btn" onclick="pasteText()">📋 貼上</button>
  <div class="card-bottom">
    <div class="model-chip" onclick="showModal()">
      <span>🔄</span>
      <span id="currentModelName">AIVAULT AI Gateway</span>
      <span>▼</span>
    </div>
    <button class="grid-btn" onclick="clearAll()">▦</button>
    <button class="grid-btn" onclick="showHistory()" title="翻譯歷史">🕘</button>
  </div>
</div>

<div class="output-card">
  <div class="lang-label" id="outputLangLabel">英語（英國）</div>
  <div class="output-text" id="outputText">翻譯結果會顯示在這裡</div>
  <button class="speak-btn" onclick="speakOutput()">🔊</button>
  <div class="status" id="status"></div>
</div>

<div class="offline-row" onclick="toggleOffline()">
  <span><img src="data:image/png;base64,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" width="20" height="20" style="vertical-align:middle;margin-right:6px"> 離線翻譯</span>
  <div class="toggle" id="offlineToggle"></div>
</div>

<div class="action-row">
  <button class="circle-btn" onclick="openLangPicker('from')">👥</button>
  <button class="circle-btn mic-big" id="micBtn" onclick="toggleVoice()"><img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABAEAQAAABQ8GUWAAAABGdBTUEAALGPC/xhBQAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAAAmJLR0QAAKqNIzIAAAAJcEhZcwAAASwAAAEsAHOI6VIAAAAHdElNRQfqDB8AJBRdsw1XAAAHcklEQVR42u2ZfVBTVxrGfzcfJEE2EAWMtmoVlRVBGPzAj1bqbrdVaNc6Wlhrp1YZZ7q6LZatW6FWRXGlna1d61hbXexWa0entmK1aq1VbAc/MQKLFrFqI6DAgkAgBG5C7v4Rt85ujeaP5GagPDOZZOY5J3neJ+95z3vOhR70oAc96EEPfrEQ/PXD2XvB6VQPUyVEPqrSjVumShsRwVy9URJrchy6f010DD99QHyx6hulRdqXXeQ7HSq5A88pBLOKAaqnYqZodqX/qP/0yQ/1X4f30r4k2BXPQCdgNTlyLW9fXd3y4XaD2H9L+Jq9tXXOK/DGa97XI2sGrA2G9mIhUpsyY5d+x1tr+4+L2Bm8GJT9AB1gA3oDO0FcC/UGKal2zNE8a1bGVmFC6TIhGjIVXdSA3Fmg2ASdCU+bexs/yBiUFr5bB0jJwPc/VyKkAsHQZAWztmh3i/K5coXt0hvCIli61Hu6lHIZ8Nsd0BkRtTxYs+Wjwb0Gfa4LBWk00MDd/4ZZwHOg00HA/v5RLd8blR0bDv1beV6sONLsPV1eTqi7I3c12F5XDdCEpOv69Yvco5sL0mPcO/8EwALSHDDMg7Djv3eoNsxIUtRAbq73tMlTBM0QEBMj6hdPTws5CRhAOA1IHsxVAG9D2M6AxMaOeQ1NzvwVGrslu8sYkJsLqjEgHH18lKGgb5jQF1ozwFkLguH+86UyUF4HnQL0Z0Yva1XEKtB95zV9smRA/Rp1pPH4+LygRdD2Jzh7FMQngA0eGGCCkFYYuwGCVvzqourEuEnCrO/IdXinGMpigCZLH66OGvK+upE1ynRICAZpFFDjweRCUMwERTFol4AqYvibGYN45E0vaZOnBrSrVqv0ukzFWBD3wLUT4BCAyfefKr0AvdZBRCooY0F4NvzbV19RxoUZO4u7jgHVQAoggXMutB8Bx9NAhwcGXAXVFyDlA/lAb2Er0xjGee9Ik8eAlM48R1VHutME2sEQPRSYCmg9mPsZCENAuQI6i0Da0GBev7Pz4ZzULmSAPdISYf+HeZtjc3Sq+Gc4uxzEmSDMuf9cKRSCJRhjhI5j4DBU7Fr7LjM7C7uQAWFacaX44pnnrTeTMWyCUdfBmQy0ejD5GKiTQPgYWsOtjY7DZ5OVdu+1w7KcBXIXgiMzwWHMO7Ayoqz3asVGXOvfk0ZICcJksLXApZJTQuP6pCaNrjFk6UrvaJOlFSYUHAvPlzYfOvhCcyKwB6QfQKoCyQpS2/+9bCBZQDKDVAvOb6G+b+f6tpXbXg5MaQzxqHZ4CHmKYCBoNovx7avfKb5Z9LAt0D5Ip80BFoGzGtdp0AHYb7+3ABtBoQKpFzRJUJd6RLK37apnMiy1ek+afMfhpyDMAHXr5n4VHr8+1LAqOP6bBVB9EBSzgSxcjdEt4DLQBDGDIX4KVMaW5zRfnnNUcdB0TBjbRY/DRypgggXEx8sCmFDb+FVWQlOhPShSuQ1u2uB6K9TMgJpYqNGAZSCcnw7qLFNZkGHhK5LxdCkLIPNJ7+qS9Uaorwmi9GCbPfSTNukjo/rViVOEkVBbAdFDIGATEApiIlRMB2epuNVyapap4fl9G9cMhNeve1+TrHeCDy4Ai67/11Ru+VydMPE9KsHWBpoImDQMtK8BArSfA3MQtOxwWhuyWyrBN8HLasDo0bc/2Gan8cCjX1IF2ECxBETgWjFoCkHIhA4FdNwAKUZKBOldX+qSZxv8CVoBHssBogFXk5MKyno4fAH2TiXqn42ifdtesU/tNLG9scA0C66E+1KRbDXAlQEDn4WCMzD4MuBqhEKAeUABOE3VE64O+Mvw5i8amnjGuYoT5SYSK+fzSbcxYMp42L8ZAmN+NkACgo/nC5XJf0RjrSm6II8uWWrAT+ufmGt3DR5uX4KWLZaCrZ5ck3QtA26jEGJ19+C3Q3EIYJbTABmLoD4WRr7lnrckQZkJ4Ny5bmnAg0Z4yOmev7EVfvThY9C7Q8YlMLwK+gxxz1+aBg1/l9sAn2fAnQIYawJVg/uRpR+APa/bGeCCygyxIe55x5dQUgPyrn8ZDehjgsgb7vlbn0G5l895nkGmGvDQDXjgN+558zmoPuAPA2TKgJEFEDzdPX8hA5qj/GGATzPgTgGMOwtccz+yZD5ITg++0uuQIQMC34HoewRvGwGl9SB/AZTJAON+iMh3z9cchivvyR+6CzIUwaFZEK52z19Jh7pD/jJAhgwY9VfQPuKeL50HNpu/DPBZBrgKoGCF2GL3o6T5UOKX7e+/8HEGhOyGqO3u+eaLcHEE+KcAymDAgHUwMM49X1UN5hH+Cd2HBtzZ/3+9DwxT3Y8s/x3c8ksL7FMD7iAuHpSD3PMl26EzuZsaoD4NMavc8/YUKMkB/61/8GkfoN4HBo17vn4JVPzgv9Bd8GEGiIOhdrl7vnwiVP2hGxvgSINPJ4HtLk2Q+DJ8nA1WmZ9MyWTAnTW9ZxqsOQn1l4ByoA0adfC3Q7BT/79j/QOfPhlybYeqlyDuFIyvA2ExnDkJpj5g3+Tv4HvQgx704BeP/wDUkIQNDuRfDQAAACV0RVh0ZGF0ZTpjcmVhdGUAMjAyNi0xMi0zMVQwMDozNjoyMCswMDowMESV2usAAAAldEVYdGRhdGU6bW9kaWZ5ADIwMjYtMTItMzFUMDA6MzY6MjArMDA6MDA1yGJXAAAAAElFTkSuQmCC" width="32" height="32"></button>
  <button class="circle-btn" onclick="speakOutput()"><img src="data:image/png;base64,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" width="28" height="28"></button>
</div>

<div class="modal-overlay" id="langPickerModal" onclick="hideLangPicker(event)">
  <div class="modal" onclick="event.stopPropagation()">
    <div class="lang-picker-top">
      <div class="lang-tab" id="pickerFromTab" onclick="setPickerTarget('from')">繁體中文（台灣）</div>
      <div class="lang-tab" id="pickerToTab" onclick="setPickerTarget('to')">英語（英國）</div>
      <button class="icon-btn" onclick="hideLangPicker()">✕</button>
    </div>
    <input class="lang-search" id="langSearch" placeholder="搜尋語言" oninput="filterLangs()">
    <div class="pack-note">✓ 已下載可直接使用　↓ 語言包在後端，點擊下載</div>
    <div id="langPickerContent"></div>
  </div>
</div>

<div class="modal-overlay" id="modelModal" onclick="hideModal(event)">
  <div class="modal" onclick="event.stopPropagation()">
    <div class="modal-header">
      <div style="width:36px;"></div>
      <strong>選擇翻譯模型</strong>
      <button class="icon-btn" style="background:#007aff;color:#fff;" onclick="hideModal()">✓</button>
    </div>
    <div class="model-list" id="modelList"></div>
  </div>
</div>

<div class="modal-overlay" id="historyModal" onclick="hideHistory(event)">
  <div class="modal" onclick="event.stopPropagation()">
    <div class="modal-header">
      <div style="width:36px;"></div>
      <strong>翻譯歷史</strong>
      <button class="icon-btn" style="background:#007aff;color:#fff;" onclick="hideHistory()">✓</button>
    </div>
    <div class="model-list" id="historyList"></div>
    <button class="paste-btn" id="historyMore" onclick="loadTranslationHistory(true)" style="margin:12px auto;display:none;">載入更早紀錄</button>
  </div>
</div>

<div class="modal-overlay" id="settingsModal" onclick="hideSettings(event)">
  <div class="modal" onclick="event.stopPropagation()">
    <div class="modal-header">
      <div style="width:36px;"></div>
      <strong>設定</strong>
      <button class="icon-btn" style="background:#007aff;color:#fff;" onclick="hideSettings()">✓</button>
    </div>
    <div class="model-list">
      <div class="model-item"><div class="model-icon">👤</div><div><div class="model-name">用戶 ID</div><div class="model-desc" id="settingsUserId">未登入</div></div></div>
      <div class="model-item"><div class="model-icon">ℹ</div><div><div class="model-name">應用版本</div><div class="model-desc">2.3.2</div></div></div>
      <div class="model-item"><div class="model-icon">🔊</div><div style="flex:1;"><div class="model-name">自動播放翻譯音訊</div></div><div class="toggle on" id="autoSpeakToggle" onclick="event.stopPropagation();this.classList.toggle('on')"></div></div>
    </div>
  </div>
</div>

<div class="bottom-bar">
  <button class="tab" onclick="showTab('tools', event)"><div class="tab-icon">✨</div>工具</button>
  <button class="tab active" onclick="showTab('translate', event)"><div class="tab-icon">🎤</div>翻譯</button>
  <button class="tab" onclick="showTab('text', event)"><div class="tab-icon">📄</div>文字</button>
  <button class="tab" onclick="showTab('camera', event)"><div class="tab-icon">📷</div>相機</button>
  <button class="tab" onclick="showTab('keyboard', event)"><div class="tab-icon">⌨️</div>鍵盤</button>
</div>

<script>
const MODELS = [
  { id: "gateway-auto", name: "AIVAULT AI Gateway", desc: "由既有 Gateway 自動選擇可用模型通道", icon: "✨", badge: "" },
  { id: "gemini-3.6-flash", name: "Gemini 3.6 Flash", desc: "Google Gemini 通道；實際可用版本依 Gateway 檢查", icon: "✨", badge: "" },
  { id: "openai/gpt-oss-120b", name: "Groq GPT-OSS 120B", desc: "Groq 通道；實際可用性依 Gateway 額度與供應商狀態", icon: "⚡", badge: "" }
];

const LANGUAGES = [
  { name: "繁體中文（台灣）", code: "zh-TW", strokes: 0, recommended: true, downloaded: true },
  { name: "簡體中文", code: "zh-CN", strokes: 0, recommended: true, downloaded: true },
  { name: "英語（英國）", code: "en-GB", strokes: 0, recommended: true, downloaded: true },
  { name: "英語（美國）", code: "en-US", strokes: 0, recommended: true, downloaded: true },
  { name: "英語（加拿大）", code: "en-CA", strokes: 0, recommended: true, downloaded: true },
  { name: "英語（澳洲）", code: "en-AU", strokes: 0, recommended: true, downloaded: true },
  { name: "日本語", code: "ja", strokes: 2, downloaded: true },
  { name: "韓語", code: "ko", strokes: 3, downloaded: true },
  { name: "法語", code: "fr", strokes: 4, downloaded: true },
  { name: "德語", code: "de", strokes: 4, downloaded: true },
  { name: "西班牙語", code: "es", strokes: 4, downloaded: true },
  { name: "意大利語", code: "it", strokes: 4, downloaded: true },
  { name: "葡萄牙語", code: "pt", strokes: 4, downloaded: true },
  { name: "俄語", code: "ru", strokes: 4, downloaded: true },
  { name: "阿拉伯語", code: "ar", strokes: 5, downloaded: false },
  { name: "土耳其語", code: "tr", strokes: 3, downloaded: false },
  { name: "泰語", code: "th", strokes: 4, downloaded: false },
  { name: "越南語", code: "vi", strokes: 4, downloaded: false },
  { name: "印尼語", code: "id", strokes: 4, downloaded: false },
  { name: "馬來語", code: "ms", strokes: 4, downloaded: false },
  { name: "荷蘭語", code: "nl", strokes: 4, downloaded: false },
  { name: "瑞典語", code: "sv", strokes: 4, downloaded: false },
  { name: "挪威語", code: "no", strokes: 4, downloaded: false },
  { name: "芬蘭語", code: "fi", strokes: 4, downloaded: false },
  { name: "希臘語", code: "el", strokes: 4, downloaded: false },
  { name: "捷克語", code: "cs", strokes: 4, downloaded: false },
  { name: "匈牙利語", code: "hu", strokes: 4, downloaded: false },
  { name: "羅馬尼亞語", code: "ro", strokes: 4, downloaded: false },
  { name: "保加利亞語", code: "bg", strokes: 4, downloaded: false },
  { name: "波蘭語", code: "pl", strokes: 4, downloaded: false },
  { name: "丹麥語", code: "da", strokes: 4, downloaded: false },
  { name: "烏克蘭語", code: "uk", strokes: 4, downloaded: false },
  { name: "克羅埃西亞語", code: "hr", strokes: 4, downloaded: false },
  { name: "塞爾維亞語", code: "sr", strokes: 4, downloaded: false },
  { name: "斯洛伐克語", code: "sk", strokes: 4, downloaded: false },
  { name: "斯洛維尼亞語", code: "sl", strokes: 4, downloaded: false },
  { name: "愛沙尼亞語", code: "et", strokes: 4, downloaded: false },
  { name: "拉脫維亞語", code: "lv", strokes: 4, downloaded: false },
  { name: "立陶宛語", code: "lt", strokes: 5, downloaded: false },
  { name: "印地語", code: "hi", strokes: 4, downloaded: false },
  { name: "孟加拉語", code: "bn", strokes: 5, downloaded: false },
  { name: "泰米爾語", code: "ta", strokes: 5, downloaded: false },
  { name: "泰盧固語", code: "te", strokes: 5, downloaded: false },
  { name: "馬拉地語", code: "mr", strokes: 5, downloaded: false },
  { name: "烏爾都語", code: "ur", strokes: 5, downloaded: false },
  { name: "波斯語", code: "fa", strokes: 5, downloaded: false },
  { name: "斯瓦希里語", code: "sw", strokes: 5, downloaded: false },
  { name: "世界語", code: "eo", strokes: 5, downloaded: false },
  { name: "加利西亞語", code: "gl", strokes: 5, downloaded: false },
  { name: "加泰隆尼亞語", code: "ca", strokes: 5, downloaded: false },
  { name: "卡納達語", code: "kn", strokes: 5, downloaded: false },
  { name: "古吉拉特語", code: "gu", strokes: 5, downloaded: false },
  { name: "尼泊爾語", code: "ne", strokes: 5, downloaded: false },
  { name: "弗里西亞語", code: "fy", strokes: 5, downloaded: false },
  { name: "白俄羅斯語", code: "be", strokes: 5, downloaded: false },
  { name: "土庫曼語", code: "tk", strokes: 3, downloaded: false },
  { name: "蒙古語", code: "mn", strokes: 5, downloaded: false },
  { name: "藏語", code: "bo", strokes: 5, downloaded: false },
  { name: "哈薩克語", code: "kk", strokes: 5, downloaded: false },
  { name: "吉爾吉斯語", code: "ky", strokes: 5, downloaded: false },
  { name: "塔吉克語", code: "tg", strokes: 5, downloaded: false },
  { name: "烏茲別克語", code: "uz", strokes: 5, downloaded: false },
  { name: "亞美尼亞語", code: "hy", strokes: 5, downloaded: false },
  { name: "喬治亞語", code: "ka", strokes: 5, downloaded: false },
  { name: "阿塞拜疆語", code: "az", strokes: 5, downloaded: false },
  { name: "庫爾德語", code: "ku", strokes: 5, downloaded: false },
  { name: "普什圖語", code: "ps", strokes: 5, downloaded: false },
  { name: "信德語", code: "sd", strokes: 5, downloaded: false },
  { name: "旁遮普語", code: "pa", strokes: 5, downloaded: false },
  { name: "奧里亞語", code: "or", strokes: 5, downloaded: false },
  { name: "馬拉雅拉姆語", code: "ml", strokes: 5, downloaded: false },
  { name: "僧伽羅語", code: "si", strokes: 5, downloaded: false },
  { name: "緬甸語", code: "my", strokes: 5, downloaded: false },
  { name: "高棉語", code: "km", strokes: 5, downloaded: false },
  { name: "老撾語", code: "lo", strokes: 5, downloaded: false },
  { name: "菲律賓語", code: "fil", strokes: 5, downloaded: false },
  { name: "威爾斯語", code: "cy", strokes: 6, downloaded: false },
  { name: "愛爾蘭語", code: "ga", strokes: 6, downloaded: false },
  { name: "冰島語", code: "is", strokes: 6, downloaded: false },
  { name: "阿菲利堪語", code: "af", strokes: 6, downloaded: false },
  { name: "祖魯語", code: "zu", strokes: 6, downloaded: false },
  { name: "科薩語", code: "xh", strokes: 6, downloaded: false },
  { name: "安哈拉語", code: "am", strokes: 6, downloaded: false },
  { name: "毫薩語", code: "ha", strokes: 6, downloaded: false },
  { name: "約魯巴語", code: "yo", strokes: 6, downloaded: false },
  { name: "伊博語", code: "ig", strokes: 6, downloaded: false },
  { name: "馬達加斯加語", code: "mg", strokes: 6, downloaded: false }
];

const LANG_MAP = {};
LANGUAGES.forEach(l => { LANG_MAP[l.name] = l.code; });
window.AIVAULT_LANG_MAP = LANG_MAP;

let fromLang = "繁體中文（台灣）";
let toLang = "英語（英國）";
let currentModel = "gateway-auto";
let recognition = null;
let isListening = false;
let translateTimer = null;
let translateRequestId = 0;
let refreshSessionPromise = null;
let currentUser = null;
let currentAccessToken = null;
const TRANSLATOR_API = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/aivault-translator";
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNsY2RkeWdrYWFxcXRzYnN3Z2RmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY3MzUwNjQsImV4cCI6MjEwMjMxMTA2NH0.kYg6h7n74CtbiIjNjZ2xxJj16SV42INZVzQ9dLNUfKE'; // Public client key; access remains protected by user JWT and RLS.
window.AIVAULT_SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;
let pickerTarget = "from";

function loadUser() {
  try {
    const raw = localStorage.getItem("sb-clcddygkaaqqtsbswgdf-auth-token");
    if (!raw) return;
    const j = JSON.parse(raw);
    const u = j && (j.user || (j.currentSession && j.currentSession.user) || (j.session && j.session.user));
    currentAccessToken = j && (j.access_token || j.currentSession?.access_token || j.session?.access_token) || null;
    if (u) {
      currentUser = u;
      const name = u.email || u.user_metadata?.name || u.user_metadata?.full_name || "用戶";
      const id = (u.id || "").slice(0, 8);
      document.getElementById("userName").textContent = name;
      document.getElementById("userId").textContent = id;
      document.getElementById("userInfo").style.display = "flex";
      document.getElementById("settingsUserId").textContent = id || name;
    }
  } catch (e) {}
}

function renderModels() {
  const list = document.getElementById("modelList");
  list.innerHTML = MODELS.map(m => {
    const selected = m.id === currentModel ? " selected" : "";
    const badge = m.badge ? `<span class="pro-badge${m.badge.includes('MAX') ? ' pro-max' : ''}">${m.badge}</span>` : "";
    return `<div class="model-item${selected}" onclick="selectModel('${m.id}','${m.name}')">
      <div class="model-icon">${m.icon}</div>
      <div><div class="model-name">${m.name} ${badge}</div><div class="model-desc">${m.desc}</div></div>
    </div>`;
  }).join("");
}

function openLangPicker(target) {
  pickerTarget = target;
  document.getElementById("pickerFromTab").textContent = fromLang;
  document.getElementById("pickerToTab").textContent = toLang;
  document.getElementById("pickerFromTab").classList.toggle("active", target === "from");
  document.getElementById("pickerToTab").classList.toggle("active", target === "to");
  document.getElementById("langSearch").value = "";
  renderLangList();
  document.getElementById("langPickerModal").classList.add("show");
}
function hideLangPicker(e) {
  if (!e || e.target.id === "langPickerModal") document.getElementById("langPickerModal").classList.remove("show");
}
function setPickerTarget(target) {
  pickerTarget = target;
  document.getElementById("pickerFromTab").classList.toggle("active", target === "from");
  document.getElementById("pickerToTab").classList.toggle("active", target === "to");
  renderLangList();
}
function filterLangs() { renderLangList(); }

function renderLangList() {
  const q = document.getElementById("langSearch").value.trim().toLowerCase();
  const current = pickerTarget === "from" ? fromLang : toLang;
  let html = "";
  const recommended = LANGUAGES.filter(l => l.recommended && (!q || l.name.toLowerCase().includes(q)));
  if (recommended.length) {
    html += '<div class="lang-section-title">推薦</div><div class="lang-list">';
    recommended.forEach(l => {
      const sel = l.name === current ? " selected" : "";
      const icon = l.downloaded ? '<span class="dl-icon done">✓</span>' : '<span class="dl-icon" onclick="event.stopPropagation();downloadPack(this, &quot;${l.code}&quot;)">↓</span>';
      html += `<div class="lang-item${sel}" onclick="pickLang('${l.name}')">${l.name}${sel ? ' ✓' : ''}${icon}</div>`;
    });
    html += '</div>';
  }
  const groups = {};
  LANGUAGES.filter(l => !l.recommended && (!q || l.name.toLowerCase().includes(q))).forEach(l => {
    const key = l.strokes || 0;
    if (!groups[key]) groups[key] = [];
    groups[key].push(l);
  });
  Object.keys(groups).sort((a, b) => a - b).forEach(k => {
    html += `<div class="lang-section-title">${k} 畫</div><div class="lang-list">`;
    groups[k].forEach(l => {
      const sel = l.name === current ? " selected" : "";
      const icon = l.downloaded ? '<span class="dl-icon done">✓</span>' : '<span class="dl-icon" onclick="event.stopPropagation();downloadPack(this, &quot;${l.code}&quot;)">↓</span>';
      html += `<div class="lang-item${sel}" onclick="pickLang('${l.name}')">${l.name}${sel ? ' ✓' : ''}${icon}</div>`;
    });
    html += '</div>';
  });
  if (!html) html = '<div style="text-align:center;color:#8e8e93;padding:20px;">找不到符合的語言</div>';
  document.getElementById("langPickerContent").innerHTML = html;
}

function readStoredAuthSession() {
  const raw = localStorage.getItem("sb-clcddygkaaqqtsbswgdf-auth-token");
  if (!raw) return null;
  const stored = JSON.parse(raw);
  const session = stored?.currentSession || stored?.session || stored;
  return { stored, session };
}

async function refreshAuthSession() {
  if (refreshSessionPromise) return refreshSessionPromise;
  refreshSessionPromise = (async () => {
    const saved = readStoredAuthSession();
    const refreshToken = saved?.session?.refresh_token;
    if (!refreshToken) throw new Error("登入已失效，請重新登入 AIVAULT");
    const response = await fetch("https://clcddygkaaqqtsbswgdf.supabase.co/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { "apikey": SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token || !data.refresh_token) {
      currentAccessToken = null;
      throw new Error("登入已失效，請重新登入 AIVAULT");
    }
    const merged = { ...saved.session, ...data };
    if (saved.stored?.currentSession) saved.stored.currentSession = merged;
    else if (saved.stored?.session) saved.stored.session = merged;
    else Object.assign(saved.stored, merged);
    localStorage.setItem("sb-clcddygkaaqqtsbswgdf-auth-token", JSON.stringify(saved.stored));
    currentAccessToken = data.access_token;
    currentUser = data.user || currentUser;
    return currentAccessToken;
  })();
  try { return await refreshSessionPromise; }
  finally { refreshSessionPromise = null; }
}

async function apiRequest(path, options = {}) {
  try { currentAccessToken = readStoredAuthSession()?.session?.access_token || null; }
  catch (e) { currentAccessToken = null; }
  if (!currentAccessToken) throw new Error("請先登入 AIVAULT 帳號");
  const send = (token) => fetch(TRANSLATOR_API + path, {
    ...options,
    headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": "Bearer " + token, "Content-Type": "application/json", ...(options.headers || {}) }
  });
  let response = await send(currentAccessToken);
  if (response.status === 401) {
    await refreshAuthSession();
    response = await send(currentAccessToken);
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error("登入狀態已過期或已登出，請重新登入 AIVAULT");
  if (!response.ok) throw new Error(data.message || data.error || ("HTTP_" + response.status));
  return data;
}
async function loadLanguageStatus() {
  try {
    const data = await apiRequest("/languages");
    (data.languages || []).forEach(remote => { const local = LANGUAGES.find(item => item.code === remote.code); if (local) { local.downloaded = !!remote.downloaded; local.available = !!remote.available; local.runtimeCompatible = !!remote.runtime_compatible; local.size_bytes = remote.size_bytes; } });
    if (document.getElementById("langPickerModal").classList.contains("show")) renderLangList();
  } catch (error) { setStatus("語言包狀態尚未載入：" + error.message); }
}
async function downloadPack(el, code) {
  const oldText = el.textContent; el.textContent = "..."; el.style.color = "#ff9500";
  try {
    const meta = await apiRequest("/download", { method: "POST", body: JSON.stringify({ code }) });
    const response = await fetch(meta.download_url, { headers: { "apikey": SUPABASE_ANON_KEY } }); if (!response.ok) throw new Error("語言包下載失敗：" + response.status);
    const blob = await response.blob(); if (meta.size_bytes && blob.size !== meta.size_bytes) throw new Error("語言包大小驗證失敗");
    if (meta.sha256 && crypto.subtle) { const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()); const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join(""); if (hash.toLowerCase() !== String(meta.sha256).toLowerCase()) throw new Error("語言包 SHA-256 驗證失敗"); }
    const objectUrl = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = objectUrl; a.download = code + "-translation-pack-" + meta.version + ".zip"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    await apiRequest("/download/complete", { method: "POST", body: JSON.stringify({ code, version: meta.version }) });
    const lang = LANGUAGES.find(item => item.code === code); if (lang) lang.downloaded = true;
    el.textContent = "✓"; el.classList.add("done"); el.style.color = "#34c759"; renderLangList();
    setStatus("已觸發語言包下載並完成雲端檔案檢查；瀏覽器無法確認檔案是否已保存至本機，離線推論引擎仍未就緒");
  } catch (error) { el.textContent = oldText; el.style.color = "#007aff"; setStatus(error.message); alert(error.message); }
}
function pickLang(name) {
  if (interpreterActive) toggleInterpreter();
  const lang = LANGUAGES.find(l => l.name === name);
  if (pickerTarget === "from") {
    fromLang = name;
    document.getElementById("langFrom").textContent = name;
    document.getElementById("inputLangLabel").textContent = name;
    if (recognition) recognition.lang = LANG_MAP[name] || "en";
  } else {
    toLang = name;
    document.getElementById("langTo").textContent = name;
    document.getElementById("outputLangLabel").textContent = name;
  }
  hideLangPicker();
  const text = document.getElementById("inputText").value.trim();
  if (text) doTranslate(text);
}

let interpreterActive = false;
let interpreterBusy = false;
let interpreterFinalPending = false;
let interpreterSpeaker = "from";
let interpreterTurnId = 0;

function updateInterpreterState(message) {
  const state = document.getElementById("interpreterState");
  if (state) state.textContent = message;
  const button = document.getElementById("interpreterBtn");
  if (button) {
    button.textContent = interpreterActive ? "停止口譯" : "開始口譯";
    button.classList.toggle("active", interpreterActive);
  }
  document.getElementById("micBtn")?.classList.toggle("listening", isListening && interpreterActive);
}

function currentTurnLanguages() {
  const sourceName = interpreterSpeaker === "from" ? fromLang : toLang;
  const targetName = interpreterSpeaker === "from" ? toLang : fromLang;
  return { sourceName, targetName, source: getLangCode(sourceName), target: getLangCode(targetName) };
}

function updateTurnLabels() {
  const turn = currentTurnLanguages();
  document.getElementById("inputLangLabel").textContent = turn.sourceName;
  document.getElementById("outputLangLabel").textContent = turn.targetName;
  updateInterpreterState("現在收聽：" + turn.sourceName + "；翻譯播放：" + turn.targetName);
}

function createSpeechRecognizer() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const instance = new SR();
  instance.continuous = false;
  instance.interimResults = true;
  instance.maxAlternatives = 1;
  instance.onresult = (event) => {
    let interim = "";
    let finalText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result.isFinal) finalText += result[0].transcript;
      else interim += result[0].transcript;
    }
    const displayText = (finalText || interim).trim();
    if (displayText) document.getElementById("inputText").value = displayText;
    if (finalText.trim() && interpreterActive && !interpreterFinalPending) {
      interpreterFinalPending = true;
      processInterpreterUtterance(finalText.trim());
    }
  };
  instance.onend = () => {
    isListening = false;
    document.getElementById("micBtn")?.classList.remove("listening");
    if (interpreterActive && !interpreterBusy && !interpreterFinalPending) {
      window.setTimeout(() => startInterpreterListening(), 350);
    }
  };
  instance.onerror = (event) => {
    isListening = false;
    document.getElementById("micBtn")?.classList.remove("listening");
    if (!interpreterActive) return;
    if (event.error === "no-speech" || event.error === "aborted") return;
    updateInterpreterState("語音辨識中斷：" + event.error + "。請確認麥克風權限後重新開始。");
    interpreterActive = false;
    updateInterpreterState("口譯已停止：" + event.error);
  };
  return instance;
}

recognition = createSpeechRecognizer();

function startInterpreterListening() {
  if (!interpreterActive || interpreterBusy || interpreterFinalPending || !recognition) return;
  const turn = currentTurnLanguages();
  recognition.lang = turn.source;
  try {
    recognition.start();
    isListening = true;
    document.getElementById("micBtn")?.classList.add("listening");
    updateInterpreterState("正在收聽 " + turn.sourceName + "；請說完一句話。");
  } catch (error) {
    isListening = false;
    interpreterActive = false;
    updateInterpreterState("無法啟動麥克風：" + (error?.message || "請稍後重試"));
  }
}

function toggleVoice() {
  toggleInterpreter();
}

async function processInterpreterUtterance(text) {
  if (!interpreterActive || interpreterBusy || !text) return;
  interpreterBusy = true;
  const turnId = ++interpreterTurnId;
  const turn = currentTurnLanguages();
  let failureMessage = "";
  try {
    if (recognition && isListening) recognition.stop();
    setStatus("正在翻譯 " + turn.sourceName + " → " + turn.targetName + "…");
    const result = await doTranslate(text, { from: turn.source, to: turn.target, autoSpeak: false });
    if (!interpreterActive || turnId !== interpreterTurnId) return;
    if (!result?.translation) throw new Error("翻譯沒有回傳可播放內容");
    await speakTextAndWait(result.translation, turn.target);
    if (!interpreterActive || turnId !== interpreterTurnId) return;
    interpreterSpeaker = interpreterSpeaker === "from" ? "to" : "from";
    document.getElementById("inputText").value = "";
    updateTurnLabels();
    setStatus("上一句已播放，等待另一方發言。");
  } catch (error) {
    failureMessage = "本句處理失敗：" + (error?.message || "未知錯誤") + "。口譯已暫停，請按開始重新啟動。";
    interpreterActive = false;
  } finally {
    interpreterBusy = false;
    interpreterFinalPending = false;
    if (interpreterActive) window.setTimeout(() => startInterpreterListening(), 450);
    else updateInterpreterState(failureMessage || "口譯已停止");
  }
}

function toggleInterpreter() {
  if (interpreterActive) {
    interpreterActive = false;
    interpreterTurnId++;
    if (recognition && isListening) recognition.stop();
    isListening = false;
    interpreterBusy = false;
    interpreterFinalPending = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    updateInterpreterState("口譯已停止");
    return;
  }
  if (!recognition) {
    updateInterpreterState("此瀏覽器沒有 SpeechRecognition，無法啟動語音口譯。可改用文字翻譯。");
    return;
  }
  if (!("speechSynthesis" in window)) {
    updateInterpreterState("此瀏覽器不支援語音播放，無法啟動語音口譯。");
    return;
  }
  if (!window.isSecureContext) {
    updateInterpreterState("語音口譯需要 HTTPS 安全連線。");
    return;
  }
  if (!currentAccessToken) {
    updateInterpreterState("請先登入 AIVAULT 帳號，再啟動雲端翻譯。");
    return;
  }
  interpreterActive = true;
  interpreterBusy = false;
  interpreterFinalPending = false;
  interpreterSpeaker = "from";
  updateTurnLabels();
  startInterpreterListening();
}

function getLangCode(name) { return LANG_MAP[name] || "en"; }

function swapLang() {
  if (interpreterActive) toggleInterpreter();
  [fromLang, toLang] = [toLang, fromLang];
  document.getElementById("langFrom").textContent = fromLang;
  document.getElementById("langTo").textContent = toLang;
  document.getElementById("inputLangLabel").textContent = fromLang;
  document.getElementById("outputLangLabel").textContent = toLang;
  const input = document.getElementById("inputText").value.trim();
  if (input) doTranslate(input);
}

function onInput() {
  clearTimeout(translateTimer);
  const requestId = ++translateRequestId;
  const text = document.getElementById("inputText").value.trim();
  if (!text) {
    document.getElementById("outputText").textContent = "翻譯結果會顯示在這裡";
    setStatus("");
    return;
  }
  setStatus("輸入完成後自動翻譯…");
  translateTimer = setTimeout(() => {
    if (requestId !== translateRequestId) return;
    const latestText = document.getElementById("inputText").value.trim();
    if (latestText === text) doTranslate(text, { requestId });
  }, 450);
}
async function doTranslate(text, options = {}) {
  if (!text) return null;
  const model = MODELS.find(m => m.id === currentModel);
  setStatus("翻譯中... (" + (model?.name || currentModel) + ")");
  const from = options.from || getLangCode(fromLang);
  const to = options.to || getLangCode(toLang);
  try {
    const data = await apiRequest("/translate", { method: "POST", body: JSON.stringify({ text, from, to, model: currentModel }) });
    const translation = data.translation || "";
    if (options.requestId && options.requestId !== translateRequestId) return { ...data, translation };
    document.getElementById("outputText").textContent = translation || "翻譯失敗";
    setStatus(data.fallback_used ? "完成｜免費備援翻譯（" + data.provider + "）；所選模型尚未接通或未設定路由" : "完成｜" + (data.provider || "AI Gateway") + " / " + (data.model || currentModel));
    if (options.autoSpeak !== false && document.getElementById("autoSpeakToggle")?.classList.contains("on")) speakTextAndWait(translation, to);
    return { ...data, translation };
  } catch (error) {
    if (!options.requestId || options.requestId === translateRequestId) {
      document.getElementById("outputText").textContent = "翻譯失敗：" + error.message;
      setStatus("錯誤");
    }
    if (interpreterActive) throw error;
    return null;
  }
}
function speakTextAndWait(text, languageCode) {
  return new Promise((resolve, reject) => {
    if (!text || !("speechSynthesis" in window)) { resolve(); return; }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = languageCode;
    utterance.onend = () => resolve();
    utterance.onerror = (event) => {
      if (event.error === "canceled" || event.error === "interrupted") resolve();
      else reject(new Error("語音播放失敗：" + event.error));
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  });
}

function speakOutput() {
  const text = document.getElementById("outputText").textContent;
  if (!text || text === "翻譯結果會顯示在這裡") return;
  speakTextAndWait(text, getLangCode(toLang)).catch(error => setStatus(error.message));
}

function pasteText() {
  if (!navigator.clipboard) { setStatus("瀏覽器不支援剪貼簿"); return; }
  navigator.clipboard.readText().then(t => {
    if (t) { document.getElementById("inputText").value = t; doTranslate(t); }
    else setStatus("剪貼簿是空的");
  }).catch(e => setStatus("請允許剪貼簿權限"));
}

function toggleVoice() {
  if (!recognition) { setStatus("此瀏覽器不支援語音辨識"); return; }
  if (isListening) { recognition.stop(); }
  else {
    recognition.lang = getLangCode(fromLang);
    recognition.start();
    isListening = true;
    document.getElementById("micBtn").classList.add("listening");
    setStatus("請說話...");
  }
}

function speakOutput() {
  const text = document.getElementById("outputText").textContent;
  if (!text || text === "翻譯結果會顯示在這裡") return;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = getLangCode(toLang);
  speechSynthesis.cancel();
  speechSynthesis.speak(utter);
}

function clearAll() {
  document.getElementById("inputText").value = "";
  document.getElementById("outputText").textContent = "翻譯結果會顯示在這裡";
  setStatus("");
}

function showModal() { renderModels(); document.getElementById("modelModal").classList.add("show"); }
function hideModal(e) { if (!e || e.target.id === "modelModal") document.getElementById("modelModal").classList.remove("show"); }
function selectModel(id, name) {
  currentModel = id;
  document.getElementById("currentModelName").textContent = name;
  hideModal();
  const text = document.getElementById("inputText").value.trim();
  if (text) doTranslate(text);
}
let historyCursor = null;
let historyLoading = false;
function showHistory() {
  historyCursor = null;
  document.getElementById("historyModal").classList.add("show");
  loadTranslationHistory(false);
}
function hideHistory(e) {
  if (!e || e.target.id === "historyModal") document.getElementById("historyModal").classList.remove("show");
}
async function loadTranslationHistory(append = false) {
  if (historyLoading) return;
  historyLoading = true;
  const list = document.getElementById("historyList");
  const more = document.getElementById("historyMore");
  if (!append) {
    historyCursor = null;
    list.textContent = "載入中...";
    more.style.display = "none";
  }
  try {
    const params = new URLSearchParams({ limit: "30" });
    if (append && historyCursor) params.set("before", historyCursor);
    const data = await apiRequest("/history?" + params.toString());
    if (!append) list.textContent = "";
    const rows = data.history || [];
    if (!rows.length && !append) {
      const empty = document.createElement("div");
      empty.className = "model-desc";
      empty.textContent = "目前沒有翻譯紀錄";
      list.appendChild(empty);
    }
    rows.forEach(item => {
      const row = document.createElement("div");
      row.className = "model-item";
      const icon = document.createElement("div");
      icon.className = "model-icon";
      icon.textContent = "🗒️";
      const body = document.createElement("div");
      body.style.flex = "1";
      const heading = document.createElement("div");
      heading.className = "model-name";
      heading.textContent = (item.source_language || "") + " → " + (item.target_language || "");
      const source = document.createElement("div");
      source.className = "model-desc";
      source.textContent = "原文：" + (item.source_text || "");
      const translated = document.createElement("div");
      translated.className = "model-desc";
      translated.textContent = "譯文：" + (item.translated_text || "");
      const time = document.createElement("div");
      time.className = "model-desc";
      time.textContent = item.created_at ? new Date(item.created_at).toLocaleString() : "";
      body.append(heading, source, translated, time);
      row.append(icon, body);
      row.addEventListener("click", () => {
        document.getElementById("inputText").value = item.source_text || "";
        document.getElementById("outputText").textContent = item.translated_text || "";
        hideHistory();
        setStatus("已載入歷史翻譯紀錄");
      });
      list.appendChild(row);
    });
    historyCursor = data.next_before || null;
    more.style.display = historyCursor ? "block" : "none";
  } catch (error) {
    if (!append) list.textContent = "無法載入翻譯歷史：" + error.message;
    else setStatus("載入歷史失敗：" + error.message);
  } finally {
    historyLoading = false;
  }
}

function showSettings() { document.getElementById("settingsModal").classList.add("show"); }
function hideSettings(e) { if (!e || e.target.id === "settingsModal") document.getElementById("settingsModal").classList.remove("show"); }
function toggleOffline() {
  const toggle = document.getElementById("offlineToggle");
  if (!toggle.classList.contains("on")) {
    const a = LANGUAGES.find(l => l.name === fromLang);
    const b = LANGUAGES.find(l => l.name === toLang);
    if (!a?.downloaded || !b?.downloaded || !a?.runtimeCompatible || !b?.runtimeCompatible) {
      setStatus("離線翻譯尚未啟用：目前尚未部署經驗證的瀏覽器離線推論引擎與相容模型包");
      return;
    }
  }
  toggle.classList.toggle("on");
}
function setStatus(msg) { document.getElementById("status").textContent = msg; }

loadUser();
renderModels();
LANGUAGES.forEach(l => { l.downloaded = false; });
loadLanguageStatus();

function showTab(tab, e) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  e?.currentTarget?.classList.add('active');
  if (tab === 'translate') {
    setStatus("翻譯模式");
  } else if (tab === 'tools') {
    setStatus("工具：文法檢查、改寫、同義詞");
  } else if (tab === 'text') {
    setStatus("文字模式：輸入文字翻譯");
    document.getElementById("inputText").focus();
  } else if (tab === 'camera') {
    setStatus("相機模式：拍照翻譯（需相機權限）");
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia({video:true}).then(s => {
        setStatus("相機已開啟");
        s.getTracks().forEach(t => t.stop());
      }).catch(() => setStatus("無法開啟相機"));
    }
  } else if (tab === 'keyboard') {
    setStatus("鍵盤模式：使用系統鍵盤輸入");
    document.getElementById("inputText").focus();
  }
}

</script>
<script type="module" src="./live-interpreter-gemini4.js"></script>
</body>
</html>