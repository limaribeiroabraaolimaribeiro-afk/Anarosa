import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { requireAdminUser } from '../_shared/vip-admin-auth.ts';
import { corsHeaders, handlePreflight } from '../_shared/cors.ts';
import { parsePost, buildMediaPayload, isVerifiedReceipt, readBoundedForm, readBoundedJson } from './media.ts';
const base='https://evolution.daylanches.com.br';
const instance='anarosa';

const validInvite=(s:unknown):s is string=>typeof s==='string'&&/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{22}$/.test(s);
const validJid=(s:unknown):s is string=>typeof s==='string'&&/^\d+(?:-\d+)?@g\.us$/.test(s);
const isVipSubject=(s:unknown)=>typeof s==='string'&&/\bvip\b/i.test(s)&&/ana\s*rosa/i.test(s);
async function digest(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('')}
function equal(a:string,b:string){if(a.length!==64||b.length!==64)return false;let n=0;for(let i=0;i<64;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0}
Deno.serve(async req=>{
 const pre=handlePreflight(req);if(pre)return pre;
 const reply=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store',...corsHeaders(req)}});
 if(req.method!=='POST')return reply(405,{ok:false,status:'method'});
 const key=req.headers.get('x-vip-worker-key')||'';
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
 const {data:config,error:ce}=await db.from('vip_whatsapp_config').select('worker_hash,enabled').eq('id',1).single();
 let admin=false;
 if(key){
  if(!/^[0-9a-f]{64}$/.test(key)||ce||!config||!equal(await digest(key),config.worker_hash))return reply(401,{ok:false});
 } else {
  try{const user=await requireAdminUser(req,db);if(!['owner','legacy_admin'].includes(user.role))return reply(403,{ok:false});admin=true;}catch{return reply(401,{ok:false,message:'Sessão administrativa inválida.'});}
 }
 if(ce||!config||!config.enabled)return reply(409,{ok:false,status:'paused'});
 let b:any, video:Uint8Array|null=null, originalName:string|null=null;
 try{
  if(req.headers.get('content-type')?.includes('multipart/form-data')){
   if(!admin)return reply(403,{ok:false});
   const parsed=await parsePost(await readBoundedForm(req));
   if(!parsed.ok)return reply(422,{ok:false,message:parsed.message});
   b=parsed.body;video=parsed.video;originalName=parsed.fileName;
  }else{
   b=await readBoundedJson(req);
  }
 }catch{return reply(422,{ok:false,message:'Arquivo inválido ou acima do limite.'});}
 if(!b||!['probe','publish','post','history'].includes(b.action))return reply(400,{ok:false});
 if(['post','history'].includes(b.action)&&!admin)return reply(403,{ok:false});
 if(b.action==='publish'&&admin)return reply(403,{ok:false});
 if(b.action==='history'){
  const {data,error}=await db.from('vip_group_posts').select('id,campaign_key,message,state,created_at,sent_at,error_code').order('created_at',{ascending:false}).limit(25);
  if(error)return reply(500,{ok:false,status:'history_failed'});
  return reply(200,{ok:true,items:(data||[]).map(({campaign_key,...x})=>({...x,kind:campaign_key.startsWith('video:')?'video':'text'}))});
 }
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
 const groupRevision=await digest(settings.group_url+'|'+group.id);
 if(b.action==='probe')return reply(200,{ok:true,status:'verified',group:group.subject,groupRevision});
 if(b.action==='post'){
  if(b.media||b.mediaBase64||b.video)return reply(422,{ok:false,status:'invalid_media'});
  if(b.confirm!==true||b.groupRevision!==groupRevision)return reply(409,{ok:false,status:'confirmation_required',message:'Confira novamente o grupo de destino.'});
  if(typeof b.message!=='string'||b.message.trim().length===0||b.message.length>(video?1024:4000))return reply(422,{ok:false,status:'invalid_message'});
  let campaignKey:string;
  const messageDigest=await digest(groupRevision+'|'+b.message);
  if(video){
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',video)),n=>n.toString(16).padStart(2,'0')).join('');
   campaignKey='video:'+hash+':'+messageDigest;
  }else campaignKey='text:'+messageDigest;
  // Unique content + target prevents duplicate sends even if an HTTP response is lost.
  const {data:newJob,error:insertError}=await db.from('vip_group_posts').insert({campaign_key:campaignKey,message:b.message,group_url:settings.group_url,state:'queued'}).select('id').maybeSingle();
  if(insertError){
   if(insertError.code==='23505'){
    const {data:existing}=await db.from('vip_group_posts').select('id,state').eq('campaign_key',campaignKey).maybeSingle();
    return reply(existing?.state==='sent'?200:409,{ok:existing?.state==='sent',status:existing?.state||'duplicate',duplicate:true,id:existing?.id,message:'Publicação já registrada. Confira o histórico; não reenvie automaticamente.'});
   }
   return reply(500,{ok:false,status:'queue_failed'});
  }
  if(!newJob)return reply(500,{ok:false,status:'queue_failed'});
  b.id=newJob.id;
 }
 if(typeof b.id!=='string'||!/^[-0-9a-f]{36}$/.test(b.id))return reply(400,{ok:false,status:'invalid_id'});
 // Group is resolved anew on every publish. Atomic conditional update prevents duplicate sends.
 const {data:job,error:je}=await db.from('vip_group_posts').update({state:'sending',claimed_at:new Date().toISOString(),group_jid:group.id}).eq('id',b.id).eq('state','queued').eq('group_url',settings.group_url).select('id,message,campaign_key').maybeSingle();
 if(je)return reply(500,{ok:false,status:'claim_failed'});
 if(!job)return reply(409,{ok:false,status:'not_queued'});
 const finish=async(state:string,extra:Record<string,unknown>={})=>{
  const {error}=await db.from('vip_group_posts').update({state,...extra}).eq('id',job.id).eq('state','sending');
  return reply(error?500:state==='sent'?200:503,{ok:!error&&state==='sent',status:error?'persist_failed':state});
 };
 if(job.campaign_key.startsWith('video:')&&!video)return finish('failed',{error_code:'missing_video_payload'});
 const [current,enabled]=await Promise.all([db.from('vip_settings').select('group_url,enrollment_enabled').eq('id',1).single(),db.from('vip_whatsapp_config').select('enabled').eq('id',1).single()]);
 if(current.error||enabled.error||!enabled.data?.enabled||!current.data?.enrollment_enabled||current.data.group_url!==settings.group_url)return finish('failed',{error_code:'group_changed'});
 if(typeof job.message!=='string'||job.message.trim().length===0||job.message.length>4000)return finish('failed',{error_code:'invalid_message'});
 try{
  const requestPayload=video?buildMediaPayload(group.id,job.message,video,originalName||'video.mp4'):{number:group.id,text:job.message,linkPreview:false};
  const r=await fetch(base+(video?'/message/sendMedia/':'/message/sendText/')+instance,{method:'POST',headers,body:JSON.stringify(requestPayload),redirect:'error',signal:AbortSignal.timeout(video?60000:10000)});
  const body=await r.json().catch(()=>null);
 
  if(r.ok&&isVerifiedReceipt(body,group.id,Boolean(video)))return finish('sent',{sent_at:new Date().toISOString(),provider_id:body.key.id});
  return finish(r.status>=400&&r.status<500?'failed':'uncertain',{error_code:r.ok?'receipt_not_verified':'provider_http_'+r.status});
 }catch{return finish('uncertain',{error_code:'network_or_timeout'});}
});