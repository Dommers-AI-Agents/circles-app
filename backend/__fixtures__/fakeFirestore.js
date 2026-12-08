// A small in-memory Firestore stand-in: enough for single-collection document
// CRUD, compare-and-set transactions, and the equality/range queries the
// postcard order machine runs. Deliberately not general — it exists so money
// transitions can be tested for real instead of being mocked away.
class FakeQuery {
  constructor(store, filters = [], order = null, max = null, after = null) {
    this.store = store;
    this.filters = filters;
    this.order = order;
    this.max = max;
    this.after = after;
  }
  where(field, op, value) { return new FakeQuery(this.store, [...this.filters, { field, op, value }], this.order, this.max, this.after); }
  orderBy(field, direction = 'asc') { return new FakeQuery(this.store, this.filters, { field, direction }, this.max, this.after); }
  limit(n) { return new FakeQuery(this.store, this.filters, this.order, n, this.after); }
  /**
   * Cursor paging: results strictly after `cursor` in the query's order. A
   * snapshot or (ordered by document id) a bare id string, as the SDK allows.
   */
  startAfter(cursor) {
    const id = typeof cursor === 'string' ? cursor : (cursor ? cursor.id : null);
    return new FakeQuery(this.store, this.filters, this.order, this.max, id);
  }
  /** Range cursors on the ordered field (inclusive), e.g. a geohash cell. */
  startAt(v) { return this.where(this.order.field, '>=', v); }
  endAt(v) { return this.where(this.order.field, '<=', v); }
  // Real queries use select() to fetch ids without the document bodies. The
  // fake always returns whole docs, so this is just a pass-through that keeps
  // the call chain working.
  select() { return this; }

  async get() {
    let rows = [...this.store.docs.entries()].map(([id, data]) => ({ id, data }));
    for (const f of this.filters) {
      rows = rows.filter(({ data }) => {
        // Firestore reads "a.b" as a nested field, not a key called "a.b" —
        // so a query on `quotePrefs.enabled` matched nothing here while
        // working perfectly in production.
        const v = String(f.field).includes('.')
          ? String(f.field).split('.').reduce((acc, key) => (acc === null || acc === undefined ? acc : acc[key]), data)
          : data[f.field];
        switch (f.op) {
          case '==': return v === f.value;
          case '<=': return v !== null && v !== undefined && v <= f.value;
          case '>=': return v !== null && v !== undefined && v >= f.value;
          case '<': return v !== null && v !== undefined && v < f.value;
          case '>': return v !== null && v !== undefined && v > f.value;
          case 'in': return Array.isArray(f.value) && f.value.includes(v);
          case '!=': return v !== f.value;
          case 'array-contains': return Array.isArray(v) && v.includes(f.value);
          case 'array-contains-any':
            return Array.isArray(v) && Array.isArray(f.value) && f.value.some(x => v.includes(x));
          default: throw new Error(`FakeQuery: unsupported operator ${f.op}`);
        }
      });
    }
    if (this.order) {
      const { field, direction } = this.order;
      // FieldPath.documentId() stringifies to '__name__': order by doc id.
      const key = String(field) === '__name__' ? (r) => r.id : (r) => r.data[field];
      rows.sort((a, b) => (key(a) > key(b) ? 1 : -1) * (direction === 'desc' ? -1 : 1));
    } else {
      // Firestore orders an unordered query by document id.
      rows.sort((a, b) => (a.id > b.id ? 1 : -1));
    }
    if (this.after !== null) {
      const at = rows.findIndex((r) => r.id === this.after);
      rows = at >= 0 ? rows.slice(at + 1) : [];
    }
    if (this.max !== null) rows = rows.slice(0, this.max);
    const docs = rows.map(({ id, data }) => this.store.snapshot(id, data));
    return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn) => docs.forEach(fn) };
  }
}

class FakeCollection {
  constructor(store) { this.store = store; }
  add(data) {
    const id = `auto_${++this.store.autoId}`;
    this.store.docs.set(id, { ...data });
    return Promise.resolve(this.store.ref(id));
  }
  // No id: a fresh auto id, like Firestore's doc()
  doc(id) { return this.store.ref(id === undefined ? `auto_${++this.store.autoId}` : id); }
  where(...args) { return new FakeQuery(this.store).where(...args); }
  orderBy(...args) { return new FakeQuery(this.store).orderBy(...args); }
  limit(n) { return new FakeQuery(this.store).limit(n); }
  select(...fields) { return new FakeQuery(this.store).select(...fields); }
  get() { return new FakeQuery(this.store).get(); }
}

class FakeFirestore {
  constructor({ namespaced = false } = {}) {
    this.docs = new Map();
    this.collections = new Map();
    this.autoId = 0;
    // namespaced: each collection gets its own doc map (multi-collection
    // services). Default keeps the original single-map behaviour, where
    // db.docs is inspected directly by the postcard tests.
    this.namespaced = namespaced;
  }

  collection(name) {
    if (!this.collections.has(name)) {
      const store = this.namespaced ? new FakeFirestore() : this;
      this.collections.set(name, new FakeCollection(store));
    }
    return this.collections.get(name);
  }

  // namespaced only: the backing map for one collection.
  rows(name) { return this.collection(name).store.docs; }

  snapshot(id, data) {
    const store = this;
    return {
      id,
      exists: data !== undefined,
      data: () => (data === undefined ? undefined : { ...data }),
      ref: store.ref(id)
    };
  }

  ref(id) {
    const store = this;
    return {
      id,
      store,
      async get() { return store.snapshot(id, store.docs.get(id)); },
      async delete() { store.docs.delete(id); },
      // A subcollection: its own empty store per (doc, name)
      collection(name) {
        store.subcollections = store.subcollections || new Map();
        const key = `${id}/${name}`;
        if (!store.subcollections.has(key)) store.subcollections.set(key, new FakeFirestore().collection(name));
        return store.subcollections.get(key);
      },
      // merge applies increment sentinels like the real SDK does
      async set(data, options = {}) { store.docs.set(id, options.merge ? applyPatch(store.docs.get(id) || {}, data) : { ...data }); },
      async create(data) {
        if (store.docs.has(id)) throw new Error('ALREADY_EXISTS');
        store.docs.set(id, { ...data });
      },
      // update(patch) or update(field, value, field, value, …) where a field
      // is a dotted string or a FieldPath ({ segments } / { parts })
      async update(...args) {
        const current = store.docs.get(id);
        if (!current) throw new Error('NOT_FOUND');
        // Like Firestore, a dotted key in an update object is a field path
        // ({ 'ordering.payment': x } sets ordering.payment, not a key with a dot)
        const pairs = args.length > 1 ? args : Object.keys(args[0] || {}).some((k) => k.includes('.'))
          ? Object.entries(args[0]).flat() : null;
        store.docs.set(id, pairs ? applyPairs(current, pairs) : applyPatch(current, args[0]));
      }
    };
  }

  /** Batch read by reference, like the admin SDK's db.getAll(...refs). */
  async getAll(...args) {
    // The admin SDK accepts a trailing { fieldMask } options object; a ref
    // always has an id, so drop anything without one.
    const refs = args.filter((ref) => ref && typeof ref === 'object' && ref.id !== undefined);
    return refs.map((ref) => {
      const store = ref.store || this;
      return store.snapshot(ref.id, store.docs.get(ref.id));
    });
  }

  /** A write batch: set/update/delete queued, applied on commit. */
  batch() {
    const ops = [];
    return {
      set(ref, data, options = {}) { ops.push(() => ref.set(data, options)); return this; },
      update(ref, ...args) { ops.push(() => ref.update(...args)); return this; },
      delete(ref) { ops.push(() => ref.delete()); return this; },
      async commit() { for (const op of ops) await op(); }
    };
  }

  /**
   * Runs the body once. Real Firestore retries on contention; tests drive
   * conflicts deterministically instead, by mutating between calls.
   */
  async runTransaction(body) {
    const fallback = this;
    const writes = [];
    const storeOf = (ref) => ref.store || fallback;
    const tx = {
      // A query reads like the query itself; a ref reads its doc
      async get(ref) { return ref.id === undefined && ref.get ? ref.get() : storeOf(ref).snapshot(ref.id, storeOf(ref).docs.get(ref.id)); },
      // Like Firestore (and ref.update here), a dotted key in an update object is a field path
      update(ref, ...args) {
        const pairs = args.length > 1 ? args : Object.keys(args[0] || {}).some((k) => k.includes('.')) ? Object.entries(args[0]).flat() : null;
        writes.push([ref, pairs ? { __pairs: pairs } : args[0]]);
      },
      set(ref, data) { writes.push([ref, data]); },
      delete(ref) { writes.push([ref, null]); }
    };
    const result = await body(tx);
    for (const [ref, patch] of writes) {
      const store = storeOf(ref);
      if (patch === null) store.docs.delete(ref.id);
      else if (patch.__pairs) store.docs.set(ref.id, applyPairs(store.docs.get(ref.id) || {}, patch.__pairs));
      else store.docs.set(ref.id, applyPatch(store.docs.get(ref.id) || {}, patch));
    }
    return result;
  }
}

// update(field, value, …): each field a dotted string or a FieldPath; the
// value lands at that nested spot (sentinels apply there).
function applyPairs(current, args) {
  const next = JSON.parse(JSON.stringify(current));
  for (let i = 0; i + 1 < args.length; i += 2) {
    const key = args[i];
    const segments = typeof key === 'string' ? key.split('.') : (key.segments || key.parts || [String(key)]);
    let parent = next;
    for (const seg of segments.slice(0, -1)) {
      if (!parent[seg] || typeof parent[seg] !== 'object') parent[seg] = {};
      parent = parent[seg];
    }
    const leaf = segments[segments.length - 1];
    const patched = applyPatch(parent, { [leaf]: args[i + 1] });
    for (const k of Object.keys(parent)) delete parent[k];
    Object.assign(parent, patched);
  }
  return next;
}

// Mirrors FieldValue.increment, arrayUnion, arrayRemove and delete.
function applyPatch(current, patch) {
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && value.__delete) {
      delete next[key];
    } else if (value && typeof value === 'object' && value.__increment !== undefined) {
      next[key] = (next[key] || 0) + value.__increment;
    } else if (value && typeof value === 'object' && Array.isArray(value.__arrayUnion)) {
      const prev = Array.isArray(next[key]) ? next[key] : [];
      next[key] = [...prev, ...value.__arrayUnion.filter((v) => !prev.includes(v))];
    } else if (value && typeof value === 'object' && Array.isArray(value.__arrayRemove)) {
      const prev = Array.isArray(next[key]) ? next[key] : [];
      next[key] = prev.filter((v) => !value.__arrayRemove.includes(v));
    } else {
      next[key] = value;
    }
  }
  return next;
}

const FakeFieldValue = {
  increment: (n) => ({ __increment: n }),
  arrayUnion: (...items) => ({ __arrayUnion: items }),
  arrayRemove: (...items) => ({ __arrayRemove: items }),
  delete: () => ({ __delete: true })
};

module.exports = { FakeFirestore, FakeFieldValue };
