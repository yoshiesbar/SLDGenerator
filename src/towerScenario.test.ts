import { describe, expect, it } from 'vitest'
import { BOARD_HEADERS, parseCsv, revitCsv } from './spreadsheet'
import { calculateIncomingSupply, incomingSupplyFromNotes } from './msb'
import { createTowerScenario } from './towerScenario'

describe('tower stress scenarios', () => {
  for (let stories = 4; stories <= 30; stories++) {
    it(`${stories} storeys has complete apartment, services and MSB hierarchy`, () => {
      const scenario = createTowerScenario({ stories, apartmentsPerLevel: 6, meterPanelInterval: stories % 2 ? 3 : 4 })
      const rootNames = new Set(scenario.msbNames)
      const apartmentBoards = scenario.boards.filter(board => board.Board.startsWith('APT-'))
      const meterPanels = scenario.boards.filter(board => board.Board.startsWith('MP-'))
      const houseBoards = scenario.boards.filter(board => board.Board.startsWith('HOUSE-'))

      expect(scenario.msbNames.length).toBeGreaterThanOrEqual(2)
      expect(apartmentBoards).toHaveLength(stories * 6)
      expect(meterPanels).toHaveLength(Math.floor(stories / scenario.meterPanelInterval))
      expect(houseBoards).toHaveLength(stories - meterPanels.length)
      expect(scenario.boards.filter(board => board.ParentBoard).every(board => rootNames.has(board.ParentBoard))).toBe(true)
      expect(new Set(apartmentBoards.map(board => board.Board)).size).toBe(apartmentBoards.length)
      expect(scenario.levels).toHaveLength(stories + 1)
    })
  }

  it('preserves every generated row and column in Revit CSV', async () => {
    const scenario = createTowerScenario({ stories: 30, msbCount: 3, apartmentsPerLevel: 8, meterPanelInterval: 3 })
    const csv = await revitCsv(scenario.levels, scenario.boards).text()
    const rows = parseCsv(csv.replace(/^\uFEFF/, ''))
    const boardMarker = rows.findIndex(row => row[0] === '###BOARDS###')
    expect(rows[boardMarker + 1]).toEqual(BOARD_HEADERS)
    expect(rows.slice(boardMarker + 2).filter(row => row.some(Boolean))).toHaveLength(scenario.boards.length)
  })

  it('calculates and persists both transformer supply rules', () => {
    const padmount = createTowerScenario({ stories: 4 }).boards.find(board => board.Description === 'Common main bus')!
    const source = incomingSupplyFromNotes(padmount.Notes)!
    expect(calculateIncomingSupply(source).breakerAmps).toBe(1250)
    expect(calculateIncomingSupply({ ...source, transformerKva: 1500, transformerType: 'DRY-TYPE', supplierLimitAmps: 0 }).breakerAmps).toBe(1840)
  })
})