// AIVAULT DH-29: deterministic Mandarin lyric segmentation with source offsets.
const fail = message => { throw new TypeError(message); };
const DEFAULT_BOUNDARIES = new Set([...'，。！？；：、,.!?;:\n\r']);
const isBoundary = ch => DEFAULT_BOUNDARIES.has(ch) || /^\s$/u.test(ch);

function validateOptions({ cedict, maxPolyphonicCharacters, maxSegmentCodePoints }) {
  if (!cedict || typeof cedict !== 'object' || Array.isArray(cedict)) fail('cedict 必須是字典物件');
  if (!Number.isInteger(maxPolyphonicCharacters) || maxPolyphonicCharacters < 1 || maxPolyphonicCharacters > 512) {
    fail('maxPolyphonicCharacters 必須介於 1 至 512');
  }
  if (!Number.isInteger(maxSegmentCodePoints) || maxSegmentCodePoints < 1 || maxSegmentCodePoints > 10000) {
    fail('maxSegmentCodePoints 必須介於 1 至 10,000');
  }
  for (const [char, readings] of Object.entries(cedict)) {
    if ([...char].length !== 1 || !Array.isArray(readings) || readings.some(x => typeof x !== 'string' || !x.trim())) {
      fail('cedict 必須使用單一 Unicode 字元及非空讀音陣列');
    }
  }
}

function makeCodePoints(text) {
  const points = [];
  let utf16 = 0;
  let index = 0;
  for (const char of text) {
    const width = char.length;
    points.push(Object.freeze({ char, index, utf16Start: utf16, utf16End: utf16 + width }));
    utf16 += width;
    index++;
  }
  return points;
}

function polyphone(readings) {
  return Array.isArray(readings) && readings.length > 1;
}

/**
 * Splits text only at punctuation/newline when possible. If a phrase itself
 * exceeds a CPU bound, it is split deterministically at a code-point boundary
 * and marked CONTEXT_SPLIT_WARNING. Every source code point belongs to exactly
 * one segment; both Unicode code-point and UTF-16 offsets are retained.
 */
export function segmentMandarinLyrics(text, {
  cedict,
  maxPolyphonicCharacters = 512,
  maxSegmentCodePoints = 2000
} = {}) {
  if (typeof text !== 'string') fail('歌詞必須是字串');
  validateOptions({ cedict, maxPolyphonicCharacters, maxSegmentCodePoints });
  const points = makeCodePoints(text);
  if (!points.length) return Object.freeze({
    version: 'aivault-mandarin-lyrics-segmentation-v1',
    sourceCodePointLength: 0,
    sourceUtf16Length: 0,
    segments: Object.freeze([]),
    warnings: Object.freeze([])
  });

  const segments = [];
  let start = 0;
  let polyCount = 0;
  let splitWarning = false;

  const flush = end => {
    if (end <= start) return;
    const slice = points.slice(start, end);
    const segmentText = slice.map(x => x.char).join('');
    const warnings = splitWarning ? ['CONTEXT_SPLIT_WARNING'] : [];
    segments.push(Object.freeze({
      index: segments.length,
      text: segmentText,
      startCodePoint: start,
      endCodePoint: end,
      startUtf16: slice[0].utf16Start,
      endUtf16: slice[slice.length - 1].utf16End,
      codePointCount: slice.length,
      polyphonicCharacterCount: polyCount,
      splitWarning,
      warnings: Object.freeze(warnings)
    }));
    start = end;
    polyCount = 0;
    splitWarning = false;
  };

  for (let i = 0; i < points.length; i++) {
    const ch = points[i].char;
    const addsPolyphone = polyphone(cedict[ch]) ? 1 : 0;
    const wouldExceedPolyphones = polyCount + addsPolyphone > maxPolyphonicCharacters;
    const wouldExceedLength = i - start >= maxSegmentCodePoints;
    if (i > start && (wouldExceedPolyphones || wouldExceedLength)) {
      flush(i);
      // Mark the segment whose left context was truncated by this forced cut.
      splitWarning = true;
    }
    polyCount += addsPolyphone;
    if (isBoundary(ch)) flush(i + 1);
  }
  flush(points.length);

  const warnings = segments.flatMap(segment => segment.warnings.map(code => Object.freeze({
    code,
    segmentIndex: segment.index,
    startCodePoint: segment.startCodePoint,
    endCodePoint: segment.endCodePoint
  })));

  const reconstructed = segments.map(segment => segment.text).join('');
  if (reconstructed !== text) fail('內部錯誤：分段結果無法完整重建原文');

  return Object.freeze({
    version: 'aivault-mandarin-lyrics-segmentation-v1',
    sourceCodePointLength: points.length,
    sourceUtf16Length: text.length,
    segments: Object.freeze(segments),
    warnings: Object.freeze(warnings)
  });
}

/**
 * Runs the pinned G2pM provider one bounded segment at a time. Pinyin stays
 * aligned to Unicode code points; punctuation/whitespace are retained as
 * boundary units but omitted from phoneme alignment input.
 */
export function convertMandarinLyricsSegments(text, {
  model,
  cedict,
  maxPolyphonicCharacters = 512,
  maxSegmentCodePoints = 2000
} = {}) {
  if (!model || typeof model.convert !== 'function') fail('model 必須提供 convert(text, options)');
  const plan = segmentMandarinLyrics(text, { cedict, maxPolyphonicCharacters, maxSegmentCodePoints });
  const points = makeCodePoints(text);
  const segments = plan.segments.map(segment => {
    const pinyin = model.convert(segment.text, { tone: true, charSplit: true });
    const chars = [...segment.text];
    if (!Array.isArray(pinyin) || pinyin.length !== chars.length || pinyin.some(x => typeof x !== 'string' || !x)) {
      fail('G2pM 輸出必須與該段 Unicode 字元逐一對應');
    }
    const units = chars.map((char, localIndex) => {
      const source = points[segment.startCodePoint + localIndex];
      return Object.freeze({
        text: char,
        pinyin: pinyin[localIndex],
        sourceCodePoint: source.index,
        sourceUtf16Start: source.utf16Start,
        sourceUtf16End: source.utf16End,
        isBoundary: isBoundary(char)
      });
    });
    return Object.freeze({
      ...segment,
      units: Object.freeze(units),
      alignmentUnits: Object.freeze(units.filter(unit => !unit.isBoundary).map(unit => Object.freeze({
        text: unit.text,
        pinyin: unit.pinyin,
        sourceCodePoint: unit.sourceCodePoint,
        sourceUtf16Start: unit.sourceUtf16Start,
        sourceUtf16End: unit.sourceUtf16End
      })))
    });
  });
  return Object.freeze({
    ...plan,
    segments: Object.freeze(segments),
    alignmentUnits: Object.freeze(segments.flatMap(segment => segment.alignmentUnits))
  });
}
