import { asc, eq, sql } from 'drizzle-orm';
import { NewUser, users } from '../schemas';
import { executeQuery } from '../../../db/client';

export const userRepository = {
  async createUser(userData: NewUser) {
    const result = await executeQuery(
      (client) => client.insert(users).values(userData).returning(),
      false
    );

    return result[0];
  },

  async getUserById(id: string) {
    const result = await executeQuery(
      (client) => client.select().from(users).where(eq(users.id, id)),
      true
    );

    return result[0] ?? null;
  },

  async getUsers({ limit, offset }: { limit: number; offset: number }) {
    const result = await executeQuery(
      (client) =>
        client
          .select()
          .from(users)
          .orderBy(asc(users.id))
          .limit(limit)
          .offset(offset),
      true
    );

    return result;
  },

  async getUserCount() {
    const result = await executeQuery(
      (client) => client.select({ count: sql<number>`COUNT(*)` }).from(users),
      true
    );

    return Number(result[0]?.count ?? 0);
  },
};