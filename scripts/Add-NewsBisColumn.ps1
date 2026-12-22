#Requires -Version 7
#Requires -Modules PnP.PowerShell
<#
.SYNOPSIS
  Legt in den Seitenbibliotheken die Datumsspalte «Veröffentlichen bis» (NewsBis) an.
.DESCRIPTION
  Das News-Webpart blendet Beiträge aus, sobald der Wert dieser Spalte erreicht ist.
  Bearbeitet einzelne Websites (-SiteUrl), alle Websites eines Hubs (-HubUrl) oder den ganzen Tenant (-AllSites).
  Bereits vorhandene Spalten bleiben unverändert, das Script kann also beliebig oft laufen.
  Unterwebsites werden nicht bearbeitet. Protokoll und CSV-Übersicht landen in -LogPath.
.PARAMETER Categories
  Legt zusätzlich die Auswahlspalte «Kategorie» (NewsKategorie, Mehrfachauswahl) mit diesen Werten an.
.PARAMETER WithImportant
  Legt zusätzlich «Wichtig bis» (NewsWichtigBis) an. Bis dahin steht ein Beitrag zuoberst und ist hervorgehoben.
.PARAMETER WithFrom
  Legt zusätzlich «Veröffentlichen von» (NewsVon) an. Nur nötig ohne die eingebaute SharePoint-Planung.
.PARAMETER DateOnly
  Spalten ohne Uhrzeit. «Bis» gilt dann bis und mit diesem Tag.
.EXAMPLE
  ./Add-NewsBisColumn.ps1 -AdminUrl https://contoso-admin.sharepoint.com -AllSites -ClientId <id> -Tenant contoso.onmicrosoft.com -CertificatePath ./app.pfx -WhatIf
.EXAMPLE
  ./Add-NewsBisColumn.ps1 -SiteUrl https://contoso.sharepoint.com/sites/news -ClientId <id> -Interactive
#>
[CmdletBinding(SupportsShouldProcess, DefaultParameterSetName = 'Site')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Site')][string[]]$SiteUrl,
    [Parameter(Mandatory, ParameterSetName = 'Hub')][string]$HubUrl,
    [Parameter(Mandatory, ParameterSetName = 'All')][switch]$AllSites,
    [Parameter(Mandatory, ParameterSetName = 'Hub')]
    [Parameter(Mandatory, ParameterSetName = 'All')][string]$AdminUrl,
    [Parameter(Mandatory)][string]$ClientId,
    [string]$Tenant,
    [string]$CertificatePath,
    [securestring]$CertificatePassword,
    [switch]$Interactive,
    [string[]]$Categories,
    [switch]$WithImportant,
    [switch]$WithFrom,
    [switch]$DateOnly,
    [string]$LogPath = (Join-Path (Get-Location) 'logs')
)

$ErrorActionPreference = 'Stop'
if (-not $Interactive -and -not ($Tenant -and $CertificatePath)) {
    throw 'Bitte -Tenant und -CertificatePath angeben oder -Interactive verwenden.'
}

$null = New-Item -ItemType Directory -Path $LogPath -Force -WhatIf:$false
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logFile = Join-Path $LogPath "NewsBis-$stamp.log"
$csvFile = Join-Path $LogPath "NewsBis-$stamp.csv"

function Write-Log([string]$Message) {
    $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
    Write-Host $line
    Add-Content -Path $logFile -Value $line -WhatIf:$false
}

function Invoke-WithRetry([scriptblock]$Action) {
    for ($attempt = 1; ; $attempt++) {
        try { return & $Action }
        catch {
            if ($attempt -ge 5 -or $_.Exception.Message -notmatch '429|503|throttl|too many requests') { throw }
            $wait = [math]::Pow(2, $attempt) * 5
            Write-Log "Drosselung, neuer Versuch in $wait Sekunden"
            Start-Sleep -Seconds $wait
        }
    }
}

function Connect-Site([string]$Url) {
    $arguments = @{ Url = $Url; ClientId = $ClientId; ReturnConnection = $true }
    if ($Interactive) { $arguments.Interactive = $true }
    else {
        $arguments.Tenant = $Tenant
        $arguments.CertificatePath = $CertificatePath
        if ($CertificatePassword) { $arguments.CertificatePassword = $CertificatePassword }
    }
    Connect-PnPOnline @arguments
}

$columns = @([pscustomobject]@{ Name = 'NewsBis'; Title = 'Veröffentlichen bis' })
if ($WithFrom) { $columns += [pscustomobject]@{ Name = 'NewsVon'; Title = 'Veröffentlichen von' } }
if ($WithImportant) { $columns += [pscustomobject]@{ Name = 'NewsWichtigBis'; Title = 'Wichtig bis' } }
if ($Categories) { $columns += [pscustomobject]@{ Name = 'NewsKategorie'; Title = 'Kategorie' } }
$choices = -join ($Categories | Where-Object { $_ } | ForEach-Object { '<CHOICE>{0}</CHOICE>' -f [System.Security.SecurityElement]::Escape($_) })
$format = $DateOnly ? 'DateOnly' : 'DateTime'

$urls = switch ($PSCmdlet.ParameterSetName) {
    'Site' { $SiteUrl }
    default {
        $admin = Connect-Site $AdminUrl
        if ($HubUrl) {
            @($HubUrl) + @(Invoke-WithRetry { Get-PnPHubSiteChild -Identity $HubUrl -Connection $admin })
        }
        else {
            Invoke-WithRetry { Get-PnPTenantSite -Connection $admin } |
                Where-Object { $_.Template -match '^(SITEPAGEPUBLISHING|GROUP|STS)#' -and $_.LockState -eq 'Unlock' } |
                Select-Object -ExpandProperty Url
        }
    }
}
$urls = @($urls | Where-Object { $_ } | Sort-Object -Unique)
Write-Log "$($urls.Count) Websites werden geprüft"

$results = foreach ($url in $urls) {
    try {
        $connection = Connect-Site $url
        # Bibliothek über die URL suchen, der Anzeigename ist je nach Sprache verschieden
        $library = Invoke-WithRetry { Get-PnPList -Connection $connection -Includes RootFolder.ServerRelativeUrl } |
            Where-Object { $_.RootFolder.ServerRelativeUrl -match '/SitePages$' } | Select-Object -First 1
        if (-not $library) {
            [pscustomobject]@{ Website = $url; Spalte = ''; Ergebnis = 'keine Seitenbibliothek' }
            continue
        }
        $existing = @(Invoke-WithRetry { Get-PnPField -List $library.Id -Connection $connection } | Select-Object -ExpandProperty InternalName)
        foreach ($column in $columns) {
            $status = 'vorhanden'
            if ($column.Name -notin $existing) {
                $status = 'fehlt'
                if ($PSCmdlet.ShouldProcess($url, "Spalte $($column.Name) anlegen")) {
                    # Zuerst mit internem Namen anlegen, danach den Anzeigenamen setzen
                    $xml = if ($column.Name -eq 'NewsKategorie') {
                        "<Field Type='MultiChoice' ID='{$([guid]::NewGuid())}' Name='NewsKategorie' StaticName='NewsKategorie' DisplayName='NewsKategorie'><CHOICES>$choices</CHOICES></Field>"
                    }
                    else {
                        "<Field Type='DateTime' ID='{$([guid]::NewGuid())}' Name='$($column.Name)' StaticName='$($column.Name)' DisplayName='$($column.Name)' Format='$format' FriendlyDisplayFormat='Disabled' />"
                    }
                    $null = Invoke-WithRetry { Add-PnPFieldFromXml -List $library.Id -FieldXml $xml -Connection $connection }
                    $null = Invoke-WithRetry { Set-PnPField -List $library.Id -Identity $column.Name -Values @{ Title = $column.Title } -Connection $connection }
                    $status = 'angelegt'
                    Write-Log "$url – $($column.Name) angelegt"
                }
            }
            [pscustomobject]@{ Website = $url; Spalte = $column.Name; Ergebnis = $status }
        }
    }
    catch {
        Write-Log "FEHLER $url – $($_.Exception.Message)"
        [pscustomobject]@{ Website = $url; Spalte = ''; Ergebnis = "Fehler: $($_.Exception.Message)" }
    }
}

$results | Export-Csv -Path $csvFile -Encoding utf8BOM -Delimiter ';' -WhatIf:$false
Write-Log ('Fertig: {0} geprüft, {1} angelegt, {2} vorhanden, {3} fehlen noch, {4} Fehler' -f $urls.Count,
    @($results | Where-Object Ergebnis -EQ 'angelegt').Count, @($results | Where-Object Ergebnis -EQ 'vorhanden').Count,
    @($results | Where-Object Ergebnis -EQ 'fehlt').Count, @($results | Where-Object Ergebnis -Like 'Fehler*').Count)
Write-Log "Übersicht: $csvFile"
