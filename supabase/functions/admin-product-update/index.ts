import { serve } from '../_shared/context.ts';
import { productSave } from '../_shared/product-save.ts';
import { requireAdminUser } from '../_shared/admin-user-auth.ts';
import { saveUnitCost } from '../_shared/unit-cost.ts';
import { ValidationError } from '../_shared/errors.ts';
const save=productSave(true);
serve(async(req,ctx)=>{
  if(req.method==='POST'){
    const body=await req.clone().json();
    if(body?.action==='unit_cost'){
      const admin=await requireAdminUser(req,ctx.db);
      return saveUnitCost(req,ctx,body,admin.id);
    }
    if(body?.precoCusto!==undefined){
      await requireAdminUser(req,ctx.db);
      throw new ValidationError('Use a operação específica de custo da Gestão, sem enviar preço de custo ao Bling.');
    }
  }
  return save(req,ctx);
});
