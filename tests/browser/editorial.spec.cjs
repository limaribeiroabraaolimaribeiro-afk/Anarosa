const { test, expect } = require('./isolated-test.cjs');
const settings = { name:'Anarosa', whatsapp:'554730911041', pickupAddress:'Endereço exclusivamente de teste', deliveryMethods:['pickup','delivery'], paymentMethods:['pix','whatsapp'], deliveryPricing:'quote', deliveryPrice:0, pixDiscountPercent:0 };
const image = { url:'/assets/products/placeholder.svg' };
const female = { id:'editorial-1', blingId:'501', slug:'vestido-feminino-teste', name:'Vestido feminino de teste', price:120, promotionalPrice:100, category:{slug:'feminino',name:'Feminino'}, images:[image,{url:'/assets/products/conjunto-alfaiataria.svg'}], available:true, stock:2, updatedAt:'2026-10-18T12:00:00Z', variants:[{id:'size-p',blingId:'502',name:'Tamanho:P',size:'P',stock:0,available:false,price:100},{id:'size-m',blingId:'503',name:'Tamanho:M',size:'M',stock:2,available:true,price:130}] };
const products = [female,
  {id:'editorial-2',blingId:'601',slug:'camiseta-masculina-teste',name:'Camiseta masculina de teste',price:60,category:{slug:'masculino',name:'Masculino'},images:[image],available:true,stock:2,variants:[]},
  {id:'editorial-3',blingId:'701',slug:'camiseta-infantil-teste',name:'Camiseta infantil de teste',price:80,category:{slug:'infantil',name:'Infantil'},images:[image],available:true,stock:1,variants:[]},
  {id:'editorial-4',blingId:'801',slug:'vestido-plus-size-teste',name:'Vestido plus size de teste',price:200,category:{slug:'plus-size',name:'Plus Size'},images:[image],available:false,stock:0,variants:[]},
  {...female,id:'editorial-child',blingId:'503',slug:'vestido-feminino-m-teste',name:'Vestido feminino Tamanho:M',variants:[],price:130},
];
test.beforeEach(async ({ page }) => {
  await page.route('**/functions/v1/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = name === 'storefront-settings' ? {ok:true,settings}
      : name === 'storefront-products' ? {ok:true,items:products,total:products.length}
      : name === 'storefront-product' ? {ok:true,product:female} : {ok:false};
    return route.fulfill({json:body});
  });
});
test('campaign photos stay editorial and actual variant children do not duplicate cards', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-product-id]')).toHaveCount(4);
  await expect(page.locator('[data-product-id="editorial-child"]')).toHaveCount(0);
  await expect(page.locator('.universe-card img')).toHaveCount(4);
  await expect(page.getByRole('heading',{level:1})).toContainText('Moda que');
  expect(await page.locator('.product-photo img').evaluateAll((imgs) => imgs.every((i) => !i.src.includes('/img/optimized/')))).toBe(true);
  expect(await page.locator('body').innerText()).not.toMatch(/frete gr[aá]tis|sem juros|mais vendidos|cadastre seu e-mail/i);
});

test('missing ERP identifiers never hide unrelated catalog products', async ({ page }) => {
  const parent={...female,blingId:null,variants:female.variants.map(v=>({...v,blingId:null}))};
  const standalone={...products[1],blingId:null};
  await page.route('**/storefront-products?*',r=>r.fulfill({json:{ok:true,items:[parent,standalone],total:2}}));
  await page.goto('/');
  await expect(page.locator('[data-product-id]')).toHaveCount(2);
  await expect(page.locator('[data-product-id="editorial-2"]')).toBeVisible();
});
test('search suggestions support keyboard selection and product links', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-product-id]')).toHaveCount(4);
  const input = page.locator('[data-search-input]');
  await input.fill('camiseta');
  await expect(page.locator('[data-suggestion]')).toHaveCount(2);
  await input.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant','suggestion-0');
  await input.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(/produto=camiseta-masculina-teste/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(input).toBeFocused();
});
test('category, query, availability and sorting remain combined until cleared', async ({ page }) => {
  await page.goto('/');
  if (await page.locator('[data-filter-toggle]').isVisible() && await page.locator('[data-filter-toggle]').getAttribute('aria-expanded') !== 'true') await page.locator('[data-filter-toggle]').click();
  await page.locator('[data-filter-category]').selectOption('universe:masculino');
  await page.locator('[data-search-input]').fill('camiseta');
  await page.locator('[data-search-input]').press('Enter');
  await page.locator('[data-filter-available]').check();
  await page.locator('[data-filter-sort]').selectOption('price-desc');
  await expect(page.locator('[data-product-id]')).toHaveCount(1);
  await expect(page.locator('[data-product-id]')).toHaveAttribute('data-product-id','editorial-2');
  if (await page.locator('[data-filter-toggle]').isVisible() && await page.locator('[data-filter-toggle]').getAttribute('aria-expanded') !== 'true') await page.locator('[data-filter-toggle]').click();
  await page.locator('[data-filter-category]').selectOption('universe:plus-size');
  await expect(page.locator('[data-product-id]')).toHaveCount(0);
  await page.locator('[data-active-filters] [data-clear-filters]').click();
  await expect(page.locator('[data-product-id]')).toHaveCount(4);
  await expect(page.locator('[data-search-input]')).toHaveValue('');
});
test('favorites persist across reload and can be removed from their collection', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-product-id="editorial-1"] [data-favorite]').click();
  await page.reload();
  await expect(page.locator('[data-favorites-count]')).toHaveText('1');
  await page.locator('[data-favorites-toggle]').click();
  await expect(page.locator('[data-product-id]')).toHaveCount(1);
  await page.locator('[data-product-id="editorial-1"] [data-favorite]').click();
  await expect(page.locator('[data-product-id]')).toHaveCount(0);
  await expect(page.getByText('Suas favoritas moram aqui.')).toBeVisible();
});
test('compact catalog cards defer variant selection to the dedicated product page', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('[data-product-id="editorial-1"]');
  await expect(card.locator('[data-card-variant]')).toHaveCount(0);
  await expect(card.locator('.product-card-cta')).toContainText('Escolher opções');
  await card.locator('[data-add-to-cart]').click();
  await expect(page).toHaveURL(/produto\.html\?slug=vestido-feminino-teste/);
  await expect(page.locator('[data-add-cart]')).toBeDisabled();
  await expect(page.locator('[data-variant="size-p"]')).toBeDisabled();
  await page.locator('[data-variant="size-m"]').click();
  await expect(page.locator('[data-price]')).toContainText('130,00');
  await page.locator('[data-add-cart]').click();
  await expect(page.locator('[data-cart-drawer]')).toBeVisible();
});
test('mobile menu traps focus and returns it to its trigger', async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await page.locator('[data-hamburger]').click();
  await expect(page.locator('[data-drawer]')).toBeVisible();
  await expect(page.locator('[data-drawer-close]')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('[data-drawer] .drawer-service-whatsapp')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-drawer]')).toBeHidden();
  await expect(page.locator('[data-hamburger]')).toBeFocused();
});
test('shared product link opens the real gallery and clears cleanly on close', async ({ page }) => {
  await page.goto('/?produto=vestido-feminino-teste');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('[data-image-index="1"]').click();
  await expect(page.locator('[data-detail-image]')).toHaveAttribute('src',/conjunto-alfaiataria\.svg$/);
  await page.locator('[data-variant-modal-close]').click();
  await expect(page).not.toHaveURL(/produto=/);
});
test('catalog retry recovers without replacing the campaign or adding demo products', async ({ page }) => {
  let attempts=0;
  await page.route('**/storefront-products?*', (r) => ++attempts===1 ? r.fulfill({status:503,json:{ok:false}}) : r.fulfill({json:{ok:true,items:products,total:products.length}}));
  await page.goto('/');
  await expect(page.locator('[data-retry-catalog]')).toBeVisible();
  await expect(page.locator('.universe-card')).toHaveCount(4);
  await page.locator('[data-retry-catalog]').click();
  await expect(page.locator('[data-product-id]')).toHaveCount(4);
});
test('information links resolve to content and reduced motion is respected', async ({ page }) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/');
  const duration=await page.locator('.universe-card img').first().evaluate((e)=>parseFloat(getComputedStyle(e).transitionDuration));
  expect(duration).toBeLessThan(.001);
  await page.goto('/informacoes.html#entrega');
  await expect(page.locator('#entrega')).toBeVisible();
  await expect(page.locator('[data-pickup-address]')).toContainText('Consulte o endereço');
  expect(await page.locator('.information-nav a').evaluateAll(links=>links.every(a=>document.querySelector(a.hash)))).toBe(true);
});

test('all catalog items appear automatically without a show-more button', async ({ page }) => {
  const items = Array.from({length:14}, (_,i) => ({...products[1],id:'page-'+i,blingId:String(900+i),slug:'camiseta-'+i}));
  await page.route('**/storefront-products?*', r => r.fulfill({json:{ok:true,items,total:items.length}}));
  await page.goto('/');
  if (await page.locator('[data-filter-toggle]').isVisible() && await page.locator('[data-filter-toggle]').getAttribute('aria-expanded') !== 'true') await page.locator('[data-filter-toggle]').click();
  await page.locator('[data-filter-category]').selectOption('universe:masculino');
  await expect(page.locator('[data-product-id]')).toHaveCount(14);
  await expect(page.locator('[data-load-more]')).toHaveCount(0);
  await expect(page.locator('[data-filter-category]')).toHaveValue('universe:masculino');
});

test('catalog automatically fetches subsequent API pages', async ({page})=>{
  const items=Array.from({length:205},(_,i)=>({...products[1],id:'auto-'+i,blingId:String(5000+i),slug:'auto-'+i}));
  await page.route('**/storefront-products?*',r=>{
    const url=new URL(r.request().url()),offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||200);
    return r.fulfill({json:{ok:true,items:items.slice(offset,offset+limit),total:items.length}});
  });
  await page.goto('/');
  await expect(page.locator('[data-product-id]')).toHaveCount(205);
  await expect(page.locator('[data-load-more]')).toHaveCount(0);
});

test('mobile service menu is full screen, category-free and uses official contact links',async({page})=>{
  for(const width of [320,390,768]){
    await page.setViewportSize({width,height:844});
    await page.goto('/');
    // Desktop navigation can hide the hamburger; directly exercise its existing click handler.
    await page.locator('[data-hamburger]').evaluate(el=>el.click());
    const drawer=page.locator('[data-drawer]');
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('[data-universe],[data-collection],.drawer-service-notice')).toHaveCount(0);
    await expect(drawer.locator('a')).toHaveCount(2);
    expect(await drawer.locator('.drawer-service-inner').evaluate(el=>getComputedStyle(el).borderTopWidth)).toBe('0px');
    expect(await drawer.locator('.drawer-head').evaluate(el=>getComputedStyle(el).justifyContent)).toBe('space-between');
    await expect(drawer.getByRole('heading',{name:'Horário de atendimento'})).toBeVisible();
    await expect(drawer.locator('.drawer-service-instagram')).toHaveAttribute('href','https://www.instagram.com/anarosatextil/');
    await expect(drawer.locator('.drawer-service-whatsapp')).toHaveAttribute('href',/^https:\/\/wa\.me\/554730911041/);
    await expect(drawer.locator('.drawer-service-whatsapp use')).toHaveAttribute('href','#i-chat');
    await expect(page.locator('symbol#i-chat path')).toHaveAttribute('fill','currentColor');
    await expect(page.locator('symbol#i-chat path')).toHaveAttribute('stroke','none');
    expect(await page.locator('symbol#i-chat path').getAttribute('d')).toBe("M12.04 2.01A9.96 9.96 0 0 0 2 11.95a9.9 9.9 0 0 0 1.4 5.09L2 22l5.1-1.34A10 10 0 1 0 12.04 2Zm0 18.15a8.2 8.2 0 0 1-4.14-1.12l-.3-.17-3.02.8.81-2.94-.19-.31a8.22 8.22 0 1 1 6.84 3.74Zm4.48-6.12c-.25-.12-1.47-.73-1.7-.81-.23-.09-.4-.13-.57.12-.17.25-.64.81-.79.98-.14.17-.29.19-.54.06a6.73 6.73 0 0 1-1.99-1.23 7.44 7.44 0 0 1-1.38-1.72c-.15-.24-.02-.37.1-.49.11-.11.24-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.44-.06-.12-.57-1.38-.79-1.89-.2-.5-.41-.43-.57-.44H8.4c-.17 0-.44.06-.67.31s-.87.85-.87 2.07.89 2.4 1.01 2.57c.12.17 1.74 2.66 4.21 3.73.58.25 1.04.4 1.39.52.58.19 1.11.17 1.53.1.47-.07 1.47-.6 1.67-1.17s.21-1.05.15-1.17c-.06-.1-.23-.17-.48-.29Z");
    const box=await drawer.boundingBox();
    expect(Math.abs(box.width-width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height-844)).toBeLessThanOrEqual(1);
    expect(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await drawer.locator('[data-drawer-close]').click();
    await expect(drawer).toBeHidden();
    await expect(page.locator('.universe-card')).toHaveCount(4);
  }
});

test('regular store hours use Sao Paulo time and respect lunch and weekends', async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>{const NativeDate=Date;const fixed=NativeDate.parse('2026-12-14T15:30:00Z');window.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[fixed]));}static now(){return fixed;}};});
  await page.goto('/');
  await page.locator('[data-hamburger]').click();
  const drawer=page.locator('[data-drawer]');
  await expect(drawer.locator('[data-store-hours-status]')).toContainText('intervalo de almoço');
  await expect(drawer.locator('.drawer-hours-list')).toContainText('08h30 – 12h00');
  await expect(drawer.locator('.drawer-hours-list')).toContainText('13h00 – 18h00');
  await expect(drawer.locator('.drawer-hours-list')).toContainText('08h30 – 13h00');
  await expect(drawer.locator('.drawer-hours-note')).toContainText('feriados');
  expect(await drawer.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
});
