const { test, expect } = require('./isolated-test.cjs');
const variants = ['P', 'M', 'G', 'GG', 'XG'].map((size, i) => ({
  id: String(i + 1),
  blingId: String(201 + i),
  name: `Tamanho:${size}`,
  sku: `TEST-${size}`,
  stock: i,
  preco: 100,
}));
const product = {
  blingId: '101',
  name: 'Bermuda de teste',
  image: '../assets/products/fixture.jpg',
  sku: 'TEST',
  price: 100,
  active: true,
  availableStock: 10,
  variants,
};
test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.**', (r) => r.abort());
  await page.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
  // UI-only fixture. Backend authorization is exercised separately in Deno.
  await page.route('**/gestao-auth.js*', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body:
        `window.GestaoAuth={mfaState:async()=>({current:'aal1',next:'aal1',factors:[]}),isConfigured:()=>true,getSession:async()=>({access_token:'test-session',user:{id:'test-user',email:'test@example.invalid'}}),onAuthStateChange:(callback)=>{if(location.hash.includes('type=recovery'))queueMicrotask(()=>callback('PASSWORD_RECOVERY',{access_token:'test-session'}));return()=>{}},signOut:async()=>{},signIn:async()=>{},requestPasswordReset:async(email)=>{window.__resetEmail=email},changePassword:async(oldPassword,newPassword)=>{window.__changedPassword={oldPassword,newPassword}},finishPasswordRecovery:async(password)=>{window.__recoveredPassword=password}};`,
    }));
  await page.route('**/functions/v1/**', (r) => {
    const name = new URL(r.request().url()).pathname.split('/').pop();
    const data = name === 'admin-dashboard-summary'
      ? {
        ok: true,
        summary: { revenueToday: 0, revenueMonth: 0, newOrders: 1, ordersToday: 1, dailyRevenue: [] },
      }
      : name === 'admin-products'
      ? { ok: true, items: [product], total: 1 }
      : name === 'admin-product-detail'
      ? {
        ok: true,
        revision: 'rev-test',
        product: {
          nome: product.name,
          sku: 'TEST',
          preco: 100,
          ativo: true,
          variacoes: variants.map((v) => ({ ...v, nome: v.name, ativo: true })),
        },
        capabilities: { images: false },
      }
      : name === 'admin-categories'
      ? { ok: true, items: [] }
      : name === 'admin-deposits'
      ? { ok: true, items: [{ id: '1', descricao: 'Geral', padrao: true }], defaultDepositId: '1' }
      : name === 'admin-stock-history'
      ? { ok: true, balances: [], operations: [] }
      : { ok: true, items: [], total: 0 };
    return r.fulfill({ json: data });
  });
});
test('unauthorized session is returned to login by backend rejection', async ({ page }) => {
  await page.route('**/admin-dashboard-summary', (r) => r.fulfill({ status: 401, json: { ok: false } }));
  await page.goto('/gestao/');
  await expect(page.locator('[data-view="login"]')).toBeVisible();
  await expect(page.locator('[data-view="app"]')).toBeHidden();
});
test('variant editor preserves existing IDs and submits updated price', async ({ page }) => {
  let saved;
  await page.route('**/admin-product-update', (r) => {
    saved = r.request().postDataJSON();
    expect(r.request().headers().authorization).toBe('Bearer test-session');
    return r.fulfill({ json: { ok: true, message: 'Produto salvo.' } });
  });
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-edit]').click();
  await expect(page.locator('.variant-edit-row')).toHaveCount(5);
  await expect(page.locator('[data-product-form-submit]')).toBeEnabled();
  await page.locator('[data-v-price]').nth(1).fill('120');
  await page.locator('[data-product-form-submit]').click();
  await expect.poll(() => saved?.variacoes?.[1]?.preco).toBe(120);
  expect(saved.variacoes[1].id).toBe('2');
  expect(saved.operationKey).toMatch(/^[a-f0-9-]{36}$/);
  expect(saved.revision).toBe('rev-test');
  expect(saved.images).toBeUndefined();
  await expect(page.locator('[data-product-drawer]')).toBeHidden();
});
test('stock balance targets selected size, allows zero, and retries with same command', async ({ page }) => {
  const calls = [];
  await page.route('**/admin-stock-adjust', (r) => {
    calls.push(r.request().postDataJSON());
    return r.fulfill({
      status: calls.length === 1 ? 503 : 200,
      json: calls.length === 1 ? { ok: false } : { ok: true, message: 'Saldo sincronizado.' },
    });
  });
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-stock]').click();
  await page.locator('[data-stock-sku]').selectOption('202');
  await page.locator('[data-stock-deposit-select]').selectOption('1');
  await page.locator('[data-stock-form] input[name="quantidade"]').fill('0');
  await page.locator('[data-stock-form-submit]').click();
  await expect(page.locator('[data-stock-form-error]')).toBeVisible();
  await page.locator('[data-stock-form-submit]').click();
  await expect.poll(() => calls.length).toBe(2);
  expect(calls[0].blingProductId).toBe('202');
  expect(calls[0].quantidade).toBe(0);
  expect(calls[0].operacao).toBe('balanco');
  expect(calls[0].operationKey).toBe(calls[1].operationKey);
  await expect(page.locator('[data-stock-drawer]')).toBeHidden();
});

test('native file picker uploads multiple photos selected on separate occasions before saving', async ({ page }) => {
  const uploads = [];
  let saved;
  await page.route('**/admin-product-detail*', (r) => r.fulfill({
    json: { ok: true, product: {}, revision: null, capabilities: { images: true, binaryUpload: true } },
  }));
  await page.route('**/admin-product-image-upload', (r) => {
    expect(r.request().headers()['content-type']).toContain('multipart/form-data');
    uploads.push(r.request().postData());
    return r.fulfill({
      status: 201,
      json: { ok: true, url: `https://images.example.invalid/${uploads.length}.jpg` },
    });
  });
  await page.route('**/admin-product-create', (r) => {
    saved = r.request().postDataJSON();
    return r.fulfill({ json: { ok: true, blingId: '901', message: 'Produto salvo.' } });
  });
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-new]').click();
  await fillProduct(page);
  const photo = (name) => ({
    name,
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRt8AAAAASUVORK5CYII=', 'base64'),
  });
  const chooser1 = page.waitForEvent('filechooser');
  await page.locator('[data-photo-add]').click();
  await (await chooser1).setFiles(photo('celular.png'));
  await expect(page.locator('[data-pending-photos] figure')).toHaveCount(1);
  const chooser2 = page.waitForEvent('filechooser');
  await page.locator('[data-photo-add]').click();
  await (await chooser2).setFiles(photo('notebook.png'));
  await expect(page.locator('[data-pending-photos] figure')).toHaveCount(2);
  await expect(page.locator('[data-checklist-count]')).toContainText('de 5 completos');
  await page.locator('[data-save-draft]').click();
  await expect.poll(() => uploads.length).toBe(2);
  await expect.poll(() => saved?.images).toEqual([
    'https://images.example.invalid/1.jpg',
    'https://images.example.invalid/2.jpg',
  ]);
  await expect(page.locator('[data-product-drawer]')).toBeHidden();
});

async function newProduct(page, images = false) {
  await page.route('**/admin-product-detail*', (r) => r.fulfill({
    json: { ok: true, product: {}, revision: null, capabilities: { images, binaryUpload: false } },
  }));
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-new]').click();
  await expect(page.locator('[data-product-form-submit]')).toBeEnabled();
}
async function fillProduct(page) {
  await page.locator('[name="nome"]').fill('Conjunto feminino — produto de teste');
  await page.locator('[name="sku"]').fill('TEST-NOVO');
  await page.locator('[name="preco"]').fill('149.90');
}
test('draft persists inactive and publish persists active only after confirmation from API', async ({ page }) => {
  const writes = [];
  await page.route('**/admin-product-create', async (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { ok: true, blingId: '901', message: 'Cadastro confirmado no teste.' } });
  });
  await newProduct(page);
  await fillProduct(page);
  await page.locator('[data-save-draft]').click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].ativo).toBe(false);
  expect(writes[0].images).toBeUndefined();
  await expect(page.locator('[data-product-drawer]')).toBeHidden();
  await page.locator('[data-product-new]').click();
  await expect(page.locator('[data-product-form-submit]')).toBeEnabled();
  await fillProduct(page);
  await page.locator('[data-product-form-submit]').click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1].ativo).toBe(true);
  expect(writes[1].preco).toBe(149.9);
});
test('failed save keeps values, displays an error and retries the same operation', async ({ page }) => {
  const writes = [];
  await page.route('**/admin-product-create', (r) => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ status: 503, json: { ok: false, message: 'Indisponível' } });
  });
  await newProduct(page);
  await fillProduct(page);
  await page.locator('[data-save-draft]').click();
  await expect(page.locator('[data-product-form-error]')).toBeVisible();
  await expect(page.locator('[name="nome"]')).toHaveValue('Conjunto feminino — produto de teste');
  await expect(page.locator('[data-product-status]')).toHaveText('Não salvo');
  await page.locator('[data-save-draft]').click();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[0].operationKey).toBe(writes[1].operationKey);
});
test('gallery order, main photo and deletion persist without allowing unsafe links', async ({ page }) => {
  let saved;
  await page.route('https://photos.example.invalid/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' }));
  await page.route('**/admin-product-create', (r) => {
    saved = r.request().postDataJSON();
    return r.fulfill({ json: { ok: true, message: 'Salvo no teste.' } });
  });
  await newProduct(page, true);
  await fillProduct(page);
  await page.locator('[data-photo-add]').click();
  await page.locator('[name="images"]').fill('https://photos.example.invalid/1.jpg\nhttps://photos.example.invalid/2.jpg\nhttps://photos.example.invalid/3.jpg');
  await page.locator('[data-photo-main="2"]').click();
  await expect(page.locator('[data-preview-image]')).toHaveAttribute('src', 'https://photos.example.invalid/3.jpg');
  await page.locator('[data-photo-remove="1"]').click();
  await page.locator('[data-photo-right="0"]').click();
  await page.locator('[data-save-draft]').click();
  await expect.poll(() => saved?.images).toEqual(['https://photos.example.invalid/2.jpg', 'https://photos.example.invalid/3.jpg']);
});
test('validation rejects duplicate combinations and invalid image protocols before writing', async ({ page }) => {
  let writes = 0;
  await page.route('**/admin-product-create', (r) => { writes++; return r.fulfill({ json: { ok: true } }); });
  await newProduct(page, true);
  await fillProduct(page);
  for (let i = 0; i < 2; i++) {
    await page.locator('[data-add-variant]').click();
    await page.locator('[data-v-size]').nth(i).fill('M');
    await page.locator('[data-v-sku]').nth(i).fill('TEST-M-' + i);
  }
  await page.locator('[data-save-draft]').click();
  await expect(page.locator('[data-product-form-error]')).toContainText('combinações repetidas');
  await page.locator('[data-v-size]').nth(1).fill('G');
  await page.locator('[data-photo-add]').click();
  await page.locator('[name="images"]').fill('javascript:alert(1)');
  await page.locator('[data-save-draft]').click();
  await expect(page.locator('[data-product-form-error]')).toContainText('HTTPS');
  expect(writes).toBe(0);
});
test('detail failures lock saving and expired authorization hides the entire editor', async ({ page }) => {
  await page.route('**/admin-product-detail*', (r) => r.fulfill({ status: 503, json: { ok: false } }));
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-new]').click();
  await expect(page.locator('[data-product-form-error]')).toBeVisible();
  await expect(page.locator('[data-save-draft]')).toBeDisabled();
  await expect(page.locator('[data-product-form-submit]')).toBeDisabled();
  await page.locator('[data-product-drawer-close]').first().click();
  await page.route('**/admin-product-detail*', (r) => r.fulfill({ status: 401, json: { ok: false } }));
  await page.locator('[data-product-new]').click();
  await expect(page.locator('[data-view="login"]')).toBeVisible();
  await expect(page.locator('[data-product-drawer]')).toBeHidden();
});
test('product preview, navigation and responsive layout use only the entered data', async ({ page }, testInfo) => {
  const scriptErrors = [];
  page.on('pageerror', (error) => scriptErrors.push(error.message));
  const fs = require('node:fs');
  const path = require('node:path');
  await page.route('https://photos.example.invalid/**', (r) => r.fulfill({
    contentType: 'image/webp', body: fs.readFileSync(path.resolve('assets/img/optimized/feminino-editorial-480.webp')),
  }));
  await newProduct(page, true);
  await fillProduct(page);
  await page.locator('[name="marca"]').fill('Anarosa');
  await page.locator('[name="descricaoCurta"]').fill('Dados demonstrativos exclusivos do teste local.');
  await page.locator('[name="descricaoComplementar"]').fill('Descrição de teste para verificar a prévia e o preenchimento do cadastro.');
  await page.locator('[data-photo-add]').click();
  await page.locator('[name="images"]').fill('https://photos.example.invalid/1.jpg\nhttps://photos.example.invalid/2.jpg\nhttps://photos.example.invalid/3.jpg');
  await page.locator('.image-url-editor summary').click();
  await page.locator('[data-size-grid]').click();
  await expect(page.locator('[data-preview-name]')).toHaveText('Conjunto feminino — produto de teste');
  await expect(page.locator('[data-preview-price]')).toContainText('149,90');
  await expect(page.locator('[data-checklist-count]')).toHaveText('5 de 5 completos');
  await expect(page.locator('[data-product-status]')).toHaveText('Não salvo');
  await expect(page.locator('[data-product-form]')).not.toContainText('avaliações');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  const dir = path.resolve('docs/screenshots/gestao-2026-10-21');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, testInfo.project.name + '.png'), fullPage: true });
  if (testInfo.project.name === 'desktop') {
    for (const width of [320, 768, 1024]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  if (testInfo.project.name === 'mobile') await page.locator('[data-hamburger]').click();
  await page.locator('[data-nav="pedidos"]').click();
  await expect(page.locator('[data-product-drawer]')).toBeHidden();
  await expect(page.locator('[data-page="pedidos"]')).toBeVisible();
  expect(scriptErrors).toEqual([]);
});

test('admin can request a password recovery email without being logged in', async ({ page }) => {
  await page.route('**/admin-dashboard-summary', (r) => r.fulfill({ status: 401, json: { ok: false } }));
  await page.goto('/gestao/');
  await page.locator('[data-forgot-password]').click();
  await expect(page.locator('[data-recovery-form]')).toBeVisible();
  await page.locator('[data-recovery-form] input[name="email"]').fill('conta@exemplo.invalid');
  await page.locator('[data-recovery-submit]').click();
  await expect(page.locator('[data-recovery-message]')).toContainText('Se este e-mail estiver cadastrado');
  expect(await page.evaluate(() => window.__resetEmail)).toBe('conta@exemplo.invalid');
});

test('account settings confirm current password and prevent mismatched new passwords', async ({ page }) => {
  await page.goto('/gestao/#/configuracoes');
  const form = page.locator('[data-password-change-form]');
  await expect(form).toBeVisible();
  await form.locator('[name="currentPassword"]').fill('senha-atual-exemplo');
  await form.locator('[name="newPassword"]').fill('senha-nova-segura-2026');
  await form.locator('[name="confirmPassword"]').fill('senhas-nao-coincidem');
  await form.locator('[data-password-change-submit]').click();
  await expect(form.locator('[data-password-feedback]')).toContainText('não coincidem');
  expect(await page.evaluate(() => window.__changedPassword)).toBeUndefined();
  await form.locator('[name="confirmPassword"]').fill('senha-nova-segura-2026');
  await form.locator('[data-password-change-submit]').click();
  await expect(form.locator('[data-password-feedback]')).toContainText('alterada com sucesso');
  expect(await page.evaluate(() => window.__changedPassword)).toEqual({
    oldPassword: 'senha-atual-exemplo',
    newPassword: 'senha-nova-segura-2026',
  });
});

test('recovery link requires a session and sets a new password only after confirmation', async ({ page }) => {
  await page.goto('/gestao/redefinir-senha.html');
  await expect(page.locator('[data-reset-password-form]')).toBeHidden();
  await page.goto('/gestao/redefinir-senha.html#access_token=test-recovery&type=recovery');
  const form = page.locator('[data-reset-password-form]');
  await expect(form).toBeVisible();
  await form.locator('[name="password"]').fill('nova-senha-segura-2026');
  await form.locator('[name="confirmation"]').fill('nova-senha-segura-2025');
  await form.locator('[data-reset-submit]').click();
  await expect(page.locator('[data-reset-status]')).toContainText('não coincidem');
  await form.locator('[name="confirmation"]').fill('nova-senha-segura-2026');
  await form.locator('[data-reset-submit]').click();
  await expect(page.locator('[data-reset-status]')).toContainText('redefinida com sucesso');
  expect(await page.evaluate(() => window.__recoveredPassword)).toBe('nova-senha-segura-2026');
});

test('login distinguishes dashboard errors from incorrect credentials', async ({ page }) => {
  await page.route('**/gestao-auth.js*', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `window.GestaoAuth={mfaState:async()=>({current:'aal1',next:'aal1',factors:[]}),
      isConfigured:()=>true,
      getSession:async()=>window.__hasSession?{access_token:'fake-session',user:{id:'test-user',email:'conta@exemplo.invalid'}}:null,
      onAuthStateChange:()=>()=>{},
      signIn:async()=>{window.__hasSession=true;return {access_token:'fake-session'}},
      signOut:async()=>{window.__hasSession=false}
    };`,
  }));
  await page.route('**/functions/v1/admin-dashboard-summary', (r) =>
    r.fulfill({ status: 503, json: { message: 'backend temporariamente indisponível' } }));
  await page.goto('/gestao/');
  await page.locator('[data-login-form] input[name="email"]').fill('conta@exemplo.invalid');
  await page.locator('[data-login-form] input[name="password"]').fill('senha-exemplo');
  await page.locator('[data-login-submit]').click();
  await expect(page.locator('[data-login-error]')).toContainText('Senha aceita, mas não foi possível abrir o painel');
  await expect(page.locator('[data-login-error]')).not.toContainText('senha inválidos');
});

test('login shows invalid credentials only when Supabase rejects the password', async ({ page }) => {
  await page.route('**/gestao-auth.js*', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `window.GestaoAuth={mfaState:async()=>({current:'aal1',next:'aal1',factors:[]}),
      isConfigured:()=>true,getSession:async()=>null,onAuthStateChange:()=>()=>{},
      signIn:async()=>{throw Object.assign(new Error('Invalid login credentials'),{status:400,code:'invalid_credentials'})},
      signOut:async()=>{}
    };`,
  }));
  await page.goto('/gestao/');
  await page.locator('[data-login-form] input[name="email"]').fill('conta@exemplo.invalid');
  await page.locator('[data-login-form] input[name="password"]').fill('senha-incorreta');
  await page.locator('[data-login-submit]').click();
  await expect(page.locator('[data-login-error]')).toHaveText('E-mail ou senha inválidos.');
});

test('valid login opens the dashboard instead of returning to the login form', async ({ page }) => {
  await page.route('**/gestao-auth.js*', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `window.GestaoAuth={mfaState:async()=>({current:'aal1',next:'aal1',factors:[]}),
      isConfigured:()=>true,
      getSession:async()=>window.__signedIn?{access_token:'test-session',user:{id:'test-user',email:'conta@exemplo.invalid'}}:null,
      onAuthStateChange:()=>()=>{},
      signIn:async()=>{window.__signedIn=true;return {access_token:'test-session'}},
      signOut:async()=>{window.__signedIn=false}
    };`,
  }));
  await page.goto('/gestao/');
  await expect(page.locator('[data-view="login"]')).toBeVisible();
  await page.locator('[data-login-form] input[name="email"]').fill('conta@exemplo.invalid');
  await page.locator('[data-login-form] input[name="password"]').fill('senha-ficticia');
  await page.locator('[data-login-submit]').click();
  await expect(page.locator('[data-view="app"]')).toBeVisible();
  await expect(page.locator('[data-view="login"]')).toBeHidden();
  await expect(page.locator('[data-page="dashboard"]')).toBeVisible();
  await expect(page.locator('[data-page="pedidos"]')).toBeHidden();
  await page.evaluate(() => { location.hash = '#/pedidos'; });
  await expect(page.locator('[data-page="pedidos"]')).toBeVisible();
  await expect(page.locator('[data-page="dashboard"]')).toBeHidden();
});

test('editor saves commercial tags and promotional price linked to a Bling product', async ({ page }) => {
  let saved;
  await page.route('**/admin-product-create', (r) => {
    saved = r.request().postDataJSON();
    return r.fulfill({ json: { ok: true, blingId: '908', message: 'Cadastro confirmado.' } });
  });
  await newProduct(page);
  await fillProduct(page);
  await page.locator('[name="colecao"]').fill('Primavera 2027');
  await page.locator('[name="segmento"]').fill('Infantil');
  await page.locator('[name="precoPromocional"]').fill('109.90');
  await page.locator('[name="storeTag"][value="novo"]').check();
  await page.locator('[name="storeTag"][value="destaque"]').check();
  await page.locator('[data-product-form-submit]').click();
  await expect.poll(() => saved?.merchandising?.tags?.length).toBe(2);
  expect(saved.merchandising).toEqual({
    tags: ['novo', 'destaque'],
    colecao: 'Primavera 2027',
    segmento: 'Infantil',
    precoPromocional: 109.9,
  });
  expect(saved.preco).toBe(149.9);
  await expect(page.locator('[data-product-drawer]')).toBeHidden();
});

test('editor prevents a promotional price higher than the base price', async ({ page }) => {
  let calls = 0;
  await page.route('**/admin-product-create', (r) => {
    calls++;
    return r.fulfill({ json: { ok: true } });
  });
  await newProduct(page);
  await fillProduct(page);
  await page.locator('[name="precoPromocional"]').fill('199.99');
  // Backend blocks invalid promotions even when a browser has permissive
  // validation; UI feedback should not silently save them.
  await page.locator('[data-product-form-submit]').click();
  expect(calls).toBe(0);
  await expect(page.locator('[data-product-form-error]')).toContainText('preço promocional');
});

test('existing product saves storefront tags without PATCHing its Bling product', async ({ page }) => {
  let merchandising;
  let productUpdateCalls = 0;
  await page.route('**/admin-product-update', (r) => {
    productUpdateCalls++;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route('**/admin-product-merchandising', (r) => {
    merchandising = r.request().postDataJSON();
    return r.fulfill({ json: { ok: true, message: 'Tags e informações da loja atualizadas.' } });
  });
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-edit]').click();
  await expect(page.locator('[data-save-merchandising]')).toBeVisible();
  await page.locator('[name="storeTag"][value="destaque"]').check();
  await page.locator('[name="colecao"]').fill('Coleção teste');
  await page.locator('[name="precoPromocional"]').fill('89.90');
  await page.locator('[data-save-merchandising]').click();
  await expect.poll(() => merchandising?.blingId).toBe('101');
  expect(merchandising.merchandising.tags).toEqual(['destaque']);
  expect(merchandising.merchandising.precoPromocional).toBe(89.9);
  expect(productUpdateCalls).toBe(0);
});

test('manual category refresh calls the Bling sync endpoint and retains current selection', async ({ page }) => {
  const requests = [];
  await page.route('**/admin-categories**', (r) => {
    requests.push(new URL(r.request().url()).searchParams.get('refresh'));
    return r.fulfill({
      json: { ok: true, items: [{ blingId: '1', name: 'Feminino' }, { blingId: '2', name: 'Infantil' }] },
    });
  });
  await newProduct(page);
  await page.locator('[name="categoriaId"]').selectOption('1');
  await page.locator('[data-refresh-categories]').click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests).toEqual([null, '1']);
  await expect(page.locator('[name="categoriaId"]')).toHaveValue('1');
});

test('integration audit identifies catalog problems and never writes to Bling', async ({ page }) => {
  const audit = {
    ok: true,
    generatedAt: '2026-10-29T17:00:00Z',
    stats: {
      activeRecords: 20, storefrontProducts: 9, activeCategories: 1,
      duplicateVariationCards: 0, productsWithIssues: 1,
      missingCategory: 1, missingImages: 1, expiringImages: 0,
    },
    issues: [{ blingId: '123', name: 'Produto sem foto', sku: 'ABC', issues: ['Categoria não vinculada', 'Sem fotos'] }],
  };
  let calls = 0;
  await page.route('**/admin-catalog-audit', (r) => { calls++; return r.fulfill({ json: audit }); });
  await page.goto('/gestao/#/integracao');
  await page.locator('[data-run-catalog-audit]').click();
  await expect(page.locator('[data-catalog-audit-results]')).toBeVisible();
  await expect(page.locator('[data-catalog-audit-stats]')).toContainText('Variações duplicadas na vitrine');
  await expect(page.locator('[data-catalog-audit-issues]')).toContainText('Categoria não vinculada');
  await expect(page.locator('[data-catalog-audit-issues]')).toContainText('Produto sem foto');
  expect(calls).toBe(1);
});


test('desktop product cards use compact horizontal rows and keep actions accessible', async ({page})=>{
  await page.setViewportSize({width:1440,height:900});await page.goto('/gestao/#/produtos');
  const card=page.locator('.gestao-product-card').first();await expect(card).toBeVisible();
  expect(await card.evaluate(node=>getComputedStyle(node.parentElement).gridTemplateColumns.split(' ').length)).toBe(1);
  expect(await card.locator('figure').evaluate(node=>node.getBoundingClientRect().height)).toBeLessThanOrEqual(110);
  await expect(card.locator('.gestao-product-name')).toHaveAttribute('title',product.name);
  await card.locator('[data-product-stock]').click();await expect(page.locator('[data-stock-drawer]')).toBeVisible();
});
test('mobile product list groups linked IDs, preserves unrelated products and filters photos',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const child={...product,blingId:'201',name:'Bermuda tamanho P',sku:'TEST-P',variants:[],image:null};
  const missing={...child,blingId:'999',name:'Produto sem foto',sku:'OTHER'};
  await page.route('**/admin-products*',r=>r.fulfill({json:{ok:true,items:[child,product,missing],total:3}}));
  await page.goto('/gestao/#/produtos');
  await expect(page.locator('.gestao-product-card')).toHaveCount(1);
  await expect(page.locator('[data-product-bling-id="101"]')).toBeVisible();
  await expect(page.locator('[data-products-missing]')).toContainText('1 sem foto');
  await page.locator('[data-products-missing]').click();
  await expect(page.locator('[data-product-bling-id="999"]')).toBeVisible();
  await page.locator('[data-products-photo]').selectOption('all');
  await expect(page.locator('.gestao-product-card')).toHaveCount(2);
  await page.locator('[data-products-group]').uncheck();
  await expect(page.locator('.gestao-product-card')).toHaveCount(3);
  await page.locator('[data-products-group]').check();
  await page.locator('[data-products-search]').fill('TEST-P');
  await expect(page.locator('.gestao-product-card')).toHaveCount(1);
  await expect(page.locator('[data-product-bling-id="101"]')).toBeVisible();
  await page.locator('.product-card-more summary').click();
  await expect(page.locator('[data-product-delete]')).toBeVisible();
});
test('marketplace announcement drafts are created without falsely claiming publication', async ({ page }) => {
  await page.route('**/admin-marketplace-listings', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({
      json: { ok: true,items:[], connections:[
        { marketplace:'mercado_livre',status:'disconnected' },
        { marketplace:'shopee',status:'disconnected' },
      ] },
    });
    const body=route.request().postDataJSON();
    expect(body.marketplace).toBe('mercado_livre');
    expect(body.blingId).toBe('101');
    expect(body.action).toBe('save');
    return route.fulfill({ json: { ok:true,item:{id:'123',status:'draft'},missing:['Categoria do marketplace'],message:'Rascunho salvo.' } });
  });
  await page.goto('/gestao/#/anuncios');
  await expect(page.locator('[data-marketplace-form]')).toBeVisible();
  await page.locator('[name="listing-product"]').selectOption('101');
  await page.locator('[name="listing-category"]').fill('MLB1234');
  await page.locator('[name="listing-shipping"]').fill('Mercado Envios');
  await page.locator('[data-listing-save]').click();
  await expect(page.locator('[data-marketplace-message]')).toContainText('Rascunho salvo');
  await expect(page.locator('[data-marketplace-message]')).not.toContainText('Publicado com sucesso');
});

test('marketplace publication is blocked if no authorized marketplace channel exists', async ({ page }) => {
  await page.route('**/admin-marketplace-listings', async (route) => {
    if (route.request().method()==='GET') return route.fulfill({json:{ok:true,items:[],connections:[]}});
    expect(route.request().postDataJSON().action).toBe('publish');
    return route.fulfill({status:409,json:{ok:false,message:'Conecte e autorize a conta deste marketplace antes de publicar.'}});
  });
  await page.goto('/gestao/#/anuncios');
  await page.locator('[name="listing-product"]').selectOption('101');
  await page.locator('[data-listing-publish]').click();
  await expect(page.locator('[data-marketplace-message]')).toContainText('Conecte e autorize');
});

test('product generator creates all combinations without repeating SKUs', async ({ page }) => {
  await page.goto('/gestao/#/produtos');
  await page.locator('[data-product-new]').click();
  await page.locator('[name="sku"]').fill('VESTIDO');
  await page.locator('[name="preco"]').fill('100');
  await page.locator('[data-matrix-colors]').fill('Branco, Preto');
  await page.locator('[data-matrix-sizes]').fill('P, M, G');
  await page.locator('[data-generate-matrix]').click();
  await expect(page.locator('.variant-edit-row')).toHaveCount(6);
  await page.locator('[data-generate-matrix]').click();
  await expect(page.locator('.variant-edit-row')).toHaveCount(6);
  const skus=await page.locator('[data-v-sku]').allInputValues();
  expect(new Set(skus).size).toBe(6);
});

test('Bling channels discovery reports detected stores without claiming publication access', async ({ page }) => {
  await page.route('**/admin-marketplace-listings', r => r.fulfill({
    json: {ok:true,items:[],connections:[
      {marketplace:'mercado_livre',status:'disconnected'},
      {marketplace:'shopee',status:'disconnected'},
    ]}
  }));
  let inspected=0;
  await page.route('**/admin-marketplace-channels', r => {
    inspected++;
    return r.fulfill({json:{ok:true,available:true,channels:[
      {marketplace:'mercado_livre',blingChannelId:'567',name:'Loja Mercado Livre'}
    ],message:'Canais encontrados no Bling.'}});
  });
  await page.goto('/gestao/#/anuncios');
  await expect(page.locator('[data-listing-inspect]')).toBeVisible();
  await page.locator('[data-listing-inspect]').click();
  await expect(page.locator('[data-listing-channel-list]')).toContainText('Loja Mercado Livre');
  await expect(page.locator('[data-listing-channel-list]')).toContainText('autorização específica');
  await expect(page.locator('[data-listing-channel-list]')).toContainText('Não identificado');
  expect(inspected).toBe(1);
});

test('marketplace page loads with empty listings and products once backend grants are correct', async ({ page }) => {
  await page.route('**/admin-marketplace-listings', (route) => route.fulfill({
    json: { ok:true, items:[], connections:[
      {marketplace:'mercado_livre',status:'disconnected'},
      {marketplace:'shopee',status:'disconnected'},
    ] },
  }));
  await page.goto('/gestao/#/anuncios');
  await expect(page.locator('[data-marketplace-message]')).toContainText('Rascunhos e produtos carregados.');
  await expect(page.locator('[data-marketplace-list]')).toContainText('Nenhum anúncio preparado');
  await expect(page.locator('[name="listing-product"]')).toBeVisible();
  await expect(page.locator('[name="listing-product"] option[value="101"]')).toHaveCount(1);
  await expect(page.locator('[data-listing-save]')).toBeVisible();
});

test('marketplace form and retry remain available if listing service temporarily returns 500', async ({ page }) => {
  let calls=0;
  await page.route('**/admin-marketplace-listings', (route) => {
    calls++;
    return route.fulfill(calls===1
      ? {status:500,json:{ok:false,message:'Erro interno na integração.'}}
      : {status:200,json:{ok:true,items:[],connections:[]}});
  });
  await page.goto('/gestao/#/anuncios');
  await expect(page.locator('[data-marketplace-message]')).toContainText('Falha ao carregar anúncios salvos');
  await expect(page.locator('[data-marketplace-list]')).toContainText('Não foi possível consultar');
  await expect(page.locator('[name="listing-product"]')).toBeVisible();
  await page.locator('[data-listing-refresh]').click();
  await expect(page.locator('[data-marketplace-message]')).toContainText('Rascunhos e produtos carregados.');
  expect(calls).toBe(2);
});

test('product list scrolls as one page and long labels remain inside cards on mobile', async ({page}) => {
  await page.setViewportSize({width:360,height:640});
  const items=Array.from({length:12},(_,i)=>({...product,blingId:String(1000+i),sku:'SKU-'+i,name:'CAMISETA '+('Tamanho:M;Cor:Branco'.repeat(6))}));
  await page.route('**/admin-products*',r=>r.fulfill({json:{ok:true,items,total:items.length}}));
  await page.goto('/gestao/#/produtos');
  await expect(page.locator('.gestao-product-card')).toHaveCount(items.length);
  const main=page.locator('.gestao-main');
  const heading=page.locator('[data-page-title]');
  const initial=await heading.boundingBox();
  await main.evaluate(el=>{el.scrollTop=500;});
  await expect.poll(async()=>await main.evaluate(el=>el.scrollTop)).toBeGreaterThan(300);
  const final=await heading.boundingBox();
  expect(final.y).toBeLessThan(initial.y-300);
  expect(await page.locator('[data-products-scroll]').evaluate(el=>({overflow:getComputedStyle(el).overflowY,scrollTop:el.scrollTop}))).toEqual({overflow:'visible',scrollTop:0});
  expect(await page.locator('.gestao-product-card').evaluateAll(cards=>cards.every(card=>{
    const bounds=card.getBoundingClientRect();
    const label=card.querySelector('.gestao-product-name');
    const r=label.getBoundingClientRect();
    return r.right<=bounds.right+1&&r.left>=bounds.left-1&&label.scrollWidth<=label.clientWidth+1;
  }))).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});


test('mobile Products menu has one entry and closes on selection of current page', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/gestao/#/produtos');
  await expect(page.locator('[data-page="produtos"]')).toBeVisible();
  await page.locator('[data-hamburger]').click();
  await expect(page.locator('[data-sidebar]')).toHaveClass(/is-open/);
  await expect(page.locator('[data-nav="produtos"]')).toHaveCount(1);
  await expect(page.locator('[data-sidebar] a[href="#/produtos"]')).toHaveCount(1);
  await expect(page.locator('[data-nav-new], [data-nav-attributes]')).toHaveCount(0);
  await page.locator('[data-nav="produtos"]').click();
  await expect(page.locator('[data-sidebar]')).not.toHaveClass(/is-open/);
  await expect(page.locator('[data-product-new]')).toBeVisible();
  await page.locator('[data-product-new]').click();
  await expect(page.locator('#product-variants')).toBeVisible();
});

test('mobile orders filters, quick tabs, date range and empty state work',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const requests=[];
  const paid={id:'11111111-1111-1111-1111-111111111111',orderNumber:'AN-100',createdAt:'2026-12-09T13:00:00Z',customerName:'Cliente teste',customerPhone:'47999991234',itemCount:2,total:100,origin:'site',shippingMethod:'pickup',paymentStatus:'paid',status:'confirmed'};
  const pending={...paid,id:'22222222-2222-2222-2222-222222222222',orderNumber:'AN-200',paymentStatus:'pending'};
  await page.route('**/admin-orders*',r=>{requests.push(new URL(r.request().url()));return r.fulfill({json:{ok:true,items:[paid,pending],total:2}});});
  await page.goto('/gestao/#/pedidos');
  await expect(page.locator('[data-order-row]')).toHaveCount(2);
  await page.locator('[data-orders-quick="paid"]').click();
  await expect(page.locator('[data-order-row]')).toHaveCount(1);
  await expect(page.locator('[data-order-row]')).toContainText('AN-100');
  await page.locator('[data-orders-clear]').click();
  await expect(page.locator('[data-order-row]')).toHaveCount(2);
  await page.locator('[data-orders-search]').fill('AN-200');
  await page.locator('[data-orders-filter]').click();
  await expect(page.locator('[data-order-row]')).toHaveCount(1);
  await expect(page.locator('[data-order-row]')).toContainText('AN-200');
  await page.locator('[data-orders-period]').selectOption('custom');
  await expect(page.locator('[data-orders-dates]')).toBeVisible();
  await page.locator('[data-orders-from]').fill('2026-12-01');
  await page.locator('[data-orders-to]').fill('2026-12-09');
  await page.locator('[data-orders-filter]').click();
  await expect.poll(()=>requests.at(-1).searchParams.get('to')).toBe('2026-12-09T23:59:59.999999-03:00');
  await page.locator('[data-orders-search]').fill('SEM-RESULTADO');
  await page.locator('[data-orders-filter]').click();
  await expect(page.locator('.orders-empty h2')).toHaveText('Nenhum pedido encontrado');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('dashboard mobile shows real metrics, zero-sales graph and quick actions',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.route('**/admin-dashboard-summary',r=>r.fulfill({json:{ok:true,summary:{newOrders:0,ordersToday:0,customers:0,revenueToday:0,revenueMonth:0,lowStockProducts:27,outOfStockProducts:0,activeProducts:35,pendingPayments:0,paidToday:0,blingSyncFailed:0,blingConnected:true}}}));
  await page.route('**/admin-orders*',r=>r.fulfill({json:{ok:true,items:[],total:0}}));
  await page.goto('/gestao/#/dashboard');
  await expect(page.locator('[data-dashboard-stats] .dash-kpi')).toHaveCount(5);
  await expect(page.locator('[data-stat="lowStockProducts"]')).toHaveText('27');
  await expect(page.locator('[data-dashboard-chart-total]')).toContainText('0,00');
  await expect(page.locator('.dash-chart-empty')).toBeVisible();
  await expect(page.locator('[data-dashboard-recent]')).toContainText('Nenhum pedido registrado');
  await page.locator('[data-dashboard-period]').selectOption('30');
  await expect(page.locator('.dash-chart-data li')).toHaveCount(30);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await page.locator('[data-dash-stock="baixo"]').click();
  await expect(page.locator('[data-page="produtos"]')).toBeVisible();
  await expect(page.locator('[data-products-stock]')).toHaveValue('baixo');
  await expect(page.locator('[data-products-photo]')).toHaveValue('all');
});

test('login password visibility and invalid email validation',async({page})=>{
  await page.route('**/admin-dashboard-summary',r=>r.fulfill({status:401,json:{ok:false}}));
  await page.goto('/gestao/');
  const form=page.locator('[data-login-form]');
  await expect(form).toBeVisible();
  const input=form.locator('[name="password"]');
  await input.fill('senha-antiga');
  await form.locator('[data-password-toggle]').click();
  await expect(input).toHaveAttribute('type','text');
  await form.locator('[data-password-toggle]').click();
  await expect(input).toHaveAttribute('type','password');
  await form.locator('[name="email"]').fill('email-invalido');
  await form.locator('[data-login-submit]').click();
  await expect(form.locator('[data-login-error]')).toHaveText('Informe um e-mail válido.');
});
test('new password length is checked in account settings',async({page})=>{
  await page.goto('/gestao/#/configuracoes');
  const form=page.locator('[data-password-change-form]');
  await form.locator('[name="currentPassword"]').fill('senha-atual');
  await form.locator('[name="newPassword"]').fill('curta');
  await form.locator('[name="confirmPassword"]').fill('curta');
  await form.locator('[data-password-change-submit]').click();
  await expect(form.locator('[data-password-feedback]')).toContainText('15 caracteres');
  expect(await page.evaluate(()=>window.__changedPassword)).toBeUndefined();
});

test('verified MFA is required before the dashboard opens',async({page})=>{
 await page.route('**/gestao-auth.js*',r=>r.fulfill({contentType:'text/javascript',body:`window.GestaoAuth={isConfigured:()=>true,getSession:async()=>({access_token:'fixture',user:{id:'test-user',email:'fixture@example.invalid'}}),onAuthStateChange:()=>()=>{},signOut:async()=>{},mfaState:async()=>({current:window.__mfa?'aal2':'aal1',next:'aal2',factors:[{id:'factor-test',friendly_name:'Teste',status:'verified'}]}),verifyMfa:async(id,code)=>{if(id!=='factor-test'||code!=='123456')throw Error('invalid');window.__mfa=true;}};`}));
 await page.goto('/gestao/');
 await expect(page.locator('[data-mfa-login]')).toBeVisible();
 await expect(page.locator('[data-view="app"]')).toBeHidden();
 await page.locator('[data-mfa-code]').fill('000000');await page.locator('[data-mfa-submit]').click();
 await expect(page.locator('[data-mfa-error]')).toBeVisible();
 await page.locator('[data-mfa-code]').fill('123456');await page.locator('[data-mfa-submit]').click();
 await expect(page.locator('[data-view="app"]')).toBeVisible();
});
test('security history is rendered from the server without HTML injection',async({page})=>{
 await page.route('**/admin-security-history',r=>r.fulfill({json:{ok:true,events:[{event:'session_started',occurred_at:'2026-12-09T13:00:00Z'}]}}));
 await page.goto('/gestao/#/configuracoes');
 await expect(page.locator('[data-mfa-status]')).toHaveText('Não configurada');
 await expect(page.locator('[data-security-history]')).toContainText('Acesso autorizado');
});

test('smart search finds parent and variant SKUs outside stock filters',async({page})=>{
 await page.setViewportSize({width:360,height:800});
 const p={...product,sku:'00031673',availableStock:6,variants:[{id:'v1',blingId:'201',sku:'00031648',name:'Camiseta P',size:'P',color:'Bege',availableStock:2,active:true}]};
 await page.route('**/admin-products*',r=>r.fulfill({json:{ok:true,items:[p],total:1}}));
 await page.goto('/gestao/#/produtos');
 await expect(page.locator('.gestao-product-card')).toHaveCount(1);
 await page.locator('[data-products-stock-chip="baixo"]').click();
 await expect(page.locator('.gestao-product-card')).toHaveCount(0);
 await page.locator('[data-products-search]').fill('00031673');
 await expect(page.locator('.gestao-product-card')).toHaveCount(1);
 await expect(page.locator('[data-products-search-notice]')).toBeVisible();
 await page.locator('[data-products-search]').fill('00031648');
 await expect(page.locator('.gestao-product-card')).toHaveCount(1);
 await page.locator('.product-variation-details summary').click();
 await expect(page.locator('.product-variation-list')).toContainText('00031648');
 await page.locator('[data-products-clear-search]').click();
 await expect(page.locator('.gestao-product-card')).toHaveCount(0);
 await page.locator('[data-products-empty-reset]').click();
 await expect(page.locator('.gestao-product-card')).toHaveCount(1);
 await page.locator('[data-products-filter]').click();
 await expect(page.locator('[data-products-active]')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
test('marketing selects real catalog variants and stores VIP restrictions in draft',async({page})=>{
 await page.setViewportSize({width:360,height:640});
 let payload;
 await page.route('**/admin-marketing**',async r=>{
   if(r.request().method()==='POST'){payload=r.request().postDataJSON();return r.fulfill({json:{ok:true,id:'fixture'}});}
   return r.fulfill({json:{ok:true,items:[],total:0}});
 });
 await page.goto('/gestao/#/marketing');
 await page.locator('[data-mkt-new]').click();
 const form=page.locator('[data-mkt-form]');
 await form.locator('[name=title]').fill('Campanha teste');
 await form.locator('[name=discount_kind]').selectOption('percent');
 await form.locator('[name=coupon_code]').fill('TESTVIP');
 await form.locator('[name=discount_value]').fill('10');
 await form.locator('[name=minimum]').fill('50');
 await form.locator('[name=maximum]').fill('30');
 await form.locator('[name=planned_uses]').fill('10');
 await form.locator('[name=vip_only]').check();
 await form.locator('[name=scope_search]').fill('Bermuda');
 await form.locator('[data-mkt-product-search]').click();
 await form.getByRole('button',{name:'Adicionar Tamanho:M'}).click();
 await expect(form.locator('[name=scope_mode]')).toHaveValue('selected');
 await expect(form.locator('[name=eligible_variants]')).toHaveValue('202');
 await form.getByRole('button',{name:'Salvar rascunho'}).click();
 await expect.poll(()=>payload?.action).toBe('save');
 expect(payload.campaign.vip_only).toBe(true);
 expect(payload.campaign.eligible_product_ids).toEqual([]);
 expect(payload.campaign.eligible_variant_ids).toEqual(['202']);
 expect(payload.campaign.scope_mode).toBe('selected');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});
