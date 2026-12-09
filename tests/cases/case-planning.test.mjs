import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCasePlanningController, planningCommandDigest, planningRecoveryJson,
  reviewedDirectory, reviewedPlanning } from '../../src/lib/cases/case-planning-controller.mjs';
import { createCasePlanningAccess } from '../../src/lib/cases/case-planning-access.mjs';
import { stableJSON } from '../../src/lib/objects/bundle.mjs';

const store = { store_id: '10000000-0000-4000-8000-000000000001', dataset_epoch: '10000000-0000-4000-8000-000000000002',
  activation_id: '10000000-0000-4000-8000-000000000003' };
const scope = { workspaceId: 'workspace', sourceKey: 'runtime-source', storeId: store.store_id,
  datasetEpoch: store.dataset_epoch, viewerId: 'operator', authorityEpoch: 'source-session' };
const selector = { source: scope.sourceKey, scope, caseId: 'case-one', caseVersion: 2 };
const caseRef = { canonical_id: selector.caseId, canonical_version: 2, sha256: '1'.repeat(64) };
const requestRef = { canonical_id: 'request-one', canonical_version: 4, sha256: '2'.repeat(64) };
const manifestRef = { schema_id: 'urn:service-management:source-evidence:v1', canonical_id: 'manifest-first',
  store_id: store.store_id, dataset_epoch: store.dataset_epoch, sha256: '3'.repeat(64) };
const proposalRef = { ...manifestRef, schema_id: 'urn:service-management:case-handling-plan:v1',
  canonical_id: 'proposal-first', sha256: '4'.repeat(64) };
const directoryRef = { ...manifestRef, canonical_id: 'case-directory-one', sha256: '5'.repeat(64) };
const roleRef = { ...manifestRef, canonical_id: 'owner-role-one', sha256: '6'.repeat(64) };
const retainedDirectoryRef = { ...directoryRef, schema_id: 'urn:service-management:recipient-directory:v1' };

function fixture() {
  const documents = new Map(), effects = [], prepared = [], queries = [], retirements = [], dispositionReads = [];
  let generation = scope.authorityEpoch, clock = 1000, caseVersion = 2;
  let lose = false, committed = false, badResult = false, allow = true;
  let originalReadGate = null;
  let retirementMode = 'confirm';
  let directoryFence = null;
  const repo = {
    async read() { return { state: { documents: [...documents].map(([key, value]) => ({ key, value: structuredClone(value) })) } }; },
    async update(work) {
      const read = { state: { documents: [...documents].map(([key, value]) => ({ key, value })) } };
      const additions = new Map(), result = work(read, { document(key, owner, value) {
        assert.equal(owner, 'application'); additions.set(key, structuredClone(value));
      } });
      for (const [key, value] of additions) documents.set(key, value);
      return result;
    },
  };
  const receipt = row => {
    const command = JSON.parse(row.commandJson), result = {
      schema: 'service.result.v2', operation: command.operation, request_id: command.request_id,
      authority: { subject: 'operator', mode: 'verified_call' }, store,
      case: { id: selector.caseId, state: 'open', version: command.expected_version, service_request_id: requestRef.canonical_id,
        current_plan_revision_id: null },
      source_request: { id: requestRef.canonical_id, version: 4 }, case_ref: caseRef, source_request_ref: requestRef,
      artifact_ref: {manifest: manifestRef, proposal: proposalRef, directory: retainedDirectoryRef}[row.kind],
      release: null, replacement_intent: null, plan_ref: null, review_ref: null, decision_ref: null, supersession_ref: null,
    };
    if (badResult) result.release = { release_id: 'unexpected' };
    return result;
  };
  const disposition = (row, status) => {
    const original = JSON.parse(row.commandJson);
    return { schema: 'service.case-planning-disposition.v1', status, subject: row.subject, store,
      case_id: selector.caseId, original_operation: original.operation, original_request_id: original.request_id,
      original_command_digest: row.commandDigest, retirement_request_id: status === 'retired' ? row.retirement.requestId : null,
      request: status === 'absent' ? null : { request_id: row.retirement.requestId, command_digest: row.retirement.commandDigest },
      result: status === 'committed' ? receipt(row) : null };
  };
  const port = {
    async inspect() { return { state: 'available' }; },
    async inspectDirectory() { return true; },
    async listManifests(selection, cursor) { return { selection, rows: [], nextCursor: cursor }; },
    async listEvidence(selection, kind, cursor, caseVersion) { return { selection, kind, nextCursor: cursor, caseVersion }; },
    async prepare(selection, { kind, requestId, manifestRef: chosen, content }) {
      prepared.push(kind);
      const payload = { expected_activation_id: store.activation_id, request_version: 4,
        procedure_origin: { procedure_id: 'synthetic', source_ref: { revisionId: 'source:review:v1' }, pin: { process_version: 'v1' } } };
      if (kind === 'manifest' || kind === 'directory') Object.assign(payload, { case_ref: caseRef, request_ref: requestRef });
      if (kind === 'directory') Object.assign(payload, { content, previous_ref: null });
      if (kind === 'proposal') Object.assign(payload, { content: { case_ref: caseRef, request_ref: requestRef,
        handling_graph: { nodes: [{ id: 'authored-review' }], edges: [] }, runtime: { manifest_ref: chosen } },
        runtime_support: [{ node_id: 'authored-review', step_id: 'execute-review' }],
        instance_selections: { recipient_directory_refs: [directoryRef], role_bindings: [{ binding_ref: roleRef }] } });
      const commandJson = stableJSON({ schema: 'service.command.v2', request_id: requestId,
        operation: kind === 'directory' ? reviewedDirectory : reviewedPlanning[kind],
        expected_store: { store_id: store.store_id, dataset_epoch: store.dataset_epoch },
        resource: { kind: 'Case', id: selection.caseId }, expected_version: caseVersion, payload });
      return { commandJson, commandDigest: planningCommandDigest(commandJson),
        activationId: store.activation_id, bindingDigest: 'a'.repeat(64), subject: 'operator', expiresAt: clock + 300000 };
    },
    async admit(selection, row, purpose) {
      if (!allow && purpose !== 'view' && purpose !== 'recover') throw Error('write grant denied');
      assert.equal(selection.scope.authorityEpoch, generation);
      assert.equal(row.subject, 'operator');
    },
    async execute(selection, row, phase) {
      effects.push({ row: structuredClone(row), phase });
      if (lose) throw Error('dispatched but lost response');
      committed = true;
      return receipt(row);
    },
    async recover(selection, row) {
      queries.push(row.commandJson);
      const gate = originalReadGate;
      originalReadGate = null;
      if (gate) await gate();
      if (!committed && row.kind === 'directory' && directoryFence) {
        return {status: 'fenced', commandDigest: row.commandDigest, fence: directoryFence};
      }
      return committed ? { status: 'committed', commandDigest: row.commandDigest, result: receipt(row) } : { status: 'absent' };
    },
    async retireAbsent(selection, row, expectedCurrent) {
      if (caseVersion !== expectedCurrent) throw Error('case_planning_original_still_admissible');
      if (row.retirement) return this.recoverRetirement(selection, row);
      return this.recover(selection, row);
    },
    async executeRetirement(selection, row) {
      retirements.push(structuredClone(row.retirement));
      if (retirementMode === 'lost') throw Error('native retirement response missing');
      return disposition(row, committed ? 'committed' : 'retired');
    },
    async recoverRetirement(selection, row) {
      dispositionReads.push(structuredClone(row.retirement));
      return disposition(row, committed ? 'committed' : retirementMode === 'not-committed' ? 'absent' : 'retired');
    },
  };
  const newController = () => createCasePlanningController({ repo, port,
    readScope: async () => ({ scope: { ...scope, authorityEpoch: generation } }), clock: () => clock });
  return { newController, effects, queries, prepared, retirements, dispositionReads,
    setDirectoryFence: fence => { directoryFence = fence; },
    setOriginalReadGate: gate => { originalReadGate = gate; },
    setRetirementMode: value => { retirementMode = value; }, setGeneration: value => { generation = value; },
    setCaseVersion: value => { caseVersion = value; },
    setClock: value => { clock = value; }, setLose: value => { lose = value; }, setCommitted: value => { committed = value; },
    setBadResult: value => { badResult = value; }, setAllow: value => { allow = value; } };
}

test('reviewed directory recovery keeps the original write and rejects planning retirement', async () => {
  const f = fixture(), controller = f.newController();
  const content = {directory_id: 'case-contacts', entities: [{iri:'urn:test:person', type:'zn:Person'}], roles: [], routes: [], source_refs: []};
  const prepared = await controller({...selector, operation: 'prepare-directory', content});
  assert.deepEqual(prepared.content, content);
  assert.equal(f.effects.length, 0);
  await assert.rejects(controller({...selector, operation: 'prepare-directory', content: {...content, directory_id: 'other'}}),
    {code: 'case_planning_review_pending'});
  const original = {...selector, reviewId: prepared.reviewId};
  f.setLose(true);
  assert.equal((await controller({...original, operation: 'apply-directory'})).state, 'unknown');
  await assert.rejects(controller({...original, operation: 'retire-current'}), {code: 'case_planning_review_changed'});
  assert.equal((await controller({...selector, operation: 'prepare-manifest'})).state, 'prepared');
  f.setAllow(false);
  f.setCommitted(true);
  const result = await f.newController()({...original, operation: 'recover-directory'});
  assert.equal(result.state, 'complete');
  assert.deepEqual(result.artifactRef, retainedDirectoryRef);
  assert.equal(f.effects.length, 1);
  assert.deepEqual(f.queries, [f.effects[0].row.commandJson]);
  assert.deepEqual(f.retirements, []);
});

test('a permanent directory fence permits a new draft while plain absence keeps the exact original', async () => {
  const f = fixture(), controller = f.newController();
  const prepare = {...selector, operation: 'prepare-directory', content: {directory_id:'used'}};
  const draft = await controller(prepare);
  const original = {...selector, reviewId:draft.reviewId};
  f.setLose(true);
  await controller({...original, operation: 'apply-directory'});
  assert.equal((await controller({...original, operation: 'recover-directory'})).state, 'absent');
  await assert.rejects(controller(prepare), {code: 'case_planning_recovery_required'});
  f.setDirectoryFence('retained_directory_identity');
  const terminal = await controller({...original, operation: 'recover-directory'});
  assert.equal(terminal.state, 'retired');
  assert.equal(terminal.directoryFence, 'retained_directory_identity');
  assert.equal((await controller({...prepare, content:{directory_id:'available'}})).state, 'prepared');
  assert.equal(f.effects.length, 1);
});

test('role and directory discovery reads only the exact guarded Case selection', async () => {
  const f = fixture(), controller = f.newController();
  const action = { ...selector, operation: 'list-evidence', kind: 'role-binding', cursor: 'opaque-owner-cursor' };
  const result = await controller(action);
  assert.equal(result.selection.caseId, selector.caseId);
  assert.equal(result.caseVersion, selector.caseVersion);
  assert.equal(result.nextCursor, action.cursor);
  await assert.rejects(() => controller({ ...action, kind: 'anything' }), { code: 'invalid_case_planning' });
  f.setGeneration('another-owner');
  await assert.rejects(() => controller(action), { code: 'case_planning_scope_changed' });
  assert.deepEqual(f.effects, []);
});

test('selected evidence must appear in the authored proposal before a review is retained or reused', async () => {
  const f = fixture(), controller = f.newController();
  const prepare = { ...selector, operation: 'prepare-proposal', manifestRef };
  const wrong = { ...prepare, evidenceSelection: { directoryRef, roleRef: { ...roleRef, sha256: '9'.repeat(64) } } };
  await assert.rejects(() => controller(wrong), { code: 'case_planning_evidence_differs' });
  assert.equal((await controller({ ...selector, operation: 'inspect' })).review, null);
  const accepted = await controller({ ...prepare, evidenceSelection: { directoryRef, roleRef } });
  assert.equal(accepted.state, 'prepared');
  await assert.rejects(() => controller(wrong), { code: 'case_planning_evidence_differs' });
  assert.deepEqual(f.effects, []);
});

test('same-version retirement survives a lost response and clarifies the exact native request by query', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  const original = { ...selector, reviewId: review.reviewId };
  f.setLose(true);
  await controller({ ...original, operation: 'apply' });
  await controller({ ...original, operation: 'recover' });
  f.setRetirementMode('lost');
  const uncertain = await controller({ ...original, operation: 'retire-current' });
  assert.equal(uncertain.state, 'retirement-unknown');
  const reloaded = f.newController();
  await assert.rejects(reloaded({ ...selector, operation: 'prepare-manifest' }), /case_planning_recovery_required/);
  assert.equal((await reloaded({ ...original, operation: 'retry' })).state, 'retirement-unknown');
  assert.equal(f.effects.length, 1);
  const disposed = await reloaded({ ...original, operation: 'recover' });
  assert.equal(disposed.state, 'retired');
  assert.equal(disposed.retiredAtCaseVersion, review.original.caseVersion);
  assert.deepEqual(disposed.retirement, uncertain.retirement);
  assert.deepEqual(f.dispositionReads, f.retirements);
  assert.equal(f.retirements.length, 1);
});

test('explicit retirement retry keeps the same request after an authenticated absence', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  const original = { ...selector, reviewId: review.reviewId };
  f.setLose(true);
  await controller({ ...original, operation: 'apply' });
  await controller({ ...original, operation: 'recover' });
  f.setRetirementMode('lost');
  const uncertain = await controller({ ...original, operation: 'retire-current' });
  f.setRetirementMode('not-committed');
  assert.equal((await controller({ ...original, operation: 'recover' })).state, 'retirement-unknown');
  assert.equal(f.retirements.length, 1);
  f.setRetirementMode('confirm');
  const disposed = await controller({ ...original, operation: 'retry-retirement' });
  assert.equal(disposed.state, 'retired');
  assert.deepEqual(disposed.retirement, uncertain.retirement);
  assert.equal(f.retirements.length, 2);
  assert.equal(f.effects.length, 1);
});

test('retirement reconciles the original receipt when its commit wins', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  const original = { ...selector, reviewId: review.reviewId };
  f.setLose(true);
  await controller({ ...original, operation: 'apply' });
  await controller({ ...original, operation: 'recover' });
  f.setCommitted(true);
  const decided = await controller({ ...original, operation: 'retire-current' });
  assert.equal(decided.state, 'complete');
  assert.deepEqual(decided.artifactRef, manifestRef);
  assert.deepEqual(decided.original, review.original);
  assert.equal(f.retirements.length, 1);
  assert.equal(f.effects.length, 1);
});

test('an older absent original-result query cannot overwrite a reserved retirement', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  const action = { ...selector, reviewId: review.reviewId };
  f.setLose(true);
  await controller({ ...action, operation: 'apply' });
  await controller({ ...action, operation: 'recover' });
  const {promise, resolve} = Promise.withResolvers();
  const started = Promise.withResolvers();
  f.setOriginalReadGate(() => { started.resolve(); return promise; });
  const stale = controller({ ...action, operation: 'recover' });
  await started.promise;
  f.setRetirementMode('lost');
  const pending = await controller({ ...action, operation: 'retire-current' });
  resolve();
  assert.deepEqual(await stale, pending);
  assert.equal(pending.state, 'retirement-unknown');
  assert.deepEqual(f.retirements, [{ ...pending.retirement, attempt: 1 }]);
});

for (const [outcome, expectedState, expectedVersion] of [
  ['both absent', 'retired', 3], ['retirement committed', 'retired', 2], ['original committed', 'complete', undefined],
]) {
  test(`progressed Case resolves an interrupted retirement when ${outcome}`, async () => {
    const f = fixture(), controller = f.newController();
    const review = await controller({ ...selector, operation: 'prepare-manifest' });
    const original = { ...selector, reviewId: review.reviewId };
    f.setLose(true);
    await controller({ ...original, operation: 'apply' });
    await controller({ ...original, operation: 'recover' });
    f.setRetirementMode('lost');
    const pending = await controller({ ...original, operation: 'retire-current' });
    const latest = { ...original, caseVersion: 3 };
    await assert.rejects(controller({ ...latest, operation: 'retire-absent' }), /case_planning_original_still_admissible/);
    f.setCaseVersion(3);
    if (outcome === 'both absent') f.setRetirementMode('not-committed');
    if (outcome === 'original committed') f.setCommitted(true);
    const reloaded = f.newController();
    const recoveredView = await reloaded({ ...selector, caseVersion: 3, operation: 'inspect-recovery' });
    assert.equal(recoveredView.review.state, 'retirement-unknown');
    assert.deepEqual(recoveredView.review.retirement, pending.retirement);
    assert.deepEqual(f.dispositionReads, []);
    f.setGeneration('other-scope');
    await assert.rejects(reloaded({ ...latest, operation: 'retire-absent' }), /case_planning_scope_changed/);
    f.setGeneration(scope.authorityEpoch);
    await assert.rejects(reloaded({ ...latest, operation: 'retry-retirement' }), /case_planning_selection_changed/);
    const resolved = await reloaded({ ...latest, operation: 'retire-absent' });
    assert.equal(resolved.state, expectedState);
    assert.equal(resolved.retiredAtCaseVersion, expectedVersion);
    assert.deepEqual(resolved.original, review.original);
    assert.deepEqual(resolved.retirement, pending.retirement);
    assert.deepEqual(f.dispositionReads, f.retirements);
    assert.equal(f.retirements.length, 1);
    assert.equal(f.effects.length, 1);
  });
}

test('keeps separately reviewed manifest and proposal inert through committed receipts', async () => {
  const f = fixture(), controller = f.newController();
  const manifest = await controller({ ...selector, operation: 'prepare-manifest' });
  assert.equal(manifest.state, 'prepared');
  assert.equal(await controller({ ...selector, operation: 'inspect' }).then(value => value.review.reviewId), manifest.reviewId);
  assert.equal(f.effects.length, 0);
  const [first, second] = await Promise.all([0, 1].map(() =>
    controller({ ...selector, operation: 'apply', reviewId: manifest.reviewId })));
  assert.deepEqual(first.artifactRef, manifestRef);
  assert.ok(['applying', 'complete'].includes(second.state));
  assert.equal(f.effects.length, 1);
  const proposal = await controller({ ...selector, operation: 'prepare-proposal', manifestRef });
  assert.equal(proposal.kind, 'proposal');
  assert.deepEqual(proposal.runtimeSupport, [{ node_id: 'authored-review', step_id: 'execute-review' }]);
  const applied = await controller({ ...selector, operation: 'apply', reviewId: proposal.reviewId });
  assert.deepEqual(applied.artifactRef, proposalRef);
  assert.deepEqual(f.prepared, ['manifest', 'proposal']);
  assert.equal(f.effects.length, 2);
});

test('restarts, recovers by query only and rejects a competing pending write', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  f.setLose(true);
  const unknown = await controller({ ...selector, operation: 'apply', reviewId: review.reviewId });
  assert.equal(unknown.state, 'unknown');
  const restarted = f.newController();
  await assert.rejects(restarted({ ...selector, operation: 'prepare-proposal', manifestRef }), /case_planning_recovery_required/);
  f.setAllow(false);
  f.setClock(400000);
  f.setCommitted(true);
  const recovered = await restarted({ ...selector, operation: 'recover', reviewId: review.reviewId });
  assert.equal(recovered.state, 'complete');
  assert.deepEqual(recovered.original, review.original);
  assert.equal(f.effects.length, 1);
  assert.equal(f.queries.length, 1);
});

test('distinguishes authenticated absence and separately retries the original exact bytes', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  f.setLose(true);
  await controller({ ...selector, operation: 'apply', reviewId: review.reviewId });
  const absent = await controller({ ...selector, operation: 'recover', reviewId: review.reviewId });
  assert.equal(absent.state, 'absent');
  assert.equal(f.effects.length, 1);
  f.setLose(false);
  f.setClock(400000);
  const result = await controller({ ...selector, operation: 'retry', reviewId: review.reviewId });
  assert.equal(result.state, 'complete');
  assert.equal(f.effects[1].phase, 'retry');
  assert.equal(f.effects[1].row.commandJson, f.effects[0].row.commandJson);
  assert.deepEqual(result.original, review.original);
});

test('never projects a receipt with effects or leaks a review across an authority epoch', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  f.setBadResult(true);
  const unknown = await controller({ ...selector, operation: 'apply', reviewId: review.reviewId });
  assert.equal(unknown.state, 'unknown');
  assert.equal(Object.hasOwn(unknown, 'artifactRef'), false);
  f.setGeneration('successor');
  await assert.rejects(controller({ ...selector, operation: 'inspect' }), /case_planning_scope_changed/);
  await assert.rejects(controller({ ...selector, operation: 'recover', reviewId: review.reviewId }), /case_planning_scope_changed/);
  const successor = { ...selector, scope: { ...scope, authorityEpoch: 'successor' } };
  assert.equal((await controller({ ...successor, operation: 'inspect' })).review, null);
  await assert.rejects(controller({ ...successor, operation: 'recover', reviewId: review.reviewId }), /case_planning_review_changed/);
});

test('fresh review and dispatch require the displayed version while same-scope recovery can read history', async () => {
  const f = fixture(), controller = f.newController();
  const stale = { ...selector, caseVersion: 1 };
  await assert.rejects(controller({ ...stale, operation: 'prepare-manifest' }), /case_planning_selection_changed/);
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  await assert.rejects(controller({ ...stale, operation: 'apply', reviewId: review.reviewId }), /case_planning_selection_changed/);
  assert.equal(f.effects.length, 0);
  f.setLose(true);
  await controller({ ...selector, operation: 'apply', reviewId: review.reviewId });
  f.setCommitted(true);
  const later = { ...selector, caseVersion: 3 };
  const recovered = await controller({ ...later, operation: 'recover', reviewId: review.reviewId });
  assert.deepEqual(recovered.original, review.original);
  assert.equal(recovered.state, 'complete');
  assert.equal(f.effects.length, 1);
});

test('retires only a stale original confirmed absent and keeps its exact command evidence', async () => {
  const f = fixture(), controller = f.newController();
  assert.deepEqual(await controller({ ...selector, operation: 'inspect-recovery' }), { readiness: null, review: null });
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  assert.deepEqual(await controller({ ...selector, operation: 'inspect-recovery' }), { readiness: null, review: null });
  f.setLose(true);
  const original = { ...selector, reviewId: review.reviewId };
  await controller({ ...original, operation: 'apply' });
  await assert.rejects(controller({ ...original, caseVersion: 3, operation: 'retire-absent' }), /case_planning_recovery_required/);
  await controller({ ...original, operation: 'recover' });
  await assert.rejects(controller({ ...original, operation: 'retire-absent' }), /case_planning_original_still_admissible/);
  const latest = { ...original, caseVersion: 3 };
  await assert.rejects(controller({ ...latest, operation: 'retire-absent' }), /case_planning_original_still_admissible/);
  assert.equal(f.queries.length, 1);

  f.setCaseVersion(3);
  const recovery = await controller({ ...selector, caseVersion: 3, operation: 'inspect-recovery' });
  assert.equal(recovery.readiness, null);
  assert.equal(recovery.review.state, 'absent');
  assert.equal(recovery.review.original.caseVersion, 2);
  const retired = await controller({ ...latest, operation: 'retire-absent' });
  assert.equal(retired.state, 'retired');
  assert.equal(retired.retiredAtCaseVersion, 3);
  assert.deepEqual(retired.original, review.original);
  assert.deepEqual(await controller({ ...latest, operation: 'retire-absent' }), retired);
  assert.equal(f.queries.length, 2);
  assert.equal(f.effects.length, 1);
  const next = await controller({ ...selector, caseVersion: 3, operation: 'prepare-manifest' });
  assert.equal(next.state, 'prepared');
  assert.equal(next.original.caseVersion, 3);
  assert.notEqual(next.original.requestId, review.original.requestId);
});

test('recovers a committed original discovered after the Case advances', async () => {
  const f = fixture(), controller = f.newController();
  const review = await controller({ ...selector, operation: 'prepare-manifest' });
  f.setLose(true);
  const original = { ...selector, reviewId: review.reviewId };
  await controller({ ...original, operation: 'apply' });
  await controller({ ...original, operation: 'recover' });
  f.setCaseVersion(3);
  f.setCommitted(true);
  const recovered = await controller({ ...original, caseVersion: 3, operation: 'retire-absent' });
  assert.equal(recovered.state, 'complete');
  assert.deepEqual(recovered.original, review.original);
  assert.deepEqual(recovered.artifactRef, manifestRef);
  assert.equal(f.effects.length, 1);
});

test('puts original canonical bytes inside the native recovery query without rounding numbers', () => {
  const original = '{"expected_store":{"dataset_epoch":"y","store_id":"x"},"payload":{"literal":1.0},"resource":{"id":"c","kind":"Case"}}';
  const recovery = planningRecoveryJson(original, 'recover-1');
  assert.ok(recovery.includes('"command":' + original));
  assert.ok(recovery.includes('"literal":1.0'));
  assert.equal(JSON.parse(recovery).operation, 'command.result.get');
});

test('planning access permits scoped recovery without a write or preparation profile', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'hub-case-planning-port-')));
  t.after(() => rm(root, { recursive: true }));
  const dir = path.join(root, 'case-readers');
  await mkdir(dir, { mode: 0o700 });
  const pinned = async (name, raw, mode) => {
    const file = path.join(dir, name);
    await writeFile(file, raw, { mode });
    return { file, sha256: createHash('sha256').update(raw).digest('hex') };
  };
  const issuer = await pinned('wallet-executable', '#!/bin/sh\nexit 89\n', 0o700);
  const resource = 'cases/' + selector.caseId;
  const profile = {
    schema: 'castalia.wallet-service-command.service-case-planning.v2',
    application: 'service', store_binding: { application: 'service', subject_id: 'operator' },
    service_v2: { expected_store: store, grants: [{ resource, operation: 'service.command.result.get.v2' }],
      case_planning_recovery: [{ resource, operation: 'service.' + reviewedPlanning.manifest + '.v2' }] },
  };
  const wallet = await pinned('writer.json', stableJSON(profile), 0o600);
  const bridgeSha256 = createHash('sha256').update(await readFile('profiles/cases/reviewed_case_planning.py')).digest('hex');
  const binding = { scope, caseId: selector.caseId, subject: 'operator', activationId: store.activation_id, expiresAt: 5000,
    endpoint: 'http://127.0.0.1:5010', bridgeSha256, preparation: { path: path.join(dir, 'unavailable.json'), sha256: 'a'.repeat(64) },
    issuer: { executable: issuer.file, executableSha256: issuer.sha256, configuration: wallet.file, configurationSha256: wallet.sha256 } };
  await pinned('case-planning-bindings.json', stableJSON({ schema: 'zenith.hub-case-planning-bindings.v1', bindings: [binding] }), 0o600);
  const calls = [], selection = { scope, caseId: selector.caseId };
  let receiverVersion = 2;
  let requestedOperation = 'command.result.get';
  const port = createCasePlanningAccess({
    root, resolveSdk: async () => ({ python: '/not-launched', softwareWitness: { files: [] } }),
    checkScope: async actual => assert.deepEqual(actual, scope),
    readHandling: async () => assert.fail('Historic result lookup should not read current Case facts'),
    clock: () => 1000,
    async run(file, args, options) {
      calls.push(file === issuer.file ? args[0] : 'sdk');
      if (file === issuer.file) {
        const body = JSON.parse(options.input);
        assert.equal(body.operation, requestedOperation);
        const original = body.payload.command ?? body.payload.original;
        assert.equal(original.operation, reviewedPlanning.manifest);
        return { stdout: '{"schema":"service.secs-envelope.v1","packet_hex":"00","signed_context_hex":"00"}' };
      }
      const request = JSON.parse(options.input);
      if (request.mode === 'current-case') {
        calls[calls.length - 1] = 'current-case';
        assert.deepEqual(request.serviceStore, store);
        assert.equal(request.endpoint, binding.endpoint);
        return { stdout: JSON.stringify({ result: { case_id: selector.caseId, case_version: receiverVersion,
          lane: 'guarded_v2', owner_observation: store } }) };
      }
      assert.equal(request.mode, 'query');
      return { stdout: '{"result":{"status":"absent"}}' };
    },
  });
  const row = { kind: 'manifest', subject: 'operator', activationId: store.activation_id,
    commandJson: stableJSON({ schema: 'service.command.v2', request_id: randomUUID(), operation: reviewedPlanning.manifest,
      expected_store: { store_id: store.store_id, dataset_epoch: store.dataset_epoch },
      resource: { kind: 'Case', id: selector.caseId }, expected_version: 2,
      payload: { expected_activation_id: store.activation_id } }) };
  await assert.rejects(port.execute(selection, row, 'apply'), /case_planning_not_qualified/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await port.recover(selection, row), { status: 'absent' });
  assert.deepEqual(calls, ['query', 'sdk']);

  const preparation = await pinned('reviewed-preparation.json', stableJSON({
    schema: 'zenith.hub-reviewed-case-plan-preparation.v1',
    case_ref: { canonical_id: selector.caseId, store_id: store.store_id, dataset_epoch: store.dataset_epoch },
    procedure_origin: {}, runtime_endpoint: 'http://127.0.0.1:5011', service_reader: {},
    publication_reader: {}, planning_reader: {}, proposal: null,
  }), 0o600);
  await pinned('case-planning-bindings.json', stableJSON({ schema: 'zenith.hub-case-planning-bindings.v1',
    bindings: [{ ...binding, preparation: { path: preparation.file, sha256: preparation.sha256 } }] }), 0o600);
  calls.length = 0;
  await assert.rejects(port.retireAbsent(selection, row, 3), /case_planning_original_still_admissible/);
  assert.deepEqual(calls, ['current-case']);
  calls.length = 0;
  receiverVersion = 3;
  assert.deepEqual(await port.retireAbsent(selection, row, 3), { status: 'absent' });
  assert.deepEqual(calls, ['current-case', 'query', 'sdk']);

  requestedOperation = 'case.plan.review.disposition.get';
  profile.service_v2.grants = [{ resource, operation: 'service.' + requestedOperation + '.v2' }];
  const updatedWallet = await pinned('writer.json', stableJSON(profile), 0o600);
  await pinned('case-planning-bindings.json', stableJSON({ schema: 'zenith.hub-case-planning-bindings.v1',
    bindings: [{ ...binding, issuer: { ...binding.issuer, configurationSha256: updatedWallet.sha256 } }] }), 0o600);
  row.retirement = { requestId: randomUUID() };
  calls.length = 0;
  await assert.rejects(port.executeRetirement(selection, row), /case_planning_not_qualified/);
  await assert.rejects(port.recover(selection, row), /case_planning_not_qualified/);
  assert.deepEqual(await port.recoverRetirement(selection, row), { status: 'absent' });
  assert.deepEqual(calls, ['query', 'sdk']);
  calls.length = 0;
  await pinned('case-planning-bindings.json', stableJSON({ schema: 'zenith.hub-case-planning-bindings.v1',
    bindings: [{ ...binding, issuer: { ...binding.issuer, configurationSha256: updatedWallet.sha256 },
      preparation: { path: preparation.file, sha256: preparation.sha256 } }] }), 0o600);
  assert.deepEqual(await port.retireAbsent(selection, row, 3), { status: 'absent' });
  assert.deepEqual(calls, ['current-case', 'query', 'sdk']);
});
