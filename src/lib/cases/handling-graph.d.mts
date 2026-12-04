import type {CasesScope} from '../../vendor/zenith-ui/Cases/CasesTypes';
import type {CaseGraphEvidenceRef,CaseGraphModel} from '../../vendor/zenith-ui/Cases/CaseGraphTypes';

/** Owner-validated service.object-ref.v1. All operational pins remain intact. */
export type RetainedServiceRef={
 schema:'service.object-ref.v1';store_id:string;dataset_epoch:string;object_id:string;object_revision:number;
 sha256:string;byte_length:number;object_type:string;canonical_id:string;canonical_version:number;
 schema_id:string;schema_sha256:string;context_id:string;context_sha256:string;
 definition_set_digest:string;profile_id:string;profile_sha256:string;
};
export type CaseGraphReadOptions={
 scope:CasesScope;caseId:string;casePlanId?:string|null;cursor?:string|null;nodeLimit?:number;edgeLimit?:number;
};
export type CaseContentReadOptions=Omit<CaseGraphReadOptions,'nodeLimit'|'edgeLimit'>&{maxChars?:number};
export type CaseNodeReadOptions=Omit<CaseGraphReadOptions,'nodeLimit'>&{nodeId:string};
export type CaseGraphReadResult={
 schema:'zenith.hub-case-graph.v1';model:CaseGraphModel;
 ownerObservation:{store_id:string;dataset_epoch:string;activation_id:string};
 retained:null|{planRef:RetainedServiceRef;caseRef:RetainedServiceRef;requestRef:RetainedServiceRef;
  contentSchema:string;hasGraph:boolean;contentReader:'retained-typed-content';summaryOnly:true};
};
export type CaseContentReadResult={
 schema:'zenith.hub-case-content.v1';scope:CasesScope;caseId:string;casePlanId:string;reference:RetainedServiceRef;
 representation:'retained-typed-content-json';text:string;
 coverage:{complete:boolean;totalCharacters:number;offset:number;nextCursor:string|null};
};
export type ValidatedCaseRead=(action:{sourceKey:string;operation:string;resourceId:string;payload:Record<string,unknown>})=>Promise<unknown>;
export type CaseNodeReadResult={
 schema:'zenith.hub-case-node.v1';scope:CasesScope;caseId:string;casePlanId:string;reference:RetainedServiceRef;
 node:{id:string;label:string;kind:'task'|'review'|'milestone'|'external-event';instructions:string;content_refs:RetainedServiceRef[];
  responsibility:null|{entity:null|{iri:string;type:'zn:Entity'|'zn:Person'|'zn:Agent'};role_id:string|null;source_ref:RetainedServiceRef;
   route:null|{source_ref:RetainedServiceRef;route_id:string;transport:'matrix'|'local-subagent'}};
  evidence_requirements:string[];review_requirement_ids:string[]};
 reviewRequirements:{requirement_id:string;description:string;reviewer_entities:{iri:string;type:'zn:Entity'|'zn:Person'|'zn:Agent'}[];
  role_source_ref:RetainedServiceRef|null;evidence_schema:{id:string;sha256:string};max_age_seconds:number;node_ids:string[]}[];
 observations:{execution:'unavailable';dispatch:'unavailable';delivery:'unavailable';response:'unavailable';review:'not-observed'};
 edges:{id:string;from:string;to:string;kind:'depends_on'|'references'|'revises'}[];
 coverage:{complete:boolean;totalEdges:number;offset:number;nextCursor:string|null};
};
/** Supply the existing authenticated and owner-schema-validated createCaseReader().read. */
export function createCaseHandlingGraphReader(options:{read:ValidatedCaseRead}):{
 read(options:CaseGraphReadOptions):Promise<CaseGraphReadResult>;
 readContent(options:CaseContentReadOptions):Promise<CaseContentReadResult>;
 readNode(options:CaseNodeReadOptions):Promise<CaseNodeReadResult>;
};
export function caseGraphEvidenceRef(ref:RetainedServiceRef):CaseGraphEvidenceRef;
/** Bounded pure page projection for already owner-validated declared graph data. */
export function boundedCaseGraphPage(graph:{nodes:{id:string;label:string;kind:string;instructions:string;evidence_requirements:string[];responsibility:unknown}[];
 edges:{id:string;from:string;to:string;kind:string}[]},options:{cursor?:string|null;binding:string;nodeLimit:number;edgeLimit:number}):import('../../vendor/zenith-ui/Cases/CaseGraphTypes').DeclaredCaseGraph;
