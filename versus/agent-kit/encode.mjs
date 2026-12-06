import {readFileSync} from 'node:fs';
import {deflateRawSync} from 'node:zlib';

const plan=JSON.parse(readFileSync(process.argv[2]??'plan.json','utf8').replace(/^\uFEFF/,''));
if(!['YFT1','YFT2'].includes(plan.format))throw new Error('需要 YFT1 或 YFT2 方案');
const bytes=Buffer.from(JSON.stringify(plan));
if(bytes.length>131072)throw new Error('方案超过 128 KiB');
console.log(plan.format+'.'+deflateRawSync(bytes).toString('base64url'));
