param(
  [Parameter(Mandatory=$true)][string]$Source,
  [Parameter(Mandatory=$true)][string]$Target
)
$ErrorActionPreference = 'Stop'
try {
  # 参数逐项传入，不拼接执行文本；严格限定同父目录的独占暂存。
  $sourcePath = [System.IO.Path]::GetFullPath($Source)
  $targetPath = [System.IO.Path]::GetFullPath($Target)
  $parentPath = [System.IO.Path]::GetDirectoryName($sourcePath)
  $sourceName = [System.IO.Path]::GetFileName($sourcePath)
  $targetName = [System.IO.Path]::GetFileName($targetPath)
  if ($sourcePath -ne $Source -or $targetPath -ne $Target -or
      $parentPath -ne [System.IO.Path]::GetDirectoryName($targetPath)) {
    throw '目录提交范围无效'
  }
  $sourceItem = Get-Item -LiteralPath $sourcePath -Force
  $parentItem = Get-Item -LiteralPath $parentPath -Force
  if (-not $sourceItem.PSIsContainer -or
      ($sourceItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -or
      ($parentItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -or
      (Test-Path -LiteralPath $targetPath)) {
    throw '暂存类型或目标冲突'
  }
  # 旧版随机暂存以外，只接受固定回执已核验的交付、备份和恢复路径对。
  if ($sourceName -cnotmatch '^\.deviceforge-pack-[A-Za-z0-9]{6}$') {
    if ($sourceName -ceq ".$targetName.deviceforge-pack" -or
        $sourceName -ceq ".$targetName.deviceforge-pack.rollback") {
      $delivery = $targetPath
    } elseif ($targetName -ceq ".$sourceName.deviceforge-pack.rollback") {
      $delivery = $sourcePath
    } else {
      throw '固定交付目录不匹配'
    }
    $marker = Get-Item -LiteralPath ([System.IO.Path]::Combine($sourcePath, '.deviceforge-pack-owner.json')) -Force
    if ($marker.PSIsContainer -or ($marker.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -or
        $marker.Length -gt 1MB) { throw '交付归属文件无效' }
    $owner = [System.IO.File]::ReadAllText($marker.FullName) | ConvertFrom-Json
    if ($owner.formatVersion -ne 1 -or $owner.target -cne $delivery) { throw '交付归属不匹配' }
  }
  # 原子目录重命名不会将源嵌入并发出现的目标，也不复制合并或覆盖。
  [System.IO.Directory]::Move($sourcePath, $targetPath)
  [Console]::Out.WriteLine('DEVICEFORGE_DIRECTORY_COMMITTED')
} catch {
  # 只返回系统错误码；自由文本可能携带部署路径，不能放进公开诊断。
  $failure = $_.Exception.GetBaseException()
  $diagnostic = @{ hresult = $failure.HResult } | ConvertTo-Json -Compress
  [Console]::Error.WriteLine('DEVICEFORGE_DIRECTORY_FAILED ' + $diagnostic)
  exit 1
}
