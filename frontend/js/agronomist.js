(function(){'use strict';
const {h,t,pick,fmt,formatEnum,section,panel,table,form,toast,fail,imgSrc,badge,kpi}=UI;
const NAV=[['zones','agro_zones'],['reports','agro_reports'],['outbreak','scanner'],['sci_reports','reports'],['rag','rag'],['community','community']].map(([id,k])=>({id,key:'nav_'+k}));
const STATUSES=['PENDING','IN_PROGRESS','COMPLETED'];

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

UI.boot('agronomist',NAV,'agro_title',s=>{
  ensureMapReady();

  const reportModal=h('div',{class:'report-container'});
  const notesArea=h('div');
  let supervisedFarms=[];
  let selectedFarm=null;

  // Instant Automatic Satellite Trigger for Selected/Drawn Farm
  const triggerSatelliteAnalysis = async (data) => {
    try {
      const coords = data.boundary_coords || data.coordinates || null;
      if (coords && coords.length >= 3 && window.appMap && typeof window.appMap.verifyPolygonNoOverlap === 'function') {
        const excludeId = (selectedFarm && selectedFarm.farm_id && window.appMap.activeFarmId === selectedFarm.farm_id)
          ? selectedFarm.farm_id
          : null;
        if (!excludeId) {
          const ov = await window.appMap.verifyPolygonNoOverlap(coords, null);
          if (ov.conflict) {
            window.appMap.handleOverlapRejection(ov);
            return;
          }
        }
      }
      const lat = data.centroid ? data.centroid[0] : (selectedFarm ? selectedFarm.center_lat : 32.19);
      const lon = data.centroid ? data.centroid[1] : (selectedFarm ? selectedFarm.center_lon : 35.60);
      toast(' ' + t('analyzing_satellite', 'جارٍ تشغيل الاستشعار الفضائي للمزرعة وتحليل الجفاف...'));
      const scanKey = `analyze:${selectedFarm ? selectedFarm.farm_id : 'point'}:${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}:agronomist`;
      const res = await API.runSatelliteScan(scanKey, () => API.post(API.EP.satellite_analyze + '?role=agronomist', {
        lat: Number(lat),
        lon: Number(lon),
        farm_id: selectedFarm ? selectedFarm.farm_id : null,
        region: selectedFarm ? selectedFarm.region : s.assigned_region,
        boundary_geojson: data.geojson || null,
        boundary_coords: coords
      }, { timeout: 90000 }), { userInitiated: true });
      if (window.appMap && typeof window.appMap.fetchAndRenderPixelGrid === 'function') {
        window.appMap.fetchAndRenderPixelGrid(selectedFarm ? selectedFarm.farm_id : null, data.geojson || null, { lat: Number(lat), lon: Number(lon) });
      }
      if (UI.syncMapSentinelLocation) {
        UI.syncMapSentinelLocation(Number(lat), Number(lon));
      }
      if (UI.renderDroughtVerdict) {
        UI.renderDroughtVerdict(res);
      }
      toast(t('analysis_complete', 'تم تحديث مؤشرات الجفاف الفضائية بنجاح!'));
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
        autoOpenAddOnEmpty: false,
        onFarmChange: (farm) => {
          selectedFarm = farm || null;
          if (farm && (farm.center_lat != null || farm.lat != null)) {
            triggerSatelliteAnalysis({ centroid: [farm.center_lat || farm.lat, farm.center_lon || farm.lon] });
          }
        }
      });
    }
    window.addEventListener('je:farm-changed', (ev) => {
      if (ev && ev.detail && ev.detail.farm) selectedFarm = ev.detail.farm;
    });
  }catch(err){console.error('Agronomist farm bar init error:', err);}

  // Load All Jordanian Farms onto Map so Agronomists can freely inspect or draw any polygon in Jordan
  API.get(API.EP.farms).then(r=>{
    supervisedFarms=API.list(r);
    if(window.appMap && supervisedFarms.length){
      window.appMap.renderFarms(supervisedFarms);
      window.appMap.options.onFarmSelect=(farm)=>{
        selectedFarm=farm;
        UI.setBreadcrumb(t('farm_id')+': '+farm.farm_name);
        toast(' '+farm.farm_name+' ('+farm.crop_type+')');
        if (farm.boundary_geojson || (farm.boundary_coords && farm.boundary_coords.length >= 3)) {
          window.appMap.loadPolygon(farm.boundary_geojson || farm.boundary_coords, farm.is_locked, farm.farm_id);
        } else if (farm.center_lat != null && farm.center_lon != null) {
          window.appMap.flyTo([farm.center_lat, farm.center_lon], 16);
        }
        if (UI.syncMapSentinelLocation && (farm.center_lat != null || farm.lat != null)) {
          UI.syncMapSentinelLocation(farm.center_lat != null ? farm.center_lat : farm.lat, farm.center_lon != null ? farm.center_lon : farm.lon);
        }
        triggerSatelliteAnalysis({ centroid: [farm.center_lat || farm.lat, farm.center_lon || farm.lon], geojson: farm.boundary_geojson, boundary_coords: farm.boundary_coords });
      };
    }
  }).catch(err=>{
    console.warn('Supervised farms notice:', err);
  });

  // --- Panel 1: Field Reports & Advisories ---
  const reports=panel('reports','nav_agro_reports',async sec=>{
    const rows=API.list(await API.get(API.EP.assignments,{agronomist_id:s.user_id})).filter(a=>String(a.agronomist_id)===String(s.user_id));
    rows.sort((a,b)=>(a.priority==='URGENT'||a.priority_level==='URGENT'?0:1)-(b.priority==='URGENT'||b.priority_level==='URGENT'?0:1)||String(a.scheduled_visit_date||'').localeCompare(String(b.scheduled_visit_date||'')));

    const id=a=>pick(a,'assignment_id','id');
    const prio=a=>pick(a,'priority_level','priority')||'ROUTINE';
    const stVal=a=>pick(a,'visit_status','status')||'PENDING';

    const statusDropdown=a=>{
      const curSt=stVal(a);
      const sel=h('select',{'aria-label':t('status'),style:'min-height:30px;padding:2px 8px;font-size:0.8rem;'},
        STATUSES.map(x=>h('option',{value:x,selected:curSt===x},t(x))));
      sel.addEventListener('change',async()=>{
        try{
          await API.patch(API.EP.assignments+'/'+API.enc(id(a)),{visit_status:sel.value,status:sel.value});
          toast(t('saved'));
          sec.reload();
        }catch(e){
          fail(e);
        }
      });
      return sel;
    };

    function openFieldReport(a){
      notesArea.replaceChildren();
      const assId=id(a);
      const fId=a.farm_id;

      // Locate farm on map
      if(window.appMap && supervisedFarms.length){
        const target=supervisedFarms.find(f=>String(f.farm_id)===String(fId));
        if(target && target.center_lat && target.center_lon){
          window.appMap.flyTo([target.center_lat, target.center_lon], 16);
          UI.setBreadcrumb(t('farm_id')+': '+target.farm_name);
        }
      }

      reportModal.replaceChildren(
        h('div',{class:'card-craft',style:'margin-top:1rem;border-color:var(--brand-emerald);'},
          h('div',{class:'card-craft-header'},
            h('h4',{},' '+t('field_report_title')+' — '+t('farm_id')+': '+fmt(fId))
          ),
          form({
            submit:t('generate_report'),
            reset:false,
            fields:[
              {name:'field_notes',label:t('field_notes'),type:'textarea',value:a.field_notes||'',maxlength:2000,rows:4,required:true}
            ],
            onSubmit:async v=>{
              try{
                const r=await API.post(API.EP.field_report,{
                  assignment_id:assId,
                  agronomist_id:s.user_id,
                  farm_id:fId,
                  field_notes:v.field_notes,
                  mark_completed:true
                });
                toast(t('report_exported'));
                renderPrintableReport(r.report||r);
                sec.reload();
              }catch(err){
                fail(err);
              }
            }
          })
        )
      );
    }

    function renderPrintableReport(rep){
      const farm=rep.farm||{};
      const agro=rep.agronomist||{};
      const telem=rep.satellite_telemetry||{};
      const diagnoses=Array.isArray(rep.recent_diagnoses)?rep.recent_diagnoses:[];

      const printBtn=h('button',{type:'button',class:'primary',on:{click:()=>window.print()}},' '+t('print_report'));
      const closeBtn=h('button',{type:'button',class:'ghost',on:{click:()=>reportModal.replaceChildren()}},'• '+t('save'));

      const sheet=h('article',{class:'card-craft',style:'margin-top:12px;background:var(--bg-surface);border:2px solid var(--brand-emerald);'},
        h('div',{class:'card-craft-header'},
          h('div',{},
            h('h3',{style:'margin:0;font-size:1rem;color:var(--brand-emerald);'},' '+t('app_name')+' — '+t('field_report_title')),
            h('p',{class:'muted',style:'font-size:0.75rem;margin:2px 0 0 0;'},t('footer_uni')+' · '+fmt(rep.generated_at))
          ),
          h('div',{class:'row no-print',style:'display:flex;gap:6px;'},printBtn,closeBtn)
        ),
        h('div',{style:'display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;'},
          h('div',{class:'card-craft',style:'background:var(--bg-surface-subtle);'},
            h('h4',{style:'margin:0 0 4px 0;font-size:0.82rem;'},t('farm_id')+': '+fmt(farm.farm_name||farm.farm_id)),
            h('p',{style:'margin:2px 0;font-size:0.78rem;'},t('region')+': '+formatEnum(farm.region)),
            h('p',{style:'margin:2px 0;font-size:0.78rem;'},t('crop_type')+': '+formatEnum(farm.crop_type)),
            h('p',{style:'margin:2px 0;font-size:0.78rem;'},t('area_dunums')+': '+fmt(farm.area_dunums))
          ),
          h('div',{class:'card-craft',style:'background:var(--bg-surface-subtle);'},
            h('h4',{style:'margin:0 0 4px 0;font-size:0.82rem;'},t('agronomist_id')+': '+fmt(agro.full_name||s.full_name)),
            h('p',{style:'margin:2px 0;font-size:0.78rem;'},t('status')+': '+t('COMPLETED')),
            h('p',{style:'margin:2px 0;font-size:0.78rem;'},t('scheduled_visit_date')+': '+fmt(rep.generated_at?rep.generated_at.slice(0,10):'—'))
          )
        ),
        telem&&Object.keys(telem).length?h('div',{class:'card-craft',style:'margin-bottom:12px;'},
          h('div',{class:'card-craft-header'},
            h('h4',{style:'margin:0;font-size:0.82rem;'},' '+t('nav_telemetry')),
            h('span',{class:'mono-badge emerald',dir:'ltr',style:'font-size:0.72rem;'},'drought_forecaster_v2.joblib · 24 Zones')
          ),
          h('div',{class:'kpi-row'},
            kpi(I18N.lang==='ar'?'حيوية الغطاء النباتي':'Canopy Vigor',telem.canopy_health_tier||((telem.vci||telem.VCI)!=null?(telem.vci||telem.VCI)+'%':'—')),
            kpi(t('soil_moisture'),telem.soil_moisture||telem.Soil_Moisture),
            kpi(t('drought_risk'),formatEnum(telem.drought_risk_level||telem.drought_class)),
            kpi(t('irrigation_need'),telem.compensation_water_m3_per_dunum||telem.irrigation_m3_per_dunum)
          )
        ):null,
        diagnoses.length?h('div',{class:'card-craft',style:'margin-bottom:12px;'},
          h('h4',{style:'margin:0 0 6px 0;font-size:0.82rem;'},' '+t('nav_outbreak')),
          table([
            {key:'disease_name_ar',label:t('diagnosis')},
            {key:'confidence_score',label:t('confidence'),render:d=>fmt(d.confidence_score?Math.round(d.confidence_score*100)+'%':'—')},
            {key:'diagnosis_timestamp',label:t('date'),render:d=>fmt(String(d.diagnosis_timestamp||'').slice(0,10))}
          ],diagnoses)
        ):null,
        h('div',{class:'card-craft'},
          h('h4',{style:'margin:0 0 4px 0;font-size:0.82rem;'},' '+t('field_notes')),
          h('p',{style:'white-space:pre-wrap;margin:0;font-size:0.85rem;line-height:1.6;'},fmt(rep.field_notes||rep.notes))
        )
      );

      reportModal.replaceChildren(sheet);
    }

    return[
      h('div',{class:'editorial-card',style:'margin-bottom:14px;padding:16px;border-radius:16px;'},
        h('div',{class:'badge-un-cyan',style:'margin-bottom:6px;'},t('agro_card_badge')),
        h('div',{style:'font-size:0.95rem;font-weight:700;color:var(--brand-telemetry);'},t('agro_card_title')),
        h('div',{style:'font-size:0.84rem;color:var(--text-secondary);line-height:1.5;margin-top:4px;'},t('agro_card_desc'))
      ),
      table([
        {key:'priority',label:t('priority'),render:a=>badge(t(prio(a)),prio(a)==='URGENT')},
        {key:'farm_id',label:t('farm_id'),render:a=>{
          const f=supervisedFarms.find(x=>String(x.farm_id)===String(a.farm_id));
          return f?fmt(f.farm_name):fmt(a.farm_id);
        }},
        {key:'scheduled_visit_date',label:t('scheduled_visit_date'),render:a=>fmt(String(a.scheduled_visit_date||'').slice(0,10))},
        {key:'status',label:t('status'),render:statusDropdown},
        {key:'actions',label:t('actions'),render:a=>h('button',{
          type:'button',
          class:'primary',
          style:'padding:3px 8px;min-height:unset;font-size:0.75rem;',
          on:{click:()=>openFieldReport(a)}
        },' '+t('generate_report'))}
      ],rows),
      reportModal,
      notesArea
    ];
  });

  const sciReports=UI.reportsPanel('sci_reports','nav_reports',()=>UI.getActiveFarm()||selectedFarm||window._jeActiveFarm);

  // --- Panel 2: Outbreak / Disease Monitor (Live Camera + History) ---
  const outbreak=panel('outbreak','nav_outbreak',async sec=>{
    const activeAgroFarm=UI.getActiveFarm()?UI.getActiveFarm():selectedFarm;
    const scannerMount=h('div',{id:'agro-camera-scanner-mount',style:'margin-bottom:14px;'});
    setTimeout(()=>{
      if(window.CameraScanner){
        new window.CameraScanner(scannerMount,{
          farmId:activeAgroFarm?activeAgroFarm.farm_id:null,
          userId:s.user_id,
          getActiveFarm:()=>UI.getActiveFarm()||selectedFarm||window._jeActiveFarm,
          onDiagnoseComplete:(res)=>{
            if(res&&!res.rejected&&res.status==='success'){
              toast(t('diagnosis_saved','تم حفظ التشخيص في قاعدة بيانات المنظومة بنجاح'));
              if(sciReports&&typeof sciReports.reload==='function')sciReports.reload();
              sec.reload();
            }
          }
        });
      }
    },150);

    const rows=API.list(await API.get(API.EP.diagnoses,{farm_id:activeAgroFarm?activeAgroFarm.farm_id:undefined,limit:20}));
    const tbl=rows.length?table([
      {key:'farm_id',label:t('farm_id')},
      {key:'predicted_disease',label:t('diagnosis'),render:r=>fmt(pick(r,'disease_name_ar','predicted_disease'))},
      {key:'confidence',label:t('confidence'),render:r=>{
        const c=pick(r,'confidence','confidence_score');
        return fmt(c!=null?Math.round((Number(c)<=1?Number(c)*100:Number(c)))+'%':'—');
      }},
      {key:'diagnosed_at',label:t('date'),render:r=>fmt(String(pick(r,'diagnosed_at','diagnosis_timestamp')||'').slice(0,16).replace('T',' '))},
      {key:'diagnostic_category',label:t('status'),render:r=>badge(formatEnum(pick(r,'diagnostic_category','category')||'—'),true)}
    ],rows):UI.empty(t('no_records'));

    return [
      scannerMount,
      h('h4',{style:'margin:14px 0 8px 0;'},t('historical_diagnoses', 'سجل التشخيصات السابقة')),
      tbl
    ];
  });

  // --- Panel 3: Stress Telemetry ---
  const telemetry=panel('telemetry','nav_telemetry',async()=>{
    const rows=API.list(await API.get(API.EP.pixels,{region:s.assigned_region||'Deir_Alla'}));
    if(!rows.length)return UI.empty(t('no_telemetry'));
    return table([
      {key:'observed_at',label:t('date'),render:r=>fmt(String(pick(r,'timestamp','observed_at','date')||'').slice(0,10))},
      {key:'region',label:t('region'),render:r=>formatEnum(r.region)},
      {key:'soil_moisture',label:t('soil_moisture')},
      {key:'drought_risk_level',label:t('drought_risk'),render:r=>badge(formatEnum(pick(r,'drought_risk_level','drought_risk')),true)},
      {key:'compensation_water_m3_per_dunum',label:t('irrigation_need')}
    ],rows);
  });

  const zones=UI.zoneSchedulerPanel('zones','nav_agro_zones','agronomist',s);
  const comm=UI.communityFeedPanel('community','agronomist',s,()=>s.assigned_region||'Deir_Alla',()=>'عام');
  const auditPanel=UI.buildMasterAuditPanel?UI.buildMasterAuditPanel({region:s.assigned_region}):null;
  return[auditPanel,zones,reports,outbreak,sciReports,UI.ragPanel('rag','agronomist',s),comm].filter(Boolean);
});
})();
