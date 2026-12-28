import { caption, verifiedPrivateReceipt, dispatch, MEDIA_SHA, findExactVideoReceipt, verifiedMapping, mappedReceipt } from '../vip-campaign-media/dispatch.ts';
import type { Db } from '../_shared/supabase.ts';
const eq=(a:unknown,b:unknown)=>{if(a!==b)throw Error('Mismatch: '+String(a)+' vs '+String(b));};
const phone='5547999990000',member='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',campaign='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',actor='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const video=new Uint8Array([0,0,0,12,102,116,121,112,0,0,0,0]);
const receipt={key:{id:'msg-1',remoteJid:phone+'@s.whatsapp.net',fromMe:true},messageType:'videoMessage'};
Deno.test('caption uses prior key, has no token, and preserves offer',()=>{const s=caption('Cliente Teste');if(!s.includes('R$ 89,91')||!s.includes('VIP0101')||!s.includes('já enviamos')||!s.includes('Cliente,'))throw Error('caption');eq(s.length<1024,true);});
Deno.test('receipt verifies direct video destination, not group or other recipient',()=>{eq(verifiedPrivateReceipt(receipt,phone),true);eq(verifiedPrivateReceipt({...receipt,key:{...receipt.key,remoteJid:'123@g.us'}},phone),false);eq(verifiedPrivateReceipt({...receipt,messageType:'conversation'},phone),false);eq(verifiedPrivateReceipt({...receipt,key:{...receipt.key,remoteJid:'123@lid',remoteJidAlt:phone+'@s.whatsapp.net'}},phone),true);});
function fixture(mode:string){
 let provider=0,finish='',claim=0;
 const chain={eq:()=>chain,select:()=>chain,maybeSingle:()=>({data:{state:finish}})};
 const db={rpc:(name:string)=>{if(name==='vip_campaign_media_claim'){claim++;return {data:mode==='duplicate'?{state:'sent',duplicate:true}:{state:'sending',campaign_id:campaign,phone,name:'Cliente Teste'}};}return {data:mode!=='skip'};},from:()=>({update:(body:{state:string})=>{finish=body.state;return chain;}})};
 const req=async (url:string|URL|Request,options?:RequestInit)=>{if(String(url).includes('connectionState'))return Response.json({instance:{state:'open'}});provider++;const body=JSON.parse(String(options?.body));eq(body.number,phone);eq(body.mediatype,'video');if(mode==='uncertain')return Response.json({key:{id:'x'}});return Response.json(receipt);};
 return {db:db as unknown as Db,req:req as typeof fetch,values:()=>({provider,finish,claim})};
}
Deno.test('dispatch sends once only after verified claim; duplicates never call provider',async()=>{for(const kind of ['ok','duplicate','skip','uncertain']){const f=fixture(kind);const r=await dispatch(f.db,member,actor,video,'fake-test-key',f.req,async()=>MEDIA_SHA);eq(r.state,kind==='ok'||kind==='duplicate'?'sent':kind==='skip'?'skipped':'uncertain');eq(f.values().provider,kind==='ok'||kind==='uncertain'?1:0);}});
Deno.test('wrong media hash is rejected before claim or provider',async()=>{const f=fixture('ok');eq((await dispatch(f.db,member,actor,video,'fake-test-key',f.req)).state,'invalid_media');eq(f.values().claim,0);eq(f.values().provider,0);});

Deno.test('uncertain reconciliation requires exactly one outgoing private video within claim window and exact caption',()=>{
 const msg=caption('Cliente Teste'),time=Date.parse('2026-12-28T20:05:00Z')/1000;
 const row={...receipt,messageTimestamp:time,message:{videoMessage:{caption:msg}}};
 const parse=(records:unknown[])=>findExactVideoReceipt({messages:{records}},phone,msg,'2026-12-28T20:04:59Z');
 eq(parse([row])?.id,'msg-1');eq(parse([row,row]),null);eq(parse([{...row,messageTimestamp:time-1000}]),null);eq(parse([{...row,key:{...row.key,remoteJid:'123@g.us'}}]),null);eq(parse([{...row,message:{videoMessage:{caption:'other'}}}]),null);
 eq(parse([{...row,key:{...row.key,remoteJid:'123@lid',remoteJidAlt:phone+'@s.whatsapp.net'}}])?.id,'msg-1');
});
Deno.test('provider mapping is accepted only when tied to exact supplied phone and direct JID',()=>{const alias='123456789@lid';eq(verifiedMapping({wuid:phone+'@s.whatsapp.net',lid:alias},phone)[0],alias);eq(verifiedMapping({wuid:'5547999990001@s.whatsapp.net',lid:alias},phone).length,0);eq(verifiedMapping([{exists:true,number:phone,jid:'554799990000@s.whatsapp.net'}],phone).length,1);eq(mappedReceipt({...receipt,key:{...receipt.key,remoteJid:alias}},[alias]),true);eq(mappedReceipt({...receipt,key:{...receipt.key,remoteJid:alias}},[phone+'@s.whatsapp.net']),false);});
