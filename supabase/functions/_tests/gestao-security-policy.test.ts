import assert from 'node:assert/strict';
import {endpointAllowed} from '../_shared/gestao-security-policy.ts';
Deno.test('employee cannot edit prices, delete or manage integrations',()=>{
 for(const ep of ['admin-product-update','admin-product-delete','admin-product-hide','admin-integration-status','admin-marketplace-listings','mercadolivre-oauth-callback','anarosa-mcp'])assert.equal(endpointAllowed('employee',ep,'POST'),false);
 assert.equal(endpointAllowed('employee','admin-stock-adjust','POST'),true);
 assert.equal(endpointAllowed('employee','admin-products','GET'),true);
});
Deno.test('manager cannot delete or manage integrations',()=>{
 assert.equal(endpointAllowed('manager','admin-product-update','POST'),true);
 assert.equal(endpointAllowed('manager','admin-product-delete','POST'),false);
 assert.equal(endpointAllowed('manager','admin-integration-status','GET'),false);
 assert.equal(endpointAllowed('manager','admin-security','POST'),false);
 assert.equal(endpointAllowed('owner','admin-security','POST'),true);
 assert.equal(endpointAllowed('unassigned','admin-dashboard-summary','GET'),false);
 assert.equal(endpointAllowed('unexpected' as never,'admin-products','GET'),false);
});