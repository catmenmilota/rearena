const fs = require('node:fs')
const path = require('node:path')
const {marked} = require(require.resolve('marked', {paths:[__dirname, path.dirname(process.execPath)+'/..']}))
const root = path.join(__dirname,'../docs')
const chapters = ['START','EDITOR','TRANSFORM','GUIDES','SOURCES','ANIMATION','SCENE','SHOW','OUTPUTS','PHONE','OPERATIONS','REFERENCES','BUILD','API']
const pictures = {EDITOR:'Общий вид редактора', SOURCES:'Выбор источника', SCENE:'Единое полотно на двух экранах'}
let nav = '', body = ''
for (const [i,id] of chapters.entries()) {
  let md = fs.readFileSync(path.join(root,id+'.md'),'utf8').replaceAll('\r','')
  const title = md.match(/^# (.+)/)[1]
  const number = String(i+1).padStart(2,'0')
  if (pictures[id]) md = md.replace('\n## ', '\n!['+pictures[id]+']('+id.toLowerCase()+'.png)\n\n## ')
  const html = marked.parse(md)
    .replace(/src="(\w+\.png)"/g, (_,file)=>'src="data:image/png;base64,'+fs.readFileSync(path.join(root,file)).toString('base64')+'"')
    .replace(/href="(\w+)\.md"/g, 'href="#$1"')
    .replace(/<table>/g,'<div class="table"><table>').replace(/<\/table>/g,'</table></div>')
  nav += '<a href="#'+id+'"><b>'+number+'</b>'+title+'</a>'
  body += '<article id="'+id+'"><small>REARENA / '+number+'</small>'+html+'</article>'
}
fs.writeFileSync(path.join(root,'Guide.html'), `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>ReArena 0.4.2 · Руководство</title>
<style>
*{box-sizing:border-box}html{background:#1d1e20;color:#dddfe3;font:16px/1.6 "Segoe UI",sans-serif;scroll-padding-top:22px}
body{margin:0}aside{position:fixed;inset:0 auto 0 0;width:296px;overflow:auto;background:#27282b;border-right:1px solid #111;padding:26px 15px}
strong,h1,h2,h3{color:#fff}header{font-weight:650;font-size:21px;padding:0 10px}small,b{font:600 12px Consolas,monospace;color:#69bdff;letter-spacing:1px}
a{color:#77c4ff;text-underline-offset:3px}nav a{display:flex;gap:12px;align-items:baseline;color:#e3e5e9;font-size:14px;padding:10px;text-decoration:none;line-height:1.35}
nav a:hover,nav a.active{background:#364b61}input,button{background:#191a1c;color:white;border:1px solid #525459;padding:9px;font:14px "Segoe UI";border-radius:3px}
input{width:100%;margin:20px 0 12px}button{margin:18px 10px;cursor:pointer}button:hover{border-color:#69bdff}
main{margin-left:296px;padding:0 5vw}article{max-width:920px;margin:auto;padding:45px 0;border-bottom:1px solid #494b50;overflow-wrap:anywhere}
h1{font-size:clamp(28px,3vw,42px);line-height:1.15;margin:12px 0 24px}h2{font-size:23px;margin-top:38px;line-height:1.3}
img{width:100%;cursor:zoom-in;border:1px solid #444}dialog{border:none;background:#191a1c;max-width:99vw;padding:4px}dialog img{cursor:zoom-out;display:block;max-height:93vh;object-fit:contain}dialog::backdrop{background:#000c}
.table{overflow:auto}table{border-collapse:collapse;font-size:15px;width:100%}th,td{border:1px solid #48494c;text-align:left;padding:9px 12px;vertical-align:top}th{background:#343639}
code,pre{font:14px/1.5 Consolas,monospace;color:#acd9fc;background:#141517;padding:2px 4px}pre{padding:16px;white-space:pre-wrap}li{margin:7px 0}mark{background:#fbd379;color:#171717}
[hidden]{display:none}
@media(max-width:850px){aside{position:static;width:auto}main{margin:0}nav a{padding:5px}}
@media print{aside,dialog{display:none}main{margin:0;padding:0}article{padding:0;break-before:page;border:none}article:first-child{break-before:auto}*{color:black!important;background:white!important;font-size:10pt}h2,h3{break-after:avoid}tr,img{break-inside:avoid}.table{overflow:visible}}
</style>
<aside><header>ReArena <small>0.4.2 / СПРАВКА</small></header>
<input type="search" aria-label="Поиск по руководству" placeholder="Поиск по руководству">
<nav>${nav}</nav><output></output><br><button onclick="print()">Печать / PDF</button></aside>
<main>${body}</main><dialog aria-label="Увеличенный снимок"><img alt=""></dialog>
<script>
const chapters = [...document.querySelectorAll('article')], links = [...document.querySelectorAll('nav a')]
const search = document.querySelector('input'), statusLine = document.querySelector('output')
const zoom = document.querySelector('dialog')
document.querySelectorAll('article img').forEach(img=>{
 img.tabIndex=0
 img.onclick=()=>{zoom.firstChild.src=img.src;zoom.firstChild.alt=img.alt;zoom.showModal()}
 img.onkeydown=e=>{if(e.key==='Enter') img.click()}
})
zoom.onclick=()=>zoom.close()
function current(){
 const active=chapters.findLastIndex(a=>a.getBoundingClientRect().top<=70)
 links.forEach((link,i)=>link.classList.toggle('active',i===Math.max(0,active)))
}
addEventListener('scroll',current)
current()
let hits=[]
search.oninput=()=>{
 const q=search.value.trim().toLowerCase()
 hits=[]
 chapters.forEach((a,i)=>{
   const match=!q||a.textContent.toLowerCase().includes(q)
   links[i].hidden=!match
   if(match) hits.push(i)
 })
 statusLine.textContent=q?'Глав найдено — '+hits.length:''
}
search.onkeydown=e=>{if(e.key==='Enter'&&hits.length) links[hits[0]].click()}
links.forEach((link,i)=>link.onclick=e=>{
 const q=search.value.trim().toLowerCase()
 if(!q)return
 const target=[...chapters[i].querySelectorAll('h1,h2,h3,p,li,tr,pre')].find(el=>el.textContent.toLowerCase().includes(q))
 if(target){e.preventDefault();history.pushState(null,'',link.hash);target.scrollIntoView();target.animate([{background:'#445e77'},{background:'transparent'}],1800)}
})
</script></html>`)
