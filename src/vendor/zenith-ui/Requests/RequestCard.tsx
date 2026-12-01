"use client";
import {HubNavigationLink, type HubNavigate} from "../MainHub/HubNavigation.tsx";
import "./RequestCard.css";
/** A display projection of a received Request, never authority supplied by a Matrix sender. */
export type RequestCardModel = {
  id: string; title: string; body: string; receivedAt: string;
  objectVersion: {objectId: string; objectRevision: number};
  inboxLabel?: string; sourceChanged?: boolean;
};
export function RequestCard({request, href, onNavigate}: {request: RequestCardModel; href?: string; onNavigate?: HubNavigate}) {
  return <section className="zn-request-card" aria-label="Received Request">
    <div className="zn-request-card__heading"><span>Request</span><span className="zn-request-card__received">Received in Work</span></div>
    <h3>{request.title}</h3>
    {request.inboxLabel && <p className="zn-request-card__inbox">{request.inboxLabel}</p>}
    {request.sourceChanged && <p>The source changed after receipt. This is the received copy.</p>}
    <details><summary>Request details</summary><p className="zn-request-card__body">{request.body}</p>
      <dl><dt>Received</dt><dd><time dateTime={request.receivedAt}>{new Date(request.receivedAt).toLocaleString()}</time></dd>
      <dt>Request ID</dt><dd>{request.id}</dd><dt>Stored revision</dt><dd>{request.objectVersion.objectRevision} · {request.objectVersion.objectId}</dd></dl>
    </details>
    {href && <HubNavigationLink href={href} onNavigate={onNavigate}>Open Request →</HubNavigationLink>}
  </section>;
}
