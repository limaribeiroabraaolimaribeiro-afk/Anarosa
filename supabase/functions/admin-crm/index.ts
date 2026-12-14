import { requireAdminUser } from '../_shared/crm-admin-auth.ts';
import { serve } from '../_shared/context.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
function phone(v:unknown):string {
 let s=String(v??'').replace(/\D/g,'');if(s.length===10||s.length===11)s='55'+s;
 return /^55[1-9][0-9][0-9]{8,9}$/.test(s)?s:'';
}
const safeId=(v:unknown)=>/^\d{1,18}$/.test(String(v??''))?String(v):'';
const text=(v:unknown,n:number)=>String(v??'').slice(0,n);
serve(async(req,ctx)=>{
 if(req.method!=='GET')return methodNotAllowed(req,['GET']);
 const admin=await requireAdminUser(req,ctx.db);
 if(!['owner','legacy_admin'].includes(admin.role))return json(req,{ok:false,message:'CRM reservado à administração.'},403);
 const u=new URL(req.url),dataset=u.searchParams.get('dataset'),page=Number(u.searchParams.get('page')||'1');
 if(!['contacts','orders'].includes(dataset||'')||!Number.isInteger(page)||page<1||page>50)return json(req,{ok:false,message:'Consulta inválida.'},422);
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const start=new Date(today+'T12:00:00Z');start.setUTCDate(start.getUTCDate()-365);const from=start.toISOString().slice(0,10);
 try{
 const path=dataset==='contacts'?'contatos':'pedidos/vendas';
 const query=dataset==='contacts'?{pagina:page,limite:100,criterio:1}:{pagina:page,limite:100,dataInicial:from,dataFinal:today,idsSituacoes:[9]};
 const res=await ctx.client().request<{data:Record<string,any>[]}>(path,{query,operation:dataset==='contacts'?'crm.contacts':'crm.orders'});
 if(!Array.isArray(res?.data))throw Error('invalid response');
 const raw=res.data;let items;
 if(dataset==='contacts'){
 const contacts=raw.filter(v=>safeId(v.id)&&v.situacao==='A').map(v=>({id:safeId(v.id),name:text(v.nome,120),phone:phone(v.celular)||phone(v.telefone)}));
 const numbers=[...new Set(contacts.map(v=>v.phone).filter(Boolean))];const consent=new Map<string,string>();
 if(numbers.length){const {data,error}=await ctx.db.from('vip_members').select('phone,status').in('phone',numbers);if(error)throw error;for(const v of data||[])consent.set(v.phone,v.status);}
 items=contacts.map(v=>({id:v.id,name:v.name,phoneMasked:v.phone?'(**) *****-'+v.phone.slice(-4):'',consent:consent.get(v.phone)||'unknown'}));
 }else{
 // Only "Atendido" (status 9) counts; this is order value, not cash received.
 items=raw.filter(v=>safeId(v.id)&&safeId(v.contato?.id)&&Number(v.situacao?.id)===9&&/^\d{4}-\d{2}-\d{2}$/.test(String(v.data))&&String(v.data)>=from&&String(v.data)<=today&&Number.isFinite(Number(v.total))&&Number(v.total)>=0).map(v=>({id:safeId(v.id),contactId:safeId(v.contato.id),date:String(v.data),cents:Math.round(Number(v.total)*100)}));
 }
 return json(req,{ok:true,items,hasMore:raw.length===100,from,to:today,page,source:'Bling',rawCount:raw.length});
 }catch(err){const code=(err as any)?.details?.blingStatus||(err as any)?.status;return json(req,{ok:false,message:code===403||code===401?'Bling não autorizou a consulta. Revise as permissões de contatos e pedidos.':'Não foi possível consultar o Bling. Verifique a integração e tente novamente.'},502);}
});