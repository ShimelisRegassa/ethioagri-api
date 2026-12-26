import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { Pool, PoolClient } from 'pg';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

function resolveRepoRoot(): string {
  const candidates = [
    path.resolve(process.cwd(), '../..'),
    path.resolve(process.cwd()),
    path.resolve(__dirname, '../../../..'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'database', 'migrations'))) {
      return dir;
    }
  }
  return path.resolve(process.cwd(), '../..');
}

@Injectable()
export class DbService implements DbExecutor, OnModuleInit, OnModuleDestroy {
  private pool: Pool | null = null;
  private pglite: PGlite | null = null;
  private initialized = false;
  public readonly mode: 'postgres' | 'pglite';

  constructor(@Optional() @Inject('DB_DATA_DIR') private readonly dataDirOverride?: string) {
    this.mode = process.env.DATABASE_URL ? 'postgres' : 'pglite';
  }

  async onModuleInit() {
    await this.init();
  }

  async init() {
    if (this.initialized) return;

    if (process.env.DATABASE_URL) {
      this.pool = new Pool({ connectionString: process.env.DATABASE_URL });
      await this.pool.query('SELECT 1');
    } else {
      const target =
        this.dataDirOverride ??
        process.env.PGLITE_DATA_DIR ??
        path.resolve(process.cwd(), '.data/pgdata');
      if (target !== 'memory://') {
        fs.mkdirSync(target, { recursive: true });
      }
      this.pglite = new PGlite(target);
      await this.pglite.waitReady;
    }

    this.initialized = true;
    await this.runMigrationsAndBaseSeed();
  }

  async onModuleDestroy() {
    if (this.pool) await this.pool.end();
    if (this.pglite) await this.pglite.close();
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    await this.init();
    if (this.pool) {
      const res = await this.pool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
    }
    const res = await this.pglite!.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    await this.init();
    if (this.pool) {
      await this.pool.query(sql);
      return;
    }
    await this.pglite!.exec(sql);
  }

  async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
    await this.init();
    if (this.pool) {
      const client: PoolClient = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const exec: DbExecutor = {
          query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
            const res = await client.query(sql, params);
            return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
          },
        };
        const result = await fn(exec);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    return await this.pglite!.transaction(async (pgTx) => {
      const exec: DbExecutor = {
        query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const res = await pgTx.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
        },
      };
      return fn(exec);
    });
  }

  private async runMigrationsAndBaseSeed() {
    const root = resolveRepoRoot();
    const migrationsDir = path.join(root, 'database', 'migrations');
    const seedsDir = path.join(root, 'database', 'seeds');

    let applied = new Set<string>();
    try {
      const rows = this.pool
        ? (await this.pool.query<{ version: string }>(`SELECT version FROM schema_migrations`)).rows
        : (await this.pglite!.query<{ version: string }>(`SELECT version FROM schema_migrations`)).rows;
      applied = new Set(rows.map((r) => r.version));
    } catch {
      // Fresh database before 001_initial_schema.sql creates schema_migrations
    }

    const migrationFiles = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of migrationFiles) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await this.execRaw(sql);
      await this.queryRaw(
        `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
        [file],
      );
    }

    const seedFiles = fs
      .readdirSync(seedsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of seedFiles) {
      const sql = fs.readFileSync(path.join(seedsDir, file), 'utf8');
      await this.execRaw(sql);
    }
  }

  private async execRaw(sql: string) {
    if (this.pool) {
      await this.pool.query(sql);
    } else {
      await this.pglite!.exec(sql);
    }
  }

  private async queryRaw(sql: string, params: unknown[] = []) {
    if (this.pool) {
      await this.pool.query(sql, params);
    } else {
      await this.pglite!.query(sql, params);
    }
  }
}
