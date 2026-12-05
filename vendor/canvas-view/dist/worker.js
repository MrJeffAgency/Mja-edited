// src/worker.ts
import { ChangeSet, Text } from "@codemirror/state";
import { TreeFragment } from "@lezer/common";

// src/core/syntaxprotocol.ts
var SYNTAX_PROTOCOL = 1;

class TextInput {
  doc;
  cursorPos = 0;
  string = "";
  cursor;
  constructor(doc) {
    this.doc = doc;
    this.cursor = doc.iter();
  }
  get length() {
    return this.doc.length;
  }
  get lineChunks() {
    return true;
  }
  syncTo(pos) {
    this.string = this.cursor.next(pos - this.cursorPos).value;
    this.cursorPos = pos + this.string.length;
    return this.cursorPos - this.string.length;
  }
  chunk(pos) {
    this.syncTo(pos);
    return this.string;
  }
  read(from, to) {
    let start = this.cursorPos - this.string.length;
    if (from < start || to >= this.cursorPos)
      return this.doc.sliceString(from, to);
    return this.string.slice(from - start, to - start);
  }
}

// src/core/treecodec.ts
import {
  IterMode,
  MountedTree,
  NodeProp,
  NodeType,
  parseMixed,
  Tree,
  TreeBuffer
} from "@lezer/common";
function setFingerprint(set) {
  let h = 5381;
  for (let t of set.types) {
    let name = t.name;
    for (let i = 0;i < name.length; i++)
      h = h * 33 + name.charCodeAt(i) | 0;
    h = h * 33 + 44 | 0;
  }
  return set.types.length + ":" + (h >>> 0).toString(36);
}
function parserFingerprint(parser) {
  let p = parser;
  return (p.nodeSet ? setFingerprint(p.nodeSet) : "?") + "/" + (p.wrappers?.length ?? 0) + "/" + (p.dialect?.source ?? "") + "/" + (p.top?.[1] ?? "");
}
function propId(prop) {
  return prop.id;
}
var stoppedInner;
function stoppedInnerId() {
  if (stoppedInner !== undefined)
    return stoppedInner;
  stoppedInner = null;
  try {
    let empty = new Tree(NodeType.none, [], [], 0);
    let base = { advance: () => empty, parsedPos: 0, stopAt() {}, stoppedAt: null };
    let parse = parseMixed(() => null)(base, emptyInput, [], [{ from: 0, to: 0 }]);
    parse.stopAt(0);
    let tree = null;
    for (let i = 0;i < 10 && !tree; i++)
      tree = parse.advance();
    let known = [propId(NodeProp.lookAhead), propId(NodeProp.contextHash), propId(NodeProp.mounted)];
    for (let [id] of tree?.propValues ?? []) {
      let n = typeof id == "number" ? id : propId(id);
      if (!known.includes(n))
        stoppedInner = n;
    }
  } catch {}
  return stoppedInner;
}
var emptyInput = { length: 0, chunk: () => "", lineChunks: false, read: () => "" };
function propCodes() {
  let codes = [propId(NodeProp.lookAhead), propId(NodeProp.contextHash)];
  let stopped = stoppedInnerId();
  if (stopped != null)
    codes.push(stopped);
  return codes;
}
var REC_TREE = 1;
var REC_BUFFER = 2;
var REC_REF = 3;
function transferables(enc) {
  return [enc.data.buffer, enc.buffer.buffer];
}

class TreeEncoder {
  sent = new Map;
  nextId = 1;
  sets = [];
  fingerprints = [];
  data = [];
  buffers = [];
  bufferSize = 0;
  live = new Set;
  codes = new Map;
  constructor() {
    propCodes().forEach((id, code) => this.codes.set(id, code));
  }
  encode(tree, set, keep = []) {
    this.data = [];
    this.buffers = [];
    this.bufferSize = 0;
    this.live = new Set;
    this.tree(tree, set);
    let seen = new Set;
    for (let k of keep)
      this.keepLive(k, seen);
    let released = [];
    for (let [obj, { id }] of this.sent)
      if (!this.live.has(id)) {
        released.push(id);
        this.sent.delete(obj);
      }
    let buffer = new Uint16Array(this.bufferSize), at = 0;
    for (let b of this.buffers) {
      buffer.set(b, at);
      at += b.length;
    }
    let data = Float64Array.from(this.data);
    this.data = [];
    this.buffers = [];
    return { data, buffer, sets: this.fingerprints.slice(), released };
  }
  adopt(decoder) {
    for (let [id, obj] of decoder.known()) {
      this.sent.set(obj, { id, mount: obj instanceof Tree ? obj.prop(NodeProp.mounted) ?? null : null });
      this.nextId = Math.max(this.nextId, id + 1);
    }
  }
  known() {
    let out = [];
    for (let [obj, { id }] of this.sent)
      out.push([id, obj]);
    return out;
  }
  setIndex(set) {
    let i = this.sets.indexOf(set);
    if (i < 0) {
      i = this.sets.length;
      this.sets.push(set);
      this.fingerprints.push(setFingerprint(set));
    }
    return i;
  }
  typeSet(type, set) {
    if (type == NodeType.none)
      return -1;
    if (set.types[type.id] != type)
      throw new Error(`Node type ${type.name} isn't in its tree's node set`);
    return this.setIndex(set);
  }
  ref(obj, mount) {
    let known = this.sent.get(obj);
    if (known && known.mount == mount) {
      this.data.push(REC_REF, known.id);
      this.markLive(obj);
      return true;
    }
    let id = this.nextId++;
    this.sent.set(obj, { id, mount });
    this.live.add(id);
    return id;
  }
  keepLive(tree, seen) {
    if (seen.has(tree))
      return;
    seen.add(tree);
    if (this.sent.has(tree))
      return this.markLive(tree);
    for (let child of tree.children) {
      if (child instanceof Tree)
        this.keepLive(child, seen);
      else if (this.sent.has(child))
        this.markLive(child);
    }
    let mount = tree.prop(NodeProp.mounted);
    if (mount)
      this.keepLive(mount.tree, seen);
  }
  markLive(obj) {
    let known = this.sent.get(obj);
    if (!known || this.live.has(known.id))
      return;
    this.live.add(known.id);
    if (obj instanceof Tree) {
      for (let child of obj.children)
        this.markLive(child);
      let mount = obj.prop(NodeProp.mounted);
      if (mount)
        this.markLive(mount.tree);
    }
  }
  tree(tree, set) {
    let mount = tree.prop(NodeProp.mounted) ?? null;
    let id = this.ref(tree, mount);
    if (id === true)
      return;
    let d = this.data;
    d.push(REC_TREE, id, this.typeSet(tree.type, set), tree.type.id, tree.length, tree.children.length);
    for (let i = 0;i < tree.children.length; i++) {
      d.push(tree.positions[i]);
      let child = tree.children[i];
      if (child instanceof TreeBuffer)
        this.buffer(child);
      else
        this.tree(child, set);
    }
    let propsAt = d.length;
    d.push(0);
    for (let [prop, value] of tree.propValues) {
      let code = this.codes.get(typeof prop == "number" ? prop : propId(prop));
      if (code == null || typeof value != "number")
        continue;
      d.push(code, value);
      d[propsAt]++;
    }
    if (!mount) {
      d.push(0);
      return;
    }
    let inner = mount.parser.nodeSet;
    if (!inner)
      throw new Error("A tree is mounted by a parser without a nodeSet property, so it can't be copied");
    d.push(1, this.setIndex(inner), mount.bracketed ? 1 : 0, mount.overlay ? mount.overlay.length : -1);
    if (mount.overlay)
      for (let r of mount.overlay)
        d.push(r.from, r.to);
    let lengthAt = d.length;
    d.push(0);
    this.tree(mount.tree, inner);
    d[lengthAt] = d.length - lengthAt - 1;
  }
  buffer(buf) {
    let id = this.ref(buf, null);
    if (id === true)
      return;
    this.data.push(REC_BUFFER, id, this.setIndex(buf.set), this.bufferSize, buf.buffer.length, buf.length);
    this.buffers.push(buf.buffer);
    this.bufferSize += buf.buffer.length;
  }
}

class TreeDecoder {
  objects = new Map;
  codes = propCodes();
  decode(enc, parser, ctx) {
    let pos = 0, data = enc.data;
    let sets = enc.sets.map((f) => ctx.set(f));
    let mounts = [];
    let container = { parser, tree: Tree.empty, from: 0 };
    let added = [];
    let setOf = (i) => {
      if (i < 0)
        return null;
      let s = sets[i];
      if (!s)
        throw new Error(`Unknown node set ${enc.sets[i]}`);
      return s;
    };
    let read = (offset) => {
      let kind = data[pos++], id = data[pos++];
      if (kind == REC_REF) {
        let obj = this.objects.get(id);
        if (!obj)
          throw new Error(`Unknown tree ${id}`);
        return obj;
      }
      if (kind == REC_BUFFER) {
        let set2 = setOf(data[pos++]), from = data[pos++], size = data[pos++], length2 = data[pos++];
        if (from + size > enc.buffer.length)
          throw new Error("Buffer out of range");
        let tb = new TreeBuffer(enc.buffer.subarray(from, from + size), length2, set2);
        this.objects.set(id, tb);
        added.push(id);
        return tb;
      }
      if (kind != REC_TREE)
        throw new Error(`Bad record ${kind}`);
      let setI = data[pos++], typeId = data[pos++], length = data[pos++], count = data[pos++];
      let set = setOf(setI), type = set ? set.types[typeId] : NodeType.none;
      if (!type)
        throw new Error(`Unknown node type ${typeId}`);
      let children = [], positions = [];
      for (let i = 0;i < count; i++) {
        let p = data[pos++];
        positions.push(p);
        children.push(read(offset + p));
      }
      let props = [];
      for (let n = data[pos++];n > 0; n--) {
        let id2 = this.codes[data[pos++]], value = data[pos++];
        if (id2 != null)
          props.push([id2, value]);
      }
      let self = new Tree(type, children, positions, length, props.length ? props : undefined);
      if (data[pos++]) {
        let mset = data[pos++], bracketed = data[pos++] == 1, nOverlay = data[pos++];
        let overlay = null;
        if (nOverlay >= 0) {
          overlay = [];
          for (let i = 0;i < nOverlay; i++)
            overlay.push({ from: data[pos++], to: data[pos++] });
        }
        let len = data[pos++];
        mounts.push({ target: self, from: offset, set: mset, bracketed, overlay, start: pos, container });
        pos += len;
      }
      this.objects.set(id, self);
      added.push(id);
      return self;
    };
    try {
      let root = read(0);
      if (!(root instanceof Tree))
        throw new Error("Root isn't a tree");
      if (pos != data.length)
        throw new Error("Trailing records");
      container.tree = root;
      for (let i = 0;i < mounts.length; i++) {
        let m = mounts[i];
        let found = ctx.mount(m.container, m.target, m.from, enc.sets[m.set]);
        let set = found && found.nodeSet;
        if (!found || !set)
          throw new Error(`No parser for nested node set ${enc.sets[m.set]}`);
        sets[m.set] = set;
        let start = m.from + (m.overlay ? m.overlay[0].from : 0);
        container = { parser: found, tree: Tree.empty, from: start };
        pos = m.start;
        let inner = read(start);
        if (!(inner instanceof Tree))
          throw new Error("Mounted tree isn't a tree");
        container.tree = inner;
        let props = Object.assign(Object.create(null), m.target.props);
        props[propId(NodeProp.mounted)] = new MountedTree(inner, m.overlay, found, m.bracketed);
        m.target.props = props;
      }
      for (let id of enc.released)
        this.objects.delete(id);
      return root;
    } catch (e) {
      for (let id of added)
        this.objects.delete(id);
      throw e;
    }
  }
  adopt(encoder) {
    for (let [id, obj] of encoder.known())
      this.objects.set(id, obj);
  }
  known() {
    return this.objects;
  }
}
var nests = new WeakMap;
function nestOf(wrapper) {
  let nest = nests.get(wrapper);
  if (nest === undefined) {
    nest = null;
    try {
      let base = { advance: () => null, parsedPos: 0, stopAt() {}, stoppedAt: null };
      let parse = wrapper(base, emptyInput, [], [{ from: 0, to: 0 }]);
      if (typeof parse.nest == "function")
        nest = parse.nest;
    } catch {}
    nests.set(wrapper, nest);
  }
  return nest;
}
function nestedParser(input) {
  return (container, target, from, fingerprint) => {
    let wrappers = container.parser.wrappers;
    if (!wrappers?.length)
      return null;
    let Node = Tree.empty.topNode.constructor;
    let cursor = new Node(container.tree, container.from, 0, null).cursor(IterMode.IncludeAnonymous | IterMode.IgnoreMounts);
    if (!seek(cursor, target, from, from + target.length))
      return null;
    for (let i = wrappers.length - 1;i >= 0; i--) {
      let nest = nestOf(wrappers[i]);
      let found = nest && nest(cursor, input);
      let set = found && found.parser.nodeSet;
      if (set && setFingerprint(set) == fingerprint)
        return found.parser;
    }
    return null;
  };
}
function seek(cursor, target, from, to) {
  if (cursor.tree === target && cursor.from == from)
    return true;
  if (!cursor.firstChild())
    return false;
  do {
    if (cursor.from > from)
      break;
    if (cursor.to >= to && cursor.tree && seek(cursor, target, from, to))
      return true;
  } while (cursor.nextSibling());
  cursor.parent();
  return false;
}

// src/worker.ts
var SLICE = 25;
var STAGE_AHEAD = 30000;
var MIXED_STAGE_AHEAD = 3000;
var BUSY_EVERY = 400;
function rangesOf(changes) {
  let ranges = [];
  changes.iterChangedRanges((fromA, toA, fromB, toB) => ranges.push({ fromA, toA, fromB, toB }));
  return ranges;
}

class WorkerDoc {
  id;
  parser;
  doc;
  version;
  visibleTo;
  tree = null;
  treeDoc = null;
  treeLen = 0;
  fragments = [];
  parse = null;
  pending = null;
  encoder = new TreeEncoder;
  mixed;
  touched = 0;
  constructor(id, parser, doc, version, visibleTo) {
    this.id = id;
    this.parser = parser;
    this.doc = doc;
    this.version = version;
    this.visibleTo = visibleTo;
    this.mixed = !!parser.wrappers?.length;
  }
  get set() {
    return this.parser.nodeSet;
  }
  get stage() {
    let doc = this.doc.length, ahead = this.mixed ? MIXED_STAGE_AHEAD : STAGE_AHEAD;
    if (this.treeLen >= Math.min(this.visibleTo + ahead / 2, doc))
      return doc;
    return Math.min(doc, this.visibleTo + ahead);
  }
  get needsWork() {
    return !!this.parse || this.treeLen < this.doc.length;
  }
  work(end) {
    let stage = this.stage;
    if (!this.parse) {
      if (this.treeLen >= stage)
        return null;
      this.parse = this.parser.startParse(new TextInput(this.doc), this.fragments);
    }
    let parse = this.parse;
    if (!this.pending && stage < this.doc.length && (parse.stoppedAt == null || parse.stoppedAt > stage))
      parse.stopAt(stage);
    for (let steps = 1;; steps++) {
      let done = parse.advance();
      if (done && this.pending) {
        let pending = this.pending;
        let len = Math.min(parse.stoppedAt ?? pending.length, pending.length);
        this.fragments = TreeFragment.applyChanges(TreeFragment.addTree(done, [], len < pending.length), rangesOf(pending));
        this.pending = null;
        parse = this.parse = this.parser.startParse(new TextInput(this.doc), this.fragments);
        stage = this.stage;
        if (stage < this.doc.length)
          parse.stopAt(stage);
        continue;
      }
      if (done) {
        let len = Math.min(parse.stoppedAt ?? this.doc.length, this.doc.length);
        this.parse = null;
        this.tree = done;
        this.treeDoc = this.doc;
        this.treeLen = len;
        this.fragments = TreeFragment.addTree(done, this.fragments, len < this.doc.length);
        return done;
      }
      if (steps % 8 == 0 && performance.now() > end)
        return null;
    }
  }
  edit(changes, version) {
    let old = this.doc;
    this.doc = changes.apply(old);
    this.version = version;
    let ranges = rangesOf(changes);
    if (this.parse && this.mixed)
      this.pending = this.pending ? this.pending.compose(changes) : changes;
    else if (this.parse)
      this.takeTree(old);
    if (this.tree && this.treeDoc === old)
      this.fragments = TreeFragment.addTree(this.tree, this.fragments, true);
    this.fragments = TreeFragment.applyChanges(this.fragments, ranges);
    this.treeLen = Math.min(this.treeLen, ranges[0].fromA);
    if (!this.pending)
      this.parse = null;
  }
  takeTree(doc) {
    let parse = this.parse;
    this.parse = null;
    let pos = parse.parsedPos;
    if (pos <= this.treeLen)
      return;
    if (parse.stoppedAt == null || parse.stoppedAt > pos)
      parse.stopAt(pos);
    let tree;
    while (!(tree = parse.advance())) {}
    this.tree = tree;
    this.treeDoc = doc;
    this.treeLen = pos;
    this.fragments = TreeFragment.addTree(tree, this.fragments, true);
  }
}
function serveSyntax(languages, scope = globalThis) {
  let docs = new Map;
  let opening = new Map;
  let touch = 0, lastPost = 0, scheduled = false;
  let post = (message, transfer = []) => {
    lastPost = performance.now();
    scope.postMessage(message, transfer);
  };
  let lookup = async (name) => {
    let found = typeof languages == "function" ? await languages(name) : languages.filter((l) => l.name == name).map((l) => l.parser);
    return !found ? [] : Array.isArray(found) ? found : [found];
  };
  let channel = new MessageChannel;
  channel.port1.onmessage = () => {
    scheduled = false;
    pump();
  };
  let schedule = () => {
    if (scheduled)
      return;
    scheduled = true;
    channel.port2.postMessage(null);
  };
  let fail = (id, e) => {
    docs.delete(id);
    opening.delete(id);
    post({ t: "error", id, message: String(e?.stack ?? e) });
  };
  let send = (d, tree) => {
    let enc = d.encoder.encode(tree, d.set, d.fragments.map((f) => f.tree));
    post({ t: "tree", id: d.id, version: d.version, len: d.treeLen, tree: enc }, transferables(enc));
  };
  let pump = () => {
    let end = performance.now() + SLICE;
    let next = null;
    for (let d of docs.values())
      if (d.needsWork && (!next || d.touched > next.touched))
        next = d;
    if (!next)
      return;
    try {
      let tree = next.work(end);
      if (tree)
        send(next, tree);
    } catch (e) {
      fail(next.id, e);
    }
    if (performance.now() - lastPost > BUSY_EVERY)
      post({ t: "busy" });
    schedule();
  };
  let open = async (m) => {
    let parsers = await lookup(m.lang);
    if (!opening.has(m.id))
      return;
    let queued = opening.get(m.id);
    opening.delete(m.id);
    if (!parsers.length)
      return post({ t: "unsupported", id: m.id, reason: `No parser for ${m.lang}` });
    let parser = parsers.find((p) => parserFingerprint(p) == m.fp);
    if (!parser)
      return post({
        t: "unsupported",
        id: m.id,
        reason: `${m.lang} is configured differently (${parsers.map(parserFingerprint).join(", ")}, not ${m.fp})`
      });
    let doc = Text.of(m.text.split(`
`));
    let d = new WorkerDoc(m.id, parser, doc, m.version, m.visible);
    d.touched = ++touch;
    if (m.seed) {
      let decoder = new TreeDecoder, set = d.set, setFp = setFingerprint(set);
      let tree = decoder.decode(m.seed, parser, { set: (f) => f == setFp ? set : null, mount: nestedParser(new TextInput(doc)) });
      d.encoder.adopt(decoder);
      d.tree = tree;
      d.treeDoc = doc;
      d.treeLen = Math.min(m.seedLen, doc.length);
      d.fragments = TreeFragment.addTree(tree, [], d.treeLen < doc.length);
    }
    docs.set(m.id, d);
    for (let q of queued)
      handle(q);
    schedule();
  };
  let handle = (m) => {
    if (m.t == "hello")
      return post({ t: "hello", protocol: SYNTAX_PROTOCOL });
    let queued = opening.get(m.id);
    if (queued && m.t != "close")
      return void queued.push(m);
    try {
      if (m.t == "open") {
        opening.set(m.id, []);
        open(m).catch((e) => fail(m.id, e));
        return;
      }
      if (m.t == "close") {
        docs.delete(m.id);
        opening.delete(m.id);
        return;
      }
      let d = docs.get(m.id);
      if (!d)
        return;
      d.touched = ++touch;
      if (m.t == "edit")
        d.edit(ChangeSet.fromJSON(m.changes), m.version);
      else if (m.t == "visible")
        d.visibleTo = Math.min(m.to, d.doc.length);
      schedule();
    } catch (e) {
      fail(m.id, e);
    }
  };
  scope.addEventListener("message", (e) => handle(e.data));
  scope.start?.();
}
export {
  serveSyntax
};
