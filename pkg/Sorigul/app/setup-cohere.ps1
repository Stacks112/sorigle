# 소리글 Cohere(시험용) 엔진 설치 스크립트 (Windows PowerShell 5.1 이상)
# 소리글을 먼저 한 번 설치(소리글 시작)한 뒤에 씁니다. runtime\python 안에만 부품을 더 넣습니다.
# 기본 받아쓰기(정확하게/빠르게)는 이 설치와 상관없이 그대로 돌아갑니다.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# pip 은 글을 이 창의 글자표(한국어 윈도우는 cp949, 영어 윈도우는 cp1252)로 바꿔 찍는데, 폴더 이름에 그 표에 없는 글자가 있으면
# 찍다가 멈춰서 설치가 실패한다 (UnicodeEncodeError). 없는 글자는 \uXXXX 꼴로 찍게 한다
$env:PYTHONIOENCODING = ':backslashreplace'
# PowerShell 7 창이나 거기서 띄운 프로그램에서 이 파일을 실행하면 그쪽 부품 폴더가 함께 따라와서, 압축 풀기 같은 명령이
# 이 PowerShell 에서 돌지 않는 부품을 집어 든다 (ExtractToDirectory 오류). 윈도우에 딸린 PowerShell 의 폴더만 남긴다
if ($PSVersionTable.PSEdition -ne 'Core') {
    $env:PSModulePath = (@($env:PSModulePath -split ';') | Where-Object { $_ -and ($_ -notmatch '\\PowerShell\\') }) -join ';'
}

$AppDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$Base    = Split-Path -Parent $AppDir
$Runtime = Join-Path $Base 'runtime'
$PyExe   = Join-Path (Join-Path $Runtime 'python') 'python.exe'
$Port    = 47615

function Step([int]$n, [string]$text) {
    Write-Host ''
    Write-Host "[$n/3] $text" -ForegroundColor Cyan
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

function Test-Listening([int]$p) {
    # 이 PC 안에서 그 번호(포트)로 무언가 듣고 있는지 (소리글이 켜져 있는지)
    $client = New-Object Net.Sockets.TcpClient
    try {
        $ar = $client.BeginConnect('127.0.0.1', $p, $null, $null)
        if (-not $ar.AsyncWaitHandle.WaitOne(700)) { return $false }
        $client.EndConnect($ar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

try {
    try { $Host.UI.RawUI.WindowTitle = '소리글 - Cohere 엔진 설치' } catch { }
    Write-Host '==============================================' -ForegroundColor Green
    Write-Host '  Cohere(시험용) 받아쓰기 엔진을 설치합니다' -ForegroundColor Green
    Write-Host '==============================================' -ForegroundColor Green
    Write-Host 'Cohere 가 공개한 다른 음성 인식 모델로 받아써 보는 시험용 기능이에요.'
    Write-Host '지금 프로그램 부품을 약 0.2GB 내려받아요 (5~15분).'
    Write-Host '모델(약 0.9GB)은 소리글에서 "Cohere (시험용)"을 처음 쓸 때 한 번 내려받아요.'
    Write-Host '인터넷에 연결되어 있어야 해요. 끝날 때까지 이 창을 닫지 마세요.'
    Write-Host '이 창 안을 마우스로 누르면 설치가 멈춰 있을 수 있어요. 멈춘 것 같으면 Enter 키를 한 번 눌러 주세요.'
    Write-Host '이 설치를 해도 지금처럼 "정확하게"와 "빠르게"로 받아쓸 수 있어요.'

    # PowerShell 의 명령들은 경로의 [ ] 를 글자가 아니라 찾는 꼴로 읽어서, 방금 받은 파일도 없다고 한다
    if ($Base -match '[\[\]]') { throw '폴더 이름에 대괄호 [ ] 가 들어 있으면 설치할 수 없어요. Sorigul 폴더를 C 드라이브 바로 아래 같은 곳으로 옮긴 뒤 다시 실행해 주세요.' }
    if (-not (Test-Path $PyExe)) {
        throw '소리글이 아직 설치되지 않았어요. 먼저 "소리글 시작"을 두 번 눌러 소리글을 설치한 뒤 다시 실행해 주세요.'
    }

    Write-Host ''
    Write-Host '시작하기 전에 소리글 창을 닫아 주세요.' -ForegroundColor Yellow
    try { $Host.UI.RawUI.FlushInputBuffer() } catch { }    # 기다리는 동안 눌러 둔 Enter 가 남아 있으면 아래에서 읽자마자 지나간다
    Read-Host '소리글을 닫았으면 Enter 키를 눌러 주세요'
    if (Test-Listening $Port) {
        throw '소리글이 아직 켜져 있어요. 소리글 창을 닫고 10초쯤 기다린 뒤 이 설치를 다시 실행해 주세요. (받아쓰는 중이면 끝난 뒤에 닫아 주세요.)'
    }

    Step 1 '받아쓰기 엔진 부품을 내려받는 중... (약 0.2GB, 가장 오래 걸려요)'
    $base = Join-Path $AppDir 'requirements.txt'
    $req  = Join-Path $AppDir 'requirements-cohere.txt'
    # -c 로 기본 부품의 버전을 그대로 지킨다
    $code = Invoke-Python @('-m', 'pip', 'install', '--no-warn-script-location', '--disable-pip-version-check', '-c', $base, '-r', $req)
    if ($code -ne 0) { throw '부품을 설치하지 못했어요. 인터넷 연결을 확인하고 다시 실행해 주세요.' }

    Step 2 '잘 설치됐는지 확인하는 중... (1분쯤 걸릴 수 있어요)'
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $lines = @(& $PyExe (Join-Path $AppDir 'sorigul.py') '--selfcheck-cohere' 2>$null)
    $code = $LASTEXITCODE
    $ErrorActionPreference = $old
    foreach ($l in $lines) { Write-Host ('  ' + $l) -ForegroundColor DarkGray }
    $wordsOk = @($lines | Where-Object { $_ -match '^WORD_TIMING OK' }).Count -gt 0
    if ($code -ne 0) {
        throw '부품은 내려받았지만 이 PC에서 엔진을 열지 못했어요. 자세한 내용은 runtime 폴더의 log.txt 에 있어요.'
    }

    Step 3 '끝'
    Write-Host ''
    Write-Host 'Cohere(시험용) 엔진을 설치했어요!' -ForegroundColor Green
    if (-not $wordsOk) {
        Write-Host '다만 낱말마다 시각을 맞추는 부품이 이 PC에서 돌지 않아요. 받아쓰기는 되지만 문장의 시각이 조금 덜 정확할 수 있어요.' -ForegroundColor Yellow
    }
    Write-Host '소리글을 열고, 새 받아쓰기 창의 정확도에서 "Cohere (시험용)"을 고르세요.'
    Write-Host '단어장은 이 엔진에서 쓰지 않아요. 결과가 마음에 들지 않으면 "정확하게"를 고르면 예전과 똑같이 받아써요.'
    Write-Host ''
    try { $Host.UI.RawUI.FlushInputBuffer() } catch { }    # 기다리는 동안 눌러 둔 Enter 가 남아 있으면 아래에서 읽자마자 지나간다
    Read-Host 'Enter 키를 누르면 창이 닫혀요'
    exit 0
}
catch {
    Write-Host ''
    Write-Host 'Cohere 엔진을 설치하지 못했어요.' -ForegroundColor Red
    Write-Host ('이유: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host ''
    Write-Host '소리글의 기본 받아쓰기("정확하게", "빠르게")는 그대로 쓸 수 있어요.'
    Write-Host '계속 안 되면 이 화면을 사진으로 찍어 두세요.'
    Write-Host ''
    try { $Host.UI.RawUI.FlushInputBuffer() } catch { }    # 기다리는 동안 눌러 둔 Enter 가 남아 있으면 아래에서 읽자마자 지나간다
    Read-Host 'Enter 키를 누르면 창이 닫혀요'
    exit 1
}
