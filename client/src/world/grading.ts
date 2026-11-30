// Colour grading that matches Blender's "AgX - Punchy" view transform (tools/blender/golden_hour.py).
// three.js ships Filament's AgX without Blender's looks, so the Punchy look (ASC CDL power 1.35,
// saturation 1.4, applied in AgX log space after the sigmoid) is added as CustomToneMapping.

import * as THREE from 'three';

/** Blender view exposure, in EV. */
export const EXPOSURE_EV = 0.15;
export const TONE_MAPPING = THREE.CustomToneMapping;
/**
 * three.js's AgX is Filament's analytic fit, Blender's is an OCIO LUT; rendering the same camera in
 * both (Street View position, golden-hour rig) the fit comes out ~0.2 EV brighter, so compensate.
 */
export const AGX_CALIBRATION_EV = -0.2;
export const TONE_MAPPING_EXPOSURE = Math.pow(2, EXPOSURE_EV + AGX_CALIBRATION_EV);

const PUNCHY = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
	const mat3 AgXInsetMatrix = mat3(
		vec3( 0.856627153315983, 0.137318972929847, 0.11189821299995 ),
		vec3( 0.0951212405381588, 0.761241990602591, 0.0767994186031903 ),
		vec3( 0.0482516061458583, 0.101439036467562, 0.811302368396859 )
	);
	const mat3 AgXOutsetMatrix = mat3(
		vec3( 1.1271005818144368, - 0.1413297634984383, - 0.14132976349843826 ),
		vec3( - 0.11060664309660323, 1.157823702216272, - 0.11060664309660294 ),
		vec3( - 0.016493938717834573, - 0.016493938717834257, 1.2519364065950405 )
	);
	const float AgxMinEv = - 12.47393;
	const float AgxMaxEv = 4.026069;
	color *= toneMappingExposure;
	color = LINEAR_SRGB_TO_LINEAR_REC2020 * color;
	color = AgXInsetMatrix * color;
	color = max( color, 1e-10 );
	color = log2( color );
	color = ( color - AgxMinEv ) / ( AgxMaxEv - AgxMinEv );
	color = clamp( color, 0.0, 1.0 );
	color = agxDefaultContrastApprox( color );
	// Blender look "Punchy": power 1.35, saturation 1.4
	color = pow( max( color, vec3( 0.0 ) ), vec3( 1.35 ) );
	float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = luma + 1.4 * ( color - luma );
	color = AgXOutsetMatrix * color;
	color = pow( max( vec3( 0.0 ), color ), vec3( 2.2 ) );
	color = LINEAR_REC2020_TO_LINEAR_SRGB * color;
	return clamp( color, 0.0, 1.0 );
}`;

const DEFAULT_CUSTOM = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
if (THREE.ShaderChunk.tonemapping_pars_fragment.includes(DEFAULT_CUSTOM)) {
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(DEFAULT_CUSTOM, PUNCHY);
} else {
  console.warn('[grading] three.js tone mapping chunk changed; AgX Punchy look not installed');
}
