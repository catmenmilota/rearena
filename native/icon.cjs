// Generate a multi-resolution Windows icon from ReArena's three slanted bars.
const sizes=[16,24,32,48,64,128,256]
const header=Buffer.alloc(6+16*sizes.length)
header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4)
let offset=header.length
const blocks=sizes.map((n,i)=>{
 const dib=Buffer.alloc(40+n*n*4+n*4*Math.ceil(n/32))
 dib.writeUInt32LE(40);dib.writeUInt32LE(n,4);dib.writeUInt32LE(n*2,8)
 dib.writeUInt16LE(1,12);dib.writeUInt16LE(32,14)
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  let alpha=0,green=0
  for(let a=0;a<4;a++)for(let b=0;b<4;b++){
   const u=(x+(a+.5)/4)/n,v=(y+(b+.5)/4)/n
   if(Math.hypot(Math.max(0,Math.abs(u-.5)-.28),Math.max(0,Math.abs(v-.5)-.28))>.2)continue
   alpha++
   const k=u+(v-.5)*.36-.226
   if(v>.237&&v<.763&&k>=0&&k<.55&&k%.2<.15)green++
  }
  const o=40+((n-y-1)*n+x)*4
  for(const [j,col] of [119,250,192].entries())dib[o+j]=Math.round(20+(col-20)*green/(alpha||1))
  dib[o+3]=Math.round(255*alpha/16)
 }
 const p=6+i*16
 header[p]=header[p+1]=n%256
 header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6)
 header.writeUInt32LE(dib.length,p+8);header.writeUInt32LE(offset,p+12);offset+=dib.length
 return dib
})
require('fs').writeFileSync(__dirname+'/rearena.ico',Buffer.concat([header,...blocks]))
