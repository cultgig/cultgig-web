import type { AppwriteUser, Database, DbRow, RowQuery } from "../../functions/cultgig-api/src/db";

class FakeDbError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

export class FakeDb implements Database {
  private readonly rows = new Map<string, DbRow>();
  private readonly authUsers = new Map<string, AppwriteUser>();

  seed(tableId: string, rowId: string, data: Record<string, unknown>): void {
    this.rows.set(this.rowKey(tableId, rowId), { $id: rowId, ...data } as DbRow);
  }

  seedAuthUser(userId: string, user: AppwriteUser): void {
    this.authUsers.set(userId, user);
  }

  async getRow(tableId: string, rowId: string): Promise<DbRow> {
    const row = this.rows.get(this.rowKey(tableId, rowId));
    if (!row) throw new FakeDbError(404, "Row not found");
    return { ...row };
  }

  async listRows(tableId: string, query: RowQuery = {}): Promise<DbRow[]> {
    const tablePrefix = `${tableId}:`;
    let rows = [...this.rows.entries()]
      .filter(([key]) => key.startsWith(tablePrefix))
      .map(([, row]) => row);
    rows = rows.filter((row) => {
      return (query.equal ?? []).every(({ attribute, values }) => values.some((value) =>
        attribute === "$id" ? row.$id === value : row[attribute] === value,
      )) && (query.isNotNull ?? []).every((attribute) => row[attribute] !== null && row[attribute] !== undefined);
    });
    if (query.orderDesc) {
      rows.sort((a, b) => String(b[query.orderDesc!] ?? "").localeCompare(String(a[query.orderDesc!] ?? "")));
    }
    return rows.slice(0, query.limit ?? 5_000).map((row) => ({ ...row }));
  }

  async getAppwriteUser(userId: string): Promise<AppwriteUser> {
    const user = this.authUsers.get(userId);
    if (!user) throw new FakeDbError(404, "User not found");
    return { ...user };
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
