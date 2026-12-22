/**
 * Turn pre-baked SVG path strings (map.json) into Three.js shapes.
 */
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';

const loader = new SVGLoader();

/** Parse a single SVG path `d` attribute into one or more filled shapes. */
export function shapesFromSvgPath(d: string): THREE.Shape[] {
  const doc = loader.parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${d}"/></svg>`);
  const out: THREE.Shape[] = [];
  for (const item of doc.paths) {
    const shapes = SVGLoader.createShapes(item);
    out.push(...shapes);
  }
  return out;
}

/** Extrude a territory path into a mesh (map X/Y plane, height along +Z). */
export function extrudeTerritoryMesh(
  d: string,
  color: THREE.ColorRepresentation,
  depth = 14,
): THREE.Mesh {
  const shapes = shapesFromSvgPath(d);
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth,
    bevelEnabled: true,
    bevelThickness: 1.2,
    bevelSize: 0.8,
    bevelSegments: 1,
  });
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.82,
    metalness: 0.06,
    flatShading: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  // Parent group applies SVG y-down → world transform (see rendererThree).
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
