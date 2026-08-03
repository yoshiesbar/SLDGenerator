import './style.css'
import { createIcons, icons } from 'lucide'
import { BOARD_HEADERS, emptyBoard, engineerWorkbook, importTemplate, revitCsv, type BoardRow, type LevelRow } from './spreadsheet'
import { calculateIncomingSupply, calculateSpares, createDistributedSpareRows, createMsbRows, distributeSpareRatings, incomingSupplyFromNotes, isSpareRow, outgoingLoad, type IncomingSupplySetup, type MsbSetup } from './msb'

const app = document.querySelector<HTMLDivElement>('#app')!
let levels: LevelRow[] = []
let boards: BoardRow[] = []
let projectName = ''
let selectedLevel = ''
let message = ''
let disposeTowerScene: (() => void) | null = null
let towerSceneGeneration = 0

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]!))
const chassisClass = (name: string) => `chassis-${Math.abs([...name || 'Main'].reduce((hash, char) => hash * 31 + char.charCodeAt(0), 0)) % 6}`
const roots = () => [...new Set(boards.filter(board => !board.ParentBoard && board.Board).map(board => board.Board))]
const isTechnicalLink = (board: BoardRow) => !board.Board && !!board.ParentBoard && ['BREAKER', 'ISOLATOR'].some(value => board.Component.includes(value))
const isMainBus = (board: BoardRow) => !board.ParentBoard && board.Placement.trim().toUpperCase() === 'BELOW'
const chassisFor = (msbName: string) => [...new Set(boards.filter(board => board.Board === msbName && !board.ParentBoard && board.Chassis && !isMainBus(board)).map(board => board.Chassis))]
const orderedBoards = () => levels.flatMap(level => boards.filter(board => board.Level === level.name)).concat(boards.filter(board => !levels.some(level => level.name === board.Level)))
const componentIcon = (board: BoardRow) => isSpareRow(board) ? 'battery-charging' : board.Component.includes('BUS') ? 'waypoints' : board.FireRated.toUpperCase() === 'YES' ? 'flame' : 'panel-top'
const defaultIncomingSupply = (): IncomingSupplySetup => ({ supplier: 'Energex', hvVoltage: '11kV', hvProtection: '', transformerKva: 0, transformerType: 'PADMOUNT', supplierLimitAmps: 0 })

function sourceChainMarkup(source: IncomingSupplySetup, incomingDevice: string) {
  const result = calculateIncomingSupply(source)
  const transformer = source.transformerKva ? `${source.transformerKva}kVA ${source.transformerType === 'DRY-TYPE' ? 'dry-type' : 'padmount'}` : 'Transformer not set'
  const protection = source.hvProtection || 'HV protection not set'
  return `<div class="source-chain">
    <div class="source-node"><i data-lucide="utility-pole"></i><span>SUPPLIER HV</span><strong>${escapeHtml(source.supplier || 'Not set')}</strong><small>${escapeHtml(source.hvVoltage || 'Voltage not set')}</small></div><b><i data-lucide="arrow-right"></i></b>
    <div class="source-node"><i data-lucide="shield-check"></i><span>HV PROTECTION</span><strong>${escapeHtml(protection)}</strong><small>${source.supplierLimitAmps ? `${source.supplierLimitAmps}A LV limit` : 'No supplier limit'}</small></div><b><i data-lucide="arrow-right"></i></b>
    <div class="source-node"><i data-lucide="box"></i><span>TRANSFORMER</span><strong>${escapeHtml(transformer)}</strong><small>${result.deratingFactor === 0.85 ? '0.85 derating' : 'No derating'}</small></div><b><i data-lucide="arrow-right"></i></b>
    <div class="source-node breaker"><i data-lucide="square-power"></i><span>LV MAIN BREAKER</span><strong>${escapeHtml(incomingDevice || 'Not set')}</strong><small>${result.transformerCurrentAmps ? `${result.transformerCurrentAmps}A transformer current` : 'Awaiting transformer rating'}</small></div>
  </div>`
}

function download(blob: Blob, filename: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = filename
  link.click()
  URL.revokeObjectURL(link.href)
}

function validate(): string[] {
  const errors: string[] = []
  if (!levels.length) errors.push('Import the Revit template first.')
  if (!boards.length) errors.push('Add at least one switchboard or board.')
  const rootNames = roots()
  boards.forEach((board, index) => {
    if (!board.Board && !isTechnicalLink(board)) errors.push(`Row ${index + 1}: board name is missing.`)
    if (!levels.some(level => level.name === board.Level)) errors.push(`${board.Board || `Row ${index + 1}`}: choose a valid level.`)
    if (board.ParentBoard && !rootNames.includes(board.ParentBoard)) errors.push(`${board.Board}: parent ${board.ParentBoard} does not exist.`)
  })
  if (boards.length && !rootNames.length) errors.push('At least one MSB must have no parent board.')
  return errors
}

function render() {
  towerSceneGeneration++
  disposeTowerScene?.()
  disposeTowerScene = null
  const errors = validate()
  const visibleBoards = boards.filter(board => board.Board && board.ParentBoard)
  const progress = Math.round(([levels.length > 0, roots().length > 0, visibleBoards.length > 0, !errors.length].filter(Boolean).length / 4) * 100)
  app.innerHTML = `
    <header class="topbar">
      <div class="brand-mark"><i data-lucide="zap"></i></div>
      <div><strong>Gridcraft</strong><span>E20 electrical systems</span></div>
      ${levels.length ? `<div class="project-pill"><i data-lucide="building-2"></i>${escapeHtml(projectName)}</div><div class="app-score"><span>System</span><strong>${progress}%</strong></div>` : ''}
    </header>
    <main class="shell ${levels.length ? 'has-template' : ''}">
      <section class="intro">
        <div class="step-track"><span class="active">1</span><b></b><span class="${levels.length ? 'active' : ''}">2</span><b></b><span class="${boards.length ? 'active' : ''}">3</span></div>
        <div class="intro-copy"><p class="eyebrow">${levels.length ? 'SYSTEM ONLINE' : 'NEW SYSTEM'}</p><h1>${levels.length ? escapeHtml(projectName) : 'Build the grid.'}</h1><p>${levels.length ? `${roots().length} main switchboard${roots().length === 1 ? '' : 's'} · ${visibleBoards.length} outgoing ways · ${levels.length} levels` : 'Load a Revit template and assemble the electrical network from source to final board.'}</p></div>
      </section>
      ${levels.length ? builderMarkup(errors) : importMarkup()}
    </main>
    <dialog id="board-dialog"></dialog>
    <dialog id="msb-dialog" class="wide-dialog"></dialog>
    <dialog id="spare-dialog"></dialog>
    <div class="toast ${message ? 'show' : ''}">${escapeHtml(message)}</div>`
  createIcons({ icons })
  bindEvents()
}

function importMarkup() {
  return `<section class="import-stage">
    <label class="drop-zone" id="drop-zone">
      <input id="template-file" type="file" accept=".csv,.xlsx" hidden>
      <span class="upload-icon"><i data-lucide="upload"></i></span>
      <strong>Import Revit template</strong>
      <span>Drop the exported CSV or XLSX here</span>
      <button class="primary" type="button" id="browse"><i data-lucide="folder-open"></i>Choose template</button>
    </label>
    <aside class="first-step"><span>01</span><div><strong>In Revit first</strong><p>Run <b>SLD Template</b>. This captures the exact project levels and elevations this builder must preserve.</p></div></aside>
  </section>`
}

function flowMarkup() {
  const systems = roots().map(msbName => {
    const rootRows = boards.filter(board => board.Board === msbName && !board.ParentBoard)
    const chassisBranches = chassisFor(msbName).map((chassis, chassisIndex) => {
          const feeders = boards.filter(board => board.ParentBoard === msbName && board.Chassis === chassis && board.Board);
      const nodes = feeders.map((board, boardIndex) => `<article class="flow-board-node ${isSpareRow(board) ? 'is-spare' : ''}" style="--flow-index:${boardIndex}"><span class="flow-port"></span><div class="flow-object"><i data-lucide="${componentIcon(board)}"></i></div><div><strong>${escapeHtml(board.Board)}</strong><small>${escapeHtml(board.Level)} · ${escapeHtml(board.BreakerSize || 'No rating')}</small></div><b>${isSpareRow(board) ? 'SPARE' : 'LIVE'}</b></article>`).join('')
      return `<section class="flow-branch ${chassisClass(chassis)}" data-chassis="${escapeHtml(chassis)}" style="--branch-index:${chassisIndex}"><div class="flow-chassis"><span>0${chassisIndex + 1}</span><div><small>MAIN BUS FEED</small><strong>${escapeHtml(chassis)}</strong></div><b>${outgoingLoad(boards, msbName, chassis)}A</b></div><div class="flow-drop"><i></i></div><div class="flow-board-list">${nodes || '<div class="flow-empty">No outgoing ways</div>'}</div></section>`
    }).join('')
    const mainBus = rootRows.find(isMainBus)
    const incomingSupply = incomingSupplyFromNotes(mainBus?.Notes || '') ?? defaultIncomingSupply()
    return `<section class="flow-system">${sourceChainMarkup(incomingSupply, mainBus?.BreakerSize || '')}<header><div class="flow-source"><i data-lucide="zap"></i><span></span></div><div><small>SOURCE · ${escapeHtml(rootRows[0]?.Level || '')}</small><h2>${escapeHtml(msbName)}</h2></div><div class="flow-demand"><b>${escapeHtml(mainBus?.BreakerSize || 'Not set')}</b><span>calculated incoming</span></div></header><div class="flow-main-rail"><span>MAIN BUS</span><i></i><b>${escapeHtml(mainBus?.['Bus Bar'] || 'UNLINKED')}</b></div><div class="flow-branches" style="--branch-count:${chassisFor(msbName).length}">${chassisBranches}</div></section>`
  }).join('')
  const outgoingWays = boards.filter(board => board.Board && board.ParentBoard).length
  const serviceLevels = new Set(boards.filter(board => board.Board.startsWith('MP-') || board.Board.startsWith('HOUSE-')).map(board => board.Level)).size
  return `<section class="flow-view" id="flow-view" hidden><section class="tower-stage" data-tower-scene><div class="tower-canvas" data-tower-canvas></div><header class="tower-hud"><div><span class="eyebrow">GRID RUNNER</span><h2>${escapeHtml(projectName)}</h2><p><strong data-tower-selected>Whole tower</strong><small data-tower-detail>${levels.length} levels · ${outgoingWays} outgoing ways</small></p></div><div class="tower-score"><span>ENERGISED</span><strong>${outgoingWays}</strong><small>WAYS ONLINE</small></div></header><div class="tower-achievements"><span><b>${levels.length}</b> LEVELS</span><span><b>${roots().length}</b> MSBs</span><span><b>${serviceLevels}</b> SERVICE LEVELS</span></div><nav class="tower-controls"><button class="icon-button" data-tower-action="surge" title="Power surge"><i data-lucide="zap"></i></button><button class="icon-button" data-tower-action="pause" title="Pause energy"><i data-lucide="pause"></i></button><button class="icon-button" data-tower-action="reset" title="Reset camera"><i data-lucide="scan"></i></button></nav></section><header class="flow-schedule-header"><div><span class="eyebrow">SYSTEM LEDGER</span><h2>Distribution detail</h2></div><div class="flow-legend"><span><i></i>Live</span><span><i></i>Spare</span></div></header>${systems}</section>`
}

function builderMarkup(errors: string[]) {
  const visibleBoards = boards.filter(board => board.Board && board.ParentBoard)
  const levelNav = levels.map(level => `<button class="level-link ${selectedLevel === level.name ? 'active' : ''}" data-level="${escapeHtml(level.name)}"><span>${escapeHtml(level.name)}</span><small>${visibleBoards.filter(board => board.Level === level.name).length}</small></button>`).join('')
  const lanes = levels.map(level => {
    const levelBoards = boards.map((board, index) => ({ board, index })).filter(item => item.board.Level === level.name && item.board.Board && item.board.ParentBoard)
    const cards = levelBoards.map(({ board, index }) => `<article class="board-card ${chassisClass(board.Chassis)}">
      <span class="chassis-stripe"></span><div class="object-icon"><i data-lucide="${componentIcon(board)}"></i></div><div class="board-main"><span class="component">${escapeHtml(board.Component || 'BOARD')}</span><strong>${escapeHtml(board.Board)}</strong><small>${escapeHtml(board.Description || board.BreakerSize || 'No description')}</small></div>
      <div class="board-meta"><span>${escapeHtml(board.Chassis || 'Main chassis')}</span>${board.ParentBoard ? `<small>fed by ${escapeHtml(board.ParentBoard)}</small>` : '<small>root switchboard</small>'}</div>
      <button class="icon-button edit-board" data-index="${index}" title="Edit board"><i data-lucide="pencil"></i></button>
      <button class="icon-button delete-board" data-index="${index}" title="Delete board"><i data-lucide="trash-2"></i></button>
    </article>`).join('')
    return `<section class="level-lane" data-lane="${escapeHtml(level.name)}"><header><div><span>ZONE</span><h2>${escapeHtml(level.name)}</h2></div><small>${level.elevation.toFixed(3)} m</small><button class="icon-button add-board" data-level="${escapeHtml(level.name)}" title="Add board to ${escapeHtml(level.name)}" ${!roots().length ? 'disabled' : ''}><i data-lucide="plus"></i></button></header><div class="lane-body">${cards || '<div class="empty-lane"><i data-lucide="circle-dashed"></i><span>Empty zone</span></div>'}</div></section>`
  }).join('')
  const systems = roots().map(msbName => {
    const rootRows = boards.filter(board => board.Board === msbName && !board.ParentBoard)
    const splitNames = chassisFor(msbName)
    const level = rootRows[0]?.Level ?? ''
    const hasMainBus = rootRows.some(isMainBus)
    const load = outgoingLoad(boards, msbName)
    const chassisNodes = splitNames.map((name, chassisIndex) => {
      const chassisLoad = outgoingLoad(boards, msbName, name)
      const feeders = boards.filter(board => board.ParentBoard === msbName && board.Chassis === name && board.Board)
      return `<article class="chassis-node ${chassisClass(name)}" style="--node-index:${chassisIndex}"><header><span class="node-number">0${chassisIndex + 1}</span><div><small>CHASSIS</small><strong>${escapeHtml(name)}</strong></div><b>${chassisLoad}A</b></header><div class="breaker-summary"><span>${feeders.length} outgoing ways</span><span>${chassisLoad}A breaker total</span></div><div class="feeder-pieces">${feeders.slice(0, 6).map(feeder => `<span title="${escapeHtml(feeder.Board)}"><i data-lucide="${componentIcon(feeder)}"></i></span>`).join('')}${feeders.length > 6 ? `<b>+${feeders.length - 6}</b>` : ''}</div><footer><button class="icon-button add-chassis-board" data-msb="${escapeHtml(msbName)}" data-chassis="${escapeHtml(name)}" data-level="${escapeHtml(level)}" title="Add outgoing board"><i data-lucide="plus"></i></button></footer></article>`
    }).join('')
    const mainBus = rootRows.find(isMainBus)
    const incomingSupply = incomingSupplyFromNotes(mainBus?.Notes || '') ?? defaultIncomingSupply()
    return `<section class="grid-system">${sourceChainMarkup(incomingSupply, mainBus?.BreakerSize || '')}<header><div class="power-core"><i data-lucide="zap"></i><span></span></div><div><small>MAIN SWITCHBOARD · ${escapeHtml(level)}</small><h2>${escapeHtml(msbName)}</h2></div><div class="system-readout"><strong>${escapeHtml(mainBus?.BreakerSize || 'Not set')}</strong><span>calculated incoming</span><small>${load}A breaker total</small></div><div class="system-actions"><button class="icon-button calculate-msb-spares" data-msb="${escapeHtml(msbName)}" title="Calculate four MSB spares"><i data-lucide="calculator"></i></button><button class="icon-button edit-msb" data-msb="${escapeHtml(msbName)}" title="Configure ${escapeHtml(msbName)}"><i data-lucide="settings-2"></i></button></div></header><div class="bus-rail ${hasMainBus ? 'online' : ''}"><span>MAIN BUS</span><i></i><b>${escapeHtml(mainBus?.['Bus Bar'] || 'Not linked')}</b></div><div class="chassis-nodes">${chassisNodes}</div></section>`
  }).join('')
  const systemBoard = `<section class="system-board" id="system-board"><header><div><span class="eyebrow">LIVE ONE-LINE</span><h2>Power network</h2></div><button class="primary setup-msb"><i data-lucide="plus"></i>${roots().length ? 'Add MSB' : 'Place first MSB'}</button></header>${systems || '<div class="msb-empty"><i data-lucide="plug-zap"></i><div><strong>No source placed</strong><span>Place an MSB to energise the board.</span></div></div>'}</section>`
  const modeBar = `<nav class="view-switch"><button class="active" data-view="build"><i data-lucide="blocks"></i>Build</button><button data-view="flow"><i data-lucide="activity"></i>Flow</button></nav>`
  return `<div class="workspace">
    <aside class="sidebar"><div class="side-title">Project levels <span>${levels.length}</span></div><nav>${levelNav}</nav><button class="text-button" id="change-template"><i data-lucide="refresh-cw"></i>Change template</button></aside>
    <section class="canvas">${modeBar}<div class="build-view">${systemBoard}<div class="canvas-toolbar" id="level-deck"><div><span class="eyebrow">BUILDING DECK</span><strong>Distribution by level</strong></div><button class="primary add-board" data-level="${escapeHtml(selectedLevel || levels[0].name)}" ${!roots().length ? 'disabled' : ''}><i data-lucide="plus"></i>Add board</button></div>${lanes}</div>${flowMarkup()}</section>
    <aside class="export-panel" id="export-panel"><div class="status-icon ${errors.length ? 'warning' : 'ready'}"><i data-lucide="${errors.length ? 'triangle-alert' : 'circle-check-big'}"></i></div><h2>${errors.length ? 'Needs attention' : 'Ready for Revit'}</h2><p>${errors.length ? `${errors.length} check${errors.length === 1 ? '' : 's'} before export.` : 'All required hierarchy and level checks pass.'}</p>
      ${errors.length ? `<ul class="issues">${errors.slice(0, 4).map(error => `<li>${escapeHtml(error)}</li>`).join('')}</ul>` : ''}
      <div class="export-actions"><button class="primary" id="export-csv" ${errors.length ? 'disabled' : ''}><i data-lucide="file-down"></i>Revit CSV</button><button class="secondary" id="export-xlsx" ${!boards.length ? 'disabled' : ''}><i data-lucide="sheet"></i>Engineer Excel</button></div>
      <small class="privacy"><i data-lucide="shield-check"></i>Files stay on this computer.</small>
    </aside>
    <nav class="app-dock"><button data-view="build" data-scroll="system-board" class="active" title="Network"><i data-lucide="waypoints"></i><span>Network</span></button><button data-view="flow" data-scroll="flow-view" title="Flow"><i data-lucide="activity"></i><span>Flow</span></button><button data-view="build" data-scroll="level-deck" title="Levels"><i data-lucide="layers-3"></i><span>Levels</span></button><button data-view="build" data-scroll="export-panel" title="Export"><i data-lucide="rocket"></i><span>Launch</span></button></nav>
  </div>`
}

function setupFor(msbName?: string): MsbSetup {
  if (!msbName) return {
    name: `MSB-${roots().length + 1}`,
    level: levels.at(-1)?.name ?? levels[0].name,
    mainBusRating: '3200A',
    incomingDevice: '',
    incomingSecondDevice: '',
    incomingSecondDeviceType: 'ISOLATOR',
    incomingMeter: '',
    incomingSupply: defaultIncomingSupply(),
    connectedMainBus: true,
    chassis: [{ name: 'Chassis 1', busRating: '1600A', incomerSize: '1600A', incomerType: 'BREAKER', meter: '' }],
  }
  const rootRows = boards.filter(board => board.Board === msbName && !board.ParentBoard)
  const links = boards.filter(board => board.ParentBoard === msbName && isTechnicalLink(board))
  const mainBus = rootRows.find(isMainBus)
  const incomingSupply = incomingSupplyFromNotes(mainBus?.Notes || '') ?? defaultIncomingSupply()
  return {
    name: msbName,
    level: rootRows[0]?.Level ?? levels.at(-1)?.name ?? levels[0].name,
    mainBusRating: mainBus?.['Bus Bar'] || rootRows[0]?.['Bus Bar'] || '',
    incomingDevice: mainBus?.BreakerSize || '',
    incomingSecondDevice: mainBus?.SecondBreaker || '',
    incomingSecondDeviceType: mainBus?.SecondBreakerType || 'ISOLATOR',
    incomingMeter: mainBus?.HasMeter || '',
    incomingSupply,
    connectedMainBus: !!mainBus,
    chassis: rootRows.filter(board => board.Chassis && !isMainBus(board)).map(row => {
      const link = links.find(candidate => candidate.Chassis === row.Chassis)
      return { name: row.Chassis, busRating: row['Bus Bar'], incomerSize: link?.BreakerSize ?? '', incomerType: link?.BreakerType || 'BREAKER', meter: link?.HasMeter ?? '' }
    }),
  }
}

function msbDialog(existingName?: string) {
  const dialog = document.querySelector<HTMLDialogElement>('#msb-dialog')!
  let setup = setupFor(existingName)
  const renderDialog = () => {
    const chassisRows = setup.chassis.map((chassis, index) => `<section class="chassis-config ${chassisClass(chassis.name)}"><header><i></i><strong>Chassis ${index + 1}</strong></header><div class="form-grid compact"><label><span>Chassis name</span><input name="chassis-name-${index}" value="${escapeHtml(chassis.name)}"></label><label><span>Bus rating</span><input name="chassis-bus-${index}" value="${escapeHtml(chassis.busRating)}"></label><label><span>Incomer size</span><input name="chassis-incomer-${index}" value="${escapeHtml(chassis.incomerSize)}"></label><label><span>Protection</span><select name="chassis-type-${index}">${['BREAKER','ISOLATOR','BREAKER-MR','ISOLATOR-MR'].map(value => `<option ${chassis.incomerType === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label><label><span>Meter type / reference</span><input name="chassis-meter-${index}" value="${escapeHtml(chassis.meter)}" placeholder="e.g. EM1"></label></div></section>`).join('')
    const result = calculateIncomingSupply(setup.incomingSupply)
    dialog.innerHTML = `<form method="dialog" id="msb-form"><header><div><span class="eyebrow">Source first</span><h2>${existingName ? `Edit ${escapeHtml(existingName)}` : 'Set up incoming supply'}</h2><p>Define the supplier HV and transformer before configuring the main switchboard.</p></div><button class="icon-button" value="cancel" title="Close"><i data-lucide="x"></i></button></header><section class="source-setup"><header><i data-lucide="utility-pole"></i><div><strong>Incoming HV and transformer</strong><span>Supplier network → protection → transformer → LV main breaker</span></div></header><div class="form-grid source-fields"><label><span>Network supplier</span><input name="source-supplier" value="${escapeHtml(setup.incomingSupply.supplier)}"></label><label><span>Incoming HV voltage</span><input name="source-voltage" value="${escapeHtml(setup.incomingSupply.hvVoltage)}" placeholder="e.g. 11kV"></label><label><span>HV protection / fuse arrangement</span><input name="source-protection" value="${escapeHtml(setup.incomingSupply.hvProtection)}" placeholder="e.g. parallel 630A fuses"></label><label><span>Transformer rating (kVA)</span><input type="number" min="0" name="source-kva" value="${setup.incomingSupply.transformerKva || ''}" placeholder="e.g. 1000"></label><label><span>Transformer type</span><select name="source-type"><option ${setup.incomingSupply.transformerType === 'PADMOUNT' ? 'selected' : ''}>PADMOUNT</option><option ${setup.incomingSupply.transformerType === 'DRY-TYPE' ? 'selected' : ''}>DRY-TYPE</option></select></label><label><span>Supplier LV current limit (A)</span><input type="number" min="0" name="source-limit" value="${setup.incomingSupply.supplierLimitAmps || ''}" placeholder="0 = unrestricted"></label></div><div class="incoming-result"><span>Calculated LV main breaker</span><strong data-incoming-result>${result.breakerAmps ? `${result.breakerAmps}A` : 'Not set'}</strong><small data-incoming-detail>${result.transformerCurrentAmps ? `${setup.incomingSupply.transformerKva} × ${result.deratingFactor} ÷ 0.6928 = ${result.transformerCurrentAmps}A${setup.incomingSupply.supplierLimitAmps ? `, limited to ${setup.incomingSupply.supplierLimitAmps}A` : ''}` : 'Enter the transformer rating'}</small></div></section><div class="form-grid msb-basics"><label><span>MSB name</span><input name="msb-name" value="${escapeHtml(setup.name)}"></label><label><span>Installation level</span><select name="msb-level">${levels.map(level => `<option ${setup.level === level.name ? 'selected' : ''}>${escapeHtml(level.name)}</option>`).join('')}</select></label><label><span>Number of chassis / splits</span><input type="number" min="1" max="12" name="chassis-count" value="${setup.chassis.length}"></label><label><span>Main bus rating</span><input name="main-bus" value="${escapeHtml(setup.mainBusRating)}"></label><label class="toggle-field"><input type="checkbox" name="connected-bus" ${setup.connectedMainBus ? 'checked' : ''}><span><b>One common main bus</b><small>Connect every chassis through its incomer breaker and meter.</small></span></label></div><div class="chassis-configs">${chassisRows}</div><footer>${existingName ? '<button class="danger-text" type="button" id="delete-msb">Delete MSB</button>' : ''}<button class="secondary" value="cancel">Cancel</button><button class="primary" value="default"><i data-lucide="check"></i>Save source and MSB</button></footer></form>`
    dialog.querySelector('.incoming-result')?.insertAdjacentHTML('afterend', `<div class="form-grid source-fields"><label><span>Second incoming device</span><input name="incoming-second-device" value="${escapeHtml(setup.incomingSecondDevice)}" placeholder="e.g. 630A/800A"></label><label><span>Second device type</span><select name="incoming-second-type">${['BREAKER','ISOLATOR','BREAKER-MR','ISOLATOR-MR','BREAKER-R','ISOLATOR-R'].map(value => `<option ${setup.incomingSecondDeviceType === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label><label><span>Incoming meter</span><input name="incoming-meter" value="${escapeHtml(setup.incomingMeter)}" placeholder="e.g. EM1"></label></div>`)
    createIcons({ icons })
    const form = dialog.querySelector<HTMLFormElement>('#msb-form')!
    const readSetup = (): MsbSetup => {
      const data = new FormData(form)
      const count = Math.max(1, Math.min(12, Number(data.get('chassis-count')) || 1))
      const incomingSupply: IncomingSupplySetup = { supplier: String(data.get('source-supplier') ?? '').trim(), hvVoltage: String(data.get('source-voltage') ?? '').trim(), hvProtection: String(data.get('source-protection') ?? '').trim(), transformerKva: Number(data.get('source-kva')) || 0, transformerType: data.get('source-type') === 'DRY-TYPE' ? 'DRY-TYPE' : 'PADMOUNT', supplierLimitAmps: Number(data.get('source-limit')) || 0 }
      const incoming = calculateIncomingSupply(incomingSupply)
      return {
        name: String(data.get('msb-name') ?? '').trim(),
        level: String(data.get('msb-level') ?? ''),
        mainBusRating: String(data.get('main-bus') ?? '').trim(),
        incomingDevice: incoming.breakerAmps ? `${incoming.breakerAmps}A` : '',
        incomingSecondDevice: String(data.get('incoming-second-device') ?? '').trim(),
        incomingSecondDeviceType: String(data.get('incoming-second-type') ?? 'ISOLATOR'),
        incomingMeter: String(data.get('incoming-meter') ?? '').trim(),
        incomingSupply,
        connectedMainBus: data.has('connected-bus'),
        chassis: Array.from({ length: count }, (_, index) => ({ name: String(data.get(`chassis-name-${index}`) ?? `Chassis ${index + 1}`).trim(), busRating: String(data.get(`chassis-bus-${index}`) ?? setup.mainBusRating).trim(), incomerSize: String(data.get(`chassis-incomer-${index}`) ?? '').trim(), incomerType: String(data.get(`chassis-type-${index}`) ?? 'BREAKER'), meter: String(data.get(`chassis-meter-${index}`) ?? '').trim() })),
      }
    }
    const updateIncomingResult = () => {
      const current = readSetup()
      const currentResult = calculateIncomingSupply(current.incomingSupply)
      const resultNode = form.querySelector<HTMLElement>('[data-incoming-result]')
      const detailNode = form.querySelector<HTMLElement>('[data-incoming-detail]')
      if (resultNode) resultNode.textContent = current.incomingDevice || 'Not set'
      if (detailNode) detailNode.textContent = currentResult.transformerCurrentAmps
        ? `${current.incomingSupply.transformerKva} × ${currentResult.deratingFactor} ÷ 0.6928 = ${currentResult.transformerCurrentAmps}A${current.incomingSupply.supplierLimitAmps ? `, limited to ${current.incomingSupply.supplierLimitAmps}A` : ''}`
        : 'Enter the transformer rating'
    }
    form.querySelectorAll('[name^="source-"]').forEach(input => input.addEventListener('input', updateIncomingResult))
    form.querySelector('[name="chassis-count"]')?.addEventListener('change', () => { setup = readSetup(); setTimeout(renderDialog) })
    form.addEventListener('submit', event => {
      event.preventDefault()
      if ((event as SubmitEvent).submitter?.getAttribute('value') === 'cancel') { dialog.close(); return }
      setup = readSetup()
      if (!setup.name || setup.chassis.some(chassis => !chassis.name)) { message = 'MSB and chassis names are required.'; return }
      if (!existingName && roots().includes(setup.name)) { message = `${setup.name} already exists.`; render(); return }
      const oldName = existingName ?? setup.name
      const downstream = boards.filter(board => !(board.Board === oldName && !board.ParentBoard) && !(board.ParentBoard === oldName && isTechnicalLink(board)))
      downstream.forEach(board => { if (existingName && board.ParentBoard === existingName) board.ParentBoard = setup.name })
      boards = [...createMsbRows(setup), ...downstream]
      dialog.close(); message = `${setup.name} structure saved with ${setup.chassis.length} chassis.`; render()
    })
    dialog.querySelector('#delete-msb')?.addEventListener('click', () => {
      boards = boards.filter(board => board.Board !== existingName && board.ParentBoard !== existingName)
      dialog.close(); message = `${existingName} and its downstream rows were removed.`; render()
    })
  }
  renderDialog(); dialog.showModal(); dialog.querySelector<HTMLInputElement>('[name="msb-name"]')?.focus()
}

function spareDialog(msbName: string) {
  const dialog = document.querySelector<HTMLDialogElement>('#spare-dialog')!
  const root = boards.find(board => board.Board === msbName && !board.ParentBoard)!
  const chassis = chassisFor(msbName)
  const chassisLoads = chassis.map(name => ({ name, loadAmps: outgoingLoad(boards, msbName, name) }))
  const measuredLoad = outgoingLoad(boards, msbName)
  const renderPlan = (load = measuredLoad, percentage = 25) => {
    const plan = calculateSpares(load, percentage)
    const assignments = distributeSpareRatings(plan.ratings, chassisLoads)
    dialog.innerHTML = `<form method="dialog" id="spare-form"><header><div><span class="eyebrow">${escapeHtml(msbName)} · BOARD TOTAL</span><h2>Calculate four MSB spares</h2></div><button class="icon-button" value="cancel" title="Close"><i data-lucide="x"></i></button></header><div class="spare-summary"><div><span>Total outgoing breakers</span><strong>${load}A</strong></div><i data-lucide="x"></i><div><span>Spare allowance</span><strong>${percentage}%</strong></div><i data-lucide="equal"></i><div class="target"><span>Target</span><strong>${plan.targetAmps}A</strong></div></div><div class="form-grid compact"><label><span>Total MSB outgoing load</span><input type="number" min="0" name="spare-load" value="${load}"></label><label><span>Percentage</span><input type="number" min="0" max="100" name="spare-percent" value="${percentage}"></label></div><section class="spare-result"><header><div><strong>Four-spare allocation</strong><span>Weighted by each chassis share of outgoing breakers · largest spare assigned first</span></div><b>${plan.providedAmps}A provided</b></header><div>${assignments.map(assignment => `<span title="${escapeHtml(assignment.chassis)}">${assignment.rating}A<small>${escapeHtml(assignment.chassis)}</small></span>`).join('')}</div>${plan.providedAmps > plan.targetAmps ? `<small>${plan.providedAmps - plan.targetAmps}A above target to satisfy standard breaker constraints.</small>` : ''}</section><footer><button class="secondary" value="cancel">Cancel</button><button class="primary" value="default"><i data-lucide="plus"></i>Replace four MSB spares</button></footer></form>`
    createIcons({ icons })
    const form = dialog.querySelector<HTMLFormElement>('#spare-form')!
    const recalculate = () => renderPlan(Number(new FormData(form).get('spare-load')) || 0, Number(new FormData(form).get('spare-percent')) || 0)
    form.querySelector('[name="spare-load"]')?.addEventListener('change', recalculate)
    form.querySelector('[name="spare-percent"]')?.addEventListener('change', recalculate)
    form.addEventListener('submit', event => {
      event.preventDefault()
      if ((event as SubmitEvent).submitter?.getAttribute('value') === 'cancel') { dialog.close(); return }
      const data = new FormData(form)
      const finalPlan = calculateSpares(Number(data.get('spare-load')) || 0, Number(data.get('spare-percent')) || 0)
      boards = boards.filter(board => !(board.ParentBoard === msbName && isSpareRow(board)))
      boards.push(...createDistributedSpareRows(msbName, root.Level, chassisLoads, finalPlan))
      dialog.close(); message = `Four spares distributed across ${msbName}, providing ${finalPlan.providedAmps}A.`; render()
    })
  }
  renderPlan(); dialog.showModal()
}

function boardDialog(index: number | null, level: string, parentMsb?: string, chassisName?: string) {
  const dialog = document.querySelector<HTMLDialogElement>('#board-dialog')!
  const defaultMsb = parentMsb || roots()[0] || ''
  const board = index === null ? { ...emptyBoard(), Level: level, ParentBoard: defaultMsb, Component: 'BOARD', Chassis: chassisName || chassisFor(defaultMsb)[0] || '', Placement: 'ABOVE', BreakerType: 'BREAKER', Phase: '3' } : boards[index]
  const field = (label: string, key: keyof BoardRow, options?: string[]) => `<label><span>${label}</span>${options ? `<select name="${key}">${options.map(option => `<option ${board[key] === option ? 'selected' : ''}>${escapeHtml(option)}</option>`).join('')}</select>` : `<input name="${key}" value="${escapeHtml(board[key])}">`}</label>`
  dialog.innerHTML = `<form method="dialog" id="board-form" data-index="${index ?? ''}"><header><div><span class="eyebrow">${index === null ? 'New equipment' : 'Edit equipment'}</span><h2>${index === null ? 'Add to the diagram' : escapeHtml(board.Board)}</h2></div><button class="icon-button" value="cancel" title="Close"><i data-lucide="x"></i></button></header>
    <div class="form-grid">${field('Board name', 'Board')}${field('Level', 'Level', levels.map(item => item.name))}${field('Parent switchboard', 'ParentBoard', roots().filter(root => root !== board.Board))}${field('Chassis / split', 'Chassis', chassisFor(board.ParentBoard))}${field('Description', 'Description')}${field('Breaker size', 'BreakerSize')}</div>
    <details><summary>Advanced Revit fields <i data-lucide="chevron-down"></i></summary><div class="form-grid advanced">${field('Component', 'Component', ['BOARD','BUS BAR','BUS DUCT','TAKEOFF BREAKER','BREAKER','METER','ARROW'])}${field('Placement', 'Placement', ['SAME','ABOVE','BELOW','LEFT','RIGHT'])}${field('Bus bar', 'Bus Bar')}${field('Breaker type', 'BreakerType', ['BREAKER','ISOLATOR','BREAKER-MR','ISOLATOR-MR','BREAKER-R','ISOLATOR-R'])}${field('Second breaker', 'SecondBreaker')}${field('Second breaker type', 'SecondBreakerType')}${field('Meter', 'HasMeter')}${field('Mechanical interlock', 'MechInterlock')}${field('Phase', 'Phase', ['','1','3'])}${field('Has children', 'HasChildren', ['','YES','NO'])}${field('Fire rated', 'FireRated', ['','YES','NO'])}${field('Notes', 'Notes')}${field('Form', 'Form')}${field('Test', 'Test')}${field('IP', 'IP')}</div></details>
    <footer><button class="secondary" value="cancel">Cancel</button><button class="primary" value="default" id="save-board"><i data-lucide="check"></i>Save equipment</button></footer></form>`
  createIcons({ icons })
  dialog.showModal()
  dialog.querySelector<HTMLSelectElement>('[name="ParentBoard"]')?.addEventListener('change', event => {
    const chassisSelect = dialog.querySelector<HTMLSelectElement>('[name="Chassis"]')!
    chassisSelect.innerHTML = chassisFor((event.target as HTMLSelectElement).value).map(name => `<option>${escapeHtml(name)}</option>`).join('')
  })
  document.querySelector<HTMLInputElement>('input[name="Board"]')?.focus()
  document.querySelector('#board-form')?.addEventListener('submit', event => {
    event.preventDefault()
    if ((event as SubmitEvent).submitter?.getAttribute('value') === 'cancel') { dialog.close(); return }
    const data = new FormData(event.currentTarget as HTMLFormElement)
    const next = { ...board }
    BOARD_HEADERS.forEach(header => next[header] = String(data.get(header) ?? next[header] ?? '').trim())
    if (!next.Board) { message = 'Board name is required.'; render(); return }
    if (index === null) boards.push(next); else boards[index] = next
    dialog.close(); message = `${next.Board} saved.`; render()
  })
}

function bindEvents() {
  const input = document.querySelector<HTMLInputElement>('#template-file')
  document.querySelector('#browse')?.addEventListener('click', event => { event.preventDefault(); input?.click() })
  input?.addEventListener('change', () => input.files?.[0] && loadFile(input.files[0]))
  const drop = document.querySelector('#drop-zone')
  drop?.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('dragging') })
  drop?.addEventListener('dragleave', () => drop.classList.remove('dragging'))
  drop?.addEventListener('drop', event => { event.preventDefault(); drop.classList.remove('dragging'); const file = (event as DragEvent).dataTransfer?.files[0]; if (file) loadFile(file) })
  document.querySelectorAll<HTMLElement>('.level-link').forEach(button => button.addEventListener('click', () => { selectedLevel = button.dataset.level!; document.querySelector(`[data-lane="${CSS.escape(selectedLevel)}"]`)?.scrollIntoView({ behavior: 'smooth' }); render() }))
  document.querySelectorAll<HTMLElement>('.add-board').forEach(button => button.addEventListener('click', () => boardDialog(null, button.dataset.level!)))
  document.querySelectorAll<HTMLElement>('.add-chassis-board').forEach(button => button.addEventListener('click', () => boardDialog(null, button.dataset.level!, button.dataset.msb, button.dataset.chassis)))
  document.querySelectorAll<HTMLElement>('.edit-board').forEach(button => button.addEventListener('click', () => boardDialog(Number(button.dataset.index), boards[Number(button.dataset.index)].Level)))
  document.querySelectorAll<HTMLElement>('.delete-board').forEach(button => button.addEventListener('click', () => { boards.splice(Number(button.dataset.index), 1); message = 'Equipment removed.'; render() }))
  document.querySelector('.setup-msb')?.addEventListener('click', () => msbDialog())
  document.querySelectorAll<HTMLElement>('.edit-msb').forEach(button => button.addEventListener('click', () => msbDialog(button.dataset.msb)))
  document.querySelectorAll<HTMLElement>('.calculate-msb-spares').forEach(button => button.addEventListener('click', () => spareDialog(button.dataset.msb!)))
  const showView = (view: string) => {
    const isFlow = view === 'flow'
    const generation = ++towerSceneGeneration
    document.querySelector<HTMLElement>('.workspace')!.classList.toggle('flow-mode', isFlow)
    document.querySelector<HTMLElement>('.build-view')!.hidden = isFlow
    document.querySelector<HTMLElement>('.flow-view')!.hidden = !isFlow
    document.querySelector<HTMLElement>('.export-panel')!.hidden = isFlow
    document.querySelectorAll<HTMLElement>('.view-switch button').forEach(item => item.classList.toggle('active', item.dataset.view === view))
    disposeTowerScene?.()
    disposeTowerScene = null
    if (isFlow) requestAnimationFrame(async () => {
      const { mountTowerScene } = await import('./towerScene')
      if (generation !== towerSceneGeneration) return
      const container = document.querySelector<HTMLElement>('[data-tower-scene]')
      if (container) disposeTowerScene = mountTowerScene(container, { levels, boards, msbNames: roots() })
    })
  }
  document.querySelectorAll<HTMLElement>('.view-switch button').forEach(button => button.addEventListener('click', () => showView(button.dataset.view!)))
  document.querySelectorAll<HTMLElement>('.app-dock button').forEach(button => button.addEventListener('click', () => {
    document.querySelectorAll('.app-dock button').forEach(item => item.classList.remove('active'))
    button.classList.add('active')
    if (button.dataset.view) showView(button.dataset.view)
    document.querySelector(`#${button.dataset.scroll}`)?.scrollIntoView({ behavior: 'smooth' })
  }))
  document.querySelector('#change-template')?.addEventListener('click', () => { levels = []; boards = []; projectName = ''; render() })
  document.querySelector('#export-csv')?.addEventListener('click', () => download(revitCsv(levels, orderedBoards()), `${projectName} SLD Import.csv`))
  document.querySelector('#export-xlsx')?.addEventListener('click', () => download(engineerWorkbook(levels, orderedBoards()), `${projectName} SLD Schedule.xlsx`))
}

async function loadFile(file: File) {
  try {
    const template = await importTemplate(file)
    levels = template.levels; boards = template.boards; projectName = template.name; selectedLevel = levels[0].name
    message = `${levels.length} levels imported from ${file.name}.`
  } catch (error) { message = error instanceof Error ? error.message : 'Could not read that template.' }
  render()
}

render()
