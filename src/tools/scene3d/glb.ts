import { readFileSync } from 'node:fs';

/**
 * What the studio reads from a binary glTF file (GLB 2.0) for its checks.
 */
export interface GlbFacts {
  /**
   * The file size in bytes.
   */
  bytes: number;
  /**
   * The triangles drawn: each mesh primitive in triangle mode counted once per node that uses
   * its mesh.
   */
  triangles: number;
  /**
   * The meshes in the file.
   */
  meshes: number;
  /**
   * The materials in the file.
   */
  materials: number;
  /**
   * The images in the file.
   */
  images: number;
  /**
   * Images the file points at outside itself (a `uri` that is not a data URI): a GLB that is
   * moved loses them.
   */
  external_images: string[];
}

interface GltfJson {
  asset?: { version?: string };
  nodes?: { mesh?: number }[];
  meshes?: {
    primitives?: { mode?: number; indices?: number; attributes?: { POSITION?: number } }[];
  }[];
  accessors?: { count?: number }[];
  materials?: unknown[];
  images?: { uri?: string }[];
}

const MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"
const TRIANGLES = 4;

/**
 * Reads the header and the JSON chunk of a GLB file. Throws an Error that says what is wrong
 * when it is not a GLB 2.0 file.
 */
export function readGlb(file: string): GlbFacts {
  const data = readFileSync(file);
  if (data.length < 20 || data.readUInt32LE(0) !== MAGIC) throw new Error('not a GLB file');
  const version = data.readUInt32LE(4);
  if (version !== 2) throw new Error(`GLB version ${version}, not 2`);
  if (data.readUInt32LE(8) !== data.length) {
    throw new Error(`the header says ${data.readUInt32LE(8)} bytes; the file has ${data.length}`);
  }
  const length = data.readUInt32LE(12);
  if (data.readUInt32LE(16) !== JSON_CHUNK || 20 + length > data.length) {
    throw new Error('the first chunk is not JSON');
  }
  const gltf = JSON.parse(data.subarray(20, 20 + length).toString('utf8')) as GltfJson;
  const accessors = gltf.accessors ?? [];
  const meshTriangles = (gltf.meshes ?? []).map((mesh) =>
    (mesh.primitives ?? []).reduce((sum, primitive) => {
      if ((primitive.mode ?? TRIANGLES) !== TRIANGLES) return sum;
      const accessor = primitive.indices ?? primitive.attributes?.POSITION;
      const count = accessor === undefined ? 0 : (accessors[accessor]?.count ?? 0);
      return sum + Math.floor(count / 3);
    }, 0),
  );
  const triangles = (gltf.nodes ?? []).reduce(
    (sum, node) => sum + (node.mesh === undefined ? 0 : (meshTriangles[node.mesh] ?? 0)),
    0,
  );
  const images = gltf.images ?? [];
  return {
    bytes: data.length,
    triangles,
    meshes: meshTriangles.length,
    materials: (gltf.materials ?? []).length,
    images: images.length,
    external_images: images.flatMap((image) =>
      image.uri !== undefined && !image.uri.startsWith('data:') ? [image.uri] : [],
    ),
  };
}
