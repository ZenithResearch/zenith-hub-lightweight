"use client";

import {useEffect,useState} from 'react';
import {CaseGeneratedProposals,type CaseGeneratedProposal} from '@/vendor/zenith-ui/Cases/CaseInitialReleaseReview';
import type {CasesScope} from '@/vendor/zenith-ui/Cases/CasesTypes';
import type {CaseGraphEvidenceRef} from '@/vendor/zenith-ui/Cases/CaseGraphTypes';
import type {RetainedServiceRef} from '@/lib/cases/handling-graph.mjs';
import {caseViewScope} from '@/lib/cases/view-cache.mjs';

type Page = {case_id:string;next_cursor:string|null;rows:{proposal_ref:RetainedServiceRef;
  origin_ref:RetainedServiceRef;procedure_id:string;process_version:string;initial_release_candidate:boolean}[]};
type Observation = {schema:string;scope:CasesScope;operation:string;result:{data:Page}};
type Props = {scope:CasesScope;caseId:string;refresh:number;selectedSha256?:string;
  read:<T>(params:Record<string,string>,signal:AbortSignal)=>Promise<T>;
  proposalHref:(ref:RetainedServiceRef)=>string;toReference:(ref:RetainedServiceRef)=>CaseGraphEvidenceRef};

export function GeneratedProposalsPanel({scope,caseId,refresh,selectedSha256,read,proposalHref,toReference}:Props) {
  const [cursors,setCursors]=useState<(string|null)[]>([null]);
  const cursor=cursors.at(-1)??null;
  const scopeKey=caseViewScope(scope),source=scope.sourceKey;
  const binding=JSON.stringify([scopeKey,caseId,refresh,cursor]);
  const [checked,setChecked]=useState<{binding:string;page?:Page;message?:string}|null>(null);
  const current=checked?.binding===binding?checked:null;

  useEffect(()=>{
    const life=new AbortController();
    void read<Observation>({source,id:caseId,operation:'proposals',...(cursor?{cursor}:{})},life.signal).then(value=>{
      if(life.signal.aborted)return;
      const page=value.result?.data;
      if(value.schema!=='zenith.hub-cases-observation.v1'||value.operation!=='case.plan.proposal.list'
         ||caseViewScope(value.scope)!==scopeKey||page?.case_id!==caseId||!Array.isArray(page.rows))throw Error('case_read_invalid_result');
      setChecked({binding,page,message:page.rows.length?'':'No generated proposals for this Case.'});
    }).catch(error=>{
      if(life.signal.aborted)return;
      if(cursor&&['cursor_stale','invalid_case_read'].includes(error?.code)){
        setCursors([null]);
        return;
      }
      setChecked({binding,message:'Generated proposals are unavailable for this Case and reader.'});
    });
    return()=>life.abort();
  },[source,caseId,scopeKey,cursor,binding,read]);

  const rows:CaseGeneratedProposal[]=(current?.page?.rows??[]).map(row=>({href:proposalHref(row.proposal_ref),
    reference:toReference(row.proposal_ref),procedureId:row.procedure_id,processVersion:row.process_version,
    initialReleaseCandidate:row.initial_release_candidate}));
  const next=current?.page?.next_cursor;
  return <CaseGeneratedProposals rows={rows} selectedSha256={selectedSha256} busy={current===null} message={current?.message}
    onPrevious={cursors.length>1?()=>setCursors(previous=>previous.slice(0,-1)):undefined}
    onNext={next?()=>setCursors(previous=>[...previous,next]):undefined}/>;
}
