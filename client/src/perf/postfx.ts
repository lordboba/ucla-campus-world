// Post-processing pipeline on three/examples/jsm/postprocessing, assembled from QualitySettings.
//   phone   : no composer — renderer.render() with renderer tone mapping only
//   laptop  : RenderPass -> UnrealBloom (low strength) -> OutputPass (ACES + sRGB) -> FXAA
//   desktop : RenderPass (MSAA target) -> GTAO (half res) -> UnrealBloom -> OutputPass -> SMAA
// The chain is rebuilt lazily when the settings change; a pass that throws or fails to compile is disabled
// (logged once) and the frame is re-rendered without it; if RenderPass/OutputPass fail the pipeline falls
// back to direct rendering.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import type { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { QualitySettings } from './settings.ts';
import { PassHealth, composerSamples, planPostChain, type PostPassId } from './postPlan.ts';

export interface PostPipelineOptions {
  /** Luminance (linear HDR, before tone mapping) above which pixels bloom. Default 1.0: only emissive
   *  surfaces with intensity > 1 and specular highlights glow; sunlit walls do not. */
  bloomThreshold?: number;
  bloomRadius?: number;
  /** World-space AO radius in metres. Default 1.6. */
  aoRadius?: number;
  /** AO resolution relative to the frame. Default 0.5. */
  aoScale?: number;
  /** Called (once per pass) after a pass failed and was disabled. */
  onPassFailed?: (id: PostPassId, chainDisabled: boolean) => void;
  /** Test hook: these passes throw on first render (used by the harness to exercise the fallback). */
  debugFailPasses?: readonly PostPassId[];
}

export interface PostStatus {
  /** Passes of the live chain in order; empty = direct rendering. */
  active: PostPassId[];
  failed: PostPassId[];
  usingComposer: boolean;
}

type ShaderErrorHook = ((gl: WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader) => void) | null;

export class PostPipeline {
  private settings: QualitySettings;
  private scene: THREE.Scene | null = null;
  private camera: THREE.Camera | null = null;
  private composer: EffectComposer | null = null;
  private passes = new Map<PostPassId, Pass>();
  private chain: PostPassId[] = [];
  private dirty = true;
  private width: number;
  private height: number;
  private pixelRatio: number;
  private readonly health: PassHealth;
  private current: PostPassId | null = null;
  private failedThisFrame = false;
  private readonly prevShaderHook: ShaderErrorHook;
  private shaderLogged = false;
  private disposed = false;
  private readonly size = new THREE.Vector2();

  constructor(private readonly renderer: THREE.WebGLRenderer, settings: QualitySettings, private readonly opts: PostPipelineOptions = {}) {
    this.settings = settings;
    renderer.getSize(this.size);
    this.width = Math.max(1, this.size.x);
    this.height = Math.max(1, this.size.y);
    this.pixelRatio = renderer.getPixelRatio();
    this.health = new PassHealth();
    this.prevShaderHook = renderer.debug.onShaderError as ShaderErrorHook;
    (renderer.debug as { onShaderError: ShaderErrorHook }).onShaderError = (gl, program, vs, fs) => this.onShaderError(gl, program, vs, fs);
    this.applyToneMapping();
  }

  /** Scene switch (zone change, interior). Cheap: no targets are reallocated. */
  setScene(scene: THREE.Scene, camera: THREE.Camera): void {
    const perspectiveChanged = this.camera !== null && (this.camera as THREE.PerspectiveCamera).isPerspectiveCamera !== (camera as THREE.PerspectiveCamera).isPerspectiveCamera;
    this.scene = scene;
    this.camera = camera;
    const rp = this.passes.get('render') as RenderPass | undefined;
    if (rp) { rp.scene = scene; rp.camera = camera; }
    const ao = this.passes.get('ao') as GTAOPass | undefined;
    if (ao) {
      if (perspectiveChanged) this.dirty = true; // GTAO bakes the projection type into its shader
      else { ao.scene = scene; ao.camera = camera; }
    }
  }

  /** New settings (preset switch / panel change). The chain is rebuilt on the next render if it differs. */
  setSettings(settings: QualitySettings): void {
    const prev = this.settings;
    this.settings = settings;
    this.applyToneMapping();
    const next = planPostChain(settings, this.health.failed);
    const sameChain = next.length === this.chain.length && next.every((id, i) => id === this.chain[i]);
    if (!sameChain || prev.msaa !== settings.msaa) this.dirty = true;
    const bloom = this.passes.get('bloom') as UnrealBloomPass | undefined;
    if (bloom) bloom.strength = settings.bloomStrength;
  }

  /** CSS-pixel size of the canvas. Call from the resize handler (after renderer.setSize). */
  setSize(width: number, height: number): void {
    width = Math.max(1, Math.floor(width)); height = Math.max(1, Math.floor(height));
    if (width === this.width && height === this.height) return;
    this.width = width; this.height = height;
    this.resizeTargets();
  }

  /** Sets the pixel ratio on the renderer AND on every render target of the chain. */
  setPixelRatio(ratio: number): void {
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    if (ratio === this.pixelRatio) return;
    this.pixelRatio = ratio;
    this.resizeTargets();
  }

  getStatus(): PostStatus {
    return { active: this.composer ? this.chain.slice() : [], failed: [...this.health.failed], usingComposer: this.composer !== null };
  }

  /** Render one frame of the current scene. `dt` in seconds. */
  render(dt = 1 / 60): void {
    const scene = this.scene, camera = this.camera;
    if (!scene || !camera || this.disposed) return;
    if (this.dirty) this.rebuild();
    if (!this.composer) { this.renderer.render(scene, camera); return; }
    this.failedThisFrame = false;
    try {
      this.composer.render(dt);
    } catch (err) {
      // an error outside any guarded pass (composer internals): give up on the chain
      this.failedThisFrame = true;
      this.handleFailure(this.current ?? 'render', err);
    }
    this.current = null;
    if (this.failedThisFrame) {
      // re-render this frame without the broken pass so no garbage frame is shown
      this.renderer.setRenderTarget(null);
      if (this.dirty) this.rebuild();
      if (this.composer) { try { this.composer.render(dt); } catch { this.renderer.render(scene, camera); } }
      else this.renderer.render(scene, camera);
      this.current = null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.destroyChain();
    (this.renderer.debug as { onShaderError: ShaderErrorHook }).onShaderError = this.prevShaderHook;
  }

  // ---------------------------------------------------------------------------------------------

  private applyToneMapping(): void {
    // OutputPass reads renderer.toneMapping; three never tone-maps while rendering into a render target, so
    // the same renderer setting is correct for both the composer path and the direct path.
    // A scene may bring its own tone mapping (the lit exterior: AgX "Punchy", world/grading.ts); otherwise the setting decides.
    const mode = this.sceneToneMapping ?? (this.settings.toneMapping ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping);
    if (this.renderer.toneMapping !== mode) this.renderer.toneMapping = mode;
  }

  /** Tone mapping of the scene being shown (GameScene.toneMapping); null = follow the `toneMapping` setting. */
  setSceneToneMapping(mode: THREE.ToneMapping | null): void {
    if (this.sceneToneMapping === mode) return;
    this.sceneToneMapping = mode;
    this.applyToneMapping();
    this.syncBloomThreshold();
  }

  /**
   * Bloom threshold in linear scene values. Scenes with their own grading are lit in physical units (sunlit
   * walls and the HDR sky are well above 1), so only what is far brighter than the sunlit scene may glow there.
   */
  private syncBloomThreshold(): void {
    const bloom = this.passes.get('bloom') as UnrealBloomPass | undefined;
    if (bloom) bloom.threshold = this.sceneToneMapping !== null ? Math.max(12, this.opts.bloomThreshold ?? 1.0) : this.opts.bloomThreshold ?? 1.0;
  }
  private sceneToneMapping: THREE.ToneMapping | null = null;

  private resizeTargets(): void {
    const c = this.composer;
    if (!c) return;
    // one reallocation for a combined size + ratio change (composer.setPixelRatio would resize by itself)
    (c as unknown as { _pixelRatio: number })._pixelRatio = this.pixelRatio;
    c.setSize(this.width, this.height); // resizes both targets and every pass
    this.updateFxaa();
  }

  private updateFxaa(): void {
    const fxaa = this.passes.get('fxaa') as ShaderPass | undefined;
    if (fxaa) (fxaa.material.uniforms['resolution'].value as THREE.Vector2).set(1 / Math.max(1, this.width * this.pixelRatio), 1 / Math.max(1, this.height * this.pixelRatio));
  }

  private destroyChain(): void {
    for (const pass of this.passes.values()) { try { pass.dispose(); } catch { /* already gone */ } }
    this.passes.clear();
    if (this.composer) {
      this.composer.dispose(); // disposes both ping-pong targets + the copy pass
      this.composer = null;
    }
    this.chain = [];
  }

  private rebuild(): void {
    this.dirty = false;
    this.destroyChain();
    const plan = planPostChain(this.settings, this.health.failed);
    if (plan.length === 0 || !this.scene || !this.camera) return;
    const w = Math.max(1, Math.floor(this.width * this.pixelRatio)), h = Math.max(1, Math.floor(this.height * this.pixelRatio));
    let composer: EffectComposer;
    try {
      const samples = composerSamples(this.settings, this.renderer.capabilities.maxSamples);
      // HDR target when the GPU can render to half float (bloom threshold works in linear HDR); otherwise an
      // 8-bit target: no HDR bloom, but never an incomplete framebuffer (= black screen)
      const ext = this.renderer.extensions;
      const hdr = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
      const target = new THREE.WebGLRenderTarget(w, h, { type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples });
      target.texture.name = 'perf.post.rt';
      composer = new EffectComposer(this.renderer, target);
      composer.setPixelRatio(this.pixelRatio);
      composer.setSize(this.width, this.height);
    } catch (err) {
      this.health.fail('render', err);
      this.opts.onPassFailed?.('render', true);
      return;
    }
    this.composer = composer;
    for (const id of plan) {
      let pass: Pass;
      try { pass = this.createPass(id, w, h); }
      catch (err) {
        const action = this.health.fail(id, err);
        this.opts.onPassFailed?.(id, action === 'disable-chain');
        if (action === 'disable-chain') { this.destroyChain(); return; }
        continue;
      }
      this.guard(id, pass);
      this.passes.set(id, pass);
      if (id === 'bloom') this.syncBloomThreshold();
      composer.addPass(pass);
      this.chain.push(id);
    }
    this.updateFxaa();
  }

  private createPass(id: PostPassId, w: number, h: number): Pass {
    const scene = this.scene!, camera = this.camera!;
    switch (id) {
      case 'render': return new RenderPass(scene, camera);
      case 'ao': {
        const scale = this.opts.aoScale ?? 0.5;
        const ao = new GTAOPass(scene, camera, Math.ceil(w * scale), Math.ceil(h * scale));
        // keep AO at reduced resolution whenever the composer resizes its passes
        const fullSetSize = GTAOPass.prototype.setSize;
        ao.setSize = (pw: number, ph: number) => fullSetSize.call(ao, Math.max(1, Math.ceil(pw * scale)), Math.max(1, Math.ceil(ph * scale)));
        ao.updateGtaoMaterial({ radius: this.opts.aoRadius ?? 1.6, distanceExponent: 1, thickness: 1, scale: 1, samples: 8, screenSpaceRadius: false });
        ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 8 });
        ao.blendIntensity = 0.9;
        return ao;
      }
      case 'bloom': return new UnrealBloomPass(new THREE.Vector2(w, h), this.settings.bloomStrength, this.opts.bloomRadius ?? 0.35, this.opts.bloomThreshold ?? 1.0);
      case 'output': return new GradedOutputPass();
      case 'fxaa': return new ShaderPass(FXAAShader);
      case 'smaa': return new SMAAPass(w, h);
    }
  }

  /** Wrap pass.render so failures can be attributed to the pass (closure created once; no per-frame allocation). */
  private guard(id: PostPassId, pass: Pass): void {
    const original = pass.render;
    let debugFail = this.opts.debugFailPasses?.includes(id) === true;
    pass.render = (renderer, writeBuffer, readBuffer, deltaTime, maskActive) => {
      this.current = id;
      try {
        if (debugFail) { debugFail = false; throw new Error(`debug failure injected into "${id}"`); }
        original.call(pass, renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      } catch (err) {
        this.handleFailure(id, err);
      }
      this.current = null;
    };
  }

  private handleFailure(id: PostPassId, err: unknown): void {
    this.failedThisFrame = true;
    const action = this.health.fail(id, err);
    if (action === 'already-failed') return;
    const pass = this.passes.get(id);
    if (pass) pass.enabled = false;
    this.dirty = true; // rebuild without it (frees its targets)
    this.opts.onPassFailed?.(id, action === 'disable-chain');
  }

  private onShaderError(gl: WebGLRenderingContext, program: WebGLProgram, vs: WebGLShader, fs: WebGLShader): void {
    const id = this.current;
    // Programs compiled inside the scene render belong to scene materials, not to the chain.
    if (id !== null && id !== 'render') {
      const log = gl.getProgramInfoLog(program) || gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || 'shader compile/link error';
      this.handleFailure(id, new Error(log.slice(0, 400)));
      return;
    }
    if (this.prevShaderHook) { this.prevShaderHook(gl, program, vs, fs); return; }
    if (!this.shaderLogged) {
      this.shaderLogged = true;
      console.error('[perf] shader error in a scene material:', gl.getProgramInfoLog(program) || gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs));
    }
  }
}

/**
 * OutputPass that also knows THREE.CustomToneMapping (three's own handles only its built-in operators): the
 * CustomToneMapping() of the tone mapping shader chunk — world/grading.ts installs AgX "Punchy" there — is applied
 * to the composed image, so the lit exterior is graded the same with and without the post chain.
 */
class GradedOutputPass extends OutputPass {
  private customFor: string | null = null;
  constructor() {
    super();
    const m = this.material as THREE.RawShaderMaterial;
    m.fragmentShader = m.fragmentShader.replace('#ifdef LINEAR_TONE_MAPPING', '#ifdef CUSTOM_TONE_MAPPING\n\t\t\t\tgl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );\n\t\t\t#elif defined( LINEAR_TONE_MAPPING )');
  }
  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget, deltaTime: number, maskActive: boolean): void {
    const self = this as unknown as { _toneMapping: THREE.ToneMapping | null; _outputColorSpace: string | null };
    if (renderer.toneMapping === THREE.CustomToneMapping) {
      if (this.customFor !== renderer.outputColorSpace) {
        this.customFor = renderer.outputColorSpace;
        const defines: Record<string, string> = { CUSTOM_TONE_MAPPING: '' };
        if (THREE.ColorManagement.getTransfer(renderer.outputColorSpace) === THREE.SRGBTransfer) defines.SRGB_TRANSFER = '';
        this.material.defines = defines;
        this.material.needsUpdate = true;
      }
      // keep the base class from resetting the defines
      self._toneMapping = renderer.toneMapping; self._outputColorSpace = renderer.outputColorSpace;
    } else if (this.customFor !== null) { this.customFor = null; self._toneMapping = null; }
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}

/** Renderer-level switches that are not part of the chain: shadow map on/off + filter. Idempotent. */
export function applyRendererSettings(renderer: THREE.WebGLRenderer, s: QualitySettings): void {
  const enabled = s.shadows > 0;
  if (renderer.shadowMap.enabled !== enabled) { renderer.shadowMap.enabled = enabled; renderer.shadowMap.needsUpdate = true; }
  const type = s.preset === 'phone' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  if (renderer.shadowMap.type !== type) { renderer.shadowMap.type = type; renderer.shadowMap.needsUpdate = true; }
  const tm = s.toneMapping ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
  if (renderer.toneMapping !== tm) renderer.toneMapping = tm;
}
