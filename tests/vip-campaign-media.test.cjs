const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
test('VIP0101 media ledger: frozen 17, no duplicates, revoked consent stops send',async()=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create table public.marketing_campaigns(id uuid primary key,coupon_code text,vip_only bool,coupon_enabled bool,archived bool,discount_kind text,discount_value int,minimum_cents int,max_discount_cents int,eligible_product_ids text[],eligible_variant_ids text[],starts_on date,ends_on date,planned_uses int,redeemed_count int);
 create table public.vip_members(id uuid primary key,phone text,name text,status text,confirmed_at timestamptz,consent_version text);
 create table public.vip_coupon_credentials(member_id uuid primary key,issued_at timestamptz,expires_at timestamptz);
 create table public.vip_coupon_dispatch(campaign_id uuid,member_id uuid,state text,provider_id text,finished_at timestamptz);
 create table public.vip_settings(id int,enrollment_enabled bool);insert into public.vip_settings values(1,true);
 create table public.vip_whatsapp_config(id int,enabled bool);insert into public.vip_whatsapp_config values(1,true);
 insert into public.marketing_campaigns values('10000000-0000-4000-8000-000000000001','VIP0101',true,true,false,'percent',10,9990,8991,array['16754273746']::text[],array[]::text[],'2027-01-01','2027-01-01',9,0);
 insert into public.vip_members select ('20000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'554799999'||lpad(i::text,4,'0'),'Fixture','active','2026-12-27','vip-v1' from generate_series(1,18)i;
 insert into public.vip_coupon_credentials select id,'2026-12-28 18:01:00+00','2027-01-04' from public.vip_members;
 insert into public.vip_coupon_dispatch select '10000000-0000-4000-8000-000000000001',id,'sent',id::text,case when id='20000000-0000-4000-8000-000000000018' then '2026-12-28 18:05:00+00'::timestamptz else '2026-12-28 18:02:00+00'::timestamptz end from public.vip_members;`);
 const migrations=fs.readdirSync(path.join(__dirname,'../supabase/migrations')).filter(x=>x.endsWith('_vip_campaign_media_dispatch.sql'));assert.equal(migrations.length,1);
 const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations',migrations[0]),'utf8');
 assert.match(migration,/\(now\(\) at time zone 'America\/Sao_Paulo'\)::date between/);
 // Freeze only clock in disposable fixture so test remains reproducible after this campaign.
 await db.exec(migration.replace("(now() at time zone 'America/Sao_Paulo')::date","'2026-12-28'::date"));
 const plan=(await db.query('select public.vip_campaign_media_plan() as plan')).rows[0].plan;assert.equal(plan.ok,true);assert.equal(plan.items.length,17);assert(plan.items.every(x=>x.eligible&&x.state==='pending'));
 const member='20000000-0000-4000-8000-000000000001',other='20000000-0000-4000-8000-000000000018',actor='30000000-0000-4000-8000-000000000001',sha='07cd3c6595244b92d03fee18f6d6ebaed64a62c6f69850e7cf1489b9e3f372d8',campaign='10000000-0000-4000-8000-000000000001';
 const claim=async(id,hash=sha)=>(await db.query('select public.vip_campaign_media_claim($1,$2,$3) as v',[id,hash,actor])).rows[0].v;
 assert.equal((await claim(other)).state,'not_approved');assert.equal((await claim(member,'x')).state,'invalid_media');const job=await claim(member);assert.equal(job.state,'sending');assert.equal((await claim(member)).duplicate,true);
 const ready=async()=>(await db.query('select public.vip_campaign_media_ready($1,$2,$3,$4) as v',[campaign,member,job.phone,sha])).rows[0].v;assert.equal(await ready(),true);
 await db.query("update public.vip_members set status='withdrawn' where id=$1",[member]);assert.equal(await ready(),false);
 assert.equal((await db.query("select has_function_privilege('anon','public.vip_campaign_media_claim(uuid,text,uuid)','execute') as v")).rows[0].v,false);
 assert.equal((await db.query("select has_table_privilege('authenticated','public.vip_campaign_media_dispatch','select') as v")).rows[0].v,false);
 assert.equal((await db.query("select count(*)::int as n from public.vip_campaign_media_dispatch")).rows[0].n,1);
 }finally{await db.close();}
});
