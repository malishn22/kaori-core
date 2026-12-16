// A small stand-in for kaori-server, which has the real rules in src/store.ts.
export function createFakeServer(clock) {
  const records = new Map();
  const marks = new Map([[0, '']]);
  let seq = 0;
  return {
    sync({ device, cursor, mark, changes }) {
      const now = clock();
      const markAt = (n) => marks.get([...marks.keys()].filter((k) => k <= n).pop());
      if (cursor > seq || markAt(cursor) !== mark) {
        return { now, cursor: 0, mark: '', more: false, reset: true, records: [] };
      }
      const start = seq;
      for (const { type, id, fields = {}, deleted, b } of changes) {
        const key = `${type}:${id}`;
        const record = records.get(key) ?? { type, id, fields: {}, devices: {}, seq: 0 };
        if (record.deleted) continue;
        if (deleted) {
          const text = record.fields.text;
          if (b !== undefined && text && text.t !== b && record.devices.text !== device) continue;
          records.set(key, { type, id, fields: {}, devices: {}, deleted: true, seq: ++seq });
          continue;
        }
        let changed = !records.has(key);
        for (const [name, f] of Object.entries(fields)) {
          const old = record.fields[name];
          if (old && JSON.stringify(old.v) === JSON.stringify(f.v)) continue;
          const follows = f.b !== undefined && old && (f.b === old.t || (record.devices[name] === device && f.t > old.t));
          if (old && !(f.b === undefined ? f.t > old.t : follows)) continue;
          const t = Math.max(Math.min(f.t, now), follows ? old.t + 1 : 0);
          record.fields[name] = { v: f.v, t };
          record.devices[name] = device;
          changed = true;
        }
        if (changed) record.seq = ++seq;
        records.set(key, record);
      }
      if (seq > start) marks.set(seq, `${Math.random()}`);
      const touched = new Set(changes.map((c) => `${c.type}:${c.id}`));
      const answer = [...records.entries()].filter(([key, r]) => r.seq > cursor || touched.has(key));
      return {
        now,
        cursor: seq,
        mark: markAt(seq),
        more: false,
        records: structuredClone(
          answer.map(([, { type, id, fields, deleted }]) => ({ type, id, fields, ...(deleted && { deleted }) })),
        ),
      };
    },
  };
}
