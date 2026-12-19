/** Read-only Shopee adapter through the authorized Bling account. */
export const SHOPEE_CHANNEL_ID = '206371174'; // Shopee 02: verified in the Bling console
type Obj = Record<string, unknown>;
type Channel = { marketplace: string; blingChannelId: string; name: string };
type Query = Record<string, string | number>;
type ReadBling = (path: string, query: Query) => Promise<unknown>;
const record = (v: unknown): Obj => v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {};
const label = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 200) : '';
const id = (v: unknown): string | null => /^[1-9]\d{0,18}$/.test(String(v ?? '')) ? String(v) : null;
function unavailable(error: unknown) {
  const status = Number(record(error).status);
  const e=record(error);
  const reason=[e.blingMessage,e.blingDescription,...(Array.isArray(e.blingFields)?e.blingFields.flatMap(v=>[record(v).msg,record(v).element]):[])].filter(v=>typeof v==='string').join(' ').slice(0,1500).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const diagnosis=/nao (suportad|suporta|implementad)|not supported|unsupported|integracao invalida|tipo de integracao.*invalid|integracao.*nao (permit|possui|dispon)/.test(reason)?'integration_not_supported':/tipoProduto|tipo.?produto/.test(reason)?'product_type_required_or_invalid':/idCategoria|id.?categoria/.test(reason)?'category_required_or_invalid':/idLoja|id.?loja/.test(reason)?'store_required_or_invalid':null;
  return { available: false, httpStatus: [400,401,403,404,422,429,500,502,503].includes(status) ? status : null,
    diagnosis, message: 'Consulta Shopee via Bling não confirmada. Nenhuma escrita foi executada.' };
}
export function selectShopeeChannel(channels: Array<Channel|null>): Channel | null {
  // Never select Shopee 01 or another store based on its name alone.
  return channels.find(c => c?.marketplace === 'shopee' && c.blingChannelId === SHOPEE_CHANNEL_ID) ?? null;
}
export function positiveInt(value: unknown, fallback: number, max: number): number {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error('Parâmetro de paginação inválido.');
  return n;
}
export async function listShopeeAds(read: ReadBling, channel: Channel, opts: {page?: number; limit?: number; situation?: number; productId?: string} = {}) {
  const page = positiveInt(opts.page, 1, 500);
  const limit = positiveInt(opts.limit, 25, 100);
  const situation = positiveInt(opts.situation, 1, 4);
  const productId = opts.productId == null ? null : id(opts.productId);
  if (productId && !Number.isSafeInteger(Number(productId))) throw new Error('ID do produto fora da faixa segura.');
  if (opts.productId != null && !productId) throw new Error('ID do produto Bling inválido.');
  if (channel.marketplace !== 'shopee' || channel.blingChannelId !== SHOPEE_CHANNEL_ID) throw new Error('Canal Shopee não autorizado nesta operação.');
  try {
    const result = record(await read('anuncios', { tipoIntegracao:'Shopee', idLoja: Number(channel.blingChannelId), pagina:page, limite:limit, situacao:situation,
      ...(productId ? {idProduto: Number(productId)} : {}) }));
    if (!Array.isArray(result.data)) throw new Error('unexpected_ads_response');
    const data = result.data.map(raw => {
      const a = record(raw), shop = record(a.anuncioLoja), product = record(a.produto), store = record(a.loja), integration = record(a.integracao), price = record(a.preco);
      const external = label(shop.id) || id(shop.id);
      // Don't leak other-channel data if an upstream filter is ignored.
      if ((store.id != null && String(store.id) !== channel.blingChannelId) ||
          (integration.tipo != null && String(integration.tipo).toLowerCase() !== 'shopee') ||
          /^MLB/i.test(external ?? '') || !id(a.id)) throw new Error('channel_mismatch');
      return { blingAdId:id(a.id), externalListingId:external || null, title:label(a.titulo)||label(a.nome),
        status:a.situacao ?? null, price:typeof a.preco === 'number' ? a.preco : (typeof price.valor === 'number' ? price.valor : null),
        blingProductId:id(product.id) };
    });
    return { available:true, channelId:channel.blingChannelId, page, limit, situation, count:data.length,
      hasMore:data.length===limit, items:data, publicationAvailable:false,
      message:'Leitura do Bling concluída; não comprova autorização de escrita direta na Shopee.' };
  } catch (error) { return unavailable(error); }
}
export async function listShopeeCategories(read: ReadBling, channel: Channel, parent?: string) {
  const parentId=parent == null || parent==='' ? null : id(parent);
  if (parentId && !Number.isSafeInteger(Number(parentId))) throw new Error('ID de categoria fora da faixa segura.');
  if (parent != null && parent!=='' && !parentId) throw new Error('ID de categoria inválido.');
  if (channel.marketplace !== 'shopee' || channel.blingChannelId !== SHOPEE_CHANNEL_ID) throw new Error('Canal Shopee não autorizado nesta operação.');
  try {
    const result=record(await read('anuncios/categorias',{tipoIntegracao:'Shopee',idLoja:Number(channel.blingChannelId),...(parentId?{idCategoria:Number(parentId)}:{})}));
    if(!Array.isArray(result.data)) throw new Error('unexpected_categories_response');
    return {available:true,source:'bling_ad_categories',scope:'remote_tree',channelId:channel.blingChannelId,parentId,items:result.data.slice(0,500).map(raw=>{
      const item=record(raw);return {id:id(item.id),name:label(item.nome)};
    }).filter(item=>item.id&&item.name),truncated:result.data.length>500};
  } catch(error) { return unavailable(error); }
}

function checkChannel(channel: Channel) {
  if (channel.marketplace !== 'shopee' || channel.blingChannelId !== SHOPEE_CHANNEL_ID) throw new Error('Canal Shopee não autorizado nesta operação.');
}
/** Only existing Bling-to-Shopee category mappings, never the full remote category tree. */
export async function listShopeeCategoryLinks(read: ReadBling, channel: Channel, opts:{page?:number;limit?:number;categoryId?:string}={}) {
  checkChannel(channel);
  const page=positiveInt(opts.page,1,500),limit=positiveInt(opts.limit,25,100);
  const categoryId=opts.categoryId==null?null:id(opts.categoryId);
  if(opts.categoryId!=null&&(!categoryId||!Number.isSafeInteger(Number(categoryId))))throw new Error('ID da categoria Bling inválido.');
  try {
    const result=record(await read('categorias/lojas',{idLoja:Number(channel.blingChannelId),pagina:page,limite:limit,...(categoryId?{idCategoriaProduto:Number(categoryId)}:{})}));
    if(!Array.isArray(result.data))throw new Error('unexpected_category_links_response');
    const data=result.data.map(raw=>{
      const item=record(raw),store=record(item.loja),category=record(item.categoriaProduto);
      if(String(store.id)!==channel.blingChannelId||!id(item.id)||!id(category.id)||(categoryId&&String(category.id)!==categoryId))throw new Error('channel_or_category_mismatch');
      return {blingCategoryLinkId:id(item.id),blingCategoryId:id(category.id),externalCategoryCode:label(item.codigo)||id(item.codigo),description:label(item.descricao)};
    });
    return {available:true,source:'bling_category_links',channelId:channel.blingChannelId,page,limit,count:data.length,hasMore:data.length===limit,items:data};
  }catch(error){return unavailable(error);}
}
/**
 * The public ads-category endpoint can reject Shopee with HTTP 400.
 * Use only confirmed store mappings as an explicitly partial alternative.
 * A mapping is not proof that the category is current or publishable.
 */
export async function listShopeeCategoryOptions(
  read: ReadBling, channel: Channel, parent?: string,
  opts: {page?: number; limit?: number} = {},
  knownLinks?: Awaited<ReturnType<typeof listShopeeCategoryLinks>>,
) {
  const page=positiveInt(opts.page,1,500),limit=positiveInt(opts.limit,25,100);
  const remote=await listShopeeCategories(read,channel,parent);
  if(remote.available || !('httpStatus' in remote) || remote.httpStatus!==400 || (parent!=null&&parent!=='')) return remote;
  const links=knownLinks ?? await listShopeeCategoryLinks(read,channel,{page,limit});
  if(!links.available || !('items' in links) || !Array.isArray(links.items)) return {...remote,scope:'unavailable',mappingAvailable:false};
  const items=links.items.filter(item=>id(item.externalCategoryCode)&&item.description).map(item=>({
    id:item.externalCategoryCode,name:item.description,blingCategoryId:item.blingCategoryId,blingCategoryLinkId:item.blingCategoryLinkId,
  }));
  return {
    available:true,source:'bling_category_links',scope:'mapped_only',remoteAvailable:false,
    remoteHttpStatus:remote.httpStatus,remoteDiagnosis:remote.diagnosis,
    channelId:channel.blingChannelId,parentId:null,page:links.page,limit:links.limit,hasMore:links.hasMore,
    count:items.length,items,publicationAvailable:false,
    message:'Somente categorias vinculadas no Bling; árvore Shopee indisponível. Não confirma categoria vigente, atributos obrigatórios nem autorização para publicar.',
  };
}
export async function listShopeeProductLinks(read: ReadBling, channel: Channel, opts: {page?:number;limit?:number;productId?:string} = {}) {
  checkChannel(channel);
  const page=positiveInt(opts.page,1,500),limit=positiveInt(opts.limit,25,100);
  const productId=opts.productId==null?null:id(opts.productId);
  if(opts.productId!=null&&(!productId||!Number.isSafeInteger(Number(productId))))throw new Error('ID do produto Bling inválido.');
  try {
    const result=record(await read('produtos/lojas',{idLoja:Number(channel.blingChannelId),pagina:page,limite:limit,...(productId?{idProduto:Number(productId)}:{})}));
    if(!Array.isArray(result.data))throw new Error('unexpected_links_response');
    const data=result.data.map(raw=>{
      const item=record(raw),store=record(item.loja),product=record(item.produto);
      if(String(store.id)!==channel.blingChannelId||!id(item.id)||!id(product.id)||(productId&&String(product.id)!==productId))throw new Error('channel_or_product_mismatch');
      return {blingLinkId:id(item.id),blingProductId:id(product.id),externalCode:label(item.codigo),price:typeof item.preco==='number'?item.preco:null,promotionalPrice:typeof item.precoPromocional==='number'?item.precoPromocional:null};
    });
    return {available:true,channelId:channel.blingChannelId,page,limit,count:data.length,hasMore:data.length===limit,items:data};
  } catch(error) {return unavailable(error);}
}
export async function listShopeeOrders(read: ReadBling, channel: Channel, opts:{page?:number;limit?:number;startDate?:string;endDate?:string}={}) {
  checkChannel(channel);
  const page=positiveInt(opts.page,1,500),limit=positiveInt(opts.limit,25,100);
  for(const value of [opts.startDate,opts.endDate])if(value!=null&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))throw new Error('Data inválida.');
  if(opts.startDate&&opts.endDate&&opts.startDate>opts.endDate)throw new Error('Período inválido.');
  try {
    const result=record(await read('pedidos/vendas',{idLoja:Number(channel.blingChannelId),pagina:page,limite:limit,...(opts.startDate?{dataInicial:opts.startDate}:{}),...(opts.endDate?{dataFinal:opts.endDate}:{})}));
    if(!Array.isArray(result.data))throw new Error('unexpected_orders_response');
    const data=result.data.map(raw=>{
      const item=record(raw),store=record(item.loja),status=record(item.situacao);
      if(String(store.id)!==channel.blingChannelId||!id(item.id))throw new Error('channel_mismatch');
      // Deliberately exclude contact, document, address and other buyer data.
      return {blingOrderId:id(item.id),orderNumber:typeof item.numero==='number'?item.numero:null,externalOrderNumber:label(item.numeroLoja),date:label(item.data),total:typeof item.total==='number'?item.total:null,statusId:id(status.id),status:typeof status.valor==='number'?status.valor:null};
    });
    return {available:true,channelId:channel.blingChannelId,page,limit,count:data.length,hasMore:data.length===limit,items:data};
  } catch(error) {return unavailable(error);}
}
