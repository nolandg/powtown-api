const jwt = require('jsonwebtoken');
const cookie = require('cookie');

function getUserId(ctx) {
  const { graphqlAuthentication: config } = ctx;
  const request = ctx.req || ctx.request;
  if(!request.headers) throw new Error('No headers found on request.');
  if (!request.headers.cookie) return '';
  const cookieName = config.tokenCookieName;
  const httpOnlyCookieName = `${cookieName}_httpOnly`;
  if (!cookieName) throw new Error('You must pass tokenCookieName to graphqlAuthentication.');

  const cookies = cookie.parse(request.headers.cookie);
  const tokenStr = cookies[cookieName];
  const httpOnlyTokenStr = cookies[httpOnlyCookieName];

  // Tokens must exist and not be identical
  if (!tokenStr || !httpOnlyTokenStr) return '';
  if(tokenStr === httpOnlyTokenStr) return '';

  const token = jwt.verify(tokenStr, config.secret);
  const httpOnlyToken = jwt.verify(httpOnlyTokenStr, config.secret);

  // Tokens must claim to each come from httpOnly and non-httpOnly
  if(token.httpOnly) return '';
  if(!httpOnlyToken.httpOnly) return '';

  // Tokens must claim the same user id
  if(token.userId !== httpOnlyToken.userId) return '';

  return token.userId;
}

module.exports = { getUserId };
