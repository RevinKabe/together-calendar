param([switch]$Tests,[switch]$CreateKey)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Set-Location $root
$build=Join-Path $PSScriptRoot 'build'
$tools=Join-Path $root '.tools/android-16'
$platform=Join-Path $root '.tools/android-36/android.jar'
if($env:TOGETHER_BUILD_TOOLS){$tools=$env:TOGETHER_BUILD_TOOLS}
if($env:TOGETHER_PLATFORM){$platform=$env:TOGETHER_PLATFORM}
$signer=Join-Path $tools 'lib/apksigner.jar'
function Invoke-BuildTool([string]$Program,[string[]]$Arguments){
    & $Program @Arguments
    if($LASTEXITCODE -ne 0){throw "Build step failed: $Program ($LASTEXITCODE)"}
}
$signing=Join-Path $root '.tools/together-signing'
$key=Join-Path $signing 'together.p12'
$secret=Join-Path $signing 'windows-protected.txt'
if($CreateKey){
    if((Test-Path $key) -or (Test-Path $secret)){throw 'Refusing to overwrite an existing signing identity.'}
    New-Item -ItemType Directory -Force -Path $signing | Out-Null
    $random=[byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Fill($random)
    $pw=ConvertTo-SecureString -String ([Convert]::ToBase64String($random)) -AsPlainText -Force
    ConvertFrom-SecureString $pw | Set-Content -LiteralPath $secret
}
$protected=Get-Content -LiteralPath $secret | ConvertTo-SecureString
$env:TOGETHER_KEY_PASS=[Net.NetworkCredential]::new('',$protected).Password
try {
    if($CreateKey){
        Invoke-BuildTool keytool @('-genkeypair','-keystore',$key,'-alias','together','-storetype','PKCS12','-storepass:env','TOGETHER_KEY_PASS','-dname','CN=Together Android','-keyalg','RSA','-keysize','3072','-validity','10000')
    }
    function Build-AndroidPackage([string]$Name,[string]$Manifest,[string]$Source,[bool]$App){
        $dir=Join-Path $build ([guid]::NewGuid().ToString())
        $classes=Join-Path $dir 'classes'
        $dex=Join-Path $dir 'dex'
        New-Item -ItemType Directory -Force -Path $classes,$dex | Out-Null
        $options=@('link','--manifest',$Manifest,'-I',$platform,'-o',"$dir/unsigned.apk",'--java',"$dir/generated")
        if($App){
            New-Item -ItemType Directory -Force -Path "$dir/assets","$dir/res" | Out-Null
            Copy-Item android/res/* -Destination "$dir/res" -Recurse
            Copy-Item site/nearby/icon-192.png -Destination "$dir/res/drawable/icon.png"
            Copy-Item site/nearby -Destination "$dir/assets/nearby" -Recurse
            Copy-Item site/index.html -Destination "$dir/assets/index.html"
            Invoke-BuildTool "$tools/aapt2.exe" @('compile','--dir',"$dir/res",'-o',"$dir/res.zip")
            $options+=@("$dir/res.zip")
        }
        Invoke-BuildTool "$tools/aapt2.exe" $options
        $src=@(Get-ChildItem -Path $Source -Filter '*.java' -Recurse | ForEach-Object FullName)
        if($App){$src+=@(Get-ChildItem "$dir/generated" -Filter '*.java' -Recurse | ForEach-Object FullName)}
        $cp=$platform
        if(!$App){$cp+=";$build/app-classes.jar"}
        Invoke-BuildTool javac (@('--release','11','-encoding','UTF-8','-classpath',$cp,'-d',$classes)+$src)
        Invoke-BuildTool jar @('cf',"$dir/classes.jar",'-C',$classes,'.')
        if($App){Copy-Item "$dir/classes.jar" -Destination "$build/app-classes.jar" -Force}
        $d8=@('-cp',"$tools/lib/d8.jar",'com.android.tools.r8.D8','--release','--min-api','29','--lib',$platform,'--output',$dex,"$dir/classes.jar")
        if(!$App){$d8+=@('--classpath',"$build/app-classes.jar")}
        Invoke-BuildTool java $d8
        $entries=@('uf',"$dir/unsigned.apk",'-C',$dex,'classes.dex')
        if($App){$entries+=@('-C',$dir,'assets')}
        Invoke-BuildTool jar $entries
        Invoke-BuildTool "$tools/zipalign.exe" @('-f','4',"$dir/unsigned.apk","$dir/aligned.apk")
        $apk="$build/$Name.apk"
        Invoke-BuildTool java @('-jar',$signer,'sign','--ks',$key,'--ks-key-alias','together','--ks-pass','env:TOGETHER_KEY_PASS','--v4-signing-enabled','false','--out',$apk,"$dir/aligned.apk")
        Invoke-BuildTool java @('-jar',$signer,'verify','--verbose','--print-certs',$apk)
    }
    Build-AndroidPackage 'Together' 'android/AndroidManifest.xml' 'android/src' $true
    if ($Tests) { Build-AndroidPackage 'Checks' 'android/test/AndroidManifest.xml' 'android/test' $false }
} finally { Remove-Item Env:TOGETHER_KEY_PASS -ErrorAction SilentlyContinue }
