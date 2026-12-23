(function(){'use strict';
const ROLES=['farmer','agronomist','researcher','admin'];
const KEY='je_session';
const ID=/^[\w-]{1,64}$/;
const HOME={
  farmer:'farmer.html',
  agronomist:'agronomist.html',
  researcher:'researcher.html',
  admin:'admin.html'
};

function get(){
  try{
    const raw=localStorage.getItem(KEY)||sessionStorage.getItem(KEY);
    const s=JSON.parse(raw);
    if(!s||!ROLES.includes(s.role)||!ID.test(String(s.user_id)))return null;
    return {
      user_id:s.user_id,
      full_name:String(s.full_name||'').slice(0,100),
      role:s.role,
      assigned_region:String(s.assigned_region||'Deir_Alla').slice(0,100),
      company_name:s.company_name?String(s.company_name).slice(0,160):'',
      email:s.email?String(s.email).slice(0,120):'',
      phone_number:s.phone_number?String(s.phone_number).slice(0,30):'',
      profile_photo_b64:s.profile_photo_b64?String(s.profile_photo_b64):'',
      token:s.token||''
    };
  }catch{
    return null;
  }
}

function set(u){
  if(!u||!ROLES.includes(u.role)||!ID.test(String(u.user_id)))return false;
  const payload=JSON.stringify({
    user_id:u.user_id,
    full_name:u.full_name,
    role:u.role,
    assigned_region:u.assigned_region||'Deir_Alla',
    company_name:u.company_name||'',
    email:u.email||'',
    phone_number:u.phone_number||'',
    profile_photo_b64:u.profile_photo_b64||'',
    token:u.token||''
  });
  localStorage.setItem(KEY,payload);
  sessionStorage.setItem(KEY,payload);
  return true;
}

function clear(){
  const authKeys=[
    KEY,
    'je_active_farm_id',
    'jordans_eye_auth',
    'token',
    'access_token',
    'auth_token',
    'user',
    'je_user',
    'je_profile',
    'je_farms'
  ];
  authKeys.forEach(k=>{
    try{localStorage.removeItem(k);}catch(_){}
    try{sessionStorage.removeItem(k);}catch(_){}
  });
}

async function login(identifier,password){
  clear();
  const res=await API.post(API.EP.auth_login,{identifier,password});
  if(res&&res.user&&res.token){
    const u=Object.assign({},res.user,{token:res.token});
    set(u);
    location.replace(HOME[u.role]||'index.html');
    return u;
  }
  throw new Error('Invalid login response');
}

async function register(data){
  clear();
  const res=await API.post(API.EP.auth_register,data);
  if(res&&res.user&&res.token){
    const u=Object.assign({},res.user,{token:res.token});
    set(u);
    location.replace(HOME[u.role]||'index.html');
    return u;
  }
  throw new Error('Invalid register response');
}

async function loginWithGoogle(credential,role='farmer'){
  clear();
  const res=await API.post(API.EP.auth_google,{credential,role});
  if(res&&res.user&&res.token){
    const u=Object.assign({},res.user,{token:res.token});
    set(u);
    location.replace(HOME[u.role]||'index.html');
    return u;
  }
  throw new Error('Invalid Google login response');
}

async function startGoogleOAuth(role='farmer'){
  const cfg=await API.get(API.EP.auth_google_config);
  if(cfg&&cfg.oauth_code_flow_enabled){
    const url=(API.CONFIG.apiBase||'')+API.EP.auth_google_login+'?role='+encodeURIComponent(role||'farmer');
    window.location.href=url;
    return {redirected:true};
  }
  if(cfg&&cfg.enabled&&cfg.client_id&&window.google&&window.google.accounts&&window.google.accounts.id){
    window.google.accounts.id.initialize({
      client_id:cfg.client_id,
      callback:async resp=>{
        if(resp&&resp.credential){
          await loginWithGoogle(resp.credential,role||'farmer');
        }
      }
    });
    window.google.accounts.id.prompt();
    return {prompted:true};
  }
  const isAr=window.I18N&&window.I18N.lang==='ar';
  throw new Error(isAr
    ?'تسجيل الدخول عبر Google غير متاح حالياً على الخادم.'
    :'Google sign-in is currently unavailable on this server.');
}

async function logout(){
  try{
    await API.post(API.EP.auth_logout,{});
  }catch(_){}
  clear();
  location.replace('logout.html');
}

function guard(role){
  const s=get();
  if(!s||!s.token){
    clear();
    location.replace('login.html');
    return null;
  }
  if(role&&s.role!==role){
    location.replace(HOME[s.role]||'index.html');
    return null;
  }
  return s;
}

async function verifyLiveSession(expectedRole){
  const s=guard(expectedRole);
  if(!s)return null;
  try{
    const res=await API.get(API.EP.auth_me);
    if(!res||!res.user||!ROLES.includes(res.user.role)){
      clear();
      location.replace('login.html');
      return null;
    }
    const merged=Object.assign({},s,res.user,{token:s.token});
    set(merged);
    if(expectedRole&&merged.role!==expectedRole){
      location.replace(HOME[merged.role]||'index.html');
      return null;
    }
    return get();
  }catch(err){
    if(err&&(err.status===401||err.status===403||err.status===404)){
      clear();
      location.replace('login.html');
      return null;
    }
    return s;
  }
}

window.Auth={ROLES,HOME,get,set,clear,login,register,loginWithGoogle,startGoogleOAuth,logout,guard,verifyLiveSession};
})();

