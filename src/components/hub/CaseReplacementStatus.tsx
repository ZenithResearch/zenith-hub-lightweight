"use client";

import {useEffect,useState} from 'react';
import {CaseReplacementReview,type CaseReplacementModel} from '@/vendor/zenith-ui/Cases/CaseReplacementReview';
import type {CasesScope} from '@/vendor/zenith-ui/Cases/CasesTypes';
import {caseViewScope} from '@/lib/cases/view-cache.mjs';
import {ReplacementDispositionPanel,type ReplacementDispositionModel} from './ReplacementDispositionPanel';

type ReplacementStatus=CaseReplacementModel&{decision?:ReplacementDispositionModel};

export function CaseReplacementStatus({scope,caseId,refresh,read,onRefresh}:{scope:CasesScope;caseId:string;refresh:number;onRefresh:()=>void;
  read:<T>(params:Record<string,string>,signal:AbortSignal)=>Promise<T>}){
  const [model,setModel]=useState<ReplacementStatus|null>(null);
  const checked=caseViewScope(scope),source=scope.sourceKey;
  useEffect(()=>{
    const life=new AbortController();
    setModel(null);
    void read<ReplacementStatus|null>({source,id:caseId,operation:'replacement'},life.signal).then(result=>{
      if(!life.signal.aborted&&result?.caseId===caseId&&caseViewScope(result.scope)===checked)setModel(result);
    }).catch(()=>{});
    return()=>life.abort();
  },[source,caseId,checked,refresh,read]);
  if(!model||caseViewScope(model.scope)!==checked||model.caseId!==caseId)return null;
  return <>
    <CaseReplacementReview model={model} scope={scope} caseId={caseId}/>
    {model.decision&&<ReplacementDispositionPanel key={JSON.stringify([checked,caseId,model.decision.intentId])}
      model={model.decision} scope={scope} caseId={caseId} onRefresh={onRefresh}/>}
  </>;
}
