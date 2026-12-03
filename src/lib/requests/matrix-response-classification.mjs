import {isDeepStrictEqual} from 'node:util';

// This port consumes only homeserver events from the authenticated Matrix reader.
// Treat its output as ingress classification. Service still admits the evidence.
const responseType = 'org.zenith.frank.case_response.v1';
const responseSchema = 'frank.case-dispatch-response.v1';
const token = (value, prefix) => typeof value === 'string' && value.startsWith(prefix)
  && value.length > prefix.length && value.length <= 512 && !/[\s\x00-\x1f\x7f]/u.test(value);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const correlation = value => typeof value === 'string' && /^case-response-[a-f0-9]{64}$/.test(value);
const closed = (value, keys) => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const same = isDeepStrictEqual;
const ordinary = Object.freeze({kind: 'ordinary'});
const ignored = Object.freeze({kind: 'ignored'});

function resultPayload(event) {
  const response = event.content?.[responseType];
  if (!closed(response, ['schema', 'correlation_id', 'case_id', 'release_id', 'plan_sha256',
    'node_id', 'route_id', 'result']) || response.schema !== responseSchema
    || !correlation(response.correlation_id) || !digest(response.plan_sha256)) return null;
  try {
    return Buffer.byteLength(JSON.stringify(response), 'utf8') <= 8192 ? response : null;
  } catch {
    return null;
  }
}

export async function classifyMatrixCaseResponse({source, event, findDispatch, findBinding, validateResult, now}) {
  if (event.type !== 'm.room.message' || event.state_key !== undefined || event.unsigned?.redacted_because
    || event.content?.['m.relates_to']?.rel_type === 'm.replace') return ignored;
  if (!token(event.event_id, '$') || !token(event.sender, '@') || !token(source.roomId, '!')
    || typeof source.homeserverId !== 'string' || event.room_id !== undefined && event.room_id !== source.roomId) return ignored;

  const sourceEvent = {homeserverId: source.homeserverId, roomId: source.roomId, eventId: event.event_id};
  const reply = event.content?.['m.relates_to']?.['m.in_reply_to']?.event_id;
  const deliveryEventId = token(reply, '$') ? reply : null;
  const typed = event.content?.msgtype === responseType;
  if (!typed && !deliveryEventId) return ordinary;

  const body = resultPayload(event);
  const {routeSelected, intent} = await findDispatch({sourceEvent, deliveryEventId,
    correlationId: typed && body ? body.correlation_id : null});
  // A nested field in ordinary m.text never reserves an unrelated inbound event.
  const exactReply = deliveryEventId !== null && intent?.deliveryEventId === deliveryEventId;
  if (!exactReply && !(typed && routeSelected)) return ordinary;
  const rejected = reason => ({kind: 'rejected', sourceEvent, reason});
  if (!intent) return rejected('unknown_dispatch');
  if (!typed) return rejected('invalid_response_type');
  const relation = event.content?.['m.relates_to'];
  if (!deliveryEventId || (relation.rel_type !== undefined && relation.rel_type !== 'm.thread')) return rejected('invalid_relation');
  if (intent.homeserverId !== sourceEvent.homeserverId || intent.roomId !== sourceEvent.roomId) return rejected('wrong_room');
  if (!body || !same([body.correlation_id, body.case_id, body.release_id, body.plan_sha256, body.node_id, body.route_id],
    [intent.correlationId, intent.caseId, intent.releaseId, intent.planRef.sha256, intent.nodeId, intent.routeId])) {
    return rejected('invalid_correlation');
  }
  if (intent.deliveryEventId === null) return {kind: 'pending', sourceEvent, correlationId: intent.correlationId};
  if (!exactReply) return rejected('wrong_delivery');

  const binding = await findBinding(intent.senderBindingRef,{sourceEvent,deliveryEventId,correlationId:intent.correlationId});
  if (!binding || !same(binding.ref, intent.senderBindingRef) || binding.revoked
    || !same(binding.directoryRef, intent.directoryRef) || binding.routeId !== intent.routeId
    || !same(binding.entity, intent.entity) || !same(binding.responseSchema, intent.responseSchema)
    || binding.homeserverId !== sourceEvent.homeserverId || binding.roomId !== sourceEvent.roomId
    || binding.matrixUserId !== event.sender || !Number.isSafeInteger(now) || !Number.isSafeInteger(event.origin_server_ts)
    || !(binding.startsAt <= now && now < binding.endsAt)
    || !(binding.startsAt <= event.origin_server_ts && event.origin_server_ts <= now)) return rejected('sender_not_admitted');
  if (await validateResult(intent.responseSchema, body.result) !== true) return rejected('invalid_result');

  return {kind: 'response', sourceEvent, sender: event.sender, deliveryEventId,
    correlationId: intent.correlationId, caseId: intent.caseId, releaseId: intent.releaseId,
    planRef: structuredClone(intent.planRef), nodeId: intent.nodeId, routeId: intent.routeId,
    senderBindingRef: structuredClone(binding.ref), result: structuredClone(body.result)};
}
