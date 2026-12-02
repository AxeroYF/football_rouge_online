import {paintKitFabric} from './kit-fabric.js';
/* Asset adaptation helpers from soccerviewer, MIT. See assets/LICENSE. */
import * as THREE from './vendor/build/three.module.min.js';
export function sculpt(clipsGlb,sculptGlb){
  sculptGlb.scene.updateMatrixWorld(true);
  clipsGlb.scene.updateMatrixWorld(true);
  const bodies = {};
  clipsGlb.scene.traverse(o => {
    if (o.isSkinnedMesh && o.material) bodies[o.material.name] = o;
  });
  const anyBody = Object.values(bodies)[0];
  const boneIndex = new Map(anyBody.skeleton.bones.map((b, i) => [b.name, i]));
  const v = new THREE.Vector3();
  sculptGlb.scene.traverse(o => {
    if (!o.isSkinnedMesh || !o.material) return;
    const dst = bodies[o.material.name];
    const geo = o.geometry;
    // both binds describe the same T-pose, so inverse(clipsIBM) * sculptIBM
    // is one global rigid map from sculpt bind space to clips bind space
    // (identical across bones)
    const si = o.skeleton.bones.findIndex(b => b.name === anyBody.skeleton.bones[0].name);
    const toClips = new THREE.Matrix4()
      .copy(anyBody.skeleton.boneInverses[0]).invert()
      .multiply(o.skeleton.boneInverses[si]);
    const nrmMat = new THREE.Matrix3().getNormalMatrix(toClips);
    const pos = geo.attributes.position, nrm = geo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toClips);
      pos.setXYZ(i, v.x, v.y, v.z);
      v.fromBufferAttribute(nrm, i).applyMatrix3(nrmMat).normalize();
      nrm.setXYZ(i, v.x, v.y, v.z);
    }
    const map = o.skeleton.bones.map(b => boneIndex.get(b.name) ?? 0);
    const idx = geo.attributes.skinIndex;
    for (let i = 0; i < idx.array.length; i++) idx.array[i] = map[idx.array[i]];
    geo.computeBoundingSphere();
    if (dst) {
      dst.geometry = geo;
    } else {
      // sculpt-only primitive (grafted hands): no mesh in clips.glb has this
      // material, so add a sibling bound to the same skeleton
      const mesh = new THREE.SkinnedMesh(geo, o.material);
      mesh.position.copy(anyBody.position);
      mesh.quaternion.copy(anyBody.quaternion);
      mesh.scale.copy(anyBody.scale);
      mesh.frustumCulled = false;   // tiny static bound would mis-cull mid-clip
      anyBody.parent.add(mesh);
      mesh.bind(anyBody.skeleton, anyBody.bindMatrix);
    }
  });

  // Hair removed: the GRF hair cap is a 90-vertex shell with holes. It is a
  // rigid child of the neck bone (not skinned), so the swap above never
  // touches it — remove it before SkeletonUtils.clone copies it per player.
  const hairMeshes = [];
  clipsGlb.scene.traverse(o => {
    if (o.isMesh && !o.isSkinnedMesh && o.material
        && o.material.name === 'hair') hairMeshes.push(o);
  });
  hairMeshes.forEach(o => o.parent.remove(o));
}

const mirrorBone = n => n.startsWith('left_')  ? 'right_' + n.slice(5)
                      : n.startsWith('right_') ? 'left_'  + n.slice(6) : n;

// q and −q are the same rotation, so compare both signs
const poseErr = (a, b) => {
  let dm = 0, dp = 0;
  for (let i = 0; i < a.length; i++) {
    dm = Math.max(dm, Math.abs(a[i] - b[i]));
    dp = Math.max(dp, Math.abs(a[i] + b[i]));
  }
  return Math.min(dm, dp);
};
const lastKey = t => Array.from(t.values.slice(t.values.length - t.getValueSize()));
const firstKey = t => Array.from(t.values.slice(0, t.getValueSize()));

// true when the end pose matches mirror(start) better than start itself.
// Idle/hold stances loop cleanly (self-err 0) and are left alone.
function isHalfStride(clip) {
  const byName = new Map(clip.tracks.map(t => [t.name, t]));
  let self = 0, mirror = 0;
  for (const t of clip.tracks) {
    const [node, prop] = t.name.split('.');
    if (prop !== 'quaternion') continue;
    const end = lastKey(t);
    self = Math.max(self, poseErr(end, firstKey(t)));
    const src = byName.get(`${mirrorBone(node)}.${prop}`);
    if (!src) return false;                       // asymmetric track set: bail
    const m = firstKey(src); m[1] = -m[1]; m[2] = -m[2];
    mirror = Math.max(mirror, poseErr(end, m));
  }
  return self > 0.05 && mirror < self;
}

function doubleStride(clip) {
  const T = clip.duration;
  const byName = new Map(clip.tracks.map(t => [t.name, t]));
  const tracks = clip.tracks.map(t => {
    const [node, prop] = t.name.split('.');
    const src = byName.get(`${mirrorBone(node)}.${prop}`) || t;
    const size = t.getValueSize();
    const times = Array.from(t.times);
    const values = Array.from(t.values);
    const seam = times[times.length - 1];
    for (let i = 0; i < src.times.length; i++) {
      const time = src.times[i] + T;
      if (time <= seam + 1e-6) continue;          // the seam key is already there
      const v = Array.from(src.values.slice(i * size, i * size + size));
      if (prop === 'quaternion') { v[1] = -v[1]; v[2] = -v[2]; }
      else v[0] = -v[0];    // root: flip the lateral axis (horizontal is stripped above)
      times.push(time);
      values.push(...v);
    }
    return new t.constructor(t.name, times, values);
  });
  return new THREE.AnimationClip(`${clip.name}#stride`, 2 * T, tracks);
}


export {isHalfStride,doubleStride};

export function kitTexture(shirt, shorts, sock, hands, number, ink = null, design = {}) {
  const W = 256, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#0a0a0a'; g.fillRect(0, 0, W, H);
  paintKitFabric(g,W,Math.round(.397 * H),{shirt,accent:design.accent,pattern:design.pattern});
  g.fillStyle = shorts; g.fillRect(0, Math.round(0.397 * H), W,
                                   Math.round((0.567 - 0.397) * H) + 1);
  g.fillStyle = sock;   g.fillRect(0, Math.round(0.567 * H), W,
                                   Math.round((0.760 - 0.567) * H) + 1);
  g.fillStyle = hands;  g.fillRect(0, Math.round(0.760 * H), W,
                                   Math.round((0.98 - 0.760) * H) + 1);
  g.fillStyle = '#14171c';
  g.fillRect(0, Math.round(0.98 * H), W, H - Math.round(0.98 * H));
  if (number != null) {
    g.fillStyle = ink;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    // placement measured off the mesh UVs: the spine sits at u=0.750, the
    // back panel spans u 0.65-0.85. Over-wide numbers condense (x-scale
    // only) rather than shrink, so digit height matches on "9" and "23"
    // and neither wraps onto the sleeves.
    const draw = (num, cx, cy, size, maxW) => {
      g.font = `900 ${size}px system-ui`;
      const w = g.measureText(num).width;
      const sx = w > maxW ? maxW / w : 1;
      g.save(); g.translate(cx, cy); g.scale(sx, 1);
      g.strokeStyle = ink === '#ffffff' ? '#15202a' : '#f4f5ef';
      g.lineWidth = 2; g.lineJoin = 'round'; g.strokeText(num, 0, 0);
      g.fillText(num, 0, 0); g.restore();
    };
    draw(number, Math.round(0.750 * W), Math.round(0.21 * H),
         Math.round(0.135 * H), Math.round(0.15 * W));               // back
    // no chest number — real kits carry the front number on the shorts,
    // which needs the shorts-band UV orientation measured first
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;                     // glTF UV convention
  tex.colorSpace = THREE.SRGBColorSpace;

  return tex;
}
