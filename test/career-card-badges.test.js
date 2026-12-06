import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {cardClubBadgeUrl,CAREER_CARD_BADGES} from '../versus/public/card-identities.js';
import {bank,badgePath} from '../apps/career-table/bank.js';

test('all B26 badges use the exact same club and image as the career bank',()=>{
  assert.equal(Object.keys(CAREER_CARD_BADGES).length,62);
  for(const [name,id] of Object.entries(CAREER_CARD_BADGES)){
    assert.ok(bank.some(q=>q.steps.some(s=>s.name===name&&s.badge===id)),name);
    const data=fs.readFileSync(new URL('../apps/career-table/'+badgePath(id),import.meta.url));
    const url=cardClubBadgeUrl(name);
    assert.equal(url,'/versus/assets/career-badges/'+id+'.webp');
    assert.deepEqual(fs.readFileSync(new URL('../versus/public/'+url.slice(8),import.meta.url)),data);
  }
  assert.equal(cardClubBadgeUrl('博卡青年'),'/versus/assets/career-badges/boca.webp');
  assert.equal(cardClubBadgeUrl('皇家马德里'),'/versus/assets/club-badges/real-madrid.webp');
  for(const name of ['巴黎FC','黄狗青训','constructor'])assert.equal(cardClubBadgeUrl(name),null);
});
