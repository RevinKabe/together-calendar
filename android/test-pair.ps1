param([ValidateSet("new","rediscover","return","network")][string]$Round='new',[int]$First=5582,[int]$Second=5584)
$ErrorActionPreference='Stop'
$root=(Resolve-Path .tools).Path
$env:ANDROID_USER_HOME="$root\emuhome"
$adb="$root\sdk\platform-tools\adb.exe"
$test='local.together.test/local.together.Smoke'
$roundId=[guid]::NewGuid().ToString()
function Start-PeerCheck([int]$Port,[string]$Role,[string]$Invite){
    $info=[Diagnostics.ProcessStartInfo]::new()
    $info.FileName=$adb
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.RedirectStandardOutput=$true
    foreach($part in @('-s',"emulator-$Port",'shell','am','instrument','-w','-e','round',$roundId,'-e','role',$Role)){
        $info.ArgumentList.Add($part)
    }
    if ($Invite){foreach($part in @('-e','fixture',$Invite)){$info.ArgumentList.Add($part)}}
    $info.ArgumentList.Add($test)
    return [Diagnostics.Process]::Start($info)
}
$firstPeer=Start-PeerCheck $First "host$Round" ''
$fixture=''
if($Round -eq 'new'){
    while($null -ne ($line=$firstPeer.StandardOutput.ReadLine())){
        if ($line -match '^INSTRUMENTATION_STATUS: fixture=([a-zA-Z0-9_=-]+)$'){$fixture=$Matches[1];break}
        if ($line -match 'pass=|failure=|Error|Exception|failed|INSTRUMENTATION_CODE') {Write-Output $line}
    }
    if(!$fixture){throw 'No test invite generated'}
}
$secondPeer=Start-PeerCheck $Second "client$Round" $fixture
$fixture=''
if($Round -eq 'network'){
    $ready=$false
    while($null -ne ($line=$secondPeer.StandardOutput.ReadLine())){
        if ($line -match 'pass=|failure=|Error|Exception|failed|INSTRUMENTATION_CODE') {Write-Output $line}
        if ($line -match 'pass=Ready for Wi-Fi loss'){$ready=$true;break}
    }
    if (!$ready){throw 'Test emulator not ready for Wi-Fi check'}
    try {
        & $adb -s "emulator-$Second" shell svc wifi disable
        Start-Sleep -Seconds 8
    } finally {
        & $adb -s "emulator-$Second" shell svc wifi enable
    }
}
$jobs=@($firstPeer,$secondPeer)
$reads=@($firstPeer.StandardOutput.ReadToEndAsync(),$secondPeer.StandardOutput.ReadToEndAsync())
$passed=$true
foreach($i in 0,1){
    if(!$jobs[$i].WaitForExit(115000)){throw 'Android test timeout'}
    $output=$reads[$i].Result
    Write-Output ($output -replace 'fixture=[^\r\n]+','fixture=omitted')
    if ($output -notmatch 'result=PASS'){$passed=$false}
}
if(!$passed){throw 'Android device check failed'}
