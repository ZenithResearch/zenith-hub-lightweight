/** Read-only presentation: a sender cannot claim local intake or Service authority. */
import {applicationForRoot} from '../application/owner.mjs';
import {validateIntake} from './schema.mjs';
import {validateLegacyRequestProjection} from './contracts.mjs';
import {sourceContentDigest} from './documents.mjs';
const canonicalEndpoint=value=>{try{return new URL(value).href.replace(/\/$/,'');}catch{return null;}};
/** Input records must already have passed repository and exact Request projection validation. */
export function cardsForMessages({records,documents,endpoint,accountKey,roomId,events}) {
 const base=canonicalEndpoint(endpoint),cards=new Map(),ambiguous=new Set();if(!base)return cards;
 const value=key=>documents.find(d=>d.key===key)?.value;
 const rooms=documents.filter(d=>d.key.startsWith('requests:room:')).map(d=>d.value);
 const claims=documents.filter(d=>d.key.startsWith('requests:source:')).map(d=>d.value);
 const legacy=value('requests:receiver'),migration=value('requests:legacy-migration');
 for(const record of records){
  if(record.state!=='received'||record.sourceChanged||!record.objectVersion||record.source.roomId!==roomId)continue;
  const claim=claims.find(c=>c.recordId===record.id&&c.state==='received');
  const room=claim&&rooms.find(r=>r.inboxRef.objectId===claim.inboxRef.objectId&&r.homeserverId===claim.source.homeserverId&&r.roomId===roomId);
  const bound=room?canonicalEndpoint(room.endpoint)===base:!migration&&legacy&&legacy.instanceId===record.source.instanceId&&legacy.accountKey===record.source.accountKey&&legacy.roomId===roomId&&legacy.accountKey===accountKey;
  if(!bound)continue;
  const event=events.find(e=>e?.event_id===record.source.eventId);
  if(!event||event.type!=='m.room.message'||event.room_id&&event.room_id!==roomId||event.unsigned?.redacted_because||event.unsigned?.['m.relations']?.['m.replace']||event.content?.msgtype!=='m.text'||typeof event.content.body!=='string'||event.content.body.length>16000)continue;
  if(event.sender!==record.source.sender||event.origin_server_ts!==record.source.at||sourceContentDigest({...record,source:{...record.source,sender:event.sender,at:event.origin_server_ts},command:{payload:{details:event.content.body}}})!==sourceContentDigest(record))continue;
  // An edit or redaction makes this event a normal message, including same-body edits.
  if(events.some(e=>e?.type==='m.room.redaction'&&(e.redacts||e.content?.redacts)===event.event_id||e?.sender===event.sender&&e.content?.['m.relates_to']?.rel_type==='m.replace'&&e.content['m.relates_to'].event_id===event.event_id))continue;
  if(cards.has(event.event_id)||ambiguous.has(event.event_id)){cards.delete(event.event_id);ambiguous.add(event.event_id);continue;}
  const view=room&&documents.find(d=>d.key.startsWith('requests:inbox-view:')&&d.value.inboxRef.objectId===room.inboxRef.objectId)?.value;
  cards.set(event.event_id,{id:record.id,title:record.command.payload.summary,body:record.command.payload.details,receivedAt:record.receivedAt,objectVersion:record.objectVersion,...(view?.label?{inboxLabel:view.label}:{})});
 }
 return cards;
}
export async function receivedMessageCards({root,endpoint,accountKey,roomId,events}) {
 const app=await applicationForRoot(root),read=await app.repository.applicationState({scope:'application'});
 const wanted=new Set(events.map(e=>e?.event_id));
 const records=read.state.documents.filter(d=>d.key.startsWith('requests:record:')&&d.kind==='application'&&wanted.has(d.value?.source?.eventId)).map(d=>{
  const record=validateIntake('receipt',d.value);
  if(record.state==='received')validateLegacyRequestProjection(record,read.validation.entries.get(record.objectVersion?.objectId+'|'+record.objectVersion?.objectRevision),app.repository.registry);
  return record;
 });
 return cardsForMessages({records,documents:read.state.documents,endpoint,accountKey,roomId,events});
}
