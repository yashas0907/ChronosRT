<#
.SYNOPSIS
  ChronosRT helper: build/boot a QNX 8.0 VirtualBox VM with mkqnximage, deploy the
  agent, run it ON QNX, and fetch the genuine output with provenance.

.DESCRIPTION
  Windows PowerShell 5.1 compatible. Requires:
    - QNX SDP 8.0 at $env:USERPROFILE\qnx800 (or -QnxBase)
    - Oracle VirtualBox (VBoxManage) for 'image'/'up'/'down'
    - Windows OpenSSH client (ssh/scp)
  Everything it creates lives under <repo>\vm (git-ignored) and <repo>\runs.
  It never touches ~/.ssh: a project key and a project known_hosts file are used.

.EXAMPLE
  .\scripts\qnx-vm.ps1 doctor         # inspect host tools, QNX SDP, VM and target (changes nothing)
  .\scripts\qnx-vm.ps1 keygen         # once: project SSH key (vm\keys)
  .\scripts\qnx-vm.ps1 image          # build + register the VirtualBox image
  .\scripts\qnx-vm.ps1 up             # boot headless
  .\scripts\qnx-vm.ps1 ip             # print VM IP (mkqnximage --getip)
  .\scripts\qnx-vm.ps1 build-agent    # cross-compile agent for x86_64
  .\scripts\qnx-vm.ps1 deploy         # scp chronos-agent + test_core to /data/chronosrt
  .\scripts\qnx-vm.ps1 info           # uname/pidin info from QNX (saved to runs\)
  .\scripts\qnx-vm.ps1 test           # run test_core ON QNX (output saved to runs\)
  .\scripts\qnx-vm.ps1 bench -Label baseline -AgentArgs '--workload=cpu --param=20000'
  .\scripts\qnx-vm.ps1 suite -Tag v4  # test_core, then baseline / baseline-repeat / candidate benches
  .\scripts\qnx-vm.ps1 demo           # load runs\ into data\demo.db for the dashboard
  .\scripts\qnx-vm.ps1 down
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('doctor', 'keygen', 'image', 'up', 'ip', 'down', 'build-agent', 'deploy', 'info', 'test', 'bench', 'suite', 'demo', 'ssh')]
    [string]$Command,
    [string]$Label = 'run',
    [string]$AgentArgs = '--engine=pulse --workload=cpu --param=20000 --period-us=1000 --deadline-us=1000 --iterations=5000 --warmup=100 --priority=50',
    [ValidateSet('vm', 'hw')]
    [string]$Environment = 'vm',
    [string]$Ip = '',
    [string]$QnxBase = "$env:USERPROFILE\qnx800",
    [string]$Hostname = 'chronos-qnx',
    [string]$Tag = 'v4'
)

$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent $PSScriptRoot
$VmDir = Join-Path $Repo 'vm\qnx-vbox'
$KeyDir = Join-Path $Repo 'vm\keys'
$Key = Join-Path $KeyDir 'chronos_ed25519'
$KnownHosts = Join-Path $Repo 'vm\known_hosts'
$RunsDir = Join-Path $Repo 'runs'
$TargetDir = '/data/chronosrt'
$EnvBat = Join-Path $QnxBase 'qnxsdp-env.bat'

function Invoke-Qnx([string]$cmdline, [string]$workdir) {
    if (-not (Test-Path $EnvBat)) { throw "QNX SDP env script not found: $EnvBat" }
    cmd /c "call `"$EnvBat`" >nul && cd /d `"$workdir`" && $cmdline"
    if ($LASTEXITCODE -ne 0) { throw "command failed ($LASTEXITCODE): $cmdline" }
}

function Get-VmIp {
    if ($Ip) { return $Ip }
    $out = cmd /c "call `"$EnvBat`" >nul && cd /d `"$VmDir`" && mkqnximage --getip 2>nul"
    $addr = ($out | Select-String -Pattern '^\s*(\d{1,3}(\.\d{1,3}){3})\s*$' | Select-Object -First 1)
    if (-not $addr) { throw "could not determine VM IP (is it running? try: .\scripts\qnx-vm.ps1 ip, or pass -Ip)" }
    return $addr.Matches[0].Groups[1].Value
}

function Get-SshOpts {
    if (-not (Test-Path $Key)) { throw "project key missing; run: .\scripts\qnx-vm.ps1 keygen" }
    # QNX 8.0 sshd (mkqnximage image) offers only aes*-ctr ciphers. With Windows OpenSSH 9.5
    # the default negotiated MAC produced "Corrupted MAC on input" against the VirtualBox VM
    # (observed 2026-12-06); aes128-ctr + hmac-sha2-256 works, so pin them.
    return @('-i', $Key, '-o', "UserKnownHostsFile=$KnownHosts", '-o', 'StrictHostKeyChecking=accept-new',
             '-o', 'ConnectTimeout=10', '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR',
             '-c', 'aes128-ctr', '-o', 'MACs=hmac-sha2-256')
}

function Assert-Native([string]$what) {
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" }
}

function Invoke-Target([string]$remote) {
    $o = Get-SshOpts
    $target = "root@$(Get-VmIp)"
    & ssh @o $target $remote | Out-Host   # keep remote stdout out of the return value
    return $LASTEXITCODE
}

$AgentBin = Join-Path $Repo 'agent\build\x86_64\chronos-agent'

function Get-LocalAgentSha {
    if (-not (Test-Path $AgentBin)) { throw "missing $AgentBin; run build-agent" }
    return (Get-FileHash $AgentBin -Algorithm SHA256).Hash.ToLower()
}

function Get-TargetAgentSha {
    # SHA256 computed ON the QNX target (openssl is part of the QNX 8.0 image)
    $o = Get-SshOpts
    $out = (& ssh @o "root@$(Get-VmIp)" "openssl dgst -sha256 $TargetDir/chronos-agent") -join ' '
    if ($out -match '([0-9a-fA-F]{64})') { return $Matches[1].ToLower() }
    throw "could not hash $TargetDir/chronos-agent on the target: $out"
}

function Invoke-Bench([string]$label, [string]$agentArgs) {
    if ($agentArgs -match '--environment=') { throw 'do not pass --environment in -AgentArgs; use -Environment vm|hw' }
    if ($label -notmatch '^[A-Za-z0-9._-]+$') { throw 'Label may contain only letters, digits, . _ -' }
    New-Item -ItemType Directory -Force $RunsDir | Out-Null
    $localSha = Get-LocalAgentSha
    $targetSha = Get-TargetAgentSha
    if ($localSha -ne $targetSha) { throw "agent on target ($targetSha) differs from local build ($localSha); run deploy" }
    $name = "$(New-Stamp)-$label"
    $remote = "$TargetDir/$name.jsonl"
    $o = Get-SshOpts
    $vmip = Get-VmIp
    $agentCmd = "$TargetDir/chronos-agent $agentArgs --environment=$Environment --label=$label --run-id=$name --out=$remote"
    Write-Host "on QNX: $agentCmd"
    & ssh @o "root@$vmip" $agentCmd 2>&1 | Tee-Object -FilePath (Join-Path $RunsDir "$name.stderr.txt")
    $rc = $LASTEXITCODE
    & scp @o "root@${vmip}:$remote" (Join-Path $RunsDir "$name.jsonl")
    if ($LASTEXITCODE -ne 0) { throw "could not fetch $remote (agent exit $rc)" }
    $uname = (& ssh @o "root@$vmip" 'uname -a') -join ' '
    $jsonl = Join-Path $RunsDir "$name.jsonl"
    $sha = (Get-FileHash $jsonl -Algorithm SHA256).Hash.ToLower()
    $hdr = (Get-Content $jsonl -TotalCount 1 -Encoding UTF8) | ConvertFrom-Json
    Save-Provenance (Join-Path $RunsDir "$name.provenance.txt") @{
        agent_command = $agentCmd; agent_exit = $rc; target_uname = $uname; jsonl_sha256 = $sha; target_ip = $vmip
        agent_version = $hdr.agent_version; agent_build_commit = $hdr.build.commit
        local_binary_sha256 = $localSha; target_binary_sha256 = $targetSha
    }
    $errNote = if (Test-Path (Join-Path $RunsDir "$name.stderr.txt")) { ", .stderr.txt" } else { "; agent printed nothing, so no .stderr.txt" }
    Write-Host "saved runs\$name.jsonl (+ .provenance.txt$errNote); agent exit=$rc; binary sha256 $($localSha.Substring(0,16))... verified on target"
    Push-Location (Join-Path $Repo 'host\backend')
    try { uv run chronos verify $jsonl } finally { Pop-Location }
    if ($rc -ne 0) { throw "agent exited $rc on QNX" }
}

function Show-Check([string]$name, [scriptblock]$probe) {
    try { $v = & $probe; Write-Host ("  [ok]   {0,-22} {1}" -f $name, $v) }
    catch { Write-Host ("  [--]   {0,-22} {1}" -f $name, $_.Exception.Message) }
}

function New-Stamp { (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ') }

function Save-Provenance([string]$path, [hashtable]$extra) {
    $lines = @(
        "host_utc=$((Get-Date).ToUniversalTime().ToString('o'))",
        "environment=$Environment",
        "vm_platform=$(if ($Environment -eq 'vm') { 'VirtualBox (mkqnximage --type=vbox)' } else { 'physical hardware' })",
        "chronosrt_commit=$(git -C $Repo rev-parse --short HEAD 2>$null)"
    )
    foreach ($k in $extra.Keys) { $lines += "$k=$($extra[$k])" }
    $lines | Set-Content -Encoding ascii $path
}

switch ($Command) {
    'keygen' {
        New-Item -ItemType Directory -Force $KeyDir | Out-Null
        if (Test-Path $Key) { Write-Host "key already exists: $Key"; break }
        & ssh-keygen -t ed25519 -N '""' -C 'chronosrt-qnx-vm' -f $Key
        if ($LASTEXITCODE -ne 0) { throw 'ssh-keygen failed' }
        Write-Host "created $Key(.pub) - used only for the local QNX VM"
    }
    'image' {
        New-Item -ItemType Directory -Force $VmDir | Out-Null
        $pub = "$Key.pub"
        if (-not (Test-Path $pub)) { throw "run keygen first ($pub missing)" }
        $pubPosix = $pub -replace '\\', '/'
        Invoke-Qnx "mkqnximage --type=vbox --hostname=$Hostname --cpu=2 --ram=1G --ssh-ident=$pubPosix --noprompt" $VmDir
    }
    'up' { Invoke-Qnx 'mkqnximage --run=-h' $VmDir; Write-Host 'VM starting headless; then run: .\scripts\qnx-vm.ps1 ip' }
    'down' { Invoke-Qnx 'mkqnximage --stop' $VmDir }
    'ip' { Write-Host (Get-VmIp) }
    'build-agent' {
        Invoke-Qnx 'make ARCH=x86_64' (Join-Path $Repo 'agent')
    }
    'deploy' {
        $bin = Join-Path $Repo 'agent\build\x86_64'
        foreach ($f in 'chronos-agent', 'test_core') {
            if (-not (Test-Path (Join-Path $bin $f))) { throw "missing $bin\$f; run build-agent" }
        }
        $o = Get-SshOpts
        $vmip = Get-VmIp
        if ((Invoke-Target "mkdir -p $TargetDir") -ne 0) { throw 'mkdir on target failed' }
        & scp @o (Join-Path $bin 'chronos-agent') (Join-Path $bin 'test_core') "root@${vmip}:$TargetDir/"
        if ($LASTEXITCODE -ne 0) { throw 'scp failed' }
        if ((Invoke-Target "chmod 755 $TargetDir/chronos-agent $TargetDir/test_core && ls -l $TargetDir") -ne 0) { throw 'chmod failed' }
        $l = Get-LocalAgentSha; $t = Get-TargetAgentSha
        if ($l -ne $t) { throw "binary verification failed: local $l, target $t" }
        Write-Host "binary verified: SHA256 $l on host and on the QNX target"
    }
    'info' {
        New-Item -ItemType Directory -Force $RunsDir | Out-Null
        $out = Join-Path $RunsDir "$(New-Stamp)-target-info.txt"
        $o = Get-SshOpts
        $text = & ssh @o "root@$(Get-VmIp)" 'echo ==== uname -a; uname -a; echo ==== pidin info; pidin info; echo ==== procnto; ls -l /proc/boot/procnto*; echo ==== date -u; date -u' 2>&1
        $rc = $LASTEXITCODE
        $text | ForEach-Object { "$_" } | Set-Content -Encoding utf8 $out
        Get-Content $out
        if ($rc -ne 0) { throw "ssh info failed (exit $rc); partial output in $out" }
        Write-Host "saved $out"
    }
    'test' {
        New-Item -ItemType Directory -Force $RunsDir | Out-Null
        $out = Join-Path $RunsDir "$(New-Stamp)-test_core-on-qnx.txt"
        $o = Get-SshOpts
        $text = & ssh @o "root@$(Get-VmIp)" "uname -a; $TargetDir/test_core; echo test_core_exit=`$?" 2>&1
        $rc = $LASTEXITCODE
        $text | ForEach-Object { "$_" } | Set-Content -Encoding utf8 $out
        Get-Content $out
        if ($rc -ne 0) { throw "ssh test failed (exit $rc); output in $out" }
        if (-not (Select-String -Path $out -Pattern '^test_core_exit=0$' -Quiet)) { throw "test_core did not pass on QNX; see $out" }
        Write-Host "saved $out (genuine output captured from the QNX target over ssh)"
    }
    'bench' { Invoke-Bench $Label $AgentArgs }
    'suite' {
        # Reproducible evidence set: unit tests on QNX first, then an A/A pair and a candidate.
        & $PSCommandPath test -Ip $Ip -Environment $Environment
        if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne $null) { throw 'test_core failed; benchmarks not run' }
        $common = '--period-us=1000 --deadline-us=1000 --iterations=5000 --warmup=100 --priority=50'
        Invoke-Bench "baseline-$Tag" "--engine=pulse --workload=cpu --param=20000 $common"
        Invoke-Bench "baseline-$Tag-repeat" "--engine=pulse --workload=cpu --param=20000 $common"
        Invoke-Bench "candidate-$Tag" "--engine=pulse --workload=cpu --param=60000 $common"
        Write-Host "suite done; gate it with: cd host\backend; uv run chronos gate <baseline.jsonl> <candidate.jsonl>"
    }
    'demo' {
        $db = Join-Path $Repo 'data\demo.db'
        Push-Location (Join-Path $Repo 'host\backend')
        try { uv run chronos --db $db demo; Assert-Native 'chronos demo' } finally { Pop-Location }
        Write-Host ''
        Write-Host "API:       cd host\backend; uv run chronos --db `"$db`" serve --port 8000"
        Write-Host 'Dashboard: npm --prefix host\dashboard run dev   (http://localhost:5173)'
    }
    'doctor' {
        Write-Host 'ChronosRT doctor (read-only)'
        Show-Check 'QNX SDP 8.0' { if (Test-Path $EnvBat) { $QnxBase } else { throw "not found: $EnvBat" } }
        Show-Check 'qcc' { (cmd /c "call `"$EnvBat`" >nul && qcc -V 2>&1" | Select-String 'gcc_ntox86_64' | Select-Object -First 1).ToString().Trim() }
        Show-Check 'VBoxManage' { $vb = Join-Path $env:ProgramFiles 'Oracle\VirtualBox\VBoxManage.exe'; if (Test-Path $vb) { & $vb --version } else { throw 'VirtualBox not installed' } }
        Show-Check 'running VMs' { $vb = Join-Path $env:ProgramFiles 'Oracle\VirtualBox\VBoxManage.exe'; $r = & $vb list runningvms; if ($r) { $r -join '; ' } else { 'none' } }
        Show-Check 'ssh' { (Get-Command ssh -ErrorAction Stop).Source }
        Show-Check 'uv' { (& uv --version) }
        Show-Check 'node' { (& node --version) }
        Show-Check 'project SSH key' { if (Test-Path $Key) { $Key } else { throw 'missing; run keygen' } }
        Show-Check 'agent build (x86_64)' { "sha256 $((Get-LocalAgentSha).Substring(0,16))..." }
        Show-Check 'QNX target' { $o = Get-SshOpts; $u = (& ssh @o "root@$(Get-VmIp)" 'uname -a') -join ' '; if ($LASTEXITCODE -ne 0) { throw 'unreachable' }; $u }
        Show-Check 'agent on target' { $t = Get-TargetAgentSha; if ($t -eq (Get-LocalAgentSha)) { 'matches local build' } else { "DIFFERS from local build: $t" } }
    }
    'ssh' {
        $o = Get-SshOpts
        & ssh @o "root@$(Get-VmIp)"
    }
}
