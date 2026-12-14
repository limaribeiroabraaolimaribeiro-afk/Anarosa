import { serve } from '../_shared/context.ts';
import { requireAdminUser } from '../_shared/restock-admin-auth.ts';
import { json,methodNotAllowed } from '../_shared/responses.ts';
import { restockOption } from '../_shared/restock-option.ts';
serve(async(req,ctx)=>{
 let admin;try{admin=await requireAdminUser(req,ctx.db);}catch{return json(req,{ok:false,message:'Sessão inválida.'},401);}
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'Acesso reservado à administração.'},403);
 const fields='id,product_slug,variant_key,product_name,option_name,customer_name,phone,status,created_at,confirmed_at,sent_at';
 if(req.method==='GET'){
 const u=new URL(req.url),status=u.searchParams.get('status')||'',offset=Number(u.searchParams.get('offset')||0);
 if(!Number.isInteger(offset)||offset<0||offset>100000)return json(req,{ok:false,message:'Página inválida.'},422);
 let q=ctx.db.from('restock_requests').select(fields,{count:'exact'}).order('created_at',{ascending:false}).range(offset,offset+49);
 if(['pending','confirmed','sent','cancelled'].includes(status))q=q.eq('status',status);
 const [rows,...counts]=await Promise.all([q,...['pending','confirmed','sent','cancelled'].map(s=>ctx.db.from('restock_requests').select('id',{head:true,count:'exact'}).eq('status',s))]);
 if([rows,...counts].some(x=>x.error))throw Error('restock list failed');
 return json(req,{ok:true,items:rows.data,total:rows.count,counts:{pending:counts[0].count,confirmed:counts[1].count,sent:counts[2].count,cancelled:counts[3].count}});
 }
 if(req.method!=='POST')return methodNotAllowed(req,['GET','POST']);
 if(Number(req.headers.get('content-length')||0)>4096)return json(req,{ok:false},413);
 const raw=await req.text();if(raw.length>4096)return json(req,{ok:false},413);
 let b;try{b=JSON.parse(raw);}catch{return json(req,{ok:false},400);}
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(b?.id))||!['confirm','cancel','check','sent'].includes(b.action))return json(req,{ok:false,message:'Ação inválida.'},422);
 const {data:r,error}=await ctx.db.from('restock_requests').select(fields).eq('id',b.id).maybeSingle();
 if(error)throw error;if(!r)return json(req,{ok:false,message:'Solicitação não encontrada.'},404);
 if(b.action==='check'||b.action==='sent'){
 if(r.status!=='confirmed')return json(req,{ok:false,message:'Confirme a autorização do cliente primeiro.'},409);
 const product=await ctx.repo.getPublicProductBySlug(r.product_slug),opt=restockOption(product,r.variant_key);
 if(b.action==='check')return json(req,{ok:true,ready:opt?.ready===true,stock:opt?.stock??null,checkedAt:new Date().toISOString()});
 if(b.verified!==true)return json(req,{ok:false,message:'Confirme o envio manual.'},422);
 // The operator records actual sending; no outbound message is made here.
 const {data,error}=await ctx.db.from('restock_requests').update({status:'sent',sent_at:new Date().toISOString()}).eq('id',r.id).eq('status','confirmed').select('id').maybeSingle();
 if(error)throw error;return json(req,{ok:!!data},data?200:409);
 }
 if(b.action==='confirm'&&b.verified!==true)return json(req,{ok:false,message:'Confirme o consentimento do próprio número.'},422);
 const now=new Date().toISOString();
 const q=ctx.db.from('restock_requests').update(b.action==='confirm'?{status:'confirmed',confirmed_at:now}:{status:'cancelled',cancelled_at:now}).eq('id',r.id);
 const {data,error:err}=await (b.action==='confirm'?q.eq('status','pending'):q.in('status',['pending','confirmed'])).select('id').maybeSingle();
 if(err)throw err;return json(req,{ok:!!data},data?200:409);
});