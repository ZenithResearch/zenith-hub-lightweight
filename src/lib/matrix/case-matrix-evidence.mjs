/** Private original-event projection for Service Case response admission. */
import {createHash} from 'node:crypto';
import {check} from '../setup/catalog.mjs';

export const caseResponseType = 'org.zenith.frank.case_response.v1';
const megolm = 'm.megolm.v1.aes-sha2';
const roomPath = '/_matrix/client/v3/rooms/';
const invalid = 'matrix_chat_case_event_invalid';
const unavailable = 'matrix_chat_case_event_unavailable';
const unverified = 'matrix_chat_case_event_unverified';
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, char => '%'+char.charCodeAt(0).toString(16).toUpperCase());
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const identifier = (value, prefix) => typeof value === 'string' && value.startsWith(prefix)
  && value.length > 1 && value.length <= 512 && !/[\s\x00-\x1f\x7f]/.test(value);

async function requireJoinedAccount(client, session, room) {
  const who = await client.doRequest('GET', '/_matrix/client/v3/account/whoami');
  check(who, who?.user_id === session.userId && who?.device_id === session.deviceId, 'matrix_chat_account_changed');
  const membership = await client.doRequest('GET', room+'/state/m.room.member/'+encode(session.userId));
  check(membership, membership?.membership === 'join', 'matrix_chat_not_joined');
}

async function roomEncryption(client, room) {
  try {
    const state = await client.doRequest('GET', room+'/state/m.room.encryption');
    check(state, state?.algorithm === megolm, 'matrix_chat_encryption_unsupported');
    return true;
  } catch (error) {
    if (error.errcode === 'M_NOT_FOUND' && error.statusCode === 404) return false;
    throw error;
  }
}

function originalMessage(event, source) {
  check(event, object(event) && event.event_id === source.event_id
    && (!Object.hasOwn(event, 'room_id') || event.room_id === source.room_id)
    && identifier(event.sender, '@') && event.sender.includes(':')
    && Number.isSafeInteger(event.origin_server_ts) && event.origin_server_ts > 0
    && !Object.hasOwn(event, 'state_key') && (!Object.hasOwn(event, 'unsigned')
      || (object(event.unsigned) && !Object.hasOwn(event.unsigned, 'redacted_because'))), invalid);
}

async function decryptOriginal(machine, native, event, roomId) {
  check(machine, typeof machine?.decryptRoomEvent === 'function' && typeof machine.getDevice === 'function'
    && native?.ShieldColor?.None !== undefined && native?.ShieldStateCode?.None !== undefined, unavailable);
  let decoded;
  try {
    decoded = await machine.decryptRoomEvent(JSON.stringify({...event, room_id:roomId}), new native.RoomId(roomId));
  } catch (error) {
    check(error, false, unavailable);
  }
  const shield = decoded.shieldState(true), sender = decoded.sender, senderDevice = decoded.senderDevice;
  check(shield, shield?.color === native.ShieldColor.None && shield.code === native.ShieldStateCode.None
    && sender?.toString() === event.sender && senderDevice
    && Array.isArray(decoded.forwardingCurve25519KeyChain) && !decoded.forwardingCurve25519KeyChain.length, unverified);
  const currentDevice = await machine.getDevice(sender, senderDevice, 0);
  check(currentDevice, currentDevice?.isVerified() === true, unverified);
  return JSON.parse(decoded.event);
}

function caseContent(clear) {
  const content = clear?.content, relation = content?.['m.relates_to'];
  const response = content?.[caseResponseType], reply = relation?.['m.in_reply_to'];
  check(content, clear?.type === 'm.room.message' && !Object.hasOwn(clear, 'state_key')
    && object(content) && content.msgtype === caseResponseType && object(relation)
    && (!Object.hasOwn(relation, 'rel_type') || relation.rel_type === 'm.thread')
    && object(reply) && Object.keys(reply).length === 1 && identifier(reply.event_id, '$')
    && object(response) && Buffer.byteLength(JSON.stringify(response)) <= 8192, invalid);
  const replyRelation = {'m.in_reply_to':reply};
  if (relation.rel_type === 'm.thread') {
    check(relation, identifier(relation.event_id, '$'), invalid);
    replyRelation.rel_type = relation.rel_type;
    replyRelation.event_id = relation.event_id;
    if (typeof relation.is_falling_back === 'boolean') replyRelation.is_falling_back = relation.is_falling_back;
  }
  return {msgtype:caseResponseType, 'm.relates_to':replyRelation, [caseResponseType]:response};
}

export async function readAuthenticatedCaseEvent({client, machine, native, endpoint, session, sourceEvent}) {
  const homeserverId = 'urn:zenith:hub:homeserver:'+createHash('sha256').update(endpoint).digest('hex');
  check(sourceEvent, object(sourceEvent) && Object.keys(sourceEvent).length === 3
    && sourceEvent.homeserver_id === homeserverId && identifier(sourceEvent.room_id, '!')
    && identifier(sourceEvent.event_id, '$'), invalid);
  const roomId = sourceEvent.room_id, room = roomPath+encode(roomId);
  await requireJoinedAccount(client, session, room);
  const encrypted = await roomEncryption(client, room);
  const event = await client.doRequest('GET', room+'/event/'+encode(sourceEvent.event_id));
  originalMessage(event, sourceEvent);
  check(event, encrypted ? event.type === 'm.room.encrypted' && event.content?.algorithm === megolm
    : event.type === 'm.room.message', invalid);
  const clear = encrypted ? await decryptOriginal(machine, native, event, roomId) : event;
  const content = caseContent(clear);
  await requireJoinedAccount(client, session, room);
  return {homeserver_id:homeserverId, room_id:roomId, event:{
    event_id:event.event_id, room_id:roomId, sender:event.sender, origin_server_ts:event.origin_server_ts,
    type:'m.room.message', content,
  }};
}
