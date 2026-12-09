/* Validação local de novas senhas; não substitui a política do servidor. */
(function(){
'use strict';
function passwordPolicy(p){const chars=Array.from(p);if(chars.length<15)return 'A nova senha precisa ter pelo menos 15 caracteres.';const bytes=chars.reduce((n,c)=>{const x=c.codePointAt(0);return n+(x<=127?1:x<=2047?2:x<=65535?3:4);},0);if(bytes>72)return 'A nova senha deve ter até 72 bytes (acentos podem ocupar mais de um byte).';return '';}
function refresh(form){
 const field=form.querySelector('[data-new-password]'),hint=form.querySelector('[data-password-hint]');
 if(!field||!hint)return;
 const p=field.value,error=passwordPolicy(p);
 hint.textContent=p?(error||'Comprimento adequado. Use uma senha exclusiva.'):'Use pelo menos 15 caracteres. Prefira uma frase longa e exclusiva.';
 hint.dataset.kind=p?(error?'pending':'ok'):'neutral';
}
function hide(form){form.querySelectorAll('[data-password-toggle]').forEach(btn=>{const input=btn.parentElement.querySelector('input');if(!input)return;input.type='password';btn.setAttribute('aria-pressed','false');btn.setAttribute('aria-label','Mostrar senha');btn.title='Mostrar senha';});}
document.querySelectorAll('[data-password-toggle]').forEach(btn=>{const input=btn.parentElement.querySelector('input');if(!input)return;btn.addEventListener('click',()=>{const visible=input.type==='password';input.type=visible?'text':'password';btn.setAttribute('aria-pressed',String(visible));btn.setAttribute('aria-label',visible?'Ocultar senha':'Mostrar senha');btn.title=visible?'Ocultar senha':'Mostrar senha';});});
document.querySelectorAll('form').forEach(form=>{const field=form.querySelector('[data-new-password]');if(field){field.addEventListener('input',()=>refresh(form));refresh(form);}if(form.querySelector('[data-password-toggle]'))form.addEventListener('reset',()=>{hide(form);queueMicrotask(()=>refresh(form));});});
window.AnarosaPassword={validate:passwordPolicy,hide};
})();