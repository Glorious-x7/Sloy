Add-Type -AssemblyName PresentationCore,WindowsBase
[xml]$svg=Get-Content -Raw "$PSScriptRoot\Olho-v2.svg"
$icon=New-Object IO.BinaryWriter([IO.File]::Create("$PSScriptRoot\Olho-v2.ico"))
$sizes=16,24,32,48,64,128,256
$icon.Write([uint16]0);$icon.Write([uint16]1);$icon.Write([uint16]$sizes.Count)
$offset=6+16*$sizes.Count
$all=@()
foreach($n in $sizes+1024){
 $vis=New-Object Windows.Media.DrawingVisual
 $dc=$vis.RenderOpen()
 $dc.PushTransform([Windows.Media.ScaleTransform]::new($n/128,$n/128))
 $dc.DrawRoundedRectangle([Windows.Media.Brush]'#050506',$null,[Windows.Rect]::new(0,0,128,128),28,28)
 foreach($shape in $svg.svg.path){$dc.DrawGeometry([Windows.Media.Brush]$shape.fill,$null,[Windows.Media.Geometry]::Parse($shape.d))}
 $dc.Pop();$dc.Close()
 $bmp=[Windows.Media.Imaging.RenderTargetBitmap]::new($n,$n,96,96,[Windows.Media.PixelFormats]::Pbgra32);$bmp.Render($vis)
 $enc=New-Object Windows.Media.Imaging.PngBitmapEncoder
 $enc.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp));$stream=New-Object IO.MemoryStream;$enc.Save($stream)
 $bytes=$stream.ToArray();$stream.Dispose();if($n -in 64,128,256){[IO.File]::WriteAllBytes("$PSScriptRoot\Olho-v2-$n.png",$bytes)}
 if($n -eq 1024){[IO.File]::WriteAllBytes("$PSScriptRoot\Olho-v2.png",$bytes);continue}
 $all+=,$bytes
 $icon.Write([byte]($n%256));$icon.Write([byte]($n%256));$icon.Write([uint16]0);$icon.Write([uint16]1);$icon.Write([uint16]32);$icon.Write([int]$bytes.Length);$icon.Write([int]$offset);$offset+=$bytes.Length
}
foreach($b in $all){$icon.Write([byte[]]$b)}
$icon.Close()

