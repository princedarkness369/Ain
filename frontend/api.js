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
  pixels: '/api/pixel-live',
  diagnoses: '/api/diagnoses',
  diagnose: '/api/diagnose',
  studies: '/api/regional-studies',
  assignments: '/api/assignments',
  field_report: '/api/agronomist/field-report',
  community: '/api/community',
  community_posts: '/api/community/posts',
  forecast: '/api/forecast',
  satellite_analyze: '/api/satellite/analyze-location',
  farm_status: '/api/satellite/farm-status',
  audit_summary: '/api/audit/summary',
  schedules: '/api/schedules',
  rag: '/api/rag',
  rag_sources: '/api/rag/sources',
  rag_register_source: '/api/rag/register-source',
  auth_login: '/api/auth/login',
  auth_register: '/api/auth/register',
  auth_logout: '/api/auth/logout',
  admin_create: '/api/admin/create-admin'
};

const enc=encodeURIComponent;

class ApiError extends Error{
  constructor(status,detail){
    super('API '+status+(detail?': '+detail:''));
    this.status=status;
    this.detail=detail;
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

  const ac=new AbortController();
  const to=setTimeout(()=>ac.abort(),o.timeout||8000);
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
      let errDetail='';
      if(data){
        if(typeof data.detail==='string')errDetail=data.detail;
        else if(typeof data.message==='string')errDetail=data.message;
        else if(Array.isArray(data.detail))errDetail=data.detail.map(d=>d.msg||(typeof d==='object'?JSON.stringify(d):d)).join('; ');
      }
      throw new ApiError(r.status,errDetail.slice(0,400));
    }
    return data;
  }finally{
    clearTimeout(to);
  }
}

const list=d=>Array.isArray(d)?d:(d&&['items','data','results'].map(k=>d[k]).find(Array.isArray))||[];

window.API={
  CONFIG,
  EP,
  enc,
  ApiError,
  list,
  get:(p,q,o)=>request('GET',p,{...o,query:q}),
  post:(p,b)=>request('POST',p,{body:b}),
  put:(p,b)=>request('PUT',p,{body:b}),
  patch:(p,b)=>request('PATCH',p,{body:b}),
  del:(p,o)=>request('DELETE',p,o),
  upload:(p,f)=>request('POST',p,{form:f,timeout:90000})
};
})();
