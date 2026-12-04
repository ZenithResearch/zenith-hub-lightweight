import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {metadataWitness} from '../../src/lib/objects/file-witness.mjs';
import {
  createRuntimeObservationReader,
  createRuntimeObservationSdkPort,
  RuntimeObservationError,
} from '../../src/lib/cases/runtime-observation-reader.mjs';

const runtime = JSON.parse(readFileSync(new URL('./fixtures/runtime-graph-owner.v1.json', import.meta.url)));
const service = JSON.parse(readFileSync(new URL('./fixtures/execution-overlay-owner.v1.json', import.meta.url)));
const planRef = service.objects.find(object => object.ref.object_type.endsWith('/CasePlan')).ref;
const changedId = '22222222-2222-4222-8222-222222222222';
const bridge = path.resolve('profiles/cases/runtime_observation.py');
const binding = {
  scope:service.scope,
  caseId:'case-1',
  planRef,
  runtimeStore:runtime.graph.result.data.store,
  pin:runtime.graph.query.payload.pin,
};
const graphPayload = runtime.graph.query.payload;
const runPayload = runtime.run.query.payload;
function identity(query, store) {
  return {
    schema:'owner.store-info.v1',
    request_id:query.request_id,
    service:'process-runtime',
    ...store,
    capabilities:['run.observation', 'version.graph'],
  };
}

function observer({change, store = binding.runtimeStore, current = store, clock = () => 1000} = {}) {
  const calls = [];
  const resolve = [];
  const reader = createRuntimeObservationReader({
    clock,
    async resolveAccess(context) {
      resolve.push(context);
      return {
        store,
        async ownerQuery(query) {
          calls.push(query);
          const example = query.operation === 'version.graph' ? runtime.graph : runtime.run;
          const result = query.operation === 'store.describe' ? identity(query, current) : structuredClone(example.result);
          result.request_id = query.request_id;
          if (result.data) result.data.store = structuredClone(current);
          change?.(result, query);
          return result;
        },
      };
    },
  });
  return {reader, calls, resolve};
}

test('reads exact owner identity and graph or run without rewriting the retained activation', async () => {
  const moved = {...binding.runtimeStore, activation_id:changedId};
  const {reader, calls, resolve} = observer({store:moved});
  const graph = await reader.read('version.graph', graphPayload, binding);
  const run = await reader.read('run.observation', {...runPayload, expected_run_version:1}, binding);
  assert.deepEqual(resolve, [binding, binding]);
  assert.deepEqual(calls.map(query => query.operation), ['store.describe', 'version.graph', 'store.describe', 'run.observation']);
  assert.equal(new Set(calls.map(query => query.request_id)).size, calls.length);
  for (const query of calls) assert.deepEqual(query.expected_store, runtime.graph.query.expected_store);
  assert.deepEqual(calls[1].payload, graphPayload);
  assert.deepEqual(calls[3].payload, {...runPayload, expected_run_version:1});
  assert.deepEqual(graph.data.store, moved);
  assert.deepEqual(run.data.run, runtime.run.result.data.run);
  assert.equal(run.data.observed_at_ms, 1000);
});

test('rejects commands, mismatched pin, wrong Case view and extra observation arguments before any authority lookup', async () => {
  const {reader, calls, resolve} = observer();
  const invalid = {state:'invalid'};
  await assert.rejects(reader.read('run.create', graphPayload, binding), invalid);
  await assert.rejects(reader.read('version.graph', {pin:{...binding.pin, process_version:'another-version'}}, binding), invalid);
  await assert.rejects(reader.read('version.graph', {...graphPayload, endpoint:'unexpected'}, binding), invalid);
  await assert.rejects(reader.read('run.observation', {pin:binding.pin, run_id:'run-1'}, binding), invalid);
  await assert.rejects(reader.read('version.graph', graphPayload, {...binding, scope:{...binding.scope, storeId:changedId}}), invalid);
  assert.deepEqual(resolve, []);
  assert.deepEqual(calls, []);
});

test('rejects substituted store, epoch and activation before any graph or run can overlay a Case', async () => {
  for (const field of ['store_id', 'dataset_epoch']) {
    const other = observer({store:{...binding.runtimeStore, [field]:changedId}});
    await assert.rejects(other.reader.read('version.graph', graphPayload, binding), {state:'wrong-store'});
    assert.equal(other.calls.length, 0);
  }
  const moved = observer({current:{...binding.runtimeStore, activation_id:changedId}});
  await assert.rejects(moved.reader.read('version.graph', graphPayload, binding), {state:'wrong-store'});
  assert.equal(moved.calls.length, 1);

  const raced = observer({change(result) { if (result.data) result.data.store.activation_id = changedId; }});
  await assert.rejects(raced.reader.read('run.observation', runPayload, binding), {state:'wrong-store'});
  assert.equal(raced.calls.length, 2);
});

test('rejects misassociated results, including a same-pin different run and an unexpected run version', async () => {
  const changes = [
    result => { result.request_id = 'other-request'; },
    result => { result.data.pin = {...binding.pin, compilation_hash:'a'.repeat(64)}; },
    result => { result.data.run.run_id = 'other-run'; },
    result => { result.data.run.version = 2; },
  ];
  for (const change of changes) {
    const {reader} = observer({change(result) { if (result.operation === 'run.observation') change(result); }});
    await assert.rejects(reader.read('run.observation', {...runPayload, expected_run_version:1}, binding), {state:'invalid'});
  }
});

test('distinguishes unavailable, denied, unsupported, wrong-store and stale without forwarding private errors', async () => {
  const missing = createRuntimeObservationReader({resolveAccess:async () => null});
  await assert.rejects(missing.read('version.graph', graphPayload, binding), {state:'unavailable'});
  for (const [code, state] of [
    ['transport_unavailable', 'unavailable'], ['forbidden', 'forbidden'],
    ['unauthenticated', 'forbidden'], ['identity_mismatch', 'wrong-store'], ['version_conflict', 'stale'],
  ]) {
    const {reader, calls} = observer({change(result, query) {
      if (query.operation === 'run.observation') throw Object.assign(Error('private diagnostic'), {code});
    }});
    await assert.rejects(reader.read('run.observation', runPayload, binding), error => {
      assert.ok(error instanceof RuntimeObservationError);
      assert.equal(error.state, state);
      assert.doesNotMatch(error.message, /private diagnostic/);
      return true;
    });
    assert.equal(calls.length, 2);
  }
  const unsupported = observer({change(result) { if (result.capabilities) result.capabilities = ['version.graph']; }});
  await assert.rejects(unsupported.reader.read('run.observation', runPayload, binding), {state:'unsupported'});
  assert.equal(unsupported.calls.length, 1);
  for (const clock of [() => 999, () => 31001]) {
    const {reader} = observer({clock});
    const stale = {state:'stale', observedAt:'1970-01-01T00:00:01.000Z'};
    await assert.rejects(reader.read('version.graph', graphPayload, binding), stale);
    await assert.rejects(reader.read('run.observation', runPayload, binding), stale);
  }
  const atAgeBound = observer({clock:() => 31000});
  assert.equal((await atAgeBound.reader.read('run.observation', runPayload, binding)).data.observed_at_ms, 1000);
});

test('the private SDK pipe rejects writes, absent proof and changed software before transport', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hub-observation-sdk-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const file = path.join(dir, 'python');
  await writeFile(file, 'selected package bytes');
  let signCount = 0;
  const port = createRuntimeObservationSdkPort({
    python:file,
    endpoint:'http://127.0.0.1:9',
    softwareWitness:{files:await Promise.all([file, bridge].map(witness => metadataWitness(witness)))},
    evidenceFor() { signCount++; return null; },
    execute() { assert.fail('SDK transport must stay untouched'); },
  });
  await assert.rejects(port({schema:'owner.runtime-command.v1', operation:'run.cancel'}), {state:'unsupported'});
  await assert.rejects(port({
    schema:'owner.store-query.v1', operation:'store.describe', request_id:'unbound', expected_store:null,
  }), {state:'invalid'});
  assert.equal(signCount, 0);
  await assert.rejects(port(runtime.graph.query), {state:'forbidden'});
  assert.equal(signCount, 1);
  await writeFile(file, 'replacement bytes with changed length');
  await assert.rejects(port(runtime.graph.query), {code:'entry_files_changed'});
  assert.equal(signCount, 1);
});

const installedPython = process.env.HUB_RUNTIME_OBSERVATION_TEST_PYTHON;
test('installed owner SDK validates exact authenticated HTTP observations', {skip:!installedPython, timeout:30000}, async t => {
  const attempts = [];
  const signed = [];
  let variant;
  const sign = query => createHash('sha256').update(JSON.stringify(query)).digest();
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const transport = JSON.parse(Buffer.concat(chunks));
    const query = transport.request;
    attempts.push({method:request.method, route:request.url, transport});
    response.setHeader('Content-Type', 'application/json');
    switch (query.operation) {
      case 'store.describe':
        response.end(JSON.stringify(identity(query, binding.runtimeStore)));
        return;
      case 'version.graph':
      case 'run.observation': {
        if (variant === 'denied') {
          response.statusCode = 403;
          response.end(JSON.stringify({
            schema:'owner.runtime-error.v1', request_id:query.request_id, code:'forbidden',
            detail:'private provider diagnostic', retryable:false,
          }));
          return;
        }
        const example = query.operation === 'version.graph' ? runtime.graph : runtime.run;
        const result = {...structuredClone(example.result), request_id:query.request_id};
        if (variant === 'invalid') result.data.graph.nodes[0].depends_on = ['unknown-step'];
        response.end(JSON.stringify(result));
        return;
      }
      default:
        response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const port = createRuntimeObservationSdkPort({
    python:installedPython,
    endpoint:'http://127.0.0.1:' + server.address().port,
    softwareWitness:{files:await Promise.all([installedPython, bridge].map(file => metadataWitness(file)))},
    evidenceFor(query) { signed.push(query); return sign(query); },
  });
  const {read} = createRuntimeObservationReader({
    resolveAccess:async () => ({store:binding.runtimeStore, ownerQuery:port}),
    clock:() => 1000,
  });
  assert.equal((await read('version.graph', graphPayload, binding)).data.graph_sha256, runtime.graph.result.data.graph_sha256);
  assert.equal((await read('run.observation', runPayload, binding)).data.run.run_id, runPayload.run_id);
  variant = 'invalid';
  await assert.rejects(read('version.graph', graphPayload, binding), {state:'invalid'});
  variant = 'denied';
  await assert.rejects(read('run.observation', runPayload, binding), {state:'forbidden'});
  assert.equal(attempts.length, 8);
  attempts.forEach(({method, route, transport}, index) => {
    assert.equal(method, 'POST');
    assert.equal(route, index % 2 === 0 ? '/v1/store/queries' : '/owner/v1/queries');
    assert.equal(transport.schema, 'runtime.transport.v1');
    assert.deepEqual(transport.request, signed[index]);
    assert.equal(transport.authority_base64, sign(signed[index]).toString('base64'));
  });
});
