import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';

export type ImportedModel = { id:string; name:string; root:THREE.Group; animations:any[]; duration:number; source:string };
export type LightSetup = { preset:string; intensity:number; color:string; shadows:boolean; fog:boolean; bloom:number };

const vec = (v:any, fallback=[0,0,0]) => Array.isArray(v) ? v : fallback;
function parseBbmodel(data:any, name:string, id:string):ImportedModel {
  const root = new THREE.Group(); root.name=name;
  const textureDefs = data.textures || [];
  const mats:THREE.Material[] = textureDefs.map((td:any) => {
    const material = new THREE.MeshStandardMaterial({color:0xffffff, roughness:0.86, side:THREE.DoubleSide});
    if (td.source) { const img=new Image(); img.src=td.source.startsWith('data:')?td.source:`data:image/png;base64,${td.source}`; const tex=new THREE.Texture(img); tex.magFilter=THREE.NearestFilter; tex.minFilter=THREE.NearestFilter; img.onload=()=>{tex.needsUpdate=true}; material.map=tex; }
    return material;
  });
  if (!mats.length) mats.push(new THREE.MeshStandardMaterial({color:'#a8c78a',roughness:.8}));
  const groupMap=new Map<string,THREE.Group>(); groupMap.set('root',root);
  for(const g of data.outliner||[]) {
    const walk=(item:any,parent:THREE.Group)=>{
      if(typeof item==='string') return;
      const grp=new THREE.Group(); grp.name=item.name||'Group'; grp.userData.uuid=item.uuid; const origin=vec(item.origin);
      grp.position.set(origin[0]/16,origin[1]/16,origin[2]/16);grp.userData.bbOrigin=origin;
      if(item.rotation) grp.rotation.set(THREE.MathUtils.degToRad(item.rotation[0]||0),THREE.MathUtils.degToRad(item.rotation[1]||0),THREE.MathUtils.degToRad(item.rotation[2]||0));
      grp.userData.basePosition=grp.position.toArray();grp.userData.baseRotation=grp.rotation.toArray();grp.userData.baseScale=grp.scale.toArray();
      parent.add(grp); if(item.uuid) groupMap.set(item.uuid,grp);
      for(const child of item.children||[]) walk(child,grp);
    }; walk(g,root);
  }
  // Convert Blockbench coordinates (pixels) to Three.js units; pivots stay as nested groups.
  const cubes=data.elements||[];
  for(const cube of cubes){
    const from=vec(cube.from), to=vec(cube.to); const size=[to[0]-from[0],to[1]-from[1],to[2]-from[2]];
    const geo=new THREE.BoxGeometry(size[0]/16,size[1]/16,size[2]/16);
    const uv=geo.attributes.uv;
    // BoxGeometry's six material groups map to north/east/south/west/up/down faces.
    const faceNames=['east','west','up','down','south','north'];
    for(let f=0;f<6;f++){
      const face=cube.faces?.[faceNames[f]]; if(!face?.uv) continue;
      const [u,v,u2,v2]=face.uv; const start=f*4;
      for(let j=0;j<4;j++) { const oldU=uv.getX(start+j),oldV=uv.getY(start+j); uv.setXY(start+j,u/ (data.resolution?.width||16)+(u2-u)/(data.resolution?.width||16)*oldU,1-(v+(v2-v)*oldV)/(data.resolution?.height||16)); }
    }
    geo.computeVertexNormals();
    const faceMats=Array(6).fill(0).map((_,f)=>{const face=cube.faces?.[faceNames[f]]; return mats[Math.max(0,face?.texture??0)]||mats[0]});
    const mesh=new THREE.Mesh(geo,faceMats); mesh.name=cube.name||'Cube'; mesh.castShadow=true; mesh.receiveShadow=true; mesh.userData={uuid:cube.uuid,bbFrom:from,bbTo:to,bbOrigin:vec(cube.origin),bbRotation:vec(cube.rotation),bbFaces:cube.faces};
    let parent=root; const group=cube.parent&&groupMap.get(cube.parent); if(group) parent=group;
    const parentOrigin=(parent.userData.bbOrigin||[0,0,0]) as number[]; const origin=vec(cube.origin,[(from[0]+to[0])/2,(from[1]+to[1])/2,(from[2]+to[2])/2]);
    const pivot=new THREE.Group();pivot.name=cube.name||'Cube';pivot.userData={uuid:cube.uuid,bbFrom:from,bbTo:to};pivot.position.set((origin[0]-parentOrigin[0])/16,(origin[1]-parentOrigin[1])/16,(origin[2]-parentOrigin[2])/16);
    if(cube.rotation)pivot.rotation.set(...cube.rotation.map((n:number)=>THREE.MathUtils.degToRad(n)) as [number,number,number]);pivot.userData.basePosition=pivot.position.toArray();pivot.userData.baseRotation=pivot.rotation.toArray();pivot.userData.baseScale=pivot.scale.toArray();if(cube.uuid)groupMap.set(cube.uuid,pivot);
    mesh.position.set((from[0]+to[0])/32-origin[0]/16,(from[1]+to[1])/32-origin[1]/16,(from[2]+to[2])/32-origin[2]/16);pivot.add(mesh);parent.add(pivot);
  }
  const anims=data.animations||[];
  const duration=anims.reduce((m:number,a:any)=>Math.max(m,a.length||0),0);
  root.userData.bbAnimation={groups:[...groupMap.entries()].map(([uuid,group])=>({uuid,group})), animations:anims};
  return {id,name,root,animations:anims,duration,source:'bbmodel'};
}

export class StudioEngine {
  renderer:THREE.WebGLRenderer; scene=new THREE.Scene(); camera:THREE.PerspectiveCamera; controls:OrbitControls; transformControls:TransformControls; gridHelper:THREE.GridHelper;
  composer:any; bloomPass:any; bloomStrength=0; fixedRenderSize=false; canvas:HTMLCanvasElement; objects=new Map<string,THREE.Object3D>(); models=new Map<string,ImportedModel>(); lights:THREE.Light[]=[];
  activeAnimation=new Map<string,THREE.AnimationMixer>(); activeClip=new Map<string,number>(); clock=new THREE.Clock(); frame=0; width=1; height=1; rafId=0; stopped=false;
  ambient:THREE.HemisphereLight; key:THREE.DirectionalLight; fill:THREE.PointLight; rim:THREE.SpotLight;
  constructor(canvas:HTMLCanvasElement){
    this.canvas=canvas; this.renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false,preserveDrawingBuffer:true}); this.renderer.setPixelRatio(Math.min(devicePixelRatio,2)); this.renderer.shadowMap.enabled=true; this.renderer.shadowMap.type=THREE.PCFSoftShadowMap; this.renderer.toneMapping=THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure=1.15;
    this.scene.background=new THREE.Color('#222832'); this.scene.fog=new THREE.Fog('#222832',14,55);
    this.camera=new THREE.PerspectiveCamera(42,1,.1,500); this.camera.position.set(5,4,8); this.controls=new OrbitControls(this.camera,canvas); this.controls.target.set(0,1.1,0); this.controls.enableDamping=true;this.transformControls=new TransformControls(this.camera,canvas);this.transformControls.addEventListener('dragging-changed',event=>{this.controls.enabled=!event.value});this.scene.add(this.transformControls.getHelper());
    this.ambient=new THREE.HemisphereLight('#c2d8ff','#473826',1.2); this.scene.add(this.ambient);
    this.key=new THREE.DirectionalLight('#ffe2b3',3.4); this.key.position.set(-4,8,5); this.key.castShadow=true; this.key.shadow.mapSize.set(2048,2048); this.scene.add(this.key); this.scene.add(this.key.target);
    this.fill=new THREE.PointLight('#83b9ff',24,30); this.fill.position.set(4,3,2); this.scene.add(this.fill);
    this.rim=new THREE.SpotLight('#ff9f6b',50,30,Math.PI/5,.5); this.rim.position.set(2,5,-4); this.rim.target.position.set(0,1,0); this.scene.add(this.rim,this.rim.target);
    this.lights=[this.key,this.fill,this.rim];
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(200,200),new THREE.MeshStandardMaterial({color:'#343a3b',roughness:.94})); ground.rotation.x=-Math.PI/2; ground.position.y=-.025; ground.receiveShadow=true; ground.name='Ground'; this.scene.add(ground); this.objects.set('ground',ground);
    this.gridHelper=new THREE.GridHelper(30,60,'#687276','#41494b'); this.gridHelper.position.y=-.01; this.scene.add(this.gridHelper);
    this.addSample(); this.composer=new EffectComposer(this.renderer); this.composer.addPass(new RenderPass(this.scene,this.camera)); this.bloomPass=new UnrealBloomPass(new THREE.Vector2(1,1),0,.4,.85); this.composer.addPass(this.bloomPass); this.composer.addPass(new OutputPass()); this.resize(); this.animate();
  }
  addSample(){
    const root=new THREE.Group(); root.name='Blockbench Hero'; root.position.y=0;
    const mat=(c:string)=>new THREE.MeshStandardMaterial({color:c,roughness:.76});
    const parts:[string,number,number,number,number,number,number,THREE.Material][]=[
      ['Torso',.65,.8,.32,0,1.18,0,mat('#347c85')],['Head',.5,.5,.5,0,1.88,0,mat('#c89063')],['Hair',.54,.18,.53,0,2.22,0,mat('#392b27')],['Left arm',.24,.72,.28,-.46,1.21,0,mat('#c89063')],['Right arm',.24,.72,.28,.46,1.21,0,mat('#c89063')],['Left leg',.27,.72,.3,-.18,.42,0,mat('#344256')],['Right leg',.27,.72,.3,.18,.42,0,mat('#344256')],['Boots',.29,.18,.34,-.18,.08,.02,mat('#252a31')],['Boots',.29,.18,.34,.18,.08,.02,mat('#252a31')]
    ];
    for(const [n,x,y,z,px,py,pz,m] of parts){const mesh=new THREE.Mesh(new THREE.BoxGeometry(x,y,z),m);mesh.name=n;mesh.position.set(px,py,pz);mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh)}
    const eyeMat=mat('#241d1b'); for(const x of [-.11,.11]){const e=new THREE.Mesh(new THREE.BoxGeometry(.055,.055,.025),eyeMat);e.position.set(x,1.94,.258);root.add(e)}
    root.userData.sample=true; this.scene.add(root);this.objects.set('hero',root);
  }
  async loadFile(file:File){const ext=file.name.split('.').pop()?.toLowerCase(); if(ext==='bbmodel'){const data=JSON.parse(await file.text());const model=parseBbmodel(data,file.name.replace(/\.bbmodel$/i,''),crypto.randomUUID());this.addModel(model);const warnings:string[]=[];const external=(data.textures||[]).filter((texture:any)=>!texture.source);if(external.length)warnings.push(`${external.length} texture${external.length===1?'':'s'} have no embedded source and could not be loaded.`);const unsupported=new Set<string>();let bezier=false,expression=false;for(const animation of data.animations||[])for(const animator of Object.values(animation.animators||{}) as any[])for(const key of animator.keyframes||[]){if(!['position','rotation','scale'].includes(key.channel))unsupported.add(key.channel||'unknown');if(key.interpolation==='bezier')bezier=true;for(const point of key.data_points||[])for(const axis of ['x','y','z'])if(point[axis]!==undefined&&!Number.isFinite(Number(point[axis])))expression=true}if(unsupported.size)warnings.push(`Animation channels not evaluated: ${[...unsupported].join(', ')}.`);if(bezier)warnings.push('Bezier animation keyframes are smoothly approximated; their handles are not preserved.');if(expression)warnings.push('Non-numeric expression keyframes are not evaluated and resolve to zero.');return {model,warnings}}
    if(ext==='glb'||ext==='gltf'){const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');const url=URL.createObjectURL(file);try{const gltf=await new GLTFLoader().loadAsync(url);const root=gltf.scene;root.name=file.name.replace(/\.(glb|gltf)$/i,'');root.traverse(o=>{if((o as THREE.Mesh).isMesh){(o as THREE.Mesh).castShadow=true;(o as THREE.Mesh).receiveShadow=true}});const model:ImportedModel={id:crypto.randomUUID(),name:root.name,root,animations:gltf.animations,duration:gltf.animations.reduce((m,a)=>Math.max(m,a.duration),0),source:ext!};this.addModel(model);return {model,warnings:[] as string[]}}finally{URL.revokeObjectURL(url)}}
    if(ext==='obj'){const {OBJLoader}=await import('three/addons/loaders/OBJLoader.js');const root=new OBJLoader().parse(await file.text());root.name=file.name.replace(/\.obj$/i,'');const model:ImportedModel={id:crypto.randomUUID(),name:root.name,root,animations:[],duration:0,source:'obj'};this.addModel(model);return {model,warnings:['OBJ does not carry skeletal animation or embedded material data.']}}
    throw new Error(`Unsupported file type .${ext||'unknown'}. Import .bbmodel, .glb, .gltf, or .obj.`)
  }
  addModel(model:ImportedModel){this.models.set(model.id,model);model.root.position.x=(this.models.size-1)*1.5;this.scene.add(model.root);this.objects.set(model.id,model.root);}
  removeModel(id:string){const m=this.models.get(id);if(m){this.scene.remove(m.root);this.activeAnimation.get(id)?.stopAllAction();this.activeAnimation.delete(id);this.activeClip.delete(id);const materials=new Set<THREE.Material>(),textures=new Set<THREE.Texture>();m.root.traverse(node=>{const mesh=node as THREE.Mesh;if(mesh.isMesh){mesh.geometry.dispose();for(const material of (Array.isArray(mesh.material)?mesh.material:[mesh.material])){materials.add(material);for(const value of Object.values(material))if((value as any)?.isTexture)textures.add(value as THREE.Texture)}}});for(const texture of textures)texture.dispose();for(const material of materials)material.dispose();this.models.delete(id);this.objects.delete(id)}}
  setMaterialProperty(id:string,property:'roughness'|'metalness'|'emissiveIntensity',value:number){const model=this.models.get(id),object=model?.root||this.objects.get(id);if(!object)return;object.traverse(node=>{const mesh=node as THREE.Mesh;if(!mesh.isMesh)return;for(const material of (Array.isArray(mesh.material)?mesh.material:[mesh.material]) as THREE.Material[]){const standard=material as THREE.MeshStandardMaterial;if(property==='emissiveIntensity'){standard.emissive.set('#ffffff');standard.emissiveIntensity=value}else (standard as any)[property]=value;standard.needsUpdate=true}})}
  applyPreset(name:string){const presets:Record<string,any>={Sunset:['#ffb26b','#806080',3.8,'#f28148'],Night:['#8aa9ff','#10182d',1.5,'#587eff'],Nether:['#ff5528','#3a110c',3.2,'#ff2712'],Daylight:['#fff1cf','#66778d',4.6,'#87c8ff'],Moonlight:['#b5ccff','#26324a',1.9,'#96baff'],Forest:['#c6e6ad','#354a38',2.8,'#78c997'],Horror:['#efc2d0','#211621',2.3,'#bb335c'],Interior:['#ffca82','#47332b',2.5,'#ff9c43'],Studio:['#fff4e6','#414956',3.8,'#9fc4ff'],Action:['#ffe0aa','#322831',4.3,'#ff6849']};const p=presets[name]||presets.Sunset;this.key.color.set(p[0]);this.scene.background=new THREE.Color(p[1]);if(this.scene.fog instanceof THREE.Fog)this.scene.fog.color.set(p[1]);this.key.intensity=p[2];this.fill.color.set(p[3]);this.ambient.intensity=name==='Night'?0.45:1.15;}
  setSettings(s:{shadows:boolean;fog:boolean;exposure:number}){this.renderer.shadowMap.enabled=s.shadows;this.scene.fog=s.fog?new THREE.Fog(this.scene.background as THREE.Color,12,52):null;this.renderer.toneMappingExposure=s.exposure}
  setTime(t:number,selectedAnimation?:{id:string;index:number}){
    for(const [id,m] of this.models){
      if(m.root.userData.bbAnimation){
        const anim=m.animations[id===selectedAnimation?.id?(selectedAnimation.index||0):0];
        if(anim)for(const {group} of m.root.userData.bbAnimation.groups as any[]){const p=group.userData.basePosition||[0,0,0],r=group.userData.baseRotation||[0,0,0],s=group.userData.baseScale||[1,1,1];group.position.fromArray(p);group.rotation.set(r[0],r[1],r[2]);group.scale.fromArray(s)}
        if(anim) for(const [uuid,channels] of Object.entries(anim.animators||{})){
          const group=(m.root.userData.bbAnimation.groups as any[]).find(g=>g.uuid===uuid)?.group;
          if(!group) continue;
          for(const [channel,key] of Object.entries((channels as any).keyframes||{}).reduce((acc:any,k:any)=>{(acc[k.channel] ||= []).push(k);return acc},{})){
            const keys=(key as any[]).slice().sort((a,b)=>a.time-b.time); if(!keys.length)continue;
            const local=(anim.loop==="loop"||anim.loop===true)&&anim.length?t%anim.length:Math.min(t,anim.length||t);
            let a=keys[0],b=keys[keys.length-1]; for(let i=0;i<keys.length-1;i++)if(local>=keys[i].time&&local<=keys[i+1].time){a=keys[i];b=keys[i+1];break}
            const point=(k:any)=>{const d=k.data_points?.[0]||{};return ['x','y','z'].map(axis=>{const n=Number(d[axis]??0);return Number.isFinite(n)?n:0})}; const av=point(a),bv=point(b);let f=b.time===a.time?0:THREE.MathUtils.clamp((local-a.time)/(b.time-a.time),0,1);if(a.interpolation==='step')f=0;else if(a.interpolation==='catmullrom'||a.interpolation==='bezier')f=f*f*(3-2*f);
            const value=av.map((v:number,i:number)=>v+(bv[i]-v)*f);
            if(channel==='position'){const base=group.userData.basePosition||[0,0,0];group.position.set(base[0]+value[0]/16,base[1]+value[1]/16,base[2]+value[2]/16)}
            if(channel==='rotation'){const base=group.userData.baseRotation||[0,0,0];group.rotation.set(base[0]+THREE.MathUtils.degToRad(value[0]),base[1]+THREE.MathUtils.degToRad(value[1]),base[2]+THREE.MathUtils.degToRad(value[2]))}
            if(channel==='scale')group.scale.set(value[0],value[1],value[2]);
          }
        }
      } else if(m.animations.length){const idx=id===selectedAnimation?.id?(selectedAnimation.index||0):0;const clip=m.animations[idx];if(clip){let mixer=this.activeAnimation.get(id);if(!mixer){mixer=new THREE.AnimationMixer(m.root);this.activeAnimation.set(id,mixer)}if(this.activeClip.get(id)!==idx){mixer.stopAllAction();mixer.clipAction(clip).play();this.activeClip.set(id,idx)}mixer.setTime(t%Math.max(clip.duration,.01));}}
    }
    for(const o of this.objects.values()){if(o.userData.sample){o.children.forEach((child:any)=>{if(child.name==='Left arm')child.rotation.z=Math.sin(t*4)*.4;if(child.name==='Right arm')child.rotation.z=-Math.sin(t*4)*.4;if(child.name==='Left leg')child.rotation.x=Math.sin(t*4)*.48;if(child.name==='Right leg')child.rotation.x=-Math.sin(t*4)*.48})}}
  }
  setBloom(value:number){this.bloomStrength=value;this.bloomPass.strength=value*1.35}
  setSelection(object:THREE.Object3D|null){if(object)this.transformControls.attach(object);else this.transformControls.detach()}
  setTransformMode(mode:'translate'|'rotate'|'scale'){this.transformControls.setMode(mode)}
  setGridVisible(visible:boolean){this.gridHelper.visible=visible}
  setRenderSize(w:number,h:number,fixed=true){this.fixedRenderSize=fixed;this.renderer.setPixelRatio(fixed?1:Math.min(devicePixelRatio,2));this.renderer.setSize(w,h,false);if(this.composer)this.composer.setSize(w,h);this.width=w;this.height=h;this.camera.aspect=w/h;this.camera.updateProjectionMatrix()}
  resize(){if(this.fixedRenderSize)return;const w=this.canvas.clientWidth||800,h=this.canvas.clientHeight||500;if(w===this.width&&h===this.height)return;this.width=w;this.height=h;this.renderer.setSize(w,h,false);this.composer?.setSize(w,h);this.camera.aspect=w/h;this.camera.updateProjectionMatrix()}
  animate=()=>{if(this.stopped)return;this.rafId=requestAnimationFrame(()=>{if(this.stopped)return;this.resize();this.controls.update();this.draw();this.animate()})};
  draw(){if(this.bloomStrength>0.001)this.composer.render();else this.renderer.render(this.scene,this.camera)}
  render(){this.controls.update();this.draw()}
  dispose(){this.stopped=true;cancelAnimationFrame(this.rafId);this.composer?.dispose();this.transformControls.dispose();this.renderer.dispose();this.controls.dispose()}
}
