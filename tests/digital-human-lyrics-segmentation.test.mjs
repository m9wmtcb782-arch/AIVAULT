import test from 'node:test';
import assert from 'node:assert/strict';
import { segmentMandarinLyrics, convertMandarinLyricsSegments } from '../digital-human/lyrics-segmentation.mjs';

const cedict = { 行: ['xing2', 'hang2'], 長: ['chang2', 'zhang3'], 樂: ['le4', 'yue4'] };

test('keeps punctuation and newlines while splitting at phrase boundaries', () => {
  const text = '我愛北京。天安門\n真漂亮！';
  const result = segmentMandarinLyrics(text, { cedict });
  assert.deepEqual(result.segments.map(x => x.text), ['我愛北京。', '天安門\n', '真漂亮！']);
  assert.equal(result.segments.map(x => x.text).join(''), text);
  assert.equal(result.warnings.length, 0);
});

test('allows exactly 512 polyphonic characters in one segment', () => {
  const text = '行'.repeat(512);
  const result = segmentMandarinLyrics(text, { cedict });
  assert.equal(result.segments.length, 1);
  assert.equal(result.segments[0].polyphonicCharacterCount, 512);
  assert.equal(result.warnings.length, 0);
});

test('splits the 513th polyphonic character with an explicit context warning', () => {
  const text = '行'.repeat(513);
  const result = segmentMandarinLyrics(text, { cedict });
  assert.deepEqual(result.segments.map(x => x.codePointCount), [512, 1]);
  assert.equal(result.warnings[0].code, 'CONTEXT_SPLIT_WARNING');
  assert.equal(result.warnings[0].segmentIndex, 1);
  assert.equal(result.segments[0].splitWarning, false);
  assert.equal(result.segments[1].splitWarning, true);
  assert.equal(result.segments.map(x => x.text).join(''), text);
});

test('preserves Unicode code-point and UTF-16 offsets for supplementary characters', () => {
  const text = '歌🎵行。';
  const result = segmentMandarinLyrics(text, { cedict });
  const units = result.segments.flatMap(x => [...x.text]);
  assert.deepEqual(units, [...text]);
  const second = result.segments[0];
  assert.equal(second.startCodePoint, 0);
  assert.equal(second.endCodePoint, 4);
  assert.equal(second.startUtf16, 0);
  assert.equal(second.endUtf16, 5);
});

test('splits deterministically at the configured code-point bound', () => {
  const text = '春風又綠江南岸'.repeat(3);
  const a = segmentMandarinLyrics(text, { cedict, maxSegmentCodePoints: 5 });
  const b = segmentMandarinLyrics(text, { cedict, maxSegmentCodePoints: 5 });
  assert.deepEqual(a.segments.map(x => [x.text, x.startCodePoint, x.endCodePoint]), b.segments.map(x => [x.text, x.startCodePoint, x.endCodePoint]));
  assert.equal(a.segments.map(x => x.text).join(''), text);
  assert.ok(a.warnings.every(x => x.code === 'CONTEXT_SPLIT_WARNING'));
});

test('converts each segment and retains original source offsets', () => {
  const calls = [];
  const model = { convert(text) { calls.push(text); return [...text].map(ch => ch === '行' ? 'xing2' : ch === '我' ? 'wo3' : ch); } };
  const result = convertMandarinLyricsSegments('我行。行', { model, cedict });
  assert.deepEqual(calls, ['我行。', '行']);
  assert.deepEqual(result.alignmentUnits.map(x => x.sourceCodePoint), [0, 1, 3]);
  assert.deepEqual(result.alignmentUnits.map(x => x.pinyin), ['wo3', 'xing2', 'xing2']);
  assert.equal(result.segments.map(x => x.text).join(''), '我行。行');
});

test('rejects model output that is not one item per Unicode code point', () => {
  const model = { convert: () => ['wo3'] };
  assert.throws(() => convertMandarinLyricsSegments('我們', { model, cedict }), /逐一對應/);
});

test('rejects malformed dictionary and unsafe limits', () => {
  assert.throws(() => segmentMandarinLyrics('歌', { cedict: [] }), /字典物件/);
  assert.throws(() => segmentMandarinLyrics('歌', { cedict, maxPolyphonicCharacters: 513 }), /1 至 512/);
});
