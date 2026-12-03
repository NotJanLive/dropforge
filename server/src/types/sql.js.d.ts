declare module "sql.js" {
  export interface Database {
    run(sql: string, params?: (string | number | null)[]): void;
    export(): Uint8Array;
    prepare(sql: string): Statement;
  }

  export interface Statement {
    bind(params?: (string | number | null)[]): boolean;
    step(): boolean;
    getAsObject(): Record<string, unknown>;
    free(): boolean;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => Database;
  }

  export default function initSqlJs(config?: Record<string, unknown>): Promise<SqlJsStatic>;
}
