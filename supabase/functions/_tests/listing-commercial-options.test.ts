import { listingCommercialOptions, listingShippingMode, savedCommercialOptions } from '../_shared/listing-commercial-options.ts';
function assert(v:unknown,message:string){if(!v)throw Error(message);}
function reject(fn:()=>unknown){let failed=false;try{fn()}catch{failed=true}assert(failed,'expected rejection');}
Deno.test('explicit shipping fields map to publisher attributes',()=>{
 const a=listingCommercialOptions({freeShipping:true,logisticType:'drop_off',saleListingType:'gold_special'},{MAIN_MATERIAL:'Poliéster'});
 assert(a.ANAROSA_FREE_SHIPPING===true&&a.ANAROSA_LOGISTIC_TYPE==='drop_off'&&a.ANAROSA_LISTING_TYPE==='gold_special'&&a.MAIN_MATERIAL==='Poliéster','mapping');
 const options=savedCommercialOptions({shipping_mode:'me2',attributes:a});assert(options.freeShipping&&options.logisticType==='drop_off','persisted options');
});
Deno.test('nested shipping supported and conflicts rejected',()=>{
 const body={shipping:{mode:'me2',logistic_type:'drop_off',free_shipping:true}};
 assert(listingShippingMode(body)==='me2'&&listingCommercialOptions(body,{}).ANAROSA_FREE_SHIPPING===true,'nested');
 reject(()=>listingCommercialOptions({freeShipping:false,shipping:{free_shipping:true}},{}));
 reject(()=>listingCommercialOptions({freeShipping:true},{ANAROSA_FREE_SHIPPING:false}));
 reject(()=>listingCommercialOptions({logisticType:'fulfillment'},{}));
 reject(()=>listingCommercialOptions({freeShipping:'true'},{}));
 reject(()=>listingCommercialOptions({saleListingType:'premium'},{}));
 reject(()=>listingCommercialOptions({maxSaleFee:-1},{}));
});
Deno.test('omitted commercial settings preserved and explicit false retained',()=>{
 const before={ANAROSA_FREE_SHIPPING:true,ANAROSA_LISTING_TYPE:'gold_pro',ANAROSA_MAX_SALE_FEE:15};
 const a=listingCommercialOptions({}, {COLOR:'Verde'},before);
 assert(a.ANAROSA_FREE_SHIPPING===true&&a.ANAROSA_LISTING_TYPE==='gold_pro'&&a.ANAROSA_MAX_SALE_FEE===15,'preserve');
 assert(listingCommercialOptions({freeShipping:false},{},before).ANAROSA_FREE_SHIPPING===false,'explicit false');
});
