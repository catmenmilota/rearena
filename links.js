// Linked members are complete, independently serializable layers. The screen
// being edited is authoritative. Only spans translate between local origins.
const uid=()=>crypto.randomUUID()
const linked=l=>l.linkId&&(l.linkMode==='span'||l.linkMode==='mirror')
function detach(l){
 delete l.linkId
 delete l.linkMode
 return l
}
function member(scene,i){
 const screen=scene.screens[i]
 if(!Number.isInteger(i)||!screen)throw new RangeError('Экран не найден')
 return screen
}
function layout(scene){
 let offset=0
 return scene.screens.map(s=>{
  const fallback=[offset,0]
  offset+=s.w
  return Array.isArray(s.origin)&&s.origin.length===2&&s.origin.every(Number.isSafeInteger)?s.origin:fallback
 })
}

// Apply an affine transform in layer space to the base pose and both project
// formats. Bezier handles are normalized fractions and need no conversion.
function position(l,x,y,w=l.w,h=l.h){
 if(x===l.x&&y===l.y&&w===l.w&&h===l.h)return
 const sx=w/l.w,sy=h/l.h
 const X=v=>sx===1?v+(x-l.x):x+(v-l.x)*sx
 const Y=v=>sy===1?v+(y-l.y):y+(v-l.y)*sy
 for(const k of l.keys||[]){
  k.x=X(k.x);k.y=Y(k.y)
  k.w*=sx;k.h*=sy
 }
 for(const k of l.tracks?.x||[])k.v=X(k.v)
 for(const k of l.tracks?.y||[])k.v=Y(k.v)
 for(const k of l.tracks?.w||[])k.v*=sx
 for(const k of l.tracks?.h||[])k.v*=sy
 Object.assign(l,{x,y,w,h})
}
function project(l,from,to,id){
 const copy=structuredClone(l)
 copy.id=id
 if(l.linkMode==='span')position(copy,l.x+(from[0]-to[0]),l.y+(from[1]-to[1]))
 return copy
}
function split(scene,l){
 const id=l.linkId
 detach(l)
 if(!id)return
 const remaining=scene.screens.flatMap(s=>s.layers.filter(m=>m.linkId===id))
 if(remaining.length===1)detach(remaining[0])
}

export function syncLinked(scene,sourceScreen){
 const from=typeof sourceScreen==='number'?sourceScreen:scene.screens.indexOf(sourceScreen)
 const source=scene.screens[from]
 if(!source)return
 const masters=new Map()
 for(const l of source.layers)if(linked(l))masters.set(l.linkId,l)
 if(!masters.size)return
 const origins=layout(scene)
 scene.screens.forEach((s,i)=>{
  if(i===from)return
  s.layers.forEach((l,j)=>{
   const master=masters.get(l.linkId)
   if(master)s.layers[j]=project(master,origins[from],origins[i],l.id)
  })
 })
}

export function pasteLayer(scene,to,clipboardLayer){
 const dest=member(scene,to)
 const copy=detach(structuredClone(clipboardLayer))
 copy.id=uid()
 dest.layers.push(copy)
 return copy
}

export function transferLayer(scene,{from,layer,to=from,mode,dx,dy,targets}){
 const source=member(scene,from),dest=member(scene,to),l=source.layers[layer]
 if(!Number.isInteger(layer)||!l)throw new RangeError('Слой не найден')
 if(![dx??0,dy??0].every(Number.isFinite))throw new RangeError('Некорректное смещение')
 const origins=layout(scene),[ox,oy]=origins[from]
 if(mode==='unlink'){
  split(scene,l)
  return {index:from,layerIndex:layer}
 }
 if(mode==='copy'||mode==='move'){
  // Plain menu commands retain local coordinates. A drag supplies an
  // explicit world-space delta, including a zero delta at overlapping edges.
  const drag=dx!==undefined||dy!==undefined
  const x=drag?l.x+ox-origins[to][0]+(dx??0):l.x
  const y=drag?l.y+oy-origins[to][1]+(dy??0):l.y
  let next
  if(mode==='copy')next=pasteLayer(scene,to,l)
  else if(to===from){
   position(l,x,y)
   syncLinked(scene,from)
   return {index:from,layerIndex:layer}
  }else{
   split(scene,l)
   source.layers.splice(layer,1)
   dest.layers.push(l)
   next=l
  }
  position(next,x,y)
  return {index:to,layerIndex:dest.layers.length-1}
 }
 if(!['span','spanFit','mirror'].includes(mode))throw new Error('Неизвестный режим переноса')
 const selected=new Set([from,...(targets??[to])])
 for(const i of selected)member(scene,i)
 if(selected.size<2)throw new RangeError('Выберите минимум два экрана')
 if(mode==='spanFit'){
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
  for(const i of selected){
   const [x,y]=origins[i],s=scene.screens[i]
   left=Math.min(left,x);top=Math.min(top,y)
   right=Math.max(right,x+s.w);bottom=Math.max(bottom,y+s.h)
  }
  position(l,left-ox,top-oy,right-left,bottom-top)
 }else if(dx||dy)position(l,l.x+(dx??0),l.y+(dy??0))

 // Reconfiguring an existing group retains the destination IDs and stack
 // positions. Screens excluded from the new group keep independent copies.
 l.linkId=l.linkId||uid()
 l.linkMode=mode==='mirror'?'mirror':'span'
 let selection={index:from,layerIndex:layer}
 scene.screens.forEach((s,i)=>{
  if(i===from)return
  let j=s.layers.findIndex(m=>m.linkId===l.linkId)
  if(!selected.has(i)){
   if(j>=0)detach(s.layers[j])
   return
  }
  if(j<0)j=s.layers.length
  s.layers[j]=project(l,origins[from],origins[i],s.layers[j]?.id??uid())
  if(i===to)selection={index:i,layerIndex:j}
 })
 return selection
}
