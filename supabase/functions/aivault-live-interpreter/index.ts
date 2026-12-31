import { createClient } from "npm:@supabase/supabase-js@2";

const MODEL = "gemini-4-live-translate";
const GEMINI_WS = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const PROJECT_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const ALLOWED_ORIGINS = new Set([
  "https://m9wmtcb782-arch.github.io",
  "http://localhost:5500",
  "http://127.0.0.1:5500",
]);
const cors = {
  "Access-Control-Allow-Origin": "https://m9wmtcb782-arch.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Vary": "Origin",
};
const json = (value: unknown, status = 200, origin = "https://m9wmtcb782-arch.github.io") =>
  new Response(JSON.stringify(value), {
    status,
    headers: { ...cors, "Access-Control-Allow-Origin": origin, "Content-Type": "application/json" },
  });

function decodeMessage(data: unknown): Promise<string> | string {
  if (typeof data === "string") return data;
  if (data instanceof Blob) return data.text();
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (data instanceof Uint8Array) return new TextDecoder().decode(data);
  return String(data);
}

Deno.serve((req: Request) => {
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (!ALLOWED_ORIGINS.has(origin)) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);
  if ((req.headers.get("upgrade") || "").toLowerCase() !== "websocket") {
    return json({
      success: true,
      service: "aivault-live-interpreter",
      model: MODEL,
      enabled: Deno.env.get("GEMINI_LIVE_TRANSLATE_ENABLED") === "true",
      freeTierConfirmed: Deno.env.get("GEMINI_LIVE_TRANSLATE_FREE_TIER_CONFIRMED") === "true",
    }, 200, origin);
  }

  const url = new URL(req.url);
  const fromLanguage = url.searchParams.get("from") || "zh-Hant";
  const toLanguage = url.searchParams.get("to") || "en";
  const supportedLanguages = new Set(["af","ak","sq","am","ar","hy","az","eu","be","bn","bg","my","ca","zh-Hans","zh-Hant","hr","cs","da","nl","en","et","fil","fi","fr","gl","ka","de","el","gu","ha","he","hi","hu","is","id","it","ja","jv","kn","kk","km","rw","ko","lo","lv","lt","mk","ms","ml","mr","mn","ne","no","nb","fa","pl","pt-BR","pt-PT","pa","ro","ru","sr","sd","si","sk","sl","es","su","sw","sv","ta","te","th","tr","uk","ur","uz","vi","zu"]);
  if (!supportedLanguages.has(fromLanguage) || !supportedLanguages.has(toLanguage) || fromLanguage === toLanguage) {
    return json({ error: "UNSUPPORTED_LANGUAGE_PAIR", supportedBy: MODEL }, 400, origin);
  }

  const { socket, response } = Deno.upgradeWebSocket(req, { protocol: "aivault-live-interpreter", idleTimeout: 0 });
  let closed = false;
  let authenticated = false;
  let readyCount = 0;
  let authTimeoutId: number | undefined;
  let googleSockets: WebSocket[] = [];
  let pendingAudio: string[] = [];
  let timeoutId: number | undefined;

  const send = (payload: unknown) => {
    if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  };
  const stop = (code = 1000, reason = "closed") => {
    if (closed) return;
    closed = true;
    if (timeoutId) clearTimeout(timeoutId);
    if (authTimeoutId) clearTimeout(authTimeoutId);
    for (const ws of googleSockets) {
      try { ws.close(1000, reason); } catch { /* ignore */ }
    }
    googleSockets = [];
    pendingAudio = [];
    try { socket.close(code, reason); } catch { /* ignore */ }
  };
  if (!languagePattern.test(fromLanguage) || !languagePattern.test(toLanguage) || fromLanguage.toLowerCase() === toLanguage.toLowerCase()) {
    send({ type: "error", error: "INVALID_LANGUAGE_PAIR" });
    stop(1008, "invalid_language_pair");
  }

  const connectGoogle = (targetLanguageCode: string, direction: string, apiKey: string) =>
    new Promise<WebSocket>((resolve, reject) => {
      const url = GEMINI_WS + "?key=" + encodeURIComponent(apiKey);
      const ws = new WebSocket(url);
      googleSockets.push(ws);
      let setupDone = false;
      const setupTimer = setTimeout(() => {
        if (!setupDone) reject(new Error("GEMINI_SETUP_TIMEOUT"));
      }, 20000);

      ws.onopen = () => {
        ws.send(JSON.stringify({
          setup: {
            model: "models/" + MODEL,
            generationConfig: {
              responseModalities: ["AUDIO"],
              translationConfig: {
                targetLanguageCode,
                echoTargetLanguage: false,
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: {
              parts: [{
                text: "You are a professional simultaneous interpreter. Translate spoken speech faithfully and naturally into the configured target language. Preserve meaning, register, speaker intent, emotional tone, pacing and emphasis where possible. Keep names, numbers, dates and technical terms accurate. Do not summarize, add explanations, or answer the speaker.",
              }],
            },
          },
        }));
      };

      ws.onmessage = async (event) => {
        try {
          const raw = await decodeMessage(event.data);
          const message = JSON.parse(raw);
          if (message?.setupComplete) {
            setupDone = true;
            clearTimeout(setupTimer);
            readyCount += 1;
            if (readyCount === 2) {
              send({ type: "live_ready", model: MODEL, directions: ["from", "to"], languages: { from: fromLanguage, to: toLanguage }, audio: { input: "pcm_s16le_16000_mono", output: "pcm_s16le_24000_mono" } });
              for (const chunk of pendingAudio) {
                const audio = { realtimeInput: { audio: { data: chunk, mimeType: "audio/pcm;rate=16000" } } };
                for (const target of googleSockets) {
                  if (target.readyState === WebSocket.OPEN) target.send(JSON.stringify(audio));
                }
              }
              pendingAudio = [];
            }
            resolve(ws);
            return;
          }
          if (message?.error) {
            const providerMessage = message.error.message || "GEMINI_TRANSLATE_ERROR";
            if (!setupDone) {
              clearTimeout(setupTimer);
              reject(new Error(providerMessage));
            } else {
              send({ type: "provider_error", direction, error: providerMessage });
            }
            return;
          }
          const content = message?.serverContent;
          if (!content) return;
          if (direction === "from" && content.inputTranscription?.text) {
            send({ type: "input_transcript", text: String(content.inputTranscription.text) });
          }
          if (content.outputTranscription?.text) {
            send({ type: "output_transcript", direction, targetLanguageCode, text: String(content.outputTranscription.text) });
          }
          for (const part of content.modelTurn?.parts || []) {
            if (part?.inlineData?.data) {
              send({
                type: "audio",
                direction,
                targetLanguageCode,
                mimeType: part.inlineData.mimeType || "audio/pcm;rate=24000",
                data: part.inlineData.data,
              });
            }
          }
          if (content.interrupted) send({ type: "interrupted", direction });
        } catch (error) {
          send({ type: "provider_error", direction, error: error instanceof Error ? error.message : String(error) });
        }
      };
      ws.onerror = () => {
        clearTimeout(setupTimer);
        if (!setupDone) reject(new Error("GEMINI_WEBSOCKET_ERROR"));
        else send({ type: "provider_error", direction, error: "GEMINI_WEBSOCKET_ERROR" });
      };
      ws.onclose = () => {
        clearTimeout(setupTimer);
        if (!setupDone) reject(new Error("GEMINI_CONNECTION_CLOSED_BEFORE_SETUP"));
        else if (!closed) send({ type: "provider_closed", direction });
      };
    });

  async function startAuthenticatedSession(token: string) {
    try {
      if (Deno.env.get("GEMINI_LIVE_TRANSLATE_ENABLED") !== "true") throw new Error("LIVE_TRANSLATOR_DISABLED");
      if (Deno.env.get("GEMINI_LIVE_TRANSLATE_FREE_TIER_CONFIRMED") !== "true") throw new Error("FREE_TIER_NOT_CONFIRMED");
      const apiKey = Deno.env.get("GEMINI_LIVE_TRANSLATE_FREE_API_KEY") || "";
      if (!apiKey) throw new Error("FREE_TIER_API_KEY_NOT_CONFIGURED");
      if (!PROJECT_URL || !SERVICE_KEY) throw new Error("AUTH_SERVICE_NOT_CONFIGURED");
      const admin = createClient(PROJECT_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) throw new Error("INVALID_AUTH");

      send({ type: "connecting", model: MODEL });
      const sessions = await Promise.all([
        connectGoogle(fromLanguage, "from", apiKey),
        connectGoogle(toLanguage, "to", apiKey),
      ]);
      if (closed) {
        sessions.forEach((ws) => { try { ws.close(); } catch { /* ignore */ } });
        return;
      }
      timeoutId = setTimeout(() => {
        send({ type: "session_limit", message: "本次即時口譯工作階段已達 20 分鐘上限，請重新啟動。" });
        stop(1000, "session_limit");
      }, 20 * 60 * 1000) as unknown as number;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      send({ type: "error", error: message });
      stop(1011, message.slice(0, 120));
    }
  }

  socket.onopen = () => {
    send({ type: "auth_required" });
    authTimeoutId = setTimeout(() => {
      send({ type: "error", error: "AUTH_TIMEOUT" });
      stop(1008, "auth_timeout");
    }, 10000) as unknown as number;
  };

  socket.onmessage = async (event) => {
    try {
      const message = JSON.parse(await decodeMessage(event.data));
      if (!authenticated) {
        if (message?.type !== "auth" || typeof message.accessToken !== "string" || message.accessToken.length < 20 || message.accessToken.length > 8192) {
          send({ type: "error", error: "AUTH_REQUIRED" });
          stop(1008, "auth_required");
          return;
        }
        authenticated = true;
        if (authTimeoutId) clearTimeout(authTimeoutId);
        authTimeoutId = undefined;
        await startAuthenticatedSession(message.accessToken);
        return;
      }
      if (message?.type === "close") {
        stop(1000, "client_close");
        return;
      }
      if (message?.type === "audio" && typeof message.data === "string") {
        if (message.data.length > 18000) {
          send({ type: "error", error: "AUDIO_CHUNK_TOO_LARGE" });
          return;
        }
        if (googleSockets.length !== 2 || googleSockets.some((ws) => ws.readyState !== WebSocket.OPEN)) {
          if (pendingAudio.length < 4) pendingAudio.push(message.data);
          return;
        }
        const payload = JSON.stringify({ realtimeInput: { audio: { data: message.data, mimeType: "audio/pcm;rate=16000" } } });
        for (const ws of googleSockets) ws.send(payload);
      }
    } catch {
      send({ type: "error", error: "INVALID_CLIENT_MESSAGE" });
    }
  };

  socket.onerror = () => stop(1011, "client_socket_error");
  socket.onclose = () => stop(1000, "client_disconnected");
  return response;
});
