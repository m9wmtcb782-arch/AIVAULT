import { createHash } from 'node:crypto';

const SIGNATURES = Object.freeze({
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpeg: Buffer.from([0xff, 0xd8, 0xff]),
});
const MIME_BY_FORMAT = Object.freeze({ png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' });

function fail(message) { throw new TypeError(message); }
function need(buffer, offset, length, label) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > buffer.length) {
    fail(`影像檔案截斷或結構錯誤：${label}`);
  }
}
function dimensions(width, height, limits) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < limits.minDimension || height < limits.minDimension ||
      width > limits.maxDimension || height > limits.maxDimension) {
    fail('影像實際尺寸超出允許範圍');
  }
  return { width, height };
}

function parsePng(b, limits) {
  need(b, 0, 33, 'PNG IHDR');
  if (!b.subarray(0, 8).equals(SIGNATURES.png)) fail('PNG signature 不正確');
  if (b.readUInt32BE(8) !== 13 || b.toString('ascii', 12, 16) !== 'IHDR') fail('PNG 必須以合法 IHDR 開始');
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  if (![0, 2, 3, 4, 6].includes(b[25])) fail('PNG color type 不合法');
  if (![1, 2, 4, 8, 16].includes(b[24])) fail('PNG bit depth 不合法');
  if (b[26] !== 0 || b[27] !== 0 || ![0, 1].includes(b[28])) fail('PNG compression/filter/interlace 欄位不合法');
  let offset = 8, sawIdat = false, sawIend = false;
  while (offset + 12 <= b.length) {
    const length = b.readUInt32BE(offset);
    if (length > 0x7fffffff) fail('PNG chunk 長度超出規格');
    need(b, offset + 4, 4 + length + 4, 'PNG chunk');
    const type = b.toString('ascii', offset + 4, offset + 8);
    if (offset === 8 && type !== 'IHDR') fail('PNG IHDR 順序錯誤');
    if (type === 'IHDR' && offset !== 8) fail('PNG 不可重複 IHDR');
    if (type === 'IDAT') sawIdat = true;
    if (type === 'IEND') {
      if (length !== 0) fail('PNG IEND 長度必須為零');
      sawIend = true;
      offset += 12;
      break;
    }
    offset += 12 + length;
  }
  if (!sawIdat || !sawIend || offset !== b.length) fail('PNG 缺少 IDAT/IEND 或存在尾隨資料');
  return dimensions(width, height, limits);
}

function parseJpeg(b, limits) {
  need(b, 0, 4, 'JPEG SOI');
  if (b[0] !== 0xff || b[1] !== 0xd8) fail('JPEG SOI 不正確');
  let offset = 2;
  const sof = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf]);
  while (offset < b.length) {
    while (offset < b.length && b[offset] !== 0xff) offset++;
    while (offset < b.length && b[offset] === 0xff) offset++;
    need(b, offset, 1, 'JPEG marker');
    const marker = b[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    need(b, offset, 2, 'JPEG segment length');
    const length = b.readUInt16BE(offset);
    if (length < 2) fail('JPEG segment 長度錯誤');
    need(b, offset, length, 'JPEG segment');
    if (sof.has(marker)) {
      if (length < 8) fail('JPEG SOF 長度錯誤');
      const height = b.readUInt16BE(offset + 3);
      const width = b.readUInt16BE(offset + 5);
      return dimensions(width, height, limits);
    }
    offset += length;
  }
  fail('JPEG 找不到合法 SOF 尺寸標記');
}

function parseWebp(b, limits) {
  need(b, 0, 30, 'WebP RIFF');
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') fail('WebP RIFF signature 不正確');
  const riffEnd = b.readUInt32LE(4) + 8;
  if (riffEnd !== b.length) fail('WebP RIFF 長度與實際檔案不符');
  let offset = 12;
  while (offset + 8 <= b.length) {
    const type = b.toString('ascii', offset, offset + 4);
    const size = b.readUInt32LE(offset + 4);
    const data = offset + 8;
    need(b, data, size, 'WebP chunk');
    if (type === 'VP8X') {
      if (size < 10) fail('WebP VP8X chunk 長度錯誤');
      const width = 1 + b[data + 4] + (b[data + 5] << 8) + (b[data + 6] << 16);
      const height = 1 + b[data + 7] + (b[data + 8] << 8) + (b[data + 9] << 16);
      return dimensions(width, height, limits);
    }
    if (type === 'VP8L') {
      if (size < 5 || b[data] !== 0x2f) fail('WebP VP8L header 不合法');
      const width = 1 + b[data + 1] + ((b[data + 2] & 0x3f) << 8);
      const height = 1 + (b[data + 2] >> 6) + (b[data + 3] << 2) + ((b[data + 4] & 0x0f) << 10);
      return dimensions(width, height, limits);
    }
    if (type === 'VP8 ') {
      if (size < 10 || b[data + 3] !== 0x9d || b[data + 4] !== 0x01 || b[data + 5] !== 0x2a) fail('WebP VP8 frame header 不合法');
      const width = b.readUInt16LE(data + 6) & 0x3fff;
      const height = b.readUInt16LE(data + 8) & 0x3fff;
      return dimensions(width, height, limits);
    }
    offset = data + size + (size & 1);
  }
  fail('WebP 找不到可辨識的影像資料 chunk');
}

export function inspectImageBytes(input, {
  declaredMimeType,
  maxBytes = 20 * 1024 * 1024,
  minDimension = 256,
  maxDimension = 12000,
} = {}) {
  if (!(input instanceof Uint8Array)) fail('影像輸入必須是 Uint8Array 或 Buffer');
  if (input.byteLength === 0 || input.byteLength > maxBytes) fail('影像檔案大小超出限制');
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const limits = { minDimension, maxDimension };
  let format, size;
  if (b.length >= 8 && b.subarray(0, 8).equals(SIGNATURES.png)) {
    format = 'png'; size = parsePng(b, limits);
  } else if (b.length >= 3 && b.subarray(0, 3).equals(SIGNATURES.jpeg)) {
    format = 'jpeg'; size = parseJpeg(b, limits);
  } else if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    format = 'webp'; size = parseWebp(b, limits);
  } else {
    fail('檔案簽章不符合 JPEG、PNG 或 WebP');
  }
  if (declaredMimeType && declaredMimeType !== MIME_BY_FORMAT[format]) fail('宣告 MIME 類型與實際檔案簽章不一致');
  const sha256 = createHash('sha256').update(b).digest('hex');
  return Object.freeze({
    format,
    mimeType: MIME_BY_FORMAT[format],
    byteLength: b.length,
    ...size,
    sha256,
    verification: 'SIGNATURE_AND_HEADER_VERIFIED',
    pixelDecodePerformed: false,
  });
}
