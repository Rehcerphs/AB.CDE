param([string]$OutputDirectory = (Join-Path $PSScriptRoot '../.agent-bridge-test/tray-build'), [switch]$Tests, [string]$Bundle)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Drawing
$root=Split-Path $PSScriptRoot
$OutputDirectory=[IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$icon=Join-Path $OutputDirectory 'AB.CDE.ico'
# Render the bridge mark from apps/dashboard/public/brand/abcde-icon.svg on a dark tile.
$bitmap=[Drawing.Bitmap]::new(64,64)
$g=[Drawing.Graphics]::FromImage($bitmap)
$g.SmoothingMode=[Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([Drawing.Color]::FromArgb(20,25,33))
$g.TranslateTransform(2,9)
$g.ScaleTransform(0.25,0.25)
function New-BridgePen([string]$hex,[int]$size) { [Drawing.Pen]::new([Drawing.ColorTranslator]::FromHtml($hex),$size) }
$g.DrawBezier((New-BridgePen '#00aaa5' 22),24,106,75,38,141,75,190,132)
$g.DrawBezier((New-BridgePen '#008fc9' 22),66,132,111,73,168,53,216,106)
$g.DrawLines((New-BridgePen '#438cff' 16),[Drawing.Point[]]@([Drawing.Point]::new(24,106),[Drawing.Point]::new(64,74),[Drawing.Point]::new(120,49),[Drawing.Point]::new(176,74),[Drawing.Point]::new(216,106)))
foreach($point in @(@(64,74),@(120,49),@(176,74))){$g.FillEllipse([Drawing.Brushes]::White,($point[0]-13),($point[1]-13),26,26)}
$g.FillEllipse([Drawing.Brushes]::Orange,202,92,28,28)
$g.FillEllipse([Drawing.Brushes]::Turquoise,10,92,28,28)
$g.Dispose()
$file=[IO.File]::Create($icon)
try { [Drawing.Icon]::FromHandle($bitmap.GetHicon()).Save($file) } finally {$file.Dispose();$bitmap.Dispose()}
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$refs=@('/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.IO.Compression.dll','/r:System.Web.Extensions.dll')
if ($Bundle) {
 $zip=(Resolve-Path -LiteralPath $Bundle).Path
 if((Get-FileHash -LiteralPath $zip).Hash -ne ((Get-Content -LiteralPath ($zip+'.sha256') -Raw) -split ' ')[0]){throw 'Wrong server digest'}
 $refs+="/resource:$zip,server.zip"
}
$sources=@("$root\apps\tray\Release.cs","$root\apps\tray\Server.cs","$root\apps\tray\Tray.cs")
& $compiler /nologo /codepage:65001 /optimize+ /target:winexe "/win32icon:$icon" "/out:$OutputDirectory\AB.CDE.Tray.exe" @refs @sources
if ($LASTEXITCODE) {throw 'Tray build failed'}
if ($Tests) {
 & $compiler /nologo /codepage:65001 /target:exe /main:AbCde.Checks "/out:$OutputDirectory\TrayChecks.exe" @refs @sources "$root\test\tray-checks.cs"
 if ($LASTEXITCODE) {throw 'Tray checks failed to compile'}
}
