/** Administrative endpoint permission matrix. Unknown endpoints deny non-owners. */
export type AccessRole='legacy_admin'|'owner'|'manager'|'employee'|'unassigned';
export function endpointAllowed(role:AccessRole,endpoint:string,method:string):boolean {
 if(role==='owner'||role==='legacy_admin')return true;
 if(role!=='manager'&&role!=='employee')return false;
 if(endpoint==='admin-security')return method==='GET';
 const common=['admin-dashboard-summary','admin-products','admin-product-detail','admin-categories','admin-deposits','admin-stock-history','admin-orders','admin-customers'];
 if(common.includes(endpoint))return method==='GET';
 if(endpoint==='admin-stock-adjust'||endpoint==='admin-product-create'||endpoint==='admin-product-image-upload'||endpoint==='admin-product-video-upload')return method==='POST';
 if(role==='manager'&&['admin-product-update','admin-product-merchandising','admin-product-situacao','admin-marketplace-listings'].includes(endpoint))return ['GET','POST'].includes(method);
 return false;
}
