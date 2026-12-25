// Local time in seconds. Tangent coordinates are fractions of a segment's
// duration and value delta, so moving either endpoint preserves the easing.
export const props=['x','y','w','h','opacity','rotation']
export const hasAnimation=l=>l.tracks?props.some(p=>l.tracks[p]?.length):!!l.keys?.length
export function trackOf(l,p){
 if(l.tracks)return l.tracks[p]||[]
 return (l.keys||[]).map(k=>({t:k.t,v:k[p]}))
}
export function ensureTracks(l){
 if(!l.tracks)l.tracks=Object.fromEntries(props.map(p=>[p,trackOf(l,p)]))
 for(const p of props)l.tracks[p]??=[]
 l.keys=[]
 return l.tracks
}
export function keyTimes(l){
 return [...new Set(props.flatMap(p=>trackOf(l,p).map(k=>k.t)))].sort((a,b)=>a-b)
}
export function setTrackKey(l,p,t,v){
 const a=ensureTracks(l)[p]
 const old=a.find(k=>Math.abs(k.t-t)<=.005)
 if(old){old.v=v;return old}
 const k={t,v}
 const i=a.findIndex(x=>x.t>t)
 if(i<0)a.push(k)
 else a.splice(i,0,k)
 return k
}
export function removeTrackKey(l,p,t){
 const a=ensureTracks(l)[p],i=a.findIndex(k=>Math.abs(k.t-t)<=.005)
 if(i<0)return false
 if(a.length===1)l[p]=a[i].v
 a.splice(i,1)
 return true
}
function cubic(u,a,b){
 const r=1-u
 return 3*r*r*u*a+3*r*u*u*b+u*u*u
}
export function sample(a,t,base){
 let lo=0,hi=a.length
 while(lo<hi){
  const mid=(lo+hi)>>>1
  if(a[mid].t<t)lo=mid+1
  else hi=mid
 }
 const left=a[lo-1],right=a[lo]
 if(!left||right?.t===t)return right?.v??base
 if(!right||left.mode==='hold')return left.v
 let f=(t-left.t)/(right.t-left.t)
 if(left.mode==='bezier'){
  const [x,y]=left.out||[1/3,0], [xx,yy]=right.in||[2/3,1]
  lo=0;hi=1
  for(let i=0;i<24;i++){
   const u=(lo+hi)/2
   if(cubic(u,x,xx)<f)lo=u
   else hi=u
  }
  f=cubic((lo+hi)/2,y,yy)
 }
 return left.v+(right.v-left.v)*f
}
export function at(l,t){
 if(!hasAnimation(l))return l
 const result={...l}
 for(const p of props)result[p]=sample(trackOf(l,p),t,l[p])
 result.opacity=Math.min(100,Math.max(0,result.opacity))
 result.w=Math.max(1,result.w);result.h=Math.max(1,result.h)
 return result
}
export function validateAnimation(l){
 const finite=Number.isFinite
 const sorted=(k,i,a)=>k&&finite(k.t)&&k.t>=0&&(!i||a[i-1].t<k.t)
 const handle=h=>h===undefined||(Array.isArray(h)&&h.length===2&&h.every(finite)&&h[0]>=0&&h[0]<=1)
 if(!props.every(p=>finite(l[p])))return false
 if(l.tracks===undefined)return Array.isArray(l.keys)&&l.keys.every((k,i,a)=>sorted(k,i,a)&&props.every(p=>finite(k[p])))
 return !!l.tracks&&!Array.isArray(l.tracks)&&typeof l.tracks==='object'&&Object.entries(l.tracks).every(([p,a])=>
  props.includes(p)&&Array.isArray(a)&&a.every((k,i)=>sorted(k,i,a)&&finite(k.v)&&
   [undefined,'linear','hold','bezier'].includes(k.mode)&&handle(k.in)&&handle(k.out)))
}

export function validatePhases(sc){
 const p=sc.phases
 return p==null||typeof p.enabled==='boolean'&&
  ['entry','exit'].every(k=>Number.isFinite(p[k])&&p[k]>=0)&&typeof p.idleLoop==='boolean'
}
export function phaseBounds(sc){
 const d=sc.duration,p=sc.phases
 const a=Math.min(d,Math.max(0,p?.entry??Math.min(1,d/3)))
 const b=Math.max(a,d-Math.max(0,p?.exit??Math.min(1,d/3)))
 return [a,b]
}
export function exitDuration(sc){
 return sc.phases?.enabled?sc.duration-phaseBounds(sc)[1]:0
}
export function sceneClock(sc,elapsed,nowMs){
 const t=Math.max(0,elapsed),d=sc.duration,p=sc.phases
 if(!p?.enabled)return sc.loop?t%d:Math.min(d,t)
 const [a,b]=phaseBounds(sc)
 if(sc.exitAt!=null&&nowMs>=sc.exitAt)return Math.min(d,b+(nowMs-sc.exitAt)/1000)
 if(t<a)return t
 return p.idleLoop&&b>a?a+(t-a)%(b-a):Math.min(t,b)
}

// Compatible with the native v3 editor. A preset contains only animated
// channels, with absolute times and normalized cubic handles.
export function motionTracks(data){
 if(data?.format!=='ReArena.motion'||data.version!==1||
    !validateAnimation({x:0,y:0,w:1,h:1,rotation:0,opacity:100,tracks:data.tracks}))
  throw Error('Некорректный шаблон движения')
 const tracks=Object.fromEntries(props.filter(p=>data.tracks[p]?.length).map(p=>[p,data.tracks[p]]))
 if(!Object.keys(tracks).length)throw Error('В шаблоне нет анимации')
 return structuredClone(tracks)
}
export function motionPreset(layer){
 const data={format:'ReArena.motion',version:1,tracks:Object.fromEntries(props.map(p=>[p,trackOf(layer,p)]))}
 data.tracks=motionTracks(data)
 return data
}
