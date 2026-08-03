import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { BoardRow, LevelRow } from './spreadsheet'

export interface TowerSceneData {
  levels: LevelRow[]
  boards: BoardRow[]
  msbNames: string[]
}

interface EnergyParticle {
  mesh: THREE.Mesh
  curve: THREE.CatmullRomCurve3
  offset: number
  speed: number
}

const palette = [0xf4bd43, 0x48b7a6, 0xe8664f, 0x7185b8, 0x3f88c5]

function curveTube(points: THREE.Vector3[], color: number, radius = 0.035, opacity = 0.72) {
  const curve = new THREE.CatmullRomCurve3(points)
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity })
  return { curve, mesh: new THREE.Mesh(new THREE.TubeGeometry(curve, 40, radius, 7, false), material) }
}

function equipmentKind(board: BoardRow) {
  if (board.Board.startsWith('MP-') || board.HasMeter) return 'meter'
  if (board.Board.startsWith('HOUSE-')) return 'house'
  if (board.Board.startsWith('APT-')) return 'apartment'
  return 'board'
}

function disposeObject(root: THREE.Object3D) {
  root.traverse(object => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
      object.geometry?.dispose()
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      materials.forEach(material => {
        if (material instanceof THREE.Material) material.dispose()
      })
    }
  })
}

export function mountTowerScene(container: HTMLElement, data: TowerSceneData): () => void {
  const canvasHost = container.querySelector<HTMLElement>('[data-tower-canvas]')!
  const selectedNode = container.querySelector<HTMLElement>('[data-tower-selected]')!
  const selectedDetail = container.querySelector<HTMLElement>('[data-tower-detail]')!
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.15
  canvasHost.replaceChildren(renderer.domElement)

  const scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2(0x0d1e22, 0.025)
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 120)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.autoRotate = true
  controls.autoRotateSpeed = 0.45
  controls.minDistance = 9
  controls.maxDistance = 55

  const sortedLevels = [...data.levels].sort((left, right) => left.elevation - right.elevation)
  const floorGap = Math.min(0.78, 17 / Math.max(sortedLevels.length - 1, 1))
  const towerHeight = Math.max(2, (sortedLevels.length - 1) * floorGap)
  camera.position.set(13, towerHeight * 0.58 + 3, 18)
  controls.target.set(0, towerHeight * 0.48, 0)

  scene.add(new THREE.HemisphereLight(0xbdeaff, 0x102024, 1.25))
  const keyLight = new THREE.DirectionalLight(0xffe6a3, 2.6)
  keyLight.position.set(-7, towerHeight + 6, 9)
  scene.add(keyLight)
  const rimLight = new THREE.PointLight(0x4cc9c0, 18, 35)
  rimLight.position.set(7, towerHeight * 0.65, -6)
  scene.add(rimLight)

  const world = new THREE.Group()
  scene.add(world)
  const floorMeshes: THREE.Mesh[] = []
  const animatedMaterials: THREE.MeshStandardMaterial[] = []
  const particles: EnergyParticle[] = []
  const pathGroup = new THREE.Group()
  world.add(pathGroup)

  const ground = new THREE.Mesh(
    new THREE.CylinderGeometry(8.5, 9.2, 0.22, 48),
    new THREE.MeshStandardMaterial({ color: 0x12292d, metalness: 0.35, roughness: 0.58 }),
  )
  ground.position.y = -0.24
  world.add(ground)
  const groundRing = new THREE.Mesh(
    new THREE.TorusGeometry(7.4, 0.035, 8, 96),
    new THREE.MeshBasicMaterial({ color: 0x356b70, transparent: true, opacity: 0.7 }),
  )
  groundRing.rotation.x = Math.PI / 2
  groundRing.position.y = -0.1
  world.add(groundRing)

  sortedLevels.forEach((level, floorIndex) => {
    const y = floorIndex * floorGap
    const levelBoards = data.boards.filter(board => board.Level === level.name && board.Board && board.ParentBoard)
    const hasMeter = levelBoards.some(board => equipmentKind(board) === 'meter')
    const hasHouse = levelBoards.some(board => equipmentKind(board) === 'house')
    const accent = hasMeter ? 0xf4bd43 : hasHouse ? 0x48b7a6 : 0x718b91
    const slabMaterial = new THREE.MeshStandardMaterial({ color: 0x254247, metalness: 0.22, roughness: 0.52, transparent: true, opacity: 0.92 })
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(4.55, 4.55, 0.11, 6), slabMaterial)
    slab.scale.z = 0.58
    slab.position.y = y
    slab.userData = { level: level.name, equipment: levelBoards.length, hasMeter, hasHouse, baseColor: slabMaterial.color.getHex() }
    world.add(slab)
    floorMeshes.push(slab)

    const rim = new THREE.Mesh(new THREE.TorusGeometry(4.18, 0.028, 6, 6), new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: hasMeter || hasHouse ? 0.95 : 0.32 }))
    rim.scale.z = 0.58
    rim.rotation.x = Math.PI / 2
    rim.rotation.z = Math.PI / 6
    rim.position.y = y + 0.07
    world.add(rim)

    const apartments = levelBoards.filter(board => equipmentKind(board) === 'apartment')
    apartments.forEach((_, index) => {
      const angle = (index / Math.max(apartments.length, 1)) * Math.PI * 2 + floorIndex * 0.11
      const lightMaterial = new THREE.MeshStandardMaterial({ color: 0xd9efe9, emissive: accent, emissiveIntensity: 0.45, roughness: 0.35 })
      const light = new THREE.Mesh(new THREE.IcosahedronGeometry(0.105, 0), lightMaterial)
      light.position.set(Math.cos(angle) * 4.18, y + 0.17, Math.sin(angle) * 2.42)
      light.userData.phase = index * 0.7 + floorIndex * 0.19
      world.add(light)
      animatedMaterials.push(lightMaterial)
    })

    if (hasMeter || hasHouse) {
      const serviceMaterial = new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.1, metalness: 0.28, roughness: 0.3 })
      const service = new THREE.Mesh(hasMeter ? new THREE.OctahedronGeometry(0.24) : new THREE.DodecahedronGeometry(0.2), serviceMaterial)
      service.position.set(-3.62, y + 0.28, 1.55)
      service.userData.phase = floorIndex * 0.4
      world.add(service)
      animatedMaterials.push(serviceMaterial)
    }
  })

  const facadeMaterial = new THREE.MeshPhysicalMaterial({ color: 0x35575c, transparent: true, opacity: 0.13, transmission: 0.25, roughness: 0.28, side: THREE.DoubleSide })
  const facade = new THREE.Mesh(new THREE.CylinderGeometry(4.48, 4.48, towerHeight + 0.5, 6, 1, true), facadeMaterial)
  facade.scale.z = 0.58
  facade.position.y = towerHeight / 2
  world.add(facade)

  const transformer = new THREE.Group()
  const transformerMaterial = new THREE.MeshStandardMaterial({ color: 0xe8664f, emissive: 0x8a2418, emissiveIntensity: 0.65, metalness: 0.55, roughness: 0.25 })
  for (const offset of [-0.28, 0.28]) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.13, 10, 32), transformerMaterial)
    coil.rotation.y = Math.PI / 2
    coil.position.x = offset
    transformer.add(coil)
  }
  transformer.add(new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 1.35, 16), new THREE.MeshStandardMaterial({ color: 0xf4bd43, metalness: 0.65, roughness: 0.22 })))
  transformer.rotation.z = Math.PI / 2
  transformer.position.set(-7.1, 0.65, 0)
  world.add(transformer)

  const sourceMastMaterial = new THREE.MeshStandardMaterial({ color: 0x7da1a6, metalness: 0.7, roughness: 0.32 })
  const sourceMast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 2.4, 10), sourceMastMaterial)
  sourceMast.position.set(-9.1, 1.1, 0)
  world.add(sourceMast)
  for (const y of [1.65, 2.0]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.45, 8), sourceMastMaterial)
    arm.rotation.z = Math.PI / 2
    arm.position.set(-9.1, y, 0)
    world.add(arm)
  }

  data.msbNames.forEach((msbName, index) => {
    const color = palette[index % palette.length]
    const z = (index - (data.msbNames.length - 1) / 2) * 1.15
    const msbMaterial = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.65, metalness: 0.45, roughness: 0.28 })
    const msb = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.6, 6, 14), msbMaterial)
    msb.rotation.z = Math.PI / 2
    msb.position.set(-4.9, 0.45, z)
    msb.userData.phase = index
    world.add(msb)
    animatedMaterials.push(msbMaterial)

    const sourceRoute = curveTube([
      new THREE.Vector3(-9.1, 1.75, 0), new THREE.Vector3(-8.2, 2.2, 0), new THREE.Vector3(-7.1, 1.25, 0),
      new THREE.Vector3(-6.2, 0.48, z), new THREE.Vector3(-4.9, 0.45, z),
    ], color, 0.045, 0.82)
    pathGroup.add(sourceRoute.mesh)
    const riserX = -3.55 + index * (7.1 / Math.max(data.msbNames.length - 1, 1))
    const riserRoute = curveTube([
      new THREE.Vector3(-4.9, 0.45, z), new THREE.Vector3(riserX, 0.45, z), new THREE.Vector3(riserX, towerHeight + 0.2, z),
    ], color, 0.045, 0.65)
    pathGroup.add(riserRoute.mesh)

    for (let particleIndex = 0; particleIndex < 9; particleIndex++) {
      const particleMaterial = new THREE.MeshBasicMaterial({ color })
      const particle = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), particleMaterial)
      particle.add(new THREE.PointLight(color, 0.7, 1.5))
      world.add(particle)
      particles.push({ mesh: particle, curve: particleIndex < 3 ? sourceRoute.curve : riserRoute.curve, offset: particleIndex / 9, speed: 0.07 + index * 0.006 })
    }

    sortedLevels.forEach((level, floorIndex) => {
      const belongsToMsb = data.boards.some(board => board.Level === level.name && board.ParentBoard === msbName && board.Board)
      if (!belongsToMsb) return
      const y = floorIndex * floorGap + 0.08
      const side = index % 2 ? 1 : -1
      const branch = curveTube([
        new THREE.Vector3(riserX, y, z), new THREE.Vector3(riserX + side * 0.55, y + 0.12, z), new THREE.Vector3(side * 3.6, y + 0.12, z),
      ], color, 0.018, 0.35)
      pathGroup.add(branch.mesh)
    })
  })

  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  let hovered: THREE.Mesh | null = null
  let paused = false
  let surgeUntil = 0
  let disposed = false
  const timer = new THREE.Timer()
  timer.connect(document)

  const resetHighlight = () => {
    if (!hovered) return
    const material = hovered.material as THREE.MeshStandardMaterial
    material.color.setHex(hovered.userData.baseColor)
    material.emissive.setHex(0x000000)
    hovered.scale.set(1, 1, 0.58)
    hovered = null
  }

  const updatePointer = (event: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(pointer, camera)
    const hit = raycaster.intersectObjects(floorMeshes, false)[0]
    resetHighlight()
    if (!hit) { renderer.domElement.style.cursor = 'grab'; return }
    hovered = hit.object as THREE.Mesh
    const material = hovered.material as THREE.MeshStandardMaterial
    material.color.setHex(0x3d686e)
    material.emissive.setHex(hovered.userData.hasMeter ? 0xf4bd43 : hovered.userData.hasHouse ? 0x48b7a6 : 0x244d52)
    hovered.scale.set(1.025, 1, 0.6)
    renderer.domElement.style.cursor = 'pointer'
  }

  const selectFloor = () => {
    if (!hovered) return
    selectedNode.textContent = hovered.userData.level
    const service = hovered.userData.hasMeter ? 'meter panel' : hovered.userData.hasHouse ? 'house board' : 'apartment distribution'
    selectedDetail.textContent = `${hovered.userData.equipment} outgoing boards · ${service}`
    controls.target.y = hovered.position.y
  }

  renderer.domElement.addEventListener('pointermove', updatePointer)
  renderer.domElement.addEventListener('click', selectFloor)
  renderer.domElement.addEventListener('pointerleave', resetHighlight)
  container.querySelector('[data-tower-action="surge"]')?.addEventListener('click', () => { surgeUntil = performance.now() + 3600 })
  container.querySelector('[data-tower-action="reset"]')?.addEventListener('click', () => {
    camera.position.set(13, towerHeight * 0.58 + 3, 18)
    controls.target.set(0, towerHeight * 0.48, 0)
  })
  const pauseButton = container.querySelector<HTMLButtonElement>('[data-tower-action="pause"]')
  pauseButton?.addEventListener('click', () => {
    paused = !paused
    controls.autoRotate = !paused
    pauseButton.classList.toggle('active', paused)
    pauseButton.title = paused ? 'Resume energy' : 'Pause energy'
  })

  const resize = () => {
    const width = Math.max(1, canvasHost.clientWidth)
    const height = Math.max(1, canvasHost.clientHeight)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(canvasHost)
  resize()

  const animate = (timestamp?: number) => {
    if (disposed) return
    requestAnimationFrame(animate)
    timer.update(timestamp)
    const elapsed = timer.getElapsed()
    const surge = performance.now() < surgeUntil ? 3.4 : 1
    if (!paused) {
      particles.forEach(particle => {
        const point = particle.curve.getPointAt((elapsed * particle.speed * surge + particle.offset) % 1)
        particle.mesh.position.copy(point)
        particle.mesh.scale.setScalar(surge > 1 ? 1.65 : 1 + Math.sin(elapsed * 4 + particle.offset * 10) * 0.18)
      })
      animatedMaterials.forEach((material, index) => { material.emissiveIntensity = 0.55 + Math.sin(elapsed * 2.2 + index * 0.7) * 0.22 + (surge > 1 ? 0.8 : 0) })
      groundRing.rotation.z = elapsed * 0.08
    }
    controls.update()
    renderer.render(scene, camera)
  }
  animate()

  return () => {
    disposed = true
    resizeObserver.disconnect()
    controls.dispose()
    timer.dispose()
    renderer.domElement.removeEventListener('pointermove', updatePointer)
    renderer.domElement.removeEventListener('click', selectFloor)
    renderer.domElement.removeEventListener('pointerleave', resetHighlight)
    disposeObject(scene)
    renderer.dispose()
    renderer.forceContextLoss()
    canvasHost.replaceChildren()
  }
}