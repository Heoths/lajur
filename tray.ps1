# The icon next to the clock and the Lajur window. Started by desktop.js, which talks to it over stdin and
# stdout: "open" on stdin shows the window, the end of stdin means Lajur stopped, "quit" on stdout asks it to stop.
# The window is drawn by WebView2, which is part of Windows 11. Without its library ($Lib) a browser window is used.
param([string]$Url, [string]$Browser, [string]$Lib, [string]$Data)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Lajur -Name Win -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int size);
[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
'@
[void][Lajur.Win]::SetProcessDPIAware()
[void][Lajur.Win]::SetCurrentProcessExplicitAppUserModelID('Lajur.Router')
[Windows.Forms.Application]::EnableVisualStyles()

$script:own = $false
if ($Lib -and (Test-Path (Join-Path $Lib 'Microsoft.Web.WebView2.WinForms.dll'))) {
  try {
    $env:PATH = "$Lib;$env:PATH" # WebView2Loader.dll is found through PATH
    Add-Type -Path (Join-Path $Lib 'Microsoft.Web.WebView2.Core.dll')
    Add-Type -Path (Join-Path $Lib 'Microsoft.Web.WebView2.WinForms.dll')
    [void][Microsoft.Web.WebView2.Core.CoreWebView2Environment]::GetAvailableBrowserVersionString()
    $script:own = $true
  } catch { }
}
$script:form = $null
$script:bounds = $null
$script:big = $false
$script:paint = Join-Path $Data 'warna.txt' # last title bar colours, so the window opens without a flash

# The title bar takes the colours of the page. DWM wants 0x00BBGGRR.
function Set-Bar([string]$back, [string]$ink) {
  $n = foreach ($c in $back, $ink) { $v = [Convert]::ToInt32($c.TrimStart('#'), 16); (($v -band 255) -shl 16) -bor ($v -band 0xFF00) -bor ($v -shr 16) }
  $h = $script:form.Handle
  $dark = [int](($n[0] -band 255) -lt 128)
  [void][Lajur.Win]::DwmSetWindowAttribute($h, 20, [ref]$dark, 4)
  [void][Lajur.Win]::DwmSetWindowAttribute($h, 35, [ref]$n[0], 4)
  [void][Lajur.Win]::DwmSetWindowAttribute($h, 36, [ref]$n[1], 4)
  $script:form.BackColor = [Drawing.ColorTranslator]::FromHtml($back)
}
function Open-Window {
  $f = New-Object Windows.Forms.Form
  $script:form = $f
  $f.Text = 'Lajur'
  $f.Icon = New-Object Drawing.Icon (Join-Path $PSScriptRoot 'lajur.ico')
  $g = $f.CreateGraphics(); $dpi = $g.DpiX / 96; $g.Dispose()
  $area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $f.MinimumSize = New-Object Drawing.Size ([int](420 * $dpi)), ([int](480 * $dpi))
  if ($script:bounds) { $f.StartPosition = 'Manual'; $f.Bounds = $script:bounds }
  else { $f.StartPosition = 'CenterScreen'; $f.Size = New-Object Drawing.Size ([Math]::Min([int](1280 * $dpi), [int]($area.Width * .94))), ([Math]::Min([int](860 * $dpi), [int]($area.Height * .94))) }
  if ($script:big) { $f.WindowState = 'Maximized' }
  $saved = if (Test-Path $script:paint) { (Get-Content $script:paint -TotalCount 1) -split ' ' } else { '#0f1012', '#f2f3f5' }
  Set-Bar $saved[0] $saved[1]
  $v = New-Object Microsoft.Web.WebView2.WinForms.WebView2
  $v.CreationProperties = New-Object Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties
  $v.CreationProperties.UserDataFolder = $Data
  $v.DefaultBackgroundColor = $f.BackColor
  $v.Dock = 'Fill'
  $v.add_CoreWebView2InitializationCompleted({
    param($s, $e)
    if (-not $e.IsSuccess) { $script:own = $false; $script:form.Close(); Show-Lajur; return }
    $s.CoreWebView2.Settings.IsStatusBarEnabled = $false
    # links to documentation belong in the normal browser
    $s.CoreWebView2.add_NewWindowRequested({ param($s2, $e2) $e2.Handled = $true; if ($e2.Uri -match '^https://') { Start-Process $e2.Uri } })
  })
  $v.add_WebMessageReceived({
    param($s, $e)
    $m = $e.TryGetWebMessageAsString()
    if ($m -match '^#[0-9a-f]{6} #[0-9a-f]{6}$') { $p = $m -split ' '; Set-Bar $p[0] $p[1]; Set-Content $script:paint $m -Encoding ascii }
  })
  $f.Controls.Add($v)
  $f.add_FormClosing({ $script:big = $script:form.WindowState -eq 'Maximized'; $script:bounds = if ($script:form.WindowState -eq 'Normal') { $script:form.Bounds } else { $script:form.RestoreBounds } })
  $f.add_FormClosed({ $script:form.Controls | ForEach-Object { $_.Dispose() }; $script:form.Dispose(); $script:form = $null; [GC]::Collect() })
  $v.Source = [Uri]$Url
  $f.Show()
  # This script starts hidden, and Windows applies that to the first window it shows. Asking again makes it visible.
  [void][Lajur.Win]::ShowWindow($f.Handle, $(if ($script:big) { 3 } else { 5 }))
  $f.Activate(); [void][Lajur.Win]::SetForegroundWindow($f.Handle)
}
# Brings the open window back, or opens one. The X button closes only the window.
function Show-Lajur {
  if ($script:own) {
    if (-not $script:form) { Open-Window; return }
    if ([Lajur.Win]::IsIconic($script:form.Handle)) { [void][Lajur.Win]::ShowWindow($script:form.Handle, 9) }
    $script:form.Activate(); [void][Lajur.Win]::SetForegroundWindow($script:form.Handle)
    return
  }
  $w = [IntPtr]::Zero
  foreach ($t in 'Lajur', 'Lajur - Brave', 'Lajur - Google Chrome') { if ($w -eq [IntPtr]::Zero) { $w = [Lajur.Win]::FindWindow('Chrome_WidgetWin_1', $t) } }
  if ($w -ne [IntPtr]::Zero) {
    if ([Lajur.Win]::IsIconic($w)) { [void][Lajur.Win]::ShowWindow($w, 9) }
    [void][Lajur.Win]::SetForegroundWindow($w)
  }
  elseif ($Browser) { Start-Process -FilePath $Browser -ArgumentList "--app=$Url", '--window-size=1280,860' }
  else { Start-Process $Url }
}

$tray = New-Object Windows.Forms.NotifyIcon
$tray.Icon = New-Object Drawing.Icon (Join-Path $PSScriptRoot 'lajur.ico'), ([Windows.Forms.SystemInformation]::SmallIconSize)
$tray.Text = 'Lajur'
$menu = New-Object Windows.Forms.ContextMenuStrip
$menu.Items.Add('Buka Lajur').add_Click({ Show-Lajur })
$menu.Items.Add('Salin Base URL').add_Click({ [Windows.Forms.Clipboard]::SetText("$($Url.TrimEnd('/'))/v1") })
[void]$menu.Items.Add('-')
$menu.Items.Add('Keluar').add_Click({ [Console]::Out.WriteLine('quit'); [Console]::Out.Flush() })
$tray.ContextMenuStrip = $menu
$tray.add_MouseClick({ if ($_.Button -eq 'Left') { Show-Lajur } })
$tray.Visible = $true

$script:in = New-Object IO.StreamReader ([Console]::OpenStandardInput())
$script:next = $script:in.ReadLineAsync()
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 300
$timer.add_Tick({
  if (-not $script:next.IsCompleted) { return }
  if ($script:next.IsFaulted -or $null -eq $script:next.Result) { $timer.Stop(); [Windows.Forms.Application]::Exit(); return }
  if ($script:next.Result -eq 'open') { Show-Lajur }
  $script:next = $script:in.ReadLineAsync()
})
$timer.Start()
[Console]::Out.WriteLine('ready'); [Console]::Out.Flush()
[Windows.Forms.Application]::Run()
$tray.Visible = $false
$tray.Dispose()
