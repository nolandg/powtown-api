const _ = require('lodash');
const pluralize = require('pluralize');

const permissions = [];
let permissionsMap = {};

const getPermissions = () => permissions;

const getpermissionsMap = () => permissionsMap;

const buildpermissionsMap = () => {
  permissionsMap = _.keyBy(permissions, 'name');
};

const hydratePermissionsByName = perms => perms.map(perm => permissionsMap[perm]);

/**
 * Shape of permission:

{
  name: 'update-any-post',
  type: 'Post',
  operation: 'update', // create, update, delete, manage, ...
  ownership: 'any', // vs 'own'
  title: 'Update Any Post',
  description: 'Allows user to update any Post including posts created by other users.',
  warning: 'This permission is high risk and should only be granted to very trusted users.'
}

 */

const addPermission = (perm) => {
  if (typeof perm !== 'object') throw new Error(`Permission must be an object. What is "${perm}"?`);
  if (!perm.name) throw new Error(`Permission "${perm}" must have a name.`);
  if (!perm.type && !perm.title) throw new Error(`Cannot add a permission with no type or title. Fix the "${perm.name}" permission.`);

  if (!perm.title) {
    // If we don't have a title then we must have a type
    const pluralType = perm.type ? pluralize.plural(perm.type) : '';
    const titleCaseOperation = _.upperFirst(perm.operation);

    if (perm.operation === 'create') {
      perm.title = `Create ${pluralType}`;
      if (!perm.description) perm.description = `Allows a user to create new ${pluralType}.`;
    } else if (['view', 'update', 'delete'].includes(perm.operation)) {
      if (perm.ownership === 'own') {
        perm.title = `${titleCaseOperation} Own ${pluralType}`;
        if (!perm.description) perm.description = `Allows a user to ${perm.operation} their own ${pluralType} that they created.`;
      } else if (perm.ownership === 'any') {
        perm.title = `${titleCaseOperation} Any ${perm.type}`;
        if (!perm.description) perm.description = `Allows a user to ${perm.operation} any ${perm.type} including those created by other users.`;
      } else {
        // Updating or deleting with unknown ownership value
        perm.title = _.startCase(perm.name);
        if (!perm.description) perm.description = '';
      }
    } else {
      // Unknown operation
      perm.title = _.startCase(perm.name);
      if (!perm.description) perm.description = '';
    }
  }

  permissions.push(perm);
  buildpermissionsMap();
};

const addTypePermissions = (type) => {
  addPermission({ name: `create-${type}`, operation: 'create', ownership: 'any', type });
  addPermission({ name: `view-own-${type}`, operation: 'view', ownership: 'own', type });
  addPermission({ name: `view-any-${type}`, operation: 'view', ownership: 'any', type });
  addPermission({ name: `update-own-${type}`, operation: 'update', ownership: 'own', type });
  addPermission({ name: `update-any-${type}`, operation: 'update', ownership: 'any', type });
  addPermission({ name: `delete-own-${type}`, operation: 'delete', ownership: 'own', type });
  addPermission({ name: `delete-any-${type}`, operation: 'delete', ownership: 'any', type });
};

addTypePermissions('Post');
addTypePermissions('Role');
addTypePermissions('File');
addTypePermissions('MenuItem');
addTypePermissions('Menu');
addTypePermissions('TimelineItem');
addTypePermissions('User');

addPermission({
  name: 'search',
  type: 'Search',
  title: 'Search Posts',
  description: 'Allows a user to search any posts.',
});

addPermission({
  name: 'invite-users',
  type: 'User',
  title: 'Invite New Users',
  description: 'Allows a user invite new users.',
});

addPermission({
  name: 'use-dangerous-editors',
  type: 'Post',
  title: 'Use Dangerous Editors',
  description: 'Allows a user to add content using dangerous editors that allow full HTML and <script> input. Only gives this to both trusted and competent users.',
});

module.exports = { getPermissions, addPermission, addTypePermissions, getpermissionsMap, hydratePermissionsByName };
