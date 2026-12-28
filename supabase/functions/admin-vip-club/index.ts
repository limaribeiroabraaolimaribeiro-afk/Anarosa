import { getServiceClient } from '../_shared/supabase.ts';
import { requireAdminUser } from '../_shared/vip-admin-auth.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { sendCouponKey, uuid } from '../_shared/vip-coupon-dispatch.ts';
import { handlePreflight } from '../_shared/cors.ts';
Deno.serve(async(req:Request)=>{
 const pre=handlePreflight(req);if(pre)return pre;
 const db=getServiceClient();
 let admin;try{admin=await requireAdminUser(req,db);}catch{return json(req,{ok:false,message:'Sessão administrativa inválida ou sem acesso.'},401);}
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'Acesso reservado à administração.'},403);
 try{
 if(req.method==='GET'){
 const url=new URL(req.url),offset=Math.max(0,Math.min(100000,Number(url.searchParams.get('offset'))||0)),q=(url.searchParams.get('q')||'').trim().slice(0,100),status=url.searchParams.get('status')||'';
 let query=db.from('vip_members').select('id,name,phone,city,source,status,created_at,confirmed_at,withdrawn_at,vip_whatsapp_outbox(kind,state,sent_at,error_code),vip_coupon_dispatch(campaign_id,state,created_at,finished_at,error_code)',{count:'exact'}).order('created_at',{ascending:false}).range(offset,offset+49);
 if(['pending','active','withdrawn'].includes(status))query=query.eq('status',status);
 if(q){const safe=q.replace(/[%_,.()\\]/g,' ').trim();if(safe)query=query.ilike(/^\d+$/.test(safe)?'phone':'name','%'+safe+'%');}
 const [rows,settings,...counts]=await Promise.all([query,db.from('vip_settings').select('group_url,enrollment_enabled').eq('id',1).single(),...['pending','active','withdrawn'].map(status=>db.from('vip_members').select('id',{count:'exact',head:true}).eq('status',status))]);if([rows,settings,...counts].some(x=>x.error))throw Error('Query failed');
 return json(req,{ok:true,items:rows.data,total:rows.count,settings:settings.data,counts:{pending:counts[0].count,active:counts[1].count,withdrawn:counts[2].count}});
 }
 if(req.method!=='POST')return methodNotAllowed(req,['GET','POST']);
 if(Number(req.headers.get('content-length')||0)>8192)return json(req,{ok:false},413);
 const b=await req.json();
 if(b.action==='send_coupon_key'){
 if(b.confirmed!==true||typeof b.id!=='string'||typeof b.campaignId!=='string'||!uuid.test(b.id)||!uuid.test(b.campaignId))return json(req,{ok:false,message:'Confirme membro e campanha.'},422);
 const result=await sendCouponKey(db,{member:b.id,campaign:b.campaignId,actor:admin.id},Deno.env.get('ANAROSA_EVOLUTION_INSTANCE_KEY')?.trim()||'');
 return json(req,{ok:result.state==='sent',...result},result.state==='sent'?200:409,{'Cache-Control':'no-store'});
 }
 if(b.action==='settings'){
 const group=typeof b.groupUrl==='string'?b.groupUrl.trim():'';
 if(group&&!/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]{12,100}$/.test(group))return json(req,{ok:false,message:'Use o link oficial de convite do grupo WhatsApp.'},422);
 // A lista de espera pode ser aberta sem grupo; o link continua privado.
 const {error}=await db.from('vip_settings').update({group_url:group||null,enrollment_enabled:b.enabled===true,updated_at:new Date().toISOString()}).eq('id',1);if(error)throw error;
 return json(req,{ok:true});
 }
 if(!['confirm','withdraw','issue_coupon_key'].includes(b.action)||!/^\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b$/i.test(String(b.id)))return json(req,{ok:false,message:'Ação inválida.'},422);
 if(b.action==='issue_coupon_key'){
 if(b.verified!==true)return json(req,{ok:false,message:'Confirme a entrega privada ao WhatsApp cadastrado.'},422);
 const {data,error}=await db.rpc('vip_coupon_issue',{p_member:b.id,p_issuer:admin.id});if(error)throw error;if(typeof data!=='string')return json(req,{ok:false,message:'Membro não está ativo ou confirmado.'},409);return json(req,{ok:true,key:data},200,{'Cache-Control':'no-store'});}
 if(b.action==='confirm'&&b.verified!==true)return json(req,{ok:false,message:'Confirme que recebeu a autorização do próprio número.'},422);
 const now=new Date().toISOString();
 let query=db.from('vip_members').update(b.action==='confirm'?{status:'active',confirmed_at:now,confirmed_by:admin.id}:{status:'withdrawn',withdrawn_at:now}).eq('id',b.id);
 if(b.action==='confirm')query=query.eq('status','pending');else query=query.in('status',['pending','active']);
 const {data,error}=await query.select('id').maybeSingle();if(error)throw error;if(!data)return json(req,{ok:false,message:'Cadastro não está disponível para esta ação.'},409);
 return json(req,{ok:true});
 }catch{return json(req,{ok:false,message:'Não foi possível concluir a operação.'},500);}
});