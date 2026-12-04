import { buildProductEditorPayload } from '../_shared/product-editor.ts';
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
Deno.test('create still requires identity and supports weights',()=>{
 reject(()=>buildProductEditorPayload({pesoBruto:0.2}));
 const p=buildProductEditorPayload({nome:'Vestido',sku:'SKU1',preco:85.9,pesoBruto:0.2});assert(p.codigo==='SKU1'&&p.pesoBruto===0.2&&p.situacao==='A','create');
});
