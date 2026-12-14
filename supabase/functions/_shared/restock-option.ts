import type { PublicProduct } from './storefront-serializer.ts';
export function restockOption(p:PublicProduct|null,key:string){
 if(!p)return null;
 const v=p.variants.length?p.variants.find(x=>String(x.blingId)===key):key===''?p:null;
 if(!v)return null;
 const stock=v.stock==null?null:Number(v.stock);
 return {name:p.name,option:'color' in v?[v.color,v.size].filter(Boolean).join(' · ')||v.name:'',stock,available:v.available!==false,ready:stock!==null&&Number.isFinite(stock)&&stock>0&&v.available!==false,empty:stock!==null&&Number.isFinite(stock)&&stock<=0};
}