import {isDeepStrictEqual as equal} from 'node:util';
import {sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';

const prefix = 'cases:matrix-source:';
const schema = 'zenith.hub-case-matrix-source.v1';
const handled = new Set(['pending', 'response', 'rejected']);
const keyFor = digest => prefix + digest;
const readValue = (read, key) => read.state.documents.find(document => document.key === key)?.value;
const fail = code => {throw Object.assign(Error(code), {code, status:409});};

export function caseMatrixSourceClaim(read, sourceSha256) {
  return readValue(read, keyFor(sourceSha256));
}

export function guardCaseMatrixRequest(read, sourceSha256) {
  if (caseMatrixSourceClaim(read, sourceSha256)) fail('intake_case_response_classified');
}

export function pendingCaseMatrixSources(read, receiver) {
  return read.state.documents.filter(({key,value}) => key.startsWith(prefix) && value.schema === schema
    && equal(value.receiver, receiver) && value.classification.kind !== 'rejected' && !value.artifactRef)
    .map(({value}) => value).sort((a,b) => a.observedAt-b.observedAt || a.sourceSha256.localeCompare(b.sourceSha256));
}

// Classify before the Matrix page advances. The pure update also excludes a
// concurrent Request claim or rejection for this exact Matrix event.
export async function retainCaseMatrixClassification(repo, {identity,classification,event,receiver,guard}) {
  const {sourceEvent, result: _result, ...details} = classification;
  if (!handled.has(details.kind) || !equal([sourceEvent?.homeserverId,sourceEvent?.roomId,sourceEvent?.eventId],identity.tuple)
      || (event && event.event_id !== sourceEvent.eventId)) fail('case_matrix_source_changed');
  const key = keyFor(identity.sha256), eventSha256 = event && sha256(stableJSON(event));
  return repo.update((read,compiler) => {
    guard(read);
    const prior = readValue(read,key), request = readValue(read,identity.key);
    const rejection = readValue(read,'requests:rejection:'+identity.sha256);
    if (prior && (request || rejection)) fail('case_matrix_classification_conflict');
    if (request || rejection) return null;
    if (prior) {
      if (prior.schema !== schema || !equal(prior.receiver,receiver)
          || (eventSha256 && prior.eventSha256 !== eventSha256) || !equal(prior.classification.sourceEvent,sourceEvent)) {
        fail('case_matrix_source_changed');
      }
      if (prior.classification.kind !== 'pending' || details.kind === 'pending') return prior;
      if (details.correlationId && details.correlationId !== prior.classification.correlationId) fail('case_matrix_dispatch_changed');
    }
    const record = {schema, sourceSha256:identity.sha256, receiver:structuredClone(receiver),
      observedAt:prior?.observedAt ?? repo.app.clock(), eventSha256:prior?.eventSha256 ?? eventSha256,
      classification:structuredClone({...details,sourceEvent}),
      ...(details.kind === 'pending' ? {event:structuredClone(event)} : {})};
    compiler.document(key,'application',record);
    return record;
  });
}

export async function retainCaseMatrixCommand(repo,{record,command,guard}) {
  return repo.update((read,compiler) => {
    guard(read);
    const key = keyFor(record.sourceSha256), current = readValue(read,key);
    if (!current || current.schema !== schema || current.classification.kind !== 'response'
        || !equal(current.receiver,record.receiver) || !equal(current.classification,record.classification)) {
      fail('case_matrix_source_changed');
    }
    if (current.command) return {record:current, original:false};
    const prepared = {...current,command:structuredClone(command)};
    compiler.document(key,'application',prepared);
    return {record:prepared, original:true};
  });
}

export async function retainCaseMatrixReceipt(repo,{record,artifactRef,guard}) {
  return repo.update((read,compiler) => {
    guard(read);
    const key = keyFor(record.sourceSha256), current = readValue(read,key);
    if (!current || !equal(current.receiver,record.receiver) || !equal(current.command,record.command)
        || !equal(current.classification,record.classification)) fail('case_matrix_source_changed');
    if (current.artifactRef) {
      if (!equal(current.artifactRef,artifactRef)) fail('case_matrix_receipt_changed');
      return current;
    }
    const committed = {...current,artifactRef:structuredClone(artifactRef)};
    compiler.document(key,'application',committed);
    return committed;
  });
}
