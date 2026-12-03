/** Installed owner port only. Reconciliation cannot invoke move, restore or recovery. */
import {createCaseReaderNativePorts} from './reader-native.mjs';
import {createCaseSourceReconciliation} from './source-reconciliation.mjs';
export function createNativeCaseSourceReconciliation({root,app,sources,clock=Date.now,...options}={}){
 const ports=createCaseReaderNativePorts(options);
 return createCaseSourceReconciliation({root,app,sources,clock,verifySoftware:ports.verifySoftware,inspectTransition:(selection,input)=>ports.ownerCall(selection,'transition-inspect',input)});
}
