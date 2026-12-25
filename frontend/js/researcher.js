(function(){'use strict';
const {h,t,pick,fmt,formatEnum,section,panel,table,form,toast,fail,download,badge}=UI;
const NAV=['zones','compare','forecast','reports','export','rag','community'].map(k=>({id:k,key:'nav_'+k}));
const BASINS=(UI.ZONES_24||[['Balqa_Deir_Alla','Balqa_Deir_Alla'],['Aqaba_Wadi_Araba','Aqaba_Wadi_Araba'],['Irbid_Wadi_Rayan','Irbid_Wadi_Rayan']]);
const METRICS=['mean_ndvi','mean_ndwi','mean_vci','evapotranspiration_et0','drought_severity_index','compensation_water_m3_per_dunum'];
const VARS=['VCI','Soil_Moisture','LST','ET0'];

// Non-blocking immediate map initialization helper
function ensureMapReady(){
  try{
    const mapEl=document.getElementById('satellite-map');
    if(!mapEl)return;
    if(window.JordanEyeMap && (!window.appMap || window.appMap.containerEl!==mapEl)){
      window.appMap=new window.JordanEyeMap('satellite-map',{allowDrawing:true,center:[31.95,35.91],zoom:9});
    }
    if(window.appMap && window.appMap.map){
      window.appMap.map.invalidateSize({animate:false});
    }
  }catch(e){
    console.warn('Map initialization notice:', e);
  }
}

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
      const coords = data.boundary_coords || data.coordinates || null;
      if (coords && coords.length >= 3 && window.appMap && typeof window.appMap.verifyPolygonNoOverlap === 'function' && !window.appMap.activeFarmId) {
        const ov = await window.appMap.verifyPolygonNoOverlap(coords, null);
        if (ov.conflict) {
          window.appMap.handleOverlapRejection(ov);
          return;
        }
      }
      const lat = data.centroid ? data.centroid[0] : data.lat;
      const lon = data.centroid ? data.centroid[1] : data.lon;
      if (lat == null || lon == null) {
        throw new Error('Coordinates (lat, lon) are required for live satellite analysis.');
      }
      toast(' ' + t('analyzing_satellite', 'جارٍ تشغيل الاستشعار الفضائي لمنطقة الدراسة وتحليل الجفاف...'));
      const scanKey = `analyze:zone:${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}:researcher`;
      const res = await API.runSatelliteScan(scanKey, () => API.post(API.EP.satellite_analyze + '?role=researcher', {
        lat: Number(lat),
        lon: Number(lon),
        boundary_geojson: data.geojson || null,
        boundary_coords: coords
      }, { timeout: 90000 }), { userInitiated: true });
      if (window.appMap && typeof window.appMap.fetchAndRenderPixelGrid === 'function') {
        window.appMap.fetchAndRenderPixelGrid(null, data.geojson || null, { lat: Number(lat), lon: Number(lon) });
      }
      if (UI.syncMapSentinelLocation) {
        UI.syncMapSentinelLocation(Number(lat), Number(lon));
      }
      if (UI.renderDroughtVerdict) {
        UI.renderDroughtVerdict(res);
      }
      const msg = t('analysis_complete', 'تم تحديث مؤشرات الجفاف الفضائية لمنطقة الدراسة بنجاح!');
      toast(msg);
    } catch (e) {
      fail(e);
    }
  };

  if (window.appMap) {
    window.appMap.options.onConfirmLocationAndAnalyze = triggerSatelliteAnalysis;
    API.get(API.EP.farms_public_names, { include_zones: 'true' }).then(neighbors => {
      if (window.appMap && window.appMap.renderNeighborFarms) {
        window.appMap.renderNeighborFarms(API.list(neighbors));
      }
    }).catch(() => {});
  }

  try{
    if (UI.mountUniversalFarmBar) {
      UI.mountUniversalFarmBar({
        autoOpenAddOnEmpty: false,
        onFarmChange: (farm) => {
          if (farm && (farm.center_lat != null || farm.lat != null)) {
            triggerSatelliteAnalysis({ centroid: [farm.center_lat || farm.lat, farm.center_lon || farm.lon] });
          }
        }
      });
    }
  }catch(err){console.error('Researcher farm bar init error:', err);}

  // --- Panel 2: Forecast Lab (v2 Dual-Horizon Stacking Forecaster) ---
  const isAr=I18N.lang==='ar';
  const mlProvBanner=h('div',{style:'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:10px 12px;margin-bottom:10px;border-radius:10px;background:var(--brand-tint);border:1px solid rgba(16,163,127,0.32);'},
    h('span',{class:'mono-badge emerald',style:'font-size:0.78rem;font-weight:700;'},
      isAr?'نموذج ML نشط: StackingLevelDeltaForecaster (LGB + XGB + CB)':'Active ML Model: StackingLevelDeltaForecaster (LGB + XGB + CB)'
    ),
    h('span',{style:'font-size:0.78rem;color:var(--text-secondary);font-family:var(--font-mono);',dir:'ltr'},'drought_forecaster_v2.joblib · 12 Governorates / 24 Zones')
  );
  const fc=section('forecast','nav_forecast',mlProvBanner,form({
    submit:' '+t('run_forecast'),
    reset:false,
    fields:[
      {name:'region',label:t('region'),type:'select',required:true,options:BASINS.map(([k,v])=>({value:v,label:t(k)}))},
      {
        name:'horizon',
        label:isAr?'أفق التنبؤ الزمني':'Forecast Horizon',
        type:'select',
        required:true,
        value:'1m',
        options:[
          {value:'1m',label:isAr?'1 شهر (+1m VCI)':'1 Month (+1m VCI)'},
          {value:'2m',label:isAr?'2 شهران (+2m VCI)':'2 Months (+2m VCI)'},
          {value:'3m',label:isAr?'3 أشهر':'3 Months'},
          {value:'6m',label:isAr?'6 أشهر':'6 Months'},
          {value:'12m',label:isAr?'12 شهراً':'12 Months'}
        ]
      }
    ],
    onSubmit:async v=>{
      out.replaceChildren(h('p',{class:'muted',role:'status'},t('loading')));
      try{
        if(window.appMap)window.appMap.panToBasin(v.region);
        const hKey=String(v.horizon||'1m');
        const daysMap={'1m':30,'2m':60,'3m':90,'6m':180,'12m':360};
        const horizonDays=daysMap[hKey]||30;
        const stepsCount=Math.max(1,Math.min(72,Math.round(horizonDays/5)));
        UI.setBreadcrumb(t('nav_forecast')+' · '+v.region+' · '+horizonDays+(isAr?' يوم':'d'));
        const r=await API.post(API.EP.forecast,{region:v.region,horizon:hKey,steps_ahead:stepsCount,horizon_days:horizonDays},{timeout:90000});
        const fcMeta=r.forecast||{};
        const pr=pick(r,'probabilities','class_probabilities')||{};
        const fcast=API.list(pick(r,'forecasts','steps','forecast')||[]);
        if(r.ml_audit && UI.recordAuditRun)UI.recordAuditRun('satellite_forecast',r.ml_audit);
        const v2Cards=UI.renderV2ForecastCards?UI.renderV2ForecastCards(r,{isFarmerView:false}):null;
        const nodes=[
          h('div',{class:'card-craft',style:'margin-bottom:12px;border-color:rgba(16,163,127,0.35);'},
            h('div',{style:'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;'},
              h('span',{class:'mono-badge emerald'},isAr?'نموذج ML نشط: StackingLevelDeltaForecaster':'Active ML Model: StackingLevelDeltaForecaster'),
              h('span',{class:'mono-badge',dir:'ltr'},`ml_verified=${Boolean(r.ml_verified)} · horizon_days=${r.horizon_days||fcMeta.horizon_days||horizonDays}`)
            ),
            h('div',{style:'display:flex;gap:16px;flex-wrap:wrap;font-size:0.86rem;color:var(--text-secondary);'},
              h('span',{},h('strong',{},isAr?'التصنيف المتوقع: ':'Predicted Class: '),formatEnum(fcMeta.predicted_drought_class||'—')),
              h('span',{},h('strong',{},isAr?'مؤشر شدة الجفاف: ':'Severity Index: '),fcMeta.drought_severity_idx!=null?Number(fcMeta.drought_severity_idx).toFixed(1)+'%':'—'),
              h('span',{},h('strong',{},isAr?'الملف: ':'Artifact: '),r.artifact_name||fcMeta.artifact_name||'drought_forecaster_v2.joblib')
            )
          ),
          v2Cards,
          h('div',{class:'card-craft',style:'margin-bottom:12px;margin-top:12px;'},
            h('div',{class:'card-craft-header'},h('h4',{},' '+t('probabilities'))),
            UI.barList(Object.entries(pr).map(([k,x])=>({label:formatEnum(k),value:Number(x)<=1?Number(x)*100:Number(x)})),t('probabilities'))
          )
        ].filter(Boolean);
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
  const sciReports=UI.reportsPanel('reports','nav_reports',()=>window._jeActiveFarm);
  return[zones,cmp,fc,sciReports,exp,UI.ragPanel('rag','researcher',s),comm].filter(Boolean);
});
})();
