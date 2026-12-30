import 'reflect-metadata';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { AppDataSource } from '../src/database/data-source';
import { HistoryRetentionJob } from '../src/features/webhooks/application/history-retention-job';

async function main():Promise<void> {
  const directory=path.resolve(process.env.HISTORY_RETENTION_BACKUP_DIR||'/var/lib/dealeradmin/history-retention');
  // Backup preparation is lazy: checks before Friday noon only read the schedule.
  let runDirectory:string|undefined;
  const db=await AppDataSource.initialize();
  try {
    const result=await new HistoryRetentionJob(db).run(async(name,rows)=>{
      if(!rows.length)return;
      if(!runDirectory) {
        await fs.mkdir(directory,{recursive:true,mode:0o700});
        const space=await fs.statfs(directory);
        if(space.bavail*space.bsize<512*1024*1024)throw new Error('RETENTION_BACKUP_DISK_LOW');
        runDirectory=path.join(directory,`${new Date().toISOString().replaceAll(':','-')}-${randomUUID()}`);
        await fs.mkdir(runDirectory,{mode:0o700});
      }
      const handle=await fs.open(path.join(runDirectory,`${name}.json.gz`),'wx',0o600);
      try {await handle.writeFile(gzipSync(JSON.stringify({version:1,createdAt:new Date().toISOString(),rows})));await handle.sync();}
      finally {await handle.close();}
    });
    if(runDirectory)await fs.writeFile(path.join(runDirectory,'result.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
    console.log(JSON.stringify({...result,...(runDirectory?{backupDirectory:runDirectory}:{})}));
    if('completed' in result&&!result.completed) process.exitCode=1;
  } finally {await db.destroy();}
}
void main().catch(error=>{console.error(JSON.stringify({errorCode:error.code||'RETENTION_RUN_FAILED'}));process.exitCode=1;});
