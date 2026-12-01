# Dark Star synchronized teaching contract

The Tianheng page exposes a renderer, not a reasoning model.

## Runtime API

After the page loads:

```js
window.__tianhengDarkstarPresentLesson(answer);
```

The helper accepts an object or JSON string containing `lesson_payload`, `lesson`, or `teaching`. It dispatches `aivault:darkstar-lesson`; `darkstar-synchronized-teaching.js` renders the ordered blocks.

## Payload

```json
{
  "speak": true,
  "clear": false,
  "blocks": [
    {
      "type": "text",
      "text": "歲入是政府取得的收入。",
      "narration": "先看歲入。歲入是政府取得的收入。",
      "strokes": [],
      "holdMs": 150
    },
    {
      "type": "formula",
      "text": "歲入 − 歲出 = 餘絀",
      "narration": "接著看公式，歲入減去歲出，等於歲入歲出的餘絀。",
      "strokes": [
        {
          "d": "M120 220 L190 220",
          "x": 0,
          "y": 0,
          "scale": 1,
          "color": "#f5f0dc",
          "strokeWidth": 3.8,
          "duration": 180
        }
      ],
      "holdMs": 300
    },
    {
      "type": "diagram",
      "text": "收入與支出比較",
      "narration": "比較收入和支出，就能判斷是賸餘還是短絀。",
      "strokes": []
    }
  ]
}
```

The path above is only a minimal API-shape example, not a finished handwritten formula. Model-generated lesson payloads must supply the actual pen strokes for the intended characters, symbols, and diagrams. Empty strokes mean that segment is spoken but not drawn.

## Guarantees and limits

- Blocks play in order. Within each block, speech and pen strokes run concurrently.
- The SVG layer is transparent and overlays the Tianheng page; overlap is allowed.
- Stop cancels speech and queued strokes. Existing ink remains.
- Saving exports the ink layer only as a transparent PNG; it does not capture the Tianheng page.
- The typed Dark Star chat flow now requests read-only Tianheng context through the same-origin parent-frame relay, adds the Tianheng teaching prompt to the existing AI Gateway request, parses a fenced `lesson_payload` JSON block, and relays it back to the Tianheng page. No backend endpoint or secret was changed.
- The live WebSocket voice path (`dhLive.active`) still bypasses the typed AI Gateway response parser, so voice-first conversations do not yet return lesson payloads through this bridge. The typed-chat path is the current integration target.
- Traditional Chinese text uses standardized stroke-order centerlines from a free CDN source; arbitrary formula operators and diagrams still require model-generated SVG paths. Do not claim end-to-end operation until tested with actual model responses in desktop and iPhone Safari.
