import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {createProcessSoftwareReader} from '../../src/lib/hub/process-software-cache.mjs';
test('display Process reads reuse native inspection, while file changes force inspection',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'process-display-cache-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.mkdir(path.join(root,'venv/lib/python/site-packages'),{recursive:true});await fs.mkdir(path.join(root,'venv/bin'));await fs.writeFile(path.join(root,'python'),'fixture');await fs.symlink(path.join(root,'python'),path.join(root,'venv/bin/python'));
 for(const name of ['installed.json','installed-files.json','control.py','venv/pyvenv.cfg'])await fs.writeFile(path.join(root,name),'{}');await fs.writeFile(path.join(root,'bundle.json'),JSON.stringify({files:{}}));
 const file=path.join(root,'venv/lib/python/site-packages/main.py');await fs.writeFile(file,'fixture');let calls=0;
 const read=createProcessSoftwareReader({ZENITH_PROCESS_EXISTING_ROOTS:JSON.stringify([root])},{discover:async()=>{calls++;return {candidates:[{id:'copy',root,components:{frank:{version:'fixture'}}}],errors:[]};}}),catalog=[{id:'frank',label:'Frank',description:'executor'}];
 await read(catalog);await Promise.all([read(catalog),read(catalog)]);assert.equal(calls,1);await fs.appendFile(file,'changed');await read(catalog);assert.equal(calls,2);await fs.writeFile(path.join(root,'venv/lib/python/site-packages/added.py'),'new');await read(catalog);assert.equal(calls,3);
});
test('an absent Process installation is not re-inspected until its path changes',async t=>{const home=await fs.mkdtemp(path.join(os.tmpdir(),'process-display-empty-'));t.after(()=>fs.rm(home,{recursive:true,force:true}));const root=path.join(home,'missing');let calls=0;const read=createProcessSoftwareReader({ZENITH_PROCESS_EXISTING_ROOTS:JSON.stringify([root])},{discover:async()=>{calls++;return {candidates:[],errors:[]};}});assert.deepEqual(await read([]),[]);await read([]);assert.equal(calls,1);});

test('a fresh home with multiple absent ancestors is cached and rechecked when its hierarchy appears',async t=>{
 const home=await fs.mkdtemp(path.join(os.tmpdir(),'process-display-fresh-'));t.after(()=>fs.rm(home,{recursive:true,force:true}));
 const root=path.join(home,'Library/Application Support/Zenith/Process');let calls=0;
 const read=createProcessSoftwareReader({HOME:home},{discover:async()=>{calls++;return {candidates:[],errors:[]};}});
 assert.deepEqual(await read([]),[]);assert.deepEqual(await read([]),[]);assert.equal(calls,1);
 await fs.mkdir(path.dirname(root),{recursive:true});
 assert.deepEqual(await read([]),[]);assert.equal(calls,2);await read([]);assert.equal(calls,2);
 // A new incomplete copy is unknown, never silently reused as cached absence.
 await fs.mkdir(root);
 await assert.rejects(read([]),{code:'ENOENT'});
 assert.equal(calls,2);
});
