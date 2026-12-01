import type {MainHubModel} from "../../vendor/zenith-ui/MainHub/MainHub";
export function settingsHref(componentId:string,resourceKey?:string):string;
export function settingsIntent(search:string,snapshot:unknown):{kind:"select";resourceKey:string}|{kind:"multiple";label:string;count:number}|{kind:"add";componentId:string}|null;
export function projectMainHub(input?:{hub?:unknown;matrix?:unknown;processExample?:unknown;inspectionState?:'pending'|'complete'|'unavailable';loading?:boolean;errors?:{hub?:string;matrix?:string};now?:number;includeConversations?:boolean}):MainHubModel;

export function hermesConfigurationHref(instanceId?:string):string;
