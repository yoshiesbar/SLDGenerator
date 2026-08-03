import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

export const BOARD_HEADERS = [
  'Board', 'ParentBoard', 'Level', 'Bus Bar', 'Placement', 'Component',
  'Description', 'Chassis', 'BreakerSize', 'BreakerType', 'SecondBreaker',
  'SecondBreakerType', 'MechInterlock', 'HasMeter', 'HasChildren',
  'FireRated', 'Notes', 'Phase', 'Form', 'Test', 'IP',
] as const

export type BoardHeader = typeof BOARD_HEADERS[number]
export type BoardRow = Record<BoardHeader, string>
export interface LevelRow { name: string; elevation: number }
export interface TemplateData { levels: LevelRow[]; boards: BoardRow[]; name: string }

const xmlEscape = (value: unknown) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&apos;')

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { field += '"'; index++ }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = '' }
    else field += char
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row) }
  return rows
}

function rowsToTemplate(rows: string[][], name: string): TemplateData {
  const levelsMarker = rows.findIndex(row => row[0]?.trim().toUpperCase() === '###LEVELS###')
  const boardsMarker = rows.findIndex(row => row[0]?.trim().toUpperCase() === '###BOARDS###')
  if (levelsMarker < 0 || boardsMarker < 0) throw new Error('Template must contain ###LEVELS### and ###BOARDS### sections.')
  const levels = rows.slice(levelsMarker + 2, boardsMarker)
    .filter(row => row[0]?.trim())
    .map(row => ({ name: row[0].trim(), elevation: Number(row[1]) || 0 }))
  const headers = rows[boardsMarker + 1] ?? []
  const boards = rows.slice(boardsMarker + 2).filter(row => row.some(cell => cell.trim())).map(row => {
    const board = emptyBoard()
    headers.forEach((header, index) => {
      const match = BOARD_HEADERS.find(candidate => candidate.toLowerCase() === header.trim().toLowerCase())
      if (match) board[match] = row[index]?.trim() ?? ''
    })
    return board
  })
  if (!levels.length) throw new Error('No levels were found in the imported template.')
  return { levels: levels.sort((a, b) => b.elevation - a.elevation), boards, name }
}

function parseXml(xml: string): Document {
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  if (document.querySelector('parsererror')) throw new Error('The Excel file contains invalid XML.')
  return document
}

function readSheet(files: Record<string, Uint8Array>, path: string, shared: string[]): string[][] {
  const xml = files[path]
  if (!xml) return []
  const document = parseXml(strFromU8(xml))
  return [...document.querySelectorAll('row')].map(row => {
    const values: string[] = []
    row.querySelectorAll('c').forEach(cell => {
      const ref = cell.getAttribute('r') ?? 'A1'
      const letters = ref.match(/[A-Z]+/)?.[0] ?? 'A'
      let column = 0
      for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64
      const raw = cell.querySelector('v')?.textContent ?? cell.querySelector('is t')?.textContent ?? ''
      values[column - 1] = cell.getAttribute('t') === 's' ? shared[Number(raw)] ?? '' : raw
    })
    return values.map(value => value ?? '')
  })
}

async function parseXlsx(file: File): Promise<TemplateData> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const shared = files['xl/sharedStrings.xml']
    ? [...parseXml(strFromU8(files['xl/sharedStrings.xml'])).querySelectorAll('si')].map(item => item.textContent ?? '')
    : []
  const workbook = parseXml(strFromU8(files['xl/workbook.xml']))
  const relationships = parseXml(strFromU8(files['xl/_rels/workbook.xml.rels']))
  const targets = new Map([...relationships.querySelectorAll('Relationship')].map(rel => [rel.getAttribute('Id'), rel.getAttribute('Target')]))
  const sheets = [...workbook.querySelectorAll('sheet')].map(sheet => {
    const target = targets.get(sheet.getAttribute('r:id')) ?? ''
    return { name: sheet.getAttribute('name') ?? '', rows: readSheet(files, `xl/${target.replace(/^\//, '').replace(/^xl\//, '')}`, shared) }
  })
  const levelsSheet = sheets.find(sheet => sheet.name.toLowerCase().includes('level'))
  const boardsSheet = sheets.find(sheet => sheet.name.toLowerCase().includes('board'))
  if (levelsSheet && boardsSheet) {
    const levels = levelsSheet.rows.slice(1).filter(row => row[0]).map(row => ({ name: row[0], elevation: Number(row[1]) || 0 }))
    const headers = boardsSheet.rows[0] ?? []
    const boards = boardsSheet.rows.slice(1).filter(row => row.some(Boolean)).map(row => {
      const board = emptyBoard()
      headers.forEach((header, index) => {
        const match = BOARD_HEADERS.find(candidate => candidate.toLowerCase() === header?.trim().toLowerCase())
        if (match) board[match] = row[index] ?? ''
      })
      return board
    })
    if (!levels.length) throw new Error('The Levels sheet is empty.')
    return { levels: levels.sort((a, b) => b.elevation - a.elevation), boards, name: file.name.replace(/\.xlsx$/i, '') }
  }
  const sectioned = sheets.find(sheet => sheet.rows.some(row => row[0] === '###LEVELS###'))
  if (sectioned) return rowsToTemplate(sectioned.rows, file.name.replace(/\.xlsx$/i, ''))
  throw new Error('Excel template needs Levels and Boards sheets, or the Revit section markers.')
}

export async function importTemplate(file: File): Promise<TemplateData> {
  if (file.name.toLowerCase().endsWith('.xlsx')) return parseXlsx(file)
  return rowsToTemplate(parseCsv(await file.text()), file.name.replace(/\.csv$/i, ''))
}

export function emptyBoard(): BoardRow {
  return Object.fromEntries(BOARD_HEADERS.map(header => [header, ''])) as BoardRow
}

const csvCell = (value: unknown) => {
  const text = String(value ?? '')
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function revitCsv(levels: LevelRow[], boards: BoardRow[]): Blob {
  const lines = ['###LEVELS###', 'Level,Elevation_m']
  levels.forEach(level => lines.push(`${csvCell(level.name)},${csvCell(level.elevation)}`))
  lines.push('', '###BOARDS###', BOARD_HEADERS.map(csvCell).join(','))
  boards.forEach(board => lines.push(BOARD_HEADERS.map(header => csvCell(board[header])).join(',')))
  return new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' })
}

const columnName = (index: number) => {
  let name = ''
  while (index) { index--; name = String.fromCharCode(65 + index % 26) + name; index = Math.floor(index / 26) }
  return name
}

function sheetXml(rows: (string | number)[][], styleForRow?: (row: (string | number)[], index: number) => number): string {
  const xmlRows = rows.map((row, rowIndex) => {
    const style = styleForRow?.(row, rowIndex) ?? (rowIndex === 0 ? 1 : 0)
    const cells = row.map((value, columnIndex) => {
      const ref = `${columnName(columnIndex + 1)}${rowIndex + 1}`
      if (typeof value === 'number') return `<c r="${ref}" s="${style}"><v>${value}</v></c>`
      return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`
    }).join('')
    return `<row r="${rowIndex + 1}">${cells}</row>`
  }).join('')
  const lastColumn = columnName(Math.max(...rows.map(row => row.length), 1))
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${rows.length}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><cols><col min="1" max="1" width="22" customWidth="1"/><col min="2" max="${Math.max(...rows.map(row => row.length), 1)}" width="18" customWidth="1"/></cols><sheetData>${xmlRows}</sheetData><autoFilter ref="A1:${lastColumn}${rows.length}"/></worksheet>`
}

export function engineerWorkbook(levels: LevelRow[], boards: BoardRow[]): Blob {
  const palette = ['Main', ...new Set(boards.map(board => board.Chassis).filter(Boolean))]
  const chassisStyle = new Map(palette.map((name, index) => [name, 2 + index % 6]))
  const boardRows: (string | number)[][] = [BOARD_HEADERS.slice() as unknown as string[], ...boards.map(board => BOARD_HEADERS.map(header => board[header]))]
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Levels" sheetId="1" r:id="rId1"/><sheet name="Boards" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml([['Level', 'Elevation_m'], ...levels.map(level => [level.name, level.elevation] as [string, number])])),
    'xl/worksheets/sheet2.xml': strToU8(sheetXml(boardRows, (row, index) => index === 0 ? 1 : chassisStyle.get(String(row[7] || 'Main')) ?? 2)),
    'xl/styles.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Aptos"/></font></fonts><fills count="8"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${['173F5F','20639B','3CAEA3','F6D55C','ED553B','7A5195'].map(color => `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1"/>${[2,3,4,5,6,7].map(fill => `<xf numFmtId="0" fontId="0" fillId="${fill}" borderId="0" xfId="0" applyFill="1"/>`).join('')}</cellXfs></styleSheet>`),
  }
  return new Blob([zipSync(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}
