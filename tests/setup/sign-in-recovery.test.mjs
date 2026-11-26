import test from 'node:test';import assert from 'node:assert/strict';
import {regenerateProviderSignIn} from '../../src/lib/setup/sign-in-recovery.mjs';
import {providerSignInExpired} from '../../src/vendor/zenith-ui/HubSetup/provider-sign-in-state.ts';
import {postMatrixAction} from '../../src/lib/setup/matrix-post.mjs';
test('regenerate cancels an unfinished flow before requesting a fresh code without credential changes',async()=>{
 const calls=[],old={session_id:'old-session',status:'expired'};
 const result=await regenerateProviderSignIn(async body=>{calls.push(body);return {session_id:'new-session'};},'openai-codex',old);
 assert.deepEqual(calls,[{action:'oauth-cancel',sessionId:'old-session'},{action:'oauth-start',providerId:'openai-codex'}]);assert.equal(result.session_id,'new-session');assert.equal(old.session_id,'old-session');
});
test('regeneration does not clear an approved sign-in or start another when cancellation fails',async()=>{
 await assert.rejects(regenerateProviderSignIn(()=>assert.fail(), 'provider',{status:'approved',session_id:'done'}),/already approved/);
 const calls=[];await assert.rejects(regenerateProviderSignIn(async b=>{calls.push(b);throw Error('cancel failed');},'provider',{session_id:'old'}),/cancel failed/);assert.equal(calls.length,1);
});
test('expiry recognizes native status and absolute seconds/milliseconds while preserving approved sessions',()=>{
 assert.equal(providerSignInExpired({status:'expired'}),true);
 assert.equal(providerSignInExpired({status:'pending',expires_at:10},10001),true);
 assert.equal(providerSignInExpired({status:'pending',expires_at:2000000000000},1999999999999),false);
 assert.equal(providerSignInExpired({status:'approved',expires_at:1},10000),false);
 assert.equal(providerSignInExpired({status:'pending'}),false);
});
test('Matrix retries only an explicitly rejected stale CSRF token, keeping the original reviewed action',async()=>{
 const calls=[];let post=0,session;
 const fetcher=async(url,options)=>{calls.push({url,options});return options.method==='POST'?new Response(JSON.stringify(++post===1?{error:'cross_site_action'}:{result:{state:'complete'}}),{status:post===1?403:200}):new Response(JSON.stringify({schema:'zenith.hub-matrix.v1',csrf:'new'}));};
 const body={operation:'apply',planId:'existing-reviewed-plan',secret:'fixture secret'};
 await postMatrixAction(fetcher,body,{csrf:'old',onSession:v=>session=v});
 assert.equal(calls.length,3);assert.equal(calls[0].options.body,calls[2].options.body);assert.equal(calls[2].options.headers['x-zenith-csrf'],'new');assert.equal(session.csrf,'new');assert.equal('secret' in session,false);
});
test('Matrix never replays a rejected password, ambiguous result or transport failure',async()=>{
 for(const [status,error]of [[403,'matrix_permission_denied'],[409,'matrix_outcome_unknown']]){let count=0;await assert.rejects(postMatrixAction(async()=>{count++;return new Response(JSON.stringify({error}),{status});},{operation:'apply'},{csrf:'same',onSession:()=>assert.fail()}));assert.equal(count,1);}
 let count=0;await assert.rejects(postMatrixAction(async()=>{count++;throw Error('network lost');},{operation:'apply'},{csrf:'same',onSession:()=>assert.fail()}));assert.equal(count,1);
});
