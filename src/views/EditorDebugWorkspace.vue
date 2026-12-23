<script setup>
import {computed,ref,reactive,watch,onMounted,onBeforeUnmount,nextTick} from 'vue';
import {useI18n} from 'vue-i18n';
import {normalizeLevelOption} from '../lib/simpleLevelOptions.js';
import DebugLightBoard from '../components/DebugLightBoard.vue';
import {isDebugRuntimeAvailable,debugPlayerCounts,debugLaunchPayload,appendDebugWristband,pixelsFromDebugFrame} from '../lib/editorDebugSession.js';
import {wristbandErrorMessageKey,playerAccessRemainingSeconds} from '../lib/playerAccess.js';
const props=defineProps({game:{type:Object,required:true},startLevelIndex:{type:Number,default:0},exitLabel:{type:String,default:''}});
const emit=defineEmits(['exit']);
const {t}=useI18n({useScope:'global'}), api=window.ledGame;
const state=ref({}),sessionId=ref(null),busy=ref(false),error=ref(''),scanOpen=ref(false),scanPrompt=ref(null),hover=ref(null);
const hardwareNotice=ref(false),hardwareDialog=ref(null),entryHardwareWarning=ref('');
let hardwareNoticeTimer,hardwareReturnFocus;
function hardwareMessage(value){
  const message=String(value?.message || value || '');
  const sizeMismatch=/ELC408_FRAME_SIZE_MISMATCH\b[\s\S]*?game frame (\d+)x(\d+) does not match wiring (\d+)x(\d+)/.exec(message);
  if(sizeMismatch)return t('editorDebug.frameSizeMismatch',{rgb:`${sizeMismatch[1]}×${sizeMismatch[2]}`,wiring:`${sizeMismatch[3]}×${sizeMismatch[4]}`});
  if(/ELC408_NO_CONTROLLERS|SEARCH_NO_CONTROLLERS/.test(message))return t('editorDebug.deviceNotConnected');
  if(/ELC408_RUNTIME_DISABLED|SDK_NOT_ENABLED/.test(message))return t('editorDebug.sdkDisabled');
  if(/ELC408_NETWORK_INTERFACE_UNAVAILABLE/.test(message))return t('editorDebug.networkUnavailable');
  if(/ELC408_UDP_BIND_FAILED/.test(message))return t('editorDebug.networkBindFailed');
  if(/ELC408_RUNTIME_FILES_UNAVAILABLE|ELC408_RUNTIME_LOAD_FAILED|ELC408_GAME_WIRING_LOAD_FAILED|ELC408_FRAME_SIZE_MISMATCH|ELC408_OUTPUT_PORT_MISMATCH/.test(message))return `${t('editorDebug.hardwareConfigError')} ${message}`;
  return message;
}
function closeHardwareNotice(){
  clearTimeout(hardwareNoticeTimer);hardwareNotice.value=false;
  if(hardwareReturnFocus?.isConnected)hardwareReturnFocus.focus({preventScroll:true});
}
async function showHardwareNotice(){
  clearTimeout(hardwareNoticeTimer);hardwareReturnFocus=document.activeElement;
  hardwareNotice.value=true;await nextTick();
  if(!alive)return;
  hardwareDialog.value?.querySelector('button')?.focus();
  hardwareNoticeTimer=setTimeout(closeHardwareNotice,2000);
}
const hardwareWarning=computed(()=>sessionId.value && state.value.sessionId===sessionId.value
  ? hardwareMessage(state.value.hardwareWarning || '') : entryHardwareWarning.value);
const playerCounts=computed(()=>debugPlayerCounts(props.game));
const options=reactive({userCount:props.game.type==='rank' && playerCounts.value.includes(2) ? 2 : playerCounts.value[0] || 1,startLevel:Math.min(props.startLevelIndex+1,props.game.levels?.length || 1),launchMethod:'debug',stageFailurePolicy:'RETRY'});
const launchPayload=()=>debugLaunchPayload(props.game,options);
const blank=()=>Array.from({length:props.game.siteSizeHeight},()=>Array.from({length:props.game.siteSizeWidth},()=>({r:0,g:0,b:0})));
const pixels=ref(blank());
const active=computed(()=>sessionId.value && state.value.sessionId===sessionId.value && ['STARTING','RUNNING','SETTLING','PAUSED'].includes(state.value.engineState));
const launchRequestPending=ref(false);
const startupInProgress=ref(false);
const levelOpening=ref(false);
const showStartupGear=computed(()=>startupInProgress.value || (launchRequestPending.value && !active.value));
const startingStandby=computed(()=>active.value && state.value.startingStandby===true);
const canSwitchLevel=computed(()=>active.value && (state.value.engineState==='RUNNING'
  || (state.value.engineState==='PAUSED' && !startupInProgress.value)
  || (levelOpening.value && startupInProgress.value)));
const levelList=computed(()=>props.game.levels || []);
const levelChoiceDisabled=computed(()=>busy.value || !!preparation.value || (active.value && !canSwitchLevel.value));
const preparation=computed(()=>state.value.preparation?.sessionId===sessionId.value?state.value.preparation:null);
const participants=computed(()=>state.value.playerAccesses || []);
const balanceNow=ref(Date.now());
const enough=computed(()=>options.launchMethod!=='wristband' || participants.value.length===Number(options.userCount));
const completedSession=ref(null);
const gameplay=computed(()=>state.value.gameplay || (state.value.engineState==='IDLE' && completedSession.value?.gameplay) || {});
const selectedLevelIndex=computed(()=>active.value && Number.isInteger(state.value.currentStageIndex)
  ? state.value.currentStageIndex : options.startLevel-1);
// STARTING covers both the countdown and the level's opening GIF.
// The button changes between them, while gameplay still waits for the GIF.
const confirmedLevelIndex=ref(null);
const highlightedLevelIndex=computed(()=>active.value && confirmedLevelIndex.value!==null
  ? confirmedLevelIndex.value : selectedLevelIndex.value);
const levelButtons=ref(null);
watch(highlightedLevelIndex,index=>{
  const list=levelButtons.value, button=list?.children[index];
  if(!button)return;
  const bounds=list.getBoundingClientRect(),target=button.getBoundingClientRect();
  if(target.top<bounds.top)list.scrollTop+=target.top-bounds.top;
  else if(target.bottom>bounds.bottom)list.scrollTop+=target.bottom-bounds.bottom;
},{flush:'post'});
const stageOption=computed(()=>normalizeLevelOption(levelList.value[selectedLevelIndex.value]?.option));
const isRank=computed(()=>props.game.type==='rank');
const rankPlayers=computed(()=>{
  if(!isRank.value)return [];
  const live=gameplay.value.players;
  const players=live?.length ? [...live].sort((a,b)=>a.playerNumber-b.playerNumber)
    : Array.from({length:options.userCount},(_,index)=>({playerNumber:index+1}));
  return players.map(player=>({playerNumber:player.playerNumber,
    color:player.color ?? props.game.palette?.[player.playerNumber-1] ?? '#888',
    stageScore:player.stageScore ?? player.score ?? 0,totalScore:player.totalScore ?? player.score ?? 0}));
});
const totalScore=computed(()=>gameplay.value.score ?? rankPlayers.value.reduce((sum,player)=>sum+player.totalScore,0));
const currentStageGameplay=computed(()=>gameplay.value.levelIndex===selectedLevelIndex.value
  && !startingStandby.value && state.value.engineState!=='STARTING' ? gameplay.value : {});
const remainingTargets=computed(()=>currentStageGameplay.value.targetCount == null ? '—'
  : Math.max(0,currentStageGameplay.value.targetCount-(currentStageGameplay.value.completedTargetCount ?? 0)));
const stageGoal=computed(()=>stageOption.value.passLevelScore > 0 ? stageOption.value.passLevelScore
  : currentStageGameplay.value.targetCount);
const globalTimeLimit=computed(()=>props.game.globalTimeLimit
  ? props.game.globalTimeLimitValue : t('editorDebug.unlimited'));
const stageTimeLimit=computed(()=>{
  const level=levelList.value[selectedLevelIndex.value];
  if(!level)return '—';
  if(props.game.type==='rank')return level.durationSeconds>0
    ? level.durationSeconds : t('editorDebug.unlimited');
  const {timeLimitMode,timeLimitValue}=stageOption.value;
  if(timeLimitMode==='CYCLE_COUNT')return t('touch.cycleCount',{value:timeLimitValue});
  if(timeLimitMode==='CYCLE_SECONDS')return timeLimitValue;
  return t('editorDebug.unlimited');
});
const stageLifeLimit=computed(()=>!levelList.value[selectedLevelIndex.value] ? '—'
  : stageOption.value.lifeLimitMode==='UNLIMITED' ? t('editorDebug.unlimited') : stageOption.value.lifeLimitValue);
const stageLife=computed(()=>{
  if(stageOption.value.lifeLimitMode==='UNLIMITED')return stageLifeLimit.value;
  return currentStageGameplay.value.stageLife ?? stageLifeLimit.value;
});
const lastGameTime=ref(null);
const countdown=computed(()=>{
  const time=state.value.gameTime || lastGameTime.value;
  // Rank's own finite round duration still applies without the optional global cap.
  const rankMillis=props.game.type==='rank'?gameplay.value.remainingMillis:null;
  if(typeof rankMillis==='number' && Number.isFinite(rankMillis)){
    const remaining=time?.mode==='LIMITED'?Math.min(rankMillis,time.remainingMillis || 0):rankMillis;
    return Math.ceil(Math.max(0,remaining)/1000);
  }
  if(time)return time.mode==='LIMITED'?Math.ceil((time.remainingMillis || 0)/1000):t('editorDebug.unlimited');
  if(props.game.type==='rank' && props.game.levels?.[Math.max(0,options.startLevel-1)]?.durationSeconds>0)return props.game.levels[options.startLevel-1].durationSeconds;
  return props.game.globalTimeLimit?props.game.globalTimeLimitValue:t('editorDebug.unlimited');
});
const countdownClock=computed(()=>{
  const seconds=countdown.value;
  return typeof seconds==='number'
    ? [Math.floor(seconds/60),seconds%60].map(value=>String(value).padStart(2,'0')).join(':')
    : seconds;
});
let removeState,removeFrame,balanceTimer,alive=true,scanBuffer='';
function apply(result){
  const data=result?.data || result;
  if(!alive || !data || (sessionId.value && data.sessionId!==sessionId.value && !isDebugRuntimeAvailable(data)))return;
  if(state.value.engineState==='IDLE' && data.sessionId && completedSession.value?.sessionId===data.sessionId)return;
  startupInProgress.value=data.sessionId===sessionId.value && Boolean(sessionId.value)
    && (data.engineState==='STARTING' || (data.engineState==='PAUSED' && startupInProgress.value));
  if(!startupInProgress.value)levelOpening.value=false;
  state.value=data;
  if(!active.value)confirmedLevelIndex.value=null;
  else if(data.engineState==='RUNNING' || data.debugSwitchCountdownComplete===true){
    confirmedLevelIndex.value=selectedLevelIndex.value;
  }
  if(data.gameTime)lastGameTime.value=data.gameTime;
  if(active.value && !startingStandby.value && (pixels.value.length!==props.game.siteSizeHeight || pixels.value[0]?.length!==props.game.siteSizeWidth))pixels.value=blank();
  if(data.engineState==='STOPPED' && sessionId.value && data.sessionId===sessionId.value
      && ['NATURAL_SUCCESS','NATURAL_FAILURE'].includes(data.terminationReason)
      && isDebugRuntimeAvailable(data) && completedSession.value?.sessionId!==data.sessionId){
    completedSession.value=data;
    api.sendDebugCommand({command:'idleaftercompletion',sessionId:data.sessionId}).then(result=>{
      if(sessionId.value===data.sessionId)apply(result);
    }).catch(e=>{
      if(alive && sessionId.value===data.sessionId){
        completedSession.value=null;
        error.value=e.message;
      }
    });
  }
}
let controlActionVersion=0;
let inputSession=null;
function showActionError(e){
  const key=wristbandErrorMessageKey(e);
  error.value=e.message?.startsWith('editorDebug.')?t(e.message):key?t(key):e.message;
}
async function action(fn){
  if(busy.value)return;
  controlActionVersion++;
  busy.value=true;
  error.value='';
  try{return await fn();}catch(e){showActionError(e);}finally{busy.value=false;}
}
async function prepare(payload=launchPayload()){
  const current=(await api.gameState())?.data;
  if(!isDebugRuntimeAvailable(current))throw new Error('editorDebug.busy');
  const result=await api.createEditorPreparation(payload);
  const data=result?.data || result;
  sessionId.value=data.preparation?.sessionId;
  if(!sessionId.value)throw new Error('editorDebug.prepareFailed');
  lastGameTime.value=null;completedSession.value=null;apply(result);
}
async function launch(fn){
  const needsScan=await action(async()=>{
    launchRequestPending.value=true;
    try {
      await fn();
      if(!enough.value)return true;
      apply(await api.confirmPreparation(sessionId.value));
    } catch (error) {
      startupInProgress.value=false;
      throw error;
    } finally {
      launchRequestPending.value=false;
    }
  });
  if(needsScan)await openScan();
}
async function start(){
  await launch(async()=>{if(!preparation.value)await prepare();});
}
async function endGame(){
  await action(async()=>{
    const ending=state.value;
    const result=await api.sendDebugCommand({command:'endgameandidle',sessionId:sessionId.value});
    completedSession.value=ending;
    sessionId.value=null;
    apply(result);
  });
}
async function openScan(){scanBuffer='';scanOpen.value=true;await nextTick();scanPrompt.value?.focus();}
async function scanKey(event){
  if(!scanOpen.value||busy.value||event.ctrlKey||event.metaKey||event.altKey)return;
  if(/^\d$/.test(event.key)){event.preventDefault();scanBuffer=(scanBuffer+event.key).slice(-32);}
  else if(event.key==='Enter'){event.preventDefault();const uid=scanBuffer;scanBuffer='';
    await action(async()=>{const ids=appendDebugWristband(state.value,sessionId.value,uid);apply(await api.updatePreparation(sessionId.value,{launchMethod:'wristband',tokenList:ids}));scanOpen.value=false;});
  }else if(event.key==='Escape'){event.preventDefault();scanOpen.value=false;scanBuffer='';}
}
async function scan(){const ready=await action(async()=>{if(!preparation.value)await prepare();return true;});if(ready)await openScan();}
async function cleanup(){
  if(!sessionId.value)return;
  const result=await api.gameState();const current=result?.data || result;apply(result);
  if(current.sessionId!==sessionId.value) {if(isDebugRuntimeAvailable(current)){sessionId.value=null;return;}throw new Error('editorDebug.sessionLost');}
  if(current.engineState==='PREPARING')apply(await api.cancelPreparation(sessionId.value));
  else if(['STARTING','RUNNING','SETTLING','PAUSED'].includes(current.engineState))apply(await api.sendDebugCommand({command:'endgame',sessionId:sessionId.value}));
  const after=(await api.gameState())?.data;
  if(!isDebugRuntimeAvailable(after))throw new Error('editorDebug.cleanupFailed');
  sessionId.value=null;scanOpen.value=false;scanBuffer='';
}
async function restart(){
  await launch(async()=>{
    const payload=launchPayload();
    await cleanup();
    await prepare(payload);
  });
}
async function selectLevel(index){
  if(levelChoiceDisabled.value || !Number.isInteger(index) || index<0 || index>=levelList.value.length)return;
  if(canSwitchLevel.value){
    await action(async()=>{
      apply(await api.sendDebugCommand({command:'switchlevel',sessionId:sessionId.value,levelIndex:index}));
      levelOpening.value=startupInProgress.value;
      options.startLevel=index+1;
    });
  }else options.startLevel=index+1;
}
async function exit(){return Boolean(await action(async()=>{await cleanup();emit('exit');return true;}));}
defineExpose({exit});
async function command(name){await action(async()=>{apply(await api.sendDebugCommand({command:name,sessionId:sessionId.value}));});}
function hoverCell(x,y){hover.value={x,y};}
async function sendBoardInput(command,position){
  if(busy.value || !active.value || state.value.engineState!=='RUNNING' || inputSession===sessionId.value)return;
  const session=sessionId.value,version=controlActionVersion;
  inputSession=session;
  error.value='';
  // A late input response must not overwrite pause, restart or a newer session.
  const isCurrent=()=>alive && sessionId.value===session && controlActionVersion===version && state.value.engineState==='RUNNING';
  try{
    const result=await api.sendDebugCommand({command,sessionId:session,...position});
    if(isCurrent())apply(result);
  }catch(e){
    if(isCurrent())showActionError(e);
  }finally{
    if(inputSession===session)inputSession=null;
  }
}
function clickCell(x,y){return sendBoardInput('tileinput',{x,y});}
function clickCircle(circleIndex){return sendBoardInput('circleinput',{circleIndex});}
function displayFrame(frame){
  if(!alive)return;
  const standby=(state.value.engineState==='IDLE' && isDebugRuntimeAvailable(state.value)) || preparation.value || startingStandby.value;
  // Standby has a fixed source size; transport inference may still carry the selected game's shape.
  const value=standby ? pixelsFromDebugFrame({...frame,width:16,height:36},16,36)
    : active.value ? pixelsFromDebugFrame(frame,props.game.siteSizeWidth,props.game.siteSizeHeight) : null;
  if(value)pixels.value=value;
}
onMounted(async()=>{
  // Opening a display must not delay or prevent hardware preparation.
  window.secondaryDisplay?.open?.('debug').catch(error=>console.warn('Debug secondary display unavailable',error));
  balanceTimer=setInterval(()=>balanceNow.value=Date.now(),1000);
  removeState=api.onEngineState?.(apply);
  removeFrame=api.onLedFrame?.(displayFrame);
  window.addEventListener('keydown',scanKey);
  await action(async()=>{
    apply(await api.gameState());if(!isDebugRuntimeAvailable(state.value))throw new Error('editorDebug.busy');
    try{await api.prepareEditorDebugHardware(props.game.id);}
    catch(e){
      if(!alive)return;
      entryHardwareWarning.value=hardwareMessage(e);
      if(/ELC408_NO_CONTROLLERS|SEARCH_NO_CONTROLLERS/.test(e.message || ''))await showHardwareNotice();
    }
    if(alive){apply(await api.gameState());displayFrame(await api.latestFrame?.());}
  });
});
onBeforeUnmount(()=>{alive=false;clearTimeout(hardwareNoticeTimer);clearInterval(balanceTimer);removeState?.();removeFrame?.();window.removeEventListener('keydown',scanKey);});
</script>
<template>
  <section class="workspace editor-debug-workspace" :class="{ 'editor-debug-workspace--rank': isRank }">
    <div class="debug-workspace-columns">
      <header><button class="soft-button" :disabled="busy" @click="exit">{{exitLabel || t('editorDebug.exit')}}</button><h1>{{game.displayName || game.name}}</h1></header>
      <aside class="debug-workspace-controls">
        <!-- <label><span>{{t('editorDebug.method')}}</span><select v-model="options.launchMethod" :disabled="busy || active || !!preparation"><option value="debug">{{t('editorDebug.direct')}}</option><option value="wristband">{{t('editorDebug.wristband')}}</option></select></label> -->
        <label><span>{{t('editorDebug.players')}}</span><select v-model.number="options.userCount" data-testid="debug-player-count" :disabled="busy || active || !!preparation"><option v-for="count in playerCounts" :key="count" :value="count">{{count}}</option></select></label>
        <section class="debug-level-section" :aria-label="t('editorDebug.levelList')">
          <h2>{{t('editorDebug.levelList')}}</h2>
          <div ref="levelButtons" class="debug-level-list">
            <button v-for="(level,index) in levelList" :key="index" class="soft-button" type="button"
              :data-debug-level="index" :class="{selected:highlightedLevelIndex===index}"
              :aria-pressed="highlightedLevelIndex===index" :disabled="levelChoiceDisabled" @click="selectLevel(index)">
              <span>{{level.label || `${t('editorDebug.level')} ${index+1}`}}</span>
            </button>
          </div>
        </section>
        <label><span>{{t('editorDebug.failurePolicy')}}</span><select v-model="options.stageFailurePolicy" :disabled="busy || active || !!preparation"><option value="NEXT_STAGE">{{t('editorDebug.nextLevel')}}</option><option value="END_GAME">{{t('rank.endGame')}}</option><option value="RETRY">{{t('rank.retry')}}</option></select></label>
        <div v-if="options.launchMethod==='wristband'" class="debug-participants"><button class="soft-button" :disabled="busy || active || enough" @click="scan">{{t('editorDebug.scan')}}</button><p>{{participants.length}} / {{options.userCount}}</p><p v-for="player in participants" :key="player.access.uid">{{player.member?.name}} · {{player.access.uid}}<br/>{{t('editorDebug.balance')}} {{playerAccessRemainingSeconds(player,balanceNow) ?? '—'}}s</p><small>{{t('editorDebug.balanceHint')}}</small></div>
        <div class="debug-workspace-actions">
          <button class="action-button primary" :disabled="busy || active" @click="start"><span v-if="showStartupGear" class="debug-startup-gear" aria-hidden="true">⚙</span>{{t('editorDebug.start')}}</button>
          <button class="soft-button" :disabled="busy || !active" @click="endGame"><span v-if="showStartupGear" class="debug-startup-gear" aria-hidden="true">⚙</span>{{t('rank.endGame')}}</button>
          <button class="soft-button" :disabled="busy || !active" @click="command(state.engineState==='PAUSED'?'resume':'pause')"><span v-if="showStartupGear" class="debug-startup-gear" aria-hidden="true">⚙</span>{{t(state.engineState==='PAUSED'?'editorDebug.resume':'editorDebug.pause')}}</button>
          <button class="soft-button" :disabled="busy || !sessionId" @click="restart"><span v-if="showStartupGear" class="debug-startup-gear" aria-hidden="true">⚙</span>{{t('editorDebug.restart')}}</button>
        </div>
        <p v-if="error" class="error-line" role="alert">{{error}}</p><p v-if="hardwareWarning" class="error-line">{{hardwareWarning}}</p>
        <div class="debug-game-information">
          <h2 v-if="!isRank" class="debug-game-mode">1. {{t('editorDebug.playMode')}}:
            <span>{{t(game.globalLifeLimit ? 'globalConfig.challenge' : 'globalConfig.entertainment')}}</span>
          </h2>
          <section>
            <h2>2. {{t('editorDebug.gameInfo')}}</h2>
            <dl>
              <dt>{{t('editorDebug.globalSecondsLimit')}}:</dt><dd>{{globalTimeLimit}}</dd>
              <dt>{{t('editorDebug.totalScore')}}:</dt><dd>{{totalScore}}</dd>
            </dl>
          </section>
          <section>
            <h2>3. {{t('editorDebug.stageInfo')}}</h2>
            <dl>
              <dt>{{t(!isRank && stageOption.timeLimitMode==='CYCLE_COUNT' ? 'editorDebug.stageTimeLimit' : 'editorDebug.stageSecondsLimit')}}:</dt><dd>{{stageTimeLimit}}</dd>
              <template v-if="!isRank">
                <dt>{{t('editorDebug.life')}}:</dt><dd>{{stageLifeLimit}}</dd>
                <dt>{{t('editorDebug.stageLivesLeft')}}:</dt><dd>{{stageLife}}</dd>
                <dt>{{t('editorDebug.targetsLeft')}}:</dt><dd>{{remainingTargets}}</dd>
                <dt>{{t('editorDebug.stageScore')}}:</dt><dd>{{currentStageGameplay.stageScore ?? 0}}<template v-if="stageGoal != null"> / {{stageGoal}}</template></dd>
              </template>
            </dl>
            <div v-for="player in isRank ? rankPlayers : []" :key="player.playerNumber" class="debug-player">
              <i :style="{background:player.color}" aria-hidden="true"></i><span>{{t('editorDebug.playerNumber',{number:player.playerNumber})}}:</span><strong>{{player.stageScore}}</strong>
            </div>
          </section>
          <p class="debug-countdown"><span aria-hidden="true">◷</span> {{t('editorDebug.countdown')}}: <span data-testid="debug-countdown">{{countdownClock}}</span></p>
        </div>
        <p v-if="state.terminationReason || completedSession">{{t('editorDebug.finished')}}</p>
      </aside>
      <div class="debug-workspace-rgb"><DebugLightBoard :floor-height-ratio="isRank ? 1 : undefined" :pixels="pixels" :layout="game.commonConfig?.pixelLightWiring" :runtime="state.sessionId===sessionId ? state.peripheralLights : undefined" :hover-cell="hover" :disabled="busy || state.engineState!=='RUNNING'" @hover-cell="hoverCell" @clear-hover="hover=null" @cell-click="clickCell" @circle-click="clickCircle" /></div>
    </div>
    <div v-if="scanOpen" class="debug-scan-backdrop"><section ref="scanPrompt" tabindex="-1" role="dialog" aria-modal="true" :aria-label="t('editorDebug.scan')"><h2>{{t('editorDebug.scan')}}</h2><p>{{t('editorDebug.scanHint')}}</p><p v-if="error" class="error-line">{{error}}</p><button class="soft-button" :disabled="busy" @click="scanOpen=false;scanBuffer=''">{{t('common.cancel')}}</button></section></div>
    <div v-if="hardwareNotice" class="debug-hardware-backdrop" @click.self="closeHardwareNotice">
      <section ref="hardwareDialog" class="debug-hardware-dialog" role="dialog" aria-modal="true" :aria-label="t('editorDebug.deviceNotConnected')" @keydown.esc.stop="closeHardwareNotice">
        <p>{{t('editorDebug.deviceNotConnected')}}</p>
        <button type="button" class="soft-button" :aria-label="t('common.close')" @click="closeHardwareNotice">×</button>
      </section>
    </div>
  </section>
</template>
<style scoped>
.debug-hardware-backdrop{position:fixed;inset:0;z-index:1100;display:grid;place-items:center;background:var(--ui-overlay)}
.debug-hardware-dialog{display:flex;align-items:center;gap:32px;padding:24px 28px;background:var(--ui-elevated);border:1px solid var(--ui-border);border-radius:12px;box-shadow:var(--ui-shadow)}
.debug-hardware-dialog p{margin:0;font-size:20px;font-weight:600}
.editor-debug-workspace{width:100%;height:100%;margin:0;min-width:0;min-height:0;display:flex;flex-direction:column;padding:16px 24px;overflow:hidden}
.editor-debug-workspace--rank{padding-block:8px 4px}
header{grid-column:1/-1;grid-row:1;display:flex;align-items:center;gap:16px;min-width:0}
header button{flex-shrink:0}
h1{font-size:24px;margin:0;overflow-wrap:anywhere}
.debug-workspace-columns{flex:1;min-height:0;display:grid;grid-template-columns:clamp(420px,32vw,560px) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);gap:14px 22px}
.debug-workspace-controls{grid-column:1;grid-row:2}
.debug-workspace-rgb{grid-column:2;grid-row:2}
.editor-debug-workspace--rank header{grid-column:1;margin-block-start:8px}
.editor-debug-workspace--rank .debug-workspace-controls{margin-block-end:12px}
.editor-debug-workspace--rank .debug-workspace-rgb{grid-row:1 / -1}
.debug-workspace-controls{display:flex;flex-direction:column;overflow:auto;min-width:0;min-height:0;padding:20px;background:var(--ui-panel);border:1px solid var(--ui-border);border-radius:12px}
.debug-workspace-controls label{display:grid;grid-template-columns:minmax(0,1fr) minmax(180px,52%);align-items:center;gap:16px;margin-bottom:14px}
.debug-workspace-controls label span{min-width:0;overflow-wrap:anywhere}
.debug-workspace-controls input,.debug-workspace-controls select{width:100%;max-width:none;min-width:0;box-sizing:border-box}
.debug-workspace-actions{display:flex;gap:8px;flex-wrap:wrap}
.debug-startup-gear{display:inline-block;margin-inline-end:6px;line-height:1;animation:debug-startup-spin 1s linear infinite}
@keyframes debug-startup-spin{to{transform:rotate(360deg)}}
.debug-level-section{margin:0 0 16px}
.debug-level-section h2{font-size:16px;margin:0 0 8px}
.debug-level-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:6px;max-height:230px;overflow:auto;padding:2px}
.debug-level-list button{display:flex;align-items:center;gap:8px;text-align:left;min-width:0;padding:8px}
.debug-level-list button span{overflow-wrap:anywhere;min-width:0}
.debug-level-list button.selected{color:var(--ui-accent);background:var(--ui-active);border-color:var(--ui-accent);box-shadow:inset 0 0 0 2px var(--ui-accent);font-weight:700}
.debug-game-information{display:flex;flex:1;flex-direction:column;gap:18px;margin-top:22px}
.debug-game-information h2{font-size:17px;font-weight:500;margin:0 0 6px}
.debug-game-information .debug-game-mode{margin:0}
.debug-game-mode span{color:var(--ui-accent)}
.debug-game-information dl{display:grid;grid-template-columns:minmax(0,max-content) minmax(0,1fr);gap:7px 12px;margin:0;padding-inline-start:18px}
.debug-game-information dt{text-align:end;color:var(--ui-text-secondary)}
.debug-game-information dd{margin:0;overflow-wrap:anywhere}
.debug-countdown{margin:0;font:inherit;font-variant-numeric:tabular-nums}
.debug-workspace-rgb{min-width:0;min-height:0;overflow:hidden;display:flex}
.debug-workspace-rgb :deep(.debug-led-canvas-host){height:100%;width:100%}
.debug-player{display:grid;grid-template-columns:18px max-content 1fr;align-items:center;gap:8px;margin-top:12px}
.debug-player i{width:18px;height:18px;border:1px solid var(--ui-border-strong)}
.debug-player strong{font-weight:500;margin-inline-start:12px}
.debug-scan-backdrop{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;background:var(--ui-overlay)}
.debug-scan-backdrop section{padding:32px;max-width:500px;background:var(--ui-base);border-radius:12px;outline:none}
@media(max-width:1000px){
  .debug-workspace-columns{grid-template-columns:minmax(300px,40%) minmax(0,1fr);column-gap:14px}
  .debug-workspace-controls{padding:16px}
  .debug-workspace-controls label{grid-template-columns:minmax(0,1fr) minmax(0,52%);gap:10px}
}
@media(max-width:750px){
  .debug-workspace-columns{grid-template-columns:minmax(240px,44%) minmax(0,1fr);column-gap:10px}
  .editor-debug-workspace{padding:8px}
  .editor-debug-workspace--rank{padding-block:4px}
  .editor-debug-workspace--rank header{margin-block-start:4px}
  .editor-debug-workspace--rank .debug-workspace-controls{margin-block-end:4px}
}
</style>
