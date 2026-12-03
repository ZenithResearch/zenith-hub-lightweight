import type {CasesScope} from '../../vendor/zenith-ui/Cases/CasesTypes';
import type {CasePlanContentModel} from '../../vendor/zenith-ui/Cases/CasePlanContentTypes';
import type {CaseContentReadResult,RetainedServiceRef} from './handling-graph.mjs';
export const CASE_CONTENT_MAX_CHARACTERS:number;
export const CASE_CONTENT_MAX_CHUNKS:number;
export type CasePlanContentBinding={scope:CasesScope;caseId:string;casePlanId:string;reference:RetainedServiceRef};
export type CasePlanContentTicket=Readonly<{sequence:number;cursor:string|null}>;
export function casePlanContentBindingKey(binding:CasePlanContentBinding):string;
export function admitCasePlanContentBinding(graph:unknown,expectedScope:CasesScope|null,caseId:string,casePlanId:string|null):CasePlanContentBinding|null;
export function createCasePlanContentAccumulator(binding:CasePlanContentBinding,limits?:{maxCharacters?:number;maxChunks?:number}):{
 key:string;snapshot():CasePlanContentModel;
 begin(cursor?:string|null):CasePlanContentTicket|null;
 accept(ticket:CasePlanContentTicket,value:CaseContentReadResult):boolean;
 reject(ticket:CasePlanContentTicket,failure?:'invalid'|'unavailable'|'forbidden'):boolean;
 reset():void;
};
