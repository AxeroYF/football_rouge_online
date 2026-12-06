import {mkdir,readFile,writeFile,link,unlink,readdir,stat} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';

const digest=value=>createHash('sha256').update(value).digest('hex').slice(0,32);
export const backupPattern=/^YFS2-([a-f0-9]{32})-([a-f0-9]{32})$/;

// Stored beside the league world so a manual bookmark does not serialize a season.
// The immutable content address also deduplicates a double click or two tabs.
export class LineupBackups{
  constructor(statePath){
    this.root=statePath?statePath+'.lineup-backups':null;
    this.memory=new Map();
  }
  async put(ownerId,board,now){
    const owner=digest(ownerId),key=digest(JSON.stringify(board)),code='YFS2-'+owner+'-'+key;
    const entry={code,createdAt:now,board};
    if(!this.root){
      if(!this.memory.has(code))this.memory.set(code,entry);
      return this.memory.get(code);
    }
    const dir=path.join(this.root,owner),file=path.join(dir,key+'.json');
    await mkdir(dir,{recursive:true});
    try{return JSON.parse(await readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
    const temp=path.join(dir,randomUUID()+'.tmp');
    try{
      await writeFile(temp,JSON.stringify(entry),{flag:'wx'});
      try{await link(temp,file);return entry;}catch(error){if(error.code!=='EEXIST')throw error;}
      return JSON.parse(await readFile(file,'utf8'));
    }finally{await unlink(temp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  }
  async get(code){
    const match=backupPattern.exec(code);
    if(!match)throw new Error('备份码格式有误');
    if(this.root){
      try{return JSON.parse(await readFile(path.join(this.root,match[1],match[2]+'.json'),'utf8'));}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
    if(this.memory.has(code))return this.memory.get(code);
    throw new Error('找不到这个服务器备份');
  }
  async list(ownerId){
    const owner=digest(ownerId),prefix='YFS2-'+owner+'-';
    let rows;
    if(!this.root)rows=[...this.memory.values()].filter(e=>e.code.startsWith(prefix)).map(({code,createdAt})=>({code,createdAt}));
    else{
      const dir=path.join(this.root,owner);
      let files;try{files=await readdir(dir);}catch(e){if(e.code==='ENOENT')return [];throw e;}
      rows=await Promise.all(files.filter(f=>/^[a-f0-9]{32}\.json$/.test(f)).map(async f=>({
        code:prefix+f.slice(0,-5),createdAt:(await stat(path.join(dir,f))).mtimeMs,
      })));
    }
    return rows.sort((a,b)=>b.createdAt-a.createdAt);
  }
}
