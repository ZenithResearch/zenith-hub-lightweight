/** Private composition for one approved Case and Procedure pairing at a time. */
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { executeOwned } from '../owned-process.mjs';
import { checkWitness, metadataWitness } from '../objects/file-witness.mjs';
import { bytes, safeDirectory } from '../requests/cutover-backup.mjs';
import { stableJSON } from '../objects/bundle.mjs';
import { caseViewScope } from './view-cache.mjs';
import { logicalStore, nativePlanningLimit, planningDisposition, planningDispositionJson,
  planningRecoveryJson, planningRetire, planningRetirementJson, reviewedDirectory, reviewedPlanning, reviewedRole } from './case-planning-controller.mjs';

const bridge = path.resolve('profiles/cases/reviewed_case_planning.py');
const query = 'case.plan.manifest.list';
const evidenceQuery = 'case.plan.evidence.list';
const recover = 'command.result.get';
const native = operation => `service.${operation}.v2`;
const operations = [query, evidenceQuery, recover, planningRetire, planningDisposition, ...Object.values(reviewedPlanning)].map(native);
const hash = raw => createHash('sha256').update(raw).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const absolute = value => typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value && !value.includes('\0');
const closed = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const fail = (code = 'case_planning_not_qualified') => { throw Object.assign(Error(code), { code, status: 409 }); };
const matchesStore = (scope, activationId) => ({ ...logicalStore(scope), activation_id: activationId });
const rowKey = (scope, caseId) => stableJSON([caseViewScope(scope), caseId]);

function issuerPin(issuer) {
  return closed(issuer, ['executable', 'executableSha256', 'configuration', 'configurationSha256'])
    && absolute(issuer.executable) && absolute(issuer.configuration)
    && digest(issuer.executableSha256) && digest(issuer.configurationSha256);
}

function endpointMatches(value) {
  try { const url = new URL(value); return url.origin === value && url.protocol === 'http:'
    && url.hostname === '127.0.0.1' && Boolean(url.port); }
  catch { return false; }
}

function checkBinding(binding) {
  if (!closed(binding, ['scope', 'caseId', 'subject', 'activationId', 'expiresAt', 'endpoint', 'issuer', 'preparation', 'bridgeSha256'])
    || !id(binding.caseId) || !id(binding.subject) || !uuid(binding.activationId)
    || !uuid(binding.scope?.storeId) || !uuid(binding.scope?.datasetEpoch) || !Number.isSafeInteger(binding.expiresAt)
    || !digest(binding.bridgeSha256) || !closed(binding.preparation, ['path', 'sha256'])
    || !absolute(binding.preparation.path) || !digest(binding.preparation.sha256)
    || !issuerPin(binding.issuer) || !endpointMatches(binding.endpoint)) fail();
  return rowKey(binding.scope, binding.caseId);
}

function grants(profile, binding) {
  const selected = profile.service_v2, resource = 'cases/' + binding.caseId;
  if (profile.schema !== 'castalia.wallet-service-command.service-case-planning.v2'
    || profile.application !== 'service' || profile.store_binding?.application !== 'service'
    || profile.store_binding?.subject_id !== binding.subject
    || !equal(selected?.expected_store, matchesStore(binding.scope, binding.activationId))
    || !Array.isArray(selected?.grants) || selected.grants.length > operations.length
    || selected.grants.some(grant => !closed(grant, ['operation', 'resource']) || grant.resource !== resource
      || !operations.includes(grant.operation))) fail();
  const embedded = selected.case_planning_recovery ?? [];
  if (!Array.isArray(embedded) || embedded.length > 2 || embedded.some(grant => !closed(grant, ['operation', 'resource'])
    || grant.resource !== resource || !Object.values(reviewedPlanning).map(native).includes(grant.operation))
    || new Set(selected.grants.map(grant => grant.operation)).size !== selected.grants.length
    || new Set(embedded.map(grant => grant.operation)).size !== embedded.length) fail();
  const has = operation => selected.grants.some(grant => grant.operation === native(operation));
  if ([recover, planningDisposition, planningRetire].some(has) !== (embedded.length > 0)) fail();
  const permitsOriginal = operation => embedded.some(grant => grant.operation === native(operation));
  const canRecover = operation => has(recover) && permitsOriginal(operation);
  const canReadDisposition = operation => has(planningDisposition) && permitsOriginal(operation);
  const canRetire = operation => has(planningRetire) && canReadDisposition(operation);
  return { has, canRecover, canReadDisposition, canRetire };
}

function summary(config) {
  const { procedure_id, source_ref, pin } = config.procedure_origin;
  return { procedureId: procedure_id, sourceRef: source_ref, pin };
}

export function createCasePlanningAccess({ root, resolveSdk, checkScope, readHandling, clock = Date.now,
  run = executeOwned }) {
  const directory = path.join(root, 'case-readers');
  const bindingPath = path.join(directory, 'case-planning-bindings.json');
  const directoryPath = path.join(directory, 'case-recipient-directory-bindings.json');
  const rolePath = path.join(directory, 'case-reviewed-role-bindings.json');

  async function readBindings(selection, filename, schema, check) {
    await checkScope(selection.scope);
    let configured;
    try {
      await safeDirectory(directory);
      const files = [await metadataWitness(directory, { directory: true }), await metadataWitness(filename)];
      const raw = await bytes(filename, { limit: 65536 });
      await checkWitness({ files });
      configured = { files, raw };
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      fail();
    }
    const values = JSON.parse(configured.raw);
    if (!closed(values, ['schema', 'bindings']) || values.schema !== schema
      || !Array.isArray(values.bindings) || values.bindings.length > 32) fail();
    const choices = new Map(values.bindings.map(binding => [check(binding), binding]));
    if (choices.size !== values.bindings.length) fail();
    const binding = choices.get(rowKey(selection.scope, selection.caseId));
    if (!binding || binding.expiresAt <= clock()) return null;
    return { binding, files: configured.files };
  }

  async function readIssuer(issuer) {
    const file = await metadataWitness(issuer.configuration);
    const raw = await bytes(issuer.configuration, { limit: 65536 });
    if (hash(raw) !== issuer.configurationSha256) fail();
    return { file, profile: JSON.parse(raw) };
  }

  async function resolve(selection) {
    const selected = await readBindings(selection, bindingPath, 'zenith.hub-case-planning-bindings.v1', checkBinding);
    if (!selected) return null;
    const { binding, files } = selected;
    const { file, profile } = await readIssuer(binding.issuer);
    const witness = { files: [...files, file] };
    await checkWitness(witness);
    return { binding, witness, grants: grants(profile, binding), bindingDigest: hash(stableJSON(binding)) };
  }

  async function resolveAuthoring(selection, purpose, kind) {
    const role = kind === 'role';
    const operation = role ? reviewedRole : reviewedDirectory;
    const descriptor = role ? 'case-reviewed-role' : 'case-recipient-directory';
    const selected = await readBindings(selection, role ? rolePath : directoryPath, `zenith.hub-${descriptor}-bindings.v1`, binding => {
      if (!closed(binding, ['scope', 'caseId', 'subject', 'activationId', 'expiresAt', 'endpoint', 'bridgeSha256', 'issue', 'recover',
        ...(role ? ['preparation'] : [])])
        || !id(binding.caseId) || !id(binding.subject) || !uuid(binding.activationId)
        || !uuid(binding.scope?.storeId) || !uuid(binding.scope?.datasetEpoch) || !Number.isSafeInteger(binding.expiresAt)
        || !digest(binding.bridgeSha256) || !endpointMatches(binding.endpoint) || !issuerPin(binding.recover)
        || binding.issue !== null && !issuerPin(binding.issue)
        || role && (!closed(binding.preparation, ['path', 'sha256']) || !absolute(binding.preparation.path) || !digest(binding.preparation.sha256))) fail();
      return rowKey(binding.scope, binding.caseId);
    });
    if (!selected) return null;
    const { binding, files } = selected;
    const resource = 'cases/' + binding.caseId;
    let issuer;
    for (const mode of purpose === 'issue' ? ['recover', 'issue'] : ['recover']) {
      issuer = binding[mode];
      if (!issuer) fail('case_planning_directory_not_admitted');
      const { file, profile } = await readIssuer(issuer);
      const writing = mode === 'issue';
      if (profile.schema !== (role ? 'castalia.wallet-service-command.service-reviewed-role.v2'
        : 'castalia.wallet-service-command.service-recipient-directory.v2')
        || profile.application !== 'service' || profile.store_binding?.application !== 'service'
        || profile.store_binding?.subject_id !== binding.subject
        || !equal(profile.service_v2?.expected_store, matchesStore(binding.scope, binding.activationId))
        || !equal(profile.service_v2.grants, [{ operation: native(writing ? operation : recover), resource }])
        || !equal(profile.service_v2.case_planning_recovery ?? [], writing ? [] : [{ operation: native(operation), resource }])) {
        fail('case_planning_directory_not_admitted');
      }
      files.push(file);
    }
    const witness = { files };
    if (purpose === 'issue') {
      const executable = await metadataWitness(issuer.executable);
      if (hash(await bytes(issuer.executable, {privateFile: false})) !== issuer.executableSha256) fail();
      witness.files.push(executable);
    }
    await checkWitness(witness);
    return { binding: {...binding, issuer}, witness, bindingDigest: hash(stableJSON(binding)) };
  }

  const resolveDirectory = (selection, purpose) => resolveAuthoring(selection, purpose, 'directory');

  async function preparation(selected) {
    const { binding } = selected, { path: file, sha256 } = binding.preparation;
    const extra = await metadataWitness(file);
    const raw = await bytes(file, { limit: 262144 });
    if (hash(raw) !== sha256) fail();
    const witness = { files: [...selected.witness.files, extra] };
    await checkWitness(witness);
    const config = JSON.parse(raw);
    if (!closed(config, ['schema', 'case_ref', 'procedure_origin', 'runtime_endpoint', 'service_reader',
      'publication_reader', 'planning_reader', 'proposal'])
      || config.schema !== 'zenith.hub-reviewed-case-plan-preparation.v1'
      || config.case_ref?.canonical_id !== binding.caseId || config.case_ref?.store_id !== binding.scope.storeId
      || config.case_ref?.dataset_epoch !== binding.scope.datasetEpoch || !config.procedure_origin
      || config.proposal !== null && typeof config.proposal !== 'object') fail();
    return { config, witness };
  }

  async function sdk(selection, selected, body, moreFiles = []) {
    const sdk = await resolveSdk(selection.scope);
    if (!sdk) fail();
    const bridgeWitness = await metadataWitness(bridge);
    if (hash(await bytes(bridge, { privateFile: false, limit: 262144 })) !== selected.binding.bridgeSha256) fail();
    const witness = { files: [...selected.witness.files, ...moreFiles, bridgeWitness, ...sdk.softwareWitness.files],
      links: sdk.softwareWitness.links };
    await checkWitness(witness);
    try {
      const result = await run(sdk.python, ['-I', bridge], {
        cwd: directory, env: {}, input: JSON.stringify(body),
        timeout: body.mode === 'prepare' && body.kind === 'proposal' || ['role-options', 'prepare-role'].includes(body.mode) ? 45000 : 25000,
        maxInput: 6_000_000, maxBuffer: 2_100_000,
      });
      const value = JSON.parse(result.stdout);
      if (closed(value, ['error'])) fail(['case_planning_not_qualified', 'case_planning_selection_changed',
        'case_planning_result_unavailable', 'case_planning_authored_source_required', 'case_planning_evidence_not_admitted',
        'case_planning_invalid_directory'].includes(value.error)
        ? value.error : 'case_planning_result_unavailable');
      if (!closed(value, ['result'])) fail('case_planning_result_unavailable');
      return value.result;
    } finally {
      await checkWitness(witness);
      await checkScope(selection.scope);
      if (selected.binding.expiresAt <= clock()) fail();
    }
  }

  async function nativeCall(selection, selected, mode, requestJson) {
    const { binding, witness } = selected, { issuer } = binding;
    if (Buffer.byteLength(requestJson) > nativePlanningLimit) fail('case_planning_review_changed');
    const executable = await metadataWitness(issuer.executable);
    const image = await bytes(issuer.executable, { privateFile: false });
    if (hash(image) !== issuer.executableSha256) fail();
    const files = [...witness.files, executable];
    await checkWitness({ files });
    let proof;
    try {
      proof = await run(issuer.executable, [mode, '--config', issuer.configuration, '--config-sha256', issuer.configurationSha256], {
        cwd: path.dirname(issuer.configuration), env: {}, input: requestJson, timeout: 8000, maxBuffer: 4_400_000,
      });
    } finally {
      await checkWitness({ files });
      await checkScope(selection.scope);
      if (binding.expiresAt <= clock()) fail();
    }
    const envelope = JSON.parse(proof.stdout);
    if (!closed(envelope, ['schema', 'packet_hex', 'signed_context_hex']) || envelope.schema !== 'service.secs-envelope.v1'
      || ![envelope.packet_hex, envelope.signed_context_hex].every(value => typeof value === 'string' && /^(?:[a-f0-9]{2})+$/.test(value))) fail();
    return sdk(selection, selected, { mode, endpoint: binding.endpoint, requestJson,
      authorityBase64: Buffer.from(proof.stdout, 'utf8').toString('base64') }, [executable]);
  }

  async function admit(selection, row, purpose) {
    if (row.kind === 'directory' || row.kind === 'role') {
      const readOnly = purpose === 'recover' || purpose === 'view';
      const selected = await resolveAuthoring(selection, readOnly ? 'recover' : 'issue', row.kind);
      if (!selected || row.subject !== selected.binding.subject || row.activationId !== selected.binding.activationId) fail();
      if (!readOnly) {
        const command = JSON.parse(row.commandJson), payload = command.payload;
        const current = await directoryCase(selection, selected);
        if (selected.bindingDigest !== row.bindingDigest || current.case.version !== command.expected_version
          || !equal(current.case_ref, payload.case_ref) || !equal(current.source_request_ref, payload.request_ref)
          || !equal(current.policy_ref, payload.policy_ref)) fail('case_planning_selection_changed');
        if (row.kind === 'role' && (await roleSdk(selection, selected, 'role-options')).optionsRef !== row.roleOptionsRef) {
          fail('case_planning_selection_changed');
        }
        if (row.kind === 'role') await preflightAuthoring(selection, selected, row, 'role');
      }
      return selected;
    }
    const selected = await resolve(selection);
    const operation = reviewedPlanning[row.kind];
    if (!selected || row.subject !== selected.binding.subject || row.activationId !== selected.binding.activationId) fail();
    if (purpose === 'recover') {
      if (!selected.grants.canRecover(operation)) fail();
    } else if (purpose === 'recover-retirement') {
      if (!selected.grants.canReadDisposition(operation)) fail();
    } else if (purpose === 'retire') {
      if (!selected.grants.canRetire(operation)) fail();
      const current = await readHandling(selection);
      const original = JSON.parse(row.commandJson);
      if (current?.case?.version !== original.expected_version || current?.lane !== 'guarded_v2'
        || !equal(current.owner_observation, matchesStore(selection.scope, row.activationId))) fail('case_planning_selection_changed');
    } else if (purpose !== 'view') {
      if (selected.bindingDigest !== row.bindingDigest || !selected.grants.has(operation)
        || !selected.grants.canRecover(operation)) fail();
      const command = JSON.parse(row.commandJson), payload = command.payload;
      const references = row.kind === 'manifest' ? payload : payload.content;
      const current = await readHandling(selection);
      if (current?.lane !== 'guarded_v2' || current.case?.state !== 'open' || current.case?.current_plan_revision_id !== null
        || current.legacy_plan || current.selected_release_id !== null || current.active_replacement_intent_id !== null
        || current.case?.version !== command.expected_version
        || !equal(current.owner_observation, matchesStore(selection.scope, row.activationId))
        || !equal(current.case_ref, references.case_ref) || !equal(current.source_request_ref, references.request_ref)
        || !equal(current.policy_ref, payload.policy_ref)) fail('case_planning_selection_changed');
    }
    return selected;
  }

  function recoverOriginal(selection, selected, row) {
    return nativeCall(selection, selected, 'query', planningRecoveryJson(row.commandJson, randomUUID()));
  }

  async function directoryCase(selection, selected) {
    const current = await readHandling(selection);
    if (current?.lane !== 'guarded_v2' || current.case?.state !== 'open' || current.case?.current_plan_revision_id !== null
      || !equal(current.owner_observation, matchesStore(selection.scope, selected.binding.activationId))
      || !current.case_ref || !current.source_request_ref || !current.policy_ref) fail('case_planning_selection_changed');
    return current;
  }

  async function roleSdk(selection, selected, mode, extra = {}) {
    const {binding} = selected;
    const {witness} = await preparation(selected);
    return sdk(selection, {...selected, witness}, {mode, endpoint: binding.endpoint,
      serviceStore: matchesStore(selection.scope, binding.activationId), subject: binding.subject,
      caseId: selection.caseId, preparation: binding.preparation, ...extra});
  }

  async function preflightAuthoring(selection, selected, value, kind) {
    const recovery = await resolveAuthoring(selection, 'recover', kind);
    if (!recovery || recovery.bindingDigest !== selected.bindingDigest
      || Buffer.byteLength(planningRecoveryJson(value.commandJson, randomUUID())) > nativePlanningLimit) fail();
    const original = await recoverOriginal(selection, recovery, value);
    if (original.status === 'fenced' && original.commandDigest === value.commandDigest) {
      fail(original.fence === 'retained_directory_identity' ? 'case_planning_directory_id_used' : 'case_planning_selection_changed');
    }
    if (original.status !== 'absent') fail('case_planning_result_unavailable');
    if (kind === 'role' && (original.roleResponseSchema !== 'active' || original.commandDigest !== value.commandDigest)) {
      fail('case_planning_role_schema_not_active');
    }
  }

  return {
    async inspectRole(selection, caseVersion) {
      try {
        const selected = await resolveAuthoring(selection, 'issue', 'role');
        if (!selected || (await directoryCase(selection, selected)).case.version !== caseVersion) return null;
        return await roleSdk(selection, selected, 'role-options');
      } catch { return null; }
    },
    async inspectDirectory(selection, caseVersion) {
      try {
        const selected = await resolveDirectory(selection, 'issue');
        return Boolean(selected && await resolveSdk(selection.scope)
          && (await directoryCase(selection, selected)).case.version === caseVersion);
      } catch { return false; }
    },
    async inspect(selection, caseVersion) {
      const selected = await resolve(selection);
      if (!selected) return { state: 'unavailable', reason: 'case_planning_not_configured' };
      try {
        const sdk = await resolveSdk(selection.scope);
        if (!sdk) fail();
        const { config } = await preparation(selected);
        const current = await readHandling(selection);
        if (current.case?.version !== caseVersion) fail('case_planning_selection_changed');
        if (!equal(current.case_ref, config.case_ref)
          || !equal(current.owner_observation, matchesStore(selection.scope, selected.binding.activationId))
          || current.case?.state !== 'open' || current.case?.current_plan_revision_id !== null
          || current.lane !== 'guarded_v2' || current.legacy_plan || current.active_replacement_intent_id !== null) {
          return { state: 'unavailable', reason: 'case_planning_selection_changed' };
        }
        return { state: 'available', procedure: summary(config), canListManifests: selected.grants.has(query),
          ...(selected.grants.has(evidenceQuery) ? { canListEvidence: true } : {}),
          canVerify: selected.grants.has(reviewedPlanning.manifest) && selected.grants.canRecover(reviewedPlanning.manifest),
          canRetireManifest: selected.grants.canRetire(reviewedPlanning.manifest),
          canRetireProposal: selected.grants.canRetire(reviewedPlanning.proposal),
          canPrepareProposal: config.proposal !== null && selected.grants.has(reviewedPlanning.proposal)
            && selected.grants.canRecover(reviewedPlanning.proposal) };
      } catch (error) {
        await checkScope(selection.scope);
        if (error?.code === 'case_planning_selection_changed') throw error;
        return { state: 'unavailable', reason: 'case_planning_not_qualified' };
      }
    },
    async listManifests(selection, cursor, caseVersion) {
      const selected = await resolve(selection);
      if (!selected?.grants.has(query)) fail();
      const { config, witness } = await preparation(selected);
      const current = await readHandling(selection);
      if (current.case?.version !== caseVersion || !equal(current.case_ref, config.case_ref)
        || !equal(current.owner_observation, matchesStore(selection.scope, selected.binding.activationId))) {
        fail('case_planning_selection_changed');
      }
      const result = await nativeCall(selection, { ...selected, witness }, 'query', stableJSON({
        schema: 'service.query.v2', request_id: randomUUID(), operation: query,
        expected_store: logicalStore(selection.scope), resource: { kind: 'Case', id: selection.caseId },
        payload: { expected_activation_id: selected.binding.activationId,
          runtime_store: config.procedure_origin.runtime_store, pin: config.procedure_origin.pin, limit: 25, cursor },
      }));
      if (result.case_id !== selection.caseId || !equal(result.owner_observation, matchesStore(selection.scope, selected.binding.activationId))
        || !Array.isArray(result.rows) || result.rows.length > 25) fail('case_planning_result_unavailable');
      const admitted = result.rows.filter(row => equal(row.reviewed_observation?.procedure_origin, config.procedure_origin)
        && equal(row.reviewed_observation?.case_ref, config.case_ref)
        && equal(row.reviewed_observation?.request_ref, current.source_request_ref)
        && equal(row.reviewed_observation?.policy_ref, current.policy_ref));
      return { rows: admitted.map(row => ({ manifestRef: row.manifest_ref, sourceRevision: row.source_revision,
        draftSha256: row.draft_sha256, reviewed: true })), nextCursor: result.next_cursor };
    },
    async listEvidence(selection, kind, cursor, caseVersion) {
      const selected = await resolve(selection);
      if (!selected?.grants.has(evidenceQuery)) fail('case_planning_evidence_not_admitted');
      const { config, witness } = await preparation(selected);
      const current = await readHandling(selection);
      const store = matchesStore(selection.scope, selected.binding.activationId);
      if (current.case?.version !== caseVersion || !equal(current.case_ref, config.case_ref)
        || !equal(current.owner_observation, store)) fail('case_planning_selection_changed');
      const result = await nativeCall(selection, { ...selected, witness }, 'query', stableJSON({
        schema: 'service.query.v2', request_id: randomUUID(), operation: evidenceQuery,
        expected_store: logicalStore(selection.scope), resource: { kind: 'Case', id: selection.caseId },
        payload: { expected_activation_id: selected.binding.activationId, kind, cursor, limit: 25,
          procedure_origin: kind === 'role-binding' ? config.procedure_origin : null },
      }));
      if (result.case_id !== selection.caseId || !equal(result.owner_observation, store) || result.kind !== kind
        || !Array.isArray(result.rows) || result.rows.length > 25) fail('case_planning_result_unavailable');
      return { rows: result.rows, nextCursor: result.next_cursor };
    },
    async prepare(selection, action) {
      if (action.kind === 'role') {
        const selected = await resolveAuthoring(selection, 'issue', 'role');
        if (!selected) fail();
        const {binding} = selected;
        const value = await roleSdk(selection, selected, 'prepare-role', {requestId: action.requestId, draft: action.draft});
        await preflightAuthoring(selection, selected, value, 'role');
        return {...value, activationId: binding.activationId, subject: binding.subject,
          expiresAt: binding.expiresAt, bindingDigest: selected.bindingDigest, canRetire: false};
      }
      if (action.kind === 'directory') {
        const selected = await resolveDirectory(selection, 'issue');
        if (!selected) fail('case_planning_directory_not_admitted');
        const current = await directoryCase(selection, selected), {binding} = selected;
        const command = {schema: 'service.command.v2', request_id: action.requestId, operation: reviewedDirectory,
          expected_store: logicalStore(selection.scope), resource: {kind: 'Case', id: selection.caseId}, expected_version: current.case.version,
          payload: {expected_activation_id: binding.activationId, case_ref: current.case_ref, request_ref: current.source_request_ref,
            request_version: current.source_request_ref.canonical_version, policy_ref: current.policy_ref, previous_ref: null,
            content: action.content}};
        const value = await sdk(selection, selected, {mode: 'prepare-directory', command});
        await preflightAuthoring(selection, selected, value, 'directory');
        return {...value, activationId: binding.activationId, subject: binding.subject,
          expiresAt: binding.expiresAt, bindingDigest: selected.bindingDigest, canRetire: false};
      }
      const selected = await resolve(selection), operation = reviewedPlanning[action.kind];
      if (!selected?.grants.has(operation) || !selected.grants.canRecover(operation)) fail();
      const { config, witness } = await preparation(selected);
      if (action.kind === 'proposal' && config.proposal === null) fail('case_planning_authored_source_required');
      const { binding } = selected;
      const value = await sdk(selection, { ...selected, witness }, {
        mode: 'prepare', endpoint: binding.endpoint, serviceStore: matchesStore(selection.scope, binding.activationId),
        subject: binding.subject, caseId: selection.caseId, preparation: binding.preparation, ...action,
      });
      return { ...value, activationId: binding.activationId, subject: binding.subject,
        expiresAt: binding.expiresAt, bindingDigest: selected.bindingDigest, canRetire: selected.grants.canRetire(operation) };
    },
    admit,
    async execute(selection, row, phase) {
      return nativeCall(selection, await admit(selection, row, phase), 'issue', row.commandJson);
    },
    async recover(selection, row) {
      return recoverOriginal(selection, await admit(selection, row, 'recover'), row);
    },
    async executeRetirement(selection, row) {
      return nativeCall(selection, await admit(selection, row, 'retire'), 'issue',
        planningRetirementJson(row.commandJson, row.retirement.requestId));
    },
    async recoverRetirement(selection, row) {
      return nativeCall(selection, await admit(selection, row, 'recover-retirement'), 'query',
        planningDispositionJson(row.commandJson, randomUUID(), row.retirement.requestId));
    },
    async retireAbsent(selection, row, caseVersion) {
      const selected = await admit(selection, row, row.retirement ? 'recover-retirement' : 'recover');
      const original = JSON.parse(row.commandJson);
      const { witness } = await preparation(selected);
      const { binding } = selected;
      const serviceStore = matchesStore(selection.scope, row.activationId);
      const current = await sdk(selection, { ...selected, witness }, {
        mode: 'current-case', endpoint: binding.endpoint, serviceStore, subject: binding.subject,
        caseId: selection.caseId, preparation: binding.preparation,
      });
      if (current?.case_id !== selection.caseId || current.case_version !== caseVersion
        || current.case_version <= original.expected_version || current.lane !== 'guarded_v2'
        || !equal(current.owner_observation, serviceStore)) fail('case_planning_original_still_admissible');
      if (row.retirement) {
        return nativeCall(selection, { ...selected, witness }, 'query',
          planningDispositionJson(row.commandJson, randomUUID(), row.retirement.requestId));
      }
      return recoverOriginal(selection, { ...selected, witness }, row);
    },
  };
}
