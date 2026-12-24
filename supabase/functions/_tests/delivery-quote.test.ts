import assert from 'node:assert/strict';
import {computeShippingQuote,googleDrivingDistance,correiosPriceCents,QuoteUnavailable,validateParcel} from '../_shared/delivery-quote.ts';
const addr={street:'Rua Teste',number:'1',district:'Centro',city:'Luiz Alves',state:'SC',zip:'89131-560'};
const parcel={weightGrams:300,lengthCm:22,widthCm:18,heightCm:5};
Deno.test('pickup + one-way real route policy at exact boundaries and beyond',async()=>{
 let postageCalls=0;const postage=async()=>{postageCalls++;return {cents:2490,serviceCode:'03298'};};
 const pickup=await computeShippingQuote({method:'pickup'},{distance:async()=>{throw Error('unexpected route');},postage});assert.equal(pickup.payableFreightCents,0);
 for(const [meters,cents] of [[0,600],[3000,600],[5000,900],[8000,1350],[10000,1650],[3004,601]]){
   const quote=await computeShippingQuote({method:'delivery',destination:addr},{distance:async()=>meters,postage});assert.equal(quote.originalFreightCents,cents);assert.equal(quote.payableFreightCents,cents);assert.equal(quote.freightDiscountCents,0);assert.equal(quote.carrier,'local');
 }
 assert.equal(postageCalls,0);
 const far=await computeShippingQuote({method:'delivery',destination:addr,parcel},{distance:async()=>10001,postage});assert.equal(far.carrier,'correios');assert.equal(far.payableFreightCents,2490);assert.equal(postageCalls,1);
 await assert.rejects(computeShippingQuote({method:'delivery',destination:addr},{distance:async()=>12000,postage}),QuoteUnavailable);assert.equal(postageCalls,1);
 await assert.rejects(computeShippingQuote({method:'delivery',destination:addr},{distance:async()=>{throw new QuoteUnavailable('route fail');},postage}),QuoteUnavailable);
 assert.throws(()=>validateParcel({...parcel,weightGrams:0}));
});
Deno.test('Google official request sends only destination address, rejects partial/ambiguous routes and provider errors',async()=>{
 let requestBody:Record<string,unknown>|undefined;
 const mock=(_url:string|URL|Request,init?:RequestInit)=>{requestBody=JSON.parse(String(init?.body));return Promise.resolve(Response.json({routes:[{distanceMeters:5011}],geocodingResults:{destination:{placeId:'destination-fixture',type:['street_address'],geocoderStatus:{code:0}}}}));};
 assert.equal(await googleDrivingDistance({apiKey:'fixture',originPlaceId:'origin-fixture',destination:addr},mock as typeof fetch),5011);
 assert.deepEqual(requestBody?.origin,{placeId:'origin-fixture'});assert.equal(requestBody?.travelMode,'DRIVE');
 assert.equal(JSON.stringify(requestBody).includes('cpf'),false);
 for(const result of [{routes:[{distanceMeters:0}],geocodingResults:{destination:{placeId:'a',type:['locality']}}},{routes:[],geocodingResults:{destination:{placeId:'a',type:['street_address']}}},{routes:[{distanceMeters:1}],geocodingResults:{destination:{placeId:'a',type:['street_address'],partialMatch:true}}}]){
   await assert.rejects(googleDrivingDistance({apiKey:'fixture',originPlaceId:'origin',destination:addr},(()=>Promise.resolve(Response.json(result))) as typeof fetch),QuoteUnavailable);
 }
});
Deno.test('Correios includes only verified parcel, exact CEPs, service and price; no guessed zero fallback',async()=>{
 const options={token:'fixture',serviceCode:'03298',originZip:'89131560',destinationZip:'01001001',parcel,environment:'homologation' as const};
 const mock=(u:string|URL|Request)=>{const url=new URL(String(u));assert.equal(url.host,'apihom.correios.com.br');assert.equal(url.searchParams.get('psObjeto'),'300');assert.equal(url.searchParams.get('altura'),'5');assert.equal(url.searchParams.get('cepDestino'),'01001001');return Promise.resolve(Response.json({coProduto:'03298',pcFinal:'24,90'}));};
 assert.equal(await correiosPriceCents(options,mock as typeof fetch),2490);
 for(const result of [{coProduto:'03298',pcFinal:'0,00'},{coProduto:'03298',txErro:'unavailable'},{coProduto:'03220',pcFinal:'24,90'}])await assert.rejects(correiosPriceCents(options,(()=>Promise.resolve(Response.json(result))) as typeof fetch),QuoteUnavailable);
 await assert.rejects(correiosPriceCents({...options,token:''},mock as typeof fetch),QuoteUnavailable);
});
Deno.test('Melhor Envio postal service IDs are isolated from direct Correios codes',async()=>{
 const shipping={method:'delivery' as const,destination:addr,parcel};
 const quote=await computeShippingQuote(shipping,{distance:async()=>10001,postage:async()=>({cents:2490,serviceCode:'1',provider:'melhor-envio'})});
 assert.equal(quote.postageProvider,'melhor-envio');assert.equal(quote.serviceCode,'1');assert.equal(quote.payableFreightCents,2490);
 await assert.rejects(computeShippingQuote(shipping,{distance:async()=>10001,postage:async()=>({cents:2490,serviceCode:'3',provider:'melhor-envio'})}),QuoteUnavailable);
 await assert.rejects(computeShippingQuote(shipping,{distance:async()=>10001,postage:async()=>({cents:2490,serviceCode:'1'})}),QuoteUnavailable);
});
