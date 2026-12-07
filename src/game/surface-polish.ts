import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, UnsignedByteType,
  type MeshStandardMaterial,
} from 'three';

type Surface = 'asphalt' | 'pavers' | 'concrete' | 'stucco' | 'glass';
type Glow = 'none' | 'windows' | 'retail';
const detailMaps = new Map<Surface, DataTexture>();
const night = { value: 0 };
const strength = { value: 0.62 };
const dimension = 64;

const noise = (x: number, y: number) => {
  const seed = Math.imul(x + y * 83, 0x45d9f3b);
  return ((seed ^ (seed >>> 16)) & 255) / 255;
};

function packedDetail(surface: Surface) {
  const existing = detailMaps.get(surface);
  if (existing) return existing;
  function field(x: number, y: number) {
    x = (x + dimension) % dimension;
    y = (y + dimension) % dimension;
    const grit = noise(x, y) - 0.5;
    const swell = Math.sin(x * Math.PI / 16) * Math.cos(y * Math.PI / 8);
    if (surface === 'pavers') return grit * 0.16 + (y % 16 < 2 || (x + (y < 32 ? 0 : 16)) % 32 < 2 ? -0.48 : 0.04);
    if (surface === 'glass') return swell * 0.065 + (x % 32 < 2 || y % 32 < 2 ? 0.34 : 0.13);
    if (surface === 'stucco') return grit * 0.43 + swell * 0.17;
    if (surface === 'concrete') return grit * 0.18 + swell * 0.24 + (x % 32 < 1 ? -0.17 : 0);
    return grit * 0.32 + swell * 0.23;
  }
  const data = new Uint8Array(dimension * dimension * 4);
  for (let y = 0; y < dimension; y++) {
    for (let x = 0; x < dimension; x++) {
      const i = (y * dimension + x) * 4;
      data[i] = Math.round(128 + (field(x - 1, y) - field(x + 1, y)) * 103);
      data[i + 1] = Math.round(128 + (field(x, y - 1) - field(x, y + 1)) * 103);
      data[i + 2] = Math.round(128 + field(x, y) * 145);
      data[i + 3] = 255;
    }
  }
  const texture = new DataTexture(data, dimension, dimension, RGBAFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  detailMaps.set(surface, texture);
  return texture;
}

export function setSurfaceDetail(value: number) { strength.value = value; }
export function setSurfaceNight(value: number) { night.value = value; }

export function polish(material: MeshStandardMaterial, surface: Surface, useMapUv = false, glow: Glow = 'none') {
  const detail = packedDetail(surface);
  const base = surface === 'glass' ? '0.24' : surface === 'asphalt' ? '0.18' : '0.13';
  material.customProgramCacheKey = () => `hyd-surface:${surface}:${useMapUv}:${glow}`;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, { hydPacked: { value: detail }, hydStrength: strength, hydNight: night });
    shader.vertexShader = 'varying vec3 hydPosition;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>', '#include <worldpos_vertex>\nhydPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = `
      uniform sampler2D hydPacked;
      uniform float hydStrength;
      uniform float hydNight;
      varying vec3 hydPosition;
    ` + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      vec2 hydUv = ${useMapUv ? 'vMapUv' : 'vec2(hydPosition.x + hydPosition.y * 0.69, hydPosition.z + hydPosition.y * 0.52) * 0.74'};
      vec3 hydDetail = vec3(0.5);
      float hydNear = 1.0 - smoothstep(48.0, 185.0, length(vViewPosition));
      float hydAmount = hydNear * hydStrength;
      if (hydAmount > 0.005) {
        hydDetail = texture2D(hydPacked, hydUv).rgb;
        roughnessFactor = clamp(roughnessFactor + (hydDetail.b - 0.53) * ${base} * hydAmount, 0.16, 1.0);
      }
    `).replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      if (hydAmount > 0.005) {
        vec3 p = -vViewPosition;
        vec3 across = dFdx(p);
        vec3 up = dFdy(p);
        vec2 tx = dFdx(hydUv);
        vec2 ty = dFdy(hydUv);
        vec3 t = normalize(across * ty.y - up * tx.y + vec3(0.000001));
        vec3 b = normalize(up * tx.x - across * ty.x + vec3(0.000001));
        float orientation = sign(tx.x * ty.y - tx.y * ty.x);
        vec2 ripple = (hydDetail.rg - vec2(0.5)) * 0.52 * hydAmount * orientation;
        normal = normalize(normal + t * ripple.x + b * ripple.y);
      }
    `);
    if (glow !== 'none') {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
        #include <emissivemap_fragment>
        vec2 panel = fract(vMapUv);
        float ux = ${glow === 'retail' ? '0.10' : surface === 'glass' ? '0.07' : '0.27'};
        float uy = ${glow === 'retail' ? '0.13' : surface === 'glass' ? '0.13' : '0.30'};
        float lit = smoothstep(ux, ux + 0.04, panel.x) * (1.0 - smoothstep(1.0 - ux - 0.04, 1.0 - ux, panel.x))
          * smoothstep(uy, uy + 0.04, panel.y) * (1.0 - smoothstep(${glow === 'retail' ? '0.57' : '0.74'}, 0.81, panel.y));
        // Use the center of the repeating facade panel so occupancy stays constant across a pane.
        vec2 mapDx = dFdx(vMapUv);
        vec2 mapDy = dFdy(vMapUv);
        vec3 positionDx = dFdx(hydPosition);
        vec3 positionDy = dFdy(hydPosition);
        vec2 toCenter = vec2(0.5) - panel;
        float determinant = mapDx.x * mapDy.y - mapDx.y * mapDy.x;
        vec3 panelCenter = hydPosition;
        if (abs(determinant) > 1e-9) {
          vec2 shift = vec2(toCenter.x * mapDy.y - toCenter.y * mapDy.x,
                           mapDx.x * toCenter.y - mapDx.y * toCenter.x) / determinant;
          panelCenter += positionDx * shift.x + positionDy * shift.y;
        }
        vec3 cell = floor(panelCenter * vec3(0.37, 0.36, 0.37) + 0.13);
        float occupied = step(${glow === 'retail' ? '0.2' : '0.69'}, fract(sin(dot(cell, vec3(13.17, 51.27, 41.3))) * 15663.77));
        totalEmissiveRadiance += vec3(0.64, 0.31, 0.092) * lit * occupied * hydNight * ${glow === 'retail' ? '1.44' : '0.86'};
      `);
    }
  };
  return material;
}
