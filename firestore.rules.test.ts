// Security verification suite for the Dirty Dozen attack payloads documented in security_spec.md
// Evaluates expected PERMISSION_DENIED outcomes against firestore.rules.

export interface DirtyDozenScenario {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expectedOutcome: 'PERMISSION_DENIED';
  rationale: string;
}

export const DIRTY_DOZEN_SCENARIOS: DirtyDozenScenario[] = [
  {
    id: 1,
    name: 'Unauthenticated Read on /users/{uid}',
    collection: 'users',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'request.auth == null fails isVerifiedUser().',
  },
  {
    id: 2,
    name: 'Self-Assigned Admin Escalation on Create',
    collection: 'users',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'Non-bootstrapped user attempting role: "Admin" fails (incoming().role == "Designer" || isBootstrappedAdmin()).',
  },
  {
    id: 3,
    name: 'Role Mutation on User Update',
    collection: 'users',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'Designer updating own role fails incoming().role == existing().role and affectedKeys().hasOnly().',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on /users/{uid}',
    collection: 'users',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'Ghost key isSuperUser fails data.keys().hasOnly(...) inside isValidUserProfile().',
  },
  {
    id: 5,
    name: 'Unverified Email Spoof Attack',
    collection: 'users',
    operation: 'list',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'email == admin with email_verified == false fails isVerifiedUser().',
  },
  {
    id: 6,
    name: 'Cross-User PII Read on /users',
    collection: 'users',
    operation: 'get',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'Non-admin User A reading User B fails (request.auth.uid == userId || isAdmin()).',
  },
  {
    id: 7,
    name: 'Identity Spoofing on Assessment Create',
    collection: 'assessments',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'ownerUid != request.auth.uid fails ownerUid integrity check.',
  },
  {
    id: 8,
    name: 'Backdated Timestamp on LoginEvent',
    collection: 'loginEvents',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'Client timestamp != request.time fails incoming().loggedInAt == request.time.',
  },
  {
    id: 9,
    name: 'ID Poisoning (>128 chars or invalid chars)',
    collection: 'assessments',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'isValidId(assessmentId) blocks oversized or malformed document IDs.',
  },
  {
    id: 10,
    name: 'Needs Array Overflow (>4 items)',
    collection: 'assessments',
    operation: 'create',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'isValidNeedsList() enforces size <= 4 and strict allowlist.',
  },
  {
    id: 11,
    name: 'Terminal Paid State Bypass by Designer',
    collection: 'assessments',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'existing().status != "Paid" locks terminal Paid records for non-admins.',
  },
  {
    id: 12,
    name: 'Audit Log Tampering on /loginEvents',
    collection: 'loginEvents',
    operation: 'update',
    expectedOutcome: 'PERMISSION_DENIED',
    rationale: 'allow update, delete: if false enforces append-only audit log.',
  },
];
