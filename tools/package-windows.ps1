[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $NodeExe,
    [Parameter(Mandatory)][string] $NodeLicense,
    [Parameter(Mandatory)][string] $OutputDirectory
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$destination = [IO.Path]::GetFullPath($OutputDirectory)
$nodePath = (Resolve-Path -LiteralPath $NodeExe).Path
$licensePath = (Resolve-Path -LiteralPath $NodeLicense).Path
$nodeHash = 'f5109dc868ec38703ad8f305e0aceece717cb60d4889873f434017af4e96cccb'
$licenseHash = '8e603aa87c70d36e497004f0dec63111511cb61b7d65ace12e10ea791599286c'
if (Test-Path -LiteralPath $destination) { throw 'Choose a new output directory.' }
if ((Get-FileHash -LiteralPath $nodePath).Hash -ine $nodeHash) { throw 'Expected the official Windows x64 Node.js v26.13.1 executable.' }
if ((Get-FileHash -LiteralPath $licensePath).Hash -ine $licenseHash) { throw 'Expected the matching upstream Node.js LICENSE file.' }
$signature = Get-AuthenticodeSignature -LiteralPath $nodePath
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'CN=OpenJS Foundation') {
    throw 'The executable did not pass the OpenJS Authenticode check.'
}

if (git -C $project status --porcelain) { throw 'Package a clean committed source tree.' }
if ($LASTEXITCODE) { throw 'Could not inspect the source repository.' }
$commit = git -C $project rev-parse HEAD
if ($LASTEXITCODE) { throw 'Could not resolve source revision.' }
$package = Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json
if ($package.version -cnotmatch '^\d+\.\d+\.\d+$' -or $package.license -ne 'GPL-3.0-only') { throw 'Unexpected release metadata.' }
$version = $package.version

$stage = Join-Path $destination 'Rezeal-Performance'
$app = Join-Path $stage 'app'
$runtime = Join-Path $stage 'runtime'
$null = New-Item -ItemType Directory -Path $app,$runtime
$files = @(
    'LICENSE','README.md','package.json','api.cjs','capture.cjs','gate.cjs','index.d.cts',
    'laboratory.cjs','reports.cjs','runs.cjs','series.cjs','telemetry.cjs','wizard.cjs',
    'studio/app.js','studio/demo.cjs','studio/index.html','studio/server.cjs','studio/storage.cjs','studio/style.css',
    'docs/studio-quickstart.md','docs/laboratory.md','docs/benchmark-protocol.md','docs/cli.md','docs/api.md','docs/architecture.md',
    'docs/studio-benchmark.png','docs/studio-synthetic-session.png','CONTRIBUTING.md','CODE_OF_CONDUCT.md',
    'ROADMAP.md','CHANGELOG.md','SECURITY.md','examples/conditions.example.json','examples/series.cjs',
    'examples/gate-policy.json','examples/gate-policy.synthetic.json','examples/github-actions-regression.yml',
    'examples/benchmark-report.cjs','examples/compare-pair.cts'
)
foreach ($file in $files) {
    $candidate = Get-Item -LiteralPath (Join-Path $project $file)
    if ($candidate.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected linked source: $file" }
    $localBlob = git -C $project hash-object --no-filters -- $candidate.FullName
    $commitBlob = git -C $project rev-parse ("HEAD:" + $file)
    if ($LASTEXITCODE -or $localBlob -ne $commitBlob) { throw "Source does not match HEAD: $file" }
    $target = Join-Path $app $file
    $null = New-Item -ItemType Directory -Path (Split-Path $target) -Force
    Copy-Item -LiteralPath $candidate.FullName -Destination $target
}
Copy-Item -LiteralPath $nodePath -Destination (Join-Path $runtime 'node.exe')
Copy-Item -LiteralPath $licensePath -Destination (Join-Path $runtime 'LICENSE.txt')
Copy-Item -LiteralPath (Join-Path $project 'distribution/Start-Rezeal-Performance.cmd') -Destination $stage

$sourceZip = Join-Path $stage 'Rezeal-Performance-Source.zip'
git -C $project archive --format=zip --prefix=Rezeal-Performance-Source/ "--output=$sourceZip" $commit
if ($LASTEXITCODE) { throw 'Could not include the corresponding source archive.' }
$sourceHash = (Get-FileHash -LiteralPath $sourceZip).Hash.ToLowerInvariant()
$applicationRef = "rezeal-performance@$version"
$runtimeRef = 'nodejs@26.13.1-windows-x64'
$sbom = [ordered]@{
    '$schema' = 'https://cyclonedx.org/schema/bom-1.6.schema.json'
    bomFormat = 'CycloneDX'
    specVersion = '1.6'
    version = 1
    metadata = @{
        component = @{
            'bom-ref' = $applicationRef
            type = 'application'
            name = $package.name
            version = $version
            licenses = @(@{license = @{id = $package.license}})
            properties = @(
                @{name = 'rezeal:source-revision'; value = $commit}
                @{name = 'rezeal:source-archive-sha256'; value = $sourceHash}
            )
        }
    }
    components = @(@{
        'bom-ref' = $runtimeRef
        type = 'application'
        name = 'Node.js'
        version = '26.13.1'
        description = 'Windows x64 executable. The accompanying license file contains Node.js and bundled third-party notices.'
        hashes = @(@{alg = 'SHA-256'; content = $nodeHash})
        externalReferences = @(@{type = 'distribution'; url = 'https://nodejs.org/dist/v26.13.1/win-x64/node.exe'})
        properties = @(
            @{name = 'rezeal:bundle-path'; value = 'runtime/node.exe'}
            @{name = 'rezeal:license-notices-path'; value = 'runtime/LICENSE.txt'}
            @{name = 'rezeal:license-notices-sha256'; value = $licenseHash}
        )
    })
    dependencies = @(@{ref = $applicationRef; dependsOn = @($runtimeRef)})
}
$sbom | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath (Join-Path $stage 'SBOM.cdx.json') -Encoding utf8

@(
    "Rezeal Performance $version / Windows x64"
    'Extract the whole ZIP to a normal folder, then open Start-Rezeal-Performance.cmd from that folder.'
    'If your browser does not open, copy the local Studio URL from the terminal into your browser.'
    'Start in Overview with Open synthetic example. Keep the terminal open. Ctrl+C closes the workspace.'
    'The GUI requires a browser already installed. Live capture requires a separately obtained PresentMon Console.'
    'The matching GPL-3.0-only application source is included as Rezeal-Performance-Source.zip.'
    'Open app/docs/studio-quickstart.md for the five-minute workflow and collector troubleshooting.'
    'SHA256.json lists the extracted files and SBOM.cdx.json identifies the packaged application and runtime.'
    "Source revision: $commit"
    'Node.js v26.13.1 is a separately distributed runtime. Its license and third-party notices are in runtime/LICENSE.txt.'
    'Node.js runtime and upstream sources: https://nodejs.org/dist/v26.13.1/'
    "Runtime SHA-256: $nodeHash"
) | Set-Content -LiteralPath (Join-Path $stage 'START-HERE.txt') -Encoding utf8

Get-ChildItem -LiteralPath $stage -File -Recurse | ForEach-Object {
    [pscustomobject]@{path=[IO.Path]::GetRelativePath($stage,$_.FullName).Replace('\','/');sha256=(Get-FileHash -LiteralPath $_.FullName).Hash.ToLowerInvariant()}
} | Sort-Object path | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $stage 'SHA256.json') -Encoding utf8
$portable = Join-Path $destination "rezeal-performance-v$version-windows-x64.zip"
Compress-Archive -LiteralPath $stage -DestinationPath $portable -CompressionLevel Optimal
$zipHash = Get-FileHash -LiteralPath $portable -Algorithm SHA256
($zipHash.Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($portable)) |
    Set-Content -LiteralPath "$portable.sha256" -Encoding ascii
$zipHash
