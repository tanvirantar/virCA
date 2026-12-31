import { VirError, generateId } from '@virca/core';
import type { RecordStore } from '@virca/persistence';

export type OrgLifecycleStatus =
  | 'planned'
  | 'active'
  | 'paused'
  | 'retiring'
  | 'archived';

export const ORG_LIFECYCLE_STATUSES: readonly OrgLifecycleStatus[] = Object.freeze([
  'planned', 'active', 'paused', 'retiring', 'archived',
]);

export type OrgTier =
  | 'USER'
  | 'CEO'
  | 'COO'
  | 'DEPARTMENT'
  | 'DH'
  | 'UNIT'
  | 'UL'
  | 'TEAM'
  | 'TL'
  | 'WORKER';

export const ORG_TIERS: readonly OrgTier[] = [
  'USER', 'CEO', 'COO', 'DEPARTMENT', 'DH', 'UNIT', 'UL', 'TEAM', 'TL', 'WORKER',
];

const PARENT_TIER: Record<OrgTier, OrgTier | null> = {
  USER: null,
  CEO: 'USER',
  COO: 'CEO',
  DEPARTMENT: 'COO',
  DH: 'DEPARTMENT',
  UNIT: 'DH',
  UL: 'UNIT',
  TEAM: 'UL',
  TL: 'TEAM',
  WORKER: 'TL',
};

export const CANONICAL_DEPARTMENTS: readonly string[] = Object.freeze([
  'Models', 'Engineering', 'Research', 'Data', 'Integration', 'Creative', 'Quality', 'Security', 'Infrastructure', 'Experience',
]);

export interface OrgNode {
  id: string;
  tier: OrgTier;
  name: string;
  parentId?: string;
  departmentId?: string;
  status: OrgLifecycleStatus;
}

export interface OrgRegistry {
  register(input: { tier: OrgTier; name: string; parentId?: string; departmentId?: string; status?: OrgLifecycleStatus }): OrgNode;
  get(id: string): OrgNode | undefined;
  children(id: string): OrgNode[];
  list(): OrgNode[];
  path(id: string): OrgTier[];
  validate(): void;
  setStatus(id: string, status: OrgLifecycleStatus): OrgNode;
}

function fail(message: string): never {
  throw new VirError(message, { code: 'ORG_ERROR', category: 'validation', retryable: false });
}

function isCanonicalDepartment(name: string): boolean {
  return CANONICAL_DEPARTMENTS.includes(name);
}

export function createOrgRegistry(options: { store: RecordStore }): OrgRegistry {
  const store = options.store;
  const collection = 'org';

  function clone<T>(v: T): T {
    return structuredClone(v);
  }

  function ancestorDepartmentId(node: OrgNode, nodes: OrgNode[]): string | undefined {
    let cur: OrgNode | undefined = node;
    const seen = new Set<string>();
    while (cur && cur.tier !== 'DEPARTMENT') {
      if (cur.parentId === undefined) return undefined;
      if (seen.has(cur.id)) return undefined;
      seen.add(cur.id);
      cur = nodes.find((n) => n.id === cur!.parentId);
    }
    return cur?.id;
  }

  function normalizeNode(raw: unknown): OrgNode {
    const node = clone(raw as OrgNode);
    if (!ORG_LIFECYCLE_STATUSES.includes(node.status as OrgLifecycleStatus)) {
      node.status = 'active';
    }
    return node;
  }

  function all(): OrgNode[] {
    return store.list(collection).map((r) => normalizeNode(r));
  }

  function get(id: string): OrgNode | undefined {
    const raw = store.get(collection, id);
    if (raw === undefined) return undefined;
    return normalizeNode(raw);
  }

  const registry: OrgRegistry = {
    register(input) {
      const tier = input.tier;
      if (!ORG_TIERS.includes(tier)) fail(`Unknown tier: ${tier}`);
      if (typeof input.name !== 'string' || input.name.trim().length === 0) fail('name must be non-blank');
      const status: OrgLifecycleStatus = input.status ?? 'active';
      if (!ORG_LIFECYCLE_STATUSES.includes(status)) fail(`Unknown status: ${status}`);
      // duplicate id? generate id; check name uniqueness? check generated id collision
      const existing = all();
      // second USER / CEO
      if (tier === 'USER' && existing.some((n) => n.tier === 'USER')) {
        fail('A second USER is not allowed');
      }
      if (tier === 'CEO' && existing.some((n) => n.tier === 'CEO')) {
        fail('A second CEO is not allowed');
      }
      // department name canonical
      if (tier === 'DEPARTMENT' && !isCanonicalDepartment(input.name)) {
        fail(`Non-canonical department: ${input.name}`);
      }
      // parent id self
      if (input.parentId !== undefined && input.parentId === '__self__') {
        // placeholder; handled below
      }
      if (input.parentId !== undefined) {
        // cycle: parentId equals new id not possible since id generated; but reject if equals placeholder
      }

      // determine parent
      let parent: OrgNode | undefined;
      if (tier === 'USER') {
        if (input.parentId !== undefined) fail('USER must have no parent');
      } else {
        if (!input.parentId) fail(`${tier} requires a parentId`);
        parent = get(input.parentId);
        if (!parent) fail(`Parent not found: ${input.parentId}`);
        if (['paused', 'retiring', 'archived'].includes(parent.status)) {
          fail(`Cannot assign under a ${parent.status} entity: ${parent.id}`);
        }
        const expectedParentTier = PARENT_TIER[tier];
        if (parent.tier !== expectedParentTier) {
          fail(`Wrong parent tier: ${tier} requires parent ${expectedParentTier}, got ${parent.tier}`);
        }
      }

      // departmentId validation for DH and below
      const needsDept = ['DH', 'UNIT', 'UL', 'TEAM', 'TL', 'WORKER'].includes(tier);
      if (needsDept) {
        if (!input.departmentId) fail(`${tier} requires departmentId`);
        let expectedDept: string | undefined;
        if (tier === 'DH') {
          expectedDept = parent?.id;
        } else {
          expectedDept = ancestorDepartmentId(parent!, existing);
        }
        if (input.departmentId !== expectedDept) {
          fail(`Cross-department placement: ${tier} departmentId ${input.departmentId} does not match ancestor department ${expectedDept}`);
        }
      }

      // parentId equals new id check (cycle by construction) - if someone passes parentId equal to generated? impossible; but check name? skip.

      const prefix = tier === 'DEPARTMENT' ? 'dept' : tier === 'UNIT' ? 'unit' : tier === 'TEAM' ? 'team' : 'res';
      const id = generateId(prefix as any);
      const node: OrgNode = {
        id,
        tier,
        name: input.name,
        status,
      };
      if (input.parentId !== undefined) node.parentId = input.parentId;
      if (input.departmentId !== undefined) node.departmentId = input.departmentId;
      // for DEPARTMENT, set departmentId to itself? not required
      store.put(collection, id, node);
      return clone(node);
    },
    get(id) {
      return get(id);
    },
    children(id) {
      return all().filter((n) => n.parentId === id);
    },
    list() {
      return all();
    },
    path(id) {
      const nodes = all();
      const result: OrgTier[] = [];
      let cur = nodes.find((n) => n.id === id);
      const seen = new Set<string>();
      while (cur) {
        if (seen.has(cur.id)) break;
        seen.add(cur.id);
        result.unshift(cur.tier);
        if (!cur.parentId) break;
        cur = nodes.find((n) => n.id === cur!.parentId);
      }
      return result;
    },
    validate() {
      const nodes = all();
      // unique ids already (store keys)
      // exactly one USER and one CEO
      const users = nodes.filter((n) => n.tier === 'USER');
      const ceos = nodes.filter((n) => n.tier === 'CEO');
      if (users.length !== 1) fail(`Expected exactly one USER, found ${users.length}`);
      if (ceos.length !== 1) fail(`Expected exactly one CEO, found ${ceos.length}`);
      // parent tier checks and department consistency
      for (const n of nodes) {
        if (!ORG_LIFECYCLE_STATUSES.includes(n.status)) {
          fail(`Unknown status for ${n.tier}: ${n.status}`);
        }
        if (n.tier === 'USER') {
          if (n.parentId !== undefined) fail(`USER must have no parent`);
          continue;
        }
        if (!n.parentId) fail(`${n.tier} missing parent`);
        const parent = nodes.find((p) => p.id === n.parentId);
        if (!parent) fail(`Parent not found for ${n.tier}`);
        if (parent.tier !== PARENT_TIER[n.tier]) {
          fail(`Wrong parent tier: ${n.tier} requires ${PARENT_TIER[n.tier]}, got ${parent.tier}`);
        }
        if (n.parentId === n.id) fail('Self parent (cycle)');
        // department consistency
        const needsDept = ['DH', 'UNIT', 'UL', 'TEAM', 'TL', 'WORKER'].includes(n.tier);
        if (needsDept) {
          const expected = n.tier === 'DH' ? parent.id : ancestorDepartmentId(parent, nodes);
          if (n.departmentId !== expected) {
            fail(`Cross-department placement for ${n.tier}`);
          }
        }
        if (n.tier === 'DEPARTMENT' && !CANONICAL_DEPARTMENTS.includes(n.name)) {
          fail(`Non-canonical department: ${n.name}`);
        }
      }
      // cycle check
      for (const n of nodes) {
        const seen = new Set<string>();
        let cur: OrgNode | undefined = n;
        while (cur?.parentId) {
          if (seen.has(cur.id)) fail('Cycle detected');
          seen.add(cur.id);
          cur = nodes.find((p) => p.id === cur!.parentId);
          if (!cur) break;
        }
      }
    },
    setStatus(id: string, status: OrgLifecycleStatus): OrgNode {
      if (!ORG_LIFECYCLE_STATUSES.includes(status)) fail(`Unknown status: ${status}`);
      const node = get(id);
      if (!node) fail(`Org node not found: ${id}`);
      node.status = status;
      store.put(collection, id, node, { replace: true });
      return clone(node);
    },
  };

  return registry;
}