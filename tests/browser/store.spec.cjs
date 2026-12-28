const { test, expect } = require('./isolated-test.cjs');
const settings = {
  name: 'Anarosa',
  whatsapp: '554730911041',
  pickupAddress: 'Endereço de teste isolado',
  instagram: 'https://www.instagram.com/anarosatextil/',
  deliveryMethods: ['pickup', 'delivery'],
  paymentMethods: ['pix', 'whatsapp', 'card_on_pickup'],
  deliveryPricing: 'quote',
  deliveryPrice: 0,
  pixDiscountPercent: 0,
};
const product = {
  id: 'p1',
  blingId: '101',
  name: 'Bermuda de teste',
  slug: 'bermuda-teste',
  price: 100,
  images: [{ url: '/assets/products/placeholder.svg' }, { url: '/assets/products/placeholder.svg?view=costas' }],
  description: 'Composição e medidas informadas pelo fornecedor.',
  category: { slug: 'bermudas', name: 'Bermudas' },
  stock: 2,
  available: true,
  variants: [{
    id: 'v1',
    blingId: '201',
    sku: 'TEST-P',
    name: 'Tamanho:P',
    size: 'P',
    price: 100,
    stock: 0,
    available: false,
  }, {
    id: 'v2',
    blingId: '202',
    sku: 'TEST-M',
    name: 'Tamanho:M',
    size: 'M',
    price: 110,
    stock: 2,
    available: true,
  }],
};
test.beforeEach(async ({ page }) => {
  await page.route('**/fonts.googleapis.com/**', (r) => r.abort());
  await page.route('**/fonts.gstatic.com/**', (r) => r.abort());
  await page.route('**/functions/v1/**', (r) => {
    const path = new URL(r.request().url()).pathname.split('/').pop();
    const data = path === 'storefront-settings'
      ? { ok: true, settings }
      : path === 'storefront-products'
      ? { ok: true, items: [product], total: 1 }
      : path === 'storefront-product'
      ? { ok: true, product }
      : path === 'storefront-order-status'
      ? { ok: true, uiStatus: 'ainda_nao_confirmado', total: 110, payment: {}, deliveryMethod: 'pickup' }
      : { ok: false };
    return r.fulfill({ json: data });
  });
});
test('product card opens a dedicated page, variant stock blocks P and cart persists', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.product-card').first();
  await expect(card).toBeVisible();
  await expect(card.locator('.product-card-media')).toBeVisible();
  await expect(card.locator('.product-info')).toBeVisible();
  await expect(card.locator('.product-card-link')).toHaveAttribute('href', /produto\.html\?slug=bermuda-teste/);
  await card.locator('[data-product-detail]').click();
  await expect(page).toHaveURL(/produto\.html\?slug=bermuda-teste/);
  await expect(page.locator('[data-title]')).toHaveText('Bermuda de teste');
  await expect(page.locator('[data-product-content]')).toBeVisible();
  await expect(page.locator('[data-variant="v1"]')).toBeDisabled();
  await expect(page.locator('[data-add-cart]')).toBeDisabled();
  await page.locator('[data-variant="v2"]').click();
  await expect(page.locator('[data-price]')).toContainText('110,00');
  await expect(page.locator('[data-availability]')).toContainText('2 unidades disponíveis');
  await page.locator('[data-add-cart]').click();
  await expect(page.locator('[data-cart-drawer]')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('anarosa_cart_v2'))[0].variantBlingId)).toBe('202');
  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('anarosa_cart_v2'))[0].quantity)).toBe(1);
  await page.locator('[data-cart-toggle]').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-cart-drawer]')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('product page exposes all photos, description, share and WhatsApp link', async ({ page }) => {
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-description]')).toContainText('Composição e medidas');
  await expect(page.locator('[data-main-image]')).toBeVisible();
  await expect(page.locator('[data-thumbnail]')).toHaveCount(2);
  await page.locator('[data-gallery-next]').click();
  await expect(page.locator('[data-image-count]')).toHaveText('2 / 2');
  await page.locator('[data-thumbnail="0"]').click();
  await expect(page.locator('[data-image-count]')).toHaveText('1 / 2');
  await expect(page.locator('[data-whatsapp]')).toHaveAttribute('href', /wa\.me\/\d+\?text=/);
  await expect(page.locator('[data-share]')).toBeVisible();
  await page.locator('[data-zoom]').click();
  await expect(page.locator('[data-lightbox]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-lightbox]')).toBeHidden();
});

test('recommendations exclude size records and keep each different product only once', async ({ page }) => {
  const childProducts = product.variants.map((v) => ({
    ...product, id: 'child-' + v.id, blingId: v.blingId, sku: v.sku,
    name: 'Bermuda de teste Tamanho:' + v.size,
    slug: 'bermuda-teste-' + v.size.toLowerCase(), stock: v.stock, available: v.available, variants: [],
  }));
  const otherParent = {
    ...product, id: 'p2', blingId: '301', sku: 'OUTRA',
    name: 'Outra bermuda', slug: 'outra-bermuda', stock: 3,
    variants: [{ id: 'v3', blingId: '302', sku: 'OUTRA-G', name: 'Tamanho:G', size: 'G', price: 90, stock: 3, available: true }],
  };
  const otherChild = {
    ...otherParent, id: 'child-other', blingId: '302', sku: 'OUTRA-G',
    name: 'Outra bermuda Tamanho:G', slug: 'outra-bermuda-g', variants: [],
  };
  const items = [...childProducts, otherChild, otherParent, product];
  await page.route('**/storefront-products?*', (r) => r.fulfill({ json: { ok: true, items, total: items.length } }));
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-related-grid] .pdp-related-item')).toHaveCount(1);
  await expect(page.locator('[data-related-grid] .pdp-related-item')).toHaveAttribute('href', /slug=outra-bermuda$/);
  await expect(page.locator('[data-related-grid]')).not.toContainText('Tamanho:');
});

test('recommendations section disappears if API only returns current product and its sizes', async ({ page }) => {
  const items = [
    ...product.variants.map((v) => ({
      ...product, id: 'child-' + v.id, blingId: v.blingId, sku: v.sku,
      name: 'Bermuda de teste Tamanho:' + v.size,
      slug: 'bermuda-teste-' + v.size.toLowerCase(), variants: [],
    })), product,
  ];
  await page.route('**/storefront-products?*', (r) => r.fulfill({ json: { ok: true, items, total: items.length } }));
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-related]')).toBeHidden();
  await expect(page.locator('[data-related-grid] .pdp-related-item')).toHaveCount(0);
});

test('catalog failure shows an error and no demo product', async ({ page }) => {
  await page.route('**/storefront-products?*', (r) => r.fulfill({ status: 503, json: { ok: false } }));
  await page.goto('/');
  await expect(page.locator('[data-product-id]')).toHaveCount(0);
  await expect(page.getByText(/Não conseguimos carregar os produtos/).filter({ visible: true }).first())
    .toBeVisible();
});
test('confirmation never trusts paid query parameters', async ({ page }) => {
  await page.goto('/pedido-confirmado.html?token=' + 'a'.repeat(40) + '&paid=true');
  await expect(page.locator('[data-order-title]')).toHaveText('Pagamento ainda não confirmado');
});
test('cart requires a valid variation and cannot add zero-stock items', async ({ page }) => {
  await page.goto('/');
  const value = await page.evaluate((p) => {
    const c = AnarosaCart.createCartService();
    c.clear();
    const normalized = { ...p, variants: { items: p.variants } };
    c.addItem(normalized, null, 1);
    c.addItem(normalized, p.variants[0], 1);
    return c.getCount();
  }, product);
  expect(value).toBe(0);
});

test('compact storefront keeps variant cards short and mobile filters accessible', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  const extra = {...product,id:'simple-compact',blingId:'9200',slug:'peca-simples',name:'Peça simples',variants:[]};
  const many = {...product,variants:Array.from({length:8},(_,i)=>({id:'many-'+i,blingId:String(9300+i),sku:'MANY-'+i,size:String(i+30),color:'Branco e Bege',price:110,stock:2,available:true}))};
  await page.route('**/storefront-products?*',r=>r.fulfill({json:{ok:true,items:[many,extra],total:2}}));
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(2);
  await expect(page.locator('.product-card [data-card-variant]')).toHaveCount(0);
  const heights=await page.locator('.product-card').evaluateAll(cards=>cards.map(c=>c.getBoundingClientRect().height));
  expect(Math.abs(heights[0]-heights[1])).toBeLessThanOrEqual(1);
  expect(heights[0]).toBeLessThan(380);
  await expect(page.locator('[data-filter-category]')).toBeHidden();
  await page.locator('[data-filter-toggle]').click();
  await expect(page.locator('[data-filter-category]')).toBeVisible();
  await expect(page.locator('[data-filter-toggle]')).toHaveAttribute('aria-expanded','true');
  await page.locator('[data-filter-toggle]').click();
  await expect(page.locator('[data-filter-category]')).toBeHidden();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('compact product page retains original purchase options and shared favorites', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-product-content]')).toBeVisible();
  await expect(page.locator('[data-add-cart]')).toBeDisabled();
  await expect(page.locator('[data-add-cart-label]')).toHaveText('Adicionar ao carrinho');
  await expect(page.locator('.pdp-main-favorite')).toBeVisible();
  await page.locator('.pdp-main-favorite').click();
  await expect(page.locator('.pdp-main-favorite')).toHaveAttribute('aria-pressed','true');
  await page.reload();
  await expect(page.locator('.pdp-main-favorite')).toHaveAttribute('aria-pressed','true');
  await page.locator('.pdp-main-favorite').click();
  await page.locator('[data-variant="v2"]').click();
  await expect(page.locator('[data-availability]')).toContainText('2 unidades disponíveis');
  await expect(page.locator('[data-add-cart]')).toBeEnabled();
  await expect(page.locator('.pdp-accordion')).toHaveCount(4);
  await expect(page.locator('.pdp-accordion[open]')).toHaveCount(1);
  await expect(page.locator('[data-description]')).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('product accordion titles remain horizontal in both expanded and collapsed states', async ({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-product-content]')).toBeVisible();
  for(const panel of await page.locator('.pdp-accordion').all()){
    const summary=panel.locator('summary');
    const label=summary.locator('.pdp-accordion-label');
    const chevron=summary.locator('.pdp-accordion-chevron');
    for(const open of [false,true]){
      if(await panel.evaluate(el=>el.open)!==open)await summary.click();
      await expect(label).toHaveCSS('transform','none');
      await expect(chevron).toHaveCSS('transform',open?'matrix(-1, 0, 0, -1, 0, 0)':'none');
      const contained=await label.evaluate(el=>{
        const r=el.getBoundingClientRect(),s=el.parentElement.getBoundingClientRect();
        return r.top>=s.top-1&&r.bottom<=s.bottom+1&&r.left>=s.left-1&&r.right<=s.right+1;
      });
      expect(contained).toBe(true);
    }
  }
});

test('compact checkout shows estimated subtotal and keeps mobile step navigation intact',async({page})=>{
 await page.setViewportSize({width:360,height:800});
 await page.goto('/');
 await page.evaluate(()=>AnarosaCart.createCartService().addItem({id:'compact-checkout-fixture',blingId:'9901',slug:'peca-teste',sku:'TEST',name:'Peça de teste para checkout',price:85.9,available:true,stock:3,image:'/assets/products/placeholder.svg'},null,1));
 await page.goto('/checkout.html');
 await expect(page.locator('[data-checkout-subtotal]')).toContainText('85,90');
 await expect(page.locator('[data-checkout-item-count]')).toHaveText('(1 item)');
 await page.locator('[data-qty-inc]').click();
 await expect(page.locator('[data-checkout-subtotal]')).toContainText('171,80');
 await page.locator('[data-qty-dec]').click();
 await page.locator('[data-next="cart"]').click();
 await expect(page.locator('[data-step-indicator="customer"]')).toHaveAttribute('aria-current','step');
 await expect(page.locator('[data-panel="customer"]')).toBeVisible();
 await expect(page.locator('[name="document"]')).toBeVisible();
 await page.locator('[data-next="customer"]').click();
 await expect(page.locator('[data-form-error="customer"]')).toBeVisible();
 await page.locator('[name="name"]').fill('Cliente teste');
 await page.locator('[name="phone"]').fill('47999990000');
 await page.locator('[data-next="customer"]').click();
 await expect(page.locator('[data-panel="delivery"]')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('video products use a catalog cover and first gallery media while keeping every photo',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  const withVideo={...product,videos:['https://example.invalid/fixture.mp4']};
  await page.route('**/functions/v1/storefront-products?*',r=>r.fulfill({json:{ok:true,items:[withVideo],total:1}}));
  await page.route('**/functions/v1/storefront-product?*',r=>r.fulfill({json:{ok:true,product:withVideo}}));
  await page.goto('/');
  const card=page.locator('.product-card').first();
  await expect(card.locator('[data-cover-video]')).toHaveCount(1);
  await expect(card.locator('.video-cover-label')).toHaveText('▶ Vídeo');
  await expect(card.locator('.product-image')).toBeVisible();
  await card.locator('[data-product-detail]').click();
  await expect(page.locator('[data-main-video]')).toBeVisible();
  await expect(page.locator('[data-image-count]')).toHaveText('1 / 3');
  await expect(page.locator('[data-thumbnail]')).toHaveCount(3);
  await expect(page.locator('[data-product-videos]')).toHaveCount(0);
  await page.locator('[data-gallery-next]').click();
  await expect(page.locator('[data-main-image]')).toBeVisible();
  await expect(page.locator('[data-main-video]')).toBeHidden();
  await expect(page.locator('[data-image-count]')).toHaveText('2 / 3');
  await page.locator('[data-variant="v2"]').click();
  await expect(page.locator('[data-add-cart]')).toBeEnabled();
});

test('size choices contain no price and update the main price for the selected color and size',async({page})=>{
  const fixture={...product,variants:[
    {...product.variants[0],color:'Branca'},
    {...product.variants[1],color:'Branca'},
    {...product.variants[1],id:'v3',blingId:'203',sku:'TEST-BLACK-M',color:'Preta',price:125}
  ]};
  await page.route('**/functions/v1/storefront-product?*',r=>r.fulfill({json:{ok:true,product:fixture}}));
  await page.setViewportSize({width:360,height:800});
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-option-heading]')).toHaveText('Escolha o tamanho');
  await expect(page.locator('[data-variant="v1"]')).toHaveText('P');
  await expect(page.locator('[data-variant="v1"]')).toBeDisabled();
  await expect(page.locator('[data-variant="v2"]')).toHaveText('M');
  await expect(page.locator('[data-variant="v3"]')).toHaveText('M');
  await expect(page.locator('.pdp-variant-color')).toHaveText(['Cor: Branca','Cor: Preta']);
  await page.locator('[data-variant="v2"]').click();
  await expect(page.locator('[data-price]')).toContainText('110,00');
  await page.locator('[data-variant="v3"]').click();
  await expect(page.locator('[data-price]')).toContainText('125,00');
  await expect(page.locator('[data-variant="v2"]')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('[data-variant="v3"]')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('[data-sku]')).toContainText('TEST-BLACK-M');
  await expect(page.locator('[data-add-cart]')).toBeEnabled();
});

test('catalog survives optional video observer errors',async({page})=>{
  await page.addInitScript(()=>{window.IntersectionObserver=class{constructor(){throw new Error('Optional video observer unavailable');}};});
  const entries=[product,{...product,id:'video-a',blingId:'301',slug:'video-a',videos:['https://example.invalid/a.mp4'],variants:[]},{...product,id:'video-b',blingId:'302',slug:'video-b',videos:['https://example.invalid/b.mp4'],variants:[]}];
  await page.route('**/functions/v1/storefront-products?*',r=>r.fulfill({json:{ok:true,items:entries,total:3}}));
  await page.goto('/');
  await expect(page.locator('.product-card')).toHaveCount(3);
  await expect(page.locator('.catalog-error')).toHaveCount(0);
  await expect(page.locator('[data-filter-count]')).toHaveText('3 peças');
  await expect(page.locator('[data-product-id="video-a"] .product-image')).toBeVisible();
  await expect(page.locator('[data-product-id="video-b"] .product-image')).toBeVisible();
  await expect(page.locator('[data-product-id="video-a"] [data-cover-video]')).toBeHidden();
});


test('selected color and size restrict gallery, thumbnails and cart photo',async({page})=>{
  const white='/assets/products/placeholder.svg?color=white';
  const blue='/assets/products/placeholder.svg?color=blue';
  const blueBack='/assets/products/placeholder.svg?color=blue-back';
  const fixture={...product,images:[white,blue,blueBack],variants:[
    {...product.variants[1],color:'Branca',images:[white]},
    {...product.variants[1],id:'v3',blingId:'203',sku:'BLUE-G',size:'G',color:'Azul',images:[blue,blueBack]},
    {...product.variants[1],id:'v4',blingId:'204',sku:'GRAY-M',color:'Cinza',images:[]}
  ]};
  await page.route('**/functions/v1/storefront-product?*',r=>r.fulfill({json:{ok:true,product:fixture}}));
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-image-count]')).toHaveText('1 / 3');
  await page.locator('[data-variant="v3"]').click();
  await expect(page.locator('[data-main-image]')).toHaveAttribute('src', /color=blue$/);
  await expect(page.locator('[data-image-count]')).toHaveText('1 / 2');
  await expect(page.locator('[data-thumbnail]')).toHaveCount(2);
  await page.locator('[data-gallery-next]').click();
  await expect(page.locator('[data-main-image]')).toHaveAttribute('src', /color=blue-back$/);
  await page.locator('[data-variant="v2"]').click();
  await expect(page.locator('[data-main-image]')).toHaveAttribute('src', /color=white$/);
  await expect(page.locator('[data-image-count]')).toHaveText('1 / 1');
  await expect(page.locator('[data-thumbnail]')).toHaveCount(0);
  await page.locator('[data-variant="v4"]').click();
  await expect(page.locator('[data-main-image]')).toHaveAttribute('src', /placeholder\.svg$/);
  await page.locator('[data-variant="v3"]').click();
  await page.locator('[data-add-cart]').click();
  const line=await page.evaluate(()=>JSON.parse(localStorage.getItem('anarosa_cart_v2'))[0]);
  expect(line.variantBlingId).toBe('203');
  expect(line.image).toContain('color=blue');
});


test('buy now requires an available variation and opens checkout with the selected quantity',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await page.goto('/produto.html?slug=bermuda-teste');
  await expect(page.locator('[data-buy-now]')).toBeDisabled();
  await expect(page.locator('[data-variant="v1"]')).toBeDisabled();
  await page.evaluate(()=>AnarosaCart.createCartService().addItem({id:'previous-pdp-item',blingId:'9909',slug:'peca-anterior',name:'Peça anterior',price:25,available:true,stock:3,image:'/assets/products/placeholder.svg'},null,1));
  await page.reload();
  await page.locator('[data-variant="v2"]').click();
  await expect(page.locator('[data-buy-now]')).toBeEnabled();
  await expect(page.locator('[data-add-cart]')).toBeEnabled();
  await page.locator('[data-quantity-plus]').click();
  await page.locator('[data-buy-now]').click();
  await expect(page).toHaveURL(/checkout\.html$/);
  const lines=await page.evaluate(()=>JSON.parse(localStorage.getItem('anarosa_cart_v2')));
  expect(lines).toHaveLength(2);
  expect(lines.find(i=>i.variantBlingId==='202')).toMatchObject({quantity:2,unitPrice:110});
  expect(lines.find(i=>i.productId==='previous-pdp-item')).toMatchObject({quantity:1});
  await expect(page.locator('[data-checkout-subtotal]')).toContainText('245,00');
});

test('homepage retail banners rotate and link directly to campaigns', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const hero = page.locator('[data-hero-campaign]');
  await expect(hero.getByRole('heading', { name: 'Cupons e ofertas' })).toBeVisible();
  await expect(hero.getByText('EM BREVE · CLUBE VIP')).toBeVisible();
  await expect(hero.locator('[data-offers-cta]')).toHaveAttribute('href', 'vip/');
  await page.clock.runFor(7100);
  await expect(hero.getByRole('heading', { name: 'Natal & Réveillon' })).toBeVisible();
  await expect(hero.locator('.marketplace-holiday-art img')).toBeVisible();
  await page.clock.runFor(7100);
  await expect(hero.getByRole('heading', { name: 'Cupons e ofertas' })).toBeVisible();
  await hero.getByRole('button', { name: 'Pausar rotação do banner' }).click();
  await page.clock.runFor(14000);
  await expect(hero.getByRole('heading', { name: 'Cupons e ofertas' })).toBeVisible();
});
test('VIP coupon checkout sends personal proof and renders eligible discount only',async({page})=>{
 await page.setViewportSize({width:360,height:640});
 const fixture={...product,price:110,stock:2,variants:[]};
 const key='a'.repeat(64);let quoteBody,orderBody;
 await page.route('**/functions/v1/storefront-product?*',r=>r.fulfill({json:{ok:true,product:fixture}}));
 await page.route('**/functions/v1/storefront-checkout',async r=>{
   const b=r.request().postDataJSON();
   if(b.quoteCoupon){quoteBody=b;if(b.vipToken!==key)return r.fulfill({status:422,json:{ok:false,message:'Cupom VIP: informe sua chave pessoal.'}});
     return r.fulfill({json:{ok:true,subtotalCents:11000,eligibleCents:11000,discountCents:1100,totalCents:9900}});}
   orderBody=b;
   return r.fulfill({status:409,json:{ok:false,message:'Pedido de teste bloqueado.'}});
 });
 await page.goto('/');
 await page.evaluate(p=>AnarosaCart.createCartService().addItem(p,null,1),fixture);
 await page.goto('/checkout.html');
 await page.locator('[data-next="cart"]').click();
 await page.locator('[name="name"]').fill('Cliente teste');
 await page.locator('[name="phone"]').fill('47999990000');
 await page.locator('[data-next="customer"]').click();
 await page.locator('[data-next="delivery"]').click();
 await page.locator('input[name="paymentMethod"][value="whatsapp"]').check();
 await page.locator('[data-next="payment"]').click();
 await expect(page.locator('[data-coupon-apply]')).toBeEnabled();
 await expect(page.locator('[data-coupon-input]')).toBeHidden();
 await page.locator('[data-coupon-panel]>summary').click();
 await expect(page.locator('[data-coupon-input]')).toBeVisible();
 await page.locator('[data-coupon-input]').fill('VIP');
 await expect(page.locator('[data-vip-coupon-key]')).toBeVisible();
 await page.locator('[data-coupon-apply]').click();
 await expect(page.locator('[data-coupon-status]')).toContainText('chave pessoal');
 await page.locator('[data-vip-coupon-key]').fill(key);
 await page.locator('[data-coupon-apply]').click();
 await expect(page.locator('[data-review-total]')).toContainText('99,00');
 await expect(page.locator('[data-coupon-panel]')).toBeHidden();
 await expect(page.locator('[data-coupon-savings]')).toBeVisible();
 await expect(page.locator('[data-coupon-applied-code]')).toHaveText('VIP');
 await expect(page.locator('[data-coupon-value]')).toContainText('11,00');
 await page.locator('[data-coupon-remove]').click();
 await expect(page.locator('[data-coupon-savings]')).toBeHidden();
 await expect(page.locator('[data-review-total]')).toContainText('110,00');
 await expect(page.locator('[data-coupon-input]')).toHaveValue('');
 await page.locator('[data-coupon-input]').fill('VIP0101');
 await expect(page.locator('[data-coupon-period]')).toContainText('01/01/2027');
 await expect(page.locator('[data-vip-coupon-key]')).toBeVisible();
 await page.locator('[data-coupon-apply]').click();
 await expect(page.locator('[data-coupon-status]')).toContainText('chave pessoal');
 await page.locator('[data-vip-coupon-key]').fill(key);
 await page.locator('[data-coupon-apply]').click();
 await expect(page.locator('[data-review-total]')).toContainText('99,00');
 expect(quoteBody.vipToken).toBe(key);
 expect(quoteBody.phone).toBe('47999990000');
 await page.locator('[data-confirm-order]').click();
 await expect.poll(()=>orderBody?.vipToken).toBe(key);
 expect(orderBody.expectedDiscountCents).toBe(1100);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
