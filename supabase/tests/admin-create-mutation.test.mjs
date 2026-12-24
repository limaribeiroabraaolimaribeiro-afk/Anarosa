import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runCreateMutation} from '../functions/_shared/admin-create-mutation.ts';
import {ValidationError} from '../functions/_shared/errors.ts';
const input={key:crypto.randomUUID(),actor:crypto.randomUUID(),resource:'sku:synthetic',payload:{nome:'Test',preco:1}};
function mock(state='claimed', marker=true, save=true){
  const calls=[];
  const ctx={db:{rpc:async(name,args)=>{calls.push([name,args]);return {error:null,data:name==='gestao_claim_create_v2'?{state,result:{ok:true,blingId:'synthetic'}}:name==='gestao_mark_create_v2'?marker:save};}}};
  return {ctx,calls};
}
for(const state of ['key_conflict','processing','review'])test(state+' never runs work',async()=>{const {ctx,calls}=mock(state);await assert.rejects(runCreateMutation(ctx,input,async()=>{assert.fail('work called');}),e=>e.httpStatus===409);assert.equal(calls.length,1);});
test('completed replay without work',async()=>{const {ctx}=mock('completed');assert.equal((await runCreateMutation(ctx,input,async()=>assert.fail())).blingId,'synthetic')});
test('valid attempt marks then finishes',async()=>{const {ctx,calls}=mock();await runCreateMutation(ctx,input,async mark=>{await mark();return {ok:true};});assert.equal(calls[1][1].p_attempt,calls[0][1].p_attempt);assert.equal(calls[2][1].p_status,'completed');});
test('lost fencing token never performs remote write',async()=>{const {ctx}=mock('claimed',false,false);await assert.rejects(runCreateMutation(ctx,input,async mark=>{await mark();assert.fail('remote write');}));});
test('validation failure before submit allows retry',async()=>{const {ctx,calls}=mock();await assert.rejects(runCreateMutation(ctx,input,async()=>{throw new ValidationError('invalid');}));assert.equal(calls[1][1].p_status,'failed')});
test('uncertain remote result remains blocked',async()=>{const {ctx,calls}=mock();await assert.rejects(runCreateMutation(ctx,input,async mark=>{await mark();throw new Error('timeout');}));assert.equal(calls[2][1].p_status,'review')});
