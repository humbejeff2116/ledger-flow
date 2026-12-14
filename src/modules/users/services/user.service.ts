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
  async getUser(id: string) {
    let user;
    try {
      user = await userRepository.getUserById(id);
    } catch (err: any) {
      throw new ServiceError(`Failed to get user with id ${id}: ${err.message}`, 500);
    }

    if (!user) {
      throw new ServiceError(`User with id ${id} not found`, 404);
    }

    return user;
  }

  async getUsers({ limit, offset }: { limit: number; offset: number }) {
    try {
      return await userRepository.getUsers({ limit, offset });
    } catch (err: any) {
      throw new ServiceError(`Failed to get users: ${err.message}`, 500);
    }
  }

  async createUser({ name }: { name: string }) {
    try {
      return await userRepository.createUser({ name });
    } catch (err: any) {
      throw new ServiceError(`Failed to create user: ${err.message}`, 500);
    }
  }

  async getUserCount() {
    try {
      return await userRepository.getUserCount();
    } catch (err: any) {
      throw new ServiceError(`Failed to get user count: ${err.message}`, 500);
    }
  }
}

export const userService = new UserService();