const { createError } = require('apollo-errors');

const MissingDataError = createError('MissingDataError', {
  message: 'Not all required fields are filled in.',
});

const InvalidEmailError = createError('InvalidEmailError', {
  message: 'Given email is invalid.',
});

const ResetTokenExpiredError = createError('ResetTokenExpiredError', {
  message: 'resetToken expired.',
});

const UserNotFoundError = createError('UserNotFoundError', {
  message: 'No user found.',
});

const InvalidInviteTokenError = createError('InvalidInviteTokenError', {
  message: 'inviteToken is invalid.',
});

const InvalidEmailConfirmToken = createError(
  'InvalidEmailConfirmToken',
  {
    message: 'emailConfirmToken is invalid.',
  },
);

const UserEmailExistsError = createError('UserEmailExistsError', {
  message: 'User already exists with this email.',
});

const UserInviteNotAcceptedError = createError(
  'UserInviteNotAcceptedError',
  {
    message: 'User has not accepted invite yet.',
  },
);

const UserDeletedError = createError('UserDeletedError', {
  message: 'User has been deleted.',
});

const UserEmailUnconfirmedError = createError(
  'UserEmailUnconfirmedError',
  {
    message: 'Users email has not been confirmed yet.',
  },
);

const InvalidOldPasswordError = createError('InvalidOldPasswordError', {
  message: 'Invalid old password.',
});

module.exports = {
  MissingDataError,
  InvalidEmailError,
  ResetTokenExpiredError,
  UserNotFoundError,
  InvalidInviteTokenError,
  InvalidEmailConfirmToken,
  UserEmailExistsError,
  UserInviteNotAcceptedError,
  UserDeletedError,
  UserEmailUnconfirmedError,
  InvalidOldPasswordError,
};
