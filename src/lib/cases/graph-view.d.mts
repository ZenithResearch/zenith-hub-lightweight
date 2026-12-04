import type {CasesScope} from '../../vendor/zenith-ui/Cases/CasesTypes';
export type CaseGraphView={mode:'handling'|'execution';selectedNodeId:string;nodePage:number;cursor:string|null;executionCursor:string|null;mapCursor:string|null;map:string|null};
export function defaultCaseGraphView():CaseGraphView;
export function readCaseGraphView(storage:Pick<Storage,'getItem'>,scope:CasesScope,caseId:string,planId:string|null):CaseGraphView;
export function saveCaseGraphView(storage:Pick<Storage,'setItem'>,scope:CasesScope,caseId:string,planId:string|null,view:CaseGraphView):boolean;
