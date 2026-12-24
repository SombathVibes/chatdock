import { Global, Module } from '@nestjs/common';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { attachDatabasePool } from '@vercel/functions';
import pg from 'pg';
import { isServerless } from '../common/background.js';
import * as schema from './schema.js';

export const DB = Symbol('DB');
export type Db = NodePgDatabase<typeof schema>;

@Global()
@Module({
  providers: [
    {
      provide: DB,
      useFactory: (): Db => {
        const pool = new pg.Pool({
          connectionString: process.env.DATABASE_URL,
          max: Number(process.env.DB_POOL_SIZE ?? (isServerless() ? 5 : 20)),
          idleTimeoutMillis: isServerless() ? 5_000 : 30_000,
        });
        // Closes idle connections before Vercel pauses the function.
        if (isServerless()) attachDatabasePool(pool);
        return drizzle(pool, { schema });
      },
    },
  ],
  exports: [DB],
})
export class DbModule {}
