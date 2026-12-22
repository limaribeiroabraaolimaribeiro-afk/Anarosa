import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { listShopeeAds, listShopeeCategories, listShopeeCategoryLinks, listShopeeProductLinks, listShopeeOrders, selectShopeeChannel } from '../_shared/shopee-bling-read.ts';

const channel = { marketplace: 'shopee', blingChannelId: '206371174', name: 'Shopee 02' };
test('uses only the confirmed channel, never legacy Shopee 01', () => {
  const obsolete={ marketplace:'shopee',blingChannelId:'206308067',name:'Shopee 01' };
  assert.equal(selectShopeeChannel([obsolete,channel]),channel);
  assert.equal(selectShopeeChannel([obsolete]),null);
});
test('uses official query filters, with paginated status and product', async()=>{
  const result=await listShopeeAds(async(path,query)=>{
    assert.equal(path,'anuncios');assert.deepEqual(query,{tipoIntegracao:'Shopee',idLoja:206371174,pagina:2,limite:10,situacao:4,idProduto:123});
    return {data:[{id:12,loja:{id:206371174},integracao:{tipo:'Shopee'},anuncioLoja:{id:'5000'},nome:'Polo',situacao:4,preco:{valor:99},produto:{id:123}}]};
  },channel,{page:2,limit:10,situation:4,productId:'123'});
  assert.equal(result.available,true);assert.ok('items' in result && 'publicationAvailable' in result);assert.equal(result.items?.[0].externalListingId,'5000');assert.equal(result.publicationAvailable,false);
});
test('empty successful page is a confirmed read rather than publication permission',async()=>{
  const result=await listShopeeAds(async()=>({data:[]}),channel);
  assert.equal(result.available,true);assert.ok('count' in result && 'publicationAvailable' in result);assert.equal(result.count,0);assert.equal(result.publicationAvailable,false);
});
test('403 and invalid response are reported honestly',async()=>{
  const denied=await listShopeeAds(async()=>{throw {status:403};},channel);
  assert.equal(denied.available,false);assert.ok('httpStatus' in denied);assert.equal(denied.httpStatus,403);
  assert.equal((await listShopeeAds(async()=>({ok:true}),channel)).available,false);
});
test('declines cross-channel data and legacy channel inputs',async()=>{
  assert.equal((await listShopeeAds(async()=>({data:[{id:1,anuncioLoja:{id:'MLB123'}}]}),channel)).available,false);
  await assert.rejects(()=>listShopeeAds(async()=>({data:[]}),{...channel,blingChannelId:'206308067'}));
  await assert.rejects(()=>listShopeeAds(async()=>({data:[]}),channel,{situation:9}));
});
test('categories preserve only safe identifiers and names',async()=>{
  const result=await listShopeeCategories(async(path,query)=>{
    assert.equal(path,'anuncios/categorias');assert.deepEqual(query,{tipoIntegracao:'Shopee',idLoja:206371174,idCategoria:11});
    return {data:[{id:12,nome:'Shorts',secret:'do not expose'},{id:'bad',nome:'No'}]};
  },channel,'11');
  assert.equal(result.available,true);assert.ok('items' in result);assert.deepEqual(result.items,[{id:'12',name:'Shorts'}]);
});
test('product links are filtered by confirmed channel and product',async()=>{
  const result=await listShopeeProductLinks(async(path,query)=>{
    assert.equal(path,'produtos/lojas');assert.deepEqual(query,{idLoja:206371174,pagina:1,limite:25,idProduto:123});
    return {data:[{id:11,loja:{id:206371174},produto:{id:123},codigo:'ITEM123',preco:99}]};
  },channel,{productId:'123'});
  assert.equal(result.available,true);assert.ok('items' in result);assert.equal(result.items?.[0].externalCode,'ITEM123');
  assert.equal((await listShopeeProductLinks(async()=>({data:[{id:11,loja:{id:206308067},produto:{id:123}}]}),channel)).available,false);
});
test('orders filter by channel and dates and do not expose buyer data',async()=>{
  const result=await listShopeeOrders(async(path,query)=>{
    assert.equal(path,'pedidos/vendas');assert.deepEqual(query,{idLoja:206371174,pagina:1,limite:25,dataInicial:'2026-12-01',dataFinal:'2026-12-18'});
    return {data:[{id:123,loja:{id:206371174},numero:2,numeroLoja:'abc',data:'2026-12-15',total:3,contato:{nome:'Private'},situacao:{id:1,valor:1}}]};
  },channel,{startDate:'2026-12-01',endDate:'2026-12-18'});
  assert.equal(result.available,true);assert.ok('items' in result);assert.equal(result.items?.[0].blingOrderId,'123');assert.equal(JSON.stringify(result).includes('Private'),false);
  await assert.rejects(()=>listShopeeOrders(async()=>({data:[]}),channel,{startDate:'2026-02-31'}));
});
test('category mapping is a separate route and cannot expose other channels',async()=>{
  const result=await listShopeeCategoryLinks(async(path,query)=>{
    assert.equal(path,'categorias/lojas');assert.deepEqual(query,{idLoja:206371174,pagina:1,limite:25,idCategoriaProduto:123});
    return {data:[{id:21,loja:{id:206371174},categoriaProduto:{id:123},codigo:'345',descricao:'Feminina'}]};
  },channel,{categoryId:'123'});
  assert.equal(result.available,true);assert.ok('source' in result && 'items' in result);assert.equal(result.source,'bling_category_links');assert.equal(result.items?.[0].externalCategoryCode,'345');
  assert.equal((await listShopeeCategoryLinks(async()=>({data:[{id:21,loja:{id:206308067},categoriaProduto:{id:123}}]}),channel)).available,false);
});
test('error classification does not expose raw vendor messages',async()=>{
  const result=await listShopeeCategories(async()=>{throw {status:400,blingMessage:'Integração não suportada',blingDescription:'private secret'};},channel);
  assert.ok('diagnosis' in result);assert.equal(result.diagnosis,'integration_not_supported');assert.equal(JSON.stringify(result).includes('private secret'),false);
});
