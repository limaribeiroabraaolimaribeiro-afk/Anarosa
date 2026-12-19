import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessage, digest, equalHash, resultState, validGroup, validPhone } from '../_shared/vip-whatsapp.ts';
const job={member_id:'test',kind:'confirmation' as const,phone:'5547999999999',display_name:'Cliente Teste',group_url:null,token:'a'.repeat(64)};
test('confirmation contains individual token and no group invite',()=>{
 const msg=buildMessage(job,null);assert.match(msg,/\/vip\/#confirmar=a{64}/);assert.doesNotMatch(msg,/chat\.whatsapp\.com/);
});
test('active member gets only current group invite',()=>{
 const msg=buildMessage({...job,kind:'invite'},'https://chat.whatsapp.com/abcdefghijklmnopqrst');assert.match(msg,/chat\.whatsapp\.com/);assert.doesNotMatch(msg,/confirmar=/);
});
test('refuses invalid phone or unsafe group',()=>{
 assert.equal(validPhone('123'),false);assert.equal(validGroup('https://evil.example'),false);
 assert.throws(()=>buildMessage({...job,phone:'123'},null));assert.throws(()=>buildMessage({...job,kind:'invite'},'https://evil.example'));
});
test('requires a real provider message ID and never claims a timeout was sent',()=>{
 assert.deepEqual(resultState(201,{key:{id:'abc'}}),{state:'sent',provider_id:'abc'});
 assert.equal(resultState(201,{}).state,'uncertain');assert.equal(resultState(503,{}).state,'uncertain');assert.equal(resultState(400,{}).state,'failed');
});
test('worker authentication checks full sha256 digest',async()=>{
 const hash=await digest('test');assert.equal(hash.length,64);assert.equal(equalHash(hash,hash),true);assert.equal(equalHash(hash,'0'.repeat(64)),false);
});
