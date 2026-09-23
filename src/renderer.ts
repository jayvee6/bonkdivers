import { Game, getTerrainHeight } from './game';
import type { Sprite } from './types';

// WebGPU shader code in single WGSL string
const WGSL_SHADERS = `
  struct Uniforms {
    viewProj: mat4x4<f32>,
    lightViewProj: mat4x4<f32>,
    cameraPos: vec3<f32>,
    time: f32,
    screenShake: f32,
    aspect: f32,
    playerPos: vec2<f32>,
  };

  struct InstanceInput {
    modelMat: mat4x4<f32>,
    color: vec3<f32>,
    typeNum: f32,
    emission: vec3<f32>,
    extraPadding: f32,
  };

  @group(0) @binding(0) var<uniform> uniforms: Uniforms;
  @group(0) @binding(1) var shadowMap: texture_depth_2d;
  @group(0) @binding(2) var shadowSampler: sampler_comparison;
  @group(1) @binding(0) var<storage, read> instances: array<InstanceInput>;

  struct VertexInput {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
  };

  struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) worldPos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
    @location(3) emission: vec3<f32>,
    @location(4) shadowPos: vec4<f32>,
    @location(5) localPos: vec3<f32>,
    @location(6) viewNormal: vec3<f32>,
    @location(7) @interpolate(flat) typeNum: f32,
  };

  fn get_crater_height(pos: vec2<f32>, center: vec2<f32>, r: f32, depth: f32) -> f32 {
    let d = distance(pos, center);
    let x = d / r;
    if (x > 1.5) {
      return 0.0;
    }
    if (x < 1.0) {
      let bowl = -depth * (1.0 - x * x);
      let rim_bump = depth * 0.25 * pow(x, 4.0);
      return bowl + rim_bump;
    } else {
      let t = (x - 1.0) / 0.5;
      return depth * 0.25 * (1.0 - t) * (1.0 - t) * (2.0 * t + 1.0);
    }
  }

  fn get_terrain_height(pos: vec2<f32>) -> f32 {
    let scale1 = 0.025;
    let scale2 = 0.065;
    let scale3 = 0.15;
    
    let h1 = sin(pos.x * scale1) * cos(pos.y * scale1) * 4.5;
    let h2 = sin(pos.x * scale2 + 1.2) * cos(pos.y * scale2 - 0.8) * 1.8;
    let h3 = sin(pos.x * scale3 - pos.y * scale3) * 0.5;
    var height = h1 + h2 + h3;
    
    // Procedural Moon Craters
    height += get_crater_height(pos, vec2<f32>(0.0, 0.0), 18.0, 5.0);
    height += get_crater_height(pos, vec2<f32>(40.0, 30.0), 22.0, 6.0);
    height += get_crater_height(pos, vec2<f32>(-50.0, -20.0), 25.0, 7.0);
    height += get_crater_height(pos, vec2<f32>(-30.0, 60.0), 16.0, 4.5);
    height += get_crater_height(pos, vec2<f32>(60.0, -40.0), 20.0, 5.5);
    height += get_crater_height(pos, vec2<f32>(-60.0, -60.0), 18.0, 5.0);
    height += get_crater_height(pos, vec2<f32>(20.0, -50.0), 15.0, 4.0);
    height += get_crater_height(pos, vec2<f32>(80.0, 80.0), 30.0, 9.0);
    
    return height;
  }

  @vertex
  fn vs_main(
    vertex: VertexInput,
    @builtin(instance_index) instanceIdx: u32,
  ) -> VertexOutput {
    var out: VertexOutput;
    let inst = instances[instanceIdx];
    
    let isTerrain = inst.typeNum > 11.5;
    let R = 150.0; // Planet radius
    
    let worldPos4 = inst.modelMat * vec4<f32>(vertex.position, 1.0);
    var worldPos = worldPos4.xyz;
    
    var theta = 0.0;
    var phi = 0.0;
    var localNormal = vertex.normal;
    
    if (isTerrain) {
      // Continuous wrapping of terrain vertices directly
      let flatXZ = worldPos.xz;
      let terrainHeight = get_terrain_height(flatXZ);
      worldPos.y = terrainHeight;
      
      theta = (worldPos.x - uniforms.playerPos.x) / R;
      phi = (worldPos.z - uniforms.playerPos.y) / R;
      let r = R + worldPos.y;
      
      // Wrap to sphere relative to player position
      var spherePos: vec3<f32>;
      spherePos.x = r * sin(theta);
      spherePos.y = r * cos(theta) * cos(phi) - R;
      spherePos.z = r * cos(theta) * sin(phi);
      
      worldPos.x = uniforms.playerPos.x + spherePos.x;
      worldPos.y = spherePos.y;
      worldPos.z = uniforms.playerPos.y + spherePos.z;
      
      // Finite differences slope computation in flat space
      let eps = 0.1;
      let h_l = get_terrain_height(flatXZ - vec2<f32>(eps, 0.0));
      let h_r = get_terrain_height(flatXZ + vec2<f32>(eps, 0.0));
      let h_d = get_terrain_height(flatXZ - vec2<f32>(0.0, eps));
      let h_u = get_terrain_height(flatXZ + vec2<f32>(0.0, eps));
      localNormal = normalize(vec3<f32>(h_l - h_r, 2.0 * eps, h_d - h_u));
    } else {
      // Rigid wrapping of entities around their center model positions
      let modelPos = inst.modelMat[3].xyz;
      let terrainHeight = get_terrain_height(modelPos.xz);
      
      // scaleY is the Y-scale component stored at column 1, row 1 of the model matrix
      let scaleY = length(inst.modelMat[1].xyz); // extract Y scale magnitude
      // isShadowRing (typeNum == 11) should lie flat on terrain, not be lifted
      let halfHeight = select(scaleY * 0.5, 0.0, inst.typeNum > 10.5);
      
      let centerFlat = vec3<f32>(modelPos.x, terrainHeight + modelPos.y + halfHeight, modelPos.z);

      theta = (centerFlat.x - uniforms.playerPos.x) / R;
      phi = (centerFlat.z - uniforms.playerPos.y) / R;
      let r = R + centerFlat.y;
      
      var centerWrapped: vec3<f32>;
      centerWrapped.x = uniforms.playerPos.x + r * sin(theta);
      centerWrapped.y = r * cos(theta) * cos(phi) - R;
      centerWrapped.z = uniforms.playerPos.y + r * cos(theta) * sin(phi);
      
      // Rigid offset rotation (preserving local entity shape)
      let n4 = inst.modelMat * vec4<f32>(vertex.normal, 0.0);
      localNormal = normalize(n4.xyz);
      
      let localOffset = worldPos - centerFlat;
      
      // Tangent space basis vectors at entity center on the sphere
      let N_s = vec3<f32>(sin(theta), cos(theta) * cos(phi), cos(theta) * sin(phi));
      let tangentX = vec3<f32>(cos(theta), -sin(theta) * cos(phi), -sin(theta) * sin(phi));
      let tangentZ = vec3<f32>(0.0, -sin(phi), cos(phi));
      
      // Rotate local offset and normal to stand upright on sphere
      worldPos = centerWrapped + localOffset.x * tangentX + localOffset.y * N_s + localOffset.z * tangentZ;
      localNormal = localNormal.x * tangentX + localNormal.y * N_s + localNormal.z * tangentZ;
    }
    
    out.worldPos = worldPos;
    out.normal = localNormal;
    out.color = inst.color;
    out.emission = inst.emission;
    out.localPos = vertex.position;
    out.typeNum = inst.typeNum;
    
    // Calculate local sphere surface normal for atmospheric effects
    out.viewNormal = vec3<f32>(sin(theta), cos(theta) * cos(phi), cos(theta) * sin(phi));
    
    let curvedWorldPos4 = vec4<f32>(worldPos, 1.0);
    out.position = uniforms.viewProj * curvedWorldPos4;
    
    let lightClip = uniforms.lightViewProj * curvedWorldPos4;
    out.shadowPos = vec4<f32>(
      lightClip.x * 0.5 + 0.5,
      lightClip.y * -0.5 + 0.5,
      lightClip.z,
      1.0
    );
    
    return out;
  }

  // Simple 2D noise helper for terrain texturing
  fn noise_simple(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  }
  
  fn terrain_texture(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let a = noise_simple(i);
    let b = noise_simple(i + vec2<f32>(1.0, 0.0));
    let c = noise_simple(i + vec2<f32>(0.0, 1.0));
    let d = noise_simple(i + vec2<f32>(1.0, 1.0));
    let u = f * f * (3.0 - 2.0 * f);
    return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
  }

  @fragment
  fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let N = normalize(in.normal);
    let L = normalize(vec3<f32>(12.0, 20.0, -8.0)); // Adjusted direction
    let V = normalize(uniforms.cameraPos - in.worldPos);
    let H = normalize(L + V);
    
    // Determine if terrain or entity using flat-interpolated typeNum
    let isTerrain = in.typeNum > 11.5;
    
    var baseColor = in.color;
    var emissive = in.emission * 2.5;
    
    var ambientStrength: f32 = 0.08;
    var specularStrength: f32 = 0.2;
    var shininess: f32 = 16.0;
    
    if (isTerrain) {
      // Procedural moon planet shading
      let heightVal = in.worldPos.y;
      let basaltDark = vec3<f32>(0.08, 0.09, 0.11);
      let highlandsGray = vec3<f32>(0.22, 0.23, 0.26);
      
      let blend = clamp(heightVal * 0.12 + 0.5, 0.0, 1.0);
      baseColor = mix(basaltDark, highlandsGray, blend);
      
      // Procedural micro-texture detail
      let microNoise = terrain_texture(in.worldPos.xz * 6.0) * 0.15 + terrain_texture(in.worldPos.xz * 25.0) * 0.05;
      baseColor = baseColor + vec3<f32>(microNoise);
      
      // Subtler holographic grid lines (neon orange)
      let gridSpacing = 4.0;
      let gridThickness = 0.06;
      
      let gridX = abs(fract(in.worldPos.x / gridSpacing + 0.5) - 0.5) * gridSpacing / gridThickness;
      let gridZ = abs(fract(in.worldPos.z / gridSpacing + 0.5) - 0.5) * gridSpacing / gridThickness;
      let line = 1.0 - clamp(min(gridX, gridZ), 0.0, 1.0);
      
      let gridColor = vec3<f32>(1.0, 0.35, 0.05);
      baseColor = mix(baseColor, gridColor * 0.3, line);
      emissive = emissive + gridColor * line * 1.0;
      ambientStrength = 0.05 * (1.0 - line * 0.5);
    } else {
      // Entity Dynamic Detailing based on local coordinate positions
      let local = in.localPos;
      
      // 1. Sleek Sci-fi Player Armor
      let isPlayer = in.typeNum < 0.5;
      if (isPlayer) {
        // Visor: neon cyan glow on the front face of the helmet
        if (local.y > 0.1 && local.z > 0.4) {
          baseColor = vec3<f32>(0.0, 0.8, 1.0);
          emissive = vec3<f32>(0.0, 1.5, 2.0);
        } else if (local.y < -0.3) {
          // Dark boots
          baseColor = vec3<f32>(0.1, 0.1, 0.12);
        } else {
          // Clean white composite armor plate
          baseColor = vec3<f32>(0.85, 0.85, 0.9);
          specularStrength = 0.5;
          shininess = 32.0;
        }
      }
      
      // 2. Melee Bug detailing
      let isMeleeBug = in.typeNum > 0.5 && in.typeNum < 1.5;
      if (isMeleeBug) {
        // Purple shell with glowing red eyes
        if (local.y > 0.25 && local.z > 0.35) {
          baseColor = vec3<f32>(1.0, 0.0, 0.2);
          emissive = vec3<f32>(1.5, 0.0, 0.3);
        } else {
          // Dark violet segments
          baseColor = mix(vec3<f32>(0.15, 0.05, 0.22), vec3<f32>(0.35, 0.1, 0.45), sin(local.x * 12.0) * 0.5 + 0.5);
        }
      }
      
      // 3. Spitter Bug detailing
      let isSpitterBug = in.typeNum > 1.5 && in.typeNum < 2.5;
      if (isSpitterBug) {
        // Toxic green skin with radioactive acid sac
        if (local.z < -0.15) {
          // Acid reservoir on back
          baseColor = vec3<f32>(0.3, 0.9, 0.0);
          emissive = vec3<f32>(0.6, 2.0, 0.1);
        } else {
          baseColor = vec3<f32>(0.6, 0.3, 0.05);
        }
      }
      
      // 4. Heavy Mech detailing
      let isMech = in.typeNum > 7.5 && in.typeNum < 8.5;
      if (isMech) {
        // Hazard warning decals (yellow/black stripes)
        let warningFactor = step(0.65, fract((local.x + local.y) * 4.0));
        if (abs(local.x) > 0.42 && local.y > 0.2) {
          baseColor = mix(vec3<f32>(0.1, 0.1, 0.1), vec3<f32>(1.0, 0.75, 0.0), warningFactor);
        } else if (local.y > 0.35 && local.z > 0.4) {
          // Green core camera/visor
          baseColor = vec3<f32>(0.0, 1.0, 0.2);
          emissive = vec3<f32>(0.0, 1.5, 0.3);
        } else {
          baseColor = vec3<f32>(0.18, 0.22, 0.2);
          specularStrength = 0.6;
          shininess = 64.0;
        }
      }
    }
    
    // Shadow factor
    var pcfFactor: f32 = 0.0;
    let size = 1.0 / 2048.0;
    for (var y = -1.0; y <= 1.0; y += 1.0) {
      for (var x = -1.0; x <= 1.0; x += 1.0) {
        let offset = vec2<f32>(x, y) * size;
        pcfFactor += textureSampleCompare(
          shadowMap, 
          shadowSampler, 
          in.shadowPos.xy + offset, 
          in.shadowPos.z - 0.005
        );
      }
    }
    pcfFactor = pcfFactor / 9.0;
    
    var shadowFactor: f32 = 1.0;
    if (in.shadowPos.x >= 0.0 && in.shadowPos.x <= 1.0 && in.shadowPos.y >= 0.0 && in.shadowPos.y <= 1.0) {
      shadowFactor = pcfFactor;
    }
    
    // Diffuse light
    let ndotl = max(dot(N, L), 0.0);
    let diffuse = ndotl * baseColor;
    
    // Specular light (Blinn-Phong)
    let ndoth = max(dot(N, H), 0.0);
    let specular = pow(ndoth, shininess) * vec3<f32>(specularStrength);
    
    // Ambient light
    let ambient = vec3<f32>(ambientStrength, ambientStrength, ambientStrength * 1.3) * baseColor;
    
    // Fresnel Rim light glow for sci-fi pop
    let ndotv = max(dot(N, V), 0.0);
    let rim = pow(1.0 - ndotv, 4.0);
    let rimGlow = (in.color * 0.4 + vec3<f32>(0.2, 0.4, 0.6) * 0.1) * rim;
    
    var litColor = ambient + (diffuse + specular) * shadowFactor + emissive + rimGlow;
    
    // Planet horizon atmospheric glow (Fresnel atmosphere)
    if (isTerrain) {
      let sphereNormal = normalize(in.viewNormal);
      let horizonRim = pow(1.0 - max(dot(sphereNormal, V), 0.0), 6.0);
      let atmosphereColor = vec3<f32>(0.0, 0.45, 1.0); // Gorgeous glowing neon blue haze
      litColor = litColor + atmosphereColor * horizonRim * 2.2;
    }
    
    return vec4<f32>(litColor, 1.0);
  }

  // Shaders for Fullscreen Post Processing passes
  struct FullscreenVSOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
  };

  @vertex
  fn vs_fullscreen(@builtin(vertex_index) vertexIdx: u32) -> FullscreenVSOutput {
    var out: FullscreenVSOutput;
    let uvs = array<vec2<f32>, 3>(
      vec2<f32>(-1.0, -1.0),
      vec2<f32>(3.0, -1.0),
      vec2<f32>(-1.0, 3.0)
    );
    out.position = vec4<f32>(uvs[vertexIdx], 0.0, 1.0);
    out.uv = vec2<f32>(uvs[vertexIdx].x * 0.5 + 0.5, 0.5 - uvs[vertexIdx].y * 0.5);
    return out;
  }

  @group(1) @binding(0) var sceneTexture: texture_2d<f32>;
  @group(1) @binding(1) var postSampler: sampler;

  @fragment
  fn fs_bright(in: FullscreenVSOutput) -> @location(0) vec4<f32> {
    let color = textureSample(sceneTexture, postSampler, in.uv).rgb;
    let luma = dot(color, vec3<f32>(0.2126, 0.7152, 0.0722));
    
    if (luma > 1.0) {
      return vec4<f32>(color, 1.0);
    }
    return vec4<f32>(0.0, 0.0, 0.0, 1.0);
  }

  struct BlurUniforms {
    direction: vec2<f32>,
  };
  @group(2) @binding(0) var<uniform> blurConfig: BlurUniforms;

  @fragment
  fn fs_blur(in: FullscreenVSOutput) -> @location(0) vec4<f32> {
    let texSize = vec2<f32>(textureDimensions(sceneTexture));
    let texelOffset = blurConfig.direction / texSize;
    
    let weights = array<f32, 5>(0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
    var result = textureSample(sceneTexture, postSampler, in.uv).rgb * weights[0];
    
    for (var i: i32 = 1; i < 5; i++) {
      let offset = vec2<f32>(f32(i)) * texelOffset;
      result += textureSample(sceneTexture, postSampler, in.uv + offset).rgb * weights[i];
      result += textureSample(sceneTexture, postSampler, in.uv - offset).rgb * weights[i];
    }
    
    return vec4<f32>(result, 1.0);
  }

  @group(1) @binding(2) var bloomTexture: texture_2d<f32>;

  fn hash_simple(p: vec2<f32>) -> f32 {
    return fract(sin(dot(p, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  }

  @fragment
  // Tone‑mapping fragment (ACES)
  fn fs_tonemap(in: FullscreenVSOutput) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let hdr = textureSample(sceneTexture, postSampler, uv).rgb;
    // ACES tone‑mapping curve (same constants as later composite)
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    var mapped = clamp((hdr * (a * hdr + b)) / (hdr * (c * hdr + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
    mapped = pow(mapped, vec3<f32>(1.0 / 2.2));
    return vec4<f32>(mapped, 1.0);
  }

  fn fs_composite(in: FullscreenVSOutput) -> @location(0) vec4<f32> {
    let uv = in.uv;
    
    // Chromatic Aberration
    let distFromCenter = uv - vec2<f32>(0.5, 0.5);
    let offsetCoeff = 0.015 * uniforms.screenShake + 0.005;
    let offset = distFromCenter * offsetCoeff;
    
    let sceneSample = textureSample(sceneTexture, postSampler, uv);
    let g = sceneSample.g;
    let r = textureSample(sceneTexture, postSampler, uv - offset).r;
    let b = textureSample(sceneTexture, postSampler, uv + offset).b;
    
    var sceneColor = vec3<f32>(r, g, b);
    let bloomColor = textureSample(bloomTexture, postSampler, uv).rgb;
    
    var finalColor = sceneColor + bloomColor * 0.75;
    
    let isBackground = 1.0 - sceneSample.a;
    if (isBackground > 0.1) {
      // Deep space cosmic drifting nebula background
      let speed = uniforms.time * 0.05;
      let scale = 2.0;
      let nebulaX = sin(uv.x * scale + speed) * 0.5 + 0.5;
      let nebulaY = cos(uv.y * scale - speed * 0.8) * 0.5 + 0.5;
      
      let nebulaPurple = vec3<f32>(0.02, 0.01, 0.045);
      let nebulaBlue = vec3<f32>(0.0, 0.02, 0.05);
      let nebulaGas = mix(nebulaPurple, nebulaBlue, nebulaX) + vec3<f32>(0.015, 0.0, 0.025) * nebulaY;
      
      // Multi-colored twinkling stars
      var starField = vec3<f32>(0.0);
      let starThreshold = 0.985;
      
      let camOffset = uniforms.cameraPos.xz * 0.025; // Parallax scrolling
      let starUV = (uv + camOffset) * vec2<f32>(uniforms.aspect * 160.0, 160.0);
      let ipos = floor(starUV);
      let fpos = fract(starUV);
      
      let h = hash_simple(ipos);
      if (h > starThreshold) {
        // Asynchronous twinkle frequency based on random hash
        let twinkle = 0.35 + 0.65 * sin(uniforms.time * (2.0 + h * 3.0) + h * 6.28);
        let distToCenter = length(fpos - vec2<f32>(0.5));
        let starIntensity = smoothstep(0.48, 0.05, distToCenter) * twinkle;
        
        var starColor = vec3<f32>(1.0);
        if (h > 0.995) {
          starColor = vec3<f32>(0.7, 0.85, 1.0); // Blue giant
        } else if (h > 0.991) {
          starColor = vec3<f32>(1.0, 0.9, 0.7); // Yellow dwarf
        } else if (h > 0.988) {
          starColor = vec3<f32>(1.0, 0.6, 0.5); // Red dwarf
        } else {
          starColor = vec3<f32>(0.92, 0.95, 1.0); // White
        }
        
        starField = starColor * starIntensity * 2.8;
      }
      
      let spaceBackground = nebulaGas + starField;
      finalColor = mix(finalColor, finalColor + spaceBackground, isBackground);
    }
    
    let a = 2.51;
    let b_coeff = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    finalColor = clamp((finalColor * (a * finalColor + b_coeff)) / (finalColor * (c * finalColor + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
    
    finalColor = pow(finalColor, vec3<f32>(1.0 / 2.2));
    
    let uvDist = uv * (1.0 - uv);
    var vignette = uvDist.x * uvDist.y * 15.0;
    vignette = clamp(pow(vignette, 0.35), 0.0, 1.0);
    finalColor = finalColor * vignette;
    
    return vec4<f32>(finalColor, 1.0);
  }
`;



export class Renderer {
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  
  // Render targets
  private sceneColorTexture!: GPUTexture;
  private sceneColorView!: GPUTextureView;
  private depthTexture!: GPUTexture;
  private depthView!: GPUTextureView;
  
  private shadowTexture!: GPUTexture;
  private shadowView!: GPUTextureView;
  
  private bloomBrightTexture!: GPUTexture;
  private bloomBrightView!: GPUTextureView;
  private bloomBlurTexture1!: GPUTexture;
  private bloomBlurView1!: GPUTextureView;
  private bloomBlurTexture2!: GPUTexture;
  private bloomBlurView2!: GPUTextureView;

  // Pipeline bindings
  private shadowPipeline!: GPURenderPipeline;
  private scenePipeline!: GPURenderPipeline;
  private brightPipeline!: GPURenderPipeline;
  private blurPipeline!: GPURenderPipeline;
  private compositePipeline!: GPURenderPipeline;
  
  // Shared buffers
  private uniformsBuffer!: GPUBuffer;
  private blurConfigBufferH!: GPUBuffer;
  private blurConfigBufferV!: GPUBuffer;
  private instanceBuffer!: GPUBuffer;
  private vertexBuffer!: GPUBuffer;
  private indexBuffer!: GPUBuffer;
  
  // Bind groups
  private mainBindGroup0!: GPUBindGroup;
  private shadowBindGroup0!: GPUBindGroup;
  private compositeBindGroup0!: GPUBindGroup;
  private brightBindGroup!: GPUBindGroup;
  private blurBindGroup1!: GPUBindGroup;
  private blurBindGroup2!: GPUBindGroup;
  private compositeBindGroup!: GPUBindGroup;
  
  // Samplers
  private shadowSampler!: GPUSampler;
  private linearSampler!: GPUSampler;
  
  // Geometries ranges in the shared vertex/index buffer
  private geomCube = { firstIndex: 0, indexCount: 36 };
  private geomPyramid = { firstIndex: 36, indexCount: 24 };
  private geomCylinder = { firstIndex: 60, indexCount: 96 };
  private geomQuad = { firstIndex: 156, indexCount: 6 };
  private geomGrid = { firstIndex: 162, indexCount: 0 };
  
  private width = 800;
  private height = 600;
  
  // Terrain-aware player position (updated each frame, used in drawSprites)
  private currentPlayerX = 0;
  private currentPlayerZ = 0;

  async init(canvas: HTMLCanvasElement): Promise<boolean> {
    if (!navigator.gpu) {
      console.error("WebGPU is not supported by this browser.");
      return false;
    }
    
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      console.error("Failed to request WebGPU adapter.");
      return false;
    }
    
    this.device = await adapter.requestDevice();
    this.device.onuncapturederror = (event: GPUUncapturedErrorEvent) => {
      console.error("WebGPU Uncaptured Error:", event.error.message);
    };
    this.format = navigator.gpu.getPreferredCanvasFormat();
    
    this.context = canvas.getContext("webgpu") as GPUCanvasContext;
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: "opaque"
    });
    
    this.width = canvas.width;
    this.height = canvas.height;
    
    // Create shared samplers
    this.shadowSampler = this.device.createSampler({
      compare: "less",
      magFilter: "linear",
      minFilter: "linear"
    });
    
    this.linearSampler = this.device.createSampler({
      magFilter: "linear",
      minFilter: "linear"
    });
    
    // Setup resources
    this.createGeometries();
    this.createPipelines();
    this.resizeTextures();
    this.createBindGroups();
    
    return true;
  }
  
  private createGeometries() {
    const vertices: number[] = [];
    const indices: number[] = [];
    
    // Helper to push vertex
    const pushVert = (px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number) => {
      vertices.push(px, py, pz, nx, ny, nz, u, v);
    };
    
    // 1. CUBE (VOXEL) GEOMETRY
    const cubeVerts = [
      // front
      [-0.5, -0.5,  0.5,  0, 0, 1, 0, 0],
      [ 0.5, -0.5,  0.5,  0, 0, 1, 1, 0],
      [ 0.5,  0.5,  0.5,  0, 0, 1, 1, 1],
      [-0.5,  0.5,  0.5,  0, 0, 1, 0, 1],
      // back
      [-0.5, -0.5, -0.5,  0, 0,-1, 1, 0],
      [-0.5,  0.5, -0.5,  0, 0,-1, 1, 1],
      [ 0.5,  0.5, -0.5,  0, 0,-1, 0, 1],
      [ 0.5, -0.5, -0.5,  0, 0,-1, 0, 0],
      // top
      [-0.5,  0.5, -0.5,  0, 1, 0, 0, 1],
      [-0.5,  0.5,  0.5,  0, 1, 0, 0, 0],
      [ 0.5,  0.5,  0.5,  0, 1, 0, 1, 0],
      [ 0.5,  0.5, -0.5,  0, 1, 0, 1, 1],
      // bottom
      [-0.5, -0.5, -0.5,  0,-1, 0, 1, 1],
      [ 0.5, -0.5, -0.5,  0,-1, 0, 0, 1],
      [ 0.5, -0.5,  0.5,  0,-1, 0, 0, 0],
      [-0.5, -0.5,  0.5,  0,-1, 0, 1, 0],
      // right
      [ 0.5, -0.5, -0.5,  1, 0, 0, 1, 0],
      [ 0.5,  0.5, -0.5,  1, 0, 0, 1, 1],
      [ 0.5,  0.5,  0.5,  1, 0, 0, 0, 1],
      [ 0.5, -0.5,  0.5,  1, 0, 0, 0, 0],
      // left
      [-0.5, -0.5, -0.5, -1, 0, 0, 0, 0],
      [-0.5, -0.5,  0.5, -1, 0, 0, 1, 0],
      [-0.5,  0.5,  0.5, -1, 0, 0, 1, 1],
      [-0.5,  0.5, -0.5, -1, 0, 0, 0, 1],
    ];
    
    let cubeStartVert = 0;
    for (const v of cubeVerts) {
      pushVert(v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]);
    }
    
    const cubeIndices = [
      0, 1, 2, 0, 2, 3,       // front
      4, 5, 6, 4, 6, 7,       // back
      8, 9, 10, 8, 10, 11,    // top
      12, 13, 14, 12, 14, 15, // bottom
      16, 17, 18, 16, 18, 19, // right
      20, 21, 22, 20, 22, 23  // left
    ];
    for (const i of cubeIndices) indices.push(i + cubeStartVert);
    
    // 2. DOUBLE PYRAMID / DIAMOND GEOMETRY (for particles/projectiles)
    let pyrStartVert = vertices.length / 8;
    pushVert(0,  0.6, 0,   0, 1, 0, 0.5, 0.5); // top vertex [0]
    pushVert(0, -0.6, 0,   0,-1, 0, 0.5, 0.5); // bottom vertex [1]
    pushVert(-0.5, 0, -0.5, -1, 0,-1, 0, 0);   // front-left [2]
    pushVert( 0.5, 0, -0.5,  1, 0,-1, 1, 0);   // front-right [3]
    pushVert( 0.5, 0,  0.5,  1, 0, 1, 1, 1);   // back-right [4]
    pushVert(-0.5, 0,  0.5, -1, 0, 1, 0, 1);   // back-left [5]
    
    const pyrIndices = [
      0, 2, 3,  0, 3, 4,  0, 4, 5,  0, 5, 2, // top cone
      1, 3, 2,  1, 4, 3,  1, 5, 4,  1, 2, 5  // bottom cone
    ];
    for (const i of pyrIndices) indices.push(i + pyrStartVert);
    
    // 3. CYLINDER GEOMETRY (for sentry turrets)
    let cylStartVert = vertices.length / 8;
    const cylSegments = 8;
    const cylRadius = 0.5;
    const cylHeight = 1.0;
    
    // Generate side vertices
    for (let s = 0; s <= cylSegments; s++) {
      const angle = (s / cylSegments) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      
      // Bottom ring vert
      pushVert(cos * cylRadius, -cylHeight * 0.5, sin * cylRadius, cos, 0, sin, s / cylSegments, 0);
      // Top ring vert
      pushVert(cos * cylRadius,  cylHeight * 0.5, sin * cylRadius, cos, 0, sin, s / cylSegments, 1);
    }
    
    // Top and Bottom caps centers
    const capBottomIdx = (cylSegments + 1) * 2;
    const capTopIdx = capBottomIdx + 1;
    pushVert(0, -cylHeight * 0.5, 0, 0, -1, 0, 0.5, 0.5); // Bottom center
    pushVert(0,  cylHeight * 0.5, 0, 0,  1, 0, 0.5, 0.5); // Top center
    
    // Cylinder Side indices
    for (let s = 0; s < cylSegments; s++) {
      const b0 = s * 2;
      const t0 = b0 + 1;
      const b1 = b0 + 2;
      const t1 = b1 + 1;
      
      indices.push(b0 + cylStartVert, t0 + cylStartVert, b1 + cylStartVert);
      indices.push(t0 + cylStartVert, t1 + cylStartVert, b1 + cylStartVert);
      
      // Bottom cap tri
      indices.push(capBottomIdx + cylStartVert, b1 + cylStartVert, b0 + cylStartVert);
      // Top cap tri
      indices.push(capTopIdx + cylStartVert, t0 + cylStartVert, t1 + cylStartVert);
    }
    
    // 4. FLAT QUAD GEOMETRY (for shadow/ring indicators)
    let quadStartVert = vertices.length / 8;
    pushVert(-0.5, 0.0,  0.5,  0.0, 1.0, 0.0,  0.0, 0.0);
    pushVert( 0.5, 0.0,  0.5,  0.0, 1.0, 0.0,  1.0, 0.0);
    pushVert( 0.5, 0.0, -0.5,  0.0, 1.0, 0.0,  1.0, 1.0);
    pushVert(-0.5, 0.0, -0.5,  0.0, 1.0, 0.0,  0.0, 1.0);
    
    const quadIndices = [
      0, 1, 2, 0, 2, 3
    ];
    this.geomQuad.firstIndex = indices.length;
    this.geomQuad.indexCount = quadIndices.length;
    for (const idx of quadIndices) {
      indices.push(idx + quadStartVert);
    }
    
    // 5. GRID TERRAIN (Tessellated grid)
    let gridStartVert = vertices.length / 8;
    const gridSegments = 60;
    const gridSize = 400.0;
    
    for (let z = 0; z <= gridSegments; z++) {
      const pz = -gridSize * 0.5 + (z / gridSegments) * gridSize;
      for (let x = 0; x <= gridSegments; x++) {
        const px = -gridSize * 0.5 + (x / gridSegments) * gridSize;
        // Position, Normal (0,1,0), UV
        pushVert(px, 0.0, pz, 0.0, 1.0, 0.0, x / gridSegments, z / gridSegments);
      }
    }
    
    // Generate indices
    const gridIndices: number[] = [];
    const stride = gridSegments + 1;
    for (let z = 0; z < gridSegments; z++) {
      for (let x = 0; x < gridSegments; x++) {
        const i0 = z * stride + x;
        const i1 = i0 + 1;
        const i2 = (z + 1) * stride + x;
        const i3 = i2 + 1;
        
        // Triangle 1
        gridIndices.push(i0, i1, i3);
        // Triangle 2
        gridIndices.push(i0, i3, i2);
      }
    }
    
    this.geomGrid.firstIndex = indices.length;
    this.geomGrid.indexCount = gridIndices.length;
    
    for (const idx of gridIndices) {
      indices.push(idx + gridStartVert);
    }
    
    // Upload buffers
    const vertexData = new Float32Array(vertices);
    const indexData = new Uint16Array(indices);
    
    this.vertexBuffer = this.device.createBuffer({
      label: "Shared Vertex Buffer",
      size: vertexData.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true
    });
    new Float32Array(this.vertexBuffer.getMappedRange()).set(vertexData);
    this.vertexBuffer.unmap();
    
    this.indexBuffer = this.device.createBuffer({
      label: "Shared Index Buffer",
      size: indexData.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
      mappedAtCreation: true
    });
    new Uint16Array(this.indexBuffer.getMappedRange()).set(indexData);
    this.indexBuffer.unmap();
  }
  
  private createPipelines() {
    const shaderModule = this.device.createShaderModule({
      label: "Renderer Shaders Module",
      code: WGSL_SHADERS
    });
    
    // 1. Uniforms buffer definition (aligned to 160 bytes to match WGSL struct size)
    this.uniformsBuffer = this.device.createBuffer({
      size: 160,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    
    // Blur configs
    this.blurConfigBufferH = this.device.createBuffer({
      size: 8, // vec2<f32> direction
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    this.device.queue.writeBuffer(this.blurConfigBufferH, 0, new Float32Array([1.0, 0.0]));
    
    this.blurConfigBufferV = this.device.createBuffer({
      size: 8,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
    });
    this.device.queue.writeBuffer(this.blurConfigBufferV, 0, new Float32Array([0.0, 1.0]));
    
    // Instances buffer (storage buffer, sized dynamically for 5000 instances max)
    const maxInstances = 5000;
    this.instanceBuffer = this.device.createBuffer({
      size: maxInstances * 96,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
    });
    
    // Shadow Pipeline (Depth only)
    this.shadowPipeline = this.device.createRenderPipeline({
      label: "Shadow Mapping Pipeline",
      layout: "auto",
      vertex: {
        module: shaderModule,
        entryPoint: "vs_main",
        buffers: [{
          arrayStride: 32, // Position (12) + Normal (12) + UV (8)
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" }, // position
            { shaderLocation: 1, offset: 12, format: "float32x3" }, // normal
            { shaderLocation: 2, offset: 24, format: "float32x2" } // uv
          ]
        }]
      },
      primitive: {
        topology: "triangle-list",
        cullMode: "front" // Cull front faces to avoid self-shadowing peter-panning
      },
      depthStencil: {
        depthWriteEnabled: true,
        depthCompare: "less",
        format: "depth24plus"
      }
    });
    
    // Scene / Forward Pipeline
    this.scenePipeline = this.device.createRenderPipeline({
      label: "Main Scene Forward Pipeline",
      layout: "auto",
      vertex: {
        module: shaderModule,
        entryPoint: "vs_main",
        buffers: [{
          arrayStride: 32,
          attributes: [
            { shaderLocation: 0, offset: 0, format: "float32x3" },
            { shaderLocation: 1, offset: 12, format: "float32x3" },
            { shaderLocation: 2, offset: 24, format: "float32x2" }
          ]
        }]
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_main",
        targets: [{
          format: "rgba16float" // HDR color format
        }]
      },
      primitive: {
        topology: "triangle-list",
        cullMode: "none"
      },
      depthStencil: {
        depthWriteEnabled: true,
        depthCompare: "less",
        format: "depth24plus"
      }
    });
    
    // Bright Extract Pipeline
    this.brightPipeline = this.device.createRenderPipeline({
      label: "HDR Bright Extract Pipeline",
      layout: "auto",
      vertex: {
        module: shaderModule,
        entryPoint: "vs_fullscreen"
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_bright",
        targets: [{ format: "rgba16float" }]
      }
    });
    
    // Blur Pipeline
    this.blurPipeline = this.device.createRenderPipeline({
      label: "Gaussian Blur Pipeline",
      layout: "auto",
      vertex: {
        module: shaderModule,
        entryPoint: "vs_fullscreen"
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_blur",
        targets: [{ format: "rgba16float" }]
      }
    });
    
    // Composite Pipeline
    // Tone‑mapping pipeline (ACES)
    this.toneMapPipeline = this.device.createRenderPipeline({
      label: "Tone Mapping Pipeline",
      layout: "auto",
      vertex: {
        module: shaderModule,
        entryPoint: "vs_fullscreen"
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_tonemap",
        targets: [{ format: "rgba8unorm" }]
      },
      primitive: { topology: "triangle-list", cullMode: "none" }
    });

    this.compositePipeline = this.device.createRenderPipeline({
      label: "Final Composite Pipeline",
      layout: "auto",
      vertex: {
        module: shaderModule,
        entryPoint: "vs_fullscreen"
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_composite",
        targets: [{ format: this.format }]
      },
      primitive: { topology: "triangle-list", cullMode: "none" }
    });
        module: shaderModule,
        entryPoint: "vs_fullscreen"
      },
      fragment: {
        module: shaderModule,
        entryPoint: "fs_composite",
        targets: [{ format: this.format }]
      }
    });
  }
  
  private resizeTextures() {
    // Release existing textures
    if (this.sceneColorTexture) {
      this.sceneColorTexture.destroy();
      this.depthTexture.destroy();
      this.shadowTexture.destroy();
      this.bloomBrightTexture.destroy();
      this.bloomBlurTexture1.destroy();
      this.bloomBlurTexture2.destroy();
    }
    
    // Scene HDR target
    // HDR scene texture (high precision)
    this.sceneColorTexture = this.device.createTexture({
      size: [this.width, this.height],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.sceneColorView = this.sceneColorTexture.createView();

    // MSAA temporary texture (4×)
    this.msaaColorTexture = this.device.createTexture({
      size: [this.width, this.height],
      sampleCount: 4,
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT
    });
    this.msaaColorView = this.msaaColorTexture.createView();

    // LDR tone‑mapped texture (8‑bit unorm)
    this.toneMappedTexture = this.device.createTexture({
      size: [this.width, this.height],
      format: "rgba8unorm",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.toneMappedView = this.toneMappedTexture.createView();
    
    // Primary Depth target
    this.depthTexture = this.device.createTexture({
      size: [this.width, this.height],
      format: "depth24plus",
      usage: GPUTextureUsage.RENDER_ATTACHMENT
    });
    this.depthView = this.depthTexture.createView();
    
    // Shadow depth map target
    this.shadowTexture = this.device.createTexture({
      size: [2048, 2048],
      format: "depth24plus",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.shadowView = this.shadowTexture.createView();
    
    // Bloom Bright/Blur targets (downscaled 2x for speed)
    const bw = Math.floor(this.width / 2);
    const bh = Math.floor(this.height / 2);
    
    this.bloomBrightTexture = this.device.createTexture({
      size: [bw, bh],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.bloomBrightView = this.bloomBrightTexture.createView();
    
    this.bloomBlurTexture1 = this.device.createTexture({
      size: [bw, bh],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.bloomBlurView1 = this.bloomBlurTexture1.createView();
    
    this.bloomBlurTexture2 = this.device.createTexture({
      size: [bw, bh],
      format: "rgba16float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    });
    this.bloomBlurView2 = this.bloomBlurTexture2.createView();
  }
  
  private createBindGroups() {
    // 1. Group 0 for Scene (Shared View-Proj Uniforms and Shadow Map)
    this.mainBindGroup0 = this.device.createBindGroup({
      layout: this.scenePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformsBuffer } },
        { binding: 1, resource: this.shadowView },
        { binding: 2, resource: this.shadowSampler }
      ]
    });

    // Bind group for Tone‑Mapping (scene HDR texture)
    this.toneMapBindGroup = this.device.createBindGroup({
      layout: this.toneMapPipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.sceneColorView },
        { binding: 1, resource: this.linearSampler }
      ]
    });
    
    // 2. Bright Extract Bind Group
    this.brightBindGroup = this.device.createBindGroup({
      layout: this.brightPipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.sceneColorView },
        { binding: 1, resource: this.linearSampler }
      ]
    });
    
    // 3. Blur Horizontal Bind Group
    this.blurBindGroup1 = this.device.createBindGroup({
      layout: this.blurPipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.bloomBrightView },
        { binding: 1, resource: this.linearSampler }
      ]
    });
    
    // 4. Blur Vertical Bind Group
    this.blurBindGroup2 = this.device.createBindGroup({
      layout: this.blurPipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.bloomBlurView1 },
        { binding: 1, resource: this.linearSampler }
      ]
    });
    
    // 5. Composite Bind Group
    // Composite bind group will be recreated after tone‑mapping pass
    this.compositeBindGroup = this.device.createBindGroup({
      layout: this.compositePipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.sceneColorView }, // placeholder, will be replaced at render time
        { binding: 1, resource: this.linearSampler },
        { binding: 2, resource: this.bloomBlurView2 }
      ]
    });

    // 6. Shadow Bind Group 0 (Uses shadowPipeline layout)
    this.shadowBindGroup0 = this.device.createBindGroup({
      layout: this.shadowPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformsBuffer } }
      ]
    });

    // 7. Composite Bind Group 0 (Uses compositePipeline layout)
    this.compositeBindGroup0 = this.device.createBindGroup({
      layout: this.compositePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.uniformsBuffer } }
      ]
    });
  }
  
  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    
    // Reconfigure canvas context for new dimensions
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: "opaque"
    });
    
    this.resizeTextures();
    this.createBindGroups();
  }
  
  render(game: Game, screenShake: number) {
    const playerX = game.playerRef ? game.playerRef.x : 0;
    const playerZ = game.playerRef ? game.playerRef.z : 0;
    const playerY = game.playerRef ? game.playerRef.y! : 0;
    
    // 1. Prepare Camera matrices
    const aspect = this.width / this.height;
    
    // Add screen shake offset to camera
    const shakeOffset = screenShake > 0 ? (Math.random() - 0.5) * screenShake * 0.8 : 0;
    
    // Terrain-aware camera: offset eye & target by actual world-space terrain height
    // entity.y is terrain-relative (0=on ground), renderer adds terrainH in WGSL
    // Camera must match that offset or the horizon looks wrong and entities appear to float
    const terrainH = getTerrainHeight(playerX, playerZ);
    
    // Store for drawSprites to center terrain grid on player
    this.currentPlayerX = playerX;
    this.currentPlayerZ = playerZ;
    
    // Over-the-shoulder low camera — eye sits above VISUAL terrain surface
    const eye = new Float32Array([playerX + shakeOffset, terrainH + 4.5, playerZ + 9.5 + shakeOffset]);
    const target = new Float32Array([playerX, terrainH + playerY + 1.2, playerZ - 5.0]);
    const up = new Float32Array([0.0, 1.0, 0.0]);
    
    const viewProj = this.createViewProjMatrix(eye, target, up, 45.0, aspect, 0.1, 300.0);
    
    // Light projection (directional, tracks terrain height too)
    const lightEye = new Float32Array([playerX + 20.0, terrainH + 30.0, playerZ - 20.0]);
    const lightTarget = new Float32Array([playerX, terrainH, playerZ]);
    const lightViewProj = this.createOrthographicMatrix(lightEye, lightTarget, up, -20, 20, -20, 20, 0.1, 80.0);
    
    // Write Uniforms buffer (160 bytes matching WGSL alignment)
    const uniformsData = new ArrayBuffer(160);
    const viewProjF32 = new Float32Array(uniformsData, 0, 16);
    const lightViewProjF32 = new Float32Array(uniformsData, 64, 16);
    const cameraPosF32 = new Float32Array(uniformsData, 128, 3);
    const extraF32 = new Float32Array(uniformsData, 140, 3); // timer, screenShake, aspect
    const playerPosF32 = new Float32Array(uniformsData, 152, 2); // playerX, playerZ
    
    viewProjF32.set(viewProj);
    lightViewProjF32.set(lightViewProj);
    cameraPosF32.set(eye);
    extraF32.set([game.timer, screenShake, aspect]);
    playerPosF32.set([playerX, playerZ]);
    
    this.device.queue.writeBuffer(this.uniformsBuffer, 0, uniformsData);
    
    // 2. Prepare dynamic instance data
    this.uploadInstances(game.sprites);
    
    // 3. ENCODE PASSES
    const encoder = this.device.createCommandEncoder();
    
    // PASS 1: Shadow map pass
    const shadowPass = encoder.beginRenderPass({
      colorAttachments: [],
      depthStencilAttachment: {
        view: this.shadowView,
        depthClearValue: 1.0,
        depthLoadOp: "clear",
        depthStoreOp: "store"
      }
    });
    
    shadowPass.setPipeline(this.shadowPipeline);
    shadowPass.setBindGroup(0, this.shadowBindGroup0);
    shadowPass.setVertexBuffer(0, this.vertexBuffer);
    shadowPass.setIndexBuffer(this.indexBuffer, "uint16");
    
    // Bind storage layout for shadow geometry passes (Group 1 is instance storage)
    const mainBindGroup1 = this.createInstanceBindGroup(this.shadowPipeline);
    shadowPass.setBindGroup(1, mainBindGroup1);
    
    this.drawSprites(shadowPass, game.sprites, false); // only render 3D solids, no grid or particles
    shadowPass.end();
    
    // PASS 2: Main scene pass (renders to HDR color texture)
    // PASS 2: Main scene pass (renders to HDR color texture with MSAA, resolves to sceneColorTexture)
const scenePass = encoder.beginRenderPass({
  colorAttachments: [{
    view: this.msaaColorView,
    resolveTarget: this.sceneColorView,
    clearValue: { r: 0.05, g: 0.06, b: 0.08, a: 0.0 },
    loadOp: "clear",
    storeOp: "store"
  }],
  depthStencilAttachment: {
    view: this.depthView,
    depthClearValue: 1.0,
    depthLoadOp: "clear",
    depthStoreOp: "store"
  }
});
    
    scenePass.setPipeline(this.scenePipeline);
    scenePass.setBindGroup(0, this.mainBindGroup0);
    scenePass.setBindGroup(1, this.createInstanceBindGroup(this.scenePipeline));
    scenePass.setVertexBuffer(0, this.vertexBuffer);
    scenePass.setIndexBuffer(this.indexBuffer, "uint16");
    
    // Renders everything including grid and particles
    this.drawSprites(scenePass, game.sprites, true);
    scenePass.end();
    
    // PASS 3: Bright Extract (runs on HDR scene)
    const brightPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.bloomBrightView,
        clearValue: { r: 0, g: 0, b: 0, a: 1.0 },
        loadOp: "clear",
        storeOp: "store"
      }]
    });
    brightPass.setPipeline(this.brightPipeline);
    brightPass.setBindGroup(1, this.brightBindGroup);
    brightPass.draw(3); // fullscreen triangle
    brightPass.end();
    
    // PASS 4: Horizontal Blur (from bright to blur1)
    const blurHPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.bloomBlurView1,
        clearValue: { r: 0, g: 0, b: 0, a: 1.0 },
        loadOp: "clear",
        storeOp: "store"
      }]
    });
    blurHPass.setPipeline(this.blurPipeline);
    blurHPass.setBindGroup(1, this.blurBindGroup1);
    blurHPass.setBindGroup(2, this.device.createBindGroup({
      layout: this.blurPipeline.getBindGroupLayout(2),
      entries: [{ binding: 0, resource: { buffer: this.blurConfigBufferH } }]
    }));
    blurHPass.draw(3);
    blurHPass.end();
    
    // PASS 5: Vertical Blur (from blur1 to blur2)
    const blurVPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.bloomBlurView2,
        clearValue: { r: 0, g: 0, b: 0, a: 1.0 },
        loadOp: "clear",
        storeOp: "store"
      }]
    });
    blurVPass.setPipeline(this.blurPipeline);
    blurVPass.setBindGroup(1, this.blurBindGroup2);
    blurVPass.setBindGroup(2, this.device.createBindGroup({
      layout: this.blurPipeline.getBindGroupLayout(2),
      entries: [{ binding: 0, resource: { buffer: this.blurConfigBufferV } }]
    }));
    blurVPass.draw(3);
    blurVPass.end();
    
    // PASS 4: Tone‑mapping (HDR -> LDR)
    const toneMapPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.toneMappedView,
        clearValue: { r: 0, g: 0, b: 0, a: 1.0 },
        loadOp: "clear",
        storeOp: "store"
      }]
    });
    toneMapPass.setPipeline(this.toneMapPipeline);
    toneMapPass.setBindGroup(0, this.compositeBindGroup0); // uniforms (unused)
    toneMapPass.setBindGroup(1, this.toneMapBindGroup);
    toneMapPass.draw(3);
    toneMapPass.end();

    // Recreate composite bind group to use tone‑mapped texture
    this.compositeBindGroup = this.device.createBindGroup({
      layout: this.compositePipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: this.toneMappedView },
        { binding: 1, resource: this.linearSampler },
        { binding: 2, resource: this.bloomBlurView2 }
      ]
    });

    // PASS 5: Composite (to Swapchain Canvas)
    const compPass = encoder.beginRenderPass({
      colorAttachments: [{
        view: this.context.getCurrentTexture().createView(),
        loadOp: "clear",
        clearValue: { r: 0, g: 0, b: 0, a: 1.0 },
        storeOp: "store"
      }]
    });
    compPass.setPipeline(this.compositePipeline);
    compPass.setBindGroup(0, this.compositeBindGroup0);
    compPass.setBindGroup(1, this.compositeBindGroup);
    compPass.draw(3);
    compPass.end();
    
    // Submit encoder commands
    this.device.queue.submit([encoder.finish()]);
  }
  
  private uploadInstances(sprites: Sprite[]) {
    const maxInstances = 4999; // Reserve 1 for terrain grid
    const count = Math.min(sprites.length, maxInstances);
    const data = new Float32Array(count * 24); // 24 floats per instance
    
    for (let idx = 0; idx < count; idx++) {
      const s = sprites[idx];
      const offset = idx * 24;
      
      // Calculate model matrix (Translation * Rotation * Scale)
      const mat = this.createModelMatrix(s.x, s.y, s.z, s.rotY, s.scaleX, s.scaleY, s.scaleZ);
      
      // Copy Matrix into Float array
      data.set(mat, offset + 0);
      
      // Color (RGB) + typeNum at padding slot
      data[offset + 16] = s.r;
      data[offset + 17] = s.g;
      data[offset + 18] = s.b;
      data[offset + 19] = s.type; // typeNum at offset 76
      
      // Emission (RGB)
      data[offset + 20] = s.er;
      data[offset + 21] = s.eg;
      data[offset + 22] = s.eb;
      data[offset + 23] = 0; // padding
    }
    
    this.device.queue.writeBuffer(this.instanceBuffer, 0, data);
  }
  
  private createInstanceBindGroup(pipeline: GPURenderPipeline): GPUBindGroup {
    return this.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: { buffer: this.instanceBuffer } }
      ]
    });
  }
  
  private drawSprites(pass: GPURenderPassEncoder, sprites: Sprite[], drawTerrainAndParticles: boolean) {
    const maxInstances = 4999;
    const count = Math.min(sprites.length, maxInstances);
    
    for (let idx = 0; idx < count; idx++) {
      const s = sprites[idx];
      // 0=player, 1=bug-melee, 2=bug-spitter, 3=projectile, 4=pickup-xp, 5=pickup-ammo, 6=beacon, 7=turret, 8=mech, 9=explosion, 10=particle, 11=shadow/ring
      
      // If we are doing shadow pass, exclude lights/particles/terrain/beacons
      if (!drawTerrainAndParticles) {
        if (s.type === 3 || s.type === 4 || s.type === 5 || s.type === 6 || s.type === 9 || s.type === 10 || s.type === 11) {
          continue; // skip
        }
      }
      
      let geom = this.geomCube;
      
      if (s.type === 3 || s.type === 4 || s.type === 5 || s.type === 10) {
        geom = this.geomPyramid; // Projectile/pickups/sparks are diamonds
      } else if (s.type === 7 || s.type === 8) {
        geom = this.geomCylinder; // Sentry & Mech are cylinders
      } else if (s.type === 11) {
        geom = this.geomQuad; // Quad for shadow/ring indicator
      }
      
      // Draw 1 instance at its index offset
      pass.drawIndexed(geom.indexCount, 1, geom.firstIndex, 0, idx);
    }
    
    // Draw Grid Terrain last in Scene Pass
    if (drawTerrainAndParticles) {
      // Grid uses instance count of 1 at offset 0 (written inside uploadInstances or we append a dummy instance)
      // Actually we just map terrain as a custom draw
      // In this setup, we have indices pushed at the end of index buffer
      const dummyIdx = count; // use end of active instance buffer
      
      // Terrain grid follows the player so the planet surface never ends
      const gridMat = this.createModelMatrix(this.currentPlayerX, 0, this.currentPlayerZ, 0, 1.0, 1.0, 1.0);
      const gridData = new Float32Array(24);
      gridData.set(gridMat, 0);
      gridData.set([0.15, 0.16, 0.18, 12.0], 16); // dark gray floor, typeNum = 12.0 for terrain!
      gridData.set([0, 0, 0, 0], 20); // no emission
      this.device.queue.writeBuffer(this.instanceBuffer, dummyIdx * 96, gridData);
      
      pass.drawIndexed(this.geomGrid.indexCount, 1, this.geomGrid.firstIndex, 0, dummyIdx);
    }
  }
  
  // Matrix Math Helper Functions
  private createModelMatrix(tx: number, ty: number, tz: number, rotY: number, sx: number, sy: number, sz: number): Float32Array {
    const mat = new Float32Array(16);
    
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    
    // Scale and Rotate Y
    mat[0] = cos * sx;
    mat[1] = 0;
    mat[2] = -sin * sx;
    mat[3] = 0;
    
    mat[4] = 0;
    mat[5] = sy;
    mat[6] = 0;
    mat[7] = 0;
    
    mat[8] = sin * sz;
    mat[9] = 0;
    mat[10] = cos * sz;
    mat[11] = 0;
    
    // Translate
    mat[12] = tx;
    mat[13] = ty;
    mat[14] = tz;
    mat[15] = 1.0;
    
    return mat;
  }
  
  private createViewProjMatrix(eye: Float32Array, target: Float32Array, up: Float32Array, fovDegrees: number, aspect: number, near: number, far: number): Float32Array {
    // 1. LookAt view matrix
    const zAxis = this.normalize(this.sub(eye, target));
    const xAxis = this.normalize(this.cross(up, zAxis));
    const yAxis = this.cross(zAxis, xAxis);
    
    const view = new Float32Array(16);
    view[0] = xAxis[0];  view[4] = xAxis[1];  view[8] = xAxis[2];  view[12] = -this.dot(xAxis, eye);
    view[1] = yAxis[0];  view[5] = yAxis[1];  view[9] = yAxis[2];  view[13] = -this.dot(yAxis, eye);
    view[2] = zAxis[0];  view[6] = zAxis[1];  view[10] = zAxis[2]; view[14] = -this.dot(zAxis, eye);
    view[3] = 0;         view[7] = 0;         view[11] = 0;        view[15] = 1.0;
    
    // 2. Perspective projection matrix
    const f = 1.0 / Math.tan((fovDegrees * Math.PI) / 360.0);
    const proj = new Float32Array(16);
    proj[0] = f / aspect;
    proj[5] = f;
    proj[10] = far / (near - far);
    proj[11] = -1.0;
    proj[14] = (near * far) / (near - far);
    
    return this.multiplyMatrices(proj, view);
  }
  
  private createOrthographicMatrix(eye: Float32Array, target: Float32Array, up: Float32Array, left: number, right: number, bottom: number, top: number, near: number, far: number): Float32Array {
    const zAxis = this.normalize(this.sub(eye, target));
    const xAxis = this.normalize(this.cross(up, zAxis));
    const yAxis = this.cross(zAxis, xAxis);
    
    const view = new Float32Array(16);
    view[0] = xAxis[0];  view[4] = xAxis[1];  view[8] = xAxis[2];  view[12] = -this.dot(xAxis, eye);
    view[1] = yAxis[0];  view[5] = yAxis[1];  view[9] = yAxis[2];  view[13] = -this.dot(yAxis, eye);
    view[2] = zAxis[0];  view[6] = zAxis[1];  view[10] = zAxis[2]; view[14] = -this.dot(zAxis, eye);
    view[3] = 0;         view[7] = 0;         view[11] = 0;        view[15] = 1.0;
    
    const proj = new Float32Array(16);
    proj[0] = 2.0 / (right - left);
    proj[5] = 2.0 / (top - bottom);
    proj[10] = 1.0 / (near - far);
    proj[12] = -(right + left) / (right - left);
    proj[13] = -(top + bottom) / (top - bottom);
    proj[14] = near / (near - far);
    proj[15] = 1.0;
    
    return this.multiplyMatrices(proj, view);
  }
  
  private multiplyMatrices(a: Float32Array, b: Float32Array): Float32Array {
    const out = new Float32Array(16);
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 4; col++) {
        let sum = 0;
        for (let i = 0; i < 4; i++) {
          sum += a[row + i * 4] * b[i + col * 4];
        }
        out[row + col * 4] = sum;
      }
    }
    return out;
  }
  
  private sub(a: Float32Array, b: Float32Array): Float32Array {
    return new Float32Array([a[0] - b[0], a[1] - b[1], a[2] - b[2]]);
  }
  
  private dot(a: Float32Array, b: Float32Array): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  }
  
  private cross(a: Float32Array, b: Float32Array): Float32Array {
    return new Float32Array([
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0]
    ]);
  }
  
  private normalize(a: Float32Array): Float32Array {
    const len = Math.sqrt(a[0]*a[0] + a[1]*a[1] + a[2]*a[2]);
    if (len > 0.0001) {
      return new Float32Array([a[0]/len, a[1]/len, a[2]/len]);
    }
    return new Float32Array([0, 0, 0]);
  }
}
