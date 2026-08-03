# E20 SLD Web Builder

Standalone browser tool for turning a Revit-exported SLD template into an engineer-friendly, level-based board schedule.

## Workflow

1. In Revit, run **SLD Template** to export the project levels.
2. Import that `.csv` template into the builder.
3. Add or edit switchboards and boards by level and chassis.
4. Export **Revit CSV** for the existing SLD Generator, or **Engineer Excel** for review and handover.

All spreadsheet processing happens locally in the browser.

## Run locally

```powershell
cd E20.SLD.WebBuilder
npm install
npm run dev
```

Production build:

```powershell
npm run build
```

## GitHub Pages

This repository deploys automatically to:

https://yoshiesbar.github.io/SLDGenerator/

Push to `main`, then set **Settings > Pages > Source** to **GitHub Actions** in the GitHub repository. The deployment workflow builds the site and publishes the `dist` folder.

## Deployment boundary

This folder is intentionally not referenced by `E20.SuiteTools.sln`, any Revit `.csproj`, installer project, or Revit build script. Building or publishing the Revit suite does not include this web tool.
