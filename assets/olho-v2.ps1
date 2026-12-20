Add-Type -AssemblyName PresentationCore,WindowsBase
$font=[Windows.Media.Typeface]::new('Consolas Bold')
$inv=[Globalization.CultureInfo]::InvariantCulture
$svg=[Text.StringBuilder]::new()
[void]$svg.AppendLine('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#050506"/>')
function PlaceGlyph([string]$char,[double]$x,[double]$y,[double]$height,[double]$width,[string]$color,[double]$angle=0){
 if($char -eq '!'){$width*=0.43}
 $ft=[Windows.Media.FormattedText]::new($char,$inv,[Windows.FlowDirection]::LeftToRight,$font,24,[Windows.Media.Brushes]::White)
 $geo=$ft.BuildGeometry([Windows.Point]::new(0,0))
 $b=$geo.Bounds
 $m=[Windows.Media.Matrix]::Identity
 $m.Translate(-$b.X-$b.Width/2,-$b.Y-$b.Height/2)
 $m.Scale($width/$b.Width,$height/$b.Height)
 $m.Rotate($angle)
 $m.Translate($x,$y)
 $geo.Transform=[Windows.Media.MatrixTransform]::new($m)
 $data=[Windows.Media.PathGeometry]::CreateFromGeometry($geo.GetOutlinedPathGeometry(0.035,[Windows.Media.ToleranceType]::Absolute)).ToString($inv)
 [void]$svg.AppendLine('<path fill="'+$color+'" d="'+$data+'"/>')
}
$upper='<+%&$#8MW#WM8#$&%+>'
$lower='({$%+*#8&8#*+%$})'
for($i=-9;$i -le 9;$i++){
 $t=$i/9;$a=[math]::Abs($t);$x=64+6*$i
 PlaceGlyph $upper[$i+9] $x (39+26*[math]::Pow($a,1.7)) (10-2*$a) 5.55 '#ffffff' (29*$t)
 if($a -lt 1){PlaceGlyph $lower[$i+8] $x (91-26*$a*$a) (6.7+0.5*$a) 5.1 '#e5e5e9' (-32*$t)}
}
$ring='X%#*&$8+X%#*&$8+'
for($i=0;$i -lt 16;$i++){
 $t=2*[math]::PI*$i/16
 PlaceGlyph $ring[$i] (64+16*[math]::Cos($t)) (65+16*[math]::Sin($t)) 7.5 5.35 '#ffffff' (90+360*$i/16)
 PlaceGlyph '|' (64+10*[math]::Cos($t)) (65+10*[math]::Sin($t)) (2.7+($i%2)) 1.15 '#aaaaaf' (90+360*$i/16)
}
PlaceGlyph '@' 64 65 9 9 '#ffffff'
$ridge='/:~+=^*#*^=+~:\'
for($j=-7;$j -le 7;$j++){
 $u=$j/7
 PlaceGlyph $ridge[$j+7] (64+6.1*$j) (30+14*$u*$u) (2.6+2.6*[math]::Abs($u)) 4 '#9898a0' (28*$u)
}
foreach($side in @(-1,1)){
 $symbols=if($side -lt 0){'[{<'}else{']}> '}
 for($i=0;$i -lt 3;$i++){
  PlaceGlyph $symbols[$i] (64+$side*(24+7*$i)) 65 (22-5.7*$i) 4.8 '#cfcfd4'
 }
 PlaceGlyph ':' (64+44*$side) 65 5 1.9 '#929299'
}
[void]$svg.AppendLine('</svg>')
[IO.File]::WriteAllText("$PSScriptRoot\Olho-v2.svg",$svg.ToString())