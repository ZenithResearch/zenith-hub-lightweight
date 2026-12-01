// A display alias for the former default only; persisted objects and custom names retain their identity.
export function instanceLabel(item,descriptor) {
  const label=item.config?.label || descriptor?.label || item.componentId || item.instanceId;
  const defaults={hermes:'Hermes guide',devgraph:'Existing Devgraph',matrix:'Existing Matrix homeserver','process-runtime':'Existing Process Runtime','service-management':'Existing Service Management'};
  return label===defaults[item.componentId]?(descriptor?.label||{hermes:'Hermes',devgraph:'Devgraph',matrix:'Matrix homeserver','process-runtime':'Process Runtime','service-management':'Service Management'}[item.componentId]):label;
}
