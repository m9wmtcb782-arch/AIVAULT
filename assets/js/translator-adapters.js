/* AIVAULT translator adapters
 * Browser speech adapters are isolated from UI and translation workflow.
 * Recognition may use a browser-vendor service; this is not guaranteed offline.
 */
(function (root) {
  "use strict";

  function createRecognizer(handlers = {}) {
    const SpeechRecognition = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (!SpeechRecognition) return null;
    const instance = new SpeechRecognition();
    instance.continuous = false;
    instance.interimResults = true;
    instance.maxAlternatives = 1;
    instance.onresult = handlers.onResult || null;
    instance.onend = handlers.onEnd || null;
    instance.onerror = handlers.onError || null;
    return instance;
  }

  function speak(text, languageCode) {
    return new Promise((resolve, reject) => {
      if (!text || !("speechSynthesis" in root)) {
        resolve();
        return;
      }
      const utterance = new root.SpeechSynthesisUtterance(text);
      utterance.lang = languageCode;
      utterance.onend = () => resolve();
      utterance.onerror = (event) => {
        if (event.error === "canceled" || event.error === "interrupted") resolve();
        else reject(new Error("語音播放失敗：" + event.error));
      };
      root.speechSynthesis.cancel();
      root.speechSynthesis.speak(utterance);
    });
  }

  function cancelPlayback() {
    if ("speechSynthesis" in root) root.speechSynthesis.cancel();
  }

  root.AIVAULTVoiceAdapters = Object.freeze({
    createRecognizer,
    speak,
    cancelPlayback,
    supported: () => !!(root.SpeechRecognition || root.webkitSpeechRecognition)
  });
})(window);
