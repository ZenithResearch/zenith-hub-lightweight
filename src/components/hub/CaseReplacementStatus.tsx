"use client";

import {useEffect,useState} from 'react';
import {CaseReplacementReview,type CaseReplacementModel} from '@/vendor/zenith-ui/Cases/CaseReplacementReview';
import type {CasesScope} from '@/vendor/zenith-ui/Cases/CasesTypes';
import {caseViewScope} from '@/lib/cases/view-cache.mjs';

export function CaseReplacementStatus({scope,caseId,refresh,read}:{scope:CasesScope;caseId:string;refresh:number;
  read:<T>(params:Record<string,string>,signal:AbortSignal)=>Promise<T>}){
  const [model,setModel]=useState<CaseReplacementModel|null>(null);
  const checked=caseViewScope(scope),source=scope.sourceKey;
  useEffect(()=>{
    const life=new AbortController();
    setModel(null);
    void read<CaseReplacementModel|null>({source,id:caseId,operation:'replacement'},life.signal).then(result=>{
      if(!life.signal.aborted&&result?.caseId===caseId&&caseViewScope(result.scope)===checked)setModel(result);
    }).catch(()=>{});
    return()=>life.abort();
  },[source,caseId,checked,refresh,read]);
  return model&&caseViewScope(model.scope)===checked&&model.caseId===caseId?<CaseReplacementReview model={model} scope={scope} caseId={caseId}/>:null;
}
