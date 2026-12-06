// Starts a disposable YFFM world with two fictitious managers on loopback.
import {fixture} from './activity-fixture.mjs';
const s=await fixture();
console.log(s.url);
let stopped=false;
async function close(){
 if(stopped)return;
 stopped=true;
 try{await s.stop()}finally{process.exit()}
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,close);
setTimeout(close,4*3600000);
