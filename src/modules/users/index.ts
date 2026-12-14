// src/modules/users/index.ts
import { userService } from './services/user.service';
export { ServiceError } from './services/user.service';
export { userRouter } from './routes/user.route';


export const UsersModule = {
  getUserById: (id: string) => userService.getUser(id),
};