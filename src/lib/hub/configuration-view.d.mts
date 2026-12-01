import type {ConfigurationApp,ConfigurationTask,ConfigurationTaskSummary} from "../../vendor/zenith-ui/YourHub/ConfigurationOverview";
export function configurationOverview(snapshot:unknown,now?:number,task?:ConfigurationTask):ConfigurationApp[];
export function configurationTaskSummary(snapshot:unknown,task?:ConfigurationTask,now?:number):ConfigurationTaskSummary;
export function configurationViewIntent(search?:string):{key?:string;task:ConfigurationTask};
export function configurationViewHref(key?:string,task?:ConfigurationTask):string;
