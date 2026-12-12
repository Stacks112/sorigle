# 소리글 설치 스크립트 (Windows PowerShell 5.1 이상)
# 이 폴더 안에만 설치합니다. 지우려면 Sorigul 폴더와 바탕화면 바로가기를 지우면 됩니다.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$AppDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$Base    = Split-Path -Parent $AppDir
$Runtime = Join-Path $Base 'runtime'
$PyDir   = Join-Path $Runtime 'python'
$PyExe   = Join-Path $PyDir 'python.exe'
$PyWExe  = Join-Path $PyDir 'pythonw.exe'
$Marker  = Join-Path $Runtime 'installed.txt'

$PyVersion = '3.12.10'
$PyUrl  = "https://www.python.org/ftp/python/$PyVersion/python-$PyVersion-embed-amd64.zip"
$PipUrl = 'https://bootstrap.pypa.io/get-pip.py'
$VcUrl  = 'https://aka.ms/vs/17/release/vc_redist.x64.exe'

function Step([int]$n, [string]$text) {
    Write-Host ''
    Write-Host "[$n/5] $text" -ForegroundColor Cyan
}

function Invoke-Python([string[]]$PyArgs) {
    # 파이썬이 경고를 출력해도 설치가 멈추지 않게 잠시 풀어 둔다
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & $PyExe @PyArgs | Out-Host
    $code = $LASTEXITCODE
    $ErrorActionPreference = $old
    return $code
}

function Get-File([string]$url, [string]$dest) {
    for ($i = 1; $i -le 3; $i++) {
        try {
            Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing
            return
        } catch {
            if ($i -eq 3) { throw }
            Write-Host '  다시 시도하는 중...'
            Start-Sleep -Seconds 3
        }
    }
}

try {
    try { $Host.UI.RawUI.WindowTitle = '소리글 설치' } catch { }
    Write-Host '==============================================' -ForegroundColor Green
    Write-Host '  소리글을 설치합니다 (처음 한 번만, 3~10분)' -ForegroundColor Green
    Write-Host '==============================================' -ForegroundColor Green
    Write-Host '인터넷에 연결되어 있어야 해요. 끝날 때까지 이 창을 닫지 마세요.'

    if (-not [Environment]::Is64BitOperatingSystem) { throw '64비트 윈도우에서만 쓸 수 있어요.' }
    if ([Environment]::OSVersion.Version.Major -lt 10) { throw '윈도우 10 이상에서만 쓸 수 있어요.' }

    New-Item -ItemType Directory -Force -Path $Runtime | Out-Null

    Step 1 '프로그램을 돌리는 엔진(Python)을 내려받는 중...'
    if (-not (Test-Path $PyExe)) {
        $zip = Join-Path $Runtime 'python-embed.zip'
        Get-File $PyUrl $zip
        New-Item -ItemType Directory -Force -Path $PyDir | Out-Null
        Expand-Archive -Path $zip -DestinationPath $PyDir -Force
        Remove-Item -Path $zip -Force
    }
    if (-not (Test-Path $PyExe)) { throw 'Python 을 풀지 못했어요.' }

    # 내장형 Python 이 추가 부품(site-packages)을 찾을 수 있게 설정한다
    $pth = Get-ChildItem -Path $PyDir -Filter 'python*._pth' | Select-Object -First 1
    if (-not $pth) { throw 'Python 설정 파일을 찾지 못했어요.' }
    $stdlibZip = [IO.Path]::GetFileNameWithoutExtension($pth.Name) + '.zip'
    $pthLines = @($stdlibZip, '.', 'Lib\site-packages', 'import site')
    [IO.File]::WriteAllLines($pth.FullName, $pthLines, (New-Object Text.ASCIIEncoding))

    Step 2 '설치 도구(pip)를 준비하는 중...'
    $pipDir = Join-Path $PyDir 'Lib\site-packages\pip'
    if (-not (Test-Path $pipDir)) {
        $getPip = Join-Path $Runtime 'get-pip.py'
        Get-File $PipUrl $getPip
        $code = Invoke-Python @($getPip, '--no-warn-script-location', '--disable-pip-version-check')
        if ($code -ne 0) { throw 'pip 을 설치하지 못했어요.' }
    }

    Step 3 '음성 인식 부품을 내려받는 중... (약 150MB, 가장 오래 걸려요)'
    $req = Join-Path $AppDir 'requirements.txt'
    $code = Invoke-Python @('-m', 'pip', 'install', '--no-warn-script-location', '--disable-pip-version-check', '-r', $req)
    if ($code -ne 0) { throw '음성 인식 부품을 설치하지 못했어요. 인터넷 연결을 확인해 주세요.' }

    Step 4 '윈도우 기본 부품(Visual C++ 런타임)을 확인하는 중...'
    $sys32 = Join-Path $env:WINDIR 'System32'
    $hasVc = (Test-Path (Join-Path $sys32 'msvcp140.dll')) -and (Test-Path (Join-Path $sys32 'vcruntime140_1.dll'))
    if (-not $hasVc) {
        Write-Host '  Microsoft Visual C++ 런타임을 설치합니다. "예"를 눌러 주세요.'
        $vc = Join-Path $Runtime 'vc_redist.x64.exe'
        Get-File $VcUrl $vc
        $p = Start-Process -FilePath $vc -ArgumentList '/install', '/passive', '/norestart' -Wait -PassThru
        if (@(0, 1638, 3010) -notcontains $p.ExitCode) { throw 'Visual C++ 런타임을 설치하지 못했어요.' }
    } else {
        Write-Host '  이미 있어요.'
    }

    Step 5 '잘 설치됐는지 확인하는 중...'
    $code = Invoke-Python @((Join-Path $AppDir 'sorigul.py'), '--selfcheck')
    if ($code -ne 0) { throw '설치 확인에 실패했어요.' }

    # 바탕화면 바로가기 (실패해도 설치는 계속)
    try {
        $ws = New-Object -ComObject WScript.Shell
        $desktop = [Environment]::GetFolderPath('Desktop')
        $target = Join-Path $AppDir 'sorigul.py'
        $made = $false
        foreach ($name in @('소리글.lnk', 'Sorigul.lnk')) {
            try {
                $lnk = $ws.CreateShortcut((Join-Path $desktop $name))
                $lnk.TargetPath = $PyWExe
                $lnk.Arguments = '"' + $target + '"'
                $lnk.WorkingDirectory = $Base
                $lnk.IconLocation = (Join-Path $AppDir 'icon.ico')
                $lnk.Description = 'Sorigul'
                $lnk.Save()
                $made = $true
                break
            } catch { }
        }
        if ($made) { Write-Host '  바탕화면에 "소리글" 바로가기를 만들었어요.' }
    } catch { }

    Set-Content -Path $Marker -Value ("installed " + (Get-Date -Format 'yyyy-MM-dd HH:mm')) -Encoding ASCII

    Write-Host ''
    Write-Host '설치가 끝났어요! 이제 소리글을 엽니다.' -ForegroundColor Green
    Write-Host '다음부터는 바탕화면의 "소리글"을 두 번 누르면 돼요.'
    Start-Sleep -Seconds 3
    exit 0
}
catch {
    Write-Host ''
    Write-Host '설치하지 못했어요.' -ForegroundColor Red
    Write-Host ('이유: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host ''
    Write-Host '인터넷 연결을 확인한 뒤 "소리글 시작.bat"을 다시 실행해 보세요.'
    Write-Host '계속 안 되면 이 화면을 사진으로 찍어 두세요.'
    Write-Host ''
    Read-Host 'Enter 키를 누르면 창이 닫혀요'
    exit 1
}
