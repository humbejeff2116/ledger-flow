import { Router } from 'express';
import { userController } from "../controllers/user.controller";

export const userRouter = Router();

userRouter.post('/users', userController.createUser);
userRouter.get('/user', userController.getUser);
userRouter.get('/users', userController.getUsers);
