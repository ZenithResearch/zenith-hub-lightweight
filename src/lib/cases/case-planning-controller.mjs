import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { caseViewScope } from './view-cache.mjs';
import { stableJSON } from '../objects/bundle.mjs';

export const reviewedPlanning = Object.freeze({
  manifest: 'case.plan.manifest.prepare-reviewed',
  proposal: 'case.plan.generated-proposal.publish-reviewed',
});
export const reviewedDirectory = 'case.recipient-directory.publish-reviewed';
export const reviewedRole = 'case.plan.role-evidence.publish-reviewed';
const authoring = {directory: reviewedDirectory, role: reviewedRole};
const reviewedWrites = {...reviewedPlanning, ...authoring};
export const nativePlanningLimit = 65_536;
export const planningRetire = 'case.plan.review.retire';
export const planningDisposition = 'case.plan.review.disposition.get';
const manifestSchema = 'urn:service-management:source-evidence:v1';
const handlingSchema = 'urn:service-management:case-handling-plan:v1';
const schema = 'zenith.hub-case-planning-review.v1';
const commandSchema = 'service.command.v2';
const retiring = state => ['retiring', 'retirement-unknown'].includes(state);
const phases = new Set(['prepared', 'applying', 'unknown', 'absent', 'complete', 'declined', 'retired', 'retiring', 'retirement-unknown']);
const originalPending = state => ['applying', 'unknown', 'absent'].includes(state);
const pending = state => originalPending(state) || retiring(state);
const hash = text => createHash('sha256').update(text).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const runtimeId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const document = (read, key) => read.state.documents.find(entry => entry.key === key)?.value;
const fail = (code, status = 409) => { throw Object.assign(Error(code), { code, status }); };
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export const planningCommandDigest = commandJson => hash(commandSchema + '\0' + commandJson);
export const logicalStore = scope => ({ store_id: scope.storeId, dataset_epoch: scope.datasetEpoch });

/** Preserve the SDK's original canonical number/string bytes in the nested recovery command. */
export function planningRecoveryJson(commandJson, requestId) {
  const command = JSON.parse(commandJson);
  return '{"expected_store":' + stableJSON(command.expected_store)
    + ',"operation":"command.result.get","payload":{"command":' + commandJson + '}'
    + ',"request_id":' + JSON.stringify(requestId) + ',"resource":' + stableJSON(command.resource)
    + ',"schema":"service.query.v2"}';
}

export function planningRetirementJson(commandJson, requestId) {
  const command = JSON.parse(commandJson);
  return '{"expected_store":' + stableJSON(command.expected_store)
    + ',"expected_version":' + command.expected_version
    + ',"operation":' + JSON.stringify(planningRetire) + ',"payload":{"original":' + commandJson + '}'
    + ',"request_id":' + JSON.stringify(requestId) + ',"resource":' + stableJSON(command.resource)
    + ',"schema":"service.command.v2"}';
}

export function planningDispositionJson(commandJson, requestId, retirementId) {
  const command = JSON.parse(commandJson);
  return '{"expected_store":' + stableJSON(command.expected_store)
    + ',"operation":' + JSON.stringify(planningDisposition) + ',"payload":{"original":' + commandJson
    + ',"retirement_request_id":' + JSON.stringify(retirementId) + '}'
    + ',"request_id":' + JSON.stringify(requestId) + ',"resource":' + stableJSON(command.resource)
    + ',"schema":"service.query.v2"}';
}

function retirementFits(commandJson, requestId) {
  return Buffer.byteLength(planningRetirementJson(commandJson, requestId)) <= nativePlanningLimit
    && Buffer.byteLength(planningDispositionJson(commandJson, 'r'.repeat(128), requestId)) <= nativePlanningLimit;
}

function commandAt(row, selection) {
  if (row?.schema !== schema || !phases.has(row.state) || !uuid(row.reviewId)
    || !Object.hasOwn(reviewedWrites, row.kind) || !id(row.subject) || !uuid(row.activationId)
    || !digest(row.bindingDigest) || typeof row.commandJson !== 'string'
    || planningCommandDigest(row.commandJson) !== row.commandDigest || !equal(row.selection, selection)) {
    fail('case_planning_review_changed');
  }
  const command = JSON.parse(row.commandJson);
  if (command.schema !== commandSchema || command.operation !== reviewedWrites[row.kind] || !uuid(command.request_id)
    || !equal(command.expected_store, logicalStore(selection.scope))
    || !equal(command.resource, { kind: 'Case', id: selection.caseId })
    || !Number.isSafeInteger(command.expected_version) || command.expected_version < 1
    || row.state === 'retired' && (Object.hasOwn(authoring, row.kind) ? !authoringFence(row.kind, row.authoringFence ?? row.directoryFence)
      : !Number.isSafeInteger(row.retiredAtCaseVersion) || row.retiredAtCaseVersion < command.expected_version
        || row.retiredAtCaseVersion === command.expected_version && !row.retirement)
    || command.payload?.expected_activation_id !== row.activationId
    || Buffer.byteLength(planningRecoveryJson(row.commandJson, '00000000-0000-0000-0000-000000000000')) > nativePlanningLimit) {
    fail('case_planning_review_changed');
  }
  if (retiring(row.state) && !row.retirement) fail('case_planning_review_changed');
  if (row.retirement) {
    if (Object.hasOwn(authoring, row.kind)) fail('case_planning_review_changed');
    const { requestId, commandDigest, attempt } = row.retirement;
    if (!uuid(requestId) || requestId === command.request_id || !Number.isSafeInteger(attempt) || attempt < 1
      || !retirementFits(row.commandJson, requestId)
      || planningCommandDigest(planningRetirementJson(row.commandJson, requestId)) !== commandDigest) {
      fail('case_planning_review_changed');
    }
  }
  return command;
}

function authoringFence(kind, reason) {
  return reason === 'advanced_case_version' || kind === 'directory' && reason === 'retained_directory_identity';
}

function references(command, kind) {
  const evidence = kind === 'proposal' ? command.payload.content : command.payload;
  return { caseRef: evidence?.case_ref, requestRef: evidence?.request_ref };
}

function compareAuthoredEvidence(command, selection) {
  if (selection === undefined) return;
  if (!closed(selection, ['directoryRef', 'roleRef'])
    || ![selection.directoryRef, selection.roleRef].every(ref => ref === null || ref && typeof ref === 'object' && !Array.isArray(ref))) {
    fail('invalid_case_planning', 400);
  }
  const instance = command.payload.instance_selections;
  if (selection.directoryRef && !instance?.recipient_directory_refs?.some(ref => equal(ref, selection.directoryRef))
    || selection.roleRef && !instance?.role_bindings?.some(row => equal(row.binding_ref, selection.roleRef))) {
    fail('case_planning_evidence_differs');
  }
}

function runtimeGraph(value) {
  if (value === null || value === undefined) return null;
  const identifiers = values => Array.isArray(values) && values.length <= 1000 && values.every(runtimeId);
  if (!closed(value, ['schema', 'nodes', 'roots', 'topological_order']) || value.schema !== 'runtime.execution-graph.v1'
    || !Array.isArray(value.nodes) || !value.nodes.length || value.nodes.length > 1000
    || !value.nodes.every(node => closed(node, ['step_id', 'depends_on']) && runtimeId(node.step_id) && identifiers(node.depends_on))
    || !identifiers(value.roots) || !identifiers(value.topological_order)) fail('case_planning_result_unavailable');
  return value;
}

function qualifyReceipt(result, row, command) {
  const { caseRef, requestRef } = references(command, row.kind);
  const artifact = result?.artifact_ref;
  if (result?.schema !== 'service.result.v2' || result.operation !== command.operation
    || result.request_id !== command.request_id || result.authority?.subject !== row.subject
    || result.authority?.mode !== 'verified_call' || !equal(result.store, { ...command.expected_store, activation_id: row.activationId })
    || result.case?.id !== row.selection.caseId || result.case?.state !== 'open'
    || result.case?.version !== command.expected_version || result.case?.current_plan_revision_id !== null
    || result.case?.service_request_id !== requestRef?.canonical_id || result.source_request?.id !== requestRef?.canonical_id
    || result.source_request?.version !== command.payload.request_version || !equal(result.case_ref, caseRef)
    || !equal(result.source_request_ref, requestRef) || !digest(artifact?.sha256)
    || artifact.schema_id !== ({manifest: manifestSchema, proposal: handlingSchema, role: manifestSchema,
      directory: 'urn:service-management:recipient-directory:v1'})[row.kind]
    || artifact.store_id !== command.expected_store.store_id || artifact.dataset_epoch !== command.expected_store.dataset_epoch
    || ['release', 'replacement_intent', 'plan_ref', 'review_ref', 'decision_ref', 'supersession_ref']
      .some(key => result[key] !== null)) {
    fail('case_planning_result_unavailable');
  }
  return { artifactRef: artifact };
}

function project(row, selection) {
  if (!row) return null;
  const command = commandAt(row, selection), { reviewId, kind, state, expiresAt } = row;
  if (kind === 'directory') return { reviewId, kind, state, expiresAt, content: command.payload.content,
    caseVersion: command.expected_version, ...(state === 'complete' ? { artifactRef: row.receipt.artifactRef } : {}),
    ...(state === 'retired' ? { directoryFence: row.authoringFence ?? row.directoryFence } : {}) };
  if (kind === 'role') {
    const {role, step_id, adapter_id, outputs, response_schema} = command.payload.body;
    const origin = command.payload.procedure_origin;
    return {reviewId, kind, state, expiresAt, role: {role, step_id, adapter_id}, outputs, responseSchema: response_schema,
      procedureId: origin.procedure_id, sourceRevision: Number(origin.source_ref.revisionId.split(':v').at(-1)),
      caseVersion: command.expected_version, ...(state === 'complete' ? {artifactRef: row.receipt.artifactRef} : {})};
  }
  const { procedure_id, source_ref, pin } = command.payload.procedure_origin;
  const result = { reviewId, kind, state, expiresAt, original: { requestId: command.request_id, commandDigest: row.commandDigest,
    caseVersion: command.expected_version }, procedure: { procedureId: procedure_id, sourceRef: source_ref, pin }, ...references(command, kind) };
  const topology = runtimeGraph(row.runtimeGraph);
  if (topology) result.runtimeGraph = topology;
  if (kind === 'proposal') {
    result.handlingGraph = command.payload.content.handling_graph;
    result.runtimeSupport = command.payload.runtime_support;
    result.manifestRef = command.payload.content.runtime.manifest_ref;
  }
  if (state === 'complete') result.artifactRef = row.receipt.artifactRef;
  if (state === 'retired') result.retiredAtCaseVersion = row.retiredAtCaseVersion;
  if (row.retirement) result.retirement = { requestId: row.retirement.requestId, commandDigest: row.retirement.commandDigest };
  return result;
}

export function createCasePlanningController({ repo, readScope, port, clock = Date.now, nextId = randomUUID }) {
  function keyFor(selection, lane) {
    return ({directory: 'cases:recipient-directory:', role: 'cases:procedure-role:'}[lane] ?? 'cases:planning:')
      + hash(stableJSON([caseViewScope(selection.scope), selection.caseId]));
  }

  async function select(action) {
    if (typeof action.source !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(action.source) || !id(action.caseId)) {
      fail('invalid_case_planning', 400);
    }
    let expectedScope;
    try { expectedScope = caseViewScope(action.scope); }
    catch { fail('invalid_case_planning', 400); }
    if (action.scope.sourceKey !== action.source || !Number.isSafeInteger(action.caseVersion) || action.caseVersion < 1) {
      fail('invalid_case_planning', 400);
    }
    const { scope } = await readScope(action.source);
    if (caseViewScope(scope) !== expectedScope) fail('case_planning_scope_changed');
    return { scope, caseId: action.caseId };
  }

  function getRow(read, key, selection, reviewId) {
    const row = document(read, key + ':' + reviewId);
    if (row?.reviewId !== reviewId) fail('case_planning_review_changed');
    commandAt(row, selection);
    return row;
  }

  async function record(key, row, result) {
    const receipt = qualifyReceipt(result, row, commandAt(row, row.selection));
    return repo.update((read, write) => {
      const old = getRow(read, key, row.selection, row.reviewId);
      if (old.commandDigest !== row.commandDigest || !(pending(old.state) || old.state === 'complete')) {
        fail('case_planning_review_changed');
      }
      if (old.state === 'complete') {
        if (!equal(old.receipt, receipt)) fail('case_planning_result_unavailable');
        return project(old, row.selection);
      }
      const next = { ...old, state: 'complete', receipt };
      write.document(key + ':' + row.reviewId, 'application', next);
      return project(next, row.selection);
    });
  }

  async function markUncertain(key, row, state) {
    return repo.update((read, write) => {
      const old = getRow(read, key, row.selection, row.reviewId);
      if (old.commandDigest !== row.commandDigest) fail('case_planning_review_changed');
      if (!originalPending(old.state) || old.attempt !== row.attempt || old.state === state) return project(old, row.selection);
      const next = { ...old, state };
      write.document(key + ':' + row.reviewId, 'application', next);
      return project(next, row.selection);
    });
  }

  async function recordAuthoringFence(key, saved, response) {
    if (!Object.hasOwn(authoring, saved.kind) || response.commandDigest !== saved.commandDigest
      || !authoringFence(saved.kind, response.fence)) fail('case_planning_result_unavailable');
    return repo.update((read, journal) => {
      const row = getRow(read, key, saved.selection, saved.reviewId);
      if (!originalPending(row.state) || row.commandDigest !== saved.commandDigest) return project(row, saved.selection);
      const next = {...row, state: 'retired', authoringFence: response.fence};
      journal.document(key + ':' + row.reviewId, 'application', next);
      return project(next, saved.selection);
    });
  }

  async function prepare(selection, action, key) {
    const kind = {'prepare-manifest': 'manifest', 'prepare-proposal': 'proposal', 'prepare-directory': 'directory', 'prepare-role': 'role'}[action.operation];
    const manifestRef = action.manifestRef ?? null;
    if (kind === 'proposal' && (!manifestRef || typeof manifestRef !== 'object' || Array.isArray(manifestRef))) {
      fail('invalid_case_planning', 400);
    }
    const read = await repo.read(), current = document(read, key);
    const previous = current ? getRow(read, key, selection, current.reviewId) : null;
    if (previous && pending(previous.state)) fail('case_planning_recovery_required');
    if (previous?.state === 'prepared' && previous.expiresAt > clock()) {
      if (previous.kind !== kind || !equal(previous.manifestRef, manifestRef)) fail('case_planning_review_pending');
      const command = commandAt(previous, selection);
      if (command.expected_version !== action.caseVersion) fail('case_planning_selection_changed');
      if (kind === 'directory' && !equal(command.payload.content, action.content)) fail('case_planning_review_pending');
      if (kind === 'role') {
        const {role, step_id, adapter_id, response_schema, outputs} = command.payload.body;
        const [output] = Object.entries(outputs);
        if (!digest(previous.roleOptionsRef) || Object.keys(outputs).length !== 1
          || !equal(action.draft, {optionsRef: previous.roleOptionsRef, selection: {role, step_id, adapter_id},
          schema: response_schema, outputName: output[0], bindingName: output[1]})) fail('case_planning_review_pending');
      }
      compareAuthoredEvidence(command, action.evidenceSelection);
      await port.admit(selection, previous, 'prepare');
      return project(previous, selection);
    }
    const requestId = nextId();
    const sealed = await port.prepare(selection, { kind, requestId, manifestRef,
      ...(kind === 'directory' ? {content: action.content} : {}), ...(kind === 'role' ? {draft: action.draft} : {}) });
    const row = { schema, selection, kind, manifestRef, reviewId: nextId(), state: 'prepared', attempt: 0,
      commandJson: sealed.commandJson, commandDigest: sealed.commandDigest, activationId: sealed.activationId,
      subject: sealed.subject, bindingDigest: sealed.bindingDigest, expiresAt: Math.min(sealed.expiresAt, clock() + 300_000),
      ...(kind === 'role' ? {roleOptionsRef: sealed.optionsRef} : {}),
      runtimeGraph: runtimeGraph(sealed.runtimeGraph) };
    const command = commandAt(row, selection);
    if (command.expected_version !== action.caseVersion) fail('case_planning_selection_changed');
    compareAuthoredEvidence(command, action.evidenceSelection);
    if (command.request_id !== requestId || !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= clock()
      || kind === 'role' && (!digest(row.roleOptionsRef) || row.roleOptionsRef !== action.draft?.optionsRef)
      || kind === 'proposal' && !equal(command.payload.content?.runtime?.manifest_ref, manifestRef)) {
      fail('case_planning_review_changed');
    }
    if (sealed.canRetire && !retirementFits(row.commandJson, '00000000-0000-0000-0000-000000000000')) {
      fail('case_planning_retirement_oversized');
    }
    return repo.update((inside, write) => {
      if (!equal(document(inside, key), current)) fail('case_planning_review_pending');
      write.document(key + ':' + row.reviewId, 'application', row);
      write.document(key, 'application', { reviewId: row.reviewId });
      return project(row, selection);
    });
  }

  async function resolveRetirement(key, row, response, newerCaseVersion) {
    const command = commandAt(row, row.selection);
    if (response && (response.schema !== 'service.case-planning-disposition.v1' || response.subject !== row.subject
      || !equal(response.store, { ...command.expected_store, activation_id: row.activationId })
      || response.case_id !== row.selection.caseId || response.original_operation !== command.operation
      || response.original_request_id !== command.request_id || response.original_command_digest !== row.commandDigest
      || !['committed', 'absent', 'retired'].includes(response.status)
      || response.request && !equal(response.request, { request_id: row.retirement.requestId,
        command_digest: row.retirement.commandDigest })
      || response.status === 'absent' && (response.request !== null || response.result !== null)
      || response.status === 'retired' && (!id(response.retirement_request_id) || response.result !== null))) {
      fail('case_planning_result_unavailable');
    }
    if (response?.status === 'committed') return record(key, row, response.result);
    const retiredAtCaseVersion = response?.status === 'retired' ? command.expected_version
      : response?.status === 'absent' ? newerCaseVersion : undefined;
    return repo.update((read, journal) => {
      const old = getRow(read, key, row.selection, row.reviewId);
      if (!retiring(old.state) || old.retirement.attempt !== row.retirement.attempt) return project(old, row.selection);
      const next = retiredAtCaseVersion ? { ...old, state: 'retired', retiredAtCaseVersion }
        : { ...old, state: 'retirement-unknown' };
      journal.document(key + ':' + row.reviewId, 'application', next);
      return project(next, row.selection);
    });
  }

  async function retire(selection, action, key, saved) {
    const command = commandAt(saved, selection);
    const retry = action.operation === 'retry-retirement';
    if (command.expected_version !== action.caseVersion) fail('case_planning_selection_changed');
    const expected = retry ? 'retirement-unknown' : 'absent';
    if (saved.state !== expected) fail('case_planning_recovery_required');
    await port.admit(selection, saved, 'retire');
    const reservation = await repo.update((read, journal) => {
      const old = getRow(read, key, selection, saved.reviewId);
      if (old.state !== expected || old.attempt !== saved.attempt || !equal(old.retirement, saved.retirement)) {
        return { row: old, send: false };
      }
      const requestId = old.retirement?.requestId ?? nextId();
      if (!retirementFits(old.commandJson, requestId)) fail('case_planning_retirement_oversized');
      const retirement = { requestId, commandDigest: planningCommandDigest(planningRetirementJson(old.commandJson, requestId)),
        attempt: (old.retirement?.attempt ?? 0) + 1 };
      const row = { ...old, state: 'retiring', retirement };
      commandAt(row, selection);
      journal.document(key + ':' + row.reviewId, 'application', row);
      return { row, send: true };
    });
    if (!reservation.send) return project(reservation.row, selection);
    try {
      const response = await port.executeRetirement(selection, reservation.row);
      if (!response?.request) fail('case_planning_result_unavailable');
      return await resolveRetirement(key, reservation.row, response);
    } catch {
      return resolveRetirement(key, reservation.row, null);
    }
  }

  async function write(selection, action, key) {
    const saved = getRow(await repo.read(), key, selection, action.reviewId);
    if (action.operation === 'retire-current' || action.operation === 'retry-retirement') {
      if (Object.hasOwn(authoring, saved.kind)) fail('invalid_case_planning', 400);
      return retire(selection, action, key, saved);
    }
    if (action.operation === 'decline') {
      await port.admit(selection, saved, 'view');
      return repo.update((read, journal) => {
        const row = getRow(read, key, selection, saved.reviewId);
        if (row.state !== 'prepared' || row.commandDigest !== saved.commandDigest) fail('case_planning_review_changed');
        const next = { ...row, state: 'declined' };
        journal.document(key + ':' + row.reviewId, 'application', next);
        return project(next, selection);
      });
    }
    if (action.operation === 'retire-absent') {
      if (saved.state === 'retired' || saved.state === 'complete') {
        await port.admit(selection, saved, 'view');
        return project(saved, selection);
      }
      if (saved.state !== 'absent' && !retiring(saved.state)) fail('case_planning_recovery_required');
      const command = commandAt(saved, selection);
      if (action.caseVersion <= command.expected_version) fail('case_planning_original_still_admissible');
      // First observe an irrevocably newer Case version in the same owner,
      // then query the original. An original that committed earlier is retained.
      const response = await port.retireAbsent(selection, saved, action.caseVersion);
      if (retiring(saved.state)) return resolveRetirement(key, saved, response, action.caseVersion);
      if (response.status === 'committed' && response.commandDigest === saved.commandDigest) {
        return record(key, saved, response.result);
      }
      if (response.status !== 'absent') fail('case_planning_result_unavailable');
      return repo.update((read, journal) => {
        const row = getRow(read, key, selection, saved.reviewId);
        if (row.state === 'complete' || row.state === 'retired') return project(row, selection);
        if (row.state !== 'absent' || row.attempt !== saved.attempt || row.commandDigest !== saved.commandDigest) {
          fail('case_planning_review_changed');
        }
        const next = { ...row, state: 'retired', retiredAtCaseVersion: action.caseVersion };
        journal.document(key + ':' + row.reviewId, 'application', next);
        return project(next, selection);
      });
    }
    if (action.operation === 'recover') {
      if (!pending(saved.state) && saved.state !== 'complete') fail('case_planning_recovery_required');
      await port.admit(selection, saved, retiring(saved.state) ? 'recover-retirement' : 'recover');
      if (saved.state === 'complete') return project(saved, selection);
      if (retiring(saved.state)) return resolveRetirement(key, saved, await port.recoverRetirement(selection, saved));
      const response = await port.recover(selection, saved);
      if (response.status === 'absent') return markUncertain(key, saved, 'absent');
      if (response.status === 'fenced') return recordAuthoringFence(key, saved, response);
      if (response.status !== 'committed' || response.commandDigest !== saved.commandDigest) fail('case_planning_result_unavailable');
      return record(key, saved, response.result);
    }
    if (commandAt(saved, selection).expected_version !== action.caseVersion) fail('case_planning_selection_changed');
    const expectedState = action.operation === 'retry' ? 'absent' : 'prepared';
    if (saved.state !== expectedState) {
      await port.admit(selection, saved, 'view');
      return project(saved, selection);
    }
    await port.admit(selection, saved, action.operation);
    const reservation = await repo.update((read, journal) => {
      const row = getRow(read, key, selection, saved.reviewId);
      if (row.commandDigest !== saved.commandDigest) fail('case_planning_review_changed');
      if (row.state !== expectedState || row.attempt !== saved.attempt) return { row, send: false };
      if (action.operation !== 'retry' && row.expiresAt <= clock()) fail('case_planning_review_expired');
      const next = { ...row, state: 'applying', attempt: row.attempt + 1 };
      journal.document(key + ':' + row.reviewId, 'application', next);
      return { row: next, send: true };
    });
    if (!reservation.send) return project(reservation.row, selection);
    try {
      return await record(key, reservation.row, await port.execute(selection, reservation.row, action.operation));
    } catch {
      return markUncertain(key, reservation.row, 'unknown');
    }
  }

  return async action => {
    const op = action?.operation;
    const fields = { inspect: [], 'inspect-recovery': [], 'list-manifests': ['cursor'], 'list-evidence': ['kind', 'cursor'],
      'prepare-manifest': [], 'prepare-proposal': ['manifestRef'], 'prepare-directory': ['content'],
      'inspect-directory': [], 'inspect-directory-recovery': [], 'apply-directory': ['reviewId'], 'decline-directory': ['reviewId'],
      'recover-directory': ['reviewId'], 'retry-directory': ['reviewId'],
      'inspect-role': [], 'inspect-role-recovery': [], 'prepare-role': ['draft'], 'apply-role': ['reviewId'],
      'decline-role': ['reviewId'], 'recover-role': ['reviewId'], 'retry-role': ['reviewId'],
      apply: ['reviewId'], decline: ['reviewId'], recover: ['reviewId'], retry: ['reviewId'], 'retire-absent': ['reviewId'],
      'retire-current': ['reviewId'], 'retry-retirement': ['reviewId'] };
    const optional = op === 'prepare-proposal' && Object.hasOwn(action, 'evidenceSelection') ? ['evidenceSelection'] : [];
    if (!Object.hasOwn(fields, op) || !closed(action, ['operation', 'source', 'scope', 'caseId', 'caseVersion', ...fields[op], ...optional])
      || fields[op].includes('reviewId') && !uuid(action.reviewId)) fail('invalid_case_planning', 400);
    const lane = /-(role|directory)(?:-recovery)?$/.exec(op)?.[1];
    const selection = await select(action), key = keyFor(selection, lane);
    if (lane && op.startsWith('inspect-')) {
      const read = await repo.read(), current = document(read, key);
      const review = current ? getRow(read, key, selection, current.reviewId) : null;
      const recoveryOnly = op.endsWith('-recovery');
      const capabilities = lane === 'directory' ? {directoryAvailable: !recoveryOnly && await port.inspectDirectory(selection, action.caseVersion)}
        : {roleOptions: recoveryOnly ? null : await port.inspectRole(selection, action.caseVersion)};
      if (review && (!recoveryOnly || originalPending(review.state) || ['complete', 'retired'].includes(review.state))) {
        try { await port.admit(selection, review, 'view'); }
        catch { return {...capabilities, review: null}; }
        return {...capabilities, review: project(review, selection)};
      }
      return {...capabilities, review: null};
    }
    if (op === 'inspect' || op === 'inspect-recovery') {
      const recoveryOnly = op === 'inspect-recovery';
      const readiness = recoveryOnly ? null : await port.inspect(selection, action.caseVersion);
      const status = {readiness};
      const read = await repo.read(), current = document(read, key);
      const review = current ? getRow(read, key, selection, current.reviewId) : null;
      if (review) {
        if (recoveryOnly && !pending(review.state) && !['complete', 'retired'].includes(review.state)) {
          return { ...status, review: null };
        }
        try { await port.admit(selection, review, 'view'); }
        catch { return { ...status, review: null }; }
      }
      return { ...status, review: project(review, selection) };
    }
    if (op === 'list-manifests' || op === 'list-evidence') {
      if (action.cursor !== null && (typeof action.cursor !== 'string' || !action.cursor.length || action.cursor.length > 8192)) {
        fail('invalid_case_planning', 400);
      }
      if (op === 'list-manifests') return port.listManifests(selection, action.cursor, action.caseVersion);
      if (!['recipient-directory', 'role-binding'].includes(action.kind)) fail('invalid_case_planning', 400);
      return port.listEvidence(selection, action.kind, action.cursor, action.caseVersion);
    }
    if (op.startsWith('prepare-')) return prepare(selection, action, key);
    return write(selection, lane ? {...action, operation: op.slice(0, -(lane.length + 1))} : action, key);
  };
}
