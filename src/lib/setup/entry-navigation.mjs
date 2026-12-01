// Browser-memory timings only: no ticket, account, message, path or persistent browser storage.
let navigation;
export function beginEntryNavigation(){navigation={started:performance.now()};}
export function entryConsumed(){if(navigation)navigation.consumed=performance.now();}
export function entryNavigationComplete(){if(!navigation?.consumed)return null;const value={consumeMs:navigation.consumed-navigation.started,navigationMs:performance.now()-navigation.consumed,totalMs:performance.now()-navigation.started};navigation=undefined;return value;}
