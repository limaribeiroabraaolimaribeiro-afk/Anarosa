import assertNode from "node:assert/strict";
import test from "node:test";
const assert: typeof assertNode.ok = assertNode.ok;
const assertEquals: typeof assertNode.deepEqual = assertNode.deepEqual;
import { sendCouponKey, couponMessage } from "../_shared/vip-coupon-dispatch.ts";
const ids={campaign:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',member:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',actor:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'};
const job={state:'sending',token:'a'.repeat(64),phone:'5547999999999',name:'Teste',code:'VIPTEST',title:'Bermuda teste',starts:'2027-01-01',ends:'2027-01-01',kind:'percent',value:10,minimum:9990,maximum:8991,uses:9,expires:'2027-01-04',revision:'2026-12-28T17:00:00Z'};
function fixture({duplicate=false,ready=true,uncertain=false,persist=true}={}){
 const calls:string[]=[];let state='',sentBody:any=null;
 const chain={eq:()=>chain,select:()=>chain,maybeSingle:async()=>({data:persist?{state}:null,error:null})};
 const db={rpc:async(name:string)=>{calls.push(name);return {data:name.endsWith('claim')?{...job,duplicate}:ready,error:null};},from:()=>({update:(v:any)=>{state=v.state;assert(!JSON.stringify(v).includes(job.token));return chain;}})};
 const request=async(url:any,opts:any)=>{calls.push(String(url));if(String(url).includes('connectionState'))return Response.json({state:'open'});sentBody=JSON.parse(opts.body);if(uncertain)throw Error('timeout');return Response.json({key:{id:'TEST-ID'}});};
 return {db:db as any,request:request as typeof fetch,calls,body:()=>sentBody,state:()=>state};
}
test('sends to the registered number, never exposes key in result or ledger',async()=>{const f=fixture();const r=await sendCouponKey(f.db,ids,'fake',f.request);assertEquals(r,{state:'sent'});assertEquals(f.body().number,job.phone);assert(f.body().text.includes(job.token));assert(f.body().text.includes('01/01/2027'));assert(!JSON.stringify(r).includes(job.token));});
test('duplicate and revoked eligibility stop before provider send',async()=>{for(const cfg of [{duplicate:true},{ready:false}]){const f=fixture(cfg);await sendCouponKey(f.db,ids,'fake',f.request);assertEquals(f.body(),null);}});
test('network uncertainty and failed write never resend',async()=>{for(const cfg of [{uncertain:true},{persist:false}]){const f=fixture(cfg);const r=await sendCouponKey(f.db,ids,'fake',f.request);assert(['uncertain','persist_unconfirmed'].includes(r.state));assertEquals(f.calls.filter(x=>x.includes('sendText')).length,1);}});

test('exact Grafite promotion names product, price and final time; changed rules never use fixed price',()=>{
 const exact={...job,code:'VIP0101',product_ids:['16754273746'],variant_ids:[]};
 const message=couponMessage(exact);
 assert(message.includes('Bermuda OGOCHI Resort Cinza Grafite — de R$ 99,90 por R$ 89,91'));
 assert(message.includes('01/01/2027, das 00h às 23h59'));
 assert(message.includes('/p/bermuda-ogochi-resort-casual-masculina-cinza-grafite.html'));
 assert(message.includes('Limite de 9 pedidos'));
 for(const change of [{value:15},{kind:'fixed'},{code:'OTHER'},{maximum:500},{minimum:9000},{uses:10},{starts:'2027-01-02'},{ends:'2027-01-02'},{product_ids:['other']},{variant_ids:['123']}]) {
  const text=couponMessage({...exact,...change});
  assert(!text.includes('de R$ 99,90 por R$ 89,91'));
  assert(!text.includes('/p/bermuda-ogochi-resort-casual-masculina-cinza-grafite.html'));
 }
});
