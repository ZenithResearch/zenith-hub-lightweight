import type {RuntimeObservationBinding} from './execution-overlay.mjs';
import type {CaseGraphReadOptions,ValidatedCaseRead} from './handling-graph.mjs';
type CasesRequest={url:string;headers:Pick<Headers,'get'>};
type CasesController={get(request:CasesRequest):Promise<unknown>;initialRelease(request:CasesRequest,action:unknown):Promise<unknown>;
 replacement(request:CasesRequest,action:unknown):Promise<unknown>};
export function createCasesRuntime(options:{reader:{read:ValidatedCaseRead;scope(sourceKey:string):Promise<{scope:CaseGraphReadOptions['scope']}>;directory():Promise<unknown>;
 runtimeSdk?(scope:CaseGraphReadOptions['scope']):Promise<null|{python:string;softwareWitness:{files:{path:string;identity:string}[]}}>};
 root?:string;env?:NodeJS.ProcessEnv;clock?:()=>number;resolveRuntimeAccess?:(binding:RuntimeObservationBinding)=>Promise<null|{store:RuntimeObservationBinding['runtimeStore'];ownerQuery(query:unknown):Promise<unknown>}>}):CasesController;
export function casesControllerForEnv(env?:NodeJS.ProcessEnv):Promise<CasesController>;
