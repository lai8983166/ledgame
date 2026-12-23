import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {chromium}=createRequire(path.join(root,'../ledGame-platform/package.json'))('playwright');
const cache=path.join(process.env.LOCALAPPDATA,'ms-playwright'),chrome=(await readdir(cache)).filter(name=>/^chromium-\d+$/.test(name)).sort().at(-1);
const output=path.join(root,'.build/editor-global-tools');await mkdir(output,{recursive:true});
const server=await createServer({root,optimizeDeps: { entries: ['tests/ui/catalog-library-harness.html'] }, server:{host:'127.0.0.1',port:21000+Math.floor(Math.random()*20000),watch:null,hmr:false}});await server.listen();
const browser=await chromium.launch({executablePath:path.join(cache,chrome,'chrome-win64/chrome.exe')});
const page=await browser.newPage({viewport:{width:1366,height:900}});page.setDefaultTimeout(10000);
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
async function assertConfigFonts(body,section,title){
  for(const [selectors,expected] of [[body,'16.9px'],[section,'18.2px'],[title,'23.4px']]){
    for(const selector of selectors || []){
      const sizes=await page.locator(selector).evaluateAll(nodes=>nodes.map(node=>getComputedStyle(node).fontSize));
      assert.deepEqual([...new Set(sizes)],[expected],selector);
    }
  }
}
const button=name=>page.getByRole('button',{name,exact:true});
const tab=name=>name==='levels'?page.locator('.level-sequence-row .sequence-pill').first():page.locator('[data-editor-page='+name+']');
const close=async()=>{await page.locator('.editor-save-dialog button').click();await page.locator('.editor-save-dialog').waitFor({state:'hidden'});};
const field=label=>page.locator('.global-config-field').filter({has:page.locator('.global-config-label').filter({hasText:new RegExp('^'+label+'$')})}).locator('input');
async function check(name,fn){await fn();passed.push(name);console.log('通过：'+name);}
async function assertHeadingIcons(expectedCount){
  const icons=await page.locator('.editor-heading-actions .object-icon-button').evaluateAll(buttons=>buttons.map(button=>{
    const b=button.getBoundingClientRect(),i=button.querySelector('svg').getBoundingClientRect();
    return{name:button.getAttribute('aria-label'),ratio:i.width/b.width,square:Math.abs(b.width-b.height),dx:Math.abs(i.x+i.width/2-b.x-b.width/2),dy:Math.abs(i.y+i.height/2-b.y-b.height/2)};
  }));
  assert.equal(icons.length,expectedCount);
  for(const icon of icons){assert.ok(icon.ratio>=0.7,`图标占比不足：${JSON.stringify(icon)}`);assert.ok(icon.square<0.5,`按钮应为正方形：${JSON.stringify(icon)}`);assert.ok(icon.dx<0.5&&icon.dy<0.5,`图标未居中：${JSON.stringify(icon)}`);}
}
try {
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/ui/catalog-library-harness.html`, { waitUntil: 'domcontentloaded', timeout: 120000 });await page.waitForFunction(()=>window.mountComponent,null,{timeout:120000});await mount('SimpleGameEditorView');
  await check('符号灯保存到草稿后顶部提示，配置及布线同字号', async()=>{
    await assertConfigFonts(['.editor-left label','.editor-left input','.editor-left select','.editor-level-media-field textarea','.matrix-inline-fields span','.matrix-inline-fields input','.repeat-copy-button','.level-tab .sequence-pill',
      '.side-panel-heading p','.object-panel-head p','.editor-level-media .media-resource-name','.sequence-head p','.matrix-status-actions .soft-button'],['.level-limit-fields h3','.sequence-head h2']);
    await button('符号灯布局').click();
    await assertConfigFonts(['.pixel-layout-toggle','.pixel-layout-fields select','.pixel-layout-row-header','.pixel-layout-hint','.pixel-layout-actions button'],['.pixel-layout-dialog h3'],['.pixel-layout-header h2']);
    await page.locator('.pixel-layout-toggle input').first().check();
    await page.locator('.pixel-layout-wall-counts input').first().fill('2');
    await page.locator('.pixel-layout-wall-counts input').first().blur();
    await assertConfigFonts(['.pixel-layout-align-field input','.pixel-layout-row span']);
    await page.screenshot({path:path.join(output,'符号灯字号.png')});
    await page.locator('.pixel-layout-toggle input').first().uncheck();
    await page.locator('.pixel-layout-actions .primary').click();
    await page.locator('.editor-save-toast').filter({hasText:'保存成功'}).waitFor({timeout:4000});
    assert.equal(await page.locator('.pixel-layout-dialog').isVisible(),true);
    await page.locator('.pixel-layout-actions .primary').click();
    await page.keyboard.press('Escape');
    await page.locator('.pixel-layout-dialog').waitFor({state:'hidden'});
    const size=async selector=>page.locator(selector).first().evaluate(node=>getComputedStyle(node).fontSize);
    await tab('global').click();
    for(const selector of ['.global-config-label','.global-config-field input','.global-config-field button'])
      assert.equal(await size(selector),'16.9px',selector);
    await tab('wiring').click();
    await page.locator('.elc408-wiring-controls').waitFor();
    for(const selector of ['.elc408-wiring-controls label','.elc408-wiring-controls input','.elc408-wiring-controls button','.elc408-channel-list li'])
      assert.equal(await size(selector),'16.9px',selector);
    await mount('SimpleGameEditorView');
  });
  await check('Simple首行共用保存，下方全局配置布线和关卡为同级页面',async()=>{
    await page.waitForFunction(()=>window.getComponentSetup().editorFitReady);
    const row=page.locator('.editor-heading-row').first();
    assert.equal(await row.getByRole('button',{name:'保存',exact:true}).count(),1);
    assert.equal(await row.getByRole('button',{name:'返回列表',exact:true}).count(),1);
    assert.equal(await row.locator('.editor-heading-actions button').count(),4);
    assert.equal(await page.locator('[data-editor-page]').count(),2);
    assert.equal(await row.locator('.level-sequence-row').count(),1);
    assert.equal(await page.locator('.editor-center .level-sequence-row').count(),0);
    const sampleGrid = canvas => canvas.evaluate(c => {
      const ctx = c.getContext('2d');
      const cell = c.width / 16;
      const x = Math.round(cell), y = Math.floor(cell / 2);
      return [...ctx.getImageData(x - 1, y, 3, 1).data];
    });
    const editorLine = await sampleGrid(page.locator('.matrix-base-canvas'));
    await button('打开预览').click();
    const preview = page.locator('.simple-level-preview-canvas');
    await page.waitForFunction(() => document.querySelector('.simple-level-preview-canvas')?.width % 16 === 0);
    assert.deepEqual(editorLine, await sampleGrid(preview));
    assert.deepEqual(editorLine, [0,0,0,255, 255,255,255,255, 0,0,0,255]);
    await page.locator('.simple-level-preview-backdrop button').first().click();
    await assertHeadingIcons(4);await page.screenshot({path:path.join(output,'Simple首行.png')});
  });
  await check('重置视图紧随区域编辑，普通/全景缩放滚动复位且不改数据、工具或历史，取消待执行缩放',async()=>{
    await page.setViewportSize({width:1366,height:1200});
    await page.waitForTimeout(150);
    assert.equal(await page.locator('[data-edit-mode="region"]').evaluate(el=>el.nextElementSibling.getAttribute('aria-label')),'重置视图');
    assert.equal(await button('重置视图').getAttribute('title'),'重置视图');
    await page.evaluate(()=>{
      const s=window.getComponentSetup();s.document.siteSizeWidth=50;s.document.siteSizeHeight=50;
      s.selectDrawingTool('add');s.selectEditingMode('point');s.handleCellClick(0,0);s.handleCellClick(1,1);s.undoRgbEdit();s.selectEditingMode('region');
    });
    const snapshot=()=>page.evaluate(()=>{
      const s=window.getComponentSetup();return {document:JSON.stringify(s.document),level:s.activeLevelIndex,frame:s.activeFrameIndex,
        selected:s.selectedObjectId,tool:s.drawingTool,mode:s.editingMode,panorama:s.panoramaMode,undo:s.canUndoRgbEdit,redo:s.canRedoRgbEdit};
    });
    for(const panorama of [false,true]){
      await page.evaluate(value=>{window.getComponentSetup().panoramaMode=value;},panorama);
      const before=await snapshot();assert.equal(before.undo,true);assert.equal(before.redo,true);
      const baseline=await page.locator('.matrix-canvas-wrapper').boundingBox();
      await page.locator('.matrix-scroll').evaluate(async el=>{
        for(let i=0;i<12;i++){el.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,cancelable:true}));await new Promise(requestAnimationFrame);}
        el.scrollLeft=el.scrollWidth;el.scrollTop=el.scrollHeight;
      });
      const scrolled=await page.locator('.matrix-scroll').evaluate(el=>[el.scrollLeft,el.scrollTop]);assert.ok(scrolled[0]>0&&scrolled[1]>0,JSON.stringify(scrolled));
      await button('重置视图').click();
      await page.waitForFunction(()=>window.getComponentSetup().matrixZoom===1);
      assert.deepEqual(await page.locator('.matrix-scroll').evaluate(el=>[el.scrollLeft,el.scrollTop]),[0,0]);
      const restored=await page.locator('.matrix-canvas-wrapper').boundingBox();
      assert.ok(Math.abs(restored.width-baseline.width)<1&&Math.abs(restored.height-baseline.height)<1);
      assert.deepEqual(await snapshot(),before);
      await page.locator('.matrix-scroll').evaluate(el=>{el.dispatchEvent(new WheelEvent('wheel',{deltaY:-120,cancelable:true}));document.querySelector('button[aria-label="重置视图"]').click();});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.evaluate(()=>window.getComponentSetup().matrixZoom),1);assert.deepEqual(await snapshot(),before);
    }
    await page.evaluate(()=>{window.getComponentSetup().busyAction='save';});assert.equal(await button('重置视图').isDisabled(),true);
    await page.evaluate(()=>{window.getComponentSetup().busyAction='';});
    assert.equal(await page.evaluate(()=>window.fixture.calls),0);
    await page.screenshot({path:path.join(output,'RGB重置视图.png')});await page.setViewportSize({width:1366,height:900});await mount('SimpleGameEditorView');
  });
  await check('旧说明字段回显，关卡资源顺序、视频筛选、切页保留全局草稿并统一保存关卡',async()=>{
    assert.deepEqual(await page.locator('.editor-level-media-field > label').allTextContents(),['关卡背景音乐','玩法介绍','语音说明','游戏说明']);
    assert.equal(await page.locator('#level-gameplay-intro').locator('..').getAttribute('data-resource'),'legacy-level.mp4');
    assert.equal(await page.locator('#level-voice-description').locator('..').getAttribute('data-resource'),'legacy-voice.mp3');
    assert.equal(await page.locator('#level-game-description').inputValue(),'原关卡说明');
    await button('清除 玩法介绍').click();await button('选择 玩法介绍').click();await page.locator('.media-picker-dialog').waitFor();
    assert.deepEqual(await page.locator('.media-picker-row').getAttribute('data-path'),'intro.mp4');
    assert.equal(await page.locator('.media-picker-row').count(),1);
    await page.locator('.media-picker-row[data-path="intro.mp4"]').dblclick();
    await button('清除 语音说明').click();await button('选择 语音说明').click();await page.locator('.media-picker-row[data-path="voice.mp3"]').dblclick();
    await page.locator('#level-game-description').fill('未保存的关卡说明');
    assert.equal(await page.evaluate(()=>window.fixture.doc.levels[0].option.desc),'原关卡说明');
    await tab('global').click();
    const globalIntro=page.locator('.global-config-field').filter({has:page.locator('.global-config-label').filter({hasText:/^玩法介绍$/})});
    assert.equal(await globalIntro.locator('.media-resource').getAttribute('data-resource'),'legacy-global.mp4');
    await globalIntro.getByRole('button',{name:'清除 玩法介绍',exact:true}).click();await globalIntro.getByRole('button',{name:'选择 玩法介绍',exact:true}).click();await page.locator('.media-picker-row[data-path="intro.mp4"]').dblclick();
    await tab('levels').click();
    assert.equal(await page.evaluate(()=>window.fixture.doc.commonConfig.playIntroVideo),'legacy-global.mp4');
    await tab('global').click();await globalIntro.getByRole('button',{name:'清除 玩法介绍',exact:true}).click();await globalIntro.getByRole('button',{name:'选择 玩法介绍',exact:true}).click();await page.locator('.media-picker-row[data-path="intro.mp4"]').dblclick();
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.doc.commonConfig.playIntroVideo),'intro.mp4');
    assert.equal(await page.evaluate(()=>window.fixture.doc.levels[0].option.desc),'未保存的关卡说明');
    await tab('levels').click();
    assert.equal(await page.locator('#level-game-description').inputValue(),'未保存的关卡说明');
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    const saved=await page.evaluate(()=>window.fixture.doc.levels[0].option);
    assert.equal(saved.playIntroVideo,'intro.mp4');assert.equal(saved.voiceDesc,'voice.mp3');assert.equal(saved.desc,'未保存的关卡说明');
    await button('导出当前关卡').click();
    assert.deepEqual(await page.evaluate(()=>window.fixture.exportedLevel.option),saved);
    await page.locator('#level-game-description').fill('导入前临时文字');
    const levelCount=await page.evaluate(()=>window.getComponentSetup().document.levels.length);
    await button('导入关卡').click();
    assert.equal(await page.evaluate(()=>window.getComponentSetup().document.levels.length),levelCount+1);
    assert.equal(await page.locator('#level-game-description').inputValue(),'未保存的关卡说明');
    assert.equal(await page.locator('#level-gameplay-intro').locator('..').getAttribute('data-resource'),'intro.mp4');assert.equal(await page.locator('#level-voice-description').locator('..').getAttribute('data-resource'),'voice.mp3');
    await page.screenshot({path:path.join(output,'关卡说明与玩法介绍.png')});
  });
  await check('游戏级字段仅全局可编辑，统一保存并保留切页草稿',async()=>{
    assert.equal(await page.locator('.editor-left input[type=text]').count(),0);
    await page.evaluate(()=>window.getComponentSetup().activeFrame.matrix.push({id:'draft',x:0,y:0,color:0,points:[[0,0]]}));
    await tab('global').click();for(const [label,value] of [['名称','新名称'],['描述','新描述'],['备注','新备注'],['宽度','18'],['高度','40']])await field(label).fill(value);
    const typeInput=page.locator('.global-config-game-type');assert.equal(await typeInput.isDisabled(),true);
    assert.deepEqual(await typeInput.evaluate(node=>{const s=getComputedStyle(node);return [s.backgroundColor,s.color,s.cursor];}),['rgb(21, 26, 34)','rgb(139, 149, 165)','not-allowed']);
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    const doc=await page.evaluate(()=>window.fixture.doc);assert.equal(doc.name,'新名称');assert.equal(doc.description,'新描述');assert.equal(doc.remark,'新备注');assert.equal(doc.siteSizeWidth,18);assert.equal(doc.siteSizeHeight,40);assert.equal(doc.levels.at(-1).frameList[0].matrix.length,1);
    assert.equal(await page.evaluate(()=>window.getComponentSetup().activeFrame.matrix.length),1);
    await tab('global').click();await field('名称').fill('切页草稿');await tab('levels').click();assert.equal(await page.evaluate(()=>window.fixture.doc.name),'新名称');await tab('global').click();assert.equal(await field('名称').inputValue(),'切页草稿');await field('名称').fill('新名称');
  });
  await check('布线隐藏尺寸、无内部保存、统一保存失败保留草稿可重试',async()=>{
    await tab('wiring').click();await page.locator('.elc408-wiring-panel').waitFor();
    for(const label of ['画面宽度','画面高度'])assert.equal(await page.locator('.game-wiring-dialog').getByText(label,{exact:true}).count(),0);
    assert.equal(await page.locator('.game-wiring-dialog .elc408-wiring-controls fieldset').first().locator('input[type=number]').count(),1);
    assert.equal(await button('保存此游戏布线').count(),0);
    await page.locator('.elc408-wiring-panel').evaluate(node=>node.__vueParentComponent.setupState.document.lines=[[[0,0],[1,0]]]);
    await page.evaluate(()=>window.fixture.fail=true);await button('保存').click();await page.locator('.editor-save-dialog').getByText('模拟保存失败').waitFor();await close();assert.equal(await page.locator('.game-wiring-dialog').count(),1);
    await page.evaluate(()=>window.fixture.fail=false);await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    const doc=await page.evaluate(()=>window.fixture.doc);assert.equal(doc.wiringData.width,18);assert.equal(doc.wiringData.height,40);assert.equal(doc.levels.at(-1).frameList[0].matrix.length,1);
  });
  await check('多通道清空，统一保存后继续布线从P1开始',async()=>{
    await tab('wiring').click();
    const panel=page.locator('.elc408-wiring-panel');
    await panel.evaluate(node=>{
      const state=node.__vueParentComponent.setupState;
      state.document.maxPointsPerChannel=1;
      state.onAppendRectangle({startX:0,startY:1,endX:3,endY:1});
      state.onDeleteRectangle({startX:0,startY:0,endX:17,endY:39});
    });
    await button('保存').click();
    await page.waitForFunction(()=>window.fixture.doc.wiringData.lines.flat().length===0);
    assert.deepEqual(await panel.evaluate(node=>{
      const state=node.__vueParentComponent.setupState;
      state.onAppendPoint({x:3,y:2});
      return JSON.parse(JSON.stringify(state.document.lines));
    }),[[[3,2]]]);
  });
  await check('布线本地校验失败也弹窗，不发保存请求',async()=>{
    await tab('wiring').click();await page.locator('.elc408-wiring-panel').waitFor();const before=await page.evaluate(()=>window.fixture.calls);
    await page.locator('.elc408-wiring-panel').evaluate(node=>node.__vueParentComponent.setupState.document.lines=[[[0,0],[0,0]]]);
    await button('保存').click();await page.locator('.editor-save-dialog').getByText(/布线无效/).waitFor();assert.equal(await page.evaluate(()=>window.fixture.calls),before);await close();await page.locator('.elc408-wiring-panel').evaluate(node=>node.__vueParentComponent.setupState.document.lines=[[[0,0],[1,0]]]);await tab('levels').click();
  });
  await check('复制常见图标、复制全帧隐藏和关卡JSON入口归工具栏',async()=>{
    const copy=page.locator('.frame-icon-actions').getByRole('button',{name:'复制当前帧到后一帧',exact:true});assert.equal(await copy.locator('svg rect').count(),1);assert.equal((await copy.innerText()).trim(),'');
    assert.equal(await button('复制当前帧到所有帧').count(),0);
    for(const name of ['导出当前关卡','导入关卡']){assert.equal(await page.locator('.editor-toolbar').getByRole('button',{name,exact:true}).count(),1);assert.equal(await page.locator('.frame-icon-actions').getByRole('button',{name,exact:true}).count(),0);}
  });
  await check('颜色复制图标普通、悬停和禁用均对应绿蓝紫且无红色复制入口',async()=>{
    await page.evaluate(()=>{
      const editor=window.getComponentSetup();
      Object.assign(editor.document,{color0:'#00ff00',color1:'#4080ff',color2:'#ff4040',color3:'#ff00ff'});
      editor.activeFrame.matrix=[0,1,2,3].map(color=>({id:`color-${color}`,x:color,y:0,color,points:[[0,0]]}));
      editor.frames.push({repeatTimes:1,matrix:[]});
    });
    const expected=['rgb(0, 255, 0)','rgb(64, 128, 255)','rgb(255, 0, 255)'];
    const waitForColors=()=>page.waitForFunction(expected=>[...document.querySelectorAll('.color-copy-button svg rect:first-child')].every((node,index)=>getComputedStyle(node).fill===expected[index]),expected);
    await waitForColors();
    const controls=page.locator('.color-copy-button');
    assert.equal(await controls.count(),3);
    for(let index=0;index<expected.length;index++){
      const control=controls.nth(index),icon=control.locator('svg rect').first();
      assert.equal(await control.isEnabled(),true);
      assert.equal(await icon.evaluate(node=>getComputedStyle(node).fill),expected[index]);
      await control.hover();
      await waitForColors();
      assert.equal(await icon.evaluate(node=>getComputedStyle(node).fill),expected[index]);
      await page.mouse.move(0,0);
    }
    await page.locator('.editor-toolbar').screenshot({path:path.join(output,'颜色复制图标.png')});
    const resting=await controls.evaluateAll(nodes=>nodes.map(n=>{const s=getComputedStyle(n);return [s.color,s.backgroundColor,s.borderColor,s.opacity,s.boxShadow];}));
    await page.evaluate(()=>window.getComponentSetup().activeFrame.matrix=[]);
    await waitForColors();
    for(let index=0;index<expected.length;index++){
      const control=controls.nth(index);
      assert.equal(await control.isDisabled(),true);
      assert.equal(await control.locator('svg rect').first().evaluate(node=>getComputedStyle(node).fill),expected[index]);
      await page.waitForTimeout(250);
      const appearance=()=>control.evaluate(n=>{const s=getComputedStyle(n);return [s.color,s.backgroundColor,s.borderColor,s.opacity,s.boxShadow];});
      assert.deepEqual(await appearance(),resting[index]);
      await control.hover();await page.waitForTimeout(250);assert.deepEqual(await appearance(),resting[index]);
      assert.equal(await control.evaluate(n=>getComputedStyle(n).cursor),'not-allowed');await page.mouse.move(0,0);
    }
  });
  await check('全部帧号单行、进度条首尾及中间刻度对齐，点击拖动对应同一帧',async()=>{
    for(const [width,height] of [[1024,600],[1920,1080]]){
      for(const count of [1,2,10,100,200]){
      await page.evaluate(count=>{window.fixture.doc.levels[0].frameList=Array.from({length:count},()=>({repeatTimes:1,matrix:[]}));},count);
      await page.setViewportSize({width,height});await mount('SimpleGameEditorView');await page.waitForFunction(()=>window.getComponentSetup().editorFitReady);
      await assertHeadingIcons(4);
      const ticks=page.locator('.frame-tick');assert.equal(await ticks.count(),count);assert.equal((await ticks.last().innerText()).trim(),String(count));
      const metrics=await page.locator('.frame-tick-row').evaluate(row=>{
        const track=row.previousElementSibling.getBoundingClientRect();
        const shell=row.parentElement,bounds=shell.getBoundingClientRect();
        return{overflow:shell.scrollWidth>shell.clientWidth+1||shell.scrollHeight>shell.clientHeight+1,bounds:{x:bounds.x,right:bounds.right},track:{x:track.x,right:track.right,width:track.width},ticks:[...row.querySelectorAll('button')].map(node=>{
          const label=node.querySelector('.frame-tick-label').getBoundingClientRect(),dot=node.querySelector('.frame-tick-dot').getBoundingClientRect();
          return{x:label.x,y:label.y,right:label.right,tickX:dot.x+dot.width/2};
        })};
      });
      assert.equal(metrics.overflow,false,JSON.stringify({count,width,metrics}));
      for(let i=0;i<count;i++){
        const tick=metrics.ticks[i],expected=metrics.track.x+metrics.track.width*i/Math.max(1,count-1);
        assert.ok(Math.abs(tick.tickX-expected)<1,`帧${i+1}刻度偏离进度条: ${tick.tickX} != ${expected}`);
        assert.ok(Math.abs(tick.y-metrics.ticks[0].y)<1,'帧号不换行');
        assert.ok(tick.x>=metrics.bounds.x&&tick.right<=metrics.bounds.right,'首尾文字不裁切');
        if(i)assert.ok(metrics.ticks[i-1].right<=tick.x+0.5,JSON.stringify({message:'相邻帧号不重叠',count,width,index:i,previous:metrics.ticks[i-1],tick}));
      }
      for(const index of [...new Set([0,Math.floor(count/2),count-1])]){
        await ticks.nth(index).click();assert.equal(await page.evaluate(()=>window.getComponentSetup().activeFrameIndex),index);
        const style=await ticks.nth(index).evaluate(node=>{const s=getComputedStyle(node);return{shadow:s.boxShadow,background:s.backgroundColor,border:s.borderTopWidth,outline:s.outlineStyle};});
        assert.deepEqual(style,{shadow:'none',background:'rgba(0, 0, 0, 0)',border:'0px',outline:'none'},'选中或聚焦帧号不显示框');
        const marker=await page.locator('.frame-progress-marker').boundingBox();
        assert.ok(Math.abs(marker.x+marker.width/2-(metrics.track.x+metrics.track.width*index/Math.max(1,count-1)))<1,'选择帧与进度游标一致');
      }
      const track=await page.locator('.frame-progress-track').boundingBox();
      await page.mouse.move(track.x+0.1,track.y+track.height/2);await page.mouse.down();
      await page.mouse.move(track.x+track.width-0.1,track.y+track.height/2);await page.mouse.up();
      assert.equal(await page.evaluate(()=>window.getComponentSetup().activeFrameIndex),count-1);
      if(count>=100)await page.screenshot({path:path.join(output,`单行帧号-${count}-${width}.png`)});
      }
    }
  });
  await check('特效前后插入选项、旧合并配置迁移显示及自动预览无需重绘',async()=>{
    await page.evaluate(()=>window.mountComponent('GameEffectDialog',{effect:{mode:'merge',color:0,startX:1,startY:1,endX:2,endY:2,width:1,height:1,step:1},gridWidth:4,gridHeight:4,spirits:[]}));
    await assertConfigFonts(['.game-effect-form label','.game-effect-form input','.game-effect-form legend','.game-effect-form select','.game-effect-target','.game-effect-actions button'],['.game-effect-dialog h3'],['.game-effect-header h2']);
    await page.screenshot({path:path.join(output,'特效字号.png')});
    assert.equal(await page.locator('option[value=merge]').count(),0);assert.equal(await page.locator('select').first().inputValue(),'after');assert.equal(await button('重新绘制').count(),0);
    const before=await page.evaluate(()=>window.getComponentSetup().previewFrames.length);
    await page.locator('.game-effect-fields label').count();
    await page.evaluate(()=>window.getComponentSetup().draft.endX=3);await page.waitForFunction(before=>window.getComponentSetup().previewFrames.length!==before,before);
    await page.locator('.game-effect-actions .primary').click();assert.equal(await page.evaluate(()=>window.componentEvents.at(-1)[1].config.mode),'after');
  });
  await check('Rank布线页共用顶部保存成功/失败弹窗与重试',async()=>{
    await page.evaluate(()=>{window.fixture.doc.type='rank';window.fixture.doc.levels=[{type:1,durationSeconds:60,bounds:{minX:0,maxX:17,minY:0,maxY:39},targetsPerPlayerMin:3,targetsPerPlayerMax:4,bombMin:0,bombMax:1}];});await mount('RankGameEditorView');await button('地砖布线').click();
    assert.equal(await button('保存此游戏布线').count(),0);
    await page.evaluate(()=>window.fixture.fail=true);await button('保存').click();await page.locator('.editor-save-dialog').getByText('模拟保存失败').waitFor();await close();
    await page.evaluate(()=>window.fixture.fail=false);await button('保存').click();await page.locator('.editor-save-toast').waitFor();
  });
  await check('Rank全局配置复用、名称合并和统一保存三页草稿',async()=>{
    await page.evaluate(()=>{Object.assign(window.fixture.doc,{name:'internal',displayName:'展示名称',type:'rank',minPlayers:1,maxPlayers:2,palette:['#00D9FF','#FF3CAC']});window.fixture.doc.levels=[{label:'Type 1',type:1,rewardPoints:0,durationSeconds:60,bounds:{minX:0,minY:0,maxX:17,maxY:39},targetsPerPlayerMin:3,targetsPerPlayerMax:4,bombMin:0,bombMax:1,bombWarningDelaySeconds:3,bombWarningDurationSeconds:1,refreshSeconds:6,earlyRefresh:true,startGif:'old.gif',gameplayIntro:'old-voice.mp3',backgroundVoice:'old-bg.mp3'}];});
    await mount('RankGameEditorView');assert.equal(await page.locator('.sequence-pill.active').innerText(),'Ranking');
    await assertHeadingIcons(3);
    await assertConfigFonts(['.rank-config-editor label','.rank-config-editor input','.rank-config-editor select','.rank-config-editor textarea','.rank-media-control button','.rank-level-tab .sequence-pill']);
    assert.deepEqual((await page.locator('.rank-config-editor>label>span').allTextContents()).slice(0,10),['关卡名','玩法介绍','本关获胜积分','时间限制（秒）','游戏说明','语音说明','关卡背景音乐','X 范围','Y 范围','类型']);
    assert.equal(await page.locator('.rank-actions button').count(),3);for(const name of ['导入 JSON','导出 JSON','内部名称','显示名称'])assert.equal(await page.getByText(name,{exact:true}).count(),0);
    await page.locator('[data-rank-field="level.rewardPoints"]').fill('55');
    await button('全局配置').click();assert.equal(await field('名称').inputValue(),'展示名称');await field('名称').fill('统一名称');
    assert.equal(await page.locator('.rank-global-config-page').getByText('游戏模式',{exact:true}).count(),0);
    assert.equal(await page.locator('.global-config-actions').count(),0);
    assert.equal(await page.evaluate(()=>window.fixture.doc.levels[0].rewardPoints),0,'全局页编辑不提交关卡草稿');
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    const persisted=await page.evaluate(()=>window.fixture.doc);assert.equal(persisted.name,'统一名称');assert.equal(persisted.displayName,'统一名称');assert.equal(persisted.levels[0].rewardPoints,55);
    assert.equal(await page.locator('[data-rank-field="level.rewardPoints"]').inputValue(),'55');
  });
  await check('Rank新增类型必选、min,max校验、图片和音频独立绑定与多关卡保存回读',async()=>{
    await button('添加关卡').click();assert.equal(await page.evaluate(()=>window.getComponentSetup().type1Config.type),null);
    assert.equal(await page.getByText('每玩家目标',{exact:true}).count(),0);
    await button('保存').click();await page.locator('.editor-save-dialog').getByText(/请选择类型/).waitFor();await close();
    assert.deepEqual(await page.locator('[data-rank-field="level.type"] option').allTextContents(),['请选择类型','炸弹3x3','炸弹5x5','炸弹7x7']);
    await page.locator('[data-rank-field="level.type"]').selectOption('2');await page.locator('[data-rank-field="level.label"]').fill('第二关');
    await page.locator('[data-rank-field="level.targets"]').fill('4,2');await button('保存').click();await page.locator('.editor-save-dialog').getByText(/min,max/).waitFor();await close();
    await page.locator('[data-rank-field="level.targets"]').fill('2,4');await page.locator('[data-rank-field="level.bombs"]').fill('0,1');
    const media=page.locator('.rank-level-media');await media.nth(0).getByRole('button',{name:'选择',exact:true}).click();
    await page.locator('.media-picker-row[data-path="intro.gif"]').click();await page.locator('.media-picker-actions .primary').click();
    await media.nth(0).getByRole('button',{name:'选择',exact:true}).click();
    assert.equal(await page.locator('.media-picker-row[data-path="voice.mp3"]').count(),0);
    await page.locator('.media-picker-row[data-path="intro.mp4"]').dblclick();
    assert.equal(await media.nth(0).locator('video').getAttribute('src'),'led-media://preview/intro.mp4');
    await media.nth(1).getByRole('button',{name:'选择',exact:true}).click();await page.locator('.media-picker-row[data-path="voice.mp3"]').click();await page.locator('.media-picker-actions .primary').click();
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    const persisted=await page.evaluate(()=>window.fixture.doc);assert.equal(persisted.levels.length,2);assert.equal(persisted.levels[0].rewardPoints,55);assert.equal(persisted.levels[0].startGif,'old.gif');
    assert.equal(persisted.levels[1].playIntroVideo,'intro.mp4');
    assert.equal(persisted.levels[1].startGif,'intro.gif');assert.equal(persisted.levels[1].gameplayIntro,'voice.mp3');assert.equal(persisted.levels[1].targetsPerPlayerMax,4);assert.equal(persisted.levels[1].bounds.maxY,39);
    await mount('RankGameEditorView');assert.equal(await page.locator('.sequence-pill').count(),2);await page.locator('.sequence-pill').nth(1).click();assert.equal(await page.locator('[data-rank-field="level.label"]').inputValue(),'第二关');
    assert.equal(await page.locator('[data-rank-field="level.type"]').inputValue(),'2');
    assert.equal(await media.nth(0).locator('video').getAttribute('src'),'led-media://preview/intro.mp4');
    await media.nth(0).getByRole('button',{name:'清除',exact:true}).click();
    assert.equal(await media.nth(0).locator('input').inputValue(),'');
    assert.equal(await media.nth(0).locator('video, img').count(),0);
    assert.equal(await media.nth(0).getByRole('button',{name:'清除',exact:true}).isDisabled(),true);
    await button('保存').click();
    await page.waitForFunction(()=>window.fixture.doc.levels[1].playIntroVideo==='' && window.fixture.doc.levels[1].startGif==='');
    assert.equal(await page.evaluate(()=>window.fixture.doc.levels[1].gameplayIntro),'voice.mp3');
    await media.nth(0).getByRole('button',{name:'选择',exact:true}).click();
    await page.locator('.media-picker-row[data-path="intro.gif"]').dblclick();
    await page.locator('[data-rank-field="level.type"]').selectOption('3');await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.doc.levels[1].type),3);
    await page.screenshot({path:path.join(output,'Rank多关卡.png')});
  });
  await check('Rank拖动保留选中关卡和媒体，删除取消不修改、确认只删除目标关卡',async()=>{
    const pills=page.locator('.sequence-pill');await pills.nth(0).dragTo(pills.nth(1));
    assert.deepEqual(await pills.allTextContents(),['第二关','Ranking']);assert.equal(await page.locator('.sequence-pill.active').innerText(),'第二关');
    assert.equal(await page.locator('.rank-intro-preview').getAttribute('src'),'led-media://preview/intro.gif');
    await page.locator('.rank-level-delete').first().click();await page.locator('.application-confirm-dialog .soft-button').click();assert.equal(await pills.count(),2);
    await page.locator('.rank-level-delete').first().click();await page.locator('.application-confirm-dialog .action-button').click();assert.equal(await pills.count(),1);
    assert.equal(await pills.first().innerText(),'Ranking');assert.equal(await page.locator('.rank-level-delete').first().isDisabled(),true);
  });
  await check('Rank类型专属音效选择试听、取消与切关独立，全局草稿不提交且统一保存可回读',async()=>{
    await page.evaluate(()=>{
      const one=window.fixture.doc.levels[0];
      Object.assign(one,{label:'第一关',type:1,bombWarningAudio:'危险来袭.mp3',bombExplosionAudio:'Ranking/bomb.mp3'});
      window.fixture.doc.levels=[one,{...structuredClone(one),label:'第二关',bombWarningAudio:'second-warning.mp3',bombExplosionAudio:'second-bomb.mp3'}];
      Object.assign(window.fixture.doc.commonConfig,{rankBombWarningAudio:'obsolete-global.mp3',rankBombExplosionAudio:'obsolete-bomb.mp3'});
    });
    await mount('RankGameEditorView');
    const warning=page.locator('[data-rank-field="level.bombWarningAudio"]'),explosion=page.locator('[data-rank-field="level.bombExplosionAudio"]');
    assert.equal(await warning.locator('input').inputValue(),'危险来袭.mp3');assert.equal(await explosion.locator('audio').getAttribute('src'),'led-media://preview/Ranking/bomb.mp3');
    await warning.getByRole('button',{name:'选择',exact:true}).click();await page.locator('.media-picker-dialog').getByRole('button',{name:'取消',exact:true}).click();assert.equal(await warning.locator('input').inputValue(),'危险来袭.mp3');
    await warning.getByRole('button',{name:'选择',exact:true}).click();await page.locator('.media-picker-row[data-path="voice.mp3"]').click();await page.locator('.media-picker-actions .primary').click();
    assert.equal(await warning.locator('audio').getAttribute('src'),'led-media://preview/voice.mp3');
    await page.locator('.sequence-pill').nth(1).click();assert.equal(await warning.locator('input').inputValue(),'second-warning.mp3');
    await explosion.getByRole('button',{name:'清除',exact:true}).click();
    await button('全局配置').click();for(const name of ['炸弹预警音效','炸弹爆炸音效','double 音效'])assert.equal(await page.locator('.rank-global-config-page').getByText(name,{exact:true}).count(),0);
    const beforeName=await page.evaluate(()=>window.fixture.doc.name);
    await field('名称').fill('音效独立');await page.locator('.sequence-pill').nth(1).click();
    assert.equal(await page.evaluate(()=>window.fixture.doc.name),beforeName,'全局页面仅编辑草稿');
    assert.deepEqual(await page.evaluate(()=>window.fixture.doc.levels.map(level=>level.bombWarningAudio)),['危险来袭.mp3','second-warning.mp3'],'切页不提交音效草稿');
    assert.equal(await explosion.locator('input').inputValue(),'');
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.doc.name),'音效独立');
    await mount('RankGameEditorView');assert.equal(await warning.locator('input').inputValue(),'voice.mp3');assert.equal(await explosion.locator('input').inputValue(),'Ranking/bomb.mp3');
    await page.locator('.sequence-pill').nth(1).click();assert.equal(await warning.locator('input').inputValue(),'second-warning.mp3');assert.equal(await explosion.locator('input').inputValue(),'');
    await button('添加关卡').click();assert.equal(await warning.count(),0);assert.equal(await explosion.count(),0);
    await page.locator('[data-rank-field="level.type"]').selectOption('1');assert.equal(await warning.locator('input').inputValue(),'');assert.equal(await explosion.locator('input').inputValue(),'');
    await warning.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'Rank关卡炸弹音效.png')});
  });
  assert.deepEqual(errors,[]);
} catch(error){await page.screenshot({path:path.join(output,'失败.png')});throw error;}
finally{await writeFile(path.join(output,'验收结果.json'),JSON.stringify({passed,errors},null,2));await browser.close();await server.close();}
