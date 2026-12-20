param([switch]$LocalTheme,[string]$OutputName='Sloy.exe')
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try {
$fx="$env:windir\Microsoft.NET\Framework64\v4.0.30319"
if(!(Test-Path lib/DiscordRPC.dll) -or !(Test-Path lib/Newtonsoft.Json.dll) -or !(Test-Path WebView2Loader.dll) -or !(Test-Path lib/Microsoft.Web.WebView2.Core.dll) -or !(Test-Path lib/Microsoft.Web.WebView2.WinForms.dll)){
 nuget restore desktop\packages.config -PackagesDirectory packages -NonInteractive
 if($LASTEXITCODE){throw "NuGet restore failed"}
 New-Item -ItemType Directory -Path lib -Force | Out-Null
 $web='packages/Microsoft.Web.WebView2.1.0.4402.50'
 Copy-Item "$web/lib/net462/Microsoft.Web.WebView2.Core.dll","$web/lib/net462/Microsoft.Web.WebView2.WinForms.dll","packages/DiscordRichPresence.1.6.1.70/lib/net45/DiscordRPC.dll","packages/Newtonsoft.Json.13.0.3/lib/net45/Newtonsoft.Json.dll" lib
 Copy-Item "$web/build/native/x64/WebView2Loader.dll" .
}
$theme='desktop\theme.css'
if($LocalTheme){$theme='local\nevermiss.css'}
& "$fx\csc.exe" /nologo /codepage:65001 /platform:x64 /target:winexe "/out:$OutputName" /win32icon:assets\Olho-v2.ico /lib:lib /reference:DiscordRPC.dll /reference:Newtonsoft.Json.dll /resource:assets\Olho-v2-128.png,logo.png /resource:desktop\desktop.html,desktop.html "/resource:$theme,theme.css" /reference:Microsoft.Web.WebView2.Core.dll /reference:Microsoft.Web.WebView2.WinForms.dll /reference:System.Drawing.dll /reference:System.Web.Extensions.dll /reference:System.Windows.Forms.dll desktop\DesktopWeb.cs
if($LASTEXITCODE){throw "Build failed"}
Copy-Item desktop\app.config "$OutputName.config" -Force
}finally{Pop-Location}

