import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {RequestsStore} from '../../src/lib/requests/store.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {ApplicationCompiler} from '../../src/lib/application/compiler.mjs';
import {backupLegacyIntake} from '../../src/lib/requests/migration-backup.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-intake-backup-'))),dataDir=path.join(root,'objects'),intake=path.join(root,'request-intake'),software=path.join(root,'software');
 await fs.mkdir(intake,{mode:0o700});await fs.mkdir(software,{mode:0o755});
 const app=await HubApplication.open({dataDir,setupRoot:root});await app.initialize({setup:emptySetup(),resources:emptyResources()});const requests=new RequestsStore(app);let service;
 t.after(async()=>{try{service?.close();}catch{}await app.close();await fs.rm(root,{recursive:true,force:true});});
 const config={id:'a'.repeat(20),instanceId:'matrix-existing',roomId:'!requests:example.test',roomName:'Requests',binding:'preserved-binding',accountKey:'preserved-account',userId:'@company:example.test',deviceId:'PRESERVED',includeOwnMessages:false,software:{root:software,python:'/fixture/python'},cursor:'preserved-cursor',enabled:false,enabledAt:'2026-11-29T00:00:00Z'};
 await requests.saveConfig(config);
 const pending=matrixIntent(config,{event_id:'$retained-pending',sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body:'Retained request'}});
 await requests.pending(pending);
 await fs.writeFile(path.join(intake,'receiver.key'),'1'.repeat(64),{mode:0o600});
 await fs.writeFile(path.join(intake,'receiver-policy.json'),JSON.stringify({schema:'zenith.hub-local-receiver-policy.v1',receiverId:config.id,binding:config.binding,allowCreate:false,allowRead:true}),{mode:0o600});
 await fs.writeFile(path.join(software,'installed.json'),JSON.stringify({schema:'fixture.installation',root:software}),{mode:0o600});
 const store=path.join(intake,'service.sqlite');await fs.writeFile(store,'',{mode:0o600});
 service=new DatabaseSync(store);service.exec('PRAGMA journal_mode=WAL; CREATE TABLE retained(id TEXT);');service.prepare('INSERT INTO retained VALUES(?)').run('preserved-service-record');
 return {root,dataDir,intake,software,app,requests,config,service,options:async(reviewId='review-fixture')=>({app,root,legacy:await requests.read(),read:await app.repository.applicationState(),reviewId})};
}
test('explicit backup retains SQLite snapshots, every historical representation and private binding without mutating originals',async t=>{
 const f=await fixture(t),hostRef=(await f.app.status()).hostRef;
 // Retain unrelated historical representations without activating v2 inboxes
 // before the reviewed legacy cutover; that coexistence is intentionally rejected.
 for(const label of ['Original','Current']){
  const read=await f.app.repository.applicationState(),compiler=new ApplicationCompiler(f.app.repository,read);
  await compiler.typed('Host',{id:hostRef,label,kind:'physical'});
  await f.app.repository.commitBatch(await compiler.finish());
 }
 const before=await f.app.repository.applicationState(),keyBefore=await fs.readFile(path.join(f.intake,'receiver.key')),policyBefore=await fs.readFile(path.join(f.intake,'receiver-policy.json'));
 const options=await f.options(),saved=await backupLegacyIntake(options);
 assert.equal(saved.manifest.schema,'zenith.hub-request-intake-backup.v2');assert.equal(saved.manifest.cursor,'preserved-cursor');assert.equal(saved.manifest.deviceId,'PRESERVED');
 assert.equal(saved.manifest.recordIds.length,1);assert.equal(saved.manifest.keyId,sha(keyBefore));
 const db=new DatabaseSync(path.join(saved.directory,'application','objects.sqlite'),{readOnly:true});
 try{
  assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
  const rows=db.prepare('SELECT * FROM hub_files').all();
  assert.equal(saved.manifest.files.filter(file=>file.path.startsWith('application/representations/')).length,rows.length);
  for(const row of rows){const copied=await fs.readFile(path.join(saved.directory,'application','representations',row.storage_key));assert.equal(copied.length,row.byte_length);assert.equal(sha(copied),row.sha256);}
  assert.ok(db.prepare('SELECT COUNT(*) AS count FROM hub_object_versions').get().count>before.state.selectedObjects.length);
 }finally{db.close();}
 const service=new DatabaseSync(path.join(saved.directory,'service.sqlite'),{readOnly:true});try{assert.equal(service.prepare('SELECT id FROM retained').get().id,'preserved-service-record');}finally{service.close();}
 assert.deepEqual(await fs.readFile(path.join(f.intake,'receiver.key')),keyBefore);assert.deepEqual(await fs.readFile(path.join(f.intake,'receiver-policy.json')),policyBefore);
 assert.deepEqual((await f.requests.read()).config,f.config);assert.equal((await f.app.repository.applicationState()).state.generation,before.state.generation);
 const replay=await backupLegacyIntake(await f.options());assert.deepEqual(replay.manifest,saved.manifest);
 for(const item of saved.manifest.files){const info=await fs.stat(path.join(saved.directory,item.path));assert.equal(info.mode&0o077,0);}
});
test('changed receiver or inventory cannot be hidden by an old reviewed snapshot',async t=>{
 const f=await fixture(t),options=await f.options();await f.requests.saveConfig({...f.config,cursor:'changed'});
 await assert.rejects(backupLegacyIntake(options),{code:'intake_backup_source_changed'});
 await assert.rejects(fs.stat(path.join(f.intake,'migrations','review-fixture','manifest.json')),{code:'ENOENT'});
 assert.equal((await f.requests.read()).config.cursor,'changed');
 await assert.rejects(backupLegacyIntake(await f.options()),{code:'intake_backup_incomplete'});
});
test('missing Service store or unsafe private files leave an incomplete backup and original app data intact',async t=>{
 const f=await fixture(t);f.service.close();await fs.rm(path.join(f.intake,'service.sqlite'));
 // Close is idempotent in this fixture cleanup.
 f.service.close=()=>{};
 await assert.rejects(backupLegacyIntake(await f.options('missing-store')),{code:'ENOENT'});
 await assert.rejects(fs.stat(path.join(f.intake,'migrations','missing-store','manifest.json')),{code:'ENOENT'});
 assert.equal((await f.requests.read()).records.length,1);
 await fs.chmod(path.join(f.intake,'receiver.key'),0o644);
 await assert.rejects(backupLegacyIntake(await f.options('unsafe-key')),{code:'unsafe_setup_file'});
 await assert.rejects(backupLegacyIntake({...await f.options(),reviewId:'../escape'}),{code:'intake_backup_invalid_review'});
});
test('completed backups are verified and never overwritten when artifacts or their inventory are altered',async t=>{
 const f=await fixture(t),saved=await backupLegacyIntake(await f.options());
 await fs.writeFile(path.join(saved.directory,'receiver.key'),'2'.repeat(64));
 await assert.rejects(backupLegacyIntake(await f.options()),{code:'intake_backup_integrity'});
 assert.equal(await fs.readFile(path.join(saved.directory,'receiver.key'),'utf8'),'2'.repeat(64));
 assert.equal(await fs.readFile(path.join(f.intake,'receiver.key'),'utf8'),'1'.repeat(64));
});

test('completed manifest cannot omit a historical representation referenced by its SQLite snapshot',async t=>{
 const f=await fixture(t),saved=await backupLegacyIntake(await f.options()),manifest=structuredClone(saved.manifest);
 const file=manifest.files.find(value=>value.path.startsWith('application/representations/'));assert.ok(file);
 manifest.files=manifest.files.filter(value=>value.path!==file.path);await fs.writeFile(saved.manifestFile,JSON.stringify(manifest));
 await assert.rejects(backupLegacyIntake(await f.options()),{code:'intake_backup_manifest_invalid'});
 assert.ok(await fs.stat(path.join(saved.directory,file.path)));
});
