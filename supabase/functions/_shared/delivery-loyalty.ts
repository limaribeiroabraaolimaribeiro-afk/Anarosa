/** Eligibility foundation only. The inputs are SERVER facts, never from checkout.
 * Final use must be claimed atomically in the same transaction that creates
 * the order, by unique (verified_customer_id, month_brt); otherwise no benefit.
 */
import type { ShippingQuote } from './delivery-quote.ts';
export type LoyaltyFacts = {
  verifiedCustomerId:string|null; validPreviousPaidOrders:number;
  alreadyReservedOrUsedThisMonth:boolean; merchandiseNetCents:number;
};
export function loyaltyMonthBrt(now:Date):string {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).formatToParts(now);
  return `${parts.find(p=>p.type==='year')?.value}-${parts.find(p=>p.type==='month')?.value}`;
}
export function eligibleLoyaltyShippingDiscount(quote:ShippingQuote,facts:LoyaltyFacts):number {
  if(!facts.verifiedCustomerId||!Number.isSafeInteger(facts.validPreviousPaidOrders)||facts.validPreviousPaidOrders<2||facts.alreadyReservedOrUsedThisMonth||!Number.isSafeInteger(facts.merchandiseNetCents)||facts.merchandiseNetCents<14990||quote.carrier!=='local'||quote.distanceMeters==null||!Number.isSafeInteger(quote.distanceMeters)||quote.distanceMeters<0||quote.distanceMeters>5000||!Number.isSafeInteger(quote.originalFreightCents)||quote.originalFreightCents<=0)return 0;
  return quote.originalFreightCents;
}
