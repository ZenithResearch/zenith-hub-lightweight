/** Cross-process operation lease. The stable lock file is never deleted or treated as stale. */
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {privateDirectory} from '../setup/state.mjs';
const error=code=>Object.assign(Error(code),{code,status:409});
export async function withIntakeLock({root,env=process.env,allowCutoverRecovery=false},fn){
 if(typeof fn!=='function')throw error('intake_lock_invalid_callback');
 await privateDirectory(root);const directory=path.join(root,'request-intake');await privateDirectory(directory);
 const helper=path.resolve('profiles/request-intake/receiver-lock.py');
 for(let file=helper;;file=path.dirname(file)){const info=await fs.lstat(file);if(info.isSymbolicLink()||file===helper&&!info.isFile())throw error('intake_lock_unavailable');if(file===path.dirname(file))break;}
 const python=env.ZENITH_SETUP_PYTHON||env.ZENITH_PROCESS_PYTHON||'python3.12';
 const child=spawn(python,['-I','-B',helper,directory],{shell:false,env:{PATH:env.PATH||process.env.PATH,HOME:env.HOME||process.env.HOME,LANG:'en_US.UTF-8'},stdio:['pipe','pipe','pipe']});
 const abort=new AbortController();let acquired=false,closing=false,exited=false,loss=null,output='',resolveStart,rejectStart,resolveExit;
 const started=new Promise((resolve,reject)=>{resolveStart=resolve;rejectStart=reject;}),ended=new Promise(resolve=>{resolveExit=resolve;});
 const lost=code=>{
  const value=error(code);if(!loss)loss=value;
  if(acquired){abort.abort(loss);}else rejectStart(loss);
 };
 const startup=setTimeout(()=>{lost('intake_lock_timeout');child.kill('SIGTERM');},5000);
 child.stdin.on('error',()=>{});
 child.on('error',()=>{exited=true;clearTimeout(startup);lost('intake_lock_unavailable');resolveExit();});
 child.on('close',(code)=>{
  exited=true;clearTimeout(startup);resolveExit();
  if(!closing)lost(acquired?'intake_lock_lost':'intake_lock_unavailable');
  else if(code!==0&&acquired&&!loss)loss=error('intake_lock_lost');
 });
 child.stdout.on('data',chunk=>{
  output+=chunk.toString('utf8');
  if(output.length>4096){lost('intake_lock_protocol');child.kill('SIGTERM');return;}
  const newline=output.indexOf('\n');if(newline<0)return;
  const line=output.slice(0,newline);output=output.slice(newline+1);
  let message;try{message=JSON.parse(line);}catch{lost('intake_lock_protocol');child.kill('SIGTERM');return;}
  if(!message||typeof message!=='object'||Array.isArray(message)||acquired||output.trim()||Object.keys(message).length!==1||!['ready','busy','unsafe'].includes(message.state)){lost('intake_lock_protocol');child.kill('SIGTERM');return;}
  clearTimeout(startup);
  if(message.state==='ready'){acquired=true;resolveStart();}
  else{lost(message.state==='busy'?'intake_busy':'intake_lock_unsafe');}
 });
 // Diagnostics are intentionally discarded: no private paths or future proof material are exposed.
 child.stderr.resume();
 async function waitExit(ms){
  if(exited)return true;
  let timer;const result=await Promise.race([ended.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),ms);})]);clearTimeout(timer);return result;
 }
 try{
  await started;if(loss||exited)throw loss||error('intake_lock_lost');
  if(!allowCutoverRecovery){try{await fs.lstat(path.join(directory,'receiver-cutover-pending.json'));throw error('intake_cutover_recovery_required');}catch(e){if(e.code!=='ENOENT')throw e;}}
  let result;
  // A signal permits cooperative fencing. Arbitrary JS callbacks cannot be forcibly rolled back.
  try{result=await fn(abort.signal);}catch(cause){throw loss||cause;}
  if(loss||exited)throw loss||error('intake_lock_lost');
  return result;
 }finally{
  closing=true;clearTimeout(startup);child.stdin.end();
  if(!await waitExit(1500)){child.kill('SIGTERM');if(!await waitExit(500)){child.kill('SIGKILL');await waitExit(1000);}}
  if(acquired&&(!exited||loss))throw loss||error('intake_lock_release_failed');
 }
}
