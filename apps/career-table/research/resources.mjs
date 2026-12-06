import fs from 'node:fs';
import {A_PLAYER_PROFILE_BY_PLAYER_ID as a} from '../../../versus/public/a-player-profiles.js';
import {LEGENDARY_PROFILE_BY_PLAYER_ID as s} from '../../../versus/public/legendary-profiles.js';
import {CLUB_BADGES} from '../../../versus/cosmetic-items.js';
const art={};for(const [k,x] of Object.entries({...a,...s})){const f=decodeURIComponent(x.imageUrl.split('?')[0].replace(/^\/versus\//,''));if(fs.existsSync('../../../'+f))art[k]=f}
fs.writeFileSync('../../../outputs/career-quiz/research/resources.json',JSON.stringify({art,club:Object.fromEntries(CLUB_BADGES.map(x=>[x.clubId,x.clubName]))}));
