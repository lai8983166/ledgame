import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
import {probeDebugBoard,assertDebugBoardPixels} from './lib/debug-board-pixel-probe.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {chromium,expect}=createRequire(path.join(root,'../ledGame-platform/package.json'))('@playwright/test');
const cache=path.join(process.env.LOCALAPPDATA,'ms-playwright');
const chrome=(await readdir(cache)).filter(n=>/^chromium-\d+$/.test(n)).sort().at(-1);
const output=path.join(root,'.build/debug-board-geometry-ui');await mkdir(output,{recursive:true});
const socket=net.createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
const server=await createServer({root,cacheDir:path.join(output,'vite-cache'),server:{host:'127.0.0.1',port,strictPort:true,hmr:false,watch:null}});await server.listen();
const browser=await chromium.launch({executablePath:path.join(cache,chrome,'chrome-win64/chrome.exe')}),passed=[],errors=[];
try{
 for(const dpr of [1,1.5,2]){
  const context=await browser.newContext({deviceScaleFactor:dpr,viewport:{width:1366,height:768}});const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>window.appLanguage={get:async()=>'zh-CN',onChanged:()=>()=>{}});
  await page.goto(`http://127.0.0.1:${port}/tests/ui/catalog-library-harness.html`,{waitUntil:'domcontentloaded',timeout:120000});await page.waitForFunction(()=>window.mountComponent);
  for(const [columns,rows] of [[16,36],[36,16],[8,8],[50,50]]){
   await page.evaluate(({columns,rows})=>{
    const align=[`1,1`,`${Math.floor(columns/2)+1},${Math.floor(rows/2)+1}`,`${columns},${rows}`];
    window.mountComponent('DebugLightBoard',{pixels:Array.from({length:rows},(_,y)=>Array.from({length:columns},(_,x)=>({r:20+x*4,g:30+y*4,b:160}))),
     runtime:{enabled:true,order:1,selectedRow:'0|0',lights:[0,1,2,3].flatMap(wall=>align.map((value,index)=>({wall,index,sequenceIndex:wall*3+index,alignX:Number(value.split(',')[0]),alignY:Number(value.split(',')[1]),phase:'BLUE',remaining:5})))}});
   },{columns,rows});
   for(const viewport of [{width:1366,height:768},{width:1280,height:600},{width:1920,height:1080}]){
    await page.setViewportSize(viewport);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
    let probe,maxError;
    await expect.poll(async()=>{try{probe=await page.locator('.debug-light-board').evaluate(probeDebugBoard,{columns,rows});maxError=assertDebugBoardPixels(probe);return 'ready';}catch(error){return error.message;}},{timeout:10000}).toBe('ready');
    const last=probe.cells[`${columns-1},${rows-1}`];await page.mouse.click(last.x,last.y);
    assert.deepEqual((await page.evaluate(()=>window.componentEvents.filter(e=>e[0]==='cell-click'))).at(-1),['cell-click',columns-1,rows-1]);
    const before=await page.evaluate(()=>window.componentEvents.filter(e=>e[0]==='cell-click').length);
    const first=probe.cells['0,0'],second=probe.cells['1,0'];await page.mouse.click((first.right+second.left)/2,first.y);
    assert.equal(await page.evaluate(()=>window.componentEvents.filter(e=>e[0]==='cell-click').length),before);
    await page.locator('.debug-circle-light[data-wall="3"][data-index="2"]').click();
    assert.deepEqual((await page.evaluate(()=>window.componentEvents.filter(e=>e[0]==='circle-click'))).at(-1),['circle-click',11]);
    assert.equal(await page.evaluate(()=>window.componentEvents.filter(e=>e[0]==='cell-click').length),before);
    passed.push({columns,rows,dpr,...viewport,maxError});
   }
   if(dpr===1&&columns===16)await page.screenshot({path:path.join(output,'实际格子与外围灯对齐.png')});
  }
  for(const walls of [[0,1,2,3],[1],[]]){
   await page.evaluate(walls=>window.mountComponent('DebugLightBoard',{
    pixels:Array.from({length:36},()=>Array.from({length:16},()=>({r:0,g:0,b:0}))),
    runtime:{enabled:walls.length>0,lights:walls.map(wall=>({wall,index:0,phase:'OFF'}))}
   }),walls);
   await expect(page.locator('.debug-wall-frame')).toHaveCount(walls.length);
   await expect.poll(async()=>(await page.locator('.debug-light-floor').boundingBox()).width).toBeGreaterThan(0);
   if(walls.length===0){
    // Sample a black tile row and column so the antialiased gray coverage gives the stroke width.
    const canvas=page.locator(".debug-light-floor canvas");
    await expect.poll(()=>canvas.evaluate(element=>{
     const {width,height}=element;
     const box=element.getBoundingClientRect();
     const data=element.getContext("2d").getImageData(0,0,width,height).data;
     const lineWidth=(vertical,edge)=>{
      const length=vertical?width:height;
      const density=length/(vertical?box.width:box.height);
      const columns=vertical?16:36;
      const center=edge==="start"?0:edge==="end"?length:length/columns;
      const cross=Math.floor((vertical?height/36:width/16)/2);
      let coverage=0;
      for(let pixel=Math.max(0,Math.floor(center-2*density));pixel<Math.min(length,Math.ceil(center+2*density));pixel+=1){
       const index=(vertical?cross*width+pixel:pixel*width+cross)*4;
       if(data[index]!==data[index+1]||data[index]!==data[index+2]||data[index]>128||data[index+3]!==255)return false;
       coverage+=data[index]/128;
      }
      return Math.abs(coverage/density-1)<.18;
     };
     return [true,false].every(vertical=>["start","middle","end"].every(edge=>lineWidth(vertical,edge)));
    })).toBe(true);
   }
   for(const wall of walls){
    const selector=`.debug-wall-frame[data-wall="${wall}"]`;
    await expect(page.locator(selector)).toHaveCSS('border-top-color','rgb(23, 28, 35)');
    const frame=await page.locator(selector).boundingBox();
    const floor=await page.locator('.debug-light-floor').boundingBox();
    if(wall%2){
     assert.ok(Math.abs(frame.y-floor.y)<1 && Math.abs(frame.height-floor.height)<1, JSON.stringify({frame,floor,wall}));
     assert.ok(wall===1 ? frame.x>floor.x+floor.width : frame.x+frame.width<floor.x);
    }else{
     assert.ok(Math.abs(frame.x-floor.x)<1 && Math.abs(frame.width-floor.width)<1, JSON.stringify({frame,floor,wall}));
     assert.ok(wall===2 ? frame.y>floor.y+floor.height : frame.y+frame.height<floor.y);
    }
    for(const marker of ['symbol','circle']){
     const light=await page.locator(`.debug-${marker}-light[data-wall="${wall}"]`).boundingBox();
     assert.ok(light.x>=frame.x && light.y>=frame.y && light.x+light.width<=frame.x+frame.width && light.y+light.height<=frame.y+frame.height);
    }
   }
  }
  await context.close();
 }
 assert.deepEqual(errors,[]);
}finally{await writeFile(path.join(output,'验证记录.json'),JSON.stringify({passed,errors},null,2));await browser.close();await server.close();}
console.log(JSON.stringify({cases:passed.length,maxError:Math.max(...passed.map(p=>p.maxError)),errors}));
