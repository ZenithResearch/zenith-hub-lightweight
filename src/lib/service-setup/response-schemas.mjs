import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import path from 'node:path';
import {executeOwned} from '../owned-process.mjs';
import {bytes, safeDirectory} from '../requests/cutover-backup.mjs';
import {checkWitness, metadataWitness} from '../objects/file-witness.mjs';

const limit = 128 * 1024;
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const absolute = value => typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value
  && !value.includes('\0');
const closed = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const fail = (code, status) => { throw Object.assign(Error(code), {code, status}); };
const identities = ['store_id', 'dataset_epoch', 'activation_id'];

export async function responseSchemaSetup(action, env = process.env, run = executeOwned) {
  const config = env.ZENITH_RESPONSE_SCHEMA_SETUP_PROFILE;
  const configurationSha256 = env.ZENITH_RESPONSE_SCHEMA_SETUP_SHA256;
  if (!absolute(config) || !sha(configurationSha256)) fail('response_schema_setup_unavailable', 503);

  const operation = action?.operation;
  const inputFields = {status: [], stage: ['definition', 'baseSha256', 'keepOutstanding'], apply: ['reviewId']};
  if (!Object.hasOwn(inputFields, operation) || !closed(action, ['operation', ...inputFields[operation]])) {
    fail('invalid_response_schema_action', 400);
  }
  if (operation === 'stage' && (typeof action.definition !== 'string' || !action.definition
    || Buffer.byteLength(action.definition, 'utf8') > limit || typeof action.keepOutstanding !== 'boolean'
    || action.baseSha256 !== null && !sha(action.baseSha256)) || operation === 'apply' && !sha(action.reviewId)) {
    fail('invalid_response_schema_action', 400);
  }

  await safeDirectory(path.dirname(config));
  const configWitness = await metadataWitness(config);
  const raw = await bytes(config, {limit: 131072});
  if (createHash('sha256').update(raw).digest('hex') !== configurationSha256) fail('response_schema_setup_unavailable', 503);
  const selected = JSON.parse(raw);
  if (!closed(selected, ['schema', 'store', 'database', 'objects', 'registryRoot', 'python', 'softwareWitness'])
    || selected.schema !== 'zenith.service-response-schema-setup.v1' || !closed(selected.store, identities)
    || !identities.every(key => uuid(selected.store[key]))
    || !['database', 'objects', 'registryRoot', 'python'].every(key => absolute(selected[key]))
    || !Array.isArray(selected.softwareWitness?.files) || !selected.softwareWitness.files.length
    || selected.softwareWitness.files.length > 10000) fail('response_schema_setup_unavailable', 503);
  const witness = {...selected.softwareWitness, files: [...selected.softwareWitness.files, configWitness]};

  const args = ['-I', '-B', '-m', 'service_management.guarded_admin', '--database', selected.database,
    '--objects', selected.objects, `response-schema-${operation}`, '--registry-root', selected.registryRoot,
    '--service-store', JSON.stringify(selected.store), '--machine'];
  if (operation === 'stage') {
    if (action.baseSha256) args.push('--base-sha256', action.baseSha256);
    if (!action.keepOutstanding) args.push('--revoke-outstanding');
  }
  if (operation === 'apply') args.push('--review-id', action.reviewId);
  await checkWitness(witness);
  let value;
  try {
    const reply = await run(selected.python, args, {cwd: path.dirname(config), env: {}, timeout: 10000,
      maxInput: limit, maxBuffer: 1024 * 1024, ...(operation === 'stage' ? {input: action.definition} : {})});
    value = JSON.parse(reply.stdout);
  } catch {
    fail(operation === 'apply' ? 'response_schema_selection_unconfirmed' : 'response_schema_setup_unavailable', 503);
  } finally {
    await checkWitness(witness);
  }
  if (closed(value, ['error'])) {
    if (value.error === 'version_conflict') fail('response_schema_selection_changed', 409);
    if (value.error === 'invalid_matrix_response_registry' || value.error === 'invalid_semantic_content') {
      fail('invalid_response_schema_definition', 400);
    }
    fail('response_schema_setup_unavailable', 503);
  }
  if (!equal(value?.service_store, selected.store)) fail('response_schema_setup_unavailable', 503);
  return value;
}
