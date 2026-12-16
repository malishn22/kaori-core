// The rules of sync, played out between devices and a server. Run by sync.test.mjs against a
// stand-in, and by kaori-server's tests against the real one.
import assert from 'node:assert/strict';
import {
  applyResponse,
  buildRequest,
  countPending,
  createSyncState,
  patchItems,
  trackChanges,
} from '../dist/index.js';

export const emptyData = () => ({
  notes: [],
  tasks: [],
  routines: [],
  folders: [],
  profile: { name: 'Mali', initial: 'm' },
});

export const T0 = Date.parse('2026-12-16T10:00:00.000Z');

export const note = (id, text, extra = {}) => ({
  id,
  folder: null,
  text,
  time: '10:00',
  date: '16 Dec',
  createdAt: new Date(T0).toISOString(),
  tags: [],
  pinned: false,
  links: {},
  ...extra,
});
export const task = (id, title, extra = {}) => ({
  id,
  folder: null,
  title,
  dueDate: null,
  done: false,
  createdAt: new Date(T0).toISOString(),
  pinned: false,
  links: {},
  ...extra,
});
export const routine = (id, title, extra = {}) => ({
  id,
  title,
  daysOfWeek: [1],
  reminderTime: null,
  active: true,
  createdAt: new Date(T0).toISOString(),
  pinned: false,
  completions: {},
  links: {},
  ...extra,
});

export function applyPatches(data, patches) {
  const profile = patches.find((p) => p.type === 'profile');
  return {
    notes: patchItems('note', data.notes, patches),
    tasks: patchItems('task', data.tasks, patches),
    routines: patchItems('routine', data.routines, patches),
    folders: patchItems('folder', data.folders, patches),
    profile: profile ? { ...data.profile, ...profile.fields } : data.profile,
  };
}

/** `world.now` is the true time; a device's clock can be off by `skew`. */
export class Device {
  constructor(world, data = emptyData(), skew = 0) {
    Object.assign(this, { world, data, skew });
    this.state = trackChanges(createSyncState(), null, data, this.clock());
  }
  clock() {
    return this.world.now + this.skew;
  }
  edit(change) {
    this.world.now += 1000;
    const next = { ...this.data, ...change(this.data) };
    this.state = trackChanges(this.state, this.data, next, this.clock());
    this.data = next;
  }
  set(list, id, patch) {
    this.edit((d) => ({ [list]: d[list].map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  }
  add(list, item) {
    this.edit((d) => ({ [list]: [item, ...d[list]] }));
  }
  remove(list, id) {
    this.edit((d) => ({ [list]: d[list].filter((i) => i.id !== id) }));
  }
  /** `during` runs while the request is under way; `lost` drops the answer. */
  sync({ during, lost } = {}) {
    for (let round = 0; ; round++) {
      assert.ok(round < 50, 'sync never settles');
      this.world.now += 10;
      const { request, complete } = buildRequest(this.state, this.data);
      const response = this.world.server.sync(JSON.parse(JSON.stringify(request)));
      during?.();
      during = undefined;
      if (lost) return;
      const result = applyResponse(this.state, request, response, this.data, this.clock());
      const next = applyPatches(this.data, result.patches);
      this.state = JSON.parse(JSON.stringify(trackChanges(result.state, this.data, next, this.clock())));
      this.data = next;
      if (complete && !response.more && !response.reset && countPending(this.state) === 0) return;
    }
  }
  find(list, id) {
    return this.data[list].find((i) => i.id === id);
  }
}

const sorted = (data) => {
  const list = (items) =>
    items
      .map((i) => ({ ...i, archived: !!i.archived, kind: i.kind ?? 'note', reminderAt: i.reminderAt ?? null }))
      .sort((a, b) => a.id.localeCompare(b.id));
  return { ...data, notes: list(data.notes), tasks: list(data.tasks), routines: list(data.routines), folders: list(data.folders) };
};
export const assertSame = (a, b) => assert.deepEqual(sorted(a.data), sorted(b.data));

/** Registers every scenario with `test`. `createServer(clock)` gives a server with `sync(request)`. */
export function runScenarios(test, createServer) {
  const setup = (...datas) => {
    const world = { now: T0 + 3_600_000 };
    world.server = createServer(() => world.now);
    const devices = datas.map((d) => new Device(world, { ...emptyData(), ...d }));
    for (const d of [...devices, ...devices]) d.sync();
    return [...devices, world];
  };

  test('everything on the phone reaches an empty computer', () => {
    const phone = {
      notes: [note('n1', 'hello', { kind: 'mood', tags: ['x'], links: { 'http://a': 'A' } })],
      tasks: [task('t1', 'do it', { dueDate: new Date(T0).toISOString(), archived: true, done: true })],
      routines: [routine('r1', 'swim', { completions: { '2026-12-16': true, '2026-12-15': false } })],
      folders: [
        { id: 'f1', name: 'Home', count: 0, color: '#fff', updated: new Date(T0).toISOString(), note: '', createdAt: new Date(T0).toISOString(), pinned: false, order: 0 },
      ],
      profile: { name: 'Someone', initial: 's' },
    };
    const [a, b] = setup(phone, {});
    assertSame(a, b);
    assert.equal(b.find('notes', 'n1').text, 'hello');
    assert.equal(b.data.profile.name, 'Someone');
  });

  test('edits to different fields both survive', () => {
    const [a, b] = setup({ tasks: [task('t1', 'old')] }, {});
    a.set('tasks', 't1', { title: 'new' });
    b.set('tasks', 't1', { done: true });
    for (const d of [a, b, a]) d.sync();
    assert.equal(a.find('tasks', 't1').title, 'new');
    assert.equal(a.find('tasks', 't1').done, true);
    assertSame(a, b);
  });

  test('the later edit of one field wins, whoever syncs first', () => {
    for (const order of [[0, 1, 0], [1, 0, 1]]) {
      const [a, b, world] = setup({ tasks: [task('t1', 'old')] }, {});
      a.set('tasks', 't1', { title: 'earlier' });
      b.set('tasks', 't1', { title: 'later' });
      for (const i of order) [a, b][i].sync();
      assert.equal(a.find('tasks', 't1').title, 'later');
      assertSame(a, b);
      assert.ok(world);
    }
  });

  test('days of a routine merge one by one', () => {
    const [a, b] = setup({ routines: [routine('r1', 'swim')] }, {});
    a.set('routines', 'r1', { completions: { '2026-12-16': true } });
    b.set('routines', 'r1', { completions: { '2026-12-17': true } });
    for (const d of [a, b, a]) d.sync();
    assert.deepEqual(a.find('routines', 'r1').completions, { '2026-12-16': true, '2026-12-17': true });
    assertSame(a, b);
  });

  test('the same note edited on both gives a conflicted copy', () => {
    const [a, b] = setup({ notes: [note('n1', 'old')] }, {});
    a.set('notes', 'n1', { text: 'from a' });
    b.set('notes', 'n1', { text: 'from b' });
    for (const d of [a, b, a]) d.sync();
    assertSame(a, b);
    assert.deepEqual(a.data.notes.map((n) => n.text).sort(), ['conflicted copy\nfrom b', 'from a']);
  });

  test('the same edit on both is no conflict', () => {
    const [a, b] = setup({ notes: [note('n1', 'old')] }, {});
    a.set('notes', 'n1', { text: 'same' });
    b.set('notes', 'n1', { text: 'same' });
    for (const d of [a, b, a]) d.sync();
    assertSame(a, b);
    assert.equal(a.data.notes.length, 1);
  });

  test('a delete carries over', () => {
    const [a, b] = setup({ notes: [note('n1', 'x')], tasks: [task('t1', 'y')] }, {});
    a.remove('notes', 'n1');
    b.remove('tasks', 't1');
    for (const d of [a, b, a]) d.sync();
    assertSame(a, b);
    assert.equal(a.data.notes.length + a.data.tasks.length, 0);
  });

  test('a note deleted on one and edited on the other keeps the edit', () => {
    for (const order of [[0, 1, 0], [1, 0, 1]]) {
      const devices = setup({ notes: [note('n1', 'old')] }, {});
      const [a, b] = devices;
      a.remove('notes', 'n1');
      b.set('notes', 'n1', { text: 'edited' });
      for (const i of order) devices[i].sync();
      assertSame(a, b);
      assert.equal(a.data.notes.length, 1);
      assert.match(a.data.notes[0].text, /edited$/);
    }
  });

  test('a lost answer changes nothing', () => {
    const [a, b] = setup({ notes: [note('n1', 'old')] }, {});
    a.set('notes', 'n1', { text: 'first' });
    a.sync({ lost: true });
    a.set('notes', 'n1', { text: 'second' });
    for (const d of [a, b]) d.sync();
    assertSame(a, b);
    assert.deepEqual(a.data.notes.map((n) => n.text), ['second']);
  });

  test('edits made while a request is under way are kept', () => {
    const [a, b] = setup({ notes: [note('n1', 'old'), note('n2', 'bye')], tasks: [task('t1', 'old')] }, {});
    a.set('notes', 'n1', { text: 'first' });
    a.set('tasks', 't1', { title: 'first' });
    a.set('notes', 'n2', { pinned: true });
    a.sync({
      during: () => {
        a.set('notes', 'n1', { text: 'second' });
        a.set('tasks', 't1', { title: 'second' });
        a.remove('notes', 'n2');
      },
    });
    b.sync();
    assertSame(a, b);
    assert.deepEqual(b.data.notes.map((n) => n.text), ['second']);
    assert.equal(b.find('tasks', 't1').title, 'second');
  });

  test('text edited while only its pin was being sent is no conflict', () => {
    const [a, b] = setup({ notes: [note('n1', 'old')] }, {});
    a.set('notes', 'n1', { pinned: true });
    a.sync({ during: () => a.set('notes', 'n1', { text: 'new' }) });
    b.sync();
    assertSame(a, b);
    assert.deepEqual(b.data.notes.map((n) => n.text), ['new']);
  });

  test('an edit counts as later than what it replaced, even if the clock was set back', () => {
    const [a, b] = setup({ tasks: [task('t1', 'old')] }, {});
    a.set('tasks', 't1', { title: 'first' });
    a.sync();
    a.skew = -3_600_000;
    a.set('tasks', 't1', { title: 'second' });
    for (const d of [a, b]) d.sync();
    assert.equal(b.find('tasks', 't1').title, 'second');
    assertSame(a, b);
  });

  test('a device that loads empty gets everything back and deletes nothing', () => {
    const [a, b] = setup({ notes: [note('n1', 'x')], tasks: [task('t1', 'y')] }, {});
    a.data = emptyData();
    a.state = trackChanges(a.state, null, a.data, a.clock());
    for (const d of [a, b]) d.sync();
    assertSame(a, b);
    assert.equal(a.data.notes.length, 1);
  });

  test('an edit the state missed is found at the next start', () => {
    const [a, b] = setup({ notes: [note('n1', 'x')] }, {});
    a.data = { ...a.data, notes: [note('n1', 'edited before a crash')] };
    a.state = trackChanges(a.state, null, a.data, a.clock());
    for (const d of [a, b]) d.sync();
    assert.equal(b.find('notes', 'n1').text, 'edited before a crash');
  });

  test('a wrong clock neither always wins nor always loses', () => {
    for (const skew of [-86_400_000, 86_400_000]) {
      const [a, b] = setup({ tasks: [task('t1', 'old')] }, {});
      a.skew = skew;
      a.sync();
      a.set('tasks', 't1', { title: 'from a' });
      b.set('tasks', 't1', { title: 'from b, later' });
      for (const d of [a, b, a]) d.sync();
      assert.equal(a.find('tasks', 't1').title, 'from b, later');
      a.set('tasks', 't1', { title: 'from a, last' });
      for (const d of [a, b]) d.sync();
      assert.equal(b.find('tasks', 't1').title, 'from a, last');
    }
  });

  test('a server that lost everything is filled again, without copies', () => {
    const [a, b, world] = setup({ notes: [note('n1', 'x'), note('n2', 'y')] }, {});
    a.remove('notes', 'n2');
    for (const d of [a, b]) d.sync();
    world.server = createServer(() => world.now);
    a.set('notes', 'n1', { text: 'newest' });
    for (const d of [b, a, b]) d.sync();
    assertSame(a, b);
    assert.deepEqual(a.data.notes.map((n) => n.text), ['newest']);
  });

  test('more than fits in one request or answer', () => {
    const many = Array.from({ length: 1300 }, (_, i) => note(`n${i}`, `note ${i}`));
    const [a, b] = setup({ notes: many }, {});
    assert.equal(b.data.notes.length, 1300);
    assertSame(a, b);
  });

  test('values that make no sense are ignored', () => {
    const [a, , world] = setup({ notes: [note('n1', 'x')] }, {});
    const t = world.now + 1;
    world.now += 10;
    const { cursor, mark } = a.state;
    const fields = { pinned: { v: 'yes', t }, tags: { v: 5, t }, mystery: { v: 1, t } };
    world.server.sync({ device: 'odd', cursor, mark, changes: [{ type: 'note', id: 'n1', fields }] });
    a.sync();
    assert.equal(a.find('notes', 'n1').pinned, false);
    assert.equal('mystery' in a.find('notes', 'n1'), false);
  });

  test('random edits on three devices always end up the same, and no note text is lost', () => {
    for (let seed = 1; seed <= 150; seed++) {
      let r = seed;
      const random = (n) => {
        r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff;
        return (r >> 8) % n;
      };
      const devices = setup({}, {}, {});
      devices.pop();
      devices.forEach((d, i) => (d.skew = [0, 50_000, -700_000][i]));
      const deletedTexts = new Set();
      const replaced = new Set();
      const written = new Set();
      for (let step = 0; step < 60; step++) {
        const d = devices[random(3)];
        const pick = (list) => d.data[list][random(d.data[list].length)];
        const n = d.data.notes.length && pick('notes');
        const t = d.data.tasks.length && pick('tasks');
        const what = random(9);
        const name = `s${seed}-${step}`;
        if (what === 0) {
          written.add(name);
          d.add('notes', note(name, name));
        } else if (what === 1 && n) {
          replaced.add(n.text);
          written.add(name);
          d.set('notes', n.id, { text: name });
        } else if (what === 2 && n) {
          deletedTexts.add(n.text);
          d.remove('notes', n.id);
        } else if (what === 3) d.add('tasks', task(name, name));
        else if (what === 4 && t) d.set('tasks', t.id, { title: name });
        else if (what === 5 && t) d.set('tasks', t.id, { done: !t.done, pinned: !t.pinned });
        else if (what === 6 && t) d.remove('tasks', t.id);
        else if (what === 7) d.sync({ lost: random(3) === 0 });
        else d.sync({ during: n ? () => d.find('notes', n.id) && d.set('notes', n.id, { pinned: !n.pinned }) : undefined });
      }
      for (const d of [...devices, ...devices, ...devices]) d.sync();
      assertSame(devices[0], devices[1]);
      assertSame(devices[0], devices[2]);
      const left = devices[0].data.notes.map((x) => x.text.split('\n').pop());
      const gone = new Set([...deletedTexts, ...replaced].map((x) => x.split('\n').pop()));
      for (const text of written) {
        assert.ok(gone.has(text) || left.includes(text), `seed ${seed}: "${text}" was lost`);
      }
    }
  });
}
