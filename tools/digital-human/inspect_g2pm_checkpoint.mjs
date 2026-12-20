#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { inspectG2pmCheckpoint } from '../../digital-human/g2pm-checkpoint-audit.mjs';
const path=process.argv[2];
if(!path){process.stderr.write('Usage: node tools/digital-human/inspect_g2pm_checkpoint.mjs <converted-assets.json>\\n');process.exit(2);}
const doc=JSON.parse(await readFile(path,'utf8'));
const result=inspectG2pmCheckpoint(doc);
process.stdout.write(JSON.stringify(result,null,2)+'\\n');
