import { ProblemError } from "../middleware/error.handler";
import { ServiceError, userService } from "../services/user.service";
import { Request, Response, NextFunction } from "express";



class UserController {
  async getUser(req: Request, res: Response, next: NextFunction) {
    try {
      const { id:userId } = req.params as { id: string };
      const allUsers = await userService.getUser(userId);

      res.json(allUsers);
    } catch (err) {

      if (err instanceof ServiceError) {
        return next(
          new ProblemError({
            type: 'https://example.com',
            title: 'User Not Found',
            status: err.status,
            detail: err.message,
            instance: req.originalUrl,
          })
        );
      }

      return next(err);
    }
  }


  async getUsers (req: Request, res: Response, next: NextFunction) {
    try {
      const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
      const offset = (page - 1) * limit;

      const [users, totalItems] = await Promise.all([
        userService.getUsers()
        userService.getUserCount()
      ]);

      const totalPages = Math.ceil(totalItems / limit);
      const baseUrl = `${req.protocol}://${req.get('host')}${req.baseUrl}${req.path}`;

      // 3. Return consistent envelope
      res.status(200).json({
        data: users,
        meta: {
          currentPage: page,
          perPage: limit,
          totalItems,
          totalPages,
          hasNext: page < totalPages,
          hasPrevious: page > 1
        },
        links: {
          self: `${baseUrl}?page=${page}&limit=${limit}`,
          first: `${baseUrl}?page=1&limit=${limit}`,
          prev: page > 1 ? `${baseUrl}?page=${page - 1}&limit=${limit}` : null,
          next: page < totalPages ? `${baseUrl}?page=${page + 1}&limit=${limit}` : null,
          last: totalPages > 0 ? `${baseUrl}?page=${totalPages}&limit=${limit}` : null
        }
      });

    } catch (err) {
      if (err instanceof ServiceError) {
        return next(
          new ProblemError({
            type: 'https://example.com',
            title: 'Users Not Found',
            status: err.status,
            detail: err.message,
            instance: req.originalUrl,
          })
        );
      }

      return next(err);
    }
  }

  async createUser (req: Request, res: Response, next: NextFunction) {
    try {
      const { name } = req.body;

      await userService.createUser({name})
      res.sendStatus(201);
    } catch (err) {
      if (err instanceof ServiceError) {
        return next(
          new ProblemError({
            type: 'https://example.com',
            title: 'Failed to Create User',
            status: err.status,
            detail: err.message,
            instance: req.originalUrl,
          })
        );
      }

      return next(err);
    }

  }
}

export const userController = new UserController();