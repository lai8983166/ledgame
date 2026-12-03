import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {chromium}=createRequire(path.join(root,'../ledGame-platform/package.json'))('playwright');
const cache=path.join(process.env.LOCALAPPDATA,'ms-playwright'),chrome=(await readdir(cache)).filter(name=>/^chromium-\d+$/.test(name)).sort().at(-1);
const output=path.join(root,'.build/wiring-zoom-ui');await mkdir(output,{recursive:true});
const server=await createServer({root,cacheDir:path.join(output,'vite-cache'),server:{host:'127.0.0.1',port:19371,hmr:false,watch:null}});await server.listen();
const browser=await chromium.launch({executablePath:path.join(cache,chrome,'chrome-win64/chrome.exe')});
const page=await browser.newPage({viewport:{width:1366,height:900},deviceScaleFactor:Number(process.env.TEST_DPR || 1)});page.setDefaultTimeout(10000);
const passed=[],errors=[];page.on('pageerror',error=>errors.push(error.message));
await page.addInitScript(()=>{
  window.fixture={calls:0,fail:false,doc:{id:7,name:'游戏',description:'原描述',remark:'原备注',type:'default',mode:'[1]',cover:'cover.png',firstCatalog:'1',siteSizeWidth:16,siteSizeHeight:36,
    audio:{scoreSound:'score.mp3',injurySound:'injury.mp3',purpleSound:'double.mp3'},gif:{standby:'idle.gif',gameFailure:'fail.gif',gameOver:'over.gif'},
    commonConfig:{gameStartAudio:'start.mp3',gameEndSuccessAudio:'success.mp3',gameEndFailAudio:'fail.mp3',levelPassAudio:'pass.mp3',levelRestartAudio:'restart.mp3',playIntroVideo:'legacy-global.mp4'},
    levels:[{label:'关卡',option:{rewardPoints:0,timeLimitMode:'UNLIMITED',lifeLimitMode:'UNLIMITED',bgVoice:'legacy-bgm.mp3',playIntroVideo:'legacy-level.mp4',voiceDesc:'legacy-voice.mp3',desc:'原关卡说明'},frameList:[{repeatTimes:1,matrix:[]}]}]}};
  const get=async()=>({data:structuredClone(window.fixture.doc)});
  const save=async(id,doc)=>{window.fixture.calls++;if(window.fixture.fail)throw Error('模拟保存失败');window.fixture.doc=structuredClone(doc);return{data:{saved:true,gameId:id}};};
  window.ledGame={getGameEditor:get,getRankGameEditor:get,saveGameEditor:save,saveRankGameEditor:save,validateRankGameEditor:async()=>({data:{valid:true}}),listGameCategories:async()=>({data:[{id:1,name:'分类'}]}),
    exportFrameJson:async payload=>{window.fixture.exportedLevel=JSON.parse(payload.content);return{canceled:false,filePath:'isolated-level.json'};},
    importFrameJson:async()=>({canceled:false,content:JSON.stringify(window.fixture.exportedLevel)})};
  window.spiritLibrary={list:async()=>({data:[]})};
  window.mediaLibrary={list:async()=>({items:[{kind:'file',name:'intro.gif',relativePath:'intro.gif',mediaType:'image'},{kind:'file',name:'voice.mp3',relativePath:'voice.mp3',mediaType:'audio'},{kind:'file',name:'intro.mp4',relativePath:'intro.mp4',mediaType:'video'}]}),getPreviewUrl:async path=>({url:'',mediaType:path.endsWith('.mp4')?'video':path.endsWith('.mp3')?'audio':'image'})};
});
const mount=async name=>{await page.evaluate(name=>window.mountComponent(name,{gameId:7}),name);await page.waitForFunction(()=>Boolean(window.getComponentSetup()?.document));};
const button=name=>page.getByRole('button',{name,exact:true});
const close=async()=>{await page.locator('.editor-save-dialog button').click();await page.locator('.editor-save-dialog').waitFor({state:'hidden'});};
const field=label=>page.locator('.global-config-field').filter({has:page.locator('.global-config-label').filter({hasText:new RegExp('^'+label+'$')})}).locator('input');
async function check(name,fn){await fn();passed.push(name);console.log('通过：'+name);}
const tab = pageName => pageName === 'levels' ? page.locator('.level-sequence-row .sequence-pill').first() : page.locator(`[data-editor-page="${pageName}"]`);
const dirty = () => page.evaluate(() => window.getComponentSetup().hasUnsavedChanges());
try {
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/ui/catalog-library-harness.html`,{timeout:120000,waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>window.mountComponent,null,{timeout:120000});await mount('SimpleGameEditorView');
  await page.waitForFunction(()=>window.getComponentSetup().editorFitReady);


  for(const viewport of [{width:1366,height:768},{width:1280,height:720},{width:1920,height:1080}]){
    await page.setViewportSize(viewport);await mount('SimpleGameEditorView');
    await page.waitForFunction(()=>window.getComponentSetup().editorFitReady);
    await page.locator('[data-editor-page="wiring"]').click();
    const canvas=page.locator('.elc408-wiring-canvas canvas');await canvas.waitFor();await page.waitForTimeout(150);
    const baseline=await canvas.evaluate(c=>({width:parseFloat(c.style.width),height:parseFloat(c.style.height)}));
    const box=await canvas.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    // The upper gutter must be outside the editable grid.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.10);
    assert.deepEqual(await page.evaluate(()=>window.getComponentSetup().wiringPageRef.getDraft().lines.flat()), []);
    const scrollBefore=await page.evaluate(()=>document.querySelector('#app').scrollTop);
    for(let i=0;i<8;i++){await page.mouse.wheel(0,-100);await page.waitForTimeout(30);}
    const enlarged=await canvas.evaluate(c=>({width:parseFloat(c.style.width),height:parseFloat(c.style.height),canScroll:c.parentElement.scrollHeight>c.parentElement.clientHeight}));
    assert.ok(enlarged.height>baseline.height*1.5);assert.ok(enlarged.canScroll);
    assert.equal(await page.evaluate(()=>document.querySelector('#app').scrollTop),scrollBefore);
    assert.equal(await page.evaluate(()=>window.getComponentSetup().wiringPageRef.hasChanges()),false);
    const geometry=async()=>canvas.evaluate(c=>{const r=c.getBoundingClientRect(),w=parseFloat(c.style.width),h=parseFloat(c.style.height),cell=(h-24)/36;return {left:r.left,top:r.top,sx:r.width/w,sy:r.height/h,cell,ox:(w-cell*16)/2,oy:(h-cell*36)/2};});
    let g=await geometry();
    const point=(x,y)=>({x:g.left+(g.ox+(x+.5)*g.cell)*g.sx,y:g.top+(g.oy+(y+.5)*g.cell)*g.sy});
    const draft=()=>page.evaluate(()=>window.getComponentSetup().wiringPageRef.getDraft().lines.flat());
    // Native scrollbars make the far edge accessible after enlargement.
    await canvas.evaluate(c=>{c.parentElement.scrollLeft=c.parentElement.scrollWidth;c.parentElement.scrollTop=c.parentElement.scrollHeight;});g=await geometry();
    let p=point(15,35);await page.mouse.click(p.x,p.y);assert.deepEqual(await draft(),[[15,35]]);
    await page.mouse.click(p.x,p.y,{button:'right'});assert.deepEqual(await draft(),[]);
    const start=point(13,33),end=point(15,35);
    const sample = (x, y) => canvas.evaluate((element, [pixelX, pixelY]) => {
      const rect = element.getBoundingClientRect();
      const surfaceX = Math.floor((pixelX - rect.left) * element.width / rect.width);
      const surfaceY = Math.floor((pixelY - rect.top) * element.height / rect.height);
      return Array.from(element.getContext('2d').getImageData(surfaceX, surfaceY, 1, 1).data);
    }, [x, y]);
    const outside = point(12, 33);
    const normal = await sample(end.x, end.y);
    const cellBackground = await sample(end.x - g.cell * g.sx / 3, end.y - g.cell * g.sy / 3);
    const edge = await sample(end.x + g.cell * g.sx / 2, end.y + g.cell * g.sy / 4);
    assert.ok(normal[0] > cellBackground[0] + 20, 'unselected center cross must be visible');
    assert.ok(edge[0] > cellBackground[0] + 20, 'matrix perimeter must be visible');
    const normalOutside = await sample(outside.x, outside.y);
    await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(end.x,end.y,{steps:5});
    await page.waitForTimeout(50);
    const highlighted = await sample(end.x, end.y);
    assert.ok(highlighted[0] > 100 && highlighted[1] > 100 && highlighted[0] - highlighted[2] > 60, 'selected center cross must be yellow');
    const isYellow = ([r, g, b]) => r > 100 && g > 100 && r - b > 60;
    assert.equal(isYellow(normalOutside), false);
    assert.equal(isYellow(await sample(outside.x, outside.y)), false);
    await page.mouse.move(start.x + g.cell * g.sx, start.y + g.cell * g.sy);
    await page.waitForTimeout(50);
    const restoredCross = await sample(end.x, end.y);
    assert.equal(isYellow(restoredCross), false, 'cells removed from the selection lose their yellow highlight');
    assert.ok(restoredCross[0] > cellBackground[0] + 20, 'the normal cross stays visible');
    await page.mouse.move(end.x,end.y);await page.mouse.up();
    assert.equal((await draft()).length,9);
    await page.screenshot({path:path.join(output,'zoom-'+viewport.width+'-dpr'+(process.env.TEST_DPR||1)+'.png')});
    await page.mouse.move(end.x,end.y);await page.mouse.down({button:'right'});await page.mouse.move(start.x,start.y,{steps:5});await page.mouse.up({button:'right'});assert.deepEqual(await draft(),[]);
    for(let i=0;i<8;i++){await page.mouse.wheel(0,100);await page.waitForTimeout(30);}
    const restored=await canvas.evaluate(c=>({width:parseFloat(c.style.width),height:parseFloat(c.style.height)}));
    assert.ok(Math.abs(restored.height-baseline.height)<2);
    assert.equal(await page.evaluate(()=>window.getComponentSetup().wiringPageRef.hasChanges()),false);
    passed.push('滚轮缩放/边缘滚动/末格点选与正反框选/缩回不改数据 '+viewport.width);
  }
  await check('降低点数保留旧线路，新增线路使用旧版色块与首点编号', async () => {
    await page.evaluate(() => {
      window.fixture.doc.wiringData = {
        runtimeEnabled: true, width: 16, height: 36, maxPointsPerChannel: 64,
        mode: 'SINGLE_ROW_PRIORITY', lines: [[[0,0],[1,0],[2,0]]],
      };
    });
    await mount('SimpleGameEditorView');
    await tab('wiring').click();
    const canvas = page.locator('.elc408-wiring-canvas canvas');
    await canvas.waitFor();
    await canvas.evaluate(c => {
      const ctx = c.getContext('2d');
      const fillText = ctx.fillText.bind(ctx);
      window.wiringLabels = [];
      window.haloLabels = [];
      const strokeText = ctx.strokeText.bind(ctx);
      ctx.strokeText = (label, ...args) => {
        if (ctx.strokeStyle === '#111111') window.haloLabels.push(label);
        return strokeText(label, ...args);
      };
      ctx.fillText = (label, ...args) => {
        if (ctx.fillStyle === '#ffffff') window.wiringLabels.push(label);
        return fillText(label, ...args);
      };
    });
    const limit = page.locator('.elc408-wiring-controls input[max="170"]');
    await limit.fill('1');
    await limit.press('Tab');
    await page.waitForFunction(() => window.getComponentSetup().wiringPageRef.getDraft().maxPointsPerChannel === 1);
    await canvas.click();
    await page.waitForFunction(() => window.wiringLabels.includes('P2'));
    const lines = await page.evaluate(() => window.getComponentSetup().wiringPageRef.getDraft().lines);
    assert.deepEqual(lines[0], [[0,0],[1,0],[2,0]]);
    assert.equal(lines[1].length, 1);
    const swatches = await page.locator('.elc408-channel-swatch').evaluateAll(items =>
      items.map(item => getComputedStyle(item).backgroundColor));
    assert.deepEqual(swatches, ['rgb(254, 0, 0)', 'rgb(0, 126, 53)']);
    const labels = await page.evaluate(() => window.wiringLabels);
    const halos = await page.evaluate(() => window.haloLabels);
    for (const label of ['P1', '2', '3', 'P2']) {
      assert.ok(labels.includes(label) && halos.includes(label));
    }
  });
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed,errors},null,2));
  await writeFile(path.join(output,'验证记录-dpr'+(process.env.TEST_DPR||1)+'.json'),JSON.stringify({passed,errors},null,2));
}finally{await browser.close();await server.close();}
