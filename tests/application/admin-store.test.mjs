import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import {HubApplication} from '../../src/lib/application/database.mjs';import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';import {adminOperationStore} from '../../src/lib/matrix/admin-store.mjs';
test('administration receipts persist in the application repository, reject secrets/retargeting, and preserve unrelated setup',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-admin-store-'))),options={dataDir:path.join(root,'objects'),setupRoot:root};let app=await HubApplication.open(options);t.after(async()=>{await app.close();await fs.rm(root,{recursive:true,force:true});});
 const setup={...emptySetup(),instances:[{instanceId:'existing',componentId:'devgraph',mode:'connect',enabled:false,config:{endpoint:'http://127.0.0.1:8080'}}]};await app.initialize({setup,resources:emptyResources()});let store=adminOperationStore(app);
 const op={id:randomUUID(),instanceId:'matrix-test',userId:'@member:example.org',mode:'administrator',operationType:'administrator_password_recovery',binding:'b'.repeat(64),matrixEndpoint:'http://127.0.0.1:8008',brokerEndpoint:'http://127.0.0.1:18080',preserveSessions:true,reason:'Explicit account owner recovery.',createdAt:Date.now(),state:'submitted'};
 await store.save(op);assert.equal((await store.list('matrix-test'))[0].state,'submitted');
 for(const key of ['password','temporary_password','token','secret'])await assert.rejects(store.save({...op,[key]:'must not persist'}),{code:'matrix_admin_invalid_operation'});
 await assert.rejects(store.save({...op,userId:'@other:example.org'}),{code:'matrix_admin_operation_changed'});
 await app.close();app=await HubApplication.open(options);store=adminOperationStore(app);await store.save({...op,state:'applied',updatedAt:Date.now()});assert.equal((await store.list('matrix-test'))[0].state,'applied');assert.deepEqual(await app.readSetup(),setup);
 assert.equal(JSON.stringify(await app.repository.exportDocument()).includes(op.reason),false);
});
