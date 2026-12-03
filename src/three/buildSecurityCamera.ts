import * as THREE from 'three';
import type { SecurityCameraMaterialSet } from './cameraMaterials';

export interface SecurityCameraRig {
  root: THREE.Group;
  yawPivot: THREE.Group;
  pitchPivot: THREE.Group;
  geometries: THREE.BufferGeometry[];
  dispose: () => void;
}

/**
 * Helper to create a chamfered octagonal 2D profile shape centered at (0, 0).
 */
function createChamferedRectShape(
  width: number,
  height: number,
  chamfer: number,
): THREE.Shape {
  const hw = width / 2;
  const hh = height / 2;
  const c = Math.min(chamfer, hw * 0.45, hh * 0.45);
  const s = new THREE.Shape();
  s.moveTo(-hw + c, -hh);
  s.lineTo(hw - c, -hh);
  s.lineTo(hw, -hh + c);
  s.lineTo(hw, hh - c);
  s.lineTo(hw - c, hh);
  s.lineTo(-hw + c, hh);
  s.lineTo(-hw, hh - c);
  s.lineTo(-hw, -hh + c);
  s.closePath();
  return s;
}

/**
 * Helper to create an inverted-U armored sun-hood cross-section wrapping the upper chassis.
 */
function createVisorCrossSection(
  outerW: number,
  topY: number,
  sideDrop: number,
  wallThick: number,
): THREE.Shape {
  const hw = outerW / 2;
  const ihw = hw - wallThick;
  const bevel = 0.085;
  const s = new THREE.Shape();
  s.moveTo(-hw, topY - sideDrop);
  s.lineTo(-hw, topY - bevel);
  s.lineTo(-hw + bevel, topY);
  s.lineTo(hw - bevel, topY);
  s.lineTo(hw, topY - bevel);
  s.lineTo(hw, topY - sideDrop);
  s.lineTo(ihw, topY - sideDrop);
  s.lineTo(ihw, topY - bevel * 0.9 - wallThick * 0.4);
  s.lineTo(ihw - bevel * 0.65, topY - wallThick);
  s.lineTo(-ihw + bevel * 0.65, topY - wallThick);
  s.lineTo(-ihw, topY - bevel * 0.9 - wallThick * 0.4);
  s.lineTo(-ihw, topY - sideDrop);
  s.closePath();
  return s;
}

/**
 * Builds the composite articulated Sci-Fi Security Camera matching the Sketchfab
 * industrial armored CCTV silhouette:
 * - Static bolted wall mounting plate + cantilevered reinforced bracket arm + pedestal collar
 * - Yaw swivel turret drum + twin-cheek clevis yoke (rotates on Y)
 * - Armored camera chassis + overhanging weather visor + top sensor dome + cooling ribs +
 *   recessed octagonal bezel + multi-stage sapphire optical lens + curved conduit cable (tilts on X)
 */
export function buildSecurityCamera(
  mats: SecurityCameraMaterialSet,
  castShadows: boolean,
): SecurityCameraRig {
  const geometries: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(geo: T): T => {
    geometries.push(geo);
    return geo;
  };
  const makeMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    renderOrder = 0,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadows;
    mesh.receiveShadow = castShadows;
    if (renderOrder !== 0) mesh.renderOrder = renderOrder;
    return mesh;
  };

  const root = new THREE.Group();
  root.name = 'SecurityCameraRoot';

  // Reusable small hardware bolt geometry
  const hexBoltGeo = track(new THREE.CylinderGeometry(0.036, 0.036, 0.042, 6));
  const microScrewGeo = track(new THREE.CylinderGeometry(0.018, 0.018, 0.025, 6));

  // =========================================================================
  // 1. STATIC WALL MOUNT & CANTILEVERED BRACKET ARM (rear-right anchored)
  // =========================================================================
  const wallMountGroup = new THREE.Group();
  wallMountGroup.name = 'WallMountAssembly';
  root.add(wallMountGroup);

  // Pedestal base collar directly below yaw turret at (0, -0.58, 0)
  const pedestalCollarGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -0.22),
        new THREE.Vector2(0.24, -0.22),
        new THREE.Vector2(0.27, -0.18),
        new THREE.Vector2(0.27, -0.06),
        new THREE.Vector2(0.23, -0.02),
        new THREE.Vector2(0.23, 0.05),
        new THREE.Vector2(0.01, 0.05),
      ],
      28,
    ),
  );
  const pedestalCollar = makeMesh(pedestalCollarGeo, mats.castMount);
  pedestalCollar.position.set(0, -0.56, 0);
  wallMountGroup.add(pedestalCollar);

  // Machined bearing flange ring between pedestal and swivel turret
  const bearingRingGeo = track(new THREE.CylinderGeometry(0.245, 0.245, 0.032, 28));
  const bearingRing = makeMesh(bearingRingGeo, mats.machinedSteel);
  bearingRing.position.set(0, -0.505, 0);
  wallMountGroup.add(bearingRing);

  // Angled bracket assembly extending from turret pedestal back-right to wall plate
  const armPivot = new THREE.Group();
  armPivot.position.set(0, -0.68, 0);
  armPivot.rotation.y = -0.78; // Extends toward rear-right (+X, -Z) for iconic 3/4 silhouette
  wallMountGroup.add(armPivot);

  // Heavy horizontal square-section cantilever arm
  const armBeamGeo = track(
    new THREE.ExtrudeGeometry(createChamferedRectShape(0.26, 0.22, 0.035), {
      depth: 0.92,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 2,
    }),
  );
  armBeamGeo.translate(0, 0, -0.92);
  const armBeam = makeMesh(armBeamGeo, mats.castMount);
  armPivot.add(armBeam);

  // Triangular upper structural reinforcement gusset along the cantilever arm
  const gussetShape = new THREE.Shape();
  gussetShape.moveTo(0, 0);
  gussetShape.lineTo(0.66, 0);
  gussetShape.lineTo(0, 0.24);
  gussetShape.closePath();
  const gussetGeo = track(
    new THREE.ExtrudeGeometry(gussetShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.01,
      bevelSegments: 1,
    }),
  );
  gussetGeo.rotateY(Math.PI / 2);
  gussetGeo.translate(-0.045, 0.1, -0.9);
  const gusset = makeMesh(gussetGeo, mats.castMount);
  armPivot.add(gusset);

  // Heavy bolted rectangular wall mounting plate at the back of the arm
  const wallPlateGeo = track(
    new THREE.ExtrudeGeometry(createChamferedRectShape(0.84, 0.94, 0.07), {
      depth: 0.09,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 2,
    }),
  );
  wallPlateGeo.translate(0, 0.04, -1.03);
  const wallPlate = makeMesh(wallPlateGeo, mats.castMount);
  armPivot.add(wallPlate);

  // Recessed reinforcement inner flange on the wall plate
  const wallInnerGeo = track(
    new THREE.ExtrudeGeometry(createChamferedRectShape(0.56, 0.64, 0.05), {
      depth: 0.05,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
    }),
  );
  wallInnerGeo.translate(0, 0.04, -0.94);
  const wallInner = makeMesh(wallInnerGeo, mats.armorMain);
  armPivot.add(wallInner);

  // 4 corner hex anchor bolts on the wall plate
  const plateBoltOffsets: [number, number][] = [
    [-0.31, -0.32],
    [0.31, -0.32],
    [-0.31, 0.4],
    [0.31, 0.4],
  ];
  for (const [bx, by] of plateBoltOffsets) {
    const bolt = makeMesh(hexBoltGeo, mats.machinedSteel);
    bolt.rotation.x = Math.PI / 2;
    bolt.position.set(bx, by, -0.915);
    armPivot.add(bolt);
  }

  // Collar bolt ring around arm-to-wall-plate flange
  const collarFlangeGeo = track(new THREE.BoxGeometry(0.36, 0.34, 0.07));
  const collarFlange = makeMesh(collarFlangeGeo, mats.castMount);
  collarFlange.position.set(0, 0.0, -0.87);
  armPivot.add(collarFlange);

  // Braided armored power conduit curving neatly from the pedestal down into the arm collar
  const cableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.06, -0.42, -0.14),
    new THREE.Vector3(0.18, -0.58, -0.34),
    new THREE.Vector3(0.36, -0.82, -0.44),
    new THREE.Vector3(0.54, -0.76, -0.56),
  ]);
  const cableGeo = track(new THREE.TubeGeometry(cableCurve, 28, 0.044, 10, false));
  const cableMesh = makeMesh(cableGeo, mats.conduitRubber);
  wallMountGroup.add(cableMesh);

  // =========================================================================
  // 2. YAW TURRET & CLEVIS YOKE (rotates smoothly around local Y)
  // =========================================================================
  const yawPivot = new THREE.Group();
  yawPivot.name = 'YawTurretPivot';
  yawPivot.position.set(0, -0.49, 0);
  root.add(yawPivot);

  // Lathed rotating swivel drum
  const turretDrumGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, 0.0),
        new THREE.Vector2(0.22, 0.0),
        new THREE.Vector2(0.22, 0.09),
        new THREE.Vector2(0.185, 0.115),
        new THREE.Vector2(0.185, 0.175),
        new THREE.Vector2(0.21, 0.2),
        new THREE.Vector2(0.21, 0.26),
        new THREE.Vector2(0.01, 0.26),
      ],
      28,
    ),
  );
  const turretDrum = makeMesh(turretDrumGeo, mats.armorMain);
  yawPivot.add(turretDrum);

  // Dual yoke cheek forks rising to hold the camera head pitch axle
  const cheekShape = new THREE.Shape();
  cheekShape.moveTo(-0.14, 0);
  cheekShape.lineTo(0.14, 0);
  cheekShape.lineTo(0.1, 0.34);
  cheekShape.lineTo(-0.1, 0.34);
  cheekShape.closePath();
  const cheekGeo = track(
    new THREE.ExtrudeGeometry(cheekShape, {
      depth: 0.055,
      bevelEnabled: true,
      bevelThickness: 0.01,
      bevelSize: 0.01,
      bevelSegments: 2,
    }),
  );
  cheekGeo.rotateY(Math.PI / 2);

  const leftCheek = makeMesh(cheekGeo, mats.castMount);
  leftCheek.position.set(-0.205, 0.21, 0);
  yawPivot.add(leftCheek);

  const rightCheek = makeMesh(cheekGeo, mats.castMount);
  rightCheek.position.set(0.15, 0.21, 0);
  yawPivot.add(rightCheek);

  // Horizontal stainless pitch axle pin & end caps across the yoke
  const axleGeo = track(new THREE.CylinderGeometry(0.068, 0.068, 0.48, 20));
  axleGeo.rotateZ(Math.PI / 2);
  const axle = makeMesh(axleGeo, mats.machinedSteel);
  axle.position.set(0, 0.47, 0);
  yawPivot.add(axle);

  // =========================================================================
  // 3. PITCH CAMERA HEAD (armored chassis, brow hood, ribs, lens — tilts on X)
  // =========================================================================
  const pitchPivot = new THREE.Group();
  pitchPivot.name = 'PitchHeadPivot';
  pitchPivot.position.set(0, 0.47, 0);
  yawPivot.add(pitchPivot);

  // Underside saddle block connecting head to pitch axle
  const saddleGeo = track(new THREE.BoxGeometry(0.28, 0.16, 0.36));
  const saddle = makeMesh(saddleGeo, mats.castMount);
  saddle.position.set(0, 0.05, 0.02);
  pitchPivot.add(saddle);

  // Main armored chassis body (centered vertically at y = 0.38, spanning z = -0.82 to +0.62)
  const bodyLength = 1.42;
  const bodyGeo = track(
    new THREE.ExtrudeGeometry(createChamferedRectShape(0.68, 0.56, 0.075), {
      depth: bodyLength,
      bevelEnabled: true,
      bevelThickness: 0.028,
      bevelSize: 0.025,
      bevelSegments: 2,
    }),
  );
  bodyGeo.translate(0, 0.38, -0.78);
  const bodyMesh = makeMesh(bodyGeo, mats.armorMain);
  pitchPivot.add(bodyMesh);

  // Iconic overhanging sloped armored weather visor / sun hood wrapping top & upper cheeks
  const hoodLength = 1.72;
  const hoodGeo = track(
    new THREE.ExtrudeGeometry(createVisorCrossSection(0.84, 0.75, 0.34, 0.062), {
      depth: hoodLength,
      bevelEnabled: true,
      bevelThickness: 0.022,
      bevelSize: 0.02,
      bevelSegments: 2,
    }),
  );
  hoodGeo.translate(0, 0, -0.82);
  const hoodMesh = makeMesh(hoodGeo, mats.armorHood);
  pitchPivot.add(hoodMesh);

  // Front angled brow lip extending even further forward over the lens (distinctive Sketchfab overhang)
  const browLipGeo = track(new THREE.BoxGeometry(0.82, 0.055, 0.24));
  const browLip = makeMesh(browLipGeo, mats.armorHood);
  browLip.position.set(0, 0.705, 0.96);
  browLip.rotation.x = 0.14;
  pitchPivot.add(browLip);

  // Top center sensor/antenna nub on the upper visor ridge (seen clearly on the Sketchfab model!)
  const topNubBaseGeo = track(new THREE.CylinderGeometry(0.085, 0.105, 0.065, 16));
  const topNubBase = makeMesh(topNubBaseGeo, mats.castMount);
  topNubBase.position.set(0, 0.78, 0.18);
  pitchPivot.add(topNubBase);

  const topNubCapGeo = track(new THREE.CylinderGeometry(0.055, 0.072, 0.055, 16));
  const topNubCap = makeMesh(topNubCapGeo, mats.machinedSteel);
  topNubCap.position.set(0, 0.835, 0.18);
  pitchPivot.add(topNubCap);

  // Top visor mounting bolts (4 fasteners along top flank edges)
  const hoodBolts: [number, number][] = [
    [-0.31, 0.62],
    [0.31, 0.62],
    [-0.31, -0.58],
    [0.31, -0.58],
  ];
  for (const [hx, hz] of hoodBolts) {
    const bolt = makeMesh(microScrewGeo, mats.machinedSteel);
    bolt.position.set(hx, 0.765, hz);
    pitchPivot.add(bolt);
  }

  // Layered side armor plates + horizontal rear heat-sink cooling fins on both sides
  const sidePlateGeo = track(
    new THREE.ExtrudeGeometry(createChamferedRectShape(0.84, 0.26, 0.03), {
      depth: 0.045,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 1,
    }),
  );
  sidePlateGeo.rotateY(Math.PI / 2);

  for (const side of [-1, 1] as const) {
    const plate = makeMesh(sidePlateGeo, mats.castMount);
    plate.position.set(side * 0.345 - (side > 0 ? 0 : 0.045), 0.33, -0.1);
    pitchPivot.add(plate);

    // 5 crisp machined cooling ribs along the rear flank
    const ribGeo = track(new THREE.BoxGeometry(0.04, 0.022, 0.44));
    for (let r = 0; r < 5; r++) {
      const rib = makeMesh(ribGeo, mats.machinedSteel);
      rib.position.set(side * 0.382, 0.23 + r * 0.048, -0.44);
      pitchPivot.add(rib);
    }

    // Side recessed service panel accent seam
    const ventSlotGeo = track(new THREE.BoxGeometry(0.018, 0.12, 0.24));
    const ventSlot = makeMesh(ventSlotGeo, mats.darkRecess);
    ventSlot.position.set(side * 0.388, 0.34, 0.22);
    pitchPivot.add(ventSlot);
  }

  // Rear bulkhead cap + exhaust louvre + strain-relief cable grommet
  const rearCapGeo = track(
    new THREE.ExtrudeGeometry(createChamferedRectShape(0.56, 0.44, 0.06), {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
    }),
  );
  rearCapGeo.translate(0, 0.38, -0.92);
  const rearCap = makeMesh(rearCapGeo, mats.castMount);
  pitchPivot.add(rearCap);

  const rearGrommetGeo = track(new THREE.CylinderGeometry(0.062, 0.075, 0.11, 14));
  rearGrommetGeo.rotateX(Math.PI / 2);
  const rearGrommet = makeMesh(rearGrommetGeo, mats.conduitRubber);
  rearGrommet.position.set(0, 0.24, -0.96);
  pitchPivot.add(rearGrommet);

  // Short articulated loop connecting rear grommet down toward the turret head
  const headLoopCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.24, -0.97),
    new THREE.Vector3(0, 0.14, -1.08),
    new THREE.Vector3(0.03, 0.04, -0.78),
    new THREE.Vector3(0.05, 0.06, -0.4),
  ]);
  const headLoopGeo = track(new THREE.TubeGeometry(headLoopCurve, 18, 0.036, 8, false));
  const headLoop = makeMesh(headLoopGeo, mats.conduitRubber);
  pitchPivot.add(headLoop);

  // =========================================================================
  // 4. FRONT ARMORED BEZEL & MULTI-STAGE OPTICAL LENS ASSEMBLY (+Z face)
  // =========================================================================
  const frontFaceZ = 0.65;

  // Heavy recessed armored front shroud frame
  const bezelOuter = createChamferedRectShape(0.64, 0.54, 0.07);
  const bezelHole = new THREE.Path();
  bezelHole.absarc(0, 0, 0.215, 0, Math.PI * 2, true);
  bezelOuter.holes.push(bezelHole);

  const bezelGeo = track(
    new THREE.ExtrudeGeometry(bezelOuter, {
      depth: 0.13,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 2,
    }),
  );
  bezelGeo.translate(0, 0.38, frontFaceZ);
  const bezelMesh = makeMesh(bezelGeo, mats.castMount);
  pitchPivot.add(bezelMesh);

  // Dark matte optical recessed backing plate behind the aperture
  const backingGeo = track(new THREE.CircleGeometry(0.24, 32));
  const backing = makeMesh(backingGeo, mats.darkRecess);
  backing.position.set(0, 0.38, frontFaceZ + 0.01);
  pitchPivot.add(backing);

  // 4 corner socket screws on the front bezel
  const bezelCorners: [number, number][] = [
    [-0.245, 0.175],
    [0.245, 0.175],
    [-0.245, 0.585],
    [0.245, 0.585],
  ];
  for (const [cx, cy] of bezelCorners) {
    const screw = makeMesh(microScrewGeo, mats.machinedSteel);
    screw.rotation.x = Math.PI / 2;
    screw.position.set(cx, cy, frontFaceZ + 0.145);
    pitchPivot.add(screw);
  }

  // Static glacial-cyan telemetry indicator diode (upper-left of bezel)
  const ledGeo = track(new THREE.SphereGeometry(0.022, 12, 12));
  const statusLed = makeMesh(ledGeo, mats.statusLed);
  statusLed.position.set(-0.225, 0.525, frontFaceZ + 0.148);
  pitchPivot.add(statusLed);

  // Subtle dark-ruby IR night-vision diodes embedded along bottom bezel arc
  const irDotGeo = track(new THREE.CylinderGeometry(0.016, 0.016, 0.02, 12));
  irDotGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < 6; i++) {
    const angle = -Math.PI * 0.8 + (i / 5) * Math.PI * 0.6;
    const irDot = makeMesh(irDotGeo, mats.irEmitter);
    irDot.position.set(
      Math.cos(angle) * 0.245,
      0.38 + Math.sin(angle) * 0.21,
      frontFaceZ + 0.14,
    );
    pitchPivot.add(irDot);
  }

  // Stepped cylindrical optical lens barrel (LatheGeometry rotated to +Z)
  const barrelGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.14, 0.0),
        new THREE.Vector2(0.215, 0.0),
        new THREE.Vector2(0.215, 0.09),
        new THREE.Vector2(0.195, 0.115),
        new THREE.Vector2(0.195, 0.19),
        new THREE.Vector2(0.18, 0.215),
        new THREE.Vector2(0.15, 0.215),
        new THREE.Vector2(0.142, 0.13),
        new THREE.Vector2(0.125, 0.05),
      ],
      36,
    ),
  );
  barrelGeo.rotateX(Math.PI / 2);
  const barrelMesh = makeMesh(barrelGeo, mats.darkRecess);
  barrelMesh.position.set(0, 0.38, frontFaceZ + 0.02);
  pitchPivot.add(barrelMesh);

  // Machined metallic focus trim ring around the protruding lens barrel
  const trimRingGeo = track(new THREE.TorusGeometry(0.197, 0.016, 12, 36));
  const trimRing = makeMesh(trimRingGeo, mats.machinedSteel);
  trimRing.position.set(0, 0.38, frontFaceZ + 0.175);
  pitchPivot.add(trimRing);

  // Inner concentric metallic iris ring inside the lens barrel
  const irisRingGeo = track(new THREE.TorusGeometry(0.125, 0.012, 10, 32));
  const irisRing = makeMesh(irisRingGeo, mats.lensIris);
  irisRing.position.set(0, 0.38, frontFaceZ + 0.11);
  pitchPivot.add(irisRing);

  // Deep glacial-cyan optical CMOS sensor glint inside the lens center
  const sensorCoreGeo = track(new THREE.CircleGeometry(0.058, 24));
  const sensorCore = makeMesh(sensorCoreGeo, mats.sensorGlow);
  sensorCore.position.set(0, 0.38, frontFaceZ + 0.068);
  pitchPivot.add(sensorCore);

  // Curved multi-coated sapphire glass outer lens dome (depthWrite: false, high renderOrder)
  const lensDomeGeo = track(
    new THREE.SphereGeometry(0.178, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.38),
  );
  lensDomeGeo.rotateX(Math.PI / 2);
  const lensDome = makeMesh(lensDomeGeo, mats.lensGlass, 5);
  lensDome.castShadow = false;
  lensDome.receiveShadow = false;
  lensDome.position.set(0, 0.38, frontFaceZ + 0.065);
  pitchPivot.add(lensDome);

  return {
    root,
    yawPivot,
    pitchPivot,
    geometries,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
    },
  };
}
