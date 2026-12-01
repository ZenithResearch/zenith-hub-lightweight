#!/usr/bin/env node
/** Explicit, targeted preview qualification. No daemon or production intake is enabled. */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPrivate} from '../src/lib/setup/state.mjs';
import {websiteQueueConfiguration,createWebsiteQueueClient,runWebsiteQueueOnce} from '../src/lib/requests/website-queue.mjs';
const usage='Usage: node scripts/requests-website-queue.mjs --directory <private-bot-directory> --queue-profile <private-json> --token-file <private-json> --submission <uuid> --message <queue-message-id>';
try{
 const args=process.argv.slice(2),values={};
 for(let n=0;n<args.length;n+=2){const flag=args[n],value=args[n+1];if(!['--directory','--queue-profile','--token-file','--submission','--message'].includes(flag)||!value||values[flag])throw Error('arguments');values[flag]=value;}
 if(Object.keys(values).length!==5||['--directory','--queue-profile','--token-file'].some(k=>!path.isAbsolute(values[k])))throw Error('arguments');
 process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
 const directory=values['--directory'],profile=websiteQueueConfiguration(JSON.parse(await readPrivate(values['--queue-profile']))),token=JSON.parse(await readPrivate(values['--token-file']));
 if(!token||Object.keys(token).length!==1||typeof token.vercelOidcToken!=='string')throw Error('token');
 const client=await createWebsiteQueueClient(profile,token.vercelOidcToken),config=JSON.parse(await readPrivate(path.join(directory,'config.json'))),credentials=JSON.parse(await readPrivate(path.join(directory,'credentials.json')));
 const result=await runWebsiteQueueOnce({directory,config,credentials,queue:profile,client,submissionId:values['--submission'],messageId:values['--message']});
 console.log(JSON.stringify(result));
 if(result.state==='queue_reconciliation_required')process.exitCode=1;
}catch(error){console.error(JSON.stringify({state:'attention',code:/^(website_(queue|relay)_[a-z_]+|intake_busy)$/.test(error?.code||'')?error.code:'website_queue_unavailable',failureCode:error?.code==='website_queue_failure_record_unavailable'?error.failureCode:undefined}));console.error(usage);process.exitCode=1;}
