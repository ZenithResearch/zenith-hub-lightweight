import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {withIntakeLock} from '../../src/lib/requests/operation-lock.mjs';
const moduleUrl=pathToFileURL(path.resolve('src/lib/requests/operation-lock.mjs')).href;
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-intake-lock-'))),children=[];
 t.after(async()=>{for(const child of children){if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await child.done;}await fs.rm(root,{recursive:true,force:true});});
 function owner(hold){
  const source='import {withIntakeLock} from '+JSON.stringify(moduleUrl)+';try{await withIntakeLock({root:process.argv[1]},async()=>{console.log("held");'+(hold?'process.stdin.resume();await new Promise(resolve=>process.stdin.once("end",resolve));':'')+'});console.log("released");}catch(e){console.log(e.code);process.exitCode=2;}';
  const child=spawn(process.execPath,['--input-type=module','-e',source,root],{stdio:['pipe','pipe','pipe']});children.push(child);child.output='';child.stdout.on('data',chunk=>child.output+=chunk);child.stderr.resume();child.done=new Promise(resolve=>child.on('close',code=>resolve(code)));
  return child;
 }
 async function held(child){for(let i=0;i<200;i++){if(child.output.includes('held\n'))return;if(child.exitCode!==null)throw Error(child.output);await delay(10);}throw Error('fixture did not acquire');}
 return {root,owner,held,file:path.join(root,'request-intake','receiver-operations.lock')};
}
test('independent owners exclude each other and release without deleting the stable file',async t=>{
 const f=await fixture(t),one=f.owner(true);await f.held(one);
 const inode=(await fs.stat(f.file)).ino,two=f.owner(false);assert.equal(await two.done,2);assert.equal(two.output.trim(),'intake_busy');
 let called=false;await assert.rejects(withIntakeLock({root:f.root},async()=>{called=true;}),{code:'intake_busy'});assert.equal(called,false);
 one.stdin.end();assert.equal(await one.done,0);assert.match(one.output,/released/);
 const three=f.owner(false);assert.equal(await three.done,0);assert.match(three.output,/held\nreleased/);assert.equal((await fs.stat(f.file)).ino,inode);assert.equal((await fs.stat(f.file)).mode&0o077,0);
});
test('callback exceptions release the lease and preserve the original exception',async t=>{
 const f=await fixture(t),original=Error('fixture callback failure');
 await assert.rejects(withIntakeLock({root:f.root},async()=>{throw original;}),error=>error===original);
 assert.equal(await withIntakeLock({root:f.root},async()=>42),42);
});
test('parent process death releases the kernel lease while retaining the same lock file',async t=>{
 const f=await fixture(t),one=f.owner(true);await f.held(one);const inode=(await fs.stat(f.file)).ino;
 one.kill('SIGKILL');await one.done;
 let acquired=false;for(let i=0;i<100;i++){
  try{await withIntakeLock({root:f.root},async()=>{acquired=true;});break;}catch(error){if(error.code!=='intake_busy')throw error;await delay(20);}
 }
 assert.equal(acquired,true);assert.equal((await fs.stat(f.file)).ino,inode);
});
test('symlinks, hard links and nonprivate preexisting lock files are rejected without changing their targets',async t=>{
 const f=await fixture(t);await fs.mkdir(path.dirname(f.file),{mode:0o700});const target=path.join(f.root,'preserved');await fs.writeFile(target,'preserved',{mode:0o600});
 await fs.symlink(target,f.file);await assert.rejects(withIntakeLock({root:f.root},async()=>assert.fail('unsafe callback')),{code:'intake_lock_unsafe'});assert.equal(await fs.readFile(target,'utf8'),'preserved');
 await fs.unlink(f.file);await fs.link(target,f.file);await assert.rejects(withIntakeLock({root:f.root},async()=>assert.fail('unsafe callback')),{code:'intake_lock_unsafe'});
 await fs.unlink(f.file);await fs.writeFile(f.file,'unused',{mode:0o644});await assert.rejects(withIntakeLock({root:f.root},async()=>assert.fail('unsafe callback')),{code:'intake_lock_unsafe'});
 await fs.chmod(f.file,0o600);await withIntakeLock({root:f.root},async()=>{});assert.equal(await fs.readFile(f.file,'utf8'),'unused');
});
test('an abnormal helper exit aborts the callback signal and is reported as lease loss',async t=>{
 const f=await fixture(t),python=path.join(f.root,'exit-helper');await fs.writeFile(python,'#!/bin/sh\nprintf \'{"state":"ready"}\\n\'\nsleep 0.05\nexit 7\n',{mode:0o700});let signal;
 await assert.rejects(withIntakeLock({root:f.root,env:{...process.env,ZENITH_SETUP_PYTHON:python}},async value=>{
  signal=value;await new Promise(resolve=>value.aborted?resolve():value.addEventListener('abort',resolve,{once:true}));
 }),{code:'intake_lock_lost'});assert.equal(signal.aborted,true);
});
test('helper startup has an absolute deadline and never invokes the callback before ready',async t=>{
 const f=await fixture(t),python=path.join(f.root,'silent-helper');await fs.writeFile(python,'#!/bin/sh\nexec sleep 30\n',{mode:0o700});let called=false;const started=Date.now();
 await assert.rejects(withIntakeLock({root:f.root,env:{...process.env,ZENITH_SETUP_PYTHON:python}},async()=>{called=true;}),{code:'intake_lock_timeout'});
 assert.equal(called,false);assert.ok(Date.now()-started<9000);
});
