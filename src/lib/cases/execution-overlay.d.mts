import type {CaseGraphModel,CaseGraphObservation} from '../../vendor/zenith-ui/Cases/CaseGraphTypes';
import type {CaseGraphReadOptions,CaseGraphReadResult,RetainedServiceRef,ValidatedCaseRead,CaseNodeReadOptions,CaseNodeReadResult,CaseContentReadOptions,CaseContentReadResult} from './handling-graph.mjs';
export type RuntimeObservationBinding={scope:CaseGraphReadOptions['scope'];caseId:string;planRef:RetainedServiceRef;
 runtimeStore:{store_id:string;dataset_epoch:string;activation_id:string};pin:{process_id:string;process_version:string;compilation_hash:string}};
/** The private adapter validates current native authority, transport, SDK schemas,
 * exact receiving dataset and separately configured activation before return. */
export type AuthorizedRuntimeRead=(operation:'version.graph'|'run.observation',payload:Record<string,unknown>,binding:RuntimeObservationBinding)=>Promise<unknown>;
export type ExecutionReadOptions=CaseGraphReadOptions&{mapRef?:RetainedServiceRef;mapCursor?:string|null;mapLimit?:number;executionCursor?:string|null;
 releaseId?:string;runId?:string;expectedRunVersion?:number|null};
export type RuntimeGraphProvenance={storeId:string;datasetEpoch:string;activationId:string;observedAt:string;sourceRevision:number;graphSha256:string};
type Availability='available'|'unavailable'|'unsupported'|'forbidden'|'invalid'|'stale'|'wrong-store';
export type ExecutionReadResult=Omit<CaseGraphReadResult,'model'|'retained'>&{
 model:Omit<CaseGraphModel,'execution'>&{execution:CaseGraphObservation&{referenceRole?:'retained-runtime-graph'|'runtime-graph-observation';runtimeObservation?:RuntimeGraphProvenance}};
 retained:null|(NonNullable<CaseGraphReadResult['retained']>&{executionMapRef?:RetainedServiceRef;runtimeGraphRef?:RetainedServiceRef});
 mapSelection:{state:'selected'|'absent'|'ambiguous'|'partial'|'unavailable'|'unsupported'|'forbidden'|'invalid';mapRefs:RetainedServiceRef[];
  selectedMapRef:RetainedServiceRef|null;coverage:null|{complete:boolean;nextCursor:string|null;visibilityRevision:string}};
 runtimeObservation:{state:Availability;message:string;observedAt?:string;graph?:RuntimeGraphProvenance;
  run?:{state:Availability|'not-observed';message?:string;runId?:string;runVersion?:number;observedAt?:string;mechanicalState?:string;freshness?:'fresh'|'stale'}};
 executionSupport:{nodeId:string;stepIds:string[];aggregation:'all-success'|'any-success'|'observe-only';state:string;freshness:'fresh'|'stale';observedAt:string}[];
};
export function createCaseExecutionOverlayReader(options:{read:ValidatedCaseRead;readRuntime?:AuthorizedRuntimeRead;clock?:()=>number;maxObservationAgeMs?:number}):{
 read(options:ExecutionReadOptions):Promise<ExecutionReadResult>;
 readNode(options:CaseNodeReadOptions):Promise<CaseNodeReadResult>;
 readContent(options:CaseContentReadOptions):Promise<CaseContentReadResult>;
};
