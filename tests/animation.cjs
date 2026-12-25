const {test}=require('node:test')
const assert=require('node:assert/strict')
const {sample,at,props,trackOf,hasAnimation,keyTimes,ensureTracks,setTrackKey,removeTrackKey,validateAnimation}=require('../animation.js')
const base={x:20,y:30,w:80,h:70,opacity:100,rotation:0}
const legacy=()=>({...base,keys:[{...base,t:0},{...base,t:4,x:60,rotation:180,opacity:50}]})
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-5,actual+' ≠ '+expected)

test('v3 phases hold or loop until scheduled exit, then stop',()=>{
 const {sceneClock,phaseBounds,exitDuration,validatePhases}=require('../animation.js')
 const sc={duration:10,loop:true,exitAt:5000,phases:{enabled:true,entry:2,idleLoop:true,exit:1}}
 assert.ok(validatePhases(sc))
 assert.deepEqual(phaseBounds(sc),[2,9])
 assert.equal(sceneClock(sc,1,4000),1)
 assert.equal(sceneClock(sc,11,4999),4)
 assert.equal(sceneClock(sc,11,5000),9)
 assert.equal(sceneClock(sc,11,5500),9.5)
 assert.equal(sceneClock(sc,11,9000),10)
 assert.equal(exitDuration(sc),1)
 sc.phases.idleLoop=false
 assert.equal(sceneClock(sc,11,4999),9)
 sc.phases.enabled=false
 assert.equal(sceneClock(sc,11,9000),1)
 assert.equal(exitDuration(sc),0)
 sc.phases.exit=-1
 assert.equal(validatePhases(sc),false)
})

test('native ReArena.motion JSON round-trip preserves handles and ignores empty channels',()=>{
 const {motionPreset,motionTracks}=require('../animation.js')
 const tracks={x:[{t:0,v:1,mode:'bezier',out:[.5,1.3]},{t:2,v:3,in:[.8,1]}],y:[]}
 const data=motionPreset({...base,tracks})
 assert.deepEqual(data,{format:'ReArena.motion',version:1,tracks:{x:tracks.x}})
 const copy=motionTracks(JSON.parse(JSON.stringify(data)))
 copy.x[0].out[0]=0
 assert.equal(tracks.x[0].out[0],.5)
 assert.throws(()=>motionTracks({...data,version:2}))
 assert.throws(()=>motionTracks({...data,tracks:{x:[{t:0,v:1},{t:0,v:2}]}}))
})

test('Independent scalar sampling holds endpoints and changes hold at the exact next time',()=>{
 const keys=[{t:.5,v:70,mode:'hold'},{t:2,v:10},{t:3,v:90}]
 assert.equal(sample([],1,17),17)
 assert.deepEqual([0,.5,1.9999,2,2.25,3,7].map(t=>sample(keys,t,17)),[70,70,70,10,30,90,90])
 assert.equal(sample([{t:1,v:7}],0,17),7)
})

test('Bezier inverts the time coordinate, respects incoming handles and preserves overshoot',()=>{
 const a={t:2,v:20,mode:'bezier'},b={t:6,v:60}
 near(sample([a,b],3),26.25)
 // At u = 1/2, x = 5/16 and y = 7/8. This differs from easing at u = x.
 a.out=[0,.75]
 b.in=[.5,1.25]
 near(sample([a,b],3.25),55)
 a.out=[0,2]
 b.in=[1,2]
 near(sample([a,b],4),85)
 assert.equal(sample([a,b],2),20)
 assert.equal(sample([a,b],6),60)
})

test('Legacy conversion is lazy, idempotent and preserves the previous pose',()=>{
 const l=legacy(),snapshot=structuredClone(l)
 assert.deepEqual(trackOf(l,'x'),[{t:0,v:20},{t:4,v:60}])
 assert.equal(at(l,1).rotation,45)
 assert.deepEqual(l,snapshot)
 const tracks=ensureTracks(l)
 assert.equal(ensureTracks(l),tracks)
 assert.deepEqual(l.keys,[])
 for(const p of props){
  assert.deepEqual(tracks[p],snapshot.keys.map(k=>({t:k.t,v:k[p]})))
  for(const t of [0,.5,2,4,6])assert.equal(at(l,t)[p],at(snapshot,t)[p])
 }
 assert.equal(validateAnimation(l),true)
})

test('Key insertion, replacement and deletion only affect their own channel',()=>{
 const l={...base,keys:[]}
 assert.equal(hasAnimation(l),false)
 assert.deepEqual(trackOf(l,'x'),[])
 const key=setTrackKey(l,'x',2,45)
 Object.assign(key,{mode:'bezier',out:[.3,.4]})
 setTrackKey(l,'y',2,99)
 setTrackKey(l,'x',0,10)
 setTrackKey(l,'x',1,20)
 assert.equal(setTrackKey(l,'x',2.003,50),key)
 assert.deepEqual(key,{t:2,v:50,mode:'bezier',out:[.3,.4]})
 assert.deepEqual(keyTimes(l),[0,1,2])
 assert.deepEqual(l.tracks.x.map(k=>k.v),[10,20,50])
 assert.equal(at(l,.5).x,15)
 assert.equal(at(l,.5).y,99)
 assert.equal(at(l,.5).w,80)
 assert.equal(removeTrackKey(l,'y',1),false)
 assert.equal(removeTrackKey(l,'y',2),true)
 assert.equal(l.y,99)
 assert.deepEqual(keyTimes(l),[0,1,2])
 for(const t of [1,0,2])assert.equal(removeTrackKey(l,'x',t),true)
 assert.equal(hasAnimation(l),false)
 assert.equal(at(l,5).x,50)
})

test('Overshoot clamps size and opacity without clipping position or rotation',()=>{
 const curve=(a,b)=>[{t:0,v:a,mode:'bezier',out:[0,2]},{t:2,v:b,in:[1,2]}]
 const l={...base,tracks:{w:curve(100,10),h:curve(80,5),opacity:curve(20,90),x:curve(0,100),rotation:curve(0,360)}}
 const pose=at(l,1)
 assert.deepEqual([pose.w,pose.h,pose.opacity,pose.y],[1,1,100,30])
 near(pose.x,162.5)
 assert.ok(pose.rotation>360)
 l.tracks.opacity=curve(100,0)
 assert.equal(at(l,1).opacity,0)
 assert.equal(l.opacity,100)
})

test('Validate saved animation including sparse channels, malformed values and ordering',()=>{
 assert.equal(validateAnimation(legacy()),true)
 assert.equal(validateAnimation({...base,keys:[{t:0,x:0}]}),false)
 assert.equal(validateAnimation({...base,x:NaN,keys:[]}),false)
 const a={t:0,v:42,mode:'bezier',out:[.1,-.4]},b={t:1,v:8,in:[.8,1.3]}
 assert.equal(validateAnimation({...base,tracks:{x:[a,b]}}),true)
 for(const tracks of [null,[],{unknown:[]},{x:null},{x:[null]},{x:[b,a]},{x:[a,a]},
  ...[{t:-1},{t:Infinity},{v:NaN},{v:'4'},{mode:'cubic'},{out:[2,1]},{out:[0]},{in:[.2,Infinity]}].map(props=>({x:[{...a,...props}]}))
 ])assert.equal(validateAnimation({...base,tracks}),false,JSON.stringify(tracks))
})
