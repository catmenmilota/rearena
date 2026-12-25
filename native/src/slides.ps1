# Embedded in the native executable. Paths arrive as data, never as commands.
$ErrorActionPreference='Stop'
$source=$env:REARENA_IMPORT_FILE
$destination=$env:REARENA_IMPORT_DIR
function slidePath($i){ Join-Path $destination ('{0:00000}.png' -f $i) }
function renderPdf {
 Add-Type -AssemblyName System.Runtime.WindowsRuntime
 $pdfType=[Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType=WindowsRuntime]
 $streamType=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
 $optionsType=[Windows.Data.Pdf.PdfPageRenderOptions,Windows.Data.Pdf,ContentType=WindowsRuntime]
 $async=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
 } | Select-Object -First 1
 function awaitResult($operation,$type){
  $task=$async.MakeGenericMethod($type).Invoke($null,@($operation))
  if(!$task.Wait(60000)){ throw 'Windows PDF timeout' }
  $task.Result
 }
 $file=[IO.File]::OpenRead($source)
 $random=[System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file)
 $doc=awaitResult ($pdfType::LoadFromStreamAsync($random)) $pdfType
 if($doc.PageCount -gt 1000){throw 'PDF exceeds 1000 pages'}
 for ($i=0;$i -lt $doc.PageCount;$i++){
  $page=$doc.GetPage($i)
  $stream=$streamType::new()
  try {
   $scale=3840/[Math]::Max($page.Size.Width,$page.Size.Height)
   $opt=$optionsType::new()
   $opt.DestinationWidth=[Math]::Max(1,[int]($scale*$page.Size.Width))
   $opt.DestinationHeight=[Math]::Max(1,[int]($scale*$page.Size.Height))
   $op=$page.RenderToStreamAsync($stream,$opt)
   $action=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
   } | Select-Object -First 1
   if(!$action.Invoke($null,@($op)).Wait(60000)){throw 'PDF page timeout'}
   $stream.Seek(0)
   $inputStream=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
   $out=[IO.File]::Create((slidePath $i))
   try {$inputStream.CopyTo($out)}finally{$out.Dispose()}
  } finally {$stream.Dispose();$page.Dispose()}
 }
 $random.Dispose()
 $file.Dispose()
}
if([IO.Path]::GetExtension($source) -eq '.pdf'){renderPdf;return}

# Static Open XML fallback for stations without Office. Parse only local ZIP parts.
# Never evaluate slide macros, embedded applications, hyperlinks or external URLs.
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Drawing
$zip=[IO.Compression.ZipFile]::OpenRead($source)
function xmlPart($path){
 $entry=$zip.GetEntry($path)
 if(!$entry){return}
 if($entry.Length -gt 16777216){throw 'Oversized XML part'}
 $stream=$entry.Open()
 $settings=[Xml.XmlReaderSettings]::new()
 $settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
 $settings.XmlResolver=$null
 $reader=[Xml.XmlReader]::Create($stream,$settings)
 try {
  $doc=[Xml.XmlDocument]::new()
  $doc.XmlResolver=$null
  $doc.Load($reader)
  $doc
 } finally {$reader.Dispose();$stream.Dispose()}
}
function colorOf($node,$fallback){
 if($node -and $node.srgbClr.val -match '^[0-9a-f]{6}$'){return [Drawing.ColorTranslator]::FromHtml('#'+$node.srgbClr.val)}
 $theme=@{bg1='FFFFFF';tx1='172033';dk1='151923';lt1='FFFFFF';accent1='365FA3';accent2='D67641';accent3='43AB75';accent4='855FB6';accent5='44B8D7';accent6='ECB347'}
 $c=$theme[[string]$node.schemeClr.val]
 if($c){return [Drawing.ColorTranslator]::FromHtml('#'+$c)}
 $fallback
}
function drawObject($s,$relations){
 $shape=$s.spPr
 $transform=$shape.xfrm
 $type=$s.nvSpPr.nvPr.ph.type
 if($transform){
  $x=[single]($scale*$transform.off.x)
  $y=[single]($scale*$transform.off.y)
  $w=[single]($scale*$transform.ext.cx)
  $h=[single]($scale*$transform.ext.cy)
 }else{
  $x=[single]($width*.07);$w=[single]($width*.86)
  $title=$type -in 'title','ctrTitle'
  $y=[single]$(if($type -eq 'ctrTitle'){$height*.32}elseif($title){$height*.06}elseif($type -eq 'subTitle'){$height*.58}else{$height*.26})
  $h=[single]$(if($title){$height*.18}else{$height*.6})
 }
 if($w -le 0 -or $h -le 0){return}
 $rect=[Drawing.RectangleF]::new($x,$y,$w,$h)
 if($shape.solidFill){
  $brush=[Drawing.SolidBrush]::new((colorOf $shape.solidFill ([Drawing.Color]::LightGray)))
  if($shape.prstGeom.prst -eq 'ellipse'){$g.FillEllipse($brush,$rect)}else{$g.FillRectangle($brush,$rect)}
  $brush.Dispose()
 }
 if($s.LocalName -eq 'pic'){
  $ref=$s.blipFill.blip.GetAttribute('r:embed')
  $target=$relations[$ref]
  if($target -match '^(?:\.\./|/ppt/)media/([a-z0-9_.-]+\.(?:png|jpe?g|gif|bmp|tiff?))$'){
   $item=$zip.GetEntry('ppt/media/'+$Matches[1])
   if($item -and $item.Length -lt 67108864){
    $mem=[IO.MemoryStream]::new()
    $stream=$item.Open()
    try {
     $stream.CopyTo($mem);$mem.Position=0
     $img=[Drawing.Image]::FromStream($mem)
     try{$g.DrawImage($img,$rect)}finally{$img.Dispose()}
    }finally{$stream.Dispose();$mem.Dispose()}
   }
  }
 }
 if(!$s.txBody){return}
 $format=[Drawing.StringFormat]::new()
 foreach($p in $s.txBody.p){
  $runs=@($p.r)
  $text=($runs | ForEach-Object {$_.t}) -join ''
  $style=$runs[0].rPr
  $size=if($style.sz){[double]$style.sz/100}elseif($type -in 'title','ctrTitle'){38}else{22}
  $fontName=if($style.latin.typeface){[string]$style.latin.typeface}else{'Segoe UI'}
  $fontStyle=if($style.b -eq '1' -or $type -in 'title','ctrTitle'){[Drawing.FontStyle]::Bold}else{[Drawing.FontStyle]::Regular}
  $font=[Drawing.Font]::new($fontName,[single][Math]::Min(800,[Math]::Max(1,$size*12700*$scale)),$fontStyle,[Drawing.GraphicsUnit]::Pixel)
  $brush=[Drawing.SolidBrush]::new((colorOf $style.solidFill ([Drawing.Color]::FromArgb(24,28,40))))
  $format.Alignment=if($p.pPr.algn -eq 'ctr' -or $type -in 'ctrTitle','subTitle'){'Center'}elseif($p.pPr.algn -eq 'r'){'Far'}else{'Near'}
  $rect.Y=$y
  $g.DrawString($text,$font,$brush,$rect,$format)
  $y+=[Math]::Max($font.GetHeight(),$g.MeasureString($text,$font,[int]$w).Height)
  $font.Dispose();$brush.Dispose()
 }
 $format.Dispose()
}
try {
 $pres=(xmlPart 'ppt/presentation.xml').presentation
 if(!$pres){throw 'Missing presentation'}
 $ordered=@{}
 foreach($rel in (xmlPart 'ppt/_rels/presentation.xml.rels').Relationships.Relationship){$ordered[$rel.Id]=$rel.Target}
 $cx=[double]$pres.sldSz.cx;$cy=[double]$pres.sldSz.cy
 if($cx -le 0 -or $cy -le 0){$cx=12192000;$cy=6858000}
 $scale=3840/[Math]::Max($cx,$cy)
 $width=[Math]::Max(1,[int]($cx*$scale));$height=[Math]::Max(1,[int]($cy*$scale))
 $i=0
 foreach($slideId in $pres.sldIdLst.sldId){
  $ref=$slideId.GetAttribute('r:id')
  if($ordered[$ref] -notmatch '^(?:/ppt/)?slides/(slide[0-9]+\.xml)$'){throw 'Invalid slide reference'}
  $name=$Matches[1]
  $slide=(xmlPart "ppt/slides/$name").sld.cSld
  if(!$slide){throw 'Missing slide'}
  if($i -ge 1000){throw 'Presentation exceeds 1000 slides'}
  $relations=@{}
  foreach($rel in (xmlPart "ppt/slides/_rels/$name.rels").Relationships.Relationship){
   if($rel -and $rel.TargetMode -ne 'External'){$relations[$rel.Id]=$rel.Target}
  }
  $bmp=[Drawing.Bitmap]::new($width,$height)
  $g=[Drawing.Graphics]::FromImage($bmp)
  try {
   $g.SmoothingMode='AntiAlias';$g.TextRenderingHint='AntiAliasGridFit'
   $g.InterpolationMode='HighQualityBicubic';$g.PixelOffsetMode='HighQuality'
   $g.Clear((colorOf $slide.bg.bgPr.solidFill ([Drawing.Color]::White)))
   foreach($s in $slide.spTree.ChildNodes){
    if($s.LocalName -in 'pic','sp'){drawObject $s $relations}
   }
   $bmp.Save((slidePath $i),[Drawing.Imaging.ImageFormat]::Png)
  }finally{$g.Dispose();$bmp.Dispose()}
  $i++
 }
}finally{$zip.Dispose()}
