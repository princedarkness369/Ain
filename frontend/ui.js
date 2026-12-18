(function(){'use strict';
const t=I18N.t;

// ---- Safe DOM builder: text only (never innerHTML), blocks on* / style / srcdoc, validates URLs ----
function safeUrl(v){
  try{
    const u=new URL(v,location.href);
    if(u.protocol==='http:'||u.protocol==='https:'||u.protocol==='blob:')return true;
    return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v);
  }catch{return false}
}

function h(tag,a,...kids){
  const e=document.createElement(tag);
  for(const[k,v]of Object.entries(a||{})){
    if(v==null||v===false)continue;
    if(k==='class')e.className=v;
    else if(k==='on'){for(const[ev,fn]of Object.entries(v))e.addEventListener(ev,fn)}
    else if(/^on/i.test(k)||k==='srcdoc')continue;
    else if(k==='style'){e.style.cssText=String(v)}
    else if((k==='href'||k==='src')&&!safeUrl(String(v)))continue;
    else e.setAttribute(k,v===true?'':String(v));
  }
  if(e.getAttribute('target')==='_blank')e.setAttribute('rel','noopener noreferrer');
  for(const c of kids.flat(Infinity)){
    if(c==null||c===false)continue;
    e.append(c instanceof Node?c:document.createTextNode(String(c)));
  }
  return e;
}

const NS='http://www.w3.org/2000/svg';
function hs(tag,a,...kids){
  const e=document.createElementNS(NS,tag);
  for(const[k,v]of Object.entries(a||{})){
    if(!/^on/i.test(k))e.setAttribute(k,String(v));
  }
  kids.flat(Infinity).forEach(c=>e.append(c instanceof Node?c:document.createTextNode(String(c))));
  return e;
}

const pick=(o,...k)=>{for(const x of k)if(o&&o[x]!=null)return o[x]};
function fmt(v){
  if(v==null||v==='')return '—';
  if(typeof v==='number')return Number.isInteger(v)?String(v):String(Math.round(v*10000)/10000);
  if(typeof v==='boolean')return v?t('yes'):'—';
  if(typeof v==='object')return JSON.stringify(v).slice(0,160);
  return String(v);
}
function formatEnum(v){
  if(v==null||v==='')return '—';
  if(window.I18N&&window.I18N.translateValue)return window.I18N.translateValue(v);
  const s=String(v).trim();
  const translated=t(s);
  if(translated&&translated!==s)return translated;
  return s.replace(/_/g,' ');
}

function imgSrc(v){
  if(typeof v!=='string'||!v)return null;
  if(/^[A-Za-z0-9+/=\r\n]{100,}$/.test(v))return 'data:image/png;base64,'+v.replace(/\s/g,'');
  if(v.startsWith('/')&&API.CONFIG.apiBase)v=API.CONFIG.apiBase+v;
  return safeUrl(v)?v:null;
}

async function okImage(f){
  if(!f||f.size===0||f.size>8*1024*1024||!['image/jpeg','image/png','image/webp'].includes(f.type))return false;
  const b=new Uint8Array(await f.slice(0,12).arrayBuffer());
  const a=(...x)=>x.every((v,i)=>b[i]===v);
  return a(0xFF,0xD8,0xFF)||a(0x89,0x50,0x4E,0x47)||(a(0x52,0x49,0x46,0x46)&&b[8]===0x57&&b[9]===0x45&&b[10]===0x42&&b[11]===0x50);
}

// ---- Feedback ----
function toast(msg){
  let c=document.getElementById('toast');
  if(!c){c=h('div',{id:'toast',role:'status','aria-live':'polite'});document.body.append(c)}
  const d=h('div',{},msg);
  c.append(d);
  setTimeout(()=>d.remove(),4000);
}
function fail(e){
  toast(t('error')+(e&&e.status?' ('+e.status+')':'')+(e&&e.detail?': '+e.detail:''));
}

// ---- Components ----
const kpi=(l,v,cls)=>h('div',{class:'kpi-cell'+(cls?' '+cls:'')},h('div',{class:'cell-val'},fmt(v)),h('div',{class:'cell-lbl'},l));
const badge=(txt,strong)=>h('span',{class:'mono-badge'+(strong?' emerald':'')},txt);
const empty=(msg,...x)=>h('div',{class:'empty'},h('p',{},msg),...x);

function hbar(pct,label){
  const p=Math.max(0,Math.min(100,Number(pct)||0));
  const s=h('span',{style:`width:${p}%;background:var(--brand-emerald);height:100%;display:block;border-radius:var(--radius-pill);`});
  return h('div',{class:'hbar',role:'progressbar','aria-valuemin':0,'aria-valuemax':100,'aria-valuenow':Math.round(p),'aria-label':label||'',style:'background:var(--border-hairline);height:8px;border-radius:var(--radius-pill);overflow:hidden;'},s);
}

function table(cols,rows,emptyMsg){
  if(!rows.length)return empty(emptyMsg||t('no_records'));
  const shown=rows.slice(0,500);
  return h('div',{class:'table-wrap card-craft zero-clip-table-container',role:'region',tabindex:'0','aria-label':t('rows'),style:'padding:0;'},
    h('table',{class:'zero-clip-table'},
      h('thead',{},h('tr',{style:'border-bottom:1px solid var(--border-hairline);background:var(--bg-surface-subtle);'},
        cols.map(c=>h('th',{scope:'col'},c.label||t(c.key))))),
      h('tbody',{},shown.map((r,i)=>h('tr',{style:`border-bottom:1px solid var(--border-hairline);background:${i%2===1?'var(--bg-surface-subtle)':'transparent'};`},
        cols.map(c=>h('td',{},c.render?c.render(r):fmt(r[c.key]))))))));
}

let uid=0;
function form({fields,submit,onSubmit,reset=true}){
  const f=h('form',{class:'grid',autocomplete:'off',style:'display:flex;flex-direction:column;gap:10px;'}),inputs={};
  fields.forEach(d=>{
    const id='f'+(++uid);
    let el;
    if(d.type==='select'){
      el=h('select',{id,name:d.name,required:d.required},h('option',{value:''},t('choose')),(d.options||[]).map(o=>h('option',{value:o.value},o.label)));
    }else if(d.type==='textarea'){
      el=h('textarea',{id,name:d.name,required:d.required,maxlength:d.maxlength||2000,rows:d.rows||3});
    }else{
      el=h('input',{id,name:d.name,type:d.type||'text',required:d.required,min:d.min,max:d.max,step:d.step,pattern:d.pattern,maxlength:d.type==='number'?null:(d.maxlength||200)});
    }
    if(d.value!=null)el.value=d.value;
    inputs[d.name]=el;
    f.append(h('div',{class:'field',style:'display:flex;flex-direction:column;gap:4px;'},
      h('label',{for:id,style:'font-size:0.8rem;font-weight:500;color:var(--text-secondary);'},d.label+(d.required?' *':'')),
      el
    ));
  });
  const btn=h('button',{type:'submit',class:'primary',style:'margin-top:6px;'},submit||t('save'));
  f.append(h('div',{class:'field'},btn));
  f.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!f.reportValidity())return;
    btn.disabled=true;
    const v={};
    for(const d of fields){
      const x=inputs[d.name].value.trim();
      if(x==='')continue;
      v[d.name]=d.type==='number'?Number(x):x;
    }
    try{
      await onSubmit(v);
      if(reset){
        f.reset();
        fields.forEach(d=>{if(d.value!=null)inputs[d.name].value=d.value});
      }
    }catch(err){
      fail(err);
    }finally{
      btn.disabled=false;
    }
  });
  f.inputs=inputs;
  return f;
}

function section(id,titleKey,...kids){
  return h('section',{class:'panel card-craft',id,'aria-labelledby':id+'-h'},
    h('div',{class:'card-craft-header'},h('h4',{id:id+'-h'},t(titleKey))),
    ...kids
  );
}

function panel(id,titleKey,fn){
  const body=h('div',{'aria-live':'polite',style:'display:flex;flex-direction:column;gap:12px;'}),
        sec=section(id,titleKey,body);
  sec.reload=async()=>{
    body.replaceChildren(h('p',{class:'muted',role:'status'},t('loading')));
    try{
      const out=await fn(sec);
      body.replaceChildren(...[].concat(out).filter(Boolean));
    }catch(e){
      const msg=(e&&e.detail)?(typeof e.detail==='string'?e.detail:JSON.stringify(e.detail)):(e&&e.message?e.message:'');
      body.replaceChildren(
        h('div',{class:'card-craft',style:'border-color:#15A569;background:var(--brand-tint);padding:12px;'},
          h('h4',{style:'color:var(--brand-emerald);margin:0 0 6px 0;font-size:0.85rem;'},' ' + t('error') + (e&&e.status?' ('+e.status+')':'')),
          h('p',{style:'margin:0;font-size:0.82rem;line-height:1.5;white-space:pre-wrap;color:var(--text-primary);'},msg || t('error'))
        )
      );
    }
  };
  sec.reload();
  return sec;
}

function tabs(items){
  const list=h('div',{class:'drawer-tabs',role:'tablist',style:'border-radius:var(--radius-md);margin-bottom:12px;'}),
        pnl=h('div',{role:'tabpanel',tabindex:'0'}),
        btns=[];
  function sel(i,focus){
    btns.forEach((b,j)=>{
      b.classList.toggle('active',j===i);
      b.setAttribute('aria-selected',String(j===i));
      b.tabIndex=j===i?0:-1;
    });
    pnl.setAttribute('aria-labelledby',btns[i].id);
    pnl.replaceChildren();
    items[i].render(pnl);
    if(focus)btns[i].focus();
  }
  items.forEach((it,i)=>{
    const b=h('button',{type:'button',class:'drawer-tab-btn'+(i===0?' active':''),role:'tab',id:'tab-'+it.id},it.label);
    b.addEventListener('click',()=>sel(i));
    b.addEventListener('keydown',e=>{
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
      e.preventDefault();
      const d=(e.key==='ArrowRight')===(I18N.lang==='en')?1:-1;
      sel((i+d+items.length)%items.length,true);
    });
    btns.push(b);
    list.append(b);
  });
  sel(0);
  return h('div',{},list,pnl);
}

// ---- Charts (Emerald / White Aesthetic) ----
function lineChart(pts,label){
  const W=400,H=200,m=34;
  if(!pts.length)return empty(t('no_records'));
  const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y),
        x0=Math.min(...xs),x1=Math.max(...xs)||1,
        y0=Math.min(...ys),y1=Math.max(...ys);
  const sx=x=>m+(x1===x0?0.5:(x-x0)/(x1-x0))*(W-2*m),
        sy=y=>H-m-(y1===y0?0.5:(y-y0)/(y1-y0))*(H-2*m);
  const s=hs('svg',{viewBox:`0 0 ${W} ${H}`,class:'chart card-craft',role:'img','aria-label':label,style:'width:100%;height:auto;background:var(--bg-surface);border:1px solid var(--border-hairline);'});
  s.append(
    hs('line',{x1:m,y1:H-m,x2:W-m,y2:H-m,stroke:'var(--border-hairline)','stroke-width':1}),
    hs('line',{x1:m,y1:m,x2:m,y2:H-m,stroke:'var(--border-hairline)','stroke-width':1}),
    hs('polyline',{points:pts.map(p=>sx(p.x)+','+sy(p.y)).join(' '),fill:'none',stroke:'var(--brand-emerald)','stroke-width':2})
  );
  pts.forEach(p=>s.append(hs('circle',{cx:sx(p.x),cy:sy(p.y),r:3.5,fill:'var(--bg-surface)',stroke:'var(--brand-emerald)','stroke-width':2})));
  [[fmt(y1),m-4,m+4],[fmt(y0),m-4,H-m]].forEach(([tx,x,y])=>{
    const e=hs('text',{x,y,'text-anchor':'end',fill:'var(--text-muted)','font-size':'10px','font-family':'var(--font-mono)'});
    e.textContent=tx;
    s.append(e);
  });
  return s;
}

function barList(items,label){
  if(!items.length)return empty(t('no_records'));
  const max=Math.max(...items.map(i=>Math.abs(i.value)),1e-9);
  return h('div',{role:'group','aria-label':label,style:'display:flex;flex-direction:column;gap:8px;'},
    items.map(i=>h('div',{class:'field'},
      h('div',{class:'row',style:'display:flex;justify-content:space-between;margin-bottom:3px;'},
        h('strong',{style:'font-size:0.82rem;'},i.label),
        h('span',{class:'mono-badge emerald'},fmt(i.value))),
      hbar(Math.abs(i.value)/max*100,i.label)
    ))
  );
}

// ---- Export ----
function csv(rows){
  const cols=[...new Set(rows.slice(0,200).flatMap(r=>Object.keys(r)))];
  const cell=v=>{
    if(v==null)return '';
    let s=typeof v==='object'?JSON.stringify(v):String(v);
    if(typeof v==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;
    return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  };
  return '\uFEFF'+[cols.join(','),...rows.map(r=>cols.map(c=>cell(r[c])).join(','))].join('\r\n');
}

function download(name,mime,text){
  const url=URL.createObjectURL(new Blob([text],{type:mime}));
  const a=h('a',{href:url,download:name.replace(/[^\w.-]/g,'_')});
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function exportRows(base,rows,format){
  if(!rows.length)return toast(t('no_records'));
  const d=new Date().toISOString().slice(0,10);
  format==='json'?download(base+'_'+d+'.json','application/json',JSON.stringify(rows,null,2)):download(base+'_'+d+'.csv','text/csv;charset=utf-8',csv(rows));
}

// ---- Markdown-to-DOM helper for RAG answers (tables + bold + lists) ----
function renderRagAnswerContent(rawText){
  const text=typeof rawText==='string'?rawText:fmt(rawText);
  const lines=text.split(/\r?\n/);
  const frag=document.createDocumentFragment();
  let i=0;
  while(i<lines.length){
    const line=lines[i].trim();
    if(line.startsWith('|')&&i+1<lines.length&&/^\|\s*[-:]+/.test(lines[i+1].trim())){
      const parseRow=r=>r.replace(/^\||\|$/g,'').split('|').map(c=>c.trim());
      const headers=parseRow(lines[i]);
      i+=2;
      const bodyRows=[];
      while(i<lines.length&&lines[i].trim().startsWith('|')){
        bodyRows.push(parseRow(lines[i]));
        i++;
      }
      const tblWrap=h('div',{class:'table-wrap',style:'margin:10px 0;'});
      const tbl=h('table',{class:'je-structured-table'},
        h('thead',{},h('tr',{},headers.map(hd=>h('th',{},hd)))),
        h('tbody',{},bodyRows.map(row=>h('tr',{},headers.map((_,idx)=>h('td',{},row[idx]||'')))))
      );
      tblWrap.appendChild(tbl);
      frag.appendChild(tblWrap);
      continue;
    }
    if(line.startsWith('### ')||line.startsWith('#### ')){
      frag.appendChild(h('h5',{style:'margin:10px 0 6px 0;color:var(--brand-emerald);font-size:0.9rem;'},line.replace(/^#{3,4}\s+/,'')));
    }else if(line.startsWith('- ')||/^\d+\.\s/.test(line)){
      frag.appendChild(h('div',{style:'font-size:0.86rem;line-height:1.6;padding-inline-start:10px;margin:2px 0;'},line.replace(/\*\*/g,'')));
    }else if(line){
      frag.appendChild(h('p',{style:'font-size:0.86rem;line-height:1.65;margin:4px 0;'},line.replace(/\*\*/g,'')));
    }
    i++;
  }
  return frag;
}

// ---- Local Qwen RAG Assistant Panel ----
function ragPanel(id,role,user){
  return section(id,'nav_rag',(()=>{
    const out=h('div',{'aria-live':'polite',style:'margin-top:12px;'});
    const quickChips=[
      'مشكلة اصفرار الأوراق',
      'نقص مياه الري',
      'تسميد الحمضيات والبندورة'
    ];
    const f=h('form',{class:'je-rag-composer',autocomplete:'off'});
    const qInput=h('textarea',{
      name:'question',
      required:true,
      maxlength:1000,
      rows:2,
      placeholder:I18N.lang==='ar'?'اسأل المساعد الذكي عن أمراض المحاصيل، الري، أو بيانات المزرعة...':'Ask the Smart Assistant about crop diseases, irrigation, or farm telemetry...'
    });
    const askBtn=h('button',{type:'submit',class:'primary je-composer-send-btn'},t('ask'));
    f.inputs={question:qInput};
    f.append(
      h('div',{class:'je-composer-bar'},qInput,askBtn)
    );
    f.addEventListener('submit',async ev=>{
      ev.preventDefault();
      const val=qInput.value.trim();
      if(!val)return;
      askBtn.disabled=true;
      out.replaceChildren(h('p',{class:'muted',role:'status'},t('loading')));
      try{
        const r=await API.post(API.EP.rag,{question:val,role,lang:I18N.lang,user_id:user.user_id});
        const a=pick(r,'answer','response','text');
        const techDetails=pick(r,'technical_details')||a;
        const actionSummary=pick(r,'action_summary')||String(a||'').replace(/[#*|>`-]/g,' ').replace(/\s+/g,' ').trim().slice(0,140);
        const src=Array.isArray(r&&r.sources)?r.sources:[];
        const isAr=!I18N.lang||I18N.lang==='ar';
        out.replaceChildren(
          h('article',{class:'je-farmer-result-card',role:'region','aria-label':t('answer'),style:'margin-top:12px;'},
            h('div',{class:'je-direct-action-box'},
              h('div',{class:'je-status-row'},badge(t('answer'),true)),
              h('p',{class:'je-action-line'},actionSummary)
            ),
            h('details',{class:'je-tech-drawer'},
              h('summary',{},isAr?'التفاصيل الفنية والمراجع العلمية':'Technical Details & Scientific References'),
              h('div',{class:'je-tech-drawer-body'},
                renderRagAnswerContent(techDetails),
                src.length?h('div',{style:'margin-top:12px;border-top:1px solid var(--border-hairline);padding-top:10px;'},
                  h('strong',{style:'font-size:0.875rem;color:var(--text-secondary);'},t('verified_sources')),
                  h('ul',{style:'margin:6px 0;padding-inline-start:18px;font-size:0.875rem;color:var(--text-secondary);'},
                    src.slice(0,6).map(x=>h('li',{},fmt(x))))) : null
              )
            )
          )
        );
      }catch(e){
        out.replaceChildren();
        fail(e);
      }finally{
        askBtn.disabled=false;
      }
    });
    const chipsBar=h('div',{class:'je-rag-chips'},
      h('span',{style:'font-size:0.76rem;color:var(--text-muted);font-weight:600;'},I18N.lang==='ar'?'استفسارات سريعة:':'Quick prompts:'),
      ...quickChips.map(qText=>h('button',{
        type:'button',
        class:'je-rag-chip',
        on:{click:()=>{
          const qInput=f.inputs&&f.inputs.question;
          if(qInput){
            qInput.value=qText;
            qInput.focus();
            f.requestSubmit();
          }
        }}
      },qText))
    );
    const regForm=form({
      fields:[
        {name:'title',label:t('rag_ref_title_lbl'),required:true,maxlength:200},
        {name:'organization',label:t('rag_ref_org_lbl'),required:true,maxlength:200},
        {name:'url',label:t('rag_ref_url_lbl'),required:true,maxlength:500},
        {name:'notes',label:t('rag_ref_notes_lbl'),type:'textarea',maxlength:2000,rows:2}
      ],
      submit:t('rag_ref_submit'),
      onSubmit:async v=>{
        const res=await API.post(API.EP.rag_register_source,v);
        toast((I18N.lang==='ar'?(res&&res.message_ar):(res&&res.message_en))||t('saved'));
      }
    });
    const regBox=h('details',{style:'margin-top:14px;border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:10px;background:var(--bg-surface-subtle);'},
      h('summary',{style:'cursor:pointer;font-weight:700;font-size:0.84rem;color:var(--brand-emerald);'},t('rag_ref_summary')),
      h('div',{style:'margin-top:10px;'},regForm)
    );
    return h('div',{},chipsBar,f,out,regBox);
  })());
}

// ---- Botanical Emblem SVG ----
function emblem(){
  const s=hs('svg',{viewBox:'0 0 40 40','aria-hidden':'true',focusable:'false',style:'width:24px;height:24px;flex-shrink:0;'});
  s.append(
    hs('circle',{cx:20,cy:20,r:18,fill:'none',stroke:'currentColor','stroke-width':2}),
    hs('path',{d:'M12 26c0-8 6-13 16-14-1 9-6 15-14 15z',fill:'currentColor'}),
    hs('path',{d:'M6 14a16 16 0 0 1 12-8',fill:'none',stroke:'currentColor','stroke-width':2,'stroke-linecap':'round'}),
    hs('circle',{cx:7,cy:13,r:2.2,fill:'currentColor'})
  );
  return s;
}

// ---- Role & Navigation Icons ----
function getNavIcon(id){
  const s=hs('svg',{viewBox:'0 0 24 24','aria-hidden':'true',focusable:'false',style:'width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;'});
  switch(id){
    case 'farms': case 'my_farms':
      s.append(hs('path',{d:'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'}),hs('polyline',{points:'9 22 9 12 15 12 15 22'}));
      break;
    case 'reports': case 'sci_reports':
      s.append(
        hs('path',{d:'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z'}),
        hs('polyline',{points:'14 2 14 8 20 8'}),
        hs('line',{x1:8,y1:17,x2:8,y2:13}),
        hs('line',{x1:12,y1:17,x2:12,y2:11}),
        hs('line',{x1:16,y1:17,x2:16,y2:15})
      );
      break;
    case 'advisory': case 'telemetry':
      s.append(hs('path',{d:'M4.93 4.93a10 10 0 0 1 14.14 0'}),hs('path',{d:'M7.76 7.76a6 6 0 0 1 8.48 0'}),hs('circle',{cx:12,cy:12,r:2}));
      break;
    case 'scanner': case 'outbreak':
      s.append(hs('path',{d:'M3 7V5a2 2 0 0 1 2-2h2'}),hs('path',{d:'M17 3h2a2 2 0 0 1 2 2v2'}),hs('path',{d:'M21 17v2a2 2 0 0 1-2 2h-2'}),hs('path',{d:'M7 21H5a2 2 0 0 1-2-2v-2'}),hs('circle',{cx:12,cy:12,r:3}));
      break;
    case 'rag':
      s.append(hs('path',{d:'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'}));
      break;
    case 'community':
      s.append(hs('path',{d:'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2'}),hs('circle',{cx:9,cy:7,r:4}),hs('path',{d:'M23 21v-2a4 4 0 0 0-3-3.87'}),hs('path',{d:'M16 3.13a4 4 0 0 1 0 7.75'}));
      break;
    case 'queue':
      s.append(hs('path',{d:'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2'}),hs('rect',{x:8,y:2,width:8,height:4,rx:1,ry:1}));
      break;
    case 'compare':
      s.append(hs('line',{x1:18,y1:20,x2:18,y2:10}),hs('line',{x1:12,y1:20,x2:12,y2:4}),hs('line',{x1:6,y1:20,x2:6,y2:14}));
      break;
    case 'forecast':
      s.append(hs('polyline',{points:'23 6 13.5 15.5 8.5 10.5 1 18'}),hs('polyline',{points:'17 6 23 6 23 12'}));
      break;
    case 'export':
      s.append(hs('path',{d:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'}),hs('polyline',{points:'7 10 12 15 17 10'}),hs('line',{x1:12,y1:15,x2:12,y2:3}));
      break;
    case 'infra': case 'admin': case 'gov':
      s.append(hs('rect',{x:2,y:2,width:20,height:8,rx:2,ry:2}),hs('rect',{x:2,y:14,width:20,height:8,rx:2,ry:2}),hs('line',{x1:6,y1:6,x2:6.01,y2:6}),hs('line',{x1:6,y1:18,x2:6.01,y2:18}));
      break;
    default:
      s.append(hs('circle',{cx:12,cy:12,r:10}));
  }
  return s;
}

const HOME=Auth.HOME;

// ---- Shell Rendering ----
function shell(role,nav){
  const s=Auth.get();
  if(!role){
    // Public Landing Page Shell
    const hd=document.getElementById('app-header'),ft=document.getElementById('app-footer');
    if(!hd||!ft)return;
    hd.className='openai-topbar';
    hd.style.position='sticky';
    hd.style.top='0';
    hd.replaceChildren(
      h('div',{class:'topbar-breadcrumb'},
        h('a',{class:'rail-brand',href:'index.html',style:'border:none;padding:0;'},
          emblem(),h('span',{class:'crumb-active',style:'font-weight:700;'},t('app_name')))),
      h('div',{class:'topbar-actions'},
        h('button',{type:'button',class:'ghost','aria-label':t('lang_label'),on:{click:I18N.toggle}},t('lang_btn')),
        h('button',{type:'button',class:'ghost','aria-label':t('theme'),on:{click:I18N.toggleTheme}},'◐')
      )
    );
    ft.className='site';
    ft.replaceChildren(
      h('div',{class:'wrap cols',style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px;padding:30px 20px;'},
        h('div',{},h('h2',{class:'brand',style:'display:flex;align-items:center;gap:8px;font-size:1.1rem;'},emblem(),t('app_name')),h('p',{class:'muted',style:'font-size:0.85rem;'},t('footer_mission'))),
        h('div',{},h('h3',{style:'font-size:0.9rem;margin-bottom:8px;'},t('basins')),h('ul',{style:'list-style:none;padding:0;font-size:0.85rem;display:flex;flex-direction:column;gap:4px;'},['deir_alla','wadi_araba','wadi_rayan'].map(k=>h('li',{},h('a',{href:'index.html#basins',style:'color:var(--text-secondary);'},t(k)))))),
        h('div',{},h('h3',{style:'font-size:0.9rem;margin-bottom:8px;'},t('footer_standards')),h('ul',{style:'list-style:none;padding:0;font-size:0.85rem;display:flex;flex-direction:column;gap:4px;'},h('li',{},t('footer_fao')),h('li',{},t('footer_open')),h('li',{},t('footer_wcag')))),
        h('div',{},h('h3',{style:'font-size:0.9rem;margin-bottom:8px;'},t('footer_contact')),h('p',{class:'muted',style:'font-size:0.8rem;'},t('footer_uni')))
      )
    );
    return;
  }

  // Post-Login OpenAI Platform Shell
  document.body.classList.add('has-openai-shell');
  let shellEl=document.getElementById('openai-shell-root');
  if(!shellEl){
    shellEl=h('div',{id:'openai-shell-root',class:'openai-shell'});
    document.body.prepend(shellEl);
  }

  // 1. Collapsible Left/Right Rail
  const railItems=(nav||[]).map((n,i)=>
    h('button',{
      type:'button',
      class:'rail-item'+(i===0?' active':''),
      id:'rail-item-'+n.id,
      on:{click:()=>UI.selectTab(n.id)}
    },getNavIcon(n.id),h('span',{},t(n.key)))
  );

  const collapseBtn=h('button',{
    type:'button',
    class:'ghost',
    title:t('toggle_sidebar'),
    style:'padding:4px 8px;min-height:unset;margin-inline-start:auto;',
    on:{click:()=>{
      const rail=document.getElementById('openai-rail');
      if(rail){
        rail.classList.toggle('collapsed');
        if(window.appMap&&window.appMap.map){
          setTimeout(()=>window.appMap.map.invalidateSize(),200);
        }
      }
    }}
  },'◨');

  const rail=h('aside',{class:'openai-rail',id:'openai-rail'},
    h('div',{class:'rail-brand'},
      emblem(),
      h('span',{class:'rail-brand-text'},t('app_name')),
      collapseBtn
    ),
    h('div',{class:'rail-role-badge'},
      h('span',{class:'role-dot'}),
      h('span',{style:'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'},(s?s.full_name:'')+' · '+t('role_'+role))
    ),
    h('nav',{class:'rail-nav','aria-label':t('app_name')},...railItems),
    h('div',{class:'rail-footer'},
      h('div',{class:'rail-btn-row'},
        h('button',{type:'button',class:'ghost','aria-label':t('lang_label'),style:'flex:1;',on:{click:I18N.toggle}},t('lang_btn')),
        h('button',{type:'button',class:'ghost','aria-label':t('theme'),on:{click:I18N.toggleTheme}},'◐')
      ),
      h('button',{type:'button',class:'btn-logout',style:'width:100%;',on:{click:()=>Auth.logout()}},t('logout'))
    )
  );

  // 2. Main Wrapper (Slim Topbar + Split Workbench)
  const crumbActive=h('span',{class:'crumb-active',id:'active-context-crumb'},nav&&nav[0]?t(nav[0].key):'');
  const breadcrumb=h('nav',{class:'topbar-breadcrumb',id:'topbar-breadcrumb','aria-label':'Breadcrumb'},
    h('a',{href:'index.html',style:'color:var(--brand-emerald);font-weight:700;text-decoration:none;'},t('modee_home')),
    h('span',{class:'crumb-sep','aria-hidden':'true'},'/'),
    h('span',{},t('app_name')),
    h('span',{class:'crumb-sep','aria-hidden':'true'},'/'),
    h('span',{},t('role_'+role)),
    h('span',{class:'crumb-sep','aria-hidden':'true'},'/'),
    crumbActive
  );

  const statusText=h('span',{id:'topbar-status-text'},t('pg_connected_live'));
  const statusPill=h('span',{class:'status-pill'},h('span',{class:'status-dot'}),statusText);

  // Live DB health probe
  API.get(API.EP.health).then(()=>{
    statusText.textContent=t('pg_connected_live');
  }).catch(()=>{
    statusText.textContent=t('pg_offline');
  });

  const drawerToggleBtn=h('button',{
    type:'button',
    class:'ghost',
    title:t('toggle_drawer'),
    style:'padding:6px 10px;',
    on:{click:()=>{
      const dr=document.getElementById('inspector-drawer');
      if(dr){
        dr.classList.toggle('drawer-collapsed');
        if(window.appMap&&window.appMap.map){
          setTimeout(()=>window.appMap.map.invalidateSize(),200);
        }
      }
    }}
  },'◨');

  const backBtn=h('button',{
    type:'button',
    class:'btn-back-universal',
    title:t('back','رجوع'),
    on:{click:()=>{
      if(window.history.length>1&&document.referrer&&document.referrer.indexOf(window.location.host)!==-1){
        window.history.back();
      }else{
        window.location.href='index.html';
      }
    }}
  },hs('svg',{viewBox:'0 0 24 24','aria-hidden':'true',style:'width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2.5;stroke-linecap:round;stroke-linejoin:round;'},
    hs('path',{d:'M19 12H5M12 19l-7-7 7-7'})
  ),h('span',{},t('back','رجوع')));

  const farmStatusBtn=h('button',{
    type:'button',
    class:'ghost',
    id:'btn-topbar-farm-status',
    title:t('farm_status'),
    style:'display:inline-flex;align-items:center;gap:6px;font-size:0.8rem;padding:5px 10px;border-radius:var(--radius-pill);border:1px solid var(--border-hairline);',
    on:{click:()=>UI.openFarmStatusModal()}
  },' ',h('span',{},t('farm_status')));

  const companyBadge=(s&&s.role==='agronomist'&&s.company_name)
    ?h('span',{id:'je-agro-company-badge',class:'mono-badge emerald',style:'font-size:0.78rem;font-weight:600;'},String(s.company_name))
    :null;

  const topbar=h('header',{class:'openai-topbar'},
    h('div',{style:'display:flex;align-items:center;gap:12px;'},
      backBtn,
      breadcrumb
    ),
    h('div',{class:'topbar-actions'},companyBadge,farmStatusBtn,statusPill)
  );

  // 3. Side-by-Side 2-Column Workbench
  // Column 1: Primary Workspace Column (~60% width)
  const topFarmBar=h('div',{id:'je-universal-farm-bar',class:'je-top-farm-bar',style:'display:flex;'},
    h('span',{style:'font-size:0.78rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','التنقل بين المزارع')+':'),
    h('span',{class:'muted',style:'font-size:0.78rem;'},t('loading','جارٍ التحميل...'))
  );
  const topFarmPanel=h('div',{id:'je-universal-farm-panel',style:'display:none;margin-bottom:12px;'});
  const activeFarmBanner=h('div',{id:'je-active-farm-banner',class:'je-active-farm-banner',style:'display:none;'});
  const verdictContainer=h('div',{id:'drought-verdict-container',style:'margin-bottom:12px;'});
  const drawerBody=h('div',{class:'drawer-body',id:'drawer-body',style:'padding:0;'});

  const workspacePrimary=h('main',{class:'workspace-primary',id:'workspace-primary'},
    topFarmBar,
    topFarmPanel,
    activeFarmBanner,
    verdictContainer,
    drawerBody
  );

  // Column 2: Dedicated Side Map Column (~40% width)
  const imageryYear = new Date().getFullYear();
  const mapHeader=h('div',{style:'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;'},
    h('h4',{style:'margin:0;font-size:0.88rem;color:var(--brand-emerald);display:flex;align-items:center;gap:6px;'},
      h('span',{},t('interactive_map','المرصد الفضائي التفاعلي'))
    ),
    h('div',{style:'display:flex;align-items:center;gap:6px;flex-wrap:wrap;'},
      h('button',{type:'button',class:'btn-map-header-draw',id:'btn-header-draw-toggle'},t('draw_edit_boundaries','تحديد / تعديل الحدود')),
      h('span',{class:'mono-badge emerald',id:'map-imagery-year-badge'},t('imagery_year_label','صور الأقمار الصناعية')+': '+imageryYear),
      h('span',{class:'mono-badge'},t('live_cadastral','سجل عقاري فضائي حي'))
    )
  );

  const mapCard=h('div',{class:'satellite-map-card',id:'satellite-map-container'},
    h('div',{id:'satellite-map'})
  );

  const mapFooterTip=h('div',{style:'margin-top:10px;padding:8px 12px;background:var(--brand-tint);border:1px solid var(--border-hairline);border-radius:var(--radius-md);font-size:0.78rem;color:var(--text-secondary);line-height:1.5;'},
    h('strong',{style:'color:var(--brand-emerald);'},'• '+t('draw_location_btn','تحديد الموقع')+': '),
    h('span',{},t('map_guide_tip','حدد 3 زوايا على الأقل لمزرعتك، ثم اضغط "تأكيد" لتشغيل التحليل الفضائي فورياً.')),
    h('div',{class:'modee-privacy-notice'},t('modee_privacy_neighbors'))
  );

  const workspaceMapSide=h('aside',{class:'workspace-map-side',id:'workspace-map-side','aria-label':t('interactive_map','المرصد الفضائي التفاعلي')},
    mapHeader,
    mapCard,
    mapFooterTip
  );

  const workbench=h('div',{class:'openai-workbench',id:'openai-workbench'},
    workspacePrimary,
    workspaceMapSide
  );

  const modeeFooter=h('footer',{style:'padding:10px 18px;border-top:1px solid var(--border-hairline);background:var(--bg-surface-subtle);font-size:0.74rem;color:var(--text-secondary);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;'},
    h('span',{},t('footer_uni')+' · '+t('footer_wcag')),
    h('span',{},'Jordan e-Government MoDEE (gws_2019-modee-v16_0) · FAO-56 & Sentinel-2')
  );

  const mainWrapper=h('div',{class:'openai-main-wrapper'},
    topbar,
    workbench,
    modeeFooter
  );

  shellEl.replaceChildren(rail,mainWrapper);
}

// ---- Drought Banner Visibility Helper ----
function isDroughtBannerAllowedForTab(id){
  return id==='my_farms'||id==='farms'||id==='zones'||id==='compare'||id==='forecast';
}

function _auditStatusIcon(mlStatus){
  const s=String(mlStatus||'').toUpperCase();
  if(s.includes('VERIFIED')){
    return hs('svg',{width:'16',height:'16',viewBox:'0 0 24 24',fill:'none',stroke:'#10B981','stroke-width':'2.2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
      hs('path',{d:'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'}),
      hs('polyline',{points:'9 12 11 14 15 10'})
    );
  }
  if(s.includes('HYBRID')){
    return hs('svg',{width:'16',height:'16',viewBox:'0 0 24 24',fill:'none',stroke:'#D97706','stroke-width':'2.2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
      hs('circle',{cx:'18',cy:'18',r:'3'}),
      hs('circle',{cx:'6',cy:'6',r:'3'}),
      hs('path',{d:'M13 6h3a2 2 0 0 1 2 2v7'}),
      hs('line',{x1:'6',y1:'9',x2:'6',y2:'21'})
    );
  }
  return hs('svg',{width:'16',height:'16',viewBox:'0 0 24 24',fill:'none',stroke:'#0284C7','stroke-width':'2.2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
    hs('rect',{x:'4',y:'4',width:'16',height:'16',rx:'2'}),
    hs('rect',{x:'9',y:'9',width:'6',height:'6'}),
    hs('line',{x1:'9',y1:'1',x2:'9',y2:'4'}),
    hs('line',{x1:'15',y1:'1',x2:'15',y2:'4'}),
    hs('line',{x1:'9',y1:'20',x2:'9',y2:'23'}),
    hs('line',{x1:'15',y1:'20',x2:'15',y2:'23'})
  );
}

function recordAuditRun(key, auditObj){
  if(!auditObj)return;
  window._lastMlAudits=window._lastMlAudits||{};
  window._lastMlAudits[key]=auditObj;
  document.dispatchEvent(new CustomEvent('ml-audit-updated',{detail:{key,audit:auditObj}}));
}

function renderAuditInspector(audit, opts){
  if(!audit)return null;
  const isAr=I18N.lang==='ar';
  const o=opts||{};
  const statusStr=String(audit.ml_status||'RULE-BASED / FALLBACK');
  const statusClass=statusStr.includes('VERIFIED')?'audit-verified':(statusStr.includes('HYBRID')?'audit-hybrid':'audit-fallback');
  const raw=audit.raw_ml_prediction||{};
  const usage=audit.report_usage_audit||null;
  const interventions=Array.isArray(audit.backend_interventions)?audit.backend_interventions:[];

  const badgeLabel=isAr?'مصدر القرار / تدقيق الذكاء الاصطناعي':'Inspect Source / ML Audit';
  const statusLabelAr=statusStr.includes('VERIFIED')
    ?'استدلال حقيقي من نموذج الذكاء الاصطناعي (VERIFIED ML)'
    :(statusStr.includes('HYBRID')?'هجين: مخرج نموذج + تدخل برمجي (HYBRID)':'قواعد برمجية / بيانات محفوظة (RULE-BASED / FALLBACK)');

  return h('details',{class:'je-audit-drawer '+statusClass,open:Boolean(o.open)},
    h('summary',{class:'je-audit-summary-btn'},
      h('span',{class:'je-audit-badge-left'},
        _auditStatusIcon(statusStr),
        h('span',{class:'je-audit-badge-title'},badgeLabel)
      ),
      h('span',{class:'je-audit-status-pill '+statusClass,dir:'ltr'},statusStr)
    ),
    h('div',{class:'je-audit-body'},
      h('div',{class:'je-audit-section'},
        h('div',{class:'je-audit-section-title'},isAr?'1. حالة تنفيذ النموذج (Model Execution Status)':'1. Model Execution Status'),
        h('div',{class:'je-audit-kv-grid'},
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'الحالة:':'Status:'),h('strong',{class:'je-audit-v'},isAr?statusLabelAr:statusStr)),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'النموذج:':'Model:'),h('span',{class:'je-audit-v',dir:'ltr'},audit.model_name||'—')),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'الإصدار:':'Version:'),h('span',{class:'je-audit-v',dir:'ltr'},audit.model_version||'—')),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'زمن الاستدلال:':'Latency:'),h('span',{class:'je-audit-v',dir:'ltr'},audit.inference_latency_ms!=null?`${audit.inference_latency_ms} ms`:'—'))
        )
      ),
      usage?h('div',{class:'je-audit-section'},
        h('div',{class:'je-audit-section-title'},isAr?'2. التحقق من حفظ واستهلاك التقرير (PostgreSQL Report Utilization)':'2. Report Persistence & Downstream Utilization'),
        h('div',{class:'je-audit-kv-grid'},
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'محفوظ في PostgreSQL:':'Persisted in DB:'),h('strong',{class:'je-audit-v'},usage.persisted_in_db?(isAr?`نعم (${usage.table||'DB'})`:`Yes (${usage.table||'DB'})`):(isAr?'لا (قراءة غير محفوظة)':'No'))),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'معرّف التقرير (report_id):':'Report ID:'),h('span',{class:'je-audit-v',dir:'ltr'},usage.report_id||'—')),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'الطابع الزمني:':'Timestamp:'),h('span',{class:'je-audit-v',dir:'ltr'},usage.timestamp||'—')),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'حداثة البيانات:':'Data Freshness:'),h('span',{class:'je-audit-v',dir:'ltr'},usage.data_freshness||'—'))
        ),
        Array.isArray(usage.consumed_by)&&usage.consumed_by.length?h('div',{class:'je-audit-consumed'},
          h('span',{class:'je-audit-k'},isAr?'المستهلكون اللاحقون:':'Consumed By: '),
          usage.consumed_by.map(c=>h('span',{class:'mono-badge',dir:'ltr'},c))
        ):null
      ):null,
      h('div',{class:'je-audit-section'},
        h('div',{class:'je-audit-section-title'},isAr?'3. مقارنة المخرج الخام وتدخلات الباك-إند (Backend Intervention Diff)':'3. Raw ML Output vs Final Decision & Interventions'),
        h('div',{class:'je-audit-diff-row'},
          h('div',{class:'je-audit-diff-box'},
            h('span',{class:'je-audit-k'},isAr?'المخرج الخام (raw_ml_prediction):':'Raw ML Output:'),
            h('strong',{dir:'ltr'},raw.raw_class||'—'),
            raw.confidence_score!=null?h('span',{class:'je-audit-sub',dir:'ltr'},`conf: ${raw.confidence_score}`):null,
            raw.raw_ndvi_index!=null?h('span',{class:'je-audit-sub',dir:'ltr'},`NDVI: ${raw.raw_ndvi_index}`):null
          ),
          h('div',{class:'je-audit-diff-arrow','aria-hidden':'true'},'→'),
          h('div',{class:'je-audit-diff-box'},
            h('span',{class:'je-audit-k'},isAr?'القرار النهائي (final_system_decision):':'Final Decision:'),
            h('strong',{dir:'ltr'},audit.final_system_decision||'—')
          )
        ),
        interventions.length
          ?h('div',{class:'je-audit-interventions'},
              interventions.map(iv=>h('div',{class:'je-audit-iv-item'},
                h('div',{class:'je-audit-iv-head'},
                  h('strong',{dir:'ltr'},iv.rule_id||'override'),
                  h('span',{class:'mono-badge',dir:'ltr'},iv.source_location||'')
                ),
                h('div',{class:'je-audit-iv-line'},h('b',{},isAr?'ما تغيّر: ':'What changed: '),isAr?(iv.what_changed_ar||iv.what_changed_en):(iv.what_changed_en||iv.what_changed_ar)),
                h('div',{class:'je-audit-iv-line'},h('b',{},isAr?'الشرط / العتبة: ':'Rule / Threshold: '),h('code',{dir:'ltr'},iv.threshold_or_condition||'—')),
                h('div',{class:'je-audit-iv-line'},h('b',{},isAr?'السبب الهندسي: ':'Why it exists: '),isAr?(iv.reason_ar||iv.reason_en):(iv.reason_en||iv.reason_ar))
              ))
            )
          :h('div',{class:'je-audit-pure-ml'},
              _auditStatusIcon('VERIFIED ML INFERENCE'),
              h('span',{},audit.pure_ml_message||'Pure ML Decision — No backend rule overrides applied / قرار نقي من نموذج الذكاء الاصطناعي دون أي تدخل برمجي من الباك-إند.')
            )
      )
    )
  );
}

function buildMasterAuditPanel(opts){
  const isAr=I18N.lang==='ar';
  const o=opts||{};
  const body=h('div',{class:'je-audit-master-body'},h('p',{class:'muted'},t('loading')));
  const loadAudit=async()=>{
    try{
      const q={};
      if(o.region)q.region=o.region;
      if(o.farm_id)q.farm_id=o.farm_id;
      const res=await API.get(API.EP.audit_summary,q);
      const m=res.models||{};
      const rep=res.latest_reports||{};
      const px=rep.pixel_live||{};
      const dg=rep.disease_diagnosis||{};
      const irrig=res.irrigation_audit||null;
      const sessionRuns=window._lastMlAudits?Object.entries(window._lastMlAudits):[];

      body.replaceChildren(
        h('div',{class:'je-audit-master-grid'},
          h('div',{class:'je-audit-master-card'},
            h('div',{class:'je-audit-section-title'},isAr?'حالة نماذج التعلم الآلي المحملة':'Loaded ML / DL Model Artifacts'),
            h('div',{class:'je-audit-kv-grid'},
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'نموذج الجفاف الفضائي:':'Satellite Drought ML:'),h('strong',{},(m.satellite_drought&&m.satellite_drought.loaded)?(isAr?'محمّل وجاهز':'Loaded'):(isAr?'غير محمّل':'Not Loaded'))),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'إصدار الأوزان:':'Artifact Version:'),h('span',{dir:'ltr'},(m.satellite_drought&&m.satellite_drought.artifact_meta&&m.satellite_drought.artifact_meta.artifact_version)||'—')),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'نموذج أمراض الأوراق (CNN):':'Leaf Disease CNN:'),h('strong',{},(m.leaf_disease&&m.leaf_disease.loaded)?(isAr?'محمّل وجاهز':'Loaded'):(isAr?'غير محمّل':'Not Loaded'))),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'دقة التحقق:':'Val Accuracy:'),h('span',{dir:'ltr'},(m.leaf_disease&&m.leaf_disease.val_acc!=null)?`${(Number(m.leaf_disease.val_acc)*100).toFixed(2)}%`:'—'))
            )
          ),
          h('div',{class:'je-audit-master-card'},
            h('div',{class:'je-audit-section-title'},isAr?'ربط تقارير PostgreSQL بمستشار الري':'PostgreSQL Report Persistence & Irrigation Link'),
            h('div',{class:'je-audit-kv-grid'},
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'آخر تقرير PIXEL_LIVE:':'Latest PIXEL_LIVE:'),h('strong',{dir:'ltr'},px.report_id||'None')),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'الحداثة:':'Freshness:'),h('span',{dir:'ltr'},px.data_freshness||'—')),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},'NDVI / NDWI:'),h('span',{dir:'ltr'},px.ndvi!=null?`${px.ndvi} / ${px.ndwi}`:'—')),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'آخر تشخيص مرضي:':'Latest Diagnosis:'),h('span',{dir:'ltr'},dg.report_id?`${dg.report_id} (${dg.data_freshness})`:'None'))
            )
          )
        ),
        irrig?renderAuditInspector(irrig,{open:false}):null,
        sessionRuns.length?h('div',{style:'margin-top:12px;'},
          h('div',{class:'je-audit-section-title'},isAr?'تدقيق آخر عمليات التحليل في هذه الجلسة':'Current Session Pipeline Runs'),
          sessionRuns.map(([k,a])=>renderAuditInspector(a,{open:false}))
        ):null
      );
    }catch(e){
      body.replaceChildren(h('p',{class:'muted'},String(e.message||e)));
    }
  };

  const panelEl=h('details',{class:'card-craft je-audit-master-panel'},
    h('summary',{class:'je-audit-master-summary'},
      h('span',{style:'display:inline-flex;align-items:center;gap:8px;font-weight:700;'},
        _auditStatusIcon('VERIFIED ML INFERENCE'),
        isAr?'تدقيق مصدر البيانات ونماذج الذكاء الاصطناعي (ML Pipeline & Data Audit)':'ML Pipeline & Data Audit / تدقيق مصدر البيانات ونماذج الذكاء الاصطناعي'
      ),
      h('span',{class:'mono-badge emerald'},isAr?'فتح / إغلاق':'Expand / Collapse')
    ),
    h('div',{style:'display:flex;justify-content:flex-end;margin:8px 0;'},
      h('button',{type:'button',class:'ghost',on:{click:loadAudit}},isAr?'تحديث التدقيق':'Refresh Audit')
    ),
    body
  );
  panelEl.addEventListener('toggle',()=>{if(panelEl.open)loadAudit();});
  document.addEventListener('ml-audit-updated',()=>{if(panelEl.open)loadAudit();});
  return panelEl;
}

function renderActiveFarmBanner(farm){
  const banner=document.getElementById('je-active-farm-banner');
  if(!banner)return;
  if(!farm||!farm.farm_id){
    banner.style.display='none';
    banner.replaceChildren();
    return;
  }
  const isAr=I18N.lang==='ar';
  let cLat=farm.center_lat,cLon=farm.center_lon;
  if((cLat==null||cLon==null)&&(farm.boundary_coords||farm.boundary_geojson)){
    const c=_computeCentroidFromBoundary(farm.boundary_coords||farm.boundary_geojson);
    if(c){cLat=c[0];cLon=c[1];}
  }
  const locText=(farm.is_outside_jordan&&farm.country_name)
    ?`${farm.country_name}${farm.locality_name?' — '+farm.locality_name:''}`
    :formatEnum(farm.region||'');
  const coordsText=(cLat!=null&&cLon!=null)?`${Number(cLat).toFixed(4)}, ${Number(cLon).toFixed(4)}`:'—';
  banner.style.display='flex';
  banner.replaceChildren(
    h('span',{style:'font-weight:700;color:var(--brand-emerald);'},(isAr?'المزرعة المحددة حالياً: ':'Active Farm: ')+fmt(farm.farm_name)),
    h('span',{},locText),
    h('span',{},`${t('crop_type')}: ${formatEnum(farm.crop_type||'Tomato')}`),
    h('span',{},`${fmt(farm.area_dunums||10)} ${isAr?'دونم':'dunums'}`),
    h('span',{dir:'ltr',style:'font-family:monospace;color:var(--text-secondary);'},coordsText)
  );
}

function setActiveFarm(farm, opts){
  const o=opts||{};
  if(!farm||!farm.farm_id){
    window.JE_ACTIVE_FARM=null;
    window._jeActiveFarm=null;
    localStorage.removeItem('je_active_farm_id');
    renderActiveFarmBanner(null);
    return null;
  }
  const normalized=Object.assign({},farm);
  if((normalized.center_lat==null||normalized.center_lon==null)&&(normalized.boundary_coords||normalized.boundary_geojson)){
    const c=_computeCentroidFromBoundary(normalized.boundary_coords||normalized.boundary_geojson);
    if(c){normalized.center_lat=c[0];normalized.center_lon=c[1];}
  }
  window.JE_ACTIVE_FARM=normalized;
  window._jeActiveFarm=normalized;
  localStorage.setItem('je_active_farm_id',String(normalized.farm_id));
  if(normalized.center_lat!=null&&normalized.center_lon!=null){
    syncMapCoordInputs(normalized.center_lat,normalized.center_lon);
  }
  renderActiveFarmBanner(normalized);
  if(!o.skipMap&&window.appMap){
    try{
      const ps=(normalized.boundary_coords&&normalized.boundary_coords.length>=3)?normalized.boundary_coords:normalized.boundary_geojson;
      if(ps)window.appMap.loadPolygon(ps,true,normalized.farm_id);
      else if(normalized.center_lat!=null&&normalized.center_lon!=null)window.appMap.flyTo([normalized.center_lat,normalized.center_lon],16);
    }catch(_){}
  }
  if(!o.silent){
    window.dispatchEvent(new CustomEvent('je:farm-changed',{detail:{farm:normalized}}));
    document.dispatchEvent(new CustomEvent('je:farm-changed',{detail:{farm:normalized}}));
  }
  return normalized;
}

function getActiveFarm(){
  return window.JE_ACTIVE_FARM||window._jeActiveFarm||null;
}

function mountUniversalFarmBar(opts){
  try{
    const o=opts||{};
    const bar=document.getElementById('je-universal-farm-bar');
    const panelBox=document.getElementById('je-universal-farm-panel');
    if(!bar||!panelBox)return null;
    if(bar.dataset.jeMounted==='1'&&!o.force&&window._jeUniversalFarmBarCtrl){
      return window._jeUniversalFarmBarCtrl;
    }
    bar.dataset.jeMounted='1';
    const session=window.Auth&&window.Auth.get?window.Auth.get():{};
    const isAr=I18N.lang==='ar';
    let mode=null; // 'add' | 'edit' | 'delete' | 'eval' | null
    let farmList=[];
    let activeFarm=null;
    let isRefreshing=false;
    let drawnGeo=null,drawnCoords=null,drawnCentroid=null,drawnArea=null;

    // Immediately render synchronous skeleton so bar is visible before any network call
    bar.style.display='flex';
    bar.replaceChildren(
      h('span',{style:'font-size:0.78rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','التنقل بين المزارع')+':'),
      h('span',{class:'muted',style:'font-size:0.78rem;'},t('loading','جارٍ تحميل المزارع...')),
      h('button',{
        type:'button',
        class:'je-farm-add-btn',
        on:{click:()=>{mode=(mode==='add'?null:'add');renderPanel();}}
      },t('add_farm_short','+ إضافة مزرعة'))
    );

  const setActive=(f, skipMap)=>{
    activeFarm=setActiveFarm(f,{skipMap:Boolean(skipMap),silent:true});
  };

  const renderPanel=()=>{
    if(!mode){
      panelBox.style.display='none';
      panelBox.replaceChildren();
      return;
    }
    panelBox.style.display='block';
    const closePanel=()=>{mode=null;renderPanel();};

    if(mode==='add'){
      if(window.appMap){
        if(typeof window.appMap.enableDrawing==='function')window.appMap.enableDrawing();
        else if(typeof window.appMap.startNewFarmRegistration==='function')window.appMap.startNewFarmRegistration();
        window.appMap.options.onPolygonChange=(d)=>{
          drawnGeo=d.geojson;drawnCoords=d.coordinates;drawnCentroid=d.centroid;drawnArea=d.areaDunums;
          const areaIn=panelBox.querySelector('input[name="area_dunums"]');
          if(areaIn&&d.areaDunums>0)areaIn.value=d.areaDunums;
        };
      }
      const addForm=form({
        submit:t('add_farm'),
        reset:false,
        fields:[
          {name:'farm_name',label:t('farm_name'),required:true,maxlength:100},
          {name:'crop_type',label:t('crop_type'),required:true,value:'Tomato',maxlength:60},
          {name:'area_dunums',label:t('area_dunums'),type:'number',min:0.01,max:100000,step:'any',required:true,value:drawnArea||10},
          {name:'soil_type',label:t('soil_type'),value:'Sandy_Loam',maxlength:60},
          {name:'irrigation_type',label:t('irrigation_type'),value:'Drip',maxlength:60},
          {name:'region',label:t('region'),type:'select',value:session.assigned_region||'Deir_Alla',options:['Deir_Alla','Wadi_Araba','Wadi_Rayan'].map(v=>({value:v,label:formatEnum(v)}))}
        ],
        onSubmit:async v=>{
          const sel=window.appMap&&window.appMap.getCurrentSelection?window.appMap.getCurrentSelection():{};
          const payload=Object.assign({},v,{
            owner_id:session.user_id,
            boundary_geojson:drawnGeo||sel.boundary_geojson||null,
            boundary_coords:drawnCoords||null,
            center_lat:drawnCentroid?drawnCentroid[0]:(sel.lat||null),
            center_lon:drawnCentroid?drawnCentroid[1]:(sel.lon||null),
            is_locked:true
          });
          const created=await API.post(API.EP.farms,payload);
          toast(t('saved'));
          mode=null;
          await refresh(created&&created.farm_id?created.farm_id:null);
          if(o.onFarmChange&&activeFarm)o.onFarmChange(activeFarm,farmList);
        }
      });
      panelBox.replaceChildren(
        h('div',{class:'card-craft',style:'border:1px solid var(--brand-emerald);'},
          h('div',{class:'card-craft-header'},
            h('h4',{style:'margin:0;color:var(--brand-emerald);'},t('add_farm')),
            farmList.length?h('button',{type:'button',class:'ghost',on:{click:closePanel}},t('cancel_btn','إلغاء')):null
          ),
          h('p',{style:'margin:0 0 10px 0;font-size:0.82rem;color:var(--text-secondary);'},t('map_guide_tip')),
          addForm
        )
      );
      return;
    }

    if(mode==='edit'&&activeFarm){
      let boundaryUnlocked=false;
      const cropIn=h('input',{type:'text',value:activeFarm.crop_type||'Tomato',required:true,maxlength:60});
      const soilIn=h('input',{type:'text',value:activeFarm.soil_type||'Sandy_Loam',maxlength:60});
      const irrigIn=h('input',{type:'text',value:activeFarm.irrigation_type||'Drip',maxlength:60});
      const unlockBtn=h('button',{type:'button',class:'ghost',on:{click:()=>{
        boundaryUnlocked=true;
        if(window.appMap&&typeof window.appMap.unlockForEditing==='function')window.appMap.unlockForEditing();
        unlockBtn.textContent=isAr?'تم فتح تعديل الزوايا على الخريطة':'Map Corners Unlocked';
      }}},t('edit_farm_boundaries_btn','تعديل حدود المزرعة'));

      const editForm=h('form',{class:'je-edit-farm-form',style:'display:grid;gap:10px;'},
        h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;'},
          h('div',{class:'field'},
            h('label',{},t('farm_name'),' ',h('span',{class:'mono-badge',style:'font-size:0.7rem;'},t('locked_field_badge','مقفل'))),
            h('input',{type:'text',value:activeFarm.farm_name||'',readonly:true,disabled:true})
          ),
          h('div',{class:'field'},
            h('label',{},t('region'),' ',h('span',{class:'mono-badge',style:'font-size:0.7rem;'},t('locked_field_badge','مقفل'))),
            h('input',{type:'text',value:formatEnum(activeFarm.region||''),readonly:true,disabled:true})
          ),
          h('div',{class:'field'},h('label',{},t('crop_type')),cropIn),
          h('div',{class:'field'},h('label',{},t('soil_type')),soilIn),
          h('div',{class:'field'},h('label',{},t('irrigation_type')),irrigIn)
        ),
        h('div',{style:'display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;'},
          unlockBtn,
          h('button',{type:'submit',class:'primary'},t('save_boundary_edits_btn','حفظ التعديلات')),
          h('button',{type:'button',class:'ghost',on:{click:closePanel}},t('cancel_btn','إلغاء'))
        )
      );
      editForm.addEventListener('submit',async ev=>{
        ev.preventDefault();
        try{
          const payload={
            crop_type:cropIn.value.trim(),
            soil_type:soilIn.value.trim(),
            irrigation_type:irrigIn.value.trim()
          };
          if(boundaryUnlocked&&window.appMap){
            const sel=window.appMap.getCurrentSelection?window.appMap.getCurrentSelection():{};
            const corners=(window.appMap.activeCorners&&window.appMap.activeCorners.length>=3)?window.appMap.activeCorners:null;
            if(corners)payload.boundary_coords=corners;
            if(sel.boundary_geojson)payload.boundary_geojson=sel.boundary_geojson;
            if(sel.lat!=null&&sel.lon!=null){payload.center_lat=sel.lat;payload.center_lon=sel.lon;}
          }
          await API.put(API.EP.farms+'/'+API.enc(activeFarm.farm_id),payload);
          toast(t('farm_updated','تم تحديث بيانات المزرعة بنجاح'));
          mode=null;
          await refresh(activeFarm.farm_id);
          if(o.onFarmChange&&activeFarm)o.onFarmChange(activeFarm,farmList);
        }catch(err){fail(err);}
      });
      panelBox.replaceChildren(
        h('div',{class:'card-craft',style:'border:1px solid var(--brand-emerald);'},
          h('div',{class:'card-craft-header'},
            h('h4',{style:'margin:0;color:var(--brand-emerald);'},t('edit_farm_btn','تعديل المزرعة')+' — '+fmt(activeFarm.farm_name)),
            h('button',{type:'button',class:'ghost',on:{click:closePanel}},t('cancel_btn','إلغاء'))
          ),
          editForm
        )
      );
      return;
    }

    if(mode==='delete'&&activeFarm){
      panelBox.replaceChildren(
        h('div',{class:'card-craft',style:'border:1px solid #DC2626;background:rgba(220,38,38,0.06);'},
          h('h4',{style:'margin:0 0 8px 0;color:#DC2626;'},t('delete_farm_btn','حذف المزرعة')+' — '+fmt(activeFarm.farm_name)),
          h('p',{style:'margin:0 0 12px 0;font-size:0.86rem;color:var(--text-secondary);'},
            isAr?'هل أنت متأكد من حذف هذه المزرعة نهائياً من قاعدة البيانات؟':'Are you sure you want to permanently delete this farm from PostgreSQL?'),
          h('div',{style:'display:flex;gap:8px;flex-wrap:wrap;'},
            h('button',{type:'button',class:'primary',style:'background:#DC2626;border-color:#DC2626;',on:{click:async()=>{
              try{
                await API.del(API.EP.farms+'/'+API.enc(activeFarm.farm_id));
                toast(t('farm_deleted_ok','تم حذف المزرعة بنجاح'));
                mode=null;
                localStorage.removeItem('je_active_farm_id');
                await refresh(null);
                if(o.onFarmChange)o.onFarmChange(activeFarm,farmList);
              }catch(err){fail(err);}
            }}},t('confirm_delete_btn','تأكيد الحذف')),
            h('button',{type:'button',class:'ghost',on:{click:closePanel}},t('cancel_btn','إلغاء'))
          )
        )
      );
    }
  };

  const renderBar=()=>{
    const nodes=[
      h('span',{style:'font-size:0.78rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','التنقل بين المزارع')+':')
    ];
    farmList.forEach((f,idx)=>{
      const isAct=activeFarm&&String(f.farm_id)===String(activeFarm.farm_id);
      nodes.push(h('button',{
        type:'button',
        class:'je-farm-switch-btn'+(isAct?' active':''),
        on:{click:async()=>{
          mode=null;renderPanel();
          activeFarm=setActiveFarm(f,{skipMap:false,silent:false});
          renderBar();
          if(o.onFarmChange)o.onFarmChange(activeFarm,farmList);
          document.dispatchEvent(new Event('farmchange'));
        }}
      },`${t('my_farm_n_prefix','مزرعتي')} ${idx+1}: ${fmt(f.farm_name)}`));
    });

    nodes.push(h('button',{
      type:'button',
      class:'je-farm-add-btn',
      on:{click:()=>{mode=(mode==='add'?null:'add');renderPanel();}}
    },t('add_farm_short','+ إضافة مزرعة')));

    if(activeFarm){
      nodes.push(
        h('button',{
          type:'button',
          class:'ghost',
          style:'padding:6px 12px;min-height:32px;font-size:0.8rem;font-weight:600;border-color:var(--brand-emerald);color:var(--brand-emerald);',
          on:{click:async()=>{
            try{
              toast(t('analyzing_satellite','جارٍ تقييم المزرعة بالأقمار الصناعية ونموذج الذكاء الاصطناعي...'));
              const evRes=await API.post(API.EP.farms+'/'+API.enc(activeFarm.farm_id)+'/evaluate',{
                company_name:session.company_name||null,
                evaluator_name:session.full_name||null,
                evaluator_role:session.role||null
              });
              renderDroughtVerdict(evRes);
              if(o.onEvaluated)o.onEvaluated(evRes);
              toast(t('analysis_complete','تم إكمال تقييم المزرعة وحفظ السجل بنجاح'));
            }catch(err){fail(err);}
          }}
        },t('evaluate_farm_btn','تقييم المزرعة')),
        h('button',{
          type:'button',
          class:'ghost',
          style:'padding:6px 12px;min-height:32px;font-size:0.8rem;font-weight:600;border-color:var(--border-subtle);',
          on:{click:()=>{mode=(mode==='edit'?null:'edit');renderPanel();}}
        },t('edit_farm_btn','تعديل المزرعة')),
        h('button',{
          type:'button',
          class:'ghost',
          style:'padding:6px 12px;min-height:32px;font-size:0.8rem;font-weight:600;border-color:#DC2626;color:#DC2626;',
          on:{click:()=>{mode=(mode==='delete'?null:'delete');renderPanel();}}
        },t('delete_farm_btn','حذف المزرعة'))
      );
    }

    bar.style.display='flex';
    bar.replaceChildren(...nodes);
  };

  const refresh=async(preferredId)=>{
    if(isRefreshing)return;
    isRefreshing=true;
    try{
      try{
        const raw=await API.get(API.EP.farms);
        farmList=API.list(raw);
      }catch(apiErr){
        console.warn('[mountUniversalFarmBar] /api/farms notice:', apiErr);
        farmList=[];
      }
      const savedId=preferredId||localStorage.getItem('je_active_farm_id');
      const found=farmList.find(f=>String(f.farm_id)===String(savedId))||(farmList.length?farmList[0]:null);
      setActive(found, true);
      if(!farmList.length)mode='add';
      renderBar();
      renderPanel();
      if(window.appMap&&farmList.length){
        try{
          window.appMap.renderFarms(farmList,activeFarm?activeFarm.farm_id:null);
          if(activeFarm){
            const ps=(activeFarm.boundary_coords&&activeFarm.boundary_coords.length>=3)?activeFarm.boundary_coords:activeFarm.boundary_geojson;
            if(ps)window.appMap.loadPolygon(ps,true,activeFarm.farm_id);
            else if(activeFarm.center_lat&&activeFarm.center_lon)window.appMap.flyTo([activeFarm.center_lat,activeFarm.center_lon],16);
          }
        }catch(mapErr){
          console.warn('[mountUniversalFarmBar] map sync notice:', mapErr);
        }
      }
      if(activeFarm&&!preferredId){
        window.dispatchEvent(new CustomEvent('je:farm-changed',{detail:{farm:activeFarm}}));
      }
    }catch(err){
      console.error('[mountUniversalFarmBar] refresh error:', err);
    }finally{
      isRefreshing=false;
    }
  };

  refresh(o.initialFarmId||null);
  const ctrl={refresh,getActiveFarm:()=>activeFarm,getFarms:()=>farmList};
  window._jeUniversalFarmBarCtrl=ctrl;
  return ctrl;
  }catch(outerErr){
    console.error('[mountUniversalFarmBar] fatal init error:', outerErr);
    return null;
  }
}

function buildGlobalComparisonTable(data, activeFarm){
  if(!data||!data.ml_generalization_audit)return null;
  const isAr=I18N.lang==='ar';
  const genAudit=data.ml_generalization_audit;
  const fvars=data.forecasted_variables||{};
  const recWaterNum=data.recommended_water_m3_per_dunum!=null?Number(data.recommended_water_m3_per_dunum):null;
  const inp=genAudit.ml_input_features||{};
  const mlp=genAudit.ml_model_prediction||{};
  const ref=genAudit.official_reference_status||{};
  const sources=Array.isArray(genAudit.verified_sources)?genAudit.verified_sources:[];
  const srcByKey={};
  sources.forEach(src=>{if(src&&src.key)srcByKey[src.key]=src;});

  const farmObj=activeFarm||getActiveFarm()||{};
  const cropDisp=formatEnum(farmObj.crop_type||'Tomato');
  const soilDisp=formatEnum(farmObj.soil_type||'Sandy_Loam');
  const areaVal=Number(farmObj.area_dunums||10);
  const totalM3=recWaterNum!=null?Number((recWaterNum*areaVal).toFixed(2)):0;

  const mkSourceLink=(key,fallbackLabel)=>{
    const sObj=srcByKey[key]||sources[0];
    if(!sObj||!sObj.url)return h('span',{class:'muted'},fallbackLabel||'—');
    const lbl=isAr?(sObj.label_ar||sObj.label_en):(sObj.label_en||sObj.label_ar);
    return h('a',{
      href:sObj.url,
      target:'_blank',
      rel:'noopener noreferrer',
      style:'color:var(--brand-emerald);font-weight:600;text-decoration:underline;word-break:break-word;'
    },lbl);
  };

  const mlClsDisp=isAr?(mlp.predicted_drought_class_ar||formatEnum(mlp.predicted_drought_class)):formatEnum(mlp.predicted_drought_class);
  const confStr=mlp.confidence!=null?`${Math.round(Number(mlp.confidence)*100)}%`:'—';

  const col1=isAr?'الطبقة التحليلية':'Analytical Layer';
  const col2=isAr?'ما توفره المواقع الخارجية (بيانات خام فقط)':'External Portals (Raw Data Only)';
  const col3=isAr?'مخرجات نموذج عين الأردن (FusionEnsemble ML + Agronomic AI)':'Jordan\'s Eye ML Output (FusionEnsemble + Agronomic AI)';
  const col4=isAr?'القيمة المضافة للنظام':'Why ML Is Needed';

  const rows=[
    [
      isAr?'التنبؤ الاستباقي بالجفاف (5 أيام قادمة)':'Proactive 5-Day Drought Forecast',
      h('div',{},
        h('div',{},isAr?`حرارة حالية: ${inp.Air_Temp_C ?? '—'} C · رطوبة: ${inp.Soil_Moisture_Pct ?? '—'}% (لحظي فقط)`:`Current Temp: ${inp.Air_Temp_C ?? '—'} C · SM: ${inp.Soil_Moisture_Pct ?? '—'}% (instant only)`),
        mkSourceLink('open_meteo','Open-Meteo Live API')
      ),
      isAr?`تصنيف ${mlClsDisp} (ثقة ${confStr}) عبر CatBoost + LightGBM + ExtraTrees`:`${mlClsDisp} (${confStr} confidence) via CatBoost + LightGBM + ExtraTrees`,
      isAr?'المواقع الخارجية تعرض الطقس اللحظي فقط ولا تتنبأ بالإجهاد المائي القادم لـ 5 أيام.':'External sites show current weather only and do not forecast 5-day agricultural drought stress.'
    ],
    [
      isAr?'التحليل الطيفي الدقيق داخل حدود المزرعة (10م × 10م)':'Sub-Field Spectral Analysis (10m x 10m)',
      h('div',{},
        h('div',{},isAr?`صور أقمار خام بدون معايرة طيفية (NDVI: ${inp.NDVI ?? '—'})`:`Raw satellite imagery without crop calibration (NDVI: ${inp.NDVI ?? '—'})`),
        mkSourceLink('sentinel_2','Copernicus Sentinel-2 Browser')
      ),
      isAr?`تحليل 10م × 10م داخل مضلع المزرعة (NDVI: ${fvars.NDVI ?? inp.NDVI ?? '—'} · VCI: ${fvars.VCI ?? inp.VCI ?? '—'}%)`:`10m x 10m farm-polygon breakdown (NDVI: ${fvars.NDVI ?? inp.NDVI ?? '—'} · VCI: ${fvars.VCI ?? inp.VCI ?? '—'}%)`,
      isAr?'تحديد بؤر الإجهاد المائي بدقة 10م × 10م داخل حدود المزرعة بدلاً من متوسط إقليمي عام.':'Pinpoints sub-field stress hotspots at 10m resolution inside your exact boundary.'
    ],
    [
      isAr?'وصفة الري المخصصة للمحصول والتربة':'Crop & Soil Irrigation Prescription',
      h('div',{},
        h('div',{},isAr?`معادلة عامة فقط (ET0: ${ref.et0_mm ?? inp.ET0_mm ?? '—'} ملم/يوم)`:`General formula only (ET0: ${ref.et0_mm ?? inp.ET0_mm ?? '—'} mm/day)`),
        mkSourceLink('fao_56','FAO-56 Standard')
      ),
      isAr?`${recWaterNum ?? 0} م³/دونم (الإجمالي ${totalM3} م³ لمحصول ${cropDisp} بمساحة ${areaVal} دونم)`:`${recWaterNum ?? 0} m3/dunum (Total ${totalM3} m3 for ${cropDisp}, ${areaVal} dunums)`,
      isAr?`تحويل القراءات الخام تلقائياً إلى كمية ري دقيقة لمحصول ${cropDisp} وتربة ${soilDisp}.`:`Automatically translates raw ET0 into exact m3 volume for ${cropDisp} on ${soilDisp}.`
    ],
    [
      isAr?'الموثوقية المناخية ومدخلات الرصد الحية':'Climate Reliability & Live Telemetry',
      h('div',{},
        h('div',{},isAr?`ميزان مائي خام P-ET0: ${ref.climatic_water_balance_mm ?? '—'} ملم/يوم`:`Raw P-ET0 balance: ${ref.climatic_water_balance_mm ?? '—'} mm/day`),
        mkSourceLink('mwi_narc','MWI / NARC')
      ),
      isAr?`تقييم متوازن يدمج رطوبة التربة الحية (${ref.soil_moisture_pct ?? inp.Soil_Moisture_Pct ?? '—'}%) مع قواعد الهيدرولوجيا`:`Balanced verdict fusing live soil moisture (${ref.soil_moisture_pct ?? inp.Soil_Moisture_Pct ?? '—'}%) with hydrological rules`,
      isAr?'يمنع الإنذارات الكاذبة شتاءً ويدمج الرصد الأرضي والفضائي في قرار تنفيذي واحد.':'Prevents false winter drought alerts by fusing physical soil moisture with satellite indices.'
    ]
  ];

  return h('div',{class:'je-global-ml-wrap',style:'border:1px solid rgba(16,185,129,0.30);border-radius:10px;padding:12px;background:rgba(16,185,129,0.04);'},
    h('div',{style:'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;'},
      h('strong',{style:'font-size:0.88rem;color:var(--text-primary);'},isAr?'جدول التحقق من المصادر والقيمة المضافة لنموذج الذكاء الاصطناعي':'Source Verification & ML Value-Add Comparison'),
      h('span',{class:'mono-badge emerald',style:'font-size:0.75rem;'},genAudit.agreement_verdict||'VERIFIED')
    ),
    h('div',{style:'overflow-x:auto;'},
      h('table',{class:'je-compare-table',style:'width:100%;border-collapse:collapse;font-size:0.8rem;'},
        h('thead',{},
          h('tr',{style:'border-bottom:1px solid var(--border-hairline);text-align:'+(isAr?'right':'left')+';'},
            h('th',{style:'padding:6px 8px;color:var(--text-secondary);'},col1),
            h('th',{style:'padding:6px 8px;color:var(--text-primary);'},col2),
            h('th',{style:'padding:6px 8px;color:var(--brand-emerald);'},col3),
            h('th',{style:'padding:6px 8px;color:var(--text-secondary);'},col4)
          )
        ),
        h('tbody',{},
          ...rows.map(r=>h('tr',{style:'border-bottom:1px solid var(--border-hairline);vertical-align:top;'},
            h('td',{style:'padding:8px;font-weight:600;'},r[0]),
            h('td',{style:'padding:8px;'},r[1]),
            h('td',{style:'padding:8px;font-weight:500;'},r[2]),
            h('td',{style:'padding:8px;color:var(--text-secondary);'},r[3])
          ))
        )
      )
    )
  );
}

function reportsPanel(id, titleKey, getActiveFarmFn){
  const sec=panel(id||'reports', titleKey||'nav_reports', async()=>{
    const isAr=I18N.lang==='ar';
    let active=getActiveFarm()||(typeof getActiveFarmFn==='function'?getActiveFarmFn():null)||window._jeActiveFarm||null;

    // Auto-resolve active farm from API if not yet loaded in memory
    if(!active||!active.farm_id){
      try{
        const rawFarms=await API.get(API.EP.farms);
        const fList=API.list(rawFarms);
        if(fList.length){
          const savedId=localStorage.getItem('je_active_farm_id');
          const found=fList.find(f=>String(f.farm_id)===String(savedId))||fList[0];
          active=setActiveFarm(found,{skipMap:true,silent:true});
        }
      }catch(_){}
    }

    let verdictData=window._lastDroughtVerdict||null;
    const activeCoords=active&&active.center_lat!=null&&active.center_lon!=null;
    const verdictMatchesFarm=verdictData&&active&&String(verdictData.farm_id||'')===String(active.farm_id||'');

    if((!verdictData||!verdictData.ml_generalization_audit||(active&&!verdictMatchesFarm))&&activeCoords){
      try{
        verdictData=await API.post(API.EP.satellite_analyze,{
          lat:Number(active.center_lat),
          lon:Number(active.center_lon),
          farm_id:active.farm_id
        });
        window._lastDroughtVerdict=verdictData;
      }catch(_){}
    }

    let pxRows=[];
    let farmTeleMeta=null;
    if(active&&active.farm_id){
      try{
        farmTeleMeta=await API.get('/api/farms/'+API.enc(active.farm_id)+'/telemetry');
        pxRows=API.list((farmTeleMeta&&farmTeleMeta.telemetry)||[]);
      }catch(_){
        try{pxRows=API.list(await API.get(API.EP.pixels,{farm_id:active.farm_id}));}catch(__){}
      }
    }

    // Guarantee current live 2026 observation row when DB has 0 historical rows
    if(!pxRows.length&&verdictData){
      const fv=verdictData.forecasted_variables||{};
      pxRows=[{
        date:verdictData.observed_at_local||verdictData.observed_at_utc||new Date().toISOString().slice(0,16).replace('T',' '),
        vci:fv.VCI,
        ndvi:fv.NDVI,
        ndwi:fv.NDWI,
        soil_moisture:fv.Soil_Moisture,
        temperature:fv.Temperature,
        et0_fao:verdictData.evapotranspiration_et0,
        recommended_water_m3_per_dunum:verdictData.recommended_water_m3_per_dunum,
        drought_risk_class:verdictData.predicted_drought_class
      }];
    }

    const activeHeader=active?h('div',{class:'card-craft',style:'border-color:var(--brand-emerald);background:rgba(16,185,129,0.06);'},
      h('div',{style:'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;'},
        h('strong',{style:'font-size:0.95rem;color:var(--brand-emerald);'},
          (isAr?'المزرعة: ':'Farm: ')+`${fmt(active.farm_name)} — ${formatEnum(active.crop_type||'Tomato')} — ${fmt(active.area_dunums||10)} ${isAr?'دونم':'dunums'}`
        ),
        verdictData&&verdictData.observed_at_local?h('span',{class:'mono-badge',dir:'ltr',style:'font-size:0.74rem;'},verdictData.observed_at_local):null
      )
    ):null;

    const compNode=buildGlobalComparisonTable(verdictData, active);
    const compCard=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'جدول التحقق من المصادر والقيمة المضافة لنموذج الذكاء الاصطناعي':'Source Verification & ML Value-Add Comparison'),
        verdictData&&verdictData.observed_at_local?h('span',{class:'mono-badge',dir:'ltr',style:'font-size:0.74rem;'},verdictData.observed_at_local):null
      ),
      compNode||empty(isAr?'لا توجد بيانات تحليلية متاحة حالياً.':'No analysis data available yet.')
    );

    const histCard=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'سجل قراءات الأقمار الصناعية والتقييمات للمزرعة':'Farm Satellite Telemetry & Evaluation History'),
        active?h('span',{class:'mono-badge emerald',style:'font-size:0.74rem;'},fmt(active.farm_name)):null
      ),
      pxRows.length?table([
        {key:'date',label:t('date'),render:r=>fmt(String(pick(r,'date','observed_at','timestamp')||'').slice(0,16).replace('T',' '))},
        {key:'vci',label:'VCI',render:r=>fmt(r.vci)+'%'},
        {key:'ndvi',label:'NDVI'},
        {key:'ndwi',label:'NDWI'},
        {key:'soil_moisture',label:t('soil_moisture'),render:r=>r.soil_moisture!=null?Math.round(Number(r.soil_moisture)<=1?Number(r.soil_moisture)*100:Number(r.soil_moisture))+'%':'—'},
        {key:'temperature',label:t('temperature'),render:r=>fmt(r.temperature)+' C'},
        {key:'et0_fao',label:'ET0'},
        {key:'recommended_water_m3_per_dunum',label:isAr?'توصية الري':'Irrigation',render:r=>r.recommended_water_m3_per_dunum!=null?`${r.recommended_water_m3_per_dunum} m3`:'—'},
        {key:'drought_risk_class',label:t('status'),render:r=>h('span',{style:'white-space:nowrap;'},formatEnum(pick(r,'drought_risk_class','drought_risk_level')))}
      ],pxRows):empty(t('no_telemetry'))
    );

    const audit=verdictData&&verdictData.ml_audit?verdictData.ml_audit:null;
    const stamp=verdictData&&verdictData.evaluation_stamp?verdictData.evaluation_stamp:null;
    const provCard=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'تقرير تقييم المزرعة والتدقيق العلمي':'Farm Evaluation & Scientific Provenance Summary'),
        stamp&&stamp.company_name?h('span',{class:'mono-badge emerald',style:'font-size:0.74rem;'},stamp.company_name):null
      ),
      h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;font-size:0.84rem;'},
        h('div',{},h('strong',{},isAr?'النموذج المستخدم: ':'Model Engine: '),h('span',{},(audit&&audit.model_name)||'FusionEnsemble (CatBoost + LightGBM + ExtraTrees)')),
        h('div',{},h('strong',{},isAr?'حالة التدقيق: ':'Audit Status: '),h('span',{},(audit&&audit.ml_status)||'VERIFIED ML INFERENCE')),
        h('div',{},h('strong',{},isAr?'مصدر القياس: ':'Telemetry Source: '),h('span',{},(verdictData&&verdictData.telemetry_source)||'Open-Meteo Live + 2026 Satellite')),
        stamp&&stamp.evaluated_by_name?h('div',{},h('strong',{},isAr?'الجهة المقيمة: ':'Evaluated By: '),h('span',{},`${stamp.evaluated_by_name}${stamp.company_name?' — '+stamp.company_name:''}`)):null
      )
    );

    return [activeHeader, compCard, histCard, provCard].filter(Boolean);
  });

  window.addEventListener('je:farm-changed',()=>{
    if(window._activeTabId===(id||'reports'))sec.reload();
  });
  window.addEventListener('je:tab-activated',ev=>{
    if(ev&&ev.detail&&ev.detail.id===(id||'reports'))sec.reload();
  });
  return sec;
}

// ---- Live Drought Verdict Banner Renderer ----
function renderDroughtVerdict(data){
  window._lastDroughtVerdict=data;
  if(data&&data.ml_audit)recordAuditRun('satellite_location',data.ml_audit);
  const container=document.getElementById('drought-verdict-container');
  if(!container||!data)return;
  if(window._activeTabId && !isDroughtBannerAllowedForTab(window._activeTabId)){
    container.style.display='none';
  }else{
    container.style.display='';
  }
  const isAr=I18N.lang==='ar';
  const isDrought=Boolean(data.has_drought);
  const statusText=isAr
    ?(data.drought_status_ar||t(isDrought?'drought_warning_banner':'drought_stable_banner'))
    :(data.drought_status_en||formatEnum(data.drought_status)||t(isDrought?'drought_warning_banner':'drought_stable_banner'));
  const statusBadge=h('div',{class:'verdict-status-badge '+(isDrought?'drought-warning':'drought-stable')},
    h('span',{class:'status-dot '+(isDrought?'status-dot-critical':'status-dot-optimal')}),
    h('span',{},statusText)
  );

  const fvars=data.forecasted_variables||{};
  const ovars=data.observed_variables||{};
  const fNdvi=document.getElementById('float-tele-ndvi');
  const fVci=document.getElementById('float-tele-vci');
  const fMoist=document.getElementById('float-tele-moisture');
  const fTemp=document.getElementById('float-tele-temp');
  if(fNdvi&&fvars.NDVI!=null)fNdvi.textContent=fvars.NDVI;
  if(fVci&&fvars.VCI!=null)fVci.textContent=fvars.VCI+'%';
  if(fMoist&&fvars.Soil_Moisture!=null)fMoist.textContent=Math.round(Number(fvars.Soil_Moisture)<=1?Number(fvars.Soil_Moisture)*100:Number(fvars.Soil_Moisture))+'%';
  if(fTemp&&(ovars.Temperature!=null||fvars.Temperature!=null||fvars.LST!=null))fTemp.textContent=(ovars.Temperature!=null?ovars.Temperature:(fvars.Temperature!=null?fvars.Temperature:fvars.LST))+' °C';
  const airTempVal=ovars.Temperature!=null?ovars.Temperature:fvars.Temperature;
  const smPctNum=fvars.Soil_Moisture!=null?Math.round(Number(fvars.Soil_Moisture)<=1?Number(fvars.Soil_Moisture)*100:Number(fvars.Soil_Moisture)):null;
  const recWaterNum=data.recommended_water_m3_per_dunum!=null?Number(data.recommended_water_m3_per_dunum):null;

  const kpis=[
    {label:t('vci_label'),val:(fvars.VCI!=null?fvars.VCI+'%':'—')},
    {label:t('ndvi_label'),val:(fvars.NDVI!=null?fvars.NDVI:'—')},
    {label:t('ndwi_label'),val:(fvars.NDWI!=null?fvars.NDWI:'—')},
    {label:t('soil_moisture'),val:(smPctNum!=null?smPctNum+'%':'—')},
    {label:t('temperature')+(isAr?' (الهواء)':' (Air)'),val:(airTempVal!=null?airTempVal+' °C':'—')},
    {label:t('temperature')+' (LST)',val:(fvars.LST!=null?fvars.LST+' °C':'—')},
    {label:t('et0_label'),val:(data.evapotranspiration_et0!=null?data.evapotranspiration_et0+(isAr?' مم':' mm'):'—')},
    {label:t('irrigation_need'),val:(recWaterNum!=null?recWaterNum+(isAr?' م³/دونم':' m3/dunum'):'—')}
  ];

  const obsLocal=data.observed_at_local||data.observed_at_utc||'';
  const coordsObj=data.resolved_coordinates||(data.lat!=null&&data.lon!=null?{lat:data.lat,lon:data.lon}:null);
  const coordsStr=coordsObj?`${Number(coordsObj.lat).toFixed(4)}, ${Number(coordsObj.lon).toFixed(4)}`:'';
  const srcBadge=data.telemetry_source||'Open-Meteo Live Global Telemetry + Real-Time 2026 Satellite Imagery';
  const isOutsideJordan=Boolean(data.is_outside_jordan);
  const countryLabel=data.country_name||(data.region_ar||data.region||'');
  const genAudit=data.ml_generalization_audit||null;

  const scopePillText=isOutsideJordan
    ?(isAr?`خارج الأردن: ${countryLabel}`:`Outside Jordan: ${countryLabel}`)
    :(isAr?'داخل الأردن':'Inside Jordan');
  const compactStatusText=(!isDrought||recWaterNum===0)
    ?(isAr?'حالة مستقرة — لا حاجة للري اليوم':'Stable — No Irrigation Today')
    :(isAr?`تحتاج ري اليوم: ${recWaterNum} م³/دونم`:`Irrigate Today: ${recWaterNum} m3/dunum`);
  const compactStatusBadge=h('div',{class:'verdict-status-badge '+(isDrought&&recWaterNum>0?'drought-warning':'drought-stable')},
    h('span',{class:'status-dot '+(isDrought&&recWaterNum>0?'status-dot-critical':'status-dot-optimal')}),
    h('span',{},compactStatusText)
  );

  const regionDisp=isAr?(data.region_ar||formatEnum(data.region||'Global_Location')):(formatEnum(data.region||data.region_ar||'Global_Location'));
  const shortAction=isAr
    ?(recWaterNum===0
      ?`القرار المباشر: لا حاجة للري حالياً — رطوبة التربة كافية (${smPctNum ?? '—'}%).`
      :`القرار المباشر: اروِ بمقدار ${recWaterNum ?? '—'} م³/دونم صباحاً.`)
    :(recWaterNum===0
      ?`Direct Decision: No irrigation needed — adequate soil moisture (${smPctNum ?? '—'}%).`
      :`Direct Decision: Irrigate ${recWaterNum ?? '—'} m3/dunum in the early morning.`);
  const irrigDisplay=recWaterNum!=null
    ?(isAr?`${recWaterNum} م³/دونم (${recWaterNum} L/m²)`:`${recWaterNum} m3/dunum (${recWaterNum} L/m²)`)
    :'—';
  const sessRole=(window.Auth&&window.Auth.get&&window.Auth.get())?window.Auth.get().role:'';
  const isResearcherView=sessRole==='researcher'||(window.location&&String(window.location.pathname||'').includes('researcher'));
  const comparisonNode=buildGlobalComparisonTable(data);

  const stampCompany=(data.evaluation_stamp&&data.evaluation_stamp.company_name)?String(data.evaluation_stamp.company_name):'';
  const openReportsBtn=h('button',{
    type:'button',
    class:'ghost',
    style:'margin-top:8px;padding:6px 12px;font-size:0.82rem;font-weight:600;border-color:var(--brand-emerald);color:var(--brand-emerald);',
    on:{click:()=>selectTab(document.getElementById('rail-item-reports')?'reports':'sci_reports')}
  },t('open_full_report_btn',isAr?'فتح التقرير الكامل في خانة التقارير':'Open Full Report in Reports Tab'));

  const card=h('article',{class:'drought-verdict-card je-farmer-result-card '+(isDrought&&recWaterNum>0?'has-drought':''),role:'region','aria-live':'polite','aria-label':t('drought_verdict_title')},
    h('header',{class:'drought-verdict-header'},
      h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
        h('h3',{style:'margin:0;font-size:1.1rem;color:var(--text-primary);'},regionDisp),
        h('span',{class:'mono-badge '+(isOutsideJordan?'amber':'emerald'),style:'font-size:0.74rem;'},scopePillText),
        stampCompany?h('span',{class:'mono-badge',style:'font-size:0.74rem;'},stampCompany):null
      ),
      compactStatusBadge
    ),
    h('div',{class:'je-kpi-strip'},
      h('div',{class:'je-kpi-highlight'},
        h('span',{class:'je-kpi-label'},t('soil_moisture')),
        h('strong',{class:'je-kpi-value-lg',dir:'ltr'},smPctNum!=null?smPctNum+'%':'—')
      ),
      h('div',{class:'je-kpi-highlight'},
        h('span',{class:'je-kpi-label'},t('ndvi_label')),
        h('strong',{class:'je-kpi-value-lg',dir:'ltr'},fvars.NDVI!=null?String(fvars.NDVI):'—')
      ),
      h('div',{class:'je-kpi-highlight'},
        h('span',{class:'je-kpi-label'},isAr?'الري المطلوب اليوم':'Irrigation Today'),
        h('strong',{class:'je-kpi-value-lg',dir:'ltr',style:'font-size:1.1rem;'},irrigDisplay)
      )
    ),
    h('div',{class:'je-direct-action-box'},
      h('p',{class:'je-action-line',style:'margin:0;'},shortAction)
    ),
    isResearcherView?comparisonNode:openReportsBtn
  );

  container.replaceChildren(card);
  container.scrollIntoView({behavior:'smooth',block:'nearest'});
}

// ---- Tab Switching Engine ----
function selectTab(id){
  window._activeTabId=id;
  // Show top satellite drought banner ONLY on allowed tabs (my_farms & advisory/irrigation, etc.)
  const verdictContainer=document.getElementById('drought-verdict-container');
  if(verdictContainer){
    verdictContainer.style.display=isDroughtBannerAllowedForTab(id)?'':'none';
  }
  // Update Rail items
  document.querySelectorAll('.rail-item').forEach(el=>{
    el.classList.toggle('active',el.id==='rail-item-'+id);
  });
  // Update Drawer tab buttons
  document.querySelectorAll('.drawer-tab-btn').forEach(el=>{
    el.classList.toggle('active',el.id==='drawer-tab-'+id);
  });
  // Update Drawer sections
  const body=document.getElementById('drawer-body');
  if(body){
    const sections=Array.from(body.children);
    sections.forEach(sec=>{
      if(sec.id===id||sec.id==='t-'+id){
        sec.style.display='flex';
        sec.scrollIntoView({behavior:'smooth',block:'start'});
      }else{
        sec.style.display='none';
      }
    });
  }
  // Update Context Titles
  const railItem=document.getElementById('rail-item-'+id);
  const tabBtn=document.getElementById('drawer-tab-'+id);
  const titleText=(railItem?railItem.textContent.trim():(tabBtn?tabBtn.textContent.trim():id));
  const tEl=document.getElementById('drawer-title-text');
  if(tEl)tEl.textContent=titleText;
  const cEl=document.getElementById('active-context-crumb');
  if(cEl)cEl.textContent=titleText;

  // Map visibility: visible on primary, map-linked, and multi-zone tabs; hidden on secondary full-width tabs
  const workbench=document.getElementById('openai-workbench');
  const railItems=document.querySelectorAll('.rail-item');
  const isFirstTab=(railItems.length>0&&railItems[0].id==='rail-item-'+id);
  const isOverview=(isFirstTab||id==='farms'||id==='my_farms'||id==='zones'||id==='compare'||id==='forecast'||id==='reports'||id==='queue'||id==='overview'||id==='telemetry'||id==='infra');
  if(workbench){
    if(isOverview){
      workbench.classList.remove('map-hidden');
      if(window.appMap&&window.appMap.map){
        requestAnimationFrame(()=>window.appMap.map.invalidateSize({animate:false}));
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),60);
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),220);
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),450);
      }
    }else{
      workbench.classList.add('map-hidden');
    }
  }

  // Hide any active hover tooltip and refresh tooltips on tab switch
  if(window.Tooltips){
    if(window.Tooltips.hide)window.Tooltips.hide();
    window.Tooltips.bind();
  }
  window.dispatchEvent(new CustomEvent('je:tab-activated',{detail:{id}}));
}

let _overpassCountdownTimer=null;
function _stopOverpassCountdown(){
  if(_overpassCountdownTimer){
    clearInterval(_overpassCountdownTimer);
    _overpassCountdownTimer=null;
  }
}
function _formatLiveCountdown(sec,isAr){
  const s=Math.max(0,Math.floor(sec));
  if(s===0)return isAr?'المرور نشط الآن':'Pass Active Now';
  const d=Math.floor(s/86400);
  const hPart=Math.floor((s%86400)/3600);
  const mPart=Math.floor((s%3600)/60);
  const sPart=s%60;
  const pad=n=>String(n).padStart(2,'0');
  if(d>0)return isAr?`${d} يوم و ${pad(hPart)}:${pad(mPart)}:${pad(sPart)}`:`${d}d ${pad(hPart)}:${pad(mPart)}:${pad(sPart)}`;
  return `${pad(hPart)}:${pad(mPart)}:${pad(sPart)}`;
}

function _computeCentroidFromBoundary(raw){
  try{
    let pts=null;
    if(Array.isArray(raw)&&raw.length>=3){
      pts=raw.map(p=>Array.isArray(p)?[Number(p[0]),Number(p[1])]:[Number(p.lat),Number(p.lon)]);
    }else if(typeof raw==='string'&&raw.trim()){
      const parsed=JSON.parse(raw);
      if(Array.isArray(parsed)&&parsed.length>=3){
        pts=parsed.map(p=>Array.isArray(p)?[Number(p[0]),Number(p[1])]:[Number(p.lat),Number(p.lon)]);
      }else if(parsed&&parsed.type==='Polygon'&&Array.isArray(parsed.coordinates)&&Array.isArray(parsed.coordinates[0])){
        pts=parsed.coordinates[0].map(c=>[Number(c[1]),Number(c[0])]);
      }else if(parsed&&parsed.geometry&&parsed.geometry.type==='Polygon'&&Array.isArray(parsed.geometry.coordinates)&&Array.isArray(parsed.geometry.coordinates[0])){
        pts=parsed.geometry.coordinates[0].map(c=>[Number(c[1]),Number(c[0])]);
      }
    }else if(raw&&typeof raw==='object'&&raw.coordinates&&Array.isArray(raw.coordinates[0])){
      pts=raw.coordinates[0].map(c=>[Number(c[1]),Number(c[0])]);
    }
    if(pts&&pts.length>=3){
      const valid=pts.filter(p=>Number.isFinite(p[0])&&Number.isFinite(p[1]));
      if(valid.length>=3){
        const lat=valid.reduce((a,p)=>a+p[0],0)/valid.length;
        const lon=valid.reduce((a,p)=>a+p[1],0)/valid.length;
        return [Number(lat.toFixed(6)),Number(lon.toFixed(6))];
      }
    }
  }catch(_){}
  return null;
}

function syncMapCoordInputs(lat, lon){
  if(lat==null||lon==null)return;
  const latN=Number(lat),lonN=Number(lon);
  if(!Number.isFinite(latN)||!Number.isFinite(lonN))return;
  const latStr=latN.toFixed(6),lonStr=lonN.toFixed(6);
  ['lat-input','map-top-lat-input'].forEach(id=>{const el=document.getElementById(id);if(el)el.value=latStr;});
  ['lon-input','map-top-lon-input'].forEach(id=>{const el=document.getElementById(id);if(el)el.value=lonStr;});
  document.querySelectorAll('input[name="lat"]').forEach(el=>{el.value=latStr;});
  document.querySelectorAll('input[name="lon"]').forEach(el=>{el.value=lonStr;});
}

function openFarmStatusModal(farmIdOrOpts, coords){
  _stopOverpassCountdown();
  let backdrop=document.getElementById('farm-status-modal-backdrop');
  if(!backdrop){
    backdrop=h('div',{id:'farm-status-modal-backdrop',class:'farm-status-modal-backdrop'});
    document.body.appendChild(backdrop);
  }
  const closeModal=()=>{
    _stopOverpassCountdown();
    backdrop.classList.remove('active');
  };
  const isAr=I18N.lang==='ar';
  backdrop.replaceChildren(
    h('div',{class:'farm-status-modal-card'},
      h('div',{style:'display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;'},
        h('h3',{style:'margin:0;font-size:1.1rem;color:var(--brand-emerald);'},t('farm_status_modal_title')),
        h('button',{type:'button',class:'ghost',style:'font-size:1.2rem;padding:2px 8px;',on:{click:closeModal}},'×')
      ),
      h('p',{class:'muted',style:'font-size:0.85rem;'},t('farm_status_loading'))
    )
  );
  backdrop.classList.add('active');

  // 1. Always read central active farm state first
  const activeFarm=getActiveFarm();
  let resolvedFarmId=null;
  let resolvedLat=null;
  let resolvedLon=null;

  const cleanFid=v=>{
    if(v==null)return null;
    const s=String(v).trim();
    if(!s||s==='default'||s==='null'||s==='undefined')return null;
    return s;
  };

  if(farmIdOrOpts&&typeof farmIdOrOpts==='object'&&!Array.isArray(farmIdOrOpts)){
    resolvedFarmId=cleanFid(farmIdOrOpts.farm_id||farmIdOrOpts.farmId);
    if(farmIdOrOpts.lat!=null&&Number.isFinite(Number(farmIdOrOpts.lat)))resolvedLat=Number(farmIdOrOpts.lat);
    if(farmIdOrOpts.lon!=null&&Number.isFinite(Number(farmIdOrOpts.lon)))resolvedLon=Number(farmIdOrOpts.lon);
  }else{
    resolvedFarmId=cleanFid(farmIdOrOpts);
    if(Array.isArray(coords)&&coords.length>=2){
      if(Number.isFinite(Number(coords[0])))resolvedLat=Number(coords[0]);
      if(Number.isFinite(Number(coords[1])))resolvedLon=Number(coords[1]);
    }else if(coords&&typeof coords==='object'){
      if(coords.lat!=null&&Number.isFinite(Number(coords.lat)))resolvedLat=Number(coords.lat);
      if(coords.lon!=null&&Number.isFinite(Number(coords.lon)))resolvedLon=Number(coords.lon);
    }
  }

  // 2. Fallback to UI.getActiveFarm() / localStorage
  if(!resolvedFarmId){
    resolvedFarmId=cleanFid(activeFarm&&activeFarm.farm_id)||cleanFid(localStorage.getItem('je_active_farm_id'));
  }
  if((resolvedLat==null||resolvedLon==null)&&activeFarm){
    if(activeFarm.center_lat!=null&&activeFarm.center_lon!=null&&Number.isFinite(Number(activeFarm.center_lat))&&Number.isFinite(Number(activeFarm.center_lon))){
      resolvedLat=Number(activeFarm.center_lat);
      resolvedLon=Number(activeFarm.center_lon);
    }else if(activeFarm.boundary_coords||activeFarm.boundary_geojson){
      const c=_computeCentroidFromBoundary(activeFarm.boundary_coords||activeFarm.boundary_geojson);
      if(c){resolvedLat=c[0];resolvedLon=c[1];}
    }
  }

  // 3. Active MapEngine selection or Leaflet map center
  if((resolvedLat==null||resolvedLon==null)&&window.appMap){
    if(typeof window.appMap.getCurrentSelection==='function'){
      const sel=window.appMap.getCurrentSelection();
      if(sel&&Number.isFinite(Number(sel.lat))&&Number.isFinite(Number(sel.lon))){
        resolvedLat=Number(sel.lat);
        resolvedLon=Number(sel.lon);
      }
    }else if(window.appMap.map&&typeof window.appMap.map.getCenter==='function'){
      const mc=window.appMap.map.getCenter();
      if(mc&&Number.isFinite(Number(mc.lat))&&Number.isFinite(Number(mc.lng))){
        resolvedLat=Number(mc.lat.toFixed(6));
        resolvedLon=Number(mc.lng.toFixed(6));
      }
    }
  }

  // 4. Visible coordinate inputs (#lat-input, #lon-input, #map-top-lat-input, #map-top-lon-input)
  if(resolvedLat==null||resolvedLon==null){
    const latEl=document.getElementById('lat-input')||document.getElementById('map-top-lat-input')||document.querySelector('input[name="lat"]');
    const lonEl=document.getElementById('lon-input')||document.getElementById('map-top-lon-input')||document.querySelector('input[name="lon"]');
    if(latEl&&lonEl&&latEl.value!==''&&lonEl.value!==''){
      const lv=Number(latEl.value);
      const lo=Number(lonEl.value);
      if(Number.isFinite(lv)&&Number.isFinite(lo)){
        resolvedLat=lv;
        resolvedLon=lo;
      }
    }
  }

  const query={_t:Date.now()};
  if(resolvedFarmId)query.farm_id=resolvedFarmId;
  if(resolvedLat!=null&&resolvedLon!=null){
    query.lat=resolvedLat;
    query.lon=resolvedLon;
  }

  const reqPromise=API.get(API.EP.farm_status||'/api/satellite/farm-status',query);

  reqPromise.then(res=>{
    const tele=res.telemetry||{};
    const solar=res.solar_direction||{};
    const over=res.satellite_overpass||{};
    const regionStr=isAr?(res.region_ar||formatEnum(res.region||'Global_Location')):formatEnum(res.region||res.region_ar||'Global_Location');
    const modalObs=res.observed_at_local||res.observed_at_utc||'';
    const modalCoords=(res.center_lat!=null&&res.center_lon!=null)?`${Number(res.center_lat).toFixed(4)}, ${Number(res.center_lon).toFixed(4)}`:'';

    const modalFarmName=res.farm_name||(activeFarm&&activeFarm.farm_name)||t('active_farm_fallback');
    const modalLoc=(res.is_outside_jordan&&res.country_name)
      ?`${res.country_name}${res.locality_name?' — '+res.locality_name:''}`
      :regionStr;

    backdrop.replaceChildren(
      h('div',{class:'farm-status-modal-card'},
        h('div',{style:'display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid var(--border-hairline);padding-bottom:10px;margin-bottom:14px;'},
          h('div',{},
            h('h3',{style:'margin:0;font-size:1.15rem;color:var(--brand-emerald);'},(isAr?'حالة المزرعة والمدار — ':'Farm Status & Orbit — ')+modalFarmName),
            h('span',{style:'font-size:0.78rem;color:var(--text-primary);font-weight:600;display:block;margin-top:3px;'},`${modalLoc} · ${formatEnum(res.crop_type||'Tomato')} · ${fmt(res.area_dunums||10)} ${isAr?'دونم':'dunums'}`),
            (modalObs||modalCoords)?h('span',{style:'font-size:0.75rem;color:var(--text-secondary);display:block;margin-top:4px;font-family:monospace;'},(modalObs?(isAr?'تاريخ ووقت الرصد اللحظي: ':'Live Observation Timestamp: ')+modalObs:'')+(modalCoords?' · '+modalCoords:'')):null
          ),
          h('button',{type:'button',class:'ghost',style:'font-size:1.2rem;padding:2px 8px;',on:{click:closeModal}},'×')
        ),
        h('h4',{style:'font-size:0.85rem;margin:0 0 6px 0;color:var(--text-secondary);'},t('physical_metrics_title')),
        h('div',{class:'farm-status-grid'},
          h('div',{class:'status-pill-box','data-metric':'temperature'},
            h('div',{class:'status-pill-label'},t('temperature')),
            h('div',{class:'status-pill-val'},tele.temperature_c+' °C')
          ),
          h('div',{class:'status-pill-box','data-metric':'rainfall'},
            h('div',{class:'status-pill-label'},t('rainfall')),
            h('div',{class:'status-pill-val'},tele.rainfall_mm+(isAr?' ملم':' mm'))
          ),
          h('div',{class:'status-pill-box','data-metric':'et0'},
            h('div',{class:'status-pill-label'},t('et0_label')),
            h('div',{class:'status-pill-val'},tele.evapotranspiration_et0_mm_day+(isAr?' ملم/يوم':' mm/day'))
          ),
          h('div',{class:'status-pill-box','data-metric':'soil_moisture'},
            h('div',{class:'status-pill-label'},t('soil_moisture')),
            h('div',{class:'status-pill-val'},tele.soil_moisture_pct+'%')
          ),
          h('div',{class:'status-pill-box','data-metric':'vci'},
            h('div',{class:'status-pill-label'},t('vci_label')),
            h('div',{class:'status-pill-val'},tele.vci+'%')
          ),
          h('div',{class:'status-pill-box','data-metric':'ndvi'},
            h('div',{class:'status-pill-label'},t('ndvi_label')),
            h('div',{class:'status-pill-val'},tele.ndvi)
          )
        ),
        h('div',{class:'astro-section'},
          h('div',{style:'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;'},
            h('strong',{style:'font-size:0.86rem;color:var(--brand-emerald);'},t('solar_section_title')),
            h('span',{class:'mono-badge emerald'},solar.is_daylight?t('solar_daylight'):t('solar_night'))
          ),
          h('div',{style:'display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:0.82rem;'},
            h('div',{},
              h('span',{style:'color:var(--text-muted);display:block;'},t('solar_azimuth_lbl')),
              h('strong',{style:'font-size:0.95rem;color:var(--text-primary);'},(isAr?solar.compass_full_ar:(solar.compass_full_en||solar.compass_full_ar))||'—')
            ),
            h('div',{},
              h('span',{style:'color:var(--text-muted);display:block;'},t('solar_elev_lbl')),
              h('strong',{style:'font-size:0.95rem;color:var(--text-primary);'},solar.solar_elevation_deg+'°')
            )
          )
        ),
        h('div',{class:'astro-section',style:'margin-top:10px;background:var(--bg-surface-subtle);'},
          h('div',{style:'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;'},
            h('strong',{style:'font-size:0.86rem;color:var(--text-primary);'},t('overpass_section_title')),
            h('span',{class:'mono-badge'},(isAr?over.pass_status_ar:(over.pass_status_en||t('overpass_scheduled')))||t('overpass_scheduled'))
          ),
          h('div',{style:'display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:0.82rem;'},
            h('div',{},
              h('span',{style:'color:var(--text-muted);display:block;'},t('overpass_window_lbl')),
              h('strong',{style:'color:var(--text-primary);'},over.overpass_window_local||'11:24 - 11:38')
            ),
            h('div',{},
              h('span',{style:'color:var(--text-muted);display:block;'},t('overpass_countdown_lbl')),
              h('strong',{id:'overpass-live-countdown',dir:'ltr',style:'color:var(--brand-emerald);font-family:var(--font-mono);'},
                over.seconds_remaining!=null?_formatLiveCountdown(over.seconds_remaining,isAr):((isAr?over.countdown_formatted_ar:(over.countdown_formatted_en||over.countdown_formatted_ar))||'—')
              )
            )
          )
        ),
        h('div',{style:'margin-top:16px;text-align:end;'},
          h('a',{href:'metrics-guide.html',class:'tooltip-guide-link',style:'margin-inline-end:16px;font-size:0.82rem;'},t('nav_metrics_guide')),
          h('button',{type:'button',class:'primary',style:'padding:6px 18px;',on:{click:closeModal}},t('close_btn'))
        )
      )
    );
    const liveEl=document.getElementById('overpass-live-countdown');
    if(liveEl && (over.next_pass_utc || over.seconds_remaining!=null)){
      const targetMs=over.next_pass_utc?Date.parse(over.next_pass_utc):(Date.now()+Number(over.seconds_remaining||0)*1000);
      const tick=()=>{
        if(!document.body.contains(liveEl)||!backdrop.classList.contains('active')){
          _stopOverpassCountdown();
          return;
        }
        const rem=Math.max(0,Math.floor((targetMs-Date.now())/1000));
        liveEl.textContent=_formatLiveCountdown(rem,isAr);
      };
      tick();
      _overpassCountdownTimer=setInterval(tick,1000);
    }
    if(window.Tooltips)window.Tooltips.bind(backdrop);
  }).catch(err=>{
    backdrop.replaceChildren(
      h('div',{class:'farm-status-modal-card'},
        h('h4',{style:'color:#DC2626;'},t('farm_status_error')),
        h('p',{},err.message||String(err)),
        h('button',{type:'button',class:'primary',on:{click:()=>backdrop.classList.remove('active')}},t('close_btn'))
      )
    );
  });
}

function setBreadcrumb(customContext){
  const cEl=document.getElementById('active-context-crumb');
  if(cEl&&customContext)cEl.textContent=customContext;
}

// ---- Application Boot Engine ----
function boot(role,nav,titleKey,build){
  const s=role?Auth.guard(role):Auth.get();
  if(role&&!s)return;
  if(role&&!localStorage.getItem('theme')){
    document.documentElement.dataset.theme='dark';
  }

  const render=()=>{
    try{
      I18N.apply();
      shell(role,nav);
    }catch(shellErr){
      console.error('Shell render error:', shellErr);
      const mainEl=document.getElementById('main');
      if(mainEl){
        mainEl.replaceChildren(h('div',{style:'padding:20px;color:#F87171;'},String(shellErr&&shellErr.message?shellErr.message:shellErr)));
      }
      return;
    }

    if(!role){
      // Landing page
      const main=document.getElementById('main');
      if(main)main.replaceChildren(h('div',{class:'wrap',style:'padding:20px;max-width:1200px;margin:0 auto;'},...build(s)));
      return;
    }

    // STEP 1: ALWAYS initialize and mount Satellite Map IMMEDIATELY inside try/catch (Non-Blocking)
    try{
      if(window.JordanEyeMap && !window.appMap){
        window.appMap=new window.JordanEyeMap('satellite-map',{
          allowDrawing:true
        });
      }
      if(window.appMap && window.appMap.map){
        setTimeout(()=>window.appMap.map.invalidateSize(),50);
        setTimeout(()=>window.appMap.map.invalidateSize(),250);
        setTimeout(()=>window.appMap.map.invalidateSize(),750);
      }
    }catch(mapErr){
      console.warn('Map initialization notice:', mapErr);
    }

    // STEP 2: Render Post-login Dashboard Panels into Drawer
    const drawerBody=document.getElementById('drawer-body');
    if(!drawerBody)return;

    try{
      const panels=[].concat(build(s)).filter(Boolean);
      drawerBody.replaceChildren(...panels);
    }catch(buildErr){
      console.error('Error building drawer panels:', buildErr);
      drawerBody.replaceChildren(
        h('div',{class:'card-craft',style:'border-color:#15A569;background:var(--brand-tint);padding:12px;'},
          h('h4',{style:'color:var(--brand-emerald);margin:0 0 6px 0;'},' ' + t('error')),
          h('p',{style:'margin:0;font-size:0.82rem;line-height:1.5;'},buildErr.message||String(buildErr))
        )
      );
    }

    // Default to first tab
    if(nav&&nav.length>0){
      selectTab(nav[0].id);
    }
    if(window._lastDroughtVerdict){
      renderDroughtVerdict(window._lastDroughtVerdict);
    }
    if(window.Tooltips)window.Tooltips.bind();
  };

  render();
  window.addEventListener('je:languageChanged',()=>{
    render();
    if(window.appMap&&typeof window.appMap.refreshLanguage==='function'){
      window.appMap.refreshLanguage();
    }
  });
}

function zoneSchedulerPanel(id,titleKey,role,s){
  const isRes=role==='researcher';
  let pendingGeo=null;
  return panel(id,titleKey,async sec=>{
    const nameIn=h('input',{type:'text',required:true,placeholder:'Wadi Al-Rayyan Sector A',maxlength:120});
    const latIn=h('input',{type:'text',inputmode:'decimal',dir:'ltr',required:true,placeholder:'32.4182'});
    const lonIn=h('input',{type:'text',inputmode:'decimal',dir:'ltr',required:true,placeholder:'35.5602'});
    const freqSel=h('select',{},
      h('option',{value:'1d'},t('freq_1d')),
      h('option',{value:'5d',selected:true},t('freq_5d')),
      h('option',{value:'30d'},t('freq_30d'))
    );
    const unitSel=h('select',{},
      h('option',{value:'months',selected:true},t('horizon_months')),
      isRes?h('option',{value:'years'},t('horizon_years')):null
    );
    const valIn=h('input',{type:'number',min:1,max:isRes?20:12,value:3,required:true});

    const syncFromMap=()=>{
      if(!window.appMap)return;
      const sel=window.appMap.getCurrentSelection();
      latIn.value=sel.lat;
      lonIn.value=sel.lon;
      pendingGeo=sel.boundary_geojson;
      toast(t('saved'));
    };

    if(sec._onMapCoords){document.removeEventListener('map-coords-selected',sec._onMapCoords);}
    if(sec._onMapPoly){
      document.removeEventListener('map-polygon-updated',sec._onMapPoly);
      document.removeEventListener('satellite-analyze-trigger',sec._onMapPoly);
    }

    sec._onMapCoords=ev=>{
      if(ev.detail&&Number.isFinite(ev.detail.lat)&&Number.isFinite(ev.detail.lon)){
        latIn.value=Number(ev.detail.lat).toFixed(6);
        lonIn.value=Number(ev.detail.lon).toFixed(6);
        pendingGeo=null;
      }
    };
    sec._onMapPoly=ev=>{
      if(ev.detail&&Array.isArray(ev.detail.centroid)&&ev.detail.centroid.length>=2){
        latIn.value=Number(ev.detail.centroid[0]).toFixed(6);
        lonIn.value=Number(ev.detail.centroid[1]).toFixed(6);
        if(ev.detail.geojson){
          pendingGeo=ev.detail.geojson;
        }
      }
    };

    document.addEventListener('map-coords-selected',sec._onMapCoords);
    document.addEventListener('map-polygon-updated',sec._onMapPoly);
    document.addEventListener('satellite-analyze-trigger',sec._onMapPoly);

    const useMapBtn=h('button',{type:'button',class:'ghost',on:{click:syncFromMap}},t('use_map_coords'));
    const submitBtn=h('button',{type:'submit',class:'primary'},t('add_zone_schedule'));

    const schForm=h('form',{class:'je-scheduler-form',autocomplete:'off'},
      h('div',{class:'field'},h('label',{},t('zone_name')),nameIn),
      h('div',{class:'field'},h('label',{},t('latitude')),latIn),
      h('div',{class:'field'},h('label',{},t('longitude')),lonIn),
      h('div',{class:'field'},h('label',{},t('capture_frequency')),freqSel),
      h('div',{class:'field'},h('label',{},t('horizon_unit')),unitSel),
      h('div',{class:'field'},h('label',{},t('horizon_value')),valIn),
      h('div',{class:'field',style:'display:flex;gap:6px;flex-wrap:wrap;'},useMapBtn,submitBtn)
    );

    schForm.addEventListener('submit',async ev=>{
      ev.preventDefault();
      const lat=parseFloat(latIn.value.trim());
      const lon=parseFloat(lonIn.value.trim());
      if(Number.isNaN(lat)||Number.isNaN(lon)||lat<-90||lat>90||lon<-180||lon>180){
        return toast(t('invalid_coords'));
      }
      submitBtn.disabled=true;
      try{
        await API.post(API.EP.schedules,{
          user_id:s.user_id,
          role:role,
          zone_name:nameIn.value.trim(),
          lat,
          lon,
          boundary_geojson:pendingGeo,
          frequency:freqSel.value,
          horizon_unit:isRes?unitSel.value:'months',
          horizon_value:Math.max(1,Number(valIn.value)||3)
        });
        pendingGeo=null;
        if(window.appMap){
          window.appMap.isLocked=false;
          window.appMap.clearDrawing();
        }
        toast(t('zone_added_ok'));
        await sec.reload();
      }catch(err){
        fail(err);
      }finally{
        submitBtn.disabled=false;
      }
    });

    let schedules=[];
    try{
      const res=await API.get(API.EP.schedules,{user_id:s.user_id});
      schedules=(res&&Array.isArray(res.schedules))?res.schedules:[];
    }catch(err){
      schedules=[];
    }

    if(window.appMap&&window.appMap.renderZones){
      window.appMap.renderZones(schedules);
    }

    const freqLabel=f=>f==='1d'?t('freq_1d'):(f==='30d'?t('freq_30d'):t('freq_5d'));
    const unitLabel=u=>u==='years'?t('horizon_years'):t('horizon_months');

    const zoneCards=schedules.length?schedules.map(z=>{
      const obs=Array.isArray(z.observations)?z.observations:[];
      const locateBtn=h('button',{type:'button',class:'ghost',style:'padding:4px 10px;font-size:0.78rem;',on:{click:()=>{
        if(window.appMap){
          if(z.boundary_geojson)window.appMap.loadPolygon(z.boundary_geojson,false,null);
          else window.appMap.flyTo([z.lat,z.lon],15);
        }
      }}},t('go_to_coords'));
      const capBtn=h('button',{type:'button',class:'primary',style:'padding:4px 10px;font-size:0.78rem;',on:{click:async()=>{
        capBtn.disabled=true;
        try{
          await API.post(API.EP.schedules+'/'+API.enc(z.schedule_id)+'/run-now',{});
          toast(t('zone_captured_ok'));
          await sec.reload();
        }catch(e){fail(e);}finally{capBtn.disabled=false;}
      }}},t('capture_now'));
      const delBtn=h('button',{type:'button',class:'ghost',style:'padding:4px 10px;font-size:0.78rem;',on:{click:async()=>{
        try{
          await API.del(API.EP.schedules+'/'+API.enc(z.schedule_id));
          toast(t('zone_deleted_ok'));
          await sec.reload();
        }catch(e){fail(e);}
      }}},t('delete_zone'));

      const zoneTbl=obs.length?table([
        {key:'date',label:t('date'),render:r=>fmt(String(r.date||'').slice(0,16))},
        {key:'vci',label:t('vci_label'),render:r=>fmt(r.vci)+'%'},
        {key:'ndvi',label:t('ndvi_label')},
        {key:'ndwi',label:t('ndwi_label')},
        {key:'soil_moisture',label:t('soil_moisture'),render:r=>r.soil_moisture!=null?Math.round(Number(r.soil_moisture)<=1?Number(r.soil_moisture)*100:Number(r.soil_moisture))+'%':'—'},
        {key:'temperature',label:t('temperature'),render:r=>fmt(r.temperature)+' C'},
        {key:'et0_fao',label:t('et0_label')},
        {key:'drought_risk_class',label:t('drought_risk'),render:r=>badge(fmt(r.drought_risk_class),true)},
        {key:'schedule_status',label:t('schedule_status'),render:()=>badge(t('active_status'),true)}
      ],obs):empty(t('no_telemetry'));

      return h('div',{class:'je-zone-card'},
        h('div',{class:'je-zone-card-header'},
          h('div',{},
            h('strong',{style:'font-size:0.95rem;color:var(--text-primary);'},z.zone_name),
            h('span',{dir:'ltr',style:'font-family:var(--font-mono);font-size:0.78rem;color:var(--text-muted);margin-inline-start:8px;'},`(${Number(z.lat).toFixed(4)}, ${Number(z.lon).toFixed(4)})`),
            h('div',{style:'display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;'},
              badge(freqLabel(z.frequency),true),
              badge(`${z.horizon_value} ${unitLabel(z.horizon_unit)}`,false),
              badge(`${t('next_run')}: ${String(z.next_run_at||'—').slice(0,16)}`,false)
            )
          ),
          h('div',{style:'display:flex;gap:6px;flex-wrap:wrap;'},locateBtn,capBtn,delBtn)
        ),
        zoneTbl
      );
    }):[empty(t('no_zones_yet'))];

    return [
      h('div',{style:'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;'},
        h('p',{style:'margin:0;font-size:0.84rem;color:var(--text-secondary);'},t(isRes?'zone_scheduler_desc_res':'zone_scheduler_desc_agro')),
        badge(t(isRes?'horizon_months_years':'short_term_months_only'),true)
      ),
      schForm,
      ...zoneCards
    ];
  });
}

function communityFeedPanel(id,role,user,getRegionFn,getCropFn){
  let activeBasinFilter='all';
  const helpfulCounts=new Map();
  const helpfulSet=new Set();

  return panel(id,'nav_community',async sec=>{
    const isAr=I18N.lang==='ar';
    const userRegion=(typeof getRegionFn==='function'?getRegionFn():null)||user.assigned_region||'Deir_Alla';
    const userCrop=(typeof getCropFn==='function'?getCropFn():null)||'بندورة';
    const queryRegion=activeBasinFilter==='all'?'':activeBasinFilter;
    let rows=[];
    try{
      rows=API.list(await API.get(API.EP.community_posts||API.EP.community,queryRegion?{region:queryRegion}:{}));
    }catch(_){
      rows=[];
    }

    const roleLabelMap={
      farmer:isAr?'مزارع':'Farmer',
      agronomist:isAr?'مهندس زراعي':'Agronomist',
      researcher:isAr?'باحث':'Researcher',
      admin:isAr?'مشرف':'Admin'
    };

    const parseRoleAndBody=raw=>{
      const txt=String(raw||'');
      let tag='';
      let roleBadge=roleLabelMap.farmer;
      let body=txt;
      const m=txt.match(/^(\[[^\]]+\])\s*(?:\(([^)]+)\))?\s*(.*)$/s);
      if(m){
        tag=m[1]||'';
        if(m[2])roleBadge=m[2];
        body=m[3]||txt;
      }
      return {tag,roleBadge,body};
    };

    // Basin filter bar
    const basins=[['all',isAr?'جميع الأحواض':'All Basins'],['Deir_Alla',t('deir_alla')],['Wadi_Araba',t('wadi_araba')],['Wadi_Rayan',t('wadi_rayan')]];
    const filterBar=h('div',{class:'je-chat-filter-bar'},
      h('div',{style:'display:flex;gap:6px;flex-wrap:wrap;align-items:center;'},
        ...basins.map(([val,lbl])=>h('button',{
          type:'button',
          class:'je-rag-chip'+(activeBasinFilter===val?' active':''),
          on:{click:()=>{activeBasinFilter=val;sec.reload();}}
        },lbl))
      ),
      h('span',{class:'mono-badge emerald'},`${rows.length} ${isAr?'مشاركة':'posts'}`)
    );

    // Top message composer
    const typeSel=h('select',{style:'min-height:34px;font-size:0.82rem;'},
      h('option',{value:'question'},isAr?'سؤال زراعي':'Question'),
      h('option',{value:'observation',selected:true},isAr?'ملاحظة حقلية':'Field Observation'),
      h('option',{value:'recovery'},isAr?'تجربة تعافي':'Recovery Experience')
    );
    const cropIn=h('input',{type:'text',value:userCrop,maxlength:60,placeholder:t('crop_planted'),style:'min-height:34px;font-size:0.82rem;max-width:160px;'});
    const msgIn=h('textarea',{rows:2,maxlength:480,required:true,placeholder:isAr?'شارك سؤالاً، ملاحظة حقلية، أو تجربة ري/تعافٍ مع مجتمع المزارعين والمهندسين...':'Share a question, field observation, or recovery experience...'});
    const sendBtn=h('button',{type:'submit',class:'primary je-composer-send-btn'},isAr?'إرسال للمجتمع':'Post');

    const composer=h('form',{class:'je-chat-composer',autocomplete:'off'},
      h('div',{style:'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;'},
        h('span',{class:'mono-badge emerald'},roleLabelMap[role]||roleLabelMap.farmer),
        typeSel,
        cropIn,
        h('span',{style:'font-size:0.78rem;color:var(--text-muted);margin-inline-start:auto;'},formatEnum(userRegion))
      ),
      h('div',{class:'je-composer-bar'},msgIn,sendBtn)
    );
    composer.addEventListener('submit',async ev=>{
      ev.preventDefault();
      const txt=msgIn.value.trim();
      if(!txt)return;
      sendBtn.disabled=true;
      try{
        await API.post(API.EP.community_posts||API.EP.community,{
          user_id:user.user_id,
          farmer_id:user.user_id,
          farmer_name:user.full_name||roleLabelMap[role]||user.user_id,
          author_role:role,
          post_type:typeSel.value,
          region:activeBasinFilter==='all'?userRegion:activeBasinFilter,
          crop_planted:cropIn.value.trim()||userCrop,
          message:txt
        });
        toast(t('saved'));
        msgIn.value='';
        await sec.reload();
      }catch(e){
        fail(e);
      }finally{
        sendBtn.disabled=false;
      }
    });

    // Chat bubbles / feed cards
    const feed=rows.length?h('div',{class:'je-chat-feed'},
      rows.map(r=>{
        const id=r.exp_id||String(Math.random());
        const parsed=parseRoleAndBody(r.action_taken);
        const author=r.farmer_name||r.farmer_id||(isAr?'مزارع':'Farmer');
        const ts=String(r.created_at||r.observed_at||'').slice(0,16).replace('T',' ');
        const hasNdvi=(Number(r.ndvi_before)>0 && Number(r.ndvi_after_15d)>0);
        const count=helpfulCounts.get(id)||0;
        const isHelpful=helpfulSet.has(id);

        const replyBox=h('div',{style:'display:none;margin-top:8px;padding-top:8px;border-top:1px dashed var(--border-hairline);'});
        const replyIn=h('input',{type:'text',maxlength:300,placeholder:isAr?`رد سريع على ${author}...`:`Quick reply to ${author}...`,style:'flex:1;min-height:32px;font-size:0.8rem;'});
        const replySubmit=h('button',{type:'button',class:'primary',style:'padding:4px 12px;font-size:0.78rem;',on:{click:async()=>{
          const val=replyIn.value.trim();
          if(!val)return;
          replySubmit.disabled=true;
          try{
            await API.post(API.EP.community_posts||API.EP.community,{
              user_id:user.user_id,
              farmer_id:user.user_id,
              farmer_name:user.full_name||roleLabelMap[role]||user.user_id,
              author_role:role,
              post_type:'reply',
              region:r.region||userRegion,
              crop_planted:r.crop_planted||userCrop,
              message:`@${author}: ${val}`
            });
            toast(t('saved'));
            await sec.reload();
          }catch(e){fail(e);}finally{replySubmit.disabled=false;}
        }}},isAr?'إرسال الرد':'Send');
        replyBox.append(h('div',{style:'display:flex;gap:6px;align-items:center;'},replyIn,replySubmit));

        const helpfulBtn=h('button',{type:'button',class:'je-chat-action-btn'+(isHelpful?' active':''),on:{click:()=>{
          if(helpfulSet.has(id)){
            helpfulSet.delete(id);
            helpfulCounts.set(id,Math.max(0,(helpfulCounts.get(id)||1)-1));
          }else{
            helpfulSet.add(id);
            helpfulCounts.set(id,(helpfulCounts.get(id)||0)+1);
          }
          const c=helpfulCounts.get(id)||0;
          helpfulBtn.classList.toggle('active',helpfulSet.has(id));
          helpfulBtn.textContent=(isAr?'مفيد':'Helpful')+(c>0?` (${c})`:'');
        }}},(isAr?'مفيد':'Helpful')+(count>0?` (${count})`:''));

        const replyBtn=h('button',{type:'button',class:'je-chat-action-btn',on:{click:()=>{
          const open=replyBox.style.display==='none';
          replyBox.style.display=open?'block':'none';
          if(open)replyIn.focus();
        }}},isAr?'رد سريع':'Reply');

        return h('article',{class:'je-chat-bubble'},
          h('div',{class:'je-chat-bubble-head'},
            h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
              h('strong',{style:'font-size:0.88rem;color:var(--text-primary);'},fmt(author)),
              h('span',{class:'mono-badge emerald'},parsed.roleBadge),
              parsed.tag?h('span',{class:'mono-badge'},parsed.tag.replace(/^\[|\]$/g,'')):null,
              h('span',{class:'mono-badge'},formatEnum(r.region||'Deir_Alla')),
              r.crop_planted?h('span',{class:'mono-badge'},fmt(r.crop_planted)):null,
              r.satellite_verified?badge(t('verified'),true):null
            ),
            ts?h('span',{dir:'ltr',style:'font-size:0.72rem;color:var(--text-muted);font-family:var(--font-mono);'},ts):null
          ),
          h('p',{class:'je-chat-bubble-body'},fmt(parsed.body)),
          hasNdvi?h('div',{style:'display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;font-size:0.76rem;'},
            h('span',{class:'mono-badge'},`NDVI: ${r.ndvi_before} -> ${r.ndvi_after_15d}`),
            r.recovery_percentage!=null?h('span',{class:'mono-badge emerald'},`${isAr?'نسبة التحسن:':'Recovery:'} ${r.recovery_percentage}%`):null
          ):null,
          h('div',{class:'je-chat-bubble-actions'},helpfulBtn,replyBtn),
          replyBox
        );
      })
    ):empty(t('no_records'));

    return [filterBar,composer,feed];
  });
}

window.UI={
  h,hs,t,pick,fmt,formatEnum,imgSrc,okImage,toast,fail,kpi,badge,empty,hbar,table,form,
  section,panel,tabs,lineChart,barList,csv,download,exportRows,ragPanel,communityFeedPanel,zoneSchedulerPanel,
  boot,shell,selectTab,setBreadcrumb,renderDroughtVerdict,openFarmStatusModal,syncMapCoordInputs,mountUniversalFarmBar,reportsPanel,buildGlobalComparisonTable,setActiveFarm,getActiveFarm,
  renderAuditInspector,recordAuditRun,buildMasterAuditPanel,
  getMap:()=>window.appMap
};
})();
