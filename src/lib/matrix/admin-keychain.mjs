/** Verify the owner-pinned local broker before releasing its existing Keychain secret. */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {lstat,readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {check} from '../setup/catalog.mjs';
const run=promisify(execFile);
export async function verifyKeychainAuthority(proof,base){
 try{
  const u=new URL(base);check(u,u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!!u.port,'matrix_admin_keychain_authority_changed',403);
  for(const key of ['executable','script'])check(proof,typeof proof?.[key]==='string'&&proof[key].startsWith('/')&&!/[\x00-\x1f]/.test(proof[key]),'matrix_admin_keychain_authority_changed',403);
  const stat=await lstat(proof.script);check(stat,stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&!(stat.mode&0o022)&&stat.size<=1048576,'matrix_admin_keychain_authority_changed',403);
  const digest=createHash('sha256').update(await readFile(proof.script)).digest('hex');check(proof,digest===proof.scriptSha256,'matrix_admin_keychain_authority_changed',403);
  const {stdout}=await run('/usr/sbin/lsof',['-nP','-a','-iTCP@127.0.0.1:'+u.port,'-sTCP:LISTEN','-Fpu'],{timeout:5000,maxBuffer:4096});
  const pids=[...stdout.matchAll(/^p([0-9]+)$/gm)].map(m=>m[1]);check(pids,pids.length===1,'matrix_admin_keychain_authority_changed',403);
  const users=[...stdout.matchAll(/^u([0-9]+)$/gm)].map(m=>Number(m[1]));check(users,users.length===1&&users[0]===process.getuid(),'matrix_admin_keychain_authority_changed',403);
  const command=(await run('/bin/ps',['-p',pids[0],'-o','command='],{timeout:5000,maxBuffer:8192})).stdout.trim();
  const suffix=' '+proof.script;check(command,command.endsWith(suffix),'matrix_admin_keychain_authority_changed',403);
  const actualExecutable=command.slice(0,-suffix.length);
  check(command,await realpath(actualExecutable)===await realpath(proof.processExecutable||proof.executable),'matrix_admin_keychain_authority_changed',403);
  const binary=await realpath(actualExecutable),binaryStat=await lstat(binary);
  check(binaryStat,binaryStat.isFile()&&!(binaryStat.mode&0o022)&&createHash('sha256').update(await readFile(binary)).digest('hex')===proof.processSha256,'matrix_admin_keychain_authority_changed',403);
  return (await run('/bin/ps',['-p',pids[0],'-o','lstart='],{timeout:5000,maxBuffer:512})).stdout.trim()+'|'+pids[0];
 }catch{check(null,false,'matrix_admin_keychain_authority_changed',403);}
}
