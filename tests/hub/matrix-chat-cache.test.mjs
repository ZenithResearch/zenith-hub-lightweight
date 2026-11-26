import test from 'node:test';
import assert from 'node:assert/strict';
import {matrixChatCacheKey,readMatrixChatCache,writeMatrixChatCache,retainMatrixChatModel,matrixChatAccountKey} from '../../src/lib/hub/matrix-chat-cache.mjs';
import {projectMatrixChat} from '../../src/lib/hub/matrix-chat-view.mjs';
const now=Date.parse('2026-11-26T22:00:00Z');
function fixture(){const account={userId:'@alice:example.org',deviceId:'HUB',endpoint:'https://example.org'};return {schema:'zenith.hub-matrix.v1',csrf:'do-not-cache-csrf',instances:[{instanceId:'matrix-one',label:'Team',enabled:true,endpoint:account.endpoint,account,evidence:'fresh',view:{authentication:'authenticated',account:{...account},endpoint:account.endpoint,observedAt:new Date(now).toISOString(),roomsComplete:true,rooms:[{kind:'room',roomId:'!one:example.org',name:'Room one',topic:'Topic',membership:'join',encrypted:true}],directState:'verified',invitationState:'verified',invitations:[]}}]};}
function storage(){const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};}
test('reload restores a pinned window and selected room using a closed presentation cache',()=>{
 const store=storage(),model=projectMatrixChat({snapshot:fixture(),now}),a=model.accounts[0],selection={accountKey:a.key,spaceId:null,roomId:a.rooms[0].id};
 model.accounts[0].accessToken='do-not-cache-token';model.accounts[0].binding='do-not-cache-binding';model.accounts[0].messages=['do-not-cache-messages'];model.csrf='do-not-cache-csrf';
 writeMatrixChatCache(store,{model,selection,pinned:true},now);const cache=readMatrixChatCache(store,now+1000);
 assert.deepEqual(cache.selection,selection);assert.equal(cache.pinned,true);assert.equal(cache.model.accounts[0].state,'cached');assert.equal(cache.model.accounts[0].rooms[0].name,'Room one');assert.equal(cache.model.accounts[0].canSend,undefined);assert.doesNotMatch(store.getItem(matrixChatCacheKey),/do-not-cache/);
 writeMatrixChatCache(store,{pinned:false},now+2000);assert.equal(readMatrixChatCache(store,now+2000).pinned,false);assert.deepEqual(readMatrixChatCache(store,now+2000).selection,selection);
});
test('transport failures preserve a directory but explicit session/account/endpoint changes clear it',()=>{
 const snapshot=fixture(),previous=projectMatrixChat({snapshot,now});
 snapshot.instances[0].view={endpoint:snapshot.instances[0].endpoint,authentication:'unverified',rooms:[]};
 const failed=projectMatrixChat({snapshot,now,error:true});assert.equal(retainMatrixChatModel(failed,previous,snapshot).accounts[0].rooms.length,1);
 assert.equal(retainMatrixChatModel(projectMatrixChat({loading:true}),previous,null).accounts[0].state,'cached');
 for(const change of ['disabled','expired','user','device','endpoint','verification']){
  const next=structuredClone(snapshot),i=next.instances[0];
  if(change==='disabled')i.enabled=false;if(change==='expired')i.view.authentication='expired';if(change==='user')i.account.userId='@other:example.org';if(change==='device')i.account.deviceId='OTHER';if(change==='endpoint')i.endpoint='https://other.example.org';if(change==='verification')i.view.account={userId:'@other:example.org',deviceId:'HUB'};
  assert.deepEqual(retainMatrixChatModel(projectMatrixChat({snapshot:next,now}),previous,next).accounts[0].rooms,[],change);
 }
});
test('a verified empty directory replaces prior rooms and storage expiry never creates fresh authority',()=>{
 const snapshot=fixture(),model=projectMatrixChat({snapshot,now}),store=storage();writeMatrixChatCache(store,{model,pinned:true},now);
 assert.deepEqual(readMatrixChatCache(store,now+86400001).model.accounts,[]);assert.equal(readMatrixChatCache(store,now+86400001).pinned,true);
 snapshot.instances[0].view.rooms=[];const next=retainMatrixChatModel(projectMatrixChat({snapshot,now}),model,snapshot);assert.equal(next.accounts[0].state,'verified');assert.deepEqual(next.accounts[0].rooms,[]);
});
test('corrupt, oversized, unavailable storage and malformed live snapshots cannot break rendering',()=>{
 const store=storage();for(const value of ['{',JSON.stringify({schema:'wrong'}),'x'.repeat(1000001)]){store.setItem(matrixChatCacheKey,value);assert.equal(readMatrixChatCache(store,now),null);}
 const blocked={getItem:()=>{throw Error('denied');},setItem:()=>{throw Error('denied');}};assert.equal(readMatrixChatCache(blocked),null);assert.doesNotThrow(()=>writeMatrixChatCache(blocked,{pinned:true}));
 assert.doesNotThrow(()=>retainMatrixChatModel(projectMatrixChat({snapshot:{instances:{}}}),null,{instances:{}}));
});
test('account cache keys bind connection endpoint, user and device independently',()=>{
 const i=fixture().instances[0],key=matrixChatAccountKey(i);for(const [where,field,value] of [['self','endpoint','https://other.example.org'],['account','userId','@other:example.org'],['account','deviceId','OTHER']]){const next=structuredClone(i);(where==='self'?next:next.account)[field]=value;assert.notEqual(matrixChatAccountKey(next),key);}
});

test('the message recipient persists independently of the visible room selection',()=>{
 const store=storage(),model=projectMatrixChat({snapshot:fixture(),now}),accountKey=model.accounts[0].key;
 const selection={accountKey,spaceId:null,roomId:null},recipient={accountKey,spaceId:null,roomId:'!one:example.org'};
 writeMatrixChatCache(store,{model,pinned:true,selection,recipient},now);const restored=readMatrixChatCache(store,now+1);assert.deepEqual(restored.selection,selection);assert.deepEqual(restored.recipient,recipient);
});

test('unavailable-history preferences survive cache updates and remain bound to exact room/device keys',()=>{
 const store=storage(),model=projectMatrixChat({snapshot:fixture(),now}),key=model.accounts[0].key+'/!one:example.org';
 writeMatrixChatCache(store,{model,hiddenHistory:{[key]:['$old','$old',null,{secret:'must-not-cache'}]}},now);
 writeMatrixChatCache(store,{pinned:true,model},now+1);const hidden=readMatrixChatCache(store,now+2).hiddenHistory;
 assert.deepEqual(hidden[key],['$old']);assert.equal(hidden[key+'/another-room'],undefined);assert.doesNotMatch(store.getItem(matrixChatCacheKey),/must-not-cache/);
 const other=structuredClone(fixture().instances[0]);other.account.deviceId='NEW';assert.equal(hidden[matrixChatAccountKey(other)+'/!one:example.org'],undefined);
});
