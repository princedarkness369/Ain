(function(){'use strict';
const {h,t,pick,fmt,formatEnum,section,panel,table,form,toast,fail,download,badge}=UI;
const NAV=['zones','compare','forecast','reports','export','rag','community'].map(k=>({id:k,key:'nav_'+k}));
const BASINS=[['deir_alla','Deir_Alla'],['wadi_araba','Wadi_Araba'],['wadi_rayan','Wadi_Rayan']];
const METRICS=['mean_ndvi','mean_ndwi','mean_vci','evapotranspiration_et0','drought_severity_index','compensation_water_m3_per_dunum'];
const VARS=['VCI','Soil_Moisture','LST','ET0'];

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

const cmp=panel('compare','nav_compare',async()=>{
  ensureMapReady();
  const all=API.list(await API.get(API.EP.studies));
  const rows=BASINS.map(([k,code])=>{
    const m=all.filter(r=>{
      const reg=String(r.region||r.region_name||'').toLowerCase();
      return reg.includes(code.toLowerCase())||reg.includes(code.replace('_',' ').toLowerCase())||reg.includes(t(k).toLowerCase());
    });
    return m.length?Object.assign({region:t(k),region_code:code},m[m.length-1]):null;
  }).filter(Boolean);

  if(!rows.length)return UI.empty(t('no_records'));
  const sel=h('select',{id:'metric',style:'max-width:250px;'},METRICS.map(m=>h('option',{value:m},t(m))));
  const chart=h('div',{style:'margin-top:12px;'});
  const draw=()=>chart.replaceChildren(UI.barList(rows.map(r=>({label:fmt(r.region),value:Number(r[sel.value])||0})),t(sel.value)));
  sel.addEventListener('change',draw);
  draw();

  return[
    h('div',{class:'editorial-card',style:'margin-bottom:14px;padding:16px;border-radius:16px;'},
      h('div',{class:'badge-un-cyan',style:'margin-bottom:6px;'},t('res_card_badge')),
      h('div',{style:'font-size:0.95rem;font-weight:700;color:var(--brand-telemetry);'},t('res_card_title')),
      h('div',{style:'font-size:0.84rem;color:var(--text-secondary);line-height:1.5;margin-top:4px;'},t('res_card_desc'))
    ),
    table([{key:'region',label:t('region'),render:r=>formatEnum(r.region)},...METRICS.map(key=>({key,label:t(key)})),{key:'predicted_trend',label:t('predicted_trend'),render:r=>formatEnum(r.predicted_trend)}],rows),
    h('div',{class:'field',style:'margin-top:14px;'},h('label',{for:'metric',style:'font-size:0.8rem;font-weight:500;'},t('metric')),sel),
    chart
  ];
});

UI.boot('researcher',NAV,'res_title',s=>{
  ensureMapReady();
  const out=h('div',{'aria-live':'polite',style:'margin-top:12px;'});

  // Instant Automatic Satellite Trigger for Custom Study Zone
  const triggerSatelliteAnalysis = async (data) => {
    try {
      const lat = data.centroid ? data.centroid[0] : data.lat;
      const lon = data.centroid ? data.centroid[1] : data.lon;
      if (lat == null || lon == null) {
        throw new Error('Coordinates (lat, lon) are required for live satellite analysis.');
      }
      toast(' ' + t('analyzing_satellite', 'جارٍ تشغيل الاستشعار الفضائي لمنطقة الدراسة وتحليل الجفاف...'));
      const res = await API.post(API.EP.satellite_analyze, {
        lat: Number(lat),
        lon: Number(lon)
      });
      if (UI.renderDroughtVerdict) {
        UI.renderDroughtVerdict(res);
      }
      const msg = res && res.is_outside_jordan && res.domain_banner_ar
        ? (I18N.lang === 'ar' ? res.domain_banner_ar : res.domain_banner_en)
        : t('analysis_complete', 'تم تحديث مؤشرات الجفاف الفضائية لمنطقة الدراسة بنجاح!');
      toast(msg);
    } catch (e) {
      fail(e);
    }
  };

  if (window.appMap) {
    window.appMap.options.onConfirmLocationAndAnalyze = triggerSatelliteAnalysis;
  }

  try{
    if (UI.mountUniversalFarmBar) {
      UI.mountUniversalFarmBar({
        onFarmChange: (farm) => {
          if (farm && (farm.center_lat != null || farm.lat != null)) {
            triggerSatelliteAnalysis({ centroid: [farm.center_lat || farm.lat, farm.center_lon || farm.lon] });
          }
        }
      });
    }
  }catch(err){console.error('Researcher farm bar init error:', err);}

  // --- Panel 2: Forecast Lab (Model 1, Model 2, Model 3) ---
  const fc=section('forecast','nav_forecast',form({
    submit:' '+t('run_forecast'),
    reset:false,
    fields:[
      {name:'region',label:t('region'),type:'select',required:true,options:BASINS.map(([k,v])=>({value:v,label:t(k)}))},
      {name:'steps_ahead',label:t('steps_ahead'),type:'number',min:1,max:12,step:1,value:3,required:true}
    ],
    onSubmit:async v=>{
      out.replaceChildren(h('p',{class:'muted',role:'status'},t('loading')));
      try{
        if(window.appMap)window.appMap.panToBasin(v.region);
        UI.setBreadcrumb(t('nav_forecast')+' · '+v.region);
        const r=await API.post(API.EP.forecast,{region:v.region,steps_ahead:Math.trunc(v.steps_ahead)});
        const pr=pick(r,'probabilities','class_probabilities')||{};
        const fcast=API.list(pick(r,'forecast','forecasts','steps')||[]);
        if(r.ml_audit && UI.recordAuditRun)UI.recordAuditRun('satellite_forecast',r.ml_audit);
        const nodes=[
          h('div',{class:'card-craft',style:'margin-bottom:12px;'},
            h('div',{class:'card-craft-header'},h('h4',{},' '+t('probabilities'))),
            UI.barList(Object.entries(pr).map(([k,x])=>({label:formatEnum(k),value:Number(x)<=1?Number(x)*100:Number(x)})),t('probabilities'))
          )
        ];
        VARS.forEach(k=>{
          const pts=fcast.map((f,i)=>({x:i+1,y:Number(pick(f,k,k.toLowerCase()))})).filter(p=>Number.isFinite(p.y));
          if(pts.length){
            nodes.push(
              h('div',{class:'card-craft',style:'margin-bottom:12px;'},
                h('div',{class:'card-craft-header'},h('h4',{},' '+k)),
                UI.lineChart(pts,k)
              )
            );
          }
        });
        if(fcast.length){
          nodes.push(
            h('div',{class:'card-craft'},
              h('div',{class:'card-craft-header'},h('h4',{},' '+t('nav_forecast'))),
              table([
                {key:'step',label:t('step'),render:(f)=>fmt(pick(f,'step','steps_ahead'))},
                ...VARS.map(k=>({key:k,label:k,render:f=>fmt(pick(f,k,k.toLowerCase()))}))
              ],fcast)
            )
          );
        }
        if(r.ml_audit && UI.renderAuditInspector){
          nodes.push(UI.renderAuditInspector(r.ml_audit,{open:false}));
        }
        out.replaceChildren(...nodes);
      }catch(e){
        out.replaceChildren();
        throw e;
      }
    }
  }),out);

  // --- Panel 3: Data & Geospatial Boundary Export ---
  const exportStudyGeoJSONBtn=h('button',{
    type:'button',
    class:'ghost',
    style:'margin-top:10px;border-color:var(--brand-emerald);',
    on:{click:()=>{
      if(!window.appMap || !window.appMap.activeCorners.length){
        return toast(t('draw_corners'));
      }
      const coords=window.appMap.activeCorners.map(c=>[c[1],c[0]]);
      coords.push([...coords[0]]);
      const geojson={
        type:'FeatureCollection',
        features:[{
          type:'Feature',
          properties:{
            survey_date:new Date().toISOString(),
            dunum_area:Number(document.getElementById('hud-area')?document.getElementById('hud-area').textContent:0),
            source:"Jordan's Eye Climatology Platform"
          },
          geometry:{type:'Polygon',coordinates:[coords]}
        }]
      };
      download('jordans_eye_study_polygon.geojson','application/geo+json',JSON.stringify(geojson,null,2));
      toast(t('saved'));
    }}
  },' '+t('export_json')+' ('+t('study_boundary_geojson')+')');

  const exp=section('export','nav_export',form({
    submit:' '+t('download'),
    reset:false,
    fields:[
      {name:'dataset',label:t('dataset'),type:'select',required:true,options:[{value:'studies',label:'REGIONAL_DROUGHT_STUDY'},{value:'pixels',label:'PIXEL_LIVE'}]},
      {name:'region',label:t('region'),type:'select',options:BASINS.map(([k,v])=>({value:v,label:t(k)}))},
      {name:'format',label:t('format'),type:'select',required:true,options:[{value:'csv',label:'CSV'},{value:'json',label:'JSON'}]}
    ],
    onSubmit:async v=>{
      if(!['studies','pixels'].includes(v.dataset)||!['csv','json'].includes(v.format))return;
      const rows=API.list(await API.get(API.EP[v.dataset],{region:v.region}));
      UI.exportRows(v.dataset+(v.region?'_'+v.region:''),rows,v.format);
    }
  }),exportStudyGeoJSONBtn);

  const zones=UI.zoneSchedulerPanel('zones','nav_zones','researcher',s);
  const comm=UI.communityFeedPanel('community','researcher',s,()=>s.assigned_region||'Deir_Alla',()=>'دراسة');
  const auditPanel=UI.buildMasterAuditPanel?UI.buildMasterAuditPanel({region:s.assigned_region}):null;
  const sciReports=UI.reportsPanel('reports','nav_reports',()=>window._jeActiveFarm);
  return[auditPanel,zones,cmp,fc,sciReports,exp,UI.ragPanel('rag','researcher',s),comm].filter(Boolean);
});
})();
