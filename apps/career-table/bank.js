import fs from 'node:fs';
import { primaryRole } from './card-catalog.js';
export const bank = JSON.parse(fs.readFileSync(new URL('./released.json', import.meta.url))).map(q => {
  const role = primaryRole(q.id);
  if (!role || q.role !== role || (q.hint?.startsWith('位置 ') && q.hint.split(' · ')[0] !== '位置 ' + role))
    throw Error('Stale published role: ' + q.id + '. Rebuild with node research/release.mjs');
  return q;
});
export function badgePath(id){const p='badges/'+id+'.webp';return fs.existsSync(new URL(p,import.meta.url))?p:'../../versus/public/assets/club-badges/'+id+'.webp'}
if(bank.length<5||bank.some(q=>q.status!=='reviewed'))throw Error('Invalid question release');
export function matches(q,s){return q.aliases.some(a=>norm(a)===norm(s))}

export const norm=s=>s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
