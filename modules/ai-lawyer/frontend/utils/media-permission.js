/**
 * AIVAULT AI Lawyer — microphone / camera permission fallback messages (Bot 04 Wave 2).
 * Maps getUserMedia / SpeechRecognition errors to actionable Traditional Chinese guidance.
 */

export const MEDIA_ERROR_KINDS = Object.freeze([
  "NotAllowedError", "NotFoundError", "NotReadableError", "OverconstrainedError", "SecurityError", "AbortError", "UnsupportedError", "UnknownError",
]);

export function classifyMediaError(err, { secureContext = true, supported = true } = {}) {
  if (!secureContext) return "SecurityError";
  if (!supported) return "UnsupportedError";
  const name = typeof err === "string" ? err : (err && (err.name || err.code)) || "";
  const n = String(name);
  if (/NotAllowed|PermissionDenied|not-allowed|service-not-allowed|SecurityError/i.test(n)) return /SecurityError/i.test(n) ? "SecurityError" : "NotAllowedError";
  if (/NotFound|DevicesNotFound|audio-capture/i.test(n)) return "NotFoundError";
  if (/NotReadable|TrackStart/i.test(n)) return "NotReadableError";
  if (/Overconstrained|ConstraintNotSatisfied/i.test(n)) return "OverconstrainedError";
  if (/AbortError/i.test(n)) return "AbortError";
  if (/unavailable|unsupported/i.test(n)) return "UnsupportedError";
  return "UnknownError";
}

const MIC = {
  NotAllowedError: "麥克風權限被拒絕。請改用下方文字輸入描述案情；若要使用語音，請在瀏覽器網址列的權限設定中允許麥克風後再試。",
  NotFoundError: "找不到可用的麥克風。請改用下方文字輸入，或連接麥克風後重新整理頁面。",
  NotReadableError: "麥克風目前無法使用，可能正被其他程式或分頁佔用。請關閉其他使用麥克風的程式後重試，或先改用文字輸入。",
  OverconstrainedError: "麥克風不支援所需的設定。請改用文字輸入，或更換麥克風後重試。",
  SecurityError: "目前頁面不是安全連線（需要 HTTPS）或麥克風被瀏覽器政策封鎖，無法使用語音。請改用文字輸入，並以 HTTPS 開啟本頁。",
  AbortError: "麥克風啟動被中斷。請再按一次「開始語音諮詢」，或改用文字輸入。",
  UnsupportedError: "此瀏覽器不支援麥克風存取。請改用下方文字輸入。",
  UnknownError: "麥克風無法啟動。請改用下方文字輸入，稍後再試。",
};

const CAMERA = {
  NotAllowedError: "相機權限被拒絕。請改用「拍照上傳（備援）」或「上傳 PDF／圖片／合約」選擇檔案。",
  NotFoundError: "找不到可用的相機。請改用「上傳 PDF／圖片／合約」選擇檔案。",
  NotReadableError: "相機目前無法使用，可能正被其他程式佔用。請關閉其他使用相機的程式，或改用「拍照上傳（備援）」。",
  OverconstrainedError: "相機不支援所需的解析度或鏡頭設定。請改用「拍照上傳（備援）」或上傳檔案。",
  SecurityError: "目前頁面不是安全連線（需要 HTTPS）或相機被瀏覽器政策封鎖。請改用「拍照上傳（備援）」或上傳檔案。",
  AbortError: "相機啟動被中斷。請再試一次，或改用「拍照上傳（備援）」。",
  UnsupportedError: "此瀏覽器不支援直接開啟相機。請改用「拍照上傳（備援）」或上傳檔案。",
  UnknownError: "相機無法啟動。請改用「拍照上傳（備援）」或上傳檔案。",
};

/** @param {"mic"|"camera"} device */
export function mediaFallbackMessage(device, kind) {
  const table = device === "camera" ? CAMERA : MIC;
  return table[kind] || table.UnknownError;
}

export function describeMediaError(device, err, env = {}) {
  const kind = classifyMediaError(err, env);
  return { device, kind, message: mediaFallbackMessage(device, kind), fallback: device === "camera" ? "file-upload" : "text-input" };
}
