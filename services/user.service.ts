import { userRepository } from '../db/repository/user.repo';

export class ServiceError extends Error {
  status: number;

  constructor(message: string, status: number = 500) {
    super(message);
    this.name = 'ServiceError';
    this.status = status;
  }
}

class UserService {
  async getUser (id: string) {
    try {
      const user = await userRepository.getUserById(id);

      return user;
    } catch (err: any) {
      throw new ServiceError(`Failed to get user with id ${id}: ${err.message}`, 404);
    }
  }

  async getUsers({}) {
    try {
      const allUsers = await userRepository.getUsers({});

      return allUsers;
    } catch (err: any) {
      throw new ServiceError(`Failed to get users: ${err.message}`, 500);
    }
  }

  async createUser({
    name
  }: {
    name: string
  }) {
    try {
      const user = await userRepository.createUser({ name });
      return user;
    } catch (err: any) {
      throw new ServiceError(`Failed to create user: ${err.message}`, 500);
    }
  }

  async getUserCount() {
    try {
      const count = await userRepository.getUserCount();
      return count;
    } catch (err: any) {
      throw new ServiceError(`Failed to get user count: ${err.message}`, 500);
    }
  }
}


export const userService = new UserService();