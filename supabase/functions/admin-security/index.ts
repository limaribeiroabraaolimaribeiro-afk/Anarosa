import { requireAdminUser } from '../_shared/admin-user-auth.ts';
import { serve } from '../_shared/context.ts';
import { json, methodNotAllowed } from '../_shared/responses.ts';
import { ValidationError, UnauthorizedError } from '../_shared/errors.ts';
serve(async(req,ctx)=>{
 const admin=await requireAdminUser(req,ctx.db);
 if(req.method==='GET'){
  const self={role:admin.role,mfaVerified:admin.mfaVerified,mfaRequired:admin.mfaRequired,sessionLimits:admin.sessionLimits};
  if(admin.role!=='owner'||admin.aal!=='aal2')return json(req,{ok:true,self});
  const {data,error}=await ctx.db.from('store_admins').select('user_id,email,name,active,access_role,mfa_required,security_enforced').order('created_at');
  if(error)throw Error('Não foi possível consultar usuários.');
  return json(req,{ok:true,self,users:data??[]});
 }
 if(req.method!=='POST')return methodNotAllowed(req,['GET','POST']);
 if(admin.role!=='owner'||admin.aal!=='aal2')throw new UnauthorizedError('A operação requer proprietário com 2FA.');
 const body=await req.json();
 if(body.action!=='set_role'||!['manager','employee'].includes(body.role)||typeof body.userId!=='string'||body.userId===admin.id)throw new ValidationError('Alteração inválida.');
 // No owner assignment or deactivation through this endpoint; never change the last owner.
 const {data,error}=await ctx.db.from('store_admins').update({access_role:body.role}).eq('user_id',body.userId).eq('active',true).neq('access_role','owner').select('user_id').maybeSingle();
 if(error||!data)throw new ValidationError('Usuário não pode ser alterado.');
 ctx.logger.info('admin.security.role','cargo alterado',{entityId:data.user_id,details:{actor:admin.id,role:body.role}});
 return json(req,{ok:true});
});
