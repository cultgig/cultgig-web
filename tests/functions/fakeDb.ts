import type { Database, DbRow } from "../../functions/cultgig-api/src/db";

class FakeDbError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

export class FakeDb implements Database {
  private readonly rows = new Map<string, DbRow>();

  seed(tableId: string, rowId: string, data: Record<string, unknown>): void {
    this.rows.set(this.rowKey(tableId, rowId), { $id: rowId, ...data } as DbRow);
  }

  async getRow(tableId: string, rowId: string): Promise<DbRow> {
    const row = this.rows.get(this.rowKey(tableId, rowId));
    if (!row) throw new FakeDbError(404, "Row not found");
    return { ...row };
  }

  async createRow(tableId: string, rowId: string, data: Record<string, unknown>): Promise<DbRow> {
    const key = this.rowKey(tableId, rowId);
    if (this.rows.has(key)) throw new FakeDbError(409, "Row already exists");
    this.seed(tableId, rowId, data);
    return this.getRow(tableId, rowId);
  }

  async updateRow(tableId: string, rowId: string, data: Record<string, unknown>): Promise<DbRow> {
    const key = this.rowKey(tableId, rowId);
    const row = this.rows.get(key);
    if (!row) throw new FakeDbError(404, "Row not found");
    this.rows.set(key, { ...row, ...data });
    return this.getRow(tableId, rowId);
  }

  private rowKey(tableId: string, rowId: string): string {
    return `${tableId}:${rowId}`;
  }
}
