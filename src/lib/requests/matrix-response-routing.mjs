/** Route an authenticated Matrix source through the private Service Case port. */
import {isDeepStrictEqual as equal} from 'node:util';
import {sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {sourceIdentity} from './contracts.mjs';
import {classifyMatrixCaseResponse} from './matrix-response-classification.mjs';
import {caseMatrixSourceClaim,pendingCaseMatrixSources,retainCaseMatrixClassification,
  retainCaseMatrixCommand,retainCaseMatrixReceipt} from './matrix-response-ledger.mjs';

const responseType = 'org.zenith.frank.case_response.v1';
const operation = 'case.matrix.response.record';
const sourceSchema = 'urn:service-management:source-evidence:v1';
const serviceTerms = 'https://zenith-research.ca/ontology/terms/';
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const fail = code => {throw Object.assign(Error(code), {code, status:409});};
const lookup = (read,key) => read.state.documents.find(document => document.key === key)?.value;
const pick = (object,keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(object,key)).map(key => [key,object[key]]));
const sourceFor = (receiver,eventId) => ({homeserverId:receiver.homeserverId,roomId:receiver.roomId,eventId});

export function caseMatrixReceiverIdentity(config) {
  return pick(config,['id','inboxId','activationId','homeserverId','roomId','instanceId','binding','accountKey','userId','deviceId','admission']);
}

// Preserve only the outer envelope and protocol fields. The display body and
// mutable homeserver metadata are neither replay selectors nor durable evidence.
function projectEvent(source,event) {
  const content = pick(event.content ?? {},['msgtype',responseType]);
  const relation = event.content?.['m.relates_to'];
  if (relation && typeof relation === 'object' && !Array.isArray(relation)) {
    content['m.relates_to'] = pick(relation,['rel_type','event_id','is_falling_back','m.in_reply_to']);
  }
  return {...pick(event,['event_id','type','sender','origin_server_ts']),room_id:source.roomId,content};
}

function exactSource(value) {
  return {homeserver_id:value.homeserverId,room_id:value.roomId,event_id:value.eventId};
}

function ownerRef(ref,storeId,kind) {
  return ref?.schema === 'service.object-ref.v1' && ref.store_id === storeId
    && ref.object_type === serviceTerms+kind
    && typeof ref.sha256 === 'string' && /^[a-f0-9]{64}$/.test(ref.sha256);
}

function validStore(store) {
  return store && Object.keys(store).length === 2 && uuid(store.store_id) && uuid(store.dataset_epoch);
}

function originalCommand(record,prepared) {
  const {caseRef,requestVersion,policyRef,deliveryRef,expectedStore} = prepared || {};
  const storeId = expectedStore?.store_id;
  if (!validStore(expectedStore)
      || !positive(requestVersion) || !positive(caseRef?.canonical_version) || caseRef.canonical_id !== record.classification.caseId
      || !ownerRef(caseRef,storeId,'Case') || ![policyRef,deliveryRef].every(ref => ownerRef(ref,storeId,'Artifact'))) {
    fail('case_matrix_service_scope_changed');
  }
  return {schema:'service.command.v2', request_id:'hub-case-response-'+record.sourceSha256, operation,
    expected_store:structuredClone(expectedStore),resource:{kind:'Case',id:caseRef.canonical_id},expected_version:caseRef.canonical_version,
    payload:{request_version:requestVersion,policy_ref:structuredClone(policyRef),delivery_ref:structuredClone(deliveryRef),
      source_event:exactSource(record.classification.sourceEvent)}};
}

function checkedOriginal(record) {
  const command = record.command, payload = command?.payload;
  if (command?.schema !== 'service.command.v2' || command.operation !== operation || Object.keys(command).length !== 7
      || command.request_id !== 'hub-case-response-'+record.sourceSha256 || !positive(command.expected_version)
      || !equal(command.resource,{kind:'Case',id:record.classification.caseId}) || !validStore(command.expected_store)
      || !payload || Object.keys(payload).length !== 4 || !positive(payload.request_version)
      || ![payload.policy_ref,payload.delivery_ref].every(ref => ownerRef(ref,command.expected_store.store_id,'Artifact'))
      || !equal(payload.source_event,exactSource(record.classification.sourceEvent))) fail('case_matrix_original_changed');
  return command;
}

function committedArtifact(command,result) {
  const artifact = result?.artifact_ref;
  const source = command.payload.source_event;
  const artifactId = 'case-matrix-event-'+sha256(stableJSON([source.homeserver_id,source.room_id,source.event_id])).slice(0,48);
  if (result?.schema !== 'service.result.v2' || result.operation !== operation || result.request_id !== command.request_id
      || result.case?.id !== command.resource.id || result.authority?.mode !== 'verified_call'
      || artifact?.schema_id !== sourceSchema || artifact.canonical_id !== artifactId
      || !ownerRef(artifact,command.expected_store.store_id,'Artifact')) fail('case_matrix_receipt_changed');
  return artifact;
}

/**
 * The owner supplies current dispatch/binding reads, the authenticated exact
 * Matrix read and a narrowly scoped Service producer. `recoverOriginal` must
 * run command.result.get for the original command. It returns null only for
 * the owner's definitive absence, and throws on an uncertain read.
 */
export function createCaseMatrixResponseRouter(port) {
  const required = ['findDispatch','findBinding','validateResult','readAuthenticatedEvent','prepare','submitOriginal','recoverOriginal'];
  if (!required.every(key => typeof port?.[key] === 'function')) throw new TypeError('Complete private Case response ports required');
  const offsets = new Map();

  function classify(receiver,event,now) {
    return classifyMatrixCaseResponse({source:receiver,event,now,
      findDispatch:selector => port.findDispatch({receiver, ...selector}),
      findBinding:(ref,selector) => port.findBinding({receiver,ref,...selector}),
      validateResult:(pin,result) => port.validateResult({receiver,pin,result})});
  }

  async function verifyOriginal(receiver,record,clock) {
    const source = record.classification.sourceEvent, sourceEvent = exactSource(source);
    const original = await port.readAuthenticatedEvent({receiver,sourceEvent});
    if (original?.homeserver_id !== sourceEvent.homeserver_id || original.room_id !== sourceEvent.room_id
        || original.event?.room_id !== sourceEvent.room_id || original.event.event_id !== sourceEvent.event_id) {
      fail('case_matrix_source_changed');
    }
    if (sha256(stableJSON(projectEvent(source,original.event))) !== record.eventSha256) fail('case_matrix_source_changed');
    const {result: _result, ...classification} = await classify(receiver,original.event,clock());
    if (!equal(classification,record.classification)) fail('case_matrix_dispatch_changed');
  }

  async function publish(repo,receiver,record,guard,ensureCurrent,clock) {
    const identity = await sourceIdentity(record.classification.sourceEvent);
    if (identity.sha256 !== record.sourceSha256) fail('case_matrix_source_changed');
    if (record.classification.kind === 'pending') {
      let classification = await classify(receiver,record.event,clock());
      if (classification.kind === 'ordinary' || classification.kind === 'ignored') {
        classification = {kind:'rejected',sourceEvent:record.classification.sourceEvent,reason:'dispatch_not_current'};
      }
      record = await retainCaseMatrixClassification(repo,{identity,classification,event:record.event,receiver,guard});
    }
    if (record?.classification.kind !== 'response') return;
    let original = false;
    if (!record.command) {
      await verifyOriginal(receiver,record,clock);
      const prepared = await port.prepare({receiver,classification:record.classification});
      ({record,original} = await retainCaseMatrixCommand(repo,{record,command:originalCommand(record,prepared),guard}));
    }
    if (record.artifactRef) return;
    const command = checkedOriginal(record);
    await ensureCurrent();
    let result = original ? null : await port.recoverOriginal({receiver,command:structuredClone(command)});
    // Null is an authenticated owner observation of no committed result for the
    // exact original. Uncertain lookups must fail and cannot trigger a send.
    if (result === null) {
      if (!original) await verifyOriginal(receiver,record,clock);
      await ensureCurrent();
      result = await port.submitOriginal({receiver,command:structuredClone(command)});
    }
    const artifactRef = committedArtifact(command,result);
    await retainCaseMatrixReceipt(repo,{record,artifactRef,guard});
  }

  return {
    async route(repo,config,event,{guard,clock}) {
      const receiver = caseMatrixReceiverIdentity(config);
      const source = sourceFor(receiver,event.event_id);
      let identity;
      try {identity = await sourceIdentity(source);} catch {return false;}
      const read = await repo.read();
      if (caseMatrixSourceClaim(read,identity.sha256)) return true;
      if (lookup(read,identity.key) || lookup(read,'requests:rejection:'+identity.sha256)) return false;
      const classification = await classify(receiver,event,clock());
      if (classification.kind === 'ordinary' || classification.kind === 'ignored') return false;
      return !!await retainCaseMatrixClassification(repo,{identity,classification,event:projectEvent(source,event),receiver,guard});
    },
    async retry(repo,config,{guard,ensureCurrent,clock}) {
      const receiver = caseMatrixReceiverIdentity(config), key = receiver.inboxId;
      const pending = pendingCaseMatrixSources(await repo.read(),receiver);
      if (!pending.length) {offsets.delete(key);return;}
      const offset = (offsets.get(key) || 0) % pending.length, count = Math.min(10,pending.length);
      offsets.set(key,(offset+count)%pending.length);
      for (let index=0;index<count;index++) {
        try {await publish(repo,receiver,pending[(offset+index)%pending.length],guard,ensureCurrent,clock);}
        catch { /* The original selector remains durable. Other sources and the room cursor can progress. */ }
      }
    },
  };
}
