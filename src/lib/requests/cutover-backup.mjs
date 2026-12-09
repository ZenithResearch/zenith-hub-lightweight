/** Explicit reviewed-cutover snapshots; never used by a route or navigation. */
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {stableJSON} from '../objects/bundle.mjs';
import {caseSourceEvidenceFiles} from '../cases/source-evidence.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
export async function safeDirectory(directory,{privateLeaf=true}={}){
 if(!path.isAbsolute(directory)||path.normalize(directory)!==directory||await fs.realpath(directory)!==directory)fail('intake_cutover_unsafe_path');
 for(let p=directory;;p=path.dirname(p)){const st=await fs.lstat(p);if(!st.isDirectory()||st.isSymbolicLink()||p===directory&&(st.uid!==process.getuid()||st.mode&(privateLeaf?0o077:0o022)))fail('intake_cutover_unsafe_path');if(p===path.dirname(p))break;}
}
async function readFileSafely(file,{privateFile=true,limit=64*1024**2}={},read){
 await safeDirectory(path.dirname(file),{privateLeaf:false});
 const f=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await f.stat({bigint:true}),named=await fs.lstat(file,{bigint:true});
  if(!before.isFile()||named.isSymbolicLink()||before.nlink!==1n||before.uid!==BigInt(process.getuid())||before.mode&BigInt(privateFile?0o077:0o022)||before.size>BigInt(limit))fail('intake_cutover_unsafe_file');
  const result=await read(f),after=await f.stat({bigint:true}),current=await fs.lstat(file,{bigint:true});
  if(['dev','ino','size','mtimeNs','ctimeNs'].some(k=>before[k]!==after[k]||before[k]!==current[k]))fail('intake_cutover_files_changed');
  return result;
 }finally{await f.close();}
}
export function bytes(file,options){
 return readFileSafely(file,options,f=>f.readFile());
}
export function sqliteFilePrefix(file,length){
 return readFileSafely(file,{limit:Number.MAX_SAFE_INTEGER},async f=>{
  const buffer=Buffer.alloc(length);
  const {bytesRead}=await f.read(buffer,0,length,0);
  return buffer.subarray(0,bytesRead);
 });
}
export function sqliteSnapshotDigest(file){
 return readFileSafely(file,{limit:Number.MAX_SAFE_INTEGER},async f=>{
  const hash=createHash('sha256');
  let byteLength=0;
  for await(const chunk of f.createReadStream({autoClose:false})){hash.update(chunk);byteLength+=chunk.length;}
  return {sha256:hash.digest('hex'),byteLength};
 });
}
const snapshotPaths=new Set(['application/objects.sqlite','service.sqlite','owner-identity-backup.sqlite']);
async function digestBackupFile(directory,relative){
 const file=path.join(directory,relative);
 if(snapshotPaths.has(relative))return sqliteSnapshotDigest(file);
 const raw=await bytes(file);return {sha256:sha(raw),byteLength:raw.length};
}
export async function saveNew(file,raw){
 await safeDirectory(path.dirname(file));const f=await fs.open(file,'wx',0o600);try{await f.writeFile(typeof raw==='string'||Buffer.isBuffer(raw)?raw:stableJSON(raw)+'\n');await f.sync();}finally{await f.close();}
 const d=await fs.open(path.dirname(file),constants.O_RDONLY|constants.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}
}
export function requestsInventory(read){return read.state.documents.filter(d=>d.key.startsWith('requests:')).map(d=>({key:d.key,revision:d.revision,value:d.value})).sort((a,b)=>a.key.localeCompare(b.key));}
export async function ownerInventory(database){
 await sqliteFilePrefix(database,0);
 const db=new DatabaseSync(database,{readOnly:true,allowExtension:false,timeout:2000});
 try{db.exec('BEGIN');const tables=['service_requests','cases','command_results','audit_events','case_plan_revisions','service_outbox','handoff_attempts'];const inventory=[];for(const table of tables){const rows=db.prepare('SELECT * FROM '+table).all().map(r=>({...r})).sort((a,b)=>stableJSON(a).localeCompare(stableJSON(b)));inventory.push({table,rows});}const outbox=inventory.find(t=>t.table==='service_outbox').rows;return {schemaVersion:db.prepare('PRAGMA user_version').get().user_version,businessSha256:sha(stableJSON(inventory)),counts:Object.fromEntries(inventory.map(t=>[t.table,t.rows.length])),pendingHandoffs:outbox.filter(r=>r.state!=='started').map(r=>({eventId:r.event_id,state:r.state}))};}finally{db.close();}
}
async function sqlite(source,destination){
 for(const suffix of ['','-wal','-shm'])try{const st=await fs.lstat(source+suffix);if(!st.isFile()||st.isSymbolicLink()||st.uid!==process.getuid()||st.nlink!==1||st.mode&0o077)fail('intake_cutover_unsafe_file');}catch(e){if(suffix&&e.code==='ENOENT')continue;throw e;}
 await saveNew(destination,Buffer.alloc(0));const db=new DatabaseSync(source,{readOnly:true,allowExtension:false,timeout:2000});try{await backup(db,destination);}finally{db.close();}await fs.chmod(destination,0o600);
}
export async function backupCutover({app,root,destination,read,receivers,newSelection,semanticRoot,identityPlan,fault=()=>{}}){
 await safeDirectory(root);await safeDirectory(destination);const files=[];
 const mkdir=async directory=>{await fs.mkdir(directory,{recursive:true,mode:0o700});await safeDirectory(directory);};
 async function register(relative,source){files.push({path:relative,...(source?{source}:{}),...await digestBackupFile(destination,relative)});}
 async function copy(source,relative,{optional=false,privateFile=true}={}){let raw;try{raw=await bytes(source,{privateFile});}catch(e){if(optional&&e.code==='ENOENT')return;throw e;}await mkdir(path.dirname(path.join(destination,relative)));await saveNew(path.join(destination,relative),raw);await register(relative,source);}
 await mkdir(path.join(destination,'application'));await sqlite(path.join(app.repository.dataDir,'objects.sqlite'),path.join(destination,'application/objects.sqlite'));await register('application/objects.sqlite',path.join(app.repository.dataDir,'objects.sqlite'));
 const snapshot=new DatabaseSync(path.join(destination,'application/objects.sqlite'),{readOnly:true,allowExtension:false});
 try{const state=snapshot.prepare('SELECT repository_id,generation FROM hub_store_state WHERE singleton=1').get();if(state.repository_id!==read.state.repositoryId||state.generation!==read.state.generation)fail('intake_cutover_source_changed');for(const f of snapshot.prepare('SELECT * FROM hub_files').all()){if(!/^(objects|bindings|definitions)\/[a-f0-9]{64}\.(json|jsonld)$/.test(f.storage_key))fail('intake_cutover_backup_invalid');await copy(path.join(app.repository.dataDir,'representations',f.storage_key),'application/representations/'+f.storage_key);const saved=files.at(-1);if(saved.sha256!==f.sha256||saved.byteLength!==f.byte_length)fail('intake_cutover_backup_invalid');}}finally{snapshot.close();}
 for(const receipt of await caseSourceEvidenceFiles(app.repository.dataDir,read.state.documents)){
  await fault('source-receipt-verified',{id:receipt.id});await copy(receipt.path,'application/'+receipt.relative);
  const copied=files.at(-1);if(copied.sha256!==receipt.transition.evidenceSha256||copied.byteLength!==Buffer.byteLength(receipt.raw))fail('intake_cutover_backup_invalid');
 }
 await sqlite(path.join(root,'request-intake/service.sqlite'),path.join(destination,'service.sqlite'));await register('service.sqlite',path.join(root,'request-intake/service.sqlite'));
 await copy(path.join(root,'request-intake/receiver.key'),'receiver.key');
 if(identityPlan){await copy(identityPlan.path,'owner-identity-plan.json');const reviewed=JSON.parse(await bytes(identityPlan.path));if(sha(await bytes(identityPlan.path))!==identityPlan.sha256)fail('intake_cutover_identity_plan_changed');await copy(reviewed.backup,'owner-identity-backup.sqlite');if(files.at(-1).sha256!==reviewed.backup_sha256)fail('intake_cutover_identity_plan_changed');}
 await copy(path.join(root,'request-intake/owner-registry.json'),'private/owner-registry-original.json',{optional:true});
 await copy(path.join(root,'request-intake/service.sqlite.activation.json'),'owner-activation.json',{optional:true});
 for(const [i,r]of receivers.entries()){
  await copy(path.join(root,'request-intake',r.value.admission.policyId),'policies/'+r.value.id+'.json');
  await copy(path.join(r.value.software.root,'installed.json'),'software/old-'+i+'-installed.json',{privateFile:false});
  await copy(path.join(r.value.software.root,'package.json'),'software/old-'+i+'-package.json',{privateFile:false,optional:true});
 }
 await copy(path.join(newSelection.root,'installed.json'),'software/new-installed.json');await copy(path.join(newSelection.root,'package.json'),'software/new-package.json');
 for(const directory of ['case-policies','owner-bindings']){const dir=path.join(root,'request-intake',directory);let names;try{await safeDirectory(dir);names=await fs.readdir(dir);}catch(e){if(e.code==='ENOENT')continue;throw e;}for(const name of names){if(!/^[a-f0-9-]{36}\.json$/.test(name))fail('intake_cutover_unsafe_file');await copy(path.join(dir,name),'private/'+directory+'/'+name);}}
 if(semanticRoot){await safeDirectory(semanticRoot);for(const name of await fs.readdir(semanticRoot)){if(!/^[a-f0-9]{64}\.(jsonld|definition\.json)$/.test(name))fail('intake_cutover_unsafe_file');await copy(path.join(semanticRoot,name),'semantic/'+name);}}
 await saveNew(path.join(destination,'requests.json'),stableJSON(requestsInventory(read))+'\n');await register('requests.json');
 const manifest={schema:'zenith.hub-receiver-cutover-backup.v1',repositoryId:read.state.repositoryId,generation:read.state.generation,definitionSetId:app.repository.definitionSetId,requestsSha256:sha(stableJSON(requestsInventory(read))),files};await saveNew(path.join(destination,'manifest.json'),manifest);return {path:path.join(destination,'manifest.json'),sha256:sha(await bytes(path.join(destination,'manifest.json')))};
}
export async function verifyCutoverBackup(descriptor){const raw=await bytes(descriptor.path);if(sha(raw)!==descriptor.sha256)fail('intake_cutover_backup_changed');const m=JSON.parse(raw);if(m.schema!=='zenith.hub-receiver-cutover-backup.v1'||!Array.isArray(m.files))fail('intake_cutover_backup_invalid');for(const f of m.files){if(typeof f.path!=='string'||path.isAbsolute(f.path)||f.path.split('/').some(p=>!p||p==='.'||p==='..'))fail('intake_cutover_backup_invalid');const observed=await digestBackupFile(path.dirname(descriptor.path),f.path);if(observed.sha256!==f.sha256||observed.byteLength!==f.byteLength)fail('intake_cutover_backup_changed');}return m;}
