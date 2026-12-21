# Bloxdfilm Studio

A local-first browser filmmaking workspace for Minecraft/Blockbench scenes. The current functional foundation focuses on the real-time scene renderer, model import, timeline playback, camera animation, lighting looks, and deterministic frame-paced WebM export.

## Run it

```bash
npm install
npm run dev
```

Open the Vite URL in a current desktop browser with WebGL enabled. `npm run build` type-checks and creates the production build.

## Working features

- Three.js real-time 3D viewport with orbit controls, a lit sample character, grid/ground, real shadow maps, ACES tone mapping, nearest-filtered Blockbench textures, atmospheric fog, and a bloom post-process.
- Import `.bbmodel`, animated `.glb`/embedded `.gltf`, and `.obj` files. Blockbench cubes, pivots/groups, face UVs, texture sources, and position/rotation/scale animation keyframes are converted. Imported sources are retained in IndexedDB for browser autosave and embedded in portable `.bloxfilm.json` project exports.
- The importer reports missing embedded textures, unevaluated Blockbench event channels, and the current approximation of Bezier keyframe handles. OBJ does not contain skeletal animation. `.gltf` files that rely on separate sidecar assets should be packaged as GLB first.
- Scene hierarchy with independent imported model roots and editable transforms/material roughness/emission.
- Ten working lighting/environment mood presets; key, fill, and rim lights; configurable exposure, shadows, fog, and bloom.
- Timeline playback/scrubbing, clip-duration and frame-rate controls, imported animation selection, and a camera track with editable position/look-at/FOV keyframes and smooth interpolation.
- Frame-paced canvas video rendering to browser-encoded WebM (VP9 where supported, otherwise WebM fallback). The exporter evaluates the scene/camera at each timeline timestamp and renders one frame at a time rather than recording user-driven viewport playback. 720p through 4K output is available subject to browser/device limits.
- IndexedDB autosave plus portable project open/save (model source files are embedded in the project JSON).

## Current boundaries

This is an early but functioning foundation, not a completed Blender replacement. FBX, MP4, PNG image-sequence export, Bedrock animation JSON, skeletal Blockbench rigs, animation blending, advanced material maps, SSAO, depth of field, motion blur, volumetrics, particle simulation, spline/Bezier camera handles, animated lighting, and custom environment-model authoring are not implemented yet. The UI avoids presenting those effects as live features. Video export depends on browser `MediaRecorder` support and can take real-time duration to encode. Large project JSON exports can be memory-intensive.
