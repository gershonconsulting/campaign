$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$sourceFile = Join-Path $PSScriptRoot 'BrowserBar.cs'
$outputFile = Join-Path $PSScriptRoot 'BrowserBar.exe'
& $compiler /nologo /target:winexe /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/out:$outputFile" $sourceFile
if ($LASTEXITCODE -ne 0) { throw 'Browser Bar compilation failed.' }
