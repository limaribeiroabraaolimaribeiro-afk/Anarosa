import { serve } from '../_shared/context.ts';
import { json,methodNotAllowed } from '../_shared/responses.ts';
import { requireAdminUser } from '../_shared/recovery-admin-auth.ts';
import { makePreview,loadPhoto,verifyReceipt } from './media.ts';
import { EVOLUTION_BASE,EVOLUTION_INSTANCE,validPhone } from '../_shared/vip-whatsapp.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
serve(async(req,ctx)=>{
 let admin;try{admin=await requireAdminUser(req,ctx.db);}catch{return json(req,{ok:false,message:'Sessão inválida.'},401);}
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'Acesso reservado à administração.'},403);
 const fields='id,customer_name,phone,items,subtotal_cents,status,created_at,last_activity,confirmed_at,sent_at,dispatches:cart_recovery_dispatches(kind,state,expires_at,sent_at,error_code)';
 const cutoff=new Date(Date.now()-7*86400000).toISOString();
 if(req.method==='GET'){
  const u=new URL(req.url),status=u.searchParams.get('status')||'',offset=Number(u.searchParams.get('offset')||0);
  if(!Number.isInteger(offset)||offset<0||offset>100000)return json(req,{ok:false},422);
  let q=ctx.db.from('cart_recovery').select(fields,{count:'exact'}).gte('created_at',cutoff).order('last_activity',{ascending:false}).range(offset,offset+49);
  if(['pending','confirmed','sent','closed','cancelled'].includes(status))q=q.eq('status',status);
  const [rows,...counts]=await Promise.all([q,...['pending','confirmed','sent','closed','cancelled'].map(s=>ctx.db.from('cart_recovery').select('id',{head:true,count:'exact'}).gte('created_at',cutoff).eq('status',s))]);
  if([rows,...counts].some(x=>x.error))throw Error('recovery list failed');
  return json(req,{ok:true,items:rows.data,total:rows.count,counts:Object.fromEntries(['pending','confirmed','sent','closed','cancelled'].map((s,i)=>[s,counts[i].count]))});
 }
 if(req.method!=='POST')return methodNotAllowed(req,['GET','POST']);
 if(Number(req.headers.get('content-length')||0)>4096)return json(req,{ok:false},413);
 const raw=await req.text();if(raw.length>4096)return json(req,{ok:false},413);
 let b;try{b=JSON.parse(raw);}catch{return json(req,{ok:false},400);}
 if(b?.action==='purge_expired'){
  if(b.verified!==true)return json(req,{ok:false},422);
  const {error,count}=await ctx.db.from('cart_recovery').delete({count:'exact'}).lt('created_at',cutoff);
  if(error)throw error;return json(req,{ok:true,removed:count});
 }
 if(!uuid.test(String(b?.id))||!['confirm','cancel','check','sent','close','preview_media','send_media','preview_test','send_test'].includes(b.action))return json(req,{ok:false},422);
 const {data:r,error}=await ctx.db.from('cart_recovery').select(fields).eq('id',b.id).gte('created_at',cutoff).maybeSingle();if(error)throw error;if(!r)return json(req,{ok:false,message:'Registro indisponível.'},404);
 const dispatches=Array.isArray(r.dispatches)?r.dispatches:[];
 const prior=dispatches.find((x:{kind:string})=>x.kind==='reminder');
 if(['preview_media','send_media','preview_test','send_test'].includes(b.action)){
  const test=b.action.endsWith('_test'),kind=test?'test':'reminder';
  if(!validPhone(r.phone))return json(req,{ok:false,message:'Número inválido.'},422);
  if(test){
   const grant=dispatches.find((x:{kind:string})=>x.kind==='test');
   if(!grant||grant.state!=='authorized'||Date.parse(grant.expires_at)<=Date.now()||!['pending','confirmed'].includes(r.status))return json(req,{ok:false,message:'Prévia de teste não autorizada ou já utilizada.'},409);
  }else{
   const {data:eligible,error:e}=await ctx.db.rpc('cart_recovery_eligible',{p_id:r.id});
   if(e)throw e;
   if(prior||eligible!==true)return json(req,{ok:false,message:'Carrinho não elegível ou envio já iniciado. Confira o histórico.'},409);
  }
  const preview=await makePreview(r,kind,ctx.appConfig.supabaseUrl,slug=>ctx.repo.getPublicProductBySlug(slug));
  if(!preview)return json(req,{ok:false,message:'Nenhuma foto de produto disponível para este carrinho.'},422);
  if(b.action.startsWith('preview_'))return json(req,{ok:true,preview});
  if(b.verified!==true||b.previewHash!==preview.previewHash)return json(req,{ok:false,message:'Confira a prévia atual antes de enviar.'},409);
  const key=Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim();
  if(!key)return json(req,{ok:false,message:'WhatsApp da loja não configurado.'},503);
  const headers={apikey:key,'content-type':'application/json',accept:'application/json'};
  let photo;
  try{
   const c=await fetch(EVOLUTION_BASE+'/instance/connectionState/'+EVOLUTION_INSTANCE,{headers,redirect:'error',signal:AbortSignal.timeout(6000)});
   const cb=await c.json().catch(()=>null);
   if(!c.ok||(cb?.instance?.state??cb?.state)!=='open')return json(req,{ok:false,message:'WhatsApp da loja desconectado.'},503);
   photo=await loadPhoto(preview.imageUrl,ctx.appConfig.supabaseUrl);
  }catch{return json(req,{ok:false,message:'Não foi possível preparar a foto ou conferir a conexão. Nenhum envio foi iniciado.'},503);}
  const {data:claimed,error:ce}=await ctx.db.rpc('cart_recovery_claim_media',{p_id:r.id,p_kind:kind,p_last_activity:r.last_activity});
  if(ce)throw ce;
  if(claimed!==true)return json(req,{ok:false,message:'A autorização ou o carrinho mudou, ou já houve tentativa. Não reenvie.'},409);
  const finish=async(state:string,providerId:string|null,errorCode:string|null)=>{
   const {data:done,error:fe}=await ctx.db.rpc('cart_recovery_finish_media',{p_id:r.id,p_kind:kind,p_state:state,p_provider_id:providerId,p_error_code:errorCode});
   if(fe||done!==true)return json(req,{ok:false,status:'uncertain',message:'Resultado não registrado. Consulte o WhatsApp antes de qualquer novo envio.'},503);
   return json(req,{ok:state==='sent',status:state,message:state==='sent'?(test?'Prévia enviada. Não altera a autorização real.':'Lembrete com foto enviado.'):'Envio não confirmado. Confira o histórico; não reenvie automaticamente.'},state==='sent'?200:503);
  };
  const {data:current,error:curErr}=await ctx.db.from('cart_recovery').select('status,last_activity').eq('id',r.id).maybeSingle();
  if(curErr||!current||current.last_activity!==r.last_activity||!['pending','confirmed'].includes(current.status))return finish('blocked',null,'cart_changed');
  if(!test){const {data:e,error:ee}=await ctx.db.rpc('cart_recovery_eligible',{p_id:r.id});if(ee||e!==true)return finish('blocked',null,'not_eligible');}
  try{
   const res=await fetch(EVOLUTION_BASE+'/message/sendMedia/'+EVOLUTION_INSTANCE,{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(45000),body:JSON.stringify({number:r.phone,mediatype:'image',...photo,caption:preview.caption})});
   const body=await res.json().catch(()=>null),receipt=res.ok?verifyReceipt(body,r.phone):null;
   if(receipt)return finish('sent',receipt,null);
   return finish(res.status>=400&&res.status<500?'failed':'uncertain',null,res.ok?'receipt_unverified':'provider_http_'+res.status);
  }catch{return finish('uncertain',null,'network_or_timeout');}
 }
 if(b.action==='check'||b.action==='sent'){
  const {data:eligible,error}=await ctx.db.rpc('cart_recovery_eligible',{p_id:r.id});if(error)throw error;
  if(b.action==='check')return json(req,{ok:true,eligible:eligible===true&&!prior});
  if(prior||b.verified!==true||eligible!==true)return json(req,{ok:false,message:'O carrinho não está elegível. Confira se já existe pedido ou atividade recente.'},409);
  const {data,error:err}=await ctx.db.from('cart_recovery').update({status:'sent',sent_at:new Date().toISOString()}).eq('id',r.id).eq('status','confirmed').eq('last_activity',r.last_activity).select('id').maybeSingle();if(err)throw err;return json(req,{ok:!!data},data?200:409);
 }
 if(b.action==='confirm'&&b.verified!==true)return json(req,{ok:false,message:'Confirme a autorização pelo próprio número.'},422);
 const changes=b.action==='confirm'?{status:'confirmed',confirmed_at:new Date().toISOString()}:{status:b.action==='close'?'closed':'cancelled'};
 let q=ctx.db.from('cart_recovery').update(changes).eq('id',r.id);
 q=b.action==='confirm'?q.eq('status','pending'):q.in('status',['pending','confirmed','sent']);
 const {data,error:err}=await q.select('id').maybeSingle();if(err)throw err;return json(req,{ok:!!data},data?200:409);
});