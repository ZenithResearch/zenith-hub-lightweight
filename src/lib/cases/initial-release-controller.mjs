import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';

const initialOperation = 'case.plan.approve-and-release';
const schema = 'service.command.v2';
const journalSchema = 'zenith.hub-case-initial-release.v1';
const operationKey = 'cases:initial-release:';
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = code => { throw Object.assign(Error(code), {code, status: 409}); };
const val = (read, key) => read.state.documents.find(entry => entry.key === key)?.value;
const id = () => randomUUID();
const stable = value => JSON.stringify(value, (_, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
  ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
const identifier = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const originalDigest = command => digest(schema + '\0' + stable(command));

function selectionKey(selection, workflow) {
  if (!selection?.scope || !identifier(selection.caseId) || typeof selection.scope.storeId !== 'string'
    || typeof selection.scope.datasetEpoch !== 'string' || !sha(selection.proposalRef?.sha256)) fail('invalid_release_selection');
  return workflow.key + digest(stable([selection.scope.storeId, selection.scope.datasetEpoch, selection.caseId,
    ...(workflow.operation===initialOperation?[]:[selection.proposalRef.sha256])]));
}

function verifyResult(result, saved, workflow) {
  const {command} = saved,{payload,expected_store,resource}=command;
  if (result?.schema !== 'service.result.v2' || result.operation !== command.operation || result.request_id !== command.request_id
    || result.authority?.subject !== saved.subject || result.authority.mode !== 'verified_call' || result.case?.id !== resource.id
    || result.case?.state !== 'planned' || result.store?.store_id !== expected_store.store_id
    || result.store?.dataset_epoch !== expected_store.dataset_epoch || result.store?.activation_id !== saved.activationId
    || !workflow.verify(result,payload,saved)) {
    fail('release_result_unavailable');
  }
}

const initial={operation:initialOperation,journal:journalSchema,key:operationKey,
  prepare:()=>({expected_previous_plan:null}),
  current(state){return state.handling.case.state==='open'&&state.handling.case.current_plan_revision_id===null;},
  verify(result,payload){
    const release=result.release;
    return result.plan_ref?.canonical_id===payload.plan_id&&result.case.current_plan_revision_id===payload.plan_id
      &&release?.release_id===payload.release_id&&release.plan_id===payload.plan_id&&equal(release.plan_ref,result.plan_ref)
      &&equal(release.proposal_ref,payload.proposal_ref)&&equal(release.runtime_store,payload.runtime_store);
  },
  completed:row=>({release:{releaseId:row.command.payload.release_id,planId:row.command.payload.plan_id}}),
};

/** authorize checks current access without signing. Only execute may acquire a command proof. */
export function createInitialReleaseController({repo, reviewContext, authorize, execute, recover, clock = Date.now, nextId = id, workflow=initial}) {
  if (typeof repo?.read !== 'function' || typeof repo?.update !== 'function'
    || [reviewContext, authorize, execute, recover, clock, nextId].some(port => typeof port !== 'function')) {
    fail('invalid_release_composition');
  }
  const keyFor=selection=>workflow.selectionKey?workflow.selectionKey(selection):selectionKey(selection,workflow);
  const operationFor=selection=>workflow.operationFor?workflow.operationFor(selection):workflow.operation;
  function validateOriginal(row){
    if(row&&(!row.selection||row.schema!==workflow.journal||row.command?.schema!==schema||row.command.operation!==operationFor(row.selection)
      ||!(workflow.matchesOriginal?workflow.matchesOriginal(row):equal(row.command.payload?.proposal_ref,row.selection.proposalRef))
      ||row.commandDigest!==originalDigest(row.command)))fail('release_journal_changed');
    return row;
  }

  function project(row) {
    if (!row) return null;
    const {reviewId, state, expiresAt, commandDigest, selection, command} = row;
    return {reviewId, state, expiresAt, selection: structuredClone(selection),
      original: {requestId: command.request_id, commandDigest},
      ...(state === 'prepared' ? {reason: command.payload.reason,...(workflow.review?.(row)??{})} : {}),
      ...(state === 'complete' ? workflow.completed(row) : {})};
  }

  async function current(selection) {
    const value = await reviewContext(structuredClone(selection));
    if (!equal(value?.selection, selection) || !value?.handling?.case || !value?.handling?.source_request
      || value.handling.case.id !== selection.caseId || value.handling.case.service_request_id !== value.handling.source_request.id
      || value.handling.lane !== 'guarded_v2' || !workflow.preparePayload&&!equal(value.proposal?.ref, selection.proposalRef)
      || value.handling.owner_observation?.store_id !== selection.scope.storeId
      || value.handling.owner_observation?.dataset_epoch !== selection.scope.datasetEpoch) fail('release_selection_changed');
    return value;
  }

  async function approveOriginal(row, purpose) {
    const admission = await authorize({selection: structuredClone(row.selection), command: structuredClone(row.command),
      commandDigest: row.commandDigest, subject: row.subject, activationId: row.activationId, purpose});
    if (admission?.subject !== row.subject || admission.activationId !== row.activationId
      || admission.commandDigest !== row.commandDigest) fail('release_authority_changed');
    return admission;
  }

  async function complete(key, saved, result) {
    verifyResult(result, saved, workflow);
    return repo.update((read, write) => {
      const old = validateOriginal(val(read, key));
      if (old?.reviewId !== saved.reviewId || old.commandDigest !== saved.commandDigest) fail('release_review_changed');
      if (old.state === 'complete') return project(old);
      if (!['applying', 'unknown'].includes(old.state)) fail('release_review_changed');
      const next = {...old, state: 'complete', result: structuredClone(result)};
      write.document(key, 'application', next);
      return project(next);
    });
  }

  return {
    async inspect(selection) {
      const key = keyFor(selection);
      await current(selection);
      const saved = validateOriginal(val(await repo.read(), key));
      return saved && equal(saved.selection, selection) ? project(saved) : null;
    },

    async prepare(selection, reason, options) {
      const key = keyFor(selection), state = await current(selection);
      const {handling, proposal, reviewRefs, subject} = state;
      const {case: selected, source_request: request, policy_ref: policy, owner_observation: owner} = handling;
      const now = clock(), window = Math.min(300000, handling.policy?.max_decision_seconds * 1000);
      const proposalCurrent=workflow.preparePayload||(
        handling.active_replacement_intent_id===null&&proposal?.content?.runtime?.runtime_store
        &&proposal.ref.dataset_epoch===selection.scope.datasetEpoch
        &&equal(proposal.content.case_ref,handling.case_ref)&&equal(proposal.content.request_ref,handling.source_request_ref));
      if (!workflow.current(state) || !proposalCurrent || !policy || !Array.isArray(reviewRefs)
        || !identifier(subject) || !Number.isSafeInteger(window) || window < 1000
        || typeof reason !== 'string' || !reason.trim() || reason.length > 4096 || !reason.isWellFormed() || reason.includes('\0')) {
        fail('release_review_unavailable');
      }
      const expiresAt = now + window;
      const requestId=nextId();
      const payload=workflow.preparePayload?workflow.preparePayload(state,{reason,expiresAt,nextId})
        : {decision_id: nextId(), request_version: request.version, policy_ref: policy, review_refs: reviewRefs,
          reason, valid_until: new Date(expiresAt).toISOString(), release_id: nextId(), plan_id: nextId(),
          proposal_ref: proposal.ref, runtime_store: proposal.content.runtime.runtime_store,...workflow.prepare(state,options,nextId)};
      const command = {schema, request_id:requestId, operation:operationFor(selection),
        expected_store: {store_id: owner.store_id, dataset_epoch: owner.dataset_epoch},
        resource: {kind: 'Case', id: selected.id}, expected_version: selected.version,payload};
      const row = {schema: workflow.journal, reviewId: nextId(), state: 'prepared', selection: structuredClone(selection),
        subject, activationId: owner.activation_id, expiresAt, command, commandDigest: originalDigest(command),
        ...(workflow.reviewBasis?{basis:workflow.reviewBasis(state)}:{})};
      await approveOriginal(row, 'review');
      return repo.update((read, write) => {
        const old = validateOriginal(val(read, key));
        workflow.checkConcurrent?.(read,key,selection);
        if (old && ['applying', 'unknown', 'complete'].includes(old.state)) fail('release_original_required');
        if (old?.state === 'prepared' && old.expiresAt > clock()) {
          if (!equal(old.selection, selection) || old.command.payload.reason !== reason
              || !equal(old.basis,row.basis)
              || workflow.samePending&&!workflow.samePending(old.command.payload,row.command.payload))fail('release_review_pending');
          return project(old);
        }
        if (row.expiresAt <= clock()) fail('release_review_expired');
        write.document(key, 'application', row);
        return project(row);
      });
    },

    async declineReview(selection, reviewId) {
      const key = keyFor(selection);
      await current(selection);
      return repo.update((read, write) => {
        const row = validateOriginal(val(read, key));
        if (row?.reviewId !== reviewId || row.state !== 'prepared' || !equal(row.selection, selection)) fail('release_review_changed');
        const next = {...row, state: 'declined'};
        write.document(key, 'application', next);
        return project(next);
      });
    },

    async apply(selection, reviewId) {
      const key = keyFor(selection), original = validateOriginal(val(await repo.read(), key));
      if (original?.reviewId !== reviewId || !equal(original.selection, selection)) fail('release_review_changed');
      const basis = await current(selection), {handling, reviewRefs, subject} = basis;
      if (['applying', 'unknown', 'complete'].includes(original.state)) return project(original);
      if (original.state !== 'prepared') fail('release_review_changed');
      const dependenciesCurrent=workflow.reviewBasis?equal(workflow.reviewBasis(basis),original.basis)
        :handling.source_request.version===original.command.payload.request_version
          &&equal(handling.policy_ref,original.command.payload.policy_ref)&&equal(reviewRefs,original.command.payload.review_refs);
      if (!workflow.current(basis,original.command.payload) || !dependenciesCurrent
        || handling.case.version !== original.command.expected_version
        || handling.owner_observation.activation_id !== original.activationId || subject !== original.subject) {
        fail('release_selection_changed');
      }
      const auth = await approveOriginal(original, 'apply');
      const reservation = await repo.update((read, write) => {
        const old = validateOriginal(val(read, key));
        if (old?.reviewId !== reviewId || old.commandDigest !== original.commandDigest) fail('release_review_changed');
        if (['applying', 'unknown', 'complete'].includes(old.state)) return {row: old, send: false};
        if (old.state !== 'prepared') fail('release_review_changed');
        if (old.expiresAt <= clock()) fail('release_review_expired');
        const row = {...old, state: 'applying'};
        write.document(key, 'application', row);
        return {row, send: true};
      });
      const row = reservation.row;
      if (!reservation.send) return project(row);
      try {
        const result = await execute(structuredClone(row.command), auth);
        return await complete(key, row, result);
      } catch {
        return repo.update((read, write) => {
          const old = validateOriginal(val(read, key));
          if (old?.reviewId !== row.reviewId || old.commandDigest !== row.commandDigest) fail('release_review_changed');
          if (old.state !== 'applying') return project(old);
          const next = {...old, state: 'unknown'};
          write.document(key, 'application', next);
          return project(next);
        });
      }
    },

    async recover(selection, {requestId, commandDigest}) {
      const key = keyFor(selection), row = validateOriginal(val(await repo.read(), key));
      if (!equal(row?.selection, selection) || row.command.request_id !== requestId || row.commandDigest !== commandDigest
        || !['applying', 'unknown', 'complete'].includes(row.state)) fail('release_original_required');
      await current(selection);
      const auth = await approveOriginal(row, 'recover');
      if (row.state === 'complete') return project(row);
      const response = await recover(structuredClone(row.command), auth);
      if (response?.command_digest !== commandDigest) fail('release_result_unavailable');
      return complete(key, row, response.result);
    },
  };
}
