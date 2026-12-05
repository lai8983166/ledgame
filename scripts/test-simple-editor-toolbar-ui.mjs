import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { EFFECT_SPRITE_NAMES } from '../src/lib/effectEditor.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cache = path.join(process.env.LOCALAPPDATA, 'ms-playwright');
const chrome = (await readdir(cache)).filter(n => /^chromium-\d+$/.test(n)).sort().at(-1);
const output = path.join(root, '.build/simple-editor-toolbar-ui');
await mkdir(output, { recursive: true });
const server = await createServer({ root, optimizeDeps:{include:['gifenc']}, server: { host:'127.0.0.1',port:0,strictPort:false,hmr:false } });
await server.listen();
const browser = await chromium.launch({ executablePath:path.join(cache,chrome,'chrome-win64/chrome.exe') });
const page = await browser.newPage({ viewport:{width:1366,height:768} });
const initializeFixture = commonNames => {
  window.appLanguage = { get:async()=>'zh-CN',set:async v=>v,onChanged:()=>()=>{} };
  const p=(id,x,y,color=2)=>({id,x,y,color,points:[[0,0]]});
  const game={id:1,name:'Simple测试',type:'default',mode:'[1]',siteSizeWidth:16,siteSizeHeight:36,commonConfig:{},gif:{},
    levels:[{label:'第一关',frameList:[{repeatTimes:2,matrix:[p('red',1,1)]},{repeatTimes:4,matrix:[]}]}]};
  window.fixture={game,confirms:[],confirmResult:false,failSave:false,importContent:'',saves:0,exportContent:'',
    reset(){game.levels[0].frameList=[{repeatTimes:2,matrix:[p('red',1,1)]},{repeatTimes:4,matrix:[]}];}};
  window.confirm = message => {window.fixture.confirms.push(message);return window.fixture.confirmResult;};
  window.ledGame={getGameEditor:async()=>({data:structuredClone(game)}),listGameCategories:async()=>({data:[]}),
    saveGameEditor:async(id,value)=>{if(window.fixture.failSave)throw Error('保存失败');Object.assign(game,structuredClone(value));window.fixture.saves++;return {data:{saved:true,gameId:id}};},
    gameState:async()=>({data:{engineState:'IDLE',queueSummary:{waiting:[]}}}),
    validateGameEditor:async()=>({data:{valid:true,errors:[]}}),restoreFocus:async()=>{},
    importFrameJson:async()=>{if(window.fixture.deferImport)await new Promise(resolve=>window.fixture.finishImport=resolve);return {canceled:window.fixture.cancelImport,content:window.fixture.importContent};},
    exportFrameJson:async value=>{window.fixture.exportContent=value.content;return {canceled:window.fixture.cancelExport,filePath:'fixture.json'};},
    saveGif:async value=>{window.fixture.gifBytes=Array.from(value.bytes);if(window.fixture.waitGif)await new Promise(resolve=>window.fixture.finishGif=resolve);return {fileName:'fixture.gif'};},onEngineState:()=>()=>{},onLedFrame:()=>()=>{},
  };
  window.spiritLibrary={list:async()=>({data:[...commonNames.map((name,index)=>({id:index+100,name,color:2,
    width:name==='Double'?2:name==='20'?40:3,height:name==='Double'?3:2,
    points:name==='Double'?[[0,0],[1,2]]:name==='20'?[[0,0],[39,1]]:[[0,0],[2,1]]})),
    {id:10,name:'测试精灵',color:2,width:3,height:3,points:[[0,0],[2,2]]}]})};
  window.mediaLibrary={list:async()=>({items:['pass.mp3','retry.mp3','pass.gif','fail.gif'].map(name=>({name,relativePath:name,kind:'file',mediaType:name.endsWith('.mp3')?'audio':'image'}))}),
    getPreviewUrl:async name=>({mediaType:name.endsWith('.mp3')?'audio':'image',url:name.endsWith('.mp3')?'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=':'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="16" height="36"/%3E'})};
};
const commonSpriteNames = Object.values(EFFECT_SPRITE_NAMES).flat();
await page.addInitScript(initializeFixture, commonSpriteNames);
const errors=[],passed=[];
page.on('pageerror',error=>errors.push(error.message));
const button=name=>page.getByRole('button',{name,exact:true});
const read=()=>page.evaluate(()=>{
  const s=window.getComponentSetup();
  return {matrix:JSON.parse(JSON.stringify(s.activeFrame.matrix)),frames:JSON.parse(JSON.stringify(s.frames)),
    selected:s.selectedObjectId,undo:s.rgbEditHistory.undoCount,status:s.statusMessage,error:s.errorMessage};
});
const mount=async()=>{
  await page.evaluate(()=>window.mountComponent('SimpleGameEditorView',{gameId:1}));
  await page.locator('.simple-editor-fit-viewport').waitFor();
  await page.waitForFunction(()=>window.getComponentSetup()?.editorFitReady);
};
async function check(name,fn){if(process.env.TEST_CASE && !name.includes(process.env.TEST_CASE))return;await fn();passed.push(name);console.log('通过：'+name);}
try {
  const harnessUrl = `http://127.0.0.1:${server.httpServer.address().port}/tests/ui/catalog-library-harness.html`;
  await check('视口宽高适配：1080p 125% 缩放及窗口尺寸变化后面板铺满', async () => {
    const fullHdAt125Percent = { width: 1536, height: 864 };
    const cases = [
      { dpr: 1, sizes: [{ width: 1920, height: 1080 }] },
      { dpr: 1.25, sizes: [
        fullHdAt125Percent,
        { width: 1536, height: 828 }, // Leave room for the Windows taskbar.
        { width: 1100, height: 720 },
        { width: 2200, height: 720 },
        { width: 900, height: 1024 },
        fullHdAt125Percent,
      ] },
      { dpr: 1.75, sizes: [{ width: 1097, height: 617 }] },
      { dpr: 3, sizes: [{ width: 640, height: 360 }] },
    ];
    for (const { dpr, sizes } of cases) {
      const scaledPage = await browser.newPage({ viewport: sizes[0], deviceScaleFactor: dpr });
      scaledPage.on('pageerror', error => errors.push(error.message));
      try {
        await scaledPage.addInitScript(initializeFixture, commonSpriteNames);
        await scaledPage.goto(harnessUrl, { waitUntil: 'domcontentloaded', timeout: 90000 });
        await scaledPage.waitForFunction(() => window.mountComponent);
        await scaledPage.evaluate(() => window.mountComponent('SimpleGameEditorView', { gameId: 1 }, { applicationShell: true }));
        await scaledPage.waitForFunction(() => window.getComponentSetup()?.editorFitReady);

        for (const size of sizes) {
          await scaledPage.setViewportSize(size);
          const geometry = await scaledPage.evaluate(async () => {
            // Let the viewport ResizeObserver and queued fit measurement run.
            for (let frame = 0; frame < 3; frame++) {
              await new Promise(resolve => requestAnimationFrame(resolve));
            }
            const viewport = document.querySelector('.simple-editor-fit-viewport').getBoundingClientRect();
            const editor = document.querySelector('.simple-editor-fit-content').getBoundingClientRect();
            const panels = ['.editor-left', '.editor-center', '.editor-right'].map(selector => {
              const panel = document.querySelector(selector).getBoundingClientRect();
              return {
                selector,
                width: panel.width,
                height: panel.height,
                left: panel.left - editor.left,
                right: editor.right - panel.right,
                top: panel.top - editor.top,
                bottom: editor.bottom - panel.bottom,
              };
            });
            return {
              dpr: window.devicePixelRatio,
              left: editor.left - viewport.left,
              right: viewport.right - editor.right,
              top: editor.top - viewport.top,
              bottom: viewport.bottom - editor.bottom,
              panels,
            };
          });
          const details = JSON.stringify({ size, ...geometry });
          assert.equal(geometry.dpr, dpr, details);
          for (const gap of [geometry.left, geometry.right, geometry.top]) {
            assert.ok(Math.abs(gap - 12) <= 1, details);
          }
          assert.ok(geometry.bottom >= 3 && geometry.bottom <= 13, details);
          for (const panel of geometry.panels) {
            assert.ok(panel.width > 0 && panel.height > 0, details);
            assert.ok(Math.min(panel.left, panel.right, panel.top, panel.bottom) >= -1, details);
          }
        }
      } finally {
        await scaledPage.close();
      }
    }
  });
  await page.goto(harnessUrl, {waitUntil:'domcontentloaded',timeout:90000});
  await page.waitForFunction(()=>window.mountComponent);
  await mount();
  await check('小屏编辑高度：压缩导航与帧序列、无常驻反馈、保存删除旋转顺序及错误不挤占面板',async()=>{
    const measurements=[];
    for(const [width,height] of [[1366,768],[1280,720],[1024,600],[1920,1080]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>window.mountComponent('SimpleGameEditorView',{gameId:1},{applicationShell:true}));
      await page.waitForFunction(()=>window.getComponentSetup()?.editorFitReady);await page.waitForTimeout(150);
      const nav=await page.locator('.app-nav').boundingBox();
      const frame=await page.locator('.frame-sequence-header').boundingBox();
      const panel=await page.locator('.editor-center').boundingBox();
      const matrix=await page.locator('.matrix-scroll').boundingBox();
      measurements.push({width,height,navHeight:nav.height,frameHeight:frame.height,panelHeight:panel.height,matrixHeight:matrix.height});
      await page.screenshot({path:path.join(output,`compact-${width}x${height}.png`)});
    }
    await writeFile(path.join(output,'compact-measurements.json'),JSON.stringify(measurements,null,2));
    for(const m of measurements){assert.ok(m.navHeight<=56,JSON.stringify(m));assert.ok(m.frameHeight<80,JSON.stringify(m));assert.ok(m.panelHeight>=m.height*.58,JSON.stringify(m));}
    assert.equal(await page.locator('.editor-feedback').count(),0);
    const names=await page.locator('.editor-toolbar button').evaluateAll(nodes=>nodes.map(el=>el.getAttribute('aria-label')));
    const index=names.indexOf('删除');assert.ok(index>0);assert.equal(names[index-1],'保存');assert.equal(names[index+1],'右转90');
    const before=await page.locator('.editor-center').boundingBox();
    await page.evaluate(()=>window.fixture.failSave=true);await button('保存').click();
    await page.locator('.editor-feedback .error-line').waitFor();assert.match(await page.locator('.editor-feedback').innerText(),/保存失败/);
    assert.deepEqual(await page.locator('.editor-center').boundingBox(),before);
    await page.evaluate(()=>window.fixture.failSave=false);await button('保存').click();
    await page.locator('.editor-feedback').waitFor({state:'hidden'});
    await page.setViewportSize({width:1366,height:768});await mount();
  });
  await check('单格/多格统一黄色细线，自动中心不高亮，悬停不加粗且不修改数据',async()=>{
    const before=await read(),bounds=await page.locator('.matrix-overlay-canvas').boundingBox();
    await page.evaluate(()=>{
      window.selectionStrokes=[];
      const original=CanvasRenderingContext2D.prototype.strokeRect;
      window.restoreSelectionStroke=()=>{CanvasRenderingContext2D.prototype.strokeRect=original;};
      CanvasRenderingContext2D.prototype.strokeRect=function(...rect){
        if(this.canvas.classList.contains('matrix-overlay-canvas'))window.selectionStrokes.push({rect,width:this.lineWidth,color:this.strokeStyle});
        return original.apply(this,rect);
      };
      window.getComponentSetup().selectedObjectId='red';
    });
    await page.waitForFunction(()=>window.selectionStrokes.some(s=>s.color==='#f7d56f'));
    const strokes=await page.evaluate(()=>window.selectionStrokes);
    const anchor=strokes.filter(s=>s.color==='#f7d56f');assert.equal(anchor.length,1);
    assert.equal(strokes.some(s=>s.color==='#ff8a5c'),false);
    assert.equal(await page.evaluate(()=>window.getComponentSetup().matrixOverlayHighlights.some(h=>h.type==='anchor')),false);
    assert.equal(anchor[0].width,1.25);
    const size=await page.evaluate(()=>window.getComponentSetup().matrixCellSizeValue);
    assert.equal(anchor[0].rect[2]+anchor[0].width,size);assert.equal(anchor[0].rect[3]+anchor[0].width,size);
    assert.ok(strokes.filter(s=>s.color==='#f7d56f').every(s=>s.width===1.25));
    const rect=anchor[0].rect;
    const nativeSize=await page.locator('.matrix-overlay-canvas').evaluate(el=>({width:parseFloat(getComputedStyle(el).width),height:parseFloat(getComputedStyle(el).height)}));
    await page.evaluate(()=>window.selectionStrokes=[]);
    await page.mouse.move(bounds.x+(rect[0]+rect[2]/2)*bounds.width/nativeSize.width,bounds.y+(rect[1]+rect[3]/2)*bounds.height/nativeSize.height);
    await page.waitForFunction(()=>window.selectionStrokes.some(s=>s.color==='#f7d56f'));
    assert.ok(await page.evaluate(()=>window.selectionStrokes.every(s=>s.width===1.25)));
    const after=await read();assert.deepEqual(after.matrix,before.matrix);assert.equal(after.undo,before.undo);
    assert.deepEqual(await page.locator('.matrix-overlay-canvas').boundingBox(),bounds);
    await page.locator('.matrix-overlay-canvas').screenshot({path:path.join(output,'selected-thin-outline.png')});
    // Flush pointer-leave and its queued overlay frame before recording the
    // next fixture. Otherwise the recorder also contains a legitimate hover
    // outline from the previous hovered cell while the fixture is replaced.
    await page.mouse.move(0,0);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.evaluate(()=>{
      const s=window.getComponentSetup();s.activeFrame.matrix=[{id:'hollow',x:5,y:5,color:2,points:[[-1,-1],[1,1]]}];s.invalidateMatrixFrame();s.selectedObjectId='hollow';window.selectionStrokes=[];
    });
    await page.waitForFunction(()=>window.selectionStrokes.some(s=>s.color==='#f7d56f'));
    assert.deepEqual(await page.evaluate(()=>window.getComponentSetup().matrixOverlayHighlights),[{x:4,y:4,type:'selected'},{x:6,y:6,type:'selected'}]);
    assert.ok(await page.evaluate(()=>window.selectionStrokes.every(s=>s.width===1.25&&s.color==='#f7d56f')));
    assert.deepEqual(await page.evaluate(()=>{const o=window.getComponentSetup().activeFrame.matrix[0];return [o.x,o.y,o.points];}),[5,5,[[-1,-1],[1,1]]]);
    await page.evaluate(matrix=>{const s=window.getComponentSetup();s.activeFrame.matrix=matrix;s.invalidateMatrixFrame();},before.matrix);
    await page.evaluate(()=>{window.restoreSelectionStroke();window.getComponentSetup().selectedObjectId='';});
    await page.mouse.move(0,0);
  });
  await check('指定标签红色星号仅展示，不新增必填校验',async()=>{
    const basicMarkers=page.locator('.editor-left .editor-required-label');
    assert.equal(await basicMarkers.count(),5);
    assert.ok((await basicMarkers.allTextContents()).includes('本关通关积分'));
    for(const style of await basicMarkers.evaluateAll(items=>items.map(item=>({content:getComputedStyle(item,'::after').content,color:getComputedStyle(item,'::after').color})))){
      assert.ok(style.content.includes('*'));assert.equal(style.color,'rgb(239, 68, 68)');
    }
    await button('全局配置').click();await page.locator('.global-config-dialog').waitFor();
    const expected=['一级菜单','游戏封面','游戏开始语音','游戏成功语音','游戏失败语音','关卡通过语音','关卡重启语音','得分音效','受伤音效','double 音效','待机动画','游戏失败动画','游戏完成动画'];
    const labels=await page.locator('.global-config-label.editor-required-label').allTextContents();
    for(const name of expected) assert.ok(labels.includes(name),'缺少星号：'+name);
    assert.equal(await page.locator('.global-config-field input[required],.global-config-field select[required]').count(),0);
    assert.equal(await page.locator('.global-config-label').filter({hasText:'关卡结算动画'}).getAttribute('class'),'global-config-label');
    const before=await page.evaluate(()=>window.fixture.saves);
    await page.locator('.global-config-dialog').getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('.global-config-dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.fixture.saves),before+1);
    assert.equal(await page.evaluate(()=>window.fixture.game.cover),'');
  });
  await check('帧数增加不出现滚动条，任意帧和末帧可达，多个视口 RGB 不抖动',async()=>{
    for(const viewport of [{width:1366,height:768},{width:1920,height:1080},{width:2560,height:1440}]){
      await page.setViewportSize(viewport);
      await page.mouse.move(0,0);
      let initial;
      for(const count of [1,12,100,10000]){
        await page.evaluate(count=>{const s=window.getComponentSetup();s.activeLevel.frameList=Array.from({length:count},()=>({repeatTimes:1,matrix:[]}));s.activeFrameIndex=Math.floor((count-1)/2);},count);
        await page.waitForTimeout(100);
        assert.ok(await page.locator('.frame-tick').count()<=13);
        const overflow=await page.locator('.frame-sequence-header').evaluate(el=>[...el.querySelectorAll('.frame-progress-shell,.frame-tick-row')].map(item=>({horizontal:item.scrollWidth>item.clientWidth,vertical:item.scrollHeight>item.clientHeight})));
        assert.ok(overflow.every(item=>!item.horizontal&&!item.vertical),JSON.stringify({count,viewport,overflow}));
        const box=await page.locator('.matrix-overlay-canvas').boundingBox();
        if(!initial)initial=box;else assert.deepEqual(box,initial);
        assert.equal(await page.locator('.frame-tick.active .frame-tick-label').innerText(),String(Math.floor((count-1)/2)+1));
        await page.locator('.frame-tick').last().click();
        assert.equal(await page.evaluate(()=>window.getComponentSetup().activeFrameIndex),count-1);
        if(count>1){
          const track=await page.locator('.frame-progress-track').boundingBox();
          await page.mouse.click(track.x+track.width*.37,track.y+track.height/2);
          const index=await page.evaluate(()=>window.getComponentSetup().activeFrameIndex);
          assert.ok(Math.abs(index-Math.round((count-1)*.37))<=1);
          await page.keyboard.press('d');
          assert.equal(await page.evaluate(()=>window.getComponentSetup().activeFrameIndex),Math.min(count-1,index+1));
          await page.keyboard.press('a');
          assert.equal(await page.evaluate(()=>window.getComponentSetup().activeFrameIndex),index);
        }
      }
      await page.screenshot({path:path.join(output,`frame-sequence-${viewport.width}.png`)});
    }
    await page.setViewportSize({width:1366,height:768});await mount();
  });
  await check('无模式开关与精灵画笔入口，四色画笔在对象面板',async()=>{
    assert.equal(await page.locator('.editor-mode-option').count(),0);
    assert.equal(await page.locator('.object-sprite-button').count(),0);
    assert.equal(await page.locator('.object-panel .object-action-palette button').count(),4);
  });
  await check('共用资源在全局配置，背景音乐逐关独立，保存不提前提交关卡草稿',async()=>{
    const fields=page.locator('.editor-level-media-field');
    assert.equal(await fields.count(),1);
    await fields.first().getByRole('button',{name:'选择 关卡背景音乐',exact:true}).click();
    await page.locator('.media-picker-dialog').waitFor();await button('取消').click();
    assert.equal(await fields.first().locator('input').inputValue(),'');
    await fields.first().getByRole('button',{name:'选择 关卡背景音乐',exact:true}).click();
    assert.equal(await page.locator('.media-picker-row[data-path="pass.gif"]').count(),0);
    await page.locator('.media-picker-row[data-path="pass.mp3"]').click();await button('确认').click();
    await page.locator('.media-picker-dialog').waitFor({state:'hidden'});
    await page.evaluate(()=>{const s=window.getComponentSetup();s.document.levels.push({...structuredClone(window.fixture.game.levels[0]),option:{bgVoice:'retry.mp3'}});s.activeLevelIndex=1;});
    assert.equal(await fields.first().locator('input').inputValue(),'retry.mp3');
    await page.evaluate(()=>window.getComponentSetup().activeLevelIndex=0);
    assert.equal(await fields.first().locator('input').inputValue(),'pass.mp3');
    assert.equal(await fields.locator('audio').count(),1);assert.equal(await fields.locator('img').count(),0);
    await button('全局配置').click();await page.locator('.global-config-dialog').waitFor();
    for(const [label,name] of [['关卡通过语音','pass.mp3'],['关卡重启语音','retry.mp3'],['关卡结算动画','pass.gif'],['关卡失败动画','fail.gif']]){
      const field=page.locator('.global-config-field').filter({has:page.locator('.global-config-label').getByText(label,{exact:true})});
      assert.equal(await field.count(),1);
      await field.getByRole('button',{name:'选择',exact:true}).click();
      await page.locator('.media-picker-row[data-path="'+name+'"]').click();await button('确认').click();
      await page.locator('.media-picker-dialog').waitFor({state:'hidden'});
    }
    await page.evaluate(()=>window.fixture.failSave=true);
    await page.locator('.global-config-dialog').getByRole('button',{name:'保存',exact:true}).click();
    await page.getByText('保存失败',{exact:true}).first().waitFor();
    assert.equal(await fields.first().locator('input').inputValue(),'pass.mp3');
    await page.evaluate(()=>window.fixture.failSave=false);
    await page.locator('.global-config-dialog').getByRole('button',{name:'保存',exact:true}).click();
    await page.locator('.global-config-dialog').waitFor({state:'hidden'});
    assert.equal(await fields.first().locator('input').inputValue(),'pass.mp3');
    assert.equal(await page.evaluate(()=>window.fixture.game.commonConfig?.levelPassAudio),'pass.mp3');
    assert.equal(await page.evaluate(()=>window.fixture.game.levels[0].option?.bgVoice || ''),'');
    await button('保存').click();await mount();
    assert.deepEqual(await page.evaluate(()=>window.fixture.game.levels.map(level=>level.option.bgVoice)),['pass.mp3','retry.mp3']);
    await fields.first().getByRole('button',{name:'选择 关卡背景音乐',exact:true}).click();await button('取消').click();
    assert.equal(await fields.first().locator('input').inputValue(),'pass.mp3');
    const matrixBefore=await page.locator('.matrix-overlay-canvas').boundingBox();
    await fields.last().scrollIntoViewIfNeeded();
    assert.deepEqual(await page.locator('.matrix-overlay-canvas').boundingBox(),matrixBefore);
    assert.equal(await page.locator('.editor-left').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    await page.screenshot({path:path.join(output,'level-media-1366.png')});
    await page.evaluate(()=>window.fixture.game.levels.pop());await mount();
  });
  await check('圆灯每关开关/整数校验、取消、保存失败、切关独立与保存重开',async()=>{
    const section=page.locator('.editor-circle-countdown');
    assert.equal(await section.locator('input[type=checkbox]').isChecked(),false);
    await section.locator('input[type=checkbox]').check();
    const numbers=section.locator('input[type=number]');
    assert.deepEqual(await numbers.evaluateAll(items=>items.map(item=>item.value)),['5','10']);
    await numbers.first().fill('0');assert.equal(await section.locator('.field-error').count(),1);
    const saves=await page.evaluate(()=>window.fixture.saves);await button('保存').click();
    assert.equal(await page.evaluate(()=>window.fixture.saves),saves);
    await numbers.first().fill('2');await numbers.last().fill('4');
    await button('启动游戏').click();await button('取消').click();
    assert.equal(await numbers.first().inputValue(),'2');
    assert.notEqual(await page.evaluate(()=>window.fixture.game.levels[0].option.pixelLightType),'1');
    await page.evaluate(()=>{const s=window.getComponentSetup();s.document.levels.push({...structuredClone(window.fixture.game.levels[0]),option:{pixelLightType:'1',countdownMin:7,countdownMax:9}});s.activeLevelIndex=1;});
    assert.equal(await numbers.first().inputValue(),'7');
    await page.evaluate(()=>window.getComponentSetup().activeLevelIndex=0);
    assert.equal(await numbers.first().inputValue(),'2');
    await page.evaluate(()=>window.fixture.failSave=true);await button('保存').click();
    assert.notEqual(await page.evaluate(()=>window.fixture.game.levels[0].option.pixelLightType),'1');
    assert.equal(await numbers.first().inputValue(),'2');
    await page.evaluate(()=>window.fixture.failSave=false);await button('保存').click();await mount();
    assert.deepEqual(await page.evaluate(()=>window.fixture.game.levels.map(level=>[level.option.countdownMin,level.option.countdownMax])),[[2,4],[7,9]]);
    assert.equal(await section.locator('input[type=checkbox]').isChecked(),true);
    assert.equal(await section.getByText('需启用并保存符号灯布局才会生效',{exact:true}).count(),0);
    await section.locator('input[type=checkbox]').uncheck();await button('保存').click();
    await page.evaluate(()=>window.fixture.game.levels.pop());await mount();
  });
  await check('帧下统一行、隐藏入口、实心四宫格和文字重复次数',async()=>{
    assert.equal(await page.locator('.editor-side-rail').count(),0);
    assert.equal(await page.locator('.object-panel .object-actions').count(),0);
    assert.equal(await page.locator('.editor-toolbar button[aria-label="启动游戏"]').count(),1);
    for(const action of ['复制当前帧到前一帧','添加帧','修改基准点','改色','左转90']) assert.equal(await button(action).count(),0);
    assert.equal(await button('右转90').count(),1);
    assert.equal(await page.locator('.editor-config-actions').count(),0);
    const firstButton=await page.locator('.editor-toolbar button').first().boundingBox();
    for(const action of ['全局配置','符号灯布局','地砖布线','特效']){
      const entry=page.locator('.editor-toolbar').getByRole('button',{name:action,exact:true});
      assert.equal(await entry.count(),1);assert.equal(await entry.innerText(),'');
      assert.equal(await entry.locator('svg').count(),1);assert.equal(await entry.getAttribute('title'),action);
      assert.equal((await entry.boundingBox()).y,firstButton.y);
    }
    assert.equal(await page.locator('.repeat-times-control button').innerText(),'复制重复次数');
    assert.equal(await page.locator('.color-copy-button rect[fill="currentColor"]').count(),16);
  });
  await check('同色点击无变化、不同色叠加、部分重复框选、完全重复无历史',async()=>{
    await page.evaluate(()=>window.getComponentSetup().selectColor(2));
    const before=await read();
    await page.evaluate(()=>window.getComponentSetup().handleCellClick(1,1));
    assert.deepEqual((await read()).matrix,before.matrix);assert.equal((await read()).undo,before.undo);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.selectColor(1);s.selectEditingMode("region");s.handleCellRangeCreate({cells:[{x:1,y:1}]});});
    assert.equal((await read()).matrix.length,2);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.selectColor(2);s.handleCellRangeCreate({cells:[{x:1,y:1},{x:2,y:1},{x:3,y:1}]});});
    const range=await read(),object=range.matrix.at(-1);
    assert.deepEqual([object.x,object.y],[2,1]);assert.deepEqual(object.points,[[0,0],[1,0]]);
    await page.evaluate(()=>window.getComponentSetup().handleCellRangeCreate({cells:[{x:1,y:1},{x:2,y:1},{x:3,y:1}]}));
    assert.deepEqual(await read(),range);
  });
  await check('移动/旋转冲突静默无变化、精灵保持形状、中心空洞不新增点',async()=>{
    await page.evaluate(()=>window.getComponentSetup().selectObject('red'));
    const before=await read();
    await page.evaluate(()=>window.getComponentSetup().moveSelectedObject(1,0));
    assert.deepEqual(await read(),before);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.handleObjectDragStart({x:1,y:1});});
    const dragBefore=await read();
    await page.evaluate(()=>{const s=window.getComponentSetup();s.handleObjectDrag({current:{x:2,y:1}});s.handleObjectDragEnd({cancelled:false});});
    assert.deepEqual(await read(),dragBefore);
    await page.evaluate(()=>window.getComponentSetup().spriteSearchText='3 3');
    await page.getByRole('button',{name:'测试精灵',exact:true}).click();
    await page.evaluate(()=>window.getComponentSetup().handleCellClick(5,5));
    const sprite=(await read()).matrix.at(-1);
    assert.deepEqual([sprite.x,sprite.y],[6,6]);assert.deepEqual(sprite.points,[[-1,-1],[1,1]]);
    await page.evaluate(()=>window.getComponentSetup().handleCellClick(5,5));
    assert.deepEqual((await read()).matrix.at(-1),sprite);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.selectObject(s.activeFrame.matrix.at(-1).id);});
    await button('右转90').click();
    assert.deepEqual((await read()).matrix.at(-1).points,[[1,-1],[-1,1]]);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.activeFrame.matrix.push({id:'block-rotation',x:7,y:7,color:2,points:[[0,0]]});});
    const rotateBefore=await read();
    await button('右转90').click();
    assert.deepEqual(await read(),rotateBefore);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.activeFrame.matrix.pop();s.invalidateMatrixFrame();});
  });
  await check('批量复制同色重叠不部分提交，同 ID 更新正常',async()=>{
    await page.evaluate(()=>{const s=window.getComponentSetup();s.frames.push({repeatTimes:1,matrix:[{id:'other',x:1,y:1,color:2,points:[[0,0]]}]});});
    const before=await read();await page.evaluate(()=>window.getComponentSetup().copyColorObjectsToAllFrames(2));
    assert.deepEqual(await read(),before);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.frames.pop();s.frames[1].matrix=[{id:'red',x:0,y:0,color:2,points:[[0,0]]}];s.copyColorObjectsToAllFrames(2);});
    assert.equal((await read()).frames[1].matrix.find(o=>o.id==='red').x,1);
  });
  await check('对象立即删除、撤销恢复，帧删除仍确认',async()=>{
    await page.evaluate(()=>{const s=window.getComponentSetup();s.selectObject('red');window.fixture.confirms=[];});
    const before=(await read()).matrix;await page.locator('.object-danger-button').click();
    assert.equal(await page.evaluate(()=>window.fixture.confirms.length),0);
    await page.evaluate(()=>window.getComponentSetup().undoRgbEdit());assert.deepEqual((await read()).matrix,before);
    await page.evaluate(()=>window.getComponentSetup().deleteCurrentFrame());
    assert.equal(await page.evaluate(()=>window.fixture.confirms.length),1);
    await page.locator('.editor-toolbar').click({position:{x:1,y:1}});
    await page.keyboard.press('Delete');assert.equal((await read()).matrix.some(o=>o.id==='red'),false);
    await page.keyboard.press('Control+z');assert.deepEqual((await read()).matrix,before);
    assert.equal(await page.evaluate(()=>window.fixture.confirms.length),1);
  });
  await check('导入保留同格同色对象，语法错误仍提示',async()=>{
    await page.evaluate(()=>{window.fixture.importContent=JSON.stringify({label:'冲突关卡',option:{},frameList:[{repeatTimes:1,matrix:[]},{repeatTimes:1,matrix:[{id:'a',x:0,y:0,color:1},{id:'b',x:0,y:0,color:1}]}]});});
    await page.evaluate(()=>window.getComponentSetup().importCurrentLevel());
    const imported=await read();assert.deepEqual(imported.frames[1].matrix.map(o=>[o.id,o.x,o.y,o.color]),[['a',0,0,1],['b',0,0,1]]);assert.equal(imported.error,'');
    await page.locator('.editor-save-toast').getByText(/请保存游戏/).waitFor();
    await page.evaluate(()=>{window.fixture.importContent='{';return window.getComponentSetup().importCurrentLevel();});
    assert.notEqual((await read()).error,'');
  });
  await check('完整关卡 JSON：取消和失败无副作用，末尾新增且原关卡不变，保存重开',async()=>{
    await page.evaluate(()=>Object.assign(window.fixture.game,{firstCatalog:'1',description:'说明',remark:'备注',cover:'cover.png',audio:{scoreSound:'score.mp3',injurySound:'injury.mp3',purpleSound:'double.mp3'},gif:{standby:'idle.gif',gameFailure:'fail.gif',gameOver:'over.gif'},commonConfig:{gameStartAudio:'start.mp3',gameEndSuccessAudio:'success.mp3',gameEndFailAudio:'fail.mp3',levelPassAudio:'pass.mp3',levelRestartAudio:'restart.mp3'}}));
    await mount();
    const backup=await page.evaluate(()=>structuredClone(window.fixture.game));
    const snapshot=()=>page.evaluate(()=>{const s=window.getComponentSetup();return {document:JSON.parse(JSON.stringify(s.document)),frame:s.activeFrameIndex,selected:s.selectedObjectId,undo:s.rgbEditHistory.undoCount};});
    await page.evaluate(()=>{
      const s=window.getComponentSetup();s.document.levels.push({label:'第二关',option:{bgVoice:'other.mp3',rewardPoints:0,timeLimitMode:'UNLIMITED',lifeLimitMode:'UNLIMITED'},frameList:[{repeatTimes:7,matrix:[]}]});
      s.activeLevel.option={...s.activeLevel.option,rewardPoints:10,bgVoice:'pass.mp3'};
      s.activeFrame.__matrixVersion=123;s.selectFrame(1);
      s.runRgbEdit([{levelIndex:0,frameIndex:1}],'import-test',()=>{s.activeFrame.matrix.push({id:'second',x:3,y:3,color:1,points:[[0,0]]});s.selectedObjectId='second';});
    });
    await button('导出当前关卡').click();
    const exported=await page.evaluate(()=>JSON.parse(window.fixture.exportContent));
    assert.equal(exported.label,'第一关');assert.equal(exported.option.rewardPoints,10);assert.equal(exported.option.bgVoice,'pass.mp3');
    assert.equal(exported.frameList.length,2);assert.equal(exported.frameList[0].__matrixVersion,undefined);
    assert.equal(exported.levels,undefined);assert.equal(exported.commonConfig,undefined);
    assert.deepEqual(exported.frameList,(await read()).frames.map(({__matrixVersion,...frame})=>frame));
    const before=await snapshot();assert.ok(before.undo>0);assert.equal(before.selected,'second');
    await page.evaluate(()=>{window.fixture.importContent=window.fixture.exportContent;window.fixture.cancelImport=true;});
    await button('导入关卡').click();assert.deepEqual(await snapshot(),before);
    await page.evaluate(()=>{window.fixture.cancelImport=false;window.fixture.confirmResult=false;window.fixture.confirms=[];});
    assert.equal(await page.evaluate(()=>window.fixture.confirms.length),0);
    for(const invalid of [
      {repeatTimes:1,matrix:[]},
      {levels:[],frameList:[{repeatTimes:1,matrix:[]}]},
      {label:'空序列',frameList:[]},
      {label:'配置非法',option:{rewardPoints:-1},frameList:[{repeatTimes:1,matrix:[]}]},
      {frameList:[{repeatTimes:1,matrix:[]},{repeatTimes:1,matrix:[{id:'outside',x:16,y:0,color:1}]}]},
      {frameList:[{repeatTimes:0,matrix:[]}]},
      {frameList:[{repeatTimes:1,matrix:[null]}]},
      {frameList:[{repeatTimes:1,matrix:[{x:1.5,y:0,color:1}]}]},
    ]){
      await page.evaluate(value=>{window.fixture.importContent=JSON.stringify(value);window.fixture.confirmResult=true;},invalid);
      await button('导入关卡').click();assert.deepEqual(await snapshot(),before);assert.notEqual((await read()).error,'');
      if(invalid.frameList?.length===2) assert.match((await read()).error,/第 2\/2 帧.*超出/);
    }
    await page.evaluate(()=>{window.fixture.importContent=window.fixture.exportContent;window.fixture.deferImport=true;});
    await button('导入关卡').click();await page.waitForFunction(()=>window.fixture.finishImport);
    assert.equal(await button('导出当前关卡').isDisabled(),true);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.document=JSON.parse(JSON.stringify(s.document));window.fixture.finishImport();window.fixture.deferImport=false;});
    await page.waitForFunction(()=>window.getComponentSetup().busyAction==='');
    assert.notEqual((await read()).error,'');
    await page.evaluate(()=>{const s=window.getComponentSetup();s.selectLevel(0);s.activeLevel.label='保留目标';s.activeFrame.matrix=[];window.fixture.confirmResult=true;});
    const preserved=await snapshot();
    await button('导入关卡').click();
    const imported=await snapshot();const last=imported.document.levels.length-1;
    assert.equal(imported.document.levels.length,preserved.document.levels.length+1);
    assert.deepEqual(imported.document.levels.slice(0,last),preserved.document.levels);
    assert.equal(imported.document.levels[last].label,'第一关');
    assert.deepEqual(imported.document.levels[last].option,exported.option);assert.deepEqual(imported.document.levels[last].frameList.map(({__matrixVersion,...f})=>f),exported.frameList);
    assert.deepEqual(imported.document.levels[1],before.document.levels[1]);assert.deepEqual(imported.document.commonConfig,before.document.commonConfig);
    assert.equal(imported.frame,0);assert.equal(imported.selected,'');assert.equal(imported.undo,0);assert.match((await read()).status,/请保存/);
    assert.notEqual(await page.evaluate(()=>window.fixture.game.levels[0].option?.rewardPoints),10,'import must not auto-save');
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();await mount();
    assert.deepEqual(await page.evaluate(()=>JSON.parse(JSON.stringify(window.getComponentSetup().createEditorPayload().levels.at(-1)))),exported);
    await page.evaluate(()=>{
      const s=window.getComponentSetup();
      window.fixture.importContent=JSON.stringify({frameList:[{repeatTimes:1,matrix:[]}]});
      const tabs=document.querySelector('.level-sequence-row .sequence-list');
      tabs.style.maxWidth='120px';
      s.selectLevel(0);
    });
    await button('导入关卡').click();
    const activeTab=page.locator('.level-tab .sequence-pill.active');
    assert.equal(await activeTab.innerText(), 'Level '+(last+2));
    const tabIsVisible=await activeTab.evaluate(tab=>{
      const tabs=tab.closest('.sequence-list').getBoundingClientRect(), box=tab.getBoundingClientRect();
      return box.left >= tabs.left-1 && box.right <= tabs.right+1;
    });
    assert.ok(tabIsVisible,'imported level tab must be visible');
    await page.evaluate(value=>{Object.assign(window.fixture.game,value);window.fixture.confirmResult=false;},backup);await mount();
  });
  await check('保存重开中心与旧叠层无损，错误仍可见，导出和预览正常',async()=>{
    await page.evaluate(()=>{const s=window.getComponentSetup();s.activeFrame.matrix.push({id:'legacy',x:1,y:1,color:2,points:[[0,0]]});window.fixture.failSave=true;});
    await button('保存').click();assert.match(await page.locator('.error-line').first().innerText(),/保存失败/);
    await page.evaluate(()=>window.fixture.failSave=false);await button('保存').click();
    const saved=(await read()).matrix;await mount();assert.deepEqual((await read()).matrix,saved);
    await page.evaluate(()=>window.getComponentSetup().exportCurrentLevel());
    assert.deepEqual(await page.evaluate(()=>JSON.parse(window.fixture.exportContent).frameList[0].matrix),saved);
    await button('打开预览').click();assert.equal(await page.locator('.simple-level-preview-dialog').count(),1);
    await page.evaluate(()=>window.getComponentSetup().closeLevelPreview());
  });
  await check('真实 GIF 编码、导出进度与忙碌禁用状态',async()=>{
    await page.evaluate(()=>window.fixture.waitGif=true);
    await button('导出 GIF').click();
    await page.waitForFunction(()=>window.fixture.gifBytes?.length>0);
    assert.deepEqual(await page.evaluate(()=>window.fixture.gifBytes.slice(0,3)),[71,73,70]);
    assert.equal(await button('保存').isDisabled(),true);
    assert.equal(await button('启动游戏').isDisabled(),true);
    assert.ok((await page.locator('.editor-feedback').innerText()).includes('GIF'));
    await page.evaluate(()=>window.fixture.finishGif());
    await page.waitForFunction(()=>window.getComponentSetup().busyAction==='');
    assert.equal(await button('保存').isDisabled(),false);
    assert.match((await read()).status,/fixture.gif/);
  });
  await check('特效重复不报错且无部分提交，旧冲突不阻断其他帧插入',async()=>{
    const config={mode:'merge',color:2,width:1,height:1,startX:2,startY:2,endX:2,endY:2,step:1,repeatTimes:1};
    const before=await read();
    await page.evaluate(config=>window.getComponentSetup().applyEffectResult({frames:[{}],config}),config);
    assert.deepEqual((await read()).frames,before.frames);
    assert.equal((await read()).undo,before.undo);assert.equal((await read()).error,'');
    await page.evaluate(config=>window.getComponentSetup().applyEffectResult({frames:[{}],config:{...config,mode:'insert',startX:8,startY:8,endX:8,endY:8}}),config);
    assert.equal((await read()).frames.length,before.frames.length+1);
  });
  await check('旧元组与叠层加载不写库、不新增历史，保存重开保持绝对图形和空帧',async()=>{
    const saves=await page.evaluate(()=>{
      const f=window.fixture;
      f.game.levels[0].frameList=[{repeatTimes:1,matrix:[
        [5,5,'tuple',{color:3,points:[[0,0],[2,2]]}],
        ...['a','b','c'].map(id=>({id,x:0,y:0,color:2,points:[[0,0]],extra:'保留'})),
      ]},{repeatTimes:1,matrix:[]}];
      return f.saves;
    });
    await mount();
    const loaded=await read();
    assert.equal(loaded.undo,0);assert.equal(await page.evaluate(()=>window.fixture.saves),saves);
    assert.equal(loaded.matrix.length,4);assert.deepEqual(loaded.frames[1].matrix,[]);
    assert.deepEqual([loaded.matrix[0].x,loaded.matrix[0].y],[6,6]);
    assert.deepEqual(loaded.matrix[0].points,[[-1,-1],[1,1]]);
    assert.equal(loaded.matrix[1].extra,'保留');
    await button('保存').click();await mount();assert.deepEqual((await read()).matrix,loaded.matrix);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.selectObject('a');return s.deleteSelectedObject();});
    assert.equal((await read()).matrix.length,3);
    await page.evaluate(()=>window.getComponentSetup().undoRgbEdit());assert.deepEqual((await read()).matrix,loaded.matrix);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.enterSelectionMode();s.mergeSelectionIds=['a','b'];s.mergeSelectedObjects();});
    assert.equal((await read()).matrix.length,3);
    await page.evaluate(()=>window.getComponentSetup().undoRgbEdit());assert.deepEqual((await read()).matrix,loaded.matrix);
    await page.evaluate(()=>{const s=window.getComponentSetup();s.stopSelectionMode();s.togglePanoramaMode();});
  });
  await check('真实鼠标：已有点选中，起点锁定移动/单色框选，精灵仅单击放置',async()=>{
    await page.evaluate(()=>window.fixture.reset());await mount();
    const canvas=page.locator('.matrix-overlay-canvas');
    const point=async(x,y)=>{const b=await canvas.boundingBox();return {x:b.x+b.width*(x+2.5)/20,y:b.y+b.height*(y+2.5)/40};};
    const click=async(x,y)=>{const p=await point(x,y);await page.mouse.click(p.x,p.y);};
    const drag=async(x,y,endX,endY,back=false)=>{const a=await point(x,y),b=await point(endX,endY);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:5});if(back)await page.mouse.move(a.x,a.y,{steps:5});await page.mouse.up();};
    await page.locator('.object-color-2').click();await click(1,1);
    assert.equal((await read()).selected,'red');assert.equal((await read()).matrix.length,1);
    await click(10,20);assert.equal((await read()).matrix.length,2);
    const moving=(await read()).matrix.at(-1).id;
    await drag(10,20,11,20);assert.equal((await read()).matrix.find(o=>o.id===moving).x,11);
    assert.equal((await read()).matrix.length,2);
    await drag(0,0,2,2);assert.equal((await read()).matrix.length,3);
    assert.equal((await read()).matrix.at(-1).points.length,8);
    await page.locator('.object-color-1').click();await drag(0,3,2,0);
    assert.equal((await read()).matrix.at(-1).color,1);
    assert.equal((await read()).matrix.at(-1).points.length,12);
    await page.locator('.sprite-dimension-search').fill('3 3');
    await button('测试精灵').click();
    assert.equal(await page.locator('.object-color-button[aria-pressed="true"]').count(),0);
    const before=await read();await drag(8,15,9,16);await drag(8,15,9,16,true);
    assert.deepEqual((await read()).matrix,before.matrix);assert.equal((await read()).undo,before.undo);
    await click(8,15);assert.equal((await read()).matrix.length,before.matrix.length+1);
    const sprite=(await read()).matrix.at(-1);assert.deepEqual([sprite.x,sprite.y],[9,16]);
    const count=(await read()).matrix.length;await click(8,15);assert.equal((await read()).matrix.length,count);
    await drag(8,15,9,15);assert.equal((await read()).matrix.at(-1).x,10);
    await page.locator('.editor-toolbar').click({position:{x:1,y:1}});await page.keyboard.press('ArrowRight');
    assert.equal((await read()).matrix.at(-1).x,11);
    const unchanged=await read();await page.keyboard.press('q');assert.deepEqual(await read(),unchanged);
    const a=await point(9,15),b=await point(12,15);
    await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:4});
    await canvas.dispatchEvent('pointercancel',{pointerId:1});await page.mouse.up();
    assert.deepEqual((await read()).matrix,unchanged.matrix);assert.equal((await read()).undo,unchanged.undo);
  });
  await check('固定20精灵、空/非法/精确过滤、互斥选择与固定方格自适应尺寸',async()=>{
    await page.locator('.sprite-dimension-search').fill('');
    assert.equal(await page.locator('.sprite-preview-card').count(),20);
    const shapes=await page.locator('.sprite-preview-card .editor-sprite-preview').evaluateAll(elements=>elements.map(e=>{
      const b=getComputedStyle(e),c=getComputedStyle(e.firstElementChild),rect=e.firstElementChild.getBoundingClientRect();
      return {width:parseFloat(b.width),height:parseFloat(b.height),cellWidth:parseFloat(c.width),cellHeight:parseFloat(c.height),square:Math.abs(rect.width-rect.height)<0.01};
    }));
    assert.ok(shapes.some(s=>s.width===38&&s.height===25));assert.ok(shapes.some(s=>s.width===25&&s.height===38));
    shapes.forEach(s=>{assert.equal(s.cellWidth,12);assert.equal(s.cellHeight,12);assert.equal(s.square,true);});
    assert.ok(await page.locator('.sprite-preview-grid').evaluate(e=>e.scrollWidth>e.clientWidth));
    await button('安全块').click();assert.equal(await page.locator('.object-color-button[aria-pressed="true"]').count(),0);
    await page.locator('.object-color-0').click();assert.equal(await page.locator('.sprite-preview-card.active').count(),0);
    await page.locator('.sprite-dimension-search').fill('3');assert.equal(await page.locator('.sprite-preview-card').count(),0);
    await page.locator('.sprite-dimension-search').fill('3 2');assert.equal(await page.locator('.sprite-preview-card').count(),18);
    await button('安全块').click();await page.locator('.sprite-dimension-search').fill('3 3');
    assert.equal(await page.locator('.object-color-button[aria-pressed="true"]').count(),1);
    await page.locator('.sprite-dimension-search').fill('');
  });
  await check('三视口正方形矩阵与模式切换稳定，hover 颜色不变',async()=>{
    for(const [width,height] of [[1366,768],[1920,1080],[2560,1440]]){
      await page.setViewportSize({width,height});await page.waitForTimeout(150);
      const canvas=page.locator('.matrix-overlay-canvas'),before=await canvas.boundingBox();
      await page.locator('.object-color-2').click();await page.waitForTimeout(150);
      assert.deepEqual(await canvas.boundingBox(),before);
      for (const selector of ['.color-copy-red','[aria-label="启动游戏"]']) {
        const target=page.locator('.editor-toolbar '+selector);
        const colors=()=>target.evaluate(e=>{const s=getComputedStyle(e);return [s.color,s.backgroundColor,s.borderColor];});
        await page.mouse.move(0,0);await page.waitForTimeout(200);const normal=await colors();await target.hover();await page.waitForTimeout(300);assert.deepEqual(await colors(),normal);
      }
      const cell=await page.evaluate(()=>window.getComponentSetup().matrixCellSizeValue);assert.ok(cell>0);
      assert.ok(before.y+before.height<=height+1,JSON.stringify(before));
      await page.screenshot({path:path.join(output,`editor-${width}.png`)});
      await page.locator('.object-list-toggle').click();await page.waitForTimeout(150);
      assert.deepEqual(await canvas.boundingBox(),before);
      await page.locator('.object-list-toggle').click();
    }
  });
  assert.deepEqual(errors,[]);
} finally {
  await writeFile(path.join(output,'验证记录.json'),JSON.stringify({passed,errors},null,2));
  await browser.close();await server.close();
}
