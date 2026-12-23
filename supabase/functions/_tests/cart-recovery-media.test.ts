import test from 'node:test';
import assert from 'node:assert/strict';
import {makePreview,allowedImage,loadPhoto,verifyReceipt} from '../admin-cart-recovery/media.ts';
import type {PublicProduct} from '../_shared/storefront-serializer.ts';
const service='https://demo.supabase.co',base=service+'/storage/v1/object/public/anarosa-product-images/';
const row={id:'a',phone:'5547999999999',customer_name:'CLIENTE TESTE',last_activity:'2026-12-23T00:00:00Z',items:[{slug:'produto-a',variantBlingId:'1',quantity:1},{slug:'produto-b',quantity:1}]};
const product={slug:'produto-a',name:'Produto A',available:true,images:[{url:base+'parent.png'}],variants:[{blingId:'1',available:true,color:'Vermelho',size:'M',images:[base+'var.png']}]} as unknown as PublicProduct;
test('preview contains selected variant image, product and cart links',async()=>{
 const p=await makePreview(row,'reminder',service,async slug=>slug==='produto-a'?product:null);assert(p);assert.equal(p.imageUrl,base+'var.png');assert.match(p.caption,/produto\.html\?slug=produto-a/);assert.match(p.caption,/checkout\.html/);assert(p.caption.length<=1000);assert.match(p.caption,/^Oi, Cliente! 🤎/);assert.match(p.caption,/Seu próximo look está a um clique/);assert.match(p.caption,/Voltar ao meu carrinho/);assert.doesNotMatch(p.caption,/PRÉVIA DE TESTE|Foto: Produto A|Você deixou uma escolha/);
 const t=await makePreview(row,'test',service,async slug=>slug==='produto-a'?product:null);assert(t);assert.match(t.caption,/^PRÉVIA DE TESTE/);assert.notEqual(t.previewHash,p.previewHash);
});
test('parent image is identified as model when no exact variant image exists',async()=>{
 const p=await makePreview(row,'reminder',service,async slug=>slug==='produto-a'?{...product,variants:[{...product.variants[0],images:[]}]}:null);assert(p);assert.match(p.caption,/Imagem do modelo/);
 assert.equal(await makePreview(row,'reminder',service,async()=>null),null);
});
test('image source and redirects restricted',async()=>{
 assert.equal(allowedImage('http://127.0.0.1/x',service),null);assert.equal(allowedImage(service+'/rest/v1/tokens',service),null);
 const fake=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0]);const photo=await loadPhoto(base+'var.png',service,async()=>new Response(fake));assert.equal(photo.mimetype,'image/png');assert(photo.media);
 await assert.rejects(()=>loadPhoto(base+'var.png',service,async()=>new Response(null,{status:302,headers:{location:'https://evil.example/x'}})));
});
test('receipt must identify exact individual recipient and image',()=>{
 const receipt={key:{fromMe:true,id:'message-a',remoteJid:row.phone+'@s.whatsapp.net'},messageType:'imageMessage'};
 assert.equal(verifyReceipt(receipt,row.phone),'message-a');assert.equal(verifyReceipt({...receipt,key:{...receipt.key,remoteJid:'5500000000000@s.whatsapp.net'}},row.phone),null);assert.equal(verifyReceipt({...receipt,messageType:'conversation'},row.phone),null);
});
test('commercial caption preserves the pictured product even with long catalog names and variants',async()=>{
 const slug='a'.repeat(140);
 const longProduct={...product,slug,name:'P'.repeat(130),variants:[{...product.variants[0],size:'M'.repeat(30),color:'C'.repeat(30),images:[]}]};
 const p=await makePreview({...row,customer_name:'*<123>*',items:[{slug,variantBlingId:'1',quantity:1}]},'test',service,async()=>longProduct);
 assert(p);assert(p.caption.length<=1000);assert.match(p.caption,/Oi! 🤎/);assert(p.caption.includes('produto.html?slug='+slug));assert.match(p.caption,/checkout\.html/);assert.match(p.caption,/Imagem do modelo/);assert.doesNotMatch(p.caption,/<123>/);
});
