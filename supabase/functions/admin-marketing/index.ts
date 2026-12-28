import { getServiceClient } from '../_shared/supabase.ts';
import { requireAdminUser } from '../_shared/marketing-admin-auth.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { handlePreflight } from '../_shared/cors.ts';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const integer=(v:unknown,min:number,max:number)=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max;
function validDate(v:unknown){return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;}
function normalize(b:any){
 const title=typeof b.title==='string'?b.title.trim():'',message=typeof b.message==='string'?b.message.trim():'';
 if(title.length<2||title.length>100||message.length>2000||!['instagram','whatsapp','site','balcao'].includes(b.channel)||!validDate(b.starts_on)||!validDate(b.ends_on)||b.ends_on<b.starts_on)throw Error('Confira título, canal, mensagem e período.');
 const kind=b.discount_kind;
 if(!['none','percent','fixed'].includes(kind))throw Error('Tipo de desconto inválido.');
 const base={title,message,channel:b.channel,starts_on:b.starts_on,ends_on:b.ends_on,discount_kind:kind};
 if(kind==='none')return {...base,coupon_code:null,discount_value:0,minimum_cents:0,max_discount_cents:0,planned_uses:0,vip_only:false,eligible_product_ids:[],eligible_variant_ids:[]};
 const code=typeof b.coupon_code==='string'?b.coupon_code.trim().toUpperCase():'';
 if(!/^[A-Z0-9_-]{3,24}$/.test(code)||!integer(b.discount_value,1,kind==='percent'?50:1000000)||!integer(b.minimum_cents,200,10000000)||!integer(b.max_discount_cents,1,1000000)||!integer(b.planned_uses,1,100000))throw Error('Confira código, valor, compra mínima, teto e quantidade planejada.');
 const ids=(v:unknown)=>{if(v===undefined)return [];if(!Array.isArray(v)||v.length>100||v.some(x=>typeof x!=='string'||!/^\d{1,20}$/.test(x)))throw Error('IDs Bling inválidos.');return [...new Set(v as string[])];};
 const products=ids(b.eligible_product_ids),variants=ids(b.eligible_variant_ids);if((b.scope_mode==='selected'&&!products.length&&!variants.length)||(b.scope_mode==='all'&&(products.length||variants.length))||(b.scope_mode!==undefined&&!['selected','all'].includes(b.scope_mode)))throw Error('Escolha produtos ou variantes, ou confirme carrinho inteiro.');
 if(products.length+variants.length>100||b.vip_only!==undefined&&typeof b.vip_only!=='boolean')throw Error('Confira o público e os produtos elegíveis.');
 return {...base,vip_only:b.vip_only===true,eligible_product_ids:products,eligible_variant_ids:variants,coupon_code:code,discount_value:b.discount_value,minimum_cents:b.minimum_cents,max_discount_cents:b.max_discount_cents,planned_uses:b.planned_uses};
}
function simulate(c:any,subtotal:number,eligibleInput:unknown){
 const scoped=c.eligible_product_ids.length+c.eligible_variant_ids.length>0;
 if(scoped&&!integer(eligibleInput,0,subtotal))return {eligible:false,discount:0,total:subtotal,reason:'Informe o subtotal simulado dos itens elegíveis.'};
 const eligible=scoped?Number(eligibleInput):subtotal;
 if(c.discount_kind==='none'||eligible<c.minimum_cents)return {eligible:false,discount:0,total:subtotal,reason:'Sem cupom ou compra abaixo do mínimo.'};
 const raw=c.discount_kind==='percent'?Math.floor(eligible*c.discount_value/100):c.discount_value;
 const discount=Math.max(0,Math.min(raw,c.max_discount_cents,eligible,subtotal-200));
 return {eligible:discount>0,discount,total:subtotal-discount,reason:discount>0?'Simulação válida; cupom não resgatável.':'Total mínimo de R$ 2,00 preservado.'};
}
Deno.serve(async(req:Request)=>{
 const pre=handlePreflight(req);if(pre)return pre;
 const db=getServiceClient();let admin;
 try{admin=await requireAdminUser(req,db);}catch{return json(req,{ok:false,message:'Sessão inválida ou sem acesso.'},401);}
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'Marketing reservado à administração.'},403);
 try{
 if(req.method==='GET'){
 const url=new URL(req.url),offset=Number(url.searchParams.get('offset')||0);
 if(!integer(offset,0,100000))return json(req,{ok:false,message:'Página inválida.'},422);
 const archived=url.searchParams.get('archived')==='true';
 const {data,error,count}=await db.from('marketing_campaigns').select('id,title,message,channel,starts_on,ends_on,coupon_code,discount_kind,discount_value,minimum_cents,max_discount_cents,planned_uses,archived,coupon_enabled,redeemed_count,updated_at,vip_only,eligible_product_ids,eligible_variant_ids',{count:'exact'}).eq('archived',archived).order('updated_at',{ascending:false}).range(offset,offset+49);
 if(error)throw error;return json(req,{ok:true,items:data,total:count});
 }
 if(req.method!=='POST')return methodNotAllowed(req,['GET','POST']);
 if(!req.headers.get('content-type')?.startsWith('application/json'))return json(req,{ok:false,message:'Formato inválido.'},415);
 if(Number(req.headers.get('content-length')||0)>12000)return json(req,{ok:false},413);
 const raw=await req.text();if(raw.length>12000)return json(req,{ok:false},413);
 let b;try{b=JSON.parse(raw);}catch{return json(req,{ok:false,message:'JSON inválido.'},400);}
 if(b.action==='enable_coupon'||b.action==='pause_coupon'){
 if(!uuid.test(String(b.id)))return json(req,{ok:false,message:'ID inválido.'},422);
 const enable=b.action==='enable_coupon';
 if(enable&&b.confirmed!==true)return json(req,{ok:false,message:'Confirme a ativação do desconto real.'},422);
 let q=db.from('marketing_campaigns').update({coupon_enabled:enable,updated_at:new Date().toISOString()}).eq('id',b.id).eq('archived',false);
 if(enable)q=q.not('coupon_code','is',null).gte('ends_on',new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
 const {data,error}=await q.select('id').maybeSingle();if(error)throw error;if(!data)return json(req,{ok:false,message:'Cupom indisponível para ativação.'},409);return json(req,{ok:true});
 }
 if(b.action==='archive'||b.action==='restore'){
 if(!uuid.test(String(b.id)))return json(req,{ok:false,message:'ID inválido.'},422);
 const {data,error}=await db.from('marketing_campaigns').update({archived:b.action==='archive',coupon_enabled:false,updated_at:new Date().toISOString()}).eq('id',b.id).select('id').maybeSingle();if(error)throw error;if(!data)return json(req,{ok:false,message:'Campanha não encontrada.'},404);return json(req,{ok:true});
 }
 if(!['save','simulate'].includes(b.action))return json(req,{ok:false,message:'Ação inválida.'},422);
 let c;try{c=normalize(b.campaign||{});}catch(e){return json(req,{ok:false,message:(e as Error).message},422);}
 for(const [table,ids] of [['store_products',c.eligible_product_ids],['store_product_variants',c.eligible_variant_ids]] as const){if(!ids.length)continue;const {data,error}=await db.from(table).select('bling_id').in('bling_id',ids).eq('active',true);if(error)throw error;if(new Set(data.map((r:any)=>String(r.bling_id))).size!==ids.length)return json(req,{ok:false,message:'Um ou mais IDs não correspondem a produtos ou variantes ativos do catálogo.'},422);}
 if(b.action==='simulate'){if(!integer(b.subtotal_cents,0,10000000))return json(req,{ok:false,message:'Subtotal inválido.'},422);return json(req,{ok:true,...simulate(c,b.subtotal_cents, b.eligible_cents)});}
 const id=b.campaign.id;if(id&&!uuid.test(String(id)))return json(req,{ok:false,message:'ID inválido.'},422);
 let q=id?db.from('marketing_campaigns').update({...c,updated_at:new Date().toISOString()}).eq('id',id).eq('archived',false).eq('coupon_enabled',false).eq('redeemed_count',0):db.from('marketing_campaigns').insert({...c,created_by:admin.id});
 const {data,error}=await q.select('id').maybeSingle();
 if(error?.code==='23505')return json(req,{ok:false,message:'Este código já está reservado por outra campanha.'},409);
 if(error)throw error;if(!data)return json(req,{ok:false,message:'Campanha não encontrada, arquivada, ativa ou já utilizada. Pause antes de editar; cupons utilizados são imutáveis.'},404);
 return json(req,{ok:true,id:data.id});
 }catch{return json(req,{ok:false,message:'Não foi possível concluir a operação.'},500);}
});