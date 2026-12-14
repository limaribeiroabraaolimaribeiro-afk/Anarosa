import { serve } from '../_shared/context.ts';
import { json,methodNotAllowed } from '../_shared/responses.ts';
import { requireAdminUser } from '../_shared/recovery-admin-auth.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
serve(async(req,ctx)=>{
 let admin;try{admin=await requireAdminUser(req,ctx.db);}catch{return json(req,{ok:false,message:'Sessão inválida.'},401);}
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'Acesso reservado à administração.'},403);
 const fields='id,customer_name,phone,items,subtotal_cents,status,created_at,last_activity,confirmed_at,sent_at';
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
 if(!uuid.test(String(b?.id))||!['confirm','cancel','check','sent','close'].includes(b.action))return json(req,{ok:false},422);
 const {data:r,error}=await ctx.db.from('cart_recovery').select(fields).eq('id',b.id).gte('created_at',cutoff).maybeSingle();if(error)throw error;if(!r)return json(req,{ok:false,message:'Registro indisponível.'},404);
 if(b.action==='check'||b.action==='sent'){
  const {data:eligible,error}=await ctx.db.rpc('cart_recovery_eligible',{p_id:r.id});if(error)throw error;
  if(b.action==='check')return json(req,{ok:true,eligible:eligible===true});
  if(b.verified!==true||eligible!==true)return json(req,{ok:false,message:'O carrinho não está elegível. Confira se já existe pedido ou atividade recente.'},409);
  const {data,error:err}=await ctx.db.from('cart_recovery').update({status:'sent',sent_at:new Date().toISOString()}).eq('id',r.id).eq('status','confirmed').eq('last_activity',r.last_activity).select('id').maybeSingle();if(err)throw err;return json(req,{ok:!!data},data?200:409);
 }
 if(b.action==='confirm'&&b.verified!==true)return json(req,{ok:false,message:'Confirme a autorização pelo próprio número.'},422);
 const changes=b.action==='confirm'?{status:'confirmed',confirmed_at:new Date().toISOString()}:{status:b.action==='close'?'closed':'cancelled'};
 let q=ctx.db.from('cart_recovery').update(changes).eq('id',r.id);
 q=b.action==='confirm'?q.eq('status','pending'):q.in('status',['pending','confirmed','sent']);
 const {data,error:err}=await q.select('id').maybeSingle();if(err)throw err;return json(req,{ok:!!data},data?200:409);
});