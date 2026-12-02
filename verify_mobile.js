const fs=require('fs'); const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const t=await (await fetch('http://127.0.0.1:9222/json/new?'+encodeURIComponent('http://127.0.0.1:8765/#/home'),{method:'PUT'})).json();
 const ws=new WebSocket(t.webSocketDebuggerUrl); let id=0; const p=new Map(); const errs=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&p.has(m.id)){p.get(m.id)(m);p.delete(m.id);} else if(m.method==='Runtime.exceptionThrown') errs.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);};
 await new Promise(r=>ws.onopen=r);
 const send=(method,params={})=>new Promise(r=>{const i=++id;p.set(i,r);ws.send(JSON.stringify({id:i,method,params}));});
 const ev=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true}); return r.result.result.value;};
 await send('Runtime.enable'); await send('Page.enable'); await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true}); await sleep(400);
 await ev("localStorage.clear(); location.hash='#/home'; location.reload()"); await sleep(900);
 for(const route of ['home','plans','schedule','workorders','data']){
  await send('Page.navigate',{url:'http://127.0.0.1:8765/#/'+route}); await sleep(500);
  const info=await ev("({iw:innerWidth,sw:document.documentElement.scrollWidth,tw:document.querySelector('.table-wrap')?document.querySelector('.table-wrap').scrollWidth:0,title:document.querySelector('#page-title').textContent})");
  console.log(route,info);
  const s=await send('Page.captureScreenshot',{format:'png'}); fs.writeFileSync('mobile-'+route+'.png',Buffer.from(s.result.data,'base64'));
 }
 console.log('errors',errs); ws.close();
})().catch(e=>{console.error(e);process.exit(1)});
