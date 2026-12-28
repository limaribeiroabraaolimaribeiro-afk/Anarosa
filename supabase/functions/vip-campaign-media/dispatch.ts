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
 if(!validPhone(phone))return false;
 const b=body as {key?:{id?:unknown;remoteJid?:unknown;remoteJidAlt?:unknown;fromMe?:unknown};messageType?:unknown;message?:{videoMessage?:unknown}};
 const jid=phone+'@s.whatsapp.net',k=b?.key;
 if(isVerifiedReceipt(body,jid,true))return true;
 return k?.fromMe===true&&typeof k.id==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(k.id)
  &&typeof k.remoteJid==='string'&&k.remoteJid.endsWith('@lid')&&k.remoteJidAlt===jid&&(b.messageType==='videoMessage'||!!b.message?.videoMessage);
}
// Resolve the provider's canonical recipient identifiers without exposing the phone/JID.
export function verifiedMapping(body:unknown,phone:string):string[]{
 const b=body as {number?:unknown;exists?:unknown;jid?:unknown;wuid?:unknown;lid?:unknown};
 const result:string[]=[];
 if(b?.wuid===phone+'@s.whatsapp.net'&&typeof b.lid==='string'&&/^\d{5,20}@lid$/.test(b.lid))result.push(b.lid);
 if(Array.isArray(body))for(const x of body){if(x?.exists===true&&String(x.number)===phone&&typeof x.jid==='string'&&/^\d{8,15}@s\.whatsapp\.net$/.test(x.jid))result.push(x.jid);}
 return result;
}
async function recipientJids(phone:string,headers:Record<string,string>,request:typeof fetch):Promise<string[]>{
 const jid=phone+'@s.whatsapp.net',out=new Set([jid]);
 const probes=[['/chat/whatsappNumbers/',{numbers:[phone]}],['/chat/fetchLid/',{number:phone}]] as const;
 await Promise.all(probes.map(async ([path,payload])=>{try{const r=await request(EVOLUTION_BASE+path+EVOLUTION_INSTANCE,{method:'POST',headers,body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(5000)});if(r.ok)for(const alias of verifiedMapping(await r.json(),phone))out.add(alias);}catch{/* unverifiable alias ignored */}}));
 return [...out];
}
export function mappedReceipt(body:unknown,jids:string[]):boolean{
 const b=body as {key?:{id?:unknown;fromMe?:unknown;remoteJid?:unknown};messageType?:unknown;message?:{videoMessage?:unknown}},k=b?.key;
 return k?.fromMe===true&&typeof k.id==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(k.id)&&typeof k.remoteJid==='string'&&(jids.includes(k.remoteJid))&&(b.messageType==='videoMessage'||!!b.message?.videoMessage);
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
  if(r.ok&&body?.key?.fromMe===true&&(body?.messageType==='videoMessage'||body?.message?.videoMessage)){
   const jids=await recipientJids(j.phone,headers,request);if(mappedReceipt(body,jids))return await finish('sent',undefined,body.key.id);
  }
  const safeID=typeof body?.key?.id==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(body.key.id)?body.key.id:undefined;
  let reason='provider_http_'+r.status;
  if(r.ok)reason=!safeID?'provider_2xx_missing_id':body?.key?.fromMe!==true?'provider_2xx_fromme_unverified':!(body?.messageType==='videoMessage'||body?.message?.videoMessage)?'provider_2xx_video_unverified':'provider_2xx_destination_unverified';
  return await finish('uncertain',reason,safeID);
 }catch{return await finish('uncertain','provider_or_network_unconfirmed');}
}

type CandidateReceipt={id:string};
export function findExactVideoReceipt(body:unknown,phone:string,message:string,claimedAt:string,jids:string[]=[phone+'@s.whatsapp.net'],providerId?:string):CandidateReceipt|null{
 const b=body as {messages?:{records?:unknown[]};records?:unknown[];data?:{records?:unknown[];messages?:{records?:unknown[]}}};
 const records=Array.isArray(body)?body:b?.messages?.records??b?.records??b?.data?.records??b?.data?.messages?.records??[];
 if(!Array.isArray(records)||records.length>50)return null;
 const start=Date.parse(claimedAt)/1000;
 if(!Number.isFinite(start))return null;
 const jid=phone+'@s.whatsapp.net';
 const matches=records.filter(x=>{
  const m=x as {key?:{id?:unknown;remoteJid?:unknown;remoteJidAlt?:unknown;fromMe?:unknown};messageTimestamp?:unknown;message?:{videoMessage?:{caption?:unknown}};messageType?:unknown};
  const k=m?.key,t=Number(m?.messageTimestamp);
  return k?.fromMe===true&&((typeof k.remoteJid==='string'&&jids.includes(k.remoteJid))||(typeof k.remoteJid==='string'&&k.remoteJid.endsWith('@lid')&&k.remoteJidAlt===jid))
   &&typeof k.id==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(k.id)&&(!providerId||k.id===providerId)
   &&Number.isFinite(t)&&t>=start-5&&t<=start+300&&m.message?.videoMessage?.caption===message;
 });
 return matches.length===1?{id:(matches[0] as {key:{id:string}}).key.id}:null;
}
export async function reconcileUncertain(db:Db,apiKey:string,request:typeof fetch=fetch){
 if(!apiKey)return;
 const {data:rows,error}=await db.from('vip_campaign_media_dispatch').select('campaign_id,member_id,created_at,media_sha256,provider_id,error_code').eq('state','uncertain').eq('media_sha256',MEDIA_SHA).order('created_at',{ascending:false}).limit(2);
 if(error||!rows?.length)return;
 const headers={apikey:apiKey,'Content-Type':'application/json',Accept:'application/json'};
 await Promise.all(rows.map(async job=>{
 const {data:m,error:me}=await db.from('vip_members').select('phone,name').eq('id',job.member_id).maybeSingle();
 if(me||!m||!validPhone(m.phone))return;
 try{
  const jids=await recipientJids(m.phone,headers,request);
  const queries=job.provider_id?[{id:job.provider_id}]:jids.map(remoteJid=>({remoteJid,fromMe:true}));
  const found=new Set<string>();
  for(const key of queries){const r=await request(EVOLUTION_BASE+'/chat/findMessages/'+EVOLUTION_INSTANCE,{method:'POST',headers,body:JSON.stringify({where:{key},limit:10,offset:0}),redirect:'error',signal:AbortSignal.timeout(5000)});
   if(r.ok){const result=findExactVideoReceipt(await r.json(),m.phone,caption(m.name),job.created_at,jids,job.provider_id||undefined);if(result)found.add(result.id);}
  }
  if(found.size!==1)return;
  const id=[...found][0];
  await db.from('vip_campaign_media_dispatch').update({state:'sent',provider_id:id,error_code:null,finished_at:new Date().toISOString()}).eq('campaign_id',job.campaign_id).eq('member_id',job.member_id).eq('state','uncertain').eq('media_sha256',MEDIA_SHA);
 }catch{/* don't repeat an uncertain send */}
 }));
}
