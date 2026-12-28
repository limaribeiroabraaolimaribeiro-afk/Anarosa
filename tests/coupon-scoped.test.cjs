const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
let db;
const actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', member='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const cart=[{blingProductId:'101',variantBlingId:'202',name:'Bermuda elegível',quantity:1,unitPrice:99.90},{blingProductId:'102',variantBlingId:'203',name:'Outra peça',quantity:1,unitPrice:100}];
const quote=async(code,items=cart,phone='',token=null)=>(await db.query('select public.coupon_quote_scoped($1,$2,$3,$4) value',[code,JSON.stringify(items),phone,token])).rows[0].value;
let token;
before(async()=>{
 db=new PGlite({extensions:{pgcrypto}});
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema extensions;create extension pgcrypto schema extensions;
 create table public.store_products(id uuid primary key);
 create table public.store_product_variants(id uuid primary key);
 `);
 const dir=path.resolve(__dirname,'../supabase/migrations');
 const load=s=>fs.readFileSync(path.join(dir,fs.readdirSync(dir).find(x=>x.endsWith(s))),'utf8');
 const schema=load('_bling_integration_initial.sql');
 await db.exec(schema.slice(schema.indexOf('create table if not exists public.store_orders'),schema.indexOf('create trigger trg_store_orders_updated_at'))+schema.slice(schema.indexOf('create table if not exists public.store_order_items'),schema.indexOf('create index if not exists idx_store_order_items_order')));
 await db.exec('alter table public.store_orders add column public_token text not null default encode(extensions.gen_random_bytes(20),\'hex\');grant select,insert,update on public.store_orders,public.store_order_items to service_role;grant usage on schema extensions to service_role;');
 for(const s of ['_create_vip_club_private_enrollment.sql','_marketing_campaign_drafts.sql','_coupon_atomic_checkout.sql','_scoped_vip_coupons.sql'])await db.exec(load(s));
 await db.query(`insert into vip_members(id,name,phone,city,source,status,confirmed_at) values ($1,'Cliente teste','5547999999999','Teste','site','active',now())`,[member]);
 for(const [code,products,variants,vip,kind,val] of [['GENERAL',[],[],false,'percent',10],['SCOPED',['101'],[],false,'percent',10],['VARIANT',[],['202'],false,'fixed',15000],['VIP',[],['202'],true,'percent',10]])await db.query(`insert into marketing_campaigns(title,channel,starts_on,ends_on,coupon_code,discount_kind,discount_value,minimum_cents,max_discount_cents,planned_uses,created_by,coupon_enabled,eligible_product_ids,eligible_variant_ids,vip_only) values('Teste','site',current_date-1,current_date+1,$1,$2,$3,200,20000,20,$4,true,$5,$6,$7)`,[code,kind,val,actor,products,variants,vip]);
});
after(async()=>db?.close());
test('legacy full cart and scoped mixed-cart calculations',async()=>{
 assert.deepEqual(await quote('GENERAL'),{ok:true,discount:1999,total:17991,eligible:19990,subtotal:19990});
 assert.deepEqual(await quote('SCOPED'),{ok:true,discount:999,total:18991,eligible:9990,subtotal:19990});
 assert.equal((await quote('VARIANT')).discount,9990);
 assert.equal((await quote('VARIANT',[{...cart[0],variantBlingId:'201'}])).ok,false);
 assert.equal((await db.query("select public.coupon_quote('VIP',19990) value")).rows[0].value.ok,false);
 assert.equal((await db.query("select public.coupon_quote('SCOPED',19990) value")).rows[0].value.ok,false);
 assert.equal((await db.query("select public.coupon_quote('GENERAL',19990) value")).rows[0].value.discount,1999);
});
test('VIP proof is issued and bound to active confirmed member, not bare phone',async()=>{
 token=(await db.query('select public.vip_coupon_issue($1,$2) value',[member,actor])).rows[0].value;
 assert.match(token,/^[a-f0-9]{64}$/);
 const stored=(await db.query('select token_hash from vip_coupon_credentials')).rows[0].token_hash;
 assert.notEqual(stored,token);
 assert.equal((await quote('VIP',cart,'(47) 99999-9999')).ok,false);
 assert.equal((await quote('VIP',cart,'5547999999998',token)).ok,false);
 assert.equal((await quote('VIP',cart,'(47) 99999-9999',token)).discount,999);
});
test('atomic order validates expected values and preserves idempotency/usage',async()=>{
 const args=['coupon-test-1','hash1','VIP',{name:'Fixture',phone:'5547999999999'},{cost:0,method:'pickup'},{method:'whatsapp'},JSON.stringify(cart),'',19990,999,token];
 const create=async(a=args)=>(await db.query('select public.coupon_create_order_scoped($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) value',a)).rows[0].value;
 assert.equal((await create(args.map((v,i)=>i===9?1999:v))).reason,'changed');
 assert.equal((await create(args.map((v,i)=>i===10?null:v))).ok,false);
 const order=await create();assert.equal(order.ok,true);assert.equal(order.duplicate,false);assert.equal(Number(order.discount),9.99);
 assert.equal((await create()).duplicate,true);
 assert.equal((await create(args.map((v,i)=>i===1?'other':v))).reason,'conflict');
 assert.equal((await db.query("select redeemed_count from marketing_campaigns where coupon_code='VIP'")).rows[0].redeemed_count,1);
 assert.equal((await db.query('select count(*)::int n from store_order_items')).rows[0].n,2);
});
test('rotation, expiry, withdrawal fail closed; credentials/RPC private',async()=>{
 const next=(await db.query('select public.vip_coupon_issue($1,$2) value',[member,actor])).rows[0].value;
 assert.notEqual(token,next);assert.equal((await quote('VIP',cart,'5547999999999',token)).ok,false);
 assert.equal((await quote('VIP',cart,'5547999999999',next)).ok,true);
 await db.exec("update vip_coupon_credentials set expires_at=now()-interval '1s'");
 assert.equal((await quote('VIP',cart,'5547999999999',next)).ok,false);
 const last=(await db.query('select public.vip_coupon_issue($1,$2) value',[member,actor])).rows[0].value;
 await db.exec("update vip_members set status='withdrawn'");
 assert.equal((await quote('VIP',cart,'5547999999999',last)).ok,false);
 assert.equal((await db.query('select public.vip_coupon_issue($1,$2) value',[member,actor])).rows[0].value,null);
 await db.exec('set role service_role');
 assert.equal((await quote('GENERAL')).ok,true);
 await db.exec('reset role');
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(()=>db.query('select * from vip_coupon_credentials'));
   await assert.rejects(()=>quote('VIP'));
   await assert.rejects(()=>db.query('select public.vip_coupon_issue($1,$2)',[member,actor]));
   await db.exec('reset role');
 }
});
