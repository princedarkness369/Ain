(function(){'use strict';
// Same-origin relative path for all environments (localhost, 127.0.0.1, or production domain)
const CONFIG={
  apiBase:'',
  contactEmail:'info@jordanseye.jo',
  supportContact:'+962-6-5000000'
};

const EP={
  health: '/api/health',
  users: '/api/users',
  farms: '/api/farms',
  farms_public_names: '/api/farms/public-names',
  farms_check_overlap: '/api/farms/check-overlap',
  pixels: '/api/pixel-live',
  diagnoses: '/api/diagnoses',
  diagnose: '/api/disease/diagnose',
  studies: '/api/regional-studies',
  assignments: '/api/assignments',
  field_report: '/api/agronomist/field-report',
  community: '/api/community',
  community_posts: '/api/community/posts',
  forecast: '/api/forecast',
  satellite_analyze: '/api/satellite/analyze-location',
  satellite_latest_imagery: '/api/satellite/latest-imagery',
  satellite_zones: '/api/satellite/zones',
  farm_status: '/api/satellite/farm-status',
  audit_summary: '/api/audit/summary',
  schedules: '/api/schedules',
  rag: '/api/rag',
  rag_sources: '/api/rag/sources',
  rag_register_source: '/api/rag/register-source',
  auth_login: '/api/auth/login',
  auth_register: '/api/auth/register',
  auth_google: '/api/auth/google',
  auth_google_config: '/api/auth/google/config',
  auth_google_login: '/api/auth/google/login',
  auth_logout: '/api/auth/logout',
  auth_me: '/api/auth/me',
  auth_profile: '/api/auth/profile',
  auth_password: '/api/auth/password',
  admin_create: '/api/admin/create-admin'
};

const enc=encodeURIComponent;

class ApiError extends Error{
  constructor(status,detail,data){
    super('API '+status+(detail?': '+detail:''));
    this.status=status;
    this.detail=detail;
    this.data=data||null;
  }
}

async function request(method,path,o={}){
  const u=new URL((CONFIG.apiBase||'')+path,location.origin);
  for(const[k,v]of Object.entries(o.query||{})){
    if(v!==undefined&&v!==null&&v!=='')u.searchParams.set(k,String(v));
  }
  const headers={Accept:'application/json'};

  // Attach session token if available
  try{
    const rawSess=localStorage.getItem('je_session')||sessionStorage.getItem('je_session');
    const sess=JSON.parse(rawSess);
    if(sess&&sess.token){
      headers['Authorization']='Bearer '+sess.token;
    }
  }catch(_){}

  let body;
  if(o.form){
    body=o.form;
  }else if(o.body!==undefined){
    headers['Content-Type']='application/json';
    body=JSON.stringify(o.body);
  }

  const pStr=String(path||'');
  const isDiagnose=pStr.includes('diagnose');
  const isSatellite=/\/(satellite\/|farms\/[^/]+\/(evaluate|telemetry|status))/.test(pStr);
  const timeoutMs=Math.max(o.timeout||0, isDiagnose?120000:(isSatellite?90000:30000))||30000;
  const ac=new AbortController();
  const reasonMsg=`Request timed out after ${Math.round(timeoutMs/1000)}s (${path})`;
  const to=setTimeout(()=>{
    ac.abort(reasonMsg);
  },timeoutMs);
  try{
    const r=await fetch(u,{
      method,
      headers,
      body,
      signal:ac.signal,
      credentials:'same-origin',
      referrerPolicy:'no-referrer',
      redirect:'error'
    });
    let data=null;
    const ct=r.headers.get('content-type')||'';
    if(r.status!==204&&ct.includes('application/json')){
      try{data=await r.json()}catch{}
    }
    if(!r.ok){
      if(r.status===401&&!pStr.startsWith('/api/auth/login')&&!pStr.startsWith('/api/auth/register')){
        ['je_session','je_active_farm_id','jordans_eye_auth','token','access_token','auth_token','user','je_user'].forEach(k=>{
          try{localStorage.removeItem(k);}catch(_){}
          try{sessionStorage.removeItem(k);}catch(_){}
        });
      }
      let errDetail='';
      if(data){
        if(typeof data.detail==='string')errDetail=data.detail;
        else if(typeof data.message==='string')errDetail=data.message;
        else if(Array.isArray(data.detail))errDetail=data.detail.map(d=>d.msg||(typeof d==='object'?JSON.stringify(d):d)).join('; ');
      }
      throw new ApiError(r.status,errDetail.slice(0,400),data);
    }
    return data;
  }catch(err){
    if(ac.signal.aborted){
      const abortErr=new Error(typeof ac.signal.reason==='string'&&ac.signal.reason?ac.signal.reason:reasonMsg);
      abortErr.name='TimeoutError';
      abortErr.detail=abortErr.message;
      throw abortErr;
    }
    if(err&&typeof err==='string'){
      const strErr=new Error(err);
      strErr.name='TimeoutError';
      strErr.detail=err;
      throw strErr;
    }
    throw err;
  }finally{
    clearTimeout(to);
  }
}

const list=d=>Array.isArray(d)?d:(d&&['items','data','results'].map(k=>d[k]).find(Array.isArray))||[];

const _inFlightScans=new Map();
let _userScanActive=false;

function runSatelliteScan(key, runner, opts={}){
  const k=String(key||'default');
  const isUser=Boolean(opts.userInitiated);
  if(!isUser && _userScanActive){
    const activeEntry=[..._inFlightScans.values()].find(v=>v&&v.userInitiated);
    if(activeEntry)return activeEntry.promise;
  }
  const existing=_inFlightScans.get(k);
  if(existing){
    return existing.promise;
  }
  if(isUser)_userScanActive=true;
  const p=(async()=>{
    try{
      return await runner();
    }finally{
      _inFlightScans.delete(k);
      if(isUser)_userScanActive=false;
    }
  })();
  _inFlightScans.set(k,{promise:p,userInitiated:isUser});
  return p;
}

window.API={
  CONFIG,
  EP,
  enc,
  ApiError,
  list,
  runSatelliteScan,
  isUserScanActive:()=>_userScanActive,
  get:(p,q,o)=>request('GET',p,{...o,query:q}),
  post:(p,b,o)=>request('POST',p,{...o,body:b}),
  put:(p,b,o)=>request('PUT',p,{...o,body:b}),
  patch:(p,b,o)=>request('PATCH',p,{...o,body:b}),
  del:(p,o)=>request('DELETE',p,o),
  upload:(p,f,o)=>request('POST',p,{...(o||{}),form:f,timeout:(o&&o.timeout)||(String(p||'').includes('diagnose')?120000:90000)})
};
})();
