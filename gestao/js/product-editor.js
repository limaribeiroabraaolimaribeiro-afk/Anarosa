(function () {
  'use strict';
  const form = document.querySelector('[data-product-form]');
  const page = document.querySelector('[data-product-drawer]');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  class ProductEditorValidationError extends Error {
    constructor(message) { super(message); this.name = 'ProductEditorValidationError'; }
  }
  const field = (name, label, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
  let revision = null, imagePermission = false, binaryUpload = false, videoPermission = false, imageIndex = 0, generation = 0;
  let pendingFiles = [], pendingPreviewUrls = [], pendingVideos = [], pendingVideoPreviewUrls = [];
  let savedProduct = null, ready = false, busy = false;
  let costState = null, costRequest = 0, costBusy = false;
  page.className = 'product-workspace';
  // Keep the editor inside the authenticated app, including during session expiry.
  document.querySelector('.gestao-main').append(page);
  page.replaceChildren(form);
  form.id = 'product-form';
  form.innerHTML = `
    <div class="product-page-head">
      <div class="product-title-block"><div class="product-breadcrumb"><button type="button" data-product-drawer-close>‹ Produtos</button><span class="editor-breadcrumb-extra" data-editor-breadcrumb>Novo produto</span></div>
      <h1 data-product-drawer-title>Novo Produto</h1><p class="product-editor-identity" data-editor-identity hidden></p></div>
      <div class="product-head-actions">
        <button type="submit" class="btn btn-outline" data-save-draft>Salvar rascunho</button>
        <button type="button" class="btn btn-outline" data-preview-open><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg> <span>Visualizar</span></button>
        <button type="submit" class="btn btn-primary" data-product-form-submit><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h13l4 4v14H3V3zM7 3v7h10V3M7 21v-7h10v7"/></svg> <span data-editor-save-label>Publicar produto</span></button>
      </div>
    </div>
    <nav class="product-section-nav" aria-label="Seções do produto">
      <button type="button" data-check-target="product-photos" aria-current="location"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m3 17 6-6 4 4 3-3 5 5"/></svg><span>Básico</span></button>
      <button type="button" data-check-target="product-description"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3h9l9 9-9 9-9-9z"/><circle cx="8" cy="8" r="1"/></svg><span>Detalhes</span></button>
      <button type="button" data-check-target="product-variants"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/></svg><span>Variações</span></button>
      <button type="button" data-check-target="product-logistics"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h12v13H3zM15 9h4l3 4v4h-7"/><circle cx="7" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg><span>Logística</span></button>
    </nav>
    <p class="gestao-form-error" role="alert" data-product-form-error hidden></p>
    <p class="editor-loading" role="status" data-editor-loading>Carregando informações do produto…</p>
    <div class="product-layout">
      <div class="product-fields">
        <section class="product-section" id="product-photos" aria-labelledby="photos-title">
          <div class="section-heading editor-photo-heading">
            <div class="editor-section-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m3 17 6-6 4 4 3-3 5 5"/></svg><div><h2 id="photos-title">Fotos do produto</h2><p>Organize as fotos e defina a principal.</p></div></div>
            <span class="editor-photo-count" data-photo-count>0 de 12</span>
          </div>
          <input id="catalog-image-files" type="file" accept="image/jpeg,image/png,image/webp" multiple data-image-files disabled hidden aria-label="Selecionar fotos do produto">
          <div class="editor-photo-strip">
            <div class="product-gallery" data-editor-gallery></div>
            <button type="button" class="editor-add-photo" data-photo-add disabled><span aria-hidden="true">+</span><strong>Adicionar fotos</strong></button>
          </div>
          <div class="editor-photo-toolbar" data-photo-toolbar hidden role="group" aria-label="Ações da foto selecionada">
            <button type="button" data-photo-main="0" aria-label="Definir como principal" title="Definir como principal">☆</button>
            <button type="button" data-photo-left="0" aria-label="Mover para a esquerda" title="Mover para a esquerda">←</button>
            <button type="button" data-photo-right="0" aria-label="Mover para a direita" title="Mover para a direita">→</button>
            <button type="button" data-photo-remove="0" aria-label="Remover foto selecionada" title="Remover foto selecionada"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/></svg></button>
          </div>
          <div class="catalog-pending-photos" data-pending-photos aria-live="polite"></div>
          <p class="field-note editor-photo-feedback" data-image-capability role="status"></p>
          </section>
        <section class="product-section editor-main-fields" id="product-basics" aria-labelledby="basics-title">
          <div class="editor-field-heading"><span class="editor-section-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/></svg><h2 id="basics-title">Informações principais</h2></span></div>
          <div class="product-basic-grid editor-essential-grid">
            <label class="field-name">Nome do produto <em>*</em><input name="nome" required minlength="2" maxlength="120" placeholder="Ex.: Conjunto feminino de linho"></label>
            ${field('sku', 'SKU (código) <em>*</em>', 'required maxlength="60" pattern="[A-Za-z0-9._\\-]+" title="Use letras, números, ponto, hífen ou sublinhado" placeholder="Código único"')}
            <div id="product-pricing" class="editor-price-field">${field('preco', 'Preço de venda (R$) <em>*</em>', 'type="number" required min="0" step="0.01" placeholder="0,00"')}</div>
            <div class="editor-category-field"><label for="editor-category">Categoria</label><div class="editor-select-with-action"><select id="editor-category" name="categoriaId" data-product-category-select><option value="">Sem categoria</option></select><button type="button" class="category-refresh" data-refresh-categories title="Atualizar categorias do Bling" aria-label="Atualizar categorias do Bling">↻</button></div>
              <button type="button" class="btn btn-outline" data-new-category style="margin-top:8px">+ Nova categoria</button>
              <div data-category-create-panel hidden style="margin-top:10px">
                <label>Nome da categoria<input data-category-name maxlength="120" placeholder="Ex.: Shorts e Shorts-saia"></label>
                <label>Categoria principal<select data-category-parent><option value="">Nenhuma (categoria principal)</option></select></label>
                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
                  <button type="button" class="btn btn-primary" data-category-create>Cadastrar no Bling</button>
                  <button type="button" class="btn btn-outline" data-category-cancel>Cancelar</button>
                </div>
                <p class="field-note" data-category-create-status role="status" aria-live="polite"></p>
              </div>
            </div>
            ${field('marca', 'Marca', 'maxlength="100" placeholder="Informe a marca"')}
          </div>
        </section>
        <section class="product-section" data-unit-cost-section hidden aria-labelledby="unit-cost-title">
          <div class="section-heading"><div><h2 id="unit-cost-title">Custo unitário · Gestão</h2><p>Controle financeiro privado por SKU. Não depende de fornecedor ou Bling.</p></div></div>
          <div class="editor-extra-grid">
            <label>Produto / variação<select data-unit-cost-target></select></label>
            <label>Custo unitário (R$)<input type="number" min="0" step="0.01" max="21474836.47" data-unit-cost-value disabled placeholder="Não cadastrado"></label>
          </div>
          <p class="field-note" data-unit-cost-margin></p>
          <button type="button" class="btn btn-primary" data-unit-cost-save disabled>Salvar apenas custo</button>
          <p class="field-note" data-unit-cost-status role="status" aria-live="polite"></p>
          <details class="editor-advanced-disclosure"><summary>Rentabilidade no Mercado Livre</summary>
            <p class="field-note">Consulte tarifas oficiais de um anúncio vinculado ao SKU escolhido. Não publica nem modifica o anúncio.</p>
            <div class="editor-extra-grid">
              <label>Código do anúncio MLB<input type="text" data-unit-cost-ml maxlength="20" placeholder="MLB1234567890"></label>
              <button type="button" class="btn btn-outline" data-unit-cost-quote disabled>Consultar rentabilidade</button>
            </div><div class="field-note" data-unit-cost-quote-result role="status" aria-live="polite"></div>
          </details>
        </section>
        <section class="product-section editor-description-section" id="product-description" aria-labelledby="description-title">
          <div class="editor-field-heading"><span class="editor-section-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h8"/></svg><h2 id="description-title">Descrição</h2></span></div>
          <div class="editor-description-fields">
            <label class="editor-description-label">Descrição curta<textarea name="descricaoCurta" maxlength="500" rows="2" placeholder="Resumo do produto"></textarea><span class="editor-character-count" data-description-count>0/500</span></label>
            <label class="editor-description-label">Descrição completa e medidas<textarea name="descricaoComplementar" rows="4" maxlength="10000" placeholder="Tecido, modelagem, composição e medidas"></textarea><span class="editor-character-count" data-full-description-count>0/10000</span></label>
          </div>
        </section>
        <section class="product-section editor-extra-fields" id="product-more">
          <details class="editor-more-disclosure">
            <summary><span class="editor-section-title"><span>Mais informações <small>(opcional)</small></span></span><span aria-hidden="true">⌄</span></summary>
            <div class="editor-extra-grid">
              <label>Coleção da loja<input name="colecao" maxlength="80" placeholder="Ex.: Verão 2027"></label>
              <label class="field-segment">Segmento / gênero da loja<input name="segmento" maxlength="80" placeholder="Ex.: Feminino, infantil, unissex"></label>
              <label>Preço promocional da loja (R$)<input type="number" name="precoPromocional" min="0.01" step="0.01" placeholder="Opcional, menor que o preço normal"></label>
              <label class="product-switch"><input type="checkbox" name="ativo" checked><span></span>Produto ativo após salvar</label>
                          <fieldset class="field-tags"><legend>Tags de destaque na loja</legend>
              <div class="merchandising-tag-list">
                ${[['novo','Novidade'],['mais-vendido','Mais vendido'],['oferta','Oferta'],['escolha-da-semana','Escolha da semana'],['destaque','Destaque']].map(([value,label]) =>
                  `<label class="merchandising-tag"><input type="checkbox" name="storeTag" value="${value}"><span>${label}</span></label>`).join('')}
              </div>
              <small>Marcadores da vitrine ANAROSA, vinculados ao produto do Bling. Não alteram as tags internas do ERP.</small>
              <button type="button" class="btn btn-soft" data-save-merchandising hidden>Salvar tags e informações da loja</button>
            </fieldset>
            </div>
            <p class="field-note">O preço promocional e os destaques são da loja ANAROSA. Salvar como rascunho deixa o produto inativo no Bling.</p>
          </details>
        </section>
        <section class="product-section editor-links-section">
          <details class="image-url-editor"><summary><span class="editor-section-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m10 13 4-4M9 15l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M15 9l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(0 1) scale(.95)"/></svg><span>Links de imagens <small>(opcional)</small></span></span><span aria-hidden="true">⌄</span></summary>
            <label>Links HTTPS, um por linha (até 12)<textarea name="images" rows="3" placeholder="https://…"></textarea></label>
            <p class="field-note">Até 12 fotos JPG, PNG ou WebP, de até 3 MB cada. Os arquivos são enviados ao salvar. O envio requer autorização no Bling e armazenamento no Supabase.</p>
          </details>
        </section>
        <section class="product-section" id="product-videos" aria-labelledby="videos-title">
          <details class="editor-video-disclosure">
            <summary><span class="editor-section-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/></svg><h2 id="videos-title">Vídeos do produto <small data-editor-video-count></small></h2></span><span aria-hidden="true">⌄</span></summary>
          <div class="catalog-file-upload">
            <label for="catalog-video-files">Adicionar vídeos do celular ou computador</label>
            <input id="catalog-video-files" type="file" accept="video/mp4,video/webm" multiple data-video-files disabled>
            <p class="field-note">Os vídeos são salvos na loja ANAROSA, separados das fotos do Bling. O envio aos marketplaces depende dos recursos de cada canal.</p>
            <div class="product-video-grid" data-video-gallery></div>
            <div class="product-video-grid" data-pending-videos aria-live="polite"></div>
            <p class="field-note" data-video-capability></p>
            <textarea name="videos" hidden aria-hidden="true" tabindex="-1"></textarea>
            <button type="button" class="btn btn-soft" data-save-videos hidden>Salvar vídeos da loja</button>
          </div>
          </details>
        </section>
        <section class="product-section" id="product-variants" aria-labelledby="variants-title">
          <div class="section-heading"><div><h2 id="variants-title">Variações</h2><p>SKU e preço próprios para cada combinação.</p></div><button type="button" class="btn btn-outline btn-small" data-size-grid>Criar grade P a XG</button></div>
          <details class="editor-variant-tools"><summary>Gerar grade de tamanhos e cores</summary><div class="variant-matrix-generator">
            <label>Cores (separadas por vírgula)<input type="text" data-matrix-colors placeholder="Preto, Branco, Bege" maxlength="240"></label>
            <label>Tamanhos (separados por vírgula)<input type="text" data-matrix-sizes placeholder="P, M, G, GG" maxlength="180"></label>
            <button type="button" class="btn btn-outline" data-generate-matrix>Gerar combinações</button>
          </div>
          <p class="field-note">Ex.: 2 cores × 3 tamanhos = 6 combinações. As variações existentes são preservadas.</p></details>
          <p class="field-note" data-product-form-variant-note hidden>Desative variações existentes para preservar o histórico e o estoque.</p>
          <div class="variant-table-wrap"><div data-editor-variants></div></div>
          <p class="variant-empty" data-variant-empty>Produto sem variações. Adicione os tamanhos e cores disponíveis.</p>
          <button type="button" class="btn btn-soft" data-add-variant>＋ Adicionar variação</button>
          <p class="field-note">GTIN / código de barras é diferente do SKU. Sua edição deve ser feita no Bling; este formulário não altera o GTIN.</p>
        </section>
        <section class="product-section" id="product-logistics" aria-labelledby="logistics-title">
          <details class="editor-advanced-disclosure">
            <summary><span class="editor-section-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/></svg><h2 id="logistics-title">Configurações avançadas</h2></span><span aria-hidden="true">⌄</span></summary>
            <div class="editor-extra-grid editor-erp-fields">
              ${field('unidade', 'Unidade de venda', 'maxlength="6" placeholder="UN"')}
              ${field('gtin', 'GTIN / EAN', 'maxlength="14" placeholder="SEM GTIN ou código do fabricante"')}
            </div>
            <div class="section-heading editor-logistics-heading"><div><h3>Estoque e logística</h3><p>Ajuste o saldo por SKU e depósito.</p></div><button type="button" class="btn btn-outline btn-small" data-editor-stock disabled>Ajustar estoque</button></div>
          <p class="field-note" data-stock-availability>Salve o produto para cadastrar estoque no depósito existente.</p>
          <div class="product-logistics-grid">${[
            ['pesoLiquido', 'Peso líquido (kg)'], ['pesoBruto', 'Peso bruto (kg)'], ['volumes', 'Volumes'],
            ['largura', 'Largura (cm)'], ['altura', 'Altura (cm)'], ['profundidade', 'Profundidade (cm)'],
          ].map(([name, label]) => field(name, label, `type="number" min="0" step="${name === 'volumes' ? '1' : '0.001'}"`)).join('')}</div>
          <details class="product-fiscal"><summary>Informações fiscais</summary><div class="product-logistics-grid">
            <label>Origem<select name="origem"><option value="">Não informada</option>${Array.from({ length: 9 }, (_, i) => `<option value="${i}">${i}</option>`).join('')}</select></label>
            ${field('ncm', 'NCM', 'inputmode="numeric" maxlength="8"')}${field('cest', 'CEST', 'inputmode="numeric" maxlength="7"')}
          </div><p class="field-note">Use as classificações conferidas com sua contabilidade.</p></details>
          </details>
        </section>
      </div>
      <aside class="product-summary" aria-label="Prévia e situação do produto">
        <section class="product-section preview-card" tabindex="-1" data-product-preview>
          <div class="section-heading"><h2>Prévia do produto</h2><span class="preview-label">Visualização</span></div>
          <div class="preview-image"><img data-preview-image src="../assets/products/placeholder.svg" alt="Produto sem foto"><button type="button" data-preview-prev aria-label="Foto anterior">‹</button><button type="button" data-preview-next aria-label="Próxima foto">›</button></div>
          <div class="preview-dots" data-preview-dots></div>
          <h3 data-preview-name>Nome do produto</h3><p class="preview-description" data-preview-description>Os detalhes da sua peça aparecem aqui.</p>
          <strong class="preview-price" data-preview-price>R$ 0,00</strong><p class="field-note">Prévia das alterações do formulário.</p>
        </section>
        <section class="product-section"><div class="section-heading"><h2>Status do cadastro</h2><span class="product-status" data-product-status>Não salvo</span></div><p class="field-note" data-product-status-note>Este produto ainda não foi cadastrado.</p></section>
        <section class="product-section"><div class="section-heading"><h2>Checklist do produto</h2><span class="field-note" data-checklist-count>0 de 5</span></div><progress max="5" value="0" data-checklist-progress aria-label="Informações preenchidas"></progress><div class="product-checklist" data-product-checklist></div><p class="field-note">Conferência de preenchimento. Estoque e canais são verificados separadamente.</p></section>
        <section class="product-section"><h2>Canais de venda</h2><div class="product-channel"><span class="channel-symbol">♔</span><span>Loja Anarosa<small data-store-channel>Cadastro ainda não salvo</small></span></div><div class="product-channel"><span class="channel-symbol">M</span><span>Mercado Livre<small>Vínculo não informado pela integração</small></span></div><div class="product-channel"><span class="channel-symbol">S</span><span>Shopee<small>Vínculo não informado pela integração</small></span></div><a class="channel-link" href="#/integracao">Consultar integração Bling ↗</a></section>
      </aside>
    </div>
    <div class="product-footer"><button type="button" class="btn btn-outline" data-product-drawer-close>Voltar aos produtos</button><span class="field-note">As alterações são confirmadas após a resposta do Bling.</span></div>`;
  const $ = (selector) => form.querySelector(selector);
  const values = () => form.images.value.split('\n').map((s) => s.trim()).filter(Boolean);
  const photos = () => values().filter((url) => { try { return new URL(url).protocol === 'https:'; } catch { return false; } });
  const filesInput = $('[data-image-files]');
  const pendingContainer = $('[data-pending-photos]');
  const videoInput = $('[data-video-files]');
  const pendingVideoContainer = $('[data-pending-videos]');
  const videoUrls = () => form.videos.value.split('\n').map(s => s.trim()).filter(Boolean);
  function releasePreviews() {
    pendingPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    pendingPreviewUrls = [];
  }
  function showPendingFiles() {
    releasePreviews();
    pendingContainer.replaceChildren();
    pendingFiles.forEach((file) => {
      const figure = document.createElement('figure');
      const image = document.createElement('img');
      const caption = document.createElement('figcaption');
      const objectUrl = URL.createObjectURL(file);
      pendingPreviewUrls.push(objectUrl);
      image.src = objectUrl;
      image.alt = 'Foto selecionada aguardando envio';
      caption.textContent = file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remover';
      remove.dataset.pendingPhotoRemove = String(pendingContainer.childElementCount);
      remove.setAttribute('aria-label', `Remover foto ${file.name} da seleção`);
      figure.append(image, caption, remove);
      pendingContainer.append(figure);
    });
  }
  pendingContainer.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-pending-photo-remove]');
    if (!remove || busy) return;
    pendingFiles.splice(Number(remove.dataset.pendingPhotoRemove), 1);
    $('[data-image-capability]').textContent = pendingFiles.length
      ? `${pendingFiles.length} foto(s) pronta(s) para enviar. Clique em Salvar para publicar.`
      : 'As fotos selecionadas serão enviadas ao salvar.';
    showPendingFiles();
    refresh();
  });
  filesInput.addEventListener('change', () => {
    const files = [...filesInput.files];
    if (!binaryUpload || !imagePermission) {
      filesInput.value = '';
      return;
    }
    filesInput.value = ''; // permite selecionar a mesma foto novamente após removê-la
    if (!files.length) return;
    const unique = files.filter((file) => !pendingFiles.some((existing) =>
      existing.name === file.name && existing.size === file.size &&
      existing.lastModified === file.lastModified));
    const combined = values().length + pendingFiles.length + unique.length;
    if (combined > 12 || unique.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
        || file.size < 1 || file.size > 3 * 1024 * 1024)) {
      const note = $('[data-image-capability]');
      note.textContent = 'Selecione até 12 imagens no total, JPG, PNG ou WebP, com no máximo 3 MB cada.';
      return;
    }
    pendingFiles.push(...unique);
    $('[data-image-capability]').textContent = pendingFiles.length
      ? `${pendingFiles.length} foto(s) pronta(s) para enviar. Clique em Salvar para publicar.`
      : 'As fotos selecionadas serão enviadas ao salvar.';
    showPendingFiles();
    refresh();
  });

  function releaseVideoPreviews() {
    pendingVideoPreviewUrls.forEach(url => URL.revokeObjectURL(url));
    pendingVideoPreviewUrls = [];
  }
  function renderPendingVideos() {
    releaseVideoPreviews();
    pendingVideoContainer.replaceChildren();
    pendingVideos.forEach((file, index) => {
      const figure = document.createElement('figure');
      figure.className = 'product-video-card';
      const video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      const preview = URL.createObjectURL(file);
      pendingVideoPreviewUrls.push(preview);
      video.src = preview;
      const caption = document.createElement('figcaption');
      caption.textContent = file.name + ' · aguardando envio';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.dataset.pendingVideoRemove = String(index);
      remove.textContent = 'Remover da seleção';
      remove.disabled = busy;
      figure.append(video, caption, remove);
      pendingVideoContainer.append(figure);
    });
  }
  function renderVideos() {
    const urls = videoUrls();
    $('[data-video-gallery]').innerHTML = urls.map((url, index) => `
      <figure class="product-video-card">
        <video src="${esc(url)}" controls playsinline preload="metadata" aria-label="Vídeo ${index + 1} do produto"></video>
        <figcaption>Vídeo ${index + 1} · salvo na loja</figcaption>
        <button type="button" data-video-remove="${index}" ${!videoPermission || busy ? 'disabled' : ''}>Remover vídeo</button>
      </figure>`).join('');
  }
  pendingVideoContainer.addEventListener('click', event => {
    const button = event.target.closest('[data-pending-video-remove]');
    if (!button || busy) return;
    pendingVideos.splice(Number(button.dataset.pendingVideoRemove), 1);
    renderPendingVideos();
    refresh();
  });
  $('[data-video-gallery]').addEventListener('click', event => {
    const button = event.target.closest('[data-video-remove]');
    if (!button || busy || !videoPermission) return;
    const urls = videoUrls();
    urls.splice(Number(button.dataset.videoRemove), 1);
    form.videos.value = urls.join('\n');
    renderVideos();
    refresh();
  });
  videoInput.addEventListener('change', () => {
    const files = [...videoInput.files];
    videoInput.value = '';
    if (!videoPermission || !files.length) return;
    const unique = files.filter(file => !pendingVideos.some(existing =>
      existing.name === file.name && existing.size === file.size && existing.lastModified === file.lastModified));
    if (videoUrls().length + pendingVideos.length + unique.length > 3 ||
        unique.some(file => !['video/mp4', 'video/webm'].includes(file.type) ||
          file.size < 1 || file.size > 30 * 1024 * 1024)) {
      $('[data-video-capability]').textContent = 'Escolha até 3 vídeos em MP4/WebM, com no máximo 30 MB cada.';
      return;
    }
    pendingVideos.push(...unique);
    $('[data-video-capability]').textContent = pendingVideos.length +
      ' vídeo(s) selecionado(s). Salve o produto para enviar.';
    renderPendingVideos();
    refresh();
  });
  function refresh() {
    const urls = photos();
    $('[data-photo-count]').textContent = (urls.length + pendingFiles.length) + ' de 12';
    $('[data-photo-add]').disabled = !imagePermission || busy || urls.length + pendingFiles.length >= 12;
    $('[data-editor-video-count]').textContent = (videoUrls().length + pendingVideos.length) + ' / 3';
    imageIndex = Math.max(0, Math.min(imageIndex, urls.length - 1));
    syncPhotoSelection(urls);
    $('[data-preview-image]').src = urls[imageIndex] || '../assets/products/placeholder.svg';
    $('[data-preview-image]').alt = form.nome.value || 'Produto sem foto';
    $('[data-preview-name]').textContent = form.nome.value || 'Nome do produto';
    $('[data-preview-description]').textContent = form.descricaoCurta.value || 'Os detalhes da sua peça aparecem aqui.';
    const price = Number(form.preco.value) || 0;
    const sale = Number(form.precoPromocional.value);
    $('[data-preview-price]').textContent = form.precoPromocional.value && sale > 0 && sale < price
      ? `${money(sale)} · de ${money(price)}`
      : money(price);
    $('[data-description-count]').textContent = `${form.descricaoCurta.value.length}/500`;
    $('[data-full-description-count]').textContent = `${form.descricaoComplementar.value.length}/10000`;

    $('[data-preview-prev]').disabled = $('[data-preview-next]').disabled = urls.length < 2;
    $('[data-preview-dots]').textContent = urls.map((_, i) => i === imageIndex ? '●' : '○').join(' ');
    const rows = [...form.querySelectorAll('.variant-edit-row')];
    $('[data-variant-empty]').hidden = rows.length > 0;
    const checks = [
      ['Informações básicas', form.nome.value.trim().length >= 2 && form.sku.validity.valid && !!form.sku.value, 'product-basics'],
      ['Fotos do produto', (urls.length + pendingFiles.length) > 0 && urls.length === values().length && (urls.length + pendingFiles.length) <= 12, 'product-photos'],
      ['Descrição completa', !!form.descricaoComplementar.value.trim(), 'product-description'],
      ['Preço de venda', !!form.preco.value && form.preco.validity.valid, 'product-pricing'],
      ['Variações ou produto simples', !rows.length || rows.every((r) => [...r.querySelectorAll('input')].every((i) => i.validity.valid) && (r.querySelector('[data-v-size]').value.trim() || r.querySelector('[data-v-color]').value.trim())), 'product-variants'],
    ];
    const complete = checks.filter((c) => c[1]).length;
    $('[data-checklist-count]').textContent = `${complete} de 5 completos`;
    $('[data-checklist-progress]').value = complete;
    $('[data-product-checklist]').innerHTML = checks.map(([label, done, target]) =>
      `<button type="button" data-check-target="${target}"><span class="check-box ${done ? 'is-complete' : ''}" aria-label="${done ? 'Preenchido' : 'Pendente'}">${done ? '✓' : ''}</span>${label}<span>›</span></button>`).join('');
  }
  $('[data-preview-image]').addEventListener('error', (e) => {
    if (!e.target.src.endsWith('/placeholder.svg')) e.target.src = '../assets/products/placeholder.svg';
  });
  function syncPhotoSelection(urls=photos()) {
    form.querySelectorAll('[data-photo-open]').forEach(btn=>btn.setAttribute('aria-pressed',String(Number(btn.dataset.photoOpen)===imageIndex)));
    const toolbar=$('[data-photo-toolbar]');
    toolbar.hidden=!urls.length;
    const disabled=!imagePermission||busy||!urls.length;
    for(const [key,unavailable] of [['main',imageIndex===0],['left',imageIndex===0],['right',imageIndex>=urls.length-1],['remove',false]]){
      const btn=toolbar.querySelector('[data-photo-'+key+']');
      btn.setAttribute('data-photo-'+key,String(imageIndex));
      btn.disabled=disabled||unavailable;
    }
  }
  function gallery() {
    $('[data-editor-gallery]').innerHTML = photos().map((url,i)=>`
      <figure class="gallery-photo" draggable="${imagePermission&&!busy}" data-photo-index="${i}">
        <button type="button" class="photo-open" data-photo-open="${i}" aria-label="Selecionar foto ${i+1}" aria-pressed="false"><img src="${esc(url)}" alt="Foto ${i+1} do produto" loading="lazy" decoding="async"></button>
        ${i===0?'<span class="primary-photo">★ Principal</span>':''}
      </figure>`).join('');
    $('[data-editor-gallery]').querySelectorAll('img').forEach(img=>img.addEventListener('error',()=>{if(!img.src.endsWith('/placeholder.svg'))img.src='../assets/products/placeholder.svg';}));
    refresh();
  }
  function changePhotos(list) { form.images.value = list.join('\n'); gallery(); }
  let dragging = null;
  $('[data-editor-gallery]').addEventListener('dragstart', (e) => {
    dragging = Number(e.target.closest('[data-photo-index]')?.dataset.photoIndex);
    if (!imagePermission || busy || !Number.isInteger(dragging)) return e.preventDefault();
    e.dataTransfer.setData('text/plain', String(dragging));
  });
  $('[data-editor-gallery]').addEventListener('dragover', (e) => { if (imagePermission && !busy) e.preventDefault(); });
  $('[data-editor-gallery]').addEventListener('drop', (e) => {
    e.preventDefault();
    const target = e.target.closest('[data-photo-index]');
    if (!imagePermission || busy || dragging === null || !target) return;
    const list = photos(), [moved] = list.splice(dragging, 1);
    if (moved) { imageIndex=Number(target.dataset.photoIndex); list.splice(imageIndex, 0, moved); changePhotos(list); }
    dragging = null;
  });
  $('[data-editor-gallery]').addEventListener('dragend', () => { dragging = null; });
  function row(v = {}) {
    const el = document.createElement('div');
    el.className = 'variant-edit-row';
    el.dataset.variantId = v.id || '';
    const size = /(?:^|;)Tamanho:([^;]+)/i.exec(v.nome || '')?.[1] || '';
    const color = /(?:^|;)Cor:([^;]+)/i.exec(v.nome || '')?.[1] || '';
    el.innerHTML = `<label>Tamanho<input data-v-size value="${esc(size)}" maxlength="20" placeholder="M"></label><label>Cor<input data-v-color value="${esc(color)}" maxlength="30" placeholder="Bege"></label><label>SKU <em>*</em><input data-v-sku required pattern="[A-Za-z0-9._\\-]+" value="${esc(v.sku)}" maxlength="60"></label><label>Preço (R$) <em>*</em><input data-v-price required type="number" min="0" step="0.01" value="${esc(v.preco ?? form.preco.value)}"></label><span class="variant-balance">Saldo<small>${Number.isFinite(v.stock) ? esc(v.stock) : v.id ? 'Consultar' : 'Após salvar'}</small></span><label class="variant-active"><input data-v-active type="checkbox" ${v.ativo !== false ? 'checked' : ''}> Ativa</label>${v.id ? '<span class="field-note" title="Variação cadastrada">✓</span>' : '<button type="button" class="variant-remove" data-v-remove aria-label="Remover nova variação">×</button>'}`;
    $('[data-editor-variants]').append(el);
    refresh();
  }
  function activateEditorNav(target){
    const buttons=[...form.querySelectorAll('.product-section-nav button')];
    if(!buttons.some(b=>b.dataset.checkTarget===target))return;
    buttons.forEach(b=>{if(b.dataset.checkTarget===target)b.setAttribute('aria-current','location');else b.removeAttribute('aria-current');});
  }
  form.addEventListener('invalid',e=>{for(let d=e.target.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;},true);
  function costControls() {
    const disabled = !ready || busy || costBusy || !costState;
    $('[data-unit-cost-target]').disabled = !ready || busy || costBusy;
    $('[data-unit-cost-value]').disabled = disabled;
    $('[data-unit-cost-save]').disabled = disabled;
    $('[data-unit-cost-quote]').disabled = disabled || costState?.precoCusto == null;
    $('[data-unit-cost-ml]').disabled = disabled;
  }
  function costMargin() {
    const value = $('[data-unit-cost-value]').value;
    const cost = Number(value), price = Number($('[data-unit-cost-target]').selectedOptions[0]?.dataset.price);
    $('[data-unit-cost-margin]').textContent = value !== '' && Number.isFinite(cost) && Number.isFinite(price)
      ? 'Margem bruta antes de taxas: ' + money(price-cost) + (price > 0 ? ' (' + ((price-cost)/price*100).toFixed(2).replace('.',',') + '%)' : '')
      : 'Informe o custo para calcular a margem bruta.';
  }
  async function loadUnitCost() {
    const key=++costRequest, id=$('[data-unit-cost-target]').value;
    costState=null;costBusy=true;
    $('[data-unit-cost-value]').value='';
    $('[data-unit-cost-quote-result]').textContent='';
    $('[data-unit-cost-status]').textContent='Consultando custo registrado…';
    costControls();
    try {
      const result=await window.GestaoApi.getUnitCost(id);
      if(key!==costRequest)return;
      if(!result.ok||result.blingId!==id)throw new Error('Custo não confirmado.');
      costState=result;
      $('[data-unit-cost-value]').value=result.precoCusto??'';
      $('[data-unit-cost-status]').textContent=result.precoCusto==null?'Custo ainda não cadastrado.':'Custo confirmado na Gestão Anarosa.';
    }catch(err){
      if(key===costRequest)$('[data-unit-cost-status]').textContent=err.message||'Falha ao consultar custo.';
    }finally{if(key===costRequest){costBusy=false;costMargin();costControls();}}
  }
  async function saveUnitCost() {
    if(!ready||busy||costBusy||!costState)return;
    const input=$('[data-unit-cost-value]');
    if(input.value===''||!input.checkValidity()){input.reportValidity();return;}
    const value=Number(input.value);
    if(!Number.isFinite(value)||value<0)return;
    const state=costState,key=costRequest;
    if(!confirm('Registrar '+money(value)+' de custo por unidade para o SKU '+state.sku+'? Nenhum preço de venda será alterado.'))return;
    costBusy=true;costControls();
    $('[data-unit-cost-status]').textContent='Salvando custo…';
    try{
      const result=await window.GestaoApi.saveUnitCost({blingId:state.blingId,sku:state.sku,precoCusto:value,revision:state.revision,operationKey:crypto.randomUUID()});
      if(key!==costRequest)return;
      if(!result.costVerified||result.precoCusto!==value)throw new Error('Gravação não confirmada.');
      costState=result;
      $('[data-unit-cost-value]').value=result.precoCusto;
      $('[data-unit-cost-status]').textContent='Custo registrado e confirmado na Gestão.';
      $('[data-unit-cost-quote-result]').textContent='';
    }catch(err){
      if(key!==costRequest)return;
      const msg=err.message||'Gravação não confirmada.';
      await loadUnitCost();
      if($('[data-unit-cost-target]').value===state.blingId)$('[data-unit-cost-status]').textContent=msg+' Confira o valor relido antes de tentar novamente.';
    }finally{if(key===costRequest){costBusy=false;costMargin();costControls();}}
  }
  async function quoteUnitCost() {
    if(!ready||busy||costBusy||!costState||costState.precoCusto==null)return;
    const id=$('[data-unit-cost-ml]').value.trim().toUpperCase(), resultEl=$('[data-unit-cost-quote-result]'), state=costState,key=costRequest;
    if(!/^MLB[0-9]{8,16}$/.test(id)){resultEl.textContent='Informe um código MLB válido.';return;}
    costBusy=true;costControls();resultEl.textContent='Consultando a API oficial…';
    try{
      const d=await window.GestaoApi.mercadoLivreControl('detail',{id});
      const item=d.item;
      const skuMatch=(item?.attributes||[]).some(a=>a.id==='SELLER_SKU'&&a.value_name===state.sku)||
        (item?.variations||[]).some(v=>(v.attributes||[]).some(a=>a.id==='SELLER_SKU'&&a.value_name===state.sku));
      if(!d.ok||!skuMatch)throw new Error('A API não confirmou o SKU no anúncio.');
      const q=await window.GestaoApi.mercadoLivreControl('fees',{id});
      if(!q.ok||q.itemId!==id||q.currency!=='BRL'||!Number.isFinite(q.price)||q.price!==item.price)throw new Error('Cotação não confirmada ou preço mudou.');
      if(key!==costRequest)return;
      resultEl.replaceChildren();
      for(const quote of q.quotes||[]){
        if(!quote.available||typeof quote.saleFee!=='number'||!Number.isFinite(quote.saleFee)||quote.saleFee<0)continue;
        const line=document.createElement('p');
        const margin=q.price-state.precoCusto-quote.saleFee;
        line.textContent=(quote.type==='gold_pro'?'Premium':'Clássico')+': tarifa '+money(quote.saleFee)+' · resultado antes de frete e impostos '+money(margin);
        resultEl.append(line);
      }
      if(!resultEl.children.length)resultEl.textContent='Tarifa indisponível.';
    }catch(err){if(key===costRequest)resultEl.textContent=err.message||'Cotação indisponível.';}
    finally{if(key===costRequest){costBusy=false;costControls();}}
  }
  $('[data-unit-cost-target]').addEventListener('change',loadUnitCost);
  $('[data-unit-cost-value]').addEventListener('input',costMargin);
  $('[data-unit-cost-save]').addEventListener('click',saveUnitCost);
  $('[data-unit-cost-quote]').addEventListener('click',quoteUnitCost);
  form.addEventListener('input', (e) => {
    form.querySelectorAll('[data-v-sku],[data-v-size],[data-v-color]').forEach((input) => input.setCustomValidity(''));
    if (e.target === form.images) gallery(); else refresh();
  });
  form.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-add-variant')) { row(); $('[data-editor-variants]').lastElementChild.querySelector('input').focus(); }
    if (button.hasAttribute('data-size-grid')) {
      const existing = new Set([...form.querySelectorAll('[data-v-size]')].map((input) => input.value.trim().toUpperCase()));
      for (const size of ['P', 'M', 'G', 'GG', 'XG']) if (!existing.has(size)) row({ nome: `Tamanho:${size}`, sku: form.sku.value ? `${form.sku.value}-${size}` : '' });
    }
    if (button.hasAttribute('data-generate-matrix')) {
      const parse = (text,limit) => [...new Set(text.split(',').map(v=>v.trim()).filter(Boolean))].slice(0,limit);
      const colors=parse($('[data-matrix-colors]').value,20);
      const sizes=parse($('[data-matrix-sizes]').value,20);
      if (!colors.length && !sizes.length) {
        alert('Informe pelo menos uma cor ou um tamanho.');
        return;
      }
      if ([...colors,...sizes].some(v=>v.length>30||/[;:]/.test(v))) {
        alert('Use nomes com até 30 caracteres e sem : ou ;');
        return;
      }
      const possible=(colors.length||1)*(sizes.length||1);
      if (possible>100) { alert('Máximo de 100 combinações no cadastro.');return; }
      const already=new Set([...form.querySelectorAll('.variant-edit-row')].map(el=>[
        el.querySelector('[data-v-size]').value.trim().toLocaleLowerCase('pt-BR'),
        el.querySelector('[data-v-color]').value.trim().toLocaleLowerCase('pt-BR'),
      ].join('|')));
      const existingSkus=new Set([...form.querySelectorAll('[data-v-sku]')].map(el=>el.value.toUpperCase()));
      const slug=(v)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'')
        .replace(/[^A-Za-z0-9]+/g,'-').replace(/^-+|-+$/g,'').toUpperCase();
      let created=0;
      for (const color of colors.length?colors:['']) {
        for (const size of sizes.length?sizes:['']) {
          const key=[size.toLocaleLowerCase('pt-BR'),color.toLocaleLowerCase('pt-BR')].join('|');
          if(already.has(key))continue;
          const suffix=[color,size].filter(Boolean).map(slug).join('-');
          const sku=[form.sku.value.trim(),suffix].filter(Boolean).join('-').slice(0,60);
          if (!sku||existingSkus.has(sku.toUpperCase())) continue;
          row({ nome:[size?`Tamanho:${size}`:'',color?`Cor:${color}`:''].filter(Boolean).join(';'),
            sku,preco:form.preco.value||0 });
          already.add(key);existingSkus.add(sku.toUpperCase());created++;
        }
      }
      if(!created)alert('Todas as combinações já estão cadastradas ou usam SKUs repetidos.');
      refresh();
    }
    if (button.hasAttribute('data-v-remove')) { button.closest('.variant-edit-row').remove(); refresh(); }
    if (button.dataset.checkTarget) {
      const section = document.getElementById(button.dataset.checkTarget);
      if(section?.matches('#product-videos,#product-logistics')) section.querySelector('details').open = true;
      for(let d=section?.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;
      if(section?.closest('#product-basics,#product-pricing,#product-photos')) activateEditorNav('product-photos');
      else if(section?.id) activateEditorNav(section.id);

      section?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    if (button.hasAttribute('data-preview-open')) { $('[data-product-preview]').scrollIntoView({ block: 'center', behavior: 'smooth' }); $('[data-product-preview]').focus({ preventScroll: true }); }
    if (button.hasAttribute('data-photo-open')) { imageIndex = Number(button.dataset.photoOpen); refresh(); }
    if (button.hasAttribute('data-preview-prev') || button.hasAttribute('data-preview-next')) {
      imageIndex = (imageIndex + (button.hasAttribute('data-preview-prev') ? -1 : 1) + photos().length) % Math.max(photos().length, 1); refresh();
    }
    if (button.hasAttribute('data-photo-add')) {
      if (binaryUpload && !filesInput.disabled) filesInput.click();
      else { $('.image-url-editor').open = true; form.images.focus(); }
    }
    if (!imagePermission || busy) return;
    const action = ['Main', 'Left', 'Right', 'Remove'].find((key) => button.dataset['photo' + key] !== undefined);
    if (action) {
      const index = Number(button.dataset['photo' + action]), list = photos(), [url] = list.splice(index, 1);
      if(!url)return;
      if (action !== 'Remove') { imageIndex=action === 'Main' ? 0 : index + (action === 'Left' ? -1 : 1); list.splice(imageIndex,0,url); }
      else imageIndex=Math.min(index,Math.max(0,list.length-1));
      changePhotos(list);
    }
  });
  function setBusy(value) {
    busy = value;
    page.setAttribute('aria-busy', String(value));
    $('[data-product-form-submit]').disabled = $('[data-save-draft]').disabled = value || !ready;
    form.querySelectorAll('.product-fields input, .product-fields select, .product-fields textarea, [data-add-variant], [data-size-grid], [data-editor-stock], [data-new-category], [data-category-create], [data-category-cancel], [data-refresh-categories]').forEach((el) => {
      if (value) { el.dataset.wasDisabled = String(el.disabled); el.disabled = true; }
      else if (el.dataset.wasDisabled !== undefined) { el.disabled = el.dataset.wasDisabled === 'true'; delete el.dataset.wasDisabled; }
    });
    gallery();
    renderVideos();
    renderPendingVideos();
    costControls();
  }
  window.AnaProductEditor = {
    reset() {
      pendingFiles = []; pendingVideos = [];
      filesInput.value = ''; videoInput.value = '';
      releasePreviews(); releaseVideoPreviews();
      pendingContainer.replaceChildren(); pendingVideoContainer.replaceChildren();
      generation++; costRequest++; costState=null; costBusy=false;
      $('[data-unit-cost-section]').hidden=true;
      $('[data-unit-cost-target]').replaceChildren();
      $('[data-unit-cost-value]').value='';
      $('[data-unit-cost-ml]').value='';
      $('[data-unit-cost-status]').textContent='';
      $('[data-unit-cost-quote-result]').textContent='';
      ready = false; busy = false; savedProduct = null; imagePermission = false; binaryUpload = false; videoPermission = false; revision = null; imageIndex = 0;
      form.querySelectorAll('[data-was-disabled]').forEach((el) => { el.disabled = el.dataset.wasDisabled === 'true'; delete el.dataset.wasDisabled; });
      $('[data-editor-variants]').replaceChildren();
      $('[data-editor-identity]').hidden = true;
      $('.image-url-editor').open = false;
      $('.editor-video-disclosure').open = false;
      $('.editor-more-disclosure').open = false;
      $('.editor-advanced-disclosure').open = false;
      $('.editor-variant-tools').open = false;
      $('.product-fiscal').open = false;
      activateEditorNav('product-photos');
      form.images.value = ''; form.images.disabled = true;
      form.videos.value = ''; videoInput.disabled = true; $('[data-video-gallery]').replaceChildren();
      $('[data-matrix-colors]').value = '';
      $('[data-matrix-sizes]').value = '';
      form.colecao.value = '';
      form.segmento.value = '';
      form.precoPromocional.value = '';
      form.querySelectorAll('[name="storeTag"]').forEach((input) => { input.checked = false; });
      $('[data-editor-stock]').disabled = true;
      $('[data-stock-availability]').textContent = 'Salve o produto para cadastrar estoque no depósito existente.';
      $('[data-editor-loading]').hidden = false;
      $('[data-product-status]').textContent = 'Carregando';
      $('[data-product-status-note]').textContent = 'Consultando o cadastro e as permissões…';
      $('[data-image-capability]').textContent = 'Verificando permissão de imagens…';
      $('[data-video-capability]').textContent = 'Verificando armazenamento de vídeos…';
      $('[data-save-videos]').hidden = true;
      $('[data-store-channel]').textContent = 'Consultando cadastro…';
      $('[data-save-draft]').hidden = false;
      $('[data-save-merchandising]').hidden = true;
      setBusy(true);
    },
    cancel() { pendingFiles = []; pendingVideos = []; filesInput.value = ''; videoInput.value = ''; releasePreviews(); releaseVideoPreviews(); pendingContainer.replaceChildren(); pendingVideoContainer.replaceChildren(); generation++; costRequest++; costState=null; costBusy=false; },
    setBusy,
    async load(id, listing) {
      const request = generation;
      const response = await window.GestaoApi.getProductDetail(id || undefined);
      if (request !== generation) return false;
      const p = response.product;
      savedProduct = id ? p : null;
      revision = response.revision || null;
      imagePermission = response.capabilities?.images === true;
      binaryUpload = imagePermission && response.capabilities?.binaryUpload === true;
      videoPermission = response.capabilities?.videoUpload === true;
      for (const k of ['nome', 'sku', 'preco', 'marca', 'unidade', 'gtin', 'descricaoCurta', 'descricaoComplementar', 'pesoLiquido', 'pesoBruto', 'volumes']) {
        if (p[k] != null) form.elements[k].value = p[k];
      }
      if (id) { form.ativo.checked = p.ativo; form.categoriaId.value = p.categoriaId || ''; }
      form.colecao.value = p.merchandising?.colecao ?? '';
      form.segmento.value = p.merchandising?.segmento ?? '';
      form.precoPromocional.value = p.merchandising?.precoPromocional ?? '';
      const selectedTags = new Set(p.merchandising?.tags ?? []);
      form.querySelectorAll('[name="storeTag"]').forEach((input) => {
        input.checked = selectedTags.has(input.value);
      });
      const factor = Number(p.dimensoes?.unidadeMedida) === 0 ? 100 : Number(p.dimensoes?.unidadeMedida) === 2 ? 0.1 : 1;
      for (const k of ['largura', 'altura', 'profundidade']) form.elements[k].value = p.dimensoes?.[k] != null ? Number(p.dimensoes[k]) * factor : '';
      for (const k of ['origem', 'ncm', 'cest']) form.elements[k].value = p.tributacao?.[k] ?? '';
      for (const v of p.variacoes || []) row({ ...v, stock: listing?.variants?.find((item) => String(item.blingId) === String(v.id))?.stock });
      form.images.value = (p.images || []).join('\n');
      form.videos.value = (p.merchandising?.videos || []).join('\n');
      videoInput.dataset.wasDisabled = String(!videoPermission);
      $('[data-video-capability]').textContent = videoPermission ? 'Vídeos armazenados na ANAROSA; fotos continuam no Bling.' : 'Envio de vídeos indisponível neste momento.';
      renderVideos();
      form.images.dataset.wasDisabled = String(!imagePermission);
      filesInput.dataset.wasDisabled = String(!binaryUpload);
      $('[data-image-capability]').textContent = !imagePermission
        ? 'Galeria em leitura: o Bling ainda não autorizou gravar imagens.'
        : binaryUpload ? 'As fotos selecionadas serão enviadas ao salvar.'
        : 'As URLs podem ser usadas, mas o upload de arquivos ainda precisa ser habilitado no Supabase.';
      $('[data-editor-loading]').hidden = true;
      $('[data-editor-breadcrumb]').textContent = id ? 'Editar produto' : 'Novo produto';
      const identity=$('[data-editor-identity]');
      identity.textContent=id?[p.nome,p.sku?'SKU '+p.sku:''].filter(Boolean).join(' · '):'';
      identity.hidden=!id;
      $('[data-editor-save-label]').textContent = id ? 'Salvar alterações' : 'Publicar produto';
      $('[data-save-draft]').hidden = !!id;
      $('[data-save-merchandising]').hidden = !id;
      $('[data-save-videos]').hidden = !id;
      $('.product-switch').hidden = !id;
      $('[data-product-status]').textContent = id ? (p.ativo ? 'Ativo no Bling' : 'Inativo no Bling') : 'Não salvo';
      $('[data-product-status-note]').textContent = id ? 'Situação do último cadastro carregado. Alterações aguardam salvamento.' : 'Este produto ainda não foi cadastrado. Salve como rascunho ou publique na loja.';
      $('[data-store-channel]').textContent = id ? (p.ativo ? 'Cadastro ativo · vitrine depende da sincronização e estoque' : 'Cadastro inativo no Bling') : 'Cadastro ainda não salvo';
      $('[data-editor-stock]').dataset.wasDisabled = String(!id);
      $('[data-stock-availability]').textContent = id ? 'Os saldos da grade são os da listagem na abertura. Consulte e ajuste por depósito em “Ajustar estoque”. Salvar o cadastro não movimenta estoque.' : 'Salve o produto para cadastrar estoque no depósito existente.';
      ready = true; setBusy(false);
      const target=$('[data-unit-cost-target]');
      target.replaceChildren();
      if(id){
        const choices=(p.variacoes||[]).filter(v=>v.id&&v.sku);
        for(const v of choices.length?choices:[{id,sku:p.sku,nome:p.nome,preco:p.preco}]){
          if(!v.sku)continue;
          const o=document.createElement('option');
          o.value=String(v.id);o.dataset.price=String(v.preco??'');o.textContent=v.sku+' · '+(v.nome||'');
          target.append(o);
        }
      }
      $('[data-unit-cost-section]').hidden=!target.options.length;
      if(target.options.length)void loadUnitCost();
      return true;
    },
    fail() { $('[data-editor-loading]').hidden = true; $('[data-product-status]').textContent = 'Não carregado'; $('[data-product-status-note]').textContent = 'Não foi possível consultar o produto. Reabra o cadastro para tentar novamente.'; },
    async uploadSelectedPhotos() {
      if (!pendingFiles.length) return imagePermission ? values() : undefined;
      if (!binaryUpload || !imagePermission) throw new ProductEditorValidationError('Envio de arquivos não está habilitado nesta integração.');
      if (values().length + pendingFiles.length > 12) throw new ProductEditorValidationError('Máximo de 12 fotos por produto.');
      // Concluídos são retirados da fila. Uma falha posterior não reenvia a mesma imagem no retry.
      while (pendingFiles.length) {
        const photo = pendingFiles[0];
        const result = await window.GestaoApi.uploadProductImage(photo);
        if (!result?.url || !result.url.startsWith('https://')) {
          throw new ProductEditorValidationError('Não foi possível receber o link da foto enviada.');
        }
        const urls = values();
        if (!urls.includes(result.url)) urls.push(result.url);
        form.images.value = urls.join('\n');
        pendingFiles.shift();
        showPendingFiles();
        gallery();
      }
      filesInput.value = '';
      $('[data-image-capability]').textContent = 'Fotos enviadas. Salve o cadastro para vinculá-las ao produto no Bling.';
      return values();
    },
    async uploadSelectedVideos() {
      if (!pendingVideos.length) return videoPermission ? videoUrls() : undefined;
      if (!videoPermission) throw new ProductEditorValidationError('Envio de vídeos não habilitado.');
      if (videoUrls().length + pendingVideos.length > 3) throw new ProductEditorValidationError('Máximo de 3 vídeos por produto.');
      while (pendingVideos.length) {
        const file = pendingVideos[0];
        const result = await window.GestaoApi.uploadProductVideo(file);
        if (!result?.url || !result.url.startsWith('https://'))
          throw new ProductEditorValidationError('Não foi possível receber o link do vídeo.');
        const urls = videoUrls();
        if (!urls.includes(result.url)) urls.push(result.url);
        form.videos.value = urls.join('\n');
        pendingVideos.shift();
        renderPendingVideos();
        renderVideos();
      }
      $('[data-video-capability]').textContent = 'Vídeos enviados. Salve o produto para vinculá-los à vitrine.';
      return videoUrls();
    },
    readMerchandising() {
      if (!ready || busy) throw new ProductEditorValidationError('Aguarde o carregamento do produto.');
      const sale = form.precoPromocional.value ? Number(form.precoPromocional.value) : null;
      const price = Number(form.preco.value);
      if (sale != null && (!Number.isFinite(sale) || sale <= 0 || sale >= price)) {
        throw new ProductEditorValidationError('O preço promocional precisa ser positivo e menor que o preço de venda.');
      }
      return {
        tags: [...form.querySelectorAll('[name="storeTag"]:checked')].map(el => el.value),
        colecao: form.colecao.value.trim(),
        segmento: form.segmento.value.trim(),
        precoPromocional: sale,
        ...(videoPermission ? { videos: videoUrls() } : {}),
      };
    },
    read() {
      if (!ready || busy) throw new ProductEditorValidationError('Aguarde o carregamento do produto.');
      if (form.precoPromocional.value) {
        const sale = Number(form.precoPromocional.value);
        const price = Number(form.preco.value);
        if (!Number.isFinite(sale) || sale <= 0 || sale >= price) {
          throw new ProductEditorValidationError('O preço promocional precisa ser positivo e menor que o preço de venda.');
        }
      }
      const skus = new Set([form.sku.value.trim().toLowerCase()]), combinations = new Set();
      const variacoes = [...form.querySelectorAll('.variant-edit-row')].map((el) => {
        const size = el.querySelector('[data-v-size]').value.trim(), color = el.querySelector('[data-v-color]').value.trim();
        const skuInput = el.querySelector('[data-v-sku]'), sku = skuInput.value.trim();
        if (!sku || skus.has(sku.toLowerCase())) { skuInput.setCustomValidity('Cada variação precisa de um SKU único, diferente do produto principal.'); skuInput.reportValidity(); throw new ProductEditorValidationError('Revise os SKUs das variações: existem códigos vazios ou repetidos.'); }
        skus.add(sku.toLowerCase());
        const combination = [size.toLowerCase(), color.toLowerCase()].join(';');
        if ((!size && !color) || /[;:]/.test(size + color) || combinations.has(combination)) throw new ProductEditorValidationError('Informe tamanho ou cor em cada variação, sem combinações repetidas ou os caracteres ; e :.');
        combinations.add(combination);
        return { id: el.dataset.variantId || undefined, nome: [size ? `Tamanho:${size}` : '', color ? `Cor:${color}` : ''].filter(Boolean).join(';'), sku, preco: Number(el.querySelector('[data-v-price]').value), ativo: el.querySelector('[data-v-active]').checked };
      });
      if (imagePermission && (values().length > 12 || values().some((url) => !photos().includes(url) || url.length > 1000))) throw new ProductEditorValidationError('Use até 12 links HTTPS válidos, com no máximo 1000 caracteres cada.');
      return {
        revision, unidade: form.unidade.value, gtin: form.gtin.value,
        merchandising: this.readMerchandising(),
        descricaoComplementar: form.descricaoComplementar.value,
        pesoLiquido: form.pesoLiquido.value, pesoBruto: form.pesoBruto.value, volumes: form.volumes.value,
        dimensoes: Object.fromEntries(['largura', 'altura', 'profundidade'].map((k) => [k, form.elements[k].value])),
        tributacao: Object.fromEntries(['origem', 'ncm', 'cest'].map((k) => [k, form.elements[k].value])),
        ...(imagePermission ? { images: values() } : {}), variacoes,
      };
    },
    get savedProduct() { return savedProduct; },
  };
  refresh();
})();
