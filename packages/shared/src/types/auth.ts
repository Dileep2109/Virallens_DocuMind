export type AuthCredentials = {
  email: string;
  password: string;
};

export type PublicUser = {
  id: string;
  email: string;
  createdAt: string;
};

export type AuthUserResponse = {
  user: PublicUser;
};
