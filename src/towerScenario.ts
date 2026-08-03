import { calculateIncomingSupply, createMsbRows, type MsbSetup } from './msb'
import { emptyBoard, type BoardRow, type LevelRow, type TemplateData } from './spreadsheet'

export interface TowerScenarioOptions {
  stories: number
  msbCount?: number
  apartmentsPerLevel?: number
  meterPanelInterval?: 3 | 4
}

export interface TowerScenario extends TemplateData {
  stories: number
  msbNames: string[]
  apartmentsPerLevel: number
  meterPanelInterval: 3 | 4
}

const levelName = (floor: number) => `LEVEL ${String(floor).padStart(2, '0')}`

function equipmentRow(values: Partial<BoardRow>): BoardRow {
  return { ...emptyBoard(), Placement: 'ABOVE', Component: 'BOARD', BreakerType: 'BREAKER', Phase: '3', ...values }
}

export function createTowerScenario(options: TowerScenarioOptions): TowerScenario {
  const stories = Math.max(4, Math.min(30, Math.floor(options.stories)))
  const msbCount = Math.max(2, Math.min(stories, options.msbCount ?? Math.ceil(stories / 10)))
  const apartmentsPerLevel = Math.max(1, Math.min(12, options.apartmentsPerLevel ?? 6))
  const meterPanelInterval = options.meterPanelInterval ?? (stories % 2 ? 3 : 4)
  const levels: LevelRow[] = Array.from({ length: stories }, (_, index) => {
    const floor = stories - index
    return { name: levelName(floor), elevation: floor * 3.1 }
  })
  levels.push({ name: 'GROUND', elevation: 0 })

  const msbNames = Array.from({ length: msbCount }, (_, index) => `MSB-${index + 1}`)
  const boards: BoardRow[] = []
  msbNames.forEach((name, index) => {
    const source = {
      supplier: 'Energex', hvVoltage: '11kV', hvProtection: index === 0 ? 'Parallel 630A fuses' : 'HV fuse switch',
      transformerKva: index === 0 ? 1000 : 1500, transformerType: index === 0 ? 'PADMOUNT' as const : 'DRY-TYPE' as const,
      supplierLimitAmps: index === 0 ? 1260 : 0,
    }
    const incoming = calculateIncomingSupply(source)
    const setup: MsbSetup = {
      name, level: 'GROUND', mainBusRating: incoming.breakerAmps > 1600 ? '3200A' : '2000A',
      incomingDevice: `${incoming.breakerAmps}A`, incomingSecondDevice: '', incomingSecondDeviceType: 'ISOLATOR',
      incomingMeter: '', incomingSupply: source, connectedMainBus: true,
      chassis: [
        { name: 'Apartments A', busRating: '1600A', incomerSize: '630A', incomerType: 'BREAKER', meter: 'EM1' },
        { name: 'Apartments B', busRating: '1600A', incomerSize: '630A', incomerType: 'BREAKER', meter: 'EM2' },
        { name: 'House Services', busRating: '800A', incomerSize: '400A', incomerType: 'BREAKER', meter: 'EM3' },
      ],
    }
    boards.push(...createMsbRows(setup))
  })

  for (let floor = 1; floor <= stories; floor++) {
    const level = levelName(floor)
    const msbIndex = Math.min(msbCount - 1, Math.floor((floor - 1) * msbCount / stories))
    const parent = msbNames[msbIndex]
    for (let apartment = 1; apartment <= apartmentsPerLevel; apartment++) {
      boards.push(equipmentRow({
        Board: `APT-${String(floor).padStart(2, '0')}-${String(apartment).padStart(2, '0')}-DB`, ParentBoard: parent, Level: level,
        Description: `Apartment ${apartment} sub board`, Chassis: apartment <= Math.ceil(apartmentsPerLevel / 2) ? 'Apartments A' : 'Apartments B', BreakerSize: '63A',
      }))
    }
    const isMeterLevel = floor % meterPanelInterval === 0
    boards.push(equipmentRow({
      Board: `${isMeterLevel ? 'MP' : 'HOUSE'}-${String(floor).padStart(2, '0')}`, ParentBoard: parent, Level: level,
      Description: isMeterLevel ? `Meter panel serving levels ${Math.max(1, floor - meterPanelInterval + 1)}-${floor}` : `House services level ${floor}`,
      Chassis: 'House Services', BreakerSize: isMeterLevel ? '250A' : '100A', HasMeter: isMeterLevel ? 'EM3' : '',
    }))
  }

  return { name: `${stories} Storey Tower Stress Test`, levels, boards, stories, msbNames, apartmentsPerLevel, meterPanelInterval }
}