import test from 'node:test';
import assert from 'node:assert/strict';
import {cardsForMessages} from '../../src/lib/requests/message-cards.mjs';
import {projectMessages} from '../../src/lib/matrix/conversations.mjs';
import {conversationSnapshot} from '../../src/lib/hub/conversation-view.mjs';
const roomId='!requests:example.org',endpoint='https://matrix.example.org',ref={objectId:'urn:request:1',objectRevision:1};
const event={event_id:'$one',sender:'@bot:example.org',type:'m.room.message',origin_server_ts:50,content:{msgtype:'m.text',body:'Website request\n<unsafe> company details'}};
const record={id:'request-1',state:'received',source:{roomId,eventId:'$one',sender:event.sender,at:50},command:{payload:{summary:'Website request',details:event.content.body}},receivedAt:'2026-11-30T10:00:00Z',objectVersion:ref};
const inboxRef={objectId:'urn:inbox:1',objectRevision:1};
const documents=[{key:'requests:room:one',value:{inboxRef,homeserverId:'urn:homeserver:one',roomId,endpoint}},{key:'requests:source:one',value:{recordId:record.id,state:'received',inboxRef,source:{homeserverId:'urn:homeserver:one'}}},{key:'requests:inbox-view:one',value:{inboxRef,label:'Requests'}}];
const cards=(extra={})=>cardsForMessages({records:[structuredClone(record)],documents:structuredClone(documents),events:[structuredClone(event)],roomId,endpoint,...extra});
test('admitted exact source renders a local Request card without sender-provided authority',()=>{
 const forged={...event,content:{...event.content,'ca.zenith-research.request':{id:'forged',status:'closed'}}};
 const c=cards({events:[forged]}),messages=projectMessages([forged],event.sender,c);
 assert.equal(messages[0].requestCard.id,record.id);assert.equal(messages[0].requestCard.objectVersion.objectRevision,1);assert.equal(messages[0].requestCard.status,undefined);
 assert.equal(projectMessages([forged],event.sender)[0].requestCard,undefined);
});
test('wrong server, room, event, sender, time or body never acquires a receipt card',()=>{
 for(const change of [{endpoint:'https://other.example.org'},{roomId:'!other:example.org'},...['event_id','sender','origin_server_ts','content'].map(k=>({events:[{...event,[k]:k==='origin_server_ts'?51:k==='content'?{msgtype:'m.text',body:'Changed'}:'other'}]}))])assert.equal(cards(change).size,0);
 assert.equal(cards({records:[{...record,state:'pending'}]}).size,0);
 assert.equal(cards({records:[{...record,sourceChanged:true}]}).size,0);
 assert.equal(cards({records:[record,structuredClone(record)]}).size,0);
});
test('edits, redaction and missing local lookup fall back to ordinary messages',()=>{
 const edit={event_id:'$edit',sender:event.sender,type:'m.room.message',origin_server_ts:51,content:{'m.relates_to':{rel_type:'m.replace',event_id:'$one'},'m.new_content':event.content}};
 const redaction={type:'m.room.redaction',redacts:'$one'};
 assert.equal(cards({events:[{...event,room_id:'!other:example.org'}]}).size,0);
 assert.equal(cards({events:[{...event,unsigned:{'m.relations':{'m.replace':{event_id:'$elsewhere'}}}}]}).size,0);
 for(const other of [edit,redaction])assert.equal(cards({events:[event,other]}).size,0);
 assert.equal(projectMessages([event,edit],event.sender,cards())[0].requestCard,undefined);
 assert.equal(projectMessages([event,redaction],event.sender,cards())[0].requestCard,undefined);
});
test('old clients retain text; malformed optional card does not blank chat',()=>{
 const target={instanceId:'matrix',roomId,userId:'@gabriel:example.org',deviceId:'HUB'},message=projectMessages([event],target.userId,cards())[0];
 const payload={schema:'zenith.hub-matrix-conversation.v1',...target,binding:'a'.repeat(64),canSend:true,encrypted:true,observedAt:'2026-11-30T10:00:00Z',messages:[message]};
 assert.equal(conversationSnapshot(payload,target).messages[0].requestCard.id,record.id);
 for(const requestCard of [{...message.requestCard,body:'forged'}, {...message.requestCard,objectVersion:{...ref,objectRevision:0}}, {...message.requestCard,title:'x'.repeat(201)}])assert.equal(conversationSnapshot({...payload,messages:[{...message,requestCard}]},target).messages[0].requestCard,undefined);
 assert.equal(conversationSnapshot({...payload,messages:projectMessages([event],target.userId)},target).messages[0].body,event.content.body);
});

test('legacy receipt matching uses the exact endpoint/account binding and never invents room objects',()=>{
 const source={...record.source,instanceId:'matrix-old',accountKey:'bound-account'};
 const receiver={instanceId:'matrix-old',accountKey:'bound-account',roomId};
 const docs=[{key:'requests:receiver',value:receiver}];
 assert.equal(cards({records:[{...record,source}],documents:docs,accountKey:'bound-account'}).size,1);
 assert.equal(cards({records:[{...record,source}],documents:docs,accountKey:'other-account'}).size,0);
 assert.equal(cards({records:[{...record,source}],documents:[...docs,{key:'requests:legacy-migration',value:{}}],accountKey:'bound-account'}).size,0);
});
