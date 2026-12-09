import { mcpAuthFailure } from '../_shared/mcp-auth-response.ts';
import { AdminAccessError, requireAdminUser } from '../_shared/admin-user-auth.ts';
import type { Db } from '../_shared/supabase.ts';
const metadata='https://example.invalid/mcp/oauth-protected-resource';
function assert(value: unknown, message: string) { if (!value) throw new Error(message); }
Deno.test('MCP missing and invalid sessions advertise OAuth discovery', () => {
  for (const reason of ['missing_session','invalid_session'] as const) {
    const r=mcpAuthFailure(reason,metadata);
    assert(r.status===401,'must return 401');
    assert(r.headers.get('WWW-Authenticate')?.includes(metadata),'discovery required');
    assert(r.headers.get('Cache-Control')==='no-store','no cache');
  }
  assert(mcpAuthFailure('invalid_session',metadata).headers.get('WWW-Authenticate')?.includes('invalid_token'),'invalid token challenge');
});
Deno.test('MCP permission denials and outages do not request OAuth renewal', () => {
  for (const [reason,status] of [['forbidden',403],['unavailable',503]] as const) {
    const r=mcpAuthFailure(reason,metadata);
    assert(r.status===status,'wrong status');
    assert(!r.headers.has('WWW-Authenticate'),'unexpected challenge');
  }
});
function mockDb(valid: boolean, active: boolean | null, dbError=false): Db {
  return {auth:{getUser:()=>Promise.resolve({data:{user:valid?{id:'test-user'}:null},error:valid?null:{}})},
    rpc:()=>Promise.resolve({data:{ok:true,role:'legacy_admin'},error:null}),
    from:()=>({select:()=>({eq:()=>({maybeSingle:()=>Promise.resolve({data:active===null?null:{user_id:'test-user',email:'test@example.invalid',name:null,active},error:dbError?{}:null})})})})} as unknown as Db;
}
Deno.test('administrative allowlist stays fail-closed', async () => {
  const req=new Request('https://example.invalid',{headers:{Authorization:'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0LXVzZXIiLCJzZXNzaW9uX2lkIjoiMTExMTExMTEtMTExMS0xMTExLTExMTEtMTExMTExMTExMTExIn0.test'}});
  for(const [db,reason] of [[mockDb(false,true),'invalid_session'],[mockDb(true,false),'forbidden'],[mockDb(true,null),'forbidden'],[mockDb(true,true,true),'unavailable']] as const) {
    try { await requireAdminUser(req,db); throw new Error('unexpected authorization'); }
    catch(e) { assert(e instanceof AdminAccessError && e.reason===reason,'wrong authorization outcome'); }
  }
  assert((await requireAdminUser(req,mockDb(true,true))).id==='test-user','active admin rejected');
});
