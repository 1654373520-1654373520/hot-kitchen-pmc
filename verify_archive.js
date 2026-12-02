const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const t=await (await fetch('http://127.0.0.1:9222/json/new?'+encodeURIComponent('http://127.0.0.1:8765/#/data'),{method:'PUT'})).json();
 const ws=new WebSocket(t.webSocketDebuggerUrl); let id=0; const p=new Map();
 ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&p.has(m.id)){p.get(m.id)(m);p.delete(m.id);}};
 await new Promise(r=>ws.onopen=r);
 const send=(method,params={})=>new Promise(r=>{const i=++id;p.set(i,r);ws.send(JSON.stringify({id:i,method,params}));});
 const ev=async(expr)=>{const r=await send('Runtime.evaluate',{expression:expr,returnByValue:true,awaitPromise:true}); if(r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value;};
 await send('Runtime.enable'); await send('Page.enable'); await sleep(500);
 const r=await ev(`(()=>{const db=PMC.app.DB; const arc=db.archives[0]; if(!arc) return 'no archive'; const before=JSON.stringify(arc.recipes); const d=db.dishes.find(x=>x.name==='酸菜炒肉'); d.bom[0].perServingG=999; d.bomVersion++; return {same:JSON.stringify(db.archives[0].recipes)===before, old:arc.recipes.find(x=>x.dishName==='酸菜炒肉')?.bom[0].perServingG, current:d.bom[0].perServingG};})()`);
 console.log(r); ws.close();
})().catch(e=>{console.error(e);process.exit(1)});
