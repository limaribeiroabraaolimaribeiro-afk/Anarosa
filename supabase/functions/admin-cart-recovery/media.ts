import type { PublicProduct } from '../_shared/storefront-serializer.ts';

const origin='https://www.lojaanarosa.com.br', MAX_BYTES=5*1024*1024;
type Item={slug:string;variantBlingId?:string|null;quantity:number};
type Row={id:string;phone:string;customer_name:string;last_activity:string;items:Item[]};
export type ReminderPreview={imageUrl:string;caption:string;previewHash:string;photoName:string};
export function allowedImage(source:unknown,serviceUrl:string):URL|null{
 if(typeof source!=='string')return null;
 try{
  const u=new URL(source), service=new URL(serviceUrl);
  if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
  if(u.origin===service.origin && (u.pathname.startsWith('/storage/v1/object/public/anarosa-product-images/') ||
    (u.pathname==='/functions/v1/storefront-image'&&/^[1-9]\d{0,17}$/.test(u.searchParams.get('blingId')||'')&&/^(?:[0-9]|1[01])$/.test(u.searchParams.get('slot')||''))))return u;
  if(u.hostname==='orgbling.s3.amazonaws.com')return u;
  if(u.origin===origin&&u.pathname.startsWith('/assets/'))return u;
 }catch{/* invalid */}
 return null;
}
const clean=(s:unknown,n:number)=>String(s??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n);
const validSlug=(s:unknown):s is string=>typeof s==='string'&&/^[a-z0-9-]{1,140}$/.test(s);
async function hash(s:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,'0')).join('')}
export async function makePreview(row:Row,kind:'test'|'reminder',serviceUrl:string,lookup:(slug:string)=>Promise<PublicProduct|null>):Promise<ReminderPreview|null>{
 const items=Array.isArray(row.items)?row.items.filter(i=>i&&validSlug(i.slug)&&Number.isInteger(i.quantity)&&i.quantity>0).slice(0,50):[];
 if(!items.length||!/^55[1-9][0-9]\d{8,9}$/.test(row.phone))return null;
 const lines:string[]=[],seen=new Set<string>();let imageUrl='',photoName='',photoIsModel=false,photoLine='';
 // Up to three current products in the caption. One image, one WhatsApp message.
 for(const item of items){
  if(seen.has(item.slug))continue;seen.add(item.slug);
  const p=await lookup(item.slug);if(!p||p.slug!==item.slug||!p.available)continue;
  const v=item.variantBlingId?p.variants.find(x=>x.blingId===item.variantBlingId):null;
  if(item.variantBlingId&&(!v||!v.available))continue;
  const productName=clean(p.name,130);
  const name=productName+(v?[v.size,v.color].filter(Boolean).length?' · '+[v.size,v.color].filter(Boolean).map(x=>clean(x,30)).join(' / '):'':'');
  const href=origin+'/produto.html?slug='+encodeURIComponent(p.slug);
  lines.push('• '+name+'\n'+href);
  if(!imageUrl){
   const exact=v?.images?.map(u=>allowedImage(u,serviceUrl)).find(Boolean);
   const parent=p.images?.map(i=>allowedImage(i.url,serviceUrl)).find(Boolean);
   const chosen=exact||parent;
   if(chosen){imageUrl=chosen.href;photoName=productName;photoIsModel=!!v&&!exact;photoLine='• '+name+'\n'+href;}
  }
  if(lines.length>=3&&imageUrl)break;
 }
 if(!imageUrl||!lines.length)return null;
 const first=clean(row.customer_name,60).split(/\s+/)[0].replace(/[^\p{L}\p{M}'’-]/gu,'');
 const displayName=first===first.toLocaleUpperCase('pt-BR')||first===first.toLocaleLowerCase('pt-BR')?first.slice(0,1).toLocaleUpperCase('pt-BR')+first.slice(1).toLocaleLowerCase('pt-BR'):first;
 const greeting=(kind==='test'?'PRÉVIA DE TESTE — ANAROSA\n\n':'')+
  'Oi'+(displayName?', '+displayName:'')+'! 🤎\n\n*Seu próximo look está a um clique!*\n'+
  'Você fez uma ótima escolha na Ana Rosa. Que tal finalizar sua compra?';
 const photo=photoIsModel?'\nImagem do modelo; confira a variação escolhida no site.':'';
 const closing='\n\n🛍️ *Voltar ao meu carrinho*\n'+origin+'/checkout.html'+
  '\nAbra no mesmo navegador em que montou seu carrinho.\n\nTem alguma dúvida? Fale com a gente!'+
  '\nDisponibilidade e preços no site.';
 let caption=greeting;
 for(const line of [photoLine,...lines.filter(l=>l!==photoLine)].slice(0,3)){
  if((caption+'\n\n'+line+photo+closing).length>1000)break;
  caption+='\n\n'+line;
  if(line===photoLine)caption+=photo;
 }
 caption+=closing;
 const previewHash=await hash(JSON.stringify([row.id,row.phone,row.last_activity,kind,imageUrl,caption]));
 return {imageUrl,caption,previewHash,photoName};
}
export async function loadPhoto(source:string,serviceUrl:string,request:typeof fetch=fetch):Promise<{media:string;mimetype:string;fileName:string}>{
 let url=allowedImage(source,serviceUrl);if(!url)throw Error('invalid_image');
 let r=await request(url.href,{redirect:'manual',signal:AbortSignal.timeout(12000),headers:{Accept:'image/jpeg,image/png,image/webp'}});
 if(r.status>=300&&r.status<400){
   // Only our storefront-image endpoint may redirect to our public product bucket.
   const loc=r.headers.get('location'),next=loc?allowedImage(new URL(loc,url).href,serviceUrl):null;
   if(url.pathname!=='/functions/v1/storefront-image'||!next||next.origin!==new URL(serviceUrl).origin||!next.pathname.startsWith('/storage/v1/object/public/anarosa-product-images/'))throw Error('invalid_redirect');
   url=next;r=await request(url.href,{redirect:'error',signal:AbortSignal.timeout(12000)});
 }
 if(!r.ok||Number(r.headers.get('content-length')||0)>MAX_BYTES||!r.body)throw Error('image_unavailable');
 const reader=r.body.getReader();let total=0;const chunks:Uint8Array[]=[];
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES){await reader.cancel();throw Error('image_too_large')}chunks.push(value);}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(total);let off=0;for(const chunk of chunks){bytes.set(chunk,off);off+=chunk.length}
 const mime=bytes.length>=12&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':bytes.length>=12&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71?'image/png':bytes.length>=12&&new TextDecoder().decode(bytes.slice(0,4))==='RIFF'&&new TextDecoder().decode(bytes.slice(8,12))==='WEBP'?'image/webp':null;
 if(!mime)throw Error('invalid_image_type');
 let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {media:btoa(binary),mimetype:mime,fileName:'anarosa-produto.'+(mime==='image/jpeg'?'jpg':mime.split('/')[1])};
}
export function verifyReceipt(body:unknown,phone:string):string|null{
 const b=body as {key?:{id?:unknown;fromMe?:unknown;remoteJid?:unknown};message?:{imageMessage?:unknown};messageType?:unknown}|null;
 const k=b?.key;
 if(k?.fromMe!==true||k.remoteJid!==phone+'@s.whatsapp.net'||typeof k.id!=='string'||k.id.length<1||k.id.length>200||(!b?.message?.imageMessage&&b?.messageType!=='imageMessage'))return null;
 return k.id;
}
