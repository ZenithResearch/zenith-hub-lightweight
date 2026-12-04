#!/usr/bin/env node
/** Owner-only explicit software cutover. Reads never activate/migrate/resume intake. */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {applicationForRoot,closeApplication} from '../src/lib/application/owner.mjs';
import {createReceiverCutover,validateReceiverCutoverPlan} from '../src/lib/requests/receiver-cutover.mjs';
import {bytes,saveNew,safeDirectory} from '../src/lib/requests/cutover-backup.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
export async function receiverCutoverCLI(args,{print=v=>console.log(JSON.stringify(v,null,2))}={}){
 const operation=args.shift(),flags={};for(let i=0;i<args.length;i++){const k=args[i];if(!['--root','--input','--review','--review-id'].includes(k)||Object.hasOwn(flags,k)||!args[i+1]||args[i+1].startsWith('--'))fail('intake_cutover_cli_invalid');flags[k]=args[++i];}
 const root=flags['--root'];if(!root||!path.isAbsolute(root)||path.normalize(root)!==root)fail('intake_cutover_explicit_root_required');await safeDirectory(root);
 if(!['plan','review','apply','recover'].includes(operation))fail('intake_cutover_cli_invalid');
 if(operation==='review'){if(!flags['--review'])fail('intake_cutover_review_required');print(validateReceiverCutoverPlan(JSON.parse(await bytes(path.resolve(flags['--review']))),root));return;}
 const app=await applicationForRoot(root),cutover=createReceiverCutover({app,root});
 try{
  if(operation==='plan'){
   if(!flags['--input']||!flags['--review'])fail('intake_cutover_input_and_review_required');const plan=await cutover.prepare(JSON.parse(await bytes(path.resolve(flags['--input']))));await saveNew(path.resolve(flags['--review']),plan);print({reviewId:plan.reviewId,reviewFile:path.resolve(flags['--review']),receiverIds:plan.targets.map(t=>t.before.id),metadata:plan.metadata,backup:plan.backup,actions:plan.actions,excluded:plan.excluded});
  }else{if(!flags['--review']||!flags['--review-id'])fail('intake_cutover_review_required');const plan=JSON.parse(await bytes(path.resolve(flags['--review'])));print(await cutover.apply(plan,{reviewId:flags['--review-id']}));}
 }finally{await closeApplication(root);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))receiverCutoverCLI(process.argv.slice(2)).catch(e=>{console.error(JSON.stringify({error:e.code||'intake_cutover_failed'}));process.exitCode=1;});
