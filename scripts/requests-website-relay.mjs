#!/usr/bin/env node
/** Explicit opt-in local relay. No startup hook or customer forwarding by default. */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPrivate} from '../src/lib/setup/state.mjs';
import {relayConfiguration,relayCredentials,runWebsiteRelayOnce} from '../src/lib/requests/website-relay.mjs';
const args=process.argv.slice(2);
const usage='Usage: node scripts/requests-website-relay.mjs --directory <private-directory> (--once | --run) [--submission <uuid>] [--allow-loopback-website]';
let directory,submissionId,mode,allowLoopbackWebsite=false;
try{
 for(let n=0;n<args.length;n++){
  const option=args[n];
  if(option==='--directory'&&!directory)directory=args[++n];
  else if(option==='--submission'&&!submissionId)submissionId=args[++n];
  else if(['--once','--run'].includes(option)&&!mode)mode=option;
  else if(option==='--allow-loopback-website'&&!allowLoopbackWebsite)allowLoopbackWebsite=true;
  else throw Error('website_relay_arguments');
 }
 if(!directory||!path.isAbsolute(directory)||!mode||submissionId===undefined&&args.includes('--submission'))throw Error('website_relay_arguments');
 process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
 const config=relayConfiguration(JSON.parse(await readPrivate(path.join(directory,'config.json'))),{allowLoopbackWebsite});
 const credentials=relayCredentials(JSON.parse(await readPrivate(path.join(directory,'credentials.json'))));
 let stopping=false;process.on('SIGINT',()=>{stopping=true;});process.on('SIGTERM',()=>{stopping=true;});
 do{
  try{console.log(JSON.stringify(await runWebsiteRelayOnce({directory,config,credentials,submissionId,allowLoopbackWebsite})));}
  catch(error){console.error(JSON.stringify({state:'attention',code:/^website_relay_[a-z_]+$/.test(error.code||'')?error.code:'website_relay_unavailable'}));if(mode==='--once'){process.exitCode=1;break;}}
  if(mode==='--once'||stopping)break;
  await new Promise(resolve=>setTimeout(resolve,5000));
 }while(!stopping);
}catch{console.error(usage);process.exitCode=1;}
