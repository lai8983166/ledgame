<script setup>
import {computed, ref, onMounted, onBeforeUnmount} from 'vue';
import {useI18n} from 'vue-i18n';
import {debugLedGrid} from '../lib/debugLedGeometry.js';
import DebugLedCanvas from './DebugLedCanvas.vue';
import {debugPeripheralBoard,debugPeripheralMarkerLimit} from '../lib/debugPeripheralLights.js';
import {buildPixelLightPreview} from '../lib/pixelLightLayout.js';
const props=defineProps({pixels:{type:Array,required:true},layout:Object,runtime:Object,hoverCell:Object,disabled:Boolean,floorHeightRatio:Number});
const emit=defineEmits(['cell-click','hover-cell','clear-hover','circle-click']);
const {t}=useI18n({useScope:'global'});
const host=ref(null),size=ref({width:0,height:0});
const board=computed(()=>debugPeripheralBoard(props.layout,props.runtime,props.pixels[0]?.length || 16,props.pixels.length || 16));
const geometry=computed(()=>board.value || buildPixelLightPreview({},props.pixels[0]?.length || 16,props.pixels.length || 16));
const baseScale=computed(()=>{
  const width=Math.max(0,size.value.width-12),height=Math.max(0,size.value.height-12);
  const {floor,canvasWidth,canvasHeight}=geometry.value;
  if(props.floorHeightRatio && !board.value){
    return Math.max(0,Math.min(size.value.width/floor.width,size.value.height*props.floorHeightRatio/floor.height));
  }
  const originalScale=Math.min(width/canvasWidth,height/canvasHeight);
  const margins=2*Math.min(20,size.value.width*.1,size.value.height*.1);
  return Math.max(0,Math.min(originalScale*1.5,(width-margins)/floor.width,(height-margins)/floor.height));
});
const baseMargin=computed(()=>{
  const {floor}=geometry.value;
  return Math.max(0,Math.min(44,(size.value.width-12-floor.width*baseScale.value)/2,(size.value.height-12-floor.height*baseScale.value)/2));
});
const baseDiameter=markerSize=>Math.min(18,markerSize*baseScale.value,baseMargin.value*.42);
const originalMargin=computed(()=>{
  if(props.floorHeightRatio && !board.value)return 0;
  // Reserve two lanes for the largest supported marker on every board.
  const largest=baseDiameter(debugPeripheralMarkerLimit(geometry.value.cellSize));
  return Math.max(baseMargin.value,largest*2/.42);
});
// Fit the original floor first. On challenge boards reclaim unused perimeter
// for the 30% enlargement, keeping two separate lanes even on small screens.
const available=computed(()=>Math.max(0,Math.min(size.value.width,size.value.height)-12));
const minimumMargin=computed(()=>Math.min(originalMargin.value,28,available.value*.1));
const fitScale=margin=>{
  const {floor}=geometry.value;
  const inset=12+2*margin*1.2;
  return Math.max(0,Math.min((size.value.width-inset)/floor.width,(size.value.height-inset)/floor.height));
};
// Each wall has two lanes, each with 0.8 cells of light and 0.1 cells of clearance.
const challengeDepth=1.8;
const scale=computed(()=>{
  if(props.floorHeightRatio && !board.value)return baseScale.value;
  const original=Math.min(baseScale.value,fitScale(originalMargin.value));
  if(props.floorHeightRatio)return original;
  const {floor,cellSize}=geometry.value;
  const perimeter=2*1.2*challengeDepth*cellSize;
  const fitLights=Math.min((size.value.width-12)/(floor.width+perimeter),
    (size.value.height-12)/(floor.height+perimeter));
  return Math.max(0,Math.min(original*1.3,fitScale(minimumMargin.value),fitLights));
});
const lightMargin=computed(()=>{
  const {floor}=geometry.value;
  const reserved=props.floorHeightRatio ? originalMargin.value
    : Math.max(originalMargin.value,challengeDepth*geometry.value.cellSize*scale.value);
  return Math.max(0,Math.min(reserved,
    (size.value.width-12-floor.width*scale.value)/2.4,
    (size.value.height-12-floor.height*scale.value)/2.4));
});
const wallGap=computed(()=>lightMargin.value*.2);
const sceneMargin=computed(()=>lightMargin.value+wallGap.value);
const sceneStyle=computed(()=>({width:`${geometry.value.floor.width*scale.value+2*sceneMargin.value}px`,height:`${geometry.value.floor.height*scale.value+2*sceneMargin.value}px`}));
const floorStyle=computed(()=>({left:`${sceneMargin.value}px`,top:`${sceneMargin.value}px`,width:`${geometry.value.floor.width*scale.value}px`,height:`${geometry.value.floor.height*scale.value}px`}));
const challengeDiameter=computed(()=>debugLedGrid(1,1,geometry.value.cellSize*scale.value).cellSize*.8);
const diameterFor=light=>{
  if(scale.value<=0)return 0;
  const diameter=props.floorHeightRatio
    ? Math.min(lightMargin.value*.42,2*baseDiameter(light.markerSize))
    : challengeDiameter.value;
  // A wall can contain more lights than there are floor cells.
  return Math.min(diameter,light.wallSpacing*scale.value*.96);
};
const wallFrames=computed(()=>{
  if(!board.value)return [];
  const floor=geometry.value.floor,margin=sceneMargin.value,depth=lightMargin.value;
  return board.value.walls.flatMap(({wall})=>{
    const lights=board.value.lights.filter(light=>light.wall===wall);
    if(!lights.length)return [];
    const vertical=wall%2===1;
    const length=(vertical?floor.height:floor.width)*scale.value;
    // Always span the full floor edge, including any marker projecting beyond an end.
    let start=0,end=length;
    for(const light of lights){
      const center=(vertical?light.circle.y-floor.y:light.circle.x-floor.x)*scale.value;
      const radius=diameterFor(light)/2+1;
      start=Math.min(start,center-radius);
      end=Math.max(end,center+radius);
    }
    const left=vertical?(wall===3?0:margin+floor.width*scale.value+wallGap.value):margin+start;
    const top=vertical?margin+start:(wall===0?0:margin+floor.height*scale.value+wallGap.value);
    return [{wall,style:{left:`${left}px`,top:`${top}px`,width:`${vertical?depth:end-start}px`,height:`${vertical?end-start:depth}px`}}];
  });
});
const pointStyle=(point,light)=>{
  const margin=lightMargin.value, floor=geometry.value.floor;
  const diameter=diameterFor(light);
  // The symbol sits in the outer lane; both lanes stay aligned to the enlarged floor.
  const offset=wallGap.value+margin*(point===light.symbol ? .75 : .25);
  let x=(point.x-floor.x)*scale.value, y=(point.y-floor.y)*scale.value;
  if(light.wall===0)y=-offset;
  if(light.wall===1)x=floor.width*scale.value+offset;
  if(light.wall===2)y=floor.height*scale.value+offset;
  if(light.wall===3)x=-offset;
  return {left:`${sceneMargin.value+x}px`,top:`${sceneMargin.value+y}px`,width:`${diameter}px`,height:`${diameter}px`,fontSize:`${diameter*.62}px`,boxShadow:`inset 0 0 0 ${Math.min(1,diameter*.08)}px #718096`};
};
const color=phase=>({BLUE:'#2583ff',GREEN:'#30e183',YELLOW:'#ffd84a',OFF:'#10151f'}[phase] || '#10151f');
const wallNames=computed(()=>[t('circleLights.top'),t('circleLights.right'),t('circleLights.bottom'),t('circleLights.left')]);
let observer;
onMounted(()=>{observer=new ResizeObserver(entries=>{const {width,height}=entries[0].contentRect;size.value={width,height};});observer.observe(host.value);});
onBeforeUnmount(()=>observer?.disconnect());
</script>
<template>
  <div ref="host" class="debug-light-board">
    <div class="debug-light-scene" :style="sceneStyle">
      <div v-for="frame in wallFrames" :key="frame.wall" class="debug-wall-frame" :data-wall="frame.wall" :style="frame.style" aria-hidden="true"></div>
      <div class="debug-light-floor" :style="floorStyle"><DebugLedCanvas :cell-pitch="geometry.cellSize*scale" :pixels="pixels" :hover-cell="hoverCell" :disabled="disabled" @cell-click="(x,y)=>emit('cell-click',x,y)" @hover-cell="(x,y)=>emit('hover-cell',x,y)" @clear-hover="emit('clear-hover')" /></div>
      <template v-for="light in board?.lights || []" :key="light.key">
        <span class="debug-symbol-light" :data-wall="light.wall" :data-index="light.idx" :data-phase="light.phase" :style="{...pointStyle(light.symbol,light),color:color(light.phase)}">{{light.phase==='BLUE'?light.remaining:light.phase==='GREEN'?'✓':light.phase==='YELLOW'?'!':''}}</span>
        <button type="button" class="debug-circle-light" :data-wall="light.wall" :data-index="light.idx" :data-sequence="light.sequenceIndex" :data-phase="light.phase" :style="{...pointStyle(light.circle,light),backgroundColor:color(light.phase)}" :aria-label="t('circleLights.light',{wall:wallNames[light.wall],index:light.idx+1})" :disabled="disabled || light.phase==='OFF'" @pointerdown.stop @click.stop="emit('circle-click',light.sequenceIndex)"></button>
      </template>
    </div>
  </div>
</template>
<style scoped>
.debug-light-board{width:100%;height:100%;min-width:0;min-height:0;position:relative;overflow:hidden}
.debug-light-scene{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%)}
.debug-wall-frame{position:absolute;box-sizing:border-box;border:1px solid #171c23;pointer-events:none}
.debug-light-floor{position:absolute;overflow:hidden}
.debug-light-floor :deep(.debug-led-canvas-host){padding:0;border:0;border-radius:0;background:#080c12}
.debug-symbol-light,.debug-circle-light{position:absolute;box-sizing:border-box;transform:translate(-50%,-50%)}
.debug-symbol-light{display:grid;place-items:center;line-height:1;font-weight:700;border:0;background:#080c12;border-radius:2px;pointer-events:none}
.debug-circle-light{padding:0;min-width:0;min-height:0;border:0;border-radius:50%;cursor:pointer}
.debug-circle-light:disabled{opacity:1;cursor:default}
.debug-circle-light:focus-visible{outline:2px solid white;outline-offset:3px}
</style>
