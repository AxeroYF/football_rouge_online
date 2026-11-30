import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';

const plan=JSON.parse(readFileSync(process.argv[2]??'plan.json','utf8').replace(/^\uFEFF/,''));
if(plan.format!=='YFT1')throw new Error('需要 YFT1 方案');
const bytes=Buffer.from(JSON.stringify(plan));
if(bytes.length>32768)throw new Error('方案超过 32 KiB');
console.log('YFT1.'+deflateRawSync(bytes).toString('base64url'));
