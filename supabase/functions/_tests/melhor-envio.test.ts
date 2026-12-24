import assert from 'node:assert/strict';
import {MemoryOAuthStateStore} from '../_shared/oauth-state.ts';
import {QuoteUnavailable} from '../_shared/delivery-quote.ts';
import {melhorEnvioAuthorize,melhorEnvioExchange,melhorEnvioQuote,melhorEnvioQuoteWithRefresh,type MelhorEnvioConfig,type MelhorEnvioTokens} from '../_shared/melhor-envio.ts';
const c:MelhorEnvioConfig={environment:'sandbox',clientId:'test-client',clientSecret:'secret-fixture',callbackUrl:'https://example.test/callback',userAgent:'Gestao ANAROSA (support@example.test)',expectedAccountId:123};
const parcel={weightGrams:300,lengthCm:22,widthCm:18,heightCm:5,insuredCents:14990};
const input={originZip:'89131-560',destinationZip:'01001001',parcels:[parcel]};
const results=[{id:1,custom_price:'24.90',custom_delivery_time:6},{id:2,custom_price:'31.50',custom_delivery_time:2},{id:4,custom_price:'2.00',custom_delivery_time:0}];
const tk={access_token:'new-access',refresh_token:'new-refresh',expires_in:2592000,token_type:'Bearer'};
Deno.test('OAuth state is one-use; account must match; minimal scopes',async()=>{
 const stateStore=new MemoryOAuthStateStore();
 const now=new Date();
 const u=new URL(await melhorEnvioAuthorize(c,stateStore,now));
 assert.equal(u.hostname,'sandbox.melhorenvio.com.br');
 assert.equal(u.searchParams.get('scope'),'shipping-calculate users-read');
 assert.equal(u.searchParams.has('client_secret'),false);
 assert.equal(u.searchParams.get('redirect_uri'),c.callbackUrl);
 const state=u.searchParams.get('state');
 const mock=(url:string|URL|Request,init?:RequestInit)=>{
   if(String(url).endsWith('/oauth/token')){
     const body=JSON.parse(String(init?.body));assert.equal(body.grant_type,'authorization_code');assert.equal(body.client_secret,c.clientSecret);assert.equal(body.code,'fixture');assert.equal(body.redirect_uri,c.callbackUrl);
     return Promise.resolve(Response.json(tk));
   }
   assert.equal(String(url),'https://sandbox.melhorenvio.com.br/api/v2/me');
   return Promise.resolve(Response.json({id:123,private:'not returned'}));
 };
 const tokens=await melhorEnvioExchange(c,stateStore,{state,code:'fixture'},mock as typeof fetch,now);
 assert.equal(tokens.refreshToken,'new-refresh');assert.equal(Object.keys(tokens).length,3);
 await assert.rejects(melhorEnvioExchange(c,stateStore,{state,code:'fixture'},mock as typeof fetch,now),QuoteUnavailable);
 const wrongState=new URL(await melhorEnvioAuthorize(c,stateStore,now)).searchParams.get('state');
 await assert.rejects(melhorEnvioExchange(c,stateStore,{state:wrongState,code:'fixture'},((url:string)=>Promise.resolve(Response.json(url.endsWith('/oauth/token')?tk:{id:124}))) as typeof fetch,now),QuoteUnavailable);
});
Deno.test('only PAC/SEDEX, exact package, cents, service errors and zero price refused',async()=>{
 const mock=(url:string|URL|Request,init?:RequestInit)=>{
   assert.equal(String(url),'https://sandbox.melhorenvio.com.br/api/v2/me/shipment/calculate');
   assert.deepEqual(JSON.parse(String(init?.body)),{from:{postal_code:'89131560'},to:{postal_code:'01001001'},volumes:[{width:18,height:5,length:22,weight:.3,insurance:149.90}],options:{receipt:false,own_hand:false},services:'1,2'});
   assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer test-token');
   return Promise.resolve(Response.json(results));
 };
 const res=await melhorEnvioQuote(c,{...input,accessToken:'test-token'},mock as typeof fetch);
 assert.deepEqual(res,[{serviceId:1,name:'PAC',cents:2490,businessDays:6},{serviceId:2,name:'SEDEX',cents:3150,businessDays:2}]);
 for(const data of [[{id:1,custom_price:'0.00',custom_delivery_time:4}],[{id:1,error:'invalid',custom_price:'10.00',custom_delivery_time:4}],[{id:2,price:'10.00',custom_delivery_time:4}],[{id:4,custom_price:'10.00',custom_delivery_time:4}],{}]){
   await assert.rejects(melhorEnvioQuote(c,{...input,accessToken:'test-token'},(()=>Promise.resolve(Response.json(data))) as typeof fetch),QuoteUnavailable);
 }
 await assert.rejects(melhorEnvioQuote(c,{...input,accessToken:'test-token',parcels:[{...parcel,weightGrams:0}]},mock as typeof fetch),QuoteUnavailable);
 await assert.rejects(melhorEnvioQuote(c,{...input,accessToken:'test-token',destinationZip:'1234'},mock as typeof fetch),QuoteUnavailable);
});
Deno.test('refresh before expiry or after a single 401; persist rotation before retry',async()=>{
 for(const expiresAt of [Date.now()-1,Date.now()+3600000]){
   let t:MelhorEnvioTokens={accessToken:'old-access',refreshToken:'old-refresh',expiresAt};
   let locks=0,refreshes=0,quoteCalls=0;
   const store={async withLock<T>(action:(l:()=>Promise<MelhorEnvioTokens>,s:(v:MelhorEnvioTokens)=>Promise<void>)=>Promise<T>){locks++;return await action(async()=>t,async(v)=>{t=v;});}};
   const f=(url:string|URL|Request,init?:RequestInit)=>{
     if(String(url).endsWith('/oauth/token')){refreshes++;assert.equal(JSON.parse(String(init?.body)).refresh_token,'old-refresh');return Promise.resolve(Response.json(tk));}
     if(String(url).endsWith('/api/v2/me'))return Promise.resolve(Response.json({id:123}));
     quoteCalls++;
     const auth=new Headers(init?.headers).get('Authorization');
     if(auth==='Bearer old-access')return Promise.resolve(new Response('',{status:401}));
     assert.equal(t.refreshToken,'new-refresh');
     return Promise.resolve(Response.json(results));
   };
   assert.equal((await melhorEnvioQuoteWithRefresh(c,store,input,f as typeof fetch))[0].cents,2490);
   assert.equal(locks,1);assert.equal(refreshes,1);assert.equal(t.accessToken,'new-access');assert.ok(quoteCalls===1||quoteCalls===2);
 }
});
