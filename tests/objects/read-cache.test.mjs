import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {DatabaseSync} from 'node:sqlite';
import {fixture,base,batch,write,host,L} from './foundation-fixture.mjs';
import {traceEntry} from '../../src/lib/application/entry-timing.mjs';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const change=(repo,label)=>{const b=batch(repo);write(b,'Host',{...host,label},{objectRevision:2,unitRevision:2,rdfChanged:true});return b;};
const fullCount=r=>r.timings.totals['repository.validation']?.count||0;

test('one validated snapshot serves twenty sequential and twenty concurrent reads without rehashing or graph validation',async t=>{
 const {repo}=await fixture(t);await base(repo);const generation=repo.generation();
 const cold=await traceEntry(()=>Promise.all(Array.from({length:20},()=>repo.applicationState())));assert.equal(fullCount(cold),1);assert.equal(repo.readCacheStatus().coalesced>=19,true);
 const warm=await traceEntry(async()=>{for(let i=0;i<20;i++)await repo.readSnapshot();await Promise.all(Array.from({length:20},()=>repo.readSnapshot()));});
 assert.equal(fullCount(warm),0);for(const stage of ['repository.fileHash','repository.rdfInterpret','repository.graphValidation','repository.sqliteCapture'])assert.equal(warm.timings.totals[stage],undefined,stage);
 assert.equal(repo.generation(),generation);assert.equal(repo.readCacheStatus().entries,1);assert.ok(repo.readCacheStatus().bytes<=repo.readCacheStatus().maxBytes);
 const mutable=cold.value[0];mutable.state.objects[0].types.length=0;mutable.snapshot.hosts.push({id:'invented'});mutable.validation.entries.clear();mutable.validation.selected.set('bad','bad');
 const next=await repo.applicationState();assert.ok(next.validation.entries.size);assert.ok(!next.validation.selected.has('bad'));assert.equal(next.snapshot.hosts.length,0);assert.ok(next.state.objects.every(o=>o.types.length));
 const doc=await repo.get(host.id);doc.projections[0].value.label='poison';assert.equal((await repo.get(host.id)).projections[0].value.label,host.label);
});
test('successful writes and lost acknowledgements invalidate cached committed state',async t=>{
 let armed=false;const {repo}=await fixture(t,{fault:p=>{if(armed&&p==='acknowledgement'){armed=false;throw Error('lost acknowledgement');}}});await base(repo);await repo.readSnapshot();
 const b=change(repo,'New committed host');armed=true;await assert.rejects(repo.commitBatch(b),/lost acknowledgement/);
 assert.equal((await repo.get(host.id)).projections[0].value.label,'New committed host');assert.equal((await repo.commitBatch(b)).replayed,true);assert.equal((await repo.getVersion(host.id,1)).projections[0].value.label,host.label);
});
test('rollback and failed staged publication do not promote proposed data',async t=>{
 let point='';const {repo}=await fixture(t,{fault:p=>{if(p===point){point='';throw Error('synthetic failure');}}});await base(repo);await repo.readSnapshot();const generation=repo.generation();
 for(const stage of ['file-rename','database-write']){point=stage;await assert.rejects(repo.commitBatch(change(repo,'Uncommitted host')),/synthetic failure/);assert.equal(repo.generation(),generation);assert.equal((await repo.get(host.id)).projections[0].value.label,host.label);}
});
test('a superseded validation cannot overwrite the newer committed snapshot',async t=>{
 const entered=deferred(),release=deferred();let armed=false;
 const {repo}=await fixture(t,{fault:p=>{if(armed&&p==='read-validated'){armed=false;entered.resolve();return release.promise;}}});await base(repo);
 armed=true;const older=repo.applicationState();await entered.promise;await repo.commitBatch(change(repo,'Winner'));const newer=await repo.applicationState();release.resolve();
 const earlierCaller=await older;assert.equal(newer.state.generation,2);assert.equal(earlierCaller.state.generation,2);assert.equal((await repo.get(host.id)).projections[0].value.label,'Winner');
});
test('external SQLite commits are detected; same-generation SQL edits cannot hide behind a cached generation',async t=>{
 const {repo,open,root}=await fixture(t);await base(repo);await repo.readSnapshot();const external=await open();await external.commitBatch(change(external,'External writer'));
 assert.equal((await repo.get(host.id)).projections[0].value.label,'External writer');
 const db=new DatabaseSync(path.join(root,'objects.sqlite'));db.exec("UPDATE hub_store_state SET repository_id=repository_id||'/tampered'");db.close();
 await assert.rejects(repo.applicationState(),{code:'repository_identity_changed'});
});
for(const kind of ['bytes','atomic replacement','permissions','missing','symlink'])test('verified cache rejects representation '+kind,async t=>{
 const {repo,root}=await fixture(t);await base(repo);const ref=(await repo.get(host.id)).jsonldFile,file=path.join(root,'representations',ref.storageKey);await repo.readSnapshot();
 if(kind==='bytes'){const stat=await fs.stat(file),bytes=await fs.readFile(file);bytes[bytes.length-1]^=1;await fs.writeFile(file,bytes);await fs.utimes(file,stat.atime,stat.mtime);}
 if(kind==='atomic replacement'){const replacement=file+'.replacement';const bytes=await fs.readFile(file);bytes[bytes.length-1]^=1;await fs.writeFile(replacement,bytes,{mode:0o600});await fs.rename(replacement,file);}
 if(kind==='permissions')await fs.chmod(file,0o644);
 if(kind==='missing')await fs.unlink(file);
 if(kind==='symlink'){await fs.rename(file,file+'.original');await fs.symlink(file+'.original',file);}
 await assert.rejects(repo.readSnapshot());await assert.rejects(repo.get(host.id));
});
test('raw database edits and database replacements fail closed until a fresh owner is opened',async t=>{
 const {repo,root}=await fixture(t);await base(repo);await repo.readSnapshot();const file=path.join(root,'objects.sqlite'),before=await fs.stat(file),bytes=await fs.readFile(file);await fs.writeFile(file,bytes);await fs.utimes(file,before.atime,before.mtime);
 await assert.rejects(repo.readSnapshot(),{code:'repository_storage_changed'});await assert.rejects(repo.readSnapshot(),{code:'repository_storage_changed'});await assert.rejects(repo.commitBatch(change(repo,'Cannot write uncertain storage')),{code:'repository_storage_changed'});
});
test('trusted definition representations are witnessed even for an empty repository',async t=>{
 const {repo,root}=await fixture(t);await repo.readSnapshot();const files=await fs.readdir(path.join(root,'representations/definitions')),file=path.join(root,'representations/definitions',files[0]);await fs.appendFile(file,' ');
 await assert.rejects(repo.readSnapshot());
});
test('disabled or oversized caches retain complete validation without retaining snapshots',async t=>{
 for(const options of [{readCache:false},{readCacheMaxBytes:1}]){const {repo}=await fixture(t,options);await base(repo);const r=await traceEntry(async()=>{await repo.readSnapshot();await repo.readSnapshot();});assert.equal(fullCount(r),2);assert.equal(repo.readCacheStatus().entries,0);assert.equal(repo.readCacheStatus().bytes,0);assert.equal((await repo.get(host.id)).projections[0].value.label,host.label);}
});
test('repository owners never share cached values and close discards retained state',async t=>{
 const a=await fixture(t),b=await fixture(t);await base(a.repo);await base(b.repo);await a.repo.commitBatch(change(a.repo,'Only A'));assert.equal((await b.repo.get(host.id)).projections[0].value.label,host.label);assert.equal((await a.repo.get(host.id)).projections[0].value.label,'Only A');await a.repo.close();assert.equal(a.repo.readCacheStatus().entries,0);await assert.rejects(a.repo.readSnapshot(),{code:'repository_closed'});
});
test('closing with a validation in flight cannot repopulate the cache',async t=>{
 const entered=deferred(),release=deferred();let armed=false;const {repo}=await fixture(t,{fault:p=>{if(armed&&p==='read-validated'){armed=false;entered.resolve();return release.promise;}}});await base(repo);armed=true;const reading=repo.readSnapshot();const rejected=assert.rejects(reading,{code:'repository_closed'});await entered.promise;const closing=repo.close();assert.equal(repo.close(),closing);release.resolve();await rejected;await closing;assert.equal(repo.readCacheStatus().entries,0);
});
test('compact application reads preserve the verified snapshot while full history remains available',async t=>{
 const {repo}=await fixture(t);await base(repo);await repo.commitBatch(change(repo,'Revision two'));
 const complete=await repo.applicationState(),application=await repo.applicationState({scope:'application'});
 assert.ok(complete.state.commits.length);assert.equal(application.scope,'application');assert.equal(Object.hasOwn(application.state,'commits'),false);assert.deepEqual(application.snapshot,complete.snapshot);assert.deepEqual(application.validation,complete.validation);
 application.validation.entries.clear();assert.ok((await repo.applicationState({scope:'application'})).validation.entries.size);
 const traced=await traceEntry(async()=>{await repo.get(host.id);await repo.getVersion(host.id,1);await repo.readApplicationDocument('not-present');await repo.applicationDocuments();});
 assert.equal(fullCount(traced),0);assert.equal(traced.timings.totals['repository.fileHash'],undefined);
 await assert.rejects(repo.applicationState({scope:'untrusted'}),{code:'invalid_read_scope'});
});
test('decoded size bound bypasses caching without truncating the validated historical state',async t=>{
 const {repo}=await fixture(t,{readCacheMaxDecodedBytes:1});await base(repo);const value=await repo.applicationState();assert.ok(value.state.commits.length);assert.ok(value.validation.entries.size);assert.equal(repo.readCacheStatus().entries,0);
});
test('atomic database replacement cannot reuse an open owner snapshot',async t=>{
 const {repo,root}=await fixture(t);await base(repo);await repo.readSnapshot();const file=path.join(root,'objects.sqlite');await fs.copyFile(file,file+'.replacement');await fs.rename(file+'.replacement',file);await assert.rejects(repo.readSnapshot(),{code:'repository_storage_changed'});
});
test('failed refreshes do not poison a subsequently repaired representation',async t=>{
 const {repo,root}=await fixture(t);await base(repo);const file=path.join(root,'representations',(await repo.get(host.id)).jsonldFile.storageKey),bytes=await fs.readFile(file);
 await fs.appendFile(file,'changed');await assert.rejects(repo.readSnapshot());await fs.writeFile(file,bytes,{mode:0o600});assert.equal((await repo.get(host.id)).projections[0].value.label,host.label);
});
test('a write checks current storage even when no read follows an out-of-band raw edit',async t=>{
 const {repo,root}=await fixture(t);await base(repo);await repo.readSnapshot();const file=path.join(root,'objects.sqlite');await fs.writeFile(file,await fs.readFile(file));await assert.rejects(repo.commitBatch(change(repo,'Must reject')),{code:'repository_storage_changed'});
});
test('same-generation external SQL changes during publication block a proposed write',async t=>{
 let armed=false,root;
 const f=await fixture(t,{fault:p=>{if(armed&&p==='before-database'){armed=false;const db=new DatabaseSync(path.join(root,'objects.sqlite'));db.exec('PRAGMA user_version=5');db.close();}}});root=f.root;await base(f.repo);await f.repo.readSnapshot();armed=true;
 await assert.rejects(f.repo.commitBatch(change(f.repo,'Not admitted')),{code:'stale_generation'});assert.equal(f.repo.generation(),1);
});
test('navigation projection is complete for setup decoding and exact versions without cloning the history ledger',async t=>{
 const f=await fixture(t);await base(f.repo);const full=await f.repo.applicationState(),nav=await f.repo.readNavigationState();assert.equal(nav.scope,'navigation');assert.deepEqual(nav.state.selectedObjects,full.state.selectedObjects);assert.deepEqual([...nav.objectVersions].sort(),[...full.validation.entries.keys()].sort());assert.ok(!Object.hasOwn(nav.state,'commits'));assert.ok(!Object.hasOwn(nav.snapshot,'objectRecords'));nav.state.selectedObjects.length=0;assert.ok((await f.repo.readNavigationState()).state.selectedObjects.length>0);
});
