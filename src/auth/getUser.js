const _ = require('lodash');
const qatch = require('await-to-js').default;

const { hydratePermissionsByName } = require('./permissions');
const { getUserId: getUserIdFromContext } = require('./utils');
const { userQuery } = require('./userQuery');

const extractPermsFromRole = (role) => {
  let perms = role.permissions;
  if (role.roles && role.roles.length) {
    role.roles.forEach((r) => { perms = [...perms, ...extractPermsFromRole(r)]; });
  }
  return perms;
};

const getFlattenedPerms = (user) => {
  let perms = [];
  user.roles.forEach((r) => { perms = [...perms, ...extractPermsFromRole(r)]; });
  perms = _.uniq(perms);
  perms = hydratePermissionsByName(perms).filter(perm => !!perm);
  // console.log(`User ${user.name} has perms: `, perms);
  return perms;
};

// ownership can be 'own' or 'any'
const userCanDo = (user, operation, ownership, type) => {
  const perm = user.permissions.find(p => p.operation === operation && p.ownership === ownership && p.type === type);
  const allowed = !!perm || user.hasRole('super-user');
  // console.log(`${allowed ? 'Allowed' : 'Disallowed'} for user "${user.name}" trying to ${operation} ${ownership} ${type}.`);
  return allowed;
};

const attachUserMethods = (user) => {
  const permissions = getFlattenedPerms(user);

  user.permissions = permissions;
  user.hasPerm = function (perm) { return !!permissions.find(p => p.name === perm) || user.hasRole('super-user'); };
  user.hasRole = function (role) { return !!this.roles.find(r => r.name === role); };
  user.canDoOnAny = function (operation, type) { return userCanDo(this, operation, 'any', type); };
  user.canDoOnOwn = function (operation, type) { return userCanDo(this, operation, 'own', type); };

  user.isOwner = function (docs, type) {
    if (!docs) return true;
    if (!Array.isArray(docs)) docs = [docs];

    let isOwner = true;

    docs.forEach((doc) => {
      if (type === 'User') {
        // Special case for User because owner is doc id
        if (doc.id !== this.id) isOwner = false;
      }
      if (!doc.user) isOwner = false;
      if (doc.user.id !== this.id) isOwner = false;
    });

    return isOwner;
  };

  user.canDo = function (operation, type, docs) {
    return (
      this.canDoOnAny(operation, type) // allow if user can do this operation on any doc of this type
      || (this.isOwner(docs, type) && this.canDoOnOwn(type, operation)) // allow if user can do operation on own docs of this type
    );
  };
};

const getUserId = async (request, graphqlAuthentication) => {
  try {
    return await getUserIdFromContext({ request, graphqlAuthentication });
  } catch (error) {
    return '';
  }
};

const getAnnonUser = async (request, db) => {
  const variables = { where: { email: 'anonymous' } };
  const [error, data] = await qatch(db.request(userQuery, variables));

  if (error || !data || !data.user) throw new Error('Error getting anonymous user: ', error);

  const user = data.user;
  user.isAnnon = true;
  user.isAuthenticated = false;

  return user;
};

const getAutheticatedUser = async (request, db, graphqlAuthentication) => {
  const userId = await getUserId(request, graphqlAuthentication);
  if (!userId) return null;
  const variables = { where: { id: userId } };
  const [error, data] = await qatch(db.request(userQuery, variables));

  if (error || !data || !data.user) return null;

  const user = data.user;
  user.isAnnon = false;
  user.isAuthenticated = true;

  return user;
};

const getUser = async (request, db, graphqlAuthentication) => {
  const authenticatedUser = await getAutheticatedUser(request, db, graphqlAuthentication);
  const annonUser = await getAnnonUser(request, db, graphqlAuthentication);
  let user = authenticatedUser || annonUser;

  if (user.isAuthenticated) {
    const hasCsrfHeader = request.headers['x-requested-with'] === 'XmlHttpRequest';
    if (!hasCsrfHeader) {
      console.error('Authenticated user failed to pass CSRF, demoting user...');
      user = annonUser;
    }
  }

  attachUserMethods(user);
  user = Object.freeze(user);
  return user;
};

module.exports = {
  getUser,
  getAnnonUser,
};
