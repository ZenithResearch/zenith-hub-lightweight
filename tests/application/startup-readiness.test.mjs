import test from 'node:test';
import assert from 'node:assert/strict';
import {servingOrigin} from '../../scripts/launcher-defaults.mjs';
test('readiness never accepts another repository or server, even if it is healthy',async t=>{
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original;});
 const lease={port:4318,repositoryId:'urn:expected',serverInstanceId:'server-expected'};
 const replies=[{ready:true,repositoryId:'urn:other',serverInstanceId:'server-expected'},
  {ready:true,repositoryId:'urn:expected',serverInstanceId:'server-other'},
  {ready:true,...lease}];let calls=0;
 globalThis.fetch=async(url,options)=>{assert.equal(url,'http://127.0.0.1:4318/api/database');assert.equal(options.redirect,'error');return {ok:true,json:async()=>replies[calls++]};};
 assert.equal(await servingOrigin(lease,undefined,3000),'http://127.0.0.1:4318');assert.equal(calls,3);
});
test('startup bounds are explicit and cancellation never announces a ready origin',async t=>{
 const old=process.env.ZENITH_HUB_STARTUP_TIMEOUT_MS;t.after(()=>{if(old===undefined)delete process.env.ZENITH_HUB_STARTUP_TIMEOUT_MS;else process.env.ZENITH_HUB_STARTUP_TIMEOUT_MS=old;});
 const abort=new AbortController();abort.abort();
 for(const value of ['0','600001','NaN','1.5']){process.env.ZENITH_HUB_STARTUP_TIMEOUT_MS=value;await assert.rejects(servingOrigin({},abort.signal),/between 1 and 600000/);}
 for(const value of ['1','600000']){process.env.ZENITH_HUB_STARTUP_TIMEOUT_MS=value;assert.equal(await servingOrigin({},abort.signal),undefined);}
});
