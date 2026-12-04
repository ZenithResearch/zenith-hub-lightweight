import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {ApplicationCompiler} from '../../src/lib/application/compiler.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {CaseSourceRepository} from '../../src/lib/cases/source-repository.mjs';
import {caseSourceKey,publicCaseSource,validateCaseSource} from '../../src/lib/cases/sources.mjs';
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-case-sources-'))),options={dataDir:path.join(root,'objects'),setupRoot:root};
 let app=await HubApplication.open(options);await app.initialize({setup:emptySetup(),resources:emptyResources()});
 t.after(async()=>{await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {get app(){return app;},repo:()=>new CaseSourceRepository(app),async reopen(){await app.close();app=await HubApplication.open(options);return new CaseSourceRepository(app);}};
}
const source=workspaceId=>({schema:'zenith.hub-case-source.v1',sourceKey:'intake',workspaceId,kind:'local_intake',label:'Requests intake',store:{storeId:'urn:example:store:one',datasetEpoch:'dataset-one'},activationId:'activation-one',adapter:'service-local-v2',bindingRef:'case-reader.local-intake',readerRef:null,registeredAt:'2026-12-02T10:00:00.000Z',retired:false});
async function raw(app,value){const read=await app.repository.applicationState(),c=new ApplicationCompiler(app.repository,read);c.document(caseSourceKey(value.workspaceId,value.sourceKey),'application',value);return app.repository.commitBatch(await c.finish());}
test('explicit source registration is idempotent, survives reopen and does not grant access or modify setup',async t=>{
 const f=await fixture(t),r=f.repo(),before=await f.app.readSetup(),first=await r.read(),value=source(first.workspaceId);
 assert.equal(first.sources.length,0);await r.register(value);const generation=(await r.read()).generation;
 assert.deepEqual(await r.register(value),value);assert.equal((await r.read()).generation,generation);
 assert.equal(publicCaseSource(value).state,'needs-access');
 const reopened=await f.reopen();assert.equal((await reopened.read()).sources.length,1);assert.deepEqual(await f.app.readSetup(),before);
 assert.equal((await f.app.repository.applicationState()).state.documents.some(d=>d.key.startsWith('credential:')),false);
});
test('source identity cannot be changed by an alternate compiler path or registered twice',async t=>{
 const f=await fixture(t),r=f.repo(),value=source((await r.read()).workspaceId);await r.register(value);
 for(const change of [{store:{...value.store,datasetEpoch:'restored'}},{activationId:'replacement'},{bindingRef:'replacement'},{adapter:'service-http-v2'}])await assert.rejects(raw(f.app,{...value,...change}),{code:'case_source_identity_changed'});
 await assert.rejects(r.register({...value,sourceKey:'another',bindingRef:'another-endpoint'}),{code:'case_source_duplicate_store'});
 assert.deepEqual((await r.read()).sources[0].value,value);
});
test('equal Case IDs in different sources can remain scoped to distinct immutable store bindings',async t=>{
 const f=await fixture(t),r=f.repo(),value=source((await r.read()).workspaceId);await r.register(value);
 const other={...value,sourceKey:'other',kind:'configured_service',store:{storeId:'urn:example:store:two',datasetEpoch:'dataset-two'},activationId:'activation-two',bindingRef:'case-reader.other'};
 await r.register(other);const read=await r.read();assert.equal(read.sources.length,2);
 assert.notEqual(caseSourceKey(value.workspaceId,value.sourceKey),caseSourceKey(value.workspaceId,other.sourceKey));
 await assert.rejects(r.register({...value,sourceKey:'foreign',workspaceId:'urn:example:another-hub'}),{code:'case_source_workspace_mismatch'});
});
test('configuration uses revision CAS; retirement hides a source without deleting it or its original binding',async t=>{
 const f=await fixture(t),r=f.repo(),value=source((await r.read()).workspaceId);await r.register(value);
 await r.configure('intake',{expectedRevision:1,label:'Company requests',readerRef:'approved-reader-one'});
 await assert.rejects(r.configure('intake',{expectedRevision:1,readerRef:'racing-reader'}),{code:'case_source_changed'});
 const next=await r.configure('intake',{expectedRevision:2,retired:true});assert.equal(publicCaseSource(next).state,'retired');
 assert.deepEqual(next.store,value.store);assert.equal((await r.read()).sources.length,1);
});
test('public source projection excludes private bindings, activation and reader handles',()=>{
 const value={...source('workspace'),readerRef:'secret-reader-handle'};
 assert.deepEqual(Object.keys(publicCaseSource(value)).sort(),['sourceKey','label','kind','store','state'].sort());
 for(const extra of [{endpoint:'file:///private/source'},{credential:'secret'}])assert.throws(()=>validateCaseSource({...value,...extra}),{code:'invalid_case_source'});
 for(const change of [{bindingRef:'/private/source'},{readerRef:'../private/key'},{label:'bad\u0000label'}])assert.throws(()=>validateCaseSource({...value,...change}),{code:'invalid_case_source'});
});
