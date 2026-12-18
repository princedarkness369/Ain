(function(){'use strict';
const {h,hs,t,pick,fmt,formatEnum,section,panel,table,kpi,form,hbar,toast,fail,imgSrc,badge}=UI;
const NAV=['my_farms','advisory','scanner','reports','rag','community'].map(k=>({id:k,key:'nav_'+k}));
const BASINS=[['deir_alla','Deir_Alla'],['wadi_araba','Wadi_Araba'],['wadi_rayan','Wadi_Rayan']];

let farms=[],farmId=localStorage.getItem('je_active_farm_id')||null,isAddingNewFarm=false;
const setActiveFarmId=(id)=>{
  farmId=id?String(id):null;
  if(farmId)localStorage.setItem('je_active_farm_id',farmId);
  else localStorage.removeItem('je_active_farm_id');
  const found=farms.find(f=>String(f.farm_id)===String(farmId))||(farms.length?farms[0]:null);
  if(found && UI.setActiveFarm)UI.setActiveFarm(found,{skipMap:true,silent:true});
};
const cur=()=>{
  const central=UI.getActiveFarm?UI.getActiveFarm():null;
  if(central && central.farm_id){
    const matched=farms.find(f=>String(f.farm_id)===String(central.farm_id));
    return matched||central;
  }
  const found=farms.find(f=>String(f.farm_id)===String(farmId))||(farms.length?farms[0]:null);
  if(found && UI.setActiveFarm)UI.setActiveFarm(found,{skipMap:true,silent:true});
  return found;
};
const region=s=>(cur()&&cur().region)||s.assigned_region||'Deir_Alla';
const changed=()=>document.dispatchEvent(new Event('farmchange'));

// Active polygon drawn or edited
let drawnBoundaryGeoJSON=null;
let drawnBoundaryCoords=null;
let drawnCentroid=null;
let drawnAreaDunums=null;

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

UI.boot('farmer',NAV,'farm_title',s=>{
  // Ensure map is ready immediately before any network request
  ensureMapReady();

  // Instant Automatic Satellite Trigger Handler
  const triggerSatelliteAnalysis = async (data) => {
    try {
      const lat = data.centroid ? data.centroid[0] : (data.lat != null ? data.lat : (cur() ? cur().center_lat : null));
      const lon = data.centroid ? data.centroid[1] : (data.lon != null ? data.lon : (cur() ? cur().center_lon : null));
      if (lat == null || lon == null) {
        throw new Error('Coordinates (lat, lon) are required for live satellite analysis.');
      }
      if (data.geojson) drawnBoundaryGeoJSON = data.geojson;
      if (data.boundary_coords || data.coordinates) drawnBoundaryCoords = data.boundary_coords || data.coordinates;
      if (data.centroid) drawnCentroid = data.centroid;
      if (data.areaDunums) drawnAreaDunums = data.areaDunums;

      // Auto-save polygon permanently to PostgreSQL (FARM_HISTORY) and lock
      if (cur() && cur().farm_id && !isAddingNewFarm) {
        await API.put(API.EP.farms + '/' + API.enc(cur().farm_id) + '/boundary', {
          boundary_geojson: data.geojson,
          boundary_coords: data.boundary_coords || data.coordinates,
          center_lat: lat,
          center_lon: lon,
          area_dunums: data.areaDunums || cur().area_dunums,
          is_locked: true
        });
      }

      toast(' ' + t('analyzing_satellite', 'جارٍ تحليل بيانات القمر الصناعي وحساب مؤشرات الجفاف...'));
      const inJordan = (Number(lat) >= 29.1 && Number(lat) <= 33.4 && Number(lon) >= 34.8 && Number(lon) <= 39.3);
      const res = await API.post(API.EP.satellite_analyze, {
        lat: Number(lat),
        lon: Number(lon),
        farm_id: cur() ? cur().farm_id : null,
        region: inJordan ? (cur() ? cur().region : s.assigned_region) : null
      });

      if (UI.renderDroughtVerdict) {
        UI.renderDroughtVerdict(res);
      }
      const msg = res && res.is_outside_jordan && res.domain_banner_ar
        ? (I18N.lang === 'ar' ? res.domain_banner_ar : res.domain_banner_en)
        : t('analysis_complete', 'تم إنجاز التحليل الفضائي وتحديث مؤشرات الجفاف بنجاح!');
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
          if (farm && farm.farm_id) {
            setActiveFarmId(farm.farm_id);
            window._lastAutoAnalyzedFarmKey = null;
            changed();
          }
        }
      });
    }
  }catch(err){console.error('Farmer farm bar init error:', err);}

  // --- Section 1: Farms Management (Strict Single-Farm Rule + Cadastral Engine) ---
  const farmsSec=panel('farms','nav_farms',async sec=>{
    ensureMapReady();

    // Hook Map callback for geometry changes
    if(window.appMap){
      window.appMap.options.onPolygonChange=(data)=>{
        drawnBoundaryGeoJSON=data.geojson;
        drawnCentroid=data.centroid;
        drawnAreaDunums=data.areaDunums;
      };
    }

    try{
      farms=API.list(await API.get(API.EP.farms,{owner_id:s.user_id})).filter(f=>String(f.owner_id)===String(s.user_id));
      if(!farmId && farms.length>0) farmId=farms[0].farm_id;
    }catch(err){
      console.error('Error fetching farm:', err);
      if(window.appMap){
        window.appMap.panToBasin(s.assigned_region||'Deir_Alla');
      }
      return [
        h('div',{class:'card-craft',style:'border-color:var(--brand-emerald);background:var(--brand-tint);padding:16px;'},
          h('h4',{style:'color:var(--brand-emerald);margin:0 0 6px 0;'},' ' + t('error') + (err.status?' ('+err.status+')':'')),
          h('p',{style:'margin:0;font-size:0.82rem;white-space:pre-wrap;'},err.detail||err.message||t('error'))
        )
      ];
    }

    // If no farm is registered yet OR user clicked to add another farm:
    if(farms.length===0 || isAddingNewFarm){
      if(window.appMap){
        window.appMap.clearDrawing();
        window.appMap.panToBasin(s.assigned_region||'Deir_Alla');
        if(!window.appMap.isDrawing){
          window.appMap.toggleDrawing();
        }
      }
      UI.setBreadcrumb(t('add_farm'));

      const cancelAddBtn = farms.length > 0 ? h('button',{
        type:'button',
        class:'ghost',
        style:'margin-bottom:10px;font-size:0.82rem;',
        on:{click:()=>{
          isAddingNewFarm = false;
          if(window.appMap) window.appMap.clearDrawing();
          sec.reload();
        }}
      }, '← ' + t('cancel_return_farms')) : null;

      const regForm=form({
        submit:t('add_farm'),
        fields:[
          {name:'farm_name',label:t('farm_name'),required:true,maxlength:100},
          {name:'crop_type',label:t('crop_type'),required:true,maxlength:60},
          {name:'area_dunums',label:t('area_dunums'),type:'number',min:0.01,max:100000,step:'any',required:true},
          {name:'soil_type',label:t('soil_type'),maxlength:60},
          {name:'irrigation_type',label:t('irrigation_type'),maxlength:60},
          {name:'region',label:t('region'),type:'select',value:s.assigned_region||'Deir_Alla',options:BASINS.map(([k,v])=>({value:v,label:t(k)}))}
        ],
        onSubmit:async v=>{
          const payload=Object.assign({},v,{
            owner_id:s.user_id,
            boundary_geojson:drawnBoundaryGeoJSON,
            center_lat:drawnCentroid?drawnCentroid[0]:null,
            center_lon:drawnCentroid?drawnCentroid[1]:null,
            is_locked:true
          });
          if(drawnAreaDunums && (!v.area_dunums || v.area_dunums<=0)){
            payload.area_dunums=drawnAreaDunums;
          }
          const created = await API.post(API.EP.farms,payload);
          toast(t('saved'));
          isAddingNewFarm = false;
          if(created && created.farm_id) farmId = created.farm_id;
          await sec.reload();
          changed();
        }
      });

      // Hook polygon changes to populate the form inputs
      if(window.appMap){
        window.appMap.options.onPolygonChange=(data)=>{
          drawnBoundaryGeoJSON=data.geojson;
          drawnCentroid=data.centroid;
          drawnAreaDunums=data.areaDunums;
          if(regForm.inputs['area_dunums'] && data.areaDunums>0){
            regForm.inputs['area_dunums'].value=data.areaDunums;
          }
        };
      }

      return[
        cancelAddBtn,
        h('div',{class:'card-craft',style:'background:var(--brand-tint);border-color:var(--brand-emerald);'},
          h('p',{style:'margin:0;font-size:0.85rem;color:var(--text-primary);'},' ' + (farms.length > 0 ? t('draw_new_farm_guide') : (t('no_farms') + ' — ' + t('draw_corners'))))
        ),
        h('h3',{style:'margin-top:10px;'},t('add_farm')),
        regForm
      ].filter(Boolean);
    }

    // Farmer HAS registered farm(s)
    const farm=cur()||farms[0];
    farmId=farm.farm_id;
    UI.setBreadcrumb(t('my_farm_profile')+' · '+farm.farm_name);

    // Load farm boundary onto the satellite map & render 10m drought pixel grid
    if(window.appMap){
      if(farm.boundary_geojson){
        window.appMap.loadPolygon(farm.boundary_geojson, farm.is_locked, farm.farm_id);
      }else if(farm.center_lat && farm.center_lon){
        window.appMap.flyTo([farm.center_lat, farm.center_lon], 16);
      }else{
        window.appMap.panToBasin(farm.region||'Deir_Alla');
      }
    }

    const coordsDisplay=(farm.center_lat && farm.center_lon)
      ? `${Number(farm.center_lat).toFixed(4)}° N, ${Number(farm.center_lon).toFixed(4)}° E`
      : '—';

    // Multiple farms switcher
    const farmSwitcher = farms.length > 1 ? h('div',{class:'card-craft',style:'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;margin-bottom:10px;background:var(--bg-surface-subtle);'},
      h('div',{style:'display:flex;align-items:center;gap:8px;'},
        h('span',{style:'font-weight:600;font-size:0.82rem;color:var(--text-secondary);'},t('active_farm_lbl')),
        h('select',{
          style:'font-size:0.85rem;font-weight:600;padding:4px 8px;min-height:32px;',
          on:{change:async e=>{
            farmId=e.target.value;
            await sec.reload();
            changed();
          }}
        },farms.map(f=>h('option',{value:f.farm_id,selected:String(f.farm_id)===String(farm.farm_id)},f.farm_name+' ('+formatEnum(f.crop_type||'')+')')))
      ),
      h('span',{class:'badge',style:'font-size:0.75rem;'},`${farms.length} ${t('farms_registered_count')}`)
    ) : null;

    const isLocked = Boolean(farm.is_locked);
    const lockBadge = isLocked
      ? h('span',{class:'badge',style:'background:rgba(25,195,125,0.15);color:#19C37D;border:1px solid rgba(25,195,125,0.3);font-weight:600;'},t('boundary_locked_badge','حدود معتمدة ومؤمنة'))
      : h('span',{class:'badge',style:'background:rgba(234,88,12,0.12);color:#EA580C;border:1px solid rgba(234,88,12,0.25);'},t('draft_boundary','حدود أولية قيد التحديد'));

    const profileCard=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
          h('h4',{},t('my_farm_profile')+' — '+fmt(farm.farm_name)),
          lockBadge
        ),
        badge(t(farm.region?farm.region.toLowerCase():'deir_alla')||farm.region,true)
      ),
      h('div',{class:'kpi-row'},
        kpi(t('crop_type'),formatEnum(farm.crop_type)),
        kpi(t('area_dunums'),farm.area_dunums),
        kpi(t('soil_type'),formatEnum(farm.soil_type)),
        kpi(t('irrigation_type'),formatEnum(farm.irrigation_type)),
        kpi(t('centroid_coords'),coordsDisplay,'kpi-centroid')
      )
    );

    // Boundary Cadastre Actions & Orbit Telemetry
    let isEditingBoundaries=false;
    const boundaryActions=h('div',{style:'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center;'});

    // Farm Orbit Status Button
    const statusModalBtn=h('button',{
      type:'button',
      class:'ghost',
      style:'border-color:var(--brand-emerald);color:var(--brand-emerald);font-weight:600;',
      on:{click:()=>{
        UI.openFarmStatusModal({farm_id:farm.farm_id,lat:farm.center_lat,lon:farm.center_lon});
      }}
    },t('farm_status'));

    // Add another farm button
    const addAnotherFarmBtn=h('button',{
      type:'button',
      class:'ghost',
      style:'border-color:var(--border-hairline);',
      on:{click:()=>{
        isAddingNewFarm=true;
        if(window.appMap) window.appMap.startNewFarmRegistration();
        sec.reload();
      }}
    },t('add_new_farm'));

    boundaryActions.append(statusModalBtn, addAnotherFarmBtn);

    if(!isLocked){
      const editBoundaryBtn=h('button',{
        type:'button',
        class:'ghost',
        style:'border-color:var(--border-hairline);',
        on:{click:()=>{
          if(!window.appMap)return;
          isEditingBoundaries=!isEditingBoundaries;
          if(isEditingBoundaries){
            window.appMap.toggleDrawing();
            editBoundaryBtn.textContent='• '+t('save');
            saveBoundaryBtn.style.display='inline-flex';
            toast(t('draw_corners'));
          }else{
            window.appMap.toggleDrawing();
            editBoundaryBtn.textContent=' '+t('edit_corners');
            saveBoundaryBtn.style.display='none';
          }
        }}
      },' '+t('edit_corners'));

      const saveBoundaryBtn=h('button',{
        type:'button',
        class:'primary',
        style:'display:none;',
        on:{click:async()=>{
          if(!drawnBoundaryGeoJSON && !window.appMap.activeCorners.length){
            return toast(t('draw_corners'));
          }
          try{
            const updateData={
              boundary_geojson:drawnBoundaryGeoJSON,
              center_lat:drawnCentroid?drawnCentroid[0]:farm.center_lat,
              center_lon:drawnCentroid?drawnCentroid[1]:farm.center_lon,
              is_locked:true
            };
            if(drawnAreaDunums && drawnAreaDunums>0){
              updateData.area_dunums=drawnAreaDunums;
            }
            await API.patch(API.EP.farms+'/'+API.enc(farm.farm_id),updateData);
            toast(t('corners_saved'));
            isEditingBoundaries=false;
            editBoundaryBtn.textContent=' '+t('edit_corners');
            saveBoundaryBtn.style.display='none';
            await sec.reload();
            changed();
          }catch(e){
            fail(e);
          }
        }}
      },'• '+t('save_corners')+' & '+t('lock_btn'));

      boundaryActions.append(editBoundaryBtn,saveBoundaryBtn);
    }else{
      const unlockEditBtn=h('button',{
        type:'button',
        class:'ghost',
        style:'border-color:var(--border-hairline);',
        on:{click:()=>{
          if(window.appMap) window.appMap.unlockForEditing();
        }}
      },t('edit_boundaries'));
      boundaryActions.append(
        unlockEditBtn,
        h('span',{style:'font-size:0.78rem;color:var(--text-muted);display:inline-flex;align-items:center;gap:4px;'},
          t('boundaries_verified_note')
        )
      );
    }

    // Edit Farm Form
    let showEdit=false;
    const editContainer=h('div');
    const toggleBtn=h('button',{type:'button',class:'ghost',on:{click:()=>{
      showEdit=!showEdit;
      toggleBtn.textContent=showEdit?t('my_farm_profile'):t('edit_farm');
      if(showEdit){
        editContainer.replaceChildren(
          h('h4',{style:'margin:12px 0 8px 0;'},t('edit_farm')),
          form({
            submit:t('update_farm_btn'),
            reset:false,
            fields:[
              {name:'farm_name',label:t('farm_name'),value:farm.farm_name,required:true,maxlength:100},
              {name:'crop_type',label:t('crop_type'),value:farm.crop_type,required:true,maxlength:60},
              {name:'area_dunums',label:t('area_dunums'),type:'number',value:farm.area_dunums,min:0.01,max:100000,step:'any',required:true},
              {name:'soil_type',label:t('soil_type'),value:farm.soil_type||'',maxlength:60},
              {name:'irrigation_type',label:t('irrigation_type'),value:farm.irrigation_type||'',maxlength:60},
              {name:'region',label:t('region'),type:'select',value:farm.region||s.assigned_region,options:BASINS.map(([k,v])=>({value:v,label:t(k)}))}
            ],
            onSubmit:async v=>{
              await API.patch(API.EP.farms+'/'+API.enc(farm.farm_id),v);
              toast(t('farm_updated'));
              await sec.reload();
              changed();
            }
          })
        );
      }else{
        editContainer.replaceChildren();
      }
    }}},t('edit_farm'));

    return[
      farmSwitcher,
      profileCard,
      boundaryActions,
      h('div',{class:'row',style:'margin-top:0.8rem;gap:8px;'},toggleBtn),
      editContainer
    ].filter(Boolean);
  });

  // --- Section 2: Specialized Irrigation Advisory (100% Practical Guidance) ---
  const adv=panel('advisory','nav_advisory',async()=>{
    const isAr=I18N.lang==='ar';
    const activeFarm=cur();
    let liveVerdict=window._lastDroughtVerdict||null;
    let livePx=null;

    if(activeFarm&&activeFarm.farm_id){
      try{
        const ft=await API.get('/api/farms/'+API.enc(activeFarm.farm_id)+'/telemetry');
        const rows=API.list((ft&&ft.telemetry)||[]);
        if(rows.length)livePx=rows[0];
      }catch(_){}
      if((!liveVerdict||String(liveVerdict.farm_id||'')!==String(activeFarm.farm_id))&&activeFarm.center_lat!=null&&activeFarm.center_lon!=null){
        try{
          liveVerdict=await API.post(API.EP.satellite_analyze,{
            lat:Number(activeFarm.center_lat),
            lon:Number(activeFarm.center_lon),
            farm_id:activeFarm.farm_id
          });
          window._lastDroughtVerdict=liveVerdict;
        }catch(_){}
      }
    }
    if(!livePx&&!liveVerdict)return UI.empty(t('no_telemetry'));

    const fvars=(liveVerdict&&liveVerdict.forecasted_variables)||{};
    const areaDunums=Number((activeFarm&&activeFarm.area_dunums)||10);
    const cropStr=String((activeFarm&&activeFarm.crop_type)||'Tomato');
    const soilStr=String((activeFarm&&activeFarm.soil_type)||'Sandy_Loam');
    const irrigTypeStr=String((activeFarm&&activeFarm.irrigation_type)||'Drip');

    const smRaw=fvars.Soil_Moisture!=null?Number(fvars.Soil_Moisture):Number(pick(livePx,'soil_moisture','Soil_Moisture'));
    const smPct=Number.isFinite(smRaw)?Math.round(smRaw<=1?smRaw*100:smRaw):35;
    const et0=Number((liveVerdict&&liveVerdict.evapotranspiration_et0)!=null?liveVerdict.evapotranspiration_et0:pick(livePx,'et0_fao','evapotranspiration_et0'))||1.5;

    let waterPerDunum=0.0;
    if(liveVerdict&&liveVerdict.recommended_water_m3_per_dunum!=null){
      waterPerDunum=Number(liveVerdict.recommended_water_m3_per_dunum);
    }else if(smPct>=28&&et0<=2.5){
      waterPerDunum=0.0;
    }else{
      const kcMap={tomato:1.15,citrus:0.70,lemon:0.70,olive:0.65,potato:1.10,pepper:1.05,grape:0.85,cucumber:1.00};
      const kc=Object.entries(kcMap).find(([k])=>cropStr.toLowerCase().includes(k))?.[1]||1.0;
      waterPerDunum=Number(Math.max(0,((et0*kc)/0.90)).toFixed(2));
    }

    const totalFarmM3=Number((waterPerDunum*areaDunums).toFixed(2));
    const irrigLow=irrigTypeStr.toLowerCase();
    const flowPerDunumM3h=irrigLow.includes('sprink')||irrigLow.includes('رش')?4.5:(irrigLow.includes('surf')||irrigLow.includes('غمر')?8.0:2.6);
    const runtimeMin=waterPerDunum>0?Math.max(15,Math.round((waterPerDunum/flowPerDunumM3h)*60)):0;
    const irrigWindow=waterPerDunum>0
      ?(isAr?'الصباح الباكر (05:30 - 07:30) أو بعد الغروب':'Early Morning (05:30 - 07:30) or After Sunset')
      :(isAr?'لا يلزم تشغيل الري اليوم':'No irrigation run needed today');

    const scheduleRows=[];
    for(let d=1;d<=5;d++){
      const dayLabel=isAr?`اليوم ${d}`:`Day ${d}`;
      const dayVol=waterPerDunum>0?Number((waterPerDunum*(d===1?1.0:(d%2===0?0.0:0.9))).toFixed(2)):0.0;
      const dayMin=dayVol>0?Math.max(15,Math.round((dayVol/flowPerDunumM3h)*60)):0;
      scheduleRows.push({
        day:dayLabel,
        et0:`${et0.toFixed(2)} ${isAr?'ملم':'mm'}`,
        vol:dayVol>0?`${dayVol} ${isAr?'م³/دونم':'m3/dunum'}`:(isAr?'0 م³ (راحة)':'0 m3 (Rest)'),
        dur:dayMin>0?`${dayMin} ${isAr?'دقيقة':'min'}`:(isAr?'توقف':'Off'),
        win:dayVol>0?(isAr?'05:30 - 07:30 ص':'05:30 - 07:30 AM'):'—'
      });
    }

    const soilTip=(soilStr.toLowerCase().includes('sand')||soilStr.includes('رملي'))
      ?(isAr?'التربة الرملية سريعة التصريف؛ عند الحاجة للري يُنصح بتقسيم الجرعة إلى دفعتين قصيرتين لتفادي الرشح العميق.':'Sandy soil drains quickly; split irrigation into short pulses when needed.')
      :(isAr?'التربة تحتفظ بالرطوبة جيداً؛ راقب الصرف وتجنب الإغراق للحفاظ على تهوية الجذور ومنع تملح السطح.':'Soil retains moisture well; monitor drainage to protect root aeration and prevent surface salinity.');

    const card1=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'1. كمية الري المطلوبة اليوم والمجموع للمزرعة':'1. Daily & Total Farm Irrigation Volume'),
        badge(activeFarm?fmt(activeFarm.farm_name):t('nav_advisory'),true)
      ),
      h('div',{class:'je-kpi-strip'},
        h('div',{class:'je-kpi-highlight'},
          h('span',{class:'je-kpi-label'},isAr?'للدونم الواحد':'Per Dunum'),
          h('strong',{class:'je-kpi-value-lg',dir:'ltr'},`${waterPerDunum} m³/d (${waterPerDunum} L/m²)`)
        ),
        h('div',{class:'je-kpi-highlight'},
          h('span',{class:'je-kpi-label'},isAr?`إجمالي المزرعة (${areaDunums} دونم)`:`Total Farm (${areaDunums} dunums)`),
          h('strong',{class:'je-kpi-value-lg',dir:'ltr'},totalFarmM3===0?(isAr?'0 م³ — لا حاجة للري اليوم':'0 m3 — No Irrigation Today'):`${totalFarmM3} m³`)
        ),
        h('div',{class:'je-kpi-highlight'},
          h('span',{class:'je-kpi-label'},t('soil_moisture')),
          h('strong',{class:'je-kpi-value-lg',dir:'ltr'},`${smPct}%`)
        )
      )
    );

    const card2=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'2. مدة التشغيل الموصى بها وتوقيت الري':'2. Recommended Runtime & Irrigation Window'),
        badge(formatEnum(irrigTypeStr),true)
      ),
      h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;font-size:0.88rem;'},
        h('div',{},h('strong',{},isAr?'نظام الري: ':'System: '),formatEnum(irrigTypeStr)),
        h('div',{},h('strong',{},isAr?'مدة التشغيل: ':'Runtime: '),runtimeMin>0?`${runtimeMin} ${isAr?'دقيقة':'min'}`:(isAr?'0 دقيقة (إيقاف)':'0 min (Off)')),
        h('div',{},h('strong',{},isAr?'التوقيت الأمثل: ':'Optimal Window: '),irrigWindow)
      )
    );

    const card3=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'3. جدول الري المقترح لـ 5 أيام قادمة':'3. 5-Day Irrigation Schedule'),
        badge(`ET0: ${et0.toFixed(2)} mm/d`,true)
      ),
      table([
        {key:'day',label:isAr?'اليوم':'Day'},
        {key:'et0',label:isAr?'التبخر المرجعي ET0':'Reference ET0'},
        {key:'vol',label:isAr?'الكمية الموصى بها':'Recommended Volume'},
        {key:'dur',label:isAr?'مدة التشغيل':'Duration'},
        {key:'win',label:isAr?'الوقت المفضل':'Window'}
      ],scheduleRows)
    );

    const card4=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'4. إرشادات التربة والمحصول':'4. Soil & Crop Water Management'),
        badge(formatEnum(cropStr)+' · '+formatEnum(soilStr),true)
      ),
      h('p',{style:'margin:0;font-size:0.88rem;line-height:1.6;color:var(--text-secondary);'},soilTip)
    );

    return [card1, card2, card3, card4];
  });

  document.addEventListener('farmchange',()=>adv.reload(),{once:false});

  // --- Section 3: Leaf scanner (Live Camera & MobileNetV3 + Grad-CAM) ---
  const scannerMount = h('div', { id: 'farmer-camera-scanner-mount' });
  const scanner = section('scanner', 'nav_scanner', scannerMount);
  let scannerInstance = null;
  const mountFarmerScanner = () => {
    if (window.CameraScanner && !scannerInstance) {
      scannerInstance = new window.CameraScanner(scannerMount, {
        farmId: cur() ? cur().farm_id : null,
        userId: s.user_id,
        onDiagnoseComplete: () => {
          toast(t('diagnosis_saved', 'تم حفظ التشخيص في قاعدة بيانات المنظومة بنجاح'));
        }
      });
    }
  };
  setTimeout(mountFarmerScanner, 150);
  document.addEventListener('farmchange', () => {
    if (scannerInstance) scannerInstance.options.farmId = cur() ? cur().farm_id : null;
  });

  // --- Section 4: Community Group Chat & Social Feed ---
  const comm=UI.communityFeedPanel('community','farmer',s,()=>region(s),()=>(cur()&&cur().crop_type)||'بندورة');

  const myFarmsSec=panel('my_farms','nav_my_farms',async sec=>{
    ensureMapReady();
    const list=API.list(await API.get(API.EP.farms,{owner_id:s.user_id})).filter(f=>String(f.owner_id)===String(s.user_id));
    farms=list;

    if(window.appMap){
      window.appMap.options.onDeleteLocation=async(targetFarmId)=>{
        const delId=targetFarmId||farmId;
        if(!delId)return;
        try{
          await API.del(API.EP.farms+'/'+API.enc(delId));
          toast(t('farm_deleted_ok'));
          if(String(farmId)===String(delId))farmId=null;
          await sec.reload();
          changed();
        }catch(e){fail(e);}
      };
    }

    const renderTopFarmBar=(farmList, activeFarm)=>{
      const bar=document.getElementById('je-top-farm-bar');
      if(!bar)return;
      const isAr=I18N.lang==='ar';
      const nodes=[
        h('span',{style:'font-size:0.78rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','شريط التنقل بين المزارع')+':')
      ];
      farmList.forEach((f,idx)=>{
        const isAct=activeFarm && String(f.farm_id)===String(activeFarm.farm_id);
        nodes.push(h('button',{
          type:'button',
          class:'je-farm-switch-btn'+(isAct?' active':''),
          on:{click:async()=>{
            isAddingNewFarm=false;
            setActiveFarmId(f.farm_id);
            window._lastAutoAnalyzedFarmKey=null;
            if(f.center_lat!=null&&f.center_lon!=null&&UI.syncMapCoordInputs){
              UI.syncMapCoordInputs(f.center_lat,f.center_lon);
            }
            if(window.appMap){
              const ps=(f.boundary_coords&&f.boundary_coords.length>=3)?f.boundary_coords:f.boundary_geojson;
              if(ps)window.appMap.loadPolygon(ps,true,f.farm_id);
              else if(f.center_lat&&f.center_lon)window.appMap.flyTo([f.center_lat,f.center_lon],16);
            }
            await sec.reload();
            changed();
          }}
        },`${t('my_farm_n_prefix','مزرعتي')} ${idx+1}: ${fmt(f.farm_name)}`));
      });

      nodes.push(h('button',{
        type:'button',
        class:'je-farm-add-btn',
        on:{click:()=>{
          isAddingNewFarm=true;
          drawnBoundaryGeoJSON=null;
          drawnBoundaryCoords=null;
          drawnCentroid=null;
          drawnAreaDunums=null;
          if(window.appMap && typeof window.appMap.enableDrawing==='function')window.appMap.enableDrawing();
          else if(window.appMap)window.appMap.startNewFarmRegistration();
          sec.reload();
        }}
      },'+ إضافة مزرعة جديدة'));

      if(activeFarm && !isAddingNewFarm){
        let saveEditsBtn=null;
        const editBoundsBtn=h('button',{
          type:'button',
          class:'ghost',
          style:'padding:6px 12px;min-height:32px;font-size:0.8rem;border-color:var(--border-subtle);font-weight:600;',
          on:{click:()=>{
            if(window.appMap && typeof window.appMap.unlockForEditing==='function'){
              window.appMap.unlockForEditing();
            }
            if(saveEditsBtn)saveEditsBtn.style.display='inline-flex';
          }}
        },t('edit_farm_boundaries_btn',isAr?'تعديل حدود المزرعة':'Edit Farm Boundaries'));

        saveEditsBtn=h('button',{
          type:'button',
          class:'primary',
          style:'display:none;padding:6px 12px;min-height:32px;font-size:0.8rem;font-weight:600;',
          on:{click:async()=>{
            try{
              const sel=window.appMap&&window.appMap.getCurrentSelection?window.appMap.getCurrentSelection():{};
              const bGeo=drawnBoundaryGeoJSON||sel.boundary_geojson||activeFarm.boundary_geojson;
              const bCoords=drawnBoundaryCoords||(window.appMap&&window.appMap.activeCorners&&window.appMap.activeCorners.length>=3?window.appMap.activeCorners:activeFarm.boundary_coords);
              await API.put(API.EP.farms+'/'+API.enc(activeFarm.farm_id)+'/boundary',{
                boundary_geojson:bGeo,
                boundary_coords:bCoords,
                center_lat:drawnCentroid?drawnCentroid[0]:(sel.lat||activeFarm.center_lat),
                center_lon:drawnCentroid?drawnCentroid[1]:(sel.lon||activeFarm.center_lon),
                area_dunums:drawnAreaDunums||activeFarm.area_dunums,
                is_locked:true
              });
              toast(t('corners_saved','تم حفظ تعديلات الحدود بنجاح'));
              saveEditsBtn.style.display='none';
              window._lastAutoAnalyzedFarmKey=null;
              await sec.reload();
              changed();
            }catch(err){fail(err);}
          }}
        },t('save_boundary_edits_btn',isAr?'حفظ التعديلات':'Save Changes'));

        nodes.push(editBoundsBtn,saveEditsBtn);
      }

      bar.style.display='flex';
      bar.replaceChildren(...nodes);
    };

    if(!list.length || isAddingNewFarm){
      renderTopFarmBar(list, null);
      if(window.appMap){
        if(!drawnBoundaryCoords || !drawnBoundaryCoords.length){
          window.appMap.clearDrawing();
          window.appMap.panToBasin(s.assigned_region||'Deir_Alla');
        }
      }
      const backToFarmsBtn=list.length>0?h('button',{
        type:'button',
        class:'ghost',
        style:'align-self:flex-start;font-size:0.82rem;',
        on:{click:async()=>{
          isAddingNewFarm=false;
          drawnBoundaryGeoJSON=null;
          drawnBoundaryCoords=null;
          drawnCentroid=null;
          drawnAreaDunums=null;
          await sec.reload();
        }}
      },(I18N.lang==='ar'?'إلغاء والعودة لمزارعي':t('back_to_my_farms','Back to My Farms'))):null;

      const quickRegForm=form({
        submit:t('add_farm'),
        fields:[
          {name:'farm_name',label:t('farm_name'),required:true,maxlength:100},
          {name:'crop_type',label:t('crop_type'),required:true,maxlength:60},
          {name:'area_dunums',label:t('area_dunums'),type:'number',min:0.01,max:100000,step:'any',required:true,value:drawnAreaDunums||''},
          {name:'soil_type',label:t('soil_type'),maxlength:60},
          {name:'irrigation_type',label:t('irrigation_type'),maxlength:60},
          {name:'region',label:t('region'),type:'select',value:s.assigned_region||'Deir_Alla',options:BASINS.map(([k,v])=>({value:v,label:t(k)}))}
        ],
        onSubmit:async v=>{
          const payload=Object.assign({},v,{
            owner_id:s.user_id,
            boundary_geojson:drawnBoundaryGeoJSON,
            boundary_coords:drawnBoundaryCoords,
            center_lat:drawnCentroid?drawnCentroid[0]:null,
            center_lon:drawnCentroid?drawnCentroid[1]:null,
            is_locked:true
          });
          if(drawnAreaDunums && (!v.area_dunums || v.area_dunums<=0)){
            payload.area_dunums=drawnAreaDunums;
          }
          const created=await API.post(API.EP.farms,payload);
          toast(t('saved'));
          isAddingNewFarm=false;
          drawnBoundaryGeoJSON=null;
          drawnBoundaryCoords=null;
          drawnCentroid=null;
          drawnAreaDunums=null;
          if(created && created.farm_id) setActiveFarmId(created.farm_id);
          await sec.reload();
          changed();
        }
      });
      if(window.appMap){
        window.appMap.options.onPolygonChange=(data)=>{
          drawnBoundaryGeoJSON=data.geojson;
          drawnBoundaryCoords=data.coordinates;
          drawnCentroid=data.centroid;
          drawnAreaDunums=data.areaDunums;
          if(quickRegForm.inputs['area_dunums'] && data.areaDunums>0){
            quickRegForm.inputs['area_dunums'].value=data.areaDunums;
          }
        };
      }
      return [
        backToFarmsBtn,
        h('div',{class:'card-craft',style:'background:var(--brand-tint);border-color:var(--brand-emerald);'},
          h('h4',{style:'margin:0 0 6px 0;color:var(--brand-emerald);'},t('add_farm')),
          h('p',{style:'margin:0;font-size:0.84rem;color:var(--text-primary);'},t('map_guide_tip'))
        ),
        quickRegForm
      ].filter(Boolean);
    }
    if(!farmId||!list.some(f=>String(f.farm_id)===String(farmId)))setActiveFarmId(list[0].farm_id);
    else setActiveFarmId(farmId);
    const active=cur()||list[0];
    renderTopFarmBar(list, active);

    if(active && active.center_lat!=null && active.center_lon!=null && UI.syncMapCoordInputs){
      UI.syncMapCoordInputs(active.center_lat, active.center_lon);
    }

    if(window.appMap){
      window.appMap.renderFarms(list,active.farm_id);
      const polySource=(active.boundary_coords&&active.boundary_coords.length>=3)?active.boundary_coords:active.boundary_geojson;
      if(polySource){
        window.appMap.loadPolygon(polySource,true,active.farm_id);
      }else if(active.center_lat&&active.center_lon){
        window.appMap.flyTo([active.center_lat,active.center_lon],16);
      }
      if(active && active.center_lat!=null && active.center_lon!=null && UI.syncMapCoordInputs){
        setTimeout(()=>UI.syncMapCoordInputs(active.center_lat, active.center_lon), 150);
      }
      API.get(API.EP.farms_public_names,{exclude_owner_id:s.user_id}).then(neighbors=>{
        if(window.appMap && window.appMap.renderNeighborFarms){
          window.appMap.renderNeighborFarms(API.list(neighbors));
        }
      }).catch(()=>{});
    }

    if(active && active.center_lat!=null && active.center_lon!=null){
      const autoKey=`${active.farm_id}:${Number(active.center_lat).toFixed(5)},${Number(active.center_lon).toFixed(5)}`;
      if(window._lastAutoAnalyzedFarmKey!==autoKey){
        window._lastAutoAnalyzedFarmKey=autoKey;
        API.post(API.EP.satellite_analyze,{
          lat:Number(active.center_lat),
          lon:Number(active.center_lon),
          farm_id:active.farm_id
        }).then(res=>{
          if(UI.renderDroughtVerdict)UI.renderDroughtVerdict(res);
        }).catch(err=>{
          console.warn('Auto farm live analysis notice:', err);
        });
      }
    }

    let pxRows=[];
    let farmTeleMeta=null;
    try{
      farmTeleMeta=await API.get('/api/farms/'+API.enc(active.farm_id)+'/telemetry');
      pxRows=API.list((farmTeleMeta&&farmTeleMeta.telemetry)||[]);
    }catch(_){
      pxRows=API.list(await API.get(API.EP.pixels,{farm_id:active.farm_id}));
    }
    const regionBadgeText=(farmTeleMeta&&farmTeleMeta.is_outside_jordan&&farmTeleMeta.country_name)
      ?`${farmTeleMeta.country_name}${farmTeleMeta.locality_name?' — '+farmTeleMeta.locality_name:''}`
      :formatEnum(active.region);

    const overviewStrip=h('div',{class:'je-farm-overview-strip'},
      h('span',{},h('strong',{},t('farm_name')+': '),fmt(active.farm_name)),
      h('span',{},h('strong',{},t('crop_type')+': '),formatEnum(active.crop_type)),
      h('span',{},h('strong',{},t('area_dunums')+': '),fmt(active.area_dunums)),
      h('span',{},h('strong',{},t('region')+': '),regionBadgeText),
      h('span',{},h('strong',{},t('irrigation_type')+': '),formatEnum(active.irrigation_type||'Drip'))
    );

    return [
      overviewStrip,
      h('div',{style:'margin-top:8px;'},
        h('button',{
          type:'button',
          class:'ghost',
          style:'padding:8px 14px;font-size:0.84rem;font-weight:600;border-color:var(--brand-emerald);color:var(--brand-emerald);',
          on:{click:()=>UI.selectTab('reports')}
        },t('open_full_report_btn','فتح التقرير الكامل في خانة التقارير'))
      )
    ];
  });
  document.addEventListener('farmchange',()=>{myFarmsSec.reload();adv.reload();},{once:false});
  window.addEventListener('je:farm-changed',ev=>{
    const f=ev&&ev.detail&&ev.detail.farm;
    if(f&&f.farm_id){
      farmId=String(f.farm_id);
      window._lastAutoAnalyzedFarmKey=null;
    }
    myFarmsSec.reload();
    adv.reload();
  });

  return[myFarmsSec,farmsSec,adv,scanner,UI.reportsPanel('reports','nav_reports',cur),UI.ragPanel('rag','farmer',s),comm];
});
})();
