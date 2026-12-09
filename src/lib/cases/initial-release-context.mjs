import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {stableJSON} from '../objects/bundle.mjs';

const handlingSchema = 'urn:service-management:case-handling-plan:v1';
const sourceSchema = 'urn:service-management:source-evidence:v1';
const proofSchema = 'service.case-proposal-procedure-origin.v1';
const reviewSchema = 'urn:service-management:handling-review:v1';
const digest = value => createHash('sha256').update(stableJSON(value)).digest('hex');
const fail = code => { throw Object.assign(Error(code), {code, status: 409}); };

/** Reads through the owner-validated Cases SDK port. Subject resolution grants no signing authority. */
export function createInitialReleaseContext({reader, resolveSelection}) {
  if (typeof reader?.read !== 'function' || typeof resolveSelection !== 'function') fail('invalid_release_composition');

  return async selection => {
    const {scope, caseId, proposalRef} = selection;
    if (proposalRef.store_id !== scope.storeId || proposalRef.schema_id !== handlingSchema) fail('release_selection_changed');
    let observation;
    async function read(operation, payload) {
      const response = await reader.read({sourceKey: scope.sourceKey, operation, resourceId: caseId, payload});
      const data = response?.result?.data;
      if (response?.schema !== 'zenith.hub-cases-observation.v1' || !equal(response.scope, scope)
        || response.operation !== operation || response.result?.schema !== 'service.query-result.v2'
        || response.result.operation !== operation || data?.case_id !== caseId
        || data.owner_observation?.store_id !== scope.storeId || data.owner_observation.dataset_epoch !== scope.datasetEpoch
        || observation && !equal(observation, data.owner_observation)) fail('release_selection_changed');
      observation = data.owner_observation;
      return data;
    }
    async function document(ref, schema) {
      const row = await read('case.object.read', {ref});
      if (!equal(row.object_ref, ref) || ref.schema_id !== schema || row.document?.recordSchema !== schema
        || row.document.id !== ref.object_id) fail('release_selection_changed');
      return row.document.record;
    }

    const handling = await read('case.handling.inspect', {});
    const content = await document(proposalRef, handlingSchema);
    if (!Array.isArray(content.source_refs) || !content.source_refs.length) fail('release_provenance_unavailable');
    const proofRef = content.source_refs.at(-1);
    const provenance = await document(proofRef, sourceSchema);
    const proof = provenance?.body;
    const original = {...content, source_refs: content.source_refs.slice(0, -1)};
    if (provenance.kind !== 'manifest' || proof?.schema !== proofSchema || proof.classification !== 'generated'
      || proof.proposal_artifact_id !== proposalRef.canonical_id || proof.handling_sha256 !== digest(original)
      || !equal(original.case_ref, proof.case_ref) || !equal(original.request_ref, proof.request_ref)
      || !equal(original.runtime?.runtime_store, proof.procedure?.runtime_store)
      || !equal(original.runtime?.pin, proof.procedure?.pin)
      || !Array.isArray(proof.runtime_support) || proof.runtime_support_sha256 !== digest(proof.runtime_support)) {
      fail('release_provenance_unavailable');
    }

    const admitted = await resolveSelection({selection, handling, provenance: proofRef})
      ?? {selection, subject:null, reviewRefs:[]};
    if (!equal(admitted.selection, selection) || !Array.isArray(admitted.reviewRefs)
      || admitted.reviewRefs.length > 16) fail('release_authority_changed');
    for (const ref of admitted.reviewRefs) {
      const review = await document(ref, reviewSchema);
      if (review.outcome !== 'accepted' || !equal(review.proposal_ref, proposalRef)
        || !equal(review.case_ref, content.case_ref) || !equal(review.request_ref, content.request_ref)) {
        fail('release_review_changed');
      }
    }
    if (!equal(await read('case.handling.inspect', {}), handling)) fail('release_selection_changed');
    return {selection: structuredClone(selection), handling, proposal: {ref: proposalRef, content},
      reviewRefs: admitted.reviewRefs, subject: admitted.subject, operations:admitted.operations??[],canRecover:admitted.canRecover===true,
      carryForward:admitted.carryForward??[]};
  };
}
