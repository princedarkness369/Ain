(function(){'use strict';
const {h,t,pick,fmt,formatEnum,section,panel,table,form,toast,fail,badge}=UI;
const NAV=[{id:'infra',key:'infra'},{id:'gov',key:'nav_admin'}];
const ROLES=Auth.ROLES;
const BASINS=(UI.ZONES_24||[['Balqa_Deir_Alla','Balqa_Deir_Alla'],['Aqaba_Wadi_Araba','Aqaba_Wadi_Araba'],['Irbid_Wadi_Rayan','Irbid_Wadi_Rayan']]);
const TABLES=[
  ['SYSTEM_USER','users'],
  ['FARM_HISTORY','farms'],
  ['AGRONOMIST_ASSIGNMENT','assignments'],
  ['COMMUNITY_EXP','community'],
  ['PIXEL_LIVE','pixels'],
  ['REGIONAL_DROUGHT_STUDY','studies'],
  ['DISEASE_DIAGNOSIS','diagnoses']
];
const getList=k=>API.get(API.EP[k]).then(API.list);
const id=(a,...k)=>pick(a,...k);

// Non-blocking immediate map initialization helper
function ensureMapReady(){
  try{
    if(window.JordanEyeMap && !window.appMap){
      window.appMap=new window.JordanEyeMap('satellite-map',{allowDrawing:true});
    }
    if(window.appMap && window.appMap.map){
      window.appMap.map.invalidateSize();
    }
  }catch(e){
    console.warn('Map initialization notice:', e);
  }
}
document.addEventListener('DOMContentLoaded', ensureMapReady);

function crudTab(pnl,{key,cols,fields,create}){
  const sec=panel('t-'+key,'nav_admin',async s=>{
    const rows=await getList(key);
    return[
      table(cols,rows),
      create?h('h4',{style:'margin-top:14px;'},t('create')):null,
      create?form({fields,submit:t('create'),onSubmit:async v=>{await API.post(API.EP[key],v);toast(t('saved'));s.reload()}}):null
    ];
  });
  const h2=sec.querySelector('h4')||sec.querySelector('h2');
  if(h2 && h2.tagName==='H2')h2.remove();
  pnl.append(sec);
}

UI.boot('admin',NAV,'admin_title',s=>{
  // Ensure map is ready immediately before any network request
  ensureMapReady();

  // Instant Automatic Satellite Trigger for Admin Command Map
  const triggerSatelliteAnalysis = async (data) => {
    try {
      const lat = data.centroid ? data.centroid[0] : 32.19;
      const lon = data.centroid ? data.centroid[1] : 35.60;
      toast(' ' + t('analyzing_satellite', 'جارٍ تشغيل الاستشعار الفضائي للموقع المحدد...'));
      const scanKey = `analyze:admin:${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;
      const res = await API.runSatelliteScan(scanKey, () => API.post(API.EP.satellite_analyze, {
        lat: Number(lat),
        lon: Number(lon)
      }, { timeout: 90000 }), { userInitiated: true });
      if (UI.renderDroughtVerdict) {
        UI.renderDroughtVerdict(res);
      }
      toast(t('analysis_complete', 'تم تحديث مؤشرات الجفاف الفضائية للموقع بنجاح!'));
    } catch (e) {
      fail(e);
    }
  };

  if (window.appMap) {
    window.appMap.options.onConfirmLocationAndAnalyze = triggerSatelliteAnalysis;
  }

  // Mount National Command Map: render all farms across Jordan non-blockingly
  getList('farms').then(farms=>{
    ensureMapReady();
    if(window.appMap && farms && farms.length){
      window.appMap.renderFarms(farms);
      window.appMap.options.onFarmSelect=(farm)=>{
        UI.setBreadcrumb(t('farm_id')+': '+farm.farm_name+' ('+farm.region+')');
        toast(' '+farm.farm_name+' — '+farm.crop_type+' ('+farm.area_dunums+' dunums)');
        if (farm.boundary_geojson) {
          window.appMap.loadPolygon(farm.boundary_geojson, farm.is_locked, farm.farm_id);
        }
        triggerSatelliteAnalysis({ centroid: [farm.center_lat || farm.lat, farm.center_lon || farm.lon] });
      };
    }
  }).catch(err=>{
    console.warn('Farms list fetch notice:', err);
  });

  // --- Panel 1: Infrastructure & DB Metrics ---
  const infra=panel('infra','infra',async()=>{
    const res=await Promise.allSettled([API.get(API.EP.health),...TABLES.map(([,k])=>getList(k))]);
    const hl=res[0].status==='fulfilled'&&res[0].value&&typeof res[0].value==='object'?res[0].value:{};
    const kv=Object.entries(hl).filter(([,v])=>v==null||typeof v!=='object').slice(0,12);
    const pool=hl.pool&&typeof hl.pool==='object'?Object.entries(hl.pool).filter(([,v])=>typeof v!=='object').slice(0,8):[];
    return[
      h('div',{class:'editorial-card',style:'margin-bottom:12px;padding:12px;'},
        h('div',{class:'badge-un-cyan',style:'margin-bottom:4px;'},t('admin_card_badge')),
        h('div',{style:'font-size:0.82rem;font-weight:700;color:var(--brand-emerald);'},t('admin_card_title')),
        h('div',{style:'font-size:0.75rem;color:var(--text-secondary);line-height:1.4;'},t('admin_card_desc'))
      ),
      h('div',{class:'card-craft admin-white-card'},
        h('div',{class:'card-craft-header'},
          h('h4',{},t('health')),
          badge(res[0].status==='fulfilled'?t('api_ok'):t('api_down'),res[0].status==='fulfilled')
        ),
        h('div',{class:'kpi-row admin-kpi-grid'},[...kv,...pool].map(([k,v])=>UI.kpi(k,v)))
      ),
      h('div',{class:'card-craft admin-white-card',style:'margin-top:12px;'},
        h('div',{class:'card-craft-header'},h('h4',{},t('tables'))),
        h('div',{class:'kpi-row admin-tables-grid'},TABLES.map(([n],i)=>UI.kpi(n,res[i+1].status==='fulfilled'?res[i+1].value.length:'—','admin-table-kpi')))
      )
    ];
  });

  // --- Panel 2: 7-Table Governance Workbench ---
  const gov=section('gov','nav_admin');
  const roleOpts=ROLES.filter(r=>r!=='admin').map(r=>({value:r,label:t('role_'+r)}));
  const regOpts=BASINS.map(([k,v])=>({value:v,label:t(k)}));

  gov.append(UI.tabs([
    // Tab 1: System Users
    {
      id:'users',
      label:t('tab_users'),
      render:p=>{
        const q=h('input',{type:'search',id:'uq','aria-label':t('search'),placeholder:t('search'),maxlength:60,style:'margin-bottom:8px;'});
        const rs=h('select',{'aria-label':t('role'),style:'max-width:180px;margin-bottom:8px;'},h('option',{value:''},t('all')),roleOpts.map(o=>h('option',{value:o.value},o.label)));
        const box=h('div');
        let rows=[];
        const draw=()=>{
          const s1=q.value.toLowerCase();
          box.replaceChildren(table([
            {key:'user_id',label:t('user_id')},
            {key:'full_name',label:t('full_name')},
            {key:'role',label:t('role'),render:r=>t('role_'+r.role)},
            {key:'email',label:t('email')},
            {key:'phone_number',label:t('phone_number')},
            {key:'assigned_region',label:t('region'),render:r=>t(r.assigned_region?r.assigned_region.toLowerCase():'deir_alla')||r.assigned_region}
          ],rows.filter(r=>(!rs.value||r.role===rs.value)&&(!s1||[r.full_name,r.email,r.phone_number].join(' ').toLowerCase().includes(s1)))));
        };
        q.addEventListener('input',draw);
        rs.addEventListener('change',draw);
        const load=()=>getList('users').then(r=>{rows=r;draw()}).catch(fail);
        load();
        const leftCol = h('div', {style:'flex: 1 1 60%; min-width: 300px;'},
          h('div',{style:'display:flex;gap:8px;align-items:center;margin-bottom:8px;'},q,rs),
          box
        );
        const rightCol = h('div', {class:'card-craft admin-white-card', style:'flex: 1 1 36%; min-width: 270px; padding: 14px; align-self: flex-start;'},
          h('h4',{style:'margin: 0 0 10px 0; color: var(--brand-emerald); font-size: 0.90rem;'},t('create') + ' (' + t('role_farmer') + ' / ' + t('role_agronomist') + ' / ' + t('role_researcher') + ')'),
          form({
            submit:t('create'),
            fields:[
              {name:'full_name',label:t('full_name'),required:true,maxlength:100},
              {name:'phone_number',label:t('phone_number'),required:true,pattern:'^\\+?[0-9]{8,15}$'},
              {name:'email',label:t('email'),type:'email',maxlength:100},
              {name:'role',label:t('role'),type:'select',required:true,options:roleOpts},
              {name:'assigned_region',label:t('assigned_region'),type:'text',maxlength:120,value:'Deir_Alla'}
            ],
            onSubmit:async v=>{
              await API.post(API.EP.users,v);
              toast(t('saved'));
              load();
            }
          })
        );
        p.append(h('div', {class: 'admin-governance-grid', style: 'display: flex; gap: 16px; flex-wrap: wrap; margin-top: 10px;'}, leftCol, rightCol));
      }
    },
    // Tab 2: Admin Group Management
    {
      id:'admin_group',
      label:t('tab_admin_group'),
      render:p=>{
        const box=h('div');
        const load=()=>getList('users').then(users=>{
          const admins=users.filter(u=>u.role==='admin');
          box.replaceChildren(table([
            {key:'user_id',label:t('user_id')},
            {key:'full_name',label:t('full_name')},
            {key:'email',label:t('email')},
            {key:'phone_number',label:t('phone_number')},
            {key:'role',label:t('role'),render:()=>badge('ADMIN',true)}
          ],admins));
        }).catch(fail);
        load();
        const leftColAdmin = h('div', {style:'flex: 1 1 60%; min-width: 300px;'},
          h('div',{class:'card-craft',style:'background:var(--brand-tint);margin-bottom:12px;'},
            h('p',{style:'margin:0;font-size:0.82rem;'},t('admin_group_title')+' — '+t('register_note'))
          ),
          box
        );
        const rightColAdmin = h('div', {class:'card-craft admin-white-card', style:'flex: 1 1 36%; min-width: 270px; padding: 14px; align-self: flex-start;'},
          h('h4',{style:'margin: 0 0 10px 0; color: var(--brand-emerald); font-size: 0.90rem;'},t('create_admin_btn')),
          form({
            submit:t('create_admin_btn'),
            fields:[
              {name:'full_name',label:t('full_name'),required:true,maxlength:100},
              {name:'phone_number',label:t('phone_number'),required:true,pattern:'^\\+?[0-9]{8,15}$'},
              {name:'email',label:t('email'),type:'email',required:true,maxlength:100},
              {name:'password',label:t('password'),type:'password',required:true,minlength:8,maxlength:128}
            ],
            onSubmit:async v=>{
              await API.post(API.EP.admin_create,v);
              toast(t('admin_created'));
              load();
            }
          })
        );
        p.append(h('div', {class: 'admin-governance-grid', style: 'display: flex; gap: 16px; flex-wrap: wrap; margin-top: 10px;'}, leftColAdmin, rightColAdmin));
      }
    },
    // Tab 3: Farms Cadastre
    {
      id:'farms',
      label:t('tab_farms'),
      render:p=>crudTab(p,{
        key:'farms',
        cols:[
          {key:'farm_id',label:t('farm_id')},
          {key:'farm_name',label:t('farm_name')},
          {key:'owner_id',label:t('owner_id')},
          {key:'region',label:t('region'),render:r=>formatEnum(r.region)},
          {key:'crop_type',label:t('crop_type'),render:r=>formatEnum(r.crop_type)},
          {key:'area_dunums',label:t('area_dunums')},
          {key:'boundary_geojson',label:t('geometry_hud'),render:r=>badge(r.boundary_geojson?'GEOJSON':'POINT',Boolean(r.boundary_geojson))}
        ],
        fields:[
          {name:'farm_name',label:t('farm_name'),required:true},
          {name:'crop_type',label:t('crop_type'),required:true},
          {name:'owner_id',label:t('owner_id'),required:true},
          {name:'area_dunums',label:t('area_dunums'),type:'number',required:true},
          {name:'region',label:t('region'),type:'text',required:true,maxlength:120,value:'Deir_Alla'}
        ],
        create:true
      })
    },
    // Tab 4: Dispatch Assignments
    {
      id:'assign',
      label:t('tab_assign'),
      render:p=>crudTab(p,{
        key:'assignments',
        cols:[
          {key:'assignment_id',label:t('farm_id')},
          {key:'agronomist_id',label:t('agronomist_id')},
          {key:'farm_id',label:t('farm_id')},
          {key:'priority',label:t('priority'),render:r=>badge(t(pick(r,'priority','priority_level')||'ROUTINE'),pick(r,'priority','priority_level')==='URGENT')},
          {key:'status',label:t('status'),render:r=>t(pick(r,'status','visit_status')||'PENDING')}
        ],
        fields:[
          {name:'agronomist_id',label:t('agronomist_id'),required:true},
          {name:'farm_id',label:t('farm_id'),required:true},
          {name:'scheduled_visit_date',label:t('scheduled_visit_date'),type:'date',required:true},
          {name:'priority',label:t('priority'),type:'select',required:true,options:[{value:'URGENT',label:t('URGENT')},{value:'ROUTINE',label:t('ROUTINE')}]}
        ],
        create:true
      })
    },
    // Tab 5: Community Verification
    {
      id:'community',
      label:t('tab_community'),
      render:p=>{
        const box=h('div');
        const load=()=>getList('community').then(rows=>{
          box.replaceChildren(table([
            {key:'report_id',label:t('user_id')},
            {key:'user_id',label:t('user_id')},
            {key:'crop_planted',label:t('crop_planted')},
            {key:'action_taken',label:t('action_taken')},
            {key:'ndvi_before',label:t('ndvi_before')},
            {key:'ndvi_after_15d',label:t('ndvi_after_15d')},
            {key:'satellite_verified',label:t('status'),render:r=>{
              const v=r.satellite_verified===true||r.satellite_verified==='true'||r.satellite_verified===1;
              if(v)return badge(t('verified'),true);
              return h('button',{
                type:'button',
                class:'primary',
                style:'padding:3px 8px;min-height:unset;font-size:0.75rem;',
                on:{click:async()=>{
                  await API.patch(API.EP.community+'/'+API.enc(r.report_id),{satellite_verified:true});
                  toast(t('verified'));
                  load();
                }}
              },'• '+t('verify'));
            }}
          ],rows));
        }).catch(fail);
        load();
        p.append(box);
      }
    },
    // Tab 6: Regional Climatology Studies
    {
      id:'studies',
      label:t('tab_studies'),
      render:p=>crudTab(p,{
        key:'studies',
        cols:[
          {key:'study_id',label:t('user_id')},
          {key:'region',label:t('region'),render:r=>formatEnum(r.region)},
          {key:'mean_ndvi',label:t('mean_ndvi')},
          {key:'mean_vci',label:t('mean_vci')},
          {key:'drought_severity_index',label:t('drought_severity_index')},
          {key:'predicted_trend',label:t('predicted_trend'),render:r=>formatEnum(r.predicted_trend)}
        ],
        create:false
      })
    },
    // Tab 7: Disease Diagnoses
    {
      id:'diagnoses',
      label:t('tab_diagnoses'),
      render:p=>crudTab(p,{
        key:'diagnoses',
        cols:[
          {key:'diagnosis_id',label:t('user_id')},
          {key:'farm_id',label:t('farm_id')},
          {key:'disease_name_ar',label:t('diagnosis')},
          {key:'confidence_score',label:t('confidence'),render:r=>fmt(r.confidence_score?Math.round(r.confidence_score*100)+'%':'—')},
          {key:'diagnosis_timestamp',label:t('date'),render:r=>fmt(String(r.diagnosis_timestamp||'').slice(0,10))}
        ],
        create:false
      })
    }
  ]));

  return[infra,gov];
});
})();
