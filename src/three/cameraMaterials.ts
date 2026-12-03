import * as THREE from 'three';

export interface SecurityCameraMaterialSet {
  armorMain: THREE.MeshPhysicalMaterial;
  armorHood: THREE.MeshPhysicalMaterial;
  castMount: THREE.MeshStandardMaterial;
  machinedSteel: THREE.MeshPhysicalMaterial;
  darkRecess: THREE.MeshStandardMaterial;
  conduitRubber: THREE.MeshStandardMaterial;
  lensGlass: THREE.MeshPhysicalMaterial;
  lensIris: THREE.MeshStandardMaterial;
  sensorGlow: THREE.MeshStandardMaterial;
  statusLed: THREE.MeshStandardMaterial;
  irEmitter: THREE.MeshStandardMaterial;
  textures: THREE.Texture[];
  dispose: () => void;
}

/** Deterministic pseudo-random generator for reproducible industrial weathering */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createWeatheredMetalTextures(maxAnisotropy: number): {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = mulberry32(4219);

  // Albedo canvas: weathered dark tactical olive-gunmetal alloy matching Sketchfab ref
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  // Roughness canvas (linear)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  // Bump canvas (linear)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (aCtx && rCtx && bCtx) {
    // Base weathered olive-slate metallic coat
    aCtx.fillStyle = '#474f48';
    aCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = '#9e9e9e';
    rCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // Subtle directional brushed grain
    for (let i = 0; i < 420; i++) {
      const y = rand() * size;
      const x = rand() * size;
      const len = 18 + rand() * 75;
      const shade = rand() > 0.5 ? 'rgba(190, 205, 194, 0.055)' : 'rgba(18, 22, 20, 0.08)';
      aCtx.fillStyle = shade;
      aCtx.fillRect(x, y, len, 1.2);

      const rVal = Math.floor(115 + rand() * 85);
      rCtx.fillStyle = `rgba(${rVal}, ${rVal}, ${rVal}, 0.25)`;
      rCtx.fillRect(x, y, len, 1.4);

      const bVal = Math.floor(108 + rand() * 42);
      bCtx.fillStyle = `rgba(${bVal}, ${bVal}, ${bVal}, 0.35)`;
      bCtx.fillRect(x, y, len, 1.2);
    }

    // Mottled grime & industrial wear blotches
    for (let i = 0; i < 65; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const radius = 8 + rand() * 26;
      const dark = rand() > 0.35;
      const grad = aCtx.createRadialGradient(x, y, 1, x, y, radius);
      grad.addColorStop(
        0,
        dark ? 'rgba(24, 29, 27, 0.14)' : 'rgba(155, 168, 158, 0.09)',
      );
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      aCtx.fillStyle = grad;
      aCtx.beginPath();
      aCtx.arc(x, y, radius, 0, Math.PI * 2);
      aCtx.fill();

      const rGrad = rCtx.createRadialGradient(x, y, 1, x, y, radius);
      rGrad.addColorStop(
        0,
        dark ? 'rgba(215, 215, 215, 0.24)' : 'rgba(70, 70, 70, 0.2)',
      );
      rGrad.addColorStop(1, 'rgba(150, 150, 150, 0)');
      rCtx.fillStyle = rGrad;
      rCtx.beginPath();
      rCtx.arc(x, y, radius, 0, Math.PI * 2);
      rCtx.fill();
    }

    // Crisp panel seam groove & micro-scratches
    aCtx.strokeStyle = 'rgba(20, 24, 22, 0.22)';
    aCtx.lineWidth = 1;
    bCtx.strokeStyle = 'rgba(35, 35, 35, 0.65)';
    bCtx.lineWidth = 1.2;
    for (const pos of [64, 192]) {
      aCtx.beginPath();
      aCtx.moveTo(0, pos);
      aCtx.lineTo(size, pos);
      aCtx.stroke();

      bCtx.beginPath();
      bCtx.moveTo(0, pos);
      bCtx.lineTo(size, pos);
      bCtx.stroke();
    }
  }

  const albedo = new THREE.CanvasTexture(albedoCanvas);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = maxAnisotropy;

  const roughness = new THREE.CanvasTexture(roughCanvas);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.anisotropy = maxAnisotropy;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.colorSpace = THREE.NoColorSpace;
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = maxAnisotropy;

  return { albedo, roughness, bump };
}

export function createSecurityCameraMaterials(
  isSoftwareGl: boolean,
  maxAnisotropy: number,
): SecurityCameraMaterialSet {
  const { albedo, roughness, bump } = createWeatheredMetalTextures(maxAnisotropy);
  const textures: THREE.Texture[] = [albedo, roughness, bump];

  // Primary armored chassis hull — weathered tactical olive-slate titanium
  const armorMain = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: albedo,
    roughnessMap: roughness,
    bumpMap: bump,
    bumpScale: 0.015,
    metalness: 0.62,
    roughness: 0.56,
    clearcoat: 0.12,
    clearcoatRoughness: 0.55,
    envMapIntensity: 1.15,
  });

  // Overhanging brow hood — slightly lighter weathered steel-olive for crisp silhouette contrast
  const armorHood = new THREE.MeshPhysicalMaterial({
    color: 0xd9e0da,
    map: albedo,
    roughnessMap: roughness,
    bumpMap: bump,
    bumpScale: 0.018,
    metalness: 0.72,
    roughness: 0.44,
    clearcoat: 0.18,
    clearcoatRoughness: 0.45,
    envMapIntensity: 1.25,
  });

  // Heavy cast-alloy wall bracket, arm & turret base — darker matte gunmetal
  const castMount = new THREE.MeshStandardMaterial({
    color: 0x353c3a,
    roughnessMap: roughness,
    bumpMap: bump,
    bumpScale: 0.02,
    metalness: 0.68,
    roughness: 0.68,
    envMapIntensity: 1.05,
  });

  // Machined brushed titanium/steel bolts, lens rings & pivot axles
  const machinedSteel = new THREE.MeshPhysicalMaterial({
    color: 0x9aa9b2,
    metalness: 0.94,
    roughness: 0.22,
    anisotropy: 0.65,
    envMapIntensity: 1.4,
  });

  // Deep matte dark interior cavity & cooling vent slots
  const darkRecess = new THREE.MeshStandardMaterial({
    color: 0x111619,
    metalness: 0.35,
    roughness: 0.86,
    envMapIntensity: 0.5,
  });

  // Matte braided rubber power cable & lens gasket
  const conduitRubber = new THREE.MeshStandardMaterial({
    color: 0x1d2326,
    metalness: 0.08,
    roughness: 0.9,
    envMapIntensity: 0.4,
  });

  // Multi-coated optical sapphire objective lens glass
  const lensGlass = new THREE.MeshPhysicalMaterial({
    color: 0x16394a,
    metalness: 0.05,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.72,
    thickness: 0.8,
    attenuationColor: new THREE.Color(0x3ab6d1),
    attenuationDistance: 1.4,
    transmission: isSoftwareGl ? 0 : 0.78,
    transparent: true,
    opacity: isSoftwareGl ? 0.52 : 0.94,
    depthWrite: false,
    envMapIntensity: 1.8,
  });

  // Concentric internal optical iris baffle
  const lensIris = new THREE.MeshStandardMaterial({
    color: 0x1c2b35,
    metalness: 0.88,
    roughness: 0.25,
    envMapIntensity: 1.4,
  });

  // Deep cyan-blue optical CMOS sensor reflection core
  const sensorGlow = new THREE.MeshStandardMaterial({
    color: 0x78e3f5,
    emissive: 0x4ccce2,
    emissiveIntensity: 1.45,
    metalness: 0.2,
    roughness: 0.15,
  });

  // Static glacial-cyan telemetry indicator diode on front bezel
  const statusLed = new THREE.MeshStandardMaterial({
    color: 0xaef1fc,
    emissive: 0x78e3f5,
    emissiveIntensity: 2.2,
    roughness: 0.15,
    metalness: 0.1,
  });

  // Dark ruby-tinted IR night-vision emitters around the aperture
  const irEmitter = new THREE.MeshStandardMaterial({
    color: 0x2a141a,
    emissive: 0x7a1c28,
    emissiveIntensity: 0.65,
    roughness: 0.2,
    metalness: 0.4,
  });

  const materials: THREE.Material[] = [
    armorMain,
    armorHood,
    castMount,
    machinedSteel,
    darkRecess,
    conduitRubber,
    lensGlass,
    lensIris,
    sensorGlow,
    statusLed,
    irEmitter,
  ];

  return {
    armorMain,
    armorHood,
    castMount,
    machinedSteel,
    darkRecess,
    conduitRubber,
    lensGlass,
    lensIris,
    sensorGlow,
    statusLed,
    irEmitter,
    textures,
    dispose: () => {
      materials.forEach((m) => m.dispose());
      textures.forEach((t) => t.dispose());
    },
  };
}
