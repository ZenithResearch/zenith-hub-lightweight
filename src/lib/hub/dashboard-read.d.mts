import type {DashboardSection} from '../../vendor/zenith-ui/MainHub/HubDashboard';
export function dashboardRequests(value:unknown,isRequestsModel:(value:unknown)=>boolean):DashboardSection;
export function dashboardCases(options:{read:(params:Record<string,string>,signal?:AbortSignal)=>Promise<any>;isCasesModel:(value:unknown)=>boolean;caseViewScope:(value:any)=>string;clock?:()=>number;signal?:AbortSignal}):Promise<{until:number|null;section:DashboardSection}>;
