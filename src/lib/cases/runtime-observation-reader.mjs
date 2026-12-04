/** Private server reader for the Runtime owner's redacted observation ports. */
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {checkWitness} from '../objects/file-witness.mjs';
import {run} from '../requests/service.mjs';
import {ownerIdentityQuery, ownerStoreTuple, validateOwnerInfo} from './owner-protocol.mjs';
import {caseViewScope} from './view-cache.mjs';

export const runtimeObservationBridge = path.resolve('profiles/cases/runtime_observation.py');
const bridge=runtimeObservationBridge;
const operations = new Set(['version.graph', 'run.observation']);
const storeFields = ['store_id', 'dataset_epoch', 'activation_id'];
const pinFields = ['process_id', 'process_version', 'compilation_hash'];
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}(?![\s\S])/.test(value);
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}(?![\s\S])/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}(?![\s\S])/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export class RuntimeObservationError extends Error {
  constructor(state, observedAt) {
    super('Runtime observation is ' + state + '.');
    this.name = 'RuntimeObservationError';
    this.state = state;
    this.code = 'runtime_observation_' + state.replace('-', '_');
    if (observedAt !== undefined) this.observedAt = observedAt;
  }
}

function runtimeFailure(error) {
  if (error instanceof RuntimeObservationError) return error;
  const code = error?.code;
  if (['identity_mismatch', 'case_source_identity_mismatch'].includes(code)) return new RuntimeObservationError('wrong-store');
  if ([401, 403].includes(error?.status)
    || ['forbidden', 'unauthenticated', 'expired', 'revoked', 'replay_rejected', 'entry_files_changed'].includes(code)) {
    return new RuntimeObservationError('forbidden');
  }
  if (['identity_required', 'case_read_unsupported', 'unsupported_contract', 'unsupported_capability', 'runtime_sdk_unavailable'].includes(code)) {
    return new RuntimeObservationError('unsupported');
  }
  if (['incompatible_version', 'invalid_owner_identity_result', 'malformed_request', 'type_mismatch'].includes(code)) {
    return new RuntimeObservationError('invalid');
  }
  if (code === 'version_conflict') return new RuntimeObservationError('stale');
  return new RuntimeObservationError('unavailable');
}

function dataset(store) {
  if (!closed(store, storeFields) || !storeFields.every(key => uuid(store[key]))) throw new RuntimeObservationError('invalid');
  return ownerStoreTuple({store_id:store.store_id, dataset_epoch:store.dataset_epoch});
}

function sameStore(observed, expectedStore) {
  if (!isDeepStrictEqual(dataset(observed), dataset(expectedStore)) || observed.activation_id !== expectedStore.activation_id) {
    throw new RuntimeObservationError('wrong-store');
  }
}

function validPayload(operation, payload) {
  const isRun = operation === 'run.observation';
  const fields = isRun ? ['pin', 'run_id', 'expected_run_version'] : ['pin'];
  return operations.has(operation) && closed(payload, fields)
    && closed(payload.pin, pinFields) && id(payload.pin.process_id) && id(payload.pin.process_version)
    && hash(payload.pin.compilation_hash)
    && (!isRun || id(payload.run_id) && (payload.expected_run_version === null || positive(payload.expected_run_version)));
}

function observationInput(operation, payload, binding) {
  if (!validPayload(operation, payload) || !id(binding?.caseId) || !isDeepStrictEqual(payload.pin, binding.pin)) {
    throw new RuntimeObservationError('invalid');
  }
  try {
    caseViewScope(binding.scope);
  } catch {
    throw new RuntimeObservationError('invalid');
  }
  if (binding.planRef?.store_id !== binding.scope.storeId
    || binding.planRef.object_type !== 'https://zenith-research.ca/ontology/terms/CasePlan') {
    throw new RuntimeObservationError('invalid');
  }
  return dataset(binding.runtimeStore);
}

/**
 * resolveAccess is a server-owned lookup for the authorized Case/plan/view.
 * It returns {store, ownerQuery}, where store is the currently provisioned
 * Runtime activation and ownerQuery is an authenticated SDK port.
 */
export function createRuntimeObservationReader({resolveAccess, clock = Date.now, maxObservationAgeMs = 30000} = {}) {
  if (typeof resolveAccess !== 'function' || typeof clock !== 'function'
    || !Number.isSafeInteger(maxObservationAgeMs) || maxObservationAgeMs < 0) {
    throw new TypeError('Invalid Runtime observation reader configuration');
  }
  return {
    async read(operation, rawPayload, rawBinding) {
      try {
        const payload = structuredClone(rawPayload);
        const binding = structuredClone(rawBinding);
        const expectedStore = observationInput(operation, payload, binding);
        const access = await resolveAccess(structuredClone(binding));
        if (!access) throw new RuntimeObservationError('unavailable');
        const store = structuredClone(access.store);
        // The retained activation is historical. Match its dataset, then pin
        // the separately configured current activation for both owner reads.
        if (!isDeepStrictEqual(dataset(store), expectedStore)) throw new RuntimeObservationError('wrong-store');
        if (typeof access.ownerQuery !== 'function') throw new RuntimeObservationError('unavailable');

        const identity = ownerIdentityQuery(expectedStore);
        validateOwnerInfo(await access.ownerQuery(structuredClone(identity)), {
          service: 'process-runtime', query: identity, activationId: store.activation_id, requiredCapabilities: [operation],
        });
        const query = {
          schema: 'owner.runtime-query.v1',
          request_id: 'runtime-observation-' + randomUUID(),
          operation,
          expected_store: expectedStore,
          payload,
        };
        const result = await access.ownerQuery(structuredClone(query));
        if (result?.schema !== 'owner.runtime-query-result.v1' || result.request_id !== query.request_id
          || result.operation !== operation || !isDeepStrictEqual(result.data?.pin, binding.pin)) {
          throw new RuntimeObservationError('invalid');
        }
        sameStore(result.data.store, store);
        if (operation === 'run.observation'
          && (result.data.run?.run_id !== payload.run_id || !positive(result.data.run?.version)
            || payload.expected_run_version !== null && result.data.run.version !== payload.expected_run_version)) {
          throw new RuntimeObservationError('invalid');
        }
        const observedAtMs = result.data.observed_at_ms;
        const now = clock();
        if (!positive(observedAtMs) || observedAtMs > 8640000000000000 || !positive(now)) {
          throw new RuntimeObservationError('invalid');
        }
        const age = now - observedAtMs;
        if (age < 0 || age > maxObservationAgeMs) {
          throw new RuntimeObservationError('stale', new Date(observedAtMs).toISOString());
        }
        return structuredClone(result);
      } catch (error) {
        throw runtimeFailure(error);
      }
    },
  };
}

/**
 * Run the installed Python OwnerRuntimeClient over a private pipe. evidenceFor
 * supplies current native proof for the precise query, with custody outside Hub.
 */
export function createRuntimeObservationSdkPort({
  python, endpoint, softwareWitness, evidenceFor, execute = run, env = process.env,
} = {}) {
  const origin = new URL(endpoint);
  const witness = structuredClone(softwareWitness);
  if (typeof python !== 'string' || !path.isAbsolute(python) || python.includes('\0')
    || !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password
    || origin.pathname !== '/' || origin.search || origin.hash
    || origin.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)
    || !Array.isArray(witness?.files) || ![python, bridge].every(file => witness.files.some(item => item.path === file && item.identity))
    || typeof evidenceFor !== 'function' || typeof execute !== 'function') {
    throw new TypeError('Invalid installed Runtime SDK configuration');
  }
  return async rawQuery => {
    const query = structuredClone(rawQuery);
    const identity = query?.schema === 'owner.store-query.v1' && query.operation === 'store.describe';
    if (!identity && !(query?.schema === 'owner.runtime-query.v1' && operations.has(query.operation))) {
      throw new RuntimeObservationError('unsupported');
    }
    const fields = ['schema', 'operation', 'request_id', 'expected_store', ...(identity ? [] : ['payload'])];
    if (!closed(query, fields) || !id(query.request_id) || !closed(query.expected_store, ['store_id', 'dataset_epoch'])
      || !Object.values(query.expected_store).every(uuid) || !identity && !validPayload(query.operation, query.payload)) {
      throw new RuntimeObservationError('invalid');
    }
    await checkWitness(witness);
    const proof = await evidenceFor(structuredClone(query));
    if (!(proof instanceof Uint8Array) || proof.byteLength === 0 || proof.byteLength > 4400000) {
      throw new RuntimeObservationError('forbidden');
    }
    await checkWitness(witness);
    // The reviewed inventory skips compiled Python caches. Force source
    // imports with a unique cache location and disable bytecode writes.
    const cache = path.join(path.dirname(python), 'unused-observation-cache-' + randomUUID());
    const result = await execute(python, ['-I', '-B', '-X', 'pycache_prefix=' + cache, bridge], {
      endpoint: origin.origin,
      query,
      authorityBase64: Buffer.from(proof).toString('base64'),
    }, env, 15000, {maxOutputBytes:8 * 1024 ** 2});
    await checkWitness(witness);
    return result;
  };
}
