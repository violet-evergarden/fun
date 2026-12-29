import * as THREE from 'three';
import { TAU } from '../core/MathUtils';
import { finalizePart, mergeParts } from '../world/FloraGeometry';
import type { EnemyKind } from './EnemyConfig';

export interface EnemyGeometrySet {
  /** Robe, mantle, hood and tatters merged into one vertex-coloured mesh. */
  body: THREE.BufferGeometry;
  /** One clawed arm, pivot at the shoulder, hanging down -Y. */
  arm: THREE.BufferGeometry;
  /** Emissive eyes + core (rendered with MeshBasicMaterial). */
  ember: THREE.BufferGeometry;
}

const NO_SWAY = { base: 0, tip: 0, ref: 1 };

function colored(geometry: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  return finalizePart(geometry, color, NO_SWAY);
}

/** Shared body layout constants (in model-local metres, before stats.scale). */
export const ENEMY_MODEL = {
  shoulderX: 0.36,
  shoulderY: 1.62,
} as const;

function buildWraithArm(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const upper = new THREE.BoxGeometry(0.11, 0.42, 0.12);
  upper.translate(0, -0.21, 0);
  parts.push(colored(upper, 0x4e6478));
  const fore = new THREE.BoxGeometry(0.09, 0.36, 0.1);
  fore.translate(0, -0.58, 0);
  parts.push(colored(fore, 0x74838f));
  for (const [ox, oz, rz] of [
    [-0.04, 0.02, 0.25],
    [0.04, 0.02, -0.25],
    [0, 0.06, 0],
  ] as const) {
    const claw = new THREE.ConeGeometry(0.035, 0.24, 4);
    claw.rotateX(Math.PI);
    claw.rotateZ(rz);
    claw.translate(ox, -0.86, oz);
    parts.push(colored(claw, 0x9facb8));
  }
  return mergeParts(parts);
}

/** Gaunt ash wraith: tattered robe, hood, ember eyes and a burning chest core. */
export function buildWraithGeometries(): EnemyGeometrySet {
  const body: THREE.BufferGeometry[] = [];

  const robe = new THREE.CylinderGeometry(0.24, 0.6, 1.35, 8, 2);
  robe.translate(0, 0.78, 0);
  body.push(colored(robe, 0x46596a));

  for (let i = 0; i < 5; i += 1) {
    const angle = (i / 5) * TAU + 0.3;
    const tatter = new THREE.ConeGeometry(0.15, 0.55, 5);
    tatter.rotateX(Math.PI);
    tatter.rotateZ((i % 2 === 0 ? 1 : -1) * 0.15);
    tatter.translate(Math.cos(angle) * 0.43, 0.28, Math.sin(angle) * 0.43);
    body.push(colored(tatter, 0x344450));
  }

  const torso = new THREE.CylinderGeometry(0.3, 0.45, 0.62, 8, 1);
  torso.translate(0, 1.55, 0);
  body.push(colored(torso, 0x4e6478));

  for (const side of [-1, 1]) {
    const spike = new THREE.ConeGeometry(0.1, 0.4, 5);
    spike.rotateZ(side * 1.05);
    spike.translate(side * 0.42, 1.87, -0.02);
    body.push(colored(spike, 0x7f909f));
  }

  const hood = new THREE.SphereGeometry(0.27, 8, 6);
  hood.scale(1, 1.12, 1.05);
  hood.translate(0, 1.95, 0.02);
  body.push(colored(hood, 0x3b4d5e));

  const peak = new THREE.ConeGeometry(0.2, 0.45, 6);
  peak.rotateX(-0.35);
  peak.translate(0, 2.18, -0.1);
  body.push(colored(peak, 0x3b4d5e));

  for (const x of [-0.18, 0, 0.18]) {
    const strip = new THREE.BoxGeometry(0.14, 0.75, 0.03);
    strip.rotateX(0.18);
    strip.translate(x, 1.05, -0.4);
    body.push(colored(strip, 0x2c3a46));
  }

  const ember: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.BoxGeometry(0.06, 0.032, 0.03);
    eye.translate(side * 0.088, 1.95, 0.245);
    ember.push(colored(eye, 0xffffff));
  }
  const core = new THREE.OctahedronGeometry(0.075, 0);
  core.scale(1, 1.35, 0.6);
  core.translate(0, 1.5, 0.33);
  ember.push(colored(core, 0xffffff));

  return { body: mergeParts(body), arm: buildWraithArm(), ember: mergeParts(ember) };
}

function buildBruteArm(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shoulder = new THREE.SphereGeometry(0.16, 7, 5);
  shoulder.scale(1.1, 0.85, 1);
  parts.push(colored(shoulder, 0x3c4a2e));
  const upper = new THREE.BoxGeometry(0.17, 0.5, 0.18);
  upper.translate(0, -0.25, 0);
  parts.push(colored(upper, 0x52462f));
  const fore = new THREE.BoxGeometry(0.15, 0.44, 0.16);
  fore.translate(0, -0.71, 0);
  parts.push(colored(fore, 0x5f5138));
  for (const [ox, oz, rz] of [
    [-0.06, 0.03, 0.28],
    [0.06, 0.03, -0.28],
    [0, 0.08, 0],
  ] as const) {
    const claw = new THREE.ConeGeometry(0.055, 0.3, 4);
    claw.rotateX(Math.PI);
    claw.rotateZ(rz);
    claw.translate(ox, -1.02, oz);
    parts.push(colored(claw, 0x8a7c66));
  }
  return mergeParts(parts);
}

/** Hulking moss-grown brute with horns and molten cracks (scaled up by stats.scale). */
export function buildBruteGeometries(): EnemyGeometrySet {
  const body: THREE.BufferGeometry[] = [];

  const robe = new THREE.CylinderGeometry(0.36, 0.74, 1.4, 8, 2);
  robe.translate(0, 0.8, 0);
  body.push(colored(robe, 0x463b2b));

  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * TAU + 0.2;
    const tatter = new THREE.ConeGeometry(0.18, 0.62, 5);
    tatter.rotateX(Math.PI);
    tatter.translate(Math.cos(angle) * 0.54, 0.3, Math.sin(angle) * 0.54);
    body.push(colored(tatter, 0x322a20));
  }

  const torso = new THREE.CylinderGeometry(0.42, 0.58, 0.72, 8, 1);
  torso.translate(0, 1.72, 0);
  body.push(colored(torso, 0x52462f));

  for (const side of [-1, 1]) {
    const moss = new THREE.SphereGeometry(0.25, 7, 5);
    moss.scale(1.1, 0.8, 1);
    moss.translate(side * 0.5, 2.04, 0);
    body.push(colored(moss, 0x3d4c2f));

    const spike = new THREE.ConeGeometry(0.11, 0.46, 5);
    spike.rotateZ(side * 1.0);
    spike.translate(side * 0.66, 2.22, 0);
    body.push(colored(spike, 0x6f5d44));

    const horn = new THREE.ConeGeometry(0.085, 0.5, 5);
    horn.rotateZ(side * -0.55);
    horn.translate(side * 0.24, 2.56, 0);
    body.push(colored(horn, 0x8a7c66));
  }

  const head = new THREE.SphereGeometry(0.29, 8, 6);
  head.scale(1, 0.95, 1.05);
  head.translate(0, 2.27, 0.04);
  body.push(colored(head, 0x3a3226));

  for (const [by, bz, bs] of [
    [1.75, -0.46, 0.13],
    [2.05, -0.42, 0.11],
    [1.45, -0.48, 0.1],
  ] as const) {
    const backSpike = new THREE.ConeGeometry(bs, 0.42, 5);
    backSpike.rotateX(-0.9);
    backSpike.translate(0.05, by, bz);
    body.push(colored(backSpike, 0x4a4030));
  }

  const ember: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.BoxGeometry(0.075, 0.04, 0.03);
    eye.translate(side * 0.1, 2.29, 0.3);
    ember.push(colored(eye, 0xffffff));

    const crack = new THREE.BoxGeometry(0.03, 0.32, 0.03);
    crack.rotateZ(side * 0.35);
    crack.translate(side * 0.12, 1.68, 0.43);
    ember.push(colored(crack, 0xffffff));
  }
  const core = new THREE.OctahedronGeometry(0.11, 0);
  core.scale(1, 1.4, 0.6);
  core.translate(0, 1.8, 0.41);
  ember.push(colored(core, 0xffffff));

  return { body: mergeParts(body), arm: buildBruteArm(), ember: mergeParts(ember) };
}

function buildAcolyteArm(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const upper = new THREE.BoxGeometry(0.09, 0.38, 0.1);
  upper.translate(0, -0.19, 0);
  parts.push(colored(upper, 0x5a3a46));
  const fore = new THREE.BoxGeometry(0.08, 0.32, 0.09);
  fore.translate(0, -0.54, 0);
  parts.push(colored(fore, 0x6a4a56));
  const hand = new THREE.SphereGeometry(0.055, 6, 5);
  hand.translate(0, -0.74, 0);
  parts.push(colored(hand, 0xb99a8c));
  return mergeParts(parts);
}

/** Ember acolyte: slim maroon-robed caster with a staff orb and floating crystal. */
export function buildAcolyteGeometries(): EnemyGeometrySet {
  const body: THREE.BufferGeometry[] = [];

  const robe = new THREE.CylinderGeometry(0.2, 0.5, 1.32, 8, 2);
  robe.translate(0, 0.76, 0);
  body.push(colored(robe, 0x4a2f3a));

  for (let i = 0; i < 5; i += 1) {
    const angle = (i / 5) * TAU + 0.5;
    const tatter = new THREE.ConeGeometry(0.13, 0.5, 5);
    tatter.rotateX(Math.PI);
    tatter.translate(Math.cos(angle) * 0.36, 0.26, Math.sin(angle) * 0.36);
    body.push(colored(tatter, 0x32212a));
  }

  const torso = new THREE.CylinderGeometry(0.26, 0.4, 0.6, 8, 1);
  torso.translate(0, 1.5, 0);
  body.push(colored(torso, 0x5a3a46));

  const mantle = new THREE.ConeGeometry(0.4, 0.36, 8);
  mantle.translate(0, 1.86, 0);
  body.push(colored(mantle, 0x3a2530));

  const hood = new THREE.SphereGeometry(0.24, 8, 6);
  hood.scale(1, 1.15, 1.05);
  hood.translate(0, 1.96, 0.02);
  body.push(colored(hood, 0x3f2833));

  const peak = new THREE.ConeGeometry(0.17, 0.5, 6);
  peak.rotateX(-0.25);
  peak.translate(0, 2.22, -0.06);
  body.push(colored(peak, 0x3f2833));

  for (const side of [-1, 1]) {
    const collarSpike = new THREE.ConeGeometry(0.085, 0.42, 5);
    collarSpike.rotateZ(side * -0.35);
    collarSpike.translate(side * 0.27, 2.12, -0.08);
    body.push(colored(collarSpike, 0x7a5a3c));
  }

  // Staff held on the right side (-X); the orb itself is emissive geometry.
  const staff = new THREE.CylinderGeometry(0.032, 0.045, 1.95, 5, 1);
  staff.rotateZ(0.07);
  staff.translate(-0.44, 1.0, 0.14);
  body.push(colored(staff, 0x4a382a));
  const staffCrown = new THREE.ConeGeometry(0.09, 0.22, 5);
  staffCrown.translate(-0.5, 1.94, 0.14);
  body.push(colored(staffCrown, 0x7a5a3c));

  const ember: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.BoxGeometry(0.055, 0.03, 0.03);
    eye.translate(side * 0.08, 1.95, 0.215);
    ember.push(colored(eye, 0xffffff));
  }
  const core = new THREE.OctahedronGeometry(0.06, 0);
  core.scale(1, 1.35, 0.6);
  core.translate(0, 1.45, 0.28);
  ember.push(colored(core, 0xffffff));

  const orb = new THREE.OctahedronGeometry(0.1, 0);
  orb.translate(-0.5, 2.12, 0.14);
  ember.push(colored(orb, 0xffffff));

  const crystal = new THREE.OctahedronGeometry(0.12, 0);
  crystal.scale(0.8, 1.35, 0.8);
  crystal.translate(0, 2.68, 0.12);
  ember.push(colored(crystal, 0xffffff));

  return { body: mergeParts(body), arm: buildAcolyteArm(), ember: mergeParts(ember) };
}

function buildWardenArm(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const upper = new THREE.BoxGeometry(0.2, 0.42, 0.22);
  upper.translate(0, -0.23, 0);
  parts.push(colored(upper, 0x343a40));
  const elbow = new THREE.SphereGeometry(0.11, 6, 5);
  elbow.translate(0, -0.46, 0);
  parts.push(colored(elbow, 0x2c3136));
  const fore = new THREE.BoxGeometry(0.22, 0.4, 0.24);
  fore.translate(0, -0.68, 0);
  parts.push(colored(fore, 0x3a3f45));
  const cuff = new THREE.BoxGeometry(0.26, 0.12, 0.28);
  cuff.translate(0, -0.86, 0);
  parts.push(colored(cuff, 0x2c3136));
  for (const [ox, oz] of [
    [-0.08, 0.04],
    [0.08, 0.04],
    [0, 0.1],
  ] as const) {
    const knuckle = new THREE.ConeGeometry(0.045, 0.2, 4);
    knuckle.rotateX(Math.PI);
    knuckle.translate(ox, -1.0, oz);
    parts.push(colored(knuckle, 0x8a6b34));
  }
  return mergeParts(parts);
}

// Greatsword anchored at the right fist, resting back over the right shoulder.
const SWORD_GUARD = { x: -0.6, y: 1.0, z: 0.22 } as const;
const SWORD_TILT_BACK = -0.55;
const SWORD_TILT_OUT = 0.18;

function placeSwordPart(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  geometry.rotateX(SWORD_TILT_BACK);
  geometry.rotateZ(SWORD_TILT_OUT);
  geometry.translate(SWORD_GUARD.x, SWORD_GUARD.y, SWORD_GUARD.z);
  return geometry;
}

/**
 * Ember Warden boss: ~2.6 m armoured guardian in dark iron plate with a spiked
 * ember crown, molten chest core and a greatsword resting over the right arm.
 */
export function buildWardenGeometries(): EnemyGeometrySet {
  const body: THREE.BufferGeometry[] = [];

  // Armoured legs and sabatons.
  for (const side of [-1, 1]) {
    const greave = new THREE.BoxGeometry(0.3, 0.42, 0.36);
    greave.translate(side * 0.26, 0.32, 0);
    body.push(colored(greave, 0x3a3f45));
    const sabaton = new THREE.BoxGeometry(0.34, 0.22, 0.52);
    sabaton.translate(side * 0.26, 0.11, 0.06);
    body.push(colored(sabaton, 0x2c3136));
  }

  // Flared plate skirt with hanging tassets.
  const skirt = new THREE.CylinderGeometry(0.48, 0.72, 0.92, 8, 2);
  skirt.translate(0, 0.78, 0);
  body.push(colored(skirt, 0x2c3136));
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * TAU + TAU / 12;
    const tasset = new THREE.ConeGeometry(0.15, 0.52, 5);
    tasset.rotateX(Math.PI);
    tasset.translate(Math.cos(angle) * 0.66, 0.3, Math.sin(angle) * 0.66);
    body.push(colored(tasset, i % 2 === 0 ? 0x343a40 : 0x2c3136));
  }

  const tabard = new THREE.BoxGeometry(0.34, 0.66, 0.07);
  tabard.rotateX(0.16);
  tabard.translate(0, 0.78, 0.57);
  body.push(colored(tabard, 0x343a40));

  const belt = new THREE.CylinderGeometry(0.5, 0.54, 0.12, 8, 1);
  belt.translate(0, 1.25, 0);
  body.push(colored(belt, 0x8a6b34));

  // Heavy cuirass.
  const torso = new THREE.CylinderGeometry(0.62, 0.48, 0.86, 8, 2);
  torso.translate(0, 1.62, 0);
  body.push(colored(torso, 0x3a3f45));

  for (const side of [-1, 1]) {
    const chestPlate = new THREE.BoxGeometry(0.24, 0.34, 0.1);
    chestPlate.rotateY(side * 0.35);
    chestPlate.translate(side * 0.18, 1.82, 0.52);
    body.push(colored(chestPlate, 0x343a40));
  }

  const emblem = new THREE.OctahedronGeometry(0.17, 0);
  emblem.scale(1, 1.25, 0.3);
  emblem.translate(0, 1.72, 0.53);
  body.push(colored(emblem, 0x8a6b34));

  // Back cloak with tattered hem.
  const cloak = new THREE.BoxGeometry(0.7, 1.05, 0.05);
  cloak.rotateX(-0.12);
  cloak.translate(0, 1.42, -0.56);
  body.push(colored(cloak, 0x2a2f34));
  for (const x of [-0.24, 0, 0.24]) {
    const tatter = new THREE.ConeGeometry(0.14, 0.45, 5);
    tatter.rotateX(Math.PI);
    tatter.translate(x, 0.72, -0.62);
    body.push(colored(tatter, 0x2a2f34));
  }

  // Gorget, iron helm and shoulder pauldrons.
  const gorget = new THREE.CylinderGeometry(0.34, 0.46, 0.22, 8, 1);
  gorget.translate(0, 2.08, 0);
  body.push(colored(gorget, 0x2c3136));

  const helm = new THREE.SphereGeometry(0.28, 8, 6);
  helm.scale(1, 1.08, 1.05);
  helm.translate(0, 2.26, 0.03);
  body.push(colored(helm, 0x2c3136));

  const visor = new THREE.BoxGeometry(0.34, 0.12, 0.06);
  visor.translate(0, 2.27, 0.3);
  body.push(colored(visor, 0x1d2125));

  for (const side of [-1, 1]) {
    const pauldron = new THREE.SphereGeometry(0.3, 8, 6);
    pauldron.scale(1.12, 0.85, 1.05);
    pauldron.translate(side * 0.6, 1.95, 0);
    body.push(colored(pauldron, 0x3a3f45));

    const lowerPlate = new THREE.SphereGeometry(0.23, 7, 5);
    lowerPlate.scale(1, 0.75, 1);
    lowerPlate.translate(side * 0.76, 1.78, 0);
    body.push(colored(lowerPlate, 0x2c3136));

    const spike = new THREE.ConeGeometry(0.09, 0.36, 5);
    spike.rotateZ(-side * 0.95);
    spike.translate(side * 0.84, 2.1, 0);
    body.push(colored(spike, 0x9c7a3c));
  }

  // Spiked ember crown around the helm.
  const crownBand = new THREE.CylinderGeometry(0.27, 0.3, 0.12, 8, 1);
  crownBand.translate(0, 2.44, 0);
  body.push(colored(crownBand, 0x9c7a3c));
  const crownTilt = 0.42;
  const crownBase = 2.48;
  const crownRing = 0.25;
  const crownSpikes = [
    [0, 0.5, 0.09, 0xb5482a],
    [0.9, 0.46, 0.075, 0x9c7a3c],
    [-0.9, 0.46, 0.075, 0x9c7a3c],
    [1.8, 0.42, 0.07, 0xb5482a],
    [-1.8, 0.42, 0.07, 0xb5482a],
    [2.7, 0.38, 0.065, 0x9c7a3c],
    [-2.7, 0.38, 0.065, 0x9c7a3c],
  ] as const;
  for (const [angle, height, radius, color] of crownSpikes) {
    const spike = new THREE.ConeGeometry(radius, height, 5);
    spike.rotateX(crownTilt);
    spike.rotateY(angle);
    const half = height / 2;
    const dirX = Math.sin(angle) * Math.sin(crownTilt);
    const dirY = Math.cos(crownTilt);
    const dirZ = Math.cos(angle) * Math.sin(crownTilt);
    spike.translate(
      Math.sin(angle) * crownRing + dirX * half,
      crownBase + dirY * half,
      Math.cos(angle) * crownRing + dirZ * half,
    );
    body.push(colored(spike, color));
  }

  // Greatsword: bright steel blade, dark-gold guard and pommel, leather grip.
  const blade = new THREE.BoxGeometry(0.22, 1.3, 0.055);
  blade.translate(0, 0.7, 0);
  body.push(colored(placeSwordPart(blade), 0xaab6bf));

  const bladeTip = new THREE.ConeGeometry(0.11, 0.3, 4);
  bladeTip.scale(1, 1, 0.25);
  bladeTip.translate(0, 1.5, 0);
  body.push(colored(placeSwordPart(bladeTip), 0xbcc7ce));

  const guard = new THREE.BoxGeometry(0.46, 0.09, 0.13);
  guard.translate(0, -0.02, 0);
  body.push(colored(placeSwordPart(guard), 0x9c7a3c));
  for (const side of [-1, 1]) {
    const guardTip = new THREE.ConeGeometry(0.055, 0.18, 4);
    guardTip.rotateZ(-side * (Math.PI / 2));
    guardTip.translate(side * 0.28, -0.02, 0);
    body.push(colored(placeSwordPart(guardTip), 0x8a6b34));
  }

  const grip = new THREE.CylinderGeometry(0.045, 0.05, 0.42, 6, 1);
  grip.translate(0, -0.27, 0);
  body.push(colored(placeSwordPart(grip), 0x3a2e26));

  const pommel = new THREE.OctahedronGeometry(0.075, 0);
  pommel.translate(0, -0.52, 0);
  body.push(colored(placeSwordPart(pommel), 0x9c7a3c));

  // Emissive ember: eyes, chest core and cracks, crown gem, sword runes.
  const ember: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const eye = new THREE.BoxGeometry(0.085, 0.042, 0.04);
    eye.translate(side * 0.105, 2.29, 0.325);
    ember.push(colored(eye, 0xffffff));

    const crack = new THREE.BoxGeometry(0.032, 0.3, 0.035);
    crack.rotateZ(side * 0.4);
    crack.translate(side * 0.12, 1.58, 0.515);
    ember.push(colored(crack, 0xffffff));
  }
  const core = new THREE.OctahedronGeometry(0.115, 0);
  core.scale(1, 1.4, 0.55);
  core.translate(0, 1.72, 0.57);
  ember.push(colored(core, 0xffffff));

  const crownGem = new THREE.OctahedronGeometry(0.075, 0);
  crownGem.scale(1, 1.35, 0.55);
  crownGem.translate(0, 2.46, 0.3);
  ember.push(colored(crownGem, 0xffffff));

  const runeStrip = new THREE.BoxGeometry(0.045, 1.1, 0.075);
  runeStrip.translate(0, 0.72, 0);
  ember.push(colored(placeSwordPart(runeStrip), 0xffffff));
  for (const y of [0.45, 0.95]) {
    const runeBar = new THREE.BoxGeometry(0.13, 0.035, 0.075);
    runeBar.translate(0, y, 0);
    ember.push(colored(placeSwordPart(runeBar), 0xffffff));
  }

  return { body: mergeParts(body), arm: buildWardenArm(), ember: mergeParts(ember) };
}

export function buildEnemyGeometries(kind: EnemyKind): EnemyGeometrySet {
  if (kind === 'brute') return buildBruteGeometries();
  if (kind === 'acolyte') return buildAcolyteGeometries();
  if (kind === 'warden') return buildWardenGeometries();
  return buildWraithGeometries();
}
