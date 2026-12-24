/**
 * ANAROSA — servidor MCP comercial independente do desenvolvimento.
 * Ferramentas somente de Gestão. Não expõe SQL, segredos, GitHub,
 * ferramentas arbitrárias de HTTP ou caminhos de arquivo.
 *
 * Remote MCP via Streamable HTTP, stateless JSON-RPC.
 * OAuth 2.1: Supabase Auth (OAuth Server + DCR + consent UI).
 * RequireAdminUser valida a sessão E a allowlist store_admins
 * em TODAS as requisições MCP, inclusive tools/list e initialize.
 *
 * A geração criativa do ChatGPT produz os textos; a ferramenta de
 * importação recebe APENAS foto já gerada em base64, nunca
 * finge que criou imagem quando não há um provedor configurado.
 */
import { getServiceClient } from '../_shared/supabase.ts';
import { AdminAccessError, requireAdminUser } from '../_shared/admin-user-auth.ts';
import { mcpAuthFailure } from '../_shared/mcp-auth-response.ts';
import { GALLERY_INSTRUCTIONS, planGallery } from '../_shared/mcp-photo-gallery.ts';

type Args = Record<string, unknown>;
type JsonRpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Args };
type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };
type Tool = {
  description: string;
  schema: Record<string, unknown>;
  readOnly?: boolean;
  openWorld?: boolean;
  action: (args: Args, token: string) => Promise<unknown>;
};

const APP_URL = Deno.env.get('SUPABASE_URL') || '';
const PUBLIC_KEY = Deno.env.get('SUPABASE_ANON_KEY') || '';
const MAX_INPUT = 4 * 1024 * 1024 + 4096;

function toText(value: unknown, max = 160): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function textTool(data: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] };
}
function failure(message: string, status = 400): Response {
  return new Response(JSON.stringify({ error: message }), {
    status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
function properties(properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> {
  return { type: 'object', properties, required, additionalProperties: false };
}
const S = {
  str: (description: string, maxLength = 160) => ({ type: 'string', description, maxLength }),
  bool: (description: string) => ({ type: 'boolean', description }),
  number: (description: string) => ({ type: 'number', description }),
  obj: (description: string) => ({ type: 'object', description }),
  arr: (description: string) => ({ type: 'array', description }),
};
function yes(args: Args): void {
  if (args.confirmar !== true) throw new Error('Confirmação explícita obrigatória: informe confirmar=true após o usuário aprovar esta operação.');
}
function requiredText(args: Args, key: string, max = 160): string {
  const v = toText(args[key], max);
  if (!v) throw new Error('Campo obrigatório: ' + key);
  return v;
}
function validBlingId(v: unknown): string {
  const id = toText(v, 19);
  if (!/^[1-9][0-9]{0,18}$/.test(id)) throw new Error('ID numérico de produto Bling inválido.');
  return id;
}
function operationId(args: Args): string {
  const id = requiredText(args, 'operationKey', 40);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('operationKey deve ser UUID. Reutilize o MESMO valor se precisar repetir uma operação.');
  }
  return id;
}
function jsonParams(args: Args, names: string[]): Args {
  const result: Args = {};
  for (const name of names) {
    const value = args[name];
    if (value !== undefined && value !== null && value !== '') result[name] = value;
  }
  return result;
}
async function requestAdmin(endpoint: string, token: string, params?: Args, body?: Args): Promise<unknown> {
  const allowed = new Set([
    'admin-dashboard-summary','admin-products','admin-product-detail','admin-categories','admin-customers',
    'admin-orders','admin-stock-history','admin-deposits','admin-integration-status',
    'admin-product-create','admin-product-update','admin-stock-adjust','admin-marketplace-listings',
    'admin-marketplace-channels','mercadolivre-oauth-callback','admin-product-image-upload','admin-catalog-audit','admin-meta-ads',
  ]);
  if (!allowed.has(endpoint)) throw new Error('Operação não autorizada pelo MCP.');
  const url = new URL(APP_URL + '/functions/v1/' + endpoint);
  for (const [k,v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers: Record<string,string> = {
    Authorization: 'Bearer ' + token, Accept: 'application/json',
  };
  if (PUBLIC_KEY) headers.apikey = PUBLIC_KEY;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(endpoint==='mercadolivre-oauth-callback'&&['batch_prepare','batch_apply','stock_sync_prepare','stock_sync_apply','validate_listing','publish_listing'].includes(String(body?.action))?110000:endpoint==='admin-marketplace-listings'&&body?.action==='publish'?110000:24000),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Expor apenas mensagens já tratadas pelo endpoint admin.
    const msg = payload && typeof payload.message === 'string' ? payload.message : 'Erro no serviço administrativo (' + res.status + ').';
    const diagnostics:Record<string,unknown>={};
    if(endpoint==='admin-product-create'){
      if(typeof payload.error==='string'&&/^[a-z_]{1,64}$/.test(payload.error))diagnostics.errorCode=payload.error;
      if(Array.isArray(payload.errors))diagnostics.errors=payload.errors.filter((v:unknown)=>typeof v==='string').slice(0,20).map((v:string)=>v.slice(0,300));
    }
    if(endpoint==='mercadolivre-oauth-callback'||endpoint==='admin-marketplace-listings'){
      const clean=(v:unknown)=>typeof v==='string'?v.slice(0,500):undefined;
      const causes=(v:unknown)=>Array.isArray(v)?v.slice(0,15).map((c:any)=>({code:clean(c?.code),type:clean(c?.type),cause_id:Number.isInteger(c?.cause_id)?c.cause_id:undefined,message:clean(c?.message)})):[];
      if(Number.isInteger(payload.retryAfterSeconds)&&payload.retryAfterSeconds>0)diagnostics.retryAfterSeconds=payload.retryAfterSeconds;
      if(payload.stage)diagnostics.stage=clean(payload.stage);
      if(payload.detail)diagnostics.detail=clean(payload.detail);
      if(Array.isArray(payload.invalid))diagnostics.invalid=payload.invalid.slice(0,20);
      if(Array.isArray(payload.causes))diagnostics.causes=causes(payload.causes);
      if(payload.validation&&typeof payload.validation==='object')diagnostics.validation={httpStatus:payload.validation.httpStatus,error:clean(payload.validation.error),causes:causes(payload.validation.causes)};
      if(payload.shippingDiagnostic&&typeof payload.shippingDiagnostic==='object'){
        const d=payload.shippingDiagnostic;
        diagnostics.shippingDiagnostic={category:d.category,domainAttributes:d.domainAttributes,eligibilityStatus:d.eligibilityStatus,eligibility:d.eligibility,requestedShipping:d.requestedShipping,mandatoryFree:d.mandatoryFree,eligibleLogistic:d.eligibleLogistic,requestedLogistic:d.requestedLogistic,confirmedLogistic:d.confirmedLogistic};
      }
      if(payload.uncertain===true)diagnostics.uncertain=true;
      if(payload.verificationPending===true)diagnostics.verificationPending=true;
      if(typeof payload.externalListingId==='string'&&/^MLB[0-9]{8,16}$/.test(payload.externalListingId))diagnostics.externalListingId=payload.externalListingId;
    }
    return { ok: false, httpStatus: res.status, message: msg, ...(Array.isArray(payload.missing) ? { missing: payload.missing } : {}), ...diagnostics };
  }
  return payload;
}
async function uploadImage(args: Args, token: string): Promise<unknown> {
  yes(args);
  const mime = requiredText(args, 'mime', 32);
  if (!['image/png','image/jpeg','image/webp'].includes(mime)) throw new Error('Formato JPG, PNG ou WebP obrigatório.');
  const base64 = requiredText(args, 'base64', MAX_INPUT);
  if (!/^[A-Za-z0-9+\/=\r\n]+$/.test(base64)) throw new Error('Imagem base64 inválida.');
  if (base64.length > MAX_INPUT) throw new Error('Arquivo grande demais (máximo de 3 MB).');
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(base64.replace(/\s/g,'')), (c) => c.charCodeAt(0)); }
  catch { throw new Error('Imagem base64 inválida.'); }
  if (bytes.byteLength < 12 || bytes.byteLength > 3*1024*1024) throw new Error('Foto deve ter até 3 MB.');
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const form = new FormData();
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  form.append('photo', new File([buffer], 'mcp-photo.' + ext, { type: mime }));
  const url = APP_URL + '/functions/v1/admin-product-image-upload';
  const headers: Record<string,string> = { Authorization:'Bearer ' + token };
  if (PUBLIC_KEY) headers.apikey = PUBLIC_KEY;
  const response = await fetch(url, { method:'POST', headers, body:form, signal: AbortSignal.timeout(25000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { ok:false, httpStatus:response.status, message:data.message || 'Falha ao importar foto.' };
  return { ok:true, url:data.url, message:'Imagem recebida no Storage. Inclua esta URL ao salvar o produto ou anúncio; o envio sozinho NÃO altera o Bling.' };
}
// Import only uploaded attachments from the existing ANAROSA Pollo account.
// No arbitrary URL, no redirects, no credentials forwarded; actual bytes go
// through the same authenticated, format-checking product-image upload.
async function importAttachmentUrl(args: Args, token: string): Promise<unknown> {
  yes(args);
  const raw=requiredText(args,'url',1500);
  let u:URL;
  try{u=new URL(raw);}catch{throw new Error('URL de anexo inválida.');}
  const allowedPath=/^\/web-cdn\/pollo\/production\/cmp0kq6ey09a745o9i18wq0h2\/mcp-file\/[0-9]{10,16}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|png|jpg|jpeg)$/i;
  if(u.origin!=='https://videocdn.pollo.ai'||u.username||u.password||u.search||u.hash||!allowedPath.test(u.pathname))
    throw new Error('Origem não autorizada. Use o endereço de anexo retornado pelo Pollo conectado à ANAROSA.');
  const db=getServiceClient();
  const admin=await requireAdminUser(new Request(APP_URL,{headers:{Authorization:'Bearer '+token}}),db);
  const rate=await db.rpc('rl_check_and_increment',{p_bucket:'anarosa-mcp-attachment-import:'+admin.id,p_limit:20,p_window_seconds:60});
  if(rate.error||rate.data!==true)throw new Error('Limite de importação de anexos atingido.');
  const max=3*1024*1024;
  let response:Response;
  try{response=await fetch(u.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(12000)});}
  catch{throw new Error('Não foi possível baixar o anexo autorizado.');}
  const mime=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  const length=Number(response.headers.get('content-length')||0);
  if(!response.ok||!response.body||!['image/jpeg','image/png','image/webp'].includes(mime)||length>max){
    await response.body?.cancel().catch(()=>{});
    throw new Error('Anexo indisponível, formato não aceito ou imagem maior que 3 MB.');
  }
  const reader=response.body.getReader();
  let size=0; const chunks:Uint8Array[]=[];
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>max){await reader.cancel();throw new Error('Imagem maior que 3 MB.');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  if(size<12)throw new Error('Imagem vazia ou inválida.');
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  let binary='';
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return uploadImage({confirmar:true,mime,base64:btoa(binary)},token);
}

const VIDEO_BUCKET='anarosa-product-videos';
const VIDEO_MAX=30*1024*1024;
const VIDEO_OBJECT=/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(mp4|webm)$/i;
function videoObjectPath(raw:unknown):string {
  if(typeof raw!=='string'||raw.length>1024)throw Error('URL de vídeo inválida.');
  const u=new URL(raw),prefix=new URL('/storage/v1/object/public/'+VIDEO_BUCKET+'/',APP_URL);
  const path=u.pathname.slice(prefix.pathname.length);
  if(u.origin!==prefix.origin||u.protocol!=='https:'||u.username||u.password||u.search||u.hash||!u.pathname.startsWith(prefix.pathname)||!VIDEO_OBJECT.test(path))throw Error('Use apenas vídeos enviados ao Storage ANAROSA.');
  return path;
}
async function importVideoAttachment(args:Args,token:string):Promise<unknown>{
  yes(args);
  const u=new URL(requiredText(args,'url',1500));
  const allowed=/^\/web-cdn\/pollo\/production\/cmp0kq6ey09a745o9i18wq0h2\/mcp-file\/[0-9]{10,16}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp4|webm)$/i;
  if(u.origin!=='https://videocdn.pollo.ai'||u.username||u.password||u.search||u.hash||!allowed.test(u.pathname))throw Error('Use o accessURL de vídeo do Pollo ANAROSA.');
  const db=getServiceClient();
  const admin=await requireAdminUser(new Request(APP_URL,{headers:{Authorization:'Bearer '+token}}),db);
  const rate=await db.rpc('rl_check_and_increment',{p_bucket:'anarosa-mcp-video-import:'+admin.id,p_limit:6,p_window_seconds:60});
  if(rate.error||rate.data!==true)throw Error('Limite de vídeos por minuto atingido.');
  const response=await fetch(u.href,{redirect:'error',signal:AbortSignal.timeout(45000)});
  const mime=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  const expected=u.pathname.toLowerCase().endsWith('.mp4')?'video/mp4':'video/webm';
  if(!response.ok||!response.body||![expected,'application/octet-stream'].includes(mime)||Number(response.headers.get('content-length')||0)>VIDEO_MAX){
    await response.body?.cancel().catch(()=>{});
    throw Error('Vídeo indisponível, formato não aceito ou maior que 30 MB.');
  }
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];
  let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>VIDEO_MAX){await reader.cancel();throw Error('Vídeo maior que 30 MB.');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  if(size<12)throw Error('Vídeo vazio ou inválido.');
  const bytes=new Uint8Array(size);
  let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  // O endpoint existente valida assinatura binária, MIME, tamanho e autorização.
  const form=new FormData();
  form.append('video',new File([bytes.buffer],expected==='video/mp4'?'mcp-video.mp4':'mcp-video.webm',{type:expected}));
  const headers:Record<string,string>={Authorization:'Bearer '+token};
  if(PUBLIC_KEY)headers.apikey=PUBLIC_KEY;
  const upload=await fetch(APP_URL+'/functions/v1/admin-product-video-upload',{method:'POST',headers,body:form,signal:AbortSignal.timeout(60000)});
  const payload=await upload.json().catch(()=>({}));
  if(!upload.ok)return {ok:false,httpStatus:upload.status,message:payload.message||'Falha no envio do vídeo.'};
  videoObjectPath(payload.url);
  return {ok:true,url:payload.url,bytes:size,mime:expected,message:'Vídeo armazenado. Ainda não foi vinculado a produto.'};
}
async function attachProductVideo(args:Args,token:string):Promise<unknown>{
  yes(args);
  const id=validBlingId(args.blingId),sku=requiredText(args,'sku',160),url=requiredText(args,'url',1024);
  const path=videoObjectPath(url);
  const db=getServiceClient();
  await requireAdminUser(new Request(APP_URL,{headers:{Authorization:'Bearer '+token}}),db);
  const detail=await requestAdmin('admin-product-detail',token,{id}) as {ok?:boolean;product?:Record<string,unknown>};
  if(detail.ok!==true||!detail.product||String(detail.product.sku)!==sku)return {ok:false,message:'ID ou SKU não confirmado. Consulte o cadastro novamente.'};
  const [folder,filename]=path.split('/');
  const stored=await db.storage.from(VIDEO_BUCKET).list(folder,{search:filename,limit:10});
  if(stored.error||!stored.data?.some(f=>f.name===filename&&f.id))return {ok:false,message:'Arquivo não localizado no Storage aprovado.'};
  const row=await db.from('store_products').select('id,metadata,parent_bling_id,deleted_from_bling_at').eq('bling_id',id).maybeSingle();
  if(row.error||!row.data||row.data.parent_bling_id||row.data.deleted_from_bling_at)return {ok:false,message:'Produto principal não localizado ou não sincronizado.'};
  const metadata=row.data.metadata;
  if(metadata!==null&&(typeof metadata!=='object'||Array.isArray(metadata)))return {ok:false,message:'Metadados inválidos; nenhuma alteração feita.'};
  const videos=metadata?.videos??[];
  if(!Array.isArray(videos)||videos.some(v=>typeof v!=='string'))return {ok:false,message:'Lista de vídeos inválida; nenhuma alteração feita.'};
  if(videos.includes(url))return {ok:true,blingId:id,sku,videos,alreadyLinked:true};
  if(videos.length>=3)return {ok:false,message:'Limite de 3 vídeos por produto. Nenhum vídeo existente foi removido.'};
  const next=[...videos,url];
  // Compare-and-swap de metadata inteira para evitar sobrescrever uma edição concorrente.
  let update=db.from('store_products').update({metadata:{...(metadata??{}),videos:next}}).eq('id',row.data.id).is('deleted_from_bling_at',null);
  update=metadata===null?update.is('metadata',null):update.eq('metadata',JSON.stringify(metadata));
  const saved=await update.select('metadata').maybeSingle();
  if(saved.error||!saved.data||!Array.isArray(saved.data.metadata?.videos)||!saved.data.metadata.videos.includes(url))return {ok:false,message:'Não foi possível confirmar a vinculação. Consulte o produto antes de repetir.'};
  return {ok:true,blingId:id,sku,videos:saved.data.metadata.videos,message:'Vídeo vinculado à loja ANAROSA. Não altera anúncios, preço ou estoque no Bling.'};
}

async function generateImage(args: Args, token: string): Promise<unknown> {
  yes(args);
  const key = Deno.env.get('OPENAI_API_KEY');
  if (!key) return { ok:false, message:'Geração de imagens comerciais não configurada. Para gerar automaticamente pelo servidor, ative uma chave de API no Supabase e confirme os custos de uso. Como alternativa, gere a imagem no ChatGPT e use importar_imagem_gerada.' };
  const prompt = requiredText(args, 'prompt', 1500);
  if (prompt.length < 15) throw new Error('Descrição da imagem insuficiente.');
  const db = getServiceClient();
  const user = await requireAdminUser(new Request(APP_URL, {headers:{Authorization:'Bearer '+token}}),db);
  const rate = await db.rpc('rl_check_and_increment',{
    p_bucket:'anarosa-mcp-image-generation:'+user.id,p_limit:3,p_window_seconds:3600,
  });
  if(rate.error || rate.data!==true)return {ok:false,message:'Limite de geração de imagens: até 3 por hora.'};
  const response=await fetch('https://api.openai.com/v1/images/generations',{
    method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({
      model:'gpt-image-2.5-flare',prompt:prompt+' A imagem deve ser original. Não inventar logotipos de marcas, certificados ou características não fornecidas. Não incluir textos inventados.',
      n:1,quality:'low',size:'1024x1024',output_format:'jpeg',
      safety_identifier:user.id,
    }),signal:AbortSignal.timeout(55000),
  });
  if(!response.ok)return {ok:false,message:'Serviço de geração de imagens indisponível ou sem crédito. Verifique a chave e o orçamento no provedor.'};
  const result=await response.json();
  const photo=result.data?.[0]?.b64_json;
  if(typeof photo!=='string')return {ok:false,message:'A API não retornou imagem.'};
  const uploaded=await uploadImage({confirmar:true,mime:'image/jpeg',base64:photo},token);
  return { ...((uploaded&&typeof uploaded==='object')?uploaded:{}), generated:true,
    note:'Arte gerada por IA para revisão. Não representa necessariamente a peça real e não é automaticamente anexada ao Bling/anúncio.' };
}
const actions: Record<string,Tool> = {
  resumo_da_loja: {
    description:'Consultar indicadores da Gestão ANAROSA, sem modificar dados.',
    schema:properties({}),readOnly:true,
    action:(_,token)=>requestAdmin('admin-dashboard-summary',token),
  },
  listar_produtos: {
    description:'Consultar catálogo administrativo do Bling sincronizado: produtos, SKUs, preços, fotos e variações. Não fornece acesso ao código.',
    schema:properties({
      limit:{type:'integer',minimum:1,maximum:100,description:'Número máximo de produtos'},
      offset:{type:'integer',minimum:0},
      search:S.str('Nome ou SKU do produto',80),
      active:{type:'boolean',description:'Filtrar ativos/inativos'},
    }),readOnly:true,
    action:(a,t)=>requestAdmin('admin-products',t,jsonParams(a,['limit','offset','search','active'])),
  },
  detalhar_produto: {
    description:'Ler cadastro e revisão original do Bling para editar sem sobrescrever mudanças concorrentes.',
    schema:properties({id:S.str('ID numérico Bling')},['id']),readOnly:true,
    action:(a,t)=>requestAdmin('admin-product-detail',t,{id:validBlingId(a.id)}),
  },
  listar_categorias: {
    description:'Consultar categorias e caminhos de subcategorias do Bling sincronizado na Gestão. Use atualizar=true caso uma categoria não apareça.',
    schema:properties({atualizar:S.bool('Atualizar lista diretamente do Bling antes de consultar')}),readOnly:true,
    action:(a,t)=>requestAdmin('admin-categories',t,a.atualizar===true?{refresh:1}:undefined),
  },
  cadastrar_categoria: {
    description:'Cadastrar categoria ou subcategoria real no Bling e sincronizar na Gestão. Consulte listar_categorias primeiro. Se já existir no mesmo nível, reutiliza sem duplicar. Para subcategoria use o ID do pai confirmado. Requer aprovação explícita e UUID; não altera produtos, preços, estoque nem categorias do Mercado Livre.',
    schema:properties({confirmar:S.bool('Confirmação explícita do administrador'),operationKey:S.str('UUID estável para evitar duplicidade',40),nome:S.str('Nome da categoria',120),categoriaPaiId:S.str('ID Bling da categoria principal; omita para categoria de primeiro nível',16)},['confirmar','operationKey','nome']),
    openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('admin-categories',t,undefined,{name:requiredText(a,'nome',120),parentBlingId:a.categoriaPaiId===undefined?null:validBlingId(a.categoriaPaiId),operationKey:operationId(a)});},
  },
  consultar_estoque: {
    description:'Consultar saldos por depósito e movimentações de um produto ou variação.',
    schema:properties({id:S.str('ID numérico Bling')},['id']),readOnly:true,
    action:(a,t)=>requestAdmin('admin-stock-history',t,{id:validBlingId(a.id)}),
  },
  listar_depositos: {
    description:'Consultar IDs dos depósitos para ajustes de estoque válidos no Bling.',
    schema:properties({}),readOnly:true,
    action:(_,t)=>requestAdmin('admin-deposits',t),
  },
  listar_pedidos: {
    description:'Consultar pedidos administrativos existentes na Gestão ANAROSA sem edição.',
    schema:properties({limit:{type:'integer',minimum:1,maximum:100},offset:{type:'integer',minimum:0},status:S.str('novos, processando, concluidos ou cancelados',30)}),readOnly:true,
    action:(a,t)=>requestAdmin('admin-orders',t,jsonParams(a,['limit','offset','status'])),
  },
  listar_clientes: {
    description:'Consultar clientes da Gestão ANAROSA sob autenticação administrativa. Evite compartilhar dados pessoais fora da necessidade comercial.',
    schema:properties({limit:{type:'integer',minimum:1,maximum:50},offset:{type:'integer',minimum:0},
      search:S.str('Nome ou contato para buscar',80)}),readOnly:true,
    action:(a,t)=>requestAdmin('admin-customers',t,jsonParams(a,['limit','offset','search'])),
  },
  mercadolivre_status: {
    description:'Consultar status da conexão DIRETA Mercado Livre na Gestão ANAROSA. Consulta pela API Mercado Livre, não pelo Bling. Nunca retorna credenciais.',
    schema:properties({}),readOnly:true,openWorld:true,
    action:async (_a,token)=>requestAdmin('mercadolivre-oauth-callback',token,undefined,{action:'status'}),
  },
  mercadolivre_categoria: {
    description:'Consultar categoria oficial, atributos obrigatórios e valores aceitos pelo Mercado Livre. Somente leitura.',
    schema:properties({categoryId:S.str('Código MLB da categoria',30)},['categoryId']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'category_schema',categoryId:requiredText(a,'categoryId',30)}),
  },
  mercadolivre_ficha_medidas: {
    description:'Consultar ficha técnica do domínio e requisitos de tabelas de medidas da categoria. Somente leitura; não cria tabelas.',
    schema:properties({categoryId:S.str('Código MLB da categoria',30)},['categoryId']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_schema',categoryId:requiredText(a,'categoryId',30)}),
  },
  mercadolivre_pesquisar_tabelas: {
    description:'Pesquisar tabelas de medidas oficiais compatíveis com a categoria, marca e gênero. Somente leitura.',
    schema:properties({categoryId:S.str('Código MLB da categoria',30),gender:S.str('Gênero oficial da categoria',50),brand:S.str('Marca real',100)},['categoryId','gender','brand']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_search',categoryId:requiredText(a,'categoryId',30),gender:requiredText(a,'gender',50),brand:requiredText(a,'brand',100)}),
  },
  mercadolivre_modelo_tabela: {
    description:'Consultar os campos oficiais da tabela de medidas para o gênero e marca informados. Somente leitura.',
    schema:properties({categoryId:S.str('Código MLB da categoria',30),gender:S.str('Gênero oficial da categoria',50),brand:S.str('Marca real',100)},['categoryId','gender','brand']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_template',categoryId:requiredText(a,'categoryId',30),gender:requiredText(a,'gender',50),brand:requiredText(a,'brand',100)}),
  },
  mercadolivre_preparar_tabela_calcados: {
    description:'Preparar uma prévia local de tabela de medidas de calçados para todas as numerações reais de um produto. Use medidas confirmadas da loja. Não cria tabela externa. Apresente a prévia para aprovação.',
    schema:properties({listingId:S.str('UUID do rascunho salvo',40),name:S.str('Nome simples da tabela',60),medidas:S.obj('Objeto com rows: [{size,footLengthCm,footLengthToCm opcional}], medidas reais em cm.')},['listingId','name','medidas']),
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_prepare',listingId:requiredText(a,'listingId',40),name:requiredText(a,'name',60),rows:(a.medidas as Args)?.rows}),
  },
  mercadolivre_preparar_tabela_vestuario: {
    description:'Prepara tabela de vestuário com medidas da roupa (CLOTHING_MEASURE) ou corporais (BODY_MEASURE), nunca misturadas. Consulte mercadolivre_modelo_tabela para os IDs oficiais. Informe fonte e medidas reais ou de referência claramente identificadas; não invente medidas. Não cria tabela externa. Mostre a prévia exata para aprovação.',
    schema:properties({listingId:S.str('UUID do rascunho Mercado Livre',40),name:S.str('Nome sem caracteres especiais',60),measurementType:{type:'string',enum:['CLOTHING_MEASURE','BODY_MEASURE']},measurementSource:S.str('Fonte das medidas e eventuais limitações',500),rows:{type:'array',minItems:1,maxItems:75,items:{type:'object',required:['size','measurements'],properties:{size:{type:'string'},equivalentSize:{type:'string'},measurements:{type:'object',additionalProperties:{type:'number'},description:'Chaves oficiais da ficha técnica, valores em cm. Ex.: GARMENT_CHEST_WIDTH_FROM e GARMENT_LENGTH_FROM.'}}}}},['listingId','name','measurementType','measurementSource','rows']),
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_prepare',listingId:requiredText(a,'listingId',40),name:requiredText(a,'name',60),measurementType:requiredText(a,'measurementType',30),measurementSource:requiredText(a,'measurementSource',500),rows:a.rows}),
  },
  mercadolivre_criar_tabela_vestuario: {
    description:'Cria tabela definitiva somente após aprovação expressa da prévia exata de vestuário. Tabelas não podem ser excluídas; não repetir após resposta incerta.',
    schema:properties({intentId:S.str('UUID da prévia aprovada',40),confirmar:S.bool('Administrador aprovou a prévia exata')},['intentId','confirmar']),openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_create',intentId:requiredText(a,'intentId',40),confirmar:true});},
  },
  mercadolivre_criar_tabela_calcados: {
    description:'Criar tabela definitiva no Mercado Livre APENAS após o usuário revisar e aprovar explicitamente a prévia exata. Tabelas não podem ser excluídas. Nunca repetir em caso de resposta incerta.',
    schema:properties({intentId:S.str('UUID da prévia aprovada',40),confirmar:S.bool('Administrador confirmou a criação definitiva da tabela')},['intentId','confirmar']),openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_create',intentId:requiredText(a,'intentId',40),confirmar:true});},
  },
  mercadolivre_detalhar_tabela: {
    description:'Consultar tabela de medidas existente pelo ID oficial e suas linhas. Somente leitura.',
    schema:properties({chartId:S.str('ID oficial da tabela',30)},['chartId']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_detail',chartId:requiredText(a,'chartId',30)}),
  },
  mercadolivre_validar_anuncio: {
    description:'Verificar anúncio salvo, ficha técnica, variação e estoque e executar validador oficial sem publicar. Nunca cria anúncio.',
    schema:properties({listingId:S.str('UUID de rascunho salvo na Gestão',40)},['listingId']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'validate_listing',listingId:requiredText(a,'listingId',40)}),
  },
  mercadolivre_listar_anuncios: {
    description:'Listar IDs dos anúncios da conta vendedora Mercado Livre conectada diretamente via OAuth, com total e paginação; não consulta o Bling.',
    schema:properties({limit:{type:'integer',minimum:1,maximum:30},offset:{type:'integer',minimum:0,maximum:1000}}),
    readOnly:true,openWorld:true,
    action:async (a,token)=>requestAdmin('mercadolivre-oauth-callback',token,undefined,{
      action:'list',limit:Number(a.limit)||15,offset:Number(a.offset)||0}),
  },
  mercadolivre_detalhar_anuncio: {
    description:'Consultar diretamente na API Mercado Livre um anúncio da ANAROSA por ID MLB. Retorna atributos, fotos, descrição, situação e qualidade/performance oficial (ações pendentes), quando a API disponibilizar. Somente leitura.',
    schema:properties({id:S.str('Identificador do anúncio MLB (exemplo MLB1234567890)',30)},['id']),
    readOnly:true,openWorld:true,
    action:async (a,token)=>requestAdmin('mercadolivre-oauth-callback',token,undefined,{
      action:'detail',id:requiredText(a,'id',30)}),
  },
  mercadolivre_verificar_familia: {
    description:'Conferir na API oficial se todos os IDs MLB informados pertencem à mesma família de User Products. Somente leitura. Informe todos os tamanhos esperados.',
    schema:properties({ids:{type:'array',items:{type:'string',pattern:'^MLB[0-9]{8,16}$'},minItems:2,maxItems:10}},['ids']),
    readOnly:true,openWorld:true,
    action:async(a,t)=>{
      if(!Array.isArray(a.ids)||a.ids.length<2||a.ids.length>10||new Set(a.ids).size!==a.ids.length||a.ids.some(id=>typeof id!=='string'||!/^MLB[0-9]{8,16}$/.test(id)))throw Error('Informe de 2 a 10 IDs MLB distintos.');
      const results=await Promise.all(a.ids.map(async id=>{
        const r=await requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'detail',id}) as any;
        return {id,ok:r.ok===true,active:r.item?.status==='active',sku:r.item?.attributes?.find((x:any)=>x.id==='SELLER_SKU')?.value_name||null,price:r.item?.price??null,stock:r.item?.available_quantity??null,family:r.family||null};
      }));
      const families=new Set(results.map(r=>r.family?.familyId));
      const users=results.map(r=>r.family?.userProductId);
      const skus=results.map(r=>r.sku);
      const verified=results.every(r=>r.ok&&r.family?.verified===true&&!!r.family?.familyId&&!!r.sku)&&families.size===1&&new Set(users).size===results.length&&new Set(skus).size===results.length&&results.every(r=>users.every(u=>r.family.members.includes(u)));
      return {ok:verified,grouped:verified,allActive:results.every(r=>r.active),familyId:verified?results[0].family.familyId:null,results,message:verified?'Todos os IDs informados pertencem à mesma família oficial.':'Agrupamento não confirmado; não repita publicações.'};
    },
  },
  mercadolivre_fila_produto: {
    description:'Consultar fila local de rascunhos por SKU, detectar duplicidades e indicar o próximo rascunho único pronto. Somente leitura; sem execução em segundo plano. Valide e publique com confirmação explícita, um SKU por vez.',
    schema:properties({blingId:S.str('ID do produto principal Bling',19)},['blingId']),readOnly:true,
    action:async(a)=>{
      const blingId=validBlingId(a.blingId);
      const {data,error}=await getServiceClient().from('store_marketplace_listings').select('id,title,status,external_listing_id,variation_mapping,last_error').eq('bling_product_id',blingId).eq('marketplace','mercado_livre').order('id');
      if(error)return {ok:false,message:'Não foi possível consultar a fila local.'};
      const singles=(data||[]).flatMap((r:any)=>{
        const v=(Array.isArray(r.variation_mapping)?r.variation_mapping:[]).filter((x:any)=>x.enabled===true);
        return v.length===1&&v[0].sku?[{listingId:r.id,sku:v[0].sku,size:v[0].size,status:r.status,externalListingId:r.external_listing_id,lastError:r.last_error}]:[];
      });
      const duplicates=singles.filter((r:any,i:number)=>singles.some((x:any,j:number)=>i!==j&&x.sku===r.sku)).map((r:any)=>r.sku);
      const unresolved=singles.some((r:any)=>r.status==='blocked'||(r.externalListingId&&r.status!=='published'));
      const next=unresolved?null:singles.find((r:any)=>r.status==='ready'&&!r.externalListingId&&!duplicates.includes(r.sku))||null;
      return {ok:true,blingId,entries:singles,duplicateSkus:[...new Set(duplicates)],unresolved,next,message:unresolved?'Reconcilie publicação pendente antes de continuar.':'Fila consultada; nenhuma publicação executada.'};
    },
  },
  mercadolivre_rentabilidade: {
    description:'Calcular resultado unitário estimado com custo privado da Gestão e tarifa oficial Mercado Livre, após confirmar SKU do anúncio próprio. Não altera anúncios. Exclui frete, impostos e outras cobranças; não é lucro líquido.',
    schema:properties({blingId:S.str('ID do produto ou variação na Gestão',19),id:S.str('Código MLB do anúncio',30)},['blingId','id']),readOnly:true,openWorld:true,
    action:async(a,t)=>{
      const cost=await requestAdmin('admin-product-detail',t,{id:validBlingId(a.blingId),costOnly:1}) as any;
      if(cost.ok!==true||typeof cost.precoCusto!=='number'||!Number.isFinite(cost.precoCusto)||cost.precoCusto<0)return {ok:false,message:'Cadastre o custo unitário na Gestão primeiro.'};
      const id=requiredText(a,'id',30).toUpperCase();
      if(!/^MLB[0-9]{8,16}$/.test(id))throw Error('Código MLB inválido.');
      const d=await requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'detail',id}) as any;
      const item=d.item;
      const matches=(item?.attributes||[]).some((x:any)=>x.id==='SELLER_SKU'&&x.value_name===cost.sku)||(item?.variations||[]).some((v:any)=>(v.attributes||[]).some((x:any)=>x.id==='SELLER_SKU'&&x.value_name===cost.sku));
      if(d.ok!==true||!matches)return {ok:false,message:'SKU não confirmado no anúncio; nenhuma estimativa calculada.'};
      const q=await requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'fees',id}) as any;
      if(q.ok!==true||q.itemId!==id||q.currency!=='BRL'||typeof q.price!=='number'||!Number.isFinite(q.price)||q.price<=0||q.price!==item.price)return {ok:false,message:'Preço ou tarifa não confirmado.'};
      const round=(v:number)=>Math.round(v*100)/100;
      const quotes=(q.quotes||[]).filter((x:any)=>x.available===true&&typeof x.saleFee==='number'&&Number.isFinite(x.saleFee)&&x.saleFee>=0).map((x:any)=>({type:x.type,saleFee:x.saleFee,resultBeforeShippingAndTax:round(q.price-cost.precoCusto-x.saleFee),marginBeforeShippingAndTaxPercent:round((q.price-cost.precoCusto-x.saleFee)/q.price*100)}));
      return {ok:quotes.length>0,sku:cost.sku,itemId:id,price:q.price,precoCusto:cost.precoCusto,source:'Gestão Anarosa + Mercado Livre listing_prices API',quotes,notice:'Estimativa por unidade antes de frete, impostos e outras despesas. Não altera anúncios.'};
    },
  },
  mercadolivre_comparar_modalidades: {
    description:'Consultar a cotação de tarifa por venda do Mercado Livre para Clássico e Premium do anúncio MLB informado, com detalhes de comissão. Somente leitura; nunca altera tipo de anúncio nem promete parcelamento.',
    schema:properties({id:S.str('ID MLB do anúncio',30)},['id']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'fees',id:requiredText(a,'id',30)}),
  },
  mercadolivre_preparar_separacao_familia: {
    description:'Prévia sem escrita remota: separar uma cor em outra família oficial mantendo todos os IDs MLB existentes. Informe todos os membros, duas cores reais, nomes distintos, tabela e preço aprovados. Confere titularidade, ausência de vendas, fotos, Premium, logística e SKUs. Mostre a prévia antes de pedir autorização expressa.',
    schema:properties({familyId:S.str('ID da família original',30),keepIds:S.arr('Todos os MLB que permanecem na família original'),moveIds:S.arr('Todos os MLB a transferir'),keepColor:S.str('Cor real preservada',60),moveColor:S.str('Cor real transferida',60),keepName:S.str('Nome final da família original',60),moveName:S.str('Nome final da família de destino',60),gridId:S.str('Tabela de medidas existente',30),expectedPrice:S.number('Preço unitário aprovado')},['familyId','keepIds','moveIds','keepColor','moveColor','keepName','moveName','gridId','expectedPrice']),
    readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_split_prepare',familyId:a.familyId,keepIds:a.keepIds,moveIds:a.moveIds,keepColor:a.keepColor,moveColor:a.moveColor,keepName:a.keepName,moveName:a.moveName,gridId:a.gridId,expectedPrice:a.expectedPrice}),
  },
  mercadolivre_aplicar_separacao_familia: {
    description:'Escrita real SOMENTE após aprovação expressa da prévia exata de separação. Transfere cada User Product via family_name e verifica antes do próximo; renomeia família original só após todas as transferências. Não cria nem exclui anúncios. Interrompe diante de divergência ou resposta incerta; nunca repetir automaticamente. Consulte estado e prepare nova prévia se parcial.',
    schema:properties({previewId:S.str('UUID da prévia aprovada',40),confirmar:S.bool('Administrador aprovou expressamente a prévia')},['previewId','confirmar']),openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_split_apply',previewId:requiredText(a,'previewId',40),confirmar:true});},
  },
  mercadolivre_preparar_renomeacao_familia: {
    description:'Prévia sem escrita remota da renomeação integral de família oficial Mercado Livre. Informe todos os MLB da família e novo nome neutro. Confere vendedor, todos os User Products e condições de venda, ausência de vendas, dados comerciais. Exiba prévia exata antes de pedir aprovação.',
    schema:properties({familyId:S.str('ID numérico da família oficial',30),ids:S.arr('Todos os códigos MLB da família, sem omissões'),newName:S.str('Novo nome neutro da família',60)},['familyId','ids','newName']),
    readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_rename_prepare',familyId:requiredText(a,'familyId',30),ids:a.ids,newName:requiredText(a,'newName',60)}),
  },
  mercadolivre_aplicar_renomeacao_familia: {
    description:'Renomear integralmente uma família Mercado Livre pela API oficial, SOMENTE após aprovação administrativa expressa da prévia exata. Revalida todos os membros, condições comerciais, ausência de vendas e usa prévia de uso único. Não altera preço, estoque, fotos ou variações. Não repetir após resposta incerta.',
    schema:properties({previewId:S.str('UUID da prévia aprovada',40),confirmar:S.bool('Administrador aprovou expressamente a prévia')},['previewId','confirmar']),openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_rename_apply',previewId:requiredText(a,'previewId',40),confirmar:true});},
  },
  mercadolivre_preparar_premium: {
    description:'Prévia segura de migração de um anúncio Clássico para Premium. Consulta elegibilidade e tarifas atuais, exige preço confirmado, preserva dados comerciais e registra prévia por 15 minutos. Não muda o anúncio. Exiba a prévia completa e solicite aprovação expressa.',
    schema:properties({id:S.str('ID MLB real do anúncio',30),expectedPrice:S.number('Preço atual confirmado que deve ser preservado')},['id','expectedPrice']),
    readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'premium_prepare',id:requiredText(a,'id',30),expectedPrice:a.expectedPrice}),
  },
  mercadolivre_aplicar_premium: {
    description:'Migração real de Clássico para Premium exclusivamente após aprovação expressa da prévia específica e de suas tarifas. Revalida preço, família, elegibilidade e comissão; não altera preço, estoque, fotos ou envio. Prévia de uso único. Não repetir após resposta incerta.',
    schema:properties({previewId:S.str('UUID exato da prévia Premium aprovada',40),confirmar:S.bool('Administrador aprovou expressamente a migração e tarifas desta prévia')},['previewId','confirmar']),
    openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'premium_apply',previewId:requiredText(a,'previewId',40),confirmar:true});},
  },
  mercadolivre_corrigir_condicao_body: {
    description:'Corrigir exclusivamente a condição do conjunto body DUZIZO da ANAROSA para Novo no anúncio MLB5529252361. Requer confirmação expressa, confere vendedor, item ativo, ausência de vendas e preserva preço, fotos, estoque e envio. Não repetir caso a resposta seja incerta.',
    schema:properties({
      confirmar:S.bool('Administrador autorizou a condição Novo neste anúncio específico.')
    },['confirmar']),
    openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{
      action:'correct_new_condition',id:'MLB5529252361',confirmar:true
    });},
  },
  mercadolivre_preparar_edicao_coletiva: {
    description:'Prévia da edição coletiva de atributos opcionais CHILD_PK em todos os User Products da família. Informe todos os anúncios MLB. Preserva preço, estoque, SKU, tamanho, cor e fotos. Não mescla famílias nem altera atributos PARENT_PK. Exiba a prévia e solicite aprovação explícita.',
    schema:properties({familyId:S.str('ID da família',30),ids:S.arr('Todos os códigos MLB da família'),attributes:S.arr('Atributos comprovados: {id,value_id?,value_name?}; somente CHILD_PK opcionais não identificadores')},['familyId','ids','attributes']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_attributes_prepare',familyId:requiredText(a,'familyId',30),ids:a.ids,attributes:a.attributes}),
  },
  mercadolivre_aplicar_edicao_coletiva: {
    description:'Enviar tarefa oficial de edição coletiva, somente após aprovação expressa da prévia exata. Tarefa aceita não significa alteração concluída; consulte mercadolivre_status_edicao_coletiva. Nunca repetir após resposta incerta.',
    schema:properties({previewId:S.str('UUID da prévia aprovada',40),confirmar:S.bool('Administrador aprovou a prévia exata')},['previewId','confirmar']),openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_attributes_apply',previewId:requiredText(a,'previewId',40),confirmar:true});},
  },
  mercadolivre_status_edicao_coletiva: {
    description:'Consulta a tarefa assíncrona oficial e verifica todos os membros, atributos e dados comerciais. Somente leitura; não reenvia tarefa.',
    schema:properties({previewId:S.str('UUID da prévia executada',40)},['previewId']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_attributes_status',previewId:requiredText(a,'previewId',40)}),
  },
  mercadolivre_preparar_restauracao_familia: {
    description:'Prévia de tentativa de recuperar uma variante isolada removendo apenas atributos opcionais ausentes em todos os membros da família original. Valida titularidade, categoria, atributos pai, SKU e tamanhos distintos. Não garante fusão. Exiba a prévia exata para aprovação.',
    schema:properties({id:S.str('MLB isolado',30),sourceFamilyId:S.str('Família isolada',30),targetFamilyId:S.str('Família original',30),targetIds:S.arr('Todos os MLB da família original'),removeIds:S.arr('IDs dos atributos opcionais a remover')},['id','sourceFamilyId','targetFamilyId','targetIds','removeIds']),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_restore_prepare',id:requiredText(a,'id',30),sourceFamilyId:requiredText(a,'sourceFamilyId',30),targetFamilyId:requiredText(a,'targetFamilyId',30),targetIds:a.targetIds,removeIds:a.removeIds}),
  },
  mercadolivre_aplicar_restauracao_familia: {
    description:'Somente após aprovação expressa da prévia exata, remove atributos opcionais aprovados e confirma se a família original foi recuperada. Não cria ou exclui anúncios. Em resposta incerta ou pendente, consulte a família; nunca repita automaticamente.',
    schema:properties({previewId:S.str('UUID da prévia aprovada',40),confirmar:S.bool('Administrador aprovou esta prévia')},['previewId','confirmar']),openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'family_restore_apply',previewId:requiredText(a,'previewId',40),confirmar:true});},
  },
  mercadolivre_preparar_correcao: {
    description:'PREVIEW apenas: preparar uma proposta para CORRIGIR anúncio já publicado diretamente na API oficial Mercado Livre (sem Bling). Aceita descrição, fotos públicas e edição de itens legados. Para User Products, edição individual de atributos/título bloqueada: use a revisão de família. Substituição integral da galeria deve ser uma prévia isolada; não mexe em preço/estoque/variações. Mostre o antes/depois integral ao administrador e solicite aprovação explícita ANTES de chamar mercadolivre_aplicar_correcao. Nunca afirmar que a prévia foi publicada.',
    schema:properties({
      id:S.str('ID real MLB do anúncio da ANAROSA',30),
      changes:S.obj('Alterações comprovadas: {title?:string, description?:string, attributes?:[{id:string,value_name?:string,value_id?:string}], addPictureUrls?:string[], replacePictureUrls?:string[]} . Use replacePictureUrls isoladamente para substituir toda a galeria por URLs públicas comprovadas da peça. Não inventar características, GTIN ou URLs. Foto deve ser pública da loja/Storage ANAROSA. Para prévia isolada de Premium, use {listingType:gold_pro,expectedPrice:preço atual}; aplicar somente via mercadolivre_aplicar_premium. Para prévia isolada de renomeação de família, use {familyRename:{familyId,ids,newName}}; aplicar somente via mercadolivre_aplicar_renomeacao_familia.')
    },['id','changes']),
    readOnly:true,openWorld:true,
    action:(a,t)=>{
      const id=requiredText(a,'id',30).toUpperCase();
      if(!/^MLB[0-9]{8,16}$/.test(id))throw Error('Código MLB inválido.');
      if(!a.changes||typeof a.changes!=='object'||Array.isArray(a.changes))throw Error('Objeto changes inválido.');
      return requestAdmin('mercadolivre-oauth-callback',t,undefined,{
        action:'edit_preview',id,changes:a.changes
      });
    },
  },
  mercadolivre_aplicar_correcao: {
    description:'AÇÃO DE ESCRITA REAL e irreversível no anúncio ativo do Mercado Livre. SOMENTE depois que o administrador revisar a prévia e AUTORIZAR EXPRESSAMENTE a alteração deste anúncio MLB. Precisa do previewId gerado na função anterior, confirmar=true. Recusa estado alterado, revisão expirada e reexecuções; nunca usar automaticamente nem sem aprovação do usuário. Pode alterar campos permitidos de itens legados, descrição ou acrescentar/substituir fotos conforme prévia; não altera estoque, preço nem variações. Consulte resultado real e não faça retry cego.',
    schema:properties({
      previewId:S.str('UUID exato da prévia aprovada pelo administrador',40),
      confirmar:S.bool('A pessoa administradora aprovou expressamente as alterações descritas na prévia. Nunca true sem essa aprovação.')
    },['previewId','confirmar']),
    openWorld:true,
    action:(a,t)=>{
      yes(a);
      const previewId=requiredText(a,'previewId',40);
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(previewId))
        throw Error('previewId inválido.');
      return requestAdmin('mercadolivre-oauth-callback',t,undefined,{
        action:'edit_apply',previewId,confirmar:true
      });
    },
  },
  listar_anuncios: {
    description:'Consultar anúncios reais no Bling por canal, inclusive códigos MLB, títulos, preços e situação; também retorna rascunhos da Gestão. Leitura apenas, sem publicar ou editar.',
    schema:properties({}),readOnly:true,
    action:async(_,t)=>{
      const [local,remote]=await Promise.allSettled([
        requestAdmin('admin-marketplace-listings',t),
        requestAdmin('admin-marketplace-channels',t),
      ]);
      if(local.status==='rejected')throw local.reason;
      const outside=remote.status==='fulfilled' ? remote.value as Record<string,unknown> : {};
      return {
        ...local.value as Record<string,unknown>,
        anunciosBling: Array.isArray(outside.ads) ? outside.ads : [],
        leituraExternaConfirmada:outside.adsAvailable===true,
        diagnosticoExterno:typeof outside.adsMessage==='string'?outside.adsMessage:'Não foi possível consultar os anúncios externos.',
        canaisBling: Array.isArray(outside.channels)?outside.channels:[],
        shopeeBling: outside.shopeeBling ?? null,
      };
    },
  },
  shopee_status_bling: {
    description:'Verificar acesso à Shopee 02 pela integração oficial do Bling. Consulta real de anúncios, categorias, vínculos e pedidos, somente leitura. Não confundir canal autorizado com permissão de publicação.',
    schema:properties({}),readOnly:true,openWorld:true,
    action:(_,t)=>requestAdmin('admin-marketplace-channels',t,{mode:'shopee_status'}),
  },
  shopee_listar_anuncios_bling: {
    description:'Listar anúncios da Shopee 02 no Bling com paginação, situação 1 publicado, 2 rascunho, 3 problema ou 4 pausado. Sem publicação, edição ou exclusão; available=false indica leitura não confirmada.',
    schema:properties({page:{type:'integer',minimum:1,maximum:500},limit:{type:'integer',minimum:1,maximum:100},situation:{type:'integer',enum:[1,2,3,4]},productId:S.str('ID numérico do produto Bling (opcional)',19)}),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('admin-marketplace-channels',t,{mode:'shopee_ads',...jsonParams(a,['page','limit','situation','productId'])}),
  },
  shopee_listar_categorias_bling: {
    description:'Consultar categorias Shopee pelo Bling, sem inventar IDs. Informe parentId para navegar em uma categoria. Se a API não confirmar acesso, informe a limitação.',
    schema:properties({parentId:S.str('ID da categoria pai previamente consultada (opcional)',19)}),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('admin-marketplace-channels',t,{mode:'shopee_categories',...jsonParams(a,['parentId'])}),
  },
  shopee_listar_vinculos_categorias_bling: {
    description:'Consultar apenas vínculos existentes de categorias do Bling com Shopee 02; não confundir com árvore completa do marketplace. Útil quando a rota de categorias de anúncios não está disponível.',
    schema:properties({page:{type:'integer',minimum:1,maximum:500},limit:{type:'integer',minimum:1,maximum:100},categoryId:S.str('ID de categoria do produto no Bling (opcional)',19)}),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('admin-marketplace-channels',t,{mode:'shopee_category_links',...jsonParams(a,['page','limit','categoryId'])}),
  },
  shopee_listar_vinculos_bling: {
    description:'Consultar vínculos de produtos com Shopee 02 no Bling, para identificar códigos externos, preços por loja e evitar duplicidades. Não cria ou altera vínculo, preço ou estoque.',
    schema:properties({page:{type:'integer',minimum:1,maximum:500},limit:{type:'integer',minimum:1,maximum:100},productId:S.str('ID numérico do produto Bling (opcional)',19)}),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('admin-marketplace-channels',t,{mode:'shopee_links',...jsonParams(a,['page','limit','productId'])}),
  },
  shopee_listar_pedidos_bling: {
    description:'Consultar pedidos importados da Shopee 02 no Bling, por data e página. Retorna situação, referências e total, sem dados pessoais do comprador. Não cria ou modifica pedidos.',
    schema:properties({page:{type:'integer',minimum:1,maximum:500},limit:{type:'integer',minimum:1,maximum:100},startDate:S.str('Data inicial YYYY-MM-DD (opcional)',10),endDate:S.str('Data final YYYY-MM-DD (opcional)',10)}),readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('admin-marketplace-channels',t,{mode:'shopee_orders',...jsonParams(a,['page','limit','startDate','endDate'])}),
  },
  verificar_canais_bling: {
    description:'Verificar canais Mercado Livre/Shopee no Bling, incluindo as consultas Shopee 02 de anúncios, categorias, vínculos e pedidos; presença do canal não comprova publicação.',
    schema:properties({}),readOnly:true,
    action:(_,t)=>requestAdmin('admin-marketplace-channels',t,{probeShopee:true}),
  },

  listar_anuncios_bling: {
    description:'Consultar somente leitura os anúncios do Bling. Em caso de erro no endpoint oficial, informa claramente que a leitura externa não foi confirmada; nunca inventa publicações.',
    schema:properties({}),readOnly:true,
    action:(_,t)=>requestAdmin('admin-marketplace-channels',t),
  },
  vincular_anuncio_existente: {
    description:'Registrar para acompanhamento um código MLB que já existe no Mercado Livre e conferir o SKU contra o Bling. Não publica, não modifica o anúncio externo, não altera estoque e não comprova situação externa.',
    schema:properties({
      confirmar:S.bool('Confirmação explícita do administrador para salvar o vínculo local'),
      blingId:S.str('ID do produto principal Bling',19),
      sku:S.str('SKU exato do anúncio real, deve pertencer ao produto/variação',120),
      externalListingId:S.str('Código MLB do anúncio que já existe',40),
    },['confirmar','blingId','sku','externalListingId']),
    action:(a,t)=>{yes(a);validBlingId(a.blingId);
      const external=requiredText(a,'externalListingId',40).toUpperCase();
      if(!/^MLB[0-9]{8,16}$/.test(external))throw Error('Código MLB inválido.');
      return requestAdmin('admin-marketplace-listings',t,undefined,{
        action:'link',confirmar:true,marketplace:'mercado_livre',
        blingId:a.blingId,sku:requiredText(a,'sku',120),externalListingId:external,
      });
    },
  },
  auditar_catalogo: {
    description:'Identificar pendências de SKU, fotos, categorias e variações da loja.',
    schema:properties({}),readOnly:true,
    action:(_,t)=>requestAdmin('admin-catalog-audit',t),
  },
  cadastrar_produto: {
    description:'Cadastrar produto físico real no BLING pela mesma função segura da Gestão. Requer confirmação prévia do administrador e UUID de idempotência. Reutilize a chave somente com os mesmos dados; se corrigir uma validação rejeitada antes do envio, use um novo UUID. Se o envio anterior for incerto, consulte o Bling e não repita. Não invente dados fiscais, preços ou estoque.',
    schema:properties({confirmar:S.bool('Confirmação explícita do administrador'),operationKey:S.str('UUID persistente para não duplicar requisição',40),nome:S.str('Nome real',120),sku:S.str('Código único',60),
      preco:S.number('Preço base confirmado em BRL'),marca:S.str('Marca comprovada',100),categoriaId:S.str('Categoria Bling numérica, previamente consultada',19),
      descricaoCurta:S.str('Descrição curta baseada em dados reais',500),descricaoComplementar:S.str('Descrição completa',7000),
      ativo:S.bool('Ativar produto no Bling'),images:S.arr('Até 12 URLs HTTPS das fotos, previamente carregadas'),
      variacoes:S.arr('Variações com nome Tamanho:P;Cor:Preto, SKU e preço válidos'),
      pesoLiquido:{type:'number',minimum:0,description:'Peso líquido real em kg; 150 g = 0,150 kg'},
      pesoBruto:{type:'number',minimum:0,description:'Peso bruto real com embalagem em kg'},
      volumes:{type:'integer',minimum:0,description:'Quantidade real de volumes'},
      gtin:S.str('GTIN/EAN real ou SEM GTIN',14),unidade:S.str('Unidade comercial, ex. UN',6),
      tributacao:properties({ncm:{type:'string',pattern:'^[0-9]{8}$',description:'NCM confirmado de 8 dígitos'},cest:{type:'string',pattern:'^[0-9]{7}$',description:'CEST confirmado de 7 dígitos'},origem:{type:'integer',minimum:0,maximum:8,description:'Código de origem fiscal confirmado'}}),
      dimensoes:properties({largura:{type:'number',minimum:0},altura:{type:'number',minimum:0},profundidade:{type:'number',minimum:0,description:'Comprimento/profundidade'},unidadeMedida:{type:'integer',enum:[1],description:'1 = centímetros; informe todas as medidas ao mudar unidade'}}),
    },['confirmar','operationKey','nome','sku','preco']),
    action:(a,t)=>{yes(a);const key=operationId(a);
      const nome=requiredText(a,'nome',120);const sku=requiredText(a,'sku',60);
      if(nome.trim().length<2)throw new Error('Nome real deve ter no mínimo 2 caracteres.');
      if(typeof a.preco!=='number'||!Number.isFinite(a.preco)||a.preco<0)throw new Error('Informe o preço real confirmado como número maior ou igual a zero.');
      return requestAdmin('admin-product-create',t,undefined,
      {...jsonParams(a,['nome','sku','preco','marca','categoriaId','descricaoCurta','descricaoComplementar','ativo','images','variacoes','gtin','unidade','tributacao','dimensoes','pesoLiquido','pesoBruto','volumes']),nome,sku,operationKey:key});},
  },
  consultar_custo_unitario: {
    description:'Consultar custo unitário privado da Gestão por ID de produto ou variação, sem acessar Bling. null significa não cadastrado; zero é valor explícito. Retorna SKU e revisão de custo.',
    schema:properties({id:S.str('ID Bling de identificação do SKU no catálogo')},['id']),readOnly:true,
    action:(a,t)=>requestAdmin('admin-product-detail',t,{id:validBlingId(a.id),costOnly:1}),
  },
  registrar_custo_unitario: {
    description:'Registrar custo unitário privado da Gestão Anarosa, independente de Bling e Mercado Livre. Consulte consultar_custo_unitario primeiro. Exige confirmação explícita; não altera preço de venda, estoque, fornecedor ou anúncio. Use cada ID de variação.',
    schema:properties({confirmar:S.bool('Confirmação explícita'),blingId:S.str('ID do produto ou variação',19),sku:S.str('SKU exato',160),precoCusto:{type:'number',minimum:0,description:'Custo por unidade em reais, até duas casas decimais'},revision:{type:['string','null'],description:'Revisão de custo consultada; null se não cadastrado'},operationKey:S.str('UUID persistente',40)},['confirmar','blingId','sku','precoCusto','revision','operationKey']),
    action:(a,t)=>{yes(a);operationId(a);return requestAdmin('admin-product-update',t,undefined,{action:'unit_cost',blingId:validBlingId(a.blingId),sku:a.sku,precoCusto:a.precoCusto,revision:a.revision,operationKey:a.operationKey});},
  },
  atualizar_produto: {
    description:'Atualizar somente os campos confirmados de produto existente no Bling, inclusive pesos em kg, dimensões, GTIN e dados fiscais. Para custo privado use registrar_custo_unitario, não esta ferramenta. Consulte detalhar_produto para obter revisão; omita campos inalterados. Não invente NCM, origem, medidas nem estoque. Exige confirmação e UUID de idempotência.',
    schema:properties({confirmar:S.bool('Confirmação explícita'),operationKey:S.str('UUID persistente',40),
      blingId:S.str('ID Bling',19),revision:S.str('Revisão retornada ao consultar cadastro',100),
      nome:S.str('Nome real'),sku:S.str('SKU atual'),preco:S.number('Preço de venda confirmado'),
      descricaoCurta:S.str('Descrição curta',500),descricaoComplementar:S.str('Descrição completa',7000),marca:S.str('Marca',100),
      categoriaId:S.str('Categoria Bling',19),ativo:S.bool('Ativo ou inativo'),
      variacoes:S.arr('Manter todas variações existentes com IDs; desativar em vez de apagar'),
      images:S.arr('URLs HTTPS, não sobrescrever imagens internas do Bling'),
      pesoLiquido:{type:'number',minimum:0,description:'Peso líquido real em kg; 150 g = 0,150 kg'},
      pesoBruto:{type:'number',minimum:0,description:'Peso bruto real com embalagem em kg'},
      volumes:{type:'integer',minimum:0,description:'Quantidade real de volumes'},
      gtin:S.str('GTIN/EAN real ou SEM GTIN',14),unidade:S.str('Unidade comercial, ex. UN',6),
      tributacao:properties({ncm:{type:'string',pattern:'^[0-9]{8}$',description:'NCM confirmado de 8 dígitos'},cest:{type:'string',pattern:'^[0-9]{7}$',description:'CEST confirmado de 7 dígitos'},origem:{type:'integer',minimum:0,maximum:8,description:'Código de origem fiscal confirmado'}}),
      dimensoes:properties({largura:{type:'number',minimum:0},altura:{type:'number',minimum:0},profundidade:{type:'number',minimum:0,description:'Comprimento/profundidade'},unidadeMedida:{type:'integer',enum:[1],description:'1 = centímetros; informe todas as medidas ao mudar unidade'}}),
    },['confirmar','operationKey','blingId','revision']),
    action:(a,t)=>{yes(a);operationId(a);validBlingId(a.blingId);
      return requestAdmin('admin-product-update',t,undefined,
        {...jsonParams(a,['blingId','revision','nome','sku','preco','descricaoCurta','descricaoComplementar','marca','categoriaId','ativo','variacoes','images','gtin','unidade','tributacao','dimensoes','pesoLiquido','pesoBruto','volumes']),operationKey:a.operationKey});},
  },
  ajustar_estoque: {
    description:'Registrar entrada, saída ou balanço por SKU/depósito no Bling e sincronizar saldo. Exige confirmação explícita; nunca definir números presumidos.',
    schema:properties({confirmar:S.bool('Confirmação da movimentação'),operationKey:S.str('UUID idempotente',40),
      blingProductId:S.str('ID do produto ou variação',19),depositoId:S.str('ID do depósito',19),
      operacao:{type:'string',enum:['entrada','saida','balanco']},quantidade:S.number('Quantidade confirmada; balanço é estoque absoluto'),
      observacoes:S.str('Observação',500)},['confirmar','operationKey','blingProductId','depositoId','operacao','quantidade']),
    action:(a,t)=>{yes(a);operationId(a);validBlingId(a.blingProductId);validBlingId(a.depositoId);
      return requestAdmin('admin-stock-adjust',t,undefined,{...jsonParams(a,['blingProductId','depositoId','operacao','quantidade','observacoes']),operationKey:a.operationKey});},
  },
  meta_status: {
    description:'Consultar se a conta de anúncios Meta está autorizada para a ANAROSA; NÃO retorna tokens nem publica nada.',
    schema:properties({}),readOnly:true,
    action:(_a,t)=>requestAdmin('admin-meta-ads',t,{action:'status'}),
  },
  meta_listar_conjuntos: {
    description:'Consultar conjuntos de anúncios disponíveis na conta Meta da ANAROSA. Exige conexão oficial prévia; sem criação.',
    schema:properties({}),readOnly:true,openWorld:true,
    action:(_a,t)=>requestAdmin('admin-meta-ads',t,{action:'adsets'}),
  },
  meta_listar_rascunhos: {
    description:'Listar rascunhos, aprovações e anúncios pausados gerados pela Gestão ANAROSA. Não cria anúncios.',
    schema:properties({}),readOnly:true,
    action:(_a,t)=>requestAdmin('admin-meta-ads',t,{action:'list'}),
  },
  meta_criar_rascunho: {
    description:'Criar ou editar SOMENTE prévia local de anúncio patrocinado Meta para produto real da ANAROSA. Não publica nem ativa orçamento. Título, texto e imagem devem refletir a peça. Exigir confirmação do usuário para salvar.',
    schema:properties({
      confirmar:S.bool('Usuário autorizou salvar este rascunho local'),
      blingId:S.str('ID real do produto do Bling',19),
      title:S.str('Título publicitário com fatos verificados',160),
      primaryText:S.str('Texto principal persuasivo sem inventar características',2200),
      description:S.str('Descrição complementar',500),
      imageUrl:S.str('URL da foto pertencente ao produto; omitir para a primeira',1500),
      adsetId:S.str('ID de conjunto de anúncios da Meta, quando já conectado',19),
      id:S.str('UUID do rascunho existente para revisar',36),
    },['confirmar','blingId']),
    action:(a,t)=>{yes(a);validBlingId(a.blingId);
      return requestAdmin('admin-meta-ads',t,undefined,
        {action:'save',...jsonParams(a,['blingId','title','primaryText','description','imageUrl','adsetId','id'])});},
  },
  meta_aprovar_rascunho: {
    description:'Aprovar explicitamente UMA versão de anúncio Meta após mostrar título, foto, texto, destino e conjunto da Meta ao usuário. Aprovar NÃO publica ou ativa campanha.',
    schema:properties({confirmar:S.bool('Usuário aprovou a prévia EXATA'),
      id:S.str('UUID do anúncio',36),revision:{type:'integer',minimum:1}},['confirmar','id','revision']),
    action:(a,t)=>{yes(a);
      return requestAdmin('admin-meta-ads',t,undefined,{action:'approve',id:requiredText(a,'id',36),revision:a.revision,confirmar:true});},
  },
  meta_publicar_anuncio_pausado: {
    description:'Cria anuncio pago EXTERNAMENTE na conta Meta SEM VEICULAÇÃO (status PAUSED). Requer autorização Meta, conjunto válido, aprovação expressa da versão e nova confirmação do usuário. Não cria, ativa nem altera orçamento de campanha/conjunto. Não repetir após resultado incerto.',
    schema:properties({confirmar:S.bool('Usuário autorizou criar ESTE anúncio PAUSADO na Meta'),
      id:S.str('UUID do anúncio aprovado',36),revision:{type:'integer',minimum:1}},['confirmar','id','revision']),
    openWorld:true,
    action:(a,t)=>{yes(a);
      return requestAdmin('admin-meta-ads',t,undefined,{action:'publish_paused',id:requiredText(a,'id',36),revision:a.revision,confirmar:true});},
  },
  salvar_anuncio: {
    description:'Salvar rascunho, preparar revisão ou atualizar somente condições comerciais de rascunho Mercado Livre. Nenhuma ação publica. Para frete use freeShipping (booleano), logisticType (drop_off, cross_docking ou xd_drop_off), shippingMode me2, saleListingType gold_special (Clássico) ou gold_pro (Premium). Confirme com o vendedor e confira commercialOptions retornado.',
    schema:properties({confirmar:S.bool('Administrador aprovou criação/alteração do rascunho'),
      acao:{type:'string',enum:['save','prepare','update_options']},
      freeShipping:S.bool('Frete grátis explicitamente autorizado pela loja'),
      logisticType:{type:'string',enum:['drop_off','cross_docking','xd_drop_off'],description:'Tipo de logística a ser conferido pela API'},
      shippingMode:{type:'string',enum:['me2']},saleListingType:{type:'string',enum:['gold_special','gold_pro'],description:'Clássico ou Premium'},
      maxSaleFee:{type:'number',minimum:0,description:'Teto de tarifa em BRL aprovado para Premium'},
      dados:S.obj('Objeto com id do rascunho existente, blingId, marketplace=mercado_livre, title, price, categoryExternalId, shippingMode, images, variations, attributes. Também aceita freeShipping, logisticType, saleListingType e maxSaleFee diretamente em dados. Em update_options envie apenas id, blingId, marketplace e opções confirmadas; preserve foto, preço e atributos.')},['confirmar','acao','dados']),
    action:(a,t)=>{yes(a);if(!a.dados||typeof a.dados!=='object'||Array.isArray(a.dados))throw Error('Objeto de anúncio inválido.');
      return requestAdmin('admin-marketplace-listings',t,undefined,{...(a.dados as Args),...jsonParams(a,['freeShipping','logisticType','shippingMode','saleListingType','maxSaleFee']),action:a.acao,confirmar:true});},
  },
  mercadolivre_listar_pendencias_publicacao: {
    description:'Levanta todo o catálogo ativo da Gestão por SKU e identifica vínculos existentes, rascunhos, itens sem rascunho e bloqueados. Não publica. Confira vínculos legados e estoque antes de preparar.',
    schema:properties({}),readOnly:true,openWorld:true,
    action:(_a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'batch_scan'}),
  },
  mercadolivre_preparar_sincronizacao_estoque: {
    description:'Consulta o saldo atual no Bling por SKU vinculado ao anúncio existente e compara com Mercado Livre. Não lança estoque nem edita anúncio. Apenas origem única local, sem Full e sem multi-origem. Exiba saldo anterior, novo saldo e solicite aprovação explícita. Estoque zero pode pausar o anúncio.',
    schema:properties({id:S.str('ID MLB do anúncio existente',30)},['id']),
    readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'stock_sync_prepare',id:requiredText(a,'id',30)}),
  },
  mercadolivre_aplicar_sincronizacao_estoque: {
    description:'Sincroniza o saldo absoluto confirmado pelo Bling para o anúncio existente, exclusivamente após aprovação expressa da prévia exata. Nunca cria entrada de estoque. Não altera fotos, preço ou modalidade. Verifica o resultado oficial; não repetir resposta incerta.',
    schema:properties({id:S.str('ID MLB da prévia',30),approvalToken:S.str('Prova exata da prévia aprovada',90),confirmar:S.bool('Administrador aprovou anúncio e saldo da prévia')},['id','approvalToken','confirmar']),
    openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'stock_sync_apply',id:requiredText(a,'id',30),approvalToken:requiredText(a,'approvalToken',90),confirmar:true});},
  },
  mercadolivre_preparar_lote: {
    description:'Valida em lote rascunhos existentes sem publicar; devolve condições comerciais, estoque, cotação e prova de aprovação por SKU. Informe até 30 IDs únicos; continue os IDs restantes retornados até concluir a prévia. Exiba a lista completa das condições e solicite uma única aprovação explícita do lote.',
    schema:properties({items:{type:'array',minItems:1,maxItems:30,items:properties({listingId:S.str('UUID do rascunho',36)},['listingId'])}},['items']),
    readOnly:true,openWorld:true,
    action:(a,t)=>requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'batch_prepare',items:a.items}),
  },
  mercadolivre_publicar_lote: {
    description:'Publicação real e sequencial de um lote de SKUs após aprovação explícita da prévia completa pelo administrador. Envie os IDs e approvalToken exatos das validações; nunca invente tokens. Continue apenas os IDs restantes com a mesma aprovação, sem repetir confirmações para itens já aprovados. Não repita resultado incerto; reconcilie antes de prosseguir. Produto criado mas pausado não é ativo.',
    schema:properties({confirmar:S.bool('Administrador aprovou expressamente todos os itens e condições desta prévia'),items:{type:'array',minItems:1,maxItems:30,items:properties({listingId:S.str('UUID exato validado',36),approvalToken:S.str('Prova exata devolvida na prévia',90)},['listingId','approvalToken'])}},['confirmar','items']),
    openWorld:true,
    action:(a,t)=>{yes(a);return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'batch_apply',items:a.items,confirmar:true});},
  },
  solicitar_publicacao_anuncio: {
    description:'Solicitar publicação real ao Mercado Livre, com revisão de categoria, SKU, estoque, imagens, deduplicação e verificação de ID MLB. Requer confirmação administrativa. Não repetir automaticamente após resultado incerto. Para testar sem publicar, use mercadolivre_validar_anuncio.',
    schema:properties({confirmar:S.bool('Administrador autorizou publicar'),dados:S.obj('Dados e ID do anúncio preparados; dryRun:true executa apenas a validação.')},['confirmar','dados']),
    action:(a,t)=>{yes(a);if(!a.dados||typeof a.dados!=='object'||Array.isArray(a.dados))throw Error('Anúncio inválido.');
      const args=a.dados as Args;
      // Compatibilidade com sessões MCP que ainda possuem o catálogo anterior de ferramentas.
      // As operações de metadados não podem publicar nem criar tabelas.
      if(args.dryRun===true&&['category_schema','chart_schema','chart_detail','chart_template','chart_search','chart_prepare'].includes(String(args.metadata||''))){
        return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:args.metadata,categoryId:args.categoryExternalId,chartId:args.chartId,gender:args.gender,brand:args.brand,gridType:args.gridType,listingId:args.id,name:args.name,rows:args.rows,measurementType:args.measurementType,measurementSource:args.measurementSource});
      }
      // Compatibilidade com o catálogo MCP anterior: mesma aprovação e mesma prévia imutável.
      if(args.operation==='create_size_chart'){
        if(args.dryRun===true||args.marketplace!=='mercado_livre')throw Error('Confirme a criação definitiva de tabela Mercado Livre.');
        const intentId=requiredText(args,'intentId',40);
        if(!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(intentId))throw Error('ID de prévia inválido.');
        return requestAdmin('mercadolivre-oauth-callback',t,undefined,{action:'chart_create',intentId,confirmar:true});
      }
      return requestAdmin('admin-marketplace-listings',t,undefined,{...args,action:'publish',confirmar:true});},
  },
  gerar_imagem_comercial: {
    description:'Gerar uma imagem de divulgação original via API paga de imagens, somente quando OPENAI_API_KEY estiver configurada no servidor. Limite 3/h; exige aprovação de custo. Salvar no Storage; NÃO associa automaticamente ao produto.',
    schema:properties({confirmar:S.bool('Administrador aprovou geração paga desta imagem'),prompt:S.str('Descrição visual detalhada. Não inventar características de peça real',1500)},['confirmar','prompt']),
    action:generateImage,
  },
  importar_imagem_gerada: {
    description:'Receber foto JÁ criada no ChatGPT ou outra ferramenta, em base64 JPG/PNG/WebP (máximo 3MB), validar pelo backend e guardar no Storage. Não gera imagem aqui; retorno traz URL para usar no cadastro.',
    schema:properties({confirmar:S.bool('Autorização para armazenar foto'),mime:{type:'string',enum:['image/jpeg','image/png','image/webp']},
      base64:S.str('Conteúdo binário base64 da imagem sem prefixo data URI',MAX_INPUT)},['confirmar','mime','base64']),
    action:uploadImage,
  },
  importar_imagem_anexo: {
    description:'Importar uma imagem de anexo já transferida pelo Pollo conectado à ANAROSA, usando o accessURL retornado por upload_attachment. Somente origem e caminho autorizados, JPG/PNG/WebP até 3MB. Requer confirmação. Salva no Storage sem alterar produto ou anúncio. Não aceita caminhos locais, IDs de arquivos ou URLs arbitrárias.',
    schema:properties({confirmar:S.bool('Administrador autorizou armazenar esta imagem'),url:S.str('accessURL exato do anexo retornado pelo Pollo da ANAROSA',1500)},['confirmar','url']),
    action:importAttachmentUrl,
  },
  importar_video_anexo: {
    description:'Importar vídeo MP4 ou WebM até 30 MB de anexo enviado pelo Pollo conectado à ANAROSA. Use o accessURL exato de upload_attachment. Exige confirmação. Não aceita URL arbitrária, caminho local ou ID de arquivo. Retorna URL do Storage, sem alterar produto.',
    schema:properties({confirmar:S.bool('Administrador autorizou o armazenamento'),url:S.str('accessURL do anexo autorizado',1500)},['confirmar','url']),
    action:importVideoAttachment,
  },
  vincular_video_produto: {
    description:'Acrescenta um vídeo já armazenado no bucket autorizado ao produto principal existente. Informe ID Bling e SKU consultados e URL do vídeo. Exige confirmação. Preserva vídeos existentes, evita URL duplicada e limita a 3. Não altera preço, estoque, Bling ou anúncios.',
    schema:properties({confirmar:S.bool('Administrador autorizou vincular este vídeo ao produto'),blingId:S.str('ID numérico do produto principal Bling',19),sku:S.str('SKU confirmado',160),url:S.str('URL HTTPS do vídeo no Storage ANAROSA',1024)},['confirmar','blingId','sku','url']),
    action:attachProductVideo,
  },
  planejar_galeria_produto: {
    description:'Use quando o usuário pedir melhorar/criar fotos de um produto. Padrão 5 imagens individuais por produto/cor; quantidade explícita de 1 a 12 substitui o padrão. Retorna plano para edição visual com referências reais; depois crie as imagens, não apenas o briefing. Não publica nem gera bytes, e não autoriza API paga.',
    schema:properties({produto:S.str('Nome real do produto',120),blingId:S.str('ID confirmado do produto/variação, opcional',19),quantidade:{type:'integer',minimum:1,maximum:12,default:5,description:'Quantidade de imagens finais separadas; omita para usar 5'}}),readOnly:true,
    action:async(a,t)=>{
      const plan=planGallery(a.quantidade);
      if(a.blingId!==undefined){
        const detail=await requestAdmin('admin-product-detail',t,{id:validBlingId(a.blingId)}) as any;
        if(detail.ok!==true||!detail.product)return {ok:false,message:'Produto não confirmado; consulte a referência real antes de criar.'};
        const p=detail.product;
        return {ok:true,produto:p.nome,sku:p.sku,referencias:p.images||[],...plan};
      }
      return {ok:true,produto:toText(a.produto,120)||null,...plan,referencias:'Utilize as imagens reais anexadas ou consultadas na conversa.'};
    },
  },
  sugerir_titulo_e_briefing: {
    description:'Gerar títulos iniciais e briefing de fotos a partir de atributos comprovados. Galeria padrão: 5 fotos individuais, salvo quantidade explícita. Use planejar_galeria_produto e crie as imagens com referências reais. Não inventar materiais, marcas nem características.',
    schema:properties({produto:S.str('Nome real do produto',120),marca:S.str('Marca confirmada',60),
      categoria:S.str('Categoria confirmada',80),cor:S.str('Cor confirmada',40),tamanho:S.str('Tamanho',25),
      diferenciais:S.str('Atributos comerciais confirmados',200)},['produto']),readOnly:true,
    action:async(a)=>{
      const vals=[toText(a.marca,60),requiredText(a,'produto',120),toText(a.cor,40),toText(a.tamanho,25)].filter(Boolean);
      const title=vals.join(' ').replace(/\s+/g,' ').slice(0,120);
      const details=toText(a.diferenciais,200);
      return { title, shorterTitle:title.slice(0,60),
        description:[requiredText(a,'produto',120),details].filter(Boolean).join('. '),
        creativeBrief:'Fotografia comercial realista em fundo neutro da peça ' + title +
          ', com frente, costas e detalhes reais do tecido; não inventar logotipo, estampas ou características não presentes nas fotos fornecidas.',
        galeria:planGallery(),
        notice:'Revisar informações reais e imagens antes de cadastrar. A ferramenta não gera bytes da foto automaticamente.' };
    },
  },
};
const toolIndex = Object.entries(actions).map(([name, t]) => ({
  name, description:t.description, inputSchema:t.schema,
  annotations:{ readOnlyHint:!!t.readOnly, destructiveHint:!t.readOnly, openWorldHint:!!t.openWorld },
}));
const ok = (id: string|number|null|undefined, result: unknown) =>
  new Response(JSON.stringify({jsonrpc:'2.0',id:id??null,result}),{
    headers:{'Content-Type':'application/json','Cache-Control':'no-store'},
  });
const rpcError = (id: string|number|null|undefined, code: number, message: string) =>
  new Response(JSON.stringify({jsonrpc:'2.0',id:id??null,error:{code,message}}),{
    headers:{'Content-Type':'application/json','Cache-Control':'no-store'},
  });

Deno.serve(async (req: Request): Promise<Response> => {
  const url=new URL(req.url);
  const resource=APP_URL + '/functions/v1/anarosa-mcp';
  const metadataUrl=resource + '/oauth-protected-resource';
  // Discovery is public. It NEVER contains user, store or token data.
  if(req.method==='GET' && (url.pathname.endsWith('/oauth-protected-resource') ||
     url.pathname.endsWith('/.well-known/oauth-protected-resource'))) {
    return new Response(JSON.stringify({
      resource, authorization_servers:[APP_URL + '/auth/v1'],
      bearer_methods_supported:['header'],
    }),{headers:{'Content-Type':'application/json','Cache-Control':'public,max-age=300'}});
  }
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:{Allow:'GET,POST,OPTIONS'}});
  if(req.method!=='POST')return failure('Use MCP Streamable HTTP via POST.',405);
  const authHeader=req.headers.get('authorization')||'';
  const token=/^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim();
  if(!token)return mcpAuthFailure('missing_session',metadataUrl);
  let admin;
  try { admin=await requireAdminUser(req,getServiceClient()); }
  catch (error) {
    return mcpAuthFailure(error instanceof AdminAccessError ? error.reason : 'unavailable',metadataUrl);
  }
  const length=Number(req.headers.get('content-length')||0);
  if(length>MAX_INPUT+10000)return failure('Solicitação acima do limite.',413);
  let raw: string;
  try { raw=await req.text(); } catch { return failure('Body inválido.'); }
  if(raw.length>MAX_INPUT+10000)return failure('Body grande demais.',413);
  let data: JsonRpc;
  try { data=JSON.parse(raw); } catch{return rpcError(null,-32700,'JSON inválido.');}
  if(!data||data.jsonrpc!=='2.0'||typeof data.method!=='string')return rpcError(data?.id,-32600,'JSON-RPC inválido.');
  if(data.method==='notifications/initialized'||data.method.startsWith('notifications/'))return new Response(null,{status:202});
  if(data.method==='initialize')return ok(data.id,{
    protocolVersion:'2025-06-18',
    capabilities:{tools:{listChanged:false}},
    serverInfo:{name:'Anarosa Gestao MCP',version:'1.11.0'},
    instructions:'Ferramentas comerciais da Gestão ANAROSA para leitura, cadastro de produtos e categorias, estoque, rascunhos e anúncios. Nunca acesso a código, GitHub, SQL, secrets ou rede arbitrária. Confirmar explicitamente cada edição no Mercado Livre após exibir prévia e conferir versão; publicações em lote exigem uma aprovação expressa de todos os SKUs e condições da prévia validada, e permitem continuar apenas os IDs restantes com a mesma aprovação; nunca executar modificações sem autorização expressa. Publicações reais somente se o canal autorizado confirmar. Para Shopee use as ferramentas shopee_*_bling restritas ao canal Shopee 02; consulte categorias e vínculos antes de preparar rascunhos. Nunca trate uma leitura vazia como prova de publicação ou liberação de escrita. ' + GALLERY_INSTRUCTIONS,
  });
  if(data.method==='ping')return ok(data.id,{});
  if(data.method==='tools/list')return ok(data.id,{tools:toolIndex});
  if(data.method!=='tools/call')return rpcError(data.id,-32601,'Método não disponível.');
  const name=toText(data.params?.name,90),tool=actions[name];
  if(!tool)return rpcError(data.id,-32602,'Ferramenta desconhecida.');
  const args=data.params?.arguments;
  if(args && (typeof args!=='object'||Array.isArray(args)))return rpcError(data.id,-32602,'Argumentos inválidos.');
  const {data:allowed,error:rateError}=await getServiceClient().rpc('rl_check_and_increment',{
    p_bucket:'anarosa-mcp:' + admin.id,p_limit:40,p_window_seconds:60,
  });
  if(rateError||allowed!==true)return ok(data.id,{content:[{type:'text',text:'Limite temporário do MCP. Tente novamente em instantes.'}],isError:true});
  try{
    const result=await tool.action((args||{}) as Args,token);
    return ok(data.id,textTool(result));
  }catch{
    // Evitar vazamento de internals, token ou stack em mensagens MCP.
    return ok(data.id,{content:[{type:'text',text:'Operação não concluída. Confira os campos exigidos e consulte novamente o cadastro antes de repetir uma alteração.'}],isError:true});
  }
});
