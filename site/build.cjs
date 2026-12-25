const fs=require('node:fs'),path=require('node:path')
const out=path.join(__dirname,'public')
const langs={en:'English',ru:'Русский',es:'Español',fr:'Français',zh:'中文',ar:'العربية'}
const repo='https://github.com/catmenmilota/rearena'
const base=new URL(process.env.SITE_URL||'https://catmenmilota.github.io/rearena/').href.replace(/\/?$/,'/')
const release=repo+'/releases/latest/download/'
const targets=[['Resolume Arena','https://resolume.com/support/en/advanced-output'],['Adobe Premiere','https://www.adobe.com/products/premiere.html'],['OBS Studio','https://obsproject.com/']]
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const emit=(name,s)=>{const f=path.join(out,name);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,s)}
const url=l=>l==='en'?'':l+'/'
const linkset={...langs,'x-default':'English'}
const links=Object.keys(linkset).map(l=>[l,base+url(l==='x-default'?'en':l)])
const prefix='<svg viewBox="0 0 42 28" aria-hidden="true"><path fill="currentColor" d="M0 28 11 0h8L8 28zm11 0L22 0h8L19 28zm11 0L33 0h9L31 28z"/></svg>'
const screens=['editor','scene','show']
for(const l in langs){
const d=JSON.parse(fs.readFileSync(path.join(__dirname,'copy',l+'.json'),'utf8').replace(/^\uFEFF/,''))
const rel=l==='en'?'':'../',page=base+url(l)
const image=name=>name+'.png'
const json={'@context':'https://schema.org','@type':'SoftwareApplication',name:'ReArena Studio',description:d.description,operatingSystem:'Windows x64',applicationCategory:'MultimediaApplication',url:page,downloadUrl:release+'ReArena-Setup-x64.exe',screenshot:screens.map(n=>page+n+'.png'),inLanguage:Object.keys(langs),license:'https://www.apache.org/licenses/LICENSE-2.0',offers:{'@type':'Offer',price:0,priceCurrency:'USD'}}
const downloads=`<div class="buttons"><a class="cta" href="${release}ReArena-Setup-x64.exe"><span>↓</span> ${d.installer}</a><a class="zip" href="${release}ReArena-Portable-x64.zip">${d.portable} ↓</a></div>`
emit(url(l)+'index.html',`<!doctype html>
<html lang="${l}" dir="${l==='ar'?'rtl':'ltr'}"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(d.title)}</title><meta name="description" content="${esc(d.description)}">
<link rel="canonical" href="${page}">
${links.map(([k,u])=>`<link rel="alternate" hreflang="${k}" href="${u}">`).join('\n')}
<meta property="og:type" content="website"><meta property="og:url" content="${page}"><meta property="og:title" content="${esc(d.title)}"><meta property="og:description" content="${esc(d.description)}"><meta property="og:image" content="${page}editor.png"><meta property="og:image:alt" content="${esc(d.alt[0])}"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#111214"><link rel="icon" href="${rel}mark.svg"><link rel="stylesheet" href="${rel}main.css"><script defer src="${rel}main.js"></script>
<script type="application/ld+json">${JSON.stringify(json).replaceAll('<','\\u003c')}</script></head>
<body><a class="skip" href="#main">${d.skip}</a>
<header><div class="wrap bar"><a class="brand" dir="ltr" href="#main">${prefix}ReArena</a>
<nav><a href="#features">${d.features}</a><a href="#compare">${d.compare}</a><a href="#faq">FAQ</a></nav>
<details class="lang"><summary aria-label="${d.language}">${l.toUpperCase()} ▾</summary><div>${Object.entries(langs).map(([v,n])=>`<a lang="${v}" hreflang="${v}" href="${rel+url(v)}index.html"${v===l?' aria-current="page"':''}>${n}</a>`).join('')}</div></details><a class="small" href="#download">${d.download} ↓</a></div></header>
<main id="main"><div class="wrap hero">
<div class="copy"><div class="meta" dir="ltr"><i></i> REARENA STUDIO / <a id="version" href="${repo}/releases/latest">GitHub ↗</a></div>
<h1>${d.hero[0]}<br><em>${d.hero[1]}</em></h1>
<p>${d.lead}</p>${downloads}<small dir="ltr">WINDOWS x64 &nbsp; / &nbsp; RUST + WGPU &nbsp; / &nbsp; APACHE 2.0</small></div>
<div class="rack">
<div class="tabs">${screens.map((s,i)=>`<button data-index="${i}" aria-pressed="${i===0}">${[d.editor,d.stage,d.show][i]}</button>`).join('')}<span dir="ltr">01 / 03</span></div>
${screens.map((s,i)=>`<a class="screen" href="${image(s)}" ${i?'hidden':''}><img width="1600" height="950" alt="${esc(d.alt[i])}" src="${image(s)}" ${i?'loading="lazy"':'fetchpriority="high"'}><b>↗</b></a>`).join('')}
<div class="ruler" aria-hidden="true" dir="ltr"><span>00:00:00</span><span>00:00:05</span><span>00:00:10</span></div>
</div></div>
<section class="wrap" id="features"><h2><sup>01</sup>${d.workflow}</h2><div class="cards">${d.cards.map(([name,body],i)=>`<article><div class="symbol" aria-hidden="true">${['▥','◇','◩','⌁'][i]}</div><h3>${name}</h3><p>${body}</p></article>`).join('')}</div></section>
<section class="wrap" id="compare"><h2><sup>02</sup>${d.comparison}</h2><p>${d.intro}</p>
<table><thead><tr><th>${d.task}</th><th>${d.tool}</th><th>${d.approach}</th></tr></thead><tbody>${d.rows.map(([task,body],i)=>`<tr><th scope="row">${task}</th><td><a href="${targets[i][1]}" title="${d.sources}">${targets[i][0]} ↗</a></td><td>${body}</td></tr>`).join('')}</tbody></table></section>
<section class="wrap" id="faq"><h2><sup>03</sup>${d.faq}</h2>${d.questions.map(([q,a])=>`<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</section>
<section id="download"><div class="wrap"><h2>${d.get}</h2>${downloads}<p>${d.note}</p><a href="${release}SHA256SUMS.txt">${d.checksums}</a></div></section>
</main><footer class="wrap"><strong dir="ltr">/// ReArena</strong><a href="${rel}Guide.html" hreflang="ru">${d.guide} (RU)</a><a href="${repo}">GitHub ↗</a><a href="${repo}/blob/main/LICENSE">Apache 2.0</a></footer>
</body></html>`)
}
for(const l in langs)for(const f of screens)fs.copyFileSync(path.join(__dirname,'screens/'+l,f+'.png'),path.join(out,url(l),f+'.png'))
for(const f of ['Guide.html'])fs.copyFileSync(path.join(__dirname,f),path.join(out,f))
for(const f of ['main.css','main.js'])fs.copyFileSync(path.join(__dirname,f),path.join(out,f))
emit('mark.svg',prefix.replace('<svg','<svg xmlns="http://www.w3.org/2000/svg"').replace('currentColor','#a1fc49'))
emit('robots.txt','User-agent: *\nAllow: /\nSitemap: '+base+'sitemap.xml\n')
emit('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'+Object.keys(langs).map(l=>'<url><loc>'+base+url(l)+'</loc>'+links.map(([k,u])=>'<xhtml:link rel="alternate" hreflang="'+k+'" href="'+u+'"/>').join('')+'</url>').join('')+'</urlset>')
emit('.nojekyll','')
