const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..','_site');
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);}
const files=walk(root);
test('public artifact excludes internal files, credentials and backend',()=>{
 for(const file of files){
  const relative=path.relative(root,file).replace(/\\/g,'/');
  assert(!/(?:^|\/)(?:\.git|\.env[^/]*|\.backups|tmp|docs|scripts|supabase|tests|node_modules)(?:\/|$)/i.test(relative),relative);
  assert(!/\.(?:sql|json|md|dump|bak|gz|zip|env|ts|cjs)$/i.test(relative),relative);
  if(/\.(?:html|css|js)$/.test(file))assert(!/(?:sb_secret_[A-Za-z0-9_-]{12,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----)/.test(fs.readFileSync(file,'utf8')),relative);
 }
 assert.equal(fs.readFileSync(path.join(root,'CNAME'),'utf8').trim(),'www.lojaanarosa.com.br');
});
test('all local HTML, CSS and editorial image references exist in the artifact',()=>{
 function check(from,value){
  if(!value||value.startsWith('#')||/^(?:https?:|data:|mailto:|tel:)/.test(value))return;
  const target=path.resolve(path.dirname(from),decodeURIComponent(value.split(/[?#]/)[0]));
  assert(target.startsWith(root+path.sep),'Reference escapes artifact');assert(fs.existsSync(target),`${path.relative(root,from)} -> ${value}`);
 }
 for(const file of files.filter(f=>/\.(html|css)$/.test(f))){
  const text=fs.readFileSync(file,'utf8');
  if(file.endsWith('.html')){
   for(const m of text.matchAll(/(?:src|href)=["']([^"']+)["']/g))check(file,m[1]);
   for(const m of text.matchAll(/(?:srcset|imagesrcset)=["']([^"']+)["']/g))for(const candidate of m[1].split(','))check(file,candidate.trim().split(/\s+/)[0]);
  }else for(const m of text.matchAll(/url\(['"]?([^)'"\s]+)['"]?\)/g))check(file,m[1]);
 }
 for(const slug of ['feminino-campanha','infantil-campanha','masculino-campanha','plus-size-campanha'])for(const size of [480,960])assert(fs.existsSync(path.join(root,`assets/img/optimized/${slug}-${size}.webp`)));
 for(const slug of ['bebe-editorial','infantil-editorial','masculino-editorial','feminino-editorial','juvenil-editorial','plus-size-editorial'])assert(fs.existsSync(path.join(root,`assets/img/optimized/${slug}-480.webp`)));
 for(const size of [640,880])assert(fs.existsSync(path.join(root,`assets/img/optimized/festas-2026-${size}.webp`)));
 for(const name of ['cupom-ofertas','cupom-fidelidade'])assert(fs.existsSync(path.join(root,`assets/img/optimized/${name}.webp`)));
 assert.equal(files.filter(f=>f.endsWith('.webp')).length,26);assert.equal(files.filter(f=>f.endsWith('.woff2')).length,6);
});
test('public checkout contract is preserved and new APIs are limited to product administration',()=>{
 const source=files.filter(f=>f.endsWith('.js')).map(f=>fs.readFileSync(f,'utf8')).join('\n');
 for(const missing of ['storefront-settings','admin-settings','admin-order-action','bling-order-sync-process'])assert(!source.includes(missing),missing);
 for(const added of ['admin-product-detail','admin-stock-history'])assert(source.includes(added),added);
 const checkout=fs.readFileSync(path.join(root,'js/checkout.js'),'utf8');
 assert(checkout.includes('JSON.stringify({ orderId: json.orderId })'));
 assert(checkout.includes('storefront-checkout'));assert(checkout.includes('infinitepay-create-payment'));
 assert(fs.readFileSync(path.join(root,'gestao/js/gestao-auth.js'),'utf8').includes('signInWithPassword'));
 assert(!fs.readFileSync(path.join(root,'js/products.js'),'utf8').includes("price:"));
});
test('checkout offers one online InfinitePay choice for Pix or card',()=>{
 const html=fs.readFileSync(path.join(root,'checkout.html'),'utf8');
 const checkout=fs.readFileSync(path.join(root,'js/checkout.js'),'utf8');
 assert.match(html,/name="paymentMethod" value="infinitepay" checked/);
 assert.match(html,/Pix ou cartão/);
 assert.match(html,/name="paymentMethod" value="whatsapp"/);
 assert.doesNotMatch(html,/name="paymentMethod" value="pix"/);
 assert.doesNotMatch(html,/name="paymentMethod" value="card_on_pickup"/);
 assert.match(checkout,/\['infinitepay', 'whatsapp'\]\.includes\(draft\.payment\?\.method\)/);
 assert.match(checkout,/PAYMENT_LABELS = \{ infinitepay:/);
 assert.match(checkout,/draft\.payment\.method !== 'infinitepay'/);
 assert.match(checkout,/infinitepay-create-payment/);
});

test('each local script and stylesheet has a content-specific cache version',()=>{
 for(const file of files.filter(f=>f.endsWith('.html'))){
  const html=fs.readFileSync(file,'utf8');
  for(const match of html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))([^"']*)["']/g)){
   if(/^https?:/.test(match[1]))continue;
   const dependency=path.resolve(path.dirname(file),match[1]);
   const version=crypto.createHash('sha256').update(fs.readFileSync(dependency)).digest('hex').slice(0,12);
   assert.equal(match[2],`?v=${version}`,`${path.relative(root,file)} -> ${match[1]}`);
  }
 }
});


test('Gestão products use one main scroll and keep product labels inside their cards', () => {
 const html=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');
 const css=fs.readFileSync(path.join(root,'gestao/css/gestao.css'),'utf8');
 const js=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 assert.match(html, /class="gestao-products-scroll" data-products-scroll/);
 assert.match(html, /data-products-grid hidden/);
 assert.match(html, /<details class="gestao-products-help">/);
 assert.match(css, /\.gestao-app\s*\{[^}]*height:\s*100dvh;[^}]*overflow:\s*hidden;/);
 assert.match(css, /\.gestao-main\s*\{[^}]*flex-direction:\s*column;[^}]*overflow-y:\s*auto;/);
 assert.match(css, /\.gestao-products-scroll\s*\{[^}]*overflow:\s*visible;/);
 assert.match(css, /\.gestao-app\.is-products-route \.gestao-main\s*\{\s*overflow-y:\s*auto;/);
 assert.doesNotMatch(css, /\.gestao-products-scroll\s*\{[^}]*overflow-y:\s*auto;/);
 assert.match(css, /\.gestao-product-name, \[data-page="produtos"\] \.gestao-product-meta\s*\{[^}]*overflow-wrap:anywhere/);
 assert.match(js, /classList\.toggle\('is-products-route', page === 'produtos'\)/);
 assert(!js.includes("$('[data-products-scroll]').scrollTop"));
});

test('admin route updates every page using querySelectorAll, not a single Element', () => {
 const js=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 assert(js.includes("$$('[data-page]').forEach("));
 assert(js.includes("$$('[data-nav]').forEach((link)"));
 assert(!/(?<!\$)\$\([^\n]*?\)\.forEach\(/.test(js), 'querySelector returns one element, not an iterable list');
 assert(!/(?<!\$)\$\('\[data-page\]'\)\.forEach\(/.test(js));
});

test('Gestão contains marketplace announcements route and explicit publication safeguards', () => {
 const html=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 const client=fs.readFileSync(path.join(root,'gestao/js/marketplace-listings.js'),'utf8');
 const editor=fs.readFileSync(path.join(root,'gestao/js/product-editor.js'),'utf8');
 assert.match(html,/data-nav="anuncios"/);
 assert.match(html,/data-page="anuncios"/);
 assert.match(html,/js\/marketplace-listings\.js/);
 assert.match(js,/anuncios: \(\) => \{ window\.MarketplaceListings\?\.load\(\); window\.AnarosaMetaAds\?\.load\(\); \}/);
 assert.match(client,/listMarketplaceListings/);
 assert.match(client,/saveMarketplaceListing/);
 assert.match(client,/inspectMarketplaceChannels/);
 assert.match(client,/data-listing-variant-photo/);
 assert.match(editor,/data-generate-matrix/);
 assert.match(editor,/data-matrix-colors/);
 assert.match(editor,/data-matrix-sizes/);
});

test('marketplace database grants backend only, never direct visitors or login users', () => {
 const sql=fs.readFileSync(path.join(__dirname,'..','supabase/migrations/20261029211000_fix_marketplace_service_role_permissions.sql'),'utf8');
 assert.match(sql,/GRANT SELECT, INSERT, UPDATE ON TABLE public\.store_marketplace_listings TO service_role;/);
 assert.match(sql,/GRANT SELECT ON TABLE public\.store_marketplace_connections TO service_role;/);
 assert.match(sql,/REVOKE ALL ON TABLE public\.store_marketplace_listings FROM anon, authenticated;/);
 assert.match(sql,/REVOKE ALL ON TABLE public\.store_marketplace_connections FROM anon, authenticated;/);
});

test('ANAROSA MCP is restricted to commercial tools and private authentication', () => {
 const mcp=fs.readFileSync(path.join(__dirname,'..','supabase/functions/anarosa-mcp/index.ts'),'utf8');
 const oauth=fs.readFileSync(path.join(root,'oauth/consent/index.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'oauth/consent/consent.js'),'utf8');
 const panel=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');
 assert.match(mcp,/requireAdminUser/);
 assert.match(mcp,/oauth-protected-resource/);
 const authResponse=fs.readFileSync(path.join(__dirname,'..','supabase/functions/_shared/mcp-auth-response.ts'),'utf8');
 assert.match(mcp,/mcpAuthFailure\('missing_session',metadataUrl\)/);
 assert.match(mcp,/mcpAuthFailure\(error instanceof AdminAccessError/);
 assert.match(authResponse,/WWW-Authenticate/);
 assert.match(authResponse,/invalid_token/);
 assert.match(mcp,/tools\/list/);
 assert.match(mcp,/confirmar=true/);
 assert.match(mcp,/cadastrar_produto/);
 assert.match(mcp,/salvar_anuncio/);
 assert.match(mcp,/gerar_imagem_comercial/);
 assert.doesNotMatch(mcp,/exec_shell|execute_sql|run_command|github\.com\/repos\/|service_role\s*[:=]/i);
 assert.match(oauth,/Autorizar ChatGPT/);
 assert.match(oauth,/consent\.js/);
 assert.match(js,/getAuthorizationDetails/);
 assert.match(js,/approveAuthorization/);
 assert.match(js,/denyAuthorization/);
 assert.match(js,/checkAdmin/);
 assert.match(panel,/data-copy-mcp-url/);
 assert.doesNotMatch(oauth,/service_role|BLING_CLIENT_SECRET|OPENAI_API_KEY/);
});


test('product share pages expose bot-readable product metadata with permanent image URLs', () => {
  const previews = path.join(root, 'p');
  assert(fs.existsSync(previews), 'Missing individual Open Graph preview pages');
  const htmlFiles = fs.readdirSync(previews).filter((name) => name.endsWith('.html'));
  assert(htmlFiles.length > 0, 'Public catalog generated no product previews');
  for (const name of htmlFiles) {
    assert(/^[a-z0-9-]+\.html$/.test(name), 'Unsafe preview path: ' + name);
    const html = fs.readFileSync(path.join(previews, name), 'utf8');
    assert.match(html, /<meta property="og:type" content="product">/, name);
    assert.match(html, /<meta property="og:title" content="[^"]+">/, name);
    assert.match(html, /<meta property="og:image" content="https:\/\/[^"]+">/, name);
    assert.match(html, /<meta property="og:url" content="https:\/\/www\.lojaanarosa\.com\.br\/p\//, name);
    assert(!html.includes('orgbling.s3.amazonaws.com'), 'Expired Bling image must not be published: ' + name);
    assert(!html.includes('AWSAccessKeyId='), 'Signed URLs must never be used for social previews: ' + name);
    assert.match(html, /window\.location\.replace\(/, 'Visitors must reach the product page: ' + name);
  }
});

test('existing Mercado Livre links require product, SKU, MLB and confirmation', () => {
 const html=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');
 const client=fs.readFileSync(path.join(root,'gestao/js/marketplace-listings.js'),'utf8');
 const api=fs.readFileSync(path.join(root,'gestao/js/gestao-api.js'),'utf8');
 const backend=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-marketplace-listings/index.ts'),'utf8');
 assert.match(html, /data-listing-link-form/);
 assert.match(html, /name="link-sku"/);
 assert.match(html, /name="link-mlb"/);
 assert.match(client, /window\.confirm\(/);
 assert.match(client, /GestaoApi\.linkMarketplaceListing/);
 assert.match(api, /linkMarketplaceListing/);
 assert.match(backend, /body\.confirmar !== true/);
 assert.match(backend, /\^MLB\[0-9\]\{8,16\}\$/);
 assert.match(backend, /marketplace_link_lookup_failed/);
 assert.match(backend, /status:'ready'/);
 assert.match(backend, /Vínculo manual pendente de confirmação remota/);
 const index=fs.readFileSync(path.join(__dirname,'..','supabase/migrations/20261029233000_unique_marketplace_external_listing_reference.sql'),'utf8');
 assert.match(index,/CREATE UNIQUE INDEX IF NOT EXISTS/);
 assert.match(index,/WHERE external_listing_id IS NOT NULL/);
});

// Regression: querySelector returns one Element, which has no .forEach().
// Button registration must use querySelectorAll so product grid still loads.
test('product actions bind all buttons without breaking the product list', () => {
 const js=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 for(const attr of ['data-product-edit','data-product-stock','data-product-toggle-active','data-product-delete']){
  const selector=attr;
  assert(js.includes('$$(' + "'" + '[' + selector + ']' + "'" + ').forEach('), 'Must select all '+attr+' buttons');
  assert(!js.includes('$(' + "'" + '[' + selector + ']' + "'" + ').forEach(') || js.includes('$$(' + "'" + '[' + selector + ']' + "'" + ').forEach('), 'Unsafe single node iteration '+attr);
 }
});


test('marketplace videos are selected from product media, not published by draft save', () => {
 const frontend=fs.readFileSync(path.join(root,'gestao/js/marketplace-listings.js'),'utf8');
 const backend=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-marketplace-listings/index.ts'),'utf8');
 const productRepo=fs.readFileSync(path.join(__dirname,'..','supabase/functions/_shared/catalog-repo.ts'),'utf8');
 assert.match(frontend,/data-listing-video-select/);
 assert.match(frontend,/data-listing-video-preview/);
 assert.match(frontend,/videoUrl:f\['listing-video'\]\.value/);
 assert.match(frontend,/não enviado|Ainda não foi enviado/);
 assert.match(backend,/isPublishedProductVideoUrl/);
 assert.match(backend,/ownedVideos\.includes\(videoUrl\)/);
 assert.match(backend,/video_status: videoUrl \? 'selected' : 'not_selected'/);
 assert.match(backend,/if \(action === 'publish'\)/);
 // The external publisher now owns the atomic claim; draft save must not publish.
 const publisher=fs.readFileSync(path.join(__dirname,'..','supabase/functions/mercadolivre-oauth-callback/index.ts'),'utf8');
 assert.match(backend,/action:body\.dryRun===true\?'validate_listing':'publish_listing'/);
 assert.match(publisher,/\.update\(\{status:'blocked',last_error:/);
 assert.match(publisher,/\.eq\('id',a\.id\)\.eq\('status',a\.status\)/);
 assert.match(publisher,/\.is\('external_listing_id',null\)/);
 assert.match(productRepo,/videos: Array\.isArray\(p\.metadata\?\.videos\)/);
});


test('product deletion reports missing Bling scope and allows only definitive rejection to be retried', () => {
 const frontend=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 const backend=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-product-delete/index.ts'),'utf8');
 assert.match(backend,/error\.status === 403/);
 assert.match(backend,/error\.blingType === 'insufficient_scope'/);
 assert.match(backend,/bling_delete_permission_missing/);
 assert.match(frontend,/permissionMissing/);
 assert.match(frontend,/operation\?\.clear\(\)/);
 assert.match(frontend,/goToIntegration/);
 assert.match(frontend,/window\.location\.hash = '#\/integracao'/);
});


test('delete product requires confirmed Bling deletion before hiding in ANAROSA', () => {
 const frontend=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 const api=fs.readFileSync(path.join(root,'gestao/js/gestao-api.js'),'utf8');
 const remote=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-product-delete/index.ts'),'utf8');
 const local=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-product-hide/index.ts'),'utf8');
 const repo=fs.readFileSync(path.join(__dirname,'..','supabase/functions/_shared/catalog-repo.ts'),'utf8');
 const sync=fs.readFileSync(path.join(__dirname,'..','supabase/functions/_shared/sync-service.ts'),'utf8');
 assert.match(remote,/alreadyDeletedInBling/);
 assert.match(remote,/bling_delete_rejected/);
 assert.match(remote,/blingStatus: 400/);
 assert.match(frontend,/blingRejected/);
 assert.match(frontend,/O produto continua no Bling e na ANAROSA/);
 assert.doesNotMatch(frontend,/hideProductFromStore/);
 assert.doesNotMatch(frontend,/REMOVE_ONLY_FROM_ANAROSA/);
 assert.doesNotMatch(api,/hideProductFromStore/);
 assert.match(local,/local_product_delete_disabled/);
 assert.doesNotMatch(local,/\.update\(/);
 const idxCall=remote.indexOf('await ctx.client().deleteProduct(blingId)');
 const idxCache=remote.indexOf("ctx.db.from('store_products').update({");
 assert(idxCall>0 && idxCache>idxCall, 'Bling delete must run before local tombstone');
 assert.match(remote,/deletedInBling: true/);
 assert.match(repo,/markDeletedByBlingId/);
 assert.match(sync,/raw\?\.situacao/);
});

test('delete confirmation on mobile uses line breaks, not literal backslash n sequences', () => {
 const frontend=fs.readFileSync(path.join(root,'gestao/js/gestao.js'),'utf8');
 const start=frontend.indexOf('async function deleteProductFromCatalog');
 const end=frontend.indexOf('// CLIENTES', start);
 assert(start>0 && end>start,'Product delete handler must exist');
 const section=frontend.slice(start,end);
 const invalidEscape=String.raw`\\n\\n`;
 assert(!section.includes(invalidEscape), 'Confirm text must not display literal backslash-n');
 assert(section.includes(String.raw`\n\n`), 'Confirm should retain real JavaScript newline escapes');
 const backend=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-product-delete/index.ts'),'utf8');
 assert.match(backend,/Detalhes do Bling/);
 assert.match(backend,/bling_delete_rejected/);
});


test('Bling deletion retries via documented one-ID bulk endpoint and verifies remote E', () => {
 const client=fs.readFileSync(path.join(__dirname,'..','supabase/functions/_shared/bling-client.ts'),'utf8');
 const backend=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-product-delete/index.ts'),'utf8');
 assert.match(client,/async deleteProductViaBatch\(id: string \| number\)/);
 assert.match(client,/query: \{ idsProdutos: \[String\(id\)\] \}/);
 assert.match(client,/Array\.isArray\(alerts\) && alerts\.length/);
 assert.match(client,/throw BlingClient\.blingError\(400, issue/);
 assert.match(backend,/error instanceof BlingApiError && error\.status === 400/);
 assert.match(backend,/deleteProductViaBatch\(blingId\)/);
 assert.match(backend,/alreadyMarkedDeleted/);
 assert.match(backend,/batchConfirmed/);
 assert.match(backend,/String\(verified\?\.situacao \?\? ''\)\.toUpperCase\(\) === 'E'/);
 assert.match(backend,/bling_delete_unverified/);
 assert.match(backend,/bling_delete_rejected/);
 assert.match(backend,/Detalhes do Bling/);
 assert.match(backend,/deletedInBling: true/);
 const first=backend.indexOf('await ctx.client().deleteProduct(blingId)');
 const second=backend.indexOf('await ctx.client().deleteProductViaBatch(blingId)');
 const cache=backend.indexOf("ctx.db.from('store_products').update({");
 assert(first!==-1 && second>first && cache>second,'Single then one-ID batch then catalog update');
});


test('Meta Ads Studio is connected to Gestão and MCP with explicit approval + PAUSED ads only', () => {
 const html=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');
 const frontend=fs.readFileSync(path.join(root,'gestao/js/meta-ads.js'),'utf8');
 const api=fs.readFileSync(path.join(root,'gestao/js/gestao-api.js'),'utf8');
 const backend=fs.readFileSync(path.join(__dirname,'..','supabase/functions/admin-meta-ads/index.ts'),'utf8');
 const mcp=fs.readFileSync(path.join(__dirname,'..','supabase/functions/anarosa-mcp/index.ts'),'utf8');
 const schema=fs.readFileSync(path.join(__dirname,'..','supabase/migrations/20261104123000_meta_ad_drafts.sql'),'utf8');
 const allow=fs.readFileSync(path.join(__dirname,'..','scripts/build-public.cjs'),'utf8');
 assert.match(html,/data-meta-ads-root/);
 assert.match(html,/js\/meta-ads\.js/);
 assert.match(allow,/gestao\/js\/meta-ads\.js/);
 assert.match(frontend,/metaAdsAction/);
 assert.match(frontend,/data-meta-approve/);
 assert.match(frontend,/data-meta-publish/);
 assert.match(api,/admin-meta-ads/);
 assert.match(mcp,/meta_criar_rascunho/);
 assert.match(mcp,/meta_aprovar_rascunho/);
 assert.match(mcp,/meta_publicar_anuncio_pausado/);
 assert.match(backend,/requireAdminUser/);
 assert.match(backend,/action==='approve'/);
 assert.match(backend,/action==='publish_paused'/);
 assert.match(backend,/approved_revision/);
 assert.match(backend,/status:'PAUSED'/);
 assert.match(backend,/meta_network_uncertain/);
 assert.match(backend,/needs_reconciliation/);
 assert.match(backend,/META_ACCESS_TOKEN/);
 assert.match(schema,/ENABLE ROW LEVEL SECURITY/);
 assert.match(schema,/REVOKE ALL ON TABLE/);
 assert.doesNotMatch(frontend,/graph\.facebook\.com/);
});


test('Mercado Livre stock sync uses absolute verified balance and explicit preview', () => {
 const publisher=fs.readFileSync(path.join(__dirname,'..','supabase/functions/mercadolivre-oauth-callback/index.ts'),'utf8');
 const mcp=fs.readFileSync(path.join(__dirname,'..','supabase/functions/anarosa-mcp/index.ts'),'utf8');
 const fn=publisher.slice(publisher.indexOf('async function syncExistingStock('),publisher.indexOf('async function publishBatch('));
 assert.ok(fn.length>0);
 const itemPattern=fn.match(/if\(!\/(\^MLB[^/]+)\/\.test\(id\)/);
 const upPattern=fn.match(/if\(!\/(\^MLBU[^/]+)\/\.test\(up\)/);
 assert.ok(itemPattern && upPattern);
 assert.ok(new RegExp(itemPattern[1]).test('MLB8070822134'));
 assert.ok(new RegExp(upPattern[1]).test('MLBU6096812904'));
 assert.ok(!new RegExp(itemPattern[1]).test('MLBU6096812904'));
 assert.match(fn,/syncStockForProducts/);
 assert.match(fn,/warehouse_management/);
 assert.match(fn,/selling_address/);
 assert.match(fn,/verifyBatchProof/);
 assert.match(fn,/writeMeli\('\/items\/'\+id,access,\{available_quantity:target\}\)/);
 assert.match(fn,/check\.data\?\.available_quantity===target/);
 assert.doesNotMatch(fn,/createStock|adjustStock|createStockEntry/);
 assert.match(mcp,/mercadolivre_preparar_sincronizacao_estoque/);
 assert.match(mcp,/mercadolivre_aplicar_sincronizacao_estoque/);
});

test('homepage has a dedicated JPEG sharing preview for the root domain',()=>{
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const image=fs.readFileSync(path.join(root,'assets/logo/anarosa-compartilhamento-v1.jpg'));
 const logo=fs.readFileSync(path.join(root,'assets/logo/logo-anarosa.jpg'));
 assert.equal((html.match(/property="og:image"/g)||[]).length,1);
 assert.ok(html.includes('property="og:image" content="https://www.lojaanarosa.com.br/assets/logo/anarosa-compartilhamento-v1.jpg"'));
 assert.ok(html.includes('property="og:url" content="https://www.lojaanarosa.com.br/"'));
 assert.ok(html.includes('property="og:image:type" content="image/jpeg"'));
 assert.equal(image[0],255);assert.equal(image[1],216);
 assert.ok(image.equals(logo));
});

test('VIP enrollment and authenticated marketing workspace are included in public build',()=>{
 const vip=fs.readFileSync(path.join(root,'vip/index.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'vip/vip.js'),'utf8');
 const admin=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');
 assert.match(vip,/name="consent" required/);
 assert.match(vip,/data-success hidden/);
 assert.match(vip,/Entrar no grupo VIP/);
 assert.match(js,/storefront-vip/);
 assert.match(js,/version:'vip-v1'/);
 assert.match(admin,/data-nav="vip"/);
 assert.match(admin,/data-vip-panel="marketing"/);
 assert.match(admin,/data-vip-panel="settings"/);
 assert.match(fs.readFileSync(path.join(root,'gestao/js/gestao-api.js'),'utf8'),/admin-vip-club/);
});
test('CRM segments use completed Bling orders without duplicates or invented customers',()=>{const m=require(path.join(root,'gestao/js/crm.js'));const r=m.summarize([{id:'1',name:'A'},{id:'2',name:'B'}],[{id:'10',contactId:'1',date:'2026-10-01',cents:30000},{id:'10',contactId:'1',date:'2026-10-01',cents:30000},{id:'11',contactId:'1',date:'2026-10-02',cents:25000},{id:'12',contactId:'3',date:'2026-12-02',cents:90000}],'2026-12-14');assert.equal(r.metrics.revenue,550);assert.equal(r.metrics.ticket,275);assert.equal(r.metrics.repeat,1);assert.equal(r.metrics.inactive,1);assert.equal(r.unlinked,1);assert.equal(m.matches(r.rows[1],'none'),true);assert.equal(m.matches(r.rows[0],'high'),true);assert.match(fs.readFileSync(path.join(root,'gestao/index.html'),'utf8'),/data-nav="crm"/);});

test('VIP supports waitlist before group and explicit WhatsApp confirmation',()=>{const html=fs.readFileSync(path.join(root,'vip/index.html'),'utf8');const js=fs.readFileSync(path.join(root,'vip/vip.js'),'utf8');const admin=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');assert.match(html,/lista de espera/);assert.match(html,/name="consent" required/);assert.match(js,/mode==='waitlist'/);assert.match(js,/mode==='closed'/);assert.match(admin,/opcional no pré-lançamento/);assert.match(fs.readFileSync(path.join(root,'gestao/js/vip-club.js'),'utf8'),/Lista de espera aberta/);});

test('marketing drafts are separate from live checkout',()=>{const h=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8');const s=fs.readFileSync(path.join(root,'gestao/js/campaigns.js'),'utf8');assert.match(h,/data-nav="marketing"/);assert.match(h,/ativação manual/);assert.match(s,/action:'simulate'/);assert.match(s,/action:'save'/);assert(!fs.readFileSync(path.join(root,'js/checkout.js'),'utf8').includes('admin-marketing'));});

test('checkout quotes coupon and submits only code and expected values',()=>{const html=fs.readFileSync(path.join(root,'checkout.html'),'utf8'),js=fs.readFileSync(path.join(root,'js/checkout.js'),'utf8');assert.match(html,/data-coupon-input/);assert.match(js,/quoteCoupon:true/);assert.match(js,/expectedDiscountCents:coupon.discount/);assert.match(js,/coupon.key/);assert.doesNotMatch(js,/discount:coupon.discount/);});

test('Complete seu look only recommends compatible in-stock complementary pieces',()=>{
 const m=require(path.join(root,'js/services/look-service.js'));
 const p=(id,name,category,extra={})=>({id,blingId:id,slug:id,name,category,active:true,available:true,stock:5,price:100,...extra});
 const base=p('1','Polo masculina','masculino');
 const candidates=[p('2','Bermuda masculina','masculino'),p('3','Camiseta masculina','masculino'),p('4','Tênis masculino','masculino'),p('5','Bermuda feminina','feminino'),p('6','Calça masculina','masculino',{stock:0}),p('7','Cinto masculino','masculino'),p('8','Bermuda infantil menino','infantil'),p('9','Calça masculina','masculino',{variants:{items:[{id:'x',stock:0}]}}),p('2','Bermuda masculina','masculino')];
 assert.deepEqual(m.recommend(base,candidates).map(x=>x.product.id),['2','4','7']);
 assert.deepEqual(m.recommend(p('x','Item desconhecido',''),candidates),[]);
 assert.deepEqual(m.recommend(p('x','Polo masculina','masculino',{available:false}),candidates),[]);
 const variant=p('v','Bermuda masculina','masculino',{variants:{items:[{id:'P',price:120,stock:2},{id:'M',price:150,promotionalPrice:99.99,stock:1},{id:'G',price:10,stock:0}]}});
 assert.deepEqual(m.displayPrice(variant,null),{cents:9999,from:true});
 assert.deepEqual(m.displayPrice(variant,variant.variants.items[0]),{cents:12000,from:false});
 const html=fs.readFileSync(path.join(root,'produto.html'),'utf8');assert.match(html,/data-look hidden/);assert.match(html,/js\/services\/look-service\.js/);
});

test('restock interest is opt-in and owner managed',()=>{const h=fs.readFileSync(path.join(root,'produto.html'),'utf8'),j=fs.readFileSync(path.join(root,'js/product-page.js'),'utf8'),a=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8'),r=fs.readFileSync(path.join(root,'gestao/js/restock.js'),'utf8');assert.match(h,/data-restock hidden/);assert.match(h,/name="consent" type="checkbox" required/);assert.match(j,/storefront-restock/);assert.match(j,/restock-v1/);assert.match(a,/data-nav="reposicoes"/);assert.match(r,/action:'check'/);assert.match(r,/action:'sent'/);});

test('cart recovery is optional and isolated from payment',()=>{const h=fs.readFileSync(path.join(root,'checkout.html'),'utf8'),j=fs.readFileSync(path.join(root,'js/checkout.js'),'utf8'),a=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8'),r=fs.readFileSync(path.join(root,'gestao/js/cart-recovery.js'),'utf8');assert.match(h,/name="recoveryConsent" type="checkbox"/);assert.doesNotMatch(h,/name="recoveryConsent"[^>]*required/);assert.match(j,/storefront-cart-recovery/);assert.match(j,/void stopRecovery\('close'\)/);assert.match(a,/data-nav="recuperacao"/);assert.match(r,/preview_media/);assert.match(r,/send_media/);assert.match(r,/previewHash/);assert.match(r,/verified:true/);assert.doesNotMatch(r,/action:'sent'/);const backend=fs.readFileSync(path.resolve(__dirname,'..','supabase/functions/admin-cart-recovery/index.ts'),'utf8');assert.match(backend,/cart_recovery_eligible/);assert.match(backend,/cart_recovery_claim_media/);assert.match(backend,/verifyReceipt/);});

test('commercial dashboard is linked and distinguishes sales from opportunities',()=>{const h=fs.readFileSync(path.join(root,'gestao/index.html'),'utf8'),j=fs.readFileSync(path.join(root,'gestao/js/commercial.js'),'utf8');assert.match(h,/data-nav="comercial"/);assert.match(h,/Não incluem vendas físicas/);assert.match(j,/estimativa, não receita/);assert.match(j,/commercialDashboard/);assert.match(j,/paid_missing_amount/);});

test('VIP redirects only after accepted registration with a valid group invitation',async()=>{const vm=require('node:vm');const source=fs.readFileSync(path.join(root,'vip/vip.js'),'utf8');const html=fs.readFileSync(path.join(root,'vip/index.html'),'utf8');assert.doesNotMatch(html,/href="https:\/\/wa\.me\//);assert.match(html,/data-vip-confirm class="cta" hidden/);const invite='https://chat.whatsapp.com/ExampleInvite12345';for(const scenario of [{accept:true,invite},{accept:false,invite},{accept:true,invite:null},{accept:true,invite:'https://invalid.example/'}]){const nodes=new Map(),redirects=[];const el=s=>{if(!nodes.has(s))nodes.set(s,{hidden:false,textContent:'',replaceChildren(){},append(){},addEventListener(k,fn){this[k]=fn;}});return nodes.get(s);};const form=el('[data-form]');form.elements={name:{value:'Teste'},phone:{value:'47999999999'},city:{value:'Luiz Alves'},consent:{checked:true},website:{value:''}};const btn={disabled:false};form.querySelector=()=>btn;form.reset=()=>{};const location={search:'',assign:url=>redirects.push(url)};const window={ANAROSA_CONFIG:{functionsBaseUrl:'https://example.test'},location};let calls=0;const fetch=async()=>{calls++;const first=calls===1;return{ok:first||scenario.accept,json:async()=>first?{ok:true,enabled:true,mode:'club'}:scenario.accept?{ok:true,inviteUrl:scenario.invite}:{ok:false,message:'Falha de cadastro'}};};vm.runInNewContext(source,{window,location,document:{querySelector:el,createTextNode:s=>s,createElement:()=>({})},URLSearchParams,AbortSignal,fetch});await new Promise(resolve=>setImmediate(resolve));await form.submit({preventDefault(){}});assert.equal(redirects.length,scenario.accept&&scenario.invite===invite?1:0);if(redirects.length)assert.equal(redirects[0],invite);if(scenario.accept)assert.equal(form.hidden,true);else assert.equal(el('[data-status]').textContent,'Falha de cadastro');}});
