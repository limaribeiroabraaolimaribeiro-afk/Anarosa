/** Foundation for automatic ANAROSA delivery. No provider called until the
 * authenticated backend wires the real credentials and verified package data.
 * All provider inputs must be built server-side; NEVER trust browser quotes.
 */
export type Address = { street:string;number:string;district:string;city:string;state:string;zip:string };
export type Parcel = { weightGrams:number;lengthCm:number;widthCm:number;heightCm:number };
export type ShippingQuote = {
  carrier:'pickup'|'local'|'correios'; distanceMeters:number|null;
  originalFreightCents:number; freightDiscountCents:0; payableFreightCents:number;
  serviceCode?:string; postageProvider?:'correios-direct'|'melhor-envio';
};
export class QuoteUnavailable extends Error {}
function digitsZip(zip:string):string {const value=zip.replace(/-/g,'');if(!/^\d{8}$/.test(value))throw new QuoteUnavailable('CEP inválido.');return value;}
function positiveInteger(v:unknown):v is number {return typeof v==='number'&&Number.isSafeInteger(v)&&v>0;}
export function localDeliveryCents(distanceMeters:number):number|null {
  if(!Number.isSafeInteger(distanceMeters)||distanceMeters<0)throw new QuoteUnavailable('Distância da rota inválida.');
  if(distanceMeters>10000)return null;
  return 600+Math.round(Math.max(0,distanceMeters-3000)*0.15);
}
export function validateParcel(p:Parcel):Parcel {
  if(!p||!positiveInteger(p.weightGrams)||!positiveInteger(p.lengthCm)||!positiveInteger(p.widthCm)||!positiveInteger(p.heightCm))throw new QuoteUnavailable('Peso e dimensões embalados não verificados para todos os produtos.');
  return p;
}
export function formatDeliveryAddress(a:Address):string {
  const fields=[a.street,a.number,a.district,a.city,a.state,a.zip];
  if(fields.some(v=>typeof v!=='string'||!v.trim()||v.length>150)||!(/^[A-Za-z]{2}$/).test(a.state.trim()))throw new QuoteUnavailable('Endereço de entrega incompleto.');
  // No customer name, phone, CPF, email, order ID, payment, complement or cart.
  return `${a.street.trim()}, ${a.number.trim()}, ${a.district.trim()}, ${a.city.trim()} - ${a.state.trim().toUpperCase()}, ${digitsZip(a.zip)}, Brasil`;
}
const exactAddressTypes=new Set(['street_address','premise','subpremise']);
/** Official Google Routes v2, one-way DRIVE (no geodesic shortcut). */
export async function googleDrivingDistance(input:{apiKey:string;originPlaceId:string;destination:Address},fetchImpl:typeof fetch=fetch):Promise<number>{
  if(!input.apiKey||!input.originPlaceId)throw new QuoteUnavailable('Roteamento não configurado.');
  const dest=formatDeliveryAddress(input.destination);
  let response:Response;
  try{response=await fetchImpl('https://routes.googleapis.com/directions/v2:computeRoutes',{
    method:'POST',headers:{'Content-Type':'application/json','X-Goog-Api-Key':input.apiKey,'X-Goog-FieldMask':'routes.distanceMeters,geocodingResults.destination.geocoderStatus,geocodingResults.destination.type,geocodingResults.destination.partialMatch,geocodingResults.destination.placeId'},
    body:JSON.stringify({origin:{placeId:input.originPlaceId},destination:{address:dest},travelMode:'DRIVE',routingPreference:'TRAFFIC_UNAWARE',computeAlternativeRoutes:false,regionCode:'BR',languageCode:'pt-BR'}),signal:AbortSignal.timeout(10000),redirect:'error'
  });}catch{throw new QuoteUnavailable('Roteamento indisponível.');}
  if(!response.ok)throw new QuoteUnavailable('Roteamento indisponível.');
  const result=await response.json().catch(()=>null);
  const geo=result?.geocodingResults?.destination;
  if(!geo?.placeId||geo.partialMatch===true||(geo.geocoderStatus?.code??0)!==0||!Array.isArray(geo.type)||!geo.type.some((t:unknown)=>typeof t==='string'&&exactAddressTypes.has(t)))throw new QuoteUnavailable('Não foi possível confirmar o endereço exato.');
  const m=result?.routes?.[0]?.distanceMeters;
  if(typeof m!=='number'||!Number.isSafeInteger(m)||m<0)throw new QuoteUnavailable('Rota não encontrada.');
  return m;
}
/** Official Correios Preço (v1 national GET), requires restricted CWS access.
 * No data beyond CEPs and verified actual packaged dimensions leaves backend.
 */
export async function correiosPriceCents(input:{token:string;serviceCode:string;originZip:string;destinationZip:string;parcel:Parcel;environment:'homologation'|'production'},fetchImpl:typeof fetch=fetch):Promise<number>{
  if(!input.token||!/^\d{5}$/.test(input.serviceCode))throw new QuoteUnavailable('Correios não configurado.');
  const p=validateParcel(input.parcel);
  const host=input.environment==='homologation'?'apihom.correios.com.br':'api.correios.com.br';
  const url=new URL(`https://${host}/preco/v1/nacional/${input.serviceCode}`);
  for(const [k,v] of Object.entries({cepOrigem:digitsZip(input.originZip),cepDestino:digitsZip(input.destinationZip),psObjeto:String(p.weightGrams),tpObjeto:'2',comprimento:String(p.lengthCm),largura:String(p.widthCm),altura:String(p.heightCm)})) url.searchParams.set(k,v);
  let response:Response;
  try{response=await fetchImpl(url,{headers:{Accept:'application/json',Authorization:`Bearer ${input.token}`},signal:AbortSignal.timeout(10000),redirect:'error'});}catch{throw new QuoteUnavailable('Correios indisponível.');}
  if(!response.ok)throw new QuoteUnavailable('Correios indisponível.');
  const data=await response.json().catch(()=>null);
  if(data?.coProduto!==input.serviceCode||data?.txErro||typeof data?.pcFinal!=='string'||!/^\d{1,8},\d{2}$/.test(data.pcFinal))throw new QuoteUnavailable('Cotação Correios inválida.');
  const cents=Number(data.pcFinal.replace(',',''));
  if(!positiveInteger(cents))throw new QuoteUnavailable('Preço Correios inválido.');
  return cents;
}
/** Full routing decision. Dependencies must be configured and authenticated.
 * Pending quotes throw and cannot be converted into zero-price online payments.
 * Shipping discount is a separate future benefit; no discount enabled here.
 */
export async function computeShippingQuote(input:{method:'pickup'|'delivery';destination?:Address;parcel?:Parcel},providers:{distance:(address:Address)=>Promise<number>;postage:(zip:string,parcel:Parcel)=>Promise<{cents:number;serviceCode:string;provider?:'correios-direct'|'melhor-envio'}>}):Promise<ShippingQuote>{
  if(input.method==='pickup')return {carrier:'pickup',distanceMeters:null,originalFreightCents:0,freightDiscountCents:0,payableFreightCents:0};
  if(input.method!=='delivery'||!input.destination)throw new QuoteUnavailable('Informe endereço.');
  formatDeliveryAddress(input.destination);
  const distanceMeters=await providers.distance(input.destination);
  const local=localDeliveryCents(distanceMeters);
  if(local!==null)return {carrier:'local',distanceMeters,originalFreightCents:local,freightDiscountCents:0,payableFreightCents:local};
  const p=validateParcel(input.parcel as Parcel);
  const postage=await providers.postage(digitsZip(input.destination.zip),p);
  const postageProvider=postage.provider??'correios-direct';
  const validService=postageProvider==='melhor-envio'?/^[12]$/.test(postage.serviceCode):postageProvider==='correios-direct'&&/^\d{5}$/.test(postage.serviceCode);
  if(!positiveInteger(postage.cents)||!validService)throw new QuoteUnavailable('Cotação inválida.');
  return {carrier:'correios',distanceMeters,serviceCode:postage.serviceCode,postageProvider,originalFreightCents:postage.cents,freightDiscountCents:0,payableFreightCents:postage.cents};
}
