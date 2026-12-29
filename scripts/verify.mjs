/**
 * Automated acceptance test for Ashen Wood.
 *
 *   pnpm verify
 *
 * Uses headed Chrome on the real GPU (real input events, real frame timing).
 * Headless SwiftShader rendering is far too slow for the time-based assertions.
 *
 * Starts the Vite dev server, drives the game with real keyboard / mouse input
 * through Playwright, asserts gameplay behaviour, measures frame times and
 * writes screenshots + artifacts/verify-report.json.
 */
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifacts = path.join(root, 'artifacts');
const PORT = Number(process.env.VERIFY_PORT ?? 5199);
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const headless = process.env.HEADLESS === '1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const checks = [];
const report = { startedAt: new Date().toISOString(), headless, checks, measurements: {} };

function check(name, ok, detail = '') {
  checks.push({ name, ok: Boolean(ok), detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function fpsStats(samplesMs) {
  if (!samplesMs.length) return { avg: 0, min: 0, p95Ms: 0, avgMs: 0, maxMs: 0, samples: 0 };
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const sum = (ms) => ms.reduce((a, b) => a + b, 0);
  const avgMs = sum(samplesMs) / samplesMs.length;
  const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const maxMs = sorted[sorted.length - 1];
  return {
    avg: +(1000 / avgMs).toFixed(1),
    min: +(1000 / maxMs).toFixed(1),
    p95Ms: +p95Ms.toFixed(2),
    avgMs: +avgMs.toFixed(2),
    maxMs: +maxMs.toFixed(2),
    samples: samplesMs.length,
  };
}

const viteBin = path.join(root, 'node_modules', '.bin', 'vite');
const server = spawn(viteBin, ['--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d.toString()));
server.stderr.on('data', (d) => (serverLog += d.toString()));

async function waitForServer() {
  for (let i = 0; i < 160; i += 1) {
    try {
      const res = await fetch(BASE_URL);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(250);
  }
  throw new Error(`Vite dev server did not start:\n${serverLog}`);
}

let browser;
let exitCode = 0;

try {
  await waitForServer();
  await mkdir(artifacts, { recursive: true });

  browser = await chromium.launch({
    executablePath: CHROME,
    headless,
    args: [
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      '--window-size=1440,900',
      ...(headless
        ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        : []),
    ],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  // Measure the display/rAF cadence of this environment with a blank page.
  const blankPage = await context.newPage();
  await blankPage.goto('about:blank');
  const blankRaf = await blankPage.evaluate(
    () =>
      new Promise((resolve) => {
        const times = [];
        let last = performance.now();
        const tick = (now) => {
          const delta = now - last;
          last = now;
          if (delta > 0) times.push(delta);
          if (times.length >= 60) {
            times.sort((a, b) => a - b);
            resolve({
              medianMs: +times[30].toFixed(2),
              minMs: +times[0].toFixed(2),
              maxMs: +times[59].toFixed(2),
            });
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
  );
  await blankPage.close();
  report.measurements.displayCadence = blankRaf;
  console.log(`INFO  blank-page rAF cadence: ${JSON.stringify(blankRaf)}`);

  const page = await context.newPage();

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const failedRequests = [];
  page.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error') consoleErrors.push(msg.text());
    else if (type === 'warning') consoleWarnings.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('requestfailed', (req) =>
    failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`),
  );

  const snapshot = () => page.evaluate(() => window.__ASHEN_DEBUG__?.getSnapshot() ?? null);
  const waitFor = async (predicate, timeoutMs, interval = 40) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const value = await snapshot();
      if (value && predicate(value)) return value;
      await sleep(interval);
    }
    return null;
  };
  const shot = async (name) => page.screenshot({ path: path.join(artifacts, name) });

  // ------------------------------------------------------------------ load
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  const ready = await waitFor((s) => s.ready, 60000, 100);
  check('页面启动、场景初始化完成', Boolean(ready), ready ? `assets=${ready.assets}` : 'timeout');
  if (!ready) {
    await shot('error.png');
    throw new Error('Game did not become ready');
  }
  report.measurements.environment = {
    gpu: ready.renderer.gpu,
    webglVersion: ready.renderer.webglVersion,
    pixelRatio: ready.renderer.pixelRatio,
    drawingBuffer: `${ready.renderer.width}x${ready.renderer.height}`,
    stats: ready.stats,
    sceneObjects: ready.objects,
    assets: ready.assets,
  };
  console.log(
    `INFO  GPU: ${ready.renderer.gpu} | ${ready.renderer.webglVersion} | ${ready.renderer.width}x${ready.renderer.height}`,
  );
  console.log(`INFO  world stats: ${JSON.stringify(ready.stats)}`);

  await sleep(1000);
  await shot('01-initial.png');

  // ----------------------------------------------------------- idle FPS
  // Let the adaptive-resolution controller and shader compilation settle.
  await sleep(8000);
  let snap = await snapshot();
  const idleStats = fpsStats(snap.frameSamples.slice(-120));
  report.measurements.idle = {
    fps: idleStats,
    ringFps: fpsStats(snap.frameSamples),
    drawCalls: snap.telemetry.drawCalls,
    triangles: snap.telemetry.triangles,
    renderScale: snap.renderer.renderScale,
    pixelRatio: snap.renderer.pixelRatio,
    camera: snap.camera,
  };
  console.log(
    `INFO  idle: ${JSON.stringify(idleStats)} scale=${snap.renderer.renderScale} drawCalls=${snap.telemetry.drawCalls} tris=${snap.telemetry.triangles}`,
  );
  check('场景持续渲染（帧时间样本 > 60）', idleStats.samples >= 60, `samples=${idleStats.samples}`);
  await shot('01b-settled.png');

  // ----------------------------------------------------------- WASD move
  const startPos = { ...snap.player };
  await page.keyboard.down('KeyW');
  await sleep(600);
  const midRun = await snapshot();
  await sleep(600);
  await shot('02-run.png');
  await page.keyboard.up('KeyW');
  await sleep(350);
  snap = await snapshot();
  const movedW = Math.hypot(snap.player.x - startPos.x, snap.player.z - startPos.z);
  check('WASD 移动生效（按住 W）', movedW > 2.5, `displacement=${movedW.toFixed(2)}m`);
  check('移动时进入 run 状态', midRun.player.state === 'run', `state=${midRun.player.state}`);
  check('停止输入后回到 idle 状态', snap.player.state === 'idle', `state=${snap.player.state}`);

  // ----------------------------------------------------------- right click move
  const beforeClick = snap.player;
  await page.mouse.move(720 + 120, 450 + 70);
  await page.mouse.click(720 + 120, 450 + 70, { button: 'right' });
  const targetSnap = await waitFor((s) => s.pendingMoveTarget !== null, 1500);
  check(
    '右键点击生成地面移动目标',
    Boolean(targetSnap),
    targetSnap ? JSON.stringify(targetSnap.pendingMoveTarget) : 'no target',
  );
  await sleep(1600);
  snap = await snapshot();
  const movedClick = Math.hypot(snap.player.x - beforeClick.x, snap.player.z - beforeClick.z);
  check('右键点地移动生效', movedClick > 1.2, `displacement=${movedClick.toFixed(2)}m`);
  const arrived = await waitFor((s) => s.pendingMoveTarget === null, 4000);
  check('到达目标后移动指令清除', Boolean(arrived), arrived ? 'target cleared' : 'still walking');

  // ----------------------------------------------------------- attack
  // Aim at the upper-left of the player, opposite to the click-to-move
  // direction, so the facing change is unambiguous.
  await page.mouse.move(720 - 300, 450 - 120);
  await sleep(120);
  const beforeAttackYaw = (await snapshot()).telemetry.yaw;
  await page.mouse.down({ button: 'left' });
  const attacking = await waitFor((s) => s.player.state === 'attack', 800, 20);
  check('左键触发 attack 状态', Boolean(attacking), attacking ? 'attack started' : 'no attack');
  await sleep(110);
  await shot('03-attack.png');
  await sleep(80);
  const afterStrike = await snapshot();
  await page.mouse.up({ button: 'left' });
  report.measurements.attack = {
    beforeYaw: beforeAttackYaw,
    afterYaw: afterStrike.telemetry.yaw,
    attackReady: afterStrike.telemetry.attackReady,
  };
  check(
    '攻击朝向随鼠标光标改变',
    Math.abs(afterStrike.telemetry.yaw - beforeAttackYaw) > 0.08,
    `yaw ${beforeAttackYaw.toFixed(2)} → ${afterStrike.telemetry.yaw.toFixed(2)}`,
  );
  await sleep(700);
  snap = await snapshot();
  check('攻击结束并恢复 idle', snap.player.state === 'idle', `state=${snap.player.state}`);

  // ----------------------------------------------------------- dodge
  await page.mouse.move(720, 450);
  await sleep(100);
  const beforeDodge = await snapshot();
  await page.keyboard.press('Space');
  const dodging = await waitFor((s) => s.player.state === 'dodge', 800, 15);
  check('空格触发 dodge 状态', Boolean(dodging), dodging ? 'dodge started' : 'no dodge');
  const dodgeVitals = dodging ? dodging.vitals : null;
  check(
    '闪避消耗耐力',
    dodgeVitals ? dodgeVitals.stamina <= beforeDodge.vitals.stamina - 20 : false,
    dodgeVitals
      ? `stamina ${beforeDodge.vitals.stamina.toFixed(1)} → ${dodgeVitals.stamina.toFixed(1)}`
      : 'n/a',
  );
  check(
    '闪避进入冷却',
    dodgeVitals ? dodgeVitals.dodgeReady < 0.85 : false,
    dodgeVitals ? `dodgeReady=${dodgeVitals.dodgeReady.toFixed(2)}` : 'n/a',
  );
  if (dodging) {
    report.measurements.dodge = {
      staminaBefore: +beforeDodge.vitals.stamina.toFixed(1),
      staminaDuring: dodgeVitals ? +dodgeVitals.stamina.toFixed(1) : null,
      dodgeReadyDuring: dodgeVitals ? +dodgeVitals.dodgeReady.toFixed(2) : null,
    };
    await sleep(60);
    await shot('04-dodge.png');
  }
  await sleep(700);
  snap = await snapshot();
  const dodgeDist = Math.hypot(
    snap.player.x - beforeDodge.player.x,
    snap.player.z - beforeDodge.player.z,
  );
  check('闪避产生位移（约 6.2m）', dodgeDist > 4.2, `distance=${dodgeDist.toFixed(2)}m`);
  check(
    '闪避后耐力开始恢复',
    dodgeVitals ? snap.vitals.stamina > dodgeVitals.stamina + 2 : false,
    dodgeVitals ? `${dodgeVitals.stamina.toFixed(1)} → ${snap.vitals.stamina.toFixed(1)}` : 'n/a',
  );

  // ----------------------------------------------------------- camera zoom & rotation
  const camBefore = (await snapshot()).camera;
  await page.mouse.wheel(0, -700);
  await sleep(800);
  const camZoomed = (await snapshot()).camera;
  check(
    '滚轮缩放改变镜头距离',
    camZoomed.distance < camBefore.distance - 1.5,
    `${camBefore.distance.toFixed(1)}m → ${camZoomed.distance.toFixed(1)}m`,
  );
  await page.mouse.wheel(0, 1000);
  await sleep(700);

  const yawBeforeRot = (await snapshot()).camera.yaw;
  await page.keyboard.down('KeyC');
  await sleep(450);
  await page.keyboard.up('KeyC');
  const yawAfterRot = (await snapshot()).camera.yaw;
  check(
    'Z/C 旋转镜头',
    Math.abs(yawAfterRot - yawBeforeRot) > 0.15,
    `${yawBeforeRot.toFixed(2)} → ${yawAfterRot.toFixed(2)} rad`,
  );
  await page.keyboard.down('KeyC');
  await sleep(1900);
  await page.keyboard.up('KeyC');
  await sleep(300);
  const yawClamped = (await snapshot()).camera.yaw;
  const maxYaw = Math.PI / 4 + (24 * Math.PI) / 180;
  check(
    '镜头旋转角度被限制',
    yawClamped <= maxYaw + 0.02,
    `yaw=${yawClamped.toFixed(3)} ≤ limit ${maxYaw.toFixed(3)}`,
  );

  // ----------------------------------------------------------- moving FPS
  await page.keyboard.down('KeyW');
  await sleep(3600);
  snap = await snapshot();
  await page.keyboard.up('KeyW');
  const moveStats = fpsStats(snap.frameSamples.slice(-120));
  report.measurements.moving = {
    fps: moveStats,
    ringFps: fpsStats(snap.frameSamples),
    drawCalls: snap.telemetry.drawCalls,
    triangles: snap.telemetry.triangles,
    renderScale: snap.renderer.renderScale,
  };
  console.log(
    `INFO  moving: ${JSON.stringify(moveStats)} scale=${snap.renderer.renderScale} drawCalls=${snap.telemetry.drawCalls} tris=${snap.telemetry.triangles}`,
  );
  await sleep(400);
  await shot('05-after-run.png');

  // ----------------------------------------------------------- UI wiring via screenshot text (level: DOM)
  const hudText = await page.locator('.hud').innerText();
  check(
    'HUD 已渲染（生命/技能/小地图）',
    hudText.includes('灰烬之森') && hudText.includes('裂空斩') && hudText.includes('影步'),
    '',
  );
  const perfVisible = await page.locator('.perf').isVisible();
  await page.keyboard.press('F3');
  await sleep(150);
  const perfHidden = !(await page.locator('.perf').count());
  await page.keyboard.press('F3');
  await sleep(150);
  const perfBack = await page.locator('.perf').isVisible();
  check(
    'F3 切换性能面板',
    perfVisible && perfHidden && perfBack,
    `visible=${perfVisible} hidden=${perfHidden} back=${perfBack}`,
  );

  // ----------------------------------------------------------- combat (fresh page)
  await page.close();
  const combatPage = await context.newPage();
  combatPage.on('console', (msg) => {
    const type = msg.type();
    if (type === 'error') consoleErrors.push(`[combat] ${msg.text()}`);
    else if (type === 'warning') consoleWarnings.push(`[combat] ${msg.text()}`);
  });
  combatPage.on('pageerror', (err) => pageErrors.push(`[combat] ${String(err)}`));
  combatPage.on('requestfailed', (req) =>
    failedRequests.push(`[combat] ${req.url()} :: ${req.failure()?.errorText}`),
  );
  const cSnap = () => combatPage.evaluate(() => window.__ASHEN_DEBUG__?.getSnapshot() ?? null);
  const cWaitFor = async (predicate, timeoutMs, interval = 40) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const value = await cSnap();
      if (value && predicate(value)) return value;
      await sleep(interval);
    }
    return null;
  };
  const cToScreen = (x, y, z) =>
    combatPage.evaluate(([a, b, c]) => window.__ASHEN_DEBUG__.worldToScreen(a, b, c), [x, y, z]);
  const cClamp = (pt) => ({
    x: Math.max(30, Math.min(1410, pt.x)),
    y: Math.max(30, Math.min(870, pt.y)),
  });

  await combatPage.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  const cReady = await cWaitFor((s) => s.ready, 60000, 100);
  check('战斗会话启动完成', Boolean(cReady), '');
  await sleep(900);
  let cs = await cSnap();
  const wraithCount = cs.enemies.filter((e) => e.kind === 'wraith').length;
  const bruteCount = cs.enemies.filter((e) => e.kind === 'brute').length;
  const acolyteCount = cs.enemies.filter((e) => e.kind === 'acolyte').length;
  const wardenCount = cs.enemies.filter((e) => e.kind === 'warden').length;
  check(
    '敌人已生成（11 个，含游魂 / 巨怪 / 祭司 / 烬冠守卫）',
    cs.enemies.length === 11 &&
      wraithCount > 0 &&
      bruteCount > 0 &&
      acolyteCount === 2 &&
      wardenCount === 1,
    `wraith=${wraithCount} brute=${bruteCount} acolyte=${acolyteCount} warden=${wardenCount}`,
  );
  await combatPage.screenshot({ path: path.join(artifacts, '07-combat-spawn.png') });
  const audioInitial = cs.audio;
  check(
    '首次交互前音频保持未解锁',
    audioInitial.state === 'none' && audioInitial.muted === false,
    `state=${audioInitial.state}`,
  );

  // --- A* click-to-move path, markers and arrival ---------------------------
  const navStartSnap = await cSnap();
  const navStart = { x: navStartSnap.player.x, z: navStartSnap.player.z };
  await combatPage.mouse.click(720 + 200, 450 - 90, { button: 'right' });
  await sleep(220);
  const navSnap = await cSnap();
  const navTarget = navSnap.telemetry.moveTarget;
  check(
    '右键点击生成 A* 路径（含路径指示器数据）',
    navSnap.path.length >= 1 && navTarget !== null,
    navSnap.path.length ? `waypoints=${navSnap.path.length}` : 'no path',
  );
  await combatPage.screenshot({ path: path.join(artifacts, '07a-path.png') });
  const navArrivedSnap = await cWaitFor((s) => s.telemetry.moveTarget === null, 10000, 80);
  const navEnd = await cSnap();
  const navDist = navTarget
    ? Math.hypot(navEnd.player.x - navTarget.x, navEnd.player.z - navTarget.z)
    : Infinity;
  check(
    '沿路径到达点击目标',
    Boolean(navArrivedSnap) && navDist < 1.2,
    `dist=${navDist.toFixed(2)}m moved=${Math.hypot(navEnd.player.x - navStart.x, navEnd.player.z - navStart.z).toFixed(2)}m`,
  );
  const audioAfterClick = navSnap.audio;
  check(
    '首次交互后音频上下文解锁',
    audioAfterClick.state !== 'none',
    `state=${audioAfterClick.state}`,
  );

  const nearestTarget = (snap, preferBrute = false) => {
    const alive = snap.enemies.filter((e) => e.alive);
    if (!alive.length) return null;
    alive.sort(
      (a, b) =>
        Math.hypot(a.x - snap.player.x, a.z - snap.player.z) -
        Math.hypot(b.x - snap.player.x, b.z - snap.player.z),
    );
    if (preferBrute) {
      const brute = alive.find((e) => e.kind === 'brute');
      if (brute) return brute;
    }
    return alive[0];
  };
  const approach = async (preferBrute, maxMs) => {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      cs = await cSnap();
      if (cs.player.state === 'dead') return;
      const target = nearestTarget(cs, preferBrute && !cs.enemies.some((e) => e.aggro));
      if (!target) return;
      const dist = Math.hypot(target.x - cs.player.x, target.z - cs.player.z);
      if (dist < 2.6) return;
      const pt = await cToScreen(target.x, target.y + 1.0, target.z);
      if (pt) {
        const p = cClamp(pt);
        await combatPage.mouse.click(p.x, p.y, { button: 'right' });
      }
      await sleep(360);
    }
  };

  // --- Approach the nearest wraith and fight until a kill -------------------
  await approach(false, 14000);
  const killsBefore = (await cSnap()).kills;
  await combatPage.mouse.down({ button: 'left' });
  let fightShot = false;
  const fightStart = Date.now();
  while (Date.now() - fightStart < 16000) {
    cs = await cSnap();
    if (cs.kills > killsBefore || cs.player.state === 'dead') break;
    const target = nearestTarget(cs);
    if (!target) break;
    const pt = await cToScreen(target.x, target.y + 1.0, target.z);
    if (pt) {
      const p = cClamp(pt);
      await combatPage.mouse.move(p.x, p.y);
    }
    if (!fightShot && cs.combat.hitsDealt > 0) {
      await sleep(50);
      await combatPage.screenshot({ path: path.join(artifacts, '08-combat-fight.png') });
      fightShot = true;
    }
    await sleep(70);
  }
  await combatPage.mouse.up({ button: 'left' });
  cs = await cSnap();
  check('左键挥砍命中敌人并造成伤害', cs.combat.hitsDealt > 0, `hitsDealt=${cs.combat.hitsDealt}`);
  check('击杀敌人（击杀计数增加）', cs.kills > killsBefore, `kills ${killsBefore} → ${cs.kills}`);
  const lootAtKill = cs.loot.length;
  const itemDropsAtKill = cs.loot.filter((l) => l.kind === 'item').length;
  check(
    '击杀敌人掉落战利品（余烬 / 药剂 / 装备）',
    lootAtKill > 0 && itemDropsAtKill >= 1,
    `drops=${lootAtKill} (${cs.loot.map((l) => l.kind).join(',')})`,
  );
  await sleep(140);
  await combatPage.screenshot({ path: path.join(artifacts, '08a-loot.png') });
  const emberCollected = await cWaitFor((s) => s.vitals.embers > 0, 5000, 60);
  // Walk over any remaining shards so we hold enough embers for the shrine.
  const lootWalkStart = Date.now();
  while (Date.now() - lootWalkStart < 6500) {
    const lootSnap = await cSnap();
    if (lootSnap.player.state === 'dead') break;
    const itemLoot = lootSnap.loot.filter((l) => l.kind === 'item');
    if (itemLoot.length === 0 && (lootSnap.loot.length === 0 || lootSnap.vitals.embers >= 4)) break;
    const drop = itemLoot[0] ?? lootSnap.loot[0];
    const pt = await cToScreen(drop.x, lootSnap.player.y + 0.5, drop.z);
    if (pt) {
      const p = cClamp(pt);
      await combatPage.mouse.click(p.x, p.y, { button: 'right' });
    }
    await sleep(280);
  }
  cs = await cSnap();
  const embersAfterLoot = cs.vitals.embers;
  check(
    '掉落被磁吸收集（余烬计数增加）',
    Boolean(emberCollected) && embersAfterLoot > 0,
    `embers=${embersAfterLoot}`,
  );
  check(
    '收集余烬 ≥ 2（可用于祭坛献祭）',
    embersAfterLoot >= 2,
    `embers=${embersAfterLoot}, remaining loot=${cs.loot.length}`,
  );

  // --- Equipment drop → inventory panel → equip / unequip ------------------
  cs = await cSnap();
  const pickedItem = cs.inventory[0] ?? null;
  check(
    '装备掉落拾取进入背包',
    cs.inventory.length >= 1 && pickedItem !== null && typeof pickedItem.name === 'string',
    pickedItem ? `${pickedItem.name} (${pickedItem.slot}/${pickedItem.rarity})` : 'inventory empty',
  );
  if (pickedItem) {
    await combatPage.keyboard.press('KeyI');
    const invOpen = await cWaitFor((s) => s.inventoryOpen === true, 1500, 30);
    await sleep(180);
    const invVisible = await combatPage
      .locator('.inventory-modal')
      .isVisible()
      .catch(() => false);
    check('按 I 打开背包与装备栏', Boolean(invOpen) && invVisible, '');
    await combatPage.screenshot({ path: path.join(artifacts, '09a-inventory.png') });
    const invPauseB = (await cSnap()).player;
    await combatPage.keyboard.down('KeyW');
    await sleep(360);
    await combatPage.keyboard.up('KeyW');
    const invPauseA = (await cSnap()).player;
    const invMoved = Math.hypot(invPauseA.x - invPauseB.x, invPauseA.z - invPauseB.z);
    check('背包面板打开时世界暂停（移动无效）', invMoved < 0.05, `moved=${invMoved.toFixed(3)}m`);
    const modsBefore = (await cSnap()).modifiers;
    await combatPage.locator('.pack__btn--equip').first().click();
    const equipped = await cWaitFor(
      (s) =>
        s.equipment[pickedItem.slot] !== null && s.inventory.length === cs.inventory.length - 1,
      2000,
      30,
    );
    check(
      '在背包中点击装备到对应槽位',
      Boolean(equipped) && equipped.equipment[pickedItem.slot]?.id === pickedItem.id,
      equipped
        ? `slot=${pickedItem.slot} item=${equipped.equipment[pickedItem.slot]?.name}`
        : 'equip failed',
    );
    const modsAfter = (await cSnap()).modifiers;
    const modChanged = Object.keys(modsBefore).some(
      (key) => Math.abs((modsAfter[key] ?? 0) - (modsBefore[key] ?? 0)) > 1e-6,
    );
    check(
      '装备后战斗属性即时生效',
      Boolean(equipped) && modChanged,
      `damage=${modsBefore.damageMultiplier.toFixed(2)}→${modsAfter.damageMultiplier.toFixed(2)} maxHp=${modsBefore.maxHealth}→${modsAfter.maxHealth} crit=${modsBefore.critChance.toFixed(2)}→${modsAfter.critChance.toFixed(2)} reduction=${modsBefore.damageReduction.toFixed(2)}→${modsAfter.damageReduction.toFixed(2)}`,
    );
    await combatPage.locator('.slot__unequip').first().click();
    const unequipped = await cWaitFor(
      (s) => s.equipment[pickedItem.slot] === null && s.inventory.length === cs.inventory.length,
      2000,
      30,
    );
    check('卸下装备回到背包', Boolean(unequipped), '');
    await combatPage.locator('.pack__btn--equip').first().click();
    const reEquipped = await cWaitFor(
      (s) => s.equipment[pickedItem.slot]?.id === pickedItem.id,
      2000,
      30,
    );
    check('重新装备物品', Boolean(reEquipped), '');
    await combatPage.locator('.inventory-modal__close').click();
    const invClosed = await cWaitFor((s) => s.inventoryOpen === false, 2000, 30);
    await sleep(220);
    const invGone = !(await combatPage.locator('.inventory-modal').count());
    check('关闭背包面板恢复探索', Boolean(invClosed) && invGone, '');
  }

  // --- Stand next to an enemy, take damage, drink a potion, then die --------
  let tookDamage = cs.combat.hitsTaken > 0;
  let potionOk = false;
  let diedOk = false;
  let respawnOk = false;
  if (cs.player.state !== 'dead') {
    await approach(false, 9000);
    let hitSnap = null;
    let telegraphSeen = false;
    const hitWaitStart = Date.now();
    while (Date.now() - hitWaitStart < 14000) {
      const probe = await cSnap();
      if (
        !telegraphSeen &&
        probe.telegraphs > 0 &&
        probe.enemies.some((e) => e.state === 'windup')
      ) {
        telegraphSeen = true;
        await combatPage.screenshot({ path: path.join(artifacts, '08b-telegraph.png') });
      }
      if (probe.vitals.health < probe.telemetry.maxHealth || probe.player.state === 'dead') {
        hitSnap = probe;
        break;
      }
      await sleep(35);
    }
    check('敌人前摇显示地面攻击预警圈', telegraphSeen, '');
    tookDamage = Boolean(hitSnap) || tookDamage;
    let hitsTakenSeen = hitSnap ? hitSnap.combat.hitsTaken : cs.combat.hitsTaken;
    if (hitSnap && hitSnap.player.state !== 'dead') {
      const hpBefore = hitSnap.vitals.health;
      const potionsBefore = hitSnap.vitals.potions;
      await combatPage.keyboard.press('KeyQ');
      const healed = await cWaitFor(
        (s) => s.vitals.potions === potionsBefore - 1 && s.vitals.health > hpBefore,
        1500,
        25,
      );
      potionOk = Boolean(healed);
      check(
        'Q 余烬药剂回复生命并扣减次数',
        potionOk,
        healed
          ? `hp ${hpBefore.toFixed(1)} → ${healed.vitals.health.toFixed(1)}, potions ${potionsBefore} → ${healed.vitals.potions}`
          : 'potion not applied',
      );
    }
    const deadSnap = await cWaitFor((s) => s.player.state === 'dead', 45000, 60);
    diedOk = Boolean(deadSnap);
    if (deadSnap) hitsTakenSeen = deadSnap.combat.hitsTaken;
    check('敌人攻击对玩家造成伤害', tookDamage, `hitsTaken=${hitsTakenSeen}`);
  } else {
    diedOk = true;
    check('敌人攻击对玩家造成伤害', tookDamage, `hitsTaken=${cs.combat.hitsTaken}`);
  }
  check('生命归零后进入死亡状态', diedOk, '');
  if (diedOk) {
    await sleep(700);
    const deathOverlay = await combatPage
      .locator('.death')
      .isVisible()
      .catch(() => false);
    check('死亡界面显示（含重生按钮）', deathOverlay, '');
    await combatPage.screenshot({ path: path.join(artifacts, '09-death.png') });
    const beforeRespawn = await cSnap();
    await combatPage.keyboard.down('KeyR');
    await sleep(180);
    await combatPage.keyboard.up('KeyR');
    const revived = await cWaitFor(
      (s) => s.player.state !== 'dead' && s.vitals.health >= 99,
      4000,
      40,
    );
    respawnOk = Boolean(revived);
    check(
      '按 R 在营地重生（满血满药剂）',
      respawnOk,
      revived
        ? `hp=${revived.vitals.health.toFixed(0)} potions=${revived.vitals.potions} pos=(${revived.player.x.toFixed(1)}, ${revived.player.z.toFixed(1)})`
        : 'respawn failed',
    );
    if (revived) {
      const distSpawn = Math.hypot(revived.player.x + 14, revived.player.z - 8);
      check('重生位置回到营地出生点', distSpawn < 3, `distance=${distSpawn.toFixed(2)}m`);
      check(
        '重生恢复全部药剂',
        revived.vitals.potions === revived.telemetry.maxPotions,
        `${revived.vitals.potions}/${revived.telemetry.maxPotions}`,
      );
      await sleep(350);
      const overlayGone = !(await combatPage.locator('.death').count());
      check('重生后死亡界面关闭', overlayGone, '');
      await combatPage.screenshot({ path: path.join(artifacts, '10-respawn.png') });
    }
    report.measurements.combat = {
      kills: beforeRespawn.kills,
      hitsDealt: beforeRespawn.combat.hitsDealt,
      hitsTaken: beforeRespawn.combat.hitsTaken,
      dodges: beforeRespawn.combat.dodges,
      died: diedOk,
      revived: respawnOk,
      potionUsed: potionOk,
    };
  }
  const muteBefore = (await cSnap()).audio.muted;
  await combatPage.keyboard.press('KeyM');
  await sleep(220);
  const mutedState = (await cSnap()).audio;
  await combatPage.keyboard.press('KeyM');
  await sleep(220);
  const unmutedState = (await cSnap()).audio;
  check(
    'M 切换音效静音并恢复',
    muteBefore === false && mutedState.muted === true && unmutedState.muted === false,
    `muted ${muteBefore} → ${mutedState.muted} → ${unmutedState.muted}`,
  );
  // --- Ember shrine: approach, open panel (world paused), buy an upgrade ----
  cs = await cSnap();
  const shrinePos = cs.shrine;
  let reachedShrine = cs.shrine.near;
  const shrineWalkStart = Date.now();
  while (!reachedShrine && Date.now() - shrineWalkStart < 7000) {
    const shSnap = await cSnap();
    if (shSnap.player.state === 'dead') break;
    const shPt = await cToScreen(shrinePos.x, 3.5, shrinePos.z);
    if (shPt) {
      const p = cClamp(shPt);
      await combatPage.mouse.click(p.x, p.y, { button: 'right' });
    }
    await sleep(300);
    reachedShrine = (await cSnap()).shrine.near;
  }
  cs = await cSnap();
  const promptVisible = await combatPage
    .locator('.hud__shrine-prompt')
    .isVisible()
    .catch(() => false);
  check(
    '走近灰烬祭坛出现交互提示',
    reachedShrine && promptVisible,
    `near=${reachedShrine} prompt=${promptVisible}`,
  );
  await combatPage.screenshot({ path: path.join(artifacts, '11-shrine-prompt.png') });
  await combatPage.keyboard.press('KeyE');
  const modalOpen = await cWaitFor((s) => s.shrine.open === true, 1500, 30);
  await sleep(180);
  const modalVisible = await combatPage
    .locator('.shrine-modal')
    .isVisible()
    .catch(() => false);
  check('按 E 打开灰烬祭坛强化面板', Boolean(modalOpen) && modalVisible, '');
  await combatPage.screenshot({ path: path.join(artifacts, '12-shrine-modal.png') });
  // World must be paused while the panel is open: WASD does nothing.
  const pauseBefore = (await cSnap()).player;
  await combatPage.keyboard.down('KeyW');
  await sleep(420);
  await combatPage.keyboard.up('KeyW');
  const pauseAfter = (await cSnap()).player;
  const pausedMove = Math.hypot(pauseAfter.x - pauseBefore.x, pauseAfter.z - pauseBefore.z);
  check('祭坛面板打开时世界暂停（移动无效）', pausedMove < 0.05, `moved=${pausedMove.toFixed(3)}m`);
  // Purchase the first upgrade (edge, cost 2 embers).
  const beforeBuy = await cSnap();
  const embersBefore = beforeBuy.vitals.embers;
  await combatPage.locator('.upgrade__buy').first().click();
  const bought = await cWaitFor(
    (s) => s.upgrades.edge === beforeBuy.upgrades.edge + 1 && s.vitals.embers <= embersBefore - 2,
    2000,
    30,
  );
  check(
    '献祭余烬购买升级（锋刃祝祷 +1）',
    Boolean(bought),
    bought
      ? `embers ${embersBefore} → ${bought.vitals.embers}, edge=${bought.upgrades.edge}`
      : 'purchase failed',
  );
  await combatPage.screenshot({ path: path.join(artifacts, '13-shrine-upgraded.png') });
  await combatPage.locator('.shrine-modal__close').click();
  const closedModal = await cWaitFor((s) => s.shrine.open === false, 2000, 30);
  await sleep(260);
  const modalGone = !(await combatPage.locator('.shrine-modal').count());
  check(
    '离开祭坛并恢复探索',
    Boolean(closedModal) && modalGone,
    `closed=${Boolean(closedModal)} modalGone=${modalGone}`,
  );
  await sleep(350);
  await combatPage.screenshot({ path: path.join(artifacts, '14-shrine-after.png') });
  report.measurements.progression = {
    embersAtShrine: embersBefore,
    edgeLevel: bought ? bought.upgrades.edge : 0,
    embersAfterPurchase: bought ? bought.vitals.embers : embersBefore,
  };

  // --- Local save: wait for autosave flush, reload, verify persistence ------
  const flushed = await cWaitFor((s) => s.saved === true, 2500, 50);
  const beforeReload = await cSnap();
  const savedSlot = pickedItem ? pickedItem.slot : null;
  const savedItemId = savedSlot ? (beforeReload.equipment[savedSlot]?.id ?? null) : null;
  check('进度自动写入本地存档', Boolean(flushed), '');
  await sleep(200);
  await combatPage.reload({ waitUntil: 'domcontentloaded' });
  const reloadedReady = await cWaitFor((s) => s.ready, 60000, 100);
  await sleep(500);
  const afterReload = await cSnap();
  check('刷新页面后世界重新载入', Boolean(reloadedReady), '');
  check(
    '刷新后恢复祭坛升级与余烬',
    afterReload.upgrades.edge === beforeReload.upgrades.edge &&
      afterReload.vitals.embers === beforeReload.vitals.embers,
    `edge=${afterReload.upgrades.edge} embers=${afterReload.vitals.embers} (before: edge=${beforeReload.upgrades.edge}, embers=${beforeReload.vitals.embers})`,
  );
  check(
    '刷新后恢复已装备物品与战斗属性',
    savedSlot !== null &&
      savedItemId !== null &&
      afterReload.equipment[savedSlot]?.id === savedItemId &&
      afterReload.modifiers.maxHealth === beforeReload.modifiers.maxHealth &&
      Math.abs(afterReload.modifiers.damageMultiplier - beforeReload.modifiers.damageMultiplier) <
        1e-6,
    savedSlot
      ? `slot=${savedSlot} item=${afterReload.equipment[savedSlot]?.name} dmg=${afterReload.modifiers.damageMultiplier.toFixed(3)} maxHp=${afterReload.modifiers.maxHealth}`
      : 'no item equipped before reload',
  );
  report.measurements.persistence = {
    saved: Boolean(flushed),
    edgeRestored: afterReload.upgrades.edge === beforeReload.upgrades.edge,
    embersRestored: afterReload.vitals.embers === beforeReload.vitals.embers,
    equipmentRestored: savedItemId !== null && afterReload.equipment[savedSlot]?.id === savedItemId,
  };

  // --- Ranged acolyte: beam telegraph + projectile + damage -----------------
  let projectileSeen = false;
  let rangedHit = false;
  const hasAcolyte = (await cSnap()).enemies.some((e) => e.kind === 'acolyte' && e.alive);
  if (hasAcolyte) {
    const approachAcolyte = async (maxMs, stopDist) => {
      const start = Date.now();
      while (Date.now() - start < maxMs) {
        const s = await cSnap();
        if (s.player.state === 'dead') return s;
        const acolytes = s.enemies.filter((e) => e.kind === 'acolyte' && e.alive);
        if (!acolytes.length) return null;
        acolytes.sort(
          (a, b) =>
            Math.hypot(a.x - s.player.x, a.z - s.player.z) -
            Math.hypot(b.x - s.player.x, b.z - s.player.z),
        );
        const target = acolytes[0];
        const dist = Math.hypot(target.x - s.player.x, target.z - s.player.z);
        if (dist < stopDist) return s;
        const pt = await cToScreen(target.x, target.y + 1.15, target.z);
        if (pt) {
          const p = cClamp(pt);
          await combatPage.mouse.click(p.x, p.y, { button: 'right' });
        }
        await sleep(340);
      }
      return null;
    };
    const nearAcolyte = await approachAcolyte(15000, 10.2);
    if (nearAcolyte) {
      const healthBefore = (await cSnap()).vitals.health;
      const projStart = Date.now();
      while (Date.now() - projStart < 9000) {
        const s = await cSnap();
        if (!projectileSeen && s.projectiles > 0) {
          projectileSeen = true;
          await combatPage.screenshot({ path: path.join(artifacts, '15-acolyte-projectile.png') });
        }
        if (s.player.state === 'dead') break;
        if (s.vitals.health < healthBefore && projectileSeen) {
          rangedHit = true;
          break;
        }
        await sleep(25);
      }
      check('烬火祭司释放远程投射物', projectileSeen, '');
      check(
        '与祭司交战受到伤害',
        rangedHit,
        `health ${healthBefore.toFixed(0)} → ${(await cSnap()).vitals.health.toFixed(0)}`,
      );
    } else {
      check('烬火祭司释放远程投射物', false, 'could not reach an acolyte');
    }
  } else {
    check('烬火祭司释放远程投射物', false, 'no living acolyte');
  }
  report.measurements.ranged = { projectileSeen, rangedHit };
  await sleep(250);

  // --- Boss: Ember Warden at the arena --------------------------------------
  let bossAggro = false;
  let bossBarVisible = false;
  let bossTelegraph = false;
  let bossVolley = false;
  let bossDamaged = false;
  let bossHpBefore = 0;
  let bossReached = false;
  {
    const bossStart = Date.now();
    while (Date.now() - bossStart < 16000) {
      const s = await cSnap();
      if (s.player.state === 'dead') break;
      const warden = s.enemies.find((e) => e.kind === 'warden');
      if (!warden) break;
      const dist = Math.hypot(warden.x - s.player.x, warden.z - s.player.z);
      if (dist < 10.5) {
        bossReached = true;
        break;
      }
      const pt = await cToScreen(warden.x, warden.y + 1.6, warden.z);
      if (pt) {
        const p = cClamp(pt);
        await combatPage.mouse.click(p.x, p.y, { button: 'right' });
      }
      await sleep(340);
    }
    const arrived = await cSnap();
    bossHpBefore = arrived.boss ? arrived.boss.hp : 0;
    const waitStart = Date.now();
    while (Date.now() - waitStart < 14000) {
      const s = await cSnap();
      if (s.player.state === 'dead') break;
      if (s.boss && s.boss.aggro) bossAggro = true;
      if (!bossBarVisible) {
        const barShown = await combatPage
          .locator('.boss-bar')
          .isVisible()
          .catch(() => false);
        if (barShown) {
          bossBarVisible = true;
          await combatPage.screenshot({ path: path.join(artifacts, '16-boss-aggro.png') });
        }
      }
      if (
        !bossTelegraph &&
        s.telegraphs > 0 &&
        s.enemies.some((e) => e.kind === 'warden' && e.state === 'windup')
      ) {
        bossTelegraph = true;
        await combatPage.screenshot({ path: path.join(artifacts, '16a-boss-telegraph.png') });
      }
      if (!bossVolley && s.projectiles >= 2) {
        bossVolley = true;
        await combatPage.screenshot({ path: path.join(artifacts, '16b-boss-volley.png') });
      }
      if (bossAggro && bossBarVisible && bossTelegraph && bossVolley) break;
      await sleep(30);
    }
    check(
      '抵达 Boss 竞技场并触发烬冠守卫仇恨',
      bossReached && bossAggro,
      `reached=${bossReached} aggro=${bossAggro}`,
    );
    check('Boss 血条 UI 显示', bossBarVisible, '');
    check('Boss 前摇显示震地/齐射预警', bossTelegraph, '');
    check('Boss 释放三连齐射投射物', bossVolley, '');
  }
  {
    // Close into melee range and land at least one hit on the boss.
    const closeStart = Date.now();
    while (Date.now() - closeStart < 9000) {
      const s = await cSnap();
      if (s.player.state === 'dead') break;
      const warden = s.enemies.find((e) => e.kind === 'warden' && e.alive);
      if (!warden) break;
      if (Math.hypot(warden.x - s.player.x, warden.z - s.player.z) < 2.9) break;
      const pt = await cToScreen(warden.x, warden.y + 1.6, warden.z);
      if (pt) {
        const p = cClamp(pt);
        await combatPage.mouse.click(p.x, p.y, { button: 'right' });
      }
      await sleep(300);
    }
    await combatPage.mouse.down({ button: 'left' });
    const hitStart = Date.now();
    while (Date.now() - hitStart < 6000) {
      const s = await cSnap();
      if (s.boss && s.boss.hp < bossHpBefore) {
        bossDamaged = true;
        break;
      }
      if (s.player.state === 'dead') break;
      const warden = s.enemies.find((e) => e.kind === 'warden');
      if (warden) {
        const pt = await cToScreen(warden.x, warden.y + 1.6, warden.z);
        if (pt) {
          const p = cClamp(pt);
          await combatPage.mouse.move(p.x, p.y);
        }
      }
      await sleep(70);
    }
    await combatPage.mouse.up({ button: 'left' });
    const afterHit = await cSnap();
    check(
      '对烬冠守卫造成伤害（Boss 血量下降）',
      bossDamaged,
      afterHit.boss
        ? `hp ${afterHit.boss.hp}/${afterHit.boss.maxHp} (before ${bossHpBefore})`
        : 'boss missing',
    );
  }
  report.measurements.boss = {
    reached: bossReached,
    aggro: bossAggro,
    bar: bossBarVisible,
    telegraph: bossTelegraph,
    volley: bossVolley,
    damaged: bossDamaged,
  };
  report.measurements.equipment = pickedItem
    ? { name: pickedItem.name, slot: pickedItem.slot, rarity: pickedItem.rarity }
    : null;

  const hudText2 = await combatPage
    .locator('.hud')
    .innerText()
    .catch(() => '');
  check(
    'HUD 显示余烬药剂、余烬计数、击杀与音效',
    hudText2.includes('余烬药剂') &&
      hudText2.includes('击杀') &&
      hudText2.includes('余烬') &&
      hudText2.includes('音效'),
    '',
  );
  await sleep(300);
  await combatPage.close();

  // ------------------------------------------------- uncapped render throughput
  // Second browser with vsync disabled: measures raw frame cost independent of
  // this machine's rAF cadence (e.g. a 30 Hz-capped test display). The main
  // browser is closed first so two WebGL contexts do not compete for the GPU.
  await browser.close();
  browser = null;
  let perfBrowser = null;
  try {
    perfBrowser = await chromium.launch({
      executablePath: CHROME,
      headless,
      args: [
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-gpu-vsync',
        '--disable-frame-rate-limit',
        '--window-size=1440,900',
        ...(headless
          ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
          : []),
      ],
    });
    const perfContext = await perfBrowser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const perfPage = await perfContext.newPage();
    perfPage.on('pageerror', (err) => pageErrors.push(`[perf] ${String(err)}`));
    const rafStats = (target, frames) =>
      target.evaluate(
        (count) =>
          new Promise((resolve) => {
            const times = [];
            let last = performance.now();
            const tick = (now) => {
              times.push(now - last);
              last = now;
              if (times.length < count) {
                requestAnimationFrame(tick);
              } else {
                const sorted = [...times].sort((a, b) => a - b);
                const sum = times.reduce((a, b) => a + b, 0);
                const avgMs = sum / times.length;
                resolve({
                  fps: +(1000 / avgMs).toFixed(1),
                  avgMs: +avgMs.toFixed(2),
                  medianMs: +sorted[Math.floor(count / 2)].toFixed(2),
                  p95Ms: +sorted[Math.floor(count * 0.95)].toFixed(2),
                  samples: count,
                });
              }
            };
            requestAnimationFrame(tick);
          }),
        frames,
      );
    const uncapped = {};
    for (const scale of ['1', '0.8']) {
      await perfPage.goto(`${BASE_URL}?renderScale=${scale}`, { waitUntil: 'domcontentloaded' });
      const ok = await perfPage.evaluate(async () => {
        const start = Date.now();
        while (Date.now() - start < 60000) {
          const snap = window.__ASHEN_DEBUG__?.getSnapshot();
          if (snap?.ready) return true;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return false;
      });
      if (!ok) {
        uncapped[scale] = { error: 'not ready' };
        continue;
      }
      await sleep(1500);
      const idle = await rafStats(perfPage, 150);
      const snapIdle = await perfPage.evaluate(() => window.__ASHEN_DEBUG__.getSnapshot());
      await perfPage.keyboard.down('KeyW');
      await sleep(500);
      const moving = await rafStats(perfPage, 150);
      await perfPage.keyboard.up('KeyW');
      const snapMove = await perfPage.evaluate(() => window.__ASHEN_DEBUG__.getSnapshot());
      uncapped[scale] = {
        idle,
        moving,
        drawCalls: snapMove.telemetry.drawCalls,
        triangles: snapMove.telemetry.triangles,
        buffer: `${snapIdle.renderer.width}x${snapIdle.renderer.height}`,
        gpu: snapIdle.renderer.gpu,
      };
      console.log(
        `INFO  uncapped scale=${scale}: idle ${idle.fps}fps (${idle.avgMs}ms) · moving ${moving.fps}fps (${moving.avgMs}ms) · dc=${snapMove.telemetry.drawCalls} tris=${snapMove.telemetry.triangles}`,
      );
    }
    report.measurements.uncapped = uncapped;
    check(
      '完成无垂直同步渲染吞吐剖析（原生 + 0.8 缩放）',
      Boolean(uncapped['1']?.idle && uncapped['0.8']?.idle),
      `native idle=${uncapped['1']?.idle?.fps ?? 'n/a'}fps, 0.8 idle=${uncapped['0.8']?.idle?.fps ?? 'n/a'}fps`,
    );
    await perfPage.screenshot({ path: path.join(artifacts, '06-scale-0.8.png') });
  } catch (error) {
    console.log('WARN  uncapped perf probe failed:', String(error));
    report.measurements.uncapped = { error: String(error) };
  } finally {
    try {
      await perfBrowser?.close();
    } catch {
      // ignore
    }
  }

  // ----------------------------------------------------------- console health
  check('浏览器控制台无 error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
  check('页面无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('无失败的网络请求', failedRequests.length === 0, failedRequests.slice(0, 3).join(' | '));

  report.console = { errors: consoleErrors, warnings: consoleWarnings, pageErrors, failedRequests };
  report.finalStats = ready.stats;
  report.finishedAt = new Date().toISOString();
} catch (error) {
  console.error('VERIFY ERROR:', error);
  report.error = String(error?.stack ?? error);
  exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {
    // ignore
  }
  server.kill('SIGTERM');
  const failed = checks.filter((c) => !c.ok);
  if (failed.length > 0) exitCode = 1;
  report.passed = checks.filter((c) => c.ok).length;
  report.failed = failed.length;
  try {
    await mkdir(artifacts, { recursive: true });
    await writeFile(path.join(artifacts, 'verify-report.json'), JSON.stringify(report, null, 2));
    if (report.console && report.console.warnings.length > 0) {
      console.log(`WARN  console warnings: ${report.console.warnings.length}`);
    }
  } catch {
    // ignore
  }
  console.log(`\nRESULT: ${report.passed} passed, ${report.failed} failed`);
  process.exit(exitCode);
}
