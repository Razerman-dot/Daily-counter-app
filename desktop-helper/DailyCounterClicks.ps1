<#
  Daily Counter - click helper for Windows

  Adds +1 to your Daily Counter when you click a chosen button (for example
  "Mark as Applied") anywhere inside Chrome - including inside another
  extension's side panel, which a Chrome extension is not allowed to see.

  How: after each mouse click it asks Windows (the accessibility API screen
  readers use) for the label of what you clicked. It never talks to, changes
  or sends anything to the app whose button you clicked.

  Usage (double-click Install.cmd, or run):
    powershell -ExecutionPolicy Bypass -File DailyCounterClicks.ps1 -Setup
    powershell -ExecutionPolicy Bypass -File DailyCounterClicks.ps1            (run the tray app)
    powershell -ExecutionPolicy Bypass -File DailyCounterClicks.ps1 -Uninstall

  NOTE: keep this file plain ASCII (Windows PowerShell 5.1 reads it as ANSI).
#>
param(
  [switch]$Setup,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$ScriptPath  = $MyInvocation.MyCommand.Path
$Here        = Split-Path -Parent $ScriptPath
$ConfigDir   = Join-Path $env:APPDATA 'DailyCounterClicks'
$ConfigFile  = Join-Path $ConfigDir 'config.json'
$StartupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Daily Counter Clicks.lnk'
$KeyPattern  = '^dck_[A-Za-z0-9_-]{32}$'
$DefaultApi  = 'https://daily-counter-app.vercel.app'
$RunArgs     = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f $ScriptPath

# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------

function Import-Helper {
  if ('DailyCounterClicks.TrayApp' -as [type]) { return }
  $names = 'System.Windows.Forms', 'System.Drawing', 'UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'System', 'System.Core'
  $refs = foreach ($n in $names) { ([System.Reflection.Assembly]::LoadWithPartialName($n)).Location }
  $source = Get-Content (Join-Path $Here 'DailyCounterClicks.cs') -Raw -Encoding UTF8
  Add-Type -TypeDefinition $source -ReferencedAssemblies $refs
}

# The key is stored encrypted with Windows DPAPI: only this Windows user on
# this PC can decrypt it.
function Protect-Key([string]$key) {
  ConvertFrom-SecureString (ConvertTo-SecureString $key -AsPlainText -Force)
}
function Unprotect-Key([string]$protected) {
  $secure = ConvertTo-SecureString $protected
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function Read-Settings {
  $s = @{ ApiBase = $DefaultApi; Key = ''; CountText = 'Mark as Applied'; UndoText = ''; Log = $false; ShowButton = $true; WatchClicks = $true; ButtonCaption = '+1 Applied' }
  if (Test-Path $ConfigFile) {
    try {
      $j = Get-Content $ConfigFile -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($j.apiBase)   { $s.ApiBase = [string]$j.apiBase }
      if ($j.countText) { $s.CountText = [string]$j.countText }
      if ($null -ne $j.undoText) { $s.UndoText = [string]$j.undoText }
      if ($j.key) { $s.Key = Unprotect-Key ([string]$j.key) }
      # Troubleshooting: add  "log": true  to config.json to record browser
      # clicks (label + result) in clicks.log next to it. Off by default.
      if ($j.log -eq $true) { $s.Log = $true }
      if ($j.showButton -eq $false) { $s.ShowButton = $false }
      if ($j.watchClicks -eq $false) { $s.WatchClicks = $false }
      if ($j.buttonCaption) { $s.ButtonCaption = [string]$j.buttonCaption }
    } catch {
      # Unreadable (e.g. copied from another PC/user): start fresh.
    }
  }
  $s
}

function Save-Settings($s) {
  if (-not (Test-Path $ConfigDir)) { New-Item -ItemType Directory -Path $ConfigDir | Out-Null }
  $json = [ordered]@{
    apiBase   = $s.ApiBase
    key       = (Protect-Key $s.Key)
    countText = $s.CountText
    undoText  = $s.UndoText
    log       = [bool]$s.Log
    showButton    = [bool]$s.ShowButton
    watchClicks   = [bool]$s.WatchClicks
    buttonCaption = [string]$s.ButtonCaption
  } | ConvertTo-Json
  [IO.File]::WriteAllText($ConfigFile, $json, (New-Object Text.UTF8Encoding($false)))
}

function New-HelperConfig($s) {
  $c = New-Object DailyCounterClicks.Config
  $c.ApiBase = $s.ApiBase
  $c.Key = $s.Key
  $c.CountText = $s.CountText
  $c.UndoText = $s.UndoText
  $c.IconPath = Join-Path $Here 'icon.png'
  if ($s.Log) { $c.LogPath = Join-Path $ConfigDir 'clicks.log' }
  $c.ShowButton = [bool]$s.ShowButton
  $c.WatchClicks = [bool]$s.WatchClicks
  $c.ButtonCaption = [string]$s.ButtonCaption
  # Where you last dragged the floating button to.
  $c.PositionPath = Join-Path $ConfigDir 'button-position.txt'
  if (Test-Path $c.PositionPath) {
    $parts = ((Get-Content $c.PositionPath -Raw) -split ',') | ForEach-Object { $_.Trim() }
    if ($parts.Count -eq 2 -and $parts[0] -match '^-?\d+$' -and $parts[1] -match '^-?\d+$') {
      $c.ButtonX = [int]$parts[0]
      $c.ButtonY = [int]$parts[1]
    }
  }
  $c.SetupCommand = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -Setup' -f $ScriptPath
  $c
}

function Test-ApiBase([string]$url) {
  try {
    $u = [Uri]$url
    return ($u.Scheme -eq 'https') -or ($u.Host -eq 'localhost')
  } catch { return $false }
}

# Other running copies of the tray app (not this process, not a Setup window).
function Get-RunningHelpers {
  Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*DailyCounterClicks.ps1*' -and $_.CommandLine -notlike '*-Setup*' -and $_.CommandLine -notlike '*-Uninstall*' }
}
function Stop-RunningHelpers {
  Get-RunningHelpers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
function Start-Helper {
  Start-Process -FilePath 'powershell.exe' -ArgumentList $RunArgs -WindowStyle Hidden
}

function Set-StartWithWindows([bool]$on) {
  if ($on) {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut($StartupLink)
    $link.TargetPath = (Join-Path $PSHOME 'powershell.exe')
    $link.Arguments = $RunArgs
    $link.WorkingDirectory = $Here
    $link.WindowStyle = 7
    $link.Description = 'Daily Counter - count clicks'
    $link.Save()
  } elseif (Test-Path $StartupLink) {
    Remove-Item $StartupLink -Force
  }
}

# --------------------------------------------------------------------------
# Settings window
# --------------------------------------------------------------------------

function Show-Setup {
  Import-Helper
  [DailyCounterClicks.TrayApp]::UsePhysicalPixels()
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $s = Read-Settings

  $form = New-Object System.Windows.Forms.Form
  $form.Text = 'Daily Counter - count clicks'
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false
  $form.AutoScaleMode = 'Dpi'
  $form.Font = New-Object System.Drawing.Font('Segoe UI', 10)
  $form.ClientSize = New-Object System.Drawing.Size(520, 470)
  $form.TopMost = $true

  $y = 16
  function Add-Label([string]$text, [int]$height = 22, [bool]$muted = $false) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $text
    $l.Location = New-Object System.Drawing.Point(20, $script:y)
    $l.Size = New-Object System.Drawing.Size(480, $height)
    if ($muted) { $l.ForeColor = [System.Drawing.Color]::DimGray; $l.Font = New-Object System.Drawing.Font('Segoe UI', 9) }
    $form.Controls.Add($l)
    $script:y += $height + 2
    $l
  }
  function Add-Box([string]$value) {
    $t = New-Object System.Windows.Forms.TextBox
    $t.Text = $value
    $t.Location = New-Object System.Drawing.Point(20, $script:y)
    $t.Size = New-Object System.Drawing.Size(480, 28)
    $form.Controls.Add($t)
    $script:y += 38
    $t
  }
  $script:y = $y

  Add-Label 'Counting key' | Out-Null
  $keyBox = Add-Box $s.Key
  $keyBox.UseSystemPasswordChar = $true
  $script:y -= 8
  $show = New-Object System.Windows.Forms.CheckBox
  $show.Text = 'Show key'
  $show.Location = New-Object System.Drawing.Point(20, $script:y)
  $show.Size = New-Object System.Drawing.Size(200, 24)
  $show.Add_CheckedChanged({ $keyBox.UseSystemPasswordChar = -not $show.Checked })
  $form.Controls.Add($show)
  $script:y += 26
  Add-Label 'In Daily Counter: Counters > link icon next to your counter > Create counting key.' 36 $true | Out-Null

  function Add-Check([string]$text, [bool]$checked, [int]$height = 26) {
    $c = New-Object System.Windows.Forms.CheckBox
    $c.Text = $text
    $c.Checked = $checked
    $c.Location = New-Object System.Drawing.Point(20, $script:y)
    $c.Size = New-Object System.Drawing.Size(480, $height)
    $c.CheckAlign = 'TopLeft'
    $c.TextAlign = 'TopLeft'
    $form.Controls.Add($c)
    $script:y += $height + 6
    $c
  }

  Add-Label 'Button in Chrome to press and count' | Out-Null
  $countBox = Add-Box $s.CountText
  $script:y -= 8
  Add-Label 'The words on the button. Upper/lower case does not matter. Works in Chrome, Edge and Brave, including extension side panels.' 36 $true | Out-Null

  $floatBox = Add-Check 'Show a floating button on my screen. Pressing it clicks that button for me and counts +1.' $s.ShowButton 44
  $watchBox = Add-Check 'Also count +1 when I click that button myself.' $s.WatchClicks

  Add-Label 'Undo (-1) when I click a button called (optional)' | Out-Null
  $undoBox = Add-Box $s.UndoText

  $startup = New-Object System.Windows.Forms.CheckBox
  $startup.Text = 'Start automatically when Windows starts'
  $startup.Checked = ((Test-Path $StartupLink) -or -not (Test-Path $ConfigFile))
  $startup.Location = New-Object System.Drawing.Point(20, $script:y)
  $startup.Size = New-Object System.Drawing.Size(480, 26)
  $form.Controls.Add($startup)
  $script:y += 34

  $status = Add-Label '' 44
  $status.Font = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)

  $test = New-Object System.Windows.Forms.Button
  $test.Text = 'Test connection'
  $test.Location = New-Object System.Drawing.Point(20, $script:y)
  $test.Size = New-Object System.Drawing.Size(150, 34)
  $form.Controls.Add($test)

  $save = New-Object System.Windows.Forms.Button
  $save.Text = 'Save and start'
  $save.Location = New-Object System.Drawing.Point(350, $script:y)
  $save.Size = New-Object System.Drawing.Size(150, 34)
  $form.Controls.Add($save)
  $form.ClientSize = New-Object System.Drawing.Size(520, ($script:y + 50))
  $form.AcceptButton = $save

  $setStatus = {
    param([string]$text, [bool]$ok)
    $status.ForeColor = if ($ok) { [System.Drawing.Color]::SeaGreen } else { [System.Drawing.Color]::Crimson }
    $status.Text = $text
    $form.Refresh()
  }

  # Returns settings from the form, or $null (and shows why) if something is wrong.
  $readForm = {
    $key = $keyBox.Text.Trim()
    if ($key -cnotmatch $KeyPattern) { & $setStatus 'That does not look like a counting key. It starts with "dck_".' $false; $keyBox.Focus() | Out-Null; return $null }
    $count = $countBox.Text.Trim()
    if (-not $count) { & $setStatus 'Enter the name of the button that should add +1.' $false; $countBox.Focus() | Out-Null; return $null }
    if (-not $floatBox.Checked -and -not $watchBox.Checked) { & $setStatus 'Tick at least one way to count.' $false; return $null }
    @{ ApiBase = $s.ApiBase; Key = $key; CountText = $count; UndoText = $undoBox.Text.Trim(); Log = $s.Log
       ShowButton = $floatBox.Checked; WatchClicks = $watchBox.Checked; ButtonCaption = $s.ButtonCaption }
  }

  $checkConnection = {
    param($values)
    & $setStatus 'Checking... (up to a minute if Daily Counter is waking up)' $true
    $form.Cursor = [System.Windows.Forms.Cursors]::WaitCursor
    try { $r = [DailyCounterClicks.Api]::Status((New-HelperConfig $values)) }
    finally { $form.Cursor = [System.Windows.Forms.Cursors]::Default }
    if ($r.Ok) { & $setStatus ('Connected: "{0}" is at {1} today.' -f $r.Counter, $r.Count) $true }
    else { & $setStatus ('Not connected: ' + $r.Error) $false }
    $r.Ok
  }

  $test.Add_Click({
    $values = & $readForm
    if ($values) { & $checkConnection $values | Out-Null }
  })

  $save.Add_Click({
    $values = & $readForm
    if (-not $values) { return }
    if (-not (& $checkConnection $values)) { return }
    Save-Settings $values
    Set-StartWithWindows $startup.Checked
    Stop-RunningHelpers
    Start-Helper
    $form.DialogResult = [System.Windows.Forms.DialogResult]::OK
    $form.Close()
  })

  [void]$form.ShowDialog()
}

# --------------------------------------------------------------------------
# Entry points
# --------------------------------------------------------------------------

if ($Uninstall) {
  Stop-RunningHelpers
  Set-StartWithWindows $false
  if (Test-Path $ConfigDir) { Remove-Item $ConfigDir -Recurse -Force }
  Write-Host 'Daily Counter click helper removed (stopped, no longer starts with Windows, saved key deleted).'
  return
}

if ($Setup) {
  Show-Setup
  return
}

# ---- Run the tray app ------------------------------------------------------
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\DailyCounterClicksHelper', [ref]$createdNew)
if (-not $createdNew) { return } # already running

try {
  $settings = Read-Settings
  if ($settings.Key -cnotmatch $KeyPattern -or -not (Test-ApiBase $settings.ApiBase)) {
    # Not set up yet: open the settings window instead (it starts the helper when saved).
    $mutex.ReleaseMutex(); $mutex.Dispose(); $mutex = $null
    Show-Setup
    return
  }
  Import-Helper
  [DailyCounterClicks.TrayApp]::UsePhysicalPixels()
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $app = New-Object DailyCounterClicks.TrayApp((New-HelperConfig $settings))
  [System.Windows.Forms.Application]::Run($app)
} finally {
  if ($mutex) { try { $mutex.ReleaseMutex() } catch {} ; $mutex.Dispose() }
}
