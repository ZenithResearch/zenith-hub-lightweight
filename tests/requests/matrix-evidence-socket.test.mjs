import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import {createConnection} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {caseResponseType} from '../../src/lib/matrix/case-matrix-evidence.mjs';
import {createCaseMatrixEvidenceServer} from '../../src/lib/requests/matrix-evidence-socket.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const homeserverId='urn:fixture:home',roomId='!fixture:example.test',subject='fixture-owner';
const caseRef={schema:'service.object-ref.v1',object_type:'https://zenith-research.ca/ontology/terms/Case',canonical_id:'fixture-case',sha256:'a'.repeat(64)};
const receiver={homeserverId,roomId,inboxId:'fixture-inbox',activationId:'fixture-activation',deviceId:'fixture-device'};
const source={homeserver_id:homeserverId,room_id:roomId,event_id:'$original'};
const capability='c'.repeat(64);
const request={schema:'zenith.hub-case-matrix-event-read.v1',capability,subject,case_ref:caseRef,source_event:source};

function call(socketPath,value){
 return new Promise((resolve,reject)=>{
  const conn=createConnection(socketPath),chunks=[];
  conn.once('connect',()=>conn.end(Buffer.from(JSON.stringify(value))));
  conn.on('data',chunk=>chunks.push(chunk));conn.once('error',reject);
  conn.once('end',()=>resolve(JSON.parse(Buffer.concat(chunks))));
 });
}

async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'d1-'))),directory=path.join(root,'case-readers');
 await fs.mkdir(directory,{mode:0o700});
 const socket=path.join(root,'m.sock'),capabilityFile=path.join(root,'cap'),file=path.join(directory,'case-matrix-evidence-server.json');
 await fs.writeFile(capabilityFile,capability,{mode:0o600});
 const review=JSON.stringify({schema:'zenith.hub-case-matrix-evidence-server.v1',receiver,subject,caseRef,expiresAt:2000,socket,
  capabilityFile,capabilitySha256:sha(capability)});
 await fs.writeFile(file,review,{mode:0o600});
 let hook;const calls=[];
 const evidence=createCaseMatrixEvidenceServer({root,reviewSha256:sha(review),clock:()=>1000,async readAuthenticatedEvent(current,selector){
  calls.push([current,selector]);await hook?.();
  const caseId=selector.event_id==='$other-case'?'other-case':caseRef.canonical_id;
  return {homeserver_id:homeserverId,room_id:roomId,event:{room_id:roomId,event_id:selector.event_id,sender:'@worker:example.test',
   content:{[caseResponseType]:{case_id:caseId}}}};
 }});
 t.after(async()=>{await evidence.close();await fs.rm(root,{recursive:true,force:true});});
 return {socket,capabilityFile,calls,evidence,file,setHook:fn=>hook=fn};
}

test('the private socket reads one exact source only for the approved subject, Case and capability',async t=>{
 const f=await fixture(t);await f.evidence.start();
 assert.equal((await fs.lstat(f.socket)).mode&0o777,0o600);
 const forged=[{...request,capability:'0'.repeat(64)},{...request,subject:'other'},{...request,case_ref:{...caseRef,canonical_id:'other'}},
  {...request,source_event:{...source,room_id:'!other:example.test'}},{...request,source_event:{...source,content:{sender:'forged'}}}];
 for(const changed of forged)assert.equal((await call(f.socket,changed)).error,'forbidden');
 assert.deepEqual(f.calls,[]);
 assert.equal((await call(f.socket,request)).observation.event.event_id,'$original');
 assert.deepEqual(f.calls,[[receiver,source]]);
});

test('review or capability change during provider read fences plaintext and an occupied socket is preserved',async t=>{
 const f=await fixture(t);
 await fs.writeFile(f.socket,'occupied',{mode:0o600});
 await assert.rejects(f.evidence.start(),{code:'case_matrix_evidence_forbidden'});
 assert.equal(await fs.readFile(f.socket,'utf8'),'occupied');
 await fs.unlink(f.socket);await f.evidence.start();
 f.setHook(()=>fs.writeFile(f.capabilityFile,'d'.repeat(64),{mode:0o600}));
 const result=await call(f.socket,request);
 assert.equal(result.error,'forbidden');assert(!Object.hasOwn(result,'observation'));
 assert.equal(f.calls.length,1);
});

test('another Case response in the same reviewed room never leaves the socket',async t=>{
 const f=await fixture(t);await f.evidence.start();
 const otherSource={...source,event_id:'$other-case'};
 const result=await call(f.socket,{...request,source_event:otherSource});
 assert.equal(result.error,'forbidden');
 assert(!Object.hasOwn(result,'observation'));
 assert.deepEqual(f.calls,[[receiver,otherSource]]);
});
