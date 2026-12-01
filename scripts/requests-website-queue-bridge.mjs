#!/usr/bin/env node
/** One explicitly selected protected Preview message; never starts a background worker. */
import path from 'node:path';import {fileURLToPath} from 'node:url';
import {readPrivate} from '../src/lib/setup/state.mjs';
import {websiteQueueConfiguration,runWebsiteQueueOnce} from '../src/lib/requests/website-queue.mjs';
import {createWebsiteQueueBridgeClient} from '../src/lib/requests/website-queue-bridge.mjs';
try{
 const values={},args=process.argv.slice(2);for(let n=0;n<args.length;n+=2){const k=args[n],v=args[n+1];if(!['--directory','--queue-profile','--bridge-file','--submission','--message'].includes(k)||!v||values[k])throw Error('arguments');values[k]=v;}
 if(Object.keys(values).length!==5||['--directory','--queue-profile','--bridge-file'].some(k=>!path.isAbsolute(values[k])))throw Error('arguments');
 process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'));
 const directory=values['--directory'],profile=websiteQueueConfiguration(JSON.parse(await readPrivate(values['--queue-profile']))),config=JSON.parse(await readPrivate(path.join(directory,'config.json'))),credentials=JSON.parse(await readPrivate(path.join(directory,'credentials.json'))),bridge=JSON.parse(await readPrivate(values['--bridge-file']));
 const client=createWebsiteQueueBridgeClient({profile,websiteOrigin:config.websiteOrigin,credentials:bridge,submissionId:values['--submission']});
 const result=await runWebsiteQueueOnce({directory,config,credentials,queue:profile,client,submissionId:values['--submission'],messageId:values['--message']});
 console.log(JSON.stringify(result));
 if(result.state==='queue_reconciliation_required')process.exitCode=1;
}catch(e){console.error(JSON.stringify({state:'attention',code:/^(website_(queue|relay)_[a-z_]+|intake_busy)$/.test(e?.code||'')?e.code:'website_queue_unavailable',failureCode:e.code==='website_queue_failure_record_unavailable'?e.failureCode:undefined}));process.exitCode=1;}
