import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_FORMAT, sha256Hex } from '../src/index.mjs';

const DIR = dirname(fileURLToPath(import.meta.url));
export const FIXTURES = join(DIR, '..', 'fixtures');
export const REAL = join(FIXTURES, 'real');

export async function loadMetadata() {
  return JSON.parse(await readFile(join(REAL, 'METADATA.json'), 'utf8'));
}

export async function loadSourcePackage(fileName) {
  const meta = await loadMetadata();
  const file = (meta.files || []).find((f) => f.path === fileName);
  if (!file) throw new Error('METADATA 缺少 ' + fileName);
  const raw = await readFile(join(REAL, fileName));
  const hex = await sha256Hex(raw);
  // sha256Hex on Buffer: our helper expects string. Hash raw bytes explicitly.
  const { createHash } = await import('node:crypto');
  const fileHex = createHash('sha256').update(raw).digest('hex');
  if (fileHex !== file.content_sha256) {
    throw new Error(`封存檔雜湊不符 ${fileName}: expected ${file.content_sha256} got ${fileHex}`);
  }
  const body = raw.toString('utf8');
  return {
    format: SOURCE_FORMAT,
    source_id: file.source_id,
    title: file.title,
    agency: file.agency,
    dataset_page: file.dataset_page,
    download_url: file.download_url_used,
    license: meta.license,
    license_url: meta.license_url,
    retrieved_at: meta.retrieved_at,
    period: file.period,
    completeness: file.completeness,
    media_type: file.media_type,
    content_sha256: file.content_sha256,
    unit: file.unit,
    body
  };
}

export { sha256Hex };
