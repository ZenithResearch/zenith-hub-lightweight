import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
// Exercise the shipped source component without a browser or a generated library build.
registerHooks({load(url,context,next){
 if(url.includes('/src/vendor/zenith-ui/')&&url.endsWith('.css'))return {format:'module',source:'',shortCircuit:true};
 if(url.includes('/src/vendor/zenith-ui/')&&/\.tsx?$/.test(url))return {format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,shortCircuit:true};
 return next(url,context);
}});
const {MatrixChat}=await import('../../src/vendor/zenith-ui/MatrixChat/MatrixChat.tsx');
const room={id:'!one:x',name:'Team room',topic:'',encrypted:true,openHref:'https://matrix.to/#/!one:x'};
const account={instanceId:'matrix-one',key:'one',label:'Team',userId:'@alice:x',state:'cached',message:'Showing saved rooms.',settingsHref:'/settings?matrix=matrix-one',complete:false,rooms:[room],spaces:[],invitations:null};
const render=(model,extra={})=>renderToStaticMarkup(createElement(MatrixChat,{model,busy:false,selection:null,onSelect:()=>{},onClose:()=>{},onRefresh:()=>{},onNavigate:()=>{},...extra}));
test('one message bar is present before discovery, in a cached directory and in an open chat',()=>{
 for(const [model,extra] of [[{loading:true,error:'',accounts:[]},{}],[{loading:false,error:'',accounts:[account]},{}],[{loading:false,error:'',accounts:[account]},{selection:{accountKey:'one',spaceId:null,roomId:room.id},conversation:{accountKey:'one',room,state:'ready',messages:[],canSend:true,notice:'',error:'',sendState:'idle'}}]]){
  const html=render(model,extra);assert.equal((html.match(/aria-label="Matrix message bar"/g)||[]).length,1);assert.match(html,/aria-label="Message this Matrix room"/);if(!extra.selection?.roomId)assert.match(html,/aria-label="Message room"/);else assert.doesNotMatch(html,/aria-label="Message room"/);
 }
 const cached=render({loading:false,error:'',accounts:[account]});assert.match(cached,/Team room/);assert.match(cached,/Room…/);assert.match(cached,/disabled="">Send/);
});

test('a selected recipient enables its composer without replacing the directory with an open chat',()=>{
 const html=render({loading:false,error:'',accounts:[account]},{recipientId:room.id,onRecipientChange:()=>{},draft:'Fixture draft',onSendMessage:()=>{},conversation:{accountKey:'one',room,state:'ready',messages:[],canSend:true,notice:'',error:'',sendState:'idle'}});
 assert.match(html,/>Matrix<\/h2>/);assert.match(html,/>Rooms<\/h3>/);assert.match(html,/aria-label="Message room"/);assert.match(html,/value="!one:x" selected/);assert.doesNotMatch(html,/Back to rooms|role="log"/);assert.doesNotMatch(html,/disabled="">Send/);
});

test('unavailable history can be cleared when messaging works, while a current crypto failure remains visible',()=>{
 const model={loading:false,error:'',accounts:[account]},selection={accountKey:'one',spaceId:null,roomId:room.id},conversation={accountKey:'one',room,state:'ready',messages:[{id:'$old',sender:'@alice:x',mine:true,at:1,body:'Unavailable fixture history',kind:'encrypted'}],unavailableHistoryCount:1,canSend:true,notice:'Some messages are unavailable on this device.',error:'',sendState:'idle'};
 const before=render(model,{selection,conversation,onClearUnavailableHistory:()=>{}});assert.match(before,/Clear unavailable history/);
 const after=render(model,{selection,conversation:{...conversation,messages:[],unavailableHistoryCount:0,notice:''},onClearUnavailableHistory:()=>{}});assert.doesNotMatch(after,/Unavailable fixture history|Clear unavailable history|messages are unavailable/);
 const failed=render(model,{selection,conversation:{...conversation,canSend:false,notice:'Current crypto store is unavailable.'},onClearUnavailableHistory:()=>{}});assert.match(failed,/Current crypto store is unavailable/);assert.doesNotMatch(failed,/Clear unavailable history/);
});
