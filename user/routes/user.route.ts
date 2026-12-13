import { Router } from 'express';
import { userController } from '../controllers/user.controller';

export const userRouter = Router();

userRouter.post('/users', userController.createUser);
userRouter.get('/users', userController.getUsers);
userRouter.get('/users/:id', userController.getUser);