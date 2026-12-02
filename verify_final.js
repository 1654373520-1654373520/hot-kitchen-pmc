const fs=require('fs'); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const t=await (await fetch('http://127.0.0.1:9222/json/new?'+encodeURIComponent('http://127.0.0.1:8765/#/home'),{method:'PUT'})).json();
 const ws=new WebSocket(t.webSocketDebuggerUrl); let id=0; const p=new Map(); const errs=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&p.has(m.id)){p.get(m.id)(m);p.delete(m.id);} else if(m.method==='Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text); else if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error') errs.push('console:'+m.params.args.map(a=>a.value||a.description).join(' '));};
 await new Promise(r=>ws.onopen=r);
 const send=(method,params={})=>new Promise(r=>{const i=++id;p.set(i,r);ws.send(JSON.stringify({id:i,method,params}));});
 const ev=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true}); if(r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value;};
 await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false}); await sleep(400);
 await ev("localStorage.clear(); location.hash='#/home'; location.reload()"); await sleep(1200);
 // all routes no errors
 for(const route of ['home','plans','bom','process','people','equipment','schedule','workorders','inserts','exceptions','semester','data']){
  await send('Page.navigate',{url:'http://127.0.0.1:8765/#/'+route}); await sleep(350);
  const info=await ev("({title:document.querySelector('#page-title')?.textContent, err:document.querySelectorAll('.alert-error').length, view:!!document.querySelector('#view')})");
  if(!info.view) console.log('BAD',route,info);
 }
 console.log('routes ok');
 // data setup
 await send('Page.navigate',{url:'http://127.0.0.1:8765/#/equipment'}); await sleep(500);
 await ev("(()=>{const f=document.querySelector('#steam-form'); f.querySelector('[name=shelvesPerCabinet]').value='4'; f.requestSubmit();})()"); await sleep(500);
 // add plan
 await send('Page.navigate',{url:'http://127.0.0.1:8765/#/plans'}); await sleep(500);
 await ev("document.querySelector('[data-act=plan-add]').click()"); await sleep(250);
 await ev(`(()=>{const vals=['酸菜炒肉','盐水菜心','蒸水蛋']; [...document.querySelectorAll('#plan-lines tr')].forEach((r,i)=>{const s=r.querySelector('.plan-dish'); s.value=[...s.options].find(o=>o.textContent.includes(vals[i])).value; r.querySelector('.plan-qty').value=[1200,1500,300][i];});})()`);
 await ev("document.querySelector('#plan-add-form').requestSubmit()"); await sleep(500);
 console.log('plans',await ev("PMC.app.DB.plans.length"));
 // schedule
 await send('Page.navigate',{url:'http://127.0.0.1:8765/#/schedule'}); await sleep(500);
 await ev("document.querySelector('[data-act=schedule-run]').click()"); await sleep(400);
 if(await ev("!!document.querySelector('[data-act=confirm-yes]')")) await ev("document.querySelector('[data-act=confirm-yes]').click()"); await sleep(1200);
 console.log('tasks',await ev("PMC.app.DB.tasks.length"),'scheduled',await ev("PMC.app.DB.tasks.filter(t=>t.startMin!=null).length"));
 // workorder individual and all, print stub
 await send('Page.navigate',{url:'http://127.0.0.1:8765/#/workorders'}); await sleep(500);
 console.log('cards',await ev("document.querySelectorAll('.wo-card').length"));
 const pr=await ev(`(()=>{let html='';const real=window.open;window.open=()=>({document:{open(){},write(h){html=h},close(){}}});document.querySelector('[data-act=wo-print]').click();window.open=real;return {pages:(html.match(/class="print-page"/g)||[]).length,len:html.length,dep:html.includes('前置任务')};})()`);
 console.log('print',pr);
 // task detail/handover
 await ev("document.querySelector('[data-act=wo-tab][data-tab=all]').click()"); await sleep(300);
 const tid=await ev("PMC.app.DB.tasks.find(t=>t.shiftId==='SH-EARLY'&&t.status!=='已完成').id");
 await ev(`PMC.app.actions['task-detail']({dataset:{id:'${tid}'}})`); await sleep(300);
 console.log('detail',await ev("document.querySelector('.modal-head h2')?.textContent"),'handover btn',await ev("!!document.querySelector('[data-act=task-handover]')"));
 if(await ev("!!document.querySelector('[data-act=task-handover]')")){await ev("document.querySelector('[data-act=task-handover]').click()"); await sleep(250); console.log('handover form',await ev("!!document.querySelector('#handover-form')")); if(await ev("!!document.querySelector('#handover-form')")){await ev("document.querySelector('#handover-form').requestSubmit()"); await sleep(400); console.log('handover tasks',await ev("PMC.app.DB.tasks.filter(t=>t.status==='已交接').length"));}}
 // archive
 await send('Page.navigate',{url:'http://127.0.0.1:8765/#/data'}); await sleep(400);
 await ev("document.querySelector('[data-act=data-tab][data-tab=archive]').click()"); await sleep(200);
 await ev("document.querySelector('[data-act=archive-create]').click()"); await sleep(300);
 if(await ev("!!document.querySelector('[data-act=confirm-yes]')")) await ev("document.querySelector('[data-act=confirm-yes]').click()"); await sleep(500);
 console.log('archives',await ev("PMC.app.DB.archives.length"),'recipe snap',await ev("PMC.app.DB.archives[0]?.recipes?.length"));
 // export reports sizes
 const rep=await ev(`(()=>{const types=['daily','weekly','employee','team','equipment','bom','process','employeeLoad','equipmentLoad','insert','exceptions','semester','template'];const o={};for(const t of types){try{const wb=PMC.reports.run(t,PMC.app.DB,{date:'2026-12-02',start:'2026-12-01',end:'2026-12-31'});o[t]=wb.SheetNames.length}catch(e){o[t]='ERR '+e.message}}return o})()`);
 console.log('reports',rep);
 console.log('errors',errs.slice(0,10)); ws.close();
})().catch(e=>{console.error('FAIL',e);process.exit(1)});
