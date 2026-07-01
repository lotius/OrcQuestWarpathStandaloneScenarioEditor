$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$imagesRoot = Join-Path $projectRoot "images"
$outputPath = Join-Path $PSScriptRoot "asset-manifest.js"

# Optional Excel-derived enrichment (see scripts/extract_component_data.py).
# Tiles are tagged automatically by face code; other categories fall back to the
# hand-maintained overrides map. Missing files just leave assets untagged.
$enrichmentPath = Join-Path $projectRoot "data\manifest_enrichment.json"
$overridesPath = Join-Path $PSScriptRoot "asset_expansion_overrides.json"

$tileLookup = @{}
$expansionOrder = @()
if (Test-Path $enrichmentPath) {
  $enrichment = Get-Content $enrichmentPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($prop in $enrichment.tiles.PSObject.Properties) {
    $tileLookup[$prop.Name] = $prop.Value
  }
  $expansionOrder = @($enrichment.expansionOrder)
}

$overrideLookup = @{}
if (Test-Path $overridesPath) {
  $overrides = Get-Content $overridesPath -Raw -Encoding UTF8 | ConvertFrom-Json
  foreach ($prop in $overrides.overrides.PSObject.Properties) {
    $overrideLookup[$prop.Name] = $prop.Value
  }
}

function Get-AssetEnrichment {
  param([string]$AssetId, [string]$Category, [string]$BaseName)

  $expansion = $null
  $canonicalName = $null
  $limit = $null
  $limitGroup = $null

  if ($Category -in @("maptiles", "maptilenumbers")) {
    $key = $BaseName.ToUpper() -replace '[^0-9A-Z]', ''
    # Rotated variants are named like 12B_90 -> fall back to the base face code.
    $faceMatch = [System.Text.RegularExpressions.Regex]::Match($key, '^\d+[A-Z]')
    $tile = $null
    if ($tileLookup.ContainsKey($key)) {
      $tile = $tileLookup[$key]
    } elseif ($faceMatch.Success -and $tileLookup.ContainsKey($faceMatch.Value)) {
      $tile = $tileLookup[$faceMatch.Value]
    }
    if ($null -ne $tile) {
      $expansion = $tile.expansion
      # Each physical tile is a single copy; group open/rotated faces by tile number.
      $limit = 1
      if ($tile.physicalTile) { $limitGroup = "tile$($tile.physicalTile)" }
    }
  } elseif ($overrideLookup.ContainsKey($AssetId)) {
    $o = $overrideLookup[$AssetId]
    $expansion = $o.expansion
    $canonicalName = $o.canonicalName
    $limit = $o.limit
    $limitGroup = $o.limitGroup
  }

  return @{ expansion = $expansion; canonicalName = $canonicalName; limit = $limit; limitGroup = $limitGroup }
}

Add-Type -AssemblyName System.Drawing

$categoryConfig = [ordered]@{
  "doorswalls" = @{
    label = "Doors & Walls"
    type = "piece"
    includeInToolbox = $true
    order = 10
  }
  "enemies" = @{
    label = "Enemies"
    type = "piece"
    includeInToolbox = $true
    order = 20
  }
  "entrancepatrolarrows" = @{
    label = "Entrance & Patrol Arrows"
    type = "piece"
    includeInToolbox = $true
    order = 30
  }
  "furniture" = @{
    label = "Furniture"
    type = "piece"
    includeInToolbox = $true
    order = 40
  }
  "heroes" = @{
    label = "Heroes"
    type = "piece"
    includeInToolbox = $true
    order = 50
  }
  "maptiles" = @{
    label = "Map Tiles"
    type = "tile"
    includeInToolbox = $true
    order = 60
  }
  "maptilenumbers" = @{
    label = "Map Tile Numbers"
    type = "tile"
    includeInToolbox = $false
    order = 70
  }
  "misc" = @{
    label = "Misc"
    type = "piece"
    includeInToolbox = $true
    order = 80
  }
}

function Get-DisplayName {
  param([string]$BaseName)

  $name = $BaseName -replace '[_-]+', ' '
  $name = [System.Text.RegularExpressions.Regex]::Replace($name, '([a-z0-9])([A-Z])', '$1 $2')
  $name = $name -replace '\s+', ' '
  return $name.Trim()
}

function Get-GridFootprint {
  param(
    [string]$Category,
    [int]$Width,
    [int]$Height
  )

  if ($Category -in @("maptiles", "maptilenumbers")) {
    return @{
      cols = [Math]::Max(1, [Math]::Round($Width / 30))
      rows = [Math]::Max(1, [Math]::Round($Height / 30))
    }
  }

  $sourceUnit = 120

  return @{
    cols = [Math]::Max(1, [Math]::Round($Width / $sourceUnit))
    rows = [Math]::Max(1, [Math]::Round($Height / $sourceUnit))
  }
}

$categories = @()
$assets = @()

foreach ($entry in $categoryConfig.GetEnumerator()) {
  $categoryKey = $entry.Key
  $config = $entry.Value
  $categoryPath = Join-Path $imagesRoot $categoryKey

  if (-not (Test-Path $categoryPath)) {
    continue
  }

  $files = Get-ChildItem $categoryPath -File | Sort-Object Name

  $categories += [ordered]@{
    key = $categoryKey
    label = $config.label
    type = $config.type
    includeInToolbox = $config.includeInToolbox
    order = $config.order
    assetCount = $files.Count
  }

  foreach ($file in $files) {
    $image = [System.Drawing.Image]::FromFile($file.FullName)
    try {
      $footprint = Get-GridFootprint -Category $categoryKey -Width $image.Width -Height $image.Height
      $assetId = "$categoryKey/$($file.BaseName)"
      $enrich = Get-AssetEnrichment -AssetId $assetId -Category $categoryKey -BaseName $file.BaseName

      $assets += [ordered]@{
        id = $assetId
        category = $categoryKey
        categoryLabel = $config.label
        label = Get-DisplayName -BaseName $file.BaseName
        filename = $file.Name
        src = "images/$categoryKey/$($file.Name)"
        type = $config.type
        includeInToolbox = $config.includeInToolbox
        sourceWidth = $image.Width
        sourceHeight = $image.Height
        gridCols = $footprint.cols
        gridRows = $footprint.rows
        width = $footprint.cols * 30
        height = $footprint.rows * 30
        expansion = $enrich.expansion
        canonicalName = $enrich.canonicalName
        limit = $enrich.limit
        limitGroup = $enrich.limitGroup
      }
    }
    finally {
      $image.Dispose()
    }
  }
}

$manifest = [ordered]@{
  categories = $categories
  expansions = $expansionOrder
  assets = $assets
}

$json = $manifest | ConvertTo-Json -Depth 6
$content = @(
  "// Generated by scripts/generate_asset_manifest.ps1",
  "window.ORCQUEST_ASSETS = $json;"
) -join "`r`n"

Set-Content -Path $outputPath -Value $content -Encoding UTF8
