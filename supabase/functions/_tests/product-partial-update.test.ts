import { buildProductEditorPayload, productEditorView, productRevision, requireCostSupplier, matchesPersistedCost } from '../_shared/product-editor.ts';
const current={nome:'Vestido',codigo:'00031606',preco:85.9,situacao:'I',marca:'ANAROSA',descricaoCurta:'Original',formato:'S',pesoBruto:0.2,dimensoes:{largura:20,altura:5,profundidade:30,unidadeMedida:1},tributacao:{origem:0,ncm:'12345678',cest:'1234567',icms:42},variacoes:[]};
function assert(condition:unknown,message:string){if(!condition)throw Error(message);}
function reject(fn:()=>unknown){let failed=false;try{fn()}catch{failed=true}assert(failed,'invalid input accepted');}
Deno.test('partial logistics patch preserves unrelated product fields',()=>{
 const p=buildProductEditorPayload({pesoBruto:0.25,dimensoes:{altura:7}},current);
 assert(p.pesoBruto===0.25,'weight');assert(p.dimensoes.altura===7&&p.dimensoes.largura===20&&p.dimensoes.profundidade===30,'dimensions');
 for(const k of ['nome','codigo','preco','situacao','marca','descricaoCurta','tributacao','variacoes','midia'])assert(!(k in p),'unexpected field '+k);
});
Deno.test('partial fiscal patch preserves other fiscal data',()=>{
 const p=buildProductEditorPayload({tributacao:{ncm:'87654321'}},current);
 assert(p.tributacao.ncm==='87654321'&&p.tributacao.cest==='1234567'&&p.tributacao.origem===0&&p.tributacao.icms===42,'fiscal preservation');
 assert(!('situacao' in p),'do not activate product');
});
Deno.test('fiscal and logistics input validation',()=>{
 for(const raw of [{pesoBruto:-1},{volumes:1.5},{tributacao:{ncm:'123'}},{tributacao:{origem:9}},{tributacao:{ncm:null}},{tributacao:{unknown:1}},{dimensoes:{altura:-1}},{dimensoes:{unidadeMedida:2,altura:10}}])reject(()=>buildProductEditorPayload(raw,current));
});
Deno.test('unit cost patch preserves supplier identity, purchase price and unrelated product fields', async ()=>{
  const item={...current,fornecedor:{id:42,codigo:'REF',contato:{id:12,nome:'Fornecedor'},precoCompra:29,precoCusto:0}};
  const p=buildProductEditorPayload({precoCusto:31.99},item);
  assert(JSON.stringify(Object.keys(p))===JSON.stringify(['fornecedor']),'cost-only patch');
  assert(p.fornecedor.precoCusto===31.99&&p.fornecedor.precoCompra===29&&p.fornecedor.id===42&&p.fornecedor.contato.id===12&&p.fornecedor.codigo==='REF','supplier preserved');
  assert(productEditorView(item).precoCusto===0,'cost read');
  assert(await productRevision(item)!==await productRevision({...item,fornecedor:{...item.fornecedor,precoCusto:31.99}}),'cost changes revision');
  const unlinked=buildProductEditorPayload({precoCusto:31.99},{...current,fornecedor:{id:0,contato:{id:0},codigo:'',precoCompra:0,precoCusto:0}});
  assert(unlinked.fornecedor.precoCusto===31.99&&!('id' in unlinked.fornecedor)&&!('contato' in unlinked.fornecedor),'do not invent supplier');
  assert(!('fornecedor' in buildProductEditorPayload({pesoBruto:0.25},item)),'omitted cost untouched');
  assert(buildProductEditorPayload({precoCusto:0},item).fornecedor.precoCusto===0,'explicit zero');
  for(const cost of [-1,31.999,NaN,Infinity,'31.99',null,true])reject(()=>buildProductEditorPayload({precoCusto:cost},item));
});
Deno.test('cost update requires existing supplier and verified persisted value', ()=>{
  const linked={...current,fornecedor:{id:42,contato:{id:12,nome:'Fornecedor'},precoCusto:31.99}};
  assert(requireCostSupplier(linked)==='42','association id');
  assert(productEditorView(linked).fornecedorPadrao?.vinculoId==='42','supplier exposed to admin');
  reject(()=>requireCostSupplier(current));
  reject(()=>requireCostSupplier({...current,fornecedor:{id:0}}));
  assert(matchesPersistedCost(linked,31.99,'42'),'persisted cost');
  assert(!matchesPersistedCost(linked,31.98,'42'),'different cost');
  assert(!matchesPersistedCost(linked,31.99,'43'),'different supplier');
  assert(!matchesPersistedCost({...linked,fornecedor:{id:42,precoCusto:null}},0,'42'),'null is not zero');
});
Deno.test('create still requires identity and supports weights',()=>{
 reject(()=>buildProductEditorPayload({pesoBruto:0.2}));
 const p=buildProductEditorPayload({nome:'Vestido',sku:'SKU1',preco:85.9,pesoBruto:0.2});assert(p.codigo==='SKU1'&&p.pesoBruto===0.2&&p.situacao==='A','create');
});
