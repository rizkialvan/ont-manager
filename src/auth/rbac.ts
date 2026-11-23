export type Role = "admin" | "technician" | "operator" | "viewer";

export const PERMISSIONS = [
  "ont.read",
  "wifi.read",
  "wifi.write",
  "reboot",
  "task.read",
  "customer.read",
  "customer.write",
  "audit.read",
  "settings.read",
  "settings.write",
  "users.manage",
  "traffic.read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  admin: [...PERMISSIONS],
  technician: [
    "ont.read",
    "wifi.read",
    "wifi.write",
    "reboot",
    "task.read",
    "customer.read",
    "customer.write",
    "traffic.read",
    "settings.read",
  ],
  viewer: ["ont.read", "wifi.read", "traffic.read", "task.read", "customer.read"],
  // Operator: hanya operasi lapangan pada ONT yang di-assign — ganti SSID dan reboot.
  operator: ["ont.read", "wifi.read", "wifi.write", "reboot", "task.read", "traffic.read"],
};

export function permissionsFor(role: Role): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function can(role: Role, permission: Permission): boolean {
  return permissionsFor(role).includes(permission);
}

export function assertCan(role: Role, permission: Permission): void {
  if (!can(role, permission)) {
    const err = new Error(`Peran ${role} tidak memiliki izin ${permission}`) as Error & { statusCode?: number; code?: string };
    err.statusCode = 403;
    err.code = "forbidden";
    throw err;
  }
}
