import {notFound} from 'next/navigation';
import {CasesPage} from '@/components/hub/CasesPage';
export const metadata={title:'Cases | Zenith Hub'};
export default async function CasesSource({params}:{params:Promise<{sourceKey:string}>}){const p=await params;if(!/^[a-z][a-z0-9-]{0,63}$/.test(p.sourceKey))notFound();return <CasesPage sourceKey={p.sourceKey}/>;}
