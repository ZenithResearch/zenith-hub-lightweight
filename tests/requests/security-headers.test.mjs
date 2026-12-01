import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../../next.config.ts';
test('every Hub page and API prevents framing owner approval controls',async()=>{
 const rules=await config.headers();const global=rules.find(r=>r.source==='/:path*');
 const headers=new Map(global.headers.map(h=>[h.key.toLowerCase(),h.value]));
 assert.equal(headers.get('x-frame-options'),'DENY');
 assert.match(headers.get('content-security-policy'),/(^|;)\s*frame-ancestors 'none'(\s*;|$)/);
 assert.equal(headers.get('x-content-type-options'),'nosniff');
});
