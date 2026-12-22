/** Read-only preparation for Bling's public Anuncios API; no Shopee Open API. */
import { SHOPEE_CHANNEL_ID, listShopeeAds, listShopeeCategoryLinks, listShopeeProductLinks } from './shopee-bling-read.ts';
type Obj = Record<string, unknown>;
type Channel = { marketplace: string; blingChannelId: string; name: string };
type Read = (path: string, query: Record<string, string | number>) => Promise<unknown>;
const obj = (x: unknown): Obj => x && typeof x==='object' && !Array.isArray(x) ? x as Obj : {};
const str = (x: unknown) => typeof x==='string' ? x.trim() : '';
const safeId = (x: unknown) => /^[1-9]\d*$/.test(String(x)) && Number.isSafeInteger(Number(x));
export async function prepareShopeeBlingAd(read: Read, channel: Channel, productId: string) {
  if (channel.marketplace!=='shopee' || channel.blingChannelId!==SHOPEE_CHANNEL_ID || !safeId(productId)) throw Error('Canal ou produto inválido.');
  const blockers: string[] = [];
  let availableStock: number|null = null;
  let productLinkReview: Array<{blingLinkId:string|null;externalCode:string;price:number|null;promotionalPrice:number|null}> = [];
  let reviewPreview: Obj|null = null;
  const result = (payload: Obj|null = null) => ({
    channelId: SHOPEE_CHANNEL_ID, productId, blockers, payload, availableStock, productLinkReview, reviewPreview,
    previewReady: blockers.length===0 && payload!==null,
    publicationAvailable: false, externalWritePerformed: false,
    nextAction: 'Validar suporte de escrita Shopee junto ao Bling antes de habilitar criação/publicação.',
    candidateRoutes: { create: 'POST /anuncios', publish: 'POST /anuncios/{idAnuncio}/publicar?tipoIntegracao=Shopee&idLoja='+SHOPEE_CHANNEL_ID },
  });
  let p: Obj;
  try { p=obj(obj(await read('produtos/'+productId,{})).data); }
  catch { blockers.push('PRODUCT_READ_UNCONFIRMED'); return result(); }
  if (String(p.id)!==productId) { blockers.push('PRODUCT_ID_MISMATCH'); return result(); }
  if (p.situacao!=='A') blockers.push('PRODUCT_NOT_ACTIVE');
  if (p.formato!=='S' || (Array.isArray(p.variacoes)&&p.variacoes.length) || safeId(p.idProdutoPai) || safeId(obj(obj(p.variacao).produtoPai).id)) blockers.push('ONLY_SIMPLE_PRODUCT_SUPPORTED_IN_PREVIEW');
  // GET /produtos/{id} is a live Bling read; missing stock must not be treated as positive.
  const balance=obj(p.estoque).saldoVirtualTotal;
  if(typeof balance==='number' && Number.isFinite(balance)) availableStock=balance;
  if(availableStock===null) blockers.push('STOCK_READ_UNCONFIRMED');
  else if(availableStock<=0) blockers.push('STOCK_NOT_POSITIVE');
  if(blockers.length) return result();
  const name=str(p.nome), description=str(p.descricaoComplementar)||str(p.descricaoCurta);
  if (!name || !description || !str(p.codigo)) blockers.push('PRODUCT_CONTENT_INCOMPLETE');
  const price=p.preco;
  if(typeof price!=='number'||!Number.isFinite(price)||price<=0) blockers.push('INVALID_PRICE');
  const catId=obj(p.categoria).id;
  if(!safeId(catId)) blockers.push('PRODUCT_CATEGORY_MISSING');
  let categoryCode='';
  if(safeId(catId)) {
    const mappings=await listShopeeCategoryLinks(read,channel,{categoryId:String(catId),limit:100});
    if(!mappings.available || !('items' in mappings) || mappings.hasMore) blockers.push('CATEGORY_LINK_READ_UNCONFIRMED');
    else if(mappings.items?.length!==1 || !/^\d+$/.test(mappings.items[0].externalCategoryCode??'')) blockers.push('CATEGORY_LINK_MISSING_OR_AMBIGUOUS');
    else categoryCode=mappings.items[0].externalCategoryCode!;
  }
  const links=await listShopeeProductLinks(read,channel,{productId,limit:100});
  if(!links.available || !('count' in links) || links.hasMore) blockers.push('PRODUCT_LINK_READ_UNCONFIRMED');
  else if(links.count!==0) {
    productLinkReview = (links.items ?? []).map(({blingLinkId,externalCode,price,promotionalPrice})=>({blingLinkId,externalCode,price,promotionalPrice}));
    blockers.push('EXISTING_PRODUCT_LINK_REVIEW');
  }
  for(const situation of [1,2,3,4]) {
    const ads=await listShopeeAds(read,channel,{productId,situation,limit:100});
    if(!ads.available || !('count' in ads) || ads.hasMore) blockers.push('AD_READ_UNCONFIRMED_STATUS_'+situation);
    else if(ads.count!==0) blockers.push('EXISTING_AD_STATUS_'+situation);
  }
  const media=obj(p.midia), images=obj(media.imagens);
  const urls=[...(Array.isArray(images.externas)?images.externas:[]),...(Array.isArray(images.internas)?images.internas:[])]
    .map(v=>str(obj(v).link)||str(obj(v).url)).filter(v=>/^https:\/\//i.test(v));
  const unique=[...new Set(urls)];
  if(!unique.length) blockers.push('PRODUCT_IMAGE_MISSING');
  const candidate: Obj = {produto:{id:Number(productId)},integracao:{tipo:'Shopee'},loja:{id:Number(SHOPEE_CHANNEL_ID)},
    nome:name,descricao:description,preco:{valor:price},categoria:{id:categoryCode},
    imagens:unique.map((url,i)=>({url,ordem:i+1}))};
  // A category assignment can generate a blank store link. Show a human-review-only
  // preview, but never clear the duplicate blocker or expose a sendable payload.
  if(blockers.length===1 && blockers[0]==='EXISTING_PRODUCT_LINK_REVIEW' && productLinkReview.length===1 &&
    productLinkReview[0].externalCode==='' && productLinkReview[0].price===0 && productLinkReview[0].promotionalPrice===0) reviewPreview=candidate;
  return blockers.length ? result() : result(candidate);
}
