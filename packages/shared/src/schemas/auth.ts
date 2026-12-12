import { z } from "zod";

export const authCredentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(12).max(128),
});

export const publicUserSchema = z.object({
  id: z.string().min(1),
  email: z.email(),
  createdAt: z.string().min(1),
});

export const authUserResponseSchema = z.object({
  user: publicUserSchema,
});
