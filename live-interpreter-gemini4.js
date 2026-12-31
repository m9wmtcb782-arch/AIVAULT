(() => {
  const $ = (id) => document.getElementById(id);
  const panel = $("geminiInterpreterPanel");
  if (!panel) return;

  const endpoint = "wss://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/aivault-live-interpreter";
  const SUPABASE_URL = "https://clcddygkaaqqtsbswgdf.supabase.co";
  let socket = null;
  let stream = null;
  let audioContext = null;
  let processor = null;
  let silentGain = null;
  let playbackUntil = 0;
  let running = false;
  let connecting = false;
  let modelReady = false;
  let refreshPromise = null;

  function sessionFromStorage() {
    const raw = localStorage.getItem("sb-clcddygkaaqqtsbswgdf-auth-token");
    if (!raw) return null;
    const stored = JSON.parse(raw);
    return { stored, session: stored?.currentSession || stored?.session || stored };
  }

  async function getAccessToken() {
    const saved = sessionFromStorage();
    if (!saved) throw new Error("請先登入 AIVAULT");
    const expiry = Number(saved.session?.expires_at || 0);
    if (saved.session?.access_token && (!expiry || expiry * 1000 > Date.now() + 60000)) return saved.session.access_token;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      const refreshToken = saved.session?.refresh_token;
      if (!refreshToken) throw new Error("登入狀態已過期，請重新登入 AIVAULT");
      const response = await fetch(SUPABASE_URL + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { "apikey": window.AIVAULT_SUPABASE_ANON_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.access_token || !data.refresh_token) throw new Error("登入狀態已過期，請重新登入 AIVAULT");
      const merged = { ...saved.session, ...data };
      if (saved.stored.currentSession) saved.stored.currentSession = merged;
      else if (saved.stored.session) saved.stored.session = merged;
      else Object.assign(saved.stored, merged);
      localStorage.setItem("sb-clcddygkaaqqtsbswgdf-auth-token", JSON.stringify(saved.stored));
      return data.access_token;
    })();
    try { return await refreshPromise; } finally { refreshPromise = null; }
  }

  function setState(text) {
    $("geminiInterpreterState").textContent = text;
    $("geminiInterpreterStart").disabled = running || connecting;
    $("geminiInterpreterStop").disabled = !running && !connecting;
  }

  function addTranscript(label, text) {
    const list = $("geminiInterpreterTranscript");
    const row = document.createElement("div");
    row.className = "gemini-transcript-row";
    const heading = document.createElement("strong");
    heading.textContent = label;
    const body = document.createElement("div");
    body.textContent = text;
    row.append(heading, body);
    list.appendChild(row);
    while (list.children.length > 12) list.removeChild(list.firstChild);
    list.scrollTop = list.scrollHeight;
  }

  function encodeBase64(bytes) {
    let binary = "";
    const stride = 0x8000;
    for (let i = 0; i < bytes.length; i += stride) {
      binary += String.fromCharCode(...bytes.subarray(i, i + stride));
    }
    return btoa(binary);
  }

  function resampleTo16k(float32, inputRate) {
    if (inputRate === 16000) return float32;
    const ratio = inputRate / 16000;
    const length = Math.floor(float32.length / ratio);
    const output = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const position = i * ratio;
      const left = Math.floor(position);
      const right = Math.min(left + 1, float32.length - 1);
      const fraction = position - left;
      output[i] = float32[left] * (1 - fraction) + float32[right] * fraction;
    }
    return output;
  }

  function sendPcm(float32) {
    if (!socket || socket.readyState !== WebSocket.OPEN || !running) return;
    const pcm = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const sample = Math.max(-1, Math.min(1, float32[i]));
      pcm[i] = sample < 0 ? sample * 32768 : sample * 32767;
    }
    socket.send(JSON.stringify({ type: "audio", data: encodeBase64(new Uint8Array(pcm.buffer)) }));
  }

  function playPcm24k(base64) {
    if (!audioContext || !base64) return;
    const binary = atob(base64);
    const samples = new Int16Array(binary.length / 2);
    for (let i = 0; i < samples.length; i++) {
      const lo = binary.charCodeAt(i * 2);
      const hi = binary.charCodeAt(i * 2 + 1);
      samples[i] = (hi << 8) | lo;
    }
    const buffer = audioContext.createBuffer(1, samples.length, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    const startAt = Math.max(audioContext.currentTime + 0.025, playbackUntil);
    source.start(startAt);
    playbackUntil = startAt + buffer.duration;
    source.onended = () => {
      if (running && audioContext && audioContext.currentTime >= playbackUntil - 0.03) {
        setState("正在收聽雙方語音；翻譯語音播放時會短暫抑制麥克風回音。");
      }
    };
  }

  async function startAudio() {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      video: false,
    });
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    await audioContext.resume();
    const source = audioContext.createMediaStreamSource(stream);
    processor = audioContext.createScriptProcessor(4096, 1, 1);
    silentGain = audioContext.createGain();
    silentGain.gain.value = 0;
    processor.onaudioprocess = (event) => {
      if (!running || !modelReady || !audioContext || audioContext.currentTime < playbackUntil + 0.18) return;
      const input = event.inputBuffer.getChannelData(0);
      sendPcm(resampleTo16k(input, audioContext.sampleRate));
    };
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioContext.destination);
  }

  async function start() {
    if (running || connecting) return;
    connecting = true;
    setState("正在準備登入與即時口譯連線…");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      connecting = false;
      setState("此裝置需要 HTTPS 與可用的麥克風權限。");
      return;
    }
    if (!$("geminiInterpreterConsent").checked) {
      connecting = false;
      setState("請先確認免費版音訊資料處理告知，再啟動口譯。");
      return;
    }
    if (!window.AIVAULT_SUPABASE_ANON_KEY) {
      connecting = false;
      setState("AIVAULT 登入設定尚未就緒。");
      return;
    }
    try {
      const token = await getAccessToken();
      const fromName = $("langFrom").textContent;
      const toName = $("langTo").textContent;
      const languageMap = window.AIVAULT_LANG_MAP || {};
      const normalizeForGemini = (code) => {
        if (code === "zh-TW") return "zh-Hant";
        if (code === "zh-CN") return "zh-Hans";
        if (/^en(?:-|$)/i.test(code)) return "en";
        if (code === "pt") return "pt-BR";
        return code;
      };
      const fromCode = normalizeForGemini(languageMap[fromName] || "zh-Hant");
      const toCode = normalizeForGemini(languageMap[toName] || "en");
      const supported = new Set(["af","ak","sq","am","ar","hy","az","eu","be","bn","bg","my","ca","zh-Hans","zh-Hant","hr","cs","da","nl","en","et","fil","fi","fr","gl","ka","de","el","gu","ha","he","hi","hu","is","id","it","ja","jv","kn","kk","km","rw","ko","lo","lv","lt","mk","ms","ml","mr","mn","ne","no","nb","fa","pl","pt-BR","pt-PT","pa","ro","ru","sr","sd","si","sk","sl","es","su","sw","sv","ta","te","th","tr","uk","ur","uz","vi","zu"]);
      if (!supported.has(fromCode) || !supported.has(toCode) || fromCode === toCode) {
        connecting = false;
        setState("所選語言組合目前不在 Gemini 4 Live Translate 支援清單內。");
        return;
      }
      const url = new URL(endpoint);
      url.searchParams.set("from", fromCode);
      url.searchParams.set("to", toCode);
      const protocols = ["aivault-live-interpreter"];
      socket = new WebSocket(url.toString(), protocols);
      setState("正在建立 Gemini 口譯連線…");
      socket.onopen = async () => {
        try {
          socket.send(JSON.stringify({ type: "auth", accessToken: token }));
          connecting = false;
          running = true;
          $("geminiInterpreterStart").disabled = true;
          $("geminiInterpreterStop").disabled = false;
          await startAudio();
          setState("連線已建立，正在啟動雙向語音翻譯…");
        } catch (error) {
          setState("麥克風啟動失敗：" + (error?.message || error));
          await stop();
        }
      };
      socket.onmessage = (event) => {
        let message;
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === "connecting") setState("Gemini 4 Live Translate 連線中…");
        else if (message.type === "live_ready") { modelReady = true; setState("真人口譯已就緒。請自然交談，無需逐句按按鈕。"); }
        else if (message.type === "input_transcript") addTranscript("原文", message.text);
        else if (message.type === "output_transcript") {
          const target = message.direction === "to" ? $("langTo").textContent : $("langFrom").textContent;
          addTranscript("翻譯 · " + target, message.text);
        } else if (message.type === "audio") {
          setState("正在播放自然語音翻譯；播放期間短暫抑制收音以避免回音。");
          playPcm24k(message.data);
        } else if (message.type === "error" || message.type === "provider_error") {
          const error = message.error || "GEMINI_TRANSLATE_ERROR";
          setState("口譯停止：" + error + "。不會切換至付費服務。");
          void stop();
        } else if (message.type === "session_limit") {
          setState(message.message || "工作階段已達上限。");
          void stop();
        } else if (message.type === "provider_closed") {
          setState("Gemini 翻譯連線中斷；請停止後重新啟動。");
          void stop();
        }
      };
      socket.onerror = () => {
        setState("口譯連線發生錯誤。請確認免費額度及後端設定。");
        void stop();
      };
      socket.onclose = () => {
        const wasActive = running || connecting;
        running = false;
        connecting = false;
        modelReady = false;
        void releaseAudio();
        if (wasActive) setState("口譯連線已關閉。");
        socket = null;
      };
    } catch (error) {
      connecting = false;
      setState("無法啟動口譯：" + (error?.message || error));
    }
  }

  async function releaseAudio() {
    if (processor) { processor.disconnect(); processor.onaudioprocess = null; processor = null; }
    if (silentGain) { silentGain.disconnect(); silentGain = null; }
    if (stream) { stream.getTracks().forEach((track) => track.stop()); stream = null; }
    if (audioContext) {
      const ctx = audioContext;
      audioContext = null;
      try { await ctx.close(); } catch { /* ignore */ }
    }
    playbackUntil = 0;
  }

  async function stop() {
    running = false;
    connecting = false;
    modelReady = false;
    if (socket) {
      if (socket.readyState === WebSocket.OPEN) {
        try { socket.send(JSON.stringify({ type: "close" })); } catch { /* ignore */ }
      }
      try { socket.close(); } catch { /* ignore */ }
    }
    socket = null;
    await releaseAudio();
    $("geminiInterpreterStart").disabled = false;
    $("geminiInterpreterStop").disabled = true;
    if (!$("geminiInterpreterState").textContent.startsWith("口譯停止：")) setState("口譯已停止。");
  }

  $("geminiInterpreterStart").addEventListener("click", start);
  $("geminiInterpreterStop").addEventListener("click", stop);
  window.addEventListener("pagehide", () => { void stop(); });
  setState("尚未啟動。此功能需要後端完成免費層級確認與設定。");
})();
