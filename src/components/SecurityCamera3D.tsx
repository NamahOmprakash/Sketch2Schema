import { useEffect, useRef, useState } from 'react';
import { SecurityCameraController } from '../three/SecurityCameraController';

type SecurityCamera3DProps = {
  className?: string;
};

export function SecurityCamera3D({ className = '' }: SecurityCamera3DProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let controller: SecurityCameraController | null = null;
    try {
      controller = new SecurityCameraController(container);
    } catch {
      setWebglFailed(true);
    }

    return () => {
      controller?.dispose();
    };
  }, []);

  if (webglFailed) {
    return null;
  }

  return (
    <div
      className={`relative select-none pointer-events-none ${className}`}
      aria-label="Interactive 3D sci-fi security camera tracking cursor"
      role="img"
    >
      {/* Subtle darkroom atmospheric ice-cyan rim glow behind the camera silhouette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 68% 62% at 54% 48%, rgba(120, 227, 245, 0.11) 0%, rgba(120, 227, 245, 0.03) 44%, rgba(8, 10, 12, 0) 74%)',
        }}
      />
      <div
        ref={mountRef}
        data-testid="security-camera-3d"
        className="relative h-full w-full"
      />
    </div>
  );
}
