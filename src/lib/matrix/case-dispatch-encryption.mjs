/** Private encryption capability for one owner-reviewed Frank Case intent. */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {check} from '../setup/catalog.mjs';

const messageType = 'org.zenith.frank.case_dispatch.v1';
const megolm = 'm.megolm.v1.aes-sha2';
const invalid = 'matrix_chat_case_encryption_invalid';
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const token = (value,max) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\s\x00-\x1f\x7f]/u.test(value);
const closed = (value,keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value,key));
const accountFields = ['integration_id','homeserver','homeserver_id','account_id','device_id'];
const routeFields = ['route_id','directory_ref','sender_binding_ref','matrix_user_id','room_id','homeserver_id',
  'response_schema','starts_at_ms','ends_at_ms'];
const metaFields = ['delivery_id','correlation_id','case_id','release_id','plan_sha256','node_id','route_id','response_schema'];

export function checkedCaseEncryptionSelection(value,now=Date.now()) {
  check(value,closed(value,['account','route','transaction_id','intent_sha256','content']),invalid);
  const {account,route,transaction_id,intent_sha256,content} = value;
  check(account,closed(account,accountFields) && accountFields.every(key => token(account[key],4096))
    && account.account_id.startsWith('@') && account.account_id.includes(':'),invalid);
  check(route,closed(route,routeFields) && route.homeserver_id === account.homeserver_id
    && token(route.room_id,512) && route.room_id.startsWith('!')
    && token(route.matrix_user_id,1024) && route.matrix_user_id.startsWith('@') && route.matrix_user_id.includes(':')
    && hash(route.directory_ref?.sha256) && hash(route.sender_binding_ref?.sha256)
    && closed(route.response_schema,['id','sha256']) && token(route.response_schema.id,4096) && hash(route.response_schema.sha256)
    && Number.isSafeInteger(route.starts_at_ms) && route.starts_at_ms > 0 && Number.isSafeInteger(route.ends_at_ms)
    && route.starts_at_ms <= now && now < route.ends_at_ms,invalid);
  check(content,typeof transaction_id === 'string' && /^case-delivery-[a-f0-9]{64}$/.test(transaction_id)
    && hash(intent_sha256) && closed(content,['msgtype','body',messageType]) && content.msgtype === messageType
    && typeof content.body === 'string' && content.body.length > 0 && content.body.length <= 65_536
    && [...content.body].length <= 32_768 && content.body.isWellFormed() && !content.body.includes('\0'),invalid);
  const meta = content[messageType];
  check(meta,closed(meta,metaFields) && meta.delivery_id === transaction_id
    && meta.correlation_id === 'case-response-'+sha(JSON.stringify(transaction_id))
    && ['case_id','release_id','node_id','route_id'].every(key => token(meta[key],128))
    && hash(meta.plan_sha256) && meta.route_id === route.route_id && equal(meta.response_schema,route.response_schema),invalid);
  return value;
}

export function checkManagedCaseAccount(account,endpoint,session) {
  check(account,account.homeserver === endpoint && account.homeserver_id === 'urn:zenith:hub:homeserver:'+sha(endpoint)
    && account.account_id === session.userId && account.device_id === session.deviceId,'matrix_chat_account_changed');
}

export function checkedCaseCiphertext(content,deviceId) {
  check(content,closed(content,['algorithm','ciphertext','device_id','sender_key','session_id'])
    && content.algorithm === megolm && content.device_id === deviceId && token(content.ciphertext,196_608)
    && token(content.sender_key,256) && token(content.session_id,256),'matrix_chat_case_encryption_failed');
  return content;
}

/** The owner resolves retained intent and connection independently of caller content. */
export function createCaseMatrixEncryptionProvider({matrix,resolveReviewedIntent,clock=Date.now}) {
  if(typeof matrix?.encryptCase!=='function'||typeof resolveReviewedIntent!=='function') throw new TypeError('Managed Matrix and reviewed intent ports required');
  return {async encrypt(selection){
    const original = checkedCaseEncryptionSelection(structuredClone(selection),clock());
    const {account,route,transaction_id,intent_sha256} = original;
    async function reviewed() {
      const value = await resolveReviewedIntent({transaction_id,intent_sha256});
      check(value,value && equal(value.selection,original) && value.connection?.roomId===route.room_id
        && value.connection.homeserverId===account.homeserver_id && value.connection.userId===account.account_id
        && value.connection.deviceId===account.device_id,'matrix_chat_case_encryption_unreviewed');
      checkedCaseEncryptionSelection(original,clock());
      return structuredClone(value.connection);
    }
    const connection = await reviewed();
    async function authorize() {
      check(connection,equal(await reviewed(),connection),'matrix_chat_case_encryption_unreviewed');
    }
    const ciphertext = await matrix.encryptCase(connection,original,authorize);
    await authorize();
    return {account,room_id:route.room_id,transaction_id,intent_sha256,
      ciphertext:checkedCaseCiphertext(ciphertext,account.device_id)};
  }};
}
