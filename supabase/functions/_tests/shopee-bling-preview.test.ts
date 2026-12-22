import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {prepareShopeeBlingAd} from '../_shared/shopee-bling-preview.ts';
const channel={marketplace:'shopee',blingChannelId:'206371174',name:'Shopee 02'};
const product={id:99,situacao:'A',formato:'S',nome:'Produto teste',codigo:'test-sku',descricaoCurta:'Descrição',preco:39.9,estoque:{saldoVirtualTotal:2},categoria:{id:33},midia:{imagens:{externas:[{link:'https://example.com/test.jpg'}]}}};
const mock=async(path:string,q:Record<string,string|number>)=>{
 if(path==='produtos/99')return {data:product};
 if(path==='categorias/lojas')return {data:[{id:55,loja:{id:206371174},categoriaProduto:{id:33},codigo:'101062'}]};
 if(path==='anuncios'||path==='produtos/lojas'){assert.equal(q.idLoja,206371174);return {data:[]};}
 throw Error('Unexpected operation: '+path);
};
test('previews only the authorized channel using the documented contract',async()=>{
 const p=await prepareShopeeBlingAd(mock,channel,'99');
 assert.equal(p.previewReady,true);assert.equal(p.publicationAvailable,false);assert.equal(p.externalWritePerformed,false);
 assert.deepEqual(p.payload?.integracao,{tipo:'Shopee'});assert.deepEqual(p.payload?.categoria,{id:'101062'});
});
test('refuses wrong channel and unsafe id',async()=>{
 await assert.rejects(()=>prepareShopeeBlingAd(mock,{...channel,blingChannelId:'206308067'},'99'));
 await assert.rejects(()=>prepareShopeeBlingAd(mock,channel,'99/other'));
});
test('existing draft prevents duplicate',async()=>{
 const p=await prepareShopeeBlingAd(async(path,q)=>path==='anuncios'&&q.situacao===2?{data:[{id:123,loja:{id:206371174},integracao:{tipo:'Shopee'}}]}:mock(path,q),channel,'99');
 assert.equal(p.previewReady,false);assert.ok(p.blockers.includes('EXISTING_AD_STATUS_2'));
});
test('unknown categories and unconfirmed ads fail closed',async()=>{
 const p=await prepareShopeeBlingAd(async(path,q)=>{if(path==='categorias/lojas')return {data:[]};if(path==='anuncios')throw {status:400};return mock(path,q);},channel,'99');
 assert.equal(p.payload,null);assert.ok(p.blockers.includes('CATEGORY_LINK_MISSING_OR_AMBIGUOUS'));assert.ok(p.blockers.includes('AD_READ_UNCONFIRMED_STATUS_1'));
});
test('variations must not be published as a simple product',async()=>{
 const p=await prepareShopeeBlingAd(async(path,q)=>path==='produtos/99'?{data:{...product,formato:'V'}}:mock(path,q),channel,'99');
 assert.equal(p.previewReady,false);assert.ok(p.blockers.includes('ONLY_SIMPLE_PRODUCT_SUPPORTED_IN_PREVIEW'));
});

test('child with Bling formato S and parent link is not an independent product',async()=>{
 const p=await prepareShopeeBlingAd(async(path,q)=>path==='produtos/99'?{data:{...product,variacao:{produtoPai:{id:10}}}}:mock(path,q),channel,'99');
 assert.equal(p.payload,null);assert.ok(p.blockers.includes('ONLY_SIMPLE_PRODUCT_SUPPORTED_IN_PREVIEW'));
});
test('zero, negative and missing stock prevent draft preparation',async()=>{
 for(const stock of [0,-1,undefined]) {
  const p=await prepareShopeeBlingAd(async(path,q)=>path==='produtos/99'?{data:{...product,estoque:{saldoVirtualTotal:stock}}}:mock(path,q),channel,'99');
  assert.equal(p.payload,null);assert.ok(p.blockers.includes(stock===undefined?'STOCK_READ_UNCONFIRMED':'STOCK_NOT_POSITIVE'));
 }
});

test('blank link created during category assignment exposes review only; no sendable payload',async()=>{
 const p=await prepareShopeeBlingAd(async(path,q)=>path==='produtos/lojas'?{data:[{id:77,loja:{id:206371174},produto:{id:99},codigo:'',preco:0,precoPromocional:0}]}:mock(path,q),channel,'99');
 assert.equal(p.previewReady,false);assert.equal(p.payload,null);assert.equal(p.publicationAvailable,false);assert.equal(p.externalWritePerformed,false);
 assert.deepEqual(p.reviewPreview?.categoria,{id:'101062'});assert.deepEqual(p.blockers,['EXISTING_PRODUCT_LINK_REVIEW']); assert.equal(p.productLinkReview[0].blingLinkId,'77');
});
test('existing external link or another blocker never produces review preview',async()=>{
 for(const [code,hasDraft] of [['12345',false],['',true],['12345',true]] as const) {
  const p=await prepareShopeeBlingAd(async(path,q)=>path==='produtos/lojas'?{data:[{id:77,loja:{id:206371174},produto:{id:99},codigo:code,preco:0,precoPromocional:0}]}:path==='anuncios'&&q.situacao===2&&hasDraft?{data:[{id:123,loja:{id:206371174},integracao:{tipo:'Shopee'}}]}:mock(path,q),channel,'99');
  assert.equal(p.payload,null);assert.equal(p.reviewPreview,null);assert.equal(p.previewReady,false);
 }
});
