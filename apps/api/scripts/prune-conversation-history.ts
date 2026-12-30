import 'reflect-metadata';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { AppDataSource } from '../src/database/data-source';
import { HistoryRetentionService } from '../src/features/webhooks/application/history-retention.service';

// DATABASE_URL must be supplied explicitly. Preview is the default.
// tsx scripts/prune-conversation-history.ts --before=2026-11-30T00:00:00Z --limit=100
// Add --apply --backup-dir=<private-local-directory> after reviewing preview.
async function main(): Promise<void> {
  const args=process.argv.slice(2);
  const value=(key:string)=>args.find(arg=>arg.startsWith(`${key}=`))?.slice(key.length+1);
  if (args.some(arg=>!arg.startsWith('--before=')&&!arg.startsWith('--limit=')&&!arg.startsWith('--backup-dir=')&&arg!=='--apply')) throw new Error('Unknown history retention argument');
  const before=value('--before');
  if (!before || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(before)) throw new Error('Supply --before with an explicit ISO timestamp and timezone');
  const cutoff=new Date(before);
  const limit=Number(value('--limit')||100);
  const apply=args.includes('--apply');
  const backupDir=value('--backup-dir');
  if (apply&&!backupDir) throw new Error('--apply requires --backup-dir');
  const db=await AppDataSource.initialize();
  try {
    const service=new HistoryRetentionService(db);
    if (!apply) {
      const candidates=await service.preview(cutoff,limit);
      console.log(JSON.stringify({mode:'preview',before:cutoff.toISOString(),conversations:candidates.length,conversationIds:candidates.map(c=>c.id)},null,2));
      return;
    }
    const directory=path.resolve(backupDir!,new Date().toISOString().replaceAll(':','-'));
    await fs.mkdir(directory,{recursive:true});
    const result=await service.prune(cutoff,limit,async (conversation,rows)=>{
      await fs.writeFile(path.join(directory,`${conversation.id}.json.gz`),gzipSync(JSON.stringify({version:1,before:cutoff.toISOString(),conversation,rows})),{flag:'wx',mode:0o600});
    });
    await fs.writeFile(path.join(directory,'result.json'),JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
    console.log(JSON.stringify({mode:'applied',before:cutoff.toISOString(),...result,backupDirectory:directory},null,2));
  } finally { await db.destroy(); }
}
void main().catch(error=>{console.error(error instanceof Error?error.message:'History retention failed');process.exitCode=1;});
