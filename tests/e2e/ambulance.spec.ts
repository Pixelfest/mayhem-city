import { expect, test } from '@playwright/test';

for (const detail of ['low', 'high']) {
  test('ambulance collects one injured person and delivers once on ' + detail, async ({ page }) => {
    await page.goto('/?scenario=ambulance-pickup&paused=1&detail=' + detail);
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const result = await page.evaluate((level) => {
      const mc = window.mc!;
      const patient = mc.game.people.byId('patient');
      const read = () => mc.snapshot().ambulance!;
      const start = read();
      const phases = new Set<string>();
      let transported = false;
      if (level === 'high') mc.wait(150);
      for (let i = 0; level === 'low' && i < 600; i++) {
        mc.wait(0.25);
        const state = read();
        phases.add(state.phase);
        if (state.phase === 'aboard') transported = patient.away && !patient.body!.isEnabled();
        if (state.delivered) break;
      }
      mc.wait(2);
      return { start, phases: [...phases], transported, end: read(), active: patient.body!.isEnabled(),
        patient: mc.target('patient'), car: mc.cars().find(c => c.id === start.vehicle) };
    }, detail);
    expect(result.start.calls).toEqual(['patient']);
    expect(result.end.delivered, JSON.stringify(result)).toBe(1);
    if (detail === 'low') {
      expect(result.phases).toEqual(['available', 'reserved', 'approaching', 'stretcher', 'aboard', 'parking', 'handover', 'delivered']);
      expect(result.transported).toBe(true);
    }
    expect(result.active).toBe(false);
    expect(result.end.calls).toEqual([]);
    expect(result.patient).toMatchObject({ indoors: true, torsoHits: 1 });
  });
}

test('a fleeing patient agrees on a pickup spot after 15 seconds, goes there and is collected', async ({ page }) => {
  await page.goto('/?scenario=ambulance-meeting&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const read = () => mc.snapshot().ambulance!;
    mc.wait(14);
    const before = read();
    mc.wait(1.5);
    const agreed = read();
    const spot = agreed.meeting!;
    const away = () => Math.hypot(mc.target('patient').x - spot[0], mc.target('patient').z - spot[1]);
    let closest = away();
    for (let i = 0; i < 600 && !read().delivered; i++) {
      mc.wait(0.25);
      if (!mc.game.people.byId('patient').away) closest = Math.min(closest, away());
    }
    return { before, agreed, closest, end: read() };
  });
  expect(result.before).toMatchObject({ phase: 'available', patientId: null, meeting: null });
  expect(result.agreed).toMatchObject({ phase: 'reserved', patientId: 'patient' });
  expect(result.closest, JSON.stringify(result)).toBeLessThan(1);
  expect(result.end.delivered, JSON.stringify(result.end)).toBe(1);
});

test('two distinct patients have priority over a frightened bystander in traffic', async ({ page }) => {
  await page.goto('/?scenario=ambulance-traffic&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
  expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
  const result = await page.evaluate(() => {
    const mc = window.mc!;
    const start = mc.snapshot().ambulance!;
    // The pickup delay, then the second van waits its turn for the shared apron.
    mc.wait(20);
    const assigned = mc.snapshot().ambulance!;
    mc.wait(12);
    return { start, assigned, cars: mc.cars().length, later: mc.snapshot().ambulance! };
  });
  expect(result.start.calls).toEqual(['crawler', 'walking-patient']);
  expect(result.cars).toBeGreaterThan(4);
  expect(result.assigned.units.map(u => u.patientId).sort(), JSON.stringify(result.assigned))
    .toEqual(['crawler', 'walking-patient']);
  expect(result.later.calls).not.toContain('bystander');
});

for (const [phase, alternate] of [['aboard', false], ['aboard', true], ['parking', true]] as const) {
  test('loss of hospital during ' + phase + (alternate ? ' diverts the patient' : ' keeps the patient aboard'), async ({ page }) => {
    const scenario = alternate ? 'ambulance-diversion' : 'ambulance-pickup';
    await page.goto('/?scenario=' + scenario + '&paused=1&detail=low');
    await page.waitForFunction(() => window.mc?.ready || window.mcFatal);
    expect(await page.evaluate(() => window.mcFatal)).toBeUndefined();
    const result = await page.evaluate(stage => {
      const mc = window.mc!;
      const read = () => mc.snapshot().ambulance!;
      for (let i = 0; i < 120 && read().phase !== stage; i++) mc.wait(1);
      const before = read();
      mc.game.buildings.strip(before.destination);
      mc.wait(150);
      return { before, end: read(), active: mc.game.people.byId('patient').body!.isEnabled() };
    }, phase);
    expect(result.before.phase).toBe(phase);
    expect(result.active).toBe(false);
    expect(result.end.delivered, JSON.stringify(result.end)).toBe(alternate ? 1 : 0);
    if (alternate) expect(result.end.destination).not.toBe(result.before.destination);
    else expect(result.end).toMatchObject({ phase: 'waiting-hospital', patientId: 'patient' });
  });
}

test('a fatal player shot cancels the reservation before pickup', async ({ page }) => {
  await page.goto('/?scenario=ambulance-pickup&paused=1&detail=low');
  await page.waitForFunction(() => window.mc?.ready);
  const state = await page.evaluate(() => {
    const mc = window.mc!;
    mc.step(2);
    const patient = mc.target('patient');
    mc.enterAt(patient.x, patient.z - 3);
    mc.wait(0.5);
    mc.shoot('patient', 'head');
    mc.wait(1);
    return { patient: mc.target('patient'), fleet: mc.snapshot().ambulance! };
  });
  expect(state.patient.condition).toBe('dead');
  expect(state.fleet.calls).toEqual([]);
  expect(state.fleet.units.every(u => !u.patientId)).toBe(true);
});

for (const loss of ['vehicle', 'carrier', 'stretcher']) {
  test('loss of ' + loss + ' releases the original patient and clears the bed', async ({ page }) => {
    await page.goto('/?scenario=ambulance-pickup&paused=1&detail=low');
    await page.waitForFunction(() => window.mc?.ready);
    const result = await page.evaluate(kind => {
      const mc = window.mc!;
      const service = mc.game.world.get<import('../../src/services/ambulance').AmbulanceService>('ambulance');
      const phase = kind === 'vehicle' ? 'aboard' : 'stretcher';
      for (let i = 0; i < 180 && service.snapshot().phase !== phase; i++) mc.wait(0.5);
      const before = service.snapshot();
      const unit = service.units.find(u => u.car.id === before.vehicle)!;
      const bed = unit.bedCollider;
      if (kind === 'vehicle') {
        const cars = mc.game.world.get<import('../../src/cars/carsModule').CarsModule>('cars');
        cars.nuke(unit.car.x, unit.car.z, 0, 1, 1);
      } else if (kind === 'carrier') {
        const medic = mc.game.people.byId(before.crew[0].id);
        const point = medic.mesh.position.clone();
        point.y += 1.2;
        const direction = point.clone().set(1, 0, 0);
        mc.game.people.strike(medic, 'torso', point, direction, point.clone().sub(direction), 0);
      } else service.hitBed(bed!.handle);
      mc.step(2);
      const patient = mc.game.people.byId('patient');
      return { before: before.phase, state: unit.snapshot(), end: service.snapshot(), bed: bed?.isValid(),
        patient: mc.target('patient'), enabled: patient.body!.isEnabled() };
    }, loss);
    expect(result.before).toBe(loss === 'vehicle' ? 'aboard' : 'stretcher');
    expect(result.state).toMatchObject({ phase: 'out-of-service', patientId: null, stretcher: false });
    expect(result.bed).not.toBe(true);
    expect(result.end.delivered).toBe(0);
    expect(result.patient.indoors).toBe(false);
    if (result.patient.condition !== 'dead') {
      expect(result.end.calls.filter(id => id === 'patient')).toHaveLength(1);
      expect(result.enabled).toBe(true);
    } else expect(result.end.calls).not.toContain('patient');
  });
}
