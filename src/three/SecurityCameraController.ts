import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildSecurityCamera, type SecurityCameraRig } from './buildSecurityCamera';
import {
  DEFAULT_REST_ANGLES,
  computeCameraTargetAngles,
  dampAngle,
  hasGimbalSettled,
  type GimbalAngles,
} from './cameraKinematics';
import {
  createSecurityCameraMaterials,
  type SecurityCameraMaterialSet,
} from './cameraMaterials';

const LOOK_AT_TARGET = new THREE.Vector3(0.18, -0.08, -0.05);

function detectSoftwareGl(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class SecurityCameraController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private envTexture: THREE.Texture;
  private materials: SecurityCameraMaterialSet;
  private rig: SecurityCameraRig;
  private isSoftwareGl: boolean;
  private resizeObserver: ResizeObserver;

  private currentAngles: GimbalAngles = { ...DEFAULT_REST_ANGLES };
  private targetAngles: GimbalAngles = { ...DEFAULT_REST_ANGLES };
  private disposed = false;
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private lastTickMs = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    this.container.appendChild(canvas);

    this.scene = new THREE.Scene();

    // Mandatory RoomEnvironment PMREM studio reflection so brushed titanium & sapphire lens pop
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmremGenerator.dispose();

    this.camera = new THREE.PerspectiveCamera(34, 1.4, 0.1, 30);
    this.updateCameraFraming(
      container.clientWidth || 420,
      container.clientHeight || 290,
    );

    // 3-point warm/cool industrial darkroom studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xbcd9e8, 0x10161c, 1.05);
    this.scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.75);
    keyLight.position.set(-3.2, 3.6, 4.2);
    if (!this.isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 0.5;
      keyLight.shadow.camera.far = 14;
      keyLight.shadow.camera.left = -2.2;
      keyLight.shadow.camera.right = 2.2;
      keyLight.shadow.camera.top = 2.2;
      keyLight.shadow.camera.bottom = -2.2;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    this.scene.add(keyLight);

    // Signature Vacua glacial-cyan rim light carving the armored visor & cooling fins
    const cyanRimLight = new THREE.DirectionalLight(0x78e3f5, 2.4);
    cyanRimLight.position.set(3.4, 2.4, -2.6);
    this.scene.add(cyanRimLight);

    // Subtle cool lower-front fill to keep dark optical barrel detail crisp
    const opticalFill = new THREE.PointLight(0x78e3f5, 0.75, 6, 2);
    opticalFill.position.set(-0.6, -0.4, 2.4);
    this.scene.add(opticalFill);

    // Build procedural PBR material library & articulated 12+ part security camera
    const maxAnisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
    this.materials = createSecurityCameraMaterials(this.isSoftwareGl, maxAnisotropy);
    this.rig = buildSecurityCamera(this.materials, !this.isSoftwareGl);
    this.scene.add(this.rig.root);

    // Apply initial iconic 3/4 resting pose immediately
    this.applyGimbalAngles();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind global pointer tracking + responsive sizing
    window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
    window.addEventListener('touchmove', this.handleTouchMove, { passive: true });
    window.addEventListener('pointerleave', this.handlePointerLeave, { passive: true });

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.handleResize();
  }

  private updateCameraFraming(width: number, height: number): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const aspect = safeW / safeH;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    // Adapt camera distance smoothly on narrower viewports so the full camera + wall plate never clip
    const baseZ = 4.15;
    const distanceScale = aspect < 1.32 ? 1.32 / Math.max(0.75, aspect) : 1;
    this.camera.position.set(-0.28, 0.28, baseZ * distanceScale);
    this.camera.lookAt(LOOK_AT_TARGET);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.updateCameraFraming(width, height);
    this.renderer.setSize(width, height, false);
    this.requestRender();
  }

  private updateTargetFromClientPoint(clientX: number, clientY: number): void {
    if (this.disposed) return;
    const rect = this.container.getBoundingClientRect();
    this.targetAngles = computeCameraTargetAngles(clientX, clientY, {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    });
    this.requestRender();
  }

  private handlePointerMove = (e: PointerEvent): void => {
    this.updateTargetFromClientPoint(e.clientX, e.clientY);
  };

  private handleTouchMove = (e: TouchEvent): void => {
    const touch = e.touches[0];
    if (touch) {
      this.updateTargetFromClientPoint(touch.clientX, touch.clientY);
    }
  };

  private handlePointerLeave = (): void => {
    this.targetAngles = { ...DEFAULT_REST_ANGLES };
    this.requestRender();
  };

  private applyGimbalAngles(): void {
    this.rig.yawPivot.rotation.y = this.currentAngles.yaw;
    this.rig.pitchPivot.rotation.x = this.currentAngles.pitch;

    // Expose live gimbal coordinates directly on container attributes (zero React re-renders)
    this.container.dataset.yaw = this.currentAngles.yaw.toFixed(3);
    this.container.dataset.pitch = this.currentAngles.pitch.toFixed(3);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private requestRender(): void {
    if (this.disposed) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    this.frameId = window.requestAnimationFrame((nowMs) => {
      if (this.disposed) return;
      this.renderDirty = false;

      const dt =
        this.lastTickMs > 0 ? Math.min(0.1, (nowMs - this.lastTickMs) / 1000) : 1 / 60;
      this.lastTickMs = nowMs;

      // Responsive servo damping: crisp mechanical lock-on without jitter
      const servoSpeed = this.isSoftwareGl ? 14 : 9.5;
      this.currentAngles.yaw = dampAngle(
        this.currentAngles.yaw,
        this.targetAngles.yaw,
        servoSpeed,
        dt,
      );
      this.currentAngles.pitch = dampAngle(
        this.currentAngles.pitch,
        this.targetAngles.pitch,
        servoSpeed,
        dt,
      );

      const settled = hasGimbalSettled(this.currentAngles, this.targetAngles);
      if (settled) {
        this.currentAngles.yaw = this.targetAngles.yaw;
        this.currentAngles.pitch = this.targetAngles.pitch;
      }

      this.applyGimbalAngles();
      this.renderer.render(this.scene, this.camera);

      const done = () => {
        if (this.disposed) return;
        this.renderBusy = false;
        if (this.renderDirty || !settled) {
          this.requestRender();
        } else {
          this.lastTickMs = 0;
        }
      };

      if (this.isSoftwareGl) {
        this.afterDraw(done);
      } else {
        done();
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('touchmove', this.handleTouchMove);
    window.removeEventListener('pointerleave', this.handlePointerLeave);
    this.resizeObserver.disconnect();

    this.rig.dispose();
    this.materials.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
