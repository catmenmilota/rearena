const tabs=document.querySelectorAll('.tabs button')
tabs.forEach((tab,i)=>tab.addEventListener('click',()=>{
 tabs.forEach(b=>b.setAttribute('aria-pressed',String(tab===b)))
 document.querySelectorAll('.screen').forEach((el,k)=>el.hidden=k!==i)
 document.querySelector('.tabs span').textContent='0'+(i+1)+' / 03'
}))
const menu=document.querySelector('.lang')
document.addEventListener('click',e=>{if(!menu.contains(e.target))menu.open=false})
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&menu.open){menu.open=false;menu.querySelector('summary').focus()}})
