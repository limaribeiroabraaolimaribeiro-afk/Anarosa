import assert from 'node:assert/strict';
import {mapBlingCategory} from '../_shared/product-mapper.ts';
import { createOrReuseCategory, categoryTree, parseCategoryInput } from '../_shared/category-admin.ts';

const key = '00000000-0000-4000-8000-000000000001';
const root = {id:10,descricao:'Feminina',categoriaPai:{id:0}};
const child = {id:11,descricao:'Shorts e Shorts-saia',categoriaPai:{id:10}};
const input = parseCategoryInput({name:'Shorts e Shorts-saia',parentBlingId:'10',operationKey:key});
const sync = (rows: Array<{bling_id:string}>) => Promise.resolve(new Map(rows.map(r=>[r.bling_id,r.bling_id])));
Deno.test('categoria filha criada no Bling, relida e sincronizada',async()=>{
  let calls=0,marked=false;
  const result=await createOrReuseCategory({
    getCategories:()=>Promise.resolve(calls ? [root,child] : [root]),
    createCategory:payload=>{assert.equal(marked,true);assert.deepEqual(payload,{descricao:input.name,categoriaPai:{id:10}});calls++;return Promise.resolve({data:{id:11}});},
  },sync,input,()=>{marked=true;return Promise.resolve();});
  assert.equal(calls,1);assert.equal(result.blingId,'11');assert.equal(result.created,true);assert.equal(result.syncPending,false);
});
Deno.test('categoria existente é reutilizada sem POST, respeitando pai',async()=>{
  const result=await createOrReuseCategory({
    getCategories:()=>Promise.resolve([root,child,{id:12,descricao:child.descricao,categoriaPai:{id:0}}]),
    createCategory:()=>{throw new Error('POST indevido');},
  },sync,input,()=>{throw new Error('marcação indevida');});
  assert.equal(result.blingId,'11');assert.equal(result.created,false);
});
Deno.test('pai inexistente não realiza POST',async()=>{
  await assert.rejects(()=>createOrReuseCategory({getCategories:()=>Promise.resolve([]),createCategory:()=>{throw new Error('POST indevido');}},sync,input,()=>{throw new Error('marcação indevida');}),/Categoria principal não encontrada/);
});
Deno.test('confirmação remota pendente não é tratada como categoria sincronizada',async()=>{
  const result=await createOrReuseCategory({getCategories:()=>Promise.resolve([root]),createCategory:()=>Promise.resolve({data:{id:11}})},sync,input,()=>Promise.resolve());
  assert.equal(result.syncPending,true);assert.equal(result.blingId,'11');
});
Deno.test('resposta sem ID bloqueia repetição cega',async()=>{
  await assert.rejects(()=>createOrReuseCategory({getCategories:()=>Promise.resolve([root]),createCategory:()=>Promise.resolve({data:{}})},sync,input,()=>Promise.resolve()),/Não foi possível confirmar o ID/);
});
Deno.test('categoria principal é criada sem categoriaPai', async()=>{
  let created=false;
  const result=await createOrReuseCategory({getCategories:()=>Promise.resolve(created?[root]:[]),createCategory:payload=>{assert.deepEqual(payload,{descricao:'Feminina'});created=true;return Promise.resolve({data:{id:10}});}},sync,parseCategoryInput({name:'Feminina',operationKey:key}),()=>Promise.resolve());
  assert.equal(result.syncPending,false);assert.equal(result.blingId,'10');
});
Deno.test('validação e caminho completo no seletor',()=>{
  assert.equal(mapBlingCategory(root)?.parent_bling_id,null);
  assert.throws(()=>parseCategoryInput({name:'',operationKey:key}));
  assert.throws(()=>parseCategoryInput({name:'Feminina',operationKey:'invalid'}));
  assert.throws(()=>parseCategoryInput({name:'Shorts',parentBlingId:'x',operationKey:key}));
  assert.deepEqual(categoryTree([{id:'a',bling_id:'10',name:'Feminina',parent_id:null},{id:'b',bling_id:'11',name:child.descricao,parent_id:'a'}]),[
    {blingId:'10',name:'Feminina',parentBlingId:null,path:'Feminina'},
    {blingId:'11',name:child.descricao,parentBlingId:'10',path:'Feminina → Shorts e Shorts-saia'},
  ]);
});
