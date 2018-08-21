const qatch = require('await-to-js').default;
const { getUserId: getUserIdFromGqlAuth } = require('graphql-authentication');
const _ = require('lodash');
const { userQuery } = require('./userQuery');

const pascalCaseToUnderscores = string => string.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`).replace(/^_/g, '');

const extractPermsFromRole = (role) => {
  let perms = role.permissions;
  if(role.roles && role.roles.length) {
    role.roles.forEach((r) => { perms = [...perms, ...extractPermsFromRole(r)]; });
  }
  return perms;
};

const getFlattenedPerms = (user) => {
  let perms = [];
  user.roles.forEach((r) => { perms = [...perms, ...extractPermsFromRole(r)]; });
  perms = _.uniqBy(perms, 'id');
  return perms;
};

// ownership can be 'own' or 'any'
const userCanDo = (user, operation, ownership = 'own', type) => {
  type = pascalCaseToUnderscores(type);
  const perm = operation !== 'create'
    ? `${operation}-${ownership}-${type}`
    : `${operation}-${type}`;
  return user.hasPerm(perm) || user.hasRole('super-user');
};

const attachUserMethods = (user) => {
  const permissions = getFlattenedPerms(user);

  user.hasPerm = function (perm) { return !!permissions.find(p => p.name === perm); };
  user.hasRole = function (role) { return !!this.roles.find(r => r.name === role); };
  user.canDoOnAny = function (operation, type) { return userCanDo(this, operation, 'any', type); };
  user.canDoOnOwn = function (operation, type) { return userCanDo(this, operation, 'own', type); };

  user.isOwner = function (docs, type) {
    if(!docs || !docs.length) return true;
    if(!Array.isArray(docs)) docs = [docs];

    let isOwner = true;

    docs.forEach((doc) => {
      if(type === 'User') {
        // Special case for User because owner is doc id
        if(doc.id !== this.id) isOwner = false;
      }
      if(!doc.user) isOwner = false;
      if(doc.user.id !== this.id) isOwner = false;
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
    return await getUserIdFromGqlAuth({ request, graphqlAuthentication });
  } catch(error) {
    return '';
  }
};

const getUser = async (request, db, graphqlAuthentication) => {
  const userId = await getUserId(request, graphqlAuthentication);
  const query = userQuery;
  let variables = userId ? { where: { id: userId } } : { where: { email: 'anonymous' } };
  let [error, data] = await qatch(db.request(query, variables));

  let user = null;

  if(error) {
    throw new Error('Error getting user for context: ', error);
  } else if(!userId && (!data || !data.user)) {
    // we already tried to get annon user and failed
    throw new Error('Error getting annon user for context', error);
  } else if(!data || !data.user) {
    // Failed to get user doc for a supplied user id, try to get annon user
    variables = { where: { email: 'anonymous' } };
    [error, data] = await qatch(db.request(query, variables));
    if(error || !data || !data.user) throw new Error('Error getting annon user for context: ', error);
  }

  user = data.user;
  user.isAnnon = false;
  user.isAuthenticated = true;

  attachUserMethods(user);
  user = Object.freeze(user);
  return user;
};

module.exports = {
  getUser,
};
