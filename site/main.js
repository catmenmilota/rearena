const tabs=document.querySelectorAll('.tabs button')
tabs.forEach((tab,i)=>tab.addEventListener('click',()=>{
 tabs.forEach(b=>b.setAttribute('aria-pressed',String(tab===b)))
 document.querySelectorAll('.screen').forEach((el,k)=>el.hidden=k!==i)
 document.querySelector('.tabs span').textContent='0'+(i+1)+' / 03'
}))
const menu=document.querySelector('.lang')
document.addEventListener('click',e=>{if(!menu.contains(e.target))menu.open=false})
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.open){menu.open=false;menu.querySelector('summary').focus()}})

// The direct links remain valid without scripts, GitHub API access or a rebuild.
fetch('https://api.github.com/repos/catmenmilota/rearena/releases/latest',{
 cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6000)
}).then(r=>r.ok?r.json():null).then(release=>{
 if(!release||release.draft||release.prerelease||!/^v?\d+(?:\.\d+){1,3}$/.test(release.tag_name))return
 document.querySelector('#version').textContent=release.tag_name
 const metadata=document.querySelector('script[type="application/ld+json"]')
 const schema=JSON.parse(metadata.textContent)
 schema.softwareVersion=release.tag_name.replace(/^v/,'')
 metadata.textContent=JSON.stringify(schema)
}).catch(()=>{})
