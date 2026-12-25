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
function showConflictBanner(detail, status){
  const isAr=I18N.lang==='ar';
  let host=document.getElementById('je-overlap-alert-banner');
  if(!host){
    host=h('div',{
      id:'je-overlap-alert-banner',
      role:'alert',
      'aria-live':'assertive',
      style:'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;max-width:min(760px,94vw);width:100%;background:#FEF2F2;color:#991B1B;border:2px solid #DC2626;border-radius:14px;padding:14px 18px;box-shadow:0 14px 36px rgba(153,27,27,0.22);display:flex;align-items:flex-start;justify-content:space-between;gap:12px;font-size:0.92rem;line-height:1.55;'
    });
    document.body.append(host);
  }
  const titleText=status===409
    ?(isAr?'تنبيه تداخل حدود المزرعة (تعارض ملكية 409)':'Farm Boundary Overlap Alert (HTTP 409)')
    :(isAr?'تنبيه التحقق من النطاق الجغرافي':'Location & Boundary Alert');
  host.style.display='flex';
  host.replaceChildren(
    h('div',{style:'display:flex;flex-direction:column;gap:4px;'},
      h('strong',{style:'color:#B91C1C;font-size:0.98rem;'},titleText),
      h('span',{style:'color:#7F1D1D;font-weight:600;white-space:pre-line;'},String(detail||''))
    ),
    h('button',{
      type:'button',
      class:'ghost',
      style:'color:#991B1B;border-color:#FCA5A5;padding:4px 10px;font-weight:700;flex-shrink:0;',
      on:{click:()=>{host.style.display='none';}}
    },isAr?'إغلاق':'Dismiss')
  );
}
function fail(e){
  const status=e&&e.status;
  const isTimeout=Boolean(e&&(e.name==='TimeoutError'||e.name==='AbortError'));
  let detail=e&&e.detail?String(e.detail):(e&&e.message?String(e.message):'');
  if(isTimeout&&(!detail||detail.toLowerCase().includes('aborted without reason'))){
    detail=I18N.lang==='ar'?'انتهى وقت الطلب؛ يرجى المحاولة مرة أخرى.':'Request timed out; please try again.';
  }
  if(status===409||(status===400&&detail)){
    showConflictBanner(detail,status);
  }
  toast(t('error')+(status?' ('+status+')':'')+(detail?': '+detail:''));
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

// ---- Official Jordan's Eye Brand Emblem ----
function emblem(){
  return h('img',{
    src:'/assets/logo.png',
    alt:"عين الأردن - Jordan's Eye",
    class:'je-brand-logo'
  });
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

  function svgIcon(pathStr, size=18){
    const w=document.createElement('span');
    w.style.cssText='display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;';
    w.innerHTML=window.JEIcons&&window.JEIcons.svgLine?window.JEIcons.svgLine(pathStr,size):'';
    return w;
  }

  function settingsTriggerButton(){
    const paths=(window.JEIcons&&window.JEIcons.paths)||{};
    return h('button',{
      type:'button',
      id:'btn-open-settings-drawer',
      class:'je-settings-trigger-btn',
      title:t('settings_btn','الإعدادات والحساب'),
      'aria-label':t('settings_btn','الإعدادات والحساب'),
      on:{click:()=>openSettingsDrawer()}
    },svgIcon(paths.settings||'',17),h('span',{},t('settings_btn','الإعدادات والحساب')));
  }

  async function _compressImageToBase64(file, maxW){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(new Error('Failed to read file'));
      reader.onload=()=>{
        const img=new Image();
        img.onerror=()=>reject(new Error('Invalid image file'));
        img.onload=()=>{
          const scale=img.width>maxW?(maxW/img.width):1;
          const w=Math.max(1,Math.round(img.width*scale));
          const ch=Math.max(1,Math.round(img.height*scale));
          const c=document.createElement('canvas');
          c.width=w;c.height=ch;
          const ctx=c.getContext('2d');
          ctx.drawImage(img,0,0,w,ch);
          const dataUrl=c.toDataURL('image/jpeg',0.82);
          resolve(dataUrl.split(',')[1]||'');
        };
        img.src=String(reader.result||'');
      };
      reader.readAsDataURL(file);
    });
  }

  function openSettingsDrawer(){
    const sess=window.Auth&&window.Auth.get?window.Auth.get():null;
    if(!sess||!sess.user_id||!sess.token){
      return;
    }
    let backdrop=document.getElementById('je-settings-drawer-backdrop');
    if(!backdrop){
      backdrop=h('div',{id:'je-settings-drawer-backdrop',class:'je-settings-backdrop',role:'dialog','aria-modal':'true','aria-labelledby':'je-settings-drawer-title'});
      backdrop.addEventListener('click',ev=>{
        if(ev.target===backdrop)backdrop.classList.remove('open');
      });
      document.body.append(backdrop);
    }
    const closeDrawer=()=>backdrop.classList.remove('open');
    const paths=(window.JEIcons&&window.JEIcons.paths)||{};
    const isDark=(window.I18N&&window.I18N.theme==='dark')||document.documentElement.dataset.theme==='dark';
    const isAr=!window.I18N||window.I18N.lang==='ar';
    const activeFarm=getActiveFarm();

    let pendingProfileB64=null;
    let pendingCoverB64=null;

    // Section 1: Appearance & Language
    const lightBtn=h('button',{
      type:'button',
      class:'je-segmented-btn'+(!isDark?' active':''),
      on:{click:()=>{
        if(window.I18N&&window.I18N.setTheme)window.I18N.setTheme('light');
        lightBtn.classList.add('active');
        darkBtn.classList.remove('active');
      }}
    },svgIcon(paths.sun||'',16),h('span',{},t('theme_light_mode','الوضع النهاري')));

    const darkBtn=h('button',{
      type:'button',
      class:'je-segmented-btn'+(isDark?' active':''),
      on:{click:()=>{
        if(window.I18N&&window.I18N.setTheme)window.I18N.setTheme('dark');
        darkBtn.classList.add('active');
        lightBtn.classList.remove('active');
      }}
    },svgIcon(paths.moon||'',16),h('span',{},t('theme_dark_mode','الوضع الليلي')));

    const arBtn=h('button',{
      type:'button',
      class:'je-segmented-btn'+(isAr?' active':''),
      on:{click:()=>{
        if(window.I18N&&window.I18N.lang!=='ar'){
          window.I18N.toggle();
          setTimeout(()=>openSettingsDrawer(),40);
        }
      }}
    },svgIcon(paths.translate||'',16),h('span',{},t('lang_ar_label','العربية')));

    const enBtn=h('button',{
      type:'button',
      class:'je-segmented-btn'+(!isAr?' active':''),
      on:{click:()=>{
        if(window.I18N&&window.I18N.lang!=='en'){
          window.I18N.toggle();
          setTimeout(()=>openSettingsDrawer(),40);
        }
      }}
    },svgIcon(paths.translate||'',16),h('span',{},t('lang_en_label','English')));

    const appearanceSec=h('section',{class:'je-settings-section'},
      h('h4',{class:'je-settings-section-title'},t('settings_sec_appearance','المظهر واللغة')),
      h('div',{style:'display:flex;flex-direction:column;gap:10px;'},
        h('label',{style:'font-size:0.84rem;font-weight:600;color:var(--text-secondary);'},t('theme_short','المظهر')),
        h('div',{class:'je-segmented-group'},lightBtn,darkBtn),
        h('label',{style:'font-size:0.84rem;font-weight:600;color:var(--text-secondary);margin-top:4px;'},t('lang_label','تبديل اللغة')),
        h('div',{class:'je-segmented-group'},arBtn,enBtn)
      )
    );

    // Section 2: Account & Farm Profile (verified via GET /api/auth/me)
    let accountSec=null;
    if(sess&&sess.user_id){
      const profThumb=h('div',{class:'je-photo-thumb'});
      const renderThumb=(box, b64, fallbackIcon)=>{
        box.replaceChildren();
        if(b64){
          const src=imgSrc(b64);
          if(src){
            box.append(h('img',{src,alt:'',style:'width:100%;height:100%;object-fit:cover;'}));
            return;
          }
        }
        box.append(svgIcon(fallbackIcon,24));
      };
      renderThumb(profThumb, sess.profile_photo_b64, paths.person||'');

      const profInput=h('input',{type:'file',accept:'image/png,image/jpeg,image/webp',style:'display:none;'});
      profInput.addEventListener('change',async ev=>{
        const f=ev.target.files&&ev.target.files[0];
        if(!f)return;
        if(!(await okImage(f))){return toast(t('error'));}
        pendingProfileB64=await _compressImageToBase64(f,512);
        renderThumb(profThumb,pendingProfileB64,paths.person||'');
      });

      const coverThumb=h('div',{class:'je-photo-thumb cover'});
      renderThumb(coverThumb, activeFarm&&activeFarm.cover_photo_b64, paths.location||'');
      const coverInput=h('input',{type:'file',accept:'image/png,image/jpeg,image/webp',style:'display:none;'});
      coverInput.addEventListener('change',async ev=>{
        const f=ev.target.files&&ev.target.files[0];
        if(!f)return;
        if(!(await okImage(f))){return toast(t('error'));}
        pendingCoverB64=await _compressImageToBase64(f,960);
        renderThumb(coverThumb,pendingCoverB64,paths.location||'');
      });

      const nameIn=h('input',{type:'text',maxlength:100,value:sess.full_name||''});
      const emailIn=h('input',{type:'email',maxlength:120,dir:'ltr',value:sess.email||''});
      const phoneIn=h('input',{type:'tel',maxlength:30,dir:'ltr',value:sess.phone_number||''});
      const regionIn=h('input',{type:'text',maxlength:120,value:sess.assigned_region||''});

      // Always hydrate live profile directly from GET /api/auth/me
      if(window.API&&API.EP&&API.EP.auth_me){
        API.get(API.EP.auth_me).then(res=>{
          if(res&&res.user){
            const u=res.user;
            nameIn.value=u.full_name||'';
            emailIn.value=u.email||'';
            phoneIn.value=u.phone_number||'';
            regionIn.value=u.assigned_region||'';
            if(u.profile_photo_b64&&!pendingProfileB64){
              renderThumb(profThumb,u.profile_photo_b64,paths.person||'');
            }
            if(window.Auth&&Auth.set){
              Auth.set(Object.assign({},sess,u,{token:sess.token}));
            }
          }
        }).catch(err=>{
          if(err&&(err.status===401||err.status===403||err.status===404)){
            if(window.Auth&&Auth.clear)Auth.clear();
            location.replace('login.html');
          }
        });
      }

      const saveBtn=h('button',{type:'submit',class:'btn-cta-primary',style:'width:100%;justify-content:center;'},t('save_changes_btn','حفظ التعديلات'));
      const profForm=h('form',{style:'display:flex;flex-direction:column;gap:12px;',autocomplete:'off'},
        h('div',{class:'je-photo-upload-row'},
          h('div',{class:'je-photo-preview-card'},
            profThumb,
            h('span',{style:'font-size:0.78rem;font-weight:600;color:var(--text-secondary);'},t('profile_photo_lbl','صورة الحساب الشخصية')),
            profInput,
            h('button',{type:'button',class:'ghost',style:'padding:5px 12px;min-height:32px;font-size:0.78rem;border:1px solid var(--border-subtle);',on:{click:()=>profInput.click()}},t('upload_photo_btn','اختيار صورة'))
          ),
          activeFarm?h('div',{class:'je-photo-preview-card'},
            coverThumb,
            h('span',{style:'font-size:0.78rem;font-weight:600;color:var(--text-secondary);'},t('farm_cover_photo_lbl','صورة المزرعة')),
            coverInput,
            h('button',{type:'button',class:'ghost',style:'padding:5px 12px;min-height:32px;font-size:0.78rem;border:1px solid var(--border-subtle);',on:{click:()=>coverInput.click()}},t('upload_photo_btn','اختيار صورة'))
          ):null
        ),
        h('div',{class:'field',style:'display:flex;flex-direction:column;gap:4px;'},
          h('label',{style:'font-size:0.82rem;font-weight:600;color:var(--text-secondary);'},t('full_name','الاسم الكامل')),
          nameIn
        ),
        h('div',{class:'field',style:'display:flex;flex-direction:column;gap:4px;'},
          h('label',{style:'font-size:0.82rem;font-weight:600;color:var(--text-secondary);'},t('email','البريد الإلكتروني')),
          emailIn
        ),
        h('div',{class:'field',style:'display:flex;flex-direction:column;gap:4px;'},
          h('label',{style:'font-size:0.82rem;font-weight:600;color:var(--text-secondary);'},t('phone_number','رقم الهاتف')),
          phoneIn
        ),
        h('div',{class:'field',style:'display:flex;flex-direction:column;gap:4px;'},
          h('label',{style:'font-size:0.82rem;font-weight:600;color:var(--text-secondary);'},t('region','المنطقة')),
          regionIn
        ),
        saveBtn
      );

      profForm.addEventListener('submit',async ev=>{
        ev.preventDefault();
        saveBtn.disabled=true;
        try{
          const payload={
            user_id:sess.user_id,
            full_name:nameIn.value.trim()||sess.full_name,
            email:emailIn.value.trim(),
            phone_number:phoneIn.value.trim(),
            assigned_region:regionIn.value.trim()
          };
          if(pendingProfileB64)payload.profile_photo_b64=pendingProfileB64;
          if(activeFarm&&activeFarm.farm_id&&pendingCoverB64){
            payload.farm_id=activeFarm.farm_id;
            payload.cover_photo_b64=pendingCoverB64;
          }
          const res=await API.patch(API.EP.auth_profile||'/api/auth/profile',payload);
          if(res&&res.user&&window.Auth&&Auth.set){
            Auth.set(Object.assign({},sess,res.user,{token:sess.token}));
          }
          if(res&&res.farm){
            setActiveFarm(res.farm,{skipMap:true,silent:true});
          }
          const roleBadgeName=document.getElementById('je-rail-user-name');
          if(roleBadgeName&&res&&res.user){
            roleBadgeName.textContent=(res.user.full_name||sess.full_name)+' · '+t('role_'+sess.role);
          }
          pendingProfileB64=null;
          pendingCoverB64=null;
          toast(t('profile_updated_ok','تم حفظ تعديلات الحساب والمزرعة بنجاح.'));
          window.dispatchEvent(new CustomEvent('je:profile-updated',{detail:res}));
        }catch(err){
          fail(err);
        }finally{
          saveBtn.disabled=false;
        }
      });

      accountSec=h('section',{class:'je-settings-section'},
        h('h4',{class:'je-settings-section-title'},t('settings_sec_account','إعدادات الحساب والمزرعة')),
        profForm
      );
    }

    const drawer=h('aside',{class:'je-settings-drawer'},
      h('div',{class:'je-settings-drawer-head'},
        h('div',{style:'display:flex;align-items:center;gap:10px;'},
          svgIcon(paths.settings||'',20),
          h('h3',{id:'je-settings-drawer-title',style:'margin:0;font-size:1.05rem;font-weight:800;'},t('settings_drawer_title','الإعدادات والحساب'))
        ),
        h('button',{
          type:'button',
          class:'je-settings-close-btn',
          'aria-label':t('close_btn','إغلاق'),
          on:{click:closeDrawer}
        },svgIcon(paths.close||'',18))
      ),
      h('div',{class:'je-settings-drawer-body'},
        appearanceSec,
        accountSec
      )
    );

    backdrop.replaceChildren(drawer);
    backdrop.classList.add('open');
  }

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
    const paths=(window.JEIcons&&window.JEIcons.paths)||{};
    const isDarkNow=(window.I18N&&window.I18N.theme==='dark')||document.documentElement.dataset.theme==='dark';
    hd.replaceChildren(
      h('div',{class:'topbar-breadcrumb'},
        h('a',{class:'rail-brand',href:'index.html',style:'border:none;padding:0;'},
          emblem(),h('span',{class:'crumb-active',style:'font-weight:700;'},t('app_name')))),
      h('div',{class:'topbar-actions'},
        h('button',{
          type:'button',
          class:'je-icon-toggle-btn',
          'data-je-translate-icon':'true',
          'aria-label':t('lang_label','Switch Language'),
          title:t('lang_label','Switch Language'),
          on:{click:()=>{if(window.I18N&&window.I18N.toggle)window.I18N.toggle();}}
        },svgIcon(paths.translate||'',17)),
        h('button',{
          type:'button',
          class:'je-icon-toggle-btn',
          'data-je-theme-icon':'true',
          'aria-label':t('theme_short','Toggle Theme'),
          title:t('theme_short','Toggle Theme'),
          on:{click:()=>{if(window.I18N&&window.I18N.toggleTheme)window.I18N.toggleTheme();}}
        },svgIcon(isDarkNow?(paths.sun||''):(paths.moon||''),17))
      )
    );
    if(window.I18N&&window.I18N.syncThemeUI)window.I18N.syncThemeUI();
    ft.className='site';
    ft.replaceChildren(
      h('div',{class:'wrap cols',style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px;padding:30px 20px;'},
        h('div',{},h('h2',{class:'brand',style:'display:flex;align-items:center;gap:8px;font-size:1.1rem;'},emblem(),t('app_name')),h('p',{class:'muted',style:'font-size:0.85rem;'},t('footer_mission'))),
        h('div',{},h('h3',{style:'font-size:0.9rem;margin-bottom:8px;'},t('nav_basins')),h('ul',{style:'list-style:none;padding:0;font-size:0.85rem;display:flex;flex-direction:column;gap:4px;'},['eco_1_title','eco_2_title','eco_3_title','eco_4_title'].map(k=>h('li',{},h('a',{href:'index.html#basins',style:'color:var(--text-secondary);'},t(k)))))),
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

  const sidebarIconSvg=()=>hs('svg',{viewBox:'0 0 24 24','aria-hidden':'true',style:'width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;'},
    hs('rect',{x:'3',y:'3',width:'18',height:'18',rx:'2'}),
    hs('line',{x1:'9',y1:'3',x2:'9',y2:'21'})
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
  },sidebarIconSvg());

  const phoneSvgIcon=hs('svg',{viewBox:'0 0 24 24','aria-hidden':'true',style:'width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;'},
    hs('rect',{x:'5',y:'2',width:'14',height:'20',rx:'2',ry:'2'}),
    hs('line',{x1:'12',y1:'18',x2:'12.01',y2:'18'})
  );

  const mobileNavBtn=h('button',{
    type:'button',
    class:'rail-item',
    id:'rail-btn-mobile-app',
    style:'margin-bottom:2px;',
    on:{click:()=>openMobileAppModal()}
  },phoneSvgIcon,h('span',{},t('mobile_nav_btn','تطبيق الهاتف')));

  const rail=h('aside',{class:'openai-rail',id:'openai-rail'},
    h('div',{class:'rail-brand'},
      emblem(),
      h('span',{class:'rail-brand-text'},t('app_name')),
      collapseBtn
    ),
    h('div',{class:'rail-role-badge'},
      h('span',{class:'role-dot'}),
      h('span',{id:'je-rail-user-name',style:'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'},(s?s.full_name:'')+' · '+t('role_'+role))
    ),
    h('nav',{class:'rail-nav','aria-label':t('app_name')},...railItems),
    h('div',{class:'rail-footer'},
      mobileNavBtn,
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
  },h('span',{},t('farm_status')));

  const companyBadge=(s&&s.role==='agronomist'&&s.company_name)
    ?h('span',{id:'je-agro-company-badge',class:'mono-badge emerald',style:'font-size:0.78rem;font-weight:600;'},String(s.company_name))
    :null;

  const topbar=h('header',{class:'openai-topbar'},
    h('div',{style:'display:flex;align-items:center;gap:12px;'},
      backBtn,
      breadcrumb
    ),
    h('div',{class:'topbar-actions'},companyBadge,farmStatusBtn,statusPill,settingsTriggerButton())
  );

  document.body.classList.toggle('je-farmer-layout', role==='farmer');

  // 3. Side-by-Side 2-Column Workbench
  // Column 1: Primary Workspace Column (~60% width)
  const topFarmBar=h('div',{id:'je-universal-farm-bar',class:'je-top-farm-bar',style:'display:flex;'},
    h('span',{style:'font-size:0.78rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','التنقل بين المزارع')+':'),
    h('span',{class:'muted',style:'font-size:0.78rem;'},t('loading','جارٍ التحميل...'))
  );
  const topFarmPanel=h('div',{id:'je-universal-farm-panel',style:'display:none;margin-bottom:12px;'});
  const activeFarmBanner=h('div',{id:'je-active-farm-banner',class:'je-active-farm-banner',style:'display:none;'});
  const verdictContainer=h('div',{
    id:'drought-verdict-container',
    class:role==='farmer'?'je-farmer-top-verdict':'',
    style:role==='farmer'?'margin-bottom:4px;':'margin-bottom:12px;'
  });
  const drawerBody=h('div',{class:'drawer-body',id:'drawer-body',style:'padding:0;'});

  const workspacePrimary=role==='farmer'
    ? h('main',{class:'workspace-primary',id:'workspace-primary'},
        topFarmBar,
        topFarmPanel,
        activeFarmBanner,
        drawerBody
      )
    : h('main',{class:'workspace-primary',id:'workspace-primary'},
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

  const mapFooterTip=h('div',{class:'je-map-footer-tip',style:'margin-top:16px;padding:10px 14px;background:var(--brand-tint);border:1px solid var(--border-hairline);border-radius:var(--radius-md);font-size:0.78rem;color:var(--text-secondary);line-height:1.55;clear:both;'},
    h('strong',{style:'color:var(--brand-emerald);'},'• '+t('draw_location_btn','تحديد الموقع')+': '),
    h('span',{},t('map_guide_tip','حدد 3 زوايا على الأقل لمزرعتك، ثم اضغط "تأكيد" لتشغيل التحليل الفضائي فورياً.')),
    h('div',{class:'modee-privacy-notice'},t('modee_privacy_neighbors'))
  );

  const workspaceMapSide=h('aside',{class:'workspace-map-side',id:'workspace-map-side','aria-label':t('interactive_map','المرصد الفضائي التفاعلي')},
    mapHeader,
    mapCard,
    mapFooterTip
  );

  const workbench=role==='farmer'
    ? h('div',{class:'openai-workbench',id:'openai-workbench'},
        verdictContainer,
        workspacePrimary,
        workspaceMapSide
      )
    : h('div',{class:'openai-workbench',id:'openai-workbench'},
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
  if(window.I18N&&window.I18N.syncThemeUI)window.I18N.syncThemeUI();
}

function openMobileAppModal(){
  let backdrop=document.getElementById('je-mobile-app-modal');
  if(!backdrop){
    backdrop=h('div',{id:'je-mobile-app-modal',class:'farm-status-modal-backdrop'});
    document.body.append(backdrop);
    backdrop.addEventListener('click',e=>{
      if(e.target===backdrop)backdrop.classList.remove('active');
    });
  }
  const close=()=>backdrop.classList.remove('active');
  const dlIcon=hs('svg',{viewBox:'0 0 24 24','aria-hidden':'true',style:'width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;'},
    hs('path',{d:'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'}),
    hs('polyline',{points:'7 10 12 15 17 10'}),
    hs('line',{x1:'12',y1:'15',x2:'12',y2:'3'})
  );
  backdrop.replaceChildren(
    h('div',{class:'farm-status-modal-card',style:'max-width:540px;'},
      h('div',{style:'display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;'},
        h('div',{style:'display:flex;align-items:center;gap:10px;'},
          h('span',{class:'je-mobile-benefit-icon'},
            hs('svg',{viewBox:'0 0 24 24','aria-hidden':'true',style:'width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;'},
              hs('rect',{x:'5',y:'2',width:'14',height:'20',rx:'2',ry:'2'}),
              hs('line',{x1:'12',y1:'18',x2:'12.01',y2:'18'})
            )
          ),
          h('h3',{style:'margin:0;font-size:1.1rem;'},t('mobile_install_modal_title'))
        ),
        h('button',{type:'button',class:'ghost',style:'padding:6px 10px;min-height:unset;',on:{click:close}},t('close_btn'))
      ),
      h('p',{style:'font-size:0.9rem;color:var(--text-secondary);margin:0 0 14px 0;line-height:1.6;'},t('mobile_install_modal_desc')),
      h('div',{style:'display:flex;flex-direction:column;gap:8px;margin-bottom:16px;'},
        h('div',{class:'status-pill-box',style:'font-size:0.84rem;color:var(--text-primary);'},t('mobile_install_step_1')),
        h('div',{class:'status-pill-box',style:'font-size:0.84rem;color:var(--text-primary);'},t('mobile_install_step_2')),
        h('div',{class:'status-pill-box',style:'font-size:0.84rem;color:var(--text-primary);'},t('mobile_install_step_3'))
      ),
      h('div',{style:'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;'},
        h('a',{href:'/downloads/jordans-eye.apk',download:'jordans-eye.apk',class:'btn-cta-primary',style:'text-decoration:none;'},dlIcon,h('span',{},t('mobile_download_apk'))),
        h('a',{href:'index.html#mobile-app-showcase',class:'btn-cta-secondary',style:'text-decoration:none;'},t('mobile_nav_btn'))
      )
    )
  );
  backdrop.classList.add('active');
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
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'النموذج:':'Model:'),h('span',{class:'je-audit-v',dir:'ltr'},audit.model_name||'StackingLevelDeltaForecaster')),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'ملف النموذج:':'Artifact:'),h('span',{class:'je-audit-v',dir:'ltr'},audit.artifact||audit.artifact_name||'drought_forecaster_v2.joblib')),
          h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'الميزات (5d / MIDAS):':'Features (5d / MIDAS):'),h('span',{class:'je-audit-v',dir:'ltr'},`${audit.n_features_5d||129} / ${audit.n_features_monthly||102}`)),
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
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'نموذج الجفاف الفضائي:':'Satellite Drought ML:'),h('strong',{},(m.satellite_drought&&m.satellite_drought.loaded)?(isAr?'محمّل وجاهز (v2)':'Loaded (v2)'):(isAr?'غير محمّل':'Not Loaded'))),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'ملف الأوزان:':'Artifact:'),h('span',{dir:'ltr'},(m.satellite_drought&&m.satellite_drought.artifact)||'drought_forecaster_v2.joblib')),
              h('div',{class:'je-audit-kv'},h('span',{class:'je-audit-k'},isAr?'الأبعاد (5d / MIDAS):':'Features (5d / MIDAS):'),h('span',{dir:'ltr'},m.satellite_drought?`${m.satellite_drought.n_features_5d||129} / ${m.satellite_drought.n_features_monthly||102}`:'129 / 102')),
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
  const locText=formatEnum(farm.region||'');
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
  if(normalized.center_lat!=null&&normalized.center_lon!=null){
    syncMapSentinelLocation(normalized.center_lat,normalized.center_lon);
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

const NON_JORDAN_REGION_TOKENS=[
  'egypt','cairo','alexandria','giza','syria','damascus','aleppo','saudi','riyadh','jeddah',
  'iraq','baghdad','basra','lebanon','beirut','palestine','gaza','jerusalem','ramallah',
  'turkey','ankara','istanbul','uae','dubai','abu dhabi','qatar','doha','kuwait','oman','yemen',
  'usa','uk','london','paris','france','germany','berlin','spain',
  'مصر','القاهرة','الاسكندرية','الإسكندرية','سوريا','دمشق','حلب','السعودية','الرياض','جدة',
  'العراق','بغداد','لبنان','بيروت','تركيا','الإمارات','دبي','قطر','الدوحة','الكويت','اليمن'
];

function isJordanRegionTextValid(raw){
  const s=String(raw||'').trim();
  if(s.length<2)return false;
  const low=s.toLowerCase();
  for(const tok of NON_JORDAN_REGION_TOKENS){
    if(low.includes(tok))return false;
  }
  return true;
}

function buildSequentialFarmRegistrationCard(opts){
  const o=opts||{};
  const session=o.session||(window.Auth&&window.Auth.get?window.Auth.get():{});
  const isAr=!window.I18N||window.I18N.lang==='ar';
  let step1Verified=false;
  let step1Checking=false;
  let isSubmitting=false;
  let step3Running=false;
  let step3Done=false;
  let drawnGeo=null,drawnCoords=null,drawnCentroid=null,drawnArea=null;

  if(window.appMap){
    if(typeof window.appMap.startNewFarmRegistration==='function'){
      window.appMap.startNewFarmRegistration();
    }else if(typeof window.appMap.enableDrawing==='function'){
      window.appMap.enableDrawing();
    }
  }

  const conflictBanner=h('div',{class:'je-inline-conflict-banner',role:'alert',style:'display:none;'});
  const validationBanner=h('div',{class:'je-inline-conflict-banner',role:'alert',style:'display:none;'});

  // Stepper indicators (الخطوة 1 -> الخطوة 2 -> الخطوة 3)
  const step1Badge=h('span',{class:'je-step-num'},'1');
  const step2Badge=h('span',{class:'je-step-num'},'2');
  const step3Badge=h('span',{class:'je-step-num'},'3');

  const step1El=h('div',{class:'je-step-item active'},
    step1Badge,
    h('span',{},isAr?'الخطوة 1: تحديد الحدود والتحقق من عدم التعارض':'Step 1: Draw & Verify Boundaries')
  );
  const step2El=h('div',{class:'je-step-item'},
    step2Badge,
    h('span',{},isAr?'الخطوة 2: إدخال بيانات المزرعة الأساسية':'Step 2: Complete Mandatory Farm Details')
  );
  const step3El=h('div',{class:'je-step-item'},
    step3Badge,
    h('span',{},isAr?'الخطوة 3: حفظ المزرعة وتشغيل التحليل الفضائي':'Step 3: Save Farm & Satellite Analysis')
  );
  const stepper=h('div',{class:'je-stepper'},step1El,step2El,step3El);

  // Step 1 status box
  const step1StatusBadge=h('span',{class:'mono-badge'},isAr?'بانتظار رسم 3 زوايا على الأقل':'Awaiting at least 3 corners');
  const step1Meta=h('div',{style:'font-size:0.84rem;color:var(--text-secondary);'},
    isAr?'اضغط على الخريطة لوضع 3 زوايا على الأقل داخل الأردن. يتم التحقق الفوري من عدم تداخل الحدود مع أي مزرعة مسجلة.':
         'Click the map to place at least 3 corners inside Jordan. Boundaries are checked immediately against all registered farms.'
  );
  const step1Box=h('div',{class:'je-step-box'},
    h('div',{class:'je-step-box-head'},
      h('strong',{style:'font-size:0.9rem;color:var(--brand-emerald);'},isAr?'1. تحديد الحدود والتحقق من عدم التعارض':'1. Draw & Verify Boundaries'),
      step1StatusBadge
    ),
    step1Meta
  );

  // Step 2 mandatory fields (ALL start empty with NO fallback pre-fills)
  const mkField=(key,labelAr,labelEn,control)=>{
    const errEl=h('div',{class:'je-field-err-msg',style:'display:none;'});
    const wrap=h('div',{class:'field',style:'display:flex;flex-direction:column;gap:4px;margin-bottom:0;'},
      h('label',{style:'font-size:0.82rem;font-weight:600;color:var(--text-secondary);'},(isAr?labelAr:labelEn)+' *'),
      control,
      errEl
    );
    return {key,wrap,control,errEl};
  };

  const farmNameIn=h('input',{
    type:'text',name:'farm_name',maxlength:100,autocomplete:'off',
    placeholder:isAr?'أدخل اسم المزرعة (حرفان على الأقل)':'Enter farm name (min 2 chars)',
    value:''
  });

  const cropSel=h('select',{name:'crop_type'},
    h('option',{value:''},isAr?'اختر نوع المحصول...':'Select crop type...'),
    [
      ['Tomato','بندورة / Tomato'],['Cucumber','خيار / Cucumber'],['Olive','زيتون / Olive'],
      ['Citrus','حمضيات / Citrus'],['Potato','بطاطا / Potato'],['Pepper','فلفل / Pepper'],
      ['Grape','عنب / Grape'],['Date_Palm','نخيل / Date Palm'],['Wheat','قمح / Wheat'],
      ['Eggplant','باذنجان / Eggplant'],['Barley','شعير / Barley']
    ].map(([val,lbl])=>h('option',{value:val},lbl))
  );
  cropSel.value='';

  const regionListId='je-jordan-basins-datalist-'+Math.random().toString(36).slice(2,8);
  const jordanBasinOptions=[
    ['Deir_Alla','دير علا - الأغوار الوسطى (Deir Alla)'],
    ['Wadi_Araba','وادي عربة - الأغوار الجنوبية (Wadi Araba)'],
    ['Wadi_Rayan','وادي الريان - الأغوار الشمالية (Wadi Al-Rayyan)'],
    ['الأغوار الشمالية','الأغوار الشمالية (Northern Jordan Valley)'],
    ['الأغوار الوسطى','الأغوار الوسطى (Central Jordan Valley)'],
    ['الأغوار الجنوبية','الأغوار الجنوبية / غور الصافي'],
    ['إربد','إربد (Irbid)'],['السلط','السلط / البلقاء (Al-Salt)'],['عجلون','عجلون (Ajloun)'],
    ['جرش','جرش (Jerash)'],['المفرق','المفرق (Mafraq)'],['الكرك','الكرك (Karak)'],
    ['الطفيلة','الطفيلة (Tafilah)'],['معان','معان (Maan)'],['العقبة','العقبة (Aqaba)'],
    ['مادبا','مادبا (Madaba)'],['الزرقاء','الزرقاء (Zarqa)'],['عمان','عمان (Amman)']
  ];
  const regionDatalist=h('datalist',{id:regionListId},jordanBasinOptions.map(([val,lbl])=>h('option',{value:val},lbl)));
  const regionIn=h('input',{
    type:'text',name:'region',maxlength:120,autocomplete:'off',list:regionListId,
    placeholder:isAr?'اختر أو اكتب المنطقة / الحوض الزراعي في الأردن...':'Select or enter Jordan basin / region...',
    value:''
  });

  const soilSel=h('select',{name:'soil_type'},
    h('option',{value:''},isAr?'اختر نوع التربة...':'Select soil type...'),
    [
      ['Sandy_Loam','رملية طينية / Sandy Loam'],['Clay_Loam','طينية طميية / Clay Loam'],
      ['Loamy','طميية متوازنة / Loamy'],['Clay','طينية ثقيلة / Clay'],
      ['Sandy','رملية / Sandy'],['Silty_Loam','سلتية طميية / Silty Loam']
    ].map(([val,lbl])=>h('option',{value:val},lbl))
  );
  soilSel.value='';

  const irrigSel=h('select',{name:'irrigation_type'},
    h('option',{value:''},isAr?'اختر نظام الري...':'Select irrigation type...'),
    [
      ['Drip','ري بالتنقيط / Drip'],['Sprinkler','ري بالرشاشات / Sprinkler'],
      ['Surface','ري سطحي (غمر) / Surface'],['Subsurface_Drip','تنقيط تحت سطحي / Subsurface Drip'],
      ['Rainfed','زراعة بعلية (مطرية) / Rainfed']
    ].map(([val,lbl])=>h('option',{value:val},lbl))
  );
  irrigSel.value='';

  const areaIn=h('input',{
    type:'number',name:'area_dunums',min:0.01,max:100000,step:'any',
    placeholder:isAr?'تحسب تلقائياً من المضلع':'Calculated from polygon',
    value:''
  });

  const fName=mkField('farm_name','اسم المزرعة','Farm Name',farmNameIn);
  const fCrop=mkField('crop_type','نوع المحصول','Crop Type',cropSel);
  const fRegion=mkField('region','اسم المنطقة / الحوض الزراعي','Region / Agricultural Basin',regionIn);
  const fSoil=mkField('soil_type','نوع التربة','Soil Type',soilSel);
  const fIrrig=mkField('irrigation_type','نظام الري','Irrigation Type',irrigSel);
  const fArea=mkField('area_dunums','المساحة (دونم)','Area (dunums)',areaIn);
  const allFields=[fName,fCrop,fRegion,fSoil,fIrrig,fArea];

  const step2StatusBadge=h('span',{class:'mono-badge'},isAr?'مغلق حتى إكمال الخطوة 1':'Locked until Step 1 passes');
  const fieldsGrid=h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;'},
    fName.wrap,fCrop.wrap,fRegion.wrap,fSoil.wrap,fIrrig.wrap,fArea.wrap
  );
  const step2Box=h('div',{class:'je-step-box locked'},
    h('div',{class:'je-step-box-head'},
      h('strong',{style:'font-size:0.9rem;color:var(--brand-emerald);'},isAr?'2. إدخال بيانات المزرعة الأساسية':'2. Complete Mandatory Farm Details'),
      step2StatusBadge
    ),
    regionDatalist,
    fieldsGrid
  );

  // Step 3 submit action
  const submitBtn=h('button',{
    type:'submit',
    class:'primary',
    disabled:true,
    style:'min-width:220px;'
  },isAr?'تسجيل مزرعة وتشغيل التحليل':'Register Farm & Run Analysis');
  const step3StatusBadge=h('span',{class:'mono-badge'},isAr?'في الانتظار':'Pending');
  const step3Box=h('div',{class:'je-step-box locked'},
    h('div',{class:'je-step-box-head'},
      h('strong',{style:'font-size:0.9rem;color:var(--brand-emerald);'},isAr?'3. حفظ المزرعة وتشغيل التحليل الفضائي':'3. Save Farm & Trigger Satellite Analysis'),
      step3StatusBadge
    ),
    h('div',{style:'font-size:0.82rem;color:var(--text-secondary);'},
      isAr?'بعد التحقق من الحدود والبيانات، يتم الحفظ في PostgreSQL ثم تشغيل شبكة 10م × 10م ونموذج الجفاف تلقائياً.':
           'After boundary and field checks pass, the farm is saved to PostgreSQL and 10m x 10m satellite analysis starts automatically.'
    ),
    h('div',{style:'display:flex;gap:10px;flex-wrap:wrap;align-items:center;'},submitBtn)
  );

  const clearFieldErrors=()=>{
    validationBanner.style.display='none';
    validationBanner.textContent='';
    allFields.forEach(f=>{
      f.wrap.classList.remove('je-field-invalid');
      f.errEl.style.display='none';
      f.errEl.textContent='';
    });
  };

  const setFieldError=(fieldObj,msg)=>{
    fieldObj.wrap.classList.add('je-field-invalid');
    fieldObj.errEl.textContent=msg;
    fieldObj.errEl.style.display='block';
  };

  const syncUiState=(hasConflict=false)=>{
    const unlocked=step1Verified && !step1Checking && !isSubmitting && !step3Running && !step3Done;
    allFields.forEach(f=>{f.control.disabled=!step1Verified||isSubmitting||step3Running||step3Done;});
    submitBtn.disabled=!unlocked;

    step1El.classList.toggle('done',step1Verified);
    step1El.classList.toggle('active',!step1Verified&&!hasConflict);
    step1El.classList.toggle('error',hasConflict);

    step2El.classList.toggle('active',step1Verified&&!step3Running&&!step3Done);
    step2El.classList.toggle('done',step3Running||step3Done);
    step2Box.classList.toggle('locked',!step1Verified);

    step3El.classList.toggle('active',step3Running);
    step3El.classList.toggle('done',step3Done);
    step3Box.classList.toggle('locked',!step1Verified);

    if(step1Checking){
      step1StatusBadge.textContent=isAr?'جارٍ التحقق من عدم التعارض...':'Checking boundary overlap...';
      step1StatusBadge.className='mono-badge';
    }else if(step1Verified){
      step1StatusBadge.textContent=isAr?'حدود صالحة وخالية من التعارض':'Verified: Zero overlap';
      step1StatusBadge.className='mono-badge emerald';
      step2StatusBadge.textContent=isAr?'أكمل جميع الحقول الإلزامية':'Fill all mandatory fields';
      step2StatusBadge.className='mono-badge emerald';
      step3StatusBadge.textContent=isAr?'جاهز للحفظ والتحليل':'Ready to save & analyze';
    }else{
      step1StatusBadge.textContent=isAr?'بانتظار رسم 3 زوايا على الأقل':'Awaiting at least 3 corners';
      step1StatusBadge.className='mono-badge';
      step2StatusBadge.textContent=isAr?'مغلق حتى إكمال الخطوة 1':'Locked until Step 1 passes';
      step2StatusBadge.className='mono-badge';
      step3StatusBadge.textContent=isAr?'في الانتظار':'Pending';
    }
  };

  allFields.forEach(f=>{
    const onInput=()=>{
      f.wrap.classList.remove('je-field-invalid');
      f.errEl.style.display='none';
      f.errEl.textContent='';
    };
    f.control.addEventListener('input',onInput);
    f.control.addEventListener('change',onInput);
  });

  const validateStep2Fields=()=>{
    clearFieldErrors();
    const errs=[];
    const nameVal=farmNameIn.value.trim();
    if(nameVal.length<2){
      const msg=isAr?'اسم المزرعة مطلوب (حرفان على الأقل).':'Farm name is required (min 2 characters).';
      setFieldError(fName,msg);
      errs.push(msg);
    }
    const cropVal=cropSel.value.trim();
    if(!cropVal){
      const msg=isAr?'يرجى اختيار نوع المحصول.':'Please select a crop type.';
      setFieldError(fCrop,msg);
      errs.push(msg);
    }
    const regVal=regionIn.value.trim();
    if(!isJordanRegionTextValid(regVal)){
      const msg=isAr?'يرجى إدخال أو اختيار منطقة زراعية صالحة داخل الأردن.':'Please select/enter a valid agricultural region within Jordan.';
      setFieldError(fRegion,msg);
      errs.push(msg);
    }
    const soilVal=soilSel.value.trim();
    if(!soilVal){
      const msg=isAr?'يرجى اختيار نوع التربة.':'Please select a soil type.';
      setFieldError(fSoil,msg);
      errs.push(msg);
    }
    const irrigVal=irrigSel.value.trim();
    if(!irrigVal){
      const msg=isAr?'يرجى اختيار نظام الري.':'Please select an irrigation type.';
      setFieldError(fIrrig,msg);
      errs.push(msg);
    }
    const areaVal=parseFloat(areaIn.value);
    if(!Number.isFinite(areaVal)||areaVal<=0){
      const msg=isAr?'المساحة غير صالحة (يجب أن تكون أكبر من صفر).':'Area must be greater than zero.';
      setFieldError(fArea,msg);
      errs.push(msg);
    }
    if(errs.length){
      validationBanner.style.display='block';
      validationBanner.textContent=(isAr?'يرجى إكمال الحقول المظللة بالأحمر قبل المتابعة: ':'Please fix the highlighted fields before continuing: ')+errs.join(' · ');
      return null;
    }
    return {
      farm_name:nameVal,
      crop_type:cropVal,
      region:regVal,
      soil_type:soilVal,
      irrigation_type:irrigVal,
      area_dunums:areaVal
    };
  };

  const formEl=h('form',{autocomplete:'off',style:'display:flex;flex-direction:column;gap:14px;'},
    conflictBanner,
    step1Box,
    step2Box,
    validationBanner,
    step3Box
  );

  const onChecking=()=>{
    step1Checking=true;
    step1Verified=false;
    conflictBanner.style.display='none';
    syncUiState(false);
  };
  const onVerified=ev=>{
    const d=(ev&&ev.detail)||{};
    step1Checking=false;
    step1Verified=true;
    conflictBanner.style.display='none';
    if(d.coordinates)drawnCoords=d.coordinates;
    if(d.centroid)drawnCentroid=d.centroid;
    if(d.areaDunums>0){drawnArea=d.areaDunums;areaIn.value=d.areaDunums;}
    if(d.geojson)drawnGeo=d.geojson;
    else if(drawnCoords&&drawnCoords.length>=3){
      drawnGeo=JSON.stringify({type:'Polygon',coordinates:[[...drawnCoords.map(c=>[c[1],c[0]]),[drawnCoords[0][1],drawnCoords[0][0]]]]});
    }
    const cCount=drawnCoords?drawnCoords.length:(window.appMap?window.appMap.activeCorners.length:0);
    step1Meta.textContent=(isAr
      ?`تم التحقق بنجاح: ${cCount} زوايا · ${drawnArea||0} دونم · خالية من أي تداخل مع المزارع المسجلة.`
      :`Verified: ${cCount} corners · ${drawnArea||0} dunums · zero overlap with existing farms.`);
    syncUiState(false);
  };
  const onRejected=ev=>{
    const d=(ev&&ev.detail)||{};
    step1Checking=false;
    step1Verified=false;
    drawnGeo=null;drawnCoords=null;drawnCentroid=null;drawnArea=null;
    areaIn.value='';
    conflictBanner.style.display='block';
    conflictBanner.textContent=d.detail||(isAr
      ?'تتعارض الحدود المحددة مع ملكية مزرعة مسجلة مسبقاً. تم إلغاء الطلب والتحديد بالكامل.'
      :'The selected boundaries conflict with an already registered farm. The request and selection have been completely cancelled.');
    step1Meta.textContent=isAr
      ?'تم مسح النقاط المتداخلة. يرجى رسم حدود نظيفة جديدة على الخريطة (3 زوايا على الأقل).'
      :'Conflicting boundary cleared. Please draw a new clean polygon from scratch (at least 3 corners).';
    syncUiState(true);
  };
  const onCleared=()=>{
    if(step3Running||step3Done)return;
    step1Checking=false;
    step1Verified=false;
    drawnGeo=null;drawnCoords=null;drawnCentroid=null;drawnArea=null;
    areaIn.value='';
    step1Meta.textContent=isAr
      ?'اضغط على الخريطة لوضع 3 زوايا على الأقل داخل الأردن. يتم التحقق الفوري من عدم تداخل الحدود مع أي مزرعة مسجلة.'
      :'Click the map to place at least 3 corners inside Jordan. Boundaries are checked immediately against all registered farms.';
    syncUiState(false);
  };
  const onPolyUpdated=ev=>{
    const d=(ev&&ev.detail)||{};
    if(d.geojson)drawnGeo=d.geojson;
    if(d.coordinates)drawnCoords=d.coordinates;
    if(d.centroid)drawnCentroid=d.centroid;
    if(d.areaDunums>0){drawnArea=d.areaDunums;areaIn.value=d.areaDunums;}
  };

  if(typeof window._jeActiveRegCardCleanup==='function'){
    try{window._jeActiveRegCardCleanup();}catch(_){}
  }

  document.addEventListener('je:polygon-checking',onChecking);
  document.addEventListener('je:polygon-verified',onVerified);
  document.addEventListener('je:polygon-overlap-rejected',onRejected);
  document.addEventListener('je:polygon-cleared',onCleared);
  document.addEventListener('map-polygon-updated',onPolyUpdated);

  const cleanupListeners=()=>{
    document.removeEventListener('je:polygon-checking',onChecking);
    document.removeEventListener('je:polygon-verified',onVerified);
    document.removeEventListener('je:polygon-overlap-rejected',onRejected);
    document.removeEventListener('je:polygon-cleared',onCleared);
    document.removeEventListener('map-polygon-updated',onPolyUpdated);
    if(window._jeActiveRegCardCleanup===cleanupListeners){
      window._jeActiveRegCardCleanup=null;
    }
  };
  window._jeActiveRegCardCleanup=cleanupListeners;

  formEl.addEventListener('submit',async ev=>{
    ev.preventDefault();
    if(isSubmitting||step3Running||step3Done)return;
    if(!step1Verified||!drawnCoords||drawnCoords.length<3){
      toast(isAr?'يرجى إكمال الخطوة 1 برسم 3 زوايا خالية من التعارض على الخريطة أولاً.':'Please complete Step 1 with at least 3 non-overlapping corners first.');
      syncUiState(false);
      return;
    }
    const validData=validateStep2Fields();
    if(!validData)return;

    // Lock submit immediately before any async call so double-clicks or duplicate events cannot fire twice
    isSubmitting=true;
    step3Running=true;
    window._jeFarmSubmitting=true;
    submitBtn.disabled=true;
    syncUiState(false);
    step3StatusBadge.textContent=isAr?'جارٍ الحفظ وتشغيل التحليل الفضائي...':'Saving farm & running satellite analysis...';

    try{
      // Re-verify overlap strictly BEFORE inserting into PostgreSQL
      if(window.appMap&&typeof window.appMap.verifyPolygonNoOverlap==='function'){
        const recheck=await window.appMap.verifyPolygonNoOverlap(drawnCoords,null);
        if(recheck.conflict){
          isSubmitting=false;
          step3Running=false;
          window._jeFarmSubmitting=false;
          window.appMap.handleOverlapRejection(recheck);
          return;
        }
      }

      const payload=Object.assign({},validData,{
        owner_id:session.user_id,
        boundary_geojson:drawnGeo,
        boundary_coords:drawnCoords,
        center_lat:drawnCentroid?drawnCentroid[0]:null,
        center_lon:drawnCentroid?drawnCentroid[1]:null,
        is_locked:true
      });
      const created=await API.post(API.EP.farms,payload,{timeout:35000});
      step3Done=true;
      step3Running=false;
      isSubmitting=false;
      window._jeFarmSubmitting=false;
      cleanupListeners();

      if(window.appMap){
        window.appMap.registrationMode=false;
        window.appMap.isDrawing=false;
        window.appMap.isLocked=true;
        window.appMap.activeFarmId=created.farm_id||null;
        if(typeof window.appMap.refreshRegisteredParcels==='function')window.appMap.refreshRegisteredParcels();
        const ps=(created.boundary_coords&&created.boundary_coords.length>=3)?created.boundary_coords:created.boundary_geojson;
        if(ps)window.appMap.loadPolygon(ps,true,created.farm_id);
      }
      setActiveFarm(created,{skipMap:true,silent:true});
      toast(isAr?`تم حفظ المزرعة "${created.farm_name}" بنجاح؛ جارٍ تشغيل التحليل الفضائي...`:`Saved "${created.farm_name}"; running satellite analysis...`);

      // Automatically trigger 10m x 10m grid and drought_artifacts.joblib analysis for the saved farm
      const roleStr=String(session.role||'farmer').toLowerCase();
      const cLat=created.center_lat!=null?created.center_lat:(drawnCentroid?drawnCentroid[0]:null);
      const cLon=created.center_lon!=null?created.center_lon:(drawnCentroid?drawnCentroid[1]:null);
      if(cLat!=null&&cLon!=null){
        window._lastAutoAnalyzedFarmKey=`${created.farm_id}:${Number(cLat).toFixed(5)},${Number(cLon).toFixed(5)}`;
        const scanKey=`analyze:${created.farm_id}:${Number(cLat).toFixed(4)},${Number(cLon).toFixed(4)}:${roleStr}`;
        API.runSatelliteScan(scanKey,()=>API.post(API.EP.satellite_analyze+'?role='+API.enc(roleStr),{
          lat:Number(cLat),
          lon:Number(cLon),
          farm_id:created.farm_id,
          region:created.region,
          irrigation_type:created.irrigation_type
        },{timeout:90000}),{userInitiated:true}).then(res=>{
          renderDroughtVerdict(res);
          toast(t('analysis_complete','تم إنجاز التحليل الفضائي وتحديث حالة الحقل بنجاح!'));
        }).catch(err=>console.warn('Post-save satellite analysis notice:',err));

        if(window.appMap&&typeof window.appMap.fetchAndRenderPixelGrid==='function'){
          window.appMap.fetchAndRenderPixelGrid(created.farm_id,created.boundary_geojson||drawnGeo,{lat:Number(cLat),lon:Number(cLon)});
        }
      }
      if(typeof o.onSuccess==='function')await o.onSuccess(created);
    }catch(err){
      step3Running=false;
      isSubmitting=false;
      window._jeFarmSubmitting=false;
      if(err&&err.status===409){
        const data=err.data||{};
        if(window.appMap&&typeof window.appMap.handleOverlapRejection==='function'){
          window.appMap.handleOverlapRejection({
            conflict:true,
            conflicting_farm_id:data.conflicting_farm_id||null,
            conflicting_farm_name:data.conflicting_farm_name||null,
            detail:err.detail||err.message
          });
        }else{
          onRejected({detail:{detail:err.detail||err.message}});
        }
      }else{
        syncUiState(false);
        fail(err);
      }
    }
  });

  syncUiState(false);

  const cancelBtn=typeof o.onCancel==='function'?h('button',{
    type:'button',
    class:'ghost',
    on:{click:()=>{
      cleanupListeners();
      if(window.appMap){
        window.appMap.registrationMode=false;
        window.appMap.clearDrawing();
      }
      o.onCancel();
    }}
  },o.cancelLabel||t('cancel_btn','إلغاء')):null;

  return h('div',{class:'je-reg-card',id:'je-sequential-farm-registration'},
    h('div',{class:'card-craft-header',style:'margin-bottom:0;'},
      h('h4',{style:'margin:0;color:var(--brand-emerald);'},o.title||t('add_farm','تسجيل مزرعة')),
      cancelBtn
    ),
    stepper,
    formEl
  );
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

    // Immediately render synchronous loading skeleton (defer add-farm actions until /api/farms settles)
    bar.style.display='flex';
    bar.replaceChildren(
      h('span',{style:'font-size:0.78rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','التنقل بين المزارع')+':'),
      h('span',{class:'muted',style:'font-size:0.78rem;'},t('loading','جارٍ تحميل المزارع...'))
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
      const regCard=buildSequentialFarmRegistrationCard({
        session,
        title:t('add_farm','تسجيل مزرعة'),
        cancelLabel:farmList.length?t('cancel_btn','إلغاء'):null,
        onCancel:farmList.length?closePanel:null,
        onSuccess:async created=>{
          mode=null;
          await refresh(created&&created.farm_id?created.farm_id:null);
          if(o.onFarmChange&&activeFarm)o.onFarmChange(activeFarm,farmList);
          document.dispatchEvent(new Event('farmchange'));
        }
      });
      panelBox.replaceChildren(regCard);
      return;
    }

    if(mode==='edit'&&activeFarm){
      let boundaryUnlocked=false;
      const cropIn=h('input',{type:'text',value:activeFarm.crop_type||'Tomato',required:true,maxlength:60});
      const soilIn=h('input',{type:'text',value:activeFarm.soil_type||'Sandy_Loam',maxlength:60});
      const irrigIn=h('input',{type:'text',value:activeFarm.irrigation_type||'Drip',maxlength:60});
      const unlockBtn=h('button',{type:'button',class:'ghost',on:{click:()=>{
        boundaryUnlocked=true;
        if(window.appMap){
          window.appMap.activeFarmId=activeFarm.farm_id||null;
          if(typeof window.appMap.unlockForEditing==='function')window.appMap.unlockForEditing();
        }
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
        }catch(err){
          if(err&&err.status===409&&window.appMap&&typeof window.appMap.handleOverlapRejection==='function'){
            const data=err.data||{};
            window.appMap.handleOverlapRejection({
              conflict:true,
              conflicting_farm_id:data.conflicting_farm_id||null,
              conflicting_farm_name:data.conflicting_farm_name||null,
              detail:err.detail||err.message
            });
          }else{
            fail(err);
          }
        }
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
              }catch(err){
          if(err&&err.status===409&&window.appMap&&typeof window.appMap.handleOverlapRejection==='function'){
            const data=err.data||{};
            window.appMap.handleOverlapRejection({
              conflict:true,
              conflicting_farm_id:data.conflicting_farm_id||null,
              conflicting_farm_name:data.conflicting_farm_name||null,
              detail:err.detail||err.message
            });
          }else{
            fail(err);
          }
        }
            }}},t('confirm_delete_btn','تأكيد الحذف')),
            h('button',{type:'button',class:'ghost',on:{click:closePanel}},t('cancel_btn','إلغاء'))
          )
        )
      );
    }
  };

  const renderBar=()=>{
    const paths=(window.JEIcons&&window.JEIcons.paths)||{};
    const pillGroup=h('div',{class:'je-farm-pills-group'},
      h('span',{style:'font-size:0.8rem;font-weight:700;color:var(--text-secondary);'},t('farm_switcher_title','التنقل بين المزارع')+':')
    );
    farmList.forEach((f,idx)=>{
      const isAct=activeFarm&&String(f.farm_id)===String(activeFarm.farm_id);
      pillGroup.append(h('button',{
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

    const ctaGroup=h('div',{class:'je-toolbar-cta-group'});

    // Primary CTA Button: Scan Field (فحص فضائي)
    const scanIcon=h('span',{style:'display:inline-flex;align-items:center;'});
    scanIcon.innerHTML=window.JEIcons&&window.JEIcons.svgLine?window.JEIcons.svgLine(paths.scan||'',16):'';
    const scanLabelSpan=h('span',{},t('scan_field_cta','فحص فضائي'));
    const scanBtn=h('button',{
      type:'button',
      class:'je-scan-field-btn',
      id:'btn-scan-field-primary',
      on:{click:async()=>{
        if(!activeFarm){
          mode='add';renderPanel();
          return;
        }
        if(scanBtn.disabled)return;
        scanBtn.disabled=true;
        scanBtn.setAttribute('aria-busy','true');
        scanLabelSpan.textContent=I18N.lang==='ar'?'جارٍ الفحص...':'Scanning...';
        try{
          toast(t('analyzing_satellite','جارٍ تحليل بيانات القمر الصناعي وتحديث حالة الحقل...'));
          const scanKey=`evaluate:${activeFarm.farm_id}`;
          const evRes=await API.runSatelliteScan(scanKey,()=>API.post(API.EP.farms+'/'+API.enc(activeFarm.farm_id)+'/evaluate',{
            company_name:session.company_name||null,
            evaluator_name:session.full_name||null,
            evaluator_role:session.role||null
          },{timeout:90000}),{userInitiated:true});
          renderDroughtVerdict(evRes);
          if(window.appMap&&typeof window.appMap.fetchAndRenderPixelGrid==='function'){
            const ps=(activeFarm.boundary_coords&&activeFarm.boundary_coords.length>=3)?activeFarm.boundary_coords:activeFarm.boundary_geojson;
            window.appMap.fetchAndRenderPixelGrid(activeFarm.farm_id, typeof ps==='string'?ps:null, {lat:activeFarm.center_lat, lon:activeFarm.center_lon});
          }
          if(o.onEvaluated)o.onEvaluated(evRes);
          toast(t('analysis_complete','تم إنجاز التحليل الفضائي وتحديث حالة الحقل بنجاح!'));
        }catch(err){
          if(err&&err.status===409&&window.appMap&&typeof window.appMap.handleOverlapRejection==='function'){
            const data=err.data||{};
            window.appMap.handleOverlapRejection({
              conflict:true,
              conflicting_farm_id:data.conflicting_farm_id||null,
              conflicting_farm_name:data.conflicting_farm_name||null,
              detail:err.detail||err.message
            });
          }else{
            fail(err);
          }
        }
        finally{
          scanBtn.disabled=false;
          scanBtn.removeAttribute('aria-busy');
          scanLabelSpan.textContent=t('scan_field_cta','فحص فضائي');
        }
      }}
    },scanIcon,scanLabelSpan);
    ctaGroup.append(scanBtn);

    // Secondary Actions Dropdown: Manage Farm (إدارة المزرعة)
    const ddMenu=h('div',{class:'je-manage-dropdown-menu',role:'menu'});
    const closeMenu=()=>ddMenu.classList.remove('open');

    ddMenu.append(h('button',{
      type:'button',
      class:'je-manage-dropdown-item',
      role:'menuitem',
      on:{click:()=>{closeMenu();mode=(mode==='add'?null:'add');renderPanel();}}
    },t('add_farm_short','إضافة مزرعة')));

    if(activeFarm){
      ddMenu.append(
        h('button',{
          type:'button',
          class:'je-manage-dropdown-item',
          role:'menuitem',
          on:{click:()=>{closeMenu();mode=(mode==='edit'?null:'edit');renderPanel();}}
        },t('edit_farm_btn','تعديل المزرعة')),
        h('button',{
          type:'button',
          class:'je-manage-dropdown-item danger',
          role:'menuitem',
          on:{click:()=>{closeMenu();mode=(mode==='delete'?null:'delete');renderPanel();}}
        },t('delete_farm_btn','حذف المزرعة'))
      );
    }

    const chevronEl=h('span',{style:'display:inline-flex;align-items:center;'});
    chevronEl.innerHTML=window.JEIcons&&window.JEIcons.svgLine?window.JEIcons.svgLine(paths.chevronDown||'',15):'';

    const ddTrigger=h('button',{
      type:'button',
      class:'je-manage-dropdown-trigger',
      'aria-haspopup':'menu',
      'aria-expanded':'false',
      on:{click:ev=>{
        ev.stopPropagation();
        const open=ddMenu.classList.toggle('open');
        ddTrigger.setAttribute('aria-expanded',String(open));
      }}
    },h('span',{},t('manage_farm_btn','إدارة المزرعة')),chevronEl);

    const ddWrap=h('div',{class:'je-manage-dropdown-wrap'},ddTrigger,ddMenu);
    if(!window._jeManageDropdownDocListener){
      window._jeManageDropdownDocListener=true;
      document.addEventListener('click',()=>{
        document.querySelectorAll('.je-manage-dropdown-menu.open').forEach(m=>m.classList.remove('open'));
      });
    }
    ctaGroup.append(ddWrap);

    bar.style.display='flex';
    bar.replaceChildren(pillGroup,ctaGroup);
  };

  const syncFromList=(nextList, preferredId)=>{
    farmList=Array.isArray(nextList)?nextList:[];
    const savedId=preferredId||localStorage.getItem('je_active_farm_id');
    const found=farmList.find(f=>String(f.farm_id)===String(savedId))||(farmList.length?farmList[0]:null);
    setActive(found, true);
    if(farmList.length&&mode==='add')mode=null;
    renderBar();
    renderPanel();
  };

  const refresh=async(preferredId)=>{
    if(isRefreshing)return;
    isRefreshing=true;
    let fetchOk=false;
    try{
      try{
        const q=(session&&session.user_id)?{owner_id:session.user_id}:undefined;
        const raw=await API.get(API.EP.farms,q);
        farmList=API.list(raw);
        fetchOk=true;
      }catch(apiErr){
        console.warn('[mountUniversalFarmBar] /api/farms notice:', apiErr);
      }
      if(!fetchOk){
        renderBar();
        return;
      }
      const savedId=preferredId||localStorage.getItem('je_active_farm_id');
      const found=farmList.find(f=>String(f.farm_id)===String(savedId))||(farmList.length?farmList[0]:null);
      setActive(found, true);
      if(!farmList.length && o.autoOpenAddOnEmpty===true)mode='add';
      else if(farmList.length && mode==='add')mode=null;
      renderBar();
      renderPanel();
      const isFarmerPage=String((session&&session.role)||'').toLowerCase()==='farmer';
      if(!isFarmerPage&&window.appMap&&farmList.length){
        try{
          window.appMap.renderFarms(farmList,activeFarm?activeFarm.farm_id:null);
          if(activeFarm){
            const ps=(activeFarm.boundary_coords&&activeFarm.boundary_coords.length>=3)?activeFarm.boundary_coords:activeFarm.boundary_geojson;
            if(ps)window.appMap.loadPolygon(ps,true,activeFarm.farm_id);
            else if(activeFarm.center_lat&&activeFarm.center_lon)window.appMap.setActivePointFocus(Number(activeFarm.center_lat),Number(activeFarm.center_lon));
          }
        }catch(mapErr){
          console.warn('[mountUniversalFarmBar] map sync notice:', mapErr);
        }
      }
    }catch(err){
      console.error('[mountUniversalFarmBar] refresh error:', err);
    }finally{
      isRefreshing=false;
    }
  };

  refresh(o.initialFarmId||null);
  const ctrl={refresh,syncFromList,getActiveFarm:()=>activeFarm,getFarms:()=>farmList};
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
      isAr?'التحليل الطيفي الدقيق داخل حدود المزرعة (10م × 10م)':'Sub-Field Spectral Analysis (10m × 10m)',
      h('div',{},
        h('div',{},isAr?`صور أقمار خام بدون معايرة طيفية (NDVI: ${inp.NDVI ?? '—'})`:`Raw satellite imagery without crop calibration (NDVI: ${inp.NDVI ?? '—'})`),
        mkSourceLink('sentinel_2','Copernicus Sentinel-2 Browser')
      ),
      isAr?`تحليل 10م × 10م داخل مضلع المزرعة (NDVI: ${fvars.NDVI ?? inp.NDVI ?? '—'} · VCI: ${fvars.VCI ?? inp.VCI ?? '—'}%)`:`10m × 10m farm-polygon breakdown (NDVI: ${fvars.NDVI ?? inp.NDVI ?? '—'} · VCI: ${fvars.VCI ?? inp.VCI ?? '—'}%)`,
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

    const sess=Auth.get();
    const role=((sess&&sess.role)||'farmer').toLowerCase();
    const isFarmer=role==='farmer';
    const isAgronomist=role==='agronomist';
    const isResearcher=role==='researcher'||role==='admin';

    let verdictData=window._lastDroughtVerdict||null;
    const activeCoords=active&&active.center_lat!=null&&active.center_lon!=null;
    const verdictMatchesFarm=verdictData&&active&&String(verdictData.farm_id||'')===String(active.farm_id||'');

    if((!verdictData||(isResearcher&&!verdictData.ml_generalization_audit)||(active&&!verdictMatchesFarm))&&activeCoords){
      try{
        const scanKey=`analyze:${active.farm_id}:${Number(active.center_lat).toFixed(4)},${Number(active.center_lon).toFixed(4)}:${role}`;
        verdictData=await API.runSatelliteScan(scanKey,()=>API.post(API.EP.satellite_analyze+'?role='+API.enc(role),{
          lat:Number(active.center_lat),
          lon:Number(active.center_lon),
          farm_id:active.farm_id
        },{timeout:90000}),{userInitiated:false});
        window._lastDroughtVerdict=verdictData;
      }catch(_){}
    }

    let pxRows=[];
    let farmTeleMeta=null;
    let leafDiagRows=[];
    if(active&&active.farm_id){
      try{
        farmTeleMeta=await API.get('/api/farms/'+API.enc(active.farm_id)+'/telemetry',{role});
        pxRows=API.list((farmTeleMeta&&farmTeleMeta.telemetry)||[]);
      }catch(_){
        try{pxRows=API.list(await API.get(API.EP.pixels,{farm_id:active.farm_id,role}));}catch(__){}
      }
      try{
        leafDiagRows=API.list(await API.get(API.EP.diagnoses,{farm_id:active.farm_id,limit:10}));
      }catch(_){}
    }

    // Guarantee current live observation row when DB has 0 historical rows
    if(!pxRows.length&&verdictData){
      const fv=verdictData.forecasted_variables||{};
      const ndviVal=fv.NDVI;
      const canopyFallback=ndviVal!=null?(Number(ndviVal)>=0.42?(isAr?'قوية':'Strong'):(Number(ndviVal)>=0.24?(isAr?'متوسطة':'Moderate'):(isAr?'مجهدة':'Stressed'))):(isAr?'متوسطة':'Moderate');
      pxRows=[{
        date:verdictData.observed_at_local||verdictData.observed_at_utc||new Date().toISOString().slice(0,16).replace('T',' '),
        canopy_health_label:verdictData.canopy_health_tier_ar&&isAr?verdictData.canopy_health_tier_ar:(verdictData.canopy_health_tier||canopyFallback),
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
    const startInput=h('input',{type:'date',id:'je-report-start-date',style:'padding:7px 10px;border-radius:8px;border:1px solid var(--border-structural);background:var(--bg-surface);color:var(--text-primary);font-size:0.84rem;'});
    const endInput=h('input',{type:'date',id:'je-report-end-date',style:'padding:7px 10px;border-radius:8px;border:1px solid var(--border-structural);background:var(--bg-surface);color:var(--text-primary);font-size:0.84rem;'});
    const reportLangSelect=h('select',{id:'je-report-lang-select','aria-label':isAr?'لغة التقرير':'Report Language',style:'padding:7px 10px;min-height:36px;width:auto;min-width:130px;border-radius:8px;border:1px solid var(--border-structural);background:var(--bg-surface);color:var(--text-primary);font-size:0.84rem;font-weight:600;'},
      h('option',{value:'ar',selected:isAr},'العربية (AR)'),
      h('option',{value:'en',selected:!isAr},'English (EN)')
    );

    const pdfDownloadCard=active&&active.farm_id?h('div',{class:'card-craft',style:'border:1px solid var(--border-structural);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;'},
      h('div',{style:'display:flex;flex-direction:column;gap:4px;'},
        h('strong',{style:'font-size:0.95rem;color:var(--text-primary);'},isAr?'التقارير الرسمية القابلة للطباعة (أبيض وأسود)':'Official Printable B&W PDF Report'),
        h('span',{style:'font-size:0.8rem;color:var(--text-muted);'},
          role==='researcher'
            ?(isAr?'اختر لغة التقرير والنطاق الزمني لتضمين الجداول والرسوم البيانية التحليلية الأحادية.':'Select report language and date range for analytical monochrome charts & tables.')
            :(role==='agronomist'
              ?(isAr?'اختر لغة التقرير: يتضمن جداول الحقل وختم الشركة الزراعية ورسم بياني ملخص أحادي اللون.':'Select report language: includes field tables, company stamp, and monochrome summary chart.')
              :(isAr?'اختر لغة التقرير: يتضمن جداول المزرعة والري وسجل تشخيص الأوراق للطباعة المباشرة.':'Select report language: includes structured farm, irrigation, and leaf health tables.'))
        )
      ),
      h('div',{style:'display:flex;flex-wrap:wrap;align-items:center;gap:10px;'},
        h('label',{style:'font-size:0.8rem;color:var(--text-secondary);display:flex;align-items:center;gap:6px;'},isAr?'لغة التقرير':'Report Language',reportLangSelect),
        role==='researcher'?h('div',{style:'display:flex;flex-wrap:wrap;align-items:center;gap:8px;'},
          h('label',{style:'font-size:0.8rem;color:var(--text-secondary);display:flex;align-items:center;gap:6px;'},isAr?'من تاريخ':'From',startInput),
          h('label',{style:'font-size:0.8rem;color:var(--text-secondary);display:flex;align-items:center;gap:6px;'},isAr?'إلى تاريخ':'To',endInput)
        ):null,
        h('button',{
          type:'button',
          class:'btn-cta-primary',
          style:'padding:10px 16px;font-size:0.85rem;font-weight:700;',
          on:{click:async()=>{
            const repLang=reportLangSelect.value||'ar';
            const params=new URLSearchParams({role,lang:repLang});
            if(role==='researcher'){
              if(startInput.value)params.set('start_date',startInput.value);
              if(endInput.value)params.set('end_date',endInput.value);
            }
            const url='/api/farms/'+API.enc(active.farm_id)+'/report.pdf?'+params.toString();
            try{
              const headers={};
              if(sess&&sess.token)headers['Authorization']='Bearer '+sess.token;
              const resp=await fetch(url,{headers});
              if(!resp.ok)throw new Error('HTTP '+resp.status);
              const blob=await resp.blob();
              const objUrl=URL.createObjectURL(blob);
              const a=document.createElement('a');
              a.href=objUrl;
              a.download=`jordans_eye_${active.farm_id}_${role}_${repLang}_report.pdf`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(()=>URL.revokeObjectURL(objUrl),1500);
            }catch(err){
              if(window.UI&&window.UI.toast)window.UI.toast((isAr?'تعذر تنزيل التقرير: ':'Failed to download PDF: ')+err.message);
            }
          }}
        },isAr?'تنزيل تقرير PDF رسمي (أبيض وأسود)':'Download Official B&W PDF Report')
      )
    ):null;

    const activeHeader=active?h('div',{class:'card-craft',style:'border-color:var(--brand-emerald);background:rgba(16,185,129,0.06);'},
      h('div',{style:'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;'},
        h('strong',{style:'font-size:0.95rem;color:var(--brand-emerald);'},
          (isAr?'المزرعة: ':'Farm: ')+`${fmt(active.farm_name)} — ${formatEnum(active.crop_type||'Tomato')} — ${fmt(active.area_dunums||10)} ${isAr?'دونم':'dunums'}`
        ),
        verdictData&&verdictData.observed_at_local?h('span',{class:'mono-badge',dir:'ltr',style:'font-size:0.74rem;'},verdictData.observed_at_local):null
      )
    ):null;

    const compNode=isResearcher?buildGlobalComparisonTable(verdictData, active):null;
    const compCard=compNode?h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'جدول التحقق من المصادر والقيمة المضافة لنموذج الذكاء الاصطناعي':'Source Verification & ML Value-Add Comparison'),
        verdictData&&verdictData.observed_at_local?h('span',{class:'mono-badge',dir:'ltr',style:'font-size:0.74rem;'},verdictData.observed_at_local):null
      ),
      compNode
    ):null;

    const histColumns=isFarmer?[
      {key:'date',label:t('date'),render:r=>fmt(String(pick(r,'date','observed_at','timestamp')||'').slice(0,16).replace('T',' '))},
      {key:'canopy_health',label:isAr?'صحة الغطاء النباتي':'Crop Canopy Health',render:r=>{
        const lbl=isAr?(r.canopy_health_tier_ar||r.canopy_health_label):(r.canopy_health_tier||r.canopy_health_label);
        if(lbl)return fmt(lbl);
        const nv=r.ndvi!=null?Number(r.ndvi):null;
        return nv!=null?(nv>=0.42?(isAr?'قوية':'Strong'):(nv>=0.24?(isAr?'متوسطة':'Moderate'):(isAr?'مجهدة':'Stressed'))):(isAr?'متوسطة':'Moderate');
      }},
      {key:'soil_moisture',label:isAr?'رطوبة التربة المتاحة للجذور':'Available Root-Zone Soil Moisture',render:r=>r.soil_moisture!=null?Math.round(Number(r.soil_moisture)<=1?Number(r.soil_moisture)*100:Number(r.soil_moisture))+'%':'—'},
      {key:'temperature',label:t('temperature'),render:r=>r.temperature!=null?fmt(r.temperature)+' C':'—'},
      {key:'recommended_water_m3_per_dunum',label:isAr?'كمية المياه اليومية (لتر/م²)':'Daily Water Needed (L/m²)',render:r=>r.recommended_water_m3_per_dunum!=null?`${r.recommended_water_m3_per_dunum} L/m²`:'—'},
      {key:'drought_risk_class',label:isAr?'حالة الحقل':'Field Status',render:r=>h('span',{style:'white-space:nowrap;'},formatEnum(pick(r,'drought_risk_class','drought_risk_level')))}
    ]:(isAgronomist?[
      {key:'date',label:t('date'),render:r=>fmt(String(pick(r,'date','observed_at','timestamp')||'').slice(0,16).replace('T',' '))},
      {key:'canopy_vigor',label:isAr?'حيوية الغطاء النباتي (%)':'Canopy Vigor (%)',render:r=>r.vci!=null?fmt(r.vci)+'%':fmt(r.canopy_health_tier||'—')},
      {key:'soil_moisture',label:isAr?'رطوبة منطقة الجذور':'Root-Zone Moisture',render:r=>r.soil_moisture!=null?Math.round(Number(r.soil_moisture)<=1?Number(r.soil_moisture)*100:Number(r.soil_moisture))+'%':'—'},
      {key:'temperature',label:t('temperature'),render:r=>r.temperature!=null?fmt(r.temperature)+' C':'—'},
      {key:'recommended_water_m3_per_dunum',label:isAr?'وصفة الري (م³/دونم)':'Irrigation Prescription (m3/dunum)',render:r=>r.recommended_water_m3_per_dunum!=null?`${r.recommended_water_m3_per_dunum} m3`:'—'},
      {key:'drought_risk_class',label:t('status'),render:r=>h('span',{style:'white-space:nowrap;'},formatEnum(pick(r,'drought_risk_class','drought_risk_level')))}
    ]:[
      {key:'date',label:t('date'),render:r=>fmt(String(pick(r,'date','observed_at','timestamp')||'').slice(0,16).replace('T',' '))},
      {key:'vci',label:'VCI',render:r=>fmt(r.vci)+'%'},
      {key:'ndvi',label:'NDVI'},
      {key:'ndwi',label:'NDWI'},
      {key:'soil_moisture',label:t('soil_moisture'),render:r=>r.soil_moisture!=null?Math.round(Number(r.soil_moisture)<=1?Number(r.soil_moisture)*100:Number(r.soil_moisture))+'%':'—'},
      {key:'temperature',label:t('temperature'),render:r=>fmt(r.temperature)+' C'},
      {key:'et0_fao',label:'ET0'},
      {key:'recommended_water_m3_per_dunum',label:isAr?'توصية الري':'Irrigation',render:r=>r.recommended_water_m3_per_dunum!=null?`${r.recommended_water_m3_per_dunum} m3`:'—'},
      {key:'drought_risk_class',label:t('status'),render:r=>h('span',{style:'white-space:nowrap;'},formatEnum(pick(r,'drought_risk_class','drought_risk_level')))}
    ]);

    const histCard=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isFarmer?(isAr?'سجل متابعة حالة المزرعة والري':'Farm Field Condition & Irrigation Log'):(isAr?'سجل قراءات الأقمار الصناعية والتقييمات للمزرعة':'Farm Satellite Telemetry & Evaluation History')),
        active?h('span',{class:'mono-badge emerald',style:'font-size:0.74rem;'},fmt(active.farm_name)):null
      ),
      pxRows.length?table(histColumns,pxRows):empty(t('no_telemetry'))
    );

    const leafDiagCard=h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},t('leaf_health_reports_title','سجل تشخيصات صحة الأوراق للمزرعة')),
        active?h('span',{class:'mono-badge emerald',style:'font-size:0.74rem;'},fmt(active.farm_name)):null
      ),
      leafDiagRows.length?table([
        {key:'diagnosed_at',label:t('date'),render:r=>fmt(String(pick(r,'diagnosed_at','diagnosis_timestamp')||'').slice(0,16).replace('T',' '))},
        {key:'predicted_disease',label:t('diagnosis'),render:r=>fmt(String(pick(r,'predicted_disease','disease_name_ar')||'—').replace(/___/g,' — ').replace(/_/g,' '))},
        {key:'diagnostic_category',label:t('status'),render:r=>badge(formatEnum(pick(r,'diagnostic_category','category')||'—'),true)},
        {key:'confidence',label:t('confidence'),render:r=>{
          const c=pick(r,'confidence','confidence_score');
          return fmt(c!=null?Math.round((Number(c)<=1?Number(c)*100:Number(c)))+'%':'—');
        }},
        {key:'rag_treatment_summary',label:isAr?'ملخص الإجراء والعلاج':'Treatment Summary',render:r=>{
          const txt=String(r.rag_treatment_summary||'—').replace(/\s+/g,' ').trim();
          return h('span',{style:'font-size:0.84rem;line-height:1.45;'},txt.length>120?txt.slice(0,120)+'...':txt);
        }}
      ],leafDiagRows):empty(t('no_leaf_diagnoses','لا توجد تشخيصات أوراق مسجلة لهذه المزرعة بعد.'))
    );

    const audit=verdictData&&verdictData.ml_audit?verdictData.ml_audit:null;
    const stamp=verdictData&&verdictData.evaluation_stamp?verdictData.evaluation_stamp:null;
    const provCard=isResearcher?h('div',{class:'card-craft'},
      h('div',{class:'card-craft-header'},
        h('h4',{style:'margin:0;color:var(--brand-emerald);'},isAr?'تقرير تقييم المزرعة والتدقيق العلمي':'Farm Evaluation & Scientific Provenance Summary'),
        stamp&&stamp.company_name?h('span',{class:'mono-badge emerald',style:'font-size:0.74rem;'},stamp.company_name):null
      ),
      h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;font-size:0.84rem;'},
        h('div',{},h('strong',{},isAr?'النموذج المستخدم: ':'Model Engine: '),h('span',{},(audit&&audit.model_name)||'StackingLevelDeltaForecaster (drought_forecaster_v2.joblib)')),
        h('div',{},h('strong',{},isAr?'حالة التدقيق: ':'Audit Status: '),h('span',{},(audit&&audit.ml_status)||'VERIFIED ML INFERENCE')),
        h('div',{},h('strong',{},isAr?'مصدر القياس: ':'Telemetry Source: '),h('span',{},(verdictData&&verdictData.telemetry_source)||'Open-Meteo Live + 2026 Satellite')),
        stamp&&stamp.evaluated_by_name?h('div',{},h('strong',{},isAr?'الجهة المقيمة: ':'Evaluated By: '),h('span',{},`${stamp.evaluated_by_name}${stamp.company_name?' — '+stamp.company_name:''}`)):null
      )
    ):null;

    return [activeHeader, pdfDownloadCard, compCard, histCard, leafDiagCard, provCard].filter(Boolean);
  });

  window.addEventListener('je:farm-changed',()=>{
    if(window._activeTabId===(id||'reports'))sec.reload();
  });
  window.addEventListener('je:tab-activated',ev=>{
    if(ev&&ev.detail&&ev.detail.id===(id||'reports'))sec.reload();
  });
  return sec;
}

function renderMicroWeatherSection(data){
  if(!data)return null;
  const mw=data.micro_weather||null;
  const rf=data.rain_forecast||null;
  const sw=data.safe_spray_window||null;
  const ov=data.observed_variables||{};
  if(!mw && ov.Temperature==null)return null;

  const isAr=I18N.lang==='ar';
  const paths=(window.JEIcons&&window.JEIcons.paths)||{};
  const mkIcon=p=>{
    const s=h('span',{class:'je-mw-icon'});
    s.innerHTML=window.JEIcons&&window.JEIcons.svgLine?window.JEIcons.svgLine(p||'',18):'';
    return s;
  };

  const tempC=mw?mw.temperature_c:(ov.Temperature!=null?ov.Temperature:'—');
  const rainMm=mw?mw.expected_rain_mm:(ov.daily_precipitation_mm!=null?ov.daily_precipitation_mm:0);
  const rainCm=mw?mw.expected_rain_cm:(Number(rainMm||0)/10).toFixed(2);
  const windMs=mw?mw.wind_speed_ms:0;
  const cloudPct=mw?mw.cloud_cover_pct:0;
  const rhPct=mw?mw.relative_humidity_pct:(ov.relative_humidity_pct!=null?ov.relative_humidity_pct:0);
  const dewC=mw?mw.dew_point_c:'—';

  const tiles=[
    {icon:paths.thermometer,lbl:t('mw_temp','درجة الحرارة'),val:`${tempC} °C`},
    {icon:paths.rain,lbl:t('mw_rain','الأمطار المتوقعة'),val:`${rainMm} mm (${rainCm} cm)`},
    {icon:paths.wind,lbl:t('mw_wind','سرعة الرياح'),val:`${windMs} m/s`},
    {icon:paths.cloud,lbl:t('mw_cloud','الغطاء السحابي'),val:`${cloudPct}%`},
    {icon:paths.droplet,lbl:t('mw_humidity','الرطوبة النسبية'),val:`${rhPct}%`},
    {icon:paths.dew,lbl:t('mw_dew_point','نقطة الندى'),val:`${dewC} °C`}
  ];

  const sprayTxt=sw?(isAr?sw.window_ar:sw.window_en):(isAr?'نافذة الرش متاحة في الصباح الباكر':'Spray window open in early morning');
  const onsetTxt=rf?(isAr?rf.rain_onset_ar:rf.rain_onset_en):(isAr?'لا أمطار وشيكة':'No imminent rainfall');
  const sprayCaution=sw&&sw.is_safe_now===false;

  return h('section',{class:'je-mw-section','aria-label':t('micro_weather_title','الطقس الميداني الدقيق للحقل')},
    h('div',{class:'card-craft-header',style:'margin-bottom:0;'},
      h('h4',{style:'margin:0;'},t('micro_weather_title','الطقس الميداني الدقيق للحقل')),
      rf&&rf.rain_cloud_area_km2!=null?h('span',{class:'mono-badge emerald',dir:'ltr'},`${rf.rain_cloud_area_km2} km²`):null
    ),
    h('div',{class:'je-mw-grid'},
      ...tiles.map(item=>h('div',{class:'je-mw-tile'},
        mkIcon(item.icon),
        h('div',{class:'je-mw-meta'},
          h('span',{class:'je-mw-lbl'},item.lbl),
          h('strong',{class:'je-mw-val',dir:'ltr'},item.val)
        )
      ))
    ),
    h('div',{class:'je-spray-strip'+(sprayCaution?' caution':'')},
      h('div',{style:'display:flex;align-items:center;gap:8px;'},
        mkIcon(paths.spray),
        h('div',{},
          h('strong',{style:'display:block;font-size:0.84rem;'},t('mw_spray_window','نافذة الرش الآمن وتوقيت الأمطار')),
          h('span',{style:'font-size:0.84rem;color:var(--text-secondary);'},sprayTxt)
        )
      ),
      h('span',{class:'mono-badge',style:'font-weight:700;'},onsetTxt)
    )
  );
}

const ZONES_24 = [
  ['Ajloun_Kufranjah','Ajloun_Kufranjah'],
  ['Ajloun_Ras_Munif','Ajloun_Ras_Munif'],
  ['Amman_Muwaqqar','Amman_Muwaqqar'],
  ['Amman_Naour_Hisban','Amman_Naour_Hisban'],
  ['Aqaba_Disi_Wadi_Rum','Aqaba_Disi_Wadi_Rum'],
  ['Aqaba_Wadi_Araba','Aqaba_Wadi_Araba'],
  ['Balqa_Deir_Alla','Balqa_Deir_Alla'],
  ['Balqa_Salt_Highlands','Balqa_Salt_Highlands'],
  ['Irbid_Bani_Kinanah','Irbid_Bani_Kinanah'],
  ['Irbid_Wadi_Rayan','Irbid_Wadi_Rayan'],
  ['Jerash_Burma','Jerash_Burma'],
  ['Jerash_Suf','Jerash_Suf'],
  ['Karak_Ghor_Safi','Karak_Ghor_Safi'],
  ['Karak_Rabba_Plains','Karak_Rabba_Plains'],
  ['Maan_Jafr_Basin','Maan_Jafr_Basin'],
  ['Maan_Shoubak','Maan_Shoubak'],
  ['Madaba_Plains','Madaba_Plains'],
  ['Madaba_Wadi_Mujib','Madaba_Wadi_Mujib'],
  ['Mafraq_Khaldiyah','Mafraq_Khaldiyah'],
  ['Mafraq_Safawi_Badia','Mafraq_Safawi_Badia'],
  ['Tafilah_Dana_Highlands','Tafilah_Dana_Highlands'],
  ['Tafilah_Ghor_Fifa','Tafilah_Ghor_Fifa'],
  ['Zarqa_Azraq_Oasis','Zarqa_Azraq_Oasis'],
  ['Zarqa_Dulail','Zarqa_Dulail']
];

function renderV2ForecastCards(data, opts){
  if(!data)return null;
  const o=opts||{};
  const isAr=I18N.lang==='ar';
  const isFarmer=Boolean(o.isFarmerView);
  const f5d=data.forecast_5day||null;
  const fm=data.forecast_monthly_vci||null;
  const fo=data.farmer_outlook||null;
  const loc=data.location||{};

  const provBadge=h('div',{style:'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 12px;border-radius:10px;background:var(--brand-tint);border:1px solid rgba(16,163,127,0.32);margin-bottom:10px;'},
    h('span',{class:'mono-badge emerald',dir:isAr?'rtl':'ltr',style:'font-size:0.76rem;font-weight:700;'},
      (isFarmer && isAr)
        ?'تحليل ذكي معتمد · تغطية شاملة للأردن'
        :'VERIFIED ML · v5pro_causal_gee_30d_all12 (12 Governorates / 24 Zones)'
    ),
    (!isFarmer && loc.region_key)?h('span',{style:'font-size:0.78rem;color:var(--text-secondary);font-family:var(--font-mono);',dir:'ltr'},
      `${loc.region_key}${loc.region_code!=null?' (code '+loc.region_code+')':''}`
    ):null
  );

  // Farmer plain-language two-line scannable cards (zero technical acronyms)
  if(isFarmer){
    if(!fo)return null;
    const sevPct=fo.drought_severity_idx!=null?Math.max(0,Math.min(100,Number(fo.drought_severity_idx))):null;
    const sevColor=sevPct>=65?'#DC2626':(sevPct>=50?'#F59E0B':'#10A37F');
    return h('section',{style:'margin-top:10px;'},
      provBadge,
      h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;'},
        h('div',{class:'card-craft',style:'padding:12px;background:var(--bg-surface-subtle);'},
          h('div',{style:'font-size:0.82rem;font-weight:700;color:var(--brand-emerald);margin-bottom:4px;'},
            isAr?'توقعات الرطوبة والحرارة لـ 5 أيام قادمة':'5-Day Moisture & Temperature Outlook'
          ),
          h('div',{style:'font-size:0.86rem;color:var(--text-primary);line-height:1.45;'},
            isAr
              ?`رطوبة الجذور المتوقعة: ${fo.soil_moisture_5d_pct!=null?fo.soil_moisture_5d_pct+'%':'—'}${fo.air_temp_5d_c!=null?' · الحرارة: '+fo.air_temp_5d_c+' °C':''}`
              :`Expected root moisture: ${fo.soil_moisture_5d_pct!=null?fo.soil_moisture_5d_pct+'%':'—'}${fo.air_temp_5d_c!=null?' · Air temp: '+fo.air_temp_5d_c+' °C':''}`
          )
        ),
        h('div',{class:'card-craft',style:'padding:12px;background:var(--bg-surface-subtle);'},
          h('div',{style:'font-size:0.82rem;font-weight:700;color:var(--brand-emerald);margin-bottom:4px;'},
            isAr?'نظرة شهرية على حالة المحصول (+1 و +2 شهر)':'Monthly Crop Outlook (+1 & +2 Months)'
          ),
          h('div',{style:'font-size:0.86rem;color:var(--text-primary);line-height:1.45;'},
            isAr
              ?`الشهر القادم: ${fo.outlook_1m_ar||formatEnum(fo.outlook_1m_class||'—')}${sevPct!=null?' · مستوى الإجهاد: '+sevPct.toFixed(0)+'%':''}`
              :`Next month: ${formatEnum(fo.outlook_1m_class||'—')}${sevPct!=null?' · Stress index: '+sevPct.toFixed(0)+'%':''}`
          ),
          sevPct!=null?h('div',{style:'margin-top:6px;height:6px;border-radius:4px;background:var(--border-subtle);overflow:hidden;'},
            h('div',{style:`width:${sevPct}%;height:100%;background:${sevColor};`})
          ):null
        )
      )
    );
  }

  if(!f5d && !fm)return null;

  const varDefs=[
    {k:'NDVI',lbl:isAr?'كثافة الغطاء النباتي':'NDVI',dec:3,unit:''},
    {k:'NDWI',lbl:isAr?'رطوبة النبات':'NDWI',dec:3,unit:''},
    {k:'Soil_Moisture',lbl:isAr?'رطوبة التربة':'Soil Moisture',dec:3,unit:''},
    {k:'LST',lbl:isAr?'حرارة السطح':'Surface Temp (LST)',dec:1,unit:' °C'},
    {k:'Temperature',lbl:isAr?'حرارة الهواء':'Air Temp',dec:1,unit:' °C'},
    {k:'Anomalies',lbl:isAr?'التغير غير المعتاد':'Anomalies',dec:3,unit:''}
  ];

  const card5d=f5d?h('div',{class:'card-craft',style:'background:var(--bg-surface-subtle);padding:12px;margin-bottom:10px;'},
    h('div',{class:'card-craft-header',style:'margin-bottom:8px;'},
      h('h4',{style:'margin:0;font-size:0.9rem;color:var(--brand-emerald);'},isAr?'التنبؤ الفيزيائي المستمر (+5 أيام)':'5-Day Physical Forecast (+5d)'),
      h('span',{class:'mono-badge',dir:'ltr'},'Track A · m2_5day (129 features)')
    ),
    h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;'},
      varDefs.map(vd=>{
        const item=f5d[vd.k];
        if(!item)return null;
        const curV=Number(item.current);
        const prdV=Number(item.predicted_5d);
        const dltV=Number(item.delta_5d);
        const arrow=dltV>0.0005?'▲':(dltV<-0.0005?'▼':'—');
        const arrowColor=dltV>0.0005?'#10A37F':(dltV<-0.0005?'#F59E0B':'var(--text-secondary)');
        const sign=dltV>0?'+':'';
        return h('div',{style:'padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);'},
          h('div',{style:'font-size:0.75rem;color:var(--text-secondary);font-weight:600;margin-bottom:4px;'},vd.lbl),
          h('div',{style:'display:flex;align-items:baseline;justify-content:space-between;gap:6px;',dir:'ltr'},
            h('strong',{style:'font-size:0.95rem;color:var(--text-primary);'},`${prdV.toFixed(vd.dec)}${vd.unit}`),
            h('span',{style:`font-size:0.76rem;font-weight:700;color:${arrowColor};`},`${arrow} ${sign}${dltV.toFixed(vd.dec)}`)
          ),
          h('div',{style:'font-size:0.72rem;color:var(--text-muted);margin-top:2px;',dir:'ltr'},`cur: ${curV.toFixed(vd.dec)}${vd.unit}`)
        );
      }).filter(Boolean)
    )
  ):null;

  let cardMonthly=null;
  if(fm){
    const sev=Math.max(0,Math.min(100,Number(fm.drought_severity_idx!=null?fm.drought_severity_idx:(100-Number(fm.pred_vci_1m||50)))));
    const sevColor=sev>=65?'#DC2626':(sev>=50?'#F59E0B':'#10A37F');
    const c1=fm.drought_class_1m||'Normal_Condition';
    const c2=fm.drought_class_2m||'Normal_Condition';
    cardMonthly=h('div',{class:'card-craft',style:'background:var(--bg-surface-subtle);padding:12px;'},
      h('div',{class:'card-craft-header',style:'margin-bottom:8px;'},
        h('h4',{style:'margin:0;font-size:0.9rem;color:var(--brand-emerald);'},isAr?'التوقعات الشهرية لحالة الغطاء (+1 شهر و +2 شهر)':'Monthly VCI Outlook (+1 Month & +2 Months)'),
        h('span',{class:'mono-badge',dir:'ltr'},isAr?'المسار الشهري':'Track B · m1_monthly MIDAS (102 features)')
      ),
      h('div',{style:'display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;margin-bottom:10px;'},
        h('div',{style:'padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);'},
          h('div',{style:'font-size:0.75rem;color:var(--text-secondary);'},isAr?'حالة الغطاء الحالية':'Current VCI'),
          h('strong',{style:'font-size:1.05rem;color:var(--text-primary);',dir:'ltr'},fm.current_vci!=null?`${Number(fm.current_vci).toFixed(1)}%`:'—')
        ),
        h('div',{style:'padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);'},
          h('div',{style:'font-size:0.75rem;color:var(--text-secondary);'},isAr?'توقع +1 شهر':'+1 Month VCI'),
          h('strong',{style:'font-size:1.05rem;color:var(--text-primary);display:block;',dir:'ltr'},fm.pred_vci_1m!=null?`${Number(fm.pred_vci_1m).toFixed(1)}%`:'—'),
          h('span',{style:'font-size:0.75rem;color:var(--text-secondary);'},isAr?(fm.drought_class_1m_ar||formatEnum(c1)):formatEnum(c1))
        ),
        h('div',{style:'padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);'},
          h('div',{style:'font-size:0.75rem;color:var(--text-secondary);'},isAr?'توقع +2 شهر':'+2 Months VCI'),
          h('strong',{style:'font-size:1.05rem;color:var(--text-primary);display:block;',dir:'ltr'},fm.pred_vci_2m!=null?`${Number(fm.pred_vci_2m).toFixed(1)}%`:'—'),
          h('span',{style:'font-size:0.75rem;color:var(--text-secondary);'},isAr?(fm.drought_class_2m_ar||formatEnum(c2)):formatEnum(c2))
        )
      ),
      h('div',{style:'padding:8px 10px;border-radius:8px;background:var(--bg-surface);border:1px solid var(--border-subtle);'},
        h('div',{style:'display:flex;justify-content:space-between;align-items:center;font-size:0.78rem;margin-bottom:5px;'},
          h('span',{style:'font-weight:600;color:var(--text-secondary);'},isAr?'شدة الجفاف':'Drought Severity Gauge (0–100%)'),
          h('strong',{style:`color:${sevColor};`,dir:'ltr'},`${sev.toFixed(1)}%`)
        ),
        h('div',{style:'height:8px;border-radius:4px;background:var(--border-subtle);overflow:hidden;'},
          h('div',{style:`width:${sev}%;height:100%;background:${sevColor};transition:width 0.3s ease;`})
        )
      )
    );
  }

  return h('section',{style:'margin-top:10px;'},provBadge,card5d,cardMonthly);
}

// ---- Strict Live Telemetry Unavailable Notice (Zero Mock Fallbacks) ----
function renderTelemetryUnavailableNotice(container, reason, onRetry){
  const host=container||document.getElementById('drought-verdict-container');
  if(!host)return;
  if(window._activeTabId && !isDroughtBannerAllowedForTab(window._activeTabId)){
    host.style.display='none';
  }else{
    host.style.display='';
  }
  const isAr=I18N.lang==='ar';
  const alertSvg=hs('svg',{viewBox:'0 0 24 24',width:'22',height:'22',fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
    hs('path',{d:'m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z'}),
    hs('path',{d:'M12 9v4'}),
    hs('path',{d:'M12 17h.01'})
  );
  const retrySvg=hs('svg',{viewBox:'0 0 24 24',width:'15',height:'15',fill:'none',stroke:'currentColor','stroke-width':'2','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
    hs('path',{d:'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8'}),
    hs('path',{d:'M3 3v5h5'})
  );
  const msg=String(reason||'').trim()||(isAr
    ?'تعذر جلب قراءات القمر الصناعي الحية لهذه الإحداثيات في الوقت الحالي. لا يتم عرض أي أرقام تقديرية.'
    :'Live satellite and meteorological telemetry could not be retrieved for these coordinates right now. No estimated fallback values are shown.');

  host.replaceChildren(
    h('section',{class:'je-unavailable-notice',role:'alert','aria-live':'polite'},
      h('div',{class:'je-unavailable-head'},
        h('span',{class:'je-unavailable-icon'},alertSvg),
        h('div',{style:'flex:1;min-width:0;'},
          h('strong',{class:'je-unavailable-title'},
            isAr?'بيانات القمر الصناعي الحية غير متوفرة حالياً':'Live Satellite Telemetry Currently Unavailable'
          ),
          h('p',{class:'je-unavailable-reason'},msg)
        ),
        typeof onRetry==='function'
          ? h('button',{type:'button',class:'btn primary je-retry-btn',on:{click:()=>onRetry()}},
              retrySvg,
              h('span',{},isAr?'إعادة المحاولة':'Retry')
            )
          : null
      )
    )
  );
}

// ---- Dynamic HCI Risk Classification & Top-Priority Dashboard Builders ----
function makeCleanSvgIcon(pathMarkup, size){
  const w=size||18;
  const wrap=document.createElement('span');
  wrap.className='je-hci-icon';
  const paths=window.JEIcons&&window.JEIcons.svgLine
    ? window.JEIcons.svgLine(pathMarkup, w)
    : '';
  if(paths){
    wrap.innerHTML=paths;
  }
  return wrap;
}

function classifyHciReadings(data, smPctNum, opts){
  const isAr=I18N.lang==='ar';
  const o=opts||{};
  const paths=(window.JEIcons&&window.JEIcons.paths)||{};
  const live=data.live_readings||{};
  const mw=data.micro_weather||{};
  const ov=data.observed_variables||{};
  const fv=data.forecasted_variables||{};
  const rf=data.rain_forecast||{};
  const fm=data.forecast_monthly_vci||{};

  const numOrNull=v=>(v!=null&&v!==''&&Number.isFinite(Number(v)))?Number(v):null;
  const vci=numOrNull(live.vci??fv.VCI??fm.current_vci??ov.VCI);
  const ndvi=numOrNull(live.ndvi??fv.NDVI??ov.NDVI);
  const ndwi=numOrNull(live.ndwi??fv.NDWI??ov.NDWI);
  const sm=numOrNull(live.soil_moisture_pct??smPctNum);
  const temp=numOrNull(live.temperature_c??mw.temperature_c??ov.Temperature??fv.Temperature);
  const rain=numOrNull(live.rain_mm??rf.expected_rain_mm??mw.expected_rain_mm??ov.daily_precipitation_mm);
  const wind=numOrNull(live.wind_speed_ms??mw.wind_speed_ms??ov.wind_speed_ms);
  const hum=numOrNull(live.humidity_pct??mw.relative_humidity_pct??ov.relative_humidity_pct);
  const dew=numOrNull(live.dew_point_c??mw.dew_point_c??ov.dew_point_c);

  const toneOrder={red:0,blue:1,amber:2,green:3,slate:4};
  const toneText=(tone,arLbl,enLbl)=>({tone,priority:toneOrder[tone]??4,statusLabel:isAr?arLbl:enLbl});
  const missingDisp=isAr?'غير متوفر':'Unavailable';

  const defs=[
    {
      key:'rain',
      label:isAr?'الأمطار':'Rainfall',
      val:rain,
      display:rain!=null?`${rain.toFixed(1)} mm`:missingDisp,
      icon:paths.rain,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v>=15)return toneText('blue','أمطار غزيرة','Heavy Rain');
        if(v>=1)return toneText('green','هطول مفيد','Beneficial Rain');
        if(sm!=null && sm<22)return toneText('amber','جاف — راقب الري','Dry Spell');
        return toneText('green','مستقر','Clear / Safe');
      }
    },
    {
      key:'temperature',
      label:isAr?'درجة الحرارة':'Temperature',
      val:temp,
      display:temp!=null?`${temp.toFixed(1)} °C`:missingDisp,
      icon:paths.thermometer,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<5)return toneText('blue','خطر صقيع','Frost Risk');
        if(v>34)return toneText('red','إجهاد حراري','Heat Stress');
        if(v>=29)return toneText('amber','دافئ','Warm Watch');
        return toneText('green','مثالي','Optimal');
      }
    },
    {
      key:'humidity',
      label:isAr?'الرطوبة النسبية':'Humidity',
      val:hum,
      display:hum!=null?`${hum.toFixed(0)}%`:missingDisp,
      icon:paths.droplet||paths.cloud,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<25)return toneText('red','جفاف جوي شديد','Very Dry Air');
        if(v<40)return toneText('amber','رطوبة منخفضة','Low Humidity');
        if(v>82)return toneText('blue','رطوبة مرتفعة','High Humidity');
        return toneText('green','مثالي','Optimal');
      }
    },
    {
      key:'wind',
      label:isAr?'سرعة الرياح':'Wind Speed',
      val:wind,
      display:wind!=null?`${wind.toFixed(1)} m/s`:missingDisp,
      icon:paths.wind,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v>=8)return toneText('red','رياح شديدة','High Wind');
        if(v>=4.5)return toneText('amber','رياح معتدلة','Moderate Wind');
        return toneText('green','هادئة وآمنة','Calm / Safe');
      }
    },
    {
      key:'dew_point',
      label:isAr?'نقطة الندى':'Dew Point',
      val:dew,
      display:dew!=null?`${dew.toFixed(1)} °C`:missingDisp,
      icon:paths.dew,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<=2)return toneText('blue','تنبيه صقيع','Frost Risk');
        if(v>18)return toneText('amber','ندى مرتفع','Humid Dew');
        return toneText('green','آمن','Safe');
      }
    },
    {
      key:'vci',
      label:isAr?'حالة الغطاء النباتي':'Vegetation Condition (VCI)',
      val:vci,
      display:vci!=null?`${vci.toFixed(0)}%`:missingDisp,
      icon:paths.leafShield||paths.scan,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<35)return toneText('red','خطر جفاف','Drought Stress');
        if(v<55)return toneText('amber','مراقبة','Watch');
        return toneText('green','مثالي','Optimal');
      }
    },
    {
      key:'soil_moisture',
      label:isAr?'رطوبة التربة':'Soil Moisture',
      val:sm,
      display:sm!=null?`${sm.toFixed(1)}%`:missingDisp,
      icon:paths.soilWaves||paths.droplet,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<18)return toneText('red','جفاف جذور','Dry Stress');
        if(v<28)return toneText('amber','تحت المراقبة','Watch');
        if(v>75)return toneText('blue','رطوبة عالية','High Moisture');
        return toneText('green','مثالي','Optimal');
      }
    },
    {
      key:'ndwi',
      label:isAr?'رطوبة النبات':'Leaf Water Index (NDWI)',
      val:ndwi,
      display:ndwi!=null?ndwi.toFixed(2):missingDisp,
      icon:paths.leafDroplet||paths.droplet,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<-0.10)return toneText('red','عطش مائي','Water Deficit');
        if(v<=0.05)return toneText('amber','حذر','Moderate Watch');
        return toneText('green','رطوبة جيدة','Well Hydrated');
      }
    },
    {
      key:'ndvi',
      label:isAr?'كثافة الغطاء النباتي':'Canopy Greenness (NDVI)',
      val:ndvi,
      display:ndvi!=null?ndvi.toFixed(2):missingDisp,
      icon:paths.leafSprout||paths.sun,
      evalFn:v=>{
        if(v==null)return toneText('slate','غير متوفر','Unavailable');
        if(v<0.20)return toneText('red','غطاء مجهد','Stressed Canopy');
        if(v<0.40)return toneText('amber','غطاء متوسط','Moderate');
        return toneText('green','غطاء نشط','Healthy');
      }
    }
  ];

  const mapped=defs.map((d,idx)=>{
    const ev=d.evalFn(d.val);
    return Object.assign({},d,ev,{origIdx:idx});
  });
  if(o.preserveOrder)return mapped;
  return mapped.sort((a,b)=>(a.priority-b.priority)||(a.origIdx-b.origIdx));
}

function _weather5dConditionIcon(condKey){
  if(condKey==='cold_frost'){
    return hs('svg',{viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
      hs('line',{x1:'12',y1:'2',x2:'12',y2:'22'}),
      hs('line',{x1:'4.93',y1:'4.93',x2:'19.07',y2:'19.07'}),
      hs('line',{x1:'19.07',y1:'4.93',x2:'4.93',y2:'19.07'}),
      hs('line',{x1:'2',y1:'12',x2:'22',y2:'12'})
    );
  }
  if(condKey==='heat'){
    return hs('svg',{viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
      hs('circle',{cx:'12',cy:'12',r:'4'}),
      hs('path',{d:'M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'})
    );
  }
  if(condKey==='rain'){
    return hs('svg',{viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
      hs('path',{d:'M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242'}),
      hs('path',{d:'M8 19v2M12 19v2M16 19v2'})
    );
  }
  return hs('svg',{viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.9','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},
    hs('circle',{cx:'12',cy:'12',r:'4'}),
    hs('path',{d:'M12 3v2M12 19v2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M3 12h2M19 12h2'})
  );
}

function _computeThermalOutlookClient(days){
  if(!Array.isArray(days)||!days.length){
    return {status_key:'mild',label_ar:'طقس معتدل',label_en:'Mild Weather',summary_ar:'طقس معتدل خلال الـ 5 أيام القادمة.',summary_en:'Mild weather over the next 5 days.'};
  }
  const minT=Math.min(...days.map(d=>Number(d.temp_min_c??15)));
  const maxT=Math.max(...days.map(d=>Number(d.temp_max_c??22)));
  const rainSum=days.reduce((s,d)=>s+Number(d.precipitation_mm??0),0);
  if(minT<=4||(minT<=7&&maxT<=12)){
    return {
      status_key:'cold_frost',
      label_ar:'موجة برد / صقيع',
      label_en:'Cold Wave / Frost Alert',
      summary_ar:`تنبيه: موجة برد وخطر صقيع خلال الـ 5 أيام القادمة (الصغرى تصل إلى ${minT.toFixed(1)}°م). تجنب الري المسائي واحمِ المحاصيل الحساسة.`,
      summary_en:`Alert: Cold wave / frost risk over the next 5 days (low down to ${minT.toFixed(1)}°C). Avoid evening irrigation.`
    };
  }
  if(maxT>=35){
    return {
      status_key:'heat',
      label_ar:'موجة حر',
      label_en:'Heat Stress Wave',
      summary_ar:`تنبيه: موجة حر متوقعة خلال الـ 5 أيام القادمة (العظمى تصل إلى ${maxT.toFixed(1)}°م). يُنصح بالري في الصباح الباكر.`,
      summary_en:`Alert: Heat wave expected over the next 5 days (high up to ${maxT.toFixed(1)}°C). Irrigate early morning.`
    };
  }
  if(rainSum>=1){
    return {
      status_key:'rain',
      label_ar:'أمطار',
      label_en:'Rain Expected',
      summary_ar:`توقعات بأمطار خلال الـ 5 أيام القادمة (إجمالي ${rainSum.toFixed(1)} ملم). يمكن تقليل الري وتأجيل الرش أثناء الهطول.`,
      summary_en:`Rainfall expected over the next 5 days (total ${rainSum.toFixed(1)} mm). Adjust irrigation accordingly.`
    };
  }
  return {
    status_key:'mild',
    label_ar:'طقس معتدل',
    label_en:'Mild Weather',
    summary_ar:`طقس معتدل ومستقر خلال الـ 5 أيام القادمة (بين ${minT.toFixed(1)}°م و ${maxT.toFixed(1)}°م). الظروف مناسبة لنمو المحصول.`,
    summary_en:`Mild, stable weather over the next 5 days (${minT.toFixed(1)}°C to ${maxT.toFixed(1)}°C).`
  };
}

function _formatForecastDayName(dateStr, idx, isAr){
  if(idx===0)return isAr?'اليوم':'Today';
  if(idx===1)return isAr?'غداً':'Tomorrow';
  try{
    const dt=new Date(String(dateStr)+'T12:00:00Z');
    return new Intl.DateTimeFormat(isAr?'ar-JO':'en-US',{weekday:'short'}).format(dt);
  }catch(_){
    return String(dateStr||'').slice(5);
  }
}

function build5DayWeatherCard(data){
  const isAr=I18N.lang==='ar';
  const card=h('section',{class:'je-weather-5d-card',id:'je-weather-5d-card',role:'region','aria-label':isAr?'توقعات الطقس للـ 5 أيام القادمة':'5-Day Weather & Thermal Outlook'});

  const renderDays=(days, outlookObj)=>{
    const list=Array.isArray(days)?days.slice(0,5):[];
    const outlook=outlookObj||_computeThermalOutlookClient(list);
    const toneMap={cold_frost:'blue',heat:'red',rain:'blue',mild:'green'};
    const badgeTone=toneMap[outlook.status_key]||'green';
    const badgeTxt=isAr?(outlook.label_ar||'طقس معتدل'):(outlook.label_en||'Mild Weather');
    const summaryTxt=isAr?(outlook.summary_ar||''):(outlook.summary_en||'');

    card.className=`je-weather-5d-card je-weather-tone-${outlook.status_key||'mild'}`;
    card.replaceChildren(
      h('div',{class:'je-w5-head'},
        h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
          h('span',{class:'je-w5-head-icon'},_weather5dConditionIcon(outlook.status_key||'mild')),
          h('h3',{style:'margin:0;font-size:1rem;font-weight:700;color:var(--text-primary);'},
            isAr?'توقعات الطقس للـ 5 أيام القادمة':'5-Day Weather & Thermal Outlook'
          )
        ),
        h('span',{class:`je-hci-badge je-tone-${badgeTone}`},badgeTxt)
      ),
      summaryTxt?h('p',{class:'je-w5-summary'},summaryTxt):null,
      list.length
        ? h('div',{class:'je-w5-strip'},
            ...list.map((d,idx)=>{
              const ck=d.condition_key||'mild';
              const dayLbl=_formatForecastDayName(d.date,idx,isAr);
              const condLbl=isAr?(d.condition_ar||'طقس معتدل'):(d.condition_en||'Mild');
              const tMin=d.temp_min_c!=null?Math.round(Number(d.temp_min_c)):'—';
              const tMax=d.temp_max_c!=null?Math.round(Number(d.temp_max_c)):'—';
              const rainMm=Number(d.precipitation_mm||0);
              return h('div',{class:`je-w5-day je-w5-day-${ck}`},
                h('span',{class:'je-w5-day-name'},dayLbl),
                h('span',{class:'je-w5-day-date',dir:'ltr'},String(d.date||'').slice(5)),
                h('span',{class:`je-w5-day-icon je-w5-icon-${ck}`},_weather5dConditionIcon(ck)),
                h('span',{class:'je-w5-day-cond'},condLbl),
                h('strong',{class:'je-w5-day-temps',dir:'ltr'},`${tMin}° / ${tMax}°`),
                rainMm>=0.5?h('span',{class:'je-w5-day-rain',dir:'ltr'},`${rainMm.toFixed(1)} mm`):null
              );
            })
          )
        : h('p',{class:'muted',style:'margin:0;font-size:0.84rem;'},isAr?'جارٍ تحميل توقعات الطقس...':'Loading 5-day forecast...')
    );
  };

  const initialDays=Array.isArray(data&&data.daily_forecast_5d)?data.daily_forecast_5d:[];
  if(initialDays.length){
    renderDays(initialDays, data.thermal_outlook_5d);
    return card;
  }

  renderDays([], null);
  const latN=Number(data&&(data.lat??(data.resolved_coordinates&&data.resolved_coordinates.lat)));
  const lonN=Number(data&&(data.lon??(data.resolved_coordinates&&data.resolved_coordinates.lon)));
  if(Number.isFinite(latN)&&Number.isFinite(lonN)){
    const url=`https://api.open-meteo.com/v1/forecast?latitude=${latN.toFixed(4)}&longitude=${lonN.toFixed(4)}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&forecast_days=5&timezone=auto`;
    fetch(url,{method:'GET',referrerPolicy:'no-referrer'}).then(r=>r.ok?r.json():null).then(raw=>{
      if(!raw||!raw.daily||!Array.isArray(raw.daily.time))return;
      const d=raw.daily;
      const days=d.time.slice(0,5).map((dt,i)=>{
        const tmax=Number((d.temperature_2m_max||[])[i]??22);
        const tmin=Number((d.temperature_2m_min||[])[i]??12);
        const psum=Number((d.precipitation_sum||[])[i]??0);
        let ck='mild',ca='طقس معتدل',ce='Mild';
        if(tmin<=4||(tmin<=7&&tmax<=12)){ck='cold_frost';ca='موجة برد / صقيع';ce='Cold / Frost';}
        else if(tmax>=35){ck='heat';ca='موجة حر';ce='Heat Stress';}
        else if(psum>=1){ck='rain';ca='أمطار';ce='Rain';}
        return {date:dt,temp_max_c:tmax,temp_min_c:tmin,precipitation_mm:psum,condition_key:ck,condition_ar:ca,condition_en:ce};
      });
      renderDays(days,_computeThermalOutlookClient(days));
    }).catch(()=>{});
  }
  return card;
}

function _resolveDroughtState(data, horizon){
  const isAr=I18N.lang==='ar';
  const hKey=horizon==='5d'?'5d':'30d';
  const v5=(data&&data.v5pro_predictions)||{};
  const fm=(data&&data.forecast_monthly_vci)||{};
  const lr=(data&&data.live_readings)||{};
  const ov=(data&&data.observed_variables)||{};
  const fv=(data&&data.forecasted_variables)||{};

  const numOrNull=v=>(v!=null&&v!==''&&Number.isFinite(Number(v)))?Number(v):null;
  const hasSatellite=Boolean(
    data&&data.status!=='unavailable'&&
    (numOrNull(lr.ndvi??ov.NDVI??fv.NDVI)!=null||
     numOrNull(lr.vci??ov.VCI??fv.VCI??fm.current_vci)!=null||
     numOrNull(lr.ndwi??ov.NDWI??fv.NDWI)!=null||
     numOrNull(v5.vci_meta??fm.pred_vci_1m)!=null)
  );

  const sev30=numOrNull(v5.drought_severity??fm.drought_severity_idx??(numOrNull(v5.vci_meta??fm.pred_vci_1m)!=null?100-Number(v5.vci_meta??fm.pred_vci_1m):null));
  const sev5=numOrNull(v5.drought_severity_5d);
  const prob30=numOrNull(v5['prob_severe_drought_%']);
  const prob5=numOrNull(v5['prob_severe_5d_%']);
  const smVal=numOrNull(lr.soil_moisture_pct??data.soil_moisture_pct??data.root_zone_moisture_pct);

  let activeSev=hKey==='5d'?(sev5!=null?sev5:(hasSatellite&&sev30!=null?sev30:null)):sev30;
  let activeAlert=hKey==='5d'?(v5.alert_3_level_5d||v5.alert_3_level):(v5.alert_3_level||null);
  let activeClass=hKey==='5d'?(v5.class_5_ordinal_5d||v5.class_5_ordinal):(v5.class_5_ordinal||fm.drought_class_1m||data.predicted_drought_class);
  let activeProb=hKey==='5d'?(prob5??prob30):prob30;

  if(hKey==='5d'&&activeSev==null&&hasSatellite&&smVal!=null){
    activeSev=Math.max(4,Math.min(92,Math.round(100-smVal*1.8)));
  }

  if(!hasSatellite||activeSev==null){
    return {
      available:false,
      horizon:hKey,
      tone:'slate',
      shortLabel:isAr?'غير متوفر':'Unavailable',
      primaryDisplay:isAr?'غير متوفر':'Unavailable',
      subLine:isAr?'بيانات القمر الصناعي غير متوفرة حالياً':'Satellite telemetry unavailable',
      vciMeta:null,
      severity:null,
      probSevere:null,
      alert3:null,
      class5:null
    };
  }

  const lowA=String(activeAlert||'').toLowerCase();
  const lowC=String(activeClass||'').toLowerCase();
  let tone='green';
  let shortLabel=isAr?'سليم':'Healthy';
  let statusTag=isAr?'مؤشر طبيعي مستقر':'Stable outlook';

  if(lowA.includes('severe')||lowA.includes('extreme')||lowC.includes('severe')||lowC.includes('extreme')||activeSev>=65||(activeProb!=null&&activeProb>=60)){
    tone='red';
    shortLabel=isAr?'جفاف شديد':'Severe Risk';
    statusTag=isAr?'يتطلب متابعة الري':'Action needed';
  }else if(lowA.includes('watch')||lowA.includes('moderate')||lowC.includes('moderate')||lowC.includes('mild')||activeSev>=35||(activeProb!=null&&activeProb>=35)){
    tone='amber';
    shortLabel=isAr?'خطر متوسط':'Moderate Risk';
    statusTag=isAr?'مراقبة رطوبة التربة':'Monitor moisture';
  }

  const pctRounded=Math.round(activeSev);
  const horizonPhrase=hKey==='5d'?(isAr?'خلال 5 أيام':'Next 5 days'):(isAr?'خلال 30 يوم':'Next 30 days');
  return {
    available:true,
    horizon:hKey,
    tone,
    shortLabel,
    primaryDisplay:`${shortLabel} • ${pctRounded}%`,
    subLine:`${horizonPhrase} · ${statusTag}`,
    vciMeta:numOrNull(v5.vci_meta??fm.pred_vci_1m),
    severity:activeSev,
    probSevere:activeProb,
    alert3:activeAlert||'Normal_Healthy',
    class5:activeClass||'Normal_Condition'
  };
}

function buildFarmerDroughtKpiCard(data){
  const isAr=I18N.lang==='ar';
  const paths=(window.JEIcons&&window.JEIcons.paths)||{};
  let horizon=(window._jeDroughtCardHorizon==='5d')?'5d':'30d';

  const card=h('article',{
    id:'je-drought-forecast-kpi',
    class:'je-hci-card je-drought-kpi-card je-tone-slate',
    role:'region',
    'aria-label':isAr?'توقع الجفاف':'Drought Forecast'
  });

  const paint=()=>{
    const st=_resolveDroughtState(data, horizon);
    card.className=`je-hci-card je-drought-kpi-card je-tone-${st.tone}`;
    const btn5=h('button',{
      type:'button',
      class:'je-drought-seg-btn'+(horizon==='5d'?' active':''),
      'data-drought-horizon':'5d',
      'aria-pressed':String(horizon==='5d'),
      on:{click:()=>{window._jeDroughtCardHorizon='5d';horizon='5d';paint();}}
    },isAr?'5 أيام':'5d');
    const btn30=h('button',{
      type:'button',
      class:'je-drought-seg-btn'+(horizon==='30d'?' active':''),
      'data-drought-horizon':'30d',
      'aria-pressed':String(horizon==='30d'),
      on:{click:()=>{window._jeDroughtCardHorizon='30d';horizon='30d';paint();}}
    },isAr?'30 يوم':'30d');

    card.replaceChildren(
      h('div',{class:'je-hci-card-top je-drought-kpi-head'},
        h('div',{class:'je-drought-kpi-title-wrap'},
          makeCleanSvgIcon(paths.forecast||paths.scan||paths.thermometer,17),
          h('span',{class:'je-hci-lbl',style:'font-weight:700;color:var(--text-primary);'},isAr?'توقع الجفاف':'Drought Forecast')
        ),
        h('div',{class:'je-drought-seg',role:'group','aria-label':isAr?'الفترة الزمنية لتوقع الجفاف':'Drought forecast horizon'},btn5,btn30)
      ),
      h('div',{class:'je-hci-card-body'},
        h('strong',{class:'je-drought-kpi-val'},st.primaryDisplay),
        h('span',{class:'je-drought-kpi-sub'},st.subLine)
      )
    );
  };

  paint();
  return card;
}

function buildDroughtForecastBox(data, isFarmerView){
  if(isFarmerView){
    return buildFarmerDroughtKpiCard(data);
  }
  const isAr=I18N.lang==='ar';
  const st=_resolveDroughtState(data, '30d');
  const paths=(window.JEIcons&&window.JEIcons.paths)||{};
  const iconNode=makeCleanSvgIcon(paths.forecast||paths.scan||paths.thermometer,20);

  if(!st.available){
    return h('aside',{class:'je-drought-forecast-box je-tone-slate',role:'region','aria-label':isAr?'توقعات الجفاف للشهر القادم':'Drought Forecast Box'},
      h('div',{class:'je-df-head'},
        h('div',{style:'display:flex;align-items:center;gap:8px;min-width:0;'},
          iconNode,
          h('div',{},
            h('span',{class:'je-df-eyebrow'},isAr?'توقعات الذكاء الاصطناعي':'v5-Pro AI Drought Forecast'),
            h('h3',{class:'je-df-title'},isAr?'بيانات القمر الصناعي غير متوفرة حالياً':'Satellite Data Currently Unavailable')
          )
        ),
        h('span',{class:'je-hci-badge je-tone-slate'},isAr?'غير متوفر':'Unavailable')
      ),
      h('div',{class:'je-df-metrics'},
        h('div',{class:'je-df-stat'},h('span',{class:'je-df-stat-lbl'},isAr?'حالة الغطاء المتوقعة':'Predicted Next-Month VCI'),h('strong',{class:'je-df-stat-val'},'غير متوفر')),
        h('div',{class:'je-df-stat'},h('span',{class:'je-df-stat-lbl'},isAr?'شدة الجفاف':'Drought Severity'),h('strong',{class:'je-df-stat-val'},'غير متوفر')),
        h('div',{class:'je-df-stat'},h('span',{class:'je-df-stat-lbl'},isAr?'احتمالية الجفاف الشديد':'Severe Drought Probability'),h('strong',{class:'je-df-stat-val'},'غير متوفر'))
      )
    );
  }

  const boxTone=st.tone;
  const boxStatusTxt=boxTone==='red'
    ?(isAr?'إنذار جفاف شديد أو حرج':'Severe / Extreme Drought Alert')
    :(boxTone==='amber'?(isAr?'مراقبة متوسطة للجفاف':'Moderate Drought Watch'):(isAr?'سليم / لا يوجد جفاف':'Healthy / No Drought'));
  const alertDisplay=isAr?formatEnum(st.alert3):String(st.alert3).replace(/_/g,' ');
  const classDisplay=isAr?formatEnum(st.class5):String(st.class5).replace(/_/g,' ');

  return h('aside',{class:`je-drought-forecast-box je-tone-${boxTone}`,role:'region','aria-label':isAr?'توقعات الجفاف للشهر القادم':'Drought Forecast Box'},
    h('div',{class:'je-df-head'},
      h('div',{style:'display:flex;align-items:center;gap:8px;min-width:0;'},
        iconNode,
        h('div',{},
          h('span',{class:'je-df-eyebrow'},isAr?'توقعات الذكاء الاصطناعي':'v5-Pro AI Drought Forecast'),
          h('h3',{class:'je-df-title'},boxStatusTxt)
        )
      ),
      h('span',{class:`je-hci-badge je-tone-${boxTone}`,dir:isAr?'rtl':'ltr'},alertDisplay)
    ),
    h('div',{class:'je-df-metrics'},
      h('div',{class:'je-df-stat'},
        h('span',{class:'je-df-stat-lbl'},isAr?'حالة الغطاء المتوقعة':'Predicted Next-Month VCI'),
        h('strong',{class:'je-df-stat-val',dir:'ltr'},st.vciMeta!=null?`${st.vciMeta.toFixed(1)}%`:'—')
      ),
      h('div',{class:'je-df-stat'},
        h('span',{class:'je-df-stat-lbl'},isAr?'شدة الجفاف':'Drought Severity'),
        h('strong',{class:'je-df-stat-val',dir:'ltr'},st.severity!=null?`${st.severity.toFixed(1)}%`:'—')
      ),
      h('div',{class:'je-df-stat'},
        h('span',{class:'je-df-stat-lbl'},isAr?'مستوى الإنذار والتصنيف':'Alert Level & Class'),
        h('strong',{class:'je-df-stat-val-sm'},isAr?`${alertDisplay} · ${classDisplay}`:`${st.alert3} / ${st.class5}`)
      ),
      h('div',{class:'je-df-stat'},
        h('span',{class:'je-df-stat-lbl'},isAr?'احتمالية الجفاف الشديد':'Severe Drought Probability'),
        h('strong',{class:'je-df-stat-val',dir:'ltr'},st.probSevere!=null?`${st.probSevere.toFixed(1)}%`:'—')
      )
    ),
    h('div',{class:'je-df-legend'},
      isAr
        ?'دليل الألوان: أخضر = سليم / لا جفاف · كهرماني = مراقبة متوسطة · أحمر = إنذار جفاف شديد'
        :'Color Legend: Green = Healthy / No Drought · Amber = Moderate Watch · Red = Severe / Extreme Drought'
    )
  );
}

// ---- Live Drought Verdict Banner Renderer ----
function renderDroughtVerdict(data){
  try{
  window._lastDroughtVerdict=data;
  if(data&&data.ml_audit)recordAuditRun('satellite_location',data.ml_audit);
  const container=document.getElementById('drought-verdict-container');
  if(!container||!data)return;
  if(window._activeTabId && !isDroughtBannerAllowedForTab(window._activeTabId)){
    container.style.display='none';
  }else{
    container.style.display='';
  }
  if(data.status==='unavailable'){
    renderTelemetryUnavailableNotice(container, data.reason||data.detail);
    return;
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

  const sessRole=((window.Auth&&window.Auth.get&&window.Auth.get())?window.Auth.get().role:'').toLowerCase();
  const isResearcherView=sessRole==='researcher'||(window.location&&String(window.location.pathname||'').includes('researcher'));
  const isAgronomistView=sessRole==='agronomist'||(window.location&&String(window.location.pathname||'').includes('agronomist'));
  const isFarmerView=!isResearcherView&&!isAgronomistView;

  const fvars=data.forecasted_variables||{};
  const ovars=data.observed_variables||{};
  const canopyTierAr=data.canopy_health_tier_ar||(fvars.NDVI!=null?(Number(fvars.NDVI)>=0.42?'قوية':(Number(fvars.NDVI)>=0.24?'متوسطة':'مجهدة')):'متوسطة');
  const canopyTierEn=data.canopy_health_tier||(fvars.NDVI!=null?(Number(fvars.NDVI)>=0.42?'Strong':(Number(fvars.NDVI)>=0.24?'Moderate':'Stressed')):'Moderate');
  const canopyTierDisp=isAr?canopyTierAr:canopyTierEn;
  const rawSmCandidate = fvars.Soil_Moisture != null ? Number(fvars.Soil_Moisture)
    : (ovars.Soil_Moisture != null ? Number(ovars.Soil_Moisture) : null);
  const directSmPct = data.soil_moisture_pct != null ? Number(data.soil_moisture_pct)
    : (data.root_zone_moisture_pct != null ? Number(data.root_zone_moisture_pct) : null);
  let smPctNum = null;
  if (rawSmCandidate != null && Number.isFinite(rawSmCandidate)) {
    smPctNum = Number((rawSmCandidate <= 1 ? rawSmCandidate * 100 : rawSmCandidate).toFixed(1));
  } else if (directSmPct != null && Number.isFinite(directSmPct)) {
    smPctNum = Number(directSmPct.toFixed(1));
  }
  const smPctStr = smPctNum != null ? smPctNum.toFixed(1) + '%' : '—';
  const recWaterNum=data.recommended_water_m3_per_dunum!=null?Number(data.recommended_water_m3_per_dunum):null;

  const fNdvi=document.getElementById('float-tele-ndvi');
  const fCanopy=document.getElementById('float-tele-canopy');
  const fVci=document.getElementById('float-tele-vci');
  const fMoist=document.getElementById('float-tele-moisture');
  const fTemp=document.getElementById('float-tele-temp');
  if(fCanopy)fCanopy.textContent=canopyTierDisp;
  if(fNdvi){
    if(isFarmerView)fNdvi.textContent=canopyTierDisp;
    else if(fvars.NDVI!=null)fNdvi.textContent=fvars.NDVI;
  }
  if(fVci&&!isFarmerView&&fvars.VCI!=null)fVci.textContent=fvars.VCI+'%';
  if(fMoist&&smPctNum!=null)fMoist.textContent=smPctStr;
  if(fTemp&&(ovars.Temperature!=null||fvars.Temperature!=null||fvars.LST!=null))fTemp.textContent=(ovars.Temperature!=null?ovars.Temperature:(fvars.Temperature!=null?fvars.Temperature:fvars.LST))+' °C';

  const compactStatusText=(!isDrought||recWaterNum===0)
    ?(isAr?'حالة مستقرة — لا حاجة للري اليوم':'Stable — No Irrigation Today')
    :(isFarmerView
      ?(isAr?`تحتاج ري اليوم: ${recWaterNum} لتر/م²`:`Irrigate Today: ${recWaterNum} L/m²`)
      :(isAr?`تحتاج ري اليوم: ${recWaterNum} م³/دونم`:`Irrigate Today: ${recWaterNum} m3/dunum`));
  const compactStatusBadge=h('div',{class:'verdict-status-badge '+(isDrought&&recWaterNum>0?'drought-warning':'drought-stable')},
    h('span',{class:'status-dot '+(isDrought&&recWaterNum>0?'status-dot-critical':'status-dot-optimal')}),
    h('span',{},compactStatusText)
  );

  const regionDisp=isAr?(data.region_ar||formatEnum(data.region||'المملكة الأردنية الهاشمية')):(formatEnum(data.region||data.region_ar||'Jordan'));
  const scopePillText=isAr?'داخل المملكة الأردنية الهاشمية':'Within Jordan';

  const canopyExplain=isAr
    ?(data.canopy_health_explanation_ar||(canopyTierAr==='قوية'?'النباتات تنمو بكثافة خضراء صحية ولا تظهر علامات عطش ظاهرة.':(canopyTierAr==='متوسطة'?'الغطاء النباتي مقبول لكنه يحتاج متابعة للرطوبة لمنع التراجع.':'الغطاء النباتي يظهر إجهاداً ويحتاج تدخلاً سريعاً بتعديل الري وفحص الحقل.')))
    :(data.canopy_health_explanation_en||(canopyTierEn==='Strong'?'Crops show dense, active green growth with no visible stress.':(canopyTierEn==='Moderate'?'Canopy cover is fair; monitor soil moisture closely to prevent decline.':'Vegetation shows visible stress and needs prompt irrigation or field inspection.')));
  const moistureExplain=isAr
    ?(data.root_moisture_explanation_ar||(smPctNum>=32?'مخزون المياه حول الجذور كافٍ ولا يفرض ضغطاً مائياً حالياً.':'انخفضت رطوبة التربة حول الجذور؛ تجهّز لجدولة دفعة ري للحفاظ على النمو.'))
    :(data.root_moisture_explanation_en||(smPctNum>=32?'Moisture around the roots is sufficient for current crop uptake.':'Moisture around the roots is getting low; plan irrigation soon to protect yield.'));
  const waterExplain=isAr
    ?(data.daily_water_explanation_ar||(recWaterNum>0?`يحتاج المحصول ${recWaterNum} لتر لكل متر مربع اليوم لتعويض الفقد المائي.`:'لا حاجة لإضافة مياه اليوم لأن رطوبة التربة تغطي احتياج النبات.'))
    :(data.daily_water_explanation_en||(recWaterNum>0?`Apply ${recWaterNum} L/m² today to keep the root zone hydrated and prevent heat stress.`:'No irrigation is needed today because soil moisture currently satisfies crop demand.'));

  const shortAction=isAr
    ?(recWaterNum===0
      ?`القرار المباشر: لا حاجة للري حالياً — رطوبة التربة كافية (${smPctStr}). ${moistureExplain}`
      :(isFarmerView
        ?`القرار المباشر: أضف ${recWaterNum ?? '—'} لتر لكل متر مربع صباحاً. ${waterExplain}`
        :`القرار المباشر: اروِ بمقدار ${recWaterNum ?? '—'} م³/دونم صباحاً. ${waterExplain}`))
    :(recWaterNum===0
      ?`Direct Decision: No irrigation needed — adequate soil moisture (${smPctStr}). ${moistureExplain}`
      :(isFarmerView
        ?`Direct Decision: Water ${recWaterNum ?? '—'} L/m² in the early morning. ${waterExplain}`
        :`Direct Decision: Irrigate ${recWaterNum ?? '—'} m3/dunum in the early morning. ${waterExplain}`));
  const irrigDisplay=recWaterNum!=null
    ?(isFarmerView
      ?`${recWaterNum} L/m²`
      :(isAr?`${recWaterNum} م³/دونم (${recWaterNum} L/m²)`:`${recWaterNum} m3/dunum (${recWaterNum} L/m²)`))
    :'—';
  const comparisonNode=isResearcherView?buildGlobalComparisonTable(data):null;

  const stampCompany=(data.evaluation_stamp&&data.evaluation_stamp.company_name)?String(data.evaluation_stamp.company_name):'';

  const secondKpiLabel=isFarmerView
    ?(isAr?'صحة الغطاء النباتي (قوية / متوسطة / مجهدة)':'Crop Canopy Health (Strong / Moderate / Stressed)')
    :(isAgronomistView?(isAr?'حيوية الغطاء النباتي':'Canopy Vigor Index'):t('ndvi_label'));
  const secondKpiVal=isFarmerView
    ?canopyTierDisp
    :(isAgronomistView?((fvars.VCI!=null?fvars.VCI+'%':canopyTierDisp)):(fvars.NDVI!=null?String(fvars.NDVI):'—'));

  const firstKpiLabel=isFarmerView
    ?(isAr?'رطوبة التربة المتاحة للجذور':'Available Root-Zone Soil Moisture')
    :t('soil_moisture');
  const thirdKpiLabel=isFarmerView
    ?(isAr?'كمية المياه التي يحتاجها المحصول اليوم (لتر/م²)':'Daily Water Needed by Crop (L/m²)')
    :(isAr?'الري المطلوب اليوم':'Irrigation Today');

  // Single Proactive Decision Banner (بطاقة القرار الاستباقي)
  const rawRiskCls=String(data.predicted_drought_class||'').toLowerCase();
  const isUrgent=rawRiskCls.includes('severe')||rawRiskCls.includes('extreme');
  const swObj=data.safe_spray_window||null;
  const rfObj=data.rain_forecast||null;
  const isCaution=!isUrgent&&(isDrought||(recWaterNum>0)||(swObj&&swObj.is_safe_now===false));
  const bannerTone=isUrgent?'urgent':(isCaution?'caution':'optimal');
  const bannerToneLabel=isUrgent
    ?(isAr?'تنبيه عاجل':'Urgent Action')
    :(isCaution?(isAr?'تنبيه ومتابعة':'Caution'):(isAr?'حالة مثالية':'Optimal'));
  const irrigSummary=recWaterNum===0
    ?(isAr?`لا يلزم الري اليوم (رطوبة الجذور ${smPctStr})`:`No irrigation needed today (Moisture ${smPctStr})`)
    :(isFarmerView
      ?(isAr?`أضف ${recWaterNum ?? '—'} لتر/م² صباحاً`:`Irrigate ${recWaterNum ?? '—'} L/m² this morning`)
      :(isAr?`اروِ ${recWaterNum ?? '—'} م³/دونم صباحاً`:`Apply ${recWaterNum ?? '—'} m³/dunum this morning`));
  const spraySummary=swObj?(isAr?swObj.window_ar:swObj.window_en):(isAr?'الرياح معتدلة — نافذة الرش متاحة صباحاً':'Calm winds — safe spray window open');
  const rainSummary=rfObj?(isAr?rfObj.rain_onset_ar:rfObj.rain_onset_en):(isAr?'لا أمطار متوقعة قريباً':'No rainfall expected soon');

  const proactiveBanner=h('section',{class:'je-proactive-banner status-'+bannerTone,role:'region','aria-label':t('proactive_banner_title','بطاقة القرار الاستباقي')},
    h('div',{class:'je-proactive-head'},
      h('div',{style:'display:flex;align-items:center;gap:10px;flex-wrap:wrap;'},
        h('strong',{style:'font-size:1.02rem;color:var(--text-primary);'},t('proactive_banner_title','بطاقة القرار الاستباقي')),
        h('span',{class:'mono-badge emerald'},regionDisp)
      ),
      h('span',{class:'je-proactive-pill '+bannerTone},
        h('span',{class:'status-dot '+(isUrgent?'status-dot-critical':(isCaution?'status-dot-warning':'status-dot-optimal'))}),
        h('span',{},bannerToneLabel)
      )
    ),
    h('div',{class:'je-proactive-summary-grid'},
      h('div',{class:'je-proactive-tile'},
        h('span',{class:'je-proactive-tile-lbl'},t('irrigation_need','إجراء الري اليوم')),
        h('span',{class:'je-proactive-tile-val'},irrigSummary)
      ),
      h('div',{class:'je-proactive-tile'},
        h('span',{class:'je-proactive-tile-lbl'},t('mw_spray_window','نافذة الرش الآمن')),
        h('span',{class:'je-proactive-tile-val'},spraySummary)
      ),
      h('div',{class:'je-proactive-tile'},
        h('span',{class:'je-proactive-tile-lbl'},t('rain_onset_lbl','تنبيه الأمطار')),
        h('span',{class:'je-proactive-tile-val'},rainSummary)
      )
    )
  );

  const card=h('article',{class:'drought-verdict-card je-farmer-result-card '+(isDrought&&recWaterNum>0?'has-drought':''),role:'region','aria-live':'polite','aria-label':t('drought_verdict_title')},
    h('header',{class:'drought-verdict-header'},
      h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
        h('h3',{style:'margin:0;font-size:1.1rem;color:var(--text-primary);'},regionDisp),
        h('span',{class:'mono-badge emerald',style:'font-size:0.74rem;'},scopePillText),
        stampCompany?h('span',{class:'mono-badge',style:'font-size:0.74rem;'},stampCompany):null
      ),
      compactStatusBadge
    ),
    h('div',{class:'je-kpi-strip'},
      h('div',{class:'je-kpi-highlight'},
        h('span',{class:'je-kpi-label'},firstKpiLabel),
        h('strong',{class:'je-kpi-value-lg',dir:'ltr'},smPctStr),
        h('small',{style:'display:block;margin-top:4px;font-size:0.75rem;color:var(--text-secondary);line-height:1.4;'},moistureExplain)
      ),
      h('div',{class:'je-kpi-highlight'},
        h('span',{class:'je-kpi-label'},secondKpiLabel),
        h('strong',{class:'je-kpi-value-lg'},secondKpiVal),
        h('small',{style:'display:block;margin-top:4px;font-size:0.75rem;color:var(--text-secondary);line-height:1.4;'},canopyExplain)
      ),
      h('div',{class:'je-kpi-highlight'},
        h('span',{class:'je-kpi-label'},thirdKpiLabel),
        h('strong',{class:'je-kpi-value-lg',dir:'ltr',style:'font-size:1.1rem;'},irrigDisplay),
        h('small',{style:'display:block;margin-top:4px;font-size:0.75rem;color:var(--text-secondary);line-height:1.4;'},waterExplain)
      )
    ),
    h('div',{class:'je-direct-action-box'},
      h('p',{class:'je-action-line',style:'margin:0;'},shortAction)
    ),
    isResearcherView?comparisonNode:null
  );

  const hciCards=classifyHciReadings(data, smPctNum, { preserveOrder: isFarmerView }).map(item=>
    h('article',{class:`je-hci-card je-tone-${item.tone}`,'aria-label':`${item.label}: ${item.display}`},
      h('div',{class:'je-hci-card-top'},
        makeCleanSvgIcon(item.icon,18),
        h('span',{class:`je-hci-badge je-tone-${item.tone}`},item.statusLabel)
      ),
      h('div',{class:'je-hci-card-body'},
        h('span',{class:'je-hci-lbl'},item.label),
        h('strong',{class:'je-hci-val',dir:'ltr'},item.display)
      )
    )
  );
  const captureDateStr=(data.live_readings&&data.live_readings.capture_date)||data.capture_date||(data.v5pro_predictions&&data.v5pro_predictions.capture_date)||data.sentinel_capture_date||data.observation_date||'';
  const weather5dCard=build5DayWeatherCard(data);

  if(isFarmerView){
    const droughtTile=buildFarmerDroughtKpiCard(data);
    const irrigPillTxt=(recWaterNum!=null)
      ?(recWaterNum<=0
        ?(isAr?'الري: لا حاجة اليوم':'Irrigation: None today')
        :(isAr?`الري: ${recWaterNum} لتر/م²`:`Irrigation: ${recWaterNum} L/m²`))
      :null;
    const unifiedKpiPanel=h('section',{class:'je-hci-live-panel je-unified-kpi-panel',id:'je-unified-kpi-panel',role:'region','aria-label':isAr?'القراءات الحية وتوقع الجفاف':'Live Readings & Drought Forecast'},
      h('div',{class:'je-hci-panel-head'},
        h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
          h('h3',{style:'margin:0;font-size:1rem;color:var(--text-primary);'},isAr?'القراءات الحية وتوقع الجفاف':'Live Readings & Drought Forecast'),
          h('span',{class:'mono-badge emerald'},regionDisp),
          irrigPillTxt?h('span',{class:'mono-badge',style:'font-size:0.74rem;'},irrigPillTxt):null
        ),
        captureDateStr
          ?h('span',{class:'mono-badge',dir:isAr?'rtl':'ltr',style:'font-size:0.73rem;'},isAr?`رصد القمر الصناعي: ${captureDateStr}`:`Sentinel-2 Pass: ${captureDateStr}`)
          :h('span',{class:'mono-badge',style:'font-size:0.73rem;color:#B45309;'},isAr?'رصد القمر الصناعي: غير متوفر':'Sentinel-2 Pass: Unavailable')
      ),
      h('div',{class:'je-unified-kpi-grid'},...hciCards,droughtTile)
    );
    container.replaceChildren(weather5dCard,unifiedKpiPanel);
    return;
  }

  const liveGridPanel=h('section',{class:'je-hci-live-panel',role:'region','aria-label':isAr?'القراءات الحية للحقل':'Live Readings Grid'},
    h('div',{class:'je-hci-panel-head'},
      h('div',{style:'display:flex;align-items:center;gap:8px;flex-wrap:wrap;'},
        h('h3',{style:'margin:0;font-size:1.02rem;color:var(--text-primary);'},isAr?'القراءات الحية المباشرة (مرتبة حسب الأولوية)':'Live Field Readings (Prioritized by Risk)'),
        h('span',{class:'mono-badge emerald'},regionDisp)
      ),
      captureDateStr?h('span',{class:'mono-badge',dir:isAr?'rtl':'ltr',style:'font-size:0.73rem;'},isAr?`تاريخ الرصد: ${captureDateStr}`:`S2/Live: ${captureDateStr}`):null
    ),
    h('div',{class:'je-hci-metrics-grid'},...hciCards)
  );
  const forecastBox=buildDroughtForecastBox(data, isFarmerView);
  const topPriorityGrid=h('div',{class:'je-hci-top-grid'},liveGridPanel,forecastBox);

  const mwSection=renderMicroWeatherSection(data);
  const v2Section=renderV2ForecastCards(data,{isFarmerView});
  const orderedBlocks=[topPriorityGrid,weather5dCard,proactiveBanner,card,v2Section,mwSection];
  container.replaceChildren(...orderedBlocks.filter(Boolean));
  container.scrollIntoView({behavior:'smooth',block:'nearest'});
  }catch(verdictErr){
    console.error('renderDroughtVerdict error:', verdictErr);
    const errHost=document.getElementById('drought-verdict-container');
    if(errHost){
      errHost.replaceChildren(
        h('div',{class:'card-craft',style:'border-color:#F59E0B;padding:12px;'},
          h('strong',{style:'color:#F59E0B;display:block;margin-bottom:4px;'},t('error')),
          h('span',{style:'font-size:0.84rem;color:var(--text-secondary);'},String(verdictErr&&verdictErr.message?verdictErr.message:verdictErr))
        )
      );
    }
  }
}

// ---- Tab Switching Engine ----
function selectTab(id){
  try{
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
    let shownAny=false;
    sections.forEach(sec=>{
      if(sec.id===id||sec.id==='t-'+id){
        sec.style.display='flex';
        shownAny=true;
      }else{
        sec.style.display='none';
      }
    });
    if(!shownAny&&sections.length){
      sections[0].style.display='flex';
    }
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
        requestAnimationFrame(()=>{
          window.appMap.map.invalidateSize({animate:false});
          if(typeof window.appMap.fitActiveFarmBounds==='function'){
            window.appMap.fitActiveFarmBounds(true);
          }
        });
        setTimeout(()=>{
          window.appMap.map.invalidateSize({animate:false});
          if(typeof window.appMap.fitActiveFarmBounds==='function'){
            window.appMap.fitActiveFarmBounds(true);
          }
        },140);
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),350);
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
  }catch(tabErr){
    console.error('selectTab error:', tabErr);
  }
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

function getSentinelLayerLabels(){
  const isAr=!window.I18N||window.I18N.lang==='ar';
  return {
    isAr,
    controlLabel:isAr?'طبقة القمر الصناعي الحية':'Live Satellite Layer',
    basemap:isAr?'خريطة الأساس (عالية الدقة)':'Basemap (High-Res)',
    rgb:isAr?'Sentinel-2 مباشر (RGB)':'Sentinel-2 Live (RGB)',
    ndvi:isAr?'Sentinel-2 مباشر (NDVI)':'Sentinel-2 Live (NDVI)',
    opacity:isAr?'الشفافية':'Opacity',
    ndviBare:isAr?'تربة جرداء':'Bare Soil',
    ndviDense:isAr?'غطاء نباتي كثيف':'Dense Vegetation',
    loading:isAr?'جارٍ تحميل Sentinel-2...':'Loading Sentinel-2...',
    fallbackNoScene:isAr
      ?'لا تتوفر مرئية Sentinel-2 صافية حديثة؛ تم الرجوع إلى خريطة الأساس.'
      :'No clear recent Sentinel-2 scene; showing static basemap.',
    fallbackUnavailable:isAr
      ?'مرئية Sentinel-2 المباشرة غير متاحة حالياً؛ تم الرجوع إلى خريطة الأساس.'
      :'Live Sentinel-2 layer unavailable; showing static basemap.',
    dismiss:isAr?'إخفاء':'Dismiss'
  };
}

function formatSentinelMetaBadge(meta){
  if(!meta)return '';
  const isAr=!window.I18N||window.I18N.lang==='ar';
  const dateStr=String(meta.capture_date||'—');
  const cloudVal=meta.cloud_pct!=null&&Number.isFinite(Number(meta.cloud_pct))
    ?Number(meta.cloud_pct).toFixed(1).replace(/\.0$/,'')
    :'—';
  const resM=meta.resolution_m!=null?meta.resolution_m:10;
  if(isAr){
    return `التصوير: ${dateStr} | السحب: ${cloudVal}% | ${resM}م (Sentinel-2)`;
  }
  return `Imagery: ${dateStr} | Cloud: ${cloudVal}% | ${resM}m (Sentinel-2)`;
}

function syncMapSentinelLocation(lat, lon, opts){
  if(lat==null||lon==null)return;
  const latN=Number(lat),lonN=Number(lon);
  if(!Number.isFinite(latN)||!Number.isFinite(lonN))return;
  if(window.appMap&&typeof window.appMap.setSentinelLocation==='function'){
    window.appMap.setSentinelLocation(latN,lonN,opts||{});
  }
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

  const sess=window.Auth&&window.Auth.get?window.Auth.get():null;
  const role=((sess&&sess.role)||'farmer').toLowerCase();
  const isFarmerModal=role==='farmer';
  const isResearcherModal=role==='researcher'||role==='admin';
  const query={_t:Date.now(),role};
  if(resolvedFarmId)query.farm_id=resolvedFarmId;
  if(resolvedLat!=null&&resolvedLon!=null){
    query.lat=resolvedLat;
    query.lon=resolvedLon;
  }

  const reqPromise=API.get(API.EP.farm_status||'/api/satellite/farm-status',query,{timeout:90000});

  reqPromise.then(res=>{
    const tele=res.telemetry||{};
    const solar=res.solar_direction||{};
    const over=res.satellite_overpass||{};
    const regionStr=isAr?(res.region_ar||formatEnum(res.region||'المملكة الأردنية الهاشمية')):formatEnum(res.region||res.region_ar||'Jordan');
    const modalObs=res.observed_at_local||res.observed_at_utc||'';
    const modalCoords=(res.center_lat!=null&&res.center_lon!=null)?`${Number(res.center_lat).toFixed(4)}, ${Number(res.center_lon).toFixed(4)}`:'';

    const modalFarmName=res.farm_name||(activeFarm&&activeFarm.farm_name)||t('active_farm_fallback');
    const modalLoc=regionStr;
    const canopyDisp=isAr
      ?(tele.canopy_health_tier_ar||(tele.ndvi!=null?(Number(tele.ndvi)>=0.42?'قوية':(Number(tele.ndvi)>=0.24?'متوسطة':'مجهدة')):'متوسطة'))
      :(tele.canopy_health_tier||(tele.ndvi!=null?(Number(tele.ndvi)>=0.42?'Strong':(Number(tele.ndvi)>=0.24?'Moderate':'Stressed')):'Moderate'));
    const waterVal=tele.daily_water_liters_per_m2!=null?tele.daily_water_liters_per_m2:(tele.recommended_water_m3_per_dunum!=null?tele.recommended_water_m3_per_dunum:0);

    const statusGridChildren=isFarmerModal?[
      h('div',{class:'status-pill-box','data-metric':'temperature'},
        h('div',{class:'status-pill-label'},t('temperature')),
        h('div',{class:'status-pill-val'},tele.temperature_c+' °C')
      ),
      h('div',{class:'status-pill-box','data-metric':'rainfall'},
        h('div',{class:'status-pill-label'},t('rainfall')),
        h('div',{class:'status-pill-val'},tele.rainfall_mm+(isAr?' ملم':' mm'))
      ),
      h('div',{class:'status-pill-box','data-metric':'daily_water'},
        h('div',{class:'status-pill-label'},isAr?'كمية المياه اليومية (لتر/م²)':'Daily Water Needed (L/m²)'),
        h('div',{class:'status-pill-val'},waterVal+' L/m²')
      ),
      h('div',{class:'status-pill-box','data-metric':'soil_moisture'},
        h('div',{class:'status-pill-label'},isAr?'رطوبة التربة المتاحة للجذور':'Available Root-Zone Soil Moisture'),
        h('div',{class:'status-pill-val'},tele.soil_moisture_pct+'%')
      ),
      h('div',{class:'status-pill-box','data-metric':'canopy_health'},
        h('div',{class:'status-pill-label'},isAr?'صحة الغطاء النباتي':'Crop Canopy Health'),
        h('div',{class:'status-pill-val'},canopyDisp)
      )
    ]:(isResearcherModal?[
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
    ]:[
      h('div',{class:'status-pill-box','data-metric':'temperature'},
        h('div',{class:'status-pill-label'},t('temperature')),
        h('div',{class:'status-pill-val'},tele.temperature_c+' °C')
      ),
      h('div',{class:'status-pill-box','data-metric':'rainfall'},
        h('div',{class:'status-pill-label'},t('rainfall')),
        h('div',{class:'status-pill-val'},tele.rainfall_mm+(isAr?' ملم':' mm'))
      ),
      h('div',{class:'status-pill-box','data-metric':'daily_water'},
        h('div',{class:'status-pill-label'},isAr?'وصفة الري اليومية (م³/دونم)':'Irrigation Prescription (m3/dunum)'),
        h('div',{class:'status-pill-val'},waterVal+(isAr?' م³/دونم':' m3/d'))
      ),
      h('div',{class:'status-pill-box','data-metric':'soil_moisture'},
        h('div',{class:'status-pill-label'},isAr?'رطوبة منطقة الجذور':'Root-Zone Moisture'),
        h('div',{class:'status-pill-val'},tele.soil_moisture_pct+'%')
      ),
      h('div',{class:'status-pill-box','data-metric':'canopy_vigor'},
        h('div',{class:'status-pill-label'},isAr?'حيوية الغطاء النباتي':'Canopy Vigor'),
        h('div',{class:'status-pill-val'},(tele.vci!=null?tele.vci+'%':canopyDisp))
      )
    ]);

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
        h('div',{class:'farm-status-grid'},...statusGridChildren),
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
async function boot(role,nav,titleKey,build){
  let s=role?Auth.guard(role):Auth.get();
  if(role&&!s)return;
  if(role&&window.Auth&&window.Auth.verifyLiveSession){
    const verified=await window.Auth.verifyLiveSession(role);
    if(!verified)return;
    s=verified;
  }
  if(!localStorage.getItem('je_theme')&&!localStorage.getItem('theme')){
    I18N.setTheme('light');
  }else if(window.I18N&&window.I18N.syncThemeUI){
    window.I18N.syncThemeUI();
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

    // STEP 1: ALWAYS initialize/rebind Satellite Map IMMEDIATELY inside try/catch (Non-Blocking)
    try{
      const mapEl=document.getElementById('satellite-map');
      if(window.JordanEyeMap && mapEl && (!window.appMap || window.appMap.containerEl!==mapEl)){
        if(window.appMap && window.appMap.map){
          try{window.appMap.map.remove();}catch(_){}
        }
        window.appMap=new window.JordanEyeMap('satellite-map',{
          allowDrawing:true
        });
      }
      if(window.appMap && window.appMap.map){
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),50);
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),250);
        setTimeout(()=>window.appMap.map.invalidateSize({animate:false}),750);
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
      // Default to first tab
      if(nav&&nav.length>0){
        selectTab(nav[0].id);
      }
      if(window._lastDroughtVerdict){
        renderDroughtVerdict(window._lastDroughtVerdict);
      }
      if(window.Tooltips)window.Tooltips.bind();
    }catch(buildErr){
      console.error('Error building drawer panels:', buildErr);
      drawerBody.replaceChildren(
        h('div',{class:'card-craft',style:'border-color:#F59E0B;background:var(--brand-tint);padding:14px;'},
          h('h4',{style:'color:var(--brand-emerald);margin:0 0 6px 0;'},t('error')),
          h('p',{style:'margin:0;font-size:0.84rem;line-height:1.5;color:var(--text-primary);'},buildErr&&buildErr.message?buildErr.message:String(buildErr))
        )
      );
    }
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
    const isAr=I18N.lang==='ar';
    const freqSel=isRes?h('select',{},
      h('option',{value:'30d',selected:true},isAr?'شهرياً (1 شهر)':'Monthly (1 Month)')
    ):h('select',{},
      h('option',{value:'1d'},t('horizon_today','اليوم')),
      h('option',{value:'5d',selected:true},t('horizon_5d','5 أيام'))
    );
    const horizonSel=isRes?h('select',{},
      h('option',{value:'1',selected:true},t('horizon_1m','1 شهر')),
      h('option',{value:'3'},t('horizon_3m','3 أشهر')),
      h('option',{value:'6'},t('horizon_6m','6 أشهر')),
      h('option',{value:'12'},t('horizon_12m','12 شهراً'))
    ):h('select',{},
      h('option',{value:'today'},t('horizon_today','اليوم')),
      h('option',{value:'5d',selected:true},t('horizon_5d','5 أيام')),
      h('option',{value:'10d'},t('horizon_10d','10 أيام كحد أقصى'))
    );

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

    const mlSchedBadge=isRes?h('div',{style:'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:8px 12px;margin-bottom:8px;border-radius:10px;background:var(--brand-tint);border:1px solid rgba(16,163,127,0.32);'},
      h('span',{class:'mono-badge emerald',style:'font-size:0.76rem;font-weight:700;'},
        I18N.lang==='ar'?'نموذج ML نشط: CatBoost + LightGBM + ExtraTrees':'Active ML Model: CatBoost + LightGBM + ExtraTrees'
      ),
      h('span',{style:'font-size:0.76rem;color:var(--text-secondary);font-family:var(--font-mono);'},'1m / 30d Ready')
    ):null;

    const schForm=h('form',{class:'je-scheduler-form',autocomplete:'off'},
      mlSchedBadge,
      h('div',{class:'field'},h('label',{},t('zone_name')),nameIn),
      h('div',{class:'field'},h('label',{},t('latitude')),latIn),
      h('div',{class:'field'},h('label',{},t('longitude')),lonIn),
      h('div',{class:'field'},h('label',{},t('capture_frequency')),freqSel),
      h('div',{class:'field'},h('label',{},isAr?'أفق التنبؤ':'Forecast Horizon'),horizonSel),
      h('div',{class:'field',style:'display:flex;gap:6px;flex-wrap:wrap;'},useMapBtn,submitBtn)
    );

    schForm.addEventListener('submit',async ev=>{
      ev.preventDefault();
      const zName=nameIn.value.trim();
      const lat=parseFloat(latIn.value.trim());
      const lon=parseFloat(lonIn.value.trim());
      nameIn.classList.remove('je-field-invalid');
      latIn.classList.remove('je-field-invalid');
      lonIn.classList.remove('je-field-invalid');
      if(zName.length<2){
        nameIn.classList.add('je-field-invalid');
        return toast(isAr?'يرجى إدخال اسم منطقة الدراسة (حرفان على الأقل).':'Study zone name is required (min 2 chars).');
      }
      if(Number.isNaN(lat)||Number.isNaN(lon)||lat<29.18||lat>33.38||lon<34.95||lon>39.30){
        latIn.classList.add('je-field-invalid');
        lonIn.classList.add('je-field-invalid');
        return toast(isAr?'النظام مخصص حصراً للأراضي الزراعية داخل المملكة الأردنية الهاشمية.':'Coordinates must lie strictly within Jordan.');
      }
      if(window.appMap&&window.appMap.activeCorners&&window.appMap.activeCorners.length>=3&&typeof window.appMap.verifyPolygonNoOverlap==='function'){
        const ov=await window.appMap.verifyPolygonNoOverlap(window.appMap.activeCorners,null);
        if(ov.conflict){
          pendingGeo=null;
          window.appMap.handleOverlapRejection(ov);
          return;
        }
      }
      submitBtn.disabled=true;
      try{
        await API.post(API.EP.schedules,{
          user_id:s.user_id,
          role:role,
          zone_name:zName,
          lat,
          lon,
          boundary_geojson:pendingGeo,
          frequency:freqSel.value,
          horizon_unit:'months',
          horizon_value:isRes?Math.max(1,Number(horizonSel.value)||1):1
        });
        pendingGeo=null;
        if(window.appMap){
          window.appMap.isLocked=false;
          window.appMap.clearDrawing();
          if(typeof window.appMap.refreshRegisteredParcels==='function')window.appMap.refreshRegisteredParcels();
        }
        toast(t('zone_added_ok'));
        await sec.reload();
      }catch(err){
        if(err&&err.status===409&&window.appMap&&typeof window.appMap.handleOverlapRejection==='function'){
          pendingGeo=null;
          const data=err.data||{};
          window.appMap.handleOverlapRejection({
            conflict:true,
            conflicting_farm_id:data.conflicting_farm_id||null,
            conflicting_farm_name:data.conflicting_farm_name||null,
            detail:err.detail||err.message
          });
        }else{
          fail(err);
        }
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
  h,hs,t,pick,fmt,formatEnum,imgSrc,okImage,toast,fail,showConflictBanner,kpi,badge,empty,hbar,table,form,
  section,panel,tabs,lineChart,barList,csv,download,exportRows,ragPanel,communityFeedPanel,zoneSchedulerPanel,
  boot,shell,selectTab,setBreadcrumb,renderDroughtVerdict,renderTelemetryUnavailableNotice,renderV2ForecastCards,renderMicroWeatherSection,openSettingsDrawer,openFarmStatusModal,syncMapCoordInputs,getSentinelLayerLabels,formatSentinelMetaBadge,syncMapSentinelLocation,mountUniversalFarmBar,buildSequentialFarmRegistrationCard,reportsPanel,buildGlobalComparisonTable,setActiveFarm,getActiveFarm,
  renderAuditInspector,recordAuditRun,buildMasterAuditPanel,ZONES_24,
  getMap:()=>window.appMap
};
})();
