import {HubDestination} from '@/vendor/zenith-ui/MainHub/HubDashboard';
const destinations={
 knowledge:{title:'Knowledge Management',description:'Data and source documents.',message:'The general source and document browser is not available in this build. SOP originals remain available with their exact revision in SOPs.'},
 rolodex:{title:'Rolodex',description:'Contacts, Seats and agent personas.',message:'The company contact, Seat and persona views are not available in this build. Existing Case participants and admitted routes stay within their Case.'},
 wiki:{title:'Wiki',description:'Maintained explanations, decisions and Vision.',message:'Wiki reading and authoring are not available in this build. The Help manual describes the workflows currently supported by this Hub.'}
} as const;
export function UnreadyDestinationPage({kind}:{kind:keyof typeof destinations}){
 const d=destinations[kind];return <HubDestination title={d.title} description={d.description}><h2>Not available yet</h2><p>{d.message}</p><p>{kind==='knowledge'?<a href="/workspace/procedures">Open SOP documents →</a>:kind==='rolodex'?<a href="/hub/cases">Open Cases →</a>:<a href="/help">Open Help →</a>}</p></HubDestination>;
}
