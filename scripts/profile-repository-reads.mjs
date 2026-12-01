#!/usr/bin/env node
/** Fixture by default. Existing-root mode reads an already activated database; never installs, migrates or syncs. */
import {performance} from 'node:perf_hooks';
import path from 'node:path';
import {traceEntry} from '../src/lib/application/entry-timing.mjs';
const args=process.argv.slice(2),options={samples:20,concurrency:20,history:12,readCache:true};
for(let i=0;i<args.length;i++){
 const arg=args[i];if(arg==='--without-cache')options.readCache=false;
 else if(arg==='--setup-dir'){if(!args[++i])throw Error('Missing setup directory');options.setupRoot=path.resolve(args[i]);}
 else if(['--samples','--concurrency','--history'].includes(arg)){const key=arg.slice(2),n=Number(args[++i]);if(!Number.isInteger(n)||n<(key==='history'?0:1)||n>200)throw Error('Invalid benchmark size');options[key]=n;}
 else throw Error('Unsupported profiler option');
}
const cleanup=[];let repo,app;
try{
 if(options.setupRoot){
  const {activation,assertNoPendingMigration,assertActivatedStorage}=await import('../src/lib/application/owner.mjs');
  await assertNoPendingMigration(options.setupRoot);const marker=await activation(options.setupRoot);if(!marker)throw Error('Existing activation required');await assertActivatedStorage(marker);
  const {HubApplication}=await import('../src/lib/application/database.mjs');
  app=await HubApplication.open({setupRoot:options.setupRoot,dataDir:marker.dataDir,resourcesFile:marker.resourcesFile,readCache:options.readCache});repo=app.repository;cleanup.push(()=>app.close());
 }else{
  const {fixture,base,batch,write,host}=await import('../tests/objects/foundation-fixture.mjs');
  const f=await fixture({after:fn=>cleanup.push(fn)},{readCache:options.readCache});repo=f.repo;await base(repo);
  for(let i=0;i<options.history;i++){const b=batch(repo);write(b,'Host',{...host,label:'Synthetic host revision '+(i+2)},{objectRevision:i+2,unitRevision:i+2,rdfChanged:true});await repo.commitBatch(b);}
 }
 const generation=repo.generation(),beforeHeap=process.memoryUsage().heapUsed;
 const compact=t=>({durationMs:t.durationMs,totals:t.totals});
 const first=await traceEntry(()=>repo.readSnapshot());
 const sequential=[];for(let i=0;i<options.samples;i++)sequential.push(await traceEntry(()=>repo.readSnapshot()));
 const concurrent=await Promise.all(Array.from({length:options.concurrency},()=>traceEntry(()=>repo.readSnapshot())));
 function phase(rows){const times=rows.map(r=>r.timings.durationMs).sort((a,b)=>a-b),totals={};for(const r of rows)for(const [stage,values]of Object.entries(r.timings.totals))for(const [key,value]of Object.entries(values)){totals[stage] ||= {};totals[stage][key]=(totals[stage][key]||0)+value;}return {samples:rows.length,p50Ms:times[Math.floor((times.length-1)*.5)],p95Ms:times[Math.ceil(times.length*.95)-1],totals};}
 const projections={};if(app)for(const [name,fn]of [['setupAndCatalog',()=>app.readSetupWithCatalog()],['resources',()=>app.readResources()],['status',()=>app.status()]])projections[name]=compact((await traceEntry(fn)).timings);
 const report={schema:'zenith.hub-read-profile.v1',mode:app?'existing-activation':'synthetic-fixture',cacheRequested:options.readCache,fixtureHistory:app?null:options.history,firstRead:compact(first.timings),sequential:phase(sequential),concurrent:phase(concurrent),projections,cache:repo.readCacheStatus?.()||null,heapDeltaBytes:Math.max(0,process.memoryUsage().heapUsed-beforeHeap),generationChanged:repo.generation()!==generation,sideEffects:{liveSemanticWrites:false,nativeOperations:false}};
 console.log(JSON.stringify(report,null,2));
}finally{for(const close of cleanup.reverse())await close();}
