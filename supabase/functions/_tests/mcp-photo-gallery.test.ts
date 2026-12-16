import { DEFAULT_GALLERY_COUNT, GALLERY_INSTRUCTIONS, galleryCount, planGallery } from '../_shared/mcp-photo-gallery.ts';
function assert(c:unknown,m:string){if(!c)throw Error(m);}
Deno.test('gallery defaults to five independent ordered shots without claiming generation',()=>{
  const p=planGallery();
  assert(DEFAULT_GALLERY_COUNT===5&&p.quantidade===5&&p.imagens.length===5,'default');
  assert(p.imagens.map(x=>x.ordem).join(',')==='1,2,3,4,5','order');
  assert(p.imagens[0].tipo==='capa'&&!p.gerado&&!p.publicado,'preview only');
  assert(GALLERY_INSTRUCTIONS.includes('Não invente')&&GALLERY_INSTRUCTIONS.includes('API paga'),'fidelity and approval');
});
Deno.test('explicit count overrides default and invalid values are rejected',()=>{
  for(const n of [1,2,3,6,12])assert(planGallery(n).imagens.length===n,'count');
  for(const n of [0,13,1.5,'5',null,NaN,Infinity]){let rejected=false;try{galleryCount(n)}catch{rejected=true}assert(rejected,'invalid count');}
});
