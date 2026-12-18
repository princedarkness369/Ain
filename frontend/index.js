(function(){'use strict';
const {h,t,section,panel,tabs,toast,fail}=UI;
const BASINS=[['deir_alla','Deir_Alla'],['wadi_araba','Wadi_Araba'],['wadi_rayan','Wadi_Rayan']];
const ROLES=['farmer','agronomist','researcher'];

UI.boot(null,[{id:'basins',key:'basins'},{id:'auth-card',key:'enter'}],'app_name',()=>{
 const cur=Auth.get();
 const hero=h('section',{class:'hero','aria-labelledby':'hero-h'},
  h('h2',{id:'hero-h'},t('hero_title')),
  h('p',{class:'muted'},t('hero_text')),
  cur?h('div',{class:'row'},
   h('a',{class:'btn',href:Auth.HOME[cur.role]},cur.full_name+' → '+t('role_'+cur.role)),
   h('button',{type:'button',class:'ghost',on:{click:()=>Auth.logout()}},t('logout'))):null);

 const health=panel('health','health',async()=>{
  await API.get(API.EP.health);
  return h('p',{},UI.badge(t('api_ok'),true));
 });

 const basins=section('basins','basins',
  h('div',{class:'cards'},BASINS.map(([k])=>h('article',{class:'card'},h('h3',{},t(k))))));

 const authSection=section('auth-card','enter',(()=>{
  const container=h('div',{class:'auth-container'});

  // Tab 1: Login Form
  function renderLogin(pnl){
   const idField=h('input',{id:'login-id',type:'text',required:true,autocomplete:'username',placeholder:t('identifier')});
   const passField=h('input',{id:'login-pass',type:'password',required:true,autocomplete:'current-password',placeholder:t('password')});
   const btn=h('button',{type:'submit'},t('login_btn'));
   const f=h('form',{class:'grid',autocomplete:'on'},
    h('div',{class:'field'},h('label',{for:'login-id'},t('identifier')+' *'),idField),
    h('div',{class:'field'},h('label',{for:'login-pass'},t('password')+' *'),passField),
    h('div',{class:'field'},btn));

   f.addEventListener('submit',async e=>{
    e.preventDefault();
    const identifier=idField.value.trim();
    const password=passField.value;
    if(!identifier||!password)return;
    btn.disabled=true;
    try{
     await Auth.login(identifier,password);
    }catch(err){
     fail(err);
    }finally{
     btn.disabled=false;
    }
   });

   pnl.append(h('p',{class:'notice'},t('login_note')),f);
  }

  // Tab 2: Register Form
  function renderRegister(pnl){
   const nameInp=h('input',{id:'reg-name',type:'text',required:true,maxlength:100});
   const phoneInp=h('input',{id:'reg-phone',type:'tel',pattern:'\\+?[0-9 ()\\-]{7,20}',required:true,maxlength:20});
   const emailInp=h('input',{id:'reg-email',type:'email',required:true,maxlength:120});
   const passInp=h('input',{id:'reg-pass',type:'password',required:true,minlength:6,maxlength:100});

   const roleSel=h('select',{id:'reg-role',required:true},
    ROLES.map(r=>h('option',{value:r},t('role_'+r))));

   const regSel=h('select',{id:'reg-region',required:true},
    BASINS.map(([k,v])=>h('option',{value:v},t(k))));

   const descBox=h('div',{class:'card role-card muted'},t('role_desc_farmer'));
   roleSel.addEventListener('change',()=>{
    descBox.textContent=t('role_desc_'+roleSel.value);
   });

   const btn=h('button',{type:'submit'},t('register_btn'));
   const f=h('form',{class:'grid',autocomplete:'off'},
    h('div',{class:'field'},h('label',{for:'reg-name'},t('full_name')+' *'),nameInp),
    h('div',{class:'field'},h('label',{for:'reg-phone'},t('phone_number')+' *'),phoneInp),
    h('div',{class:'field'},h('label',{for:'reg-email'},t('email')+' *'),emailInp),
    h('div',{class:'field'},h('label',{for:'reg-pass'},t('password')+' *'),passInp),
    h('div',{class:'field'},h('label',{for:'reg-role'},t('role')+' *'),roleSel),
    h('div',{class:'field'},h('label',{for:'reg-region'},t('assigned_region')+' *'),regSel),
    h('div',{class:'field'},btn));

   f.addEventListener('submit',async e=>{
    e.preventDefault();
    const role=roleSel.value;
    if(!ROLES.includes(role))return; // strictly disallow admin
    btn.disabled=true;
    try{
     await Auth.register({
      full_name:nameInp.value.trim(),
      phone_number:phoneInp.value.trim(),
      email:emailInp.value.trim(),
      password:passInp.value,
      role:role,
      assigned_region:regSel.value
     });
    }catch(err){
     fail(err);
    }finally{
     btn.disabled=false;
    }
   });

   pnl.append(h('p',{class:'notice'},t('register_note')),f,descBox);
  }

  container.append(tabs([
   {id:'login-tab',label:t('tab_login'),render:renderLogin},
   {id:'reg-tab',label:t('tab_register'),render:renderRegister}
  ]));

  return container;
 })());

 return[hero,health,basins,authSection];
});
})();

