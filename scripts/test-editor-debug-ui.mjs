import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'vite';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const {chromium}=createRequire(path.join(root,'../ledGame-platform/package.json'))('playwright');
const cache=path.join(process.env.LOCALAPPDATA,'ms-playwright');
const chrome=(await readdir(cache)).filter(n=>/^chromium-\d+$/.test(n)).sort().at(-1);
const output=path.join(root,'.build/editor-debug-ui');await mkdir(output,{recursive:true});
const server=await createServer({
  root,cacheDir:path.join(output,'vite-cache'),
  optimizeDeps:{entries:['tests/ui/catalog-library-harness.html']},
  server:{host:'127.0.0.1',port:20000+Math.floor(Math.random()*30000),hmr:false,watch:null},
});await server.listen();
const browser=await chromium.launch({executablePath:path.join(cache,chrome,'chrome-win64/chrome.exe')});
const context=await browser.newContext({viewport:{width:1366,height:768}});
await context.addInitScript(()=>{
  const simple={id:1,name:'Simple测试',displayName:'Simple测试',type:'default',mode:'[1]',siteSizeWidth:16,siteSizeHeight:36,participants:3,
    cover:'cover.png',firstCatalog:'1',audio:{scoreSound:'score.mp3',injurySound:'injury.mp3',purpleSound:'purple.mp3'},gif:{standby:'idle.gif',gameFailure:'fail.gif',gameOver:'over.gif'},commonConfig:{gameStartAudio:'start.mp3',gameEndSuccessAudio:'success.mp3',gameEndFailAudio:'fail.mp3',levelPassAudio:'pass.mp3',levelRestartAudio:'restart.mp3'},
    levels:[{label:'第一关',frameList:[{repeatTimes:1,matrix:[]}]}]};
  const rank={id:4,name:'Rank测试',displayName:'Rank测试',type:'rank',siteSizeWidth:8,siteSizeHeight:8,minPlayers:1,maxPlayers:3,
    palette:['#ff0000','#00ff00','#0000ff'],levels:[{type:1,bounds:{minX:0,minY:0,maxX:7,maxY:7}}]};
  let state={engineState:'IDLE',queueSummary:{waiting:[]}},stateListeners=[],frameListeners=[],sequence=0,lastFrame=null;
  const clone=structuredClone,ret=()=>({data:clone(state)});
  window.fixture={simple,rank,requests:[],hardwareError:'',failStop:false,failSave:false,update(stateValue){state=clone(stateValue);stateListeners.forEach(f=>f(clone(state)));},
    frame(frame){lastFrame=frame;frameListeners.forEach(f=>f(frame));},listeners(){return [stateListeners.length,frameListeners.length];}};
  window.appLanguage={get:async()=>'zh-CN',set:async v=>v,onChanged:()=>()=>{}};
  window.ledGame={
    activationStatus: async () => ({ data: { activated: true, machineCode: 'UI-FIXTURE' } }),
    importFrameJson: async payload => { window.fixture.fileRequests.push(['import',payload]);return structuredClone(window.fixture.wiringImport); },
    exportFrameJson: async payload => { window.fixture.fileRequests.push(['export',payload]);return {canceled:false,filePath:'isolated/wiring.json'}; },
    prepareEditorDebugHardware:async gameId=>{window.fixture.requests.push(['hardware',gameId]);if(window.fixture.deferHardware)await new Promise(resolve=>window.fixture.resolveHardware=resolve);if(state.engineState==='STOPPED'){state={engineState:'IDLE',queueSummary:{waiting:[]}};stateListeners.forEach(f=>f(clone(state)));}if(window.fixture.hardwareError)throw Error(window.fixture.hardwareError);return {data:{controllerCount:1}};},
    latestFrame:async()=>clone(lastFrame),
    gameState:async()=>ret(),onEngineState:f=>{stateListeners.push(f);return()=>{stateListeners=stateListeners.filter(x=>x!==f);};},
    state:async()=>ret(),customTitleBarEnabled:true,
    listManageableGames:async()=>({data:[simple,rank].map(game=>({...clone(game),gameId:game.id}))}),
    readHelpDocument:async()=> '测试帮助内容',
    onLedFrame:f=>{frameListeners.push(f);return()=>{frameListeners=frameListeners.filter(x=>x!==f);};},
    getGameEditor:async()=>({data:clone(simple)}),getRankGameEditor:async()=>({data:clone(rank)}),listGameCategories:async()=>({data:[]}),
    saveGameEditor:async(id,value)=>{if(window.fixture.failSave)throw Error('保存失败');Object.assign(simple,clone(value));return {data:{saved:true,gameId:id}};},
    saveRankGameEditor:async(id,value)=>{if(window.fixture.failSave)throw Error('保存失败');Object.assign(rank,clone(value));return {data:{saved:true,gameId:id}};},
    validateRankGameEditor:async()=>({data:{valid:true}}),
    createEditorPreparation:async request=>{window.fixture.requests.push(['prepare',clone(request)]);state={engineState:'PREPARING',sessionId:'session-'+(++sequence),preparation:{sessionId:'session-'+sequence,options:clone(request),participants:[]},queueSummary:{waiting:[]}};return ret();},
    updatePreparation:async(id,patch)=>{window.fixture.requests.push(['update',id,patch]);state.playerAccesses=patch.tokenList.map(uid=>({member:{id:Number(uid),phone:'13800000000',name:'测试会员'},access:{uid,bindingId:1,status:'READY',durationMinutes:60,remainingSeconds:3600}}));return ret();},
    confirmPreparation:async id=>{
      window.fixture.requests.push(['confirm',id]);
      if(window.fixture.deferConfirm)await new Promise(resolve=>window.fixture.resolveConfirm=resolve);
      if(window.fixture.failConfirm)throw Error('启动失败');
      state={...state,engineState:window.fixture.confirmStarting?'STARTING':'RUNNING',preparation:null,
        gameTime:{mode:'LIMITED',remainingMillis:60000},gameplay:{score:2,life:3,memberPoints:10}};
      return ret();
    },
    cancelPreparation:async id=>{window.fixture.requests.push(['cancel',id]);state={engineState:'IDLE',queueSummary:{waiting:[]}};return ret();},
    sendDebugCommand:async request=>{window.fixture.requests.push(['command',clone(request)]);
      if(request.command==='tileinput' && window.fixture.deferTileInput){
        const response=ret();
        await new Promise(resolve=>window.fixture.resolveTileInput=resolve);
        return response;
      }
      if(request.command==='endgame'){if(window.fixture.failStop)throw Error('停止失败');state={engineState:'STOPPED',sessionId:state.sessionId,terminationReason:'MANUAL_STOP',queueSummary:{waiting:[]}};}
      else if(request.command==='endgameandidle' && request.sessionId===state.sessionId){
        if(window.fixture.failStop)throw Error('停止失败');
        window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}});
      }else if(request.command==='idleaftercompletion' && request.sessionId===state.sessionId && state.engineState==='STOPPED'){
        window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}});
      }else if(request.command==='switchlevel'){
        state={...state,engineState:'STARTING',currentStageIndex:request.levelIndex,debugSwitchCountdownComplete:false};
      }else if(request.command==='pause')state.engineState='PAUSED';else if(request.command==='resume')state.engineState='RUNNING';return ret();},
    enterGameFlow:async()=>{window.fixture.requests.push(['game-flow']);return ret();},
  };
  window.mediaLibrary={list:async()=>({items:[]}),getPreviewUrl:async()=>({url:''})};
  window.spiritLibrary={list:async()=>({data:[]})};
  window.elc408Tools={readWiring:async()=>({width:16,height:36,mode:'TURN_BACK_ROW_PRIORITY',maxPointsPerChannel:64,lines:[[[0,0],[1,0]],[]]})};
});
const page=await context.newPage(),errors=[],passed=[];page.on('pageerror',e=>errors.push(e.message));
const mount=async(name,props)=>page.evaluate(([name,props])=>window.mountComponent(name,props),[name,props]);
const button=(name)=>page.getByRole('button',{name,exact:true});
async function check(name,fn){await fn();passed.push(name);console.log('通过：'+name);}
try{
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/ui/catalog-library-harness.html`,{timeout:120000});await page.waitForFunction(()=>window.mountComponent);
  await check('复用布线组件：四种模式、移除手动通道按钮、保存隔离、取消、场地尺寸锁定',async()=>{
    await mount('GameWiringDialog',{width:16,height:36});await button('保存此游戏布线').waitFor();
    assert.equal(await page.locator('.elc408-wiring-controls fieldset').first().locator('input[type=number]').count(),1);
    for(const label of ['单行','单列','折返行','折返列'])await page.getByText(label,{exact:true}).click();
    assert.equal(await button('增加通道').count(),0);assert.equal(await button('删除末尾空通道').count(),0);await button('保存此游戏布线').click();
    const events=await page.evaluate(()=>window.componentEvents);assert.equal(events[0][0],'save');assert.equal(events[0][1].runtimeEnabled,true);assert.deepEqual(events[0][1].lines,[[[0,0],[1,0]],[]]);
    await button('取消').click();assert.equal((await page.evaluate(()=>window.componentEvents)).at(-1)[0],'cancel');
    await mount('GameWiringDialog',{width:8,height:8});await button('保存此游戏布线').waitFor();await button('保存此游戏布线').click();assert.deepEqual((await page.evaluate(()=>window.componentEvents))[0][1].lines,[[]]);
  });
  await check('布线JSON导入导出保留点位和空通道，导入仅改草稿，取消及非法文件不破坏原布线',async()=>{
    const wiring={width:3,height:2,mode:'TURN_BACK_COL_PRIORITY',maxPointsPerChannel:2,lines:[[[2,1],[0,0]],[],[[1,0]]]};
    await page.evaluate(wiring=>{window.fixture.fileRequests=[];window.fixture.wiringImport={content:JSON.stringify(wiring)};},wiring);
    await mount('GameWiringDialog',{width:3,height:2});await button('导入布线').waitFor();
    await button('导入布线').click();
    assert.equal((await page.evaluate(()=>window.componentEvents)).length,0);
    assert.equal(await page.getByText('全局布线与场地尺寸不匹配，已创建空白草稿。',{exact:true}).count(),0);
    assert.equal(await page.locator('.elc408-channel-list li').count(),3);
    await button('导出布线').click();
    const exported=JSON.parse((await page.evaluate(()=>window.fixture.fileRequests)).at(-1)[1].content);
    for(const key of ['width','height','mode','maxPointsPerChannel','lines'])assert.deepEqual(exported[key],wiring[key]);
    assert.equal((await page.evaluate(()=>window.componentEvents)).length,0);
    const draft=()=>page.locator('.elc408-wiring-panel').evaluate(node=>JSON.parse(JSON.stringify(node.__vueParentComponent.setupState.document)));
    const before=await draft();
    await page.evaluate(()=>window.fixture.wiringImport={canceled:true});await button('导入布线').click();assert.deepEqual(await draft(),before);
    for(const content of ['bad',JSON.stringify({...wiring,lines:{length:1}}),JSON.stringify({...wiring,width:4})]){
      await page.evaluate(content=>window.fixture.wiringImport={content},content);await button('导入布线').click();
      assert.match(await page.locator('.elc408-error').innerText(),/布线无效|尺寸与当前游戏不匹配/);assert.deepEqual(await draft(),before);
    }
    await button('取消').click();assert.deepEqual((await page.evaluate(()=>window.componentEvents)).map(x=>x[0]),['cancel']);
    await mount('GameWiringDialog',{width:3,height:2});await button('导入布线').waitFor();
    await page.evaluate(wiring=>window.fixture.wiringImport={content:JSON.stringify(wiring)},wiring);
    await button('导入布线').click();await button('保存此游戏布线').click();
    const saved=(await page.evaluate(()=>window.componentEvents))[0];assert.equal(saved[0],'save');assert.deepEqual(saved[1],exported);
    await page.screenshot({path:path.join(output,'布线导入导出.png')});
  });
  await check('人数下拉：普通游戏旧participants=1仍可2/6人启动，Rank使用配置范围',async()=>{
    await page.evaluate(()=>{window.displayOpens=0;window.secondaryDisplay={open:async()=>{if(++window.displayOpens===1)throw Error('SECONDARY_DISPLAY_UNAVAILABLE');}};});
    const base=await page.evaluate(()=>window.fixture.simple);
    for(const count of [2,6]){
      await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
      await mount('EditorDebugWorkspace',{game:{...base,participants:1}});
      await page.getByText('娱乐模式',{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>window.displayOpens),count===2?1:2);
      const select=page.getByTestId('debug-player-count');
      assert.deepEqual(await select.locator('option').allTextContents(),['1','2','3','4','5','6']);
      assert.equal(await page.locator('.debug-workspace-controls input[type=number]').count(),0);
      await select.selectOption(String(count));await button('开始游戏').click();
      assert.equal((await page.evaluate(()=>window.fixture.requests.filter(r=>r[0]==='prepare').at(-1)))[1].userCount,count);
      assert.equal(await select.isDisabled(),true);
      assert.equal(await page.locator('.debug-workspace-controls .error-line').count(),0);
      await button('退出调试，返回编辑').click();
    }
    await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
    const rank=await page.evaluate(()=>window.fixture.rank);
    for(const [minPlayers,maxPlayers,expected] of [[1,4,'2'],[1,1,'1'],[3,5,'3']]){
      await mount('EditorDebugWorkspace',{game:{...rank,minPlayers,maxPlayers}});
      assert.equal(await page.getByTestId('debug-player-count').inputValue(),expected);
    }
    await mount('EditorDebugWorkspace',{game:{...rank,minPlayers:2,maxPlayers:3}});
    assert.equal(await page.getByText('游戏模式',{exact:true}).count(),0);
    assert.deepEqual(await page.getByTestId('debug-player-count').locator('option').allTextContents(),['2','3']);
    assert.equal(await page.getByTestId('debug-player-count').inputValue(),'2');
    await button('开始游戏').click();await button('退出调试，返回编辑').click();
  });
  await check('开始和结束按钮分别显示并互斥，手动结束可重试、恢复待机动画并再次启动',async()=>{
    await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
    const game=await page.evaluate(()=>window.fixture.simple);await mount('EditorDebugWorkspace',{game});
    assert.equal(await page.getByText('启动方式',{exact:true}).count(),0);
    assert.equal(await page.locator('.debug-workspace-controls select').count(),2);
    assert.equal(await page.locator('.debug-workspace-controls select').last().inputValue(),'RETRY');
    assert.equal(await button('结束游戏').isDisabled(),true);
    await button('开始游戏').click();
    assert.equal((await page.evaluate(()=>window.fixture.requests)).filter(r=>r[0]==='prepare').at(-1)[1].launchMethod,'debug');
    assert.equal((await page.evaluate(()=>window.fixture.requests)).filter(r=>r[0]==='prepare').at(-1)[1].stageFailurePolicy,'RETRY');
    assert.equal(await button('开始游戏').isDisabled(),true);
    assert.equal(await button('结束游戏').isEnabled(),true);
    const running=await page.evaluate(async()=>(await window.ledGame.gameState()).data);
    for(const engineState of ['STARTING','SETTLING','PAUSED']){
      await page.evaluate(s=>window.fixture.update(s),{...running,engineState});
      assert.equal(await button('开始游戏').isDisabled(),true);
      assert.equal(await button('结束游戏').isEnabled(),true);
    }
    await page.evaluate(()=>window.fixture.failStop=true);
    await button('结束游戏').click();
    await page.getByRole('alert').filter({hasText:'停止失败'}).waitFor();
    await page.evaluate(()=>window.fixture.failStop=false);
    await button('结束游戏').click();
    assert.equal((await page.evaluate(()=>window.fixture.requests.filter(r=>r[0]==='command').at(-1)))[1].sessionId,running.sessionId);
    assert.equal(await button('开始游戏').isEnabled(),true);
    assert.equal(await button('结束游戏').isDisabled(),true);
    assert.equal((await page.evaluate(async()=>(await window.ledGame.gameState()).data)).engineState,'IDLE');
    await page.evaluate(()=>window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(38)}));
    await page.waitForFunction(()=>window.getComponentSetup().pixels[0][0].r===38);
    await button('开始游戏').click();
    for(const terminationReason of ['MANUAL_STOP','NATURAL_SUCCESS']){
      await page.evaluate(async reason=>window.fixture.update({...((await window.ledGame.gameState()).data),engineState:'STOPPED',terminationReason:reason}),terminationReason);
      await page.getByText('本局已结束',{exact:true}).waitFor();
      assert.equal(await page.getByText(terminationReason,{exact:false}).count(),0);
    }
    await page.screenshot({path:path.join(output,'调试结束提示.png')});
    await button('退出调试，返回编辑').click();
  });
  await check('等待开局时四个按钮显示旋转齿轮，运行、取消或失败后清理',async()=>{
    await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
    const game=await page.evaluate(()=>window.fixture.simple);
    await mount('EditorDebugWorkspace',{game});
    await page.waitForFunction(()=>!window.getComponentSetup().busy);
    const gear=page.locator('.debug-startup-gear');
    const assertGears=async()=>{
      await gear.first().waitFor();
      assert.equal(await gear.count(),4);
      assert.equal(await gear.first().evaluate(node=>getComputedStyle(node).animationIterationCount),'infinite');
      for(const label of ['开始游戏','结束游戏','暂停','重新开始']){
        assert.equal(await button(label).locator(':scope > .debug-startup-gear:first-child').count(),1);
      }
    };

    await page.evaluate(()=>Object.assign(window.fixture,{deferConfirm:true,confirmStarting:true}));
    await button('开始游戏').click();
    await assertGears();
    await page.waitForFunction(()=>typeof window.fixture.resolveConfirm==='function');
    await page.evaluate(()=>{window.fixture.deferConfirm=false;window.fixture.resolveConfirm();});
    await button('结束游戏').waitFor();
    await page.waitForFunction(()=>window.getComponentSetup().state.engineState==='STARTING');
    await assertGears();
    await page.evaluate(async()=>window.fixture.update({...((await window.ledGame.gameState()).data),engineState:'RUNNING'}));
    await gear.first().waitFor({state:'detached'});
    await button('结束游戏').click();

    await button('开始游戏').click();
    await assertGears();
    await button('结束游戏').click();
    await gear.first().waitFor({state:'detached'});

    await page.evaluate(()=>Object.assign(window.fixture,{confirmStarting:false,failConfirm:true}));
    await button('开始游戏').click();
    await page.getByRole('alert').filter({hasText:'启动失败'}).waitFor();
    assert.equal(await gear.count(),0);
    await page.evaluate(()=>window.fixture.failConfirm=false);
    await button('退出调试，返回编辑').click();
  });

  await check('调试时间限制随关卡更新，Rank 颜色后显示玩家编号并可连续跳关',async()=>{
    await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
    const game=await page.evaluate(()=>window.fixture.rank);
    const baseLevel=game.levels[0];
    await mount('EditorDebugWorkspace',{game:{...game,globalTimeLimit:true,globalTimeLimitValue:120,
      levels:[{...baseLevel,durationSeconds:25},{...baseLevel,durationSeconds:35},{...baseLevel,durationSeconds:45}]}});
    const time=label=>page.getByText(label+':',{exact:true}).locator('xpath=following-sibling::dd[1]');
    assert.match(await time('总时间限制(秒)').innerText(),/^120$/);
    assert.match(await time('时间限制(秒)').innerText(),/^25$/);
    await button('开始游戏').click();
    await page.evaluate(async()=>window.fixture.update({...((await window.ledGame.gameState()).data),
      currentStageIndex:0,gameplay:{players:[
        {playerNumber:1,color:'#f00',score:0},{playerNumber:2,color:'#0f0',score:0},
      ]}}));
    assert.equal(await page.locator('.debug-player i + span').count(),2);
    assert.match(await page.locator('.debug-player i + span').first().innerText(),/^玩家1/);
    assert.match(await page.locator('.debug-player i + span').last().innerText(),/^玩家2/);
    await page.locator('[data-debug-level="1"]').click();
    assert.match(await time('时间限制(秒)').innerText(),/^35$/);
    await page.locator('[data-debug-level="2"]').click();
    assert.match(await time('时间限制(秒)').innerText(),/^45$/);
    const highlighted=()=>page.locator('.debug-level-list button.selected[aria-pressed="true"]').evaluateAll(xs=>xs.map(x=>x.dataset.debugLevel));
    assert.deepEqual(await highlighted(),['0']);
    for(const [engineState,debugSwitchCountdownComplete,expected] of [
      ['PAUSED',false,'0'],['STARTING',false,'0'],['STARTING',true,'2'],['RUNNING',false,'2'],
    ]){
      await page.evaluate(async patch=>window.fixture.update({...(await window.ledGame.gameState()).data,...patch}),
        {engineState,debugSwitchCountdownComplete});
      assert.deepEqual(await highlighted(),[expected]);
    }
    assert.deepEqual((await page.evaluate(()=>window.fixture.requests))
      .filter(([kind,request])=>kind==='command' && request.command==='switchlevel')
      .slice(-2).map(([,request])=>request.levelIndex),[1,2]);
    await button('结束游戏').click();
    await button('退出调试，返回编辑').click();
  });

  await check('Level 1 切到 Level 2，321 结束后开场动画期间立即切换高亮',async()=>{
    await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
    const game=await page.evaluate(()=>window.fixture.simple);
    game.levels=[{label:'Level 1'},{label:'Level 2'}];
    await mount('EditorDebugWorkspace',{game});
    const update=patch=>page.evaluate(async patch=>window.fixture.update({...(await window.ledGame.gameState()).data,...patch}),patch);
    const selected=()=>page.locator('.debug-level-list .selected[aria-pressed="true"]').allTextContents();
    await button('开始游戏').click();
    await update({engineState:'RUNNING',currentStageIndex:0});
    assert.deepEqual(await selected(),['Level 1']);
    await button('Level 2').click();
    assert.deepEqual(await selected(),['Level 1']);
    await update({engineState:'STARTING',debugSwitchCountdownComplete:true});
    assert.deepEqual(await selected(),['Level 2']);
    await update({engineState:'RUNNING',debugSwitchCountdownComplete:false});
    assert.deepEqual(await selected(),['Level 2']);
    await button('结束游戏').click();
    await button('退出调试，返回编辑').click();
  });

  await check('自动高亮下一关、显示本关剩余生命和零值、末关失败后恢复16×36待机动画',async()=>{
    await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
    const game=await page.evaluate(()=>window.fixture.simple);
    game.siteSizeWidth=8;game.siteSizeHeight=8;
    game.levels=[{label:'第一关',option:{lifeLimit:true,lifeLimitValue:3}},
      {label:'第二关',option:{lifeLimitMode:'LIMITED',lifeLimitValue:5}}];
    game.globalLifeLimit=true;
    await mount('EditorDebugWorkspace',{game});
    const life=page.getByText('剩余生命值:',{exact:true}).locator('xpath=following-sibling::dd[1]');
    assert.equal(await life.innerText(),'3');
    await page.getByText('闯关模式',{exact:true}).waitFor();
    await page.locator('[data-debug-level="1"]').click();
    assert.equal(await life.innerText(),'5');
    await button('开始游戏').click();
    await page.evaluate(async()=>window.fixture.update({...(await window.ledGame.gameState()).data,
      engineState:'STARTING',currentStageIndex:1,gameplay:{levelIndex:0,stageLife:0}}));
    assert.equal(await life.innerText(),'5');
    await page.evaluate(async()=>window.fixture.update({...(await window.ledGame.gameState()).data,
      engineState:'PAUSED',startingStandby:true,gameplay:{levelIndex:1,stageLife:0}}));
    assert.equal(await life.innerText(),'5');
    for(const [levelIndex,stageLife] of [[0,2],[1,5],[1,0]]){
      await page.evaluate(async({levelIndex,stageLife})=>{
        window.fixture.update({...(await window.ledGame.gameState()).data,engineState:'RUNNING',startingStandby:false,currentStageIndex:levelIndex,
          gameplay:{levelIndex,stageLife,globalLife:18,life:18,score:12,stageScore:4,targetCount:10,completedTargetCount:3}});
      },{levelIndex,stageLife});
      assert.equal(await page.locator('[data-debug-level="'+levelIndex+'"]').getAttribute('aria-pressed'),'true');
      assert.equal(await life.innerText(),String(stageLife));
      const value=label=>page.getByText(label+':',{exact:true}).locator('xpath=following-sibling::dd[1]').innerText();
      assert.equal(await value('生命值'),levelIndex===0?'3':'5');
      assert.equal(await value('总得分'),'12');
      assert.equal(await value('剩余分数'),'7');
      assert.equal(await value('关卡得分'),'4 / 10');
    }
    await page.locator('.debug-game-information').screenshot({path:path.join(output,'simple-information.png')});
    const countdownStyle=await page.locator('.debug-countdown').evaluate(node=>{
      const stage=node.previousElementSibling;
      const spacing=node.getBoundingClientRect().top-stage.getBoundingClientRect().bottom;
      return {spacing,sameFont:getComputedStyle(node).fontSize===getComputedStyle(stage.querySelector('dt')).fontSize};
    });
    assert.ok(countdownStyle.spacing>=0 && countdownStyle.spacing<=24);
    assert.equal(countdownStyle.sameFont,true);
    await page.evaluate(async()=>window.fixture.update({...(await window.ledGame.gameState()).data,
      engineState:'STOPPED',terminationReason:'NATURAL_FAILURE'}));
    await page.waitForFunction(async()=>(await window.ledGame.gameState()).data.engineState==='IDLE');
    await page.evaluate(()=>window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(77)}));
    await page.waitForFunction(()=>window.getComponentSetup().pixels.length===36 && window.getComponentSetup().pixels[0][0].r===77);
    await button('退出调试，返回编辑').click();
  });
  await check('待机/准备/开始说明显示16x36动画，交接后恢复游戏尺寸且拒绝迟到待机帧',async()=>{
    await page.evaluate(()=>{window.fixture.update({engineState:'STOPPED',queueSummary:{waiting:[]}});window.fixture.hardwareError='ELC408_RUNTIME_DISABLED';window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(40)});});
    const game=await page.evaluate(()=>window.fixture.rank);await mount('EditorDebugWorkspace',{game});
    await page.waitForFunction(()=>window.getComponentSetup().pixels.length===36&&window.getComponentSetup().pixels[0][0].r===40);
    await page.evaluate(()=>window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(80)}));
    assert.equal(await page.evaluate(()=>window.getComponentSetup().pixels[0][0].r),80);
    await page.locator('.editor-debug-workspace').evaluate(node=>{
      const { options } = node.__vueParentComponent.setupState;
      options.userCount = 1;
      options.launchMethod = 'wristband';
    });await button('开始游戏').click();
    await page.evaluate(()=>window.fixture.frame({width:24,height:24,rgb:Array(16*36*3).fill(100)}));
    assert.equal(await page.evaluate(()=>window.getComponentSetup().pixels[0][0].r),100);
    await page.keyboard.type('12345');await page.keyboard.press('Enter');await page.locator('.debug-scan-backdrop').waitFor({state:'hidden'});await button('开始游戏').click();
    await page.evaluate(()=>window.fixture.frame({width:8,height:8,rgb:Array(8*8*3).fill(120)}));
    assert.deepEqual(await page.evaluate(()=>[window.getComponentSetup().pixels[0].length,window.getComponentSetup().pixels.length,window.getComponentSetup().pixels[0][0].r]),[8,8,120]);
    await page.evaluate(()=>window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(200)}));
    assert.equal(await page.evaluate(()=>window.getComponentSetup().pixels[0][0].r),120);
    await page.evaluate(async()=>{
      const current=(await window.ledGame.gameState()).data;
      window.fixture.update({...current,engineState:'STARTING',startingStandby:true});
      window.fixture.frame({width:24,height:24,rgb:Array(16*36*3).fill(144)});
      window.fixture.update({...current,engineState:'STARTING',startingStandby:true});
    });
    assert.deepEqual(await page.evaluate(()=>[window.getComponentSetup().pixels[0].length,window.getComponentSetup().pixels.length,window.getComponentSetup().pixels[0][0].r]),[16,36,144]);
    await page.evaluate(async()=>{
      const current=(await window.ledGame.gameState()).data;
      window.fixture.update({...current,engineState:'STARTING',startingStandby:false});
      window.fixture.frame({width:8,height:8,rgb:Array(8*8*3).fill(160)});
      window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(200)});
    });
    assert.deepEqual(await page.evaluate(()=>[window.getComponentSetup().pixels[0].length,window.getComponentSetup().pixels.length,window.getComponentSetup().pixels[0][0].r]),[8,8,160]);
    await button('退出调试，返回编辑').click();
    await page.evaluate(()=>{window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}});window.fixture.hardwareError='';window.fixture.requests=[];});
    await mount('GameListView');assert.deepEqual(await page.evaluate(()=>window.fixture.listeners()),[0,0]);
  });
  await check('单页启动、方形 RGB、暂停恢复、重启、退出失败可重试、监听释放',async()=>{
    const game=await page.evaluate(()=>window.fixture.simple);await mount('EditorDebugWorkspace',{game});await button('开始游戏').click();
    await button('暂停').click();assert.equal(await button('继续').count(),1);await button('继续').click();
    await page.evaluate(()=>window.fixture.frame({width:16,height:36,rgb:Array(16*36*3).fill(120)}));
    for(const [width,height] of [[1366,768],[1920,1080],[2560,1440]]){
      await page.setViewportSize({width,height});await page.waitForTimeout(100);
      const canvas=await page.locator('canvas').boundingBox();assert.ok(canvas.y+canvas.height<=height,JSON.stringify(canvas));
      const originalHeight=await page.evaluate(async()=>{
        const {buildPixelLightPreview}=await import('/src/lib/pixelLightLayout.js');
        const {floor,canvasWidth,canvasHeight}=buildPixelLightPreview({},16,36);
        const host=document.querySelector('.debug-light-board').getBoundingClientRect();
        return floor.height*Math.min((host.width-12)/canvasWidth,(host.height-12)/canvasHeight);
      });
      assert.ok(canvas.height>originalHeight && canvas.height<=originalHeight*1.5+1,JSON.stringify({canvas,originalHeight}));
      assert.ok(Math.abs(canvas.width/16-canvas.height/36)<0.1,JSON.stringify(canvas));
      const controls=await page.locator('.debug-workspace-controls').boundingBox();
      assert.ok(controls.width>=420,JSON.stringify({width,controls}));
      for(const input of await page.locator('.debug-workspace-controls label input, .debug-workspace-controls label select').all()){
        const bounds=await input.boundingBox();
        assert.ok(bounds.width>=180 && bounds.x>=controls.x && bounds.x+bounds.width<=controls.x+controls.width,JSON.stringify(bounds));
      }
      await page.screenshot({path:path.join(output,`debug-${width}.png`)});
    }
    for(const width of [960,720]){
      await page.setViewportSize({width,height:768});await page.waitForTimeout(100);
      const controls=await page.locator('.debug-workspace-controls').boundingBox();
      assert.ok(controls.width>=240 && controls.width<width/2);
      assert.equal(await page.locator('.debug-workspace-controls').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
      const canvas=await page.locator('canvas').boundingBox();
      assert.ok(canvas.x+canvas.width<=width && canvas.y+canvas.height<=768);
    }
    await page.setViewportSize({width:1366,height:768});await page.waitForTimeout(100);
    await page.evaluate(()=>{
      window.fixture.deferTileInput=true;
      window.fixture.buttonChanges=[];
      window.fixture.buttonObserver=new MutationObserver(records=>window.fixture.buttonChanges.push(...records.map(record=>record.target.textContent)));
      window.fixture.buttonObserver.observe(document.querySelector('.debug-workspace-controls'),{subtree:true,attributes:true,attributeFilter:['disabled']});
    });
    await page.locator('canvas').click({position:{x:20,y:20}});
    await page.waitForFunction(()=>typeof window.fixture.resolveTileInput==='function');
    assert.equal(await button('暂停').isEnabled(),true);
    assert.equal(await button('结束游戏').isEnabled(),true);
    assert.equal(await button('重新开始').isEnabled(),true);
    assert.deepEqual(await page.evaluate(()=>window.fixture.buttonChanges),[]);
    await button('暂停').click();
    await page.evaluate(()=>{
      window.fixture.buttonObserver.disconnect();
      window.fixture.deferTileInput=false;
      window.fixture.resolveTileInput();
    });
    await button('继续').waitFor();
    await button('重新开始').click();await page.evaluate(()=>window.fixture.failStop=true);await button('退出调试，返回编辑').click();assert.equal(await page.locator('[role=alert]').innerText(),'停止失败');
    await page.evaluate(()=>window.fixture.failStop=false);await button('退出调试，返回编辑').click();assert.equal((await page.evaluate(()=>window.componentEvents)).at(-1)[0],'exit');
    assert.notEqual(await page.getByTestId('debug-countdown').innerText(),'无限');
    await mount('GameWiringDialog',{width:8,height:8});assert.deepEqual(await page.evaluate(()=>window.fixture.listeners()),[0,0]);
  });
  await check('真实 UID 加回车，多人刷卡数量、重复卡、取消不算成功、普通输入不被扫描捕获',async()=>{
    const game=await page.evaluate(()=>window.fixture.simple);await mount('EditorDebugWorkspace',{game});await page.locator('.editor-debug-workspace').evaluate(node=>{node.__vueParentComponent.setupState.options.launchMethod='wristband';});await page.getByTestId('debug-player-count').selectOption('2');
    await button('请刷手环').click();await page.keyboard.type('2283055618');await page.keyboard.press('Enter');await page.locator('[role=dialog]').waitFor({state:'hidden'});
    await button('请刷手环').click();await page.keyboard.type('2283055618');await page.keyboard.press('Enter');assert.equal(await page.locator('[role=dialog]').count(),1);await button('取消').click();
    await button('请刷手环').click();await page.keyboard.type('2283055619');await page.keyboard.press('Enter');await page.locator('[role=dialog]').waitFor({state:'hidden'});await button('开始游戏').click();await button('退出调试，返回编辑').click();
    await mount('EditorDebugWorkspace',{game});await page.getByTestId('debug-player-count').selectOption('3');assert.equal(await page.getByTestId('debug-player-count').inputValue(),'3');await button('退出调试，返回编辑').click();
  });
  await check('外围灯按保存布局显示黑灯、运行冻结多墙序号、点击不串地砖、暂停禁用及三种尺寸',async()=>{
    const game=await page.evaluate(()=>structuredClone(window.fixture.simple));
    game.commonConfig={pixelLightWiring:{selectedRow:'2|0',form:{open:1,order:0,topWallPixelLightNum:1,rightWallPixelLightNum:1,bottomWallPixelLightNum:1,leftWallPixelLightNum:1}}};
    await mount('EditorDebugWorkspace',{game});
    assert.equal(await page.locator('.debug-circle-light').count(),4);
    assert.equal(await page.locator('.debug-circle-light[data-phase=OFF]').count(),4);
    await button('开始游戏').click();
    await page.evaluate(async()=>window.fixture.update({...(await window.ledGame.gameState()).data,peripheralLights:{enabled:true,order:0,selectedRow:'2|0',lights:[
      {wall:0,index:0,sequenceIndex:2,phase:'BLUE',remaining:5},
      {wall:1,index:0,sequenceIndex:1,phase:'GREEN',remaining:6},
      {wall:2,index:0,sequenceIndex:0,phase:'YELLOW',remaining:0},
      {wall:3,index:0,sequenceIndex:3,phase:'BLUE',remaining:4},
    ]}}));
    assert.equal(await page.locator('.debug-symbol-light').first().innerText(),'5');
    const before=await page.evaluate(()=>window.fixture.requests.length);
    await page.locator('.debug-circle-light[data-wall="0"]').click();
    const request=(await page.evaluate(()=>window.fixture.requests)).at(-1);
    assert.equal(request[1].command,'circleinput');assert.equal(request[1].circleIndex,2);
    assert.equal((await page.evaluate(()=>window.fixture.requests)).length,before+1);
    for(const [width,height] of [[1366,768],[1920,1080],[2560,1440]]){
      await page.setViewportSize({width,height});await page.waitForTimeout(100);
      const bounds=await page.locator('.debug-light-scene').boundingBox();
      assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=width&&bounds.y+bounds.height<=height);
      assert.equal(await page.locator('.debug-light-board').evaluate(el=>el.scrollHeight<=el.clientHeight&&el.scrollWidth<=el.clientWidth),true);
      const square=await page.locator('.debug-circle-light').first().boundingBox();assert.ok(Math.abs(square.width-square.height)<0.1);
      const canvas=await page.locator('canvas').boundingBox();const floor=await page.locator('.debug-light-floor').boundingBox();
      assert.ok(canvas.x+canvas.width<=floor.x+floor.width+1&&canvas.y+canvas.height<=floor.y+floor.height+1);
      await page.screenshot({path:path.join(output,`circle-${width}.png`)});
    }
    await page.setViewportSize({width:1366,height:768});await page.waitForTimeout(100);
    await page.locator('canvas').click({position:{x:20,y:20}});
    assert.equal((await page.evaluate(()=>window.fixture.requests)).at(-1)[1].command,'tileinput');
    await button('暂停').click();assert.equal(await page.locator('.debug-circle-light').first().isDisabled(),true);
    await button('继续').click();await button('退出调试，返回编辑').click();
    assert.equal(await page.locator('.debug-circle-light[data-phase=OFF]').count(),4);
  });
  await check('密集外围灯：横向16/纵向36及64灯、缩放无重叠，圆灯仍可正确点击',async()=>{
    for(const [columns,rows,countX,countY] of [[16,36,16,36],[8,8,64,64]]){
      await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
      const game=await page.evaluate(()=>structuredClone(window.fixture.simple));
      game.siteSizeWidth=columns;game.siteSizeHeight=rows;
      game.commonConfig={pixelLightWiring:{form:{open:1,order:1,topWallPixelLightNum:countX,bottomWallPixelLightNum:countX,rightWallPixelLightNum:countY,leftWallPixelLightNum:countY}}};
      await page.evaluate(game=>window.mountComponent('EditorDebugWorkspace',{game},{applicationShell:true}),game);
      await button('开始游戏').click();
      await page.evaluate(async({countX,countY})=>window.fixture.update({...(await window.ledGame.gameState()).data,peripheralLights:{enabled:true,order:1,selectedRow:'0|0',lights:[countX,countY,countX,countY].flatMap((count,wall)=>Array.from({length:count},(_,index)=>({wall,index,sequenceIndex:[0,countX,countX+countY,2*countX+countY][wall]+index,phase:'BLUE',remaining:99})))}}),{countX,countY});
      for(const [width,height] of [[1366,768],[1920,1080],[1280,600]]){
        await page.setViewportSize({width,height});await page.waitForTimeout(100);
        const floor=await page.locator('.debug-light-floor').boundingBox();
        const pitch=floor.width/columns;
        const target=(pitch-Math.min(1,pitch/4))*.8;
        for(const kind of ['symbol','circle'])for(const wall of [0,1,2,3]){
          const boxes=await page.locator(`.debug-${kind}-light[data-wall="${wall}"]`).evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));
          assert.equal(boxes.length,wall%2===0?countX:countY);
          for(let i=0;i<boxes.length;i++){
            const a=boxes[i];
            const spacing=pitch*((wall%2?rows:columns)+1)/(boxes.length+1);
            assert.ok(Math.abs(a.width-Math.min(target,spacing*.96))<.1 && a.width>0 && Math.abs(a.width-a.height)<.1,JSON.stringify({a,target,spacing}));
            assert.ok(a.x>=0 && a.y>=0 && a.x+a.width<=width && a.y+a.height<=height);
            if(i){const b=boxes[i-1];assert.ok(wall%2===0?Math.abs(a.x-b.x)>(a.width+b.width)/2:Math.abs(a.y-b.y)>(a.height+b.height)/2,JSON.stringify({columns,rows,countX,countY,width,height,kind,wall,i,a,b}));}
          }
        }
        await page.screenshot({path:path.join(output,`dense-lights-${columns}x${rows}-${width}.png`)});
      }
      await page.locator('.debug-circle-light[data-wall="0"][data-index="1"]').click();
      assert.equal((await page.evaluate(()=>window.fixture.requests)).at(-1)[1].circleIndex,1);
      await button('退出调试，返回编辑').click();
    }
    await page.setViewportSize({width:1366,height:768});
  });
  for(const [name,id] of [['SimpleGameEditorView',1],['RankGameEditorView',4]])await check(name+' 编辑器无启动入口，仍可配置布线',async()=>{
    await mount(name,{gameId:id});await button('地砖布线').waitFor();
    assert.equal(await button('开始游戏').count(),0);
  });
  await check('8×8 Rank：玩家颜色与得分、无生命值、三种视口完整显示',async()=>{
    const game=await page.evaluate(()=>window.fixture.rank);await mount('EditorDebugWorkspace',{game});await button('开始游戏').click();
    await page.evaluate(()=>window.fixture.update({engineState:'RUNNING',sessionId:window.fixture.requests.filter(r=>r[0]==='confirm').at(-1)[1],
      gameTime:{mode:'UNLIMITED'},gameplay:{remainingMillis:12500,players:[{playerNumber:1,color:'#ff0000',totalScore:6,stageScore:3,memberPoints:4},{playerNumber:2,color:'#00ff00',totalScore:2,stageScore:1,memberPoints:0}]}}));
    assert.equal(await page.locator('.debug-player').count(),2);assert.equal(await page.locator('.debug-player strong').first().innerText(),'3');
    assert.equal(await page.getByText('总得分:',{exact:true}).locator('xpath=following-sibling::dd[1]').innerText(),'8');
    assert.equal(await page.getByText('生命值:',{exact:true}).count(),0);
    assert.equal(await page.getByTestId('debug-countdown').innerText(),'00:13');
    await page.evaluate(async()=>window.fixture.update({...(await window.ledGame.gameState()).data,gameTime:{mode:'LIMITED',remainingMillis:6000}}));
    assert.equal(await page.getByTestId('debug-countdown').innerText(),'00:06');
    for(const [width,height] of [[1366,768],[1920,1080],[2560,1440]]){await page.setViewportSize({width,height});await page.waitForTimeout(100);
      const canvas=await page.locator('canvas').boundingBox();assert.ok(canvas.y+canvas.height<=height);assert.equal(canvas.width,canvas.height);
      const container=await page.locator('.debug-workspace-rgb').boundingBox();
      assert.ok(Math.abs(canvas.height-container.height)<1);
      await page.screenshot({path:path.join(output,`rank-${width}.png`)});}
    await button('退出调试，返回编辑').click();await page.setViewportSize({width:1366,height:768});
  });
  await check('同场地Simple矩阵有无符号灯的视觉尺寸一致',async()=>{
    const simple=await page.evaluate(()=>window.fixture.simple);
    const layout={form:{open:1,topWallPixelLightNum:1,rightWallPixelLightNum:1,bottomWallPixelLightNum:1,leftWallPixelLightNum:1}};
    const denseLayout={form:{open:1,topWallPixelLightNum:16,rightWallPixelLightNum:36,bottomWallPixelLightNum:16,leftWallPixelLightNum:36}};
    const fixtures=[
      ['simple-no-lights',simple,undefined,0],
      ['simple-lights',simple,layout,4],
      ['simple-dense-lights',simple,denseLayout,104],
    ];
    for(const [width,height] of [[1366,768],[1920,1080],[1280,600]]){
      await page.setViewportSize({width,height});const boxes=[];
      for(const [name,game,pixelLightWiring,lightCount] of fixtures){
        await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));
        await mount('EditorDebugWorkspace',{game:{...game,commonConfig:{pixelLightWiring},siteSizeWidth:16,siteSizeHeight:36}});await page.waitForTimeout(150);
        const box=await page.locator('.debug-workspace-rgb canvas').boundingBox();boxes.push(box);
        const host=await page.locator('.debug-light-board').boundingBox();
        const priorHeight=await page.locator('.debug-light-board').evaluate(el=>{
          const board=el.__vueParentComponent.setupState;
          return Math.min(board.baseScale,board.fitScale(board.originalMargin))*board.geometry.floor.height;
        });
        assert.ok(Math.abs(box.height-Math.min(priorHeight*1.3,host.height-12-2*28*1.2,(host.height-12)*36/(36+2*1.8*1.2)))<2,JSON.stringify({box,host,priorHeight}));
        assert.equal(await page.locator('.debug-symbol-light').count(),lightCount);
        if(width===1366)await page.screenshot({path:path.join(output,`统一矩阵-${name}.png`)});
      }
      for(const box of boxes.slice(1))for(const key of ['width','height','x','y'])assert.ok(Math.abs(box[key]-boxes[0][key])<1,JSON.stringify({width,height,boxes}));
    }
    await page.setViewportSize({width:1366,height:768});
  });
  await check('编辑草稿尺寸和布线校验保留，启动入口已移到卡片',async()=>{
    await mount('SimpleGameEditorView',{gameId:1});
    await page.evaluate(()=>window.getComponentSetup().document.siteSizeWidth=7);
    assert.equal(await button('开始游戏').count(),0);
    await button('地砖布线').click();await page.locator('.elc408-wiring-panel').waitFor();
    await page.locator('.elc408-wiring-panel').evaluate(node=>node.__vueParentComponent.setupState.document.lines=[[[15,0]]]);
    await button('保存').click();await page.locator('.editor-save-dialog').waitFor();
    assert.match(await page.locator('.editor-save-dialog').innerText(),/布线无效|场地范围/);
    assert.equal(await page.evaluate(()=>window.fixture.simple.siteSizeWidth),16);
    await page.locator('.editor-save-dialog button').click();
    await page.evaluate(()=>window.getComponentSetup().document.siteSizeWidth=16);
    await button('保存').click();await page.locator('.editor-save-toast').waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.simple.wiringData.runtimeEnabled),true);
    await mount('RankGameEditorView',{gameId:4});await button('地砖布线').click();await page.locator('.elc408-wiring-panel').waitFor();await page.locator('.rank-level-tab .sequence-pill').first().click();
    assert.equal(await page.evaluate(()=>window.fixture.rank.wiringData),undefined);
  });
  await check('实际应用外壳中的 Rank：16×36/8×8、窗口缩放、完整末行及末行点击',async()=>{
    for(const [columns,rows] of [[16,36],[8,8]]){
      const game=await page.evaluate(([columns,rows])=>({...window.fixture.rank,siteSizeWidth:columns,siteSizeHeight:rows}),[columns,rows]);
      await page.evaluate(game=>window.mountComponent('EditorDebugWorkspace',{game},{applicationShell:true}),game);
      await button('开始游戏').click();
      await page.evaluate(([width,height])=>window.fixture.frame({width,height,rgb:Array(width*height*3).fill(120)}),[columns,rows]);
      for(const [width,height] of [[1366,768],[1920,1080],[2560,1440],[3072,1688],[1280,600],[960,640],[720,950]]){
        await page.setViewportSize({width,height});await page.waitForTimeout(150);
        const canvas=await page.locator('canvas').boundingBox();
        const board=await page.locator('.debug-light-board').boundingBox();
        const header=await page.locator('.editor-debug-workspace header').boundingBox();
        const controls=await page.locator('.debug-workspace-controls').boundingBox();
        assert.ok(board.y<=header.y && header.y-board.y<=8);
        assert.ok(board.y+board.height>controls.y+controls.height);
        const expectedHeight=Math.min(board.height,board.width*rows/columns);
        assert.ok(Math.abs(canvas.height-expectedHeight)<1,JSON.stringify({canvas,board,expectedHeight}));
        assert.ok(canvas.y+canvas.height<=height && canvas.y+canvas.height<=board.y+board.height+1,JSON.stringify({width,height,canvas,board}));
        assert.equal(await page.locator('.editor-debug-workspace').evaluate(el=>el.scrollHeight<=el.clientHeight),true);
        assert.equal(await page.locator('.app-shell').evaluate(el=>el.scrollHeight<=el.clientHeight),true);
        const cellX=canvas.width/columns;
        const cellY=canvas.height/rows;
        assert.ok(Math.abs(cellX-cellY)<0.1,JSON.stringify({cellX,cellY}));
        await page.locator('canvas').click({position:{x:cellX/2,y:(rows-.5)*cellY}});
        const request=(await page.evaluate(()=>window.fixture.requests)).at(-1);
        assert.equal(request[1].command,'tileinput');assert.equal(request[1].x,0);assert.equal(request[1].y,rows-1);
        await page.screenshot({path:path.join(output,`rank-shell-${columns}x${rows}-${width}x${height}.png`)});
      }
      await button('退出调试，返回编辑').click();
    }
  });
  await check('Simple/Rank 调试页导航：语言不中断，运行/暂停切换清理，失败保留与重试，准备取消',async()=>{
    await page.setViewportSize({width:1366,height:768});
    const nav=name=>page.locator('.nav-tab').filter({hasText:new RegExp(`^${name}$`)});
    async function enter(id){
      await page.getByTestId('game-menu-button').click();await page.getByRole('menuitem',{name:'游戏列表',exact:true}).click();
      const card=page.locator(`.game-card[data-id="${id}"]`);await card.hover();await card.getByRole('button',{name:'调试游戏',exact:true}).click();
      await page.locator('.editor-debug-workspace').waitFor();
    }
    for(const id of [1,4]){
      await page.evaluate(()=>window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}}));await mount('App');
      await enter(id);await button('开始游戏').click();
      assert.equal(await page.locator('.app-nav').evaluate(el=>el.inert),false);
      await page.getByTestId('language-menu-button').click();await page.locator('.language-dialog').waitFor();await button('取消').click();
      await page.locator('.nav-help-button').filter({hasText:/^帮助/}).click();await page.getByRole('menuitem',{name:'版本变更记录',exact:true}).click();
      await page.locator('.help-document-dialog').waitFor();await page.locator('.help-document-dialog header button').click();
      await page.locator('.nav-help-button').filter({hasText:/^副屏/}).click();await page.getByRole('menuitem',{name:'副屏列表',exact:true}).click();
      await page.locator('.display-picker').waitFor();await page.locator('.display-picker header button').click();
      assert.equal((await page.evaluate(()=>window.ledGame.gameState())).data.engineState,'RUNNING');
      await nav('媒体库').click();await page.locator('.editor-debug-workspace').waitFor({state:'hidden'});
      assert.equal((await page.evaluate(()=>window.ledGame.gameState())).data.engineState,'STOPPED');
      assert.deepEqual(await page.evaluate(()=>window.fixture.listeners()),[1,0]);
      await enter(id);await button('开始游戏').click();await button('暂停').click();
      await page.evaluate(()=>window.fixture.failStop=true);await nav('精灵库').click();
      await page.locator('.editor-debug-workspace [role=alert]').waitFor();
      assert.equal(await page.locator('.editor-debug-workspace [role=alert]').innerText(),'停止失败');
      assert.equal((await page.evaluate(()=>window.ledGame.gameState())).data.engineState,'PAUSED');
      assert.equal(await page.locator('.app-nav').evaluate(el=>el.inert),false);
      await page.evaluate(()=>window.fixture.failStop=false);await nav('配置').click();await page.locator('.application-settings-panel').waitFor();
      assert.equal((await page.evaluate(()=>window.ledGame.gameState())).data.engineState,'STOPPED');
      await enter(id);await page.locator('.editor-debug-workspace').evaluate(node=>{node.__vueParentComponent.setupState.options.launchMethod='wristband';});await button('请刷手环').click();await button('取消').click();
      await page.getByTestId('game-menu-button').click();await page.getByRole('menuitem',{name:'首页',exact:true}).click();await page.locator('.game-category-heading').waitFor();
      assert.equal((await page.evaluate(()=>window.ledGame.gameState())).data.engineState,'IDLE');
      await enter(id);await button('开始游戏').click();await page.getByTestId('game-enter-flow').click();
      assert.equal((await page.evaluate(()=>window.ledGame.gameState())).data.engineState,'STOPPED');
      assert.equal((await page.evaluate(()=>window.fixture.requests)).at(-1)[0],'game-flow');
      await enter(id);
      await page.locator('.nav-help-button').filter({hasText:/^帮助/}).click();await page.getByRole('menuitem',{name:'调试助手',exact:true}).click();
      await page.locator('.elc408-assistant').waitFor();assert.equal(await page.locator('.editor-debug-workspace').count(),0);
    }
  });
  await check('调试进入立即检查硬件；无设备提示2秒关闭/手动关闭；配置错误不误报、无设备可模拟',async()=>{
    const game=await page.evaluate(()=>window.fixture.simple);
    await page.evaluate(()=>{window.fixture.update({engineState:'IDLE',queueSummary:{waiting:[]}});window.fixture.hardwareError='ELC408_NO_CONTROLLERS: SEARCH_NO_CONTROLLERS';});
    const before=await page.evaluate(()=>window.fixture.requests.length);
    await mount('EditorDebugWorkspace',{game});await page.locator('.debug-hardware-dialog').waitFor();
    assert.equal(await page.locator('.debug-hardware-dialog p').innerText(),'未连接设备');
    assert.deepEqual(await page.evaluate(()=>window.fixture.requests.at(-1)),['hardware',game.id]);
    assert.equal(await page.evaluate(()=>window.fixture.requests.length),before+1);
    await page.waitForTimeout(850);assert.equal(await page.locator('.debug-hardware-dialog').count(),1);
    await page.locator('.debug-hardware-dialog').waitFor({state:'hidden',timeout:1800});
    await page.getByTestId('debug-player-count').selectOption('2');await button('开始游戏').click();await button('退出调试，返回编辑').click();
    await mount('EditorDebugWorkspace',{game});await page.locator('.debug-hardware-dialog').waitFor();
    await page.locator('.debug-hardware-dialog button').click();assert.equal(await page.locator('.debug-hardware-dialog').count(),0);
    await page.getByTestId('debug-player-count').selectOption('2');
    await mount('GameWiringDialog',{width:8,height:8});await page.waitForTimeout(2100);assert.equal(await page.locator('.debug-hardware-dialog').count(),0);
    await page.evaluate(()=>window.fixture.deferHardware=true);await mount('EditorDebugWorkspace',{game});
    await page.waitForFunction(()=>typeof window.fixture.resolveHardware==='function');
    await mount('GameWiringDialog',{width:8,height:8});await page.evaluate(()=>{window.fixture.deferHardware=false;window.fixture.resolveHardware();});
    await page.waitForTimeout(100);assert.equal(await page.locator('.debug-hardware-dialog').count(),0);
    for(const code of ['ELC408_RUNTIME_DISABLED','ELC408_RUNTIME_FILES_UNAVAILABLE','ELC408_NETWORK_INTERFACE_UNAVAILABLE','ELC408_UDP_BIND_FAILED']){
      await page.evaluate(code=>window.fixture.hardwareError=code,code);await mount('EditorDebugWorkspace',{game});
      await page.locator('.debug-workspace-controls .error-line').waitFor();assert.equal(await page.locator('.debug-hardware-dialog').count(),0);
      assert.match(await page.locator('.debug-workspace-controls .error-line').innerText(),/SDK 未启用|硬件配置错误|无法找到可用的控制器通信网卡|无法打开控制器通信端口/);
    }
    await page.evaluate(()=>window.fixture.hardwareError='ELC408_FRAME_SIZE_MISMATCH game frame 16x32 does not match wiring 16x36');
    await mount('EditorDebugWorkspace',{game});
    await page.locator('.debug-workspace-controls .error-line').waitFor();
    assert.equal(await page.locator('.debug-workspace-controls .error-line').innerText(),'游戏 RGB 尺寸为 16×32，当前布线尺寸为 16×36，两者不一致，请检查游戏场地和布线配置。');
    await page.evaluate(()=>window.fixture.hardwareError='');
    await mount('EditorDebugWorkspace',{game});await button('开始游戏').click();await button('退出调试，返回编辑').click();
  });
  assert.deepEqual(errors,[]);
}finally{await writeFile(path.join(output,'验证记录.json'),JSON.stringify({passed,errors},null,2));await browser.close();await server.close();}
