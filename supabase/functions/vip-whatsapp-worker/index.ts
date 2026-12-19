import { getServiceClient } from '../_shared/supabase.ts';
import { EVOLUTION_BASE, EVOLUTION_INSTANCE, buildMessage, digest, equalHash, resultState, validGroup, type Job } from '../_shared/vip-whatsapp.ts';

const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json','cache-control':'no-store'}});
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return reply(405,{ok:false});
 const key=req.headers.get('x-vip-worker-key')||'';
 if(!/^[0-9a-f]{64}$/.test(key))return reply(401,{ok:false});
 const db=getServiceClient();
 const {data:config,error:configError}=await db.from('vip_whatsapp_config').select('worker_hash,enabled').eq('id',1).single();
 if(configError||!config||!equalHash(await digest(key),config.worker_hash))return reply(401,{ok:false});
 const probe=new URL(req.url).searchParams.get('probe')==='1';
 if(!config.enabled&&!probe)return reply(200,{ok:true,status:'paused'});
 const note=async(status:string)=>{await db.from('vip_whatsapp_config').update({last_check_at:new Date().toISOString(),last_check_status:status}).eq('id',1);};
 const apiKey=Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim();
 if(!apiKey){await note('key_missing');return reply(503,{ok:false,status:'key_missing'});}
 const headers={apikey:apiKey,'Content-Type':'application/json',Accept:'application/json'};
 let connection;
 try{
  const r=await fetch(EVOLUTION_BASE+'/instance/connectionState/'+EVOLUTION_INSTANCE,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok){await note('connection_http_'+r.status);return reply(503,{ok:false,status:'connection_http_'+r.status});}
  const d=await r.json();connection=d.instance?.state??d.state;
 }catch{await note('connection_unavailable');return reply(503,{ok:false,status:'connection_unavailable'});}
 if(connection!=='open'){await note('disconnected');return reply(503,{ok:false,status:'disconnected'});}
 if(probe){await note('ready');return reply(200,{ok:true,status:'ready'});}
 const {data,error}=await db.rpc('vip_whatsapp_claim');
 if(error){await note('claim_failed');return reply(500,{ok:false,status:'claim_failed'});}
 const job=(data as Job[]|null)?.[0];
 if(!job){await note('idle');return reply(200,{ok:true,status:'idle'});}
 const finish=async(result:{state:string;provider_id?:string;error_code?:string})=>{
  const {error}=await db.from('vip_whatsapp_outbox').update({...result,...(result.state==='sent'?{sent_at:new Date().toISOString()}: {})})
    .eq('member_id',job.member_id).eq('kind',job.kind).eq('state','sending');
  if(error){await note('persist_failed');return reply(500,{ok:false,status:'persist_failed'});}
  await note(result.state);return reply(result.state==='sent'||result.state==='skipped'?200:503,{ok:result.state==='sent'||result.state==='skipped',status:result.state});
 };
 try {
  // Revalidate withdrawal, broadcast pause and current group right before sending.
  const [member,settings,state]=await Promise.all([
    db.from('vip_members').select('status,consent_version,phone').eq('id',job.member_id).single(),
    db.from('vip_settings').select('enrollment_enabled,group_url').eq('id',1).single(),
    db.from('vip_whatsapp_config').select('enabled').eq('id',1).single()
  ]);
  if(member.error||settings.error||state.error)return await finish({state:'failed',error_code:'preflight_failed'});
  if(!state.data.enabled||!settings.data.enrollment_enabled)return await finish({state:'failed',error_code:'paused_before_send'});
  if(member.data.status!==(job.kind==='confirmation'?'pending':'active')||member.data.consent_version!=='vip-v1'||member.data.phone!==job.phone)
    return await finish({state:'skipped',error_code:'member_no_longer_eligible'});
  if(job.kind==='invite'&&!validGroup(settings.data.group_url))return await finish({state:'failed',error_code:'group_unavailable'});
  const text=buildMessage(job,settings.data.group_url);
  let res:Response;
  try{
    res=await fetch(EVOLUTION_BASE+'/message/sendText/'+EVOLUTION_INSTANCE,{method:'POST',headers,body:JSON.stringify({number:job.phone,text,linkPreview:false}),redirect:'error',signal:AbortSignal.timeout(10000)});
  }catch{return await finish({state:'uncertain',error_code:'send_network_or_timeout'});}
  let body:unknown=null;try{body=await res.json();}catch{/* do not retry */}
  return await finish(resultState(res.status,body));
 }catch{return await finish({state:'failed',error_code:'preflight_or_message_invalid'});}
});
