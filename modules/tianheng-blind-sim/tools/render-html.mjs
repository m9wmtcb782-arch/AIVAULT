#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { buildReportHtml } from '../src/pdf-report.mjs';

const src = process.argv[2];
const out = process.argv[3];
if (!src || !out) {
  console.error('usage: render-html.mjs report.json out.html');
  process.exit(2);
}
const report = JSON.parse(readFileSync(src, 'utf8'));
writeFileSync(out, buildReportHtml(report), 'utf8');
