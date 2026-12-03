import {CasesPage} from '@/components/hub/CasesPage';
import {notFound} from 'next/navigation';
export const metadata={title:'Case | Zenith Hub'};
export default async function Case({params,searchParams}:{params:Promise<{sourceKey:string;caseId:string}>;searchParams:Promise<{proposal?:string|string[]}>}){
 const p=await params;
 if(!/^[a-z][a-z0-9-]{0,63}$/.test(p.sourceKey)||!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(p.caseId))notFound();
 const {proposal}=await searchParams;
 const proposalRef=typeof proposal==='string'&&proposal.length<=8192&&/^[A-Za-z0-9_-]+$/.test(proposal)?proposal:'';
 return <CasesPage sourceKey={p.sourceKey} caseId={p.caseId} proposalRef={proposalRef}/>;
}
