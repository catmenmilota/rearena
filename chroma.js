// Canvas fallback works on unassociated sRGB bytes. The WGSL shader uses the
// same matte on unpremultiplied samples and restores premultiplied alpha.
const canvases=new WeakMap()
export function keyed(l,m){
 if(!m||!l.chroma)return m
 const w=m.videoWidth||m.naturalWidth||m.width,h=m.videoHeight||m.naturalHeight||m.height
 if(!w||!h)return
 let canvas=canvases.get(l)
 if(!canvas){canvas=document.createElement('canvas');canvases.set(l,canvas)}
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
 const c=canvas.getContext('2d',{willReadFrequently:true})
 c.clearRect(0,0,w,h);c.drawImage(m,0,0,w,h)
 const image=c.getImageData(0,0,w,h),v=image.data
 const key=parseInt((l.keyColor||'#00ff00').slice(1),16)
 const r=key>>16,g=(key>>8)&255,b=key&255,avg=(r+g+b)/3
 const x=r-avg,y=g-avg,z=b-avg
 const spill=(l.spill??35)/100/Math.max(.000001*255*255,x*x+y*y+z*z)
 const tolerance=(l.tolerance??20)/100,softness=Math.max(.000001,(l.softness??10)/100)
 for(let i=0;i<v.length;i+=4){
  const R=v[i],G=v[i+1],B=v[i+2]
  const dist=Math.sqrt(((R-r)**2+(G-g)**2+(B-b)**2)/3)/255
  const f=Math.min(1,Math.max(0,(dist-tolerance)/softness))
  v[i+3]*=f*f*(3-2*f)
  const p=Math.max(0,R*x+G*y+B*z)*spill
  v[i]=R-x*p;v[i+1]=G-y*p;v[i+2]=B-z*p
 }
 c.putImageData(image,0,0)
 return canvas
}
export function controls(l,field){
 if(!['live','playlist','image','video'].includes(l.kind))return ''
 const number=(prop,title,value)=>field('l.'+prop,title,l[prop]??value,'number','min="0" max="100" step="1"')
 return field('l.chroma','Хромакей',!!l.chroma,'checkbox')+
  (l.chroma?'<div class="split-fields">'+field('l.keyColor','Убрать цвет',l.keyColor||'#00ff00','color')+
  number('tolerance','Допуск, %',20)+number('softness','Мягкость, %',10)+number('spill','Рефлекс, %',35)+'</div>':'')
}
