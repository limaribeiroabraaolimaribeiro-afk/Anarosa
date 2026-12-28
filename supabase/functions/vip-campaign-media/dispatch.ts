import { buildMediaPayload, isVerifiedReceipt, validateMP4 } from '../vip-group-publisher/media.ts';
import { EVOLUTION_BASE, EVOLUTION_INSTANCE, validPhone } from '../_shared/vip-whatsapp.ts';
import type { Db } from '../_shared/supabase.ts';
export const MEDIA_SHA='07cd3c6595244b92d03fee18f6d6ebaed64a62c6f69850e7cf1489b9e3f372d8';
export const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function caption(name:string){
 const first=name.replace(/[\r\n\u0000-\u001f*_~`]/g,' ').trim().split(/\s+/)[0].slice(0,40);
 if(!first)throw Error('invalid_name');
 return '🔥 *VEM AÍ O DIA DUPLO ANAROSA!*\n\n'+first+', seu primeiro benefício VIP do ano chegou!\n\n🩳 Bermuda OGOCHI Resort Grafite\nDe ~R$ 99,90~ por apenas *R$ 89,91!* 😍\n\n🎟️ Cupom: *VIP0101*\n📅 Somente dia 01/01, até às 23h59.\n⚡ Apenas 9 resgates, enquanto houver estoque!\n\n👉 Garanta a sua: https://www.lojaanarosa.com.br/p/bermuda-ogochi-resort-casual-masculina-cinza-grafite.html\n\nUse a chave VIP pessoal que já enviamos e o seu WhatsApp cadastrado. Não compartilhe sua chave.\n\nANAROSA 🤎';
}
export async function mediaHash(video:Uint8Array):Promise<string>{
 if(!validateMP4(video))throw Error('invalid_video');
 const hash=await crypto.subtle.digest('SHA-256',new Uint8Array(video));
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
}
export function verifiedPrivateReceipt(body:unknown,phone:string){
 return validPhone(phone)&&isVerifiedReceipt(body,phone+'@s.whatsapp.net',true);
}
export async function dispatch(db:Db,member:string,actor:string,video:Uint8Array,apiKey:string,request:typeof fetch=fetch,hash:typeof mediaHash=mediaHash){
 const sha=await hash(video);if(sha!==MEDIA_SHA)return {state:'invalid_media'};
 if(!apiKey)return {state:'key_missing'};
 const headers={apikey:apiKey,'Content-Type':'application/json',Accept:'application/json'};
 try{const r=await request(EVOLUTION_BASE+'/instance/connectionState/'+EVOLUTION_INSTANCE,{headers,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok)return {state:'unavailable'};const c=await r.json();if((c.instance?.state??c.state)!=='open')return {state:'disconnected'};}catch{return {state:'unavailable'};}
 const {data:j,error}=await db.rpc('vip_campaign_media_claim',{p_member:member,p_sha:sha,p_actor:actor});
 if(error||!j)return {state:'claim_unconfirmed'};
 if(j.state!=='sending'||j.duplicate)return {state:j.state,duplicate:!!j.duplicate};
 const finish=async(state:string,errorCode?:string,providerId?:string)=>{
  const {data,error}=await db.from('vip_campaign_media_dispatch').update({state,finished_at:new Date().toISOString(),error_code:errorCode||null,provider_id:providerId||null}).eq('campaign_id',j.campaign_id).eq('member_id',member).eq('state','sending').select('state').maybeSingle();
  return {state:error||!data?'persist_unconfirmed':state};
 };
 let payload;
 try{
  if(!validPhone(j.phone)||!uuid.test(j.campaign_id))return await finish('failed','invalid_job');
  payload=buildMediaPayload(j.phone,caption(j.name),video,'ANAROSA_Dia_Duplo_0101.mp4');
  const ready=await db.rpc('vip_campaign_media_ready',{p_campaign:j.campaign_id,p_member:member,p_phone:j.phone,p_sha:sha});
  if(ready.error||ready.data!==true)return await finish('skipped','revalidation_failed');
 }catch{return await finish('failed','preflight_failed');}
 // A network error or any ambiguous receipt can follow delivery. Do not retry automatically.
 try{const r=await request(EVOLUTION_BASE+'/message/sendMedia/'+EVOLUTION_INSTANCE,{method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(60000)});
  const body=await r.json().catch(()=>null);if(r.ok&&verifiedPrivateReceipt(body,j.phone))return await finish('sent',undefined,body.key.id);
  return await finish('uncertain','provider_receipt_unverified');
 }catch{return await finish('uncertain','provider_or_network_unconfirmed');}
}
