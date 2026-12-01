"use client";
import {HubNavigationLink, type HubNavigate} from "../MainHub/HubNavigation.tsx";
import {RequestSections} from "./RequestSections.tsx";
import {requestPresentation,requestHeadline} from "./request-presentation.ts";
import "./RequestCard.css";
/** A display projection of a received Request, never authority supplied by a Matrix sender. */
export type RequestCardModel = {
  id: string; title: string; body: string; receivedAt: string;
  objectVersion: {objectId: string; objectRevision: number};
  inboxLabel?: string; sourceChanged?: boolean;
};
export function RequestCard({request, href, onNavigate, compact=false}: {request: RequestCardModel; href?: string; onNavigate?: HubNavigate; compact?:boolean}) {
  const presentation=requestPresentation(request.body),title=requestHeadline(request.title,request.body);
  const content=<>
    {request.sourceChanged&&<p className="zn-request-card__changed">The source changed after receipt. This is the received copy.</p>}
    <RequestSections sections={presentation.sections}/>
    <p className="zn-request-card__provenance">Submitted information · receipt recorded separately</p>
    {compact&&<details className="zn-request-receipt"><summary>Hub receipt</summary><dl className="zn-request-fields">
      <div><dt>Received</dt><dd><time dateTime={request.receivedAt}>{new Date(request.receivedAt).toLocaleString()}</time></dd></div>
      <div><dt>Request ID</dt><dd>{request.id}</dd></div><div><dt>Stored revision</dt><dd>{request.objectVersion.objectRevision} · {request.objectVersion.objectId}</dd></div>
    </dl></details>}
    {href&&<HubNavigationLink className="zn-request-card__open" href={href} onNavigate={onNavigate}>Open Request →</HubNavigationLink>}
  </>;
  return <section className={"zn-request-card "+(compact?"is-compact":"is-detail")} aria-label="Received Request">
    {compact?<details className="zn-request-card__disclosure"><summary aria-label={"Request details: "+title}>
      <span className="zn-request-card__summary"><span className="zn-request-card__title" title={title}>{title}</span>
      {presentation.organization&&<span className="zn-request-card__organization">{presentation.organization}</span>}</span>
      <span className="zn-request-card__state" aria-label="Received in Work"><i aria-hidden="true"/>Received<span aria-hidden="true">⌄</span></span>
    </summary>{content}</details>:<>
      <header className="zn-request-card__heading"><h3>{title}</h3><span className="zn-request-card__state" aria-label="Received in Work"><i aria-hidden="true"/>Received</span></header>{content}
    </>}
  </section>;
}
