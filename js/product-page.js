/** ANAROSA · Página de produto dedicada. Fonte: storefront-product (Bling/Supabase). */
(function () {
  'use strict';
  const $ = (selector,root=document) => root.querySelector(selector);
  const $$ = (selector,root=document) => [...root.querySelectorAll(selector)];
  const format = (amount) => Number(amount||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const esc = (s) => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const placeholder = window.ANAROSA_CONFIG.placeholderImage || 'assets/products/placeholder.svg';
  const catalog = window.AnarosaCatalog.createCatalogService(window.ANAROSA_CONFIG);
  const cart = window.AnarosaCart.createCartService();
  const query = new URLSearchParams(location.search);
  const slug = query.get('slug');
  let item = null, images = [], media = [], photoIndex = 0, selected = null, whatsapp = '554730911041';
  const variantList = (p) => p?.variants?.items || [];
  const favoriteKey='anarosa_favorites_v1';
  function readFavorites(){
    try{const raw=JSON.parse(localStorage.getItem(favoriteKey)||'[]');return new Set(Array.isArray(raw)?raw.filter(v=>typeof v==='string'&&v.length<128).slice(0,500):[]);}catch{return new Set();}
  }
  let favorites=readFavorites();
  function syncFavorites(){
    document.querySelectorAll('[data-pdp-favorite]').forEach(b=>{
      const id=b.dataset.pdpFavorite;
      const active=favorites.has(id);
      b.setAttribute('aria-pressed',String(active));
      b.setAttribute('aria-label',(active?'Remover dos favoritos: ':'Salvar nos favoritos: ')+(b.dataset.favoriteName||'peça'));
    });
  }
  function toggleFavorite(id){
    if(!id)return;
    if(favorites.has(id))favorites.delete(id);else{
      if(favorites.size>=500){feedback('Limite de favoritos atingido. Remova uma peça para guardar outra.');return;}
      favorites.add(id);
    }
    try{localStorage.setItem(favoriteKey,JSON.stringify([...favorites]));}catch{feedback('Favorito guardado somente nesta visita.');}
    syncFavorites();
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-pdp-favorite]');
    if(b)toggleFavorite(b.dataset.pdpFavorite);
  });
  window.addEventListener('storage',e=>{if(e.key===favoriteKey){favorites=readFavorites();syncFavorites();}});
  const validImage = (src) => {
    try {
      const u = new URL(src||placeholder,location.href);
      if (u.protocol==='https:' || u.origin===location.origin) return u.href;
    } catch {}
    return new URL(placeholder,location.href).href;
  };
  const variantOut = (v) => v.available===false || (v.stock!=null && Number(v.stock)<=0);
  const itemOut = (p) => p.available===false || (p.stock!=null && Number(p.stock)<=0 && !variantList(p).some(v=>!variantOut(v)));
  const priceOf = (p,v) => Number(v?.promotionalPrice??v?.price??p.promotionalPrice??p.price);
  const originalPrice = (p,v) => Number(v?.price??p.price);
  const variantName = (v) => [v.color,v.size].filter(Boolean).join(' • ') || v.name || 'Opção';
  const productURL = () => new URL('produto.html?slug='+encodeURIComponent(slug||''),location.href).href;
  // Página estática com OG individual; bots de mensagens não executam JS.
  const shareURL = () => new URL('p/'+encodeURIComponent(slug||'')+'.html',location.href).href;
  const feedback = (message,bad=false) => {
    const target=$('[data-feedback]');
    target.textContent=message;
    target.classList.toggle('is-error',bad);
  };
  function status(message,bad=false) {
    const el=$('[data-product-status]');
    el.hidden=false;
    el.textContent=message;
    el.classList.toggle('is-error',bad);
  }
  function retryStatus(message){
    status(message,true);
    const button=document.createElement('button');
    button.type='button';
    button.className='pdp-retry';
    button.textContent='Tentar novamente';
    button.addEventListener('click',()=>location.reload());
    $('[data-product-status]').append(button);
  }
  const videoMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  function setMain(index) {
    if(!media.length)return;
    photoIndex=((index%media.length)+media.length)%media.length;
    const current=media[photoIndex],player=$('[data-main-video]'),zoom=$('[data-zoom]');
    const isVideo=current.kind==='video';
    player.pause();
    zoom.hidden=isVideo;player.hidden=!isVideo;
    if(isVideo){
      player.poster=validImage(images[0]);
      if(player.getAttribute('src')!==current.src)player.src=current.src;
      player.muted=true;
      if(!document.hidden&&!videoMotion.matches&&!navigator.connection?.saveData)player.play().catch(()=>{});
    }else{
      if(player.hasAttribute('src')){player.removeAttribute('src');player.load();}
      const photo=$('[data-main-image]');
      photo.removeAttribute('data-failed');
      photo.src=validImage(current.src);
      photo.alt=item.name+(selected?' — '+variantName(selected):'')+' — foto '+(current.index+1)+' de '+images.length;
      $('[data-lightbox-img]').src=photo.src;
      $('[data-lightbox-img]').alt=photo.alt;
    }
    $('[data-image-count]').textContent=(photoIndex+1)+' / '+media.length;
    $('[data-gallery-prev]').hidden=media.length<2;
    $('[data-gallery-next]').hidden=media.length<2;
    $$('[data-thumbnail]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.thumbnail)===photoIndex)));
  }
  function renderImages() {
    const gallery=(item.images||[]).filter(Boolean);
    const colorOf=v=>String(v.color??'').trim();
    const colors=new Set(variantList(item).map(colorOf).filter(Boolean));
    const restrict=!!selected&&colors.size>1;
    const own=Array.isArray(selected?.images)?selected.images.filter(Boolean):[];
    // Never mix different prints after a selection. Same-color sizes can share photos.
    const sameColor=restrict&&colorOf(selected)?variantList(item).filter(v=>colorOf(v)===colorOf(selected)).flatMap(v=>Array.isArray(v.images)?v.images.filter(Boolean):[]):[];
    images=[...new Set(own.length?own:restrict?sameColor:gallery)];
    if(!images.length)images=[restrict?placeholder:item.image||placeholder];
    const videos=(!restrict&&!own.length&&Array.isArray(item.videos)?item.videos:[]).filter(src=>{
      try{const u=new URL(src);return u.protocol==='https:'&&!u.username&&!u.password;}catch{return false;}
    }).slice(0,3);
    media=[...videos.map((src,index)=>({kind:'video',src,index})),...images.map((src,index)=>({kind:'image',src,index}))];
    $('[data-thumbnails]').innerHTML=media.length<2?'':media.map((m,index)=>
      '<button type="button" class="pdp-thumbnail'+(m.kind==='video'?' pdp-video-thumbnail':'')+'" data-thumbnail="'+index+'" aria-pressed="false" aria-label="Ver '+(m.kind==='video'?'vídeo ':'foto ')+(m.index+1)+'">'+
      '<img src="'+esc(validImage(m.kind==='video'?images[0]:m.src))+'" alt="" width="70" height="85" loading="lazy">'+
      (m.kind==='video'?'<span class="pdp-video-thumb-label"><span aria-hidden="true">▶</span> Vídeo</span>':'')+'</button>'
    ).join('');
    setMain(0);
  }
  $('[data-main-video]').addEventListener('error',()=>{
    if(media[photoIndex]?.kind==='video'){
      const firstPhoto=media.findIndex(m=>m.kind==='image');
      if(firstPhoto>=0)setMain(firstPhoto);
    }
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)$('[data-main-video]').pause();});
  videoMotion.addEventListener?.('change',()=>{if(videoMotion.matches)$('[data-main-video]').pause();});
  function stockText(v) {
    if (!item || itemOut(item)) return 'Indisponível no momento.';
    if (variantList(item).length && !v) return 'Selecione um tamanho ou cor para conferir a disponibilidade.';
    const subject=v||item;
    if(variantOut(subject))return 'Esta opção está esgotada.';
    if(subject.stock!=null) return Number(subject.stock)+' '+(Number(subject.stock)===1?'unidade disponível':'unidades disponíveis');
    return 'Disponibilidade confirmada na revisão do pedido.';
  }
  function updateBuy() {
    const many=variantList(item).length>0,chosen=many?selected:item;
    const ready=!!chosen && !itemOut(item) && !variantOut(chosen);
    const price=priceOf(item,selected),old=originalPrice(item,selected);
    $('[data-price]').textContent=format(price);
    $('[data-old-price]').hidden=!(price<old);
    $('[data-old-price]').textContent=price<old?format(old):'';
    $('[data-sku]').textContent='Código: '+(selected?.sku||item.sku||'Consulte a loja');
    $('[data-availability]').textContent=stockText(selected);
    $('[data-availability]').classList.toggle('is-unavailable',itemOut(item)||!!chosen&&!ready);
    $('[data-availability]').classList.toggle('is-ready',ready);
    $('[data-availability]').classList.toggle('is-pending',!chosen&&!itemOut(item));
    $('[data-add-cart]').disabled=!ready;
    $('[data-buy-now]').disabled=!ready;
    $('[data-add-cart-label]').textContent=itemOut(item)?'Peça indisponível':'Adicionar ao carrinho';
    const cap=chosen?.stock!=null?Math.min(20,Math.floor(Number(chosen.stock))):20;
    const qty=$('[data-quantity]');
    qty.max=Math.max(1,cap);
    qty.value=Math.max(1,Math.min(Number(qty.value)||1,Number(qty.max)));
    $$('[data-variant]').forEach(b=>b.setAttribute('aria-pressed',String(selected!=null&&String(selected.id)===b.dataset.variant)));
    $('[data-option-error]').hidden=true;
    updateLookTotals();
  }
  function selectVariant(id) {
    const v=variantList(item).find(x=>String(x.id)===String(id));
    if(!v||variantOut(v))return;
    if(selected===v)return;
    selected=v;renderImages();updateBuy();feedback('');
    $('[data-whatsapp]').href='https://wa.me/'+whatsapp+'?text='+encodeURIComponent('Olá! Tenho interesse na peça '+item.name+' — '+variantName(v)+'. '+shareURL());
  }
  function productDescription(value) {
    const template=document.createElement('template');
    template.innerHTML=String(value||'');
    template.content.querySelectorAll('script,style,iframe,object,template').forEach(n=>n.remove());
    template.content.querySelectorAll('br,p,div,li,h1,h2,h3,h4').forEach(n=>n.append(document.createTextNode('\n')));
    return (template.content.textContent||'').replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  }
  function renderVariants() {
    const variants=variantList(item);
    $('[data-options-section]').hidden=!variants.length;
    if(!variants.length){selected=null;return;}
    const sizeOf=v=>String(v.size??'').trim();
    const colorOf=v=>String(v.color??'').trim();
    const hasSizes=variants.some(v=>sizeOf(v));
    const hasColors=variants.some(v=>colorOf(v));
    $('[data-option-heading]').textContent=hasSizes?'Escolha o tamanho':hasColors?'Escolha a cor':'Escolha sua opção';
    $('[data-options]').setAttribute('aria-label',hasSizes?'Tamanhos disponíveis por cor':hasColors?'Cores disponíveis':'Opções disponíveis');
    const groups=new Map();
    for(const v of variants){
      const key=hasSizes?colorOf(v):'';
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(v);
    }
    $('[data-options]').innerHTML=[...groups].map(([color,options])=>{
      const label=color?'Cor: '+color:(hasSizes&&hasColors?'Cor não informada':'');
      return '<div class="pdp-variant-group"'+(label?' role="group" aria-label="'+esc(label)+'"':'')+'>'+
        (label?'<p class="pdp-variant-color">'+esc(label)+'</p>':'')+
        '<div class="pdp-size-buttons">'+options.map(v=>{
          const out=variantOut(v);
          const size=sizeOf(v);
          const duplicate=size&&options.filter(other=>sizeOf(other)===size).length>1;
          // Preserve distinguishable SKUs for unusual duplicate sizes, without putting prices in options.
          const text=size?(duplicate?size+' · '+(v.sku||v.name||v.id):size):(!hasSizes&&colorOf(v)?colorOf(v):v.name||colorOf(v)||'Opção');
          const accessible=variantName(v)+(duplicate&&v.sku?' · '+v.sku:'')+(out?' — Esgotado':'');
          return '<button type="button" class="pdp-option" data-variant="'+esc(v.id)+'" aria-pressed="false" aria-label="'+esc(accessible)+'" '+(out?'disabled title="Esgotado"':'')+'><span class="pdp-option-title">'+esc(text)+'</span></button>';
        }).join('')+'</div></div>';
    }).join('');
  }
  // The public API can return both a parent product and its size records.
  // Recommendations must be distinct PRODUCTS, never duplicate size cards.
  function relatedProducts(list, current, limit=4) {
    const products=Array.isArray(list)?list:[];
    const key=(value)=>value==null?'':String(value).trim();
    const belongsTo=(variant, product) =>
      (key(variant.blingId) && key(variant.blingId)===key(product.blingId)) ||
      (key(variant.sku) && key(variant.sku)===key(product.sku));
    const parent=products.find(p=>variantList(p).some(v=>belongsTo(v,current)));
    const family=parent||current;
    const familyIds=new Set([family.blingId,current.blingId,...variantList(family).map(v=>v.blingId)].map(key).filter(Boolean));
    const familySkus=new Set([family.sku,current.sku,...variantList(family).map(v=>v.sku)].map(key).filter(Boolean));
    const childIds=new Set(products.flatMap(p=>variantList(p).map(v=>key(v.blingId))).filter(Boolean));
    const childSkus=new Set(products.flatMap(p=>variantList(p).map(v=>key(v.sku))).filter(Boolean));
    const seen=new Set();
    return products.filter(p=>{
      if(!p||!p.slug||p.slug===current.slug||p.slug===family.slug||p.active===false||itemOut(p))return false;
      const id=key(p.blingId),sku=key(p.sku);
      if((id&&(familyIds.has(id)||childIds.has(id)))||(sku&&(familySkus.has(sku)||childSkus.has(sku))))return false;
      const unique=id?'bling:'+id:'slug:'+p.slug;
      if(seen.has(unique))return false;
      seen.add(unique);
      return true;
    }).slice(0,limit);
  }
  function renderRelated(list,exclude=[]) {
    const others=relatedProducts(list,item,Infinity).filter(p=>!exclude.includes(p.slug)).slice(0,4);
    const section=$('[data-related]');
    section.hidden=!others.length;
    $('[data-related-grid]').innerHTML=others.map(p=>{
      const href='produto.html?slug='+encodeURIComponent(p.slug);
      return '<article class="pdp-related-card"><a class="pdp-related-item" href="'+href+'"><span class="pdp-related-image"><img src="'+esc(validImage(p.image))+'" alt="'+esc(p.name)+'" loading="lazy" width="320" height="400"></span><strong>'+esc(p.name)+'</strong><span class="pdp-related-price">'+format(p.promotionalPrice??p.price)+'</span></a><button type="button" class="pdp-favorite pdp-related-favorite" data-pdp-favorite="'+esc(p.id)+'" data-favorite-name="'+esc(p.name)+'" aria-pressed="false" aria-label="Salvar nos favoritos">'+"<svg class=\"pdp-ui-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M20.5 4.8c-2.3-2.3-6-1.3-8.5 1.6C9.5 3.5 5.8 2.5 3.5 4.8-.5 8.8 4 14 12 20c8-6 12.5-11.2 8.5-15.2Z\"/></svg>"+'</button><a class="pdp-related-bag" href="'+href+'" aria-label="Ver opções e comprar '+esc(p.name)+'">'+"<svg class=\"pdp-ui-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M5 8h14l1 13H4L5 8Z\"/><path d=\"M8 9V6a4 4 0 0 1 8 0v3\"/></svg>"+'</a></article>';
    }).join('');
    syncFavorites();
  }
  const look=window.AnarosaLooks;
  let lookRows=[];
  function lookNode(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;}
  function updateLookTotals(){
    if(!item||!look||!lookRows.length)return;
    const base=look.displayPrice(item,selected);
    $('[data-look-base]').textContent=item.name+' · '+(base.cents===null?'Consulte o valor':(base.from?'a partir de ':'')+format(base.cents/100));
    for(const r of lookRows){
      const v=r.select?variantList(r.product).find(x=>String(x.id)===r.select.value):null;
      const value=look.displayPrice(r.product,v);
      r.price.textContent=value.cents===null?'Consulte o valor':(value.from?'A partir de ':'')+format(value.cents/100);
      const sum=base.cents!==null&&value.cents!==null?base.cents+value.cents:null;
      r.total.textContent=sum===null?'Valor a confirmar':(base.from||value.from?'Look a partir de ':'Look por ')+format(sum/100);
      r.add.disabled=value.cents===null||!!r.select&&!v||!!v&&variantOut(v);
    }
  }
  function renderLook(list){
    const section=$('[data-look]'),grid=$('[data-look-grid]');
    section.hidden=true;grid.replaceChildren();lookRows=[];
    if(!look||!item)return [];
    const picks=look.recommend(item,relatedProducts(list,item,Infinity));
    if(!picks.length)return [];
    for(const pick of picks){
      const p=pick.product,card=lookNode('article',undefined,'pdp-look-card');
      const link=lookNode('a',undefined,'pdp-look-photo');link.href='produto.html?slug='+encodeURIComponent(p.slug);
      const img=lookNode('img');img.src=validImage(p.image);img.alt=p.name;img.loading='lazy';img.width=320;img.height=400;link.append(img);
      const body=lookNode('div',undefined,'pdp-look-card-body'),type=lookNode('small',pick.label,'pdp-look-type'),title=lookNode('a',p.name,'pdp-look-name');title.href=link.href;
      const price=lookNode('strong',undefined,'pdp-look-price'),total=lookNode('p',undefined,'pdp-look-total');
      body.append(type,title,price);
      let select=null;const variants=variantList(p);
      if(variants.length){
        const label=lookNode('label','Escolha sua opção','pdp-look-label');select=lookNode('select');select.setAttribute('aria-label','Escolher tamanho ou cor de '+p.name);
        const empty=lookNode('option','Selecione');empty.value='';select.append(empty);
        for(const v of variants){const opt=lookNode('option',variantName(v)+(variantOut(v)?' · Esgotado':''));opt.value=String(v.id);opt.disabled=variantOut(v);select.append(opt);}
        label.append(select);body.append(label);select.addEventListener('change',updateLookTotals);
      }
      const add=lookNode('button','Adicionar complemento','pdp-look-add');add.type='button';
      body.append(total,add);card.append(link,body);grid.append(card);
      const row={product:p,select,price,total,add};lookRows.push(row);
      add.addEventListener('click',()=>{
        const v=select?variantList(p).find(x=>String(x.id)===select.value):null;
        if(select&&(!v||variantOut(v)))return;
        const before=cart.getCount();cart.addItem(p,v,1);
        if(cart.getCount()<=before){$('[data-look-feedback]').textContent='Não foi possível adicionar mais unidades deste complemento. Confira o estoque.';return;}
        $('[data-look-feedback]').textContent='Complemento adicionado ao carrinho: '+p.name+'.';toggleCart(true);
      });
    }
    section.hidden=false;updateLookTotals();return picks.map(p=>p.product.slug);
  }
  function updateCart() {
    const items=cart.getItems();
    $('[data-cart-count]').textContent=cart.getCount();
    $('[data-cart-heading-count]').textContent='('+cart.getCount()+')';
    $('[data-cart-subtotal]').textContent=format(cart.getSubtotal());
    $('[data-checkout-link]').hidden=!items.length;
    $('[data-cart-lines]').innerHTML=items.length?items.map(line=>
      '<div class="pdp-cart-line"><img src="'+esc(validImage(line.image))+'" alt="" loading="lazy"><div><strong>'+esc(line.name)+'</strong><p>'+esc([line.color,line.size].filter(Boolean).join(' · '))+'</p><span>'+line.quantity+' × '+format(line.unitPrice)+'</span><button type="button" data-remove-line="'+esc(line.key)+'">Remover</button></div></div>'
    ).join(''):'<p class="pdp-cart-empty">Seu carrinho está esperando por um novo momento. ♡</p>';
  }
  function toggleCart(show) {
    $('[data-cart-drawer]').hidden=!show;
    $('[data-cart-overlay]').hidden=!show;
    document.body.classList.toggle('pdp-locked',show);
    if(show){updateCart();$('[data-cart-close]').focus();}
  }
  function openLightbox(show) {
    if(show&&media[photoIndex]?.kind==='video')return;
    $('[data-lightbox]').hidden=!show;
    document.body.classList.toggle('pdp-locked',show);
    if(show)$('[data-lightbox-close]').focus();
  }
  async function share() {
    const link=shareURL();
    const data={title:item.name,text:'Olha essa peça da ANAROSA: '+item.name,url:link};
    if(navigator.share) {
      try {await navigator.share(data);return;} catch(e){if(e.name==='AbortError')return;}
    }
    try {await navigator.clipboard.writeText(link);feedback('Link do produto copiado! Compartilhe onde quiser.');}
    catch {feedback('Copie o link na barra de endereço para compartilhar.');}
  }
  function renderRestock(){
    const section=$('[data-restock]'),form=$('[data-restock-form]'),f=form.elements,options=variantList(item);
    const empty=v=>v.stock!=null&&Number.isFinite(Number(v.stock))&&Number(v.stock)<=0;
    const unavailable=options.length?options.filter(empty):empty(item)?[item]:[];
    section.hidden=!unavailable.length;if(!unavailable.length)return;
    f.variant.replaceChildren();
    for(const v of unavailable){const o=document.createElement('option');o.value=options.length?String(v.blingId):'';o.textContent=options.length?variantName(v):'Peça sem estoque';f.variant.append(o);}
    $('[data-restock-option-label]').hidden=!options.length;
  }
  $('[data-restock-toggle]').addEventListener('click',()=>{
    const form=$('[data-restock-form]'),button=$('[data-restock-toggle]');
    if(!$('[data-restock-success]').hidden)return;
    form.hidden=!form.hidden;button.setAttribute('aria-expanded',String(!form.hidden));
    if(!form.hidden)form.elements.name.focus();
  });
  $('[data-restock-form]').addEventListener('submit',async e=>{
    e.preventDefault();const form=e.currentTarget,f=form.elements,status=$('[data-restock-status]'),button=form.querySelector('[type=submit]');
    if(button.disabled||!item)return;
    button.disabled=true;status.textContent='Registrando sua solicitação…';
    try{
      const cfg=window.ANAROSA_CONFIG||{},base=cfg.functionsBaseUrl||(cfg.supabaseUrl?cfg.supabaseUrl.replace(/\/+$/,'')+'/functions/v1':'');
      if(!base)throw Error('Serviço indisponível.');
      const headers={'Content-Type':'application/json',Accept:'application/json'};if(cfg.supabaseAnonKey){headers.apikey=cfg.supabaseAnonKey;headers.Authorization='Bearer '+cfg.supabaseAnonKey;}
      const option=variantList(item).find(v=>String(v.blingId)===f.variant.value);
      const res=await fetch(base+'/storefront-restock',{method:'POST',headers,body:JSON.stringify({slug:item.slug,variant:f.variant.value,name:f.name.value,phone:f.phone.value,consent:f.consent.checked,version:'restock-v1',website:f.website.value}),signal:AbortSignal.timeout(15000)});
      const data=await res.json();if(!res.ok||!data.ok)throw Error(data.message||'Não foi possível registrar.');
      const msg='Olá! Confirmo meu pedido de aviso de reposição da ANAROSA: '+item.name+(option?' · '+variantName(option):'')+'. Autorizo contato apenas para confirmação e reposição desta opção. '+productURL();
      $('[data-restock-confirm]').href='https://wa.me/'+whatsapp+'?text='+encodeURIComponent(msg);form.reset();form.hidden=true;$('[data-restock-toggle]').hidden=true;$('[data-restock-success]').hidden=false;status.textContent='Solicitação registrada.';
    }catch(err){status.textContent=err.message||'Não foi possível registrar. Tente novamente.';}finally{button.disabled=false;}
  });
  function render() {
    document.title=item.name+' | ANAROSA';
    const meta=document.querySelector('meta[name="description"]');
    if(meta)meta.content=('Conheça '+item.name+'. Fotos, opções e disponibilidade na ANAROSA.').slice(0,155);
    $('[data-title]').textContent=item.name;
    const favorite=$('.pdp-main-favorite');
    if(favorite){favorite.dataset.pdpFavorite=String(item.id);favorite.dataset.favoriteName=item.name;favorite.hidden=false;syncFavorites();}
    $('[data-breadcrumb-product]').textContent=item.name;
    $('[data-category]').textContent=(item.categoryName||'Seleção Anarosa').toUpperCase();
    const desc=productDescription(item.description);
    $('[data-description]').textContent=desc||'Deseja conhecer o tecido, caimento ou medidas? Fale com nossa equipe pelo WhatsApp antes de comprar.';
    renderImages();
    renderVariants();
    updateBuy();
    renderRestock();
    $('[data-whatsapp]').href='https://wa.me/'+whatsapp+'?text='+encodeURIComponent('Olá! Tenho interesse na peça '+item.name+'. Gostaria de saber mais: '+shareURL());
    $('[data-product-status]').hidden=true;
    $('[data-product-content]').hidden=false;
  }
  async function boot() {
    updateCart();
    if(!slug || slug.length>180){status('Produto não informado. Volte ao catálogo para escolher uma peça.',true);return;}
    try {
      item=await catalog.getProductBySlug(slug);
    }catch(error){
      console.error('[ANAROSA] Falha na consulta do produto:',error?.name||'Erro');
      retryStatus('Não foi possível consultar o catálogo agora. Tente novamente.');return;
    }
    if(!item){status('Não encontramos essa peça no momento. Volte ao catálogo para escolher outra.',true);return;}
    try{
      render();
    }catch(error){
      console.error('[ANAROSA] Falha na exibição do produto:',error?.name||'Erro');
      retryStatus('Não foi possível exibir os detalhes da peça. Tente novamente.');return;
    }
    catalog.getProducts().then(list=>{let shown=[];try{shown=renderLook(list);}catch{/* curadoria opcional, não bloqueia a compra */}renderRelated(list,shown);}).catch(() => { /* sugestões opcionais */ });
  }
  $('[data-thumbnails]').addEventListener('click',e=>{const b=e.target.closest('[data-thumbnail]');if(b)setMain(Number(b.dataset.thumbnail));});
  $('[data-gallery-next]').addEventListener('click',()=>setMain(photoIndex+1));
  $('[data-gallery-prev]').addEventListener('click',()=>setMain(photoIndex-1));
  $('[data-options]').addEventListener('click',e=>{const b=e.target.closest('[data-variant]');if(b)selectVariant(b.dataset.variant);});
  $('[data-quantity-minus]').addEventListener('click',()=>{const el=$('[data-quantity]');el.value=Math.max(1,Number(el.value||1)-1);});
  $('[data-quantity-plus]').addEventListener('click',()=>{const el=$('[data-quantity]');el.value=Math.min(Number(el.max)||20,Number(el.value||1)+1);});
  function addSelectedProduct(goToCheckout=false){
    if(!item)return;
    if(variantList(item).length && !selected){$('[data-option-error]').hidden=false;$('[data-options]').focus();feedback('Escolha uma opção antes de adicionar ao carrinho.',true);return;}
    if(itemOut(item)||variantOut(selected||item)){feedback('Peça indisponível no momento.',true);return;}
    const qty=Math.max(1,Math.min(20,Math.trunc(Number($('[data-quantity]').value)||1)));
    const before=cart.getCount();
    const result=cart.addItem({...item,image:images[0]||item.image},selected,qty);
    if(cart.getCount()<=before){feedback('Não foi possível adicionar além do estoque disponível.',true);return;}
    if(goToCheckout){
      $('[data-buy-now]').disabled=true;
      location.assign('checkout.html');
      return;
    }
    feedback(result.clamped||cart.getCount()-before<qty?'Quantidade ajustada ao estoque disponível.':'Peça adicionada ao carrinho com sucesso!');
    toggleCart(true);
  }
  $('[data-add-cart]').addEventListener('click',()=>addSelectedProduct());
  $('[data-buy-now]').addEventListener('click',()=>addSelectedProduct(true));
  $('[data-share]').addEventListener('click',share);
  $('[data-cart-toggle]').addEventListener('click',()=>toggleCart(true));
  $('[data-cart-close]').addEventListener('click',()=>toggleCart(false));
  $('[data-cart-continue]').addEventListener('click',()=>toggleCart(false));
  $('[data-cart-overlay]').addEventListener('click',()=>toggleCart(false));
  $('[data-cart-lines]').addEventListener('click',e=>{const b=e.target.closest('[data-remove-line]');if(b)cart.removeItem(b.dataset.removeLine);});
  $('[data-zoom]').addEventListener('click',()=>openLightbox(true));
  $('[data-lightbox-close]').addEventListener('click',()=>openLightbox(false));
  $('[data-lightbox]').addEventListener('click',e=>{if(e.target===$('[data-lightbox]'))openLightbox(false);});
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'){if(!$('[data-lightbox]').hidden)openLightbox(false);else if(!$('[data-cart-drawer]').hidden)toggleCart(false);}
    if(!item || !$('[data-lightbox]').hidden)return;
    if(document.activeElement?.tagName==='VIDEO')return;
    if(e.key==='ArrowRight'&&document.activeElement.closest('.pdp-gallery'))setMain(photoIndex+1);
    if(e.key==='ArrowLeft'&&document.activeElement.closest('.pdp-gallery'))setMain(photoIndex-1);
  });
  let startX=null;
  $('[data-zoom]').addEventListener('touchstart',e=>{startX=e.touches?.[0]?.clientX??null;},{passive:true});
  $('[data-zoom]').addEventListener('touchend',e=>{if(startX===null||media.length<2)return;const delta=(e.changedTouches?.[0]?.clientX??startX)-startX;startX=null;if(Math.abs(delta)>45){e.preventDefault();setMain(photoIndex+(delta<0?1:-1));}},{passive:false});
  document.addEventListener('error',e=>{if(e.target.tagName==='IMG'&&!e.target.dataset.failed){e.target.dataset.failed='1';e.target.src=placeholder;}},true);
  cart.onChange(updateCart);
  // Checkout can change the cart; refresh a restored product page rather than reuse stale cart state.
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  boot();
})();
