import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
const base='https://evolution.daylanches.com.br';
const instance='anarosa';
const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
const validInvite=(s:unknown):s is string=>typeof s==='string'&&/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{22}$/.test(s);
const validJid=(s:unknown):s is string=>typeof s==='string'&&/^\d+(?:-\d+)?@g\.us$/.test(s);
const isVipSubject=(s:unknown)=>typeof s==='string'&&/\bvip\b/i.test(s)&&/ana\s*rosa/i.test(s);
async function digest(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('')}
function equal(a:string,b:string){if(a.length!==64||b.length!==64)return false;let n=0;for(let i=0;i<64;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0}
Deno.serve(async req=>{
 if(req.method!=='POST')return reply(405,{ok:false,status:'method'});
 const key=req.headers.get('x-vip-worker-key')||'';
 if(!/^[0-9a-f]{64}$/.test(key))return reply(401,{ok:false});
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:config,error:ce}=await db.from('vip_whatsapp_config').select('worker_hash,enabled').eq('id',1).single();
 if(ce||!config||!equal(await digest(key),config.worker_hash))return reply(401,{ok:false});
 if(!config.enabled)return reply(409,{ok:false,status:'paused'});
 const b=await req.json().catch(()=>null);
 if(!b||!['probe','publish'].includes(b.action))return reply(400,{ok:false});
 const {data:settings,error:se}=await db.from('vip_settings').select('group_url,enrollment_enabled').eq('id',1).single();
 if(se||!settings?.enrollment_enabled||!validInvite(settings.group_url))return reply(409,{ok:false,status:'missing_group'});
 const apiKey=Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim();
 if(!apiKey)return reply(503,{ok:false,status:'missing_key'});
 const headers={apikey:apiKey,'Content-Type':'application/json',Accept:'application/json'};
 async function get(path:string,query?:Record<string,string>){const u=new URL(base+path+'/'+instance);for(const [k,v] of Object.entries(query||{}))u.searchParams.set(k,v);const r=await fetch(u,{headers,redirect:'error',signal:AbortSignal.timeout(6000)});if(!r.ok)throw new Error('provider_get_'+r.status);return await r.json()}
 let group:{id:string;subject:string};
 try {
  const c=await get('/instance/connectionState');
  if((c.instance?.state??c.state)!=='open')return reply(503,{ok:false,status:'disconnected'});
  const i=await get('/group/inviteInfo',{inviteCode:settings.group_url.split('/').pop()!});
  const g=i?.id?i:i?.data;
  if(!validJid(g?.id)||!isVipSubject(g?.subject))return reply(409,{ok:false,status:'invite_target_not_verified'});
  const list=await get('/group/fetchAllGroups',{getParticipants:'false'});
  const groups=Array.isArray(list)?list:Array.isArray(list?.data)?list.data:[];
  const match=groups.filter((x:{id?:string;subject?:string})=>x.id===g.id&&isVipSubject(x.subject));
  if(match.length!==1)return reply(409,{ok:false,status:'group_membership_not_verified'});
  group={id:g.id,subject:match[0].subject};
 } catch(e){return reply(503,{ok:false,status:e instanceof Error&&/^provider_get_\d+$/.test(e.message)?e.message:'group_lookup_failed'});}
 if(b.action==='probe')return reply(200,{ok:true,status:'verified',group:group.subject});
 if(typeof b.id!=='string'||!/^[-0-9a-f]{36}$/.test(b.id))return reply(400,{ok:false,status:'invalid_id'});
 // Group is resolved anew on every publish. Atomic conditional update prevents duplicate sends.
 const {data:job,error:je}=await db.from('vip_group_posts').update({state:'sending',claimed_at:new Date().toISOString(),group_jid:group.id}).eq('id',b.id).eq('state','queued').eq('group_url',settings.group_url).select('id,message').maybeSingle();
 if(je)return reply(500,{ok:false,status:'claim_failed'});
 if(!job)return reply(409,{ok:false,status:'not_queued'});
 const finish=async(state:string,extra:Record<string,unknown>={})=>{
  const {error}=await db.from('vip_group_posts').update({state,...extra}).eq('id',job.id).eq('state','sending');
  return reply(error?500:state==='sent'?200:503,{ok:!error&&state==='sent',status:error?'persist_failed':state});
 };
 const [current,enabled]=await Promise.all([db.from('vip_settings').select('group_url,enrollment_enabled').eq('id',1).single(),db.from('vip_whatsapp_config').select('enabled').eq('id',1).single()]);
 if(current.error||enabled.error||!enabled.data?.enabled||!current.data?.enrollment_enabled||current.data.group_url!==settings.group_url)return finish('failed',{error_code:'group_changed'});
 if(typeof job.message!=='string'||job.message.trim().length===0||job.message.length>4000)return finish('failed',{error_code:'invalid_message'});
 try{
  const r=await fetch(base+'/message/sendText/'+instance,{method:'POST',headers,body:JSON.stringify({number:group.id,text:job.message,linkPreview:false}),redirect:'error',signal:AbortSignal.timeout(10000)});
  const body=await r.json().catch(()=>null);
  const k=body?.key;
  if(r.ok&&typeof k?.id==='string'&&k.id.length>0&&k.id.length<=200&&k.remoteJid===group.id&&k.fromMe===true)return finish('sent',{sent_at:new Date().toISOString(),provider_id:k.id});
  return finish(r.status>=400&&r.status<500?'failed':'uncertain',{error_code:r.ok?'receipt_not_verified':'provider_http_'+r.status});
 }catch{return finish('uncertain',{error_code:'network_or_timeout'});}
});