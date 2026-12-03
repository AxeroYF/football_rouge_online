import {mkdir,mkdtemp,open,readFile,rename,rmdir,unlink} from 'node:fs/promises';
import path from 'node:path';

export async function readRecord(directory,name='result.json') {
  try {return JSON.parse(await readFile(path.join(directory,name),'utf8'));}
  catch(e){if(e.code==='ENOENT')return null;throw e;}
}

// Identical concurrent publications may share a directory. The file is
// flushed before the directory is atomically exposed to readers.
export async function publishRecord(directory,record,name='result.json',indent=0) {
  await mkdir(path.dirname(directory),{recursive:true});
  const temp=await mkdtemp(path.join(path.dirname(directory),'.reserve-record-'));
  const payload=path.join(temp,name);
  try {
    const handle=await open(payload,'wx');
    try {await handle.writeFile(JSON.stringify(record,null,indent)+'\n');await handle.sync();}
    finally {await handle.close();}
    try {await rename(temp,directory);}
    catch(e) {
      if(!['EEXIST','ENOTEMPTY','EPERM','EACCES'].includes(e.code)) throw e;
      const prior=await readRecord(directory,name);
      if(!prior) throw e;
      if(JSON.stringify(prior)!==JSON.stringify(record)) throw new Error('实验输出目录中已有不同内容');
    }
  } finally {
    for(const [remove,p] of [[unlink,payload],[rmdir,temp]]) {
      try {await remove(p);} catch(e){if(e.code!=='ENOENT') throw e;}
    }
  }
}
