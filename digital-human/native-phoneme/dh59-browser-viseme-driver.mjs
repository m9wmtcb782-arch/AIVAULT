/**
 * DH-59 — Browser host driver for reviewed DH-56 viseme timelines.
 *
 * The browser owns requestAnimationFrame and audio clock sampling. This
 * driver deliberately owns neither; the host calls tick() from its render
 * loop and supplies one coherent audio/performance clock sample.
 */
import {
  createDH58Clock,
  anchorDH58Clock,
  pauseDH58Clock,
  resumeDH58Clock,
  seekDH58Clock,
  sampleDH58Clock,
  getDH58VisemeFrame
} from "./dh58-audio-viseme-clock-sync.mjs";

export const DH59_SCHEMA = "aivault.dh59.browser-viseme-driver.v1";
const DH56_SCHEMA = "aivault.dh56.reviewed-viseme-timeline.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const finite = Number.isFinite;

function validateReviewedResult(result) {
  if (result?.schema !== DH56_SCHEMA || !result.timeline ||
      !Array.isArray(result.timeline.visemeTracks) ||
      !/^[a-f0-9]{64}$/i.test(result.reviewProvenance?.sourceAudioSha256 ?? "") ||
      result.timeline.sourceAudioSha256?.toLowerCase() !==
        result.reviewProvenance.sourceAudioSha256.toLowerCase()) {
    fail("DH59_REVIEWED_TIMELINE_REQUIRED");
  }
}

/**
 * renderer contract:
 *   applyVisemeChannels(channels, metadata) — synchronous host callback.
 * Optional:
 *   onClockDiscontinuity(metadata)
 *   resetVisemes(metadata)
 *
 * audioClock samples must contain audioTimeSeconds and monotonicTimeMs.
 * The host must obtain them from the same playback session.
 */
export function createDH59BrowserVisemeDriver(reviewedResult, renderer, options = {}) {
  validateReviewedResult(reviewedResult);
  if (!renderer || typeof renderer.applyVisemeChannels !== "function") {
    fail("DH59_RENDERER_ADAPTER_REQUIRED");
  }
  const timeline = reviewedResult.timeline;
  let clock = createDH58Clock(options.clockOptions ?? {});
  let state = "READY";
  let frameNumber = 0;
  let disposed = false;

  const assertActive = () => {
    if (disposed) fail("DH59_DRIVER_DISPOSED");
  };
  const sendFrame = (channels, metadata) => {
    renderer.applyVisemeChannels(channels, Object.freeze(metadata));
  };

  return Object.freeze({
    schema: DH59_SCHEMA,
    getState() { return state; },
    getFrameNumber() { return frameNumber; },

    start(audioClockSample) {
      assertActive();
      if (state !== "READY" && state !== "PAUSED") fail("DH59_START_STATE_INVALID");
      clock = state === "PAUSED"
        ? resumeDH58Clock(clock, audioClockSample)
        : anchorDH58Clock(clock, audioClockSample);
      state = "PLAYING";
      return Object.freeze({ state, sourceAudioSha256: timeline.sourceAudioSha256 });
    },

    tick(audioClockSample) {
      assertActive();
      if (state !== "PLAYING") fail("DH59_DRIVER_NOT_PLAYING");
      const sync = sampleDH58Clock(clock, audioClockSample, timeline);
      clock = sync.clock;
      const frame = getDH58VisemeFrame(timeline, sync.presentationTimeSeconds);
      frameNumber += 1;
      const metadata = {
        schema: DH59_SCHEMA,
        frameNumber,
        presentationTimeSeconds: sync.presentationTimeSeconds,
        normalizedProgress: sync.normalizedProgress,
        driftMs: sync.driftMs,
        syncState: sync.state,
        discontinuityCount: sync.discontinuityCount,
        sourceAudioSha256: sync.sourceAudioSha256,
        reviewBatchId: reviewedResult.reviewProvenance.reviewBatchId
      };
      sendFrame(frame.channels, metadata);
      if (sync.state === "REANCHORED_AFTER_DRIFT" &&
          typeof renderer.onClockDiscontinuity === "function") {
        renderer.onClockDiscontinuity(Object.freeze({ ...metadata }));
      }
      return Object.freeze({
        state: sync.state,
        frameNumber,
        presentationTimeSeconds: sync.presentationTimeSeconds,
        driftMs: sync.driftMs,
        channels: frame.channels
      });
    },

    pause(audioClockSample) {
      assertActive();
      if (state !== "PLAYING") fail("DH59_DRIVER_NOT_PLAYING");
      clock = pauseDH58Clock(clock, audioClockSample);
      state = "PAUSED";
      return Object.freeze({ state, frozenPresentationTimeSeconds: clock.pausedAtSeconds });
    },

    seek(audioClockSample) {
      assertActive();
      if (state !== "PLAYING" && state !== "PAUSED") fail("DH59_SEEK_STATE_INVALID");
      clock = seekDH58Clock(clock, audioClockSample);
      state = "PLAYING";
      return Object.freeze({ state, discontinuityCount: clock.discontinuityCount });
    },

    dispose() {
      if (disposed) return Object.freeze({ state: "DISPOSED" });
      if (typeof renderer.resetVisemes === "function") {
        const neutral = Object.freeze(Object.fromEntries(
          timeline.visemeTracks.map(track => [track.channel, 0])
        ));
        renderer.resetVisemes(neutral, Object.freeze({
          schema: DH59_SCHEMA,
          sourceAudioSha256: timeline.sourceAudioSha256,
          reviewBatchId: reviewedResult.reviewProvenance.reviewBatchId
        }));
      }
      disposed = true;
      state = "DISPOSED";
      return Object.freeze({ state });
    }
  });
}
