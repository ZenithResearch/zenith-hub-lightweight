/** Explicit pre-cutover rollback backup. Never called by discovery, GET or startup. */
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {readPrivate,privateDirectory} from '../setup/state.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {caseSourceEvidenceFiles} from '../cases/source-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
async function sync(file){const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);try{await handle.sync();}finally{await handle.close();}}
async function directory(file,{privateLeaf=true}={}){
 if(!path.isAbsolute(file)||file.split(path.sep).includes('..'))fail('intake_backup_unsafe_path');
 for(let current=file;;current=path.dirname(current)){
  const info=await fs.lstat(current);if(!info.isDirectory()||info.isSymbolicLink())fail('intake_backup_unsafe_path');
  if(current===file&&(info.uid!==process.getuid()||(info.mode&(privateLeaf?0o077:0o022))!==0))fail('intake_backup_unsafe_path');
  if(current===path.dirname(current))break;
 }
}
async function bytes(file,limit=Number.MAX_SAFE_INTEGER){
 const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const info=await handle.stat(),link=await fs.lstat(file);
  if(!info.isFile()||link.isSymbolicLink()||info.uid!==process.getuid()||info.nlink!==1||(info.mode&0o077)!==0||info.size>limit)fail('intake_backup_unsafe_file');
  return await handle.readFile();
 }finally{await handle.close();}
}
async function write(file,value){
 await privateDirectory(path.dirname(file));
 const handle=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await handle.writeFile(value);await handle.sync();}finally{await handle.close();}
 await sync(path.dirname(file));
}
async function sqlite(source,destination){
 await directory(path.dirname(source));
 for(const suffix of ['','-wal','-shm']){
  try{const info=await fs.lstat(source+suffix);if(!info.isFile()||info.isSymbolicLink()||info.uid!==process.getuid()||info.nlink!==1||(info.mode&0o077)!==0)fail('intake_backup_unsafe_database');}
  catch(error){if(suffix&&error.code==='ENOENT')continue;throw error;}
 }
 await write(destination,Buffer.alloc(0));
 const db=new DatabaseSync(source,{readOnly:true,allowExtension:false,timeout:2000});
 try{await backup(db,destination);}finally{db.close();}
 await fs.chmod(destination,0o600);await sync(destination);await sync(path.dirname(destination));
}
function inventory(rows){return sha(stableJSON(rows.map(value=>value.value||value).sort((a,b)=>a.id.localeCompare(b.id))));}
function select(db){
 const state=db.prepare('SELECT * FROM hub_store_state WHERE singleton=1').get();
 const documents=db.prepare('SELECT v.* FROM hub_application_documents h JOIN hub_application_document_versions v ON v.document_key=h.document_key AND v.revision=h.revision').all().map(row=>({key:row.document_key,revision:row.revision,value:JSON.parse(row.value_json)}));
 return {state,documents,files:db.prepare('SELECT * FROM hub_files ORDER BY storage_key').all()};
}
function retained(read){
 const documents=read.state.documents,receiver=documents.find(value=>value.key==='requests:receiver'),records=documents.filter(value=>value.key.startsWith('requests:record:'));
 return {receiver,records};
}
export async function backupLegacyIntake({app,root,legacy,read,reviewId}){
 if(app.root!==root)fail('intake_backup_root_mismatch');
 if(typeof reviewId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(reviewId))fail('intake_backup_invalid_review');
 const config=legacy?.config||legacy,source=retained(read);
 if(!config||config.enabled!==false||!source.receiver||stableJSON(config)!==stableJSON(source.receiver.value))fail('intake_backup_source_changed');
 const sourceConfigSha256=sha(stableJSON(config)),sourceInventorySha256=inventory(source.records),repositoryId=read.state.repositoryId;
 const parent=path.join(root,'request-intake','migrations'),destination=path.join(parent,reviewId),manifestFile=path.join(destination,'manifest.json');
 await directory(root);await directory(app.repository.dataDir);await directory(path.join(root,'request-intake'));await privateDirectory(parent);
 async function completed(){
  await directory(destination);
  let manifest;try{manifest=JSON.parse(await readPrivate(manifestFile,16*1024**2));}catch(error){if(error.code==='ENOENT')fail('intake_backup_incomplete');throw error;}
  if(manifest.schema!=='zenith.hub-request-intake-backup.v2'||manifest.reviewId!==reviewId||manifest.repositoryId!==repositoryId||manifest.sourceConfigSha256!==sourceConfigSha256||manifest.sourceInventorySha256!==sourceInventorySha256||manifest.definitionSetId!==app.repository.definitionSetId)fail('intake_backup_source_changed');
  for(const file of manifest.files||[]){
   if(typeof file.path!=='string'||path.isAbsolute(file.path)||file.path.split('/').some(part=>!part||part==='.'||part==='..'))fail('intake_backup_manifest_invalid');
   const target=path.join(destination,file.path);await directory(path.dirname(target));const value=await bytes(target);
   if(value.length!==file.byteLength||sha(value)!==file.sha256)fail('intake_backup_integrity');
  }
  if(!Array.isArray(manifest.files)||!manifest.files.some(file=>file.path==='application/objects.sqlite')||!manifest.files.some(file=>file.path==='service.sqlite')||!manifest.files.some(file=>file.path==='receiver.key')||!manifest.files.some(file=>file.path==='receiver-policy.json')||!manifest.files.some(file=>file.path==='installed.json')||!manifest.files.some(file=>file.path==='intake.json'))fail('intake_backup_manifest_invalid');
  const saved=new DatabaseSync(path.join(destination,'application','objects.sqlite'),{readOnly:true,allowExtension:false});
  try{
   const snapshot=select(saved),receiver=snapshot.documents.find(value=>value.key==='requests:receiver'),records=snapshot.documents.filter(value=>value.key.startsWith('requests:record:'));
   if(snapshot.state.repository_id!==repositoryId||!receiver||sha(stableJSON(receiver.value))!==sourceConfigSha256||inventory(records)!==sourceInventorySha256)fail('intake_backup_integrity');
   for(const file of snapshot.files){
    const entry=manifest.files.find(value=>value.path==='application/representations/'+file.storage_key);
    if(!entry||entry.sha256!==file.sha256||entry.byteLength!==file.byte_length)fail('intake_backup_manifest_invalid');
   }
   for(const receipt of await caseSourceEvidenceFiles(path.join(destination,'application'),snapshot.documents))if(!manifest.files.some(f=>f.path==='application/'+receipt.relative&&f.sha256===sha(receipt.raw)))fail('intake_backup_manifest_invalid');
  }finally{saved.close();}
  return {directory:destination,manifestFile,manifest};
 }
 try{await fs.lstat(destination);return await completed();}catch(error){if(error.code!=='ENOENT')throw error;}
 return app.serialize(async()=>{
  // Reserve the review directory exactly once. A failed partial backup is retained, never overwritten.
  try{await fs.mkdir(destination,{mode:0o700});}catch(error){if(error.code==='EEXIST')return completed();throw error;}
  await sync(parent);
  const current=await app.repository.applicationState(),now=retained(current);
  if(current.state.repositoryId!==repositoryId||!now.receiver||now.receiver.revision!==source.receiver.revision||sha(stableJSON(now.receiver.value))!==sourceConfigSha256||inventory(now.records)!==sourceInventorySha256)fail('intake_backup_source_changed');
  const files=[];
  async function register(relative,sourcePath){
   const value=await bytes(path.join(destination,relative));files.push({path:relative,byteLength:value.length,sha256:sha(value),...(sourcePath?{source:sourcePath}:{})});return value;
  }
  const applicationSource=path.join(app.repository.dataDir,'objects.sqlite'),applicationCopy=path.join(destination,'application','objects.sqlite');
  await sqlite(applicationSource,applicationCopy);
  const db=new DatabaseSync(applicationCopy,{readOnly:true,allowExtension:false});let snapshot;
  try{
   if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||db.prepare('PRAGMA foreign_key_check').all().length)fail('intake_backup_integrity');
   snapshot=select(db);const actual=snapshot.documents.find(value=>value.key==='requests:receiver'),records=snapshot.documents.filter(value=>value.key.startsWith('requests:record:'));
   if(snapshot.state.repository_id!==repositoryId||!actual||actual.revision!==source.receiver.revision||sha(stableJSON(actual.value))!==sourceConfigSha256||inventory(records)!==sourceInventorySha256)fail('intake_backup_source_changed');
   if(!db.prepare('SELECT id FROM hub_definition_sets WHERE id=?').get(app.repository.definitionSetId))fail('intake_backup_definition_mismatch');
  }finally{db.close();}
  await register('application/objects.sqlite',applicationSource);
  const representations=path.join(app.repository.dataDir,'representations');await directory(representations);
  for(const file of snapshot.files){
   if(!/^(objects|bindings|definitions)\/[a-f0-9]{64}\.(json|jsonld)$/.test(file.storage_key)||file.storage_key.split('/')[1].split('.')[0]!==file.sha256)fail('intake_backup_invalid_representation');
   const original=path.join(representations,file.storage_key);await directory(path.dirname(original));const value=await bytes(original,5*1024**2);
   if(value.length!==file.byte_length||sha(value)!==file.sha256)fail('intake_backup_representation_changed');
   const relative='application/representations/'+file.storage_key;await write(path.join(destination,relative),value);await register(relative,original);
  }
  for(const receipt of await caseSourceEvidenceFiles(app.repository.dataDir,snapshot.documents)){const relative='application/'+receipt.relative;await write(path.join(destination,relative),receipt.raw);await register(relative,receipt.path);}
  const intakeRoot=path.join(root,'request-intake'),softwareRoot=config.software?.root;
  if(typeof softwareRoot!=='string'||!path.isAbsolute(softwareRoot))fail('intake_backup_software_missing');
  await directory(softwareRoot,{privateLeaf:false});
  const originals=[];
  for(const [relative,original]of [['receiver.key',path.join(intakeRoot,'receiver.key')],['receiver-policy.json',path.join(intakeRoot,'receiver-policy.json')],['installed.json',path.join(softwareRoot,'installed.json')]]){
   const text=await readPrivate(original,10*1024**2);
   if(!Buffer.from(text).equals(await bytes(original,10*1024**2)))fail('intake_backup_invalid_utf8');
   if(relative==='receiver.key'&&!/^[a-f0-9]{64}$/.test(text))fail('intake_backup_invalid_key');
   if(relative==='receiver-policy.json'){
    const policy=JSON.parse(text);if(policy.schema!=='zenith.hub-local-receiver-policy.v1'||policy.receiverId!==config.id||policy.binding!==config.binding||policy.allowCreate!==false||policy.allowRead!==true)fail('intake_backup_policy_changed');
   }
   await write(path.join(destination,relative),text);await register(relative,original);originals.push({original,sha256:sha(text)});
  }
  await sqlite(path.join(intakeRoot,'service.sqlite'),path.join(destination,'service.sqlite'));await register('service.sqlite',path.join(intakeRoot,'service.sqlite'));
  const intake={schema:'zenith.hub-request-intake-rollback.v2',repositoryId,generation:snapshot.state.generation,definitionSetId:app.repository.definitionSetId,receiverDocumentRevision:source.receiver.revision,config,records:snapshot.documents.filter(value=>value.key.startsWith('requests:record:')).map(value=>value.value)};
  await write(path.join(destination,'intake.json'),stableJSON(intake)+'\n');await register('intake.json');
  // Recheck private bindings after both independent SQLite snapshots; no stale credential grant is backed up.
  for(const original of originals)if(sha(await readPrivate(original.original,10*1024**2))!==original.sha256)fail('intake_backup_source_changed');
  const finalRead=await app.repository.applicationState(),final=retained(finalRead);
  if(!final.receiver||final.receiver.revision!==source.receiver.revision||sha(stableJSON(final.receiver.value))!==sourceConfigSha256||inventory(final.records)!==sourceInventorySha256)fail('intake_backup_source_changed');
  const manifest={schema:'zenith.hub-request-intake-backup.v2',reviewId,repositoryId,generation:snapshot.state.generation,definitionSetId:app.repository.definitionSetId,sourceConfigSha256,sourceInventorySha256,sourceReceiverId:config.id,sourceDocumentRevision:source.receiver.revision,accountKey:config.accountKey,instanceId:config.instanceId,userId:config.userId,deviceId:config.deviceId,roomId:config.roomId,cursor:config.cursor,keyId:files.find(file=>file.path==='receiver.key').sha256,serviceStoreId:'urn:zenith:hub:service-store:'+sha(path.join(intakeRoot,'service.sqlite')),recordIds:intake.records.map(value=>value.id).sort(),createdAt:new Date().toISOString(),consistency:'Independent consistent SQLite snapshots of the paused receiver; immutable representations and private bindings verified before cutover.',files:files.sort((a,b)=>a.path.localeCompare(b.path))};
  const directories=new Set([destination]);for(const file of files){for(let folder=path.dirname(path.join(destination,file.path));folder.startsWith(destination);folder=path.dirname(folder)){directories.add(folder);if(folder===destination)break;}}
  for(const folder of [...directories].sort((a,b)=>b.split(path.sep).length-a.split(path.sep).length))await sync(folder);
  await write(manifestFile,stableJSON(manifest)+'\n');await sync(destination);return {directory:destination,manifestFile,manifest};
 });
}
