// Offline inventory for the packaged app. Run after building both Rust targets.
const fs=require('node:fs')
const path=require('node:path')
const root=path.resolve(__dirname,'..')
const dest=path.join(process.argv[2]||path.join(root,'dist','0.4.2','ReArena'),'ThirdPartyNotices.txt')
const read=p=>fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
const localCache=path.join(root,'.tools','cargo')
const registry=path.join(fs.existsSync(localCache)?localCache:process.env.CARGO_HOME||path.join(require('os').homedir(),'.cargo'),'registry','src')
const sources=fs.readdirSync(registry,{withFileTypes:true}).filter(d=>d.isDirectory())
  .map(d=>path.join(registry,d.name)).sort()
const packages=new Map()
for(const lock of ['Cargo.lock','native/Cargo.lock']){
 for(const block of read(path.join(root,lock)).split(/^\[\[package\]\]$/m)){
  if(!/^source = "registry\+/m.test(block))continue
  const name=block.match(/^name = "([^"]+)"$/m)?.[1]
  const version=block.match(/^version = "([^"]+)"$/m)?.[1]
  if(!name||!version)throw Error('Malformed package in '+lock)
  const key=name+'-'+version
  packages.set(key,{name,version,key,url:'https://crates.io/crates/'+name+'/'+version})
 }
}
const documents=new Map(),local=[],missing=[]
function record(pkg,label,content){
 const text=content.trim()
 if(!text)return
 if(!documents.has(text))documents.set(text,{id:'L'+String(documents.size+1).padStart(3,'0'),labels:[]})
 const item=documents.get(text)
 item.labels.push(pkg.key+' / '+label)
 pkg.refs.add(item.id)
}
for(const key of [...packages.keys()].sort()){
 const pkg=packages.get(key)
 const dir=sources.map(src=>path.join(src,key)).find(p=>fs.existsSync(path.join(p,'Cargo.toml')))
 if(!dir){missing.push(pkg);continue}
 local.push(pkg)
 pkg.dir=dir
 pkg.refs=new Set()
 const metadata=read(path.join(dir,'Cargo.toml'))
 pkg.license=metadata.match(/^license = "([^"]+)"$/m)?.[1]
 const explicitFile=metadata.match(/^license-file = "([^"]+)"$/m)?.[1]
 if(!pkg.license&&!explicitFile)throw Error('No license metadata: '+key)
 pkg.repository=metadata.match(/^repository = "([^"]+)"$/m)?.[1]
 const names=fs.readdirSync(dir,{withFileTypes:true}).filter(file=>file.isFile()&&
  /^(?:licen[cs]e|copying|copyright|notice|unlicen[cs]e|patents?|third[-_]party)/i.test(file.name)).map(file=>file.name)
 if(explicitFile&&!names.includes(explicitFile))names.push(explicitFile)
 // This crate also ships a vendored implementation with a separate license.
 if(pkg.name==='tracing-core'&&fs.existsSync(path.join(dir,'src/spin/LICENSE')))names.push('src/spin/LICENSE')
 for(const name of names.sort())record(pkg,name,read(path.join(dir,name)))
}
const wgpu=local.find(pkg=>pkg.name==='wgpu')
if(!wgpu)throw Error('Build the Windows and WebAssembly targets with the project Cargo cache first')
const apache=read(path.join(wgpu.dir,'LICENSE.APACHE'))
const mit=read(path.join(wgpu.dir,'LICENSE.MIT'))
const fallback=[]
for(const pkg of local){
 if(pkg.refs.size)continue
 fallback.push(pkg)
 // Do not assign another project's copyright to an unlabelled crate.
 if(pkg.name==='epaint_default_fonts'){
  record(pkg,'Apache-2.0 (standard text)',apache)
  for(const name of ['emoji-icon-font-mit-license.txt','Hack-Regular.txt','OFL.txt','UFL.txt']){
   record(pkg,'fonts/'+name,read(path.join(pkg.dir,'fonts',name)))
  }
 }else if(pkg.license.split(/ OR |\//).includes('Apache-2.0')){
  record(pkg,'Apache-2.0 (standard text)',apache)
 }else if(['CC0-1.0','BSL-1.0'].includes(pkg.license)){
  record(pkg,pkg.license+' (standard text)',read(path.join(__dirname,pkg.license+'.txt')))
 }else if(pkg.license==='MIT'){
  const start=mit.indexOf('Permission is hereby granted')
  if(start<0)throw Error('MIT permission text not found')
  record(pkg,'MIT (standard terms only)',mit.slice(start))
 }else throw Error('Missing local text for '+pkg.key+' '+pkg.license)
 const vcs=path.join(pkg.dir,'.cargo_vcs_info.json')
 if(pkg.repository?.startsWith('https://github.com/')&&fs.existsSync(vcs)){
  const revision=JSON.parse(read(vcs)).git?.sha1
  if(revision)pkg.repository+='/tree/'+revision
 }
}
const separator='='.repeat(78)
const lines=[
 'ReArena Studio 0.4.2 — Third-party notices','',
 read(path.join(__dirname,'ffmpeg-notice.txt')).trim(),
 'See ffmpeg/LICENSE.txt and ffmpeg/configuration.txt in this distribution.','',
 'Rust dependency inventory','',
 'Sources: Cargo.lock and native/Cargo.lock. The inventory includes build tools',
 'and platform-dependent entries. Inclusion does not imply runtime linkage.',
 'License expressions below are taken from the local crate manifests. The IDs',
 'refer to the collected license and attribution texts at the end of this file.',
 'Where a crate archive contains no standalone notice, standard terms are',
 'identified explicitly and a link to the upstream repository is provided.',
 '',separator,'LOCAL CRATE ARCHIVES ('+local.length+')',''
]
for(const pkg of local){
 lines.push(pkg.name+' '+pkg.version+'  |  '+(pkg.license||'license-file')+'  |  '+[...pkg.refs].join(', '),'  '+pkg.url)
 if(fallback.includes(pkg)&&pkg.repository)lines.push('  Upstream: '+pkg.repository)
}
if(missing.length){
 lines.push('',separator,'OTHER LOCKFILE ENTRIES ('+missing.length+')','',
  'These packages do not have a source directory in the local build cache.',
  'Their exact versions are listed for reference, including other targets.','')
 for(const pkg of missing)lines.push(pkg.name+' '+pkg.version+'  '+pkg.url)
}
lines.push('',separator,'LICENSE TEXTS AND ATTRIBUTIONS')
for(const [text,doc] of documents){
 lines.push('',separator,doc.id,...doc.labels,'',text)
}
fs.mkdirSync(path.dirname(dest),{recursive:true})
fs.writeFileSync(dest,'\uFEFF'+lines.join('\n').replaceAll('\n','\r\n')+'\r\n','utf8')
console.log('ThirdPartyNotices.txt:',local.length,'local packages,',fallback.length,
 'with shared terms,',missing.length,'other lock entries,',documents.size,'unique texts')
