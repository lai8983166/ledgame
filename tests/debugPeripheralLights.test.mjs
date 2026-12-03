import test from 'node:test';
import assert from 'node:assert/strict';
import {debugPeripheralBoard} from '../src/lib/debugPeripheralLights.js';
import {validateLevelOption} from '../src/lib/simpleLevelOptions.js';
const saved={selectedRow:'2|0',form:{open:1,order:0,topWallPixelLightNum:1,rightWallPixelLightNum:1,bottomWallPixelLightNum:1,leftWallPixelLightNum:1}};
test('saved multiwall layout renders black lights and follows reverse chain/start',()=>{
  const board=debugPeripheralBoard(saved,null,16,36);
  assert.equal(board.lights.length,4);
  assert.deepEqual(board.lights.map(light=>light.sequenceIndex),[2,1,0,3]);
  assert.ok(board.lights.every(light=>light.phase==='OFF'));
  assert.equal(debugPeripheralBoard({...saved,form:{...saved.form,open:0}},null,16,36),null);
});
test('counterclockwise preview and debug follow ascending lamp numbers on each wall',()=>{
  const layout={selectedRow:'1|0',form:{open:1,order:0,topWallPixelLightNum:2,
    rightWallPixelLightNum:3,bottomWallPixelLightNum:1,leftWallPixelLightNum:2}};
  const board=debugPeripheralBoard(layout,null,16,36);
  const byKey=new Map(board.lights.map(light=>[light.key,light]));
  const expected=['1|0','1|1','1|2','0|0','0|1','3|0','3|1','2|0'];
  assert.deepEqual(board.symbolChain,expected.map(key=>byKey.get(key).symbol));
  assert.deepEqual(board.circleChain,expected.map(key=>byKey.get(key).circle));
  assert.deepEqual(expected.map(key=>byKey.get(key).sequenceIndex),[0,1,2,3,4,5,6,7]);
  assert.ok(byKey.get('1|0').circle.y>byKey.get('1|1').circle.y);
  assert.ok(byKey.get('0|0').circle.x>byKey.get('0|1').circle.x);
});
test('runtime frozen positions override drafts and preserve authoritative sequence and alignment',()=>{
  const runtime={enabled:true,order:1,selectedRow:'1|0',lights:[{wall:1,index:0,sequenceIndex:5,alignX:1,alignY:1,phase:'BLUE',remaining:8}]};
  const board=debugPeripheralBoard(saved,runtime,16,36);
  assert.equal(board.lights.length,1);
  assert.equal(board.lights[0].sequenceIndex,5);
  assert.deepEqual(board.lights[0].align,{x:1,y:1});
  assert.equal(board.lights[0].remaining,8);
  assert.equal(debugPeripheralBoard(saved,{enabled:false,lights:[]},16,36),null);
});
test('frozen runtime alignment stays on the wall and matches the saved-layout preview',()=>{
  const rows=[0,1,2,3].map(wall=>({wall,idx:0,align:wall%2?'17,36':'1,0'}));
  const preview=debugPeripheralBoard({...saved,rows},null,16,36);
  const runtime=debugPeripheralBoard(saved,{enabled:true,order:0,selectedRow:'2|0',
    lights:rows.map(row=>({wall:row.wall,index:0,sequenceIndex:3-row.wall,alignX:row.wall%2?17:1,alignY:row.wall%2?36:0,phase:'BLUE',remaining:7}))},16,36);
  assert.equal(runtime.lights.length,4);
  for(const light of runtime.lights){
    const expected=preview.lights.find(item=>item.wall===light.wall);
    assert.deepEqual(light.symbol,expected.symbol);
    assert.deepEqual(light.circle,expected.circle);
    assert.ok(light.markerSize>0);
  }
});
test('circle countdown configuration rejects invalid integer ranges only when enabled',()=>{
  for(const [min,max] of [[0,2],[4,3],[1,100],[1.5,3],['',3],[1,undefined]]){
    assert.ok(validateLevelOption({pixelLightType:'1',countdownMin:min,countdownMax:max}).some(error=>error.field==='countdownMin'));
  }
  assert.deepEqual(validateLevelOption({pixelLightType:1,countdownMin:1,countdownMax:99}),[]);
  assert.deepEqual(validateLevelOption({pixelLightType:'0',countdownMin:0,countdownMax:100}),[]);
});

test('dense horizontal and vertical walls size markers below their spacing',()=>{
  for(const [width,height,countX,countY] of [[16,36,16,36],[8,8,64,64]]){
    const board=debugPeripheralBoard({form:{open:1,topWallPixelLightNum:countX,bottomWallPixelLightNum:countX,rightWallPixelLightNum:countY,leftWallPixelLightNum:countY}},null,width,height);
    for(const wall of [0,1,2,3]){
      const lights=board.lights.filter(light=>light.wall===wall);
      for(let i=0;i<lights.length-1;i++){
        const a=lights[i],b=lights[i+1];
        const distance=wall%2===0?Math.abs(a.symbol.x-b.symbol.x):Math.abs(a.symbol.y-b.symbol.y);
        assert.ok(a.markerSize>0 && a.markerSize<=14);
        assert.ok((a.markerSize+b.markerSize)/2<distance);
      }
    }
  }
});
