import { emptyBoard, type BoardRow } from './spreadsheet'

export const STANDARD_SPARE_RATINGS = [160, 250, 400, 630, 800, 1000, 1250, 1600] as const
export const STANDARD_MAIN_BREAKER_RATINGS = [160, 250, 400, 630, 800, 1000, 1250, 1600, 2000, 2500, 3200] as const
export type TransformerType = 'PADMOUNT' | 'DRY-TYPE'

export interface IncomingSupplySetup {
  supplier: string
  hvVoltage: string
  hvProtection: string
  transformerKva: number
  transformerType: TransformerType
  supplierLimitAmps: number
}

export interface IncomingSupplyResult {
  deratingFactor: number
  transformerCurrentAmps: number
  availableCurrentAmps: number
  breakerAmps: number
}

export interface ChassisSetup {
  name: string
  busRating: string
  incomerSize: string
  incomerType: string
  meter: string
}

export interface MsbSetup {
  name: string
  level: string
  mainBusRating: string
  incomingDevice: string
  incomingSecondDevice: string
  incomingSecondDeviceType: string
  incomingMeter: string
  incomingSupply: IncomingSupplySetup
  connectedMainBus: boolean
  chassis: ChassisSetup[]
}

export interface SparePlan {
  loadAmps: number
  percentage: number
  targetAmps: number
  providedAmps: number
  ratings: number[]
}

export interface ChassisLoad {
  name: string
  loadAmps: number
}

export interface SpareAssignment {
  chassis: string
  rating: number
}

const amps = (value: string) => Number(value.match(/[\d.]+/)?.[0] ?? 0)

export function calculateIncomingSupply(setup: IncomingSupplySetup): IncomingSupplyResult {
  const deratingFactor = setup.transformerType === 'DRY-TYPE' ? 0.85 : 1
  const transformerCurrentAmps = Math.floor(setup.transformerKva * deratingFactor / 0.6928 / 10) * 10
  const availableCurrentAmps = setup.supplierLimitAmps > 0
    ? Math.min(transformerCurrentAmps, setup.supplierLimitAmps)
    : transformerCurrentAmps
  const breakerAmps = setup.supplierLimitAmps > 0
    ? [...STANDARD_MAIN_BREAKER_RATINGS].reverse().find(rating => rating <= availableCurrentAmps) ?? 0
    : availableCurrentAmps
  return { deratingFactor, transformerCurrentAmps, availableCurrentAmps, breakerAmps }
}

export function incomingSupplyNotes(setup: IncomingSupplySetup): string {
  const values = [setup.supplier, setup.hvVoltage, setup.hvProtection, setup.transformerKva, setup.transformerType, setup.supplierLimitAmps]
  return `GRIDCRAFT_SOURCE|${values.map(value => encodeURIComponent(String(value))).join('|')}`
}

export function incomingSupplyFromNotes(notes: string): IncomingSupplySetup | null {
  if (!notes.startsWith('GRIDCRAFT_SOURCE|')) return null
  const [supplier = '', hvVoltage = '', hvProtection = '', transformerKva = '0', transformerType = 'PADMOUNT', supplierLimitAmps = '0'] = notes
    .slice('GRIDCRAFT_SOURCE|'.length)
    .split('|')
    .map(value => decodeURIComponent(value))
  return {
    supplier,
    hvVoltage,
    hvProtection,
    transformerKva: Number(transformerKva) || 0,
    transformerType: transformerType === 'DRY-TYPE' ? 'DRY-TYPE' : 'PADMOUNT',
    supplierLimitAmps: Number(supplierLimitAmps) || 0,
  }
}

export function outgoingLoad(boards: BoardRow[], msbName: string, chassis?: string): number {
  return boards
    .filter(board => board.ParentBoard === msbName && (!chassis || board.Chassis === chassis) && board.Board && !isSpareRow(board))
    .reduce((total, board) => total + amps(board.BreakerSize), 0)
}

export function isSpareRow(board: BoardRow): boolean {
  return board.Board.toUpperCase().includes('SPARE') || board.Component.toUpperCase().includes('SPARE')
}

export function calculateSpares(loadAmps: number, percentage = 25): SparePlan {
  const targetAmps = Math.ceil(loadAmps * percentage / 100)
  let best: number[] | null = null

  const visit = (ratings: number[], startIndex: number, total: number, count160: number, has400: boolean) => {
    if (ratings.length === 4) {
      if (total >= targetAmps && has400 && (!best || total < sum(best))) best = [...ratings]
      return
    }
    if (best && total >= sum(best)) return
    for (let index = startIndex; index < STANDARD_SPARE_RATINGS.length; index++) {
      const rating = STANDARD_SPARE_RATINGS[index]
      if (rating === 160 && count160 >= 2) continue
      ratings.push(rating)
      visit(ratings, index, total + rating, count160 + (rating === 160 ? 1 : 0), has400 || rating === 400)
      ratings.pop()
    }
  }

  visit([], 0, 0, 0, false)
  const ratings: number[] = best ?? [400, 1600, 1600, 1600]
  return { loadAmps, percentage, targetAmps, providedAmps: sum(ratings), ratings }
}

export function distributeSpareRatings(ratings: number[], chassis: ChassisLoad[]): SpareAssignment[] {
  if (!chassis.length) return []
  const totalLoad = sum(chassis.map(item => item.loadAmps))
  const totalCapacity = sum(ratings)
  const assigned = new Map(chassis.map(item => [item.name, 0]))
  const targetFor = (item: ChassisLoad) => totalCapacity * (totalLoad ? item.loadAmps / totalLoad : 1 / chassis.length)

  return [...ratings].sort((left, right) => right - left).map(rating => {
    const destination = chassis.reduce((best, item) => {
      const deficit = targetFor(item) - (assigned.get(item.name) ?? 0)
      const bestDeficit = targetFor(best) - (assigned.get(best.name) ?? 0)
      return deficit > bestDeficit || (deficit === bestDeficit && item.loadAmps > best.loadAmps) ? item : best
    })
    assigned.set(destination.name, (assigned.get(destination.name) ?? 0) + rating)
    return { chassis: destination.name, rating }
  })
}

export function createDistributedSpareRows(msbName: string, level: string, chassis: ChassisLoad[], plan: SparePlan): BoardRow[] {
  return distributeSpareRatings(plan.ratings, chassis).map(({ rating, chassis: chassisName }, index) => ({
    ...emptyBoard(),
    Board: `SPARE ${index + 1} (${rating}A)`,
    ParentBoard: msbName,
    Level: level,
    Placement: 'ABOVE',
    Component: 'SPARE BREAKER',
    Description: `${plan.percentage}% calculated spare capacity`,
    Chassis: chassisName,
    BreakerSize: `${rating}A`,
    BreakerType: 'BREAKER',
    Notes: 'CALCULATED SPARE',
    Phase: '3',
  }))
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

export function createMsbRows(setup: MsbSetup): BoardRow[] {
  const rows = setup.chassis.map(chassis => ({
    ...emptyBoard(),
    Board: setup.name,
    Level: setup.level,
    'Bus Bar': chassis.busRating || setup.mainBusRating,
    Placement: 'SAME',
    Component: 'BUS BAR',
    Description: `${chassis.name} chassis`,
    Chassis: chassis.name,
    HasChildren: 'YES',
    Phase: '3',
  }))

  if (setup.connectedMainBus && setup.chassis.length > 1) {
    rows.push({
      ...emptyBoard(),
      Board: setup.name,
      Level: setup.level,
      'Bus Bar': setup.mainBusRating,
      Placement: 'BELOW',
      Component: 'BUS BAR',
      Description: 'Common main bus',
      BreakerSize: setup.incomingDevice,
      BreakerType: setup.incomingDevice ? 'BREAKER' : '',
      SecondBreaker: setup.incomingSecondDevice,
      SecondBreakerType: setup.incomingSecondDevice ? setup.incomingSecondDeviceType || 'BREAKER' : '',
      HasMeter: setup.incomingMeter,
      Notes: incomingSupplyNotes(setup.incomingSupply),
      HasChildren: 'YES',
      Phase: '3',
    })
    setup.chassis.forEach(chassis => rows.push({
      ...emptyBoard(),
      ParentBoard: setup.name,
      Level: setup.level,
      Placement: 'SAME',
      Component: chassis.incomerType || 'BREAKER',
      Description: `${chassis.name} incomer`,
      Chassis: chassis.name,
      BreakerSize: chassis.incomerSize,
      BreakerType: chassis.incomerType || 'BREAKER',
      HasMeter: chassis.meter,
      Phase: '3',
    }))
  }

  return rows
}

