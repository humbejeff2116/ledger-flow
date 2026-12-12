import { eq, sql } from 'drizzle-orm';
import { db, executeQuery } from '../client';
import { NewUser, users } from '../schema';



export const userRepository = {
  async createUser(userData: NewUser) {
    const result = await executeQuery((client) => 
      client.insert(users).values(userData).returning()
    ); // Defaults to isRead = false

    return result[0];
  },

  async getUserById(id: string) {
    const result = await executeQuery((client) => 
      client.select().from(users).where(eq(users.id, id))
    );
    return result[0];
  },

  // TODO... paginate
  async getUsers({
    limit,
    offset,

  }: {
    limit: number,
    offset: number,
  }) {
    const result = await executeQuery((client) => 
      // client.select().from(users)
      client.select().from(users).limit(limit).offset(offset).orderBy()

    );
    return result;
  },

  async getUserCount() {
    const result = await executeQuery((client) => 
      client.select({  count: sql<number>`COUNT(*)`, }).from(users)
    );
    return Number(result[0].count);
  }
};