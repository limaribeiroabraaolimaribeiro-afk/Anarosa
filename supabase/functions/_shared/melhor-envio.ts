/** Server-only Melhor Envio OAuth and Correios PAC/SEDEX quotation primitives.
 * Never pass client secrets, tokens, customer PII or raw upstream errors to UI.
 * This module has no live caller until checkout and OAuth endpoints are wired.
 */
import { QuoteUnavailable, validateParcel, type Parcel } from './delivery-quote.ts';
import { createOAuthState, validateOAuthState, type OAuthStateStore } from './oauth-state.ts';

export type MelhorEnvioConfig = {
  environment: 'sandbox'|'production'; clientId: string; clientSecret: string;
  callbackUrl: string; userAgent: string; expectedAccountId: number;
};
export type MelhorEnvioTokens = {accessToken:string;refreshToken:string;expiresAt:number};
export type MelhorEnvioOption = {serviceId:1|2; name:'PAC'|'SEDEX'; cents:number; businessDays:number};
export class MelhorEnvioUnauthorized extends QuoteUnavailable {}
const scopes='shipping-calculate users-read';
function base(c:MelhorEnvioConfig):string {
  if(c.environment==='sandbox')return 'https://sandbox.melhorenvio.com.br';
  if(c.environment==='production')return 'https://www.melhorenvio.com.br';
  throw new QuoteUnavailable('Ambiente Melhor Envio inválido.');
}
function check(c:MelhorEnvioConfig):void {
  if(!c.clientId||!c.clientSecret||!c.userAgent||!Number.isSafeInteger(c.expectedAccountId)||c.expectedAccountId<=0)throw new QuoteUnavailable('Melhor Envio não configurado.');
  const url=new URL(c.callbackUrl);
  if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search)throw new QuoteUnavailable('Callback inválido.');
}
function headers(c:MelhorEnvioConfig,token?:string):HeadersInit {
  return {'Accept':'application/json','Content-Type':'application/json','User-Agent':c.userAgent,...(token?{'Authorization':`Bearer ${token}`}:{})};
}
async function request(c:MelhorEnvioConfig,path:string,init:RequestInit,f:typeof fetch):Promise<unknown>{
  let r:Response;
  try{r=await f(base(c)+path,{...init,signal:AbortSignal.timeout(10000),redirect:'error'});}catch{throw new QuoteUnavailable('Melhor Envio indisponível.');}
  if(r.status===401)throw new MelhorEnvioUnauthorized('Autorização Melhor Envio expirada.');
  if(!r.ok)throw new QuoteUnavailable('Melhor Envio indisponível para esta solicitação.');
  return await r.json().catch(()=>null);
}
export async function melhorEnvioAuthorize(c:MelhorEnvioConfig,store:OAuthStateStore,now=new Date()):Promise<string>{
  check(c);
  const {state}=await createOAuthState(store,600,now);
  const u=new URL(base(c)+'/oauth/authorize');
  u.search=new URLSearchParams({client_id:c.clientId,redirect_uri:c.callbackUrl,response_type:'code',state,scope:scopes}).toString();
  return u.toString();
}
async function token(c:MelhorEnvioConfig,params:Record<string,string>,f:typeof fetch,now:number):Promise<MelhorEnvioTokens>{
  check(c);
  const data=await request(c,'/oauth/token',{method:'POST',headers:headers(c),body:JSON.stringify({client_id:c.clientId,client_secret:c.clientSecret,...params})},f) as Record<string,unknown>|null;
  if(!data||typeof data.access_token!=='string'||!data.access_token||typeof data.refresh_token!=='string'||!data.refresh_token||typeof data.expires_in!=='number'||!Number.isSafeInteger(data.expires_in)||data.expires_in<=0||data.expires_in>31*86400||typeof data.token_type!=='string'||data.token_type.toLowerCase()!=='bearer')throw new QuoteUnavailable('Token Melhor Envio inválido.');
  const result={accessToken:data.access_token,refreshToken:data.refresh_token,expiresAt:now+data.expires_in*1000};
  // Mandatory account pinning, including after token refresh. Never return profile.
  const profile=await request(c,'/api/v2/me',{headers:headers(c,result.accessToken)},f) as {id?:unknown}|null;
  if(profile?.id!==c.expectedAccountId)throw new QuoteUnavailable('Conta Melhor Envio não corresponde à loja autorizada.');
  return result;
}
export async function melhorEnvioExchange(c:MelhorEnvioConfig,store:OAuthStateStore,input:{state:string|null;code:string|null},f:typeof fetch=fetch,now=new Date()):Promise<MelhorEnvioTokens>{
  if(!input.code||input.code.length>4096||!await validateOAuthState(store,input.state,now))throw new QuoteUnavailable('Autorização inválida ou expirada.');
  return token(c,{grant_type:'authorization_code',redirect_uri:c.callbackUrl,code:input.code},f,now.getTime());
}
export async function melhorEnvioRefresh(c:MelhorEnvioConfig,refreshToken:string,f:typeof fetch=fetch,now=Date.now()):Promise<MelhorEnvioTokens>{
  if(!refreshToken)throw new QuoteUnavailable('Renovação Melhor Envio indisponível.');
  return token(c,{grant_type:'refresh_token',refresh_token:refreshToken},f,now);
}
function zip(z:string):string{const cleaned=z.replace(/-/g,'');if(!/^\d{8}$/.test(cleaned))throw new QuoteUnavailable('CEP inválido.');return cleaned;}
function currency(value:unknown):number|null {
  // Official amounts are decimal BRL. Do not silently substitute a missing custom price.
  if(typeof value!=='number'&&typeof value!=='string')return null;
  const s=String(value);
  if(!/^\d{1,8}(\.\d{1,2})?$/.test(s))return null;
  const [whole,decimal='']=s.split('.');
  const cents=Number(whole)*100+Number(decimal.padEnd(2,'0'));
  return Number.isSafeInteger(cents)&&cents>0?cents:null;
}
export async function melhorEnvioQuote(c:MelhorEnvioConfig,input:{accessToken:string;originZip:string;destinationZip:string;parcels:readonly (Parcel & {insuredCents:number})[]},f:typeof fetch=fetch):Promise<MelhorEnvioOption[]> {
  check(c);
  if(!input.accessToken||!input.parcels.length||input.parcels.length>50)throw new QuoteUnavailable('Pacotes ou autorização indisponíveis.');
  const volumes=input.parcels.map(p=>{
    validateParcel(p);
    if(!Number.isSafeInteger(p.insuredCents)||p.insuredCents<=0)throw new QuoteUnavailable('Valor declarado não verificado.');
    return {width:p.widthCm,height:p.heightCm,length:p.lengthCm,weight:p.weightGrams/1000,insurance:p.insuredCents/100};
  });
  const payload={from:{postal_code:zip(input.originZip)},to:{postal_code:zip(input.destinationZip)},volumes,options:{receipt:false,own_hand:false},services:'1,2'};
  const data=await request(c,'/api/v2/me/shipment/calculate',{method:'POST',headers:headers(c,input.accessToken),body:JSON.stringify(payload)},f);
  if(!Array.isArray(data))throw new QuoteUnavailable('Cotação Melhor Envio inválida.');
  const results:MelhorEnvioOption[]=[];
  for(const r of data){
    // IDs documented as Correios PAC=1 and SEDEX=2. Refuse other services even if upstream returns them.
    if(!r || (r.id!==1&&r.id!==2)||r.error||results.some(o=>o.serviceId===r.id))continue;
    const cents=currency(r.custom_price);
    const days=r.custom_delivery_time;
    if(cents===null||typeof days!=='number'||!Number.isSafeInteger(days)||days<0)continue;
    results.push({serviceId:r.id,name:r.id===1?'PAC':'SEDEX',cents,businessDays:days});
  }
  if(!results.length)throw new QuoteUnavailable('Nenhum serviço PAC/SEDEX disponível para o CEP.');
  return results.sort((a,b)=>a.cents-b.cents||a.serviceId-b.serviceId);
}
/**
 * The store implementation MUST serialize operations across Edge instances (durable
 * lock/transaction) and persist rotated token pair before releasing the lock.
 * No in-memory lock is suitable in production. On refresh failure fail closed.
 */
export interface LockedMelhorEnvioStore {
  withLock<T>(action:(load:()=>Promise<MelhorEnvioTokens>,save:(tokens:MelhorEnvioTokens)=>Promise<void>)=>Promise<T>):Promise<T>;
}
export async function melhorEnvioQuoteWithRefresh(c:MelhorEnvioConfig,store:LockedMelhorEnvioStore,input:Omit<Parameters<typeof melhorEnvioQuote>[1],'accessToken'>,f:typeof fetch=fetch,now=Date.now()):Promise<MelhorEnvioOption[]>{
  return store.withLock(async(load,save)=>{
    let tokens=await load();
    if(tokens.expiresAt<=now+300000){tokens=await melhorEnvioRefresh(c,tokens.refreshToken,f,now);await save(tokens);}
    try{return await melhorEnvioQuote(c,{...input,accessToken:tokens.accessToken},f);}
    catch(error){
      if(!(error instanceof MelhorEnvioUnauthorized))throw error;
      tokens=await melhorEnvioRefresh(c,tokens.refreshToken,f,now);await save(tokens);
      return await melhorEnvioQuote(c,{...input,accessToken:tokens.accessToken},f);
    }
  });
}
