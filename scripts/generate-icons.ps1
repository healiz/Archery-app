#Requires -Version 5.1
<#
  生成「十环记」PWA 图标（深绿底 + 五色靶环 + 金色箭）。
  用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts/generate-icons.ps1
  输出：src/static/favicon.png、src/static/icons/*.png
#>
param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\src\static')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-Color([int]$a, [int]$r, [int]$g, [int]$b) {
  return [System.Drawing.Color]::FromArgb($a, $r, $g, $b)
}

function New-Icon {
  param(
    [int]$Size,
    [string]$Path,
    [double]$ContentScale = 1.0
  )

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

  $unit = $Size / 512.0

  # 背景：松绿渐变，全出血
  $rect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    $rect,
    (New-Color 255 37 92 77),
    (New-Color 255 9 31 26),
    55.0
  )
  $g.FillRectangle($bg, $rect)
  $bg.Dispose()

  # 背景光晕
  $glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
  $glowPath.AddEllipse(-90, -130, 420, 420)
  $glowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
  $glowBrush.CenterColor = New-Color 46 248 243 230
  $glowBrush.SurroundColors = @((New-Color 0 248 243 230))
  $g.FillPath($glowBrush, $glowPath)
  $glowBrush.Dispose()
  $glowPath.Dispose()

  # 背景装饰同心弧
  $ringPen = New-Object System.Drawing.Pen((New-Color 20 248 243 230), 2)
  foreach ($r in @(350, 410, 470)) {
    $g.DrawEllipse($ringPen, 256 - $r, 256 - $r, $r * 2, $r * 2)
  }
  $ringPen.Dispose()

  # 内容缩放（maskable 安全区）
  $state = $g.Save()
  $g.TranslateTransform(256, 256)
  $g.ScaleTransform([float]($unit * $ContentScale), [float]($unit * $ContentScale))
  $g.TranslateTransform(-256, -256)

  $cx = 256.0
  $cy = 252.0
  $R = 150.0

  # 靶面投影
  $shadowBrush = New-Object System.Drawing.SolidBrush((New-Color 58 0 10 8))
  $g.FillEllipse($shadowBrush, [float]($cx - $R - 4), [float]($cy - $R + 10), [float](($R + 4) * 2), [float](($R + 4) * 2))
  $shadowBrush.Dispose()

  # 五色环：白（米白）→ 黑（墨绿）→ 蓝（青）→ 红（珊瑚）→ 金
  $rings = @(
    @{ R = $R;        Color = (New-Color 255 246 238 221) },
    @{ R = $R * 0.8;  Color = (New-Color 255 24 40 33) },
    @{ R = $R * 0.6;  Color = (New-Color 255 63 127 141) },
    @{ R = $R * 0.4;  Color = (New-Color 255 217 97 74) },
    @{ R = $R * 0.2;  Color = (New-Color 255 233 181 77) }
  )
  foreach ($ring in $rings) {
    $rr = [double]$ring.R
    $brush = New-Object System.Drawing.SolidBrush($ring.Color)
    $g.FillEllipse($brush, [float]($cx - $rr), [float]($cy - $rr), [float]($rr * 2), [float]($rr * 2))
    $brush.Dispose()
  }

  # 环间细线
  $linePen = New-Object System.Drawing.Pen((New-Color 235 246 238 221), 3.2)
  foreach ($k in @(0.8, 0.6, 0.4, 0.2)) {
    $rr = $R * $k
    $g.DrawEllipse($linePen, [float]($cx - $rr), [float]($cy - $rr), [float]($rr * 2), [float]($rr * 2))
  }
  $linePen.Dispose()

  # X 环细线与靶心
  $xPen = New-Object System.Drawing.Pen((New-Color 255 139 92 16), 3.2)
  $xr = $R * 0.1
  $g.DrawEllipse($xPen, [float]($cx - $xr), [float]($cy - $xr), [float]($xr * 2), [float]($xr * 2))
  $xPen.Dispose()
  $dotBrush = New-Object System.Drawing.SolidBrush((New-Color 255 70 42 8))
  $g.FillEllipse($dotBrush, [float]($cx - 4.5), [float]($cy - 4.5), 9, 9)
  $dotBrush.Dispose()

  # 箭：从右上射向靶心
  $tailX = $cx + $R * 1.16
  $tailY = $cy - $R * 1.22
  $tipX = $cx + 5.0
  $tipY = $cy + 5.0
  $dx = $tipX - $tailX
  $dy = $tipY - $tailY
  $len = [Math]::Sqrt($dx * $dx + $dy * $dy)
  $ux = $dx / $len
  $uy = $dy / $len
  $px = -$uy
  $py = $ux

  function P([double]$along, [double]$side) {
    return New-Object System.Drawing.PointF(
      [float]($tailX + $ux * $along + $px * $side),
      [float]($tailY + $uy * $along + $py * $side)
    )
  }

  # 箭杆投影
  $shaftShadow = New-Object System.Drawing.Pen((New-Color 70 0 16 12), 9)
  $shaftShadow.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $shaftShadow.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($shaftShadow, [float]($tailX + 4), [float]($tailY + 6), [float]($tipX + 4), [float]($tipY + 6))
  $shaftShadow.Dispose()

  # 箭羽（一侧金色、一侧浅金）
  $vaneNear = P (-4) 6
  $vaneFar = P 46 6
  $vaneOutFar = P 24 22
  $vaneOutNear = P (-10) 15
  $vane1 = New-Object System.Drawing.SolidBrush((New-Color 255 243 198 110))
  $g.FillPolygon($vane1, [System.Drawing.PointF[]]@($vaneNear, $vaneFar, $vaneOutFar, $vaneOutNear))

  $vaneNear2 = P (-4) (-6)
  $vaneFar2 = P 46 (-6)
  $vaneOutFar2 = P 24 (-22)
  $vaneOutNear2 = P (-10) (-15)
  $vane2 = New-Object System.Drawing.SolidBrush((New-Color 255 214 154 54))
  $g.FillPolygon($vane2, [System.Drawing.PointF[]]@($vaneNear2, $vaneFar2, $vaneOutFar2, $vaneOutNear2))

  # 箭杆
  $shaft = New-Object System.Drawing.Pen((New-Color 255 250 244 228), 7.5)
  $shaft.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $shaft.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $g.DrawLine($shaft, [float]$tailX, [float]$tailY, [float]$tipX, [float]$tipY)
  $shaft.Dispose()

  # 箭尾
  $nockBrush = New-Object System.Drawing.SolidBrush((New-Color 255 233 181 77))
  $g.FillEllipse($nockBrush, [float]($tailX - 7), [float]($tailY - 7), 14, 14)
  $nockBrush.Dispose()

  # 箭头
  $headTip = P 12 0
  $headA = P (-34) 15
  $headB = P (-26) 0
  $headC = P (-34) (-15)
  $headBrush = New-Object System.Drawing.SolidBrush((New-Color 255 243 198 110))
  $g.FillPolygon($headBrush, [System.Drawing.PointF[]]@($headTip, $headA, $headB, $headC))
  $headEdge = New-Object System.Drawing.Pen((New-Color 220 120 78 12), 2)
  $g.DrawPolygon($headEdge, [System.Drawing.PointF[]]@($headTip, $headA, $headB, $headC))
  $headEdge.Dispose()
  $headBrush.Dispose()
  $vane1.Dispose()
  $vane2.Dispose()

  # 金色闪光点缀
  $spark = New-Object System.Drawing.SolidBrush((New-Color 230 243 198 110))
  $g.FillEllipse($spark, 86, 86, 9, 9)
  $g.FillEllipse($spark, 108, 62, 4.5, 4.5)
  $g.FillEllipse($spark, 64, 116, 4.5, 4.5)
  $spark.Dispose()

  $g.Restore($state)
  $g.Dispose()

  $dir = Split-Path -Parent $Path
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $bmp.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "generated $Path ($Size x $Size)"
}

$iconsDir = Join-Path $OutDir 'icons'
New-Icon -Size 512 -Path (Join-Path $iconsDir 'icon-512.png')
New-Icon -Size 192 -Path (Join-Path $iconsDir 'icon-192.png')
New-Icon -Size 512 -Path (Join-Path $iconsDir 'icon-maskable-512.png') -ContentScale 0.76
New-Icon -Size 180 -Path (Join-Path $iconsDir 'apple-touch-icon.png')
New-Icon -Size 128 -Path (Join-Path $OutDir 'favicon.png')
Write-Host 'icons done'

