import test from 'node:test';
import assert from 'node:assert/strict';
import {guardProcessInstall} from '../../src/lib/hub/process-example.mjs';

test('known Process software blocks duplicate installs but preserves external connection mode',async()=>{
 const inspect=async()=>({candidates:[{components:{frank:{version:'0.1.0'},'service-management':{version:'0.1.0'},'process-runtime':{version:'0.1.0'}}}],errors:[]});
 for(const component of ['frank','service-management','process-runtime']){
  await assert.rejects(guardProcessInstall({},component,'install',inspect),{code:'existing_process_reuse_required',status:409});
  await guardProcessInstall({},component,'connect',()=>{throw Error('connect must remain untouched');});
 }
 await guardProcessInstall({},'devgraph','install',()=>{throw Error('Devgraph must remain outside this path');});
});
test('unknown inspection blocks duplicates, while verified absence retains installation on new machines',async()=>{
 await assert.rejects(guardProcessInstall({},'frank','install',async()=>({candidates:[],errors:[{error:'unreadable'}]})),{code:'existing_process_inspection_unknown'});
 await guardProcessInstall({},'frank','install',async()=>({candidates:[],errors:[]}));
});
