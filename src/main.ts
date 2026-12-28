import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { level } from './level';
import { Controls } from './controls';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('c'), panel = $('panel'), msg = $('msg'), play = $('play');
const R = 0.5, STEP = 1 / 60, SAFE = 3.2; // SAFE — удар (м/с), который стекло выдерживает

await RAPIER.init();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#101c2c');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
const sun = new THREE.DirectionalLight('#fff1dd', 2);
sun.position.set(-4, 10, 8); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 10, bottom: -10 });
scene.add(sun, sun.target);
// полосы на заднем плане, чтобы преломление в стекле читалось
for (let i = -12; i < 26; i++) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.25, 30, 0.2), new THREE.MeshStandardMaterial({ color: i % 4 ? '#22385a' : '#e0a45c' }));
  m.position.set(i * 1.4, 0, -7); scene.add(m);
}

const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
function box(w: number, h: number, d: number, color: string) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.5 }));
  m.castShadow = m.receiveShadow = true; return m;
}
const platforms = level.platforms.map((p, i) => {
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, p.y, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(p.w / 2, 0.2, 1.2).setFriction(0.8), body);
  const mesh = new THREE.Group();
  mesh.add(box(p.w, 0.4, 2.4, i === level.finish ? '#3fae7c' : '#8793a6'));
  for (const b of level.bumps.filter(b => b.p === i)) {
    world.createCollider(RAPIER.ColliderDesc.cylinder(1.2, 0.18).setTranslation(b.dx, 0.2, 0)
      .setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }), body);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 2.4, 20), new THREE.MeshStandardMaterial({ color: '#e0a45c' }));
    c.rotation.x = Math.PI / 2; c.position.set(b.dx, 0.2, 0); mesh.add(c);
  }
  scene.add(mesh);
  return { body, mesh, p };
});
// маятник
const H = level.hammer;
const hammerBody = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(H.x, H.y, 0));
world.createCollider(RAPIER.ColliderDesc.ball(0.45).setTranslation(0, -H.len, 0), hammerBody);
const hammer = new THREE.Group();
const rod = box(0.08, H.len, 0.08, '#c9d2e0'); rod.position.y = -H.len / 2;
const head = new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 16), new THREE.MeshStandardMaterial({ color: '#d2574a', metalness: 0.7, roughness: 0.3 }));
head.position.y = -H.len; head.castShadow = true; hammer.add(rod, head); hammer.position.set(H.x, H.y, 0); scene.add(hammer);

// шар: движется только в плоскости XY
const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().enabledTranslations(true, true, false).setCcdEnabled(true).setCanSleep(false));
world.createCollider(RAPIER.ColliderDesc.ball(R).setRestitution(0.15).setFriction(0.8).setDensity(2), ball);
const glass = new THREE.Mesh(new THREE.SphereGeometry(R, 48, 32), new THREE.MeshPhysicalMaterial({
  transmission: 1, thickness: 0.8, ior: 1.5, roughness: 0.02, color: '#e6f6ff', envMapIntensity: 1.4, specularIntensity: 1,
}));
glass.castShadow = true; scene.add(glass);
const crackMat = new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 });
function addCrack(dir: THREE.Vector3) { // ветвящиеся трещины по поверхности от точки удара
  const pts: THREE.Vector3[] = [];
  for (let b = 0; b < 7; b++) {
    let a = dir.clone();
    const t = new THREE.Vector3().randomDirection().cross(dir).normalize();
    for (let i = 0; i < 6; i++) {
      const n = a.clone().addScaledVector(t, 0.14).add(new THREE.Vector3().randomDirection().multiplyScalar(0.09)).normalize();
      pts.push(a.clone().multiplyScalar(R * 1.004), n.clone().multiplyScalar(R * 1.004)); a = n;
    }
  }
  glass.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), crackMat));
}

type Shard = { body: RAPIER.RigidBody; mesh: THREE.Mesh };
let shards: Shard[] = [];
const shardMat = new THREE.MeshPhysicalMaterial({ color: '#cfeeff', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
function shatter() {
  // каждый осколок — пирамида от центра до треугольника икосаэдра
  const ico = new THREE.IcosahedronGeometry(R, 1).toNonIndexed().getAttribute('position');
  const c = ball.translation(), v = ball.linvel();
  for (let i = 0; i < ico.count; i += 3) {
    const p = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(ico, i + k));
    p.push(new THREE.Vector3());
    const mid = p.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(4);
    p.forEach(q => q.sub(mid));
    const geo = new THREE.BufferGeometry().setFromPoints([0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3].map(k => p[k]));
    geo.computeVertexNormals();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x + mid.x, c.y + mid.y, mid.z)
      .setLinvel(v.x * 0.5 + mid.x * 8, Math.abs(v.y) * 0.3 + mid.y * 8, mid.z * 8).setAngvel(new THREE.Vector3().randomDirection().multiplyScalar(8)));
    const hull = RAPIER.ColliderDesc.convexHull(new Float32Array(p.flatMap(q => q.toArray())));
    if (hull) world.createCollider(hull.setRestitution(0.3), body);
    const mesh = new THREE.Mesh(geo, shardMat); mesh.castShadow = true; scene.add(mesh);
    shards.push({ body, mesh });
  }
  ball.setEnabled(false); glass.visible = false;
}

let audio: AudioContext | undefined;
function ding(freq: number, dur: number) {
  if (!audio) return;
  const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
  o.frequency.value = freq; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur);
}

const controls = new Controls(canvas);
let hp = 100, running = false, over = false, angle = 0, time = 0, cooldown = 0, settled = 0;
function setHp(v: number) { hp = Math.max(0, v); ($('hp').firstElementChild as HTMLElement).style.width = hp + '%'; }
function reset() {
  for (const s of shards) { world.removeRigidBody(s.body); scene.remove(s.mesh); s.mesh.geometry.dispose(); }
  shards = [];
  glass.children.forEach(c => (c as THREE.LineSegments).geometry.dispose()); glass.clear(); glass.visible = true;
  ball.setEnabled(true);
  ball.setTranslation({ ...level.start, z: 0 }, true); ball.setLinvel({ x: 0, y: 0, z: 0 }, true); ball.setAngvel({ x: 0, y: 0, z: 0 }, true);
  setHp(100); over = false; angle = 0; time = 0; settled = 0; cooldown = 0; controls.jump = false;
}
function end(text: string) {
  over = true;
  setTimeout(() => { running = false; msg.textContent = text; play.textContent = 'Заново'; panel.hidden = false; }, 1400);
}

function step() {
  time += STEP; cooldown -= STEP;
  angle += (-controls.tilt * 0.33 - angle) * 0.15;
  const q = { x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) };
  platforms.forEach((p, i) => p.body.setNextKinematicRotation(i === level.finish ? { x: 0, y: 0, z: 0, w: 1 } : q));
  const s = Math.sin(time * 1.7) * 0.8;
  hammerBody.setNextKinematicRotation({ x: 0, y: 0, z: Math.sin(s / 2), w: Math.cos(s / 2) });
  if (controls.jump && !over) {
    const c = ball.translation();
    const hit = world.castRay(new RAPIER.Ray(c, { x: 0, y: -1, z: 0 }), R + 0.2, true, undefined, undefined, undefined, ball);
    if (hit) ball.setLinvel({ x: ball.linvel().x, y: 3, z: 0 }, true);
  }
  controls.jump = false;
  const a = { ...ball.linvel() };
  world.step();
  if (over) return;
  const b = ball.linvel(), c = ball.translation();
  const impact = Math.hypot(b.x - a.x, b.y - a.y + 9.81 * STEP);
  if (impact > SAFE && cooldown <= 0) {
    cooldown = 0.15; setHp(hp - (impact - SAFE) * 17);
    addCrack(new THREE.Vector3(a.x - b.x, a.y - b.y, 0.6).normalize().applyQuaternion(glass.quaternion.clone().invert()));
    ding(1800 + Math.random() * 600, 0.15); navigator.vibrate?.(30);
  }
  if (hp <= 0 || c.y < level.killY) { setHp(0); shatter(); ding(3200, 0.6); end('Шар разбился. Спускайтесь плавнее и переждите маятник.'); return; }
  const f = level.platforms[level.finish];
  const there = Math.abs(c.x - f.x) < f.w / 2 && c.y > f.y && c.y < f.y + 1.2;
  settled = there && Math.abs(b.x) < 0.8 ? settled + STEP : 0;
  // на финише мягкое торможение
  if (there) ball.setLinvel({ x: b.x * 0.96, y: b.y, z: 0 }, true);
  if (settled > 0.7) { ding(880, 0.8); end(`Уровень пройден за ${time.toFixed(1)} с. Целостность ${Math.round(hp)}%.`); }
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
let last = performance.now(), acc = 0, camX = level.start.x, camY = 0;
renderer.setAnimationLoop(now => {
  acc += Math.min((now - last) / 1000, 0.1); last = now;
  while (acc >= STEP) { if (running) step(); acc -= STEP; }
  for (const p of [...platforms, ...shards]) { p.mesh.position.copy(p.body.translation()); p.mesh.quaternion.copy(p.body.rotation()); }
  hammer.quaternion.copy(hammerBody.rotation());
  glass.position.copy(ball.translation()); glass.quaternion.copy(ball.rotation());
  camX += (ball.translation().x + 1.5 - camX) * 0.06;
  camY += (Math.max(ball.translation().y, -3) - camY) * 0.06;
  const dist = Math.max(13, 14 / camera.aspect);
  camera.position.set(camX, camY + 2, dist); camera.lookAt(camX, camY, 0);
  sun.position.set(camX - 4, 10, 8); sun.target.position.set(camX, 0, 0);
  renderer.render(scene, camera);
});

const gyro = $<HTMLInputElement>('gyro');
gyro.onchange = async () => {
  if (gyro.checked && !(await controls.enableGyro())) { gyro.checked = false; msg.textContent = 'Нет доступа к датчику. Играйте свайпами.'; }
  controls.useGyro = gyro.checked;
  setTimeout(() => controls.calibrate(), 400);
};
$<HTMLInputElement>('sens').oninput = e => (controls.sens = +(e.target as HTMLInputElement).value);
$('calib').onclick = () => controls.calibrate();
$('gear').onclick = () => { running = false; play.textContent = over ? 'Заново' : 'Продолжить'; panel.hidden = false; };
play.onclick = () => {
  audio ??= new AudioContext(); audio.resume();
  if (over || play.textContent === 'Играть') reset();
  panel.hidden = true; running = true;
};
reset();
if ('serviceWorker' in navigator && import.meta.env.PROD && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
