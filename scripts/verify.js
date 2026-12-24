#!/usr/bin/env node
// Zero-dependency verifier for legacy v2 and append-only full-tree v3 manifests.
// Usage: node verify.js <manifest.json> [--previous <manifest.json>] [--rpc <url>]
// Requires Node.js >= 18 (global fetch, AbortSignal.timeout, BigInt).
'use strict';

const fs = require('node:fs');

const SCHEMA = 'linglink-airdrop-manifest/v2';
const TREE_SCHEMA = 'linglink-airdrop-manifest/v3';
const MAX_ENTRIES = 200;
const COHORT_SIZE = 65536n;
const MAX_COHORT = 16n;
const MAX_REGISTRATION = COHORT_SIZE * MAX_COHORT;
const WEI_PER_LLC = 10n ** 18n;
const UINT256_LIMIT = 1n << 256n;

// Keccak-f[1600] constants: 64-bit lane mask, round constants and rotation offsets.
const MASK = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const ROT = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14];
const RATE = 136;

// rotl rotates one unsigned 64-bit lane left.
function rotl(x, n) {
  if (n === 0) return x;
  const b = BigInt(n);
  return ((x << b) | (x >> (64n - b))) & MASK;
}

// permute applies the twenty-four Keccak-f[1600] rounds in place.
function permute(a) {
  for (const rc of RC) {
    const c = new Array(5).fill(0n);
    const b = new Array(25).fill(0n);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) c[x] ^= a[x + 5 * y];
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (let y = 0; y < 5; y++) a[x + 5 * y] ^= d;
    }
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], ROT[x + 5 * y]);
    for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) a[x + 5 * y] = b[x + 5 * y] ^ (~b[(x + 1) % 5 + 5 * y] & MASK & b[(x + 2) % 5 + 5 * y]);
    a[0] ^= rc;
  }
}

// sponge absorbs input with the given padding domain byte and squeezes 32 bytes.
function sponge(input, domain) {
  const raw = Buffer.from(input);
  const length = Math.ceil((raw.length + 1) / RATE) * RATE;
  const padded = Buffer.alloc(length);
  raw.copy(padded);
  padded[raw.length] ^= domain;
  padded[length - 1] ^= 0x80;
  const state = new Array(25).fill(0n);
  for (let offset = 0; offset < length; offset += RATE) {
    for (let i = 0; i < RATE; i++) state[i >> 3] ^= BigInt(padded[offset + i]) << BigInt((i % 8) * 8);
    permute(state);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) out[i] = Number((state[i >> 3] >> BigInt((i % 8) * 8)) & 0xffn);
  return out;
}

// keccak256 uses Ethereum's original 0x01 padding domain, NOT the SHA3-256 0x06 domain.
function keccak256(input) {
  return sponge(input, 0x01);
}

// selfCheck validates the embedded hash against published vectors before any verification.
function selfCheck() {
  const vectors = [
    ['', 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'],
    ['abc', '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45'],
    ['The quick brown fox jumps over the lazy dog', '4d741b6f1eb29cb2a9b9911c82f56fa8d73b04959d3d9d222895df6c0b28aa15'],
  ];
  for (const [text, expected] of vectors) {
    if (keccak256(Buffer.from(text)).toString('hex') !== expected) throw new Error('Keccak-256 startup self-check failed');
  }
  // The same permutation with the SHA3 domain must match Node's built-in SHA3-256,
  // including multi-block inputs, whenever the runtime's OpenSSL provides it.
  if (require('node:crypto').getHashes().includes('sha3-256')) {
    for (const size of [0, RATE - 1, RATE, RATE + 1, 3 * RATE + 7]) {
      const input = Buffer.alloc(size, 0x61);
      const expected = require('node:crypto').createHash('sha3-256').update(input).digest();
      if (!sponge(input, 0x06).equals(expected)) throw new Error('Keccak-f[1600] multi-block self-check failed');
    }
  }
}

// uint parses a canonical unsigned decimal (string or safe integer), never a float.
function uint(value, name) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error(`${name}: unsafe integer`);
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^(0|[1-9][0-9]*)$/.test(String(value))) throw new Error(`${name}: invalid unsigned integer`);
  const n = BigInt(value);
  if (n >= UINT256_LIMIT) throw new Error(`${name}: uint256 overflow`);
  return n;
}

// word encodes one uint256 as a 32-byte big-endian ABI word.
function word(n) {
  return Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
}

// checksumAddress returns the EIP-55 mixed-case form of a 20-byte hex address.
function checksumAddress(address) {
  const lower = address.slice(2).toLowerCase();
  const hash = keccak256(Buffer.from(lower, 'ascii')).toString('hex');
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(hash[i], 16) >= 8 ? lower[i].toUpperCase() : lower[i];
  return out;
}

// address validates hex shape and, for mixed-case input, the EIP-55 checksum.
function address(value, name) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) throw new Error(`${name}: invalid address`);
  const body = value.slice(2);
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && checksumAddress(value) !== value) throw new Error(`${name}: invalid EIP-55 checksum`);
  if (/^0x0{40}$/i.test(value)) throw new Error(`${name}: zero address`);
  return value;
}

// rewardFor recomputes the contract reward: 1=100, 2=100, 4=200 LLC, times 10^18.
function rewardFor(tasks) {
  if (tasks < 1n || tasks > 7n) throw new Error('tasks: expected bitmask 1..7');
  return ((tasks & 1n ? 100n : 0n) + (tasks & 2n ? 100n : 0n) + (tasks & 4n ? 200n : 0n)) * WEI_PER_LLC;
}

// leaf validates one entry and hashes the explicitly selected protocol's ABI words.
function leaf(entry, index) {
  const at = `entries[${index}]`;
  if (entry === null || typeof entry !== 'object') throw new Error(`${at}: expected object`);
  const recipient = address(entry.recipient, `${at}.recipient`);
  const tasks = uint(entry.tasks, `${at}.tasks`);
  const amount = rewardFor(tasks);
  if (typeof entry.amountWei !== 'string' || uint(entry.amountWei, `${at}.amountWei`) !== amount) throw new Error(`${at}: amountWei does not match tasks ${tasks}`);
  const groupId = uint(entry.groupId, `${at}.groupId`);
  const registrationNo = uint(entry.registrationNo, `${at}.registrationNo`);
  if (groupId === 0n || registrationNo < 1n || registrationNo > MAX_REGISTRATION) throw new Error(`${at}: groupId or registrationNo out of range`);
  if ((groupId - 1n) % MAX_COHORT !== (registrationNo - 1n) / COHORT_SIZE) throw new Error(`${at}: registrationNo does not belong to the group's cohort`);
  const unlockAt = uint(entry.unlockAt, `${at}.unlockAt`);
  const encoded = Buffer.concat([Buffer.alloc(12), Buffer.from(recipient.slice(2), 'hex'), word(groupId), word(amount), word(unlockAt)]);
  return { hash: keccak256(keccak256(encoded)), amount, groupId, registrationNo, unlockAt };
}

// merkleRoot keeps leaf order, sorts each sibling pair and promotes an odd last node unchanged.
function merkleRoot(leaves) {
  let level = leaves.slice();
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 === level.length) {
        next.push(level[i]);
        continue;
      }
      const [a, b] = Buffer.compare(level[i], level[i + 1]) <= 0 ? [level[i], level[i + 1]] : [level[i + 1], level[i]];
      next.push(keccak256(Buffer.concat([a, b])));
    }
    level = next;
  }
  return '0x' + level[0].toString('hex');
}

// verify checks schema, per-entry amounts, ordering, aggregates and the recomputed root.
function verify(m, previousManifest) {
  if (m === null || typeof m !== 'object') throw new Error('Manifest must be a JSON object');
  if (m.schema === TREE_SCHEMA) return verifyTree(m, previousManifest);
  if (m.schema !== SCHEMA) throw new Error(`Unsupported manifest schema: ${m.schema}`);
  if (m.contractVersion && m.contractVersion !== 'legacy') throw new Error('v2 cannot encode rewards allocations');
  if (!Array.isArray(m.entries) || m.entries.length === 0 || m.entries.length > MAX_ENTRIES) throw new Error(`Expected 1..${MAX_ENTRIES} entries`);
  if (m.entryCount !== m.entries.length) throw new Error('entryCount does not match entries length');
  uint(m.chainId, 'chainId');
  const seen = new Set();
  const leaves = [];
  let total = 0n;
  let previous = null;
  m.entries.forEach((entry, index) => {
    const l = leaf(entry, index);
    const key = `${entry.recipient.toLowerCase()}:${l.groupId}`;
    if (seen.has(key)) throw new Error(`entries[${index}]: duplicate recipient/group`);
    seen.add(key);
    // Batches are built per group in ascending registration order; any reordering is tampering.
    if (previous && (l.groupId < previous.groupId || (l.groupId === previous.groupId && l.registrationNo <= previous.registrationNo))) {
      throw new Error(`entries[${index}]: entries are not in build order (groupId, registrationNo ascending)`);
    }
    previous = l;
    total += l.amount;
    leaves.push(l.hash);
  });
  if (typeof m.totalAmountWei !== 'string' || uint(m.totalAmountWei, 'totalAmountWei') !== total) throw new Error('totalAmountWei does not match the sum of entry amounts');
  if (typeof m.root !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(m.root)) throw new Error('root: expected 32-byte hex');
  const computed = merkleRoot(leaves);
  if (computed !== m.root.toLowerCase()) throw new Error(`Merkle root mismatch: computed ${computed}, manifest ${m.root}`);
  return { entries: leaves.length, totalAmountWei: total.toString(), root: computed };
}

// treeEntry validates the fixed task amount and registration-derived unlock before hashing.
function treeEntry(entry, index, t0, interval) {
  const at = `entries[${index}]`;
  if (entry === null || typeof entry !== 'object') throw new Error(`${at}: expected object`);
  const recipient = address(entry.recipient, `${at}.recipient`).toLowerCase();
  const groupId = uint(entry.groupId, `${at}.groupId`);
  if (groupId < 1n || groupId > 3n) throw new Error(`${at}: groupId must be task 1, 2 or 3`);
  const amount = (groupId === 3n ? 200n : 100n) * WEI_PER_LLC;
  if (typeof entry.amountWei !== 'string' || uint(entry.amountWei, `${at}.amountWei`) !== amount) throw new Error(`${at}: amountWei does not match groupId`);
  const registrationNo = uint(entry.registrationNo, `${at}.registrationNo`);
  if (registrationNo < 1n || registrationNo > MAX_REGISTRATION) throw new Error(`${at}: registrationNo out of range`);
  const cohort = (registrationNo - 1n) / COHORT_SIZE + 1n;
  if (uint(entry.cohort, `${at}.cohort`) !== cohort) throw new Error(`${at}: cohort does not match registrationNo`);
  const unlockAt = uint(entry.unlockAt, `${at}.unlockAt`);
  if (unlockAt !== t0 + interval * cohort) throw new Error(`${at}: unlockAt does not match cohort schedule`);
  const encoded = Buffer.concat([Buffer.alloc(12), Buffer.from(recipient.slice(2), 'hex'), word(groupId), word(amount), word(unlockAt)]);
  return { recipient, groupId, registrationNo, cohort, unlockAt, amount, hash: keccak256(keccak256(encoded)) };
}

// treeIdentity includes all immutable public fields, not merely the leaf hash (which omits registration).
function treeIdentity(entry) {
  return [entry.recipient.toLowerCase(), String(entry.registrationNo), String(entry.cohort), String(entry.groupId), entry.amountWei, String(entry.unlockAt)].join(':');
}

// buildOrderLess mirrors the backend leaf order: registrationNo, lowercase recipient, groupId.
function buildOrderLess(a, b) {
  if (a.registrationNo !== b.registrationNo) return a.registrationNo < b.registrationNo;
  if (a.recipient !== b.recipient) return a.recipient < b.recipient;
  return a.groupId < b.groupId;
}

// verifyTree checks a complete v3 tree and optionally proves it only appends to its parent.
function verifyTree(m, previousManifest) {
  if ('contractVersion' in m) throw new Error('v3 does not accept contractVersion protocol branches');
  const version = uint(m.versionNo, 'versionNo');
  const rootVersion = uint(m.rootVersion, 'rootVersion');
  if (version === 0n || rootVersion === 0n) throw new Error('versionNo and rootVersion must be positive');
  const chainId = uint(m.chainId, 'chainId');
  if (chainId === 0n) throw new Error('chainId must be positive');
  address(m.contract, 'contract');
  address(m.token, 'token');
  if (typeof m.previousRoot !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(m.previousRoot)) throw new Error('previousRoot: expected 32-byte hex');
  if (rootVersion === 1n && !/^0x0{64}$/i.test(m.previousRoot)) throw new Error('first rootVersion requires zero previousRoot');
  if (rootVersion > 1n && /^0x0{64}$/i.test(m.previousRoot)) throw new Error('subsequent rootVersion requires previousRoot');
  const t0 = uint(m.effectiveOpenAt, 'effectiveOpenAt');
  const interval = uint(m.cohortIntervalSeconds, 'cohortIntervalSeconds');
  if (t0 === 0n || interval === 0n) throw new Error('effectiveOpenAt and cohortIntervalSeconds must be positive');
  if (!Array.isArray(m.entries) || m.entries.length === 0 || m.entries.length > Number(MAX_REGISTRATION * 3n)) throw new Error('Expected a nonempty bounded full tree');
  if (m.entryCount !== m.entries.length) throw new Error('entryCount does not match entries length');
  const identities = new Set();
  const walletSequences = new Map();
  const leaves = [];
  let previous = null;
  let total = 0n;
  for (const [index, entry] of m.entries.entries()) {
    const current = treeEntry(entry, index, t0, interval);
    const key = `${current.recipient}:${current.groupId}`;
    if (identities.has(key)) throw new Error(`entries[${index}]: duplicate recipient/group`);
    identities.add(key);
    if (walletSequences.has(current.recipient) && walletSequences.get(current.recipient) !== current.registrationNo) throw new Error(`entries[${index}]: wallet registration mismatch`);
    walletSequences.set(current.recipient, current.registrationNo);
    // Registration numbers restart per launch campaign and may repeat, so the lowercase recipient breaks ties.
    if (previous && !buildOrderLess(previous, current)) throw new Error(`entries[${index}]: entries are not in build order (registrationNo, recipient, groupId ascending)`);
    previous = current;
    total += current.amount;
    leaves.push(current.hash);
  }
  if (total > 419430400n * WEI_PER_LLC) throw new Error('tree exceeds cumulative reward cap');
  if (typeof m.totalAmountWei !== 'string' || uint(m.totalAmountWei, 'totalAmountWei') !== total) throw new Error('totalAmountWei does not match the sum of entry amounts');
  const root = merkleRoot(leaves);
  if (typeof m.root !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(m.root) || root !== m.root.toLowerCase()) throw new Error(`Merkle root mismatch: computed ${root}, manifest ${m.root}`);
  if (root === m.previousRoot.toLowerCase()) throw new Error('new root equals previousRoot');
  if (previousManifest !== undefined) {
    if (previousManifest.schema !== TREE_SCHEMA) throw new Error('previous manifest must be full-tree v3');
    verifyTree(previousManifest);
    if (String(previousManifest.chainId) !== String(m.chainId) || previousManifest.contract.toLowerCase() !== m.contract.toLowerCase() || previousManifest.token.toLowerCase() !== m.token.toLowerCase()) throw new Error('previous manifest deployment mismatch');
    if (uint(previousManifest.versionNo, 'previous.versionNo') >= version || uint(previousManifest.rootVersion, 'previous.rootVersion') + 1n !== rootVersion || previousManifest.root.toLowerCase() !== m.previousRoot.toLowerCase()) throw new Error('previous manifest version/root mismatch');
    if (uint(previousManifest.effectiveOpenAt, 'previous.effectiveOpenAt') !== t0 || uint(previousManifest.cohortIntervalSeconds, 'previous.cohortIntervalSeconds') !== interval) throw new Error('previous manifest schedule mismatch');
    const complete = new Set(m.entries.map(treeIdentity));
    for (const entry of previousManifest.entries) if (!complete.has(treeIdentity(entry))) throw new Error('previously published entry removed or modified');
    if (previousManifest.entries.length >= m.entries.length) throw new Error('version has no new leaves');
  }
  return { entries: leaves.length, totalAmountWei: total.toString(), root };
}

// verifyRPC compares the manifest with batchRoots(onchainBatchId) and groups(groupId).unlockAt at one block.
async function verifyRPC(m, url) {
  if (!/^https?:\/\//i.test(url)) throw new Error('RPC URL must use HTTP(S)');
  address(m.contract, 'contract');
  const tree = m.schema === TREE_SCHEMA;
  const batchId = tree ? 0n : uint(m.onchainBatchId, 'onchainBatchId');
  if (!tree && batchId === 0n) throw new Error('onchainBatchId is missing');
  let id = 0;
  async function rpc(method, params) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`RPC HTTP ${response.status}`);
    const body = await response.json();
    if (body.error || body.result === undefined) throw new Error(`RPC ${method} failed: ${JSON.stringify(body.error)}`);
    return body.result;
  }
  if (BigInt(await rpc('eth_chainId', [])) !== uint(m.chainId, 'chainId')) throw new Error('RPC chain ID does not match the manifest');
  const block = await rpc('eth_blockNumber', []);
  async function call(signature, arg, words) {
    const selector = keccak256(Buffer.from(signature)).subarray(0, 4).toString('hex');
    const value = await rpc('eth_call', [{ to: m.contract, data: '0x' + selector + (arg === null ? '' : word(arg).toString('hex')) }, block]);
    if (typeof value !== 'string' || !new RegExp(`^0x[0-9a-fA-F]{${words * 64}}$`).test(value)) throw new Error(`Malformed ABI result for ${signature}`);
    return value.toLowerCase();
  }
  if (tree) {
    if ((await call('merkleRoot()', null, 1)) !== m.root.toLowerCase()) throw new Error('On-chain merkleRoot does not match the manifest root');
    if ((await call('previousRoot()', null, 1)) !== m.previousRoot.toLowerCase()) throw new Error('On-chain previousRoot does not match the manifest');
    if (BigInt(await call('rootVersion()', null, 1)) !== uint(m.rootVersion, 'rootVersion')) throw new Error('On-chain rootVersion does not match the manifest');
  } else if ((await call('batchRoots(uint256)', batchId, 1)) !== m.root.toLowerCase()) throw new Error('On-chain batchRoots does not match the manifest root');
  const unlocks = new Map();
  for (const [index, entry] of m.entries.entries()) {
    const groupId = tree ? (uint(entry.registrationNo, `entries[${index}].registrationNo`) - 1n) / COHORT_SIZE + 1n : uint(entry.groupId, `entries[${index}].groupId`);
    if (!unlocks.has(groupId)) {
      // groups(uint256) returns (budget, unlockAt, allocated, paid); unlockAt is the second word.
      const tuple = await call(tree ? 'unlockFor(uint256)' : 'groups(uint256)', groupId, tree ? 1 : 4);
      unlocks.set(groupId, BigInt(tree ? tuple : '0x' + tuple.slice(66, 130)));
    }
    if (unlocks.get(groupId) !== uint(entry.unlockAt, `entries[${index}].unlockAt`)) throw new Error(`On-chain group ${groupId} unlockAt does not match entries[${index}]`);
  }
  return { block, groups: unlocks.size };
}

// main is the CLI entry point; any failure exits with a non-zero code.
async function main(args) {
  const options = {};
  if (!args.length || args.length % 2 !== 1) throw new Error('Usage: node verify.js <manifest.json> [--previous <manifest.json>] [--rpc <url>]');
  for (let i = 1; i < args.length; i += 2) {
    if (!['--rpc', '--previous'].includes(args[i]) || options[args[i]] !== undefined) throw new Error('Invalid or duplicate option');
    options[args[i]] = args[i + 1];
  }
  const manifest = JSON.parse(fs.readFileSync(args[0], 'utf8').replace(/^\uFEFF/, ''));
  const previous = options['--previous'] === undefined ? undefined : JSON.parse(fs.readFileSync(options['--previous'], 'utf8').replace(/^\uFEFF/, ''));
  if (previous !== undefined && manifest.schema !== TREE_SCHEMA) throw new Error('--previous requires full-tree v3');
  const result = verify(manifest, previous);
  let suffix = '';
  if (options['--rpc'] !== undefined) {
    const chain = await verifyRPC(manifest, options['--rpc']);
    suffix = `; on-chain root and ${chain.groups} group unlock time(s) match at block ${BigInt(chain.block)}`;
  }
  console.log(`OK: ${result.entries} entries, total ${result.totalAmountWei} wei, root ${result.root}${suffix}`);
}

selfCheck();

module.exports = { keccak256, checksumAddress, rewardFor, merkleRoot, verify, verifyRPC, main };

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Verification failed: ${error.message}`);
    process.exitCode = 1;
  });
}
