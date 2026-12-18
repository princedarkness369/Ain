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
    token:u.token||''
  });
  localStorage.setItem(KEY,payload);
  sessionStorage.setItem(KEY,payload);
  return true;
}

function clear(){
  localStorage.removeItem(KEY);
  sessionStorage.removeItem(KEY);
}

async function login(identifier,password){
  const res=await API.post(API.EP.auth_login,{identifier,password});
  if(res&&res.user){
    const u=Object.assign({},res.user,{token:res.token});
    set(u);
    location.replace(HOME[u.role]||'index.html');
    return u;
  }
  throw new Error('Invalid login response');
}

async function register(data){
  const res=await API.post(API.EP.auth_register,data);
  if(res&&res.user){
    const u=Object.assign({},res.user,{token:res.token});
    set(u);
    location.replace(HOME[u.role]||'index.html');
    return u;
  }
  throw new Error('Invalid register response');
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
  if(!s){
    location.replace('index.html');
    return null;
  }
  if(role&&s.role!==role){
    location.replace(HOME[s.role]||'index.html');
    return null;
  }
  return s;
}

window.Auth={ROLES,HOME,get,set,clear,login,register,logout,guard};
})();

