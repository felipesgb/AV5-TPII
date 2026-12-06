import { mkdir, readdir, stat, rename, readFile, writeFile, unlink, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { metrics } from '../observability/telemetry.ts';
export class Storage {
  dir: string;
  constructor(dir = process.env.GOVERNANCE_DATA ?? '/data') { this.dir=dir; }
  async init() { await mkdir(this.dir,{recursive:true}); }
  async load<T>(name: string): Promise<T | undefined> {
    try{return JSON.parse(await readFile(join(this.dir,name),'utf8'));}catch(e:any){if(e.code==='ENOENT')return undefined;throw e;}
  }
  async save(name: string, value: unknown) {const p=join(this.dir,name);await writeFile(p+'.tmp',JSON.stringify(value,null,2));await rename(p+'.tmp',p);}
  async audit(value: unknown) {await appendFile(join(this.dir,'audit.jsonl'),JSON.stringify({timestamp:new Date().toISOString(),...value as object})+'\n');}
  async maintain(limit = 1048576) {
    await this.init();
    const files = await readdir(this.dir);
    for(const name of files.filter(n=>n==='audit.jsonl' || /^traces-.*\.json$/.test(n))) {
      const p=join(this.dir,name), size=(await stat(p)).size;
      metrics.storage.set({kind:name==='audit.jsonl'?'audit':'trace_archive'},size);
      if(size<limit)continue;
      const archive=`${p}.${Date.now()}.gz`;
      await writeFile(archive,gzipSync(await readFile(p),{level:9}));
      if(name==='audit.jsonl')await writeFile(p,'');else await unlink(p);
    }
    const archives=(await readdir(this.dir)).filter(n=>n.endsWith('.gz')).sort().reverse();
    for(const n of archives.slice(14))await unlink(join(this.dir,n));
  }
}
