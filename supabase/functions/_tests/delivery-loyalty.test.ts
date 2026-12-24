import assert from 'node:assert/strict';
import { eligibleLoyaltyShippingDiscount, loyaltyMonthBrt } from '../_shared/delivery-loyalty.ts';
import type { ShippingQuote } from '../_shared/delivery-quote.ts';
Deno.test('loyalty eligibility threshold: verified third purchase, net subtotal R$149.90, one local use/month',()=>{
 const q:ShippingQuote={carrier:'local',distanceMeters:5000,originalFreightCents:900,freightDiscountCents:0,payableFreightCents:900};
 const f={verifiedCustomerId:'server-verified',validPreviousPaidOrders:2,alreadyReservedOrUsedThisMonth:false,merchandiseNetCents:14990};
 assert.equal(eligibleLoyaltyShippingDiscount(q,f),900);
 for(const patch of [{verifiedCustomerId:null},{validPreviousPaidOrders:1},{merchandiseNetCents:14989},{alreadyReservedOrUsedThisMonth:true}]) assert.equal(eligibleLoyaltyShippingDiscount(q,{...f,...patch}),0);
 assert.equal(eligibleLoyaltyShippingDiscount({...q,distanceMeters:5001},f),0);
 assert.equal(eligibleLoyaltyShippingDiscount({...q,carrier:'correios'},f),0);
 assert.equal(eligibleLoyaltyShippingDiscount({...q,carrier:'pickup'},f),0);
 assert.equal(loyaltyMonthBrt(new Date('2027-02-01T02:59:00Z')),'2027-01');assert.equal(loyaltyMonthBrt(new Date('2027-02-01T03:00:00Z')),'2027-02');
});
