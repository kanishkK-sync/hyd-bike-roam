import { Color, MeshStandardMaterial, Vector3 } from 'three';

const time = { value: 0 };
const sky = { value: new Color(0xa5c2d7) };
const sun = { value: new Vector3(-25, 49, -20).normalize() };
const sunColor = { value: new Color(0xffe7c4) };
const night = { value: 0 };

export const waterSurface = new MeshStandardMaterial({ color: 0x24575d, roughness: 0.38, metalness: 0.15 });
waterSurface.onBeforeCompile = shader => {
  Object.assign(shader.uniforms, { waterTime: time, waterSky: sky, waterSun: sun, waterSunColor: sunColor, waterNight: night });
  shader.vertexShader = 'varying vec3 waterPosition;\n' + shader.vertexShader.replace(
    '#include <worldpos_vertex>',
    '#include <worldpos_vertex>\nwaterPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;',
  );
  shader.fragmentShader = `
    varying vec3 waterPosition;
    uniform float waterTime;
    uniform float waterNight;
    uniform vec3 waterSky;
    uniform vec3 waterSun;
    uniform vec3 waterSunColor;
  ` + shader.fragmentShader
    .replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec2 wp = waterPosition.xz;
      float a = dot(wp, vec2(0.67, 0.41)) + waterTime * 1.25;
      float b = dot(wp, vec2(-0.81, 1.12)) - waterTime * 1.7;
      float c = dot(wp, vec2(1.7, 0.36)) + waterTime * 2.1;
      vec3 waveNormal = normalize(vec3(0.065 * cos(a) - 0.026 * cos(b) + 0.019 * cos(c),
        1.0, 0.041 * cos(a) + 0.037 * cos(b) + 0.018 * cos(c)));
      normal = normalize((viewMatrix * vec4(waveNormal, 0.0)).xyz);
    `)
    .replace('#include <opaque_fragment>', `
      vec3 waterView = normalize(cameraPosition - waterPosition);
      float fresnel = pow(1.0 - max(dot(waterView, waveNormal), 0.0), 3.5);
      vec3 reflected = reflect(-waterView, waveNormal);
      float glint = pow(max(dot(reflected, waterSun), 0.0), mix(125.0, 75.0, waterNight));
      float modulation = 0.84 + 0.10 * sin(a) + 0.035 * sin(b);
      outgoingLight = mix(outgoingLight * modulation, waterSky * (0.66 + 0.28 * reflected.y),
        0.19 + fresnel * 0.62) + waterSunColor * glint * mix(1.25, 0.24, waterNight);
      #include <opaque_fragment>
    `);
};

export function updateWater(seconds: number, skyColor: Color, lightDirection: Vector3, lightColor: Color, darkness: number) {
  time.value = seconds % 4096;
  sky.value.copy(skyColor);
  sun.value.copy(lightDirection).normalize();
  sunColor.value.copy(lightColor);
  night.value = darkness;
}
