import { costCents,costId } from '../_shared/unit-cost.ts';
function assert(condition:unknown,message:string){if(!condition)throw Error(message);}
function rejects(fn:()=>unknown){let rejected=false;try{fn()}catch{rejected=true}assert(rejected,'invalid accepted');}
Deno.test('unit costs are exact cents; zero differs from missing',()=>{
  assert(costCents(31.99)===3199,'BRL to cents');
  assert(costCents(0)===0,'explicit zero');
  assert(costCents(21474836.47)===2147483647,'maximum');
  for(const value of [null,undefined,'31.99',-1,31.999,NaN,Infinity,true,21474836.48])rejects(()=>costCents(value));
});
Deno.test('product identifiers remain strings',()=>{
  assert(costId('16751660952')==='16751660952','SKU identity');
  for(const id of [16751660952,'0','-1','abc','',null,'12345678901234567'])rejects(()=>costId(id));
});
