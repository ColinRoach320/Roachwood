export type VersionCheck =
  | { ok: true }
  | { ok: false; status: 400 | 409; code: "version_required" | "version_conflict" };

/**
 * Optimistic concurrency. Callers pass the version the client last
 * read. A missing version is a 400; a stale version is a 409.
 */
export function checkVersion(
  current: number,
  expected: unknown,
): VersionCheck {
  if (typeof expected !== "number" || !Number.isInteger(expected)) {
    return { ok: false, status: 400, code: "version_required" };
  }
  if (expected !== current) {
    return { ok: false, status: 409, code: "version_conflict" };
  }
  return { ok: true };
}

export interface BatchLine {
  id: string;
  version: number;
  description: string;
  kind: string;
  quantity: number;
  unitPriceCents: number;
  taxable: boolean;
}

export type LineOp =
  | {
      op: "add";
      description: string;
      kind: string;
      quantity: number;
      unitPriceCents: number;
      taxable?: boolean;
      id?: string;
    }
  | {
      op: "update";
      id: string;
      version: number;
      description?: string;
      kind?: string;
      quantity?: number;
      unitPriceCents?: number;
      taxable?: boolean;
    }
  | { op: "remove"; id: string; version: number };

export type BatchResult =
  | { ok: true; lines: BatchLine[] }
  | {
      ok: false;
      status: 400 | 409;
      code: string;
      message: string;
      fields?: Record<string, string>;
    };

/**
 * Apply add/update/remove against an in-memory line list.
 * `projectVersion` is checked before any op. Each update/remove also
 * checks that line's own version. Nothing is mutated on failure.
 */
export function applyLineOps(
  lines: BatchLine[],
  projectVersion: number,
  expectedProjectVersion: unknown,
  ops: LineOp[],
  newId: () => string = () => crypto.randomUUID(),
): BatchResult {
  const project = checkVersion(projectVersion, expectedProjectVersion);
  if (!project.ok) {
    return {
      ok: false,
      status: project.status,
      code: project.code,
      message:
        project.code === "version_required"
          ? "Send the project version you last read."
          : "Project was updated by someone else. Reload and try again.",
    };
  }
  if (!Array.isArray(ops) || ops.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_body",
      message: "Send at least one line-item operation.",
    };
  }

  const next = lines.map((line) => ({ ...line }));
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    const field = `ops[${i}]`;
    if (op.op === "add") {
      if (!op.description?.trim()) {
        return {
          ok: false,
          status: 400,
          code: "invalid_body",
          message: "Added lines need a description.",
          fields: { [field]: "Description is required." },
        };
      }
      if (!Number.isFinite(op.quantity) || op.quantity <= 0) {
        return {
          ok: false,
          status: 400,
          code: "invalid_body",
          message: "Quantity must be greater than zero.",
          fields: { [field]: "Quantity must be greater than zero." },
        };
      }
      if (!Number.isSafeInteger(op.unitPriceCents)) {
        return {
          ok: false,
          status: 400,
          code: "invalid_body",
          message: "Unit price must be integer cents.",
          fields: { [field]: "Unit price must be integer cents." },
        };
      }
      next.push({
        id: op.id ?? newId(),
        version: 1,
        description: op.description.trim(),
        kind: op.kind,
        quantity: op.quantity,
        unitPriceCents: op.unitPriceCents,
        taxable: op.taxable ?? true,
      });
      continue;
    }

    const idx = next.findIndex((line) => line.id === op.id);
    if (idx < 0) {
      return {
        ok: false,
        status: 400,
        code: "not_found",
        message: "Line item was not found on this project.",
        fields: { [field]: "Unknown line id." },
      };
    }
    const lineCheck = checkVersion(next[idx].version, op.version);
    if (!lineCheck.ok) {
      return {
        ok: false,
        status: lineCheck.status,
        code: lineCheck.code,
        message:
          lineCheck.code === "version_required"
            ? "Each update or remove must include the line version."
            : "A line item changed. Reload and try again.",
        fields: { [field]: lineCheck.code },
      };
    }
    if (op.op === "remove") {
      next.splice(idx, 1);
      continue;
    }
    const updated = { ...next[idx], version: next[idx].version + 1 };
    if (op.description !== undefined) updated.description = op.description.trim();
    if (op.kind !== undefined) updated.kind = op.kind;
    if (op.quantity !== undefined) updated.quantity = op.quantity;
    if (op.unitPriceCents !== undefined) updated.unitPriceCents = op.unitPriceCents;
    if (op.taxable !== undefined) updated.taxable = op.taxable;
    if (!updated.description) {
      return {
        ok: false,
        status: 400,
        code: "invalid_body",
        message: "Description cannot be empty.",
        fields: { [field]: "Description cannot be empty." },
      };
    }
    next[idx] = updated;
  }
  return { ok: true, lines: next };
}
