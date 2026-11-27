<#
  Pare-feu Windows pour « Gestion des stocks » : ports 8443 (HTTPS) et 8080 (HTTP : certificat et
  redirection) ouverts pour le profil réseau PRIVÉ uniquement (jamais Public ni Domaine).
  Usage (administrateur) : powershell -ExecutionPolicy Bypass -File firewall.ps1 -Action Add|Remove
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('Add', 'Remove')][string]$Action,
  [string]$Program = "$PSScriptRoot\gestion-stock.exe"
)

$ErrorActionPreference = 'Stop'
$group = 'Gestion des stocks'
$rules = @(
  @{ Name = 'Gestion des stocks - HTTPS'; Port = 8443 },
  @{ Name = 'Gestion des stocks - HTTP (certificat)'; Port = 8080 }
)

# Idempotent : on retire toujours les anciennes règles du groupe avant d'ajouter.
Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue | Remove-NetFirewallRule

if ($Action -eq 'Add') {
  foreach ($r in $rules) {
    New-NetFirewallRule -DisplayName $r.Name -Group $group -Direction Inbound -Action Allow `
      -Protocol TCP -LocalPort $r.Port -Profile Private -Program $Program | Out-Null
  }
  Write-Host 'Pare-feu : ports 8443 et 8080 ouverts pour les réseaux privés.'
} else {
  Write-Host 'Pare-feu : règles supprimées.'
}
