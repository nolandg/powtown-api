const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const validator = require('validator');
const { v4: uuid } = require('uuid');
const { MissingDataError, ResetTokenExpiredError, InvalidEmailError, UserNotFoundError, InvalidInviteTokenError, UserEmailExistsError, UserInviteNotAcceptedError, UserDeletedError, InvalidOldPasswordError, InvalidEmailConfirmToken, UserEmailUnconfirmedError } = require('./errors');

function getAuthRootUrl(ctx) {
  return `${ctx.settings.rootUrl}/authentication`;
}

function generateToken(user, ctx, httpOnly = false) {
  const obj = { userId: user.id, httpOnly };
  return jwt.sign(obj, `${ctx.graphqlAuthentication.secret}`);
}

function setAuthCookies(user, ctx) {
  const token = generateToken(user, ctx);
  const httpOnlyToken = generateToken(user, ctx, true);

  const cookieName = ctx.graphqlAuthentication.tokenCookieName;
  const httpOnlyCookieName = `${cookieName}_httpOnly`;

  const maxAge = ctx.graphqlAuthentication.loginTimeout || 1000 * 60 * 60 * 24 * 7;
  ctx.response.cookie(cookieName, token, { httpOnly: false, maxAge });
  // Adding the 2nd cookie allows user to logout without hitting the server
  ctx.response.cookie(httpOnlyCookieName, httpOnlyToken, { httpOnly: true, maxAge });

  return token;
}

function getHashedPassword(value) {
  return bcrypt.hash(value, 10);
}

function buildEmailMessage(data, ctx) {
  const { templateModel, ...messageData } = data;

  const message = {
    ...ctx.graphqlAuthentication.mailer.message,
    ...messageData,
    templateModel: {
      ...ctx.graphqlAuthentication.mailer.message.templateModel,
      ...templateModel,
    },
  };

  return message;
}

function sendEmail(data, ctx) {
  const message = buildEmailMessage(data, ctx);
  ctx.graphqlAuthentication.mailer.transport.sendMail(
    message,
    (error, info) => {
      if (error) {
        console.error('Error sending email: ', error);
      }
    },
  );
}

const mutations = {
  /**
   * Sign Up By Invite
   */
  async signupByInvite(parent, { data }, ctx, info) {
    // Important first check, because i.e. the `inviteToken` could be an empty string
    // and in that case the find query beneath would find any user with any given email,
    // allowing you to change the password of everybody.
    if (!data.inviteToken || !data.email) {
      throw new MissingDataError();
    }
    const user = await ctx.db.query.user({ where: { email: data.email } }, '{id, inviteToken, inviteAccepted}');
    if (!user) {
      throw new UserNotFoundError();
    }
    if (user.inviteToken !== data.inviteToken || user.inviteAccepted) {
      throw new InvalidInviteTokenError();
    }

    const hashedPassword = await getHashedPassword(data.password);

    const updatedUser = await ctx.db.mutation.updateUser({
      where: { id: user.id },
      data: {
        name: data.name,
        inviteToken: '',
        inviteAccepted: true,
        password: hashedPassword,
      },
    }, info);

    return {
      token: generateToken(user, ctx),
      user: updatedUser,
    };
  },

  /**
   * Signup
   */
  async signup(parent, { data }, ctx) {
    if (!data.email || !data.name) {
      throw new MissingDataError();
    }
    const userExists = await ctx.db.exists.User({ email: data.email });
    if (userExists) {
      throw new UserEmailExistsError();
    }

    const hashedPassword = await getHashedPassword(data.password);
    const emailConfirmToken = uuid();

    const newUser = await ctx.db.mutation.createUser({
      data: {
        name: data.name,
        email: data.email,
        password: hashedPassword,
        emailConfirmToken,
        emailConfirmed: false,
        inviteAccepted: true,
        joinedAt: new Date().toISOString(),
        roles: {
          connect: [{ name: 'authenticated' }],
        },
      },
    });

    const confirmationUrl = `${getAuthRootUrl(ctx)}/confirm-email/${newUser.email}/${newUser.name}/${emailConfirmToken}`;

    sendEmail(
      {
        templateId: 8260412,
        to: newUser.email,
        templateModel: {
          name: newUser.name,
          login_email: newUser.email,
          action_url: confirmationUrl,
        },
      },
      ctx,
    );

    setAuthCookies(newUser, ctx);

    return newUser;
  },

  /**
   * Confirm Email
   */
  async confirmEmail(parent, { emailConfirmToken, email }, ctx, info) {
    if (!emailConfirmToken || !email) {
      throw new MissingDataError();
    }
    const user = await ctx.db.query.user({ where: { email } }, '{id, emailConfirmToken, emailConfirmed}');
    if (!user) {
      throw new UserNotFoundError();
    }
    if (user.emailConfirmToken !== emailConfirmToken || user.emailConfirmed) {
      throw new InvalidEmailConfirmToken();
    }

    const updatedUser = await ctx.db.mutation.updateUser({
      where: { id: user.id },
      data: {
        emailConfirmToken: '',
        emailConfirmed: true,
      },
    }, info);

    setAuthCookies(updatedUser, ctx);

    return updatedUser;
  },

  /**
   * Login
   */
  async login(parent, { email, password }, ctx, info) {
    const user = await ctx.db.query.user({ where: { email } }, '{id, inviteAccepted, deletedAt, emailConfirmed, password}');
    if (!user) {
      throw new UserNotFoundError();
    }
    if (!user.inviteAccepted) {
      throw new UserInviteNotAcceptedError();
    }
    if (user.deletedAt) {
      throw new UserDeletedError();
    }

    if (ctx.graphqlAuthentication.requiredConfirmedEmailForLogin && !user.emailConfirmed) {
      throw new UserEmailUnconfirmedError();
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      throw new UserNotFoundError();
    }

    // Purposefully async, this update doesn't matter that much
    ctx.db.mutation.updateUser({
      where: { email },
      data: { lastLogin: new Date().toISOString() },
    });

    setAuthCookies(user, ctx);

    // Get the user again but this time with the app-supplied info object so we grab
    // all the fields the app wanted
    const userWithInfo = await ctx.db.query.user({ where: { email } }, info);
    return userWithInfo;
  },

  /**
   * Change Password
   */
  async changePassword(parent, { oldPassword, newPassword }, ctx, info) {
    const user = ctx.user;
    if (!user) {
      throw new UserNotFoundError();
    }

    const valid = await bcrypt.compare(oldPassword, user.password);
    if (!valid) {
      throw new InvalidOldPasswordError();
    }

    const password = await getHashedPassword(newPassword);

    const newUser = await ctx.db.mutation.updateUser({
      where: { id: user.id },
      data: { password },
    }, info);

    return newUser;
  },

  // async inviteUser(parent, { data }, ctx) {
  //   const user = ctx.user;
  //   if(!user.canDo('invite-users')) {
  //     throw new Error('You do not have permission to invite other users.');
  //   }
  //
  //   if (!validator.isEmail(data.email)) {
  //     throw new InvalidEmailError();
  //   }
  //
  //   const existingUser = await ctx.graphqlAuthentication.adapter.findUserByEmail(
  //     ctx,
  //     data.email,
  //   );
  //   if (existingUser) {
  //     if (ctx.graphqlAuthentication.hookInviteUserPostCreate) {
  //       await ctx.graphqlAuthentication.hookInviteUserPostCreate(
  //         data,
  //         ctx,
  //         existingUser,
  //       );
  //     }
  //     return {
  //       id: existingUser.id,
  //     };
  //   }
  //
  //   // This token will be used in the email to the user.
  //   // According to https://gist.github.com/joepie91/7105003c3b26e65efcea63f3db82dfba
  //   // uuid v4 is safe to be used as random token generator.
  //   const inviteToken = uuid();
  //
  //   const newUser = await ctx.graphqlAuthentication.adapter.createUserByInvite(
  //     ctx,
  //     {
  //       email: data.email,
  //       inviteToken,
  //       inviteAccepted: false,
  //       password: '',
  //       name: '',
  //       joinedAt: new Date().toISOString(),
  //     },
  //   );
  //
  //   if (ctx.graphqlAuthentication.hookInviteUserPostCreate) {
  //     await ctx.graphqlAuthentication.hookInviteUserPostCreate(
  //       data,
  //       ctx,
  //       newUser,
  //     );
  //   }
  //
  //   if (ctx.graphqlAuthentication.mailer) {
  //     ctx.graphqlAuthentication.mailer.send({
  //       template: 'inviteUser',
  //       message: {
  //         to: newUser.email,
  //       },
  //       locals: {
  //         mailAppUrl: ctx.graphqlAuthentication.mailAppUrl,
  //         inviteToken,
  //         email: newUser.email,
  //       },
  //     });
  //   }
  //
  //   return {
  //     id: newUser.id,
  //   };
  // },

  /**
   * Trigger Password Reset
   */
  async triggerPasswordReset(parent, { email }, ctx) {
    if (!validator.isEmail(email)) {
      throw new InvalidEmailError();
    }

    const user = await ctx.db.query.user({ where: { email } }, '{id, email, name}');
    if (!user) {
      return { ok: false };
    }

    // This token will be used in the email to the user.
    // According to https://gist.github.com/joepie91/7105003c3b26e65efcea63f3db82dfba
    // uuid v4 is safe to be used as random token generator.
    const resetToken = uuid();
    const now = new Date();
    // Expires in two hours
    const resetExpires = new Date(now.getTime() + 7200000).toISOString();

    await ctx.db.mutation.user({
      where: { id: user.id },
      data: {
        resetToken,
        resetExpires,
      },
    });

    sendEmail(
      {
        templateId: 8248819,
        to: user.email,
        templateModel: {
          name: user.name,
          action_url: `${getAuthRootUrl(ctx)}/reset-password/${user.email}/${user.name}/${resetToken}`,
        },
      },
      ctx,
    );

    return { ok: true };
  },

  /**
   * Reset Password
   */
  async passwordReset(parent, { email, resetToken, password }, ctx, info) {
    if (!resetToken || !password) {
      throw new MissingDataError();
    }
    const user = await ctx.db.query.user({ where: { email } }, '{id, resetToken, resetExpires}');
    if (!user || !user.resetExpires || (user.resetToken !== resetToken)) {
      throw new UserNotFoundError();
    }
    if (new Date() > new Date(user.resetExpires)) {
      throw new ResetTokenExpiredError();
    }

    const hashedPassword = await getHashedPassword(password);

    const userWithInfo = await ctx.db.mutation.updateUser({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        resetToken: '',
        resetExpires: undefined,
      },
    });

    return userWithInfo;
  },
};

module.exports = { mutations };
