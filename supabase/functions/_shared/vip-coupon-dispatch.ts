import { EVOLUTION_BASE, EVOLUTION_INSTANCE, digest, validPhone } from './vip-whatsapp.ts';
import type { Db } from './supabase.ts';
export const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Job={state:string;duplicate?:boolean;token:string;phone:string;name:string;code:string;title:string;starts:string;ends:string;kind:string;value:number;minimum:number;maximum:number;uses:number;expires:string;revision:string;product_ids?:string[];variant_ids?:string[]};
const date=(v:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('invalid_date');return v.split('-').reverse().join('/');};
const money=(v:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v/100);
const clean=(v:string)=>v.replace(/[\r\n\u0000-\u001f]/g,' ').trim().slice(0,100);
export function couponMessage(j:Job){
 if(!validPhone(j.phone)||!/^[a-f0-9]{64}$/.test(j.token)||!/^[A-Z0-9_-]{3,24}$/.test(j.code)||!['fixed','percent'].includes(j.kind))throw Error('invalid_job');
 const grafite=j.code==='VIP0101'&&j.kind==='percent'&&j.value===10&&j.minimum===9990&&j.maximum===8991&&j.uses===9&&j.product_ids?.length===1&&j.product_ids[0]==='16754273746'&&j.variant_ids?.length===0&&j.starts==='2027-01-01'&&j.ends==='2027-01-01';
 const link=grafite?'https://www.lojaanarosa.com.br/p/bermuda-ogochi-resort-casual-masculina-cinza-grafite.html':'https://www.lojaanarosa.com.br/';
 const value=j.kind==='percent'?j.value+'%':money(j.value);
 const offer=grafite?'Bermuda OGOCHI Resort Cinza Grafite — de R$ 99,90 por R$ 89,91.\nVálido somente no dia 01/01/2027, das 00h às 23h59 (horário de Brasília).':clean(j.title)+'\n'+value+' de desconto nos itens elegíveis, de '+date(j.starts)+' a '+date(j.ends)+', horário de Brasília.';
 return 'Olá, '+clean(j.name).split(' ')[0]+'! 🤎 Aqui é a ANAROSA.\n\nOferta VIP: '+offer+'\nCompra mínima elegível '+money(j.minimum)+', desconto máximo '+money(j.maximum)+'. Limite de '+j.uses+' pedidos com cupom, enquanto houver estoque.\n\nCupom: '+j.code+'\nSua chave pessoal: '+j.token+'\n\nUse o mesmo WhatsApp cadastrado no checkout: '+link+'\nA chave expira em até 7 dias; a promoção vale apenas no período indicado. Não compartilhe sua chave. Se quiser sair do Clube VIP, fale com a loja.';
}
export async function sendCouponKey(db:Db,input:{campaign:string;member:string;actor:string},apiKey:string,request:typeof fetch=fetch):Promise<{state:string;duplicate?:boolean}>{
 if(!apiKey)return {state:'key_missing'};
 const headers={apikey:apiKey,'Content-Type':'application/json',Accept:'application/json'};
 try{
 const res=await request(EVOLUTION_BASE+'/instance/connectionState/'+EVOLUTION_INSTANCE,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!res.ok)return {state:'unavailable'};
 const connection=await res.json();if((connection.instance?.state??connection.state)!=='open')return {state:'disconnected'};
 }catch{return {state:'unavailable'};}
 const claim=await db.rpc('vip_coupon_dispatch_claim',{p_campaign:input.campaign,p_member:input.member,p_actor:input.actor});
 if(claim.error)return {state:'claim_unconfirmed'};
 const job=claim.data as Job;
 if(!job||job.state!=='sending'||job.duplicate)return {state:job?.state||'claim_unconfirmed',duplicate:job?.duplicate===true};
 const finish=async(state:string,errorCode?:string,providerId?:string)=>{
 const {data,error}=await db.from('vip_coupon_dispatch').update({state,finished_at:new Date().toISOString(),error_code:errorCode||null,provider_id:providerId||null}).eq('campaign_id',input.campaign).eq('member_id',input.member).eq('state','sending').select('state').maybeSingle();
 return {state:error||!data?'persist_unconfirmed':state};
 };
 let message:string;
 try{
 message=couponMessage(job);
 const ready=await db.rpc('vip_coupon_dispatch_ready',{p_campaign:input.campaign,p_member:input.member,p_hash:await digest(job.token),p_phone:job.phone,p_revision:job.revision});
 if(ready.error||ready.data!==true)return await finish('skipped','preflight_changed');
 }catch{return await finish('failed','preflight_failed');}
 // All errors AFTER entering provider call are uncertain, even HTTP 4xx.
 try{
 const res=await request(EVOLUTION_BASE+'/message/sendText/'+EVOLUTION_INSTANCE,{method:'POST',headers,body:JSON.stringify({number:job.phone,text:message,linkPreview:false}),redirect:'error',signal:AbortSignal.timeout(10000)});
 let id:unknown;try{id=(await res.json())?.key?.id;}catch{/* no automatic retry */}
 if(res.ok&&typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(id)&&!id.includes(job.token))return await finish('sent',undefined,id);
 return await finish('uncertain','provider_response_unconfirmed');
 }catch{return await finish('uncertain','provider_or_persist_unconfirmed');}
}
